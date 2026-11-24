-- Corrige privilégios herdados dos padrões do Supabase em objetos criados por 20261111120000.
-- Segue o padrão do projeto: anon nunca escreve; views só são lidas; escrita só por RLS ou funções.
-- Não altera dados.

-- Controles: só administradores (RLS sheet_records_admin). Visitante não logado não tem acesso.
revoke all on public.sheet_records from anon;
revoke truncate, references, trigger on public.sheet_records from authenticated;

-- View de estoque: somente leitura para usuários autenticados (RLS das tabelas filtra as linhas).
revoke all on public.v_stock_items from anon;
revoke insert, update, delete, truncate, references, trigger on public.v_stock_items from authenticated;
grant select on public.v_stock_items to authenticated;
