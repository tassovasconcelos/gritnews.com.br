create function public.cip_idea_metrics(p_company text,p_month date,p_stage text)
returns jsonb language sql stable security invoker set search_path='' as $$
with filtered as (
 select stage,relevance,(created_at at time zone 'America/Sao_Paulo')::date as day
 from public.cip_team_ideas
 where (p_company is null or company=p_company) and (p_stage is null or stage=p_stage)
), totals as (
 select count(*) filter(where relevance='alta') as high,
 count(relevance) as rated,count(*) filter(where stage='implantada') as implemented
 from filtered where p_month is null or (day>=p_month and day<p_month+interval '1 month')
), monthly as (
 select to_char(day,'YYYY-MM') as month,count(*) as total
 from filtered group by 1 order by 1 desc limit 12
)
select to_jsonb(totals)||jsonb_build_object('months',coalesce((select jsonb_agg(to_jsonb(monthly) order by month desc) from monthly),'[]'::jsonb))
from totals;
$$;
revoke all on function public.cip_idea_metrics(text,date,text) from public,anon,authenticated;
grant execute on function public.cip_idea_metrics(text,date,text) to authenticated;