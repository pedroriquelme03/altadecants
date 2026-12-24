-- Foz do Iguaçu: entrega grátis ou retirada no local, à escolha do cliente.
-- Esses pedidos não têm cotação, cobrança nem etiqueta:
--   entrega:  separação -> Saiu para entrega (posted) -> Entregue
--   retirada: separação -> Pronto para retirada (label_issued) -> Retirado (delivered)
begin;

alter table public.orders add column if not exists delivery_method text not null default 'shipping'
  check (delivery_method in ('shipping', 'local_delivery', 'pickup'));

insert into public.settings (key, value, is_public, description) values
  ('pickup.address', '"Portaria do Condomínio Residencial Comendador Faustino, Avenida Costa e Silva, 1199, Foz do Iguaçu - PR"', true, 'Endereço para retirada de pedidos em Foz do Iguaçu'),
  ('pickup.hours', '""', true, 'Dias e horários para retirada')
on conflict (key) do nothing;
-- Se este arquivo já rodou antes com o endereço em branco, preenche agora.
update public.settings set value = '"Portaria do Condomínio Residencial Comendador Faustino, Avenida Costa e Silva, 1199, Foz do Iguaçu - PR"' where key = 'pickup.address' and value = '""';

create or replace function public.is_local_address(p_addr jsonb) returns boolean
language sql stable set search_path = public as $$
  select public.normalize_name(p_addr ->> 'city') = 'foz do iguacu' and upper(trim(coalesce(p_addr ->> 'state', ''))) = 'PR';
$$;

insert into public.order_status_transitions (from_status, to_status, allow_admin, allow_operator, allow_system) values
  ('picking',      'posted',       true, true, false),
  ('picking',      'label_issued', true, true, false),
  ('label_issued', 'delivered',    true, true, false)
on conflict (from_status, to_status) do nothing;

create or replace function public._set_order_status(
  p_order uuid, p_to public.order_status, p_note text default null, p_meta jsonb default '{}'
) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_from public.order_status;
  v_rule public.order_status_transitions;
  v_actor text := public.actor_label();
begin
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  v_from := v_order.status;

  select * into v_rule from public.order_status_transitions
   where from_status = v_from and to_status = p_to;
  if not found or not (
    (v_actor = 'admin' and v_rule.allow_admin)
    or (v_actor = 'operator' and v_rule.allow_operator)
    or (v_actor = 'system' and v_rule.allow_system)
  ) then
    perform public.raise_app_error('INVALID_TRANSITION',
      format('Transição de "%s" para "%s" não permitida para este perfil.', v_from, p_to));
  end if;

  -- Entrega em Foz não passa por cotação, pagamento nem etiqueta; envio normal não pula essas etapas.
  if (v_order.delivery_method = 'shipping' and (v_from, p_to) in (('picking', 'posted'), ('picking', 'label_issued'), ('label_issued', 'delivered')))
     or (v_order.delivery_method <> 'shipping' and p_to in ('awaiting_quote', 'awaiting_payment', 'payment_review', 'paid'))
     or (v_order.delivery_method = 'local_delivery' and p_to = 'label_issued')
     or (v_order.delivery_method = 'pickup' and p_to = 'posted') then
    perform public.raise_app_error('INVALID_TRANSITION', 'Esta etapa não vale para a forma de entrega deste pedido.');
  end if;

  update public.orders set
    status = p_to,
    paid_at = case when p_to = 'paid' then now() else paid_at end,
    post_due_at = case when p_to = 'paid' then public.add_business_days(now(), public.setting_int('sla.post_business_days')) else post_due_at end,
    label_issued_at = case when p_to = 'label_issued' then now() when p_to = 'paid' then null else label_issued_at end,
    posted_at = case when p_to = 'posted' then now() else posted_at end,
    delivered_at = case when p_to = 'delivered' then now() else delivered_at end,
    cancelled_at = case when p_to = 'cancelled' then now() when p_to = 'paid' then null else cancelled_at end,
    cancel_reason = case when p_to = 'cancelled' then p_note when p_to = 'paid' then null else cancel_reason end
  where id = p_order
  returning * into v_order;

  perform public._order_event(p_order, 'status_changed', v_from, p_to, p_note, p_meta);
  return v_order;
end $$;

drop function if exists public.confirm_shipping_data(uuid, jsonb);
create or replace function public.confirm_shipping_data(p_order uuid, p_address jsonb, p_delivery_method text default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
  v_addr jsonb;
  v_method text := coalesce(nullif(p_delivery_method, ''), 'shipping');
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.rules_accepted_at is null then
    perform public.raise_app_error('INVALID_STATE', 'Confirme as regras antes de enviar os dados.');
  end if;
  if exists (select 1 from public.address_change_requests where customer_id = v_customer and status = 'pending') then
    perform public.raise_app_error('ADDRESS_PENDING', 'Há uma alteração de endereço em análise. Aguarde a aprovação para informar os dados do envio.');
  end if;
  if v_order.shipping_data_confirmed_at is not null then
    return v_order;
  end if;

  v_addr := public._validate_address(p_address);
  if v_method not in ('shipping', 'local_delivery', 'pickup') or (v_method <> 'shipping' and not public.is_local_address(v_addr)) then
    perform public.raise_app_error('VALIDATION', 'A entrega grátis e a retirada no local valem só para endereços de Foz do Iguaçu.');
  end if;
  update public.orders set address_snapshot = v_addr, delivery_method = v_method, shipping_data_confirmed_at = now() where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'shipping_data', null, null, case v_method
      when 'local_delivery' then 'Dados recebidos. Cliente escolheu a entrega grátis em Foz do Iguaçu.'
      when 'pickup' then 'Dados recebidos. Cliente escolheu retirar no local.'
      else 'Dados de envio recebidos. A equipe pode calcular o frete.' end);
  perform public._notify(v_customer, p_order, 'shipping_data_received', 'Dados recebidos',
    format(case v_method
      when 'local_delivery' then 'Recebemos os dados do pedido %s. A entrega em Foz do Iguaçu é grátis: avisaremos quando ele sair para entrega.'
      when 'pickup' then 'Recebemos os dados do pedido %s. Avisaremos quando ele estiver pronto para retirada, sem custo.'
      else 'Recebemos os dados do pedido %s. A equipe calcula o frete na SuperFrete e envia peso e valor para a sua aprovação.' end, v_order.number));
  return v_order;
end $$;

-- O cliente de Foz escolhe ou troca a forma enquanto a equipe não terminou o pedido.
create or replace function public.choose_delivery_method(p_order uuid, p_method text) returns public.orders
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
  if p_method is null or p_method not in ('local_delivery', 'pickup') then
    perform public.raise_app_error('VALIDATION', 'Escolha entre receber em casa e retirar no local.');
  end if;
  if not public.is_local_address(v_order.address_snapshot) then
    perform public.raise_app_error('VALIDATION', 'A entrega grátis e a retirada no local valem só para endereços de Foz do Iguaçu.');
  end if;
  if v_order.shipping_data_confirmed_at is null or v_order.address_hold
     or v_order.status not in ('requested', 'picking', 'awaiting_quote') then
    perform public.raise_app_error('INVALID_STATE', 'A forma de entrega deste pedido não pode mais ser alterada.');
  end if;
  if v_order.delivery_method = p_method then
    return v_order;
  end if;

  -- Pedido que já estava em cotação volta para a separação, sem frete.
  if v_order.status = 'awaiting_quote' then
    update public.freight_options set status = 'discarded' where order_id = p_order and status = 'offered';
    update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
    perform public._order_event(p_order, 'status_changed', 'awaiting_quote', 'picking', 'Sem frete: endereço em Foz do Iguaçu.');
  end if;
  update public.orders set delivery_method = p_method,
    status = case when status = 'awaiting_quote' then 'picking'::public.order_status else status end
  where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'delivery_method', null, null,
    case p_method when 'pickup' then 'Cliente escolheu retirar no local.' else 'Cliente escolheu a entrega grátis em Foz do Iguaçu.' end);
  return v_order;
end $$;

-- A equipe terminou a separação: avisa que pode retirar, ou que saiu para entrega.
create or replace function public.finish_local_order(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  r record;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.delivery_method = 'shipping' or v_order.status <> 'picking' then
    perform public.raise_app_error('INVALID_STATE', 'Este pedido não está em separação para entrega ou retirada em Foz do Iguaçu.');
  end if;
  if v_order.address_hold then
    perform public.raise_app_error('ADDRESS_HOLD', 'Há alteração de endereço em análise. Aguarde a decisão da administração.');
  end if;
  select * into v_customer from public.customers where id = v_order.customer_id;

  if v_order.delivery_method = 'pickup' then
    v_order := public._set_order_status(p_order, 'label_issued', 'Pronto para retirada.');
    perform public._enqueue_email('order_ready_pickup', v_customer.email,
      jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
        'pickup_address', public.setting_text('pickup.address'), 'pickup_hours', public.setting_text('pickup.hours')),
      'order_ready_pickup:' || v_order.id, v_customer.id, p_order);
    perform public._notify(v_customer.id, p_order, 'order_ready_pickup', 'Pronto para retirada',
      format('O pedido %s está pronto para retirada, sem custo.', v_order.number));
    return v_order;
  end if;

  for r in select * from public.reservations where order_id = p_order and status = 'active' for no key update loop
    update public.reservations set status = 'consumed', closed_at = now(), closed_by = public.jwt_uid(), close_reason = 'Saiu para entrega'
     where id = r.id;
    update public.stock_items set production_status = 'shipped', system_managed = true where id = r.stock_item_id;
    insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
    values (r.stock_item_id, 'shipped', p_order, public.jwt_uid(), public.actor_label(), 'Saiu para entrega no pedido ' || v_order.number);
  end loop;
  v_order := public._set_order_status(p_order, 'posted', 'Saiu para entrega em Foz do Iguaçu.');
  perform public._enqueue_email('order_out_for_delivery', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number),
    'order_out_for_delivery:' || v_order.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'order_out_for_delivery', 'Saiu para entrega',
    format('O pedido %s saiu para entrega no seu endereço.', v_order.number));
  return v_order;
end $$;

create or replace function public.mark_delivered(p_order uuid, p_note text default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  r record;
begin
  perform public._require_staff();
  v_order := public._set_order_status(p_order, 'delivered', coalesce(p_note,
    case when (select delivery_method from public.orders where id = p_order) = 'pickup' then 'Retirado no local pelo cliente.' else 'Entrega confirmada.' end));
  -- Na retirada não há postagem: a reserva é baixada aqui.
  update public.reservations set status = 'consumed', closed_at = now(), closed_by = public.jwt_uid(), close_reason = 'Retirado no local'
   where order_id = p_order and status = 'active';
  for r in select stock_item_id from public.order_items where order_id = p_order loop
    update public.stock_items set production_status = 'delivered', system_managed = true where id = r.stock_item_id;
    insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
    values (r.stock_item_id, 'delivered', p_order, public.jwt_uid(), public.actor_label(), 'Entrega do pedido ' || v_order.number);
  end loop;
  perform public._notify(v_order.customer_id, p_order, 'order_delivered', case when v_order.delivery_method = 'pickup' then 'Pedido retirado' else 'Pedido entregue' end,
    format(case when v_order.delivery_method = 'pickup' then 'O pedido %s foi retirado. Obrigado!' else 'O pedido %s foi marcado como entregue.' end, v_order.number));
  return v_order;
end $$;

create or replace function public.decide_address_change(p_request uuid, p_approve boolean, p_note text default null) returns public.address_change_requests
language plpgsql security definer set search_path = public as $$
declare
  v_req public.address_change_requests;
  v_addr jsonb;
  r record;
begin
  perform public._require_admin();
  select * into v_req from public.address_change_requests where id = p_request for no key update;
  if not found or v_req.status <> 'pending' then
    perform public.raise_app_error('INVALID_STATE', 'Solicitação não está pendente.');
  end if;

  update public.address_change_requests
     set status = case when p_approve then 'approved'::public.request_status else 'rejected'::public.request_status end,
         reviewed_by = public.jwt_uid(), reviewed_at = now(), review_note = p_note
   where id = p_request returning * into v_req;

  if p_approve then
    v_addr := v_req.new_address;
    update public.customer_addresses set is_active = false, replaced_at = now()
     where customer_id = v_req.customer_id and is_active;
    insert into public.customer_addresses (customer_id, recipient_name, cep, street, number, complement, neighborhood, city, state)
    values (v_req.customer_id, v_addr ->> 'recipient_name', v_addr ->> 'cep', v_addr ->> 'street', v_addr ->> 'number',
            v_addr ->> 'complement', v_addr ->> 'neighborhood', v_addr ->> 'city', v_addr ->> 'state');
  end if;

  for r in select * from public.orders where customer_id = v_req.customer_id and address_hold for no key update loop
    if p_approve then
      update public.orders set address_snapshot = v_addr, address_hold = false where id = r.id;
      perform public._order_event(r.id, 'address_updated', null, null, 'Novo endereço aprovado e aplicado à remessa.');
      if r.delivery_method <> 'shipping' and not public.is_local_address(v_addr) then
        update public.orders set delivery_method = 'shipping' where id = r.id;
        perform public._order_event(r.id, 'delivery_method', null, null, 'Novo endereço fora de Foz do Iguaçu: o pedido passa a ter frete.');
      end if;
      -- O frete muda com o destino: cotação em aberto volta para nova cotação.
      if r.status = 'awaiting_payment' then
        update public.charges set status = 'cancelled' where order_id = r.id and status = 'pending';
        update public.quotes set status = 'superseded' where order_id = r.id and status = 'published';
        update public.orders set payment_due_at = null, payment_published_at = null, reminder_sent_at = null where id = r.id;
        perform public._set_order_status(r.id, 'awaiting_quote', 'Nova cotação necessária após mudança de endereço.');
      end if;
    else
      update public.orders set address_hold = false where id = r.id;
      perform public._order_event(r.id, 'address_kept', null, null, 'Alteração de endereço recusada; mantido o endereço confirmado.');
    end if;
  end loop;

  perform public._notify(v_req.customer_id, null, 'address',
    case when p_approve then 'Endereço atualizado' else 'Alteração de endereço recusada' end,
    case when p_approve then 'Sua solicitação de alteração de endereço foi aprovada.'
         else 'Sua solicitação de alteração de endereço foi recusada.' || coalesce(' Motivo: ' || p_note, '') end);
  return v_req;
end $$;

create or replace function public.shipment_rules_text() returns text
language sql stable security definer set search_path = public as $$
  select format(
    'A Alta Decants custeia %s%% do frete. Você paga o restante depois de aprovar a cotação. O envio só é postado depois do pagamento do frete: sem o pagamento, o pedido não é enviado. O prazo de separação e despacho do seu pedido é de %s dias úteis após o pagamento do frete. Para endereços de Foz do Iguaçu, a entrega é grátis, ou você retira o pedido no local, também sem custo.',
    coalesce((select value #>> '{}' from public.settings where key = 'freight.subsidy_pct'), '30'),
    coalesce((select value #>> '{}' from public.settings where key = 'sla.post_business_days'), '2'));
$$;
update public.settings set value = '"2026-12-24"' where key = 'rules.text_version';

revoke execute on function public.is_local_address(jsonb), public.confirm_shipping_data(uuid, jsonb, text),
  public.choose_delivery_method(uuid, text), public.finish_local_order(uuid) from public, anon;
grant execute on function public.confirm_shipping_data(uuid, jsonb, text), public.choose_delivery_method(uuid, text),
  public.finish_local_order(uuid) to authenticated;

-- A view lista as colunas de orders no momento da criação: recria para incluir delivery_method.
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

commit;
