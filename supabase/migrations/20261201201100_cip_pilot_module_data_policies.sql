create policy cip_pilot_module on public.cip_b2g_mix as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('radar-b2g')) with check(public.cip_can_use_pilot_module('radar-b2g'));
create policy cip_pilot_module on public.cip_b2g_search_feedback as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('radar-b2g')) with check(public.cip_can_use_pilot_module('radar-b2g'));
create policy cip_pilot_module on public.cip_mp_agent_config as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_mp_campaign_policies as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_mp_campaign_proposals as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_mp_desk_events as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_mp_market_refs as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_mp_price_plans as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_price_decision_log as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create policy cip_pilot_module on public.cip_price_reviews as restrictive for all to authenticated
using(public.cip_can_use_pilot_module('precos')) with check(public.cip_can_use_pilot_module('precos'));
create or replace function public.cip_idea_author_labels(p_ids uuid[])
returns table (idea_id uuid, author_label text)
language sql stable security definer set search_path='' as $$
 select i.id,coalesce(nullif(trim(concat_ws(' ',a.work_profile->>'first_name',a.work_profile->>'last_name')),''),
 nullif(trim(u.raw_user_meta_data->>'full_name'),''),d.email,u.email,'Autor sem identificação')
 from public.cip_team_ideas i left join public.cip_directory d on d.user_id=i.author
 left join auth.users u on u.id=i.author left join public.cip_profiles a on a.user_id=i.author
 where i.id=any(p_ids) and cardinality(p_ids)<=100 and public.cip_can_access(i.company)
 and public.cip_can_use_pilot_module('ideias')
 and (i.author=auth.uid() or exists(select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and p.role in ('superadm','diretoria','gestor')));
$$;