-- Create a separate high-entropy schedule credential, never exposed to the browser.
do $$begin
 if not exists(select 1 from vault.secrets where name='cip_idea_alert_scheduler_v1') then
  perform vault.create_secret(replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),'cip_idea_alert_scheduler_v1');
 end if;
end$$;

create function public.cip_idea_alert_worker_auth(p_secret text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(p_secret ~ '^[a-f0-9]{64}$' and exists(select 1 from vault.decrypted_secrets s
  where s.name='cip_idea_alert_scheduler_v1'
   and md5(s.decrypted_secret)=md5(p_secret)),false)
$$;
revoke all on function public.cip_idea_alert_worker_auth(text) from public,anon,authenticated;
grant execute on function public.cip_idea_alert_worker_auth(text) to service_role;
