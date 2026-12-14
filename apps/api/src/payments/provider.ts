import { randomUUID } from 'node:crypto';
import type { Config } from '../config';

export interface CreateCheckoutInput {
  orderNsu: string;
  amountCents: number;
  description: string;
  redirectUrl: string;
  webhookUrl: string;
  expiresAt: Date;
  customer: { name: string; email?: string | null; phone?: string | null };
  assuredInstallments?: number | null;
}

export interface CheckoutLink {
  url: string;
  slug?: string | null;
  raw: unknown;
}

export interface PaymentCheckInput {
  orderNsu: string;
  transactionNsu: string;
  slug: string;
}

export interface PaymentCheckResult {
  paid: boolean;
  amountCents: number;
  paidAmountCents: number;
  installments: number;
  captureMethod: string | null;
  raw: unknown;
}

export interface PaymentProvider {
  readonly name: string;
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutLink>;
  checkPayment(input: PaymentCheckInput): Promise<PaymentCheckResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

/**
 * InfinitePay — Checkout Integrado (https://www.infinitepay.io/checkout-documentacao).
 * A API só cria links e consulta pagamentos; não há sandbox, cancelamento de link nem estorno por API.
 * O webhook não é assinado, por isso todo aviso é confirmado em /payment_check.
 */
export class InfinitePayProvider implements PaymentProvider {
  readonly name = 'infinitepay';

  constructor(
    private readonly handle: string,
    private readonly apiKey: string | undefined,
    private readonly baseUrl: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async post(path: string, body: unknown): Promise<unknown> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { 'X-Api-Key': this.apiKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ProviderError(`InfinitePay respondeu ${response.status}: ${text.slice(0, 300)}`, response.status);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError('Resposta inválida da InfinitePay');
    }
  }

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutLink> {
    const phone = input.customer.phone?.replace(/\D/g, '');
    const body: Record<string, unknown> = {
      handle: this.handle,
      order_nsu: input.orderNsu,
      redirect_url: input.redirectUrl,
      webhook: { url: input.webhookUrl, events: ['paid', 'refunded', 'canceled'] },
      items: [{ quantity: 1, price: input.amountCents, description: input.description }],
      customer: {
        name: input.customer.name,
        ...(input.customer.email ? { email: input.customer.email } : {}),
        ...(phone ? { phone_number: phone.startsWith('55') ? `+${phone}` : `+55${phone}` } : {}),
      },
    };
    // options exige API Key; sem ela o link não expira e pagamentos tardios caem na análise.
    if (this.apiKey) {
      body.options = {
        single_payment: true,
        require_delivery_address: false,
        valid_until: input.expiresAt.toISOString(),
        ...(input.assuredInstallments === null || input.assuredInstallments === undefined
          ? {}
          : { assured_installments: input.assuredInstallments }),
      };
    }
    const data = (await this.post('/links', body)) as Record<string, unknown>;
    const url = [data.url, data.link, data.checkout_url, data.payment_url].find((v) => typeof v === 'string') as string | undefined;
    if (!url) {
      throw new ProviderError(`Resposta da InfinitePay sem URL de pagamento: ${JSON.stringify(data).slice(0, 300)}`);
    }
    const slug = [data.slug, data.invoice_slug].find((v) => typeof v === 'string') as string | undefined;
    return { url, slug: slug ?? null, raw: data };
  }

  async checkPayment({ orderNsu, transactionNsu, slug }: PaymentCheckInput): Promise<PaymentCheckResult> {
    const data = (await this.post('/payment_check', {
      handle: this.handle,
      order_nsu: orderNsu,
      transaction_nsu: transactionNsu,
      slug,
    })) as Record<string, unknown>;
    return {
      paid: data.success === true && data.paid === true,
      amountCents: Number(data.amount ?? 0),
      paidAmountCents: Number(data.paid_amount ?? 0),
      installments: Number(data.installments ?? 1),
      captureMethod: typeof data.capture_method === 'string' ? data.capture_method : null,
      raw: data,
    };
  }
}

/**
 * Provedor local para desenvolvimento e testes. A configuração impede seu uso em produção:
 * a InfinitePay não oferece sandbox, então aqui nada movimenta dinheiro.
 */
export class SandboxProvider implements PaymentProvider {
  readonly name = 'sandbox';
  private readonly links = new Map<string, { amountCents: number; slug: string; redirectUrl: string; webhookUrl: string }>();
  private readonly payments = new Map<string, { orderNsu: string; slug: string; amountCents: number; paidAmountCents: number; captureMethod: string }>();

  constructor(private readonly appUrl: string) {}

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutLink> {
    const slug = `sandbox-${randomUUID()}`;
    this.links.set(input.orderNsu, { amountCents: input.amountCents, slug, redirectUrl: input.redirectUrl, webhookUrl: input.webhookUrl });
    return { url: `${this.appUrl}/sandbox/pagamento?nsu=${encodeURIComponent(input.orderNsu)}`, slug, raw: { sandbox: true } };
  }

  link(orderNsu: string) {
    return this.links.get(orderNsu);
  }

  /** Simula a aprovação no checkout e devolve os dados que chegariam no webhook. */
  simulatePayment(orderNsu: string, captureMethod = 'pix', paidAmountCents?: number, known?: { amountCents: number; slug: string; redirectUrl: string }) {
    // Em servidor sem estado (Vercel) o link foi gerado em outra instância: os dados vêm do banco.
    const link = this.links.get(orderNsu) ?? (known ? { ...known, webhookUrl: '' } : undefined);
    if (!link) throw new ProviderError('Link de sandbox não encontrado');
    const transactionNsu = randomUUID();
    const paid = paidAmountCents ?? link.amountCents;
    this.payments.set(transactionNsu, { orderNsu, slug: link.slug, amountCents: link.amountCents, paidAmountCents: paid, captureMethod });
    return { transactionNsu, slug: link.slug, amountCents: link.amountCents, paidAmountCents: paid, captureMethod, redirectUrl: link.redirectUrl };
  }

  async checkPayment({ orderNsu, transactionNsu, slug }: PaymentCheckInput): Promise<PaymentCheckResult> {
    const payment = this.payments.get(transactionNsu);
    const matches = payment && payment.orderNsu === orderNsu && payment.slug === slug;
    return {
      paid: Boolean(matches),
      amountCents: matches ? payment.amountCents : 0,
      paidAmountCents: matches ? payment.paidAmountCents : 0,
      installments: 1,
      captureMethod: matches ? payment.captureMethod : null,
      raw: { sandbox: true },
    };
  }
}

/** Usado em produção enquanto a InfinitePay não está configurada: nenhum pagamento é criado nem confirmado. */
export class DisabledProvider implements PaymentProvider {
  readonly name = 'disabled';

  async createCheckout(): Promise<CheckoutLink> {
    throw new ProviderError('Pagamento online ainda não configurado');
  }

  async checkPayment(): Promise<PaymentCheckResult> {
    return { paid: false, amountCents: 0, paidAmountCents: 0, installments: 1, captureMethod: null, raw: { disabled: true } };
  }
}

export function createPaymentProvider(config: Config): PaymentProvider {
  if (config.PAYMENT_PROVIDER === 'infinitepay') {
    return new InfinitePayProvider(config.INFINITEPAY_HANDLE!, config.INFINITEPAY_API_KEY, config.INFINITEPAY_BASE_URL);
  }
  // Sandbox simula pagamentos aprovados: em produção só com PAYMENT_TEST_MODE ligado de propósito.
  if (config.NODE_ENV === 'production' && !config.PAYMENT_TEST_MODE) return new DisabledProvider();
  return new SandboxProvider(config.APP_URL);
}
