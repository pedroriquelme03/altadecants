import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { adminCustomerSchema, loginSchema, maskCpf, onlyDigits, recoverySchema, signupSchema, staffSchema } from '@alta/shared';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError, z } from 'zod';
import type { Config } from './config';
import { EmailService, type EmailTransport } from './email/service';
import { ImportService } from './imports/service';
import type { AuthGateway } from './lib/auth-gateway';
import { CpfVault, safeEqual, UnavailableCpfVault } from './lib/crypto';
import { AppError, type Db, toAppError, withTx } from './lib/db';
import { JobRunner } from './jobs/runner';
import { type PaymentProvider, SandboxProvider } from './payments/provider';
import { PaymentService } from './payments/service';
import { createSuperFreteClient, type SuperFreteClient } from './lib/superfrete';

export interface AppDeps {
  config: Config;
  db: Db;
  auth: AuthGateway;
  payments: PaymentProvider;
  emailTransport: (app: FastifyInstance) => EmailTransport;
  superfrete?: SuperFreteClient;
  rateLimit?: boolean;
}

interface Actor {
  userId: string;
  role: 'admin' | 'operator' | 'customer';
}

const uuid = z.uuid();

export async function buildApp(deps: AppDeps) {
  const { config, db, auth } = deps;
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.authorization', 'req.headers.x-internal-token'] },
    trustProxy: true,
    bodyLimit: 1024 * 1024,
  });

  const vault =
    config.CPF_HASH_SECRET && config.CPF_ENCRYPTION_KEY ? new CpfVault(config.CPF_HASH_SECRET, config.CPF_ENCRYPTION_KEY) : new UnavailableCpfVault();
  if (config.NODE_ENV !== 'test') {
    // Recursos que ficam desligados por falta de configuração; a API sobe mesmo assim.
    if (vault instanceof UnavailableCpfVault) app.log.warn('CPF_HASH_SECRET/CPF_ENCRYPTION_KEY ausentes: cadastro e login por CPF indisponíveis');
    if (!config.INTERNAL_JOBS_TOKEN) app.log.warn('INTERNAL_JOBS_TOKEN ausente: /internal/jobs desligado');
    if (config.NODE_ENV === 'production' && config.PAYMENT_PROVIDER === 'sandbox') {
      app.log.warn(config.PAYMENT_TEST_MODE ? 'Pagamento em MODO DE TESTE: pagamentos simulados, nada é cobrado' : 'InfinitePay não configurada: pagamento online desligado');
    }
    if (config.NODE_ENV === 'production' && config.EMAIL_PROVIDER === 'console') app.log.warn('Resend não configurado: e-mails só vão para o log');
  }
  const emails = new EmailService(db, deps.emailTransport(app), config.APP_URL, app.log);
  const paymentService = new PaymentService(db, deps.payments, config, app.log);
  const imports = new ImportService(db, vault);
  const superfrete = deps.superfrete ?? createSuperFreteClient(config);
  const jobs = new JobRunner(db, emails, paymentService, app.log);
  app.decorate('jobs', jobs);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: config.CORS_ORIGINS.split(',').map((o) => o.trim()), credentials: false });
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
  await app.register(rateLimit, { global: false });

  const authLimit = (max: number) =>
    deps.rateLimit === false ? {} : { config: { rateLimit: { max, timeWindow: '1 minute' } } };

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: { code: 'VALIDATION', message: error.issues[0]?.message ?? 'Dados inválidos.', details: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }
    const known = toAppError(error);
    if (known) {
      return reply.status(known.status).send({ error: { code: known.code, message: known.message, details: known.details } });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { code: 'REQUEST_ERROR', message: status === 429 ? 'Muitas tentativas. Aguarde um minuto.' : 'Requisição inválida.' } });
    }
    request.log.error({ err: error }, 'Erro não tratado');
    return reply.status(500).send({ error: { code: 'INTERNAL', message: 'Erro interno. Tente novamente.' } });
  });

  async function requireActor(request: FastifyRequest, roles?: Actor['role'][]): Promise<Actor> {
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
    const userId = token ? await auth.getUserId(token) : null;
    if (!userId) throw new AppError(401, 'UNAUTHENTICATED', 'Sessão inválida. Entre novamente.');
    const {
      rows: [profile],
    } = await db.query(`select role, active from public.profiles where id = $1`, [userId]);
    if (!profile?.active) throw new AppError(403, 'FORBIDDEN', 'Acesso não permitido.');
    if (roles && !roles.includes(profile.role)) throw new AppError(403, 'FORBIDDEN', 'Acesso não permitido.');
    return { userId, role: profile.role };
  }

  const verifyLink = (tokenHash: string, type: string) => `${config.APP_URL}/verificar-email?token_hash=${encodeURIComponent(tokenHash)}&type=${type}`;
  const resetLink = (tokenHash: string) => `${config.APP_URL}/redefinir-senha?token_hash=${encodeURIComponent(tokenHash)}&type=recovery`;

  // -------------------------------------------------------------------------
  // Saúde
  // -------------------------------------------------------------------------
  app.get('/health', async () => {
    await db.query('select 1');
    return { status: 'ok' };
  });

  // -------------------------------------------------------------------------
  // Cadastro e autenticação
  // -------------------------------------------------------------------------
  /** Cria o acesso e o cliente. Quem se cadastra sozinho já aceitou os termos e as regras. */
  async function createCustomerAccount(input: z.output<typeof adminCustomerSchema>, source: 'signup' | 'admin', conflict: AppError) {
    const cpfHash = vault.hash(input.cpf);
    const {
      rows: [taken],
    } = await db.query(
      `select 1 from public.customer_secrets where cpf_hash = $1 and has_account and active
       union all select 1 from public.customers where lower(email) = $2 and user_id is not null limit 1`,
      [cpfHash, input.email],
    );
    if (taken) throw conflict;

    const { userId, tokenHash } = await auth.createUnconfirmedUser({ email: input.email, password: input.password, fullName: input.full_name }).catch((error) => {
      if (error instanceof AppError && error.code === 'SIGNUP_CONFLICT') throw conflict;
      throw error;
    });

    let customerId: string;
    try {
      customerId = await withTx(db, async (client) => {
        const {
          rows: [terms],
        } = await client.query(`select value #>> '{}' as v from public.settings where key = 'legal.terms_version'`);
        const {
          rows: [customer],
        } = await client.query(
          `insert into public.customers (user_id, full_name, normalized_name, email, phone, cpf_masked, status, source, terms_version, terms_accepted_at)
           values ($1, $2, public.normalize_name($2), $3, $4, $5, 'pending_email', $7, $6, case when $6::text is null then null else now() end) returning id`,
          [userId, input.full_name, input.email, input.phone, maskCpf(input.cpf), source === 'signup' ? (terms?.v ?? '') : null, source],
        );
        await client.query(`insert into public.customer_secrets (customer_id, cpf_hash, cpf_encrypted, has_account) values ($1, $2, $3, true)`, [
          customer.id,
          cpfHash,
          vault.encrypt(input.cpf),
        ]);
        await client.query(
          `insert into public.customer_addresses (customer_id, recipient_name, cep, street, number, complement, neighborhood, city, state)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [customer.id, input.full_name, input.address.cep, input.address.street, input.address.number, input.address.complement || null, input.address.neighborhood, input.address.city, input.address.state],
        );
        if (source === 'signup') await client.query(`select public._log_account_rules($1, $2)`, [customer.id, userId]);
        return customer.id as string;
      });
    } catch (error) {
      await auth.deleteUser(userId).catch(() => {});
      if ((error as { code?: string }).code === '23505') throw conflict;
      throw error;
    }

    return { userId, tokenHash, customerId };
  }

  app.post('/api/auth/signup', authLimit(5), async (request, reply) => {
    const input = signupSchema.parse(request.body);
    // Mensagem única: não revela se o CPF ou e-mail existem, nem se há estoque vinculado.
    const conflict = new AppError(409, 'SIGNUP_CONFLICT', 'Não foi possível concluir o cadastro com estes dados. Se você já tem conta, entre ou recupere sua senha.');
    const { userId, tokenHash, customerId } = await createCustomerAccount(input, 'signup', conflict);

    if (!config.SIGNUP_EMAIL_CONFIRMATION) {
      // O gatilho de auth.users move o cliente para pending_approval ao confirmar o e-mail.
      await auth.confirmEmail(userId);
      return reply.status(201).send({ status: 'pending_approval' });
    }

    await emails.sendTransactional('email_verification', input.email, { name: input.full_name, link: verifyLink(tokenHash, 'magiclink') }, customerId);
    return reply.status(201).send({ status: 'pending_email' });
  });

  app.post('/api/auth/login', authLimit(10), async (request) => {
    const { identifier, password } = loginSchema.parse(request.body);
    const invalid = new AppError(401, 'INVALID_CREDENTIALS', 'CPF ou senha incorretos.');
    const isEmail = identifier.includes('@');
    let email: string | undefined;

    if (isEmail) {
      email = identifier.toLowerCase();
    } else {
      const {
        rows: [row],
      } = await db.query(
        `select c.email from public.customer_secrets s join public.customers c on c.id = s.customer_id
          where s.cpf_hash = $1 and s.has_account and s.active`,
        [vault.hash(onlyDigits(identifier))],
      );
      email = row?.email;
    }
    if (!email) throw invalid;

    const result = await auth.signIn(email, password);
    if (!result.ok) {
      if (result.reason === 'email_not_confirmed') {
        throw new AppError(403, 'EMAIL_NOT_CONFIRMED', 'Confirme seu e-mail para continuar. Verifique sua caixa de entrada.');
      }
      throw invalid;
    }

    const {
      rows: [profile],
    } = await db.query(`select role, active from public.profiles where id = $1`, [result.userId]);
    // Login por e-mail é exclusivo da equipe; cliente entra com CPF.
    if (!profile || (isEmail && profile.role === 'customer')) throw invalid;
    if (!profile.active) throw new AppError(403, 'ACCOUNT_DISABLED', 'Este acesso está desativado.');

    return { session: result.session, role: profile.role };
  });

  app.post('/api/auth/resend-verification', authLimit(3), async (request) => {
    const { identifier } = recoverySchema.parse(request.body);
    const {
      rows: [customer],
    } = await db.query(
      `select c.id, c.full_name, c.email from public.customers c
         left join public.customer_secrets s on s.customer_id = c.id and s.active and s.has_account
        where c.status = 'pending_email' and c.user_id is not null and (s.cpf_hash = $1 or lower(c.email) = $2) limit 1`,
      [vault.hash(onlyDigits(identifier)), identifier.toLowerCase()],
    );
    if (customer) {
      const token = await auth.verificationToken(customer.email);
      if (token) {
        await emails.sendTransactional('email_verification', customer.email, { name: customer.full_name, link: verifyLink(token, 'magiclink') }, customer.id);
      }
    }
    return { status: 'ok' };
  });

  app.post('/api/auth/recover', authLimit(5), async (request) => {
    const { identifier } = recoverySchema.parse(request.body);
    let target: { email: string; name: string; id: string | null } | undefined;
    if (identifier.includes('@')) {
      const { rows } = await db.query(
        `select u.email, p.full_name as name, c.id from auth.users u
           join public.profiles p on p.id = u.id
           left join public.customers c on c.user_id = u.id
          where lower(u.email) = $1 and p.role in ('admin', 'operator')`,
        [identifier.toLowerCase()],
      );
      target = rows[0];
    } else {
      const { rows } = await db.query(
        `select c.email, c.full_name as name, c.id from public.customer_secrets s join public.customers c on c.id = s.customer_id
          where s.cpf_hash = $1 and s.has_account and s.active`,
        [vault.hash(onlyDigits(identifier))],
      );
      target = rows[0];
    }
    if (target?.email) {
      const token = await auth.recoveryToken(target.email);
      if (token) {
        await emails.sendTransactional('password_recovery', target.email, { name: target.name, link: resetLink(token) }, target.id);
      }
    }
    // Resposta idêntica exista ou não a conta.
    return { status: 'ok' };
  });

  // -------------------------------------------------------------------------
  // Pagamentos
  // -------------------------------------------------------------------------
  app.post('/api/orders/:id/checkout', async (request) => {
    const actor = await requireActor(request, ['customer']);
    const orderId = uuid.parse((request.params as { id: string }).id);
    const {
      rows: [order],
    } = await db.query(
      `select o.id from public.orders o join public.customers c on c.id = o.customer_id
        where o.id = $1 and c.user_id = $2 and c.status = 'approved'`,
      [orderId, actor.userId],
    );
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Pedido não encontrado.');
    const charge = await paymentService.getCheckout(orderId);
    return { checkout_url: charge.checkout_url, amount_cents: charge.amount_cents, expires_at: charge.expires_at };
  });

  // Retorno do checkout: o cliente volta com os identificadores, e o backend confere no provedor.
  app.post('/api/orders/:id/payment-return', authLimit(20), async (request) => {
    const actor = await requireActor(request, ['customer']);
    const orderId = uuid.parse((request.params as { id: string }).id);
    const body = z
      .object({ order_nsu: z.string().min(1).max(100), transaction_nsu: z.string().min(1).max(100), slug: z.string().min(1).max(200), receipt_url: z.url().optional() })
      .parse(request.body);
    const {
      rows: [charge],
    } = await db.query(
      `select ch.public_ref from public.charges ch
         join public.orders o on o.id = ch.order_id
         join public.customers c on c.id = o.customer_id
        where o.id = $1 and c.user_id = $2 and ch.public_ref = $3`,
      [orderId, actor.userId, body.order_nsu],
    );
    if (!charge) throw new AppError(404, 'NOT_FOUND', 'Cobrança não encontrada.');
    const result = await paymentService.handleNotice({
      source: 'redirect',
      event: 'paid',
      orderNsu: body.order_nsu,
      transactionNsu: body.transaction_nsu,
      slug: body.slug,
      receiptUrl: body.receipt_url,
      payload: { order_nsu: body.order_nsu, transaction_nsu: body.transaction_nsu, invoice_slug: body.slug },
    });
    return { outcome: result.outcome };
  });

  // A InfinitePay não assina o webhook: a URL carrega um segredo e todo aviso é reconfirmado na API dela.
  app.post('/api/webhooks/payments/:token', async (request, reply) => {
    const expected = config.INFINITEPAY_WEBHOOK_TOKEN ?? (deps.payments instanceof SandboxProvider ? 'sandbox' : '');
    if (!expected || !safeEqual((request.params as { token: string }).token, expected)) {
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Não encontrado.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const orderNsu = typeof body.order_nsu === 'string' ? body.order_nsu : null;
    const transactionNsu = typeof body.transaction_nsu === 'string' ? body.transaction_nsu : null;
    const slug = typeof body.invoice_slug === 'string' ? body.invoice_slug : typeof body.slug === 'string' ? body.slug : null;
    if (!orderNsu || !transactionNsu || !slug) {
      request.log.warn('Webhook de pagamento sem identificadores');
      return reply.status(400).send({ status: 'invalid' });
    }
    const rawEvent = body.event ?? body.type ?? body.status;
    const event = typeof rawEvent === 'string' && ['paid', 'refunded', 'canceled', 'settled', 'created', 'payment_failed'].includes(rawEvent) ? rawEvent : 'paid';
    const result = await paymentService.handleNotice({
      source: 'webhook',
      event,
      orderNsu,
      transactionNsu,
      slug,
      receiptUrl: typeof body.receipt_url === 'string' ? body.receipt_url : null,
      payload: body,
    });
    // Status fora de 2xx faz o provedor reenviar: só pedimos isso se a verificação falhou.
    return reply.status(result.retry ? 400 : 200).send({ status: result.outcome });
  });

  if (deps.payments instanceof SandboxProvider) {
    const sandbox = deps.payments;
    // Existe apenas com o provedor sandbox: em desenvolvimento ou com PAYMENT_TEST_MODE em produção.
    app.post('/api/sandbox/pay', async (request) => {
      const actor = await requireActor(request);
      const body = z.object({ nsu: z.string(), method: z.enum(['pix', 'credit_card']).default('pix') }).parse(request.body);
      const {
        rows: [charge],
      } = await db.query(
        `select ch.amount_cents, ch.provider_slug, ch.order_id, c.user_id
           from public.charges ch join public.orders o on o.id = ch.order_id join public.customers c on c.id = o.customer_id
          where ch.public_ref = $1`,
        [body.nsu],
      );
      if (!charge || (actor.role === 'customer' && charge.user_id !== actor.userId)) throw new AppError(404, 'NOT_FOUND', 'Cobrança não encontrada.');
      const payment = sandbox.simulatePayment(body.nsu, body.method, undefined, {
        amountCents: charge.amount_cents,
        slug: charge.provider_slug ?? `sandbox-${body.nsu}`,
        redirectUrl: `${config.APP_URL}/portal/envios/${charge.order_id}?pagamento=retorno`,
      });
      await paymentService.handleNotice({
        source: 'webhook',
        event: 'paid',
        orderNsu: body.nsu,
        transactionNsu: payment.transactionNsu,
        slug: payment.slug,
        payload: { order_nsu: body.nsu, transaction_nsu: payment.transactionNsu, invoice_slug: payment.slug },
      });
      return { redirect_url: payment.redirectUrl };
    });
  }

  // -------------------------------------------------------------------------
  // Administração
  // -------------------------------------------------------------------------
  // Cliente cadastrado pela equipe: fica aguardando aprovação, que o painel faz em seguida.
  app.post('/api/admin/customers', async (request, reply) => {
    await requireActor(request, ['admin']);
    const input = adminCustomerSchema.parse(request.body);
    const { userId, customerId } = await createCustomerAccount(input, 'admin', new AppError(409, 'CUSTOMER_CONFLICT', 'Já existe uma conta com este CPF ou e-mail.'));
    await auth.confirmEmail(userId);
    return reply.status(201).send({ id: customerId });
  });

  app.post('/api/admin/staff', async (request, reply) => {
    await requireActor(request, ['admin']);
    const input = staffSchema.parse(request.body);
    const { userId } = await auth.createConfirmedUser({ email: input.email, fullName: input.full_name });
    await db.query(`update public.profiles set role = $2, full_name = $3 where id = $1`, [userId, input.role, input.full_name]);
    const token = await auth.recoveryToken(input.email);
    if (token) {
      await emails.sendTransactional('staff_invite', input.email, { name: input.full_name, link: resetLink(token) });
    }
    return reply.status(201).send({ id: userId });
  });

  app.get('/api/admin/staff', async (request) => {
    await requireActor(request, ['admin']);
    const { rows } = await db.query(
      `select p.id, p.full_name, p.role, p.active, u.email, p.created_at
         from public.profiles p join auth.users u on u.id = p.id
        where p.role in ('admin', 'operator') order by p.created_at`,
    );
    return { staff: rows };
  });

  // CPF completo: apenas administrador, sempre auditado.
  app.get('/api/admin/customers/:id/cpf', async (request) => {
    const actor = await requireActor(request, ['admin']);
    const id = uuid.parse((request.params as { id: string }).id);
    const {
      rows: [secret],
    } = await db.query(`select cpf_encrypted from public.customer_secrets where customer_id = $1`, [id]);
    if (!secret) throw new AppError(404, 'NOT_FOUND', 'CPF não informado para este cliente.');
    await db.query(
      `insert into public.audit_logs (actor_id, actor_role, action, entity, entity_id, ip, user_agent) values ($1, $2, 'cpf_revealed', 'customers', $3, $4, $5)`,
      [actor.userId, actor.role, id, request.ip, request.headers['user-agent'] ?? null],
    );
    return { cpf: vault.decrypt(secret.cpf_encrypted) };
  });

  // Sugestões de vínculo: compara CPF sem expor o valor e cruza nome e e-mail.
  app.get('/api/admin/customers/:id/link-suggestions', async (request) => {
    await requireActor(request, ['admin']);
    const id = uuid.parse((request.params as { id: string }).id);
    const { rows } = await db.query(
      `with me as (
         select c.id, c.normalized_name, lower(c.email) as email, c.phone, s.cpf_hash
           from public.customers c left join public.customer_secrets s on s.customer_id = c.id
          where c.id = $1
       )
       select i.id, i.full_name, i.email, i.phone, i.cpf_masked,
              (select count(*)::int from public.stock_items si where si.customer_id = i.id) as stock_count,
              (select coalesce(sum(si.amount_paid_cents), 0)::int from public.stock_items si where si.customer_id = i.id) as stock_total_cents,
              (ms.cpf_hash is not null and ms.cpf_hash = me.cpf_hash) as cpf_match,
              (i.normalized_name = me.normalized_name) as name_match,
              (lower(i.email) = me.email) as email_match
         from public.customers i
         cross join me
         left join public.customer_secrets ms on ms.customer_id = i.id and ms.active
        where i.status = 'imported' and i.user_id is null
          and ((ms.cpf_hash is not null and ms.cpf_hash = me.cpf_hash) or i.normalized_name = me.normalized_name or lower(i.email) = me.email)
        order by cpf_match desc, email_match desc, name_match desc limit 20`,
      [id],
    );
    return { suggestions: rows };
  });

  // Cotação de frete na SuperFrete: usa a caixa registrada e o CEP de entrega do pedido.
  // Só consulta; a equipe escolhe o que enviar ao cliente com publish_freight_options.
  app.post('/api/staff/orders/:id/freight-quote', async (request) => {
    await requireActor(request, ['admin', 'operator']);
    const id = uuid.parse((request.params as { id: string }).id);
    const {
      rows: [row],
    } = await db.query(
      `select o.status, o.address_snapshot ->> 'cep' as to_cep, b.weight_grams, b.length_cm, b.width_cm, b.height_cm,
              (select value #>> '{}' from public.settings where key = 'company.origin_cep') as from_cep
         from public.orders o left join public.boxes b on b.order_id = o.id
        where o.id = $1`,
      [id],
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Pedido não encontrado.');
    if (row.weight_grams === null) throw new AppError(422, 'BOX_REQUIRED', 'Registre embalagem, peso e dimensões antes da cotação.');
    const result = await superfrete.quote({
      fromCep: row.from_cep ?? '',
      toCep: row.to_cep ?? '',
      weightGrams: Number(row.weight_grams),
      lengthCm: Number(row.length_cm),
      widthCm: Number(row.width_cm),
      heightCm: Number(row.height_cm),
    });
    return { ...result, environment: superfrete.environment };
  });

  // Etiqueta automática: cria na SuperFrete, paga com o saldo da carteira e registra no pedido.
  // Repetir a chamada é seguro: reaproveita a etiqueta já criada (ex.: paga depois pelo app da SuperFrete).
  const labelColumns = 'superfrete_id, service_id, status, price_cents, tracking, print_url, last_error, created_at, updated_at';

  app.get('/api/staff/orders/:id/superfrete-label', async (request) => {
    await requireActor(request, ['admin', 'operator']);
    const id = uuid.parse((request.params as { id: string }).id);
    const {
      rows: [label],
    } = await db.query(`select ${labelColumns} from public.superfrete_labels where order_id = $1`, [id]);
    if (!label) return { label: null };
    if (label.status !== 'pending' && !label.tracking && superfrete.configured) {
      try {
        const info = await superfrete.labelInfo(label.superfrete_id);
        const {
          rows: [updated],
        } = await db.query(
          `update public.superfrete_labels set status = $2, tracking = $3, updated_at = now() where order_id = $1 returning ${labelColumns}`,
          [id, info.status, info.tracking],
        );
        return { label: updated };
      } catch (error) {
        request.log.warn({ err: error, orderId: id }, 'Falha ao atualizar etiqueta SuperFrete');
      }
    }
    return { label };
  });

  app.post('/api/staff/orders/:id/superfrete-label', async (request) => {
    const actor = await requireActor(request, ['admin', 'operator']);
    const id = uuid.parse((request.params as { id: string }).id);
    const {
      rows: [order],
    } = await db.query(
      `select o.id, o.number, o.status, o.address_hold, o.address_snapshot, c.id as customer_id, c.full_name, c.email, c.phone,
              b.weight_grams, b.length_cm, b.width_cm, b.height_cm,
              (select f.service_id from public.freight_options f where f.order_id = o.id and f.status = 'chosen' order by f.created_at desc limit 1) as service_id
         from public.orders o join public.customers c on c.id = o.customer_id left join public.boxes b on b.order_id = o.id
        where o.id = $1`,
      [id],
    );
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Pedido não encontrado.');
    let {
      rows: [label],
    } = await db.query(`select ${labelColumns} from public.superfrete_labels where order_id = $1`, [id]);
    if (order.status !== 'paid') {
      if (label && order.status !== 'cancelled') return { label, registered: true };
      throw new AppError(409, 'PAYMENT_REQUIRED', 'A etiqueta só pode ser gerada após a confirmação do pagamento.');
    }
    if (order.address_hold) throw new AppError(409, 'ADDRESS_HOLD', 'Há alteração de endereço em análise. Aguarde a decisão da administração.');

    if (!label || label.status === 'canceled') {
      if (!order.service_id) {
        throw new AppError(422, 'SERVICE_REQUIRED', 'Este pedido foi cotado manualmente: gere a etiqueta no site da SuperFrete e registre aqui.');
      }
      if (order.weight_grams === null) throw new AppError(422, 'BOX_REQUIRED', 'Registre embalagem, peso e dimensões.');
      const { rows: settingRows } = await db.query(
        `select key, value #>> '{}' as value from public.settings where key like 'company.%'`,
      );
      const setting = Object.fromEntries(settingRows.map((r) => [r.key, (r.value ?? '').trim()])) as Record<string, string>;
      const sender = {
        name: setting['company.legal_name'] || setting['company.name'] || 'Alta Decants',
        street: setting['company.sender_street'] ?? '',
        number: setting['company.sender_number'] ?? '',
        complement: setting['company.sender_complement'] ?? '',
        district: setting['company.sender_district'] ?? '',
        city: setting['company.sender_city'] ?? '',
        state: setting['company.sender_state'] ?? '',
        cep: setting['company.origin_cep'] ?? '',
        email: setting['company.email'] || null,
      };
      if (!sender.street || !sender.district || !sender.city || sender.state.length !== 2 || sender.cep.replace(/\D/g, '').length !== 8) {
        throw new AppError(422, 'SENDER_REQUIRED', 'Cadastre o endereço do remetente em Configurações → Dados da empresa (rua, bairro, cidade, UF e CEP de origem).');
      }
      const to = (order.address_snapshot ?? {}) as Record<string, string | undefined>;
      let document: string | null = null;
      const {
        rows: [secret],
      } = await db.query(`select cpf_encrypted from public.customer_secrets where customer_id = $1`, [order.customer_id]);
      if (secret?.cpf_encrypted) {
        try {
          document = vault.decrypt(secret.cpf_encrypted);
        } catch {
          document = null;
        }
      }
      const { rows: items } = await db.query(
        `select product_name, volume_ml, quantity, amount_paid_cents from public.order_items where order_id = $1 order by product_name`,
        [id],
      );
      const created = await superfrete.createLabel({
        serviceId: Number(order.service_id),
        from: sender,
        to: {
          name: to.recipient_name || order.full_name,
          street: to.street ?? '',
          number: to.number ?? '',
          complement: to.complement ?? null,
          district: to.neighborhood ?? '',
          city: to.city ?? '',
          state: to.state ?? '',
          cep: to.cep ?? '',
          email: order.email,
          phone: order.phone,
          document,
        },
        products: items.map((item) => ({
          name: item.volume_ml ? `Decant ${item.product_name} ${Number(item.volume_ml)}ml` : `Decant ${item.product_name}`,
          quantity: Math.max(1, Number(item.quantity)),
          unitaryValueCents: Math.round(Number(item.amount_paid_cents) / Math.max(1, Number(item.quantity))),
        })),
        weightGrams: Number(order.weight_grams),
        lengthCm: Number(order.length_cm),
        widthCm: Number(order.width_cm),
        heightCm: Number(order.height_cm),
        tag: String(order.number),
      });
      ({
        rows: [label],
      } = await db.query(
        `insert into public.superfrete_labels (order_id, superfrete_id, service_id, status, price_cents, created_by)
         values ($1, $2, $3, $4, $5, $6)
         on conflict (order_id) do update set superfrete_id = excluded.superfrete_id, service_id = excluded.service_id, status = excluded.status,
           price_cents = excluded.price_cents, tracking = null, print_url = null, last_error = null, created_by = excluded.created_by, updated_at = now()
         returning ${labelColumns}`,
        [id, created.id, order.service_id, created.status, created.price_cents, actor.userId],
      ));
    }

    let info = await superfrete.labelInfo(label.superfrete_id);
    if (info.status === 'canceled') {
      await db.query(`update public.superfrete_labels set status = 'canceled', updated_at = now() where order_id = $1`, [id]);
      throw new AppError(409, 'LABEL_CANCELED', 'A etiqueta foi cancelada na SuperFrete. Clique de novo para gerar outra.');
    }
    if (info.status === 'pending') {
      const payment = await superfrete.payLabel(label.superfrete_id);
      if (!payment.paid) {
        const {
          rows: [pending],
        } = await db.query(
          `update public.superfrete_labels set status = 'pending', last_error = $2, updated_at = now() where order_id = $1 returning ${labelColumns}`,
          [id, payment.message ?? null],
        );
        return { label: pending, registered: false };
      }
      info = await superfrete.labelInfo(label.superfrete_id);
    }
    const printUrl = await superfrete.printUrl(label.superfrete_id);
    const registered = await withTx(db, async (client) => {
      await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: actor.userId, role: 'authenticated' })]);
      await client.query(`select public.register_label($1, $2, $3, $4)`, [id, label.superfrete_id, printUrl, info.price_cents || label.price_cents]);
      const {
        rows: [row],
      } = await client.query(
        `update public.superfrete_labels set status = $2, tracking = $3, print_url = $4, price_cents = $5, last_error = null, updated_at = now()
          where order_id = $1 returning ${labelColumns}`,
        [id, info.status === 'pending' ? 'released' : info.status, info.tracking, printUrl, info.price_cents || label.price_cents],
      );
      return row;
    });
    return { label: registered, registered: true };
  });

  app.get('/api/admin/integrations', async (request) => {
    await requireActor(request, ['admin']);
    const { rows } = await db.query(`select status, count(*)::int as n from public.email_outbox group by status`);
    return {
      payment: {
        provider: deps.payments.name,
        configured: config.PAYMENT_PROVIDER === 'infinitepay',
        handle: config.INFINITEPAY_HANDLE ?? null,
        api_key_configured: Boolean(config.INFINITEPAY_API_KEY),
        webhook_configured: Boolean(config.INFINITEPAY_WEBHOOK_TOKEN),
      },
      email: { provider: config.EMAIL_PROVIDER, from: config.EMAIL_FROM, outbox: Object.fromEntries(rows.map((r) => [r.status, r.n])) },
      superfrete: { mode: superfrete.configured ? 'api' : 'manual', environment: superfrete.environment },
      jobs: { enabled: config.RUN_JOBS },
    };
  });

  // -------------------------------------------------------------------------
  // Importador
  // -------------------------------------------------------------------------
  app.post('/api/admin/imports', async (request, reply) => {
    const actor = await requireActor(request, ['admin']);
    const file = await request.file();
    if (!file) throw new AppError(400, 'NO_FILE', 'Envie um arquivo .xlsx.');
    if (!/\.xlsx$/i.test(file.filename)) throw new AppError(400, 'INVALID_FILE', 'Envie um arquivo no formato .xlsx.');
    const buffer = await file.toBuffer();
    return reply.status(201).send(await imports.upload(buffer, file.filename, actor.userId));
  });

  app.post('/api/admin/imports/:id/validate', async (request) => {
    await requireActor(request, ['admin']);
    return imports.validate(uuid.parse((request.params as { id: string }).id), request.body);
  });

  app.post('/api/admin/imports/:id/commit', async (request) => {
    const actor = await requireActor(request, ['admin']);
    return imports.commit(uuid.parse((request.params as { id: string }).id), actor.userId, request.body);
  });

  app.post('/api/admin/imports/:id/discard', async (request) => {
    await requireActor(request, ['admin']);
    await imports.discard(uuid.parse((request.params as { id: string }).id));
    return { status: 'discarded' };
  });

  // -------------------------------------------------------------------------
  // Tarefas agendadas (acionáveis por n8n/cron externo)
  // -------------------------------------------------------------------------
  app.post('/internal/jobs/:name', async (request, reply) => {
    const token = request.headers['x-internal-token'];
    if (!config.INTERNAL_JOBS_TOKEN || typeof token !== 'string' || !safeEqual(token, config.INTERNAL_JOBS_TOKEN)) {
      return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Não encontrado.' } });
    }
    const name = (request.params as { name: string }).name;
    if (name === 'emails') return jobs.runEmails();
    if (name === 'payment-deadlines') return jobs.runPaymentDeadlines();
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Tarefa desconhecida.' } });
  });

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    jobs: JobRunner;
  }
}
