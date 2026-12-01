create table public.cip_direct_activation (
 user_id uuid primary key references auth.users(id) on delete cascade,
 activated_at timestamptz
);
alter table public.cip_direct_activation enable row level security;
revoke all on public.cip_direct_activation from public,anon,authenticated;
grant select,insert,update on public.cip_direct_activation to service_role;

create function public.cip_needs_initial_password() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.cip_direct_activation
 where user_id=(select auth.uid()) and activated_at is null);
$$;
create function public.cip_has_current_activation_session() returns boolean
language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.cip_direct_activation a where a.user_id=(select auth.uid())
 and (a.activated_at is null or not exists(
 select 1 from auth.sessions s where s.user_id=a.user_id
 and s.id::text=(select auth.jwt()->>'session_id') and s.created_at>=a.activated_at)));
$$;
revoke all on function public.cip_needs_initial_password(),public.cip_has_current_activation_session() from public,anon,authenticated;
grant execute on function public.cip_needs_initial_password(),public.cip_has_current_activation_session() to authenticated;
create policy cip_direct_activation_ideas on public.cip_team_ideas as restrictive for all to authenticated
using(public.cip_has_current_activation_session()) with check(public.cip_has_current_activation_session());
create function public.cip_admin_create_direct(p_actor uuid,p_target uuid,p_email text,p_companies text[],p_work jsonb)
returns void language plpgsql set search_path='' as $$
begin
 perform public.cip_admin_apply_access(p_actor,p_target,'leitura',p_companies,false);
 update public.cip_profiles set pilot_modules=array['ideias'],work_profile=p_work where user_id=p_target;
 insert into public.cip_directory(user_id,email) values(p_target,p_email);
 insert into public.cip_direct_activation(user_id) values(p_target);
end;$$;
create function public.cip_complete_direct(p_user uuid) returns void
language plpgsql set search_path='' as $$
begin
 update public.cip_direct_activation set activated_at=clock_timestamp() where user_id=p_user and activated_at is null;
 if not found then raise exception 'Activation unavailable';end if;
 update public.cip_profiles set active=true where user_id=p_user;
end;$$;
revoke all on function public.cip_admin_create_direct(uuid,uuid,text,text[],jsonb),public.cip_complete_direct(uuid) from public,anon,authenticated;
grant execute on function public.cip_admin_create_direct(uuid,uuid,text,text[],jsonb),public.cip_complete_direct(uuid) to service_role;