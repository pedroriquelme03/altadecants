-- Cadastro direto no sistema dos dados que hoje vivem na planilha "Alta Decants.xlsx".
-- 1) Vendas (aba VENDAS): campos que faltavam em stock_items e as situações usadas na planilha.
-- 2) Controles (demais abas): registros administrativos por "livro" (uma aba = um livro).

-- ---------------------------------------------------------------------------
-- 1. Vendas
-- ---------------------------------------------------------------------------
-- Valores novos só podem ser usados depois deste arquivo (regra do Postgres para ADD VALUE).
alter type public.stock_payment_status add value if not exists 'partner';      -- SÓCIO
alter type public.stock_payment_status add value if not exists 'house_stock';  -- ESTOQUE (da casa)
alter type public.stock_payment_status add value if not exists 'charged';      -- COBRADO (com data)
alter type public.stock_production_status add value if not exists 'to_buy';   -- A COMPRAR
alter type public.stock_production_status add value if not exists 'customs';  -- RECEITA F
alter type public.stock_production_status add value if not exists 'stolen';   -- FURTO

alter table public.stock_items
  add column if not exists perfume_type text check (perfume_type in ('arabe', 'nicho', 'designer', 'nacional')),
  add column if not exists apc boolean not null default false,
  add column if not exists shipping_cost_cents integer check (shipping_cost_cents is null or shipping_cost_cents >= 0),
  add column if not exists cost_per_ml_cents integer check (cost_per_ml_cents is null or cost_per_ml_cents >= 0),
  add column if not exists charged_on date;

comment on column public.stock_items.perfume_type is 'TIPO da planilha: Árabe, Nicho, Designer ou Nacional.';
comment on column public.stock_items.apc is 'Coluna APC da planilha (marcação sim/não).';
comment on column public.stock_items.shipping_cost_cents is 'CUSTO da planilha (frete), somado ao total: R$/ml × ml + custo.';
comment on column public.stock_items.cost_per_ml_cents is 'R$/ml de custo do perfume, usado no lucro bruto.';
comment on column public.stock_items.charged_on is 'Data em que a venda foi cobrada (pagamento COBRADO dd/mm).';

-- A view expande s.* na criação: recriada para incluir as colunas novas.
drop view if exists public.v_stock_items;
create view public.v_stock_items with (security_invoker = true) as
select
  s.*,
  c.full_name as customer_name,
  r.order_id as reserved_order_id,
  o.number as reserved_order_number,
  (r.id is not null) as is_reserved,
  (s.payment_status = 'paid' and s.production_status = 'stock' and r.id is null) as selectable
from public.stock_items s
join public.customers c on c.id = s.customer_id
left join public.reservations r on r.stock_item_id = s.id and r.status = 'active'
left join public.orders o on o.id = r.order_id;
grant select on public.v_stock_items to authenticated;

create or replace function public.admin_save_stock_item(p_item uuid, p_data jsonb, p_reason text) returns public.stock_items
language plpgsql security definer set search_path = public as $$
declare
  v_old public.stock_items;
  v_new public.stock_items;
  v_type text := nullif(trim(p_data ->> 'perfume_type'), '');
begin
  perform public._require_admin();
  if coalesce(trim(p_reason), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe o motivo da alteração.');
  end if;
  if coalesce(trim(p_data ->> 'product_name'), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe o nome do produto.');
  end if;

  if p_item is null then
    insert into public.stock_items (
      customer_id, product_name, brand_name, volume_ml, quantity, price_per_ml_cents, amount_paid_cents, payment_status,
      production_status, sale_date, notes, perfume_type, apc, shipping_cost_cents, cost_per_ml_cents, charged_on, system_managed
    ) values (
      (p_data ->> 'customer_id')::uuid, trim(p_data ->> 'product_name'), nullif(trim(p_data ->> 'brand_name'), ''),
      (p_data ->> 'volume_ml')::numeric, coalesce((p_data ->> 'quantity')::integer, 1),
      (p_data ->> 'price_per_ml_cents')::integer,
      coalesce((p_data ->> 'amount_paid_cents')::integer, 0),
      (p_data ->> 'payment_status')::public.stock_payment_status,
      (p_data ->> 'production_status')::public.stock_production_status,
      (p_data ->> 'sale_date')::date, p_data ->> 'notes',
      v_type, coalesce((p_data ->> 'apc')::boolean, false),
      (p_data ->> 'shipping_cost_cents')::integer, (p_data ->> 'cost_per_ml_cents')::integer,
      (p_data ->> 'charged_on')::date, true
    ) returning * into v_new;
    insert into public.stock_movements (stock_item_id, type, after_state, actor_id, actor_role, reason)
    values (v_new.id, 'admin_created', to_jsonb(v_new), public.jwt_uid(), public.actor_label(), p_reason);
    return v_new;
  end if;

  select * into v_old from public.stock_items where id = p_item for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Item não encontrado.');
  end if;
  if exists (select 1 from public.reservations where stock_item_id = p_item and status = 'active') then
    perform public.raise_app_error('ITEM_RESERVED', 'Item reservado em pedido: resolva o pedido antes de editar.');
  end if;

  update public.stock_items set
    customer_id = coalesce((p_data ->> 'customer_id')::uuid, customer_id),
    product_name = trim(p_data ->> 'product_name'),
    brand_name = nullif(trim(p_data ->> 'brand_name'), ''),
    volume_ml = (p_data ->> 'volume_ml')::numeric,
    quantity = coalesce((p_data ->> 'quantity')::integer, quantity),
    price_per_ml_cents = (p_data ->> 'price_per_ml_cents')::integer,
    amount_paid_cents = coalesce((p_data ->> 'amount_paid_cents')::integer, amount_paid_cents),
    payment_status = coalesce((p_data ->> 'payment_status')::public.stock_payment_status, payment_status),
    production_status = coalesce((p_data ->> 'production_status')::public.stock_production_status, production_status),
    sale_date = (p_data ->> 'sale_date')::date,
    notes = p_data ->> 'notes',
    perfume_type = v_type,
    apc = coalesce((p_data ->> 'apc')::boolean, apc),
    shipping_cost_cents = (p_data ->> 'shipping_cost_cents')::integer,
    cost_per_ml_cents = (p_data ->> 'cost_per_ml_cents')::integer,
    charged_on = (p_data ->> 'charged_on')::date,
    system_managed = true
  where id = p_item returning * into v_new;

  insert into public.stock_movements (stock_item_id, type, before_state, after_state, actor_id, actor_role, reason)
  values (p_item, 'admin_updated', to_jsonb(v_old), to_jsonb(v_new), public.jwt_uid(), public.actor_label(), p_reason);
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Controles (Envios, Compras, Caixas, Fluxo, Extras, Frete, Programação Nicho)
-- ---------------------------------------------------------------------------
-- Os campos de cada livro são definidos na aplicação (apps/web/src/lib/sheet-books.ts),
-- espelhando as colunas da planilha. Só administradores leem e escrevem.
create table public.sheet_records (
  id uuid primary key default gen_random_uuid(),
  book text not null check (book ~ '^[a-z][a-z0-9_]{1,40}$'),
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  created_by uuid references auth.users (id) on delete set null default public.jwt_uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sheet_records_book_idx on public.sheet_records (book, created_at desc);

alter table public.sheet_records enable row level security;
create policy sheet_records_admin on public.sheet_records for all using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.sheet_records to authenticated;

create trigger sheet_records_touch before update on public.sheet_records for each row execute function public.touch_updated_at();
create trigger sheet_records_audit after insert or update or delete on public.sheet_records for each row execute function public.audit_row();

-- Meta da Programação Nicho (planilha: META = R$ 3.000,00).
insert into public.settings (key, value, is_public, description)
values ('controles.nicho_meta_cents', '300000', false, 'Meta de lucro líquido da Programação Nicho (centavos).')
on conflict (key) do nothing;
