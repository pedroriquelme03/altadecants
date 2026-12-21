import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app-factory';
import { loadConfig } from '../src/config';
import { ConsoleTransport, EmailService } from '../src/email/service';
import type { AuthGateway } from '../src/lib/auth-gateway';
import { createPaymentProvider, DisabledProvider, InfinitePayProvider, ProviderError, SandboxProvider, type PaymentProvider } from '../src/payments/provider';
import type { LabelInput, LabelStatus, SuperFreteClient } from '../src/lib/superfrete';
import { asUser, createCustomer, createStock, createUser, startTestDb, type TestDb } from './support/db';

const WEBHOOK_TOKEN = 'webhook-token-webhook-token-webhook-token';

/** Autenticação simulada que grava em auth.users, acionando os mesmos gatilhos do Supabase. */
function fakeAuth(pool: pg.Pool): AuthGateway & { passwords: Map<string, string>; tokens: Map<string, string> } {
  const passwords = new Map<string, string>();
  const tokens = new Map<string, string>();
  return {
    passwords,
    tokens,
    async createUnconfirmedUser({ email, password, fullName }) {
      const { rows } = await pool.query(`insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`, [email, JSON.stringify({ full_name: fullName })]);
      passwords.set(email, password);
      return { userId: rows[0].id, tokenHash: `token-${rows[0].id}` };
    },
    async createConfirmedUser({ email, fullName }) {
      const { rows } = await pool.query(`insert into auth.users (email, email_confirmed_at, raw_user_meta_data) values ($1, now(), $2) returning id`, [email, JSON.stringify({ full_name: fullName })]);
      return { userId: rows[0].id };
    },
    async confirmEmail(userId) {
      await pool.query(`update auth.users set email_confirmed_at = now() where id = $1`, [userId]);
    },
    async deleteUser(userId) {
      await pool.query(`delete from auth.users where id = $1`, [userId]);
    },
    async signIn(email, password) {
      if (passwords.get(email) !== password) return { ok: false, reason: 'invalid' };
      const { rows } = await pool.query(`select id, email_confirmed_at from auth.users where email = $1`, [email]);
      if (!rows[0].email_confirmed_at) return { ok: false, reason: 'email_not_confirmed' };
      const token = `session-${rows[0].id}`;
      tokens.set(token, rows[0].id);
      return { ok: true, userId: rows[0].id, session: { access_token: token, refresh_token: 'r' } };
    },
    async verificationToken() {
      return 'verification';
    },
    async recoveryToken() {
      return 'recovery';
    },
    async getUserId(token) {
      return tokens.get(token) ?? null;
    },
  };
}

let db: TestDb;
let pool: pg.Pool;
let app: FastifyInstance;
let auth: ReturnType<typeof fakeAuth>;
let sandbox: SandboxProvider;
let transport: ConsoleTransport;
let adminToken: string;
let operator: string;

const testEnv = () =>
  ({
    NODE_ENV: 'test',
    DATABASE_URL: 'x',
    SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_ANON_KEY: 'x',
    SUPABASE_SERVICE_ROLE_KEY: 'x',
    CPF_HASH_SECRET: 'segredo-de-teste-com-mais-de-32-caracteres',
    CPF_ENCRYPTION_KEY: 'a'.repeat(64),
    INTERNAL_JOBS_TOKEN: 'interno-de-teste-com-mais-de-32-caracteres',
    INFINITEPAY_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
    PAYMENT_PROVIDER: 'sandbox',
    APP_URL: 'http://app.test',
    SIGNUP_EMAIL_CONFIRMATION: 'true',
  }) as NodeJS.ProcessEnv;
const config = () => loadConfig(testEnv());

const signupBody = (cpf: string, email: string) => ({
  full_name: 'Maria da Silva',
  cpf,
  email,
  phone: '45999990000',
  password: 'senhaforte1',
  accept_terms: true,
  address: { cep: '85851000', street: 'Av. Brasil', number: '10', neighborhood: 'Centro', city: 'Foz do Iguaçu', state: 'PR' },
});

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

function loginAs(userId: string) {
  const token = `t-${randomUUID()}`;
  auth.tokens.set(token, userId);
  return token;
}

async function sheetBuffer(rows: unknown[][], name = 'Vendas') {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(name);
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function multipart(buffer: Buffer, filename: string) {
  const boundary = '----altaboundary';
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`;
  return {
    payload: Buffer.concat([Buffer.from(head), buffer, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

beforeAll(async () => {
  db = await startTestDb(54331);
  pool = db.pool;
  auth = fakeAuth(pool);
  sandbox = new SandboxProvider('http://app.test');
  transport = new ConsoleTransport();
  app = await buildApp({ config: config(), db: pool, auth, payments: sandbox, emailTransport: () => transport, rateLimit: false });
  const admin = await createUser(pool, 'admin');
  adminToken = loginAs(admin.id);
  operator = (await createUser(pool, 'operator')).id;
}, 180_000);

afterAll(async () => {
  await app?.close();
  await db?.stop();
});

describe('cadastro e login', () => {
  it('cadastra, exige e-mail, aprovação e permite login só por CPF', async () => {
    const cpf = '52998224725';
    const email = 'maria@teste.local';
    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: signupBody(cpf, email) });
    expect(res.statusCode).toBe(201);

    const { rows } = await pool.query(`select id, status, cpf_masked, user_id from public.customers where email = $1`, [email]);
    expect(rows[0].status).toBe('pending_email');
    expect(rows[0].cpf_masked).toBe('***.982.247-**');
    const { rows: secret } = await pool.query(`select * from public.customer_secrets where customer_id = $1`, [rows[0].id]);
    expect(secret[0].cpf_hash).not.toContain(cpf);
    expect(secret[0].cpf_encrypted).not.toContain(cpf);

    const verification = transport.sent.find((s) => s.to === email)!;
    expect(verification.email.html).toContain('/verificar-email?token_hash=');
    const { rows: log } = await pool.query(`select payload, status from public.email_outbox where to_email = $1`, [email]);
    expect(log[0].status).toBe('sent');
    expect(JSON.stringify(log[0].payload)).not.toContain('token');

    const before = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: cpf, password: 'senhaforte1' } });
    expect(before.statusCode).toBe(403);
    expect(before.json().error.code).toBe('EMAIL_NOT_CONFIRMED');

    await pool.query(`update auth.users set email_confirmed_at = now() where id = $1`, [rows[0].user_id]);
    const { rows: after } = await pool.query(`select status from public.customers where id = $1`, [rows[0].id]);
    expect(after[0].status).toBe('pending_approval');

    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '529.982.247-25', password: 'senhaforte1' } });
    expect(login.statusCode).toBe(200);
    expect(login.json().role).toBe('customer');

    const byEmail = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: email, password: 'senhaforte1' } });
    expect(byEmail.statusCode).toBe(401);
  });

  it('com a confirmação de e-mail desligada, o cadastro vai direto para aprovação', async () => {
    const instance = await buildApp({
      config: loadConfig({ ...testEnv(), SIGNUP_EMAIL_CONFIRMATION: 'false' }),
      db: pool,
      auth,
      payments: sandbox,
      emailTransport: () => transport,
      rateLimit: false,
    });
    const email = 'semconfirmacao@teste.local';
    const sentBefore = transport.sent.length;
    const res = await instance.inject({ method: 'POST', url: '/api/auth/signup', payload: signupBody('39053344705', email) });
    expect(res.statusCode).toBe(201);
    expect(res.json().status).toBe('pending_approval');

    const { rows } = await pool.query(`select status, email_verified_at from public.customers where email = $1`, [email]);
    expect(rows[0].status).toBe('pending_approval');
    expect(rows[0].email_verified_at).not.toBeNull();
    const { rows: accepted } = await pool.query(`select a.kind from public.rule_acceptances a join public.customers c on c.id = a.customer_id where c.email = $1`, [email]);
    expect(accepted).toHaveLength(3);
    expect(transport.sent.slice(sentBefore).some((s) => s.to === email)).toBe(false);

    const login = await instance.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '39053344705', password: 'senhaforte1' } });
    expect(login.statusCode).toBe(200);
    await instance.close();
  });

  it('não revela existência de CPF nem aceita CPF inválido', async () => {
    const dup = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: signupBody('52998224725', 'outro@teste.local') });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('SIGNUP_CONFLICT');
    expect(dup.json().error.message).not.toMatch(/cpf/i);

    const invalid = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: signupBody('11111111111', 'x@teste.local') });
    expect(invalid.statusCode).toBe(400);

    const wrong = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '52998224725', password: 'errada' } });
    const unknown = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '15350946056', password: 'errada' } });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual(unknown.json());

    const recover1 = await app.inject({ method: 'POST', url: '/api/auth/recover', payload: { identifier: '52998224725' } });
    const recover2 = await app.inject({ method: 'POST', url: '/api/auth/recover', payload: { identifier: '15350946056' } });
    expect(recover1.json()).toEqual(recover2.json());
  });

  it('CPF importado não vaza no cadastro: mesmo CPF cadastra normalmente e a vinculação é sugerida ao admin', async () => {
    const cpf = '15350946056';
    const buffer = await sheetBuffer([['Nome', 'CPF', 'Email'], ['João Pereira', cpf, 'joao@antigo.local']], 'Clientes');
    const up = await app.inject({ method: 'POST', url: '/api/admin/imports', headers: { ...bearer(adminToken), ...multipart(buffer, 'c.xlsx').headers }, payload: multipart(buffer, 'c.xlsx').payload });
    expect(up.statusCode).toBe(201);
    const cfg = { kind: 'customers', sheet: 'Clientes', mapping: { full_name: 'Nome', cpf: 'CPF', email: 'Email' } };
    await app.inject({ method: 'POST', url: `/api/admin/imports/${up.json().id}/commit`, headers: bearer(adminToken), payload: cfg });

    const res = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { ...signupBody(cpf, 'joao@novo.local'), full_name: 'João Pereira' } });
    expect(res.statusCode).toBe(201);

    const { rows } = await pool.query(`select id from public.customers where email = 'joao@novo.local'`);
    const s = await app.inject({ method: 'GET', url: `/api/admin/customers/${rows[0].id}/link-suggestions`, headers: bearer(adminToken) });
    expect(s.json().suggestions[0].cpf_match).toBe(true);
    expect(JSON.stringify(s.json())).not.toContain(cpf);
  });

  it('admin cadastra cliente com senha provisória; termos ficam para o primeiro acesso', async () => {
    const { accept_terms: _terms, ...payload } = signupBody('11144477735', 'painel@teste.local');
    const denied = await app.inject({ method: 'POST', url: '/api/admin/customers', headers: bearer(loginAs(operator)), payload });
    expect(denied.statusCode).toBe(403);
    const res = await app.inject({ method: 'POST', url: '/api/admin/customers', headers: bearer(adminToken), payload });
    expect(res.statusCode).toBe(201);
    const { rows } = await pool.query(`select status, source, terms_accepted_at from public.customers where id = $1`, [res.json().id]);
    expect(rows[0]).toEqual({ status: 'pending_approval', source: 'admin', terms_accepted_at: null });
    expect((await pool.query(`select 1 from public.rule_acceptances where customer_id = $1`, [res.json().id])).rows).toHaveLength(0);
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { identifier: '11144477735', password: payload.password } });
    expect(login.statusCode).toBe(200);
    const again = await app.inject({ method: 'POST', url: '/api/admin/customers', headers: bearer(adminToken), payload });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('CUSTOMER_CONFLICT');
  });

  it('CPF completo só para admin e sempre auditado', async () => {
    const { rows } = await pool.query(`select id from public.customers where email = 'maria@teste.local'`);
    const denied = await app.inject({ method: 'GET', url: `/api/admin/customers/${rows[0].id}/cpf`, headers: bearer(loginAs(operator)) });
    expect(denied.statusCode).toBe(403);
    const ok = await app.inject({ method: 'GET', url: `/api/admin/customers/${rows[0].id}/cpf`, headers: bearer(adminToken) });
    expect(ok.json().cpf).toBe('52998224725');
    const { rows: audit } = await pool.query(`select 1 from public.audit_logs where action = 'cpf_revealed' and entity_id = $1`, [rows[0].id]);
    expect(audit).toHaveLength(1);
  });
});

describe('pagamentos pela API', () => {
  async function orderAwaitingPayment() {
    const c = await createCustomer(pool);
    const item = await createStock(pool, c.customerId);
    const order = await asUser(pool, c.userId, async (client) => (await client.query(`select * from public.request_shipment($1::uuid[], true, false, $2)`, [[item], randomUUID()])).rows[0]);
    const address = { recipient_name: 'Cliente Teste', cep: '01001000', street: 'Praça da Sé', number: '1', neighborhood: 'Sé', city: 'São Paulo', state: 'SP' };
    await asUser(pool, operator, (client) => client.query(`select public.present_shipment($1)`, [order.id]));
    await asUser(pool, c.userId, async (client) => {
      await client.query(`select public.confirm_shipment_items($1)`, [order.id]);
      await client.query(`select public.accept_shipment_rules($1, true)`, [order.id]);
      await client.query(`select public.confirm_shipping_data($1, $2)`, [order.id, address]);
    });
    await asUser(pool, operator, async (client) => {
      await client.query(`select public.transition_order($1, 'picking')`, [order.id]);
      await client.query(`select public.register_box($1, 500, 20, 15, 10)`, [order.id]);
      await client.query(`select public.publish_quote($1, 5000, 'PAC')`, [order.id]);
    });
    await asUser(pool, c.userId, (client) => client.query(`select public.approve_freight($1)`, [order.id]));
    return { c, order, item, token: loginAs(c.userId) };
  }

  it('checkout é único por pedido e restrito ao dono', async () => {
    const { order, token } = await orderAwaitingPayment();
    const other = await createCustomer(pool);
    const denied = await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(loginAs(other.userId)) });
    expect(denied.statusCode).toBe(404);

    const results = await Promise.all(Array.from({ length: 4 }, () => app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) })));
    const urls = new Set(results.map((r) => r.json().checkout_url));
    expect(urls.size).toBe(1);
    expect(results[0]!.json().amount_cents).toBe(3500);
    const { rows } = await pool.query(`select count(*)::int n from public.charges where order_id = $1`, [order.id]);
    expect(rows[0].n).toBe(1);
  });

  it('webhook falso não confirma: exige token e conferência no provedor', async () => {
    const { order, token } = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    const forged = { order_nsu: rows[0].public_ref, transaction_nsu: randomUUID(), invoice_slug: 'falso', amount: 3500, paid_amount: 3500, capture_method: 'pix' };

    const badToken = await app.inject({ method: 'POST', url: '/api/webhooks/payments/token-errado', payload: forged });
    expect(badToken.statusCode).toBe(404);

    const res = await app.inject({ method: 'POST', url: `/api/webhooks/payments/${WEBHOOK_TOKEN}`, payload: forged });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('not_confirmed');
    const { rows: o } = await pool.query(`select status from public.orders where id = $1`, [order.id]);
    expect(o[0].status).toBe('awaiting_payment');
  });

  it('webhook legítimo confirma uma vez; reenvios são idempotentes', async () => {
    const { order, token } = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    const payment = sandbox.simulatePayment(rows[0].public_ref, 'pix');
    const body = { order_nsu: rows[0].public_ref, transaction_nsu: payment.transactionNsu, invoice_slug: payment.slug, amount: 3500, paid_amount: 3500, capture_method: 'pix' };

    const results = await Promise.all(Array.from({ length: 4 }, () => app.inject({ method: 'POST', url: `/api/webhooks/payments/${WEBHOOK_TOKEN}`, payload: body })));
    results.forEach((r) => expect(r.statusCode).toBe(200));
    const { rows: o } = await pool.query(`select status from public.orders where id = $1`, [order.id]);
    expect(o[0].status).toBe('paid');
    const { rows: ev } = await pool.query(`select count(*)::int n from public.order_events where order_id = $1 and to_status = 'paid'`, [order.id]);
    expect(ev[0].n).toBe(1);
    const { rows: pe } = await pool.query(`select count(*)::int n, sum(attempts)::int a from public.payment_events where charge_id = (select id from public.charges where order_id = $1)`, [order.id]);
    expect(pe[0].n).toBe(1);
    expect(pe[0].a).toBe(4);
  });

  it('modo de teste: simula o pagamento em outra instância do servidor, só para o dono do pedido', async () => {
    const { order, token } = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    // Instância nova: não guarda o link criado acima, como acontece entre funções da Vercel.
    const fresh = await buildApp({ config: config(), db: pool, auth, payments: new SandboxProvider('http://app.test'), emailTransport: () => transport, rateLimit: false });
    const other = await createCustomer(pool);
    const stranger = await fresh.inject({ method: 'POST', url: '/api/sandbox/pay', headers: bearer(loginAs(other.userId)), payload: { nsu: rows[0].public_ref } });
    expect(stranger.statusCode).toBe(404);
    const res = await fresh.inject({ method: 'POST', url: '/api/sandbox/pay', headers: bearer(token), payload: { nsu: rows[0].public_ref, method: 'pix' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().redirect_url).toContain(`/portal/envios/${order.id}`);
    const { rows: o } = await pool.query(`select status from public.orders where id = $1`, [order.id]);
    expect(o[0].status).toBe('paid');
    await fresh.close();
  });

  it('em produção o pagamento simulado só existe com PAYMENT_TEST_MODE ligado', () => {
    const prod = { ...testEnv(), NODE_ENV: 'production', CPF_HASH_SECRET: undefined, CPF_ENCRYPTION_KEY: undefined };
    expect(createPaymentProvider(loadConfig(prod as NodeJS.ProcessEnv))).toBeInstanceOf(DisabledProvider);
    expect(createPaymentProvider(loadConfig({ ...prod, PAYMENT_TEST_MODE: 'true' } as NodeJS.ProcessEnv))).toBeInstanceOf(SandboxProvider);
  });

  it('etiqueta SuperFrete: cria, espera saldo, conclui e registra no pedido', async () => {
    const created: LabelInput[] = [];
    let status: LabelStatus = 'pending';
    let balance = false;
    const fakeSf: SuperFreteClient = {
      configured: true,
      environment: 'sandbox',
      quote: async () => ({ options: [], unavailable: [] }),
      createLabel: async (input) => {
        created.push(input);
        return { id: 'SF123', status: 'pending', price_cents: 2179, tracking: null };
      },
      payLabel: async () => {
        if (!balance) return { paid: false, message: 'Sem saldo na carteira!' };
        status = 'released';
        return { paid: true };
      },
      labelInfo: async (id) => ({ id, status, price_cents: 2179, tracking: status === 'pending' ? null : 'AA123456785BR' }),
      printUrl: async () => 'https://sandbox.superfrete.test/etiqueta.pdf',
    };
    const instance = await buildApp({ config: config(), db: pool, auth, payments: sandbox, superfrete: fakeSf, emailTransport: () => transport, rateLimit: false });
    const staff = bearer(loginAs(operator));

    const { order, token } = await orderAwaitingPayment();
    const early = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(early.json().error.code).toBe('PAYMENT_REQUIRED');

    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows: ch } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    await app.inject({ method: 'POST', url: '/api/sandbox/pay', headers: bearer(token), payload: { nsu: ch[0].public_ref } });

    const manual = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(manual.json().error.code).toBe('SERVICE_REQUIRED');

    await pool.query(
      `insert into public.freight_options (order_id, service_id, service_name, company_name, total_cents, subsidy_pct, company_share_cents, customer_share_cents, status)
       values ($1, 1, 'PAC', 'Correios', 5000, 30, 1500, 3500, 'chosen')`,
      [order.id],
    );
    const noSender = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(noSender.json().error.code).toBe('SENDER_REQUIRED');

    const sender = { origin_cep: '85851000', sender_street: 'Avenida Brasil', sender_number: '100', sender_district: 'Centro', sender_city: 'Foz do Iguaçu', sender_state: 'PR' };
    for (const [key, value] of Object.entries(sender)) {
      await pool.query(`update public.settings set value = to_jsonb($2::text) where key = $1`, [`company.${key}`, value]);
    }

    const first = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ registered: false, label: { status: 'pending', last_error: 'Sem saldo na carteira!' } });
    expect(created[0]).toMatchObject({ serviceId: 1, tag: String(order.number), from: { city: 'Foz do Iguaçu', state: 'PR' }, to: { cep: '01001000', city: 'São Paulo' } });
    expect(created[0]!.products.length).toBeGreaterThan(0);

    balance = true;
    const second = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(second.json()).toMatchObject({ registered: true, label: { status: 'released', tracking: 'AA123456785BR', print_url: 'https://sandbox.superfrete.test/etiqueta.pdf' } });
    expect(created).toHaveLength(1);
    const { rows: o } = await pool.query(`select status from public.orders where id = $1`, [order.id]);
    expect(o[0].status).toBe('label_issued');
    const { rows: lbl } = await pool.query(`select label_ref, cost_cents, issued_by from public.shipping_labels where order_id = $1`, [order.id]);
    expect(lbl[0]).toMatchObject({ label_ref: 'SF123', cost_cents: 2179, issued_by: operator });

    const again = await instance.inject({ method: 'POST', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: staff, payload: {} });
    expect(again.json().registered).toBe(true);
    const customer = await instance.inject({ method: 'GET', url: `/api/staff/orders/${order.id}/superfrete-label`, headers: bearer(token) });
    expect(customer.statusCode).toBe(403);
    await instance.close();
  });

  it('retorno do checkout também confirma, conferindo no provedor', async () => {
    const { order, token } = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    const payment = sandbox.simulatePayment(rows[0].public_ref, 'credit_card');
    const fake = await app.inject({ method: 'POST', url: `/api/orders/${order.id}/payment-return`, headers: bearer(token), payload: { order_nsu: rows[0].public_ref, transaction_nsu: randomUUID(), slug: 'x' } });
    expect(fake.json().outcome).toBe('not_confirmed');
    const ok = await app.inject({ method: 'POST', url: `/api/orders/${order.id}/payment-return`, headers: bearer(token), payload: { order_nsu: rows[0].public_ref, transaction_nsu: payment.transactionNsu, slug: payment.slug } });
    expect(ok.json().outcome).toBe('paid');
  });

  it('falha ao verificar devolve 400 para o provedor reenviar', async () => {
    const failing: PaymentProvider = {
      name: 'sandbox',
      createCheckout: (i) => sandbox.createCheckout(i),
      checkPayment: async () => {
        throw new ProviderError('indisponível', 503);
      },
    };
    const instance = await buildApp({ config: config(), db: pool, auth, payments: failing, emailTransport: () => transport, rateLimit: false });
    const { order, token } = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${order.id}/checkout`, headers: bearer(token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [order.id]);
    const res = await instance.inject({ method: 'POST', url: `/api/webhooks/payments/${WEBHOOK_TOKEN}`, payload: { order_nsu: rows[0].public_ref, transaction_nsu: randomUUID(), invoice_slug: 'x' } });
    expect(res.statusCode).toBe(400);
    expect((await pool.query(`select status from public.orders where id = $1`, [order.id])).rows[0].status).toBe('awaiting_payment');

    // No vencimento, com aviso não conferido, o pedido vai para análise em vez de cancelar.
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 hour' where id = $1`, [order.id]);
    await instance.inject({ method: 'POST', url: '/internal/jobs/payment-deadlines', headers: { 'x-internal-token': config().INTERNAL_JOBS_TOKEN } });
    expect((await pool.query(`select status from public.orders where id = $1`, [order.id])).rows[0].status).toBe('payment_review');
    await instance.close();
  });

  it('agendador cancela vencidos sem aviso de pagamento e reconcilia pagos', async () => {
    const unpaid = await orderAwaitingPayment();
    const paidLate = await orderAwaitingPayment();
    await app.inject({ method: 'POST', url: `/api/orders/${paidLate.order.id}/checkout`, headers: bearer(paidLate.token) });
    const { rows } = await pool.query(`select public_ref from public.charges where order_id = $1`, [paidLate.order.id]);
    const payment = sandbox.simulatePayment(rows[0].public_ref, 'pix');
    // Primeiro aviso chegou quando o provedor ainda não confirmava.
    await pool.query(
      `insert into public.payment_events (provider, event_key, source, charge_id, order_id, payload, verified, outcome)
       select 'sandbox', $1, 'webhook', id, order_id, $2, false, 'not_confirmed' from public.charges where order_id = $3`,
      [`sandbox:${payment.transactionNsu}:paid`, JSON.stringify({ transaction_nsu: payment.transactionNsu, invoice_slug: payment.slug }), paidLate.order.id],
    );
    // Venceu há instantes, dentro da tolerância: a reconsulta confirma e baixa normalmente.
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 minute' where id = $1`, [paidLate.order.id]);
    await pool.query(`update public.orders set payment_due_at = now() - interval '16 minutes' where id = $1`, [unpaid.order.id]);
    const denied = await app.inject({ method: 'POST', url: '/internal/jobs/payment-deadlines', headers: { 'x-internal-token': 'errado' } });
    expect(denied.statusCode).toBe(404);
    const res = await app.inject({ method: 'POST', url: '/internal/jobs/payment-deadlines', headers: { 'x-internal-token': config().INTERNAL_JOBS_TOKEN } });
    expect(res.json().cancelled).toBeGreaterThanOrEqual(1);
    expect((await pool.query(`select status, cancel_reason from public.orders where id = $1`, [unpaid.order.id])).rows[0]).toEqual({
      status: 'cancelled',
      cancel_reason: 'Cancelada por falta de pagamento do frete',
    });
    expect((await pool.query(`select status from public.orders where id = $1`, [paidLate.order.id])).rows[0].status).toBe('paid');

    // Vencido há pouco e sem pagamento: aguarda a tolerância antes de cancelar.
    const waiting = await orderAwaitingPayment();
    await pool.query(`update public.orders set payment_due_at = now() - interval '1 minute' where id = $1`, [waiting.order.id]);
    await app.inject({ method: 'POST', url: '/internal/jobs/payment-deadlines', headers: { 'x-internal-token': config().INTERNAL_JOBS_TOKEN } });
    expect((await pool.query(`select status from public.orders where id = $1`, [waiting.order.id])).rows[0].status).toBe('awaiting_payment');
  });

  it('fila de e-mails envia, registra e reprocessa falhas', async () => {
    const { order } = await orderAwaitingPayment();
    const failing = { send: async () => { throw new Error('SMTP fora'); } };
    const service = new EmailService(pool, failing, 'http://app.test', app.log);
    await service.processQueue(500);
    const { rows } = await pool.query(`select status, attempts, last_error from public.email_outbox where order_id = $1`, [order.id]);
    expect(rows[0]).toEqual({ status: 'failed', attempts: 1, last_error: 'SMTP fora' });

    await pool.query(`update public.email_outbox set next_attempt_at = now() where order_id = $1`, [order.id]);
    const ok = new EmailService(pool, transport, 'http://app.test', app.log);
    await ok.processQueue(500);
    const { rows: after } = await pool.query(`select status, attempts, subject from public.email_outbox where order_id = $1`, [order.id]);
    expect(after[0].status).toBe('sent');
    expect(after[0].attempts).toBe(2);
    expect(after[0].subject).toContain(order.number);
    const email = transport.sent.find((s) => s.email.subject.includes(order.number))!;
    expect(email.email.text).toContain('R$');
    expect(email.email.text).not.toMatch(/\d{3}\.\d{3}\.\d{3}/);
  });
});

describe('InfinitePay (contrato HTTP)', () => {
  it('envia payload e cabeçalhos conforme a documentação', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ url: 'https://checkout.infinitepay.io/x', slug: 'abc' }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new InfinitePayProvider('alta', 'inchk_key', 'https://api.checkout.infinitepay.io', fake);
    const link = await provider.createCheckout({
      orderNsu: 'AD-1-x',
      amountCents: 3500,
      description: 'Frete',
      redirectUrl: 'https://app/retorno',
      webhookUrl: 'https://api/webhook',
      expiresAt: new Date('2026-12-01T00:00:00Z'),
      customer: { name: 'Maria', email: 'm@x.com', phone: '45999990000' },
      assuredInstallments: 0,
    });
    expect(link).toMatchObject({ url: 'https://checkout.infinitepay.io/x', slug: 'abc' });
    expect(calls[0]!.url).toBe('https://api.checkout.infinitepay.io/links');
    expect((calls[0]!.init.headers as Record<string, string>)['X-Api-Key']).toBe('inchk_key');
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.items[0]).toEqual({ quantity: 1, price: 3500, description: 'Frete' });
    expect(body.order_nsu).toBe('AD-1-x');
    expect(body.customer.phone_number).toBe('+5545999990000');
    expect(body.options).toMatchObject({ single_payment: true, valid_until: '2026-12-01T00:00:00.000Z', assured_installments: 0 });
    expect(body.webhook.events).toContain('paid');
  });

  it('sem API Key não envia options e só considera pago com success e paid', async () => {
    const responses = [{ url: 'https://l' }, { success: false, paid: true, amount: 100, paid_amount: 100 }, { success: true, paid: true, amount: 100, paid_amount: 110, installments: 2, capture_method: 'credit_card' }];
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return new Response(JSON.stringify(responses.shift()), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new InfinitePayProvider('alta', undefined, 'https://api', fake);
    await provider.createCheckout({ orderNsu: 'n', amountCents: 100, description: 'd', redirectUrl: 'r', webhookUrl: 'w', expiresAt: new Date(), customer: { name: 'M' } });
    expect(bodies[0]!.options).toBeUndefined();
    expect((await provider.checkPayment({ orderNsu: 'n', transactionNsu: 't', slug: 's' })).paid).toBe(false);
    const ok = await provider.checkPayment({ orderNsu: 'n', transactionNsu: 't', slug: 's' });
    expect(ok).toMatchObject({ paid: true, amountCents: 100, paidAmountCents: 110, installments: 2, captureMethod: 'credit_card' });
  });
});

describe('configuração', () => {
  it('sobe em produção só com o necessário para o login, sem pagamento simulado', async () => {
    const minimal = { DATABASE_URL: 'x', SUPABASE_URL: 'http://x.co', SUPABASE_ANON_KEY: 'x', SUPABASE_SERVICE_ROLE_KEY: 'x', NODE_ENV: 'production' } as NodeJS.ProcessEnv;
    const config = loadConfig(minimal);
    expect(config.PAYMENT_PROVIDER).toBe('sandbox');
    const provider = createPaymentProvider(config);
    expect(provider).toBeInstanceOf(DisabledProvider);
    await expect(provider.createCheckout({} as never)).rejects.toBeInstanceOf(ProviderError);
    expect(createPaymentProvider(loadConfig({ ...minimal, NODE_ENV: 'development' }))).toBeInstanceOf(SandboxProvider);
    // As chaves de CPF andam juntas.
    expect(() => loadConfig({ ...minimal, CPF_HASH_SECRET: 'a'.repeat(32) })).toThrow(/CPF_ENCRYPTION_KEY/);
  });
});

describe('importador', () => {
  const salesConfig = {
    kind: 'sales',
    sheet: 'Vendas',
    mapping: { sale_date: 'Data', customer_name: 'Cliente', product_name: 'Perfume', quantity: 'Quantidade', amount_paid: 'Valor total', payment_status: 'Pagamento', production_status: 'Status' },
    options: { quantity_is_volume: true, skip_file_duplicates: false },
  };
  const headers = ['Data', 'Cliente', 'Perfume', 'Valor por ml', 'Quantidade', 'Valor total', 'Pagamento', 'Status'];

  // Mesmas linhas, mesmos bytes: o ExcelJS grava a hora no arquivo, e o reenvio do mesmo arquivo é detectado pelo hash.
  const buffers = new Map<string, Buffer>();
  async function upload(rows: unknown[][]) {
    const key = JSON.stringify(rows);
    const buffer = buffers.get(key) ?? (await sheetBuffer([headers, ...rows]));
    buffers.set(key, buffer);
    const form = multipart(buffer, 'vendas.xlsx');
    const res = await app.inject({ method: 'POST', url: '/api/admin/imports', headers: { ...bearer(adminToken), ...form.headers }, payload: form.payload });
    expect(res.statusCode).toBe(201);
    return res.json();
  }
  const validate = (id: string, cfg: unknown = salesConfig) => app.inject({ method: 'POST', url: `/api/admin/imports/${id}/validate`, headers: bearer(adminToken), payload: cfg as object }).then((r) => r.json());
  const commit = (id: string, cfg: unknown = salesConfig) => app.inject({ method: 'POST', url: `/api/admin/imports/${id}/commit`, headers: bearer(adminToken), payload: cfg as object });

  it('só administrador importa; rejeita arquivo que não é xlsx', async () => {
    const buffer = await sheetBuffer([headers]);
    const form = multipart(buffer, 'v.xlsx');
    const denied = await app.inject({ method: 'POST', url: '/api/admin/imports', headers: { ...bearer(loginAs(operator)), ...form.headers }, payload: form.payload });
    expect(denied.statusCode).toBe(403);
    const fake = multipart(Buffer.from('não é excel'), 'v.xlsx');
    const bad = await app.inject({ method: 'POST', url: '/api/admin/imports', headers: { ...bearer(adminToken), ...fake.headers }, payload: fake.payload });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_FILE');
  });

  it('identifica abas, sugere mapeamento e mascara CPF na amostra', async () => {
    const buffer = await sheetBuffer([['Nome', 'CPF'], ['Ana Lima', '529.982.247-25']], 'Clientes');
    const form = multipart(buffer, 'c.xlsx');
    const res = await app.inject({ method: 'POST', url: '/api/admin/imports', headers: { ...bearer(adminToken), ...form.headers }, payload: form.payload });
    const body = res.json();
    expect(body.sheets[0].name).toBe('Clientes');
    expect(body.suggestions.customers.Clientes).toEqual({ full_name: 'Nome', cpf: 'CPF' });
    expect(JSON.stringify(body.sheets)).not.toContain('529.982.247-25');
    expect(body.sheets[0].sample[0].CPF).toBe('***.982.247-**');
  });

  it('valida sem gravar e aponta inconsistências, status desconhecidos e clientes não vinculados', async () => {
    const batch = await upload([
      ['2026-10-01', 'Carlos Souza', 'Khamrah', 8, 10, 'R$ 80,00', 'Pago', 'Estoque'],
      ['01/10/2026', 'Carlos Souza', 'Sauvage', 9, 5, '45,00', 'Pendente', 'Para decantar'],
      ['2026-10-02', '', 'Sem cliente', 1, 1, '10', 'Pago', 'Estoque'],
      ['data ruim', 'Carlos Souza', 'Aventus', 1, 1, 'abc', 'Talvez', 'Quem sabe'],
    ]);
    const report = await validate(batch.id);
    expect(report.totals).toMatchObject({ total: 4, created: 2, error: 2 });
    expect(report.unlinked_customers).toContain('Carlos Souza');
    expect(report.unmapped_values).toEqual({ payment_status: ['Talvez'], production_status: ['Quem sabe'] });
    const bad = report.rows.find((r: { row: number }) => r.row === 5);
    expect(bad.messages.join(' ')).toMatch(/Data inválida/);
    const { rows } = await pool.query(`select count(*)::int n from public.customers where full_name = 'Carlos Souza'`);
    expect(rows[0].n).toBe(0);

    const mapped = await validate(batch.id, { ...salesConfig, value_maps: { payment_status: { Talvez: 'pending' }, production_status: { 'Quem sabe': 'to_label' } } });
    expect(mapped.unmapped_values.payment_status).toEqual([]);
  });

  it('confirma, gera relatório, apaga dados brutos e a planilha deixa de mandar no que o sistema movimentou', async () => {
    const rows = [
      ['2026-09-01', 'Fernanda Dias', 'Khamrah', 8, 10, '80,00', 'Pago', 'Estoque'],
      ['2026-09-01', 'Fernanda Dias', 'Sauvage', 9, 5, '45,00', 'Pendente', 'Estoque'],
      ['2026-09-02', 'Fernanda Dias', 'Aventus', 30, 5, '150,00', 'Pago', 'Para decantar'],
    ];
    const first = await upload(rows);
    const res = await commit(first.id);
    expect(res.statusCode).toBe(200);
    expect(res.json().totals).toMatchObject({ created: 3, error: 0 });

    const { rows: batch } = await pool.query(`select status, raw_rows, created_count from public.import_batches where id = $1`, [first.id]);
    expect(batch[0]).toMatchObject({ status: 'committed', raw_rows: null, created_count: 3 });
    const { rows: stock } = await pool.query(`select volume_ml, quantity, amount_paid_cents, payment_status from public.stock_items where product_name = 'Khamrah' and customer_id = (select id from public.customers where full_name = 'Fernanda Dias')`);
    expect(stock[0]).toEqual({ volume_ml: 10, quantity: 1, amount_paid_cents: 8000, payment_status: 'paid' });
    expect((await commit(first.id)).statusCode).toBe(409);

    // Mesmo conteúdo novamente: nada muda.
    const again = await upload(rows);
    expect(again.already_imported_at).not.toBeNull();
    const repeat = await commit(again.id);
    expect(repeat.json().totals).toMatchObject({ created: 0, updated: 0, ignored: 3 });

    // Cliente real se cadastra, é vinculado e reserva o Khamrah.
    const c = await createCustomer(pool, 'pending_approval');
    const { rows: imported } = await pool.query(`select id from public.customers where full_name = 'Fernanda Dias' and status = 'imported'`);
    const admin = (await pool.query(`select id from public.profiles where role = 'admin' limit 1`)).rows[0].id;
    await asUser(pool, admin, (client) => client.query(`select public.approve_customer($1, $2)`, [c.customerId, imported[0].id]));
    const { rows: mine } = await pool.query(`select id, product_name from public.stock_items where customer_id = $1`, [c.customerId]);
    expect(mine).toHaveLength(3);
    const khamrah = mine.find((m) => m.product_name === 'Khamrah');
    await asUser(pool, c.userId, (client) => client.query(`select public.request_shipment($1::uuid[], true, false, 'k1')`, [[khamrah.id]]));

    // Nova planilha tenta mudar tudo: item reservado é preservado; Sauvage (sem movimentação) atualiza; novo item entra na conta vinculada.
    const changed = await upload([
      ['2026-09-01', 'Fernanda Dias', 'Khamrah', 8, 10, '80,00', 'Pago', 'Entregue'],
      ['2026-09-01', 'Fernanda Dias', 'Sauvage', 9, 5, '45,00', 'Pago', 'Estoque'],
      ['2026-09-02', 'Fernanda Dias', 'Aventus', 30, 5, '150,00', 'Pago', 'Para decantar'],
      ['2026-10-05', 'Fernanda Dias', 'Baccarat', 20, 5, '100,00', 'Pago', 'Estoque'],
    ]);
    const report = (await commit(changed.id)).json();
    // Khamrah e Sauvage mudam de chave ao alterar status? Não: a chave não usa status.
    expect(report.totals.created).toBe(1);
    expect(report.totals.updated).toBe(1);
    expect(report.totals.ignored).toBe(1);
    expect(report.totals.protected).toBe(1);

    const { rows: after } = await pool.query(`select product_name, production_status, payment_status, customer_id from public.stock_items where customer_id = $1 order by product_name`, [c.customerId]);
    expect(after.find((a) => a.product_name === 'Khamrah').production_status).toBe('stock');
    expect(after.find((a) => a.product_name === 'Sauvage').payment_status).toBe('paid');
    expect(after.find((a) => a.product_name === 'Baccarat')).toBeDefined();
    const { rows: active } = await pool.query(`select 1 from public.reservations where stock_item_id = $1 and status = 'active'`, [khamrah.id]);
    expect(active).toHaveLength(1);
  });

  it('duplicidade na própria planilha é sinalizada e pode ser ignorada', async () => {
    const dup = [
      ['2026-08-01', 'Rita Alves', 'Sauvage', 9, 5, '45,00', 'Pago', 'Estoque'],
      ['2026-08-01', 'Rita Alves', 'Sauvage', 9, 5, '45,00', 'Pago', 'Estoque'],
    ];
    const batch = await upload(dup);
    const warned = await validate(batch.id);
    expect(warned.rows[1].messages[0]).toMatch(/Possível duplicidade/);
    const skip = await validate(batch.id, { ...salesConfig, options: { quantity_is_volume: true, skip_file_duplicates: true } });
    expect(skip.totals).toMatchObject({ created: 1, ignored: 1 });
  });

  it('nome não alcança conta existente: homônimo não recebe estoque', async () => {
    const homonym = await createCustomer(pool);
    await pool.query(`update public.customers set full_name = 'Pedro Homônimo', normalized_name = public.normalize_name('Pedro Homônimo') where id = $1`, [homonym.customerId]);
    const batch = await upload([['2026-08-02', 'Pedro Homônimo', 'Sauvage', 9, 5, '45,00', 'Pago', 'Estoque']]);
    expect((await commit(batch.id)).statusCode).toBe(200);
    const { rows } = await pool.query(`select count(*)::int n from public.stock_items where customer_id = $1`, [homonym.customerId]);
    expect(rows[0].n).toBe(0);
  });
});
