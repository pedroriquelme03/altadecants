/**
 * Controles administrativos que antes viviam nas abas da planilha "Alta Decants.xlsx".
 * Cada livro espelha uma aba: mesmos campos, mesmas fórmulas e os totais do topo da aba.
 * Os registros ficam em public.sheet_records (book + data jsonb).
 *
 * Convenções de valor em `data`: dinheiro em centavos (inteiro, pode ser negativo onde indicado),
 * data 'AAAA-MM-DD', hora 'HH:MM', marcação boolean, número como number.
 */

export type BookFieldType = 'date' | 'text' | 'longtext' | 'money' | 'usd' | 'number' | 'select' | 'check' | 'time';
export type BookValue = string | number | boolean | null;
export type BookData = Record<string, BookValue>;

export interface BookField {
  key: string;
  label: string;
  type: BookFieldType;
  required?: boolean;
  /** Lista fechada (select). */
  options?: string[];
  /** Sugestões para digitação livre (texto). */
  suggestions?: string[];
  /** Dinheiro que aceita valor negativo (ex.: uso de crédito). */
  signed?: boolean;
  defaultValue?: BookValue;
  hint?: string;
  /** Esconde a coluna na tabela (continua no formulário). */
  hideInTable?: boolean;
}

export interface BookComputed {
  key: string;
  label: string;
  format: 'money' | 'percent' | 'hours' | 'text';
  value: (row: BookData) => number | string | null;
}

export interface BookSummaryItem {
  label: string;
  value: string;
  hint?: string;
  tone?: 'warn' | 'bad';
}

export interface Book {
  id: string;
  /** Nome da aba na planilha. */
  tab: string;
  title: string;
  description: string;
  fields: BookField[];
  computed?: BookComputed[];
  /** Totais do topo da aba. `ctx` traz valores de configuração (ex.: meta). */
  summary?: (rows: BookData[], ctx: BookContext) => BookSummaryItem[];
  /** Campo de data usado para ordenar e filtrar por mês. */
  dateKey?: string;
  /** Campo de pessoa usado na busca rápida. */
  searchKeys: string[];
}

export interface BookContext {
  nichoMetaCents: number | null;
}

const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const n = (v: BookValue | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sum = (rows: BookData[], fn: (r: BookData) => number | null) => rows.reduce((acc, r) => acc + (fn(r) ?? 0), 0);

export function minutesBetween(from: BookValue | undefined, to: BookValue | undefined): number {
  if (typeof from !== 'string' || typeof to !== 'string' || !from || !to) return 0;
  const [fh, fm] = from.split(':').map(Number);
  const [th, tm] = to.split(':').map(Number);
  let diff = th! * 60 + tm! - (fh! * 60 + fm!);
  if (diff < 0) diff += 24 * 60; // virou a noite
  return diff;
}

export function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h${String(m).padStart(2, '0')}`;
}

const cashSummary = (rows: BookData[]): BookSummaryItem[] => {
  const inflow = sum(rows, (r) => (r.tipo === 'Entrada' ? n(r.valor) : 0));
  const outflow = sum(rows, (r) => (r.tipo === 'Saída' ? n(r.valor) : 0));
  return [
    { label: 'Entradas', value: money(inflow) },
    { label: 'Saídas', value: money(outflow) },
    { label: 'Total (saldo)', value: money(inflow - outflow), hint: 'Entradas − saídas', tone: inflow - outflow < 0 ? 'bad' : undefined },
  ];
};

const cashFields = (quemSuggestions: string[] = []): BookField[] => [
  { key: 'data', label: 'Data', type: 'date', required: true },
  { key: 'tipo', label: 'Tipo', type: 'select', options: ['Entrada', 'Saída'], required: true, defaultValue: 'Entrada' },
  { key: 'descricao', label: 'Descrição', type: 'text' },
  { key: 'valor', label: 'Valor', type: 'money', required: true },
  { key: 'quem', label: 'Quem', type: 'text', suggestions: quemSuggestions },
];

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const pointMinutes = (r: BookData) => minutesBetween(r.entrada_m, r.saida_m) + minutesBetween(r.entrada_t, r.saida_t) + minutesBetween(r.entrada_n, r.saida_n);
const purchaseBrl = (r: BookData) => {
  const usd = n(r.vcu);
  if (usd === null) return null;
  return Math.round(usd * (n(r.cotacao) ?? 5.2));
};
const nichoTotal = (r: BookData) => {
  const perMl = n(r.valor_ml);
  const volume = n(r.volume);
  return perMl === null || volume === null ? null : Math.round(perMl * volume);
};

export const BOOKS: Book[] = [
  {
    id: 'envios',
    tab: 'ENVIOS',
    title: 'Envios',
    description: 'Controle das postagens: destinatário, caixa, peso, rastreio e as conferências de Pix, site e envio.',
    dateKey: 'data',
    searchKeys: ['destinatario', 'rastreio', 'observacao'],
    fields: [
      { key: 'data', label: 'Data', type: 'date', required: true },
      { key: 'destinatario', label: 'Destinatário', type: 'text', required: true },
      { key: 'valor', label: 'Valor', type: 'money' },
      { key: 'caixa', label: 'Caixa', type: 'select', options: ['P', 'M', 'G', 'S'] },
      { key: 'peso', label: 'Peso (kg)', type: 'number' },
      { key: 'rastreio', label: 'Cód. rastreio', type: 'text' },
      { key: 'observacao', label: 'Observação', type: 'text', suggestions: ['C1', 'C2', 'CAIXA 1', 'CAIXA 2', 'CAIXA 3', 'VOLTOU'] },
      { key: 'conta', label: 'Conta', type: 'select', options: ['S', 'A', 'M', 'N'] },
      { key: 'pix', label: 'Pix', type: 'check' },
      { key: 'site', label: 'Site', type: 'check' },
      { key: 'envio', label: 'Envio', type: 'check' },
    ],
    summary: (rows) => [
      { label: 'Envios', value: String(rows.length) },
      { label: 'Valor declarado', value: money(sum(rows, (r) => n(r.valor))) },
      { label: 'Sem Pix ok', value: String(rows.filter((r) => !r.pix).length), tone: rows.some((r) => !r.pix) ? 'warn' : undefined },
      { label: 'Sem envio ok', value: String(rows.filter((r) => !r.envio).length), tone: rows.some((r) => !r.envio) ? 'warn' : undefined },
    ],
  },
  {
    id: 'compras',
    tab: 'COMPRAS',
    title: 'Compras',
    description: 'Frascos comprados: valor de compra em dólar, convertido para real, situação e valor de venda.',
    dateKey: 'data',
    searchKeys: ['perfume', 'situacao'],
    fields: [
      { key: 'data', label: 'Data', type: 'date', required: true },
      { key: 'tipo', label: 'Tipo', type: 'select', options: ['ÁRABE', 'NICHO', 'DSGNR'], required: true },
      { key: 'perfume', label: 'Perfume', type: 'text', required: true },
      { key: 'vcu', label: 'V.C.U (US$)', type: 'usd', hint: 'Valor de compra unitário em dólar' },
      { key: 'cotacao', label: 'Cotação do dólar', type: 'number', defaultValue: 5.2, hint: 'A planilha usa 5,20', hideInTable: true },
      { key: 'situacao', label: 'Situação', type: 'select', options: ['VENDIDO', 'ESTOQUE', 'ROUBADO', 'REPOSIÇÃO', 'ABERTO'], required: true, defaultValue: 'ESTOQUE' },
      { key: 'vv', label: 'V.V', type: 'money', hint: 'Valor de venda' },
    ],
    computed: [
      { key: 'vcu_brl', label: 'V.C.U - BRL', format: 'money', value: purchaseBrl },
      { key: 'lb', label: 'L.B', format: 'money', value: (r) => (n(r.vv) ?? 0) - (purchaseBrl(r) ?? 0) },
    ],
    summary: (rows) => {
      const cost = sum(rows, purchaseBrl);
      const sold = sum(rows, (r) => n(r.vv));
      return [
        { label: 'Investido (R$)', value: money(cost) },
        { label: 'Vendido (V.V)', value: money(sold) },
        { label: 'Lucro bruto (L.B)', value: money(sold - cost), tone: sold - cost < 0 ? 'bad' : undefined },
        { label: 'Em estoque', value: String(rows.filter((r) => r.situacao === 'ESTOQUE').length) },
      ];
    },
  },
  {
    id: 'caixa_trw',
    tab: 'CAIXA TRW',
    title: 'Caixa TRW',
    description: 'Entradas e saídas da conta TRW. O total é entradas menos saídas, como na planilha.',
    dateKey: 'data',
    searchKeys: ['quem', 'descricao'],
    fields: cashFields(),
    summary: cashSummary,
  },
  {
    id: 'caixa_c6',
    tab: 'CAIXA C6',
    title: 'Caixa C6',
    description: 'Entradas e saídas da conta C6. O total é entradas menos saídas, como na planilha.',
    dateKey: 'data',
    searchKeys: ['quem', 'descricao'],
    fields: cashFields(['Caixa']),
    summary: cashSummary,
  },
  {
    id: 'fluxo_caixa',
    tab: 'FLUXO DE CAIXA',
    title: 'Fluxo de caixa',
    description: 'Despesas e aportes por categoria e por quem pagou. O saldo por pessoa soma as saídas de cada um.',
    dateKey: 'data',
    searchKeys: ['descricao', 'quem', 'categoria'],
    fields: [
      { key: 'data', label: 'Data', type: 'date' },
      { key: 'tipo', label: 'Tipo', type: 'select', options: ['Entrada', 'Saída'], required: true, defaultValue: 'Saída' },
      { key: 'categoria', label: 'Categoria', type: 'text', suggestions: ['Estoque', 'Marketing', 'Deslocamento', 'Envio', 'Pacote', 'Saldo'] },
      { key: 'descricao', label: 'Descrição', type: 'text', required: true },
      { key: 'valor', label: 'Valor', type: 'money', required: true },
      { key: 'quem', label: 'Quem', type: 'text', suggestions: ['Leandro', 'Mateus', 'Arthur', 'Caixa', 'Alta'] },
    ],
    summary: (rows) => {
      const base = cashSummary(rows).slice(2).map((s) => ({ ...s, label: 'Saldo atual' }));
      const people = new Map<string, number>();
      for (const r of rows) if (r.tipo === 'Saída' && typeof r.quem === 'string' && r.quem) people.set(r.quem, (people.get(r.quem) ?? 0) + (n(r.valor) ?? 0));
      return [...base, ...[...people.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([who, value]) => ({ label: who, value: money(-value), hint: 'Saídas pagas' }))];
    },
  },
  {
    id: 'strikes',
    tab: 'EXTRAS',
    title: 'Strikes',
    description: 'Ocorrências por cliente (cancelamentos, desistências). Da aba EXTRAS, colunas DATA, CLIENTE e STRIKE.',
    dateKey: 'data',
    searchKeys: ['cliente', 'motivo'],
    fields: [
      { key: 'data', label: 'Data', type: 'date', required: true },
      { key: 'cliente', label: 'Cliente', type: 'text', required: true },
      { key: 'strike', label: 'Strike', type: 'number', defaultValue: 1, required: true },
      { key: 'motivo', label: 'Motivo', type: 'text', suggestions: ['Cancelamento de decant', 'Cancelamento de APC', 'Desistência automática por falta de pagamento', 'SUPERFRETE'] },
      { key: 'links', label: 'Links / obs', type: 'text' },
    ],
    summary: (rows) => {
      const byClient = new Map<string, number>();
      for (const r of rows) if (typeof r.cliente === 'string') byClient.set(r.cliente, (byClient.get(r.cliente) ?? 0) + (n(r.strike) ?? 0));
      const repeat = [...byClient.entries()].filter(([, v]) => v >= 2);
      return [
        { label: 'Strikes', value: String(sum(rows, (r) => n(r.strike))) },
        { label: 'Clientes', value: String(byClient.size) },
        { label: 'Com 2 ou mais', value: String(repeat.length), hint: repeat.map(([c]) => c).slice(0, 3).join(', ') || undefined, tone: repeat.length ? 'warn' : undefined },
      ];
    },
  },
  {
    id: 'creditos',
    tab: 'EXTRAS',
    title: 'Créditos',
    description: 'Créditos de clientes. Valor positivo gera crédito; negativo registra o uso. Da aba EXTRAS, coluna CRÉDITOS.',
    dateKey: 'data',
    searchKeys: ['cliente', 'obs'],
    fields: [
      { key: 'data', label: 'Data', type: 'date' },
      { key: 'cliente', label: 'Cliente', type: 'text', required: true },
      { key: 'valor', label: 'Valor', type: 'money', signed: true, required: true, hint: 'Use o sinal de menos para crédito usado (ex.: -74,00)' },
      { key: 'obs', label: 'Obs', type: 'text', suggestions: ['total (lacrado junto)'] },
    ],
    summary: (rows) => {
      const byClient = new Map<string, number>();
      for (const r of rows) if (typeof r.cliente === 'string') byClient.set(r.cliente, (byClient.get(r.cliente) ?? 0) + (n(r.valor) ?? 0));
      const open = [...byClient.values()].filter((v) => v > 0);
      return [
        { label: 'Saldo em créditos', value: money(sum(rows, (r) => n(r.valor))) },
        { label: 'Clientes com saldo', value: String(open.length) },
      ];
    },
  },
  {
    id: 'descontos',
    tab: 'EXTRAS',
    title: 'Descontos',
    description: 'Descontos e indicações combinados. Da aba EXTRAS, coluna DESCONTOS.',
    dateKey: 'data',
    searchKeys: ['descricao', 'cliente'],
    fields: [
      { key: 'data', label: 'Data', type: 'date' },
      { key: 'cliente', label: 'Cliente', type: 'text' },
      { key: 'descricao', label: 'Desconto', type: 'longtext', required: true, hint: 'Ex.: Marcos Fado R$ 20,00 Indicado Luis Felipe' },
    ],
    summary: (rows) => [{ label: 'Descontos registrados', value: String(rows.length) }],
  },
  {
    id: 'ponto',
    tab: 'EXTRAS',
    title: 'Ponto',
    description: 'Horas trabalhadas por dia em até três turnos (manhã, tarde, noite). Da aba EXTRAS, colunas DIA a TOTAL DE HORAS.',
    dateKey: 'data',
    searchKeys: ['pessoa'],
    fields: [
      { key: 'data', label: 'Data', type: 'date' },
      { key: 'dia', label: 'Dia', type: 'select', options: WEEKDAYS, hint: 'Se ficar vazio, sai da data', hideInTable: true },
      { key: 'pessoa', label: 'Pessoa', type: 'text', hint: 'Opcional: quem registrou o ponto' },
      { key: 'entrada_m', label: 'Entrada (M)', type: 'time' },
      { key: 'saida_m', label: 'Saída (M)', type: 'time' },
      { key: 'entrada_t', label: 'Entrada (T)', type: 'time' },
      { key: 'saida_t', label: 'Saída (T)', type: 'time' },
      { key: 'entrada_n', label: 'Entrada (N)', type: 'time' },
      { key: 'saida_n', label: 'Saída (N)', type: 'time' },
    ],
    computed: [
      { key: 'dia_semana', label: 'Dia', format: 'text', value: (r) => (typeof r.dia === 'string' && r.dia ? r.dia : typeof r.data === 'string' && r.data ? WEEKDAYS[new Date(`${r.data}T12:00:00`).getDay()]! : null) },
      { key: 'total', label: 'Total de horas', format: 'hours', value: pointMinutes },
    ],
    summary: (rows) => [
      { label: 'Total de horas', value: formatHours(sum(rows, pointMinutes)), hint: 'Soma do filtro (ex.: a semana)' },
      { label: 'Dias', value: String(rows.length) },
    ],
  },
  {
    id: 'frete',
    tab: 'FRETE',
    title: 'Frete',
    description:
      'Comparação de frete por caixa e destino. Origem 1 - PR: 85863-000 · Origem 2 - SP: 05653-070. Caixas: P 6×11×18 cm (1 kg), M 9×18×28 cm (2 kg), G 15×25×35 cm (3 kg).',
    searchKeys: ['cep', 'cidade'],
    fields: [
      { key: 'caixa', label: 'Caixa', type: 'select', options: ['P', 'M', 'G'], required: true },
      { key: 'cep', label: 'CEP destino', type: 'text', required: true },
      { key: 'cidade', label: 'Cidade destino', type: 'text' },
      { key: 'origem_pr', label: 'Origem 1 - PR', type: 'money' },
      { key: 'origem_sp', label: 'Origem 2 - SP', type: 'money' },
    ],
    computed: [
      {
        key: 'diferenca',
        label: 'PR vs SP',
        format: 'percent',
        value: (r) => {
          const pr = n(r.origem_pr);
          const sp = n(r.origem_sp);
          return pr === null || !sp ? null : (pr - sp) / sp;
        },
      },
    ],
  },
  {
    id: 'programacao_nicho',
    tab: 'Programação Nicho',
    title: 'Programação Nicho',
    description: 'Frascos de nicho programados para fracionar: valor por ml, volume, custo e lucro líquido, com a meta do período.',
    dateKey: 'data',
    searchKeys: ['perfume', 'obs'],
    fields: [
      { key: 'lista', label: 'Lista', type: 'select', options: ['Programação', 'Próximos'], required: true, defaultValue: 'Programação', hint: 'Próximos = a tabela ao lado na planilha' },
      { key: 'data', label: 'Data', type: 'date' },
      { key: 'perfume', label: 'Perfume', type: 'text', required: true },
      { key: 'valor_ml', label: 'Valor / ml', type: 'money', required: true },
      { key: 'volume', label: 'Volume (ml)', type: 'number', required: true },
      { key: 'custo', label: 'Custo', type: 'money' },
      { key: 'obs', label: 'Obs', type: 'text' },
    ],
    computed: [
      { key: 'valor_total', label: 'Valor total', format: 'money', value: nichoTotal },
      { key: 'lucro', label: 'Lucro líquido', format: 'money', value: (r) => (nichoTotal(r) === null ? null : nichoTotal(r)! - (n(r.custo) ?? 0)) },
    ],
    summary: (rows, ctx) => {
      const planned = rows.filter((r) => r.lista !== 'Próximos');
      const current = sum(planned, (r) => (nichoTotal(r) === null ? null : nichoTotal(r)! - (n(r.custo) ?? 0)));
      const items: BookSummaryItem[] = [{ label: 'Atual (lucro líquido)', value: money(current), hint: 'Soma da lista Programação' }];
      if (ctx.nichoMetaCents !== null) {
        items.push({ label: 'Meta', value: money(ctx.nichoMetaCents) });
        const missing = ctx.nichoMetaCents - current;
        items.push({ label: missing > 0 ? 'Falta para a meta' : 'Meta batida', value: money(Math.abs(missing)), tone: missing > 0 ? 'warn' : undefined });
      }
      return items;
    },
  },
];

export const BOOK_GROUPS: { label: string; ids: string[] }[] = [
  { label: 'Operação', ids: ['envios', 'compras', 'frete', 'programacao_nicho'] },
  { label: 'Financeiro', ids: ['caixa_trw', 'caixa_c6', 'fluxo_caixa'] },
  { label: 'Extras', ids: ['strikes', 'creditos', 'descontos', 'ponto'] },
];

export function bookById(id: string | undefined): Book | undefined {
  return BOOKS.find((b) => b.id === id);
}

/** Dinheiro digitado ("1.234,56", "-74", "R$ 20") para centavos. */
export function parseSignedMoney(value: string): number | null {
  const clean = value.replace(/[R$\s]/g, '');
  if (!clean || clean === '-') return null;
  const negative = clean.startsWith('-');
  const digits = negative ? clean.slice(1) : clean;
  const normalized = digits.includes(',') ? digits.replace(/\./g, '').replace(',', '.') : digits;
  const number = Number(normalized);
  if (!Number.isFinite(number)) return null;
  return Math.round(number * 100) * (negative ? -1 : 1);
}

export function parseDecimal(value: string): number | null {
  const v = value.trim();
  if (!v) return null;
  const number = Number(v.includes(',') ? v.replace(/\./g, '').replace(',', '.') : v);
  return Number.isFinite(number) ? number : null;
}
