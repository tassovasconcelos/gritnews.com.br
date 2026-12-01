create function public.cip_idea_dashboard(p_company text,p_month date,p_stage text,p_protocol text)
returns jsonb language sql stable security invoker set search_path='' as $$
with filtered as (
 select stage,relevance,author,date_trunc('month',created_at at time zone 'America/Sao_Paulo')::date as month
 from public.cip_team_ideas
 where (p_company is null or company=p_company) and (p_stage is null or stage=p_stage)
 and (p_protocol is null or protocol ilike p_protocol)
), totals as (
 select count(*) as total,count(distinct author) as contributors,
 count(*) filter(where stage='recebida') as received,
 count(*) filter(where stage='em_analise') as reviewing,
 count(*) filter(where stage in ('validada','implantada')) as approved,
 count(*) filter(where stage='implantada') as implemented,
 count(*) filter(where relevance='alta') as high,count(relevance) as rated
 from filtered where p_month is null or month=p_month
), monthly as (
 select to_char(series.month,'YYYY-MM') as month,count(f.month) as total
 from generate_series(
 date_trunc('month',now() at time zone 'America/Sao_Paulo')-interval '11 months',
 date_trunc('month',now() at time zone 'America/Sao_Paulo'),interval '1 month') series(month)
 left join filtered f on f.month=series.month::date
 group by 1
)
select to_jsonb(totals)||jsonb_build_object('months',(select jsonb_agg(to_jsonb(monthly) order by month) from monthly))
from totals;
$$;
revoke all on function public.cip_idea_dashboard(text,date,text,text) from public,anon,authenticated;
grant execute on function public.cip_idea_dashboard(text,date,text,text) to authenticated;