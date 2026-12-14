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

export interface SuperFreteClient {
  configured: boolean;
  environment: 'sandbox' | 'production';
  quote(input: QuoteInput): Promise<{ options: FreightOption[]; unavailable: FreightUnavailable[] }>;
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

/** Cotação na SuperFrete (POST /api/v0/calculator). Documentação: developers.superfrete.com. */
export function createSuperFreteClient(config: Config, fetchImpl: typeof fetch = fetch): SuperFreteClient {
  const environment = config.SUPERFRETE_ENV;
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

      let response: Response;
      try {
        response = await fetchImpl(`${BASE_URL[environment]}/api/v0/calculator`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.SUPERFRETE_TOKEN}`,
            'User-Agent': config.SUPERFRETE_USER_AGENT,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            from: { postal_code: from },
            to: { postal_code: to },
            services: config.SUPERFRETE_SERVICES,
            options: { own_hand: false, receipt: false, insurance_value: 0, use_insurance_value: false },
            package: {
              weight: input.weightGrams / 1000,
              length: input.lengthCm,
              width: input.widthCm,
              height: input.heightCm,
            },
          }),
          signal: AbortSignal.timeout(15000),
        });
      } catch {
        throw new AppError(502, 'SUPERFRETE_UNREACHABLE', 'A SuperFrete não respondeu. Tente de novo ou cote manualmente.');
      }

      const body = (await response.json().catch(() => null)) as CalculatorRow[] | { message?: string; errors?: Record<string, string[]> } | null;
      if (response.status === 401) throw new AppError(502, 'SUPERFRETE_TOKEN', 'Token da SuperFrete recusado. Confira o token e o ambiente (sandbox ou produção).');
      if (!response.ok || !Array.isArray(body)) {
        const errors = body && !Array.isArray(body) ? Object.values(body.errors ?? {}).flat() : [];
        const detail = errors[0] ?? (body && !Array.isArray(body) ? body.message : undefined);
        throw new AppError(502, 'SUPERFRETE_ERROR', detail ? `SuperFrete: ${detail}` : 'A SuperFrete não conseguiu cotar este pacote.');
      }

      const options: FreightOption[] = [];
      const unavailable: FreightUnavailable[] = [];
      for (const row of body) {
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
  };
}
