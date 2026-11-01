import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config';
import { AppError, type Db, withTx } from '../lib/db';
import { type PaymentProvider, ProviderError } from './provider';

export interface PaymentNotice {
  source: 'webhook' | 'redirect' | 'reconcile';
  event: string;
  orderNsu: string;
  transactionNsu: string;
  slug: string;
  receiptUrl?: string | null;
  payload: unknown;
}

export interface NoticeResult {
  outcome: string;
  /** true quando o provedor deve tentar reenviar o aviso. */
  retry: boolean;
}

const FINAL_OUTCOMES = new Set([
  'paid', 'already_paid', 'already_recorded', 'review_late', 'review_divergent', 'review_duplicate', 'refund_notice', 'unknown_reference',
]);

export class PaymentService {
  constructor(
    private readonly db: Db,
    private readonly provider: PaymentProvider,
    private readonly config: Config,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Devolve a cobrança ativa do pedido, gerando o link no provedor uma única vez. */
  async getCheckout(orderId: string) {
    return withTx(this.db, async (client) => {
      // Serializa solicitações paralelas do mesmo pedido durante a chamada ao provedor.
      await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [orderId]);
      const {
        rows: [charge],
      } = await client.query('select * from public.get_or_create_charge($1, $2)', [orderId, this.provider.name]);
      if (charge.checkout_url) {
        return charge;
      }
      const {
        rows: [info],
      } = await client.query(
        `select o.number, c.full_name, c.email, c.phone, (select (value #>> '{}')::int from public.settings where key = 'payment.assured_installments') as assured
           from public.orders o join public.customers c on c.id = o.customer_id where o.id = $1`,
        [orderId],
      );
      const webhookUrl = `${this.config.API_PUBLIC_URL}/api/webhooks/payments/${this.config.INFINITEPAY_WEBHOOK_TOKEN ?? 'sandbox'}`;
      let link;
      try {
        link = await this.provider.createCheckout({
          orderNsu: charge.public_ref,
          amountCents: charge.amount_cents,
          description: `Frete do pedido ${info.number}`,
          redirectUrl: `${this.config.APP_URL}/portal/envios/${orderId}?pagamento=retorno`,
          webhookUrl,
          expiresAt: new Date(charge.expires_at),
          customer: { name: info.full_name, email: info.email, phone: info.phone },
          assuredInstallments: info.assured,
        });
      } catch (error) {
        this.log.error({ err: error, orderId }, 'Falha ao gerar link de pagamento');
        throw new AppError(502, 'PAYMENT_PROVIDER', 'Não foi possível gerar o pagamento agora. Tente novamente em instantes.');
      }
      const {
        rows: [updated],
      } = await client.query('select * from public.set_charge_link($1, $2, $3, $4)', [charge.id, link.url, link.slug ?? null, JSON.stringify(link.raw)]);
      return updated;
    });
  }

  /**
   * Trata qualquer aviso de pagamento. O conteúdo recebido nunca é aceito como prova:
   * a confirmação vem da consulta ao provedor, usando a referência da nossa cobrança.
   */
  async handleNotice(notice: PaymentNotice): Promise<NoticeResult> {
    const eventKey = `${this.provider.name}:${notice.transactionNsu}:${notice.event}`;
    const {
      rows: [event],
    } = await this.db.query(
      `insert into public.payment_events (provider, event_key, source, payload)
       values ($1, $2, $3, $4)
       on conflict (event_key) do update set attempts = public.payment_events.attempts + 1
       returning id, outcome`,
      [this.provider.name, eventKey, notice.source, JSON.stringify(notice.payload ?? {})],
    );
    if (event.outcome && FINAL_OUTCOMES.has(event.outcome)) {
      return { outcome: event.outcome, retry: false };
    }

    const {
      rows: [charge],
    } = await this.db.query('select id, order_id from public.charges where public_ref = $1', [notice.orderNsu]);
    if (!charge) {
      await this.finishEvent(event.id, null, null, null, null, 'unknown_reference');
      this.log.warn({ orderNsu: notice.orderNsu }, 'Aviso de pagamento com referência desconhecida');
      return { outcome: 'unknown_reference', retry: false };
    }

    if (notice.event === 'refunded') {
      await this.db.query(`select public.open_payment_review($1, $2, 'refund_notice', $3, false)`, [
        charge.order_id,
        charge.id,
        'O provedor informou um estorno para esta cobrança.',
      ]);
      await this.finishEvent(event.id, charge.id, charge.order_id, null, null, 'refund_notice');
      return { outcome: 'refund_notice', retry: false };
    }
    if (notice.event !== 'paid') {
      await this.finishEvent(event.id, charge.id, charge.order_id, null, null, `ignored_${notice.event}`);
      return { outcome: `ignored_${notice.event}`, retry: false };
    }

    let check;
    try {
      check = await this.provider.checkPayment({ orderNsu: notice.orderNsu, transactionNsu: notice.transactionNsu, slug: notice.slug });
    } catch (error) {
      const message = error instanceof ProviderError ? error.message : 'Erro de comunicação';
      await this.finishEvent(event.id, charge.id, charge.order_id, false, { error: message }, 'verification_error');
      this.log.error({ err: error, eventKey }, 'Falha ao verificar pagamento');
      return { outcome: 'verification_error', retry: true };
    }

    if (!check.paid) {
      await this.finishEvent(event.id, charge.id, charge.order_id, false, check.raw, 'not_confirmed');
      return { outcome: 'not_confirmed', retry: false };
    }

    const {
      rows: [{ outcome }],
    } = await this.db.query(
      'select public.apply_verified_payment($1, $2, $3, $4, $5, $6, $7, $8) as outcome',
      [charge.id, notice.transactionNsu, notice.slug, check.amountCents, check.paidAmountCents, check.installments, check.captureMethod, notice.receiptUrl ?? null],
    );
    await this.finishEvent(event.id, charge.id, charge.order_id, true, check.raw, outcome);
    return { outcome, retry: false };
  }

  private async finishEvent(id: string, chargeId: string | null, orderId: string | null, verified: boolean | null, verification: unknown, outcome: string) {
    await this.db.query(
      `update public.payment_events set charge_id = $2, order_id = $3, verified = $4, verification = $5, outcome = $6, processed_at = now() where id = $1`,
      [id, chargeId, orderId, verified, verification === null ? null : JSON.stringify(verification), outcome],
    );
  }

  /**
   * Vencimento: consulta de novo tudo o que se sabe sobre o pagamento antes de cancelar.
   * A API só consulta com transaction_nsu + slug, recebidos por webhook ou retorno do checkout.
   */
  async reconcileExpired(): Promise<{ paid: number; review: number; cancelled: number; waiting: number }> {
    const totals = { paid: 0, review: 0, cancelled: 0, waiting: 0 };
    const { rows: orders } = await this.db.query(
      `select id, number from public.orders
        where status = 'awaiting_payment' and payment_due_at <= now()
        order by payment_due_at limit 100`,
    );

    for (const order of orders) {
      try {
        const outcome = await this.reconcileOrder(order.id);
        totals[outcome] += 1;
      } catch (error) {
        this.log.error({ err: error, order: order.number }, 'Falha ao reconciliar pedido vencido');
      }
    }
    return totals;
  }

  private async reconcileOrder(orderId: string): Promise<'paid' | 'review' | 'cancelled' | 'waiting'> {
    const { rows: pending } = await this.db.query(
      `select e.event_key, e.payload, e.outcome, c.id as charge_id, c.public_ref
         from public.payment_events e join public.charges c on c.id = e.charge_id
        where c.order_id = $1 and e.verified is distinct from true and e.outcome in ('verification_error', 'not_confirmed')`,
      [orderId],
    );

    let unresolved: string | null = null;
    let chargeId: string | null = null;
    for (const event of pending) {
      const payload = event.payload as Record<string, string>;
      const transactionNsu = payload.transaction_nsu;
      const slug = payload.invoice_slug ?? payload.slug;
      if (!transactionNsu || !slug) continue;
      chargeId = event.charge_id;
      try {
        const check = await this.provider.checkPayment({ orderNsu: event.public_ref, transactionNsu, slug });
        if (check.paid) {
          const {
            rows: [{ outcome }],
          } = await this.db.query('select public.apply_verified_payment($1, $2, $3, $4, $5, $6, $7, $8) as outcome', [
            event.charge_id, transactionNsu, slug, check.amountCents, check.paidAmountCents, check.installments, check.captureMethod, null,
          ]);
          await this.db.query(`update public.payment_events set verified = true, verification = $2, outcome = $3, processed_at = now() where event_key = $1`, [
            event.event_key,
            JSON.stringify(check.raw),
            outcome,
          ]);
          return outcome === 'paid' ? 'paid' : 'review';
        }
        unresolved = 'processing';
      } catch {
        unresolved = 'check_failed';
      }
    }

    // Dentro da tolerância ainda aguardamos confirmações em trânsito; nada é decidido.
    const {
      rows: [{ past_grace: pastGrace }],
    } = await this.db.query(
      `select payment_due_at + make_interval(mins => public.setting_int('payment.grace_minutes')) <= now() as past_grace from public.orders where id = $1`,
      [orderId],
    );
    if (!pastGrace) {
      return 'waiting';
    }

    // Havia aviso de pagamento que não pôde ser confirmado: quem decide é a administração.
    if (unresolved) {
      await this.db.query('select public.open_payment_review($1, $2, $3, $4, false)', [
        orderId,
        chargeId,
        unresolved,
        unresolved === 'check_failed'
          ? 'Não foi possível consultar o pagamento no vencimento.'
          : 'Há aviso de pagamento ainda não confirmado pelo provedor no vencimento.',
      ]);
      return 'review';
    }

    const {
      rows: [{ ok }],
    } = await this.db.query('select public.cancel_unpaid_order($1) as ok', [orderId]);
    return ok ? 'cancelled' : 'review';
  }
}
