import { createHash } from 'node:crypto';
import type pg from 'pg';
import {
  DEFAULT_PAYMENT_VALUES,
  DEFAULT_PRODUCTION_VALUES,
  IMPORT_FIELDS,
  type ImportConfig,
  importConfigSchema,
  isValidCpf,
  maskCpf,
  normalizeHeader,
  onlyDigits,
  parseMoneyToCents,
  suggestMapping,
} from '@alta/shared';
import type { CpfVault } from '../lib/crypto';
import { AppError, type Db, withTx } from '../lib/db';
import { extractControls } from './controls';
import { type ParsedSheet, parseWorkbook, sheetsSummary } from './parser';

type RowResult = 'created' | 'updated' | 'ignored' | 'protected' | 'error';

interface RowOutcome {
  row: number;
  result: RowResult;
  messages: string[];
  summary: Record<string, unknown>;
  targetId?: string | null;
}

interface StoredSheet {
  name: string;
  rows: ParsedSheet['rows'];
}

export interface ImportReport {
  totals: Record<RowResult | 'total', number>;
  rows: Omit<RowOutcome, 'targetId'>[];
  unmapped_values: { payment_status: string[]; production_status: string[] };
  unlinked_customers: string[];
  file_already_imported: boolean;
  /** Importação de controles: registros por aba da planilha. */
  sheets?: Record<string, number>;
}

const nameKey = (value: string) => normalizeHeader(value);

function parseDate(value: string | undefined): string | null | 'invalid' {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(value);
  if (br) {
    const year = br[3]!.length === 2 ? `20${br[3]}` : br[3];
    return `${year}-${br[2]!.padStart(2, '0')}-${br[1]!.padStart(2, '0')}`;
  }
  return 'invalid';
}

function parseNumber(value: string | undefined): number | null | 'invalid' {
  if (!value) return null;
  const cleaned = value.replace(/ml/i, '').replace(/\s/g, '');
  const normalized = cleaned.includes(',') ? cleaned.replace(/\./g, '').replace(',', '.') : cleaned;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 'invalid';
}

const PERFUME_TYPES: Record<string, string> = { arabe: 'arabe', arabes: 'arabe', nicho: 'nicho', designer: 'designer', dsgnr: 'designer', nacional: 'nacional' };
const TRUTHY = /^(true|sim|s|x|1|verdadeiro|ok)$/i;

const UF_BY_NAME: Record<string, string> = {
  acre: 'AC', alagoas: 'AL', amapa: 'AP', amazonas: 'AM', bahia: 'BA', ceara: 'CE', 'distrito federal': 'DF', 'espirito santo': 'ES',
  goias: 'GO', maranhao: 'MA', 'mato grosso': 'MT', 'mato grosso do sul': 'MS', 'minas gerais': 'MG', para: 'PA', paraiba: 'PB',
  parana: 'PR', pernambuco: 'PE', piaui: 'PI', 'rio de janeiro': 'RJ', 'rio grande do norte': 'RN', 'rio grande do sul': 'RS',
  rondonia: 'RO', roraima: 'RR', 'santa catarina': 'SC', 'sao paulo': 'SP', sergipe: 'SE', tocantins: 'TO',
};
const UFS = new Set(Object.values(UF_BY_NAME));

function toUf(value: string | undefined): string | null {
  if (!value) return null;
  const upper = value.trim().toUpperCase();
  if (UFS.has(upper)) return upper;
  return UF_BY_NAME[normalizeHeader(value)] ?? null;
}

/** Pagamento "COBRADO 30/10" (ou só a data) vira Cobrado com a data da cobrança. */
function chargedDate(raw: string, saleDate: string | null): string | null {
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const m = /^cobrado\s+(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/i.exec(value);
  if (!m) return null;
  const year = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : (saleDate ?? new Date().toISOString()).slice(0, 4);
  return `${year}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
}

export class ImportService {
  constructor(
    private readonly db: Db,
    private readonly vault: CpfVault,
  ) {}

  async upload(buffer: Buffer, fileName: string, actorId: string) {
    const sheets = await parseWorkbook(buffer);
    const fileHash = createHash('sha256').update(buffer).digest('hex');
    const {
      rows: [batch],
    } = await this.db.query(
      `insert into public.import_batches (file_name, file_hash, sheets, raw_rows, total_rows, created_by)
       values ($1, $2, $3, $4, $5, $6)
       returning id, file_name, file_hash, sheets, status, total_rows, created_at`,
      [
        fileName,
        fileHash,
        JSON.stringify(sheetsSummary(sheets)),
        JSON.stringify(sheets.map((s): StoredSheet => ({ name: s.name, rows: s.rows }))),
        sheets.reduce((sum, s) => sum + s.rows.length, 0),
        actorId,
      ],
    );
    const {
      rows: [previous],
    } = await this.db.query(`select committed_at from public.import_batches where file_hash = $1 and status = 'committed' order by committed_at desc limit 1`, [fileHash]);
    return {
      ...batch,
      already_imported_at: previous?.committed_at ?? null,
      suggestions: {
        customers: Object.fromEntries(sheets.map((s) => [s.name, suggestMapping('customers', s.headers)])),
        sales: Object.fromEntries(sheets.map((s) => [s.name, suggestMapping('sales', s.headers)])),
      },
    };
  }

  /** Simula a importação sem gravar nada: mesmo código da confirmação, em transação desfeita. */
  async validate(batchId: string, rawConfig: unknown): Promise<ImportReport> {
    const config = this.parseConfig(rawConfig);
    const client = await this.db.connect();
    try {
      await client.query('begin');
      const batch = await this.loadBatch(client, batchId);
      const report = await this.run(client, batch, config, batchId);
      await client.query('rollback');
      await this.db.query(`update public.import_batches set kind = $2, sheet_name = $3, mapping = $4, value_maps = $5, options = $6, status = 'validated' where id = $1`, [
        batchId,
        config.kind,
        config.sheet,
        JSON.stringify(config.mapping),
        JSON.stringify(config.value_maps),
        JSON.stringify(config.options),
      ]);
      return report;
    } catch (error) {
      await client.query('rollback').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async commit(batchId: string, actorId: string, rawConfig: unknown): Promise<ImportReport> {
    const config = this.parseConfig(rawConfig);
    return withTx(this.db, async (client) => {
      const batch = await this.loadBatch(client, batchId);
      const report = await this.run(client, batch, config, batchId, actorId);
      for (const outcome of report.rows) {
        await client.query(
          `insert into public.import_rows (batch_id, sheet_row, result, messages, summary) values ($1, $2, $3, $4, $5)`,
          [batchId, outcome.row, outcome.result, outcome.messages, JSON.stringify(outcome.summary)],
        );
      }
      // Dados brutos saem do banco assim que deixam de ser necessários (minimização — LGPD).
      await client.query(
        `update public.import_batches set status = 'committed', committed_at = now(), raw_rows = null, kind = $2, sheet_name = $3,
           mapping = $4, value_maps = $5, options = $6, total_rows = $7, created_count = $8, updated_count = $9,
           ignored_count = $10, protected_count = $11, error_count = $12
         where id = $1`,
        [
          batchId, config.kind, config.sheet, JSON.stringify(config.mapping), JSON.stringify(config.value_maps), JSON.stringify(config.options),
          report.totals.total, report.totals.created, report.totals.updated, report.totals.ignored, report.totals.protected, report.totals.error,
        ],
      );
      await client.query(
        `insert into public.audit_logs (actor_id, actor_role, action, entity, entity_id, after_data) values ($1, 'admin', 'import_commit', 'import_batches', $2, $3)`,
        [actorId, batchId, JSON.stringify(report.totals)],
      );
      return report;
    });
  }

  async discard(batchId: string) {
    const { rowCount } = await this.db.query(
      `update public.import_batches set status = 'discarded', raw_rows = null where id = $1 and status in ('uploaded', 'validated')`,
      [batchId],
    );
    if (!rowCount) throw new AppError(409, 'INVALID_STATE', 'Esta importação não pode mais ser descartada.');
  }

  private parseConfig(raw: unknown): ImportConfig {
    const parsed = importConfigSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'VALIDATION', 'Configuração de importação inválida.', parsed.error.issues);
    }
    const missing = Object.entries(IMPORT_FIELDS[parsed.data.kind])
      .filter(([field, def]) => def.required && !parsed.data.mapping[field])
      .map(([, def]) => def.label);
    if (missing.length) {
      throw new AppError(400, 'MAPPING_INCOMPLETE', `Mapeie os campos obrigatórios: ${missing.join(', ')}.`);
    }
    if (parsed.data.kind === 'sales' && !parsed.data.mapping.customer_name && !parsed.data.mapping.customer_cpf) {
      throw new AppError(400, 'MAPPING_INCOMPLETE', 'Mapeie o nome ou o CPF do cliente.');
    }
    return parsed.data;
  }

  private async loadBatch(client: pg.PoolClient, batchId: string) {
    const {
      rows: [batch],
    } = await client.query(`select id, status, file_hash, raw_rows from public.import_batches where id = $1 for no key update`, [batchId]);
    if (!batch) throw new AppError(404, 'NOT_FOUND', 'Importação não encontrada.');
    if (!['uploaded', 'validated'].includes(batch.status) || !batch.raw_rows) {
      throw new AppError(409, 'INVALID_STATE', 'Esta importação já foi concluída ou descartada.');
    }
    return batch as { id: string; file_hash: string; raw_rows: StoredSheet[] };
  }

  private async run(client: pg.PoolClient, batch: { file_hash: string; raw_rows: StoredSheet[] }, config: ImportConfig, batchId: string, actorId?: string): Promise<ImportReport> {
    if (config.kind === 'controls') return this.runControls(client, batch, batchId, actorId);
    const sheet = batch.raw_rows.find((s) => s.name === config.sheet);
    if (!sheet) throw new AppError(400, 'SHEET_NOT_FOUND', 'Aba não encontrada na planilha.');

    const {
      rows: [previous],
    } = await client.query(`select 1 from public.import_batches where file_hash = $1 and status = 'committed' limit 1`, [batch.file_hash]);

    const report: ImportReport = {
      totals: { total: sheet.rows.length, created: 0, updated: 0, ignored: 0, protected: 0, error: 0 },
      rows: [],
      unmapped_values: { payment_status: [], production_status: [] },
      unlinked_customers: [],
      file_already_imported: Boolean(previous),
    };

    const unmappedPayment = new Set<string>();
    const unmappedProduction = new Set<string>();
    const unlinked = new Set<string>();
    const occurrences = new Map<string, number>();

    for (const { row, values } of sheet.rows) {
      const get = (field: string) => {
        const header = config.mapping[field];
        return header ? values[header]?.trim() || undefined : undefined;
      };
      // Linha só com caixas de marcar desmarcadas (ex.: APC = false) é sobra da planilha, não um registro.
      if (Object.values(values).every((v) => /^(false)?$/i.test(v.trim()))) {
        report.totals.ignored += 1;
        report.rows.push({ row, result: 'ignored', messages: ['Linha vazia na planilha.'], summary: {} });
        continue;
      }
      let outcome: RowOutcome;
      // Savepoint por linha: um erro não invalida as demais.
      await client.query('savepoint import_row');
      try {
        outcome =
          config.kind === 'customers'
            ? await this.processCustomer(client, row, get, batchId)
            : await this.processSale(client, row, get, config, batchId, actorId, { unmappedPayment, unmappedProduction, unlinked, occurrences });
        await client.query('release savepoint import_row');
      } catch (error) {
        await client.query('rollback to savepoint import_row');
        outcome = { row, result: 'error', messages: [(error as Error).message], summary: {} };
      }
      report.totals[outcome.result] += 1;
      report.rows.push({ row: outcome.row, result: outcome.result, messages: outcome.messages, summary: outcome.summary });
    }

    report.unmapped_values = { payment_status: [...unmappedPayment], production_status: [...unmappedProduction] };
    report.unlinked_customers = [...unlinked];
    return report;
  }

  private async processCustomer(client: pg.PoolClient, row: number, get: (f: string) => string | undefined, batchId: string): Promise<RowOutcome> {
    const name = get('full_name');
    const cpfRaw = get('cpf');
    const email = get('email')?.toLowerCase();
    const phone = onlyDigits(get('phone')) || undefined;
    if (!name || name.length < 2) {
      return { row, result: 'error', messages: ['Nome do cliente ausente.'], summary: {} };
    }
    const messages: string[] = [];
    let cpf: string | undefined;
    if (cpfRaw) {
      if (isValidCpf(cpfRaw)) cpf = onlyDigits(cpfRaw);
      else return { row, result: 'error', messages: ['CPF inválido.'], summary: { name } };
    } else {
      messages.push('Sem CPF: vínculo com a conta dependerá de conferência manual.');
    }
    const summary = { name, cpf: cpf ? maskCpf(cpf) : null };
    const address = this.readAddress(get, name, messages);

    const existing = await this.findCustomer(client, { cpf, email, name });
    if (existing?.user_id) {
      return { row, result: 'ignored', messages: ['Cliente já possui conta; cadastro mantido no sistema.'], summary, targetId: existing.id };
    }
    if (existing) {
      const { rowCount } = await client.query(
        `update public.customers set email = coalesce(email, $2), phone = coalesce(phone, $3), cpf_masked = coalesce(cpf_masked, $4)
          where id = $1 and ((email is null and $2::text is not null) or (phone is null and $3::text is not null) or (cpf_masked is null and $4::text is not null))`,
        [existing.id, email ?? null, phone ?? null, cpf ? maskCpf(cpf) : null],
      );
      if (cpf) await this.saveCpf(client, existing.id, cpf);
      const addressAdded = address ? await this.saveAddress(client, existing.id, address) : false;
      if (addressAdded) messages.push('Endereço cadastrado.');
      return rowCount || addressAdded
        ? { row, result: 'updated', messages: [...messages, 'Dados complementados no registro importado.'], summary, targetId: existing.id }
        : { row, result: 'ignored', messages: ['Registro já importado, sem alterações.'], summary, targetId: existing.id };
    }

    const {
      rows: [created],
    } = await client.query(
      `insert into public.customers (full_name, normalized_name, email, phone, cpf_masked, status, source, import_batch_id)
       values ($1, public.normalize_name($1), $2, $3, $4, 'imported', 'import', $5) returning id`,
      [name, email ?? null, phone ?? null, cpf ? maskCpf(cpf) : null, batchId],
    );
    if (cpf) await this.saveCpf(client, created.id, cpf);
    if (address) await this.saveAddress(client, created.id, address);
    return { row, result: 'created', messages, summary, targetId: created.id };
  }

  private readAddress(get: (f: string) => string | undefined, name: string, messages: string[]) {
    const raw = { cep: get('cep'), street: get('street'), number: get('number'), complement: get('complement'), neighborhood: get('neighborhood'), city: get('city'), state: get('state') };
    if (!Object.values(raw).some(Boolean)) return null;
    const cep = onlyDigits(raw.cep);
    const state = toUf(raw.state);
    const missing = [
      cep.length !== 8 && 'CEP',
      !raw.street && 'endereço',
      !raw.number && 'número',
      !raw.neighborhood && 'bairro',
      !raw.city && 'cidade',
      !state && 'estado',
    ].filter(Boolean);
    if (missing.length) {
      messages.push(`Endereço não importado: falta ou é inválido ${missing.join(', ')}.`);
      return null;
    }
    return { recipient_name: name, cep, street: raw.street!, number: raw.number!, complement: raw.complement ?? null, neighborhood: raw.neighborhood!, city: raw.city!, state: state! };
  }

  /** Grava o endereço só se o cliente ainda não tem um ativo (o cadastrado no sistema prevalece). */
  private async saveAddress(client: pg.PoolClient, customerId: string, a: NonNullable<ReturnType<ImportService['readAddress']>>) {
    const { rowCount } = await client.query(
      `insert into public.customer_addresses (customer_id, recipient_name, cep, street, number, complement, neighborhood, city, state)
       select $1, $2, $3, $4, $5, $6, $7, $8, $9
        where not exists (select 1 from public.customer_addresses where customer_id = $1 and is_active)`,
      [customerId, a.recipient_name, a.cep, a.street, a.number, a.complement, a.neighborhood, a.city, a.state],
    );
    return Boolean(rowCount);
  }

  private async saveCpf(client: pg.PoolClient, customerId: string, cpf: string) {
    await client.query(
      `insert into public.customer_secrets (customer_id, cpf_hash, cpf_encrypted, has_account) values ($1, $2, $3, false)
       on conflict (customer_id) do nothing`,
      [customerId, this.vault.hash(cpf), this.vault.encrypt(cpf)],
    );
  }

  /**
   * Localiza o cliente. CPF é a chave forte e pode alcançar contas;
   * nome e e-mail só alcançam registros importados, evitando atribuir estoque a um homônimo.
   */
  private async findCustomer(client: pg.PoolClient, input: { cpf?: string; email?: string; name?: string }): Promise<{ id: string; user_id: string | null } | null> {
    if (input.cpf) {
      const { rows } = await client.query(
        `select c.id, c.user_id from public.customer_secrets s join public.customers c on c.id = s.customer_id
          where s.cpf_hash = $1 and s.active order by s.has_account desc limit 1`,
        [this.vault.hash(input.cpf)],
      );
      if (rows[0]) return rows[0];
    }
    const resolveMerged = async (id: string, mergedInto: string | null) => {
      if (!mergedInto) return { id, user_id: null };
      const { rows } = await client.query(`select id, user_id from public.customers where id = $1`, [mergedInto]);
      return rows[0];
    };
    if (input.email) {
      const { rows } = await client.query(
        `select id, merged_into_id from public.customers where lower(email) = $1 and source = 'import' order by created_at limit 2`,
        [input.email],
      );
      if (rows.length === 1) return resolveMerged(rows[0].id, rows[0].merged_into_id);
    }
    if (input.name) {
      const { rows } = await client.query(
        `select id, merged_into_id from public.customers where normalized_name = public.normalize_name($1) and source = 'import' order by created_at limit 2`,
        [input.name],
      );
      if (rows.length > 1) {
        throw new Error(`Nome "${input.name}" corresponde a mais de um cliente importado. Informe o CPF na planilha.`);
      }
      if (rows.length === 1) return resolveMerged(rows[0].id, rows[0].merged_into_id);
    }
    return null;
  }

  private async processSale(
    client: pg.PoolClient,
    row: number,
    get: (f: string) => string | undefined,
    config: ImportConfig,
    batchId: string,
    actorId: string | undefined,
    ctx: { unmappedPayment: Set<string>; unmappedProduction: Set<string>; unlinked: Set<string>; occurrences: Map<string, number> },
  ): Promise<RowOutcome> {
    const customerName = get('customer_name');
    const cpfRaw = get('customer_cpf');
    const productName = get('product_name');
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!productName) errors.push('Perfume ausente.');
    if (!customerName && !cpfRaw) errors.push('Cliente ausente.');
    let cpf: string | undefined;
    if (cpfRaw) {
      if (isValidCpf(cpfRaw)) cpf = onlyDigits(cpfRaw);
      else errors.push('CPF inválido.');
    }

    const pricePerMl = get('price_per_ml') ? parseMoneyToCents(get('price_per_ml')!) : null;
    const quantityValue = parseNumber(get('quantity'));
    const volumeValue = parseNumber(get('volume_ml'));
    let amount = parseMoneyToCents(get('amount_paid') ?? '');
    if (amount === null && !get('amount_paid') && (config.mapping.price_per_ml || config.mapping.shipping_cost)) {
      // TOTAL vazio: mesma fórmula da planilha, (R$/ml × ml) + custo, com célula vazia valendo 0.
      const ml = typeof volumeValue === 'number' ? volumeValue : 0;
      amount = Math.round((pricePerMl ?? 0) * ml) + (get('shipping_cost') ? (parseMoneyToCents(get('shipping_cost')!) ?? 0) : 0);
      warnings.push('Total vazio na planilha: calculado por R$/ml × ml + custo.');
    }
    if (amount === null) errors.push('Valor total inválido.');
    if (quantityValue === 'invalid') errors.push('Quantidade inválida.');
    if (volumeValue === 'invalid') errors.push('Volume inválido.');
    const saleDate = parseDate(get('sale_date'));
    if (saleDate === 'invalid') errors.push('Data inválida.');

    const paymentRaw = get('payment_status') ?? '';
    const productionRaw = get('production_status') ?? '';
    const paymentKey = nameKey(paymentRaw);
    const productionKey = nameKey(productionRaw);
    const chargedOn = config.value_maps.payment_status[paymentRaw] ? null : chargedDate(paymentRaw, saleDate === 'invalid' ? null : saleDate);
    const paymentStatus = config.value_maps.payment_status[paymentRaw] ?? DEFAULT_PAYMENT_VALUES[paymentKey] ?? (chargedOn ? 'charged' : undefined);
    const productionStatus = config.value_maps.production_status[productionRaw] ?? DEFAULT_PRODUCTION_VALUES[productionKey];
    if (!paymentStatus) {
      if (paymentRaw) ctx.unmappedPayment.add(paymentRaw);
      errors.push(paymentRaw ? `Status de pagamento desconhecido: "${paymentRaw}".` : 'Status de pagamento ausente.');
    }
    if (!productionStatus) {
      if (productionRaw) ctx.unmappedProduction.add(productionRaw);
      errors.push(productionRaw ? `Status de produção desconhecido: "${productionRaw}".` : 'Status de produção ausente.');
    }

    const typeRaw = get('perfume_type');
    const perfumeType = typeRaw ? (PERFUME_TYPES[nameKey(typeRaw)] ?? null) : null;
    if (typeRaw && !perfumeType) warnings.push(`Tipo desconhecido: "${typeRaw}" (deixado em branco).`);
    const apc = TRUTHY.test(get('apc') ?? '');
    const shippingCost = get('shipping_cost') ? parseMoneyToCents(get('shipping_cost')!) : null;
    const costPerMl = get('cost_per_ml') ? parseMoneyToCents(get('cost_per_ml')!) : null;
    const notes = get('notes') ?? null;
    const extra = { perfume_type: perfumeType, apc, shipping_cost_cents: shippingCost, cost_per_ml_cents: costPerMl, charged_on: paymentStatus === 'charged' ? chargedOn : null, notes };

    const summary = { customer: customerName ?? (cpf ? maskCpf(cpf) : null), product: productName, amount_cents: amount };
    if (errors.length) {
      return { row, result: 'error', messages: errors, summary };
    }

    let quantity = typeof quantityValue === 'number' ? Math.round(quantityValue) : 1;
    let volume = typeof volumeValue === 'number' ? volumeValue : null;
    if (config.options.quantity_is_volume) {
      volume = typeof quantityValue === 'number' ? quantityValue : volume;
      quantity = 1;
    }
    if (quantity < 1) {
      return { row, result: 'error', messages: ['Quantidade precisa ser ao menos 1.'], summary };
    }

    let customer = await this.findCustomer(client, { cpf, name: customerName });
    if (!customer) {
      if (!customerName) {
        return { row, result: 'error', messages: ['CPF sem cliente correspondente e sem nome na planilha.'], summary };
      }
      const {
        rows: [created],
      } = await client.query(
        `insert into public.customers (full_name, normalized_name, cpf_masked, status, source, import_batch_id)
         values ($1, public.normalize_name($1), $2, 'imported', 'import', $3) returning id, user_id`,
        [customerName, cpf ? maskCpf(cpf) : null, batchId],
      );
      if (cpf) await this.saveCpf(client, created.id, cpf);
      customer = created;
    }
    if (!customer!.user_id) ctx.unlinked.add(customerName ?? maskCpf(cpf!));

    // Chave estável entre importações, baseada na identidade da planilha.
    const identity = cpf ? this.vault.hash(cpf) : nameKey(customerName!);
    const externalRef = get('external_ref');
    const baseKey = externalRef
      ? `ref|${externalRef}`
      : ['sale', identity, saleDate ?? '', nameKey(productName!), volume ?? '', quantity, amount].join('|');
    const occurrence = (ctx.occurrences.get(baseKey) ?? 0) + 1;
    ctx.occurrences.set(baseKey, occurrence);
    if (occurrence > 1) {
      if (externalRef) {
        return { row, result: 'error', messages: [`Identificador "${externalRef}" repetido na planilha.`], summary };
      }
      if (config.options.skip_file_duplicates) {
        return { row, result: 'ignored', messages: ['Linha idêntica a outra da planilha; ignorada pela opção escolhida.'], summary };
      }
      warnings.push('Possível duplicidade: linha idêntica a outra da planilha, importada como unidade separada.');
    }
    const dedupeKey = createHash('sha256').update(`${baseKey}|${occurrence}`).digest('hex');

    const {
      rows: [catalog],
    } = await client.query(`select id from public.products where public.normalize_name(name) = public.normalize_name($1) limit 1`, [productName]);

    const {
      rows: [existing],
    } = await client.query(
      `select s.*, exists (select 1 from public.reservations r where r.stock_item_id = s.id and r.status = 'active') as reserved,
              exists (select 1 from public.order_items i where i.stock_item_id = s.id) as in_order
         from public.stock_items s where s.dedupe_key = $1 for no key update`,
      [dedupeKey],
    );

    if (existing) {
      // Campos novos (tipo, APC, custo, R$/ml de custo, obs, data da cobrança) são só descritivos:
      // preenchidos quando ainda vazios, mesmo em itens já movimentados no sistema.
      const enrich = await client.query(
        `update public.stock_items set
           perfume_type = coalesce(perfume_type, $2), apc = apc or $3, shipping_cost_cents = coalesce(shipping_cost_cents, $4),
           cost_per_ml_cents = coalesce(cost_per_ml_cents, $5), notes = coalesce(notes, $6),
           charged_on = coalesce(charged_on, case when payment_status = 'charged' then $7::date end)
         where id = $1 and (
           (perfume_type is null and $2::text is not null) or (not apc and $3) or (shipping_cost_cents is null and $4::int is not null)
           or (cost_per_ml_cents is null and $5::int is not null) or (notes is null and $6::text is not null)
           or (charged_on is null and payment_status = 'charged' and $7::date is not null))`,
        [existing.id, extra.perfume_type, extra.apc, extra.shipping_cost_cents, extra.cost_per_ml_cents, extra.notes, extra.charged_on],
      );
      if (enrich.rowCount) warnings.push('Campos da planilha preenchidos (tipo, APC, custo, obs).');
      const changed =
        existing.payment_status !== paymentStatus ||
        existing.production_status !== productionStatus ||
        existing.amount_paid_cents !== amount ||
        Number(existing.volume_ml ?? 0) !== Number(volume ?? 0) ||
        existing.quantity !== quantity;
      if (!changed) {
        return enrich.rowCount
          ? { row, result: 'updated', messages: warnings, summary, targetId: existing.id }
          : { row, result: 'ignored', messages: ['Registro já importado, sem alterações.'], summary, targetId: existing.id };
      }
      // Movimentações feitas no sistema prevalecem sobre a planilha.
      if (existing.system_managed || existing.reserved || existing.in_order) {
        return {
          row,
          result: enrich.rowCount ? 'updated' : 'protected',
          messages: [...warnings, 'Item com movimentação no sistema: pagamento, situação e valor não foram sobrescritos.'],
          summary,
          targetId: existing.id,
        };
      }
      const before = { payment_status: existing.payment_status, production_status: existing.production_status, amount_paid_cents: existing.amount_paid_cents };
      await client.query(
        `update public.stock_items set payment_status = $2, production_status = $3, amount_paid_cents = $4, volume_ml = $5, quantity = $6,
           price_per_ml_cents = $7, import_batch_id = $8 where id = $1`,
        [existing.id, paymentStatus, productionStatus, amount, volume, quantity, pricePerMl, batchId],
      );
      await client.query(
        `insert into public.stock_movements (stock_item_id, type, before_state, after_state, import_batch_id, actor_id, actor_role, reason)
         values ($1, 'import_updated', $2, $3, $4, $5, 'admin', 'Atualização por importação')`,
        [existing.id, JSON.stringify(before), JSON.stringify({ payment_status: paymentStatus, production_status: productionStatus, amount_paid_cents: amount }), batchId, actorId ?? null],
      );
      return { row, result: 'updated', messages: warnings, summary, targetId: existing.id };
    }

    const {
      rows: [created],
    } = await client.query(
      `insert into public.stock_items (customer_id, product_id, product_name, brand_name, volume_ml, quantity, price_per_ml_cents,
         amount_paid_cents, payment_status, production_status, sale_date, external_ref, dedupe_key, import_batch_id,
         perfume_type, apc, shipping_cost_cents, cost_per_ml_cents, charged_on, notes)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20) returning id`,
      [customer!.id, catalog?.id ?? null, productName, get('brand_name') ?? null, volume, quantity, pricePerMl, amount, paymentStatus, productionStatus, saleDate, externalRef ?? null, dedupeKey, batchId,
        extra.perfume_type, extra.apc, extra.shipping_cost_cents, extra.cost_per_ml_cents, extra.charged_on, extra.notes],
    );
    await client.query(
      `insert into public.stock_movements (stock_item_id, type, after_state, import_batch_id, actor_id, actor_role, reason)
       values ($1, 'import_created', $2, $3, $4, 'admin', 'Criado por importação')`,
      [created.id, JSON.stringify({ payment_status: paymentStatus, production_status: productionStatus, amount_paid_cents: amount }), batchId, actorId ?? null],
    );
    return { row, result: 'created', messages: warnings, summary, targetId: created.id };
  }

  /** Abas de controle → public.sheet_records. A mesma linha da planilha nunca entra duas vezes. */
  private async runControls(client: pg.PoolClient, batch: { file_hash: string; raw_rows: StoredSheet[] }, batchId: string, actorId?: string): Promise<ImportReport> {
    const extraction = extractControls(batch.raw_rows);
    const {
      rows: [previous],
    } = await client.query(`select 1 from public.import_batches where file_hash = $1 and status = 'committed' and kind = 'controls' limit 1`, [batch.file_hash]);
    const report: ImportReport = {
      totals: { total: 0, created: 0, updated: 0, ignored: 0, protected: 0, error: 0 },
      rows: [],
      unmapped_values: { payment_status: [], production_status: [] },
      unlinked_customers: [],
      file_already_imported: Boolean(previous),
      sheets: extraction.sheets,
    };
    const add = (outcome: Omit<RowOutcome, 'targetId'>) => {
      report.totals.total += 1;
      report.totals[outcome.result] += 1;
      report.rows.push(outcome);
    };
    const occurrences = new Map<string, number>();

    for (const record of extraction.records) {
      const base = `ctl|${record.book}|${JSON.stringify(record.data)}`;
      const occurrence = (occurrences.get(base) ?? 0) + 1;
      occurrences.set(base, occurrence);
      const importKey = createHash('sha256').update(`${base}|${occurrence}`).digest('hex');
      const label = Object.values(record.data).filter((v) => typeof v === 'string' && v).slice(0, 3).join(' · ');
      const summary = { aba: record.sheet, registro: label };
      await client.query('savepoint import_row');
      try {
        const { rowCount } = await client.query(
          `insert into public.sheet_records (book, data, import_key, import_batch_id, created_by) values ($1, $2, $3, $4, $5)
           on conflict (import_key) do nothing`,
          [record.book, JSON.stringify(record.data), importKey, batchId, actorId ?? null],
        );
        await client.query('release savepoint import_row');
        add(rowCount ? { row: record.row, result: 'created', messages: [], summary } : { row: record.row, result: 'ignored', messages: ['Já importado.'], summary });
      } catch (error) {
        await client.query('rollback to savepoint import_row');
        add({ row: record.row, result: 'error', messages: [(error as Error).message], summary });
      }
    }

    // R$/ml de custo (aba Vendas - DesAra) nas vendas importadas que ainda não têm
    let missingSales = 0;
    for (const hint of extraction.costHints) {
      const { rowCount } = await client.query(
        `update public.stock_items s set cost_per_ml_cents = $1
           from public.customers c
          where c.id = s.customer_id and s.cost_per_ml_cents is null
            and c.normalized_name = public.normalize_name($2)
            and s.sale_date is not distinct from $3::date
            and public.normalize_name(s.product_name) = public.normalize_name($4)
            and ($5::numeric is null or s.volume_ml = $5::numeric)`,
        [hint.costPerMlCents, hint.customer, hint.date, hint.product, hint.volume],
      );
      const summary = { aba: hint.sheet, registro: `${hint.customer} · ${hint.product}` };
      if (rowCount) add({ row: hint.row, result: 'updated', messages: ['R$/ml de custo preenchido na venda.'], summary });
      else missingSales += 1;
    }
    if (missingSales) {
      add({
        row: 0,
        result: 'ignored',
        messages: [`${missingSales} linhas da aba Vendas - DesAra sem venda correspondente (ou já com R$/ml de custo). Importe a aba VENDAS antes para aproveitar o custo.`],
        summary: { aba: 'Vendas - DesAra', registro: 'R$/ml de custo' },
      });
    }

    if (extraction.nichoMetaCents !== null) {
      const { rowCount } = await client.query(`update public.settings set value = $2, updated_by = $3, updated_at = now() where key = $1 and value <> $2`, [
        'controles.nicho_meta_cents',
        JSON.stringify(extraction.nichoMetaCents),
        actorId ?? null,
      ]);
      add({
        row: 0,
        result: rowCount ? 'updated' : 'ignored',
        messages: [rowCount ? 'Meta da Programação Nicho atualizada.' : 'Meta da Programação Nicho já era a mesma.'],
        summary: { aba: 'Programação Nicho', registro: 'META' },
      });
    }
    return report;
  }
}
