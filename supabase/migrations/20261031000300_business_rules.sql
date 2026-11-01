-- Regras de negócio transacionais. Toda escrita crítica passa por estas funções.
-- Os bloqueios usam FOR NO KEY UPDATE: serializam as operações sem conflitar com as verificações
-- de chave estrangeira de outras transações, o que causaria deadlock em webhooks simultâneos.

-- ---------------------------------------------------------------------------
-- Internas
-- ---------------------------------------------------------------------------
create or replace function public._require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    perform public.raise_app_error('FORBIDDEN', 'Operação restrita a administradores.');
  end if;
end $$;

create or replace function public._require_staff() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_staff() then
    perform public.raise_app_error('FORBIDDEN', 'Operação restrita à equipe.');
  end if;
end $$;

create or replace function public._enqueue_email(
  p_template text, p_to text, p_payload jsonb, p_dedupe text, p_customer uuid, p_order uuid
) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_to is null or p_to = '' then
    return;
  end if;
  insert into public.email_outbox (template, to_email, payload, dedupe_key, customer_id, order_id)
  values (p_template, p_to, coalesce(p_payload, '{}'::jsonb), p_dedupe, p_customer, p_order)
  on conflict (dedupe_key) do nothing;
end $$;

create or replace function public._notify(
  p_customer uuid, p_order uuid, p_kind text, p_title text, p_body text
) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications (customer_id, order_id, kind, title, body)
  values (p_customer, p_order, p_kind, p_title, p_body);
$$;

create or replace function public._order_event(
  p_order uuid, p_type text, p_from public.order_status, p_to public.order_status,
  p_note text, p_meta jsonb default '{}', p_visible boolean default true
) returns void
language sql security definer set search_path = public as $$
  insert into public.order_events (order_id, event_type, from_status, to_status, note, metadata, customer_visible, actor_id, actor_role)
  values (p_order, p_type, p_from, p_to, p_note, coalesce(p_meta, '{}'::jsonb), p_visible, public.jwt_uid(), public.actor_label());
$$;

-- Único ponto que altera orders.status: valida a transição contra a tabela e o perfil do executor.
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

create or replace function public._release_order_items(p_order uuid, p_release boolean, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in select * from public.reservations where order_id = p_order and status = 'active' for no key update loop
    if p_release then
      update public.reservations
         set status = 'released', closed_at = now(), closed_by = public.jwt_uid(), close_reason = p_reason
       where id = r.id;
      insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
      values (r.stock_item_id, 'released', p_order, public.jwt_uid(), public.actor_label(), p_reason);
    else
      insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
      values (r.stock_item_id, 'retained', p_order, public.jwt_uid(), public.actor_label(), p_reason);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Clientes e aprovações
-- ---------------------------------------------------------------------------
create or replace function public._merge_imported_customer(p_customer uuid, p_imported uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_imported public.customers;
  v_count integer := 0;
  r record;
begin
  select * into v_imported from public.customers where id = p_imported for no key update;
  if not found or v_imported.user_id is not null or v_imported.status <> 'imported' then
    perform public.raise_app_error('INVALID_LINK', 'O registro selecionado não é um cadastro importado disponível.');
  end if;

  for r in select id from public.stock_items where customer_id = p_imported for no key update loop
    update public.stock_items set customer_id = p_customer where id = r.id;
    insert into public.stock_movements (stock_item_id, type, before_state, after_state, actor_id, actor_role, reason)
    values (r.id, 'merged', jsonb_build_object('customer_id', p_imported), jsonb_build_object('customer_id', p_customer),
            public.jwt_uid(), public.actor_label(), 'Vinculação do registro importado à conta do cliente');
    v_count := v_count + 1;
  end loop;

  update public.customers set status = 'merged', merged_into_id = p_customer where id = p_imported;
  update public.customer_secrets set active = false where customer_id = p_imported;
  return v_count;
end $$;

create or replace function public.approve_customer(p_customer uuid, p_link_imported uuid default null) returns public.customers
language plpgsql security definer set search_path = public as $$
declare
  v_c public.customers;
begin
  perform public._require_admin();
  select * into v_c from public.customers where id = p_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Cliente não encontrado.');
  end if;
  if v_c.status not in ('pending_approval', 'correction_requested') then
    perform public.raise_app_error('INVALID_STATE', 'Somente cadastros com e-mail confirmado podem ser aprovados.');
  end if;
  if v_c.email_verified_at is null then
    perform public.raise_app_error('EMAIL_NOT_VERIFIED', 'O cliente ainda não confirmou o e-mail.');
  end if;
  if p_link_imported is not null then
    perform public._merge_imported_customer(p_customer, p_link_imported);
  end if;

  update public.customers
     set status = 'approved', reviewed_by = public.jwt_uid(), reviewed_at = now(), review_note = null
   where id = p_customer returning * into v_c;

  perform public._enqueue_email('account_approved', v_c.email,
    jsonb_build_object('name', v_c.full_name), 'account_approved:' || v_c.id, v_c.id, null);
  perform public._notify(v_c.id, null, 'account', 'Acesso liberado', 'Seu acesso ao Portal Alta Decants foi liberado.');
  return v_c;
end $$;

create or replace function public.link_imported_customer(p_customer uuid, p_imported uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_c public.customers;
begin
  perform public._require_admin();
  select * into v_c from public.customers where id = p_customer for no key update;
  if not found or v_c.user_id is null then
    perform public.raise_app_error('INVALID_LINK', 'Selecione um cliente com conta de acesso.');
  end if;
  return public._merge_imported_customer(p_customer, p_imported);
end $$;

create or replace function public.review_customer(p_customer uuid, p_action text, p_note text) returns public.customers
language plpgsql security definer set search_path = public as $$
declare
  v_c public.customers;
begin
  perform public._require_admin();
  select * into v_c from public.customers where id = p_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Cliente não encontrado.');
  end if;
  if coalesce(trim(p_note), '') = '' and p_action <> 'unblock' then
    perform public.raise_app_error('VALIDATION', 'Informe o motivo.');
  end if;

  case p_action
    when 'reject' then
      if v_c.status not in ('pending_email', 'pending_approval', 'correction_requested') then
        perform public.raise_app_error('INVALID_STATE', 'Este cadastro não está em análise.');
      end if;
      update public.customers set status = 'rejected', review_note = p_note, reviewed_by = public.jwt_uid(), reviewed_at = now()
       where id = p_customer returning * into v_c;
    when 'request_correction' then
      if v_c.status <> 'pending_approval' then
        perform public.raise_app_error('INVALID_STATE', 'Este cadastro não está em análise.');
      end if;
      update public.customers set status = 'correction_requested', review_note = p_note, reviewed_by = public.jwt_uid(), reviewed_at = now()
       where id = p_customer returning * into v_c;
    when 'block' then
      if v_c.status <> 'approved' then
        perform public.raise_app_error('INVALID_STATE', 'Somente contas aprovadas podem ser bloqueadas.');
      end if;
      update public.customers set status = 'blocked', blocked_reason = p_note, reviewed_by = public.jwt_uid(), reviewed_at = now()
       where id = p_customer returning * into v_c;
    when 'unblock' then
      if v_c.status <> 'blocked' then
        perform public.raise_app_error('INVALID_STATE', 'Esta conta não está bloqueada.');
      end if;
      update public.customers set status = 'approved', blocked_reason = null, reviewed_by = public.jwt_uid(), reviewed_at = now()
       where id = p_customer returning * into v_c;
    else
      perform public.raise_app_error('VALIDATION', 'Ação inválida.');
  end case;
  return v_c;
end $$;

create or replace function public._validate_address(p_addr jsonb) returns jsonb
language plpgsql immutable as $$
declare
  v_cep text := regexp_replace(coalesce(p_addr ->> 'cep', ''), '\D', '', 'g');
  v_state text := upper(trim(coalesce(p_addr ->> 'state', '')));
begin
  if v_cep !~ '^\d{8}$' then perform public.raise_app_error('VALIDATION', 'CEP inválido.'); end if;
  if v_state !~ '^[A-Z]{2}$' then perform public.raise_app_error('VALIDATION', 'UF inválida.'); end if;
  if coalesce(trim(p_addr ->> 'street'), '') = '' or coalesce(trim(p_addr ->> 'number'), '') = ''
     or coalesce(trim(p_addr ->> 'neighborhood'), '') = '' or coalesce(trim(p_addr ->> 'city'), '') = ''
     or coalesce(trim(p_addr ->> 'recipient_name'), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Preencha o endereço completo.');
  end if;
  return jsonb_build_object(
    'recipient_name', trim(p_addr ->> 'recipient_name'),
    'cep', v_cep,
    'street', trim(p_addr ->> 'street'),
    'number', trim(p_addr ->> 'number'),
    'complement', nullif(trim(coalesce(p_addr ->> 'complement', '')), ''),
    'neighborhood', trim(p_addr ->> 'neighborhood'),
    'city', trim(p_addr ->> 'city'),
    'state', v_state
  );
end $$;

create or replace function public.request_address_change(p_address jsonb, p_reason text default null) returns public.address_change_requests
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := public.approved_customer_id();
  v_req public.address_change_requests;
  v_addr jsonb := public._validate_address(p_address);
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Conta não aprovada.');
  end if;
  begin
    insert into public.address_change_requests (customer_id, new_address, reason, requested_by)
    values (v_customer, v_addr, p_reason, public.jwt_uid())
    returning * into v_req;
  exception when unique_violation then
    perform public.raise_app_error('ALREADY_PENDING', 'Já existe uma solicitação de alteração de endereço em análise.');
  end;

  -- Remessas ainda sem etiqueta ficam retidas até a decisão.
  update public.orders set address_hold = true
   where customer_id = v_customer and status in ('requested','picking','awaiting_quote','awaiting_payment','payment_review','paid');

  insert into public.order_events (order_id, event_type, note, actor_id, actor_role)
  select id, 'address_hold', 'Alteração de endereço solicitada; emissão de etiqueta bloqueada até a decisão.', public.jwt_uid(), public.actor_label()
    from public.orders where customer_id = v_customer and address_hold;
  return v_req;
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

-- ---------------------------------------------------------------------------
-- Solicitação de envio e reserva
-- ---------------------------------------------------------------------------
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
  v_limit integer := public.setting_int('coverage.limit_cents');
  v_total integer := 0;
  v_count integer;
  v_exceeded boolean;
  r record;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada para solicitar envios.');
  end if;
  if coalesce(trim(p_idempotency_key), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Chave de operação ausente.');
  end if;

  -- Repetição da mesma operação devolve o pedido já criado.
  select * into v_order from public.orders where customer_id = v_customer and idempotency_key = p_idempotency_key;
  if found then
    return v_order;
  end if;

  if coalesce(array_length(p_stock_item_ids, 1), 0) = 0 then
    perform public.raise_app_error('VALIDATION', 'Selecione ao menos um produto.');
  end if;
  if not coalesce(p_address_confirmed, false) then
    perform public.raise_app_error('ADDRESS_NOT_CONFIRMED', 'Confirme o endereço de entrega.');
  end if;
  if exists (select 1 from public.address_change_requests where customer_id = v_customer and status = 'pending') then
    perform public.raise_app_error('ADDRESS_PENDING', 'Há uma alteração de endereço em análise. Aguarde a aprovação para solicitar o envio.');
  end if;

  select * into v_addr from public.customer_addresses where customer_id = v_customer and is_active;
  if not found then
    perform public.raise_app_error('ADDRESS_MISSING', 'Cadastre um endereço antes de solicitar o envio.');
  end if;

  -- Bloqueio em ordem determinística evita deadlock entre solicitações simultâneas.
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
  if v_exceeded and not coalesce(p_coverage_accepted, false) then
    perform public.raise_app_error('COVERAGE_NOT_ACCEPTED', 'É necessário aceitar o aviso de cobertura para remessas acima do limite por caixa.');
  end if;

  insert into public.orders (
    customer_id, address_snapshot, items_total_cents, coverage_limit_cents, coverage_exceeded,
    coverage_accepted_at, coverage_text, coverage_text_version, idempotency_key, prep_due_at
  ) values (
    v_customer,
    jsonb_build_object(
      'recipient_name', v_addr.recipient_name, 'cep', v_addr.cep, 'street', v_addr.street, 'number', v_addr.number,
      'complement', v_addr.complement, 'neighborhood', v_addr.neighborhood, 'city', v_addr.city, 'state', v_addr.state),
    v_total, v_limit, v_exceeded,
    case when v_exceeded then now() end,
    case when v_exceeded then public.setting_text('coverage.text') end,
    case when v_exceeded then public.setting_text('coverage.text_version') end,
    p_idempotency_key,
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

  perform public._order_event(v_order.id, 'created', null, 'requested', 'Solicitação recebida.',
    jsonb_build_object('coverage_exceeded', v_exceeded, 'coverage_text_version', v_order.coverage_text_version));
  perform public._notify(v_customer, v_order.id, 'order_created', 'Solicitação recebida',
    format('Recebemos sua solicitação %s. Nossa equipe realizará a separação e cotação.', v_order.number));
  return v_order;
end $$;

-- ---------------------------------------------------------------------------
-- Operação de envios
-- ---------------------------------------------------------------------------
create or replace function public.transition_order(p_order uuid, p_to public.order_status, p_note text default null) returns public.orders
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_staff();
  -- Pagamento, etiqueta, postagem, entrega e cancelamento têm funções próprias com suas regras.
  if p_to not in ('requested', 'picking', 'awaiting_quote') then
    perform public.raise_app_error('INVALID_TRANSITION', 'Use a ação específica para esta etapa.');
  end if;
  return public._set_order_status(p_order, p_to, p_note);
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
    perform public._set_order_status(p_order, 'awaiting_quote', 'Embalagem registrada; aguardando cotação.');
  end if;
  return v_box;
end $$;

-- Publica o frete: calcula a divisão, inicia o prazo de pagamento e avisa o cliente.
create or replace function public.publish_quote(p_order uuid, p_total_cents integer, p_carrier_service text) returns public.quotes
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_quote public.quotes;
  v_customer public.customers;
  v_pct numeric := (public.setting('freight.subsidy_pct') #>> '{}')::numeric;
  v_hours integer := public.setting_int('payment.window_hours');
  v_company integer;
  v_client integer;
  v_due timestamptz := now() + make_interval(hours => v_hours);
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'awaiting_quote' then
    perform public.raise_app_error('INVALID_STATE', 'O pedido precisa estar aguardando cotação.');
  end if;
  if not exists (select 1 from public.boxes where order_id = p_order) then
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
  -- A InfinitePay exige valor mínimo de R$ 1,00 por pagamento.
  if v_client < 100 then
    perform public.raise_app_error('AMOUNT_TOO_LOW', 'A parcela do cliente ficou abaixo de R$ 1,00, mínimo aceito pelo meio de pagamento.');
  end if;

  update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
  insert into public.quotes (order_id, carrier_service, total_cents, subsidy_pct, company_share_cents, customer_share_cents, quoted_by, due_at)
  values (p_order, trim(p_carrier_service), p_total_cents, v_pct, v_company, v_client, public.jwt_uid(), v_due)
  returning * into v_quote;

  update public.orders set payment_published_at = now(), payment_due_at = v_due, reminder_sent_at = null where id = p_order;
  perform public._set_order_status(p_order, 'awaiting_payment', 'Frete disponível para pagamento.',
    jsonb_build_object('total_cents', p_total_cents, 'company_share_cents', v_company, 'customer_share_cents', v_client));

  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('freight_available', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
      'total_cents', p_total_cents, 'company_share_cents', v_company, 'customer_share_cents', v_client, 'due_at', v_due),
    'freight_available:' || v_quote.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'freight_available', 'Frete disponível',
    format('O frete do pedido %s está disponível. Confira os valores e pague em até %s horas.', v_order.number, v_hours));
  return v_quote;
end $$;

-- Reabre a cotação (exceção administrativa).
create or replace function public.reopen_quote(p_order uuid, p_note text) returns public.orders
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_admin();
  perform 1 from public.orders where id = p_order and status = 'awaiting_payment' for no key update;
  if not found then
    perform public.raise_app_error('INVALID_STATE', 'A cotação só pode ser reaberta enquanto o pagamento está pendente.');
  end if;
  update public.charges set status = 'cancelled' where order_id = p_order and status = 'pending';
  update public.quotes set status = 'superseded' where order_id = p_order and status = 'published';
  update public.orders set payment_due_at = null, payment_published_at = null, reminder_sent_at = null where id = p_order;
  return public._set_order_status(p_order, 'awaiting_quote', coalesce(p_note, 'Cotação reaberta pela administração.'));
end $$;

create or replace function public.register_label(p_order uuid, p_label_ref text, p_label_url text default null, p_cost_cents integer default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'paid' then
    perform public.raise_app_error('PAYMENT_REQUIRED', 'A etiqueta só pode ser registrada após a confirmação do pagamento.');
  end if;
  if v_order.address_hold then
    perform public.raise_app_error('ADDRESS_HOLD', 'Há alteração de endereço em análise. Aguarde a decisão da administração.');
  end if;
  if coalesce(trim(p_label_ref), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe a referência da etiqueta.');
  end if;
  insert into public.shipping_labels (order_id, label_ref, label_url, cost_cents, issued_by)
  values (p_order, trim(p_label_ref), p_label_url, p_cost_cents, public.jwt_uid())
  on conflict (order_id) do update set
    label_ref = excluded.label_ref, label_url = excluded.label_url, cost_cents = excluded.cost_cents,
    issued_by = excluded.issued_by, issued_at = now();
  return public._set_order_status(p_order, 'label_issued', 'Etiqueta emitida.');
end $$;

create or replace function public.register_posting(p_order uuid, p_tracking_code text, p_carrier text default 'Correios', p_tracking_url text default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_code text := upper(trim(coalesce(p_tracking_code, '')));
  v_url text;
  r record;
begin
  perform public._require_staff();
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status <> 'label_issued' then
    perform public.raise_app_error('INVALID_STATE', 'Registre a etiqueta antes da postagem.');
  end if;
  if v_order.address_hold then
    perform public.raise_app_error('ADDRESS_HOLD', 'Há alteração de endereço em análise. Aguarde a decisão da administração.');
  end if;
  if length(v_code) < 8 then
    perform public.raise_app_error('VALIDATION', 'Informe um código de rastreio válido.');
  end if;
  v_url := coalesce(nullif(trim(p_tracking_url), ''), 'https://rastreamento.correios.com.br/app/index.php?objeto=' || v_code);

  insert into public.trackings (order_id, carrier, code, tracking_url, created_by)
  values (p_order, coalesce(nullif(trim(p_carrier), ''), 'Correios'), v_code, v_url, public.jwt_uid())
  on conflict (order_id) do update set carrier = excluded.carrier, code = excluded.code, tracking_url = excluded.tracking_url;

  for r in select * from public.reservations where order_id = p_order and status = 'active' for no key update loop
    update public.reservations set status = 'consumed', closed_at = now(), closed_by = public.jwt_uid(), close_reason = 'Postado'
     where id = r.id;
    update public.stock_items set production_status = 'shipped', system_managed = true where id = r.stock_item_id;
    insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
    values (r.stock_item_id, 'shipped', p_order, public.jwt_uid(), public.actor_label(), 'Postado no pedido ' || v_order.number);
  end loop;

  v_order := public._set_order_status(p_order, 'posted', 'Pedido postado.', jsonb_build_object('tracking_code', v_code));

  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('order_posted', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number,
      'tracking_code', v_code, 'tracking_url', v_url, 'carrier', coalesce(nullif(trim(p_carrier), ''), 'Correios')),
    'order_posted:' || v_order.id, v_customer.id, p_order);
  perform public._notify(v_customer.id, p_order, 'order_posted', 'Pedido postado',
    format('O pedido %s foi postado. Acompanhe com o código de rastreio %s.', v_order.number, v_code));
  return v_order;
end $$;

create or replace function public.update_tracking(p_order uuid, p_code text, p_last_status text default null, p_tracking_url text default null) returns public.trackings
language plpgsql security definer set search_path = public as $$
declare
  v_t public.trackings;
begin
  perform public._require_staff();
  update public.trackings set
    code = coalesce(nullif(upper(trim(p_code)), ''), code),
    tracking_url = coalesce(nullif(trim(p_tracking_url), ''), tracking_url),
    last_status = coalesce(nullif(trim(p_last_status), ''), last_status),
    last_status_at = case when nullif(trim(p_last_status), '') is not null then now() else last_status_at end
  where order_id = p_order returning * into v_t;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Rastreio não encontrado para este pedido.');
  end if;
  perform public._order_event(p_order, 'tracking_updated', null, null, coalesce(p_last_status, 'Rastreio atualizado.'));
  return v_t;
end $$;

create or replace function public.mark_delivered(p_order uuid, p_note text default null) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  r record;
begin
  perform public._require_staff();
  v_order := public._set_order_status(p_order, 'delivered', coalesce(p_note, 'Entrega confirmada.'));
  for r in select stock_item_id from public.order_items where order_id = p_order loop
    update public.stock_items set production_status = 'delivered' where id = r.stock_item_id;
    insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
    values (r.stock_item_id, 'delivered', p_order, public.jwt_uid(), public.actor_label(), 'Entrega do pedido ' || v_order.number);
  end loop;
  perform public._notify(v_order.customer_id, p_order, 'order_delivered', 'Pedido entregue',
    format('O pedido %s foi marcado como entregue.', v_order.number));
  return v_order;
end $$;

create or replace function public.set_operational_notes(p_order uuid, p_notes text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._require_staff();
  update public.orders set operational_notes = p_notes where id = p_order;
  perform public._order_event(p_order, 'notes_updated', null, null, p_notes, '{}', false);
end $$;

-- ---------------------------------------------------------------------------
-- Cancelamentos
-- ---------------------------------------------------------------------------
create or replace function public.request_cancellation(p_order uuid, p_reason text) returns public.cancellation_requests
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := public.approved_customer_id();
  v_order public.orders;
  v_req public.cancellation_requests;
begin
  select * into v_order from public.orders where id = p_order and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.status in ('posted', 'delivered', 'cancelled') then
    perform public.raise_app_error('INVALID_STATE', 'Este pedido não pode mais ser cancelado.');
  end if;
  if coalesce(trim(p_reason), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe o motivo do cancelamento.');
  end if;
  begin
    insert into public.cancellation_requests (order_id, reason, requested_by)
    values (p_order, trim(p_reason), public.jwt_uid()) returning * into v_req;
  exception when unique_violation then
    perform public.raise_app_error('ALREADY_PENDING', 'Já existe uma solicitação de cancelamento em análise.');
  end;
  perform public._order_event(p_order, 'cancellation_requested', null, null, 'Cancelamento solicitado pelo cliente: ' || trim(p_reason));
  return v_req;
end $$;

create or replace function public.admin_cancel_order(p_order uuid, p_reason text, p_release_items boolean default true) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
begin
  perform public._require_admin();
  if coalesce(trim(p_reason), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Informe o motivo do cancelamento.');
  end if;
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  -- Item já postado não volta ao estoque automaticamente.
  if v_order.status = 'posted' and p_release_items then
    perform public.raise_app_error('INVALID_STATE', 'Pedido já postado: ajuste o estoque manualmente após o retorno físico dos itens.');
  end if;
  update public.charges set status = 'cancelled' where order_id = p_order and status = 'pending';
  v_order := public._set_order_status(p_order, 'cancelled', trim(p_reason));
  perform public._release_order_items(p_order, p_release_items, 'Cancelamento administrativo: ' || trim(p_reason));
  update public.cancellation_requests set status = 'approved', reviewed_by = public.jwt_uid(), reviewed_at = now(), review_note = trim(p_reason)
   where order_id = p_order and status = 'pending';
  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._notify(v_customer.id, p_order, 'order_cancelled', 'Pedido cancelado',
    format('O pedido %s foi cancelado. Motivo: %s', v_order.number, trim(p_reason)));
  return v_order;
end $$;

create or replace function public.decide_cancellation(p_request uuid, p_approve boolean, p_release_items boolean default true, p_note text default null) returns public.cancellation_requests
language plpgsql security definer set search_path = public as $$
declare
  v_req public.cancellation_requests;
begin
  perform public._require_admin();
  select * into v_req from public.cancellation_requests where id = p_request for no key update;
  if not found or v_req.status <> 'pending' then
    perform public.raise_app_error('INVALID_STATE', 'Solicitação não está pendente.');
  end if;
  if p_approve then
    perform public.admin_cancel_order(v_req.order_id, coalesce(nullif(trim(p_note), ''), 'Cancelamento solicitado pelo cliente: ' || v_req.reason), p_release_items);
    select * into v_req from public.cancellation_requests where id = p_request;
  else
    update public.cancellation_requests set status = 'rejected', reviewed_by = public.jwt_uid(), reviewed_at = now(), review_note = p_note
     where id = p_request returning * into v_req;
    perform public._order_event(v_req.order_id, 'cancellation_rejected', null, null, coalesce('Cancelamento recusado: ' || p_note, 'Cancelamento recusado.'));
  end if;
  return v_req;
end $$;

-- Libera reserva retida de pedido cancelado, quando apropriado.
create or replace function public.admin_release_reservation(p_reservation uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_res public.reservations;
  v_status public.order_status;
begin
  perform public._require_admin();
  select * into v_res from public.reservations where id = p_reservation for no key update;
  if not found or v_res.status <> 'active' then
    perform public.raise_app_error('INVALID_STATE', 'Reserva não está ativa.');
  end if;
  select status into v_status from public.orders where id = v_res.order_id;
  if v_status <> 'cancelled' then
    perform public.raise_app_error('INVALID_STATE', 'A reserva pertence a um pedido ativo. Cancele o pedido primeiro.');
  end if;
  update public.reservations set status = 'released', closed_at = now(), closed_by = public.jwt_uid(), close_reason = p_reason
   where id = p_reservation;
  insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
  values (v_res.stock_item_id, 'released', v_res.order_id, public.jwt_uid(), public.actor_label(), p_reason);
end $$;

-- ---------------------------------------------------------------------------
-- Estoque (administração)
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_stock_item(p_item uuid, p_data jsonb, p_reason text) returns public.stock_items
language plpgsql security definer set search_path = public as $$
declare
  v_old public.stock_items;
  v_new public.stock_items;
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
      customer_id, product_name, brand_name, volume_ml, quantity, amount_paid_cents, payment_status,
      production_status, sale_date, notes, system_managed
    ) values (
      (p_data ->> 'customer_id')::uuid, trim(p_data ->> 'product_name'), nullif(trim(p_data ->> 'brand_name'), ''),
      (p_data ->> 'volume_ml')::numeric, coalesce((p_data ->> 'quantity')::integer, 1),
      coalesce((p_data ->> 'amount_paid_cents')::integer, 0),
      (p_data ->> 'payment_status')::public.stock_payment_status,
      (p_data ->> 'production_status')::public.stock_production_status,
      (p_data ->> 'sale_date')::date, p_data ->> 'notes', true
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
    product_name = trim(p_data ->> 'product_name'),
    brand_name = nullif(trim(p_data ->> 'brand_name'), ''),
    volume_ml = (p_data ->> 'volume_ml')::numeric,
    quantity = coalesce((p_data ->> 'quantity')::integer, quantity),
    amount_paid_cents = coalesce((p_data ->> 'amount_paid_cents')::integer, amount_paid_cents),
    payment_status = coalesce((p_data ->> 'payment_status')::public.stock_payment_status, payment_status),
    production_status = coalesce((p_data ->> 'production_status')::public.stock_production_status, production_status),
    sale_date = coalesce((p_data ->> 'sale_date')::date, sale_date),
    notes = p_data ->> 'notes',
    system_managed = true
  where id = p_item returning * into v_new;

  insert into public.stock_movements (stock_item_id, type, before_state, after_state, actor_id, actor_role, reason)
  values (p_item, 'admin_updated', to_jsonb(v_old), to_jsonb(v_new), public.jwt_uid(), public.actor_label(), p_reason);
  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Pagamentos (somente backend, exceto a análise administrativa)
-- ---------------------------------------------------------------------------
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
  if found then
    return v_charge;
  end if;

  insert into public.charges (order_id, quote_id, provider, public_ref, amount_cents, expires_at)
  values (p_order, v_quote.id, p_provider,
          v_order.number || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10),
          v_quote.customer_share_cents, v_order.payment_due_at)
  returning * into v_charge;
  perform public._order_event(p_order, 'charge_created', null, null, 'Cobrança gerada.',
    jsonb_build_object('charge_id', v_charge.id, 'amount_cents', v_charge.amount_cents), false);
  return v_charge;
end $$;

create or replace function public.set_charge_link(p_charge uuid, p_url text, p_slug text, p_response jsonb) returns public.charges
language sql security definer set search_path = public as $$
  update public.charges set checkout_url = p_url, provider_slug = coalesce(p_slug, provider_slug), provider_response = p_response
   where id = p_charge returning *;
$$;

create or replace function public.open_payment_review(
  p_order uuid, p_charge uuid, p_reason public.payment_review_reason, p_note text, p_refund_required boolean default false
) returns public.payment_reviews
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_review public.payment_reviews;
begin
  select * into v_order from public.orders where id = p_order for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  select * into v_review from public.payment_reviews
   where order_id = p_order and coalesce(charge_id, '00000000-0000-0000-0000-000000000000'::uuid) = coalesce(p_charge, '00000000-0000-0000-0000-000000000000'::uuid)
     and reason = p_reason and status = 'open';
  if found then
    return v_review;
  end if;
  insert into public.payment_reviews (order_id, charge_id, reason, note, refund_required)
  values (p_order, p_charge, p_reason, p_note, p_refund_required)
  returning * into v_review;
  if v_order.status = 'awaiting_payment' then
    perform public._set_order_status(p_order, 'payment_review', p_note);
    perform public._notify(v_order.customer_id, p_order, 'payment_review', 'Pagamento em análise',
      format('O pagamento do pedido %s está em análise pela nossa equipe.', v_order.number));
  else
    perform public._order_event(p_order, 'payment_review_opened', null, null, p_note, '{}', false);
  end if;
  return v_review;
end $$;

-- Aplica um pagamento confirmado no provedor. Nunca recebe dados não verificados.
create or replace function public.apply_verified_payment(
  p_charge uuid, p_transaction_nsu text, p_slug text, p_amount integer, p_paid_amount integer,
  p_installments integer, p_capture_method text, p_receipt_url text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_charge public.charges;
  v_order public.orders;
  v_customer public.customers;
  v_grace integer := public.setting_int('payment.grace_minutes');
  v_fee integer := greatest(coalesce(p_paid_amount, 0) - coalesce(p_amount, 0), 0);
begin
  select * into v_charge from public.charges where id = p_charge;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Cobrança não encontrada.');
  end if;
  select * into v_order from public.orders where id = v_charge.order_id for no key update;
  select * into v_charge from public.charges where id = p_charge for no key update;

  if v_charge.transaction_nsu = p_transaction_nsu and v_charge.status = 'paid' then
    return 'already_paid';
  end if;
  if v_charge.transaction_nsu = p_transaction_nsu and v_charge.status in ('review', 'refund_pending', 'refunded') then
    return 'already_recorded';
  end if;

  -- Segundo pagamento para o mesmo pedido: nunca baixa de novo.
  if exists (select 1 from public.charges where order_id = v_order.id and status = 'paid' and id <> v_charge.id)
     or (v_charge.status = 'paid' and v_charge.transaction_nsu is distinct from p_transaction_nsu) then
    if v_charge.status <> 'paid' then
      update public.charges set status = 'review', transaction_nsu = p_transaction_nsu, provider_slug = coalesce(p_slug, provider_slug),
        paid_amount_cents = p_paid_amount, capture_method = p_capture_method, installments = p_installments, receipt_url = p_receipt_url
       where id = v_charge.id;
    end if;
    perform public.open_payment_review(v_order.id, v_charge.id, 'duplicate',
      format('Pagamento adicional detectado (transação %s).', p_transaction_nsu), true);
    return 'review_duplicate';
  end if;

  -- paid_amount pode superar amount quando há taxas de parcelamento repassadas.
  if p_amount <> v_charge.amount_cents or p_paid_amount < v_charge.amount_cents then
    update public.charges set status = 'review', transaction_nsu = p_transaction_nsu, provider_slug = coalesce(p_slug, provider_slug),
      paid_amount_cents = p_paid_amount, capture_method = p_capture_method, installments = p_installments, receipt_url = p_receipt_url
     where id = v_charge.id;
    perform public.open_payment_review(v_order.id, v_charge.id, 'divergent',
      format('Valor divergente: cobrança %s, informado %s, pago %s (centavos).', v_charge.amount_cents, p_amount, p_paid_amount), false);
    return 'review_divergent';
  end if;

  if v_charge.status in ('cancelled', 'expired')
     or v_order.status <> 'awaiting_payment'
     or now() > v_order.payment_due_at + make_interval(mins => v_grace) then
    update public.charges set status = 'review', transaction_nsu = p_transaction_nsu, provider_slug = coalesce(p_slug, provider_slug),
      paid_amount_cents = p_paid_amount, capture_method = p_capture_method, installments = p_installments, receipt_url = p_receipt_url
     where id = v_charge.id;
    perform public.open_payment_review(v_order.id, v_charge.id, 'late',
      format('Pagamento confirmado fora da janela (pedido em "%s").', v_order.status), false);
    return 'review_late';
  end if;

  update public.charges set
    status = 'paid', transaction_nsu = p_transaction_nsu, provider_slug = coalesce(p_slug, provider_slug),
    paid_amount_cents = p_paid_amount, fee_cents = v_fee, capture_method = p_capture_method,
    installments = p_installments, receipt_url = p_receipt_url, paid_at = now()
  where id = v_charge.id;

  v_order := public._set_order_status(v_order.id, 'paid', 'Pagamento confirmado.',
    jsonb_build_object('charge_id', v_charge.id, 'paid_amount_cents', p_paid_amount, 'capture_method', p_capture_method));

  select * into v_customer from public.customers where id = v_order.customer_id;
  perform public._enqueue_email('payment_confirmed', v_customer.email,
    jsonb_build_object('name', v_customer.full_name, 'order_id', v_order.id, 'order_number', v_order.number, 'paid_amount_cents', p_paid_amount),
    'payment_confirmed:' || v_charge.id, v_customer.id, v_order.id);
  perform public._notify(v_customer.id, v_order.id, 'payment_confirmed', 'Pagamento confirmado',
    format('Pagamento confirmado. O pedido %s seguirá para postagem.', v_order.number));
  return 'paid';
end $$;

-- Cancelamento por falta de pagamento, chamado depois da reconciliação no backend.
create or replace function public.cancel_unpaid_order(p_order uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_reason constant text := 'Cancelada por falta de pagamento do frete';
begin
  select * into v_order from public.orders where id = p_order for no key update;
  if not found or v_order.status <> 'awaiting_payment'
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

-- Lembretes com prazo: idempotente pelo dedupe do outbox e por reminder_sent_at.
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
       and o.payment_due_at > now()
     for no key update of o skip locked
  loop
    update public.orders set reminder_sent_at = now() where id = r.id;
    perform public._enqueue_email('payment_reminder', r.email,
      jsonb_build_object('name', r.full_name, 'order_id', r.id, 'order_number', r.number,
        'customer_share_cents', r.customer_share_cents, 'due_at', r.payment_due_at),
      'payment_reminder:' || r.quote_id, r.customer_id, r.id);
    perform public._notify(r.customer_id, r.id, 'payment_reminder', 'Lembrete de pagamento',
      format('O prazo para pagar o frete do pedido %s está terminando.', r.number));
    perform public._order_event(r.id, 'payment_reminder', null, null, 'Lembrete de pagamento enviado.', '{}', false);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Decisão administrativa sobre pagamentos em análise.
create or replace function public.resolve_payment_review(p_review uuid, p_approve boolean, p_note text, p_refund_required boolean default false) returns public.payment_reviews
language plpgsql security definer set search_path = public as $$
declare
  v_review public.payment_reviews;
  v_order public.orders;
  v_charge public.charges;
  r record;
begin
  perform public._require_admin();
  if coalesce(trim(p_note), '') = '' then
    perform public.raise_app_error('VALIDATION', 'Registre a justificativa da decisão.');
  end if;
  select * into v_review from public.payment_reviews where id = p_review for no key update;
  if not found or v_review.status <> 'open' then
    perform public.raise_app_error('INVALID_STATE', 'Análise não está aberta.');
  end if;
  select * into v_order from public.orders where id = v_review.order_id for no key update;
  if v_review.charge_id is not null then
    select * into v_charge from public.charges where id = v_review.charge_id for no key update;
  end if;

  if p_approve then
    if v_charge.id is null or v_charge.transaction_nsu is null then
      perform public.raise_app_error('INVALID_STATE', 'Não há pagamento confirmado no provedor vinculado a esta análise.');
    end if;
    if exists (select 1 from public.charges where order_id = v_order.id and status = 'paid') then
      perform public.raise_app_error('INVALID_STATE', 'Este pedido já possui um pagamento baixado. Trate como estorno.');
    end if;
    if v_order.status = 'cancelled' then
      -- Pagamento tardio: só reativa se todos os itens continuarem disponíveis.
      for r in select i.stock_item_id, i.product_name, s.payment_status, s.production_status
                 from public.order_items i join public.stock_items s on s.id = i.stock_item_id
                where i.order_id = v_order.id for no key update of s loop
        if r.payment_status <> 'paid' or r.production_status <> 'stock'
           or exists (select 1 from public.reservations x where x.stock_item_id = r.stock_item_id and x.status = 'active' and x.order_id <> v_order.id) then
          perform public.raise_app_error('ITEM_RESERVED',
            format('"%s" não está mais disponível. Recuse a análise e providencie o estorno.', r.product_name));
        end if;
        if not exists (select 1 from public.reservations x where x.stock_item_id = r.stock_item_id and x.status = 'active') then
          insert into public.reservations (stock_item_id, order_id) values (r.stock_item_id, v_order.id);
          insert into public.stock_movements (stock_item_id, type, order_id, actor_id, actor_role, reason)
          values (r.stock_item_id, 'reserved', v_order.id, public.jwt_uid(), public.actor_label(), 'Pagamento tardio aprovado');
        end if;
      end loop;
    elsif v_order.status <> 'payment_review' then
      perform public.raise_app_error('INVALID_STATE', 'O pedido não está em análise de pagamento.');
    end if;

    update public.charges set status = 'paid', paid_at = coalesce(paid_at, now()),
      fee_cents = greatest(coalesce(paid_amount_cents, 0) - amount_cents, 0)
     where id = v_charge.id;
    v_order := public._set_order_status(v_order.id, 'paid', 'Pagamento aprovado em análise: ' || trim(p_note));
    update public.payment_reviews set status = 'rejected', resolution_note = 'Encerrada pela aprovação de outra análise', resolved_by = public.jwt_uid(), resolved_at = now()
     where order_id = v_order.id and status = 'open' and id <> p_review and reason <> 'duplicate';
    perform public._enqueue_email('payment_confirmed',
      (select email from public.customers where id = v_order.customer_id),
      jsonb_build_object('name', (select full_name from public.customers where id = v_order.customer_id),
        'order_id', v_order.id, 'order_number', v_order.number, 'paid_amount_cents', v_charge.paid_amount_cents),
      'payment_confirmed:' || v_charge.id, v_order.customer_id, v_order.id);
    perform public._notify(v_order.customer_id, v_order.id, 'payment_confirmed', 'Pagamento confirmado',
      format('Pagamento confirmado. O pedido %s seguirá para postagem.', v_order.number));
  else
    if v_charge.id is not null and v_charge.status = 'review' then
      update public.charges set status = case when p_refund_required then 'refund_pending'::public.charge_status else 'cancelled'::public.charge_status end
       where id = v_charge.id;
    end if;
    if v_order.status = 'payment_review' then
      update public.charges set status = 'cancelled' where order_id = v_order.id and status = 'pending';
      v_order := public._set_order_status(v_order.id, 'cancelled', 'Pagamento recusado em análise: ' || trim(p_note));
      perform public._release_order_items(v_order.id, true, 'Pagamento recusado em análise');
      perform public._notify(v_order.customer_id, v_order.id, 'order_cancelled', 'Pedido cancelado',
        format('O pedido %s foi cancelado após análise do pagamento. Fale com o Setor de Envios em caso de dúvida.', v_order.number));
    end if;
  end if;

  update public.payment_reviews set
    status = case when p_approve then 'approved'::public.payment_review_status else 'rejected'::public.payment_review_status end,
    resolution_note = trim(p_note), refund_required = (not p_approve and p_refund_required) or refund_required,
    resolved_by = public.jwt_uid(), resolved_at = now()
  where id = p_review returning * into v_review;
  return v_review;
end $$;

-- A InfinitePay não oferece estorno por API: a administração estorna no painel dela e registra aqui.
create or replace function public.mark_charge_refunded(p_charge uuid, p_note text) returns public.charges
language plpgsql security definer set search_path = public as $$
declare
  v_charge public.charges;
begin
  perform public._require_admin();
  update public.charges set status = 'refunded', refunded_at = now()
   where id = p_charge and status = 'refund_pending' returning * into v_charge;
  if not found then
    perform public.raise_app_error('INVALID_STATE', 'Esta cobrança não está com estorno pendente.');
  end if;
  perform public._order_event(v_charge.order_id, 'charge_refunded', null, null, coalesce(p_note, 'Estorno registrado.'), '{}', false);
  return v_charge;
end $$;

-- ---------------------------------------------------------------------------
-- Notificações do portal, configurações e perfis
-- ---------------------------------------------------------------------------
create or replace function public.mark_notifications_read(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_customer uuid := public.approved_customer_id();
  v_count integer;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Conta não aprovada.');
  end if;
  update public.notifications set read_at = now()
   where customer_id = v_customer and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.update_setting(p_key text, p_value jsonb) returns public.settings
language plpgsql security definer set search_path = public as $$
declare
  v_row public.settings;
begin
  perform public._require_admin();
  if p_key = 'freight.subsidy_pct' and ((p_value #>> '{}')::numeric not between 0 and 100) then
    perform public.raise_app_error('VALIDATION', 'Percentual de subsídio inválido.');
  end if;
  if p_key in ('payment.window_hours', 'payment.reminder_after_hours', 'coverage.limit_cents')
     and (p_value #>> '{}')::numeric <= 0 then
    perform public.raise_app_error('VALIDATION', 'Valor precisa ser positivo.');
  end if;
  update public.settings set value = p_value, updated_at = now(), updated_by = public.jwt_uid()
   where key = p_key returning * into v_row;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Configuração inexistente.');
  end if;
  return v_row;
end $$;

create or replace function public.admin_set_profile(p_user uuid, p_role public.user_role, p_active boolean) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare
  v_row public.profiles;
begin
  perform public._require_admin();
  if p_user = public.jwt_uid() and (p_role <> 'admin' or not p_active) then
    perform public.raise_app_error('VALIDATION', 'Você não pode remover o próprio acesso de administrador.');
  end if;
  update public.profiles set role = p_role, active = p_active where id = p_user returning * into v_row;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Usuário não encontrado.');
  end if;
  return v_row;
end $$;

-- ---------------------------------------------------------------------------
-- Indicadores e relatórios
-- ---------------------------------------------------------------------------
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_staff();
  return jsonb_build_object(
    'customers_total', (select count(*) from public.customers where user_id is not null and status = 'approved'),
    'customers_pending', (select count(*) from public.customers where status in ('pending_approval', 'correction_requested')),
    'customers_imported_unlinked', (select count(*) from public.customers where status = 'imported'),
    'orders_by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from public.orders group by status) s),
    'charges_pending_count', (select count(*) from public.orders where status = 'awaiting_payment'),
    'charges_pending_cents', (select coalesce(sum(q.customer_share_cents), 0) from public.orders o join public.quotes q on q.order_id = o.id and q.status = 'published' where o.status = 'awaiting_payment'),
    'payments_confirmed_count', (select count(*) from public.charges where status = 'paid'),
    'payments_confirmed_cents', (select coalesce(sum(amount_cents), 0) from public.charges where status = 'paid'),
    'subsidy_cents', (select coalesce(sum(q.company_share_cents), 0) from public.charges c join public.quotes q on q.id = c.quote_id where c.status = 'paid'),
    'prep_overdue', (select count(*) from public.orders where status in ('requested','picking','awaiting_quote') and prep_due_at < now()),
    'post_overdue', (select count(*) from public.orders where status in ('paid','label_issued') and post_due_at < now()),
    'address_requests_pending', (select count(*) from public.address_change_requests where status = 'pending'),
    'cancellations_pending', (select count(*) from public.cancellation_requests where status = 'pending'),
    'payment_reviews_open', (select count(*) from public.payment_reviews where status = 'open'),
    'emails_failed', (select count(*) from public.email_outbox where status = 'failed')
  );
end $$;

create or replace function public.finance_report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_start timestamptz := (p_from::timestamp at time zone 'America/Sao_Paulo');
  v_end timestamptz := ((p_to + 1)::timestamp at time zone 'America/Sao_Paulo');
begin
  perform public._require_admin();
  return jsonb_build_object(
    'freight_total_cents', (select coalesce(sum(q.total_cents), 0) from public.quotes q where q.status = 'published' and q.published_at >= v_start and q.published_at < v_end),
    'customer_due_cents', (select coalesce(sum(q.customer_share_cents), 0) from public.quotes q where q.status = 'published' and q.published_at >= v_start and q.published_at < v_end),
    'subsidy_quoted_cents', (select coalesce(sum(q.company_share_cents), 0) from public.quotes q where q.status = 'published' and q.published_at >= v_start and q.published_at < v_end),
    'paid_count', (select count(*) from public.charges c where c.status = 'paid' and c.paid_at >= v_start and c.paid_at < v_end),
    'paid_cents', (select coalesce(sum(c.amount_cents), 0) from public.charges c where c.status = 'paid' and c.paid_at >= v_start and c.paid_at < v_end),
    'card_fees_cents', (select coalesce(sum(c.fee_cents), 0) from public.charges c where c.status = 'paid' and c.paid_at >= v_start and c.paid_at < v_end),
    'subsidy_paid_cents', (select coalesce(sum(q.company_share_cents), 0) from public.charges c join public.quotes q on q.id = c.quote_id where c.status = 'paid' and c.paid_at >= v_start and c.paid_at < v_end),
    'pending_cents', (select coalesce(sum(q.customer_share_cents), 0) from public.orders o join public.quotes q on q.order_id = o.id and q.status = 'published' where o.status in ('awaiting_payment', 'payment_review')),
    'pending_count', (select count(*) from public.orders o where o.status in ('awaiting_payment', 'payment_review')),
    'refund_pending_cents', (select coalesce(sum(coalesce(c.paid_amount_cents, c.amount_cents)), 0) from public.charges c where c.status = 'refund_pending'),
    'label_cost_cents', (select coalesce(sum(l.cost_cents), 0) from public.shipping_labels l where l.issued_at >= v_start and l.issued_at < v_end),
    'by_day', (
      select coalesce(jsonb_agg(d order by d ->> 'day'), '[]'::jsonb) from (
        select jsonb_build_object(
          'day', to_char(c.paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD'),
          'count', count(*),
          'paid_cents', sum(c.amount_cents),
          'fees_cents', sum(c.fee_cents),
          'freight_cents', sum(q.total_cents),
          'subsidy_cents', sum(q.company_share_cents)
        ) as d
        from public.charges c join public.quotes q on q.id = c.quote_id
        where c.status = 'paid' and c.paid_at >= v_start and c.paid_at < v_end
        group by to_char(c.paid_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD')
      ) x
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- Privilégios: nada é executável por padrão; concedemos só o que cada papel chama.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.jwt_uid(), public.is_system(), public.current_app_role(), public.is_admin(), public.is_staff(),
  public.current_customer_id(), public.approved_customer_id(), public.actor_label(), public.setting(text),
  public.setting_int(text), public.setting_text(text), public.touch_updated_at(), public.audit_row()
  to anon, authenticated;

grant execute on function
  public.approve_customer(uuid, uuid), public.link_imported_customer(uuid, uuid), public.review_customer(uuid, text, text),
  public.request_address_change(jsonb, text), public.decide_address_change(uuid, boolean, text),
  public.request_shipment(uuid[], boolean, boolean, text),
  public.transition_order(uuid, public.order_status, text),
  public.register_box(uuid, integer, numeric, numeric, numeric, text, text),
  public.publish_quote(uuid, integer, text), public.reopen_quote(uuid, text),
  public.register_label(uuid, text, text, integer), public.register_posting(uuid, text, text, text),
  public.update_tracking(uuid, text, text, text), public.mark_delivered(uuid, text), public.set_operational_notes(uuid, text),
  public.request_cancellation(uuid, text), public.admin_cancel_order(uuid, text, boolean),
  public.decide_cancellation(uuid, boolean, boolean, text), public.admin_release_reservation(uuid, text),
  public.admin_save_stock_item(uuid, jsonb, text),
  public.resolve_payment_review(uuid, boolean, text, boolean), public.mark_charge_refunded(uuid, text),
  public.mark_notifications_read(uuid[]), public.update_setting(text, jsonb), public.admin_set_profile(uuid, public.user_role, boolean),
  public.admin_overview(), public.finance_report(date, date)
  to authenticated;
-- get_or_create_charge, set_charge_link, apply_verified_payment, open_payment_review,
-- cancel_unpaid_order e enqueue_payment_reminders ficam restritas ao backend (conexão direta).
