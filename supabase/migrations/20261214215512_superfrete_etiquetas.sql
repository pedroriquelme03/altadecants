-- Etiqueta automática pela SuperFrete: a API cria a etiqueta no carrinho da SuperFrete,
-- paga com o saldo da carteira e registra a etiqueta no pedido (register_label).
-- Esta tabela guarda o vínculo com o pedido da SuperFrete; só a API escreve nela.

insert into public.settings (key, value, is_public, description) values
  ('company.sender_street', '""', false, 'Remetente: logradouro (etiqueta SuperFrete)'),
  ('company.sender_number', '""', false, 'Remetente: número'),
  ('company.sender_complement', '""', false, 'Remetente: complemento'),
  ('company.sender_district', '""', false, 'Remetente: bairro'),
  ('company.sender_city', '""', false, 'Remetente: cidade'),
  ('company.sender_state', '""', false, 'Remetente: UF')
on conflict (key) do nothing;

create table public.superfrete_labels (
  order_id uuid primary key references public.orders (id) on delete cascade,
  superfrete_id text not null,
  service_id integer not null,
  status text not null default 'pending' check (status in ('pending', 'released', 'generated', 'posted', 'delivered', 'canceled')),
  price_cents integer not null default 0 check (price_cents >= 0),
  tracking text,
  print_url text,
  last_error text,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.superfrete_labels enable row level security;
create policy superfrete_labels_staff_read on public.superfrete_labels for select using (public.is_staff());
revoke all on public.superfrete_labels from anon;
revoke insert, update, delete, truncate, references, trigger on public.superfrete_labels from authenticated;
grant select on public.superfrete_labels to authenticated;
create trigger superfrete_labels_audit after insert or update or delete on public.superfrete_labels
  for each row execute function public.audit_row();
