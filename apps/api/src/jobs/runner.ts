import type { FastifyBaseLogger } from 'fastify';
import type { EmailService } from '../email/service';
import type { Db } from '../lib/db';
import type { PaymentService } from '../payments/service';

const LOCK_EMAILS = 7_710_001;
const LOCK_DEADLINES = 7_710_002;

/**
 * Tarefas de prazo. O estado fica no banco e cada passo é idempotente, então uma reinicialização
 * do servidor apenas adia a execução. O bloqueio consultivo impede execuções sobrepostas,
 * inclusive entre este agendador e um disparo externo pelo n8n.
 */
export class JobRunner {
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly db: Db,
    private readonly emails: EmailService,
    private readonly payments: PaymentService,
    private readonly log: FastifyBaseLogger,
  ) {}

  private async withLock<T>(key: number, fn: () => Promise<T>): Promise<T | { skipped: true }> {
    const client = await this.db.connect();
    try {
      const {
        rows: [{ locked }],
      } = await client.query('select pg_try_advisory_lock($1) as locked', [key]);
      if (!locked) return { skipped: true };
      try {
        return await fn();
      } finally {
        await client.query('select pg_advisory_unlock($1)', [key]);
      }
    } finally {
      client.release();
    }
  }

  runEmails() {
    return this.withLock(LOCK_EMAILS, () => this.emails.processQueue());
  }

  runPaymentDeadlines() {
    return this.withLock(LOCK_DEADLINES, async () => {
      const {
        rows: [{ n }],
      } = await this.db.query('select public.enqueue_payment_reminders() as n');
      const reconciled = await this.payments.reconcileExpired();
      return { reminders: n as number, ...reconciled };
    });
  }

  start() {
    const safely = (name: string, fn: () => Promise<unknown>) => () => {
      fn().catch((error) => this.log.error({ err: error, job: name }, 'Falha em tarefa agendada'));
    };
    this.timers.push(setInterval(safely('emails', () => this.runEmails()), 30_000));
    this.timers.push(setInterval(safely('payment-deadlines', () => this.runPaymentDeadlines()), 60_000));
    safely('payment-deadlines', () => this.runPaymentDeadlines())();
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }
}
