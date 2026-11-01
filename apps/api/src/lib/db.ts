import pg from 'pg';
import { SUPABASE_ROOT_CA } from './supabase-ca';

pg.types.setTypeParser(pg.types.builtins.NUMERIC, (value) => Number(value));
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export type Db = pg.Pool;

export function createPool(connectionString: string): Db {
  const needsSsl = /supabase\.(co|com)/.test(connectionString) && !/sslmode=disable/.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: needsSsl ? { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true } : undefined,
  });
  // Sem este ouvinte, a queda de uma conexão ociosa derrubaria o processo inteiro.
  pool.on('error', (error) => console.error('Conexão com o banco perdida:', error.message));
  return pool;
}

export async function withTx<T>(db: Db, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('begin');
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

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Erros levantados pelas funções de negócio (P0001) carregam o código no campo detail. */
export function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) return error;
  const pgError = error as { code?: string; detail?: string; message?: string };
  if (pgError?.code === 'P0001') {
    const status = pgError.detail === 'FORBIDDEN' ? 403 : pgError.detail === 'NOT_FOUND' ? 404 : 409;
    return new AppError(status, pgError.detail ?? 'BUSINESS_RULE', pgError.message ?? 'Operação não permitida.');
  }
  return null;
}
