import type { Config } from '../config';
import { AppError } from './db';

/** Opção de frete devolvida pela SuperFrete, já em centavos. */
export interface FreightOption {
  service_id: number;
  service_name: string;
  company_name: string | null;
  total_cents: number;
  delivery_min_days: number | null;
  delivery_max_days: number | null;
}

export interface FreightUnavailable {
  service_id: number;
  service_name: string;
  reason: string;
}

export interface QuoteInput {
  fromCep: string;
  toCep: string;
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface LabelAddress {
  name: string;
  street: string;
  number: string;
  complement?: string | null;
  district: string;
  city: string;
  state: string;
  cep: string;
  email?: string | null;
  phone?: string | null;
  document?: string | null;
}

export interface LabelInput {
  serviceId: number;
  from: LabelAddress;
  to: LabelAddress;
  products: { name: string; quantity: number; unitaryValueCents: number }[];
  weightGrams: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  tag: string;
}

/** Situação da etiqueta na SuperFrete: pending = criada, aguardando pagamento. */
export type LabelStatus = 'pending' | 'released' | 'generated' | 'posted' | 'delivered' | 'canceled';

export interface LabelInfo {
  id: string;
  status: LabelStatus;
  price_cents: number;
  tracking: string | null;
}

export interface SuperFreteClient {
  configured: boolean;
  environment: 'sandbox' | 'production';
  quote(input: QuoteInput): Promise<{ options: FreightOption[]; unavailable: FreightUnavailable[] }>;
  /** Cria a etiqueta no carrinho da SuperFrete (ainda não paga). */
  createLabel(input: LabelInput): Promise<LabelInfo>;
  /** Paga com o saldo da carteira. Sem saldo, devolve paid=false e o motivo. */
  payLabel(id: string): Promise<{ paid: boolean; message?: string }>;
  labelInfo(id: string): Promise<LabelInfo>;
  printUrl(id: string): Promise<string>;
}

const BASE_URL = { sandbox: 'https://sandbox.superfrete.com', production: 'https://api.superfrete.com' } as const;

interface CalculatorRow {
  id?: number;
  name?: string;
  price?: number | string;
  delivery_time?: number;
  delivery_range?: { min?: number; max?: number };
  company?: { name?: string };
  error?: string;
  has_error?: boolean;
}

const digits = (value: string) => value.replace(/\D/g, '');

const cut = (value: string | null | undefined, max: number) => (value ?? '').trim().slice(0, max);

function address(a: LabelAddress, recipient: boolean) {
  return {
    name: cut(a.name, 32),
    address: cut(a.street, 100),
    number: cut(a.number, 10),
    complement: cut(a.complement, 20),
    district: cut(a.district, 60),
    city: cut(a.city, 60),
    state_abbr: cut(a.state, 2).toUpperCase(),
    postal_code: digits(a.cep),
    ...(a.email ? { email: a.email.trim() } : {}),
    ...(a.phone && [10, 11].includes(digits(a.phone).replace(/^55(?=\d{10,11}$)/, '').length) ? { phone: digits(a.phone).replace(/^55(?=\d{10,11}$)/, '') } : {}),
    ...(recipient && a.document ? { document: digits(a.document) } : {}),
  };
}

const STATUSES: LabelStatus[] = ['pending', 'released', 'generated', 'posted', 'delivered', 'canceled'];
const toStatus = (value: unknown): LabelStatus => {
  const v = String(value ?? '').toLowerCase().replace('cancelled', 'canceled');
  return (STATUSES as string[]).includes(v) ? (v as LabelStatus) : 'pending';
};
const toCents = (value: unknown) => Math.round(Number(value ?? 0) * 100) || 0;

/** Integração com a SuperFrete: cotação e etiquetas. Documentação: developers.superfrete.com. */
export function createSuperFreteClient(config: Config, fetchImpl: typeof fetch = fetch): SuperFreteClient {
  const environment = config.SUPERFRETE_ENV;

  async function call(path: string, init: { method?: string; body?: unknown }, unreachable: string) {
    if (!config.SUPERFRETE_TOKEN) {
      throw new AppError(503, 'SUPERFRETE_UNAVAILABLE', 'Integração desligada: configure o token da SuperFrete.');
    }
    let response: Response;
    try {
      response = await fetchImpl(`${BASE_URL[environment]}/api/v0${path}`, {
        method: init.method ?? 'POST',
        headers: {
          Authorization: `Bearer ${config.SUPERFRETE_TOKEN}`,
          'User-Agent': config.SUPERFRETE_USER_AGENT,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new AppError(502, 'SUPERFRETE_UNREACHABLE', unreachable);
    }
    const body = (await response.json().catch(() => null)) as unknown;
    if (response.status === 401) throw new AppError(502, 'SUPERFRETE_TOKEN', 'Token da SuperFrete recusado. Confira o token e o ambiente (sandbox ou produção).');
    return { status: response.status, ok: response.ok, body };
  }

  function errorDetail(body: unknown): string | undefined {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const b = body as { message?: string; error?: string; errors?: Record<string, string[] | string> };
    const first = Object.values(b.errors ?? {}).flat()[0];
    return first ?? b.error ?? b.message;
  }

  function fail(body: unknown, fallback: string): never {
    const detail = errorDetail(body);
    throw new AppError(502, 'SUPERFRETE_ERROR', detail ? `SuperFrete: ${detail}` : fallback);
  }

  return {
    configured: Boolean(config.SUPERFRETE_TOKEN),
    environment,
    async quote(input) {
      if (!config.SUPERFRETE_TOKEN) {
        throw new AppError(503, 'SUPERFRETE_UNAVAILABLE', 'Cotação automática desligada: configure o token da SuperFrete.');
      }
      const from = digits(input.fromCep);
      const to = digits(input.toCep);
      if (from.length !== 8) throw new AppError(422, 'ORIGIN_CEP_REQUIRED', 'Cadastre o CEP de origem em Configurações → Dados da empresa.');
      if (to.length !== 8) throw new AppError(422, 'DESTINATION_CEP_INVALID', 'O CEP de entrega deste pedido é inválido.');

      const { ok, body } = await call(
        '/calculator',
        {
          body: {
            from: { postal_code: from },
            to: { postal_code: to },
            services: config.SUPERFRETE_SERVICES,
            options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
            package: { weight: input.weightGrams / 1000, length: input.lengthCm, width: input.widthCm, height: input.heightCm },
          },
        },
        'A SuperFrete não respondeu. Tente de novo ou cote manualmente.',
      );
      if (!ok || !Array.isArray(body)) fail(body, 'A SuperFrete não conseguiu cotar este pacote.');

      const options: FreightOption[] = [];
      const unavailable: FreightUnavailable[] = [];
      for (const row of body as CalculatorRow[]) {
        const price = Number(row.price);
        if (row.error || row.has_error || !Number.isFinite(price) || price <= 0) {
          unavailable.push({ service_id: Number(row.id ?? 0), service_name: row.name ?? 'Serviço', reason: row.error ?? 'Indisponível para este pacote.' });
          continue;
        }
        options.push({
          service_id: Number(row.id ?? 0),
          service_name: row.name ?? 'Serviço',
          company_name: row.company?.name ?? null,
          total_cents: Math.round(price * 100),
          delivery_min_days: row.delivery_range?.min ?? row.delivery_time ?? null,
          delivery_max_days: row.delivery_range?.max ?? row.delivery_time ?? null,
        });
      }
      options.sort((a, b) => a.total_cents - b.total_cents);
      return { options, unavailable };
    },

    async createLabel(input) {
      const { ok, body } = await call(
        '/cart',
        {
          body: {
            from: address(input.from, false),
            to: address(input.to, true),
            service: input.serviceId,
            products: input.products.map((p) => ({ name: cut(p.name, 100), quantity: p.quantity, unitary_value: Math.max(p.unitaryValueCents, 1) / 100 })),
            volumes: { weight: input.weightGrams / 1000, length: input.lengthCm, width: input.widthCm, height: input.heightCm },
            options: { insurance_value: null, use_insurance_value: false, receipt: false, own_hand: false, tags: [{ tag: input.tag }] },
            platform: 'Alta Decants',
          },
        },
        'A SuperFrete não respondeu. Tente de novo em instantes.',
      );
      const b = body as { id?: string; price?: number; status?: string; self_tracking?: string } | null;
      if (!ok || !b?.id) fail(body, 'A SuperFrete não aceitou a etiqueta.');
      return { id: b.id, status: toStatus(b.status), price_cents: toCents(b.price), tracking: null };
    },

    async payLabel(id) {
      const { ok, status, body } = await call('/checkout', { body: { orders: [id] } }, 'A SuperFrete não respondeu ao pagamento. Tente de novo.');
      if (ok && (body as { success?: boolean } | null)?.success !== false) return { paid: true };
      if (status === 409 || (status >= 400 && status < 500)) return { paid: false, message: errorDetail(body) ?? 'A SuperFrete recusou o pagamento da etiqueta.' };
      fail(body, 'A SuperFrete não conseguiu pagar a etiqueta.');
    },

    async labelInfo(id) {
      const { ok, body } = await call(`/order/info/${encodeURIComponent(id)}`, { method: 'GET' }, 'A SuperFrete não respondeu. Tente de novo.');
      const b = body as { id?: string; status?: string; price?: number; tracking?: string } | null;
      if (!ok || !b) fail(body, 'Etiqueta não encontrada na SuperFrete.');
      return { id: b.id ?? id, status: toStatus(b.status), price_cents: toCents(b.price), tracking: b.tracking?.trim() || null };
    },

    async printUrl(id) {
      const { ok, body } = await call('/tag/print', { body: { orders: [id] } }, 'A SuperFrete não respondeu. Tente de novo.');
      const url = (body as { url?: string } | null)?.url;
      if (!ok || !url) fail(body, 'A SuperFrete não devolveu o PDF da etiqueta.');
      return url;
    },
  };
}
