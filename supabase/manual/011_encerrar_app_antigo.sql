-- Fase final da transição. NÃO é migração: aplicar só com aprovação, depois que
-- o app novo estiver publicado e sem uso do caminho antigo. Conferir antes:
--
--   select count(*) from public.data_versions
--    where last_legacy_write_at > now() - interval '14 days';   -- deve ser 0

create or replace function public.persist_app_data(payload jsonb)
returns void
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise sqlstate 'PT426' using
    message = 'Esta versão do app está desatualizada. Feche e abra o app para atualizar.';
end;
$$;
