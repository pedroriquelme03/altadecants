-- Importação do histórico das abas de controle (ENVIOS, COMPRAS, CAIXAS, FLUXO, EXTRAS, FRETE, Programação Nicho).
alter type public.import_kind add value if not exists 'controls';

alter table public.sheet_records
  add column if not exists import_key text unique,
  add column if not exists import_batch_id uuid references public.import_batches (id) on delete set null;

comment on column public.sheet_records.import_key is 'Identidade da linha importada: reimportar a mesma planilha não duplica registros.';
