alter table public.cip_profiles add column excluded_at timestamptz,
 add constraint cip_excluded_profiles_inactive check(excluded_at is null or not active);

create function public.cip_admin_exclude_user(p_actor uuid,p_target uuid) returns void
language plpgsql set search_path='' as $$
begin
 if p_actor=p_target or not exists(select 1 from public.cip_profiles where user_id=p_actor and role='superadm' and active) then
  raise exception 'Exclusão indisponível';
 end if;
 update public.cip_profiles set active=false,excluded_at=clock_timestamp()
 where user_id=p_target and role<>'superadm' and excluded_at is null;
 if not found then raise exception 'Exclusão indisponível'; end if;
 update public.cip_memberships set active=false where user_id=p_target;
 update public.cip_bot_bindings set active=false where user_id=p_target and active;
 update public.cip_user_invites i set state='revoked'
 where i.state in ('ready','pending') and exists(select 1 from public.cip_directory d where d.user_id=p_target and d.email=i.email);
 insert into public.cip_access_events(actor_id,target_id,action,details)
 values(p_actor,p_target,'user_excluded','{}'::jsonb);
end;$$;
revoke all on function public.cip_admin_exclude_user(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cip_admin_exclude_user(uuid,uuid) to service_role;
create or replace function public.cip_needs_initial_password() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.cip_direct_activation a join public.cip_profiles p using(user_id)
 where a.user_id=(select auth.uid()) and a.activated_at is null and p.excluded_at is null);
$$;
create or replace function public.cip_complete_direct(p_user uuid) returns void
language plpgsql set search_path='' as $$
begin
 update public.cip_profiles set active=true where user_id=p_user and excluded_at is null;
 if not found then raise exception 'Activation unavailable';end if;
 update public.cip_direct_activation set activated_at=clock_timestamp() where user_id=p_user and activated_at is null;
 if not found then raise exception 'Activation unavailable';end if;
end;$$;