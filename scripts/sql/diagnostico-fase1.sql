-- =============================================================================
-- Diagnóstico da Fase 1 — SOMENTE LEITURA
-- Rode no Supabase: SQL Editor → cole UMA consulta por vez → Run.
-- Nenhuma consulta altera dados (só SELECT). Cada uma devolve uma tabela.
-- Me envie o resultado de cada uma (pode ser print ou "Copy as CSV").
-- =============================================================================


-- -----------------------------------------------------------------------------
-- CONSULTA 1 — Estrutura: migrations aplicadas e o que existe no banco
-- -----------------------------------------------------------------------------
select 'migration' as item, version || ' ' || coalesce(name, '') as valor
from supabase_migrations.schema_migrations
union all
select 'coluna orders', column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'orders'
  and column_name in ('items_presented_at', 'items_confirmed_at', 'rules_accepted_at', 'shipping_data_confirmed_at', 'freight_approved_at')
union all
select 'coluna stock_items', column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'stock_items'
  and column_name in ('apc', 'perfume_type', 'shipping_cost_cents', 'cost_per_ml_cents', 'charged_on')
union all
select 'tabela', coalesce(to_regclass('public.sheet_records')::text, 'sheet_records NÃO existe')
union all
select 'função', proname
from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('present_shipment', 'confirm_shipment_items', 'accept_shipment_rules', 'confirm_shipping_data', 'approve_freight')
order by 1, 2;


-- -----------------------------------------------------------------------------
-- CONSULTA 2 — Volumes: clientes, equipe, estoque e pedidos
-- -----------------------------------------------------------------------------
select 'cliente: ' || status || ' / ' || source as grupo, count(*)::int as qtd, count(user_id)::int as com_conta
from public.customers group by status, source
union all
select 'perfil: ' || role || case when active then '' else ' (inativo)' end, count(*)::int, null
from public.profiles group by role, active
union all
select 'pedido: ' || status, count(*)::int, null
from public.orders group by status
order by 1;


-- -----------------------------------------------------------------------------
-- CONSULTA 3 — Bug "continuar para o envio", hipótese H1:
-- situação dos itens de estoque (só "Pago + Estoque" sem reserva pode ser enviado)
-- -----------------------------------------------------------------------------
select payment_status::text as pagamento, production_status::text as producao,
       count(*)::int as itens,
       count(*) filter (where selectable)::int as selecionaveis,
       count(distinct customer_id)::int as clientes
from public.v_stock_items
group by 1, 2
order by itens desc;


-- -----------------------------------------------------------------------------
-- CONSULTA 4 — H1: clientes aprovados que têm estoque mas nenhum item selecionável
-- (para eles a barra "Solicitar envio" nunca aparece)
-- -----------------------------------------------------------------------------
select count(*) filter (where nenhum_selecionavel)::int as aprovados_sem_item_selecionavel,
       count(*)::int as aprovados_com_estoque
from (
  select s.customer_id, not bool_or(s.selectable) as nenhum_selecionavel
  from public.v_stock_items s
  join public.customers c on c.id = s.customer_id and c.status = 'approved'
  group by s.customer_id
) x;


-- -----------------------------------------------------------------------------
-- CONSULTA 5 — H2/H3: pedidos em andamento e em que etapa do fluxo estão
-- (funciona mesmo se as colunas do fluxo de etapas não existirem)
-- "travado_h3" = avançou além de "Solicitação recebida" sem a equipe "mostrar os itens"
-- -----------------------------------------------------------------------------
select o.number as pedido,
       o.status::text as status,
       o.requested_at::date as solicitado_em,
       o.items_total_cents / 100.0 as valor_itens,
       (o.address_snapshot ->> 'recipient_name') is not null as tem_destinatario,
       to_jsonb(o) ->> 'items_presented_at' as itens_mostrados,
       to_jsonb(o) ->> 'items_confirmed_at' as itens_confirmados,
       to_jsonb(o) ->> 'rules_accepted_at' as regras_aceitas,
       to_jsonb(o) ->> 'shipping_data_confirmed_at' as dados_enviados,
       (o.status not in ('requested', 'cancelled', 'delivered')
         and to_jsonb(o) ->> 'items_presented_at' is null
         and to_jsonb(o) ->> 'shipping_data_confirmed_at' is null) as travado_h3
from public.orders o
where o.status not in ('cancelled', 'delivered')
order by o.requested_at;


-- -----------------------------------------------------------------------------
-- CONSULTA 6 — Imagem do perfume e APC: quantos itens têm vínculo ao catálogo
-- -----------------------------------------------------------------------------
select count(*)::int as itens,
       count(*) filter (where s.product_id is not null)::int as com_produto_do_catalogo,
       count(*) filter (where (to_jsonb(s) ->> 'apc')::boolean)::int as marcados_apc,
       (select count(*)::int from public.products where status = 'published') as produtos_publicados,
       (select count(distinct product_id)::int from public.product_images) as produtos_com_imagem
from public.stock_items s;


-- -----------------------------------------------------------------------------
-- CONSULTA 7 — Livros de controle (Frete e Programação Nicho serão ocultados)
-- Desativada: neste banco a tabela sheet_records não existe (migration 20261111120000 não aplicada).
-- Para usar, apague os "-- " das 4 linhas abaixo.
-- -----------------------------------------------------------------------------
-- select book as livro, count(*)::int as registros, min(created_at)::date as primeiro, max(created_at)::date as ultimo
-- from public.sheet_records
-- group by book
-- order by book;


-- -----------------------------------------------------------------------------
-- CONSULTA 8 — Candidatos a registros de teste (NADA será apagado agora)
-- Revise a lista: marque o que é teste de verdade e o que é cliente real.
-- -----------------------------------------------------------------------------
select 'conta (e-mail)' as tipo, u.email as identificacao, coalesce(p.role::text, '') as detalhe, u.created_at::date as criado_em
from auth.users u
left join public.profiles p on p.id = u.id
where u.email ~* '(\.test$|example\.(com|org|net)|teste|^test|demo|mailinator|yopmail|tempmail)'
union all
select 'cliente (nome)', full_name, status::text || ' / ' || source::text, created_at::date
from public.customers
where public.normalize_name(full_name) ~ '(teste|\mtest\M|demo|fulano|ciclano|beltrano|exemplo|asdf|qwer)'
union all
select 'pedido com pagamento simulado', o.number, c.provider || ' / ' || c.status::text, c.created_at::date
from public.charges c
join public.orders o on o.id = c.order_id
where c.provider <> 'infinitepay'
union all
select 'produto de demonstração', name, status::text, created_at::date
from public.products p
where description ilike '%texto de demonstração%'
   or exists (select 1 from public.product_images i where i.product_id = p.id and i.url ilike '%unsplash.com%')
union all
select 'importação de planilha', file_name, kind::text || ' / ' || status::text || ' / ' || total_rows || ' linhas', created_at::date
from public.import_batches
order by 1, 4;
