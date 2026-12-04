-- Disposable base tables only. GoTrue, roles and JWTs come from Supabase local.
create schema if not exists private;
create table public.cip_companies(id text primary key);
insert into public.cip_companies values('shopping_prohospital'),('distribuidora_prohospital');
create table public.cip_profiles(user_id uuid primary key references auth.users(id),role text check(role in ('superadm','leitura')),active boolean not null default false, created_at timestamptz default now());
create table public.cip_memberships(user_id uuid references public.cip_profiles,company_id text references public.cip_companies,role text check(role in ('leitura')),active boolean,primary key(user_id,company_id));
create table public.cip_team_ideas(id uuid primary key);
alter table public.cip_profiles enable row level security;
alter table public.cip_memberships enable row level security;
alter table public.cip_team_ideas enable row level security;
grant all on public.cip_profiles,public.cip_memberships,public.cip_companies to service_role;
