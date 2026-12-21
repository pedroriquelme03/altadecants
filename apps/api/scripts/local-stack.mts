/**
 * Ambiente local sem Docker, apenas para desenvolvimento e testes de tela.
 * Sobe um PostgreSQL real com as migrations do projeto e um pequeno servidor compatível com o
 * subconjunto das APIs do Supabase (Auth, REST e Storage) usado pelo sistema.
 * RLS e funções de negócio rodam de verdade. Não substitui a validação no Supabase real.
 */
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { jwtVerify, SignJWT } from 'jose';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const stateDir = join(root, '.local-stack');
const PG_PORT = 54322;
const HTTP_PORT = 54321;
const JWT_SECRET = new TextEncoder().encode('local-stack-secret-only-for-development-000');

const signKey = (role: string) => new SignJWT({ role }).setProtectedHeader({ alg: 'HS256' }).setExpirationTime('10y').sign(JWT_SECRET);
const anonKey = await signKey('anon');
const serviceKey = await signKey('service_role');

mkdirSync(stateDir, { recursive: true });
const dataDir = join(stateDir, 'pg');
const fresh = !existsSync(join(dataDir, 'PG_VERSION'));
const postgres = new EmbeddedPostgres({ databaseDir: dataDir, user: 'postgres', password: 'postgres', port: PG_PORT, persistent: true, onLog: () => {}, onError: () => {},
  // UTF-8 como no Supabase: sem isto o Windows cria o banco em WIN1252 e recusa caracteres como letras gregas.
  initdbFlags: ['--encoding=UTF8', '--locale=C'] });
if (fresh) await postgres.initialise();
await postgres.start();

const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${PG_PORT}/postgres`;
const db = new pg.Pool({ connectionString: databaseUrl, max: 15 });
pg.types.setTypeParser(pg.types.builtins.NUMERIC, (v) => Number(v));

if (fresh) {
  await db.query(readFileSync(resolve(here, '../test/support/supabase-stub.sql'), 'utf8'));
  await db.query(`alter table auth.users add column encrypted_password text`);
  await db.query(`create table auth.tokens (hash text primary key, user_id uuid not null, type text not null, created_at timestamptz default now())`);
  await db.query(`create table auth.refresh_tokens (token text primary key, user_id uuid not null)`);
  const migrations = resolve(root, 'supabase/migrations');
  for (const file of readdirSync(migrations).sort()) {
    await db.query(readFileSync(join(migrations, file), 'utf8'));
    console.log(`migration aplicada: ${file}`);
  }
}

const hashPassword = (password: string) => {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
};
const checkPassword = (password: string, stored: string | null) => {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(password, salt!, 32), Buffer.from(hash!, 'hex'));
};
const userJson = (u: { id: string; email: string; email_confirmed_at: string | null; raw_user_meta_data: unknown }) => ({
  id: u.id,
  aud: 'authenticated',
  role: 'authenticated',
  email: u.email,
  email_confirmed_at: u.email_confirmed_at,
  user_metadata: u.raw_user_meta_data ?? {},
  app_metadata: {},
  created_at: new Date().toISOString(),
});

async function session(user: { id: string; email: string; email_confirmed_at: string | null; raw_user_meta_data: unknown }) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const access = await new SignJWT({ role: 'authenticated', email: user.email }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setExpirationTime(expiresAt).sign(JWT_SECRET);
  const refresh = randomUUID();
  await db.query(`insert into auth.refresh_tokens (token, user_id) values ($1, $2)`, [refresh, user.id]);
  return { access_token: access, refresh_token: refresh, token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, user: userJson(user) };
}

async function claimsOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return { role: 'anon' };
  try {
    return (await jwtVerify(token, JWT_SECRET)).payload as Record<string, unknown>;
  } catch {
    return { role: 'anon' };
  }
}

async function withClaims<T>(claims: Record<string, unknown>, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const role = claims.role === 'authenticated' ? 'authenticated' : claims.role === 'service_role' ? 'postgres' : 'anon';
    if (role !== 'postgres') await client.query(`set local role ${role}`);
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

// ---------------------------------------------------------------------------
// Tradução do subconjunto de consultas usado pelo frontend
// ---------------------------------------------------------------------------
const ident = (value: string) => {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) throw new Error(`Identificador inválido: ${value}`);
  return `"${value}"`;
};

interface Part {
  alias?: string;
  table?: string;
  columns?: Part[];
  column?: string;
}

function parseSelect(raw: string): Part[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of raw.replace(/\s+/g, '')) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current) parts.push(current);
  return parts.map((part) => {
    const embed = /^(?:([a-zA-Z_0-9]+):)?([a-zA-Z_0-9]+)\((.*)\)$/.exec(part);
    if (embed) return { alias: embed[1] ?? embed[2], table: embed[2], columns: parseSelect(embed[3]!) };
    return { column: part };
  });
}

async function foreignKey(from: string, to: string) {
  const { rows } = await db.query(
    `select a.attname as col from pg_constraint c
       join pg_class s on s.oid = c.conrelid join pg_class t on t.oid = c.confrelid
       join pg_namespace n on n.oid = s.relnamespace
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and n.nspname = 'public' and s.relname = $1 and t.relname = $2`,
    [from, to],
  );
  return rows[0]?.col as string | undefined;
}

async function columnsSql(parts: Part[], table: string, alias: string): Promise<string> {
  const out: string[] = [];
  for (const part of parts) {
    if (part.column) {
      out.push(part.column === '*' ? `${alias}.*` : `${alias}.${ident(part.column)}`);
      continue;
    }
    const inner = `e_${randomBytes(3).toString('hex')}`;
    const innerColumns = await columnsSql(part.columns!, part.table!, inner);
    const toOne = await foreignKey(table, part.table!);
    if (toOne) {
      out.push(`(select to_jsonb(x) from (select ${innerColumns} from public.${ident(part.table!)} ${inner} where ${inner}.id = ${alias}.${ident(toOne)}) x) as ${ident(part.alias!)}`);
    } else {
      const toMany = await foreignKey(part.table!, table);
      if (!toMany) throw new Error(`Sem relacionamento entre ${table} e ${part.table}`);
      out.push(`coalesce((select jsonb_agg(to_jsonb(x)) from (select ${innerColumns} from public.${ident(part.table!)} ${inner} where ${inner}.${ident(toMany)} = ${alias}.id) x), '[]'::jsonb) as ${ident(part.alias!)}`);
    }
  }
  return out.join(', ');
}

const OPS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' };

function whereSql(params: URLSearchParams, values: unknown[]) {
  const conditions: string[] = [];
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(key)) continue;
    const dot = raw.indexOf('.');
    const op = raw.slice(0, dot);
    const value = raw.slice(dot + 1);
    if (op === 'is') {
      conditions.push(`${ident(key)} is ${value === 'null' ? 'null' : value === 'true' ? 'true' : 'false'}`);
    } else if (op === 'in') {
      // in.(a,b,"c d") como no PostgREST
      const list = value.replace(/^\(|\)$/g, '').split(',').map((v) => v.trim().replace(/^"|"$/g, '')).filter((v) => v !== '');
      values.push(list);
      conditions.push(`${ident(key)}::text = any($${values.length}::text[])`);
    } else if (OPS[op]) {
      values.push(value);
      conditions.push(`${ident(key)}::text ${OPS[op]} $${values.length}::text`.replace('::text >=', ' >=').replace('::text <=', ' <='));
      if (['gte', 'lte', 'gt', 'lt'].includes(op)) {
        conditions[conditions.length - 1] = `${ident(key)} ${OPS[op]} $${values.length}`;
      }
    } else throw new Error(`Operador não suportado: ${op}`);
  }
  return conditions.length ? `where ${conditions.join(' and ')}` : '';
}

async function restTable(request: IncomingMessage, url: URL, table: string, body: unknown, claims: Record<string, unknown>) {
  const params = url.searchParams;
  const parts = parseSelect(params.get('select') ?? '*');
  const values: unknown[] = [];
  const alias = 't';
  const method = request.method!;
  const accept = request.headers.accept ?? '';
  const prefer = String(request.headers.prefer ?? '');

  return withClaims(claims, async (client): Promise<{ status: number; json: unknown; headers?: Record<string, string> }> => {
    let rows: unknown[];
    // Como no PostgREST: "Prefer: count=exact" devolve o total em Content-Range (paginação).
    let contentRange: string | undefined;
    if (method === 'GET' || method === 'HEAD') {
      const where = whereSql(params, values);
      const order = params.get('order')
        ? `order by ${params
            .get('order')!
            .split(',')
            .map((o) => {
              const [col, dir, nulls] = o.split('.');
              return `${ident(col!)} ${dir === 'desc' ? 'desc' : 'asc'}${nulls ? ` ${nulls === 'nullsfirst' ? 'nulls first' : 'nulls last'}` : ''}`;
            })
            .join(', ')}`
        : '';
      const limit = params.get('limit') ? `limit ${Number(params.get('limit'))}` : '';
      const offsetValue = Number(params.get('offset') ?? 0) || 0;
      const offset = offsetValue > 0 ? `offset ${offsetValue}` : '';
      const columns = await columnsSql(parts, table, alias);
      const sql = `select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) as rows from (select ${columns} from public.${ident(table)} ${alias} ${where} ${order} ${limit} ${offset}) r`;
      rows = (await client.query(sql, values)).rows[0].rows;
      if (prefer.includes('count=exact')) {
        const total = Number((await client.query(`select count(*) as n from public.${ident(table)} ${alias} ${where}`, values)).rows[0].n);
        contentRange = rows.length ? `${offsetValue}-${offsetValue + rows.length - 1}/${total}` : `*/${total}`;
      }
    } else if (method === 'POST') {
      const list = Array.isArray(body) ? body : [body];
      rows = [];
      for (const item of list as Record<string, unknown>[]) {
        const keys = Object.keys(item);
        const v = keys.map((k) => (Array.isArray(item[k]) ? item[k] : item[k]));
        const res = await client.query(`insert into public.${ident(table)} (${keys.map(ident).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, v);
        rows.push(res.rows[0]);
      }
    } else if (method === 'PATCH') {
      const item = body as Record<string, unknown>;
      const keys = Object.keys(item);
      keys.forEach((k) => values.push(item[k]));
      const sets = keys.map((k, i) => `${ident(k)} = $${i + 1}`).join(', ');
      const where = whereSql(params, values);
      rows = (await client.query(`update public.${ident(table)} set ${sets} ${where} returning *`, values)).rows;
    } else if (method === 'DELETE') {
      rows = (await client.query(`delete from public.${ident(table)} ${whereSql(params, values)} returning *`, values)).rows;
    } else throw new Error('Método não suportado');

    const headers = contentRange ? { 'Content-Range': contentRange } : undefined;
    if (method === 'HEAD') return { status: 200, json: null, headers };
    if (method !== 'GET' && !prefer.includes('return=representation')) return { status: method === 'POST' ? 201 : 204, json: null };
    if (accept.includes('vnd.pgrst.object')) {
      if ((rows as unknown[]).length !== 1) return { status: 406, json: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `Results contain ${(rows as unknown[]).length} rows` } };
      return { status: 200, json: (rows as unknown[])[0] };
    }
    return { status: method === 'POST' ? 201 : 200, json: rows, headers };
  });
}

async function restRpc(name: string, body: Record<string, unknown>, claims: Record<string, unknown>) {
  const { rows: procs } = await db.query(
    `select pg_get_function_identity_arguments(p.oid) as args, t.typname as ret, t.typtype as kind
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
      where n.nspname = 'public' and p.proname = $1`,
    [name],
  );
  if (!procs[0]) return { status: 404, json: { code: 'PGRST202', message: `Função ${name} não encontrada` } };
  const typeOf = new Map<string, string>(
    String(procs[0].args)
      .split(', ')
      .filter(Boolean)
      .map((a) => {
        const idx = a.indexOf(' ');
        return [a.slice(0, idx), a.slice(idx + 1)];
      }),
  );
  const keys = Object.keys(body ?? {});
  const values = keys.map((k) => {
    const type = typeOf.get(k) ?? '';
    return type.includes('json') ? JSON.stringify(body[k]) : body[k];
  });
  const args = keys.map((k, i) => `${ident(k)} => $${i + 1}::${typeOf.get(k) ?? 'text'}`).join(', ');
  return withClaims(claims, async (client) => {
    const { rows } = await client.query(`select to_jsonb(public.${ident(name)}(${args})) as r`, values);
    return { status: 200, json: rows[0].r };
  });
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

async function issueToken(userId: string, type: string) {
  const token = randomBytes(24).toString('hex');
  const hashed = hashToken(token);
  await db.query(`insert into auth.tokens (hash, user_id, type) values ($1, $2, $3)`, [hashed, userId, type]);
  return hashed;
}

async function authRoute(request: IncomingMessage, url: URL, path: string, body: Record<string, any>, claims: Record<string, unknown>) {
  const isService = claims.role === 'service_role';
  const byEmail = async (email: string) => (await db.query(`select * from auth.users where lower(email) = lower($1)`, [email])).rows[0];

  if (path === '/token' && url.searchParams.get('grant_type') === 'password') {
    const user = await byEmail(body.email);
    if (!user || !checkPassword(body.password, user.encrypted_password)) return { status: 400, json: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
    if (!user.email_confirmed_at) return { status: 400, json: { code: 'email_not_confirmed', message: 'Email not confirmed' } };
    return { status: 200, json: await session(user) };
  }
  if (path === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const { rows } = await db.query(`delete from auth.refresh_tokens where token = $1 returning user_id`, [body.refresh_token]);
    if (!rows[0]) return { status: 400, json: { code: 'refresh_token_not_found', message: 'Invalid Refresh Token' } };
    const { rows: users } = await db.query(`select * from auth.users where id = $1`, [rows[0].user_id]);
    return { status: 200, json: await session(users[0]) };
  }
  if (path === '/verify' && request.method === 'POST') {
    const { rows } = await db.query(`delete from auth.tokens where hash = $1 and created_at > now() - interval '1 day' returning user_id, type`, [body.token_hash]);
    if (!rows[0]) return { status: 403, json: { code: 'otp_expired', message: 'Token has expired or is invalid' } };
    const { rows: users } = await db.query(`update auth.users set email_confirmed_at = coalesce(email_confirmed_at, now()) where id = $1 returning *`, [rows[0].user_id]);
    return { status: 200, json: await session(users[0]) };
  }
  if (path === '/user') {
    if (!claims.sub) return { status: 401, json: { code: 'no_authorization', message: 'Unauthorized' } };
    if (request.method === 'PUT' && body.password) {
      await db.query(`update auth.users set encrypted_password = $2 where id = $1`, [claims.sub, hashPassword(body.password)]);
    }
    const { rows } = await db.query(`select * from auth.users where id = $1`, [claims.sub]);
    return rows[0] ? { status: 200, json: userJson(rows[0]) } : { status: 401, json: { message: 'User not found' } };
  }
  if (path === '/logout') return { status: 204, json: null };

  if (!isService) return { status: 403, json: { message: 'Requires service role' } };

  if (path === '/admin/generate_link') {
    let user = await byEmail(body.email);
    if (body.type === 'signup') {
      if (user) return { status: 422, json: { code: 'email_exists', message: 'User already registered' } };
      const { rows } = await db.query(`insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning *`, [body.email, hashPassword(body.password), JSON.stringify(body.data ?? {})]);
      user = rows[0];
    }
    if (!user) return { status: 404, json: { message: 'User not found' } };
    const hashed = await issueToken(user.id, body.type);
    return { status: 200, json: { ...userJson(user), action_link: 'local', email_otp: '', hashed_token: hashed, redirect_to: '', verification_type: body.type } };
  }
  if (path === '/admin/users' && request.method === 'POST') {
    if (await byEmail(body.email)) return { status: 422, json: { code: 'email_exists', message: 'User already registered' } };
    const { rows } = await db.query(
      `insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data) values ($1, $2, case when $3 then now() end, $4) returning *`,
      [body.email, body.password ? hashPassword(body.password) : null, Boolean(body.email_confirm), JSON.stringify(body.user_metadata ?? {})],
    );
    return { status: 200, json: userJson(rows[0]) };
  }
  if (path.startsWith('/admin/users/') && request.method === 'PUT') {
    const { rows } = await db.query(
      `update auth.users set email_confirmed_at = case when $2 then coalesce(email_confirmed_at, now()) else email_confirmed_at end,
              encrypted_password = coalesce($3, encrypted_password) where id = $1 returning *`,
      [path.split('/').pop(), Boolean(body.email_confirm), body.password ? hashPassword(body.password) : null],
    );
    return rows[0] ? { status: 200, json: userJson(rows[0]) } : { status: 404, json: { message: 'User not found' } };
  }
  if (path.startsWith('/admin/users/') && request.method === 'DELETE') {
    await db.query(`delete from auth.users where id = $1`, [path.split('/').pop()]);
    return { status: 200, json: {} };
  }
  return { status: 404, json: { message: `Rota de auth não implementada: ${path}` } };
}

// ---------------------------------------------------------------------------
// Servidor
// ---------------------------------------------------------------------------
const uploads = join(stateDir, 'uploads');
mkdirSync(uploads, { recursive: true });

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function send(response: ServerResponse, status: number, json: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  response.end(json === null ? '' : JSON.stringify(json));
}

createServer(async (request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD');
  response.setHeader('Access-Control-Expose-Headers', 'Content-Range');
  if (request.method === 'OPTIONS') return send(response, 204, null);

  const url = new URL(request.url!, `http://localhost:${HTTP_PORT}`);
  try {
    const raw = await readBody(request);
    const claims = await claimsOf(request);

    if (url.pathname.startsWith('/storage/v1/object/public/')) {
      const file = join(uploads, url.pathname.replace('/storage/v1/object/public/', '').replace(/\.\./g, '').replace(/\//g, '_'));
      if (!existsSync(file)) return send(response, 404, { message: 'Not found' });
      response.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return response.end(readFileSync(file));
    }
    if (url.pathname.startsWith('/storage/v1/object/') && request.method === 'POST') {
      const allowed = await withClaims(claims, async (c) => (await c.query(`select public.is_admin() as ok`)).rows[0].ok);
      if (!allowed) return send(response, 403, { message: 'Sem permissão' });
      const key = url.pathname.replace('/storage/v1/object/', '');
      writeFileSync(join(uploads, key.replace(/\//g, '_')), raw);
      return send(response, 200, { Key: key });
    }

    const body = raw.length && String(request.headers['content-type']).includes('json') ? JSON.parse(raw.toString()) : {};
    if (url.pathname.startsWith('/auth/v1')) {
      const { status, json } = await authRoute(request, url, url.pathname.replace('/auth/v1', ''), body, claims);
      return send(response, status, json);
    }
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const { status, json } = await restRpc(url.pathname.split('/').pop()!, body, claims);
      return send(response, status, json);
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const { status, json, headers } = await restTable(request, url, url.pathname.split('/').pop()!, body, claims);
      return send(response, status, json, headers);
    }
    return send(response, 404, { message: 'Não encontrado' });
  } catch (error) {
    const e = error as { message: string; detail?: string; code?: string };
    const status = e.code === '42501' ? 403 : 400;
    console.error(`[${request.method} ${request.url}] ${e.message}`);
    return send(response, status, { message: e.message, details: e.detail ?? null, code: e.code ?? 'ERROR', hint: null });
  }
}).listen(HTTP_PORT, () => {
  console.log(`Local stack pronto em http://127.0.0.1:${HTTP_PORT}`);
  const env = [`SUPABASE_URL=http://127.0.0.1:${HTTP_PORT}`, `SUPABASE_ANON_KEY=${anonKey}`, `SUPABASE_SERVICE_ROLE_KEY=${serviceKey}`, `DATABASE_URL=${databaseUrl}`, `VITE_SUPABASE_URL=http://127.0.0.1:${HTTP_PORT}`, `VITE_SUPABASE_ANON_KEY=${anonKey}`].join('\n');
  writeFileSync(join(stateDir, 'keys.env'), env);
  console.log('Chaves em .local-stack/keys.env');
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void db.end().then(() => postgres.stop()).finally(() => process.exit(0));
  });
}
