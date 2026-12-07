-- Idea text edits, scoped review and an author-safe chronological timeline.
alter table public.cip_team_ideas add column flow_revision integer not null default 0 check(flow_revision>=0);
create table public.cip_idea_revisions(
 id bigint generated always as identity primary key,
 idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
 actor uuid not null,
 revision integer not null,
 changed text[] not null,
 before_values jsonb not null,
 after_values jsonb not null,
 created_at timestamptz not null default now(),
 unique(idea_id,revision)
);
alter table public.cip_idea_revisions enable row level security;
revoke all on public.cip_idea_revisions from public,anon,authenticated;

create function public.cip_idea_flow_role(p_company text) returns text
language sql stable security definer set search_path='' as $$
 select case when p.role in ('superadm','diretoria') then p.role
 when p.role='gestor' and exists(select 1 from public.cip_memberships m
  where m.user_id=p.user_id and m.company_id=p_company and m.active and m.role='gestor') then 'gestor'
 else 'colaborador' end
 from public.cip_profiles p where p.user_id=auth.uid() and p.active
 and public.cip_can_access(p_company) and public.cip_can_use_pilot_module('ideias')
$$;
revoke all on function public.cip_idea_flow_role(text) from public,anon,authenticated;

create function public.cip_idea_edit(p_id uuid,p_revision integer,p_title text,p_description text,p_category text)
returns integer language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; changed_fields text[]:='{}';
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_flow_role(i.company);
 if r is null or i.stage='implantada' or
  (i.author=auth.uid() and i.stage<>'recebida') or
  (i.author<>auth.uid() and not (r in ('diretoria','superadm') or (r='gestor' and i.stage in ('recebida','em_analise'))))
 then raise exception 'idea_forbidden' using errcode='42501';end if;
 if p_revision is distinct from i.flow_revision then raise exception 'idea_refresh_required';end if;
 p_title:=trim(coalesce(p_title,''));p_description:=trim(coalesce(p_description,''));
 if char_length(p_title) not between 5 and 120 or char_length(p_description) not between 15 and 2500
 or coalesce(p_category,'') not in ('dica','ideia','melhoria','oportunidade') then raise exception 'idea_invalid_fields';end if;
 if i.title is distinct from p_title then changed_fields:=array_append(changed_fields,'Título');end if;
 if i.description is distinct from p_description then changed_fields:=array_append(changed_fields,'Descrição');end if;
 if i.category is distinct from p_category then changed_fields:=array_append(changed_fields,'Categoria');end if;
 if cardinality(changed_fields)=0 then return i.flow_revision;end if;
 update public.cip_team_ideas set title=p_title,description=p_description,category=p_category,flow_revision=i.flow_revision+1 where id=p_id;
 insert into public.cip_idea_revisions(idea_id,actor,revision,changed,before_values,after_values)
 values(p_id,auth.uid(),i.flow_revision+1,changed_fields,jsonb_build_object('title',i.title,'description',i.description,'category',i.category),
 jsonb_build_object('title',p_title,'description',p_description,'category',p_category));
 return i.flow_revision+1;
end;$$;

create function public.cip_idea_progress(p_id uuid,p_expected_stage text,p_stage text,p_impact text)
returns void language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; impact_now text:=trim(coalesce(p_impact,''));
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found or i.author=auth.uid() then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_flow_role(i.company);
 if r is null or r not in ('gestor','diretoria','superadm') then raise exception 'idea_forbidden' using errcode='42501';end if;
 if p_expected_stage is distinct from i.stage then raise exception 'idea_refresh_required';end if;
 if not coalesce((i.stage='recebida' and p_stage='em_analise') or
  (i.stage='em_analise' and p_stage='validada' and r in ('diretoria','superadm')) or
  (i.stage='validada' and p_stage='implantada'),false)
 then raise exception 'idea_invalid_transition';end if;
 if p_stage<>'em_analise' and char_length(impact_now) not between 10 and 500 then raise exception 'idea_impact_required';end if;
 update public.cip_team_ideas set stage=p_stage,impact=coalesce(nullif(impact_now,''),impact),flow_revision=i.flow_revision+1 where id=p_id;
 -- The pre-existing trigger records the public stage. Keep each reason too,
 -- without overwriting the previous decision in the timeline.
 if impact_now<>'' then
  insert into public.cip_idea_events(idea_id,actor,kind,message)
  values(p_id,auth.uid(),'resposta',impact_now);
 end if;
end;$$;

create or replace function public.cip_idea_review(p_id uuid,p_stage text,p_impact text)
returns void language sql security invoker set search_path='' as $$
 select public.cip_idea_progress(p_id,
  case p_stage when 'em_analise' then 'recebida' when 'validada' then 'em_analise' when 'implantada' then 'validada' end,p_stage,p_impact)
$$;

-- Only authorized people may read internal notes. Directors and administrators
-- must be in the idea's company scope too. Managers see their routed/own entries.
alter policy cip_triage_management_read on public.cip_idea_triage_events to authenticated using (
 exists(select 1 from public.cip_team_ideas i join public.cip_profiles p on p.user_id=(select auth.uid())
 where i.id=idea_id and i.author<>auth.uid() and public.cip_can_access(i.company) and public.cip_can_use_pilot_module('ideias')
 and p.active and (p.role in ('superadm','diretoria') or
 (p.role='gestor' and (assignee=p.user_id or actor=p.user_id)
 and exists(select 1 from public.cip_memberships m where m.user_id=p.user_id and m.company_id=i.company and m.active and m.role='gestor'))))
);
create or replace function public.cip_idea_triage_people(p_id uuid)
returns table(user_id uuid,label text) language sql stable security definer set search_path='' as $$
 select p.user_id,coalesce(nullif(trim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),''),d.email,p.role)
 from public.cip_team_ideas i join public.cip_profiles p on p.active and p.role in ('diretoria','gestor')
 left join public.cip_directory d on d.user_id=p.user_id
 where i.id=p_id and public.cip_idea_flow_role(i.company) in ('superadm','diretoria')
 and exists(select 1 from public.cip_memberships m where m.user_id=p.user_id and m.company_id=i.company and m.active)
 order by 2,1
$$;
create or replace function public.cip_idea_triage_record(p_id uuid,p_kind text,p_note text,p_priority text,p_category text,p_assignee uuid)
returns void language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; n text:=trim(coalesce(p_note,''));
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found or i.author=auth.uid() then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_flow_role(i.company);
 if r is null or r not in ('superadm','diretoria','gestor') then raise exception 'idea_forbidden' using errcode='42501';end if;
 if coalesce(p_kind,'') not in ('analise','sugestao','evolucao','parecer','triagem') or char_length(n) not between 2 and 4000 then
  raise exception 'idea_invalid_note';
 end if;
 if p_kind='triagem' then
  if r='gestor' then raise exception 'idea_forbidden' using errcode='42501';end if;
  if coalesce(p_priority,'') not in ('baixa','normal','alta','urgente') or char_length(trim(coalesce(p_category,''))) not between 1 and 100 then
   raise exception 'idea_invalid_routing';
  end if;
  if p_assignee is not null and not exists(select 1 from public.cip_idea_triage_people(p_id) p where p.user_id=p_assignee) then raise exception 'idea_invalid_assignee';end if;
 elsif p_priority is not null or p_category is not null or p_assignee is not null then raise exception 'idea_invalid_routing';end if;
 insert into public.cip_idea_triage_events(idea_id,actor,kind,note,priority,category,assignee)
 values(p_id,auth.uid(),p_kind,n,p_priority,trim(p_category),p_assignee);
end;$$;
create or replace function public.cip_idea_interact(p_id uuid,p_kind text,p_message text)
returns void language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; msg text:=trim(coalesce(p_message,''));
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found or i.author=auth.uid() then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_flow_role(i.company);
 if r is null or r not in ('superadm','diretoria','gestor') then raise exception 'idea_forbidden' using errcode='42501';end if;
 if p_kind='relevancia' and msg in ('baixa','media','alta') then
  if i.relevance is not distinct from msg then return;end if;
  update public.cip_team_ideas set relevance=msg where id=p_id;
 elsif p_kind='agradecimento' and msg='' then
  msg:='Obrigado por compartilhar sua ideia e contribuir para melhorar nossa operação!';
 elsif coalesce(p_kind,'') not in ('resposta','agradecimento') or char_length(msg) not between 2 and 1000 then
  raise exception 'idea_invalid_note';
 end if;
 insert into public.cip_idea_events(idea_id,actor,kind,message) values(p_id,auth.uid(),p_kind,msg);
end;$$;

create function public.cip_idea_workflow(p_id uuid)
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
 where staff and e.idea_id=i.id and (r in ('diretoria','superadm') or e.actor=auth.uid() or e.assignee=auth.uid())
 ) x;
 return jsonb_build_object('events',items,'stage',i.stage,'revision',i.flow_revision,'role',r,
  'idea',jsonb_build_object('title',i.title,'description',i.description,'category',i.category),'canEdit',i.stage<>'implantada' and
  ((i.author=auth.uid() and i.stage='recebida') or
  (staff and (r in ('diretoria','superadm') or i.stage in ('recebida','em_analise')))),
  'canReview', staff, 'canRoute',staff and r in ('diretoria','superadm'));
end;$$;
revoke all on function public.cip_idea_edit(uuid,integer,text,text,text),public.cip_idea_progress(uuid,text,text,text),public.cip_idea_workflow(uuid) from public,anon,authenticated;
grant execute on function public.cip_idea_edit(uuid,integer,text,text,text),public.cip_idea_progress(uuid,text,text,text),public.cip_idea_workflow(uuid) to authenticated;
