/**
 * Dados de demonstração somente para desenvolvimento local. Nunca execute em produção:
 * o script recusa bancos que não estejam em localhost.
 * Uso: npm run seed:dev
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

for (const line of readFileSync('.env', 'utf8').split('\n')) {
  const match = /^([A-Z_0-9]+)=(.*)$/.exec(line.trim());
  if (match && !process.env[match[1]!]) process.env[match[1]!] = match[2];
}

const url = process.env.DATABASE_URL ?? '';
if (!/127\.0\.0\.1|localhost/.test(url)) {
  console.error('seed-dev só roda contra banco local.');
  process.exit(1);
}

const db = new pg.Client({ connectionString: url });
await db.connect();
const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

async function user(email: string, name: string, password: string, role: string) {
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: name } });
  if (error) throw error;
  await db.query(`update public.profiles set role = $2, full_name = $3 where id = $1`, [data.user.id, role, name]);
  return data.user.id;
}

const img = (id: string) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;
const taxonomy = async (table: string, name: string) => {
  const slug = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-');
  const { rows } = await db.query(`insert into public.${table} (name, slug) values ($1, $2) on conflict (name) do update set name = excluded.name returning id`, [name, slug]);
  return rows[0].id as string;
};

const CATALOG = [
  { name: 'Khamrah', brand: 'Lattafa', category: 'Árabes', family: 'Âmbar especiado', top: ['Canela', 'Noz-moscada', 'Bergamota'], heart: ['Tâmaras', 'Praliné', 'Tuberosa'], base: ['Baunilha', 'Fava tonka', 'Mirra'], image: 'photo-1594035910387-fea47794261f', featured: true },
  { name: 'Aventus', brand: 'Creed', category: 'Nicho', family: 'Frutado chipre', top: ['Abacaxi', 'Bergamota', 'Maçã'], heart: ['Bétula', 'Jasmim', 'Patchouli'], base: ['Almíscar', 'Musgo de carvalho', 'Âmbar'], image: 'photo-1592945403244-b3fbafd7f539', featured: true },
  { name: 'By the Fireplace', brand: 'Maison Margiela', category: 'Designer', family: 'Amadeirado', top: ['Cravo', 'Pimenta rosa', 'Flor de laranjeira'], heart: ['Castanha', 'Guaiaco', 'Junípero'], base: ['Baunilha', 'Peru bálsamo', 'Caxemira'], image: 'photo-1541643600914-78b084683601', featured: true },
  { name: 'Eros', brand: 'Versace', category: 'Designer', family: 'Fougère', top: ['Menta', 'Maçã verde', 'Limão'], heart: ['Fava tonka', 'Ambroxan', 'Gerânio'], base: ['Baunilha', 'Cedro', 'Musgo'], image: 'photo-1523293182086-7651a899d37f', featured: true },
  { name: 'Explorer', brand: 'Montblanc', category: 'Designer', family: 'Amadeirado', top: ['Bergamota', 'Pimenta rosa'], heart: ['Vetiver', 'Couro'], base: ['Ambroxan', 'Cacau'], image: 'photo-1615634260167-c8cdede054de', featured: false },
  { name: 'Asad', brand: 'Lattafa', category: 'Árabes', family: 'Âmbar especiado', top: ['Pimenta preta', 'Tabaco'], heart: ['Café', 'Íris'], base: ['Baunilha', 'Âmbar'], image: 'photo-1557170334-a9632e77c6e4', featured: false },
];

for (const [index, item] of CATALOG.entries()) {
  const { rows } = await db.query(
    `insert into public.products (name, slug, brand_id, category_id, family_id, description, notes_top, notes_heart, notes_base, concentration, status, is_featured, sort_order)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Eau de Parfum', 'published', $10, $11)
     on conflict (slug) do update set name = excluded.name returning id`,
    [
      item.name, item.name.toLowerCase().replace(/\s+/g, '-'),
      await taxonomy('brands', item.brand), await taxonomy('categories', item.category), await taxonomy('olfactory_families', item.family),
      `${item.name} de ${item.brand}. Texto de demonstração: cadastre a descrição real pelo painel administrativo.`,
      item.top, item.heart, item.base, item.featured, index,
    ],
  );
  await db.query(`delete from public.product_images where product_id = $1`, [rows[0].id]);
  await db.query(`insert into public.product_images (product_id, url, alt) values ($1, $2, $3)`, [rows[0].id, img(item.image), item.name]);
  for (const volume of [5, 10, 30]) {
    await db.query(`insert into public.product_volumes (product_id, volume_ml) values ($1, $2) on conflict do nothing`, [rows[0].id, volume]);
  }
}

await user('admin@altadecants.test', 'Admin Demonstração', 'Demo12345', 'admin');
await user('envios@altadecants.test', 'Operador Demonstração', 'Demo12345', 'operator');

console.log('Dados de demonstração criados.');
console.log('Equipe: admin@altadecants.test / envios@altadecants.test — senha Demo12345');
console.log('Clientes: cadastre-se pelo site e aprove pelo painel.');
await db.end();
