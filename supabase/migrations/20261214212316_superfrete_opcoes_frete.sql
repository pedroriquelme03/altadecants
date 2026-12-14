-- Cotação pela SuperFrete: a equipe registra a caixa, a API consulta a SuperFrete e a equipe
-- envia as opções (PAC, SEDEX, Mini Envios…). O cliente escolhe uma no portal; a escolha cria a
-- cotação publicada e já aprova o frete, liberando o pagamento. A cotação manual (publish_quote)
-- continua disponível como alternativa.

insert into public.settings (key, value, is_public, description) values
  ('company.origin_cep', '""', false, 'CEP de origem das remessas (usado na cotação da SuperFrete)')
on conflict (key) do nothing;

create table public.freight_options (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  service_id integer not null,
  service_name text not null,
  company_name text,
  total_cents integer not null check (total_cents > 0),
  subsidy_pct numeric(5,2) not null check (subsidy_pct between 0 and 100),
  company_share_cents integer not null check (company_share_cents >= 0),
  customer_share_cents integer not null check (customer_share_cents >= 0),
  delivery_min_days integer,
  delivery_max_days integer,
  status text not null default 'offered' check (status in ('offered', 'chosen', 'discarded')),
  quote_id uuid references public.quotes (id),
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  constraint freight_option_split_sums check (company_share_cents + customer_share_cents = total_cents)
);
create index freight_options_order_idx on public.freight_options (order_id, status);

alter table public.freight_options enable row level security;
create policy freight_options_read on public.freight_options for select
  using (public.is_staff() or exists (select 1 from public.orders o where o.id = order_id and o.customer_id = public.approved_customer_id()));
revoke all on public.freight_options from anon;
revoke insert, update, delete, truncate, references, trigger on public.freight_options from authenticated;
grant select on public.freight_options to authenticated;
create trigger freight_options_audit after insert or update or delete on public.freight_options
  for each row execute function public.audit_row();

-- Equipe: envia as opções cotadas para o cliente escolher.
-- p_options: [{ "service_id": 1, "service_name": "PAC", "company_name": "Correios",
--               "total_cents": 2179, "delivery_min_days": 6, "delivery_max_days": 6 }, …]
create or replace function public.publish_freight_options(p_order uuid, p_options jsonb) returns setof public.freight_options
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
  v_customer public.customers;
  v_box public.boxes;
  v_pct numeric := (public.setting('freight.subsidy_pct') #>> '{}')::numeric;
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
    jsonb_build_object('options', v_count, 'weight_grams', v_box.weight_grams), true);

  return query select * from public.freight_options where order_id = p_order and status = 'offered' order by total_cents;
end $$;

-- Cliente: escolhe uma das opções. Cria a cotação publicada e aprova o frete (libera o pagamento).
create or replace function public.choose_freight_option(p_option uuid) returns public.orders
language plpgsql security definer set search_path = public as $$
declare
  v_opt public.freight_options;
  v_order public.orders;
  v_customer uuid := public.approved_customer_id();
  v_quote public.quotes;
  v_label text;
begin
  if v_customer is null then
    perform public.raise_app_error('FORBIDDEN', 'Sua conta precisa estar aprovada.');
  end if;
  select * into v_opt from public.freight_options where id = p_option for update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Opção de frete não encontrada.');
  end if;
  select * into v_order from public.orders where id = v_opt.order_id and customer_id = v_customer for no key update;
  if not found then
    perform public.raise_app_error('NOT_FOUND', 'Pedido não encontrado.');
  end if;
  if v_order.freight_approved_at is not null then
    return v_order;
  end if;
  if v_order.status <> 'awaiting_quote' or v_opt.status <> 'offered' then
    perform public.raise_app_error('INVALID_STATE', 'Esta opção de frete não está mais disponível.');
  end if;

  v_label := concat_ws(' ', nullif(v_opt.company_name, ''), v_opt.service_name);
  update public.quotes set status = 'superseded' where order_id = v_order.id and status = 'published';
  insert into public.quotes (order_id, carrier_service, total_cents, subsidy_pct, company_share_cents, customer_share_cents, quoted_by, due_at)
  values (v_order.id, v_label, v_opt.total_cents, v_opt.subsidy_pct, v_opt.company_share_cents, v_opt.customer_share_cents, v_opt.created_by, now() + interval '30 days')
  returning * into v_quote;

  update public.freight_options set status = 'discarded' where order_id = v_order.id and status = 'offered' and id <> v_opt.id;
  update public.freight_options set status = 'chosen', quote_id = v_quote.id where id = v_opt.id;

  perform public._order_event(v_order.id, 'quote_published', null, null, format('Cliente escolheu o frete %s.', v_label),
    jsonb_build_object('total_cents', v_opt.total_cents, 'customer_share_cents', v_opt.customer_share_cents, 'service_id', v_opt.service_id), true);

  return public.approve_freight(v_order.id);
end $$;

revoke execute on function public.publish_freight_options(uuid, jsonb), public.choose_freight_option(uuid) from public, anon;
grant execute on function public.publish_freight_options(uuid, jsonb), public.choose_freight_option(uuid) to authenticated;
