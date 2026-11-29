alter table public.cip_iris_scan_state add column coverage jsonb;
create function public.cip_iris_coverage() returns jsonb
language sql stable security definer set search_path='' as $$
 select coverage from public.cip_iris_scan_state
 where source='pncp' and public.cip_can_access('distribuidora_prohospital');
$$;
revoke all on function public.cip_iris_coverage() from public,anon;
grant execute on function public.cip_iris_coverage() to authenticated;