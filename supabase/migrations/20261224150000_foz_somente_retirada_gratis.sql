-- Correção: em Foz do Iguaçu só a retirada no local é grátis. Receber em casa segue com frete, como em qualquer cidade.
begin;

-- Pedidos que chegaram a escolher a entrega grátis voltam para o envio com frete.
update public.orders set delivery_method = 'shipping' where delivery_method = 'local_delivery';
alter table public.orders drop constraint if exists orders_delivery_method_check;
alter table public.orders add constraint orders_delivery_method_check check (delivery_method in ('shipping', 'pickup'));
delete from public.order_status_transitions where from_status = 'picking' and to_status = 'posted';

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
  if v_method not in ('shipping', 'pickup') or (v_method = 'pickup' and not public.is_local_address(v_addr)) then
    perform public.raise_app_error('VALIDATION', 'A retirada no local vale só para endereços de Foz do Iguaçu.');
  end if;
  update public.orders set address_snapshot = v_addr, delivery_method = v_method, shipping_data_confirmed_at = now() where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'shipping_data', null, null, case v_method
      when 'pickup' then 'Dados recebidos. Cliente escolheu retirar no local.'
      else 'Dados de envio recebidos. A equipe pode calcular o frete.' end);
  perform public._notify(v_customer, p_order, 'shipping_data_received', 'Dados recebidos',
    format(case v_method
      when 'pickup' then 'Recebemos os dados do pedido %s. Avisaremos quando ele estiver pronto para retirada, sem custo.'
      else 'Recebemos os dados do pedido %s. A equipe calcula o frete na SuperFrete e envia peso e valor para a sua aprovação.' end, v_order.number));
  return v_order;
end $$;

-- Em Foz, o cliente troca entre retirar e receber com frete enquanto o frete não foi aprovado.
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
  if p_method is null or p_method not in ('shipping', 'pickup') then
    perform public.raise_app_error('VALIDATION', 'Escolha entre receber em casa e retirar no local.');
  end if;
  if p_method = 'pickup' and not public.is_local_address(v_order.address_snapshot) then
    perform public.raise_app_error('VALIDATION', 'A retirada no local vale só para endereços de Foz do Iguaçu.');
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
    perform public._order_event(p_order, 'status_changed', 'awaiting_quote', 'picking', 'Sem frete: cliente vai retirar no local.');
  end if;
  update public.orders set delivery_method = p_method,
    status = case when status = 'awaiting_quote' then 'picking'::public.order_status else status end
  where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'delivery_method', null, null,
    case p_method when 'pickup' then 'Cliente escolheu retirar no local.' else 'Cliente escolheu receber em casa, com frete.' end);
  return v_order;
end $$;

-- Separação concluída: avisa que o cliente pode retirar.
create or replace function public.finish_local_order(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.delivery_method <> 'pickup' or v_order.status <> 'picking' then
    perform public.raise_app_error('INVALID_STATE', 'Este pedido não está em separação para retirada no local.');
  end if;
  if v_order.address_hold then
    perform public.raise_app_error('ADDRESS_HOLD', 'Há alteração de endereço em análise. Aguarde a decisão da administração.');
  end if;
  select * into v_customer from public.customers where id = v_order.customer_id;

  v_order := public._set_order_status(p_order, 'label_issued', 'Pronto para retirada.');
  perform public._enqueue_email('order_ready_pickup', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
      'pickup_address', public.setting_text('pickup.address'), 'pickup_hours', public.setting_text('pickup.hours')),
    'order_ready_pickup:' || v_order.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'order_ready_pickup', 'Pronto para retirada',
    format('O pedido %s está pronto para retirada, sem custo.', v_order.number));
  return v_order;
end $$;

create or replace function public.shipment_rules_text() returns text
language sql stable security definer set search_path = public as $$
  select format(
    'A Alta Decants custeia %s%% do frete. Você paga o restante depois de aprovar a cotação. O envio só é postado depois do pagamento do frete: sem o pagamento, o pedido não é enviado. O prazo de separação e despacho do seu pedido é de %s dias úteis após o pagamento do frete. Se o endereço for em Foz do Iguaçu, você também pode retirar o pedido no local, sem pagar frete.',
    coalesce((select value #>> '{}' from public.settings where key = 'freight.subsidy_pct'), '30'),
    coalesce((select value #>> '{}' from public.settings where key = 'sla.post_business_days'), '2'));
$$;
update public.settings set value = '"2026-12-24.2"' where key = 'rules.text_version';

commit;
