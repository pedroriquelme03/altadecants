import type { FastifyBaseLogger } from 'fastify';
import { Resend } from 'resend';
import type { Config } from '../config';
import type { Db } from '../lib/db';
import { renderEmail, type RenderedEmail } from './templates';

export interface EmailTransport {
  send(to: string, email: RenderedEmail): Promise<{ id: string | null }>;
}

export class ResendTransport implements EmailTransport {
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly from: string,
  ) {
    this.client = new Resend(apiKey);
  }

  async send(to: string, email: RenderedEmail) {
    const { data, error } = await this.client.emails.send({ from: this.from, to, subject: email.subject, html: email.html, text: email.text });
    if (error) throw new Error(error.message);
    return { id: data?.id ?? null };
  }
}

/** Somente desenvolvimento: registra o e-mail no log em vez de enviá-lo. */
export class ConsoleTransport implements EmailTransport {
  readonly sent: { to: string; email: RenderedEmail }[] = [];

  constructor(private readonly log?: FastifyBaseLogger) {}

  async send(to: string, email: RenderedEmail) {
    this.sent.push({ to, email });
    this.log?.info({ to, subject: email.subject, text: email.text }, 'E-mail (modo console)');
    return { id: null };
  }
}

export function createTransport(config: Config, log: FastifyBaseLogger): EmailTransport {
  return config.EMAIL_PROVIDER === 'resend' ? new ResendTransport(config.RESEND_API_KEY!, config.EMAIL_FROM) : new ConsoleTransport(log);
}

const MAX_ATTEMPTS = 6;

export class EmailService {
  constructor(
    private readonly db: Db,
    private readonly transport: EmailTransport,
    private readonly appUrl: string,
    private readonly log: FastifyBaseLogger,
  ) {}

  /**
   * Envio imediato para mensagens com link secreto (verificação, senha, convite).
   * O token não é persistido: fica registrado apenas o histórico da tentativa.
   */
  async sendTransactional(template: string, to: string, payload: Record<string, unknown>, customerId?: string | null): Promise<boolean> {
    const email = renderEmail(template, payload, this.appUrl);
    const {
      rows: [row],
    } = await this.db.query(
      `insert into public.email_outbox (template, to_email, subject, customer_id, status, attempts) values ($1, $2, $3, $4, 'sending', 1) returning id`,
      [template, to, email.subject, customerId ?? null],
    );
    try {
      const { id } = await this.transport.send(to, email);
      await this.db.query(`update public.email_outbox set status = 'sent', sent_at = now(), provider_message_id = $2 where id = $1`, [row.id, id]);
      return true;
    } catch (error) {
      await this.db.query(`update public.email_outbox set status = 'failed', last_error = $2 where id = $1`, [row.id, (error as Error).message.slice(0, 500)]);
      this.log.error({ err: error, template }, 'Falha no envio de e-mail transacional');
      return false;
    }
  }

  /** Processa a fila transacional gravada junto com as regras de negócio. */
  async processQueue(batchSize = 25): Promise<{ sent: number; failed: number }> {
    await this.db.query(`update public.email_outbox set status = 'pending' where status = 'sending' and next_attempt_at < now() - interval '10 minutes' and payload <> '{}'`);
    const { rows } = await this.db.query(
      `update public.email_outbox set status = 'sending', attempts = attempts + 1, next_attempt_at = now()
        where id in (
          select id from public.email_outbox
           where (status = 'pending' or (status = 'failed' and attempts < $1 and payload <> '{}')) and next_attempt_at <= now()
           order by created_at limit $2 for update skip locked
        ) returning id, template, to_email, payload, attempts`,
      [MAX_ATTEMPTS, batchSize],
    );
    const totals = { sent: 0, failed: 0 };
    for (const row of rows) {
      try {
        const email = renderEmail(row.template, row.payload, this.appUrl);
        const { id } = await this.transport.send(row.to_email, email);
        await this.db.query(`update public.email_outbox set status = 'sent', subject = $2, sent_at = now(), provider_message_id = $3, last_error = null where id = $1`, [row.id, email.subject, id]);
        totals.sent += 1;
      } catch (error) {
        const delayMinutes = 2 ** row.attempts;
        await this.db.query(
          `update public.email_outbox set status = 'failed', last_error = $2, next_attempt_at = now() + make_interval(mins => $3) where id = $1`,
          [row.id, (error as Error).message.slice(0, 500), delayMinutes],
        );
        this.log.error({ err: error, template: row.template, attempts: row.attempts }, 'Falha no envio de e-mail');
        totals.failed += 1;
      }
    }
    return totals;
  }
}
