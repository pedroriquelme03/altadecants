-- Alta Decants — esquema principal
-- Valores monetários em centavos (integer). Datas em timestamptz.

create extension if not exists unaccent with schema public;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('admin', 'operator', 'customer');
create type public.customer_status as enum (
  'imported',            -- criado por importação, sem conta de acesso
  'pending_email',       -- cadastrou-se, ainda não confirmou o e-mail
  'pending_approval',    -- e-mail confirmado, aguardando administração
  'correction_requested',
  'approved',
  'rejected',
  'blocked',
  'merged'               -- registro importado já vinculado a uma conta
);
create type public.customer_source as enum ('signup', 'import', 'admin');
create type public.request_status as enum ('pending', 'approved', 'rejected');
create type public.catalog_status as enum ('draft', 'published', 'hidden');
create type public.catalog_availability as enum ('available', 'on_request', 'unavailable');
create type public.stock_payment_status as enum ('paid', 'pending', 'cancelled');
create type public.stock_production_status as enum (
  'to_decant', 'to_label', 'stock', 'shipped', 'delivered', 'unavailable'
);
create type public.stock_movement_type as enum (
  'import_created', 'import_updated', 'admin_created', 'admin_updated',
  'reserved', 'released', 'retained', 'shipped', 'delivered', 'merged'
);
create type public.reservation_status as enum ('active', 'released', 'consumed');
create type public.order_status as enum (
  'requested', 'picking', 'awaiting_quote', 'awaiting_payment', 'payment_review',
  'paid', 'label_issued', 'posted', 'delivered', 'cancelled'
);
create type public.quote_status as enum ('published', 'superseded');
create type public.charge_status as enum (
  'pending', 'paid', 'expired', 'cancelled', 'review', 'refund_pending', 'refunded'
);
create type public.payment_review_reason as enum (
  'late', 'divergent', 'duplicate', 'processing', 'check_failed', 'refund_notice'
);
create type public.payment_review_status as enum ('open', 'approved', 'rejected');
create type public.email_status as enum ('pending', 'sending', 'sent', 'failed', 'skipped');
create type public.import_kind as enum ('customers', 'sales');
create type public.import_status as enum ('uploaded', 'validated', 'committed', 'failed', 'discarded');
create type public.import_row_result as enum ('created', 'updated', 'ignored', 'protected', 'error');

-- ---------------------------------------------------------------------------
-- Usuários e clientes
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.user_role not null default 'customer',
  full_name text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users (id) on delete set null,
  full_name text not null check (length(trim(full_name)) >= 2),
  normalized_name text not null,
  email text,
  phone text,
  cpf_masked text,
  status public.customer_status not null,
  source public.customer_source not null,
  merged_into_id uuid references public.customers (id),
  email_verified_at timestamptz,
  review_note text,
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  blocked_reason text,
  terms_version text,
  terms_accepted_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint merged_has_target check ((status = 'merged') = (merged_into_id is not null))
);
create index customers_status_idx on public.customers (status);
create index customers_normalized_name_idx on public.customers (normalized_name);
create index customers_email_idx on public.customers (lower(email));
create unique index customers_account_email_uq on public.customers (lower(email)) where user_id is not null;

-- Dados protegidos do CPF: tabela sem nenhuma política RLS, acessível só pelo backend.
create table public.customer_secrets (
  customer_id uuid primary key references public.customers (id) on delete cascade,
  cpf_hash text not null,
  cpf_encrypted text not null,
  has_account boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);
-- Um CPF só pode ter uma conta, e um único registro importado ativo.
create unique index customer_secrets_account_uq on public.customer_secrets (cpf_hash) where has_account and active;
create unique index customer_secrets_import_uq on public.customer_secrets (cpf_hash) where not has_account and active;

create table public.customer_addresses (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  recipient_name text not null,
  cep text not null check (cep ~ '^\d{8}$'),
  street text not null,
  number text not null,
  complement text,
  neighborhood text not null,
  city text not null,
  state text not null check (state ~ '^[A-Z]{2}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  replaced_at timestamptz
);
create unique index customer_addresses_active_uq on public.customer_addresses (customer_id) where is_active;

create table public.address_change_requests (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  new_address jsonb not null,
  reason text,
  status public.request_status not null default 'pending',
  requested_by uuid references auth.users (id),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create unique index address_change_one_pending_uq on public.address_change_requests (customer_id) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Catálogo institucional (independente do estoque individual)
-- ---------------------------------------------------------------------------
create table public.brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  created_at timestamptz not null default now()
);
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  created_at timestamptz not null default now()
);
create table public.olfactory_families (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  created_at timestamptz not null default now()
);
create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  brand_id uuid references public.brands (id) on delete set null,
  category_id uuid references public.categories (id) on delete set null,
  family_id uuid references public.olfactory_families (id) on delete set null,
  short_description text,
  description text,
  notes_top text[] not null default '{}',
  notes_heart text[] not null default '{}',
  notes_base text[] not null default '{}',
  concentration text,
  additional_info text,
  status public.catalog_status not null default 'draft',
  availability public.catalog_availability not null default 'available',
  is_featured boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index products_public_idx on public.products (status, is_featured, sort_order);
create index products_brand_idx on public.products (brand_id);
create index products_family_idx on public.products (family_id);
create table public.product_images (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  url text not null,
  alt text,
  sort_order integer not null default 0
);
create index product_images_product_idx on public.product_images (product_id, sort_order);
create table public.product_volumes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  volume_ml numeric(6,1) not null check (volume_ml > 0),
  price_cents integer check (price_cents is null or price_cents >= 0),
  available boolean not null default true,
  unique (product_id, volume_ml)
);

-- ---------------------------------------------------------------------------
-- Importações
-- ---------------------------------------------------------------------------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  kind public.import_kind,
  file_name text not null,
  file_hash text not null,
  sheet_name text,
  sheets jsonb not null default '[]',   -- abas, cabeçalhos e amostra (com CPF mascarado)
  raw_rows jsonb,                        -- removido após confirmação (minimização de dados)
  mapping jsonb,
  value_maps jsonb,
  options jsonb not null default '{}',
  status public.import_status not null default 'uploaded',
  total_rows integer not null default 0,
  created_count integer not null default 0,
  updated_count integer not null default 0,
  ignored_count integer not null default 0,
  protected_count integer not null default 0,
  error_count integer not null default 0,
  created_by uuid references auth.users (id),
  committed_at timestamptz,
  created_at timestamptz not null default now()
);
create index import_batches_created_idx on public.import_batches (created_at desc);
alter table public.customers
  add constraint customers_import_batch_fk foreign key (import_batch_id) references public.import_batches (id) on delete set null;

create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.import_batches (id) on delete cascade,
  sheet_row integer not null,
  result public.import_row_result not null,
  messages text[] not null default '{}',
  summary jsonb not null default '{}',   -- nunca contém CPF completo
  target_id uuid,
  created_at timestamptz not null default now()
);
create index import_rows_batch_idx on public.import_rows (batch_id, sheet_row);

-- ---------------------------------------------------------------------------
-- Estoque individual
-- ---------------------------------------------------------------------------
create table public.stock_items (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id),
  product_id uuid references public.products (id) on delete set null,
  product_name text not null,
  brand_name text,
  volume_ml numeric(6,1),
  quantity integer not null default 1 check (quantity > 0),
  price_per_ml_cents integer check (price_per_ml_cents is null or price_per_ml_cents >= 0),
  amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),
  payment_status public.stock_payment_status not null,
  production_status public.stock_production_status not null,
  sale_date date,
  external_ref text,
  dedupe_key text unique,
  import_batch_id uuid references public.import_batches (id) on delete set null,
  -- Depois de qualquer movimentação feita no sistema, reimportações não podem alterar o registro.
  system_managed boolean not null default false,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index stock_items_customer_idx on public.stock_items (customer_id, production_status, payment_status);

-- ---------------------------------------------------------------------------
-- Pedidos de envio
-- ---------------------------------------------------------------------------
create sequence public.order_number_seq start 1001;

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  number text not null unique default ('AD-' || nextval('public.order_number_seq')),
  customer_id uuid not null references public.customers (id),
  status public.order_status not null default 'requested',
  address_snapshot jsonb not null,
  address_hold boolean not null default false,
  items_total_cents integer not null check (items_total_cents >= 0),
  coverage_limit_cents integer not null,
  coverage_exceeded boolean not null default false,
  coverage_accepted_at timestamptz,
  coverage_text text,
  coverage_text_version text,
  idempotency_key text not null,
  requested_at timestamptz not null default now(),
  payment_published_at timestamptz,
  payment_due_at timestamptz,
  reminder_sent_at timestamptz,
  paid_at timestamptz,
  label_issued_at timestamptz,
  posted_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  prep_due_at timestamptz,
  post_due_at timestamptz,
  operational_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, idempotency_key),
  constraint coverage_consent check (not coverage_exceeded or coverage_accepted_at is not null)
);
create index orders_status_idx on public.orders (status, requested_at);
create index orders_customer_idx on public.orders (customer_id, requested_at desc);
create index orders_due_idx on public.orders (payment_due_at) where status = 'awaiting_payment';

create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  stock_item_id uuid not null references public.stock_items (id),
  product_name text not null,
  brand_name text,
  volume_ml numeric(6,1),
  quantity integer not null,
  amount_paid_cents integer not null,
  unique (order_id, stock_item_id)
);
create index order_items_stock_idx on public.order_items (stock_item_id);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  stock_item_id uuid not null references public.stock_items (id),
  order_id uuid not null references public.orders (id),
  status public.reservation_status not null default 'active',
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references auth.users (id),
  close_reason text
);
-- Garantia final: uma unidade nunca fica em duas reservas ativas.
create unique index reservations_one_active_uq on public.reservations (stock_item_id) where status = 'active';
create index reservations_order_idx on public.reservations (order_id);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  stock_item_id uuid not null references public.stock_items (id),
  type public.stock_movement_type not null,
  before_state jsonb,
  after_state jsonb,
  order_id uuid references public.orders (id),
  import_batch_id uuid references public.import_batches (id) on delete set null,
  actor_id uuid references auth.users (id),
  actor_role text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index stock_movements_item_idx on public.stock_movements (stock_item_id, created_at desc);

create table public.order_status_transitions (
  from_status public.order_status not null,
  to_status public.order_status not null,
  allow_admin boolean not null default false,
  allow_operator boolean not null default false,
  allow_system boolean not null default false,
  primary key (from_status, to_status)
);
insert into public.order_status_transitions (from_status, to_status, allow_admin, allow_operator, allow_system) values
  ('requested',        'picking',          true,  true,  false),
  ('requested',        'cancelled',        true,  false, false),
  ('picking',          'requested',        true,  false, false),
  ('picking',          'awaiting_quote',   true,  true,  false),
  ('picking',          'cancelled',        true,  false, false),
  ('awaiting_quote',   'picking',          true,  true,  false),
  ('awaiting_quote',   'awaiting_payment', true,  true,  false),
  ('awaiting_quote',   'cancelled',        true,  false, false),
  ('awaiting_payment', 'awaiting_quote',   true,  false, false),
  ('awaiting_payment', 'paid',             false, false, true),
  ('awaiting_payment', 'payment_review',   true,  false, true),
  ('awaiting_payment', 'cancelled',        true,  false, true),
  ('payment_review',   'paid',             true,  false, false),
  ('payment_review',   'cancelled',        true,  false, false),
  ('paid',             'label_issued',     true,  true,  false),
  ('paid',             'cancelled',        true,  false, false),
  ('label_issued',     'paid',             true,  false, false),
  ('label_issued',     'posted',           true,  true,  false),
  ('label_issued',     'cancelled',        true,  false, false),
  ('posted',           'delivered',        true,  true,  false),
  ('posted',           'cancelled',        true,  false, false),
  ('cancelled',        'paid',             true,  false, false);

create table public.order_events (
  id bigint generated always as identity primary key,
  order_id uuid not null references public.orders (id) on delete cascade,
  event_type text not null,
  from_status public.order_status,
  to_status public.order_status,
  note text,
  metadata jsonb not null default '{}',
  customer_visible boolean not null default true,
  actor_id uuid references auth.users (id),
  actor_role text not null,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, created_at);

create table public.cancellation_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  reason text not null,
  status public.request_status not null default 'pending',
  requested_by uuid references auth.users (id),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create unique index cancellation_one_pending_uq on public.cancellation_requests (order_id) where status = 'pending';

create table public.boxes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id) on delete cascade,
  package_type text,
  weight_grams integer not null check (weight_grams > 0),
  length_cm numeric(5,1) not null check (length_cm > 0),
  width_cm numeric(5,1) not null check (width_cm > 0),
  height_cm numeric(5,1) not null check (height_cm > 0),
  notes text,
  packed_by uuid references auth.users (id),
  packed_at timestamptz not null default now()
);

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete cascade,
  carrier_service text not null,
  total_cents integer not null check (total_cents > 0),
  subsidy_pct numeric(5,2) not null check (subsidy_pct between 0 and 100),
  company_share_cents integer not null check (company_share_cents >= 0),
  customer_share_cents integer not null check (customer_share_cents >= 0),
  status public.quote_status not null default 'published',
  quoted_by uuid references auth.users (id),
  published_at timestamptz not null default now(),
  due_at timestamptz not null,
  constraint quote_split_sums check (company_share_cents + customer_share_cents = total_cents)
);
create unique index quotes_one_published_uq on public.quotes (order_id) where status = 'published';

create table public.charges (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  quote_id uuid not null references public.quotes (id),
  provider text not null,
  public_ref text not null unique,     -- order_nsu enviado ao provedor
  amount_cents integer not null check (amount_cents > 0),
  status public.charge_status not null default 'pending',
  checkout_url text,
  provider_slug text,
  transaction_nsu text,
  capture_method text,
  installments integer,
  paid_amount_cents integer,
  fee_cents integer not null default 0,
  receipt_url text,
  expires_at timestamptz not null,
  paid_at timestamptz,
  refunded_at timestamptz,
  provider_response jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Evita cobranças duplicadas e dupla baixa por pedido.
create unique index charges_one_pending_uq on public.charges (order_id) where status = 'pending';
create unique index charges_one_paid_uq on public.charges (order_id) where status = 'paid';
create unique index charges_transaction_uq on public.charges (transaction_nsu) where transaction_nsu is not null;
create index charges_order_idx on public.charges (order_id);

create table public.payment_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_key text not null unique,      -- idempotência dos webhooks
  source text not null,                -- webhook | redirect | reconcile
  charge_id uuid references public.charges (id),
  order_id uuid references public.orders (id),
  payload jsonb not null default '{}',
  verified boolean,
  verification jsonb,
  outcome text,
  attempts integer not null default 1,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index payment_events_charge_idx on public.payment_events (charge_id);

create table public.payment_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  charge_id uuid references public.charges (id),
  reason public.payment_review_reason not null,
  status public.payment_review_status not null default 'open',
  note text,
  resolution_note text,
  refund_required boolean not null default false,
  resolved_by uuid references auth.users (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index payment_reviews_open_uq
  on public.payment_reviews (order_id, coalesce(charge_id, '00000000-0000-0000-0000-000000000000'::uuid), reason)
  where status = 'open';

create table public.shipping_labels (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id) on delete cascade,
  provider text not null default 'superfrete',
  label_ref text not null,
  label_url text,
  cost_cents integer check (cost_cents is null or cost_cents >= 0),
  issued_by uuid references auth.users (id),
  issued_at timestamptz not null default now()
);

create table public.trackings (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id) on delete cascade,
  carrier text not null default 'Correios',
  code text not null,
  tracking_url text,
  last_status text,
  last_status_at timestamptz,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Notificações, auditoria e configurações
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  order_id uuid references public.orders (id) on delete set null,
  kind text not null,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_customer_idx on public.notifications (customer_id, created_at desc);

create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  template text not null,
  to_email text not null,
  subject text,
  payload jsonb not null default '{}',
  dedupe_key text unique,
  customer_id uuid references public.customers (id) on delete set null,
  order_id uuid references public.orders (id) on delete set null,
  status public.email_status not null default 'pending',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index email_outbox_queue_idx on public.email_outbox (status, next_attempt_at);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid,
  actor_role text not null,
  action text not null,
  entity text not null,
  entity_id text,
  before_data jsonb,
  after_data jsonb,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index audit_logs_entity_idx on public.audit_logs (entity, entity_id, created_at desc);
create index audit_logs_created_idx on public.audit_logs (created_at desc);

create table public.settings (
  key text primary key,
  value jsonb not null,
  is_public boolean not null default false,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

insert into public.settings (key, value, is_public, description) values
  ('freight.subsidy_pct', '30', true, 'Percentual do frete custeado pela Alta Decants'),
  ('payment.window_hours', '48', true, 'Prazo em horas corridas para pagar o frete após a publicação da cotação'),
  ('payment.reminder_after_hours', '24', false, 'Horas após a publicação para enviar o lembrete'),
  ('payment.grace_minutes', '15', false, 'Tolerância após o vencimento para aguardar confirmações em trânsito'),
  ('payment.assured_installments', 'null', false, 'Parcelas com taxa absorvida pela empresa (null = usa a configuração da conta InfinitePay; 0 = repassa todas)'),
  ('payment.card_fee_notice', '"O pagamento por Pix não tem acréscimo. No cartão de crédito, eventuais taxas de parcelamento são informadas na tela de pagamento antes da confirmação."', true, 'Aviso exibido antes do pagamento'),
  ('coverage.limit_cents', '100000', true, 'Limite de cobertura por caixa, em centavos'),
  ('coverage.text', '"A cobertura oferecida pela Alta Decants é limitada a R$ 1.000,00 por caixa, sujeita às condições do serviço. O valor dos produtos selecionados ultrapassa esse limite. Se preferir, você pode dividir os produtos em mais de uma remessa. Este aviso não elimina direitos legais do consumidor."', true, 'Texto do aceite de cobertura — pendente de revisão jurídica'),
  ('coverage.text_version', '"2026-10-31"', true, 'Versão do texto de cobertura registrada no aceite'),
  ('sla.prep_business_days', '2', false, 'Meta em dias úteis entre solicitação e publicação do frete'),
  ('sla.post_business_days', '1', false, 'Meta em dias úteis entre pagamento e postagem'),
  ('sla.holidays', '[]', false, 'Feriados (AAAA-MM-DD) desconsiderados nos prazos operacionais'),
  ('company.name', '"Alta Decants"', true, 'Nome da empresa'),
  ('company.legal_name', '""', true, 'Razão social'),
  ('company.document', '""', true, 'CNPJ'),
  ('company.city', '"Foz do Iguaçu – PR"', true, 'Cidade de origem'),
  ('company.email', '""', true, 'E-mail de contato'),
  ('company.whatsapp', '""', true, 'WhatsApp comercial, somente dígitos com DDI'),
  ('company.whatsapp_shipping', '""', true, 'WhatsApp do Setor de Envios, somente dígitos com DDI'),
  ('company.instagram', '"https://www.instagram.com/altadecants"', true, 'Instagram'),
  ('legal.terms_version', '"2026-10-31"', true, 'Versão dos termos e da política de privacidade');
