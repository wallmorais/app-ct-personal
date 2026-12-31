-- Rollback da 010_data_version.sql. NÃO é migração: rodar à mão, só se preciso.
-- Não apaga dados de alunos; descarta apenas os números de versão.
--
-- ANTES de rodar, leia a seção "Rollback" de supabase/TRANSICAO_010.md: apps
-- novos que estejam abertos passam a mostrar "Erro ao salvar" até reabrirem.
--
-- Se o problema for só o app antigo sendo recusado (ex.: o deploy novo foi
-- revertido), NÃO rode este arquivo. Basta liberar a trava:
--   update public.data_versions set requires_check = false;

begin;

drop function if exists public.persist_app_data_checked(jsonb, bigint);
drop function public.persist_app_data(jsonb);
alter function public.persist_app_data_apply(jsonb) rename to persist_app_data;
grant execute on function public.persist_app_data(jsonb) to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'alunos', 'aula_slots', 'student_schedules', 'registros', 'pagamentos',
    'matriculas', 'ferias_professor', 'ausencias_professor', 'config'
  ]
  loop
    execute format('drop trigger if exists trg_version_insert on public.%I', t);
    execute format('drop trigger if exists trg_version_update on public.%I', t);
    execute format('drop trigger if exists trg_version_delete on public.%I', t);
    execute format('drop trigger if exists trg_version_truncate on public.%I', t);
  end loop;
end;
$$;

drop function public.bump_data_version();
drop table public.data_versions;

notify pgrst, 'reload schema';

commit;
