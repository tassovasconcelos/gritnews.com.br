-- Direct CIP onboarding: a temporary password for a new identity, or explicit
-- access-only linking of an existing verified GRIT identity. Never send email.
create function private.cip_admin_prepare_direct_v2(
 p_actor uuid,p_target uuid,p_email text,p_role text,p_companies text[],p_modules text[],p_work jsonb,p_existing boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_actor is null or p_target is null or p_actor=p_target or p_existing is null
  or not exists(select 1 from public.cip_profiles where user_id=p_actor and role='superadm' and active)
 then raise exception 'Superadmin required' using errcode='42501'; end if;
 if p_email is null or p_email<>lower(btrim(p_email))
  or not coalesce('ideias'=any(p_modules),false)
  or jsonb_typeof(p_work) is distinct from 'object'
  or length(btrim(coalesce(p_work->>'first_name',''))) not between 1 and 120
  or length(btrim(coalesce(p_work->>'last_name',''))) not between 1 and 120
  or (p_work->>'job' is distinct from p_role and not coalesce(p_work->>'job'='logistica' and p_role='leitura',false))
 then raise exception 'Invalid direct access';end if;
 perform pg_advisory_xact_lock(hashtextextended('cip-direct-access:'||p_email,0));
 perform 1 from auth.users where id=p_target and lower(email)=p_email and email_confirmed_at is not null for update;
 if not found then raise exception 'Confirmed identity required';end if;
 if exists(select 1 from public.cip_profiles where user_id=p_target)
  or exists(select 1 from public.cip_directory where user_id=p_target or email=p_email)
  or exists(select 1 from public.cip_user_invites where email=p_email and state in ('pending','ready') and expires_at>clock_timestamp())
 then raise exception 'Existing CIP account or pending invitation';end if;
 perform public.cip_admin_apply_pilot(p_actor,p_target,p_role,p_companies,p_existing,p_modules,p_work);
 insert into public.cip_directory(user_id,email) values(p_target,p_email);
 if not p_existing then insert into public.cip_direct_activation(user_id) values(p_target); end if;
 insert into public.cip_access_events(actor_id,target_id,action,details) values
 (p_actor,p_target,'ideas_direct_provisioned',jsonb_build_object('existing_identity',p_existing));
end;$$;
revoke all on function private.cip_admin_prepare_direct_v2(uuid,uuid,text,text,text[],text[],jsonb,boolean) from public,anon,authenticated;
grant execute on function private.cip_admin_prepare_direct_v2(uuid,uuid,text,text,text[],text[],jsonb,boolean) to service_role;
create function public.cip_admin_prepare_direct_v2(
 p_actor uuid,p_target uuid,p_email text,p_role text,p_companies text[],p_modules text[],p_work jsonb,p_existing boolean)
returns void language sql set search_path='' as $$
 select private.cip_admin_prepare_direct_v2(p_actor,p_target,p_email,p_role,p_companies,p_modules,p_work,p_existing);
$$;
revoke all on function public.cip_admin_prepare_direct_v2(uuid,uuid,text,text,text[],text[],jsonb,boolean) from public,anon,authenticated;
grant execute on function public.cip_admin_prepare_direct_v2(uuid,uuid,text,text,text[],text[],jsonb,boolean) to service_role;

-- An edit cannot make a temporary-password account active. Complete the password
-- change first, atomically, while preserving exclusion and tenant permissions.
create function private.cip_guard_direct_active() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.active and exists(select 1 from public.cip_direct_activation where user_id=new.user_id and activated_at is null)
 then raise exception 'Initial password change required';end if;
 return new;
end;$$;
revoke all on function private.cip_guard_direct_active() from public,anon,authenticated;
create trigger cip_guard_direct_active before update of active on public.cip_profiles for each row execute function private.cip_guard_direct_active();
create or replace function public.cip_complete_direct(p_user uuid) returns void
language plpgsql set search_path='' as $$
begin
 perform 1 from public.cip_profiles where user_id=p_user and excluded_at is null and role<>'superadm' for update;
 if not found then raise exception 'Activation unavailable';end if;
 update public.cip_direct_activation set activated_at=clock_timestamp() where user_id=p_user and activated_at is null;
 if not found then raise exception 'Activation unavailable';end if;
 update public.cip_profiles set active=true where user_id=p_user;
end;$$;
