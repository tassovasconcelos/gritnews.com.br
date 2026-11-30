create table public.cip_faro_observations (
 id bigint generated always as identity primary key,
 offer_id uuid not null, company_id text not null, sku text not null,
 url text not null, seller text not null, offer jsonb not null,
 observed_at timestamptz not null
);
alter table public.cip_faro_observations enable row level security;
revoke all on public.cip_faro_observations from public,anon,authenticated;
grant select on public.cip_faro_observations to authenticated;
create policy faro_observation_read on public.cip_faro_observations for select to authenticated
using (public.cip_can_access(company_id));
create index cip_faro_observations_lookup on public.cip_faro_observations(company_id,sku,observed_at desc,id desc);
create function cip_market_private.retain_offer_observation() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (old.company_id,old.sku,old.url,old.seller,old.offer)
 is not distinct from (new.company_id,new.sku,new.url,new.seller,new.offer) then return new; end if;
 insert into public.cip_faro_observations(offer_id,company_id,sku,url,seller,offer,observed_at)
 values(new.id,new.company_id,new.sku,new.url,coalesce(new.seller,''),new.offer,
 case when tg_op='INSERT' then new.created_at else statement_timestamp() end);
 return new;
end $$;
revoke all on function cip_market_private.retain_offer_observation() from public,anon,authenticated;
create trigger cip_faro_retain_offer after insert or update of company_id,sku,url,seller,offer on public.cip_market_offers
for each row execute function cip_market_private.retain_offer_observation();
insert into public.cip_faro_observations(offer_id,company_id,sku,url,seller,offer,observed_at)
select id,company_id,sku,url,coalesce(seller,''),offer,created_at from public.cip_market_offers;

create function public.cip_faro_history(p_company text,p_sku text) returns jsonb
language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(x) order by x.observed_at desc,x.id desc),'[]'::jsonb)
 from (select id,url,seller,offer,observed_at,
 lag(offer) over series previous,lag(observed_at) over series previous_at
 from public.cip_faro_observations where company_id=p_company and sku=p_sku and char_length(p_sku) between 1 and 120
 window series as (partition by url,seller order by observed_at,id)
 order by observed_at desc,id desc limit 50)x;
$$;
revoke all on function public.cip_faro_history(text,text) from public,anon;
grant execute on function public.cip_faro_history(text,text) to authenticated;