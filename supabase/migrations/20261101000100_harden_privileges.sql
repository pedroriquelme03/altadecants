-- O Supabase concede tudo a anon e authenticated por padrão, e o RLS não cobre TRUNCATE.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;

-- Só são chamadas por funções SECURITY DEFINER e gatilhos; políticas de RLS não dependem delas.
-- Sem isto, a API pública do Supabase leria configurações privadas por /rpc/setting.
revoke execute on function
  public.setting(text), public.setting_int(text), public.setting_text(text),
  public.actor_label(), public.touch_updated_at(), public.audit_row()
  from public, anon, authenticated;
