-- Text processing remains on the existing path until a service operator has
-- successfully checked the dedicated Muse credential with a synthetic prompt.
create table private.cip_doquita_muse_activation (
 singleton boolean primary key default true check(singleton),
 active boolean not null default false,
 activated_at timestamptz,
 check(not active or activated_at is not null)
);
alter table private.cip_doquita_muse_activation enable row level security;
revoke all on private.cip_doquita_muse_activation from public,anon,authenticated,service_role;
insert into private.cip_doquita_muse_activation(singleton) values(true);
create function public.cip_doquita_muse_active() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select a.active from private.cip_doquita_muse_activation a where a.singleton),false)
$$;
revoke all on function public.cip_doquita_muse_active() from public,anon,authenticated,service_role;
grant execute on function public.cip_doquita_muse_active() to service_role;
