alter table public.cip_profiles add column pilot_modules text[],add column work_profile jsonb not null default '{}';
alter table public.cip_user_invites add column pilot_modules text[],add column work_profile jsonb not null default '{}';
create function public.cip_can_use_pilot_module(p_module text) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.cip_profiles p where p.user_id=(select auth.uid()) and p.active
 and (p.role='superadm' or p.pilot_modules is null or p_module=any(p.pilot_modules)));
$$;
revoke all on function public.cip_can_use_pilot_module(text) from public,anon,authenticated;
grant execute on function public.cip_can_use_pilot_module(text) to authenticated;
create policy cip_pilot_ideas on public.cip_team_ideas as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('ideias')) with check(public.cip_can_use_pilot_module('ideias'));
create function public.cip_copy_pilot_invite() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.pilot_modules is not null then
  update public.cip_profiles set pilot_modules=new.pilot_modules,work_profile=new.work_profile where user_id=new.accepted_by;
 end if;
 return new;
end;$$;
create trigger cip_copy_pilot_invite after update of state on public.cip_user_invites
for each row when(old.state is distinct from new.state and new.state='accepted') execute function public.cip_copy_pilot_invite();
create function public.cip_admin_apply_pilot(p_actor uuid,p_target uuid,p_role text,p_companies text[],p_active boolean,p_modules text[],p_work jsonb)
returns void language plpgsql set search_path='' as $$
begin
 if p_modules is null or cardinality(p_modules) not between 1 and 3
 or not(p_modules <@ array['ideias','precos','radar-b2g']::text[])
 or ('radar-b2g'=any(p_modules) and not('distribuidora_prohospital'=any(p_companies))) then raise exception 'Invalid pilot scope'; end if;
 perform public.cip_admin_apply_access(p_actor,p_target,p_role,p_companies,p_active);
 update public.cip_profiles set pilot_modules=p_modules,work_profile=p_work where user_id=p_target;
 insert into public.cip_access_events(actor_id,target_id,action,details)
 values(p_actor,p_target,'pilot_modules_changed',jsonb_build_object('modules',p_modules));
end;$$;
revoke all on function public.cip_admin_apply_pilot(uuid,uuid,text,text[],boolean,text[],jsonb) from public,anon,authenticated;
grant execute on function public.cip_admin_apply_pilot(uuid,uuid,text,text[],boolean,text[],jsonb) to service_role;
