import { z } from 'zod';

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(3001),
    HOST: z.string().default('0.0.0.0'),
    APP_URL: z.string().url().default('http://localhost:5173'),
    API_PUBLIC_URL: z.string().url().default('http://localhost:3001'),
    CORS_ORIGINS: z.string().default('http://localhost:5173'),
    RUN_JOBS: z
      .string()
      .default('true')
      .transform((v) => v === 'true'),
    // Desligada: o cadastro já nasce com e-mail confirmado e vai direto para a fila de aprovação.
    SIGNUP_EMAIL_CONFIRMATION: z
      .string()
      .default('false')
      .transform((v) => v === 'true'),

    DATABASE_URL: z.string().min(1),
    SUPABASE_URL: z.string().url(),
    SUPABASE_ANON_KEY: z.string().min(1),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1),

    // Opcionais para a API subir; sem eles, cadastro/login por CPF e tarefas externas ficam indisponíveis.
    CPF_HASH_SECRET: z.string().min(32).optional(),
    CPF_ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'Use 64 caracteres hexadecimais (32 bytes)')
      .optional(),
    INTERNAL_JOBS_TOKEN: z.string().min(32).optional(),

    // Cotação automática de frete. Sem token, a equipe cota manualmente.
    SUPERFRETE_TOKEN: z.string().optional(),
    SUPERFRETE_ENV: z.enum(['sandbox', 'production']).default('sandbox'),
    SUPERFRETE_SERVICES: z.string().default('1,2,17,3,31'),
    SUPERFRETE_USER_AGENT: z.string().default('AltaDecants/1.0 (integracao@altadecants.com.br)'),

    EMAIL_PROVIDER: z.enum(['resend', 'console']).default('console'),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('Alta Decants <envios@altadecants.com.br>'),

    PAYMENT_PROVIDER: z.enum(['infinitepay', 'sandbox']).default('sandbox'),
    // Liga a simulação de pagamento em produção, enquanto a InfinitePay não está configurada.
    PAYMENT_TEST_MODE: z
      .string()
      .default('false')
      .transform((v) => v === 'true'),
    INFINITEPAY_HANDLE: z.string().optional(),
    INFINITEPAY_API_KEY: z.string().optional(),
    INFINITEPAY_BASE_URL: z.string().url().default('https://api.checkout.infinitepay.io'),
    INFINITEPAY_WEBHOOK_TOKEN: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    // Em produção, PAYMENT_PROVIDER=sandbox desliga o pagamento online (ver createPaymentProvider)
    // e EMAIL_PROVIDER=console só registra os e-mails no log: a API sobe, mas avisa em logMissingFeatures.
    if (env.CPF_HASH_SECRET && !env.CPF_ENCRYPTION_KEY) fail('CPF_ENCRYPTION_KEY é obrigatório junto com CPF_HASH_SECRET');
    if (env.CPF_ENCRYPTION_KEY && !env.CPF_HASH_SECRET) fail('CPF_HASH_SECRET é obrigatório junto com CPF_ENCRYPTION_KEY');
    if (env.PAYMENT_PROVIDER === 'infinitepay') {
      if (!env.INFINITEPAY_HANDLE) fail('INFINITEPAY_HANDLE é obrigatório');
      if (!env.INFINITEPAY_WEBHOOK_TOKEN || env.INFINITEPAY_WEBHOOK_TOKEN.length < 32) {
        fail('INFINITEPAY_WEBHOOK_TOKEN precisa de ao menos 32 caracteres');
      }
    }
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) fail('RESEND_API_KEY é obrigatório');
  });

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`);
    throw new Error(`Configuração inválida:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
