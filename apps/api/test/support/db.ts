import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = resolve(here, '../../../../supabase/migrations');

export interface TestDb {
  pool: pg.Pool;
  url: string;
  stop(): Promise<void>;
}

/** Sobe um PostgreSQL real e aplica as migrations do projeto sobre o stub do Supabase. */
export async function startTestDb(port: number): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), 'alta-pg-'));
  const server = new EmbeddedPostgres({
    databaseDir: dir,
    user: 'postgres',
    password: 'postgres',
    port,
    persistent: false,
    onLog: () => {},
    onError: () => {},
  });
  await server.initialise();
  await server.start();
  const url = `postgres://postgres:postgres@localhost:${port}/postgres`;
  const pool = new pg.Pool({ connectionString: url, max: 12 });
  await pool.query(readFileSync(join(here, 'supabase-stub.sql'), 'utf8'));
  for (const file of readdirSync(migrationsDir).sort()) {
    try {
      await pool.query(readFileSync(join(migrationsDir, file), 'utf8'));
    } catch (error) {
      throw new Error(`Falha na migration ${file}: ${(error as Error).message}`);
    }
  }
  return {
    pool,
    url,
    async stop() {
      await pool.end();
      await server.stop();
      // No Windows o processo do PostgreSQL pode levar um instante para soltar os arquivos.
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    },
  };
}

/** Executa como um usuário autenticado, do mesmo modo que o PostgREST. */
export async function asUser<T>(pool: pg.Pool, userId: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const claims = userId ? { sub: userId, role: 'authenticated' } : { role: 'anon' };
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await client.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

export async function createUser(pool: pg.Pool, role: 'admin' | 'operator' | 'customer' = 'customer', email = `${randomUUID()}@teste.local`) {
  const { rows } = await pool.query(
    `insert into auth.users (email, email_confirmed_at, raw_user_meta_data) values ($1, now(), '{"full_name":"Teste"}') returning id`,
    [email],
  );
  const id: string = rows[0].id;
  await pool.query(`update public.profiles set role = $2 where id = $1`, [id, role]);
  return { id, email };
}

let cpfCounter = 0;

/** Cria cliente aprovado com endereço ativo. */
export async function createCustomer(pool: pg.Pool, status = 'approved') {
  const user = await createUser(pool);
  const { rows } = await pool.query(
    `insert into public.customers (user_id, full_name, normalized_name, email, phone, cpf_masked, status, source, email_verified_at)
     values ($1, 'Cliente Teste', 'cliente teste', $2, '45999990000', '***.***.***-00', $3, 'signup', now()) returning id`,
    [user.id, user.email, status],
  );
  const customerId: string = rows[0].id;
  cpfCounter += 1;
  await pool.query(
    `insert into public.customer_secrets (customer_id, cpf_hash, cpf_encrypted, has_account) values ($1, $2, 'x', true)`,
    [customerId, `hash-${cpfCounter}-${customerId}`],
  );
  await pool.query(
    `insert into public.customer_addresses (customer_id, recipient_name, cep, street, number, neighborhood, city, state)
     values ($1, 'Cliente Teste', '85851000', 'Av. Brasil', '100', 'Centro', 'Foz do Iguaçu', 'PR')`,
    [customerId],
  );
  return { customerId, userId: user.id, email: user.email };
}

export async function createStock(
  pool: pg.Pool,
  customerId: string,
  overrides: Partial<{ amount: number; payment: string; production: string; name: string }> = {},
) {
  const { rows } = await pool.query(
    `insert into public.stock_items (customer_id, product_name, brand_name, volume_ml, amount_paid_cents, payment_status, production_status)
     values ($1, $2, 'Lattafa', 10, $3, $4, $5) returning id`,
    [customerId, overrides.name ?? 'Khamrah', overrides.amount ?? 10000, overrides.payment ?? 'paid', overrides.production ?? 'stock'],
  );
  return rows[0].id as string;
}

export function errorCode(error: unknown): string | undefined {
  return (error as { detail?: string }).detail;
}
