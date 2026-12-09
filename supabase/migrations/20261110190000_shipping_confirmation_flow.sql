-- Confirmação em etapas: a equipe mostra os itens, o cliente aceita regras e dados,
-- aprova o frete (peso e valor) e só então o pagamento é liberado.

alter table public.orders
  add column if not exists items_presented_at timestamptz,
  add column if not exists items_confirmed_at timestamptz,
  add column if not exists rules_accepted_at timestamptz,
  add column if not exists shipping_data_confirmed_at timestamptz,
  add column if not exists freight_approved_at timestamptz;

-- A solicitação reserva os itens escolhidos, mas não exige endereço nem aceite de cobertura.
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
  v_total integer := 0;
  v_count integer;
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

  insert into public.orders (
    customer_id, address_snapshot, items_total_cents, coverage_limit_cents, coverage_exceeded, idempotency_key, prep_due_at
  ) values (
    v_customer,
    case when not v_has_address then '{}'::jsonb else jsonb_build_object(
      'recipient_name', v_addr.recipient_name, 'cep', v_addr.cep, 'street', v_addr.street, 'number', v_addr.number,
      'complement', v_addr.complement, 'neighborhood', v_addr.neighborhood, 'city', v_addr.city, 'state', v_addr.state) end,
    v_total, v_limit, false, p_idempotency_key,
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

  perform public._order_event(v_order.id, 'created', null, 'requested', 'Solicitação recebida. Aguardando a equipe mostrar os itens e os status.');
  perform public._notify(v_customer, v_order.id, 'order_created', 'Solicitação recebida',
    format('Recebemos a solicitação %s. A equipe de envios vai mostrar seus itens e o status de cada um para você confirmar.', v_order.number));
  return v_order;
end $$;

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
  perform public._notify(v_customer, p_order, 'rules', 'Regras do envio',
    'Você confirmou os itens. Leia as regras da remessa e confirme se está de acordo para continuar.');
  return v_order;
end $$;

create or replace function public.accept_shipment_rules(p_order uuid, p_accept boolean) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
  v_limit integer := public.setting_int('coverage.limit_cents');
  v_exceeded boolean;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.items_confirmed_at is null then
    perform public.raise_app_error('INVALID_STATE', 'Confirme os itens antes das regras.');
  end if;
  if v_order.rules_accepted_at is not null then
    return v_order;
  end if;

  v_exceeded := v_order.items_total_cents > v_limit;
  if not coalesce(p_accept, false) then
    perform public.raise_app_error(case when v_exceeded then 'COVERAGE_NOT_ACCEPTED' else 'RULES_NOT_ACCEPTED' end,
      'É necessário confirmar que está de acordo com as regras do envio.');
  end if;

  update public.orders set
    rules_accepted_at = now(),
    coverage_limit_cents = v_limit,
    coverage_exceeded = v_exceeded,
    coverage_accepted_at = case when v_exceeded then now() else null end,
    coverage_text = case when v_exceeded then public.setting_text('coverage.text') else null end,
    coverage_text_version = case when v_exceeded then public.setting_text('coverage.text_version') else null end
  where id = p_order returning * into v_order;

  perform public._order_event(p_order, 'rules_accepted', null, null, 'Cliente confirmou as regras do envio.',
    jsonb_build_object('coverage_exceeded', v_exceeded, 'coverage_text_version', v_order.coverage_text_version));
  perform public._notify(v_customer, p_order, 'shipping_data', 'Dados para o envio',
    'Para calcular o frete, confirme o destinatário e o endereço completo desta remessa.');
  return v_order;
end $$;

create or replace function public.confirm_shipping_data(p_order uuid, p_address jsonb) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
  v_addr jsonb;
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
  update public.orders set address_snapshot = v_addr, shipping_data_confirmed_at = now() where id = p_order returning * into v_order;
  perform public._order_event(p_order, 'shipping_data', null, null, 'Dados de envio recebidos. A equipe pode calcular o frete.');
  perform public._notify(v_customer, p_order, 'shipping_data_received', 'Dados recebidos',
    format('Recebemos os dados do pedido %s. A equipe calcula o frete na SuperFrete e envia peso e valor para a sua aprovação.', v_order.number));
  return v_order;
end $$;

create or replace function public.register_box(
  p_order uuid, p_weight_grams integer, p_length numeric, p_width numeric, p_height numeric,
  p_package_type text default null, p_notes text default null
) returns public.boxes
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_box public.boxes;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.shipping_data_confirmed_at is null
     and not (
       v_order.items_presented_at is null
       and coalesce(v_order.address_snapshot ->> 'recipient_name', '') <> ''
       and v_order.status in ('picking', 'awaiting_quote')
     ) then
    perform public.raise_app_error('DATA_REQUIRED', 'O cliente ainda não confirmou os dados de envio.');
  end if;
  if v_order.status not in ('picking', 'awaiting_quote') then
    perform public.raise_app_error('INVALID_STATE', 'A embalagem só pode ser registrada durante a separação ou antes da cotação.');
  end if;
  if coalesce(p_weight_grams, 0) <= 0 or coalesce(p_length, 0) <= 0 or coalesce(p_width, 0) <= 0 or coalesce(p_height, 0) <= 0 then
    perform public.raise_app_error('VALIDATION', 'Informe peso e dimensões válidos.');
  end if;

  insert into public.boxes (order_id, package_type, weight_grams, length_cm, width_cm, height_cm, notes, packed_by)
  values (p_order, p_package_type, p_weight_grams, p_length, p_width, p_height, p_notes, public.jwt_uid())
  on conflict (order_id) do update set
    package_type = excluded.package_type, weight_grams = excluded.weight_grams, length_cm = excluded.length_cm,
    width_cm = excluded.width_cm, height_cm = excluded.height_cm, notes = excluded.notes,
    packed_by = excluded.packed_by, packed_at = now()
  returning * into v_box;

  perform public._order_event(p_order, 'box_registered', null, null,
    format('Embalagem: %s g, %s × %s × %s cm.', p_weight_grams, p_length, p_width, p_height), '{}', false);
  if v_order.status = 'picking' then
    perform public._set_order_status(p_order, 'awaiting_quote', 'Embalagem registrada; aguardando cotação na SuperFrete.');
  end if;
  return v_box;
end $$;

create or replace function public.publish_quote(p_order uuid, p_total_cents integer, p_carrier_service text) returns public.quotes
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_quote public.quotes;
  v_customer public.customers;
  v_box public.boxes;
  v_pct numeric := (public.setting('freight.subsidy_pct') #>> '{}')::numeric;
  v_company integer;
  v_client integer;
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
  if coalesce(p_total_cents, 0) <= 0 then
    perform public.raise_app_error('VALIDATION', 'Informe um valor de frete válido.');
  end if;
  if coalesce(trim(p_carrier_service), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe o serviço de transporte cotado.');
  end if;

  v_company := round(p_total_cents * v_pct / 100.0);
  v_client := p_total_cents - v_company;
  if v_client < 100 then
    perform public.raise_app_error('AMOUNT_TOO_LOW', 'A parcela do cliente ficou abaixo de R$ 1,00, mínimo aceito pelo meio de pagamento.');
  end if;

  update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
  insert into public.quotes (order_id, carrier_service, total_cents, subsidy_pct, company_share_cents, customer_share_cents, quoted_by, due_at)
  values (p_order, trim(p_carrier_service), p_total_cents, v_pct, v_company, v_client, public.jwt_uid(), now() + interval '30 days')
  returning * into v_quote;

  update public.orders set freight_approved_at = null, payment_published_at = null, payment_due_at = null, reminder_sent_at = null where id = p_order;

  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('freight_available', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
      'total_cents', p_total_cents, 'company_share_cents', v_company, 'customer_share_cents', v_client,
      'weight_grams', v_box.weight_grams, 'length_cm', v_box.length_cm, 'width_cm', v_box.width_cm, 'height_cm', v_box.height_cm,
      'carrier_service', trim(p_carrier_service)),
    'freight_available:' || v_quote.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'freight_available', 'Aprove o frete',
    format('O frete do pedido %s está pronto: %s g, %s × %s × %s cm. Confira o valor e aprove para liberar o pagamento.',
      v_order.number, v_box.weight_grams, v_box.length_cm, v_box.width_cm, v_box.height_cm));
  perform public._order_event(p_order, 'quote_published', null, null, 'Cotação enviada para aprovação do cliente.',
    jsonb_build_object('total_cents', p_total_cents, 'customer_share_cents', v_client, 'weight_grams', v_box.weight_grams), true);
  return v_quote;
end $$;

create or replace function public.approve_freight(p_order uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_quote public.quotes;
  v_customer uuid := public.approved_customer_id();
  v_hours integer := public.setting_int('payment.window_hours');
  v_due timestamptz := now() + make_interval(hours => v_hours);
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
    payment_due_at = v_due,
    reminder_sent_at = null,
    status = 'awaiting_payment'
  where id = p_order
  returning * into v_order;
  update public.quotes set due_at = v_due where id = v_quote.id;

  perform public._order_event(p_order, 'status_changed', 'awaiting_quote', 'awaiting_payment', 'Cliente aprovou o frete.',
    jsonb_build_object('customer_share_cents', v_quote.customer_share_cents));
  perform public._notify(v_customer, p_order, 'freight_approved', 'Frete aprovado',
    format('Frete do pedido %s aprovado. Pague sua parte em até %s horas para a equipe levar a caixa aos Correios.', v_order.number, v_hours));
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
  exists (select 1 from public.cancellation_requests cr where cr.order_id = o.id and cr.status = 'pending') as has_pending_cancellation
from public.orders o
join public.customers c on c.id = o.customer_id
left join public.quotes q on q.order_id = o.id and q.status = 'published'
left join lateral (
  select * from public.charges x where x.order_id = o.id order by x.created_at desc limit 1
) ch on true
left join public.trackings t on t.order_id = o.id;

grant select on public.v_orders to authenticated;
revoke all on public.v_orders from anon;

revoke execute on function
  public.present_shipment(uuid),
  public.confirm_shipment_items(uuid),
  public.accept_shipment_rules(uuid, boolean),
  public.confirm_shipping_data(uuid, jsonb),
  public.approve_freight(uuid)
  from public, anon;

grant execute on function
  public.present_shipment(uuid),
  public.confirm_shipment_items(uuid),
  public.accept_shipment_rules(uuid, boolean),
  public.confirm_shipping_data(uuid, jsonb),
  public.approve_freight(uuid)
  to authenticated;
