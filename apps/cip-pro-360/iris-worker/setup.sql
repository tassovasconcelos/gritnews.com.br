create table public.cip_iris_market_daily (
  product text not null, day date not null, payload jsonb not null,
  primary key (product, day)
);
create table public.cip_iris_opportunities (
  control_id text not null, product text not null, closes_at timestamptz not null, payload jsonb not null,
  primary key (control_id, product)
);
create table public.cip_iris_scan_state (
  source text primary key, next_page integer not null check (next_page > 0),
  horizon date not null, checked_at timestamptz not null
);
alter table public.cip_iris_market_daily enable row level security;
alter table public.cip_iris_opportunities enable row level security;
alter table public.cip_iris_scan_state enable row level security;
revoke all on public.cip_iris_market_daily, public.cip_iris_opportunities, public.cip_iris_scan_state from anon, authenticated, public;
grant all on public.cip_iris_market_daily, public.cip_iris_opportunities, public.cip_iris_scan_state to service_role;
grant select on public.cip_iris_market_daily, public.cip_iris_opportunities to authenticated;
create policy iris_market_read on public.cip_iris_market_daily for select to authenticated using ((select public.cip_can_access('distribuidora_prohospital')));
create policy iris_opportunities_read on public.cip_iris_opportunities for select to authenticated using ((select public.cip_can_access('distribuidora_prohospital')));

select vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'cip_iris_worker_token')
where not exists (select 1 from vault.secrets where name = 'cip_iris_worker_token');

create function public.cip_iris_worker_authorized(p_token text) returns boolean
language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cip_iris_worker_token' and decrypted_secret = p_token);
$$;
revoke all on function public.cip_iris_worker_authorized(text) from public, anon, authenticated;
grant execute on function public.cip_iris_worker_authorized(text) to service_role;

-- Execute after deploying cip-iris-worker and testing official-source access.
select cron.schedule('cip-iris-pncp', '*/3 * * * *', $job$
  select net.http_post(
    url := 'https://pcrwtoddavpvkaxwtstc.supabase.co/functions/v1/cip-iris-worker?mode=pncp',
    headers := jsonb_build_object('x-iris-token', decrypted_secret),
    timeout_milliseconds := 50000
  ) from vault.decrypted_secrets where name = 'cip_iris_worker_token';
$job$);
select cron.schedule('cip-iris-market', '15,25 9 * * *', $job$
  select net.http_post(
    url := 'https://pcrwtoddavpvkaxwtstc.supabase.co/functions/v1/cip-iris-worker?mode=market&product=' ||
      case when extract(minute from now()) = 15 then '0' else '1' end,
    headers := jsonb_build_object('x-iris-token', decrypted_secret),
    timeout_milliseconds := 120000
  ) from vault.decrypted_secrets where name = 'cip_iris_worker_token';
$job$);
