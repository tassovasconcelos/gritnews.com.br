-- Scope the management grant to Ideas only and to named Prohospital operations.
-- A profile must hold an active leadership seat in the Group; other CIP modules
-- retain their original company membership rules. A pending first login is denied.
create function public.cip_idea_group_role(p_company text) returns text
language sql stable security definer set search_path='' as $$
 select p.role from public.cip_profiles p
 where p.user_id=(select auth.uid()) and p.active
 and public.cip_can_use_pilot_module('ideias')
 and public.cip_has_current_activation_session()
 and p.role in ('gestor','diretoria','superadm')
 and (p.role='superadm' or (
   p_company in ('shopping_prohospital','distribuidora_prohospital')
   and exists(select 1 from public.cip_memberships m
      where m.user_id=p.user_id and m.active and m.role=p.role
      and m.company_id in ('shopping_prohospital','distribuidora_prohospital'))));
$$;
revoke all on function public.cip_idea_group_role(text) from public,anon,authenticated;
grant execute on function public.cip_idea_group_role(text) to authenticated;

alter policy idea_read on public.cip_team_ideas to authenticated using (
 public.cip_idea_group_role(company) is not null
 or (author=(select auth.uid()) and public.cip_can_access(company)
     and public.cip_can_use_pilot_module('ideias') and public.cip_has_current_activation_session())
);
alter policy cip_idea_file_read on storage.objects to authenticated using (
 bucket_id='cip-idea-files' and exists (
   select 1 from public.cip_team_ideas i where i.id::text=split_part(objects.name,'/',1))
);

create or replace function public.cip_idea_flow_role(p_company text) returns text
language sql stable security definer set search_path='' as $$
 select coalesce(public.cip_idea_group_role(p_company),
   case when public.cip_can_access(p_company) then 'colaborador' end)
 where public.cip_can_use_pilot_module('ideias') and public.cip_has_current_activation_session();
$$;

alter policy cip_triage_management_read on public.cip_idea_triage_events to authenticated using (
 exists(select 1 from public.cip_team_ideas i
   where i.id=idea_id and i.author<>(select auth.uid())
   and public.cip_idea_group_role(i.company) is not null)
);

create or replace function public.cip_idea_author_labels(p_ids uuid[])
returns table(idea_id uuid,author_label text) language sql stable security definer set search_path='' as $$
 select i.id,coalesce(nullif(trim(concat_ws(' ',a.work_profile->>'first_name',a.work_profile->>'last_name')),''),
 nullif(trim(u.raw_user_meta_data->>'full_name'),''),d.email,u.email,'Autor sem identificação')
 from public.cip_team_ideas i left join public.cip_directory d on d.user_id=i.author
 left join auth.users u on u.id=i.author left join public.cip_profiles a on a.user_id=i.author
 where i.id=any(p_ids) and cardinality(p_ids)<=100
 and (public.cip_idea_group_role(i.company) is not null or
     (i.author=(select auth.uid()) and public.cip_idea_flow_role(i.company) is not null));
$$;

create or replace function public.cip_idea_workflow(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; staff boolean; items jsonb;
begin
 select * into i from public.cip_team_ideas where id=p_id;
 if not found then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_flow_role(i.company);
 if r is null or (i.author<>auth.uid() and r not in ('gestor','diretoria','superadm')) then raise exception 'idea_forbidden' using errcode='42501';end if;
 staff:=r in ('gestor','diretoria','superadm') and i.author<>auth.uid();
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at,x.sort_group,x.internal_id),'[]'::jsonb) into items
 from (
 select i.created_at,0 sort_group,0::bigint internal_id,'recebimento'::text kind,'Contribuição recebida'::text message,
  false internal,null::text priority,null::text category,null::text person,null::jsonb diff
 union all
 select e.created_at,1,e.id,e.kind,e.message,false,null,null,
  case when staff then nullif(btrim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),'') else null end,null
 from public.cip_idea_events e left join public.cip_profiles p on p.user_id=e.actor
 where e.idea_id=i.id and (staff or e.kind in ('etapa','resposta','agradecimento'))
 union all
 select d.created_at,2,d.id,'edicao',array_to_string(d.changed,', '),false,null,null,
  case when staff then nullif(btrim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),'') else null end,
  case when staff then jsonb_build_object('before',d.before_values,'after',d.after_values) else null end
 from public.cip_idea_revisions d left join public.cip_profiles p on p.user_id=d.actor where d.idea_id=i.id
 union all
 select e.created_at,3,e.id,e.kind,e.note,true,e.priority,e.category,
  nullif(btrim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),''),null
 from public.cip_idea_triage_events e left join public.cip_profiles p on p.user_id=e.actor
 where staff and e.idea_id=i.id
 ) x;
 return jsonb_build_object('events',items,'stage',i.stage,'revision',i.flow_revision,'role',r,
  'idea',jsonb_build_object('title',i.title,'description',i.description,'category',i.category),'canEdit',i.stage<>'implantada' and
  ((i.author=auth.uid() and i.stage='recebida') or
  (staff and (r in ('diretoria','superadm') or i.stage in ('recebida','em_analise')))),
  'canReview', staff, 'canRoute',staff and r in ('diretoria','superadm'));
end;$$;

create or replace function public.cip_idea_ai_latest(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; draft public.cip_idea_ai_drafts;
begin
 select * into i from public.cip_team_ideas where id=p_id;
 r:=public.cip_idea_flow_role(i.company);
 if not found or r is null or r not in('gestor','diretoria','superadm') or i.author=auth.uid() then
  raise exception 'idea_forbidden' using errcode='42501';
 end if;
 select * into draft from public.cip_idea_ai_drafts where idea_id=i.id order by requested_at desc,id desc limit 1;
 if draft.id is null then return jsonb_build_object('state','sem_solicitacao');end if;
 return jsonb_build_object('id',draft.id,'state',case when draft.state in('solicitada','em_analise') and draft.requested_at<now()-interval '5 minutes' then 'precisa_revisao' else draft.state end,
  'requested_at',draft.requested_at,'result',draft.result,'reason',case when draft.state in('solicitada','em_analise') and draft.requested_at<now()-interval '5 minutes' then 'processing_timeout' else null end,
  'stale',draft.revision is distinct from i.flow_revision,'can_review',(r<>'gestor' or draft.actor=auth.uid()) and draft.revision=i.flow_revision and draft.result is not null and draft.state in('pronta','precisa_revisao'));
end;$$;
