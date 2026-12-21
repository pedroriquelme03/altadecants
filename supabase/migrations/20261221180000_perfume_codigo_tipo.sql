-- Código e tipo ficam no cadastro do perfume: a Nova venda encontra pelo código e preenche o tipo.
alter table public.products
  add column if not exists code text,
  add column if not exists perfume_type text check (perfume_type in ('arabe', 'nicho', 'designer', 'nacional'));
create unique index if not exists products_code_uq on public.products (upper(code)) where code is not null;
comment on column public.products.perfume_type is 'TIPO da planilha: Árabe, Nicho, Designer ou Nacional.';
