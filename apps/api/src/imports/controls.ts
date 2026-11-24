/**
 * Leitura das abas de controle da planilha "Alta Decants.xlsx" para public.sheet_records.
 * Os nomes dos campos (`data`) seguem apps/web/src/lib/sheet-books.ts.
 * Valores em dinheiro em centavos; datas 'AAAA-MM-DD'; horas 'HH:MM'.
 */
import { normalizeHeader } from '@alta/shared';

export type ControlValue = string | number | boolean | null;

export interface ControlRecord {
  book: string;
  sheet: string;
  row: number;
  data: Record<string, ControlValue>;
}

export interface CostPerMlHint {
  sheet: string;
  row: number;
  customer: string;
  date: string | null;
  product: string;
  volume: number | null;
  costPerMlCents: number;
}

export interface ControlsExtraction {
  records: ControlRecord[];
  /** R$/ml de custo da aba "Vendas - DesAra", aplicado às vendas já importadas. */
  costHints: CostPerMlHint[];
  /** META da Programação Nicho. */
  nichoMetaCents: number | null;
  /** Abas reconhecidas e quantas linhas viraram registro. */
  sheets: Record<string, number>;
}

interface Sheet {
  name: string;
  rows: { row: number; values: Record<string, string> }[];
}

const key = (value: string) => normalizeHeader(value);

function findSheet(sheets: Sheet[], ...names: string[]) {
  const wanted = names.map(key);
  return sheets.find((s) => wanted.includes(key(s.name)));
}

/** Valor de uma coluna pelo cabeçalho (sem diferenciar acento/maiúsculas). */
function pick(values: Record<string, string>, ...headers: string[]): string | undefined {
  for (const header of headers) {
    const wanted = key(header);
    for (const [h, v] of Object.entries(values)) {
      if (key(h) === wanted && v.trim() !== '') return v.trim();
    }
  }
  return undefined;
}

export function money(value: string | undefined): number | null {
  if (!value) return null;
  const clean = value.replace(/[R$\s]/g, '');
  if (!clean || /^-+$/.test(clean)) return null;
  const negative = clean.startsWith('-');
  const digits = negative ? clean.slice(1) : clean;
  const normalized = digits.includes(',') ? digits.replace(/\./g, '').replace(',', '.') : digits;
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) * (negative ? -1 : 1);
}

function decimal(value: string | undefined): number | null {
  if (!value) return null;
  const v = value.replace(/\s|kg|ml/gi, '');
  const n = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
  return Number.isFinite(n) ? n : null;
}

function isoDate(value: string | undefined): string | null {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(value);
  if (br) return `${br[3]!.length === 2 ? `20${br[3]}` : br[3]}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}`;
  return null;
}

const time = (value: string | undefined) => (value && /^\d{1,2}:\d{2}/.test(value) ? value.slice(0, 5).padStart(5, '0') : null);
const ok = (value: string | undefined) => Boolean(value && /^(ok|sim|s|x|true)$/i.test(value.trim()));
const cashType = (value: string | undefined) => {
  const k = key(value ?? '');
  return k === 'entrada' ? 'Entrada' : k === 'saida' ? 'Saída' : null;
};
const compact = (data: Record<string, ControlValue>) => Object.values(data).some((v) => v !== null && v !== '' && v !== false);

export function extractControls(sheets: Sheet[]): ControlsExtraction {
  const records: ControlRecord[] = [];
  const counts: Record<string, number> = {};
  const push = (book: string, sheet: string, row: number, data: Record<string, ControlValue>) => {
    records.push({ book, sheet, row, data });
    counts[sheet] = (counts[sheet] ?? 0) + 1;
  };

  // ENVIOS
  const envios = findSheet(sheets, 'ENVIOS');
  for (const { row, values } of envios?.rows ?? []) {
    const destinatario = pick(values, 'DESTINATÁRIO');
    if (!destinatario) continue;
    push('envios', envios!.name, row, {
      data: isoDate(pick(values, 'DATA')),
      destinatario,
      valor: money(pick(values, 'VALOR')),
      caixa: pick(values, 'CAIXA')?.toUpperCase() ?? null,
      peso: decimal(pick(values, 'PESO')),
      rastreio: pick(values, 'COD. RASTREIO') ?? null,
      observacao: pick(values, 'OBSERVAÇÃO') ?? null,
      conta: pick(values, 'CONTA')?.toUpperCase() ?? null,
      pix: ok(pick(values, 'PIX')),
      site: ok(pick(values, 'SITE')),
      envio: ok(pick(values, 'ENVIO')),
    });
  }

  // COMPRAS (V.C.U em dólar; a planilha converte por 5,20)
  const compras = findSheet(sheets, 'COMPRAS');
  for (const { row, values } of compras?.rows ?? []) {
    const perfume = pick(values, 'PERFUME');
    if (!perfume) continue;
    const cotacao = 5.2;
    let vcu = money(pick(values, 'V.C.U'));
    const brl = money(pick(values, 'V.C.U - BRL'));
    if (vcu === null && brl !== null) vcu = Math.round(brl / cotacao);
    push('compras', compras!.name, row, {
      data: isoDate(pick(values, 'DATA')),
      tipo: pick(values, 'TIPO')?.toUpperCase() ?? null,
      perfume,
      vcu,
      cotacao,
      situacao: pick(values, 'SITUAÇÃO')?.toUpperCase() ?? null,
      vv: money(pick(values, 'V.V')),
    });
  }

  // CAIXA TRW e CAIXA C6 (data na primeira coluna, às vezes sem título)
  for (const [book, name] of [
    ['caixa_trw', 'CAIXA TRW'],
    ['caixa_c6', 'CAIXA C6'],
  ] as const) {
    const sheet = findSheet(sheets, name);
    for (const { row, values } of sheet?.rows ?? []) {
      const valor = money(pick(values, 'VALOR'));
      if (valor === null) continue;
      push(book, sheet!.name, row, {
        data: isoDate(pick(values, 'DATA', 'Coluna 1')),
        tipo: cashType(pick(values, 'TIPO')),
        descricao: pick(values, 'DESCRIÇÃO') ?? null,
        valor,
        quem: pick(values, 'QUEM') ?? null,
      });
    }
  }

  // FLUXO DE CAIXA (+ SALDO INICIAL, que a planilha soma no SALDO ATUAL)
  const fluxo = findSheet(sheets, 'FLUXO DE CAIXA');
  for (const { row, values } of fluxo?.rows ?? []) {
    const initial = money(pick(values, 'SALDO INICIAL'));
    if (initial !== null) {
      push('fluxo_caixa', fluxo!.name, row, { data: null, tipo: 'Entrada', categoria: 'Saldo', descricao: 'Saldo inicial', valor: initial, quem: null });
    }
    const valor = money(pick(values, 'VALOR'));
    const tipo = cashType(pick(values, 'TIPO'));
    if (valor === null || !tipo) continue;
    push('fluxo_caixa', fluxo!.name, row, {
      data: isoDate(pick(values, 'DATA')),
      tipo,
      categoria: pick(values, 'CATEGORIA') ?? null,
      descricao: pick(values, 'DESCRIÇÃO') ?? '',
      valor,
      quem: pick(values, 'QUEM') ?? null,
    });
  }

  // EXTRAS: quatro tabelas lado a lado
  const extras = findSheet(sheets, 'EXTRAS');
  let creditClient: string | null = null;
  for (const { row, values } of extras?.rows ?? []) {
    // Strikes (DATA, CLIENTE, STRIKE + motivo/links nas colunas sem título)
    const cliente = pick(values, 'CLIENTE');
    if (cliente) {
      const extrasText = ['Coluna 5', 'Coluna 6', 'Coluna 7'].map((h) => values[h]?.trim()).filter(Boolean);
      push('strikes', extras!.name, row, {
        data: isoDate(pick(values, 'DATA')),
        cliente,
        strike: decimal(pick(values, 'STRIKE')) ?? 1,
        motivo: values['Coluna 4']?.trim() || null,
        links: extrasText.length ? extrasText.join(' · ') : null,
      });
    }
    // Créditos: nome do cliente na 1ª coluna; linhas seguintes com data são usos do mesmo cliente
    const creditLabel = pick(values, 'CRÉDITOS');
    const creditValue = money(pick(values, 'CRÉDITOS (2)'));
    if (creditLabel || creditValue !== null) {
      const labelDate = isoDate(creditLabel);
      const isNote = Boolean(creditLabel && !labelDate && /^total\b/i.test(creditLabel));
      if (creditLabel && !labelDate && !isNote) creditClient = creditLabel;
      if (creditValue !== null && creditClient) {
        push('creditos', extras!.name, row, {
          data: labelDate,
          cliente: creditClient,
          valor: creditValue,
          obs: isNote ? creditLabel! : null,
        });
      }
    }
    // Descontos (célula mesclada em três colunas: usa a primeira)
    const desconto = pick(values, 'DESCONTOS');
    if (desconto) push('descontos', extras!.name, row, { data: null, cliente: null, descricao: desconto });
    // Ponto
    const ponto = {
      dia: pick(values, 'DIA') ?? null,
      entrada_m: time(pick(values, 'ENTRADA (M)')),
      saida_m: time(pick(values, 'SAÍDA (M)')),
      entrada_t: time(pick(values, 'ENTRADA (T)')),
      saida_t: time(pick(values, 'SAÍDA (T)')),
      entrada_n: time(pick(values, 'ENTRADA (N)')),
      saida_n: time(pick(values, 'SAÍDA (N)')),
    };
    if (ponto.entrada_m || ponto.entrada_t || ponto.entrada_n) push('ponto', extras!.name, row, { data: null, pessoa: null, ...ponto });
  }

  // FRETE
  const frete = findSheet(sheets, 'FRETE');
  for (const { row, values } of frete?.rows ?? []) {
    const caixa = pick(values, 'CAIXA');
    const cep = pick(values, 'CEP Destino');
    if (!caixa || !cep) continue;
    push('frete', frete!.name, row, {
      caixa: caixa.toUpperCase(),
      cep,
      cidade: pick(values, 'Cidade Destino') ?? null,
      origem_pr: money(pick(values, 'Origem 1 - PR')),
      origem_sp: money(pick(values, 'Origem 2 - SP')),
    });
  }

  // PROGRAMAÇÃO NICHO: tabela principal + a tabela ao lado (lista "Próximos")
  const nicho = findSheet(sheets, 'Programação Nicho');
  let nichoMetaCents: number | null = null;
  for (const { row, values } of nicho?.rows ?? []) {
    const meta = money(pick(values, 'META'));
    if (meta !== null) nichoMetaCents = meta;
    const perfume = pick(values, 'PERFUME');
    if (perfume) {
      push('programacao_nicho', nicho!.name, row, {
        lista: 'Programação',
        data: isoDate(pick(values, 'DATA')),
        perfume,
        valor_ml: money(pick(values, 'VALOR / ML')),
        volume: decimal(pick(values, 'VOLUME')),
        custo: money(pick(values, 'CUSTO')),
        obs: pick(values, 'OBS') ?? null,
      });
    }
    const side = values['Coluna 12']?.trim();
    if (side && key(side) !== 'perfume') {
      push('programacao_nicho', nicho!.name, row, {
        lista: 'Próximos',
        data: null,
        perfume: side,
        valor_ml: money(values['Coluna 13']),
        volume: decimal(values['Coluna 14']),
        custo: money(values['Coluna 16']),
        obs: null,
      });
    }
  }

  // Vendas - DesAra: só o R$/ml de custo (o resto já está na aba VENDAS)
  const costHints: CostPerMlHint[] = [];
  const desara = findSheet(sheets, 'Vendas - DesAra');
  for (const { row, values } of desara?.rows ?? []) {
    const cost = money(pick(values, 'R$/ML (2)'));
    const customer = pick(values, 'CLIENTE');
    const product = pick(values, 'PERFUME');
    if (cost === null || cost < 0 || !customer || !product) continue;
    costHints.push({ sheet: desara!.name, row, customer, product, date: isoDate(pick(values, 'DATA')), volume: decimal(pick(values, 'ML')), costPerMlCents: cost });
  }

  return { records: records.filter((r) => compact(r.data)), costHints, nichoMetaCents, sheets: counts };
}
