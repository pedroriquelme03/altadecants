-- 40 perfumes de teste (Perfume 1 a 40, códigos TST-001 a TST-040), 10 de cada tipo.
-- Ficam como rascunho: aparecem no painel e na Nova venda, mas não no catálogo público.
-- Pode rodar mais de uma vez. Para remover: delete from public.products where code like 'TST-%';
insert into public.products (name, slug, code, perfume_type, status)
select 'Perfume ' || n, 'perfume-teste-' || n, 'TST-' || lpad(n::text, 3, '0'),
       (array['arabe', 'nicho', 'designer', 'nacional'])[(n - 1) % 4 + 1], 'draft'
  from generate_series(1, 40) n
on conflict (slug) do nothing;
