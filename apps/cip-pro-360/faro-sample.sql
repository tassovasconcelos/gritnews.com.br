create function public.cip_faro_sample(p_company text, p_days integer)
returns jsonb language sql stable security invoker set search_path='' as $$
with latest as (
 select max(observed_at) as endpoint from public.cip_faro_observations where company_id=p_company
), dedup as (
 select distinct on (period,sku,url,seller_key) period,sku,url,seller_key,seller_name,brand
 from (
  select case when o.observed_at>l.endpoint-make_interval(days=>p_days) then 1 else 0 end period,
   o.sku,o.url,lower(trim(o.seller)) seller_key,trim(o.seller) seller_name,
   trim(coalesce(o.offer->>'brand','')) brand,o.observed_at,o.id
  from public.cip_faro_observations o cross join latest l
  where o.company_id=p_company and p_days in (7,30,90)
    and o.observed_at>l.endpoint-make_interval(days=>p_days*2)
 ) eligible order by period,sku,url,seller_key,observed_at desc,id desc
), totals as (
 select count(*) filter(where period=1) current_count,count(*) filter(where period=0) previous_count,
 count(distinct sku) filter(where period=1) current_skus,count(distinct sku) filter(where period=0) previous_skus
 from dedup
), groups as (
 select dimension,key,min(label) label,count(*) filter(where period=1) current_count,
 count(*) filter(where period=0) previous_count,
 min(url) filter(where period=1) as example_url
 from dedup cross join lateral (
  values ('seller',seller_key,seller_name),('brand',lower(brand),brand)
 ) as dims(dimension,key,label) where key<>'' and key not in ('vendedor não identificado','marca não identificada','marca não informada','vendedor não informado','não identificado','não informada','não informado','desconhecido','desconhecida','n/a','—') group by dimension,key
), ranked as (
 select *,row_number() over(partition by dimension order by current_count desc,previous_count desc,key) rank from groups
)
select jsonb_build_object('endpoint',l.endpoint,'days',p_days,'current_count',t.current_count,
 'previous_count',t.previous_count,'current_skus',t.current_skus,'previous_skus',t.previous_skus,
 'groups',coalesce((select jsonb_agg(to_jsonb(r) order by r.dimension,r.rank) from ranked r where rank<=10),'[]'::jsonb))
from latest l cross join totals t;
$$;
revoke all on function public.cip_faro_sample(text,integer) from public,anon;
grant execute on function public.cip_faro_sample(text,integer) to authenticated;