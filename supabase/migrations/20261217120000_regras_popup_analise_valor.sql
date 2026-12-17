-- Regras do envio em popup (com registro de cada aceite), aviso de cobertura no momento
-- da solicitação e análise da produção para pedidos de valor alto.

insert into public.settings (key, value, is_public, description) values
  ('review.limit_cents', '200000', true, 'Acima deste valor (centavos) o pedido é analisado pela produção antes de seguir'),
  ('review.text', '"Por conta do valor total do seu pedido, ele será analisado pelo setor de produção antes de seguir. Avisaremos assim que for liberado."', true, 'Aviso mostrado ao solicitar envio acima do limite de análise'),
  ('rules.text_version', '"2026-12-17"', true, 'Versão das regras do envio registrada em cada aceite')
on conflict (key) do nothing;

alter table public.orders
  add column if not exists review_required boolean not null default false,
  add column if not exists review_approved_at timestamptz,
  add column if not exists review_approved_by uuid references auth.users (id);

-- Histórico de aceites do cliente: regras do envio, aviso de cobertura e aviso de análise.
create table if not exists public.rule_acceptances (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  order_id uuid references public.orders (id) on delete set null,
  kind text not null check (kind in ('shipment_rules', 'coverage', 'high_value')),
  text text not null,
  text_version text,
  user_id uuid references auth.users (id),
  accepted_at timestamptz not null default now()
);
create index if not exists rule_acceptances_customer_idx on public.rule_acceptances (customer_id, accepted_at desc);
create index if not exists rule_acceptances_order_idx on public.rule_acceptances (order_id);

alter table public.rule_acceptances enable row level security;
create policy rule_acceptances_read on public.rule_acceptances for select
  using (public.is_staff() or customer_id = public.current_customer_id());
revoke all on public.rule_acceptances from anon;
revoke insert, update, delete, truncate, references, trigger on public.rule_acceptances from authenticated;
grant select on public.rule_acceptances to authenticated;

-- Texto das regras montado a partir das configurações: o mesmo texto é exibido e registrado.
create or replace function public.shipment_rules_text() returns text
language sql stable security definer set search_path = public as $$
  select format(
    'A Alta Decants custeia %s%% do frete. Você paga o restante depois de aprovar a cotação. O prazo de pagamento é de %s horas após essa aprovação. O envio só é postado depois do pagamento do frete.',
    coalesce((select value #>> '{}' from public.settings where key = 'freight.subsidy_pct'), '30'),
    coalesce((select value #>> '{}' from public.settings where key = 'payment.window_hours'), '48'));
$$;

create or replace function public.request_shipment(
  p_stock_item_ids uuid[],
  p_address_confirmed boolean,
  p_coverage_accepted boolean,
  p_idempotency_key text
) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := public.approved_customer_id();
  v_order public.orders;
  v_addr public.customer_addresses;
  v_has_address boolean := false;
  v_limit integer := public.setting_int('coverage.limit_cents');
  v_review_limit integer := public.setting_int('review.limit_cents');
  v_total integer := 0;
  v_count integer;
  v_exceeded boolean;
  v_review boolean;
  r record;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada para solicitar envios.');
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Chave de operação ausente.');
  end if;

  select * into v_order from public.orders where customer_id = v_customer and idempotency_key = p_idempotency_key;
  if found then
    return v_order;
  end if;

  if coalesce(array_length(p_stock_item_ids, 1), 0) = 0 then
    perform public.raise_app_error('VALIDATION', 'Selecione ao menos um produto.');
  end if;

  select * into v_addr from public.customer_addresses where customer_id = v_customer and is_active;
  v_has_address := found;

  v_count := 0;
  for r in
    select s.* from public.stock_items s
     where s.id = any (p_stock_item_ids)
     order by s.id
       for no key update
  loop
    if r.customer_id <> v_customer then
      perform public.raise_app_error('ITEM_NOT_ELIGIBLE', 'Um dos produtos selecionados não está disponível.');
    end if;
    if r.payment_status <> 'paid' or r.production_status <> 'stock' then
      perform public.raise_app_error('ITEM_NOT_ELIGIBLE', format('"%s" não está disponível para envio.', r.product_name));
    end if;
    if exists (select 1 from public.reservations x where x.stock_item_id = r.id and x.status = 'active') then
      perform public.raise_app_error('ITEM_RESERVED', format('"%s" já está reservado em outro pedido.', r.product_name));
    end if;
    v_total := v_total + r.amount_paid_cents;
    v_count := v_count + 1;
  end loop;

  if v_count <> (select count(distinct x) from unnest(p_stock_item_ids) x) then
    perform public.raise_app_error('ITEM_NOT_ELIGIBLE', 'Um dos produtos selecionados não está disponível.');
  end if;

  v_exceeded := v_total > v_limit;
  v_review := v_review_limit is not null and v_total > v_review_limit;
  if v_exceeded and not coalesce(p_coverage_accepted, false) then
    perform public.raise_app_error('COVERAGE_NOT_ACCEPTED', 'Confirme que está ciente do aviso para envios deste valor.');
  end if;

  insert into public.orders (
    customer_id, address_snapshot, items_total_cents, coverage_limit_cents, coverage_exceeded,
    coverage_accepted_at, coverage_text, coverage_text_version, review_required, idempotency_key, prep_due_at
  ) values (
    v_customer,
    case when not v_has_address then '{}'::jsonb else jsonb_build_object(
      'recipient_name', v_addr.recipient_name, 'cep', v_addr.cep, 'street', v_addr.street, 'number', v_addr.number,
      'complement', v_addr.complement, 'neighborhood', v_addr.neighborhood, 'city', v_addr.city, 'state', v_addr.state) end,
    v_total, v_limit, v_exceeded,
    case when v_exceeded then now() end,
    case when v_exceeded then public.setting_text('coverage.text') end,
    case when v_exceeded then public.setting_text('coverage.text_version') end,
    v_review, p_idempotency_key,
    public.add_business_days(now(), public.setting_int('sla.prep_business_days'))
  ) returning * into v_order;

  for r in select s.* from public.stock_items s where s.id = any (p_stock_item_ids) loop
    insert into public.order_items (order_id, stock_item_id, product_name, brand_name, volume_ml, quantity, amount_paid_cents)
    values (v_order.id, r.id, r.product_name, r.brand_name, r.volume_ml, r.quantity, r.amount_paid_cents);
    begin
      insert into public.reservations (stock_item_id, order_id) values (r.id, v_order.id);
    exception when unique_violation then
      perform public.raise_app_error('ITEM_RESERVED', format('"%s" já está reservado em outro pedido.', r.product_name));
    end;
    update public.stock_items set system_managed = true where id = r.id;
    insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
    values (r.id, 'reserved', v_order.id, public.jwt_uid(), public.actor_label(), 'Solicitação de envio ' || v_order.number);
  end loop;

  if v_exceeded then
    insert into public.rule_acceptances (customer_id, order_id, kind, text, text_version, user_id)
    values (v_customer, v_order.id, 'coverage', public.setting_text('coverage.text'), public.setting_text('coverage.text_version'), public.jwt_uid());
  end if;
  if v_review then
    insert into public.rule_acceptances (customer_id, order_id, kind, text, text_version, user_id)
    values (v_customer, v_order.id, 'high_value', public.setting_text('review.text'), null, public.jwt_uid());
  end if;

  perform public._order_event(v_order.id, 'created', null, 'requested',
    case when v_review then 'Solicitação recebida. Pelo valor, o pedido aguarda a análise da produção.'
         else 'Solicitação recebida. Aguardando a equipe mostrar os itens e os status.' end,
    jsonb_build_object('coverage_exceeded', v_exceeded, 'review_required', v_review));
  perform public._notify(v_customer, v_order.id, 'order_created', 'Solicitação recebida',
    case when v_review then format('Recebemos a solicitação %s. Pelo valor total, ela será analisada pelo setor de produção antes de seguir. Avisaremos assim que for liberada.', v_order.number)
         else format('Recebemos a solicitação %s. A equipe de envios vai mostrar seus itens e o status de cada um para você confirmar.', v_order.number) end);
  return v_order;
end $$;

-- Equipe libera o pedido de valor alto depois da análise da produção.
create or replace function public.approve_order_review(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if not v_order.review_required or v_order.review_approved_at is not null then
    return v_order;
  end if;
  if v_order.status <> 'requested' then
    perform public.raise_app_error('INVALID_STATE', 'Este pedido não está aguardando análise.');
  end if;
  update public.orders set review_approved_at = now(), review_approved_by = public.jwt_uid()
   where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'review_approved', null, null, 'Pedido liberado pela produção após a análise de valor.');
  perform public._notify(v_order.customer_id, p_order, 'review_approved', 'Pedido liberado',
    format('O pedido %s foi analisado e liberado pela produção. A equipe de envios vai mostrar seus itens para você confirmar.', v_order.number));
  return v_order;
end $$;

-- A equipe só mostra os itens depois da análise, quando ela é exigida.
create or replace function public.present_shipment(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_lines text;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'requested' or v_order.items_confirmed_at is not null then
    perform public.raise_app_error('INVALID_STATE', 'Os itens deste pedido não podem mais ser apresentados.');
  end if;
  if v_order.review_required and v_order.review_approved_at is null then
    perform public.raise_app_error('REVIEW_PENDING', 'Este pedido precisa ser liberado pela produção antes de seguir.');
  end if;
  if not exists (select 1 from public.order_items where order_id = p_order) then
    perform public.raise_app_error('VALIDATION', 'O pedido não tem itens para mostrar.');
  end if;

  select string_agg(
    format('%s%s — %s', i.product_name, case when i.volume_ml is null then '' else ' ' || i.volume_ml || ' ml' end,
      case s.production_status
        when 'stock' then 'pronto para envio'
        when 'to_decant' then 'em separação (para decantar)'
        when 'to_label' then 'em separação (para adesivar)'
        when 'shipped' then 'enviado'
        when 'delivered' then 'entregue'
        else 'indisponível'
      end || case when s.payment_status = 'paid' then '' else ', pagamento pendente' end),
    E'\n' order by i.product_name)
    into v_lines
  from public.order_items i
  join public.stock_items s on s.id = i.stock_item_id
  where i.order_id = p_order;

  update public.orders set items_presented_at = now() where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'items_presented', null, null, 'Itens e status mostrados ao cliente.', '{}', true);
  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._notify(v_customer.id, p_order, 'items_presented', 'Confira os itens do envio',
    format('A equipe montou o pedido %s. Confira os itens e o status de cada um e confirme se deseja enviar assim:%s%s', v_order.number, E'\n', v_lines));
  return v_order;
end $$;

-- As regras saem das etapas: o cliente as aceita no popup do pedido, e cada aceite fica registrado.
create or replace function public.accept_shipment_rules(p_order uuid, p_accept boolean) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if not coalesce(p_accept, false) then
    perform public.raise_app_error('RULES_NOT_ACCEPTED', 'É necessário confirmar que está de acordo com as regras do envio.');
  end if;

  insert into public.rule_acceptances (customer_id, order_id, kind, text, text_version, user_id)
  values (v_customer, p_order, 'shipment_rules', public.shipment_rules_text(), public.setting_text('rules.text_version'), public.jwt_uid());

  if v_order.rules_accepted_at is null then
    update public.orders set rules_accepted_at = now() where id = p_order returning * into v_order;
    perform public._order_event(p_order, 'rules_accepted', null, null, 'Cliente confirmou as regras do envio.',
      jsonb_build_object('rules_text_version', public.setting_text('rules.text_version')));
  end if;
  return v_order;
end $$;

create or replace function public.confirm_shipment_items(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.items_presented_at is null then
    perform public.raise_app_error('INVALID_STATE', 'A equipe ainda não mostrou os itens deste envio.');
  end if;
  if v_order.items_confirmed_at is not null then
    return v_order;
  end if;

  update public.orders set items_confirmed_at = now() where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'items_confirmed', null, null, 'Cliente confirmou os itens do envio.');
  perform public._notify(v_customer, p_order, 'shipping_data', 'Dados para o envio',
    'Você confirmou os itens. Para calcular o frete, confirme o destinatário e o endereço completo desta remessa.');
  return v_order;
end $$;

drop view if exists public.v_orders;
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
  exists (select 1 from public.cancellation_requests cr where cr.order_id = o.id and cr.status = 'pending') as has_pending_cancellation,
  (o.review_required and o.review_approved_at is null) as review_pending
from public.orders o
join public.customers c on c.id = o.customer_id
left join public.quotes q on q.order_id = o.id and q.status = 'published'
left join lateral (
  select * from public.charges x where x.order_id = o.id order by x.created_at desc limit 1
) ch on true
left join public.trackings t on t.order_id = o.id;

grant select on public.v_orders to authenticated;
revoke all on public.v_orders from anon;

revoke execute on function public.shipment_rules_text(), public.approve_order_review(uuid) from public, anon;
grant execute on function public.shipment_rules_text(), public.approve_order_review(uuid) to authenticated;

-- Recusa do frete pelo cliente, com motivo. A equipe revisa (por exemplo com desconto maior) e reenvia.
alter table public.freight_options drop constraint if exists freight_options_status_check;
alter table public.freight_options add constraint freight_options_status_check check (status in ('offered', 'chosen', 'discarded', 'rejected'));

create table if not exists public.freight_rejections (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  reason text not null check (reason in ('price_high', 'delivery_slow', 'give_up', 'other')),
  note text,
  user_id uuid references auth.users (id),
  created_at timestamptz not null default now()
);
create index if not exists freight_rejections_order_idx on public.freight_rejections (order_id, created_at desc);

alter table public.freight_rejections enable row level security;
create policy freight_rejections_read on public.freight_rejections for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.current_customer_id()));
revoke all on public.freight_rejections from anon;
revoke insert, update, delete, truncate, references, trigger on public.freight_rejections from authenticated;
grant select on public.freight_rejections to authenticated;
create trigger freight_rejections_audit after insert or update or delete on public.freight_rejections
  for each row execute function public.audit_row();

create or replace function public.reject_freight(p_order uuid, p_reason text, p_note text default null) returns public.freight_rejections
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
  v_row public.freight_rejections;
  v_label text;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'awaiting_quote' or v_order.freight_approved_at is not null then
    perform public.raise_app_error('INVALID_STATE', 'O frete deste pedido não pode mais ser recusado.');
  end if;
  if p_reason is null or p_reason not in ('price_high', 'delivery_slow', 'give_up', 'other') then
    perform public.raise_app_error('VALIDATION', 'Escolha o motivo da recusa.');
  end if;
  if p_reason = 'other' and coalesce(trim(p_note), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Conte o motivo da recusa.');
  end if;
  if not exists (select 1 from public.freight_options where order_id = p_order and status = 'offered')
     and not exists (select 1 from public.quotes where order_id = p_order and status = 'published') then
    perform public.raise_app_error('INVALID_STATE', 'Não há frete aguardando a sua resposta.');
  end if;

  update public.freight_options set status = 'rejected' where order_id = p_order and status = 'offered';
  update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
  insert into public.freight_rejections (order_id, reason, note, user_id)
  values (p_order, p_reason, nullif(trim(p_note), ''), public.jwt_uid()) returning * into v_row;

  v_label := case p_reason
    when 'price_high' then 'Valor do frete muito alto'
    when 'delivery_slow' then 'Tempo de entrega muito longo'
    when 'give_up' then 'Desistiu do envio'
    else 'Outro motivo' end;
  perform public._order_event(p_order, 'freight_rejected', null, null,
    format('Cliente recusou o frete: %s%s', v_label, coalesce(' — ' || nullif(trim(p_note), ''), '')),
    jsonb_build_object('reason', p_reason), true);
  return v_row;
end $$;

drop function if exists public.publish_freight_options(uuid, jsonb);
create or replace function public.publish_freight_options(p_order uuid, p_options jsonb, p_subsidy_pct numeric default null) returns setof public.freight_options
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_box public.boxes;
  v_pct numeric := coalesce(p_subsidy_pct, (public.setting('freight.subsidy_pct') #>> '{}')::numeric);
  v_opt jsonb;
  v_total integer;
  v_company integer;
  v_count integer := 0;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'awaiting_quote' then
    perform public.raise_app_error('INVALID_STATE', 'O pedido precisa estar aguardando cotação.');
  end if;
  if v_order.freight_approved_at is not null then
    perform public.raise_app_error('INVALID_STATE', 'O cliente já aprovou o frete.');
  end if;
  select * into v_box from public.boxes where order_id = p_order;
  if not found then
    perform public.raise_app_error('BOX_REQUIRED', 'Registre embalagem, peso e dimensões antes da cotação.');
  end if;
  if v_pct is null or v_pct < 0 or v_pct > 100 then
    perform public.raise_app_error('VALIDATION', 'Desconto da empresa inválido (0 a 100%).');
  end if;
  if jsonb_typeof(p_options) <> 'array' or jsonb_array_length(p_options) = 0 then
    perform public.raise_app_error('VALIDATION', 'Escolha ao menos uma opção de frete.');
  end if;

  update public.freight_options set status = 'discarded' where order_id = p_order and status = 'offered';
  update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
  update public.orders set freight_approved_at = null, payment_published_at = null, payment_due_at = null, reminder_sent_at = null where id = p_order;

  for v_opt in select * from jsonb_array_elements(p_options) loop
    v_total := (v_opt ->> 'total_cents')::integer;
    if coalesce(v_total, 0) <= 0 or coalesce(trim(v_opt ->> 'service_name'), '') = '' then
      perform public.raise_app_error('VALIDATION', 'Opção de frete inválida.');
    end if;
    v_company := round(v_total * v_pct / 100.0);
    if v_total - v_company < 100 then
      perform public.raise_app_error('AMOUNT_TOO_LOW', format('A parcela do cliente em %s ficou abaixo de R$ 1,00, mínimo aceito pelo meio de pagamento.', v_opt ->> 'service_name'));
    end if;
    insert into public.freight_options (order_id, service_id, service_name, company_name, total_cents, subsidy_pct,
      company_share_cents, customer_share_cents, delivery_min_days, delivery_max_days, created_by)
    values (p_order, coalesce((v_opt ->> 'service_id')::integer, 0), trim(v_opt ->> 'service_name'), nullif(trim(v_opt ->> 'company_name'), ''),
      v_total, v_pct, v_company, v_total - v_company,
      (v_opt ->> 'delivery_min_days')::integer, (v_opt ->> 'delivery_max_days')::integer, public.jwt_uid());
    v_count := v_count + 1;
  end loop;

  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('freight_options', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
      'weight_grams', v_box.weight_grams, 'length_cm', v_box.length_cm, 'width_cm', v_box.width_cm, 'height_cm', v_box.height_cm,
      'options_count', v_count),
    'freight_options:' || p_order || ':' || extract(epoch from now())::bigint, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'freight_available', 'Escolha o frete',
    format('O frete do pedido %s está pronto: %s opções de envio. Escolha a sua para liberar o pagamento.', v_order.number, v_count));
  perform public._order_event(p_order, 'quote_published', null, null,
    format('%s opções de frete enviadas para o cliente escolher.', v_count),
    jsonb_build_object('options', v_count, 'weight_grams', v_box.weight_grams, 'subsidy_pct', v_pct), true);

  return query select * from public.freight_options where order_id = p_order and status = 'offered' order by total_cents;
end $$;


revoke execute on function public.publish_freight_options(uuid, jsonb, numeric), public.reject_freight(uuid, text, text) from public, anon;
grant execute on function public.publish_freight_options(uuid, jsonb, numeric), public.reject_freight(uuid, text, text) to authenticated;
