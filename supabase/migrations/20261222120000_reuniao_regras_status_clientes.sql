-- Ajustes da reunião: situação CHEGAR, troca rápida de situação/pagamento, seguro no lugar de cobertura,
-- frete sem prazo de pagamento e aceite de todas as regras ao criar a conta.

-- 1. Situação "Chegar": comprado e ainda não recebido.
alter type public.stock_production_status add value if not exists 'to_arrive';

-- 2. Textos e versões
update public.settings
   set value = to_jsonb(replace(replace(replace(value #>> '{}', 'A cobertura oferecida', 'O seguro oferecido'), 'é limitada', 'é limitado'), 'sujeita às', 'sujeito às'))
 where key = 'coverage.text';
update public.settings set description = 'Limite do seguro por caixa, em centavos' where key = 'coverage.limit_cents';
update public.settings set description = 'Texto do aviso de seguro' where key = 'coverage.text';
update public.settings set value = '"2026-12-22"' where key in ('coverage.text_version', 'rules.text_version', 'legal.terms_version');
-- Prazo prometido ao cliente depois do pagamento do frete; também é a meta usada no aviso de atraso.
update public.settings set value = '2' where key = 'sla.post_business_days';

create or replace function public.shipment_rules_text() returns text
language sql stable security definer set search_path = public as $$
  select format(
    'A Alta Decants custeia %s%% do frete. Você paga o restante depois de aprovar a cotação. O envio só é postado depois do pagamento do frete: sem o pagamento,trabalhan o pedido não é enviado. O prazo de separação e despacho do seu pedido é de %s dias úteis após o pagamento do frete.',
    coalesce((select value #>> '{}' from public.settings where key = 'freight.subsidy_pct'), '30'),
    coalesce((select value #>> '{}' from public.settings where key = 'sla.post_business_days'), '2'));
$$;

-- 3. Regras mostradas e registradas ao criar a conta (o mesmo texto nos dois momentos)
create or replace function public._money_br(p_cents integer) returns text
language sql immutable set search_path = public as $$
  select 'R$ ' || translate(to_char(p_cents / 100.0, 'FM999,999,990.00'), ',.', '.,');
$$;

create or replace function public.account_rules() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_array(
    jsonb_build_object('kind', 'shipment_rules', 'title', 'Regras do envio',
      'text', public.shipment_rules_text(), 'version', public.setting_text('rules.text_version')),
    jsonb_build_object('kind', 'coverage', 'title', 'Seguro',
      'text', format('O seguro oferecido pela Alta Decants é limitado a %s por caixa, sujeito às condições do serviço. Acima desse valor, você confirma um aviso ao solicitar o envio ou divide os produtos em mais de uma remessa. Isso não elimina direitos legais do consumidor.',
        public._money_br(public.setting_int('coverage.limit_cents'))),
      'version', public.setting_text('coverage.text_version')),
    jsonb_build_object('kind', 'high_value', 'title', 'Pedidos de valor alto',
      'text', format('Pedidos acima de %s são analisados pelo setor de produção antes de seguir.',
        public._money_br(public.setting_int('review.limit_cents'))),
      'version', public.setting_text('rules.text_version')));
$$;

create or replace function public._log_account_rules(p_customer uuid, p_user uuid) returns void
language sql security definer set search_path = public as $$
  insert into public.rule_acceptances (customer_id, kind, text, text_version, user_id)
  select p_customer, r ->> 'kind', r ->> 'text', r ->> 'version', p_user
    from jsonb_array_elements(public.account_rules()) r;
$$;

-- Conta criada pela equipe: o próprio cliente aceita termos e regras no primeiro acesso.
create or replace function public.accept_account_rules(p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := public.current_customer_id();
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Entre com a sua conta de cliente.');
  end if;
  if p_accept is distinct from true then
    perform public.raise_app_error('VALIDATION', 'É necessário aceitar as regras para continuar.');
  end if;
  update public.customers set terms_accepted_at = now(), terms_version = public.setting_text('legal.terms_version')
   where id = v_customer and terms_accepted_at is null;
  if found then
    perform public._log_account_rules(v_customer, public.jwt_uid());
  end if;
end $$;

revoke execute on function public._money_br(integer), public.account_rules(), public._log_account_rules(uuid, uuid), public.accept_account_rules(boolean) from public, anon, authenticated;
grant execute on function public.account_rules() to anon, authenticated;
grant execute on function public.accept_account_rules(boolean) to authenticated;

-- 4. Situação e pagamento da venda trocados direto na lista
create or replace function public.admin_set_stock_status(p_item uuid, p_payment text default null, p_production text default null) returns public.stock_items
language plpgsql security definer set search_path = public as $$
declare
  v_old public.stock_items;
  v_new public.stock_items;
begin
  perform public._require_admin();
  select * into v_old from public.stock_items where id = p_item for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Item não encontrado.');
  end if;
  if exists (select 1 from public.reservations where stock_item_id = p_item and status = 'active') then
    perform public.raise_app_error('ITEM_RESERVED', 'Item reservado em pedido: resolva o pedido antes de editar.');
  end if;
  update public.stock_items set
    payment_status = coalesce(p_payment::public.stock_payment_status, payment_status),
    production_status = coalesce(p_production::public.stock_production_status, production_status),
    charged_on = case when p_payment is null then charged_on when p_payment = 'charged' then coalesce(charged_on, current_date) end,
    system_managed = true
  where id = p_item returning * into v_new;
  insert into public.stock_movements (stock_item_id, type, before_state, after_state, actor_id, actor_role, reason)
  values (p_item, 'admin_updated', to_jsonb(v_old), to_jsonb(v_new), public.jwt_uid(), public.actor_label(), 'Status alterado na lista');
  return v_new;
end $$;
revoke execute on function public.admin_set_stock_status(uuid, text, text) from public, anon;
grant execute on function public.admin_set_stock_status(uuid, text, text) to authenticated;

-- 5. Frete sem prazo de pagamento: o pedido espera até o cliente pagar ou a equipe cancelar.
alter table public.quotes alter column due_at drop not null;
update public.quotes q set due_at = null from public.orders o where o.id = q.order_id and o.status = 'awaiting_payment' and q.status = 'published';
update public.orders set payment_due_at = null where status = 'awaiting_payment';

create or replace function public.approve_freight(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_quote public.quotes;
  v_customer uuid := public.approved_customer_id();
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.freight_approved_at is not null then
    return v_order;
  end if;
  if v_order.status <> 'awaiting_quote' then
    perform public.raise_app_error('INVALID_STATE', 'Não há frete aguardando a sua aprovação.');
  end if;
  select * into v_quote from public.quotes where order_id = p_order and status = 'published';
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'A equipe ainda não enviou o frete.');
  end if;

  if not exists (
    select 1 from public.order_status_transitions
    where from_status = v_order.status and to_status = 'awaiting_payment'
  ) then
    perform public.raise_app_error('INVALID_TRANSITION', 'Transição de "awaiting_quote" para "awaiting_payment" não permitida.');
  end if;

  -- O cliente aprova o frete. A matriz de transição só autoriza equipe e sistema,
  -- então a mudança de status fica nesta função, com o mesmo evento das demais etapas.
  update public.orders set
    freight_approved_at = now(),
    payment_published_at = now(),
    payment_due_at = null,
    reminder_sent_at = null,
    status = 'awaiting_payment'
  where id = p_order
  returning * into v_order;
  update public.quotes set due_at = null where id = v_quote.id;

  perform public._order_event(p_order, 'status_changed', 'awaiting_quote', 'awaiting_payment', 'Cliente aprovou o frete.',
    jsonb_build_object('customer_share_cents', v_quote.customer_share_cents));
  perform public._notify(v_customer, p_order, 'freight_approved', 'Frete aprovado',
    format('Frete do pedido %s aprovado. Pague sua parte para a equipe separar e despachar o pedido.', v_order.number));
  return v_order;
end $$;

create or replace function public.get_or_create_charge(p_order uuid, p_provider text) returns public.charges
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_quote public.quotes;
  v_charge public.charges;
begin
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'awaiting_payment' then
    perform public.raise_app_error('INVALID_STATE', 'Este pedido não está aguardando pagamento.');
  end if;
  if v_order.payment_due_at <= now() then
    perform public.raise_app_error('PAYMENT_EXPIRED', 'O prazo de pagamento deste frete terminou.');
  end if;
  if v_order.address_hold then
    perform public.raise_app_error('ADDRESS_HOLD', 'Há alteração de endereço em análise. O pagamento será liberado após a decisão.');
  end if;
  select * into v_quote from public.quotes where order_id = p_order and status = 'published';
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Cotação não encontrada.');
  end if;

  select * into v_charge from public.charges where order_id = p_order and status = 'pending';
  if found and v_charge.expires_at > now() then
    return v_charge;
  end if;
  -- Só o link vence: gera outro para o cliente continuar podendo pagar.
  if found then
    update public.charges set status = 'expired' where id = v_charge.id;
  end if;

  insert into public.charges (order_id, quote_id, provider, public_ref, amount_cents, expires_at)
  values (p_order, v_quote.id, p_provider,
          v_order.number || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
          v_quote.customer_share_cents, coalesce(v_order.payment_due_at, now() + interval '30 days'))
  returning * into v_charge;
  perform public._order_event(p_order, 'charge_created', null, null, 'Cobrança gerada.',
    jsonb_build_object('charge_id', v_charge.id, 'amount_cents', v_charge.amount_cents), false);
  return v_charge;
end $$;

create or replace function public.cancel_unpaid_order(p_order uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_reason constant text := 'Cancelada por falta de pagamento do frete';
begin
  select * into v_order from public.orders where id = p_order for no key update;
  if not found or v_order.status <> 'awaiting_payment' or v_order.payment_due_at is null
     or now() < v_order.payment_due_at + make_interval(mins => public.setting_int('payment.grace_minutes')) then
    return false;
  end if;
  update public.charges set status = 'expired' where order_id = p_order and status = 'pending';
  v_order := public._set_order_status(p_order, 'cancelled', v_reason);
  perform public._release_order_items(p_order, true, v_reason);
  update public.cancellation_requests set status = 'approved', review_note = v_reason, reviewed_at = now()
   where order_id = p_order and status = 'pending';
  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('order_cancelled_unpaid', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number),
    'order_cancelled_unpaid:' || v_order.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'order_cancelled', 'Solicitação cancelada',
    format('A solicitação %s foi cancelada por falta de pagamento do frete. Os itens voltaram ao seu estoque.', v_order.number));
  return true;
end $$;

create or replace function public.enqueue_payment_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_after integer := public.setting_int('payment.reminder_after_hours');
  v_count integer := 0;
  r record;
begin
  for r in
    select o.*, c.full_name, c.email, q.id as quote_id, q.customer_share_cents
      from public.orders o
      join public.customers c on c.id = o.customer_id
      join public.quotes q on q.order_id = o.id and q.status = 'published'
     where o.status = 'awaiting_payment' and o.reminder_sent_at is null
       and o.payment_published_at + make_interval(hours => v_after) <= now()
       and (o.payment_due_at is null or o.payment_due_at > now())
     for no key update of o skip locked
  loop
    update public.orders set reminder_sent_at = now() where id = r.id;
    perform public._enqueue_email('payment_reminder', r.email,
      jsonb_build_object('name', r.full_name, 'order_id', r.id, 'order_number', r.number,
        'customer_share_cents', r.customer_share_cents, 'due_at', r.payment_due_at),
      'payment_reminder:' || r.quote_id, r.customer_id, r.id);
    perform public._notify(r.customer_id, r.id, 'payment_reminder', 'Lembrete de pagamento',
      format('O frete do pedido %s está aguardando pagamento. O envio só segue depois que ele for pago.', r.number));
    perform public._order_event(r.id, 'payment_reminder', null, null, 'Lembrete de pagamento enviado.', '{}', false);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- 6. Pedidos: perfumes e situações dos itens, para os filtros da lista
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
  (o.review_required and o.review_approved_at is null) as review_pending,
  (select array_agg(i.product_name order by i.product_name) from public.order_items i where i.order_id = o.id) as item_names,
  (select array_agg(distinct s.production_status::text) from public.order_items i join public.stock_items s on s.id = i.stock_item_id where i.order_id = o.id) as item_situations
from public.orders o
join public.customers c on c.id = o.customer_id
left join public.quotes q on q.order_id = o.id and q.status = 'published'
left join lateral (
  select * from public.charges x where x.order_id = o.id order by x.created_at desc limit 1
) ch on true
left join public.trackings t on t.order_id = o.id;
grant select on public.v_orders to authenticated;
revoke all on public.v_orders from anon;
