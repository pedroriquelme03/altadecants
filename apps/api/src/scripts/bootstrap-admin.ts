import { createClient } from '@supabase/supabase-js';
import { loadConfig } from '../config';
import { createPool } from '../lib/db';

/**
 * Cria o primeiro administrador (ou promove um usuário existente).
 * Uso: npm run bootstrap:admin -- email@empresa.com "Nome Completo" "SenhaInicial123"
 */
const [email, fullName, password] = process.argv.slice(2);
if (!email || !fullName || !password) {
  console.error('Uso: npm run bootstrap:admin -- <email> "<nome>" "<senha>"');
  process.exit(1);
}

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const admin = createClient(config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const { data, error } = await admin.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { full_name: fullName },
});

let userId = data.user?.id;
if (error) {
  const { rows } = await db.query('select id from auth.users where lower(email) = lower($1)', [email]);
  userId = rows[0]?.id;
  if (!userId) {
    console.error(`Falha ao criar usuário: ${error.message}`);
    process.exit(1);
  }
}

await db.query(
  `insert into public.profiles (id, role, full_name) values ($1, 'admin', $2)
   on conflict (id) do update set role = 'admin', full_name = excluded.full_name, active = true`,
  [userId, fullName],
);
await db.end();
console.log(`Administrador pronto: ${email}. Troque a senha no primeiro acesso.`);
