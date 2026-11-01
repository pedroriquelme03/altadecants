-- Funções auxiliares, gatilhos de auditoria e políticas RLS

-- ---------------------------------------------------------------------------
-- Identidade do executor
-- ---------------------------------------------------------------------------
create or replace function public.jwt_uid() returns uuid
language sql stable as $$
  select nullif(coalesce(
    current_setting('request.jwt.claim.sub', true),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'
  ), '')::uuid
$$;

-- Executor de sistema: backend conectado diretamente ao banco ou chave service_role.
create or replace function public.is_system() returns boolean
language sql stable as $$
  select public.jwt_uid() is null and (
    coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') = 'service_role'
    or (session_user <> 'authenticator' and coalesce(current_setting('request.jwt.claims', true), '') = '')
  )
$$;

create or replace function public.current_app_role() returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = public.jwt_uid() and active
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_app_role() = 'admin', false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_app_role() in ('admin', 'operator'), false)
$$;

create or replace function public.current_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where user_id = public.jwt_uid()
$$;

-- Somente cliente aprovado acessa estoque, pedidos e cobranças.
create or replace function public.approved_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers where user_id = public.jwt_uid() and status = 'approved'
$$;

create or replace function public.actor_label() returns text
language sql stable security definer set search_path = public as $$
  select case
    when public.is_system() then 'system'
    else coalesce(public.current_app_role()::text, 'anonymous')
  end
$$;

create or replace function public.setting(p_key text) returns jsonb
language sql stable security definer set search_path = public as $$
  select value from public.settings where key = p_key
$$;

create or replace function public.setting_int(p_key text) returns integer
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::integer from public.settings where key = p_key
$$;

create or replace function public.setting_text(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select value #>> '{}' from public.settings where key = p_key
$$;

create or replace function public.normalize_name(p_name text) returns text
language sql stable set search_path = public as $$
  select regexp_replace(lower(public.unaccent(trim(coalesce(p_name, '')))), '\s+', ' ', 'g')
$$;

-- Soma dias úteis no fuso de São Paulo, desconsiderando fins de semana e feriados configurados.
create or replace function public.add_business_days(p_from timestamptz, p_days integer) returns timestamptz
language plpgsql stable set search_path = public as $$
declare
  v_local timestamp := p_from at time zone 'America/Sao_Paulo';
  v_left integer := p_days;
  v_holidays jsonb := coalesce(public.setting('sla.holidays'), '[]'::jsonb);
begin
  while v_left > 0 loop
    v_local := v_local + interval '1 day';
    if extract(isodow from v_local) < 6
       and not v_holidays ? to_char(v_local, 'YYYY-MM-DD') then
      v_left := v_left - 1;
    end if;
  end loop;
  return v_local at time zone 'America/Sao_Paulo';
end $$;

create or replace function public.raise_app_error(p_code text, p_message text) returns void
language plpgsql as $$
begin
  raise exception '%', p_message using errcode = 'P0001', detail = p_code;
end $$;

-- ---------------------------------------------------------------------------
-- Gatilhos genéricos
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','customers','products','stock_items','orders','charges','trackings'] loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_before jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_after jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_id text := coalesce(v_after ->> 'id', v_before ->> 'id', v_after ->> 'key', v_before ->> 'key', v_after ->> 'order_id');
begin
  if tg_op = 'UPDATE' and v_before - 'updated_at' = v_after - 'updated_at' then
    return null;
  end if;
  insert into public.audit_logs (actor_id, actor_role, action, entity, entity_id, before_data, after_data)
  values (public.jwt_uid(), public.actor_label(), lower(tg_op), tg_table_name, v_id, v_before, v_after);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','customers','customer_addresses','address_change_requests','products','brands','categories',
    'olfactory_families','stock_items','reservations','quotes','charges','payment_reviews',
    'cancellation_requests','shipping_labels','trackings','boxes','settings'
  ] loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Integração com Supabase Auth
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, role, full_name)
  values (new.id, 'customer', coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Confirmação do e-mail move o cadastro para a fila de aprovação.
create or replace function public.handle_auth_email_confirmed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null then
    update public.customers
       set status = case when status = 'pending_email' then 'pending_approval'::public.customer_status else status end,
           email_verified_at = new.email_confirmed_at
     where user_id = new.id;
  end if;
  return new;
end $$;

create trigger on_auth_email_confirmed after update of email_confirmed_at on auth.users
  for each row execute function public.handle_auth_email_confirmed();

-- ---------------------------------------------------------------------------
-- RLS — tudo fechado por padrão; escrita ocorre pelas funções de negócio
-- ---------------------------------------------------------------------------
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- O dono das tabelas (usado pelas funções SECURITY DEFINER e pelo backend) não é afetado pelas políticas.
-- customer_secrets, import_batches.raw_rows e email_outbox.payload não têm exposição a clientes.

create policy profiles_read on public.profiles for select
  using (id = public.jwt_uid() or public.is_admin());

create policy customers_read on public.customers for select
  using (user_id = public.jwt_uid() or public.is_staff());

create policy addresses_read on public.customer_addresses for select
  using (customer_id = public.current_customer_id() or public.is_staff());

create policy address_requests_read on public.address_change_requests for select
  using (customer_id = public.current_customer_id() or public.is_staff());

-- Catálogo: público apenas o que está publicado; escrita somente para administradores.
create policy brands_read on public.brands for select using (true);
create policy brands_admin on public.brands for all using (public.is_admin()) with check (public.is_admin());
create policy categories_read on public.categories for select using (true);
create policy categories_admin on public.categories for all using (public.is_admin()) with check (public.is_admin());
create policy families_read on public.olfactory_families for select using (true);
create policy families_admin on public.olfactory_families for all using (public.is_admin()) with check (public.is_admin());
create policy products_read on public.products for select using (status = 'published' or public.is_admin());
create policy products_admin on public.products for all using (public.is_admin()) with check (public.is_admin());
create policy product_images_read on public.product_images for select
  using (public.is_admin() or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));
create policy product_images_admin on public.product_images for all using (public.is_admin()) with check (public.is_admin());
create policy product_volumes_read on public.product_volumes for select
  using (public.is_admin() or exists (select 1 from public.products p where p.id = product_id and p.status = 'published'));
create policy product_volumes_admin on public.product_volumes for all using (public.is_admin()) with check (public.is_admin());

create policy stock_read on public.stock_items for select
  using (customer_id = public.approved_customer_id() or public.is_staff());
create policy movements_read on public.stock_movements for select
  using (public.is_staff());

create policy orders_read on public.orders for select
  using (customer_id = public.approved_customer_id() or public.is_staff());
create policy order_items_read on public.order_items for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
create policy reservations_read on public.reservations for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
create policy transitions_read on public.order_status_transitions for select using (public.is_staff());
create policy order_events_read on public.order_events for select
  using (public.is_staff() or (customer_visible and exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id())));
create policy cancellation_read on public.cancellation_requests for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
create policy boxes_read on public.boxes for select using (public.is_staff());
create policy quotes_read on public.quotes for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
create policy charges_read on public.charges for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
create policy payment_reviews_read on public.payment_reviews for select using (public.is_staff());
create policy payment_events_read on public.payment_events for select using (public.is_admin());
create policy labels_read on public.shipping_labels for select using (public.is_staff());
create policy trackings_read on public.trackings for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));

create policy notifications_read on public.notifications for select
  using (customer_id = public.approved_customer_id() or public.is_admin());
create policy email_outbox_read on public.email_outbox for select using (public.is_admin());
create policy audit_read on public.audit_logs for select using (public.is_admin());
create policy settings_read on public.settings for select using (is_public or public.is_staff());
create policy imports_read on public.import_batches for select using (public.is_admin());
create policy import_rows_read on public.import_rows for select using (public.is_admin());

-- Colunas sensíveis nunca chegam ao papel autenticado, mesmo sendo administrador.
revoke select on public.import_batches from anon, authenticated;
grant select (id, kind, file_name, file_hash, sheet_name, sheets, mapping, value_maps, options, status, total_rows,
  created_count, updated_count, ignored_count, protected_count, error_count, created_by, committed_at, created_at)
  on public.import_batches to authenticated;
revoke select on public.email_outbox from anon, authenticated;
grant select (id, template, to_email, subject, customer_id, order_id, status, attempts, next_attempt_at, last_error,
  provider_message_id, sent_at, created_at) on public.email_outbox to authenticated;
revoke all on public.customer_secrets from anon, authenticated;

-- Escrita em tabelas de negócio só por funções; apenas o catálogo tem políticas de escrita.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
    and tablename not in ('brands','categories','olfactory_families','products','product_images','product_volumes') loop
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t.tablename);
  end loop;
  for t in select tablename from pg_tables where schemaname = 'public'
    and tablename in ('brands','categories','olfactory_families','products','product_images','product_volumes') loop
    execute format('revoke insert, update, delete, truncate on public.%I from anon', t.tablename);
  end loop;
end $$;

-- Visões com security_invoker: respeitam as políticas de quem consulta.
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

create view public.v_orders with (security_invoker = true) as
select
  o.*,
  c.full_name as customer_name,
  c.email as customer_email,
  c.phone as customer_phone,
  c.cpf_masked as customer_cpf_masked,
  (select count(*)::int from public.order_items i where i.order_id = o.id) as items_count,
  q.id as quote_id,
  q.carrier_service,
  q.total_cents as freight_total_cents,
  q.company_share_cents,
  q.customer_share_cents,
  ch.id as charge_id,
  ch.status as charge_status,
  t.code as tracking_code,
  t.tracking_url,
  (o.status in ('requested','picking','awaiting_quote') and o.prep_due_at < now()) as prep_overdue,
  (o.status in ('paid','label_issued') and o.post_due_at < now()) as post_overdue,
  exists (select 1 from public.cancellation_requests cr where cr.order_id = o.id and cr.status = 'pending') as has_pending_cancellation
from public.orders o
join public.customers c on c.id = o.customer_id
left join public.quotes q on q.order_id = o.id and q.status = 'published'
left join lateral (
  select * from public.charges x where x.order_id = o.id order by x.created_at desc limit 1
) ch on true
left join public.trackings t on t.order_id = o.id;

grant select on public.v_stock_items, public.v_orders to authenticated;
revoke all on public.v_stock_items, public.v_orders from anon;

-- Storage das imagens do catálogo
insert into storage.buckets (id, name, public)
values ('catalog', 'catalog', true)
on conflict (id) do nothing;

create policy catalog_public_read on storage.objects for select
  using (bucket_id = 'catalog');
create policy catalog_admin_write on storage.objects for insert
  with check (bucket_id = 'catalog' and public.is_admin());
create policy catalog_admin_update on storage.objects for update
  using (bucket_id = 'catalog' and public.is_admin());
create policy catalog_admin_delete on storage.objects for delete
  using (bucket_id = 'catalog' and public.is_admin());
