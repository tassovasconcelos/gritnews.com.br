-- Owner-authorized setup. No credential is provisioned by this migration.
create table private.cip_muse_setup (
 singleton boolean primary key default true check (singleton),
 secret_id uuid,
 attempt_id uuid,
 attempt_actor uuid,
 attempt_session uuid,
 attempted_at timestamptz,
 verified_at timestamptz
);
alter table private.cip_muse_setup enable row level security;
revoke all on private.cip_muse_setup from public, anon, authenticated, service_role;
insert into private.cip_muse_setup default values;

create function private.cip_muse_setup_owner(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists (
   select 1 from public.cip_profiles p
   join auth.users u on u.id = p.user_id
   where p.user_id = p_user and p.active and p.excluded_at is null
     and p.role = 'superadm' and lower(u.email) = 'gritsolucoes@gmail.com'
     and u.email_confirmed_at is not null and u.deleted_at is null
     and (u.banned_until is null or u.banned_until < now())
     and not exists (
       select 1 from public.cip_direct_activation a
       where a.user_id = p_user and a.activated_at is null
     )
 );
$$;
revoke all on function private.cip_muse_setup_owner(uuid) from public, anon, authenticated, service_role;

create function private.cip_muse_setup_session(p_user uuid, p_session uuid, p_recent boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
 select exists (
   select 1 from auth.sessions s
   where s.id = p_session and s.user_id = p_user and s.oauth_client_id is null
     and (s.not_after is null or s.not_after > now())
     and not exists(select 1 from public.cip_direct_activation a
       where a.user_id = p_user and (a.activated_at is null or s.created_at < a.activated_at))
     and (not p_recent or s.created_at >= now() - interval '10 minutes')
 );
$$;
revoke all on function private.cip_muse_setup_session(uuid,uuid,boolean) from public, anon, authenticated, service_role;

create function public.cip_muse_setup_status()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
 actor uuid := auth.uid();
 sid uuid := nullif(auth.jwt()->>'session_id','')::uuid;
begin
 if not private.cip_muse_setup_owner(actor) or not private.cip_muse_setup_session(actor,sid,false)
    or public.cip_has_current_activation_session() is distinct from true then return null; end if;
 return jsonb_build_object(
   'active', (select active from private.cip_doquita_muse_activation where singleton),
   'verified_at', (select verified_at from private.cip_muse_setup where singleton),
   'recent', private.cip_muse_setup_session(actor,sid,true)
     and coalesce((auth.jwt()->'amr') @> '[{"method":"password"}]'::jsonb,false)
 );
end;
$$;
revoke all on function public.cip_muse_setup_status() from public, anon, authenticated, service_role;
grant execute on function public.cip_muse_setup_status() to authenticated;

create function public.cip_muse_setup_reserve()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
 actor uuid := auth.uid();
 sid uuid := nullif(auth.jwt()->>'session_id','')::uuid;
 ticket uuid := gen_random_uuid();
 info jsonb := public.cip_muse_setup_status();
begin
 if info is null then return jsonb_build_object('error','forbidden'); end if;
 if (info->>'recent')::boolean is distinct from true then return jsonb_build_object('error','recent_login'); end if;
 update private.cip_muse_setup
   set attempt_id = ticket, attempt_actor = actor, attempt_session = sid, attempted_at = now()
   where singleton and (attempted_at is null or attempted_at <= now() - interval '60 seconds');
 if not found then return jsonb_build_object('error','busy'); end if;
 return jsonb_build_object('ticket',ticket);
end;
$$;
revoke all on function public.cip_muse_setup_reserve() from public, anon, authenticated, service_role;
grant execute on function public.cip_muse_setup_reserve() to authenticated;

create function public.cip_muse_setup_save(p_ticket uuid, p_actor uuid, p_key text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
 setup private.cip_muse_setup%rowtype;
 saved_id uuid;
begin
 if p_key is null or octet_length(p_key) not between 20 and 300
    or p_key collate "C" !~ '^[!-~]+$' then return false; end if;
 select * into setup from private.cip_muse_setup where singleton for update;
 if setup.attempt_id is null or setup.attempt_id is distinct from p_ticket
    or setup.attempt_actor is distinct from p_actor
    or setup.attempted_at < now() - interval '60 seconds'
    or not private.cip_muse_setup_owner(p_actor)
    or not private.cip_muse_setup_session(p_actor,setup.attempt_session,true)
    or not exists(select 1 from private.cip_doquita_muse_activation where singleton)
    then return false; end if;
 if setup.secret_id is null then
   saved_id := vault.create_secret(p_key, 'cip_doquita_muse_app_v1', 'Doquita Muse (CIP owner-managed)');
 else
   perform vault.update_secret(setup.secret_id, p_key);
   saved_id := setup.secret_id;
 end if;
 update private.cip_muse_setup set secret_id=saved_id, verified_at=now(), attempt_id=null,
   attempt_actor=null, attempt_session=null where singleton;
 update private.cip_doquita_muse_activation set active=true, activated_at=now() where singleton;
 return true;
end;
$$;
revoke all on function public.cip_muse_setup_save(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function public.cip_muse_setup_save(uuid,uuid,text) to service_role;

create function public.cip_doquita_muse_runtime_key()
returns text language sql stable security definer set search_path = ''
as $$
 select v.decrypted_secret from private.cip_muse_setup c
 join vault.decrypted_secrets v on c.secret_id=v.id where c.singleton;
$$;
revoke all on function public.cip_doquita_muse_runtime_key() from public, anon, authenticated, service_role;
grant execute on function public.cip_doquita_muse_runtime_key() to service_role;
notify pgrst, 'reload schema';
