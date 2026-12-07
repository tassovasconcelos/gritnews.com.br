-- One current follow-up per idea; every assignment, revision and completion
-- stays in the existing protocol timeline. No automatic external delivery.
create table public.cip_idea_followups(
 idea_id uuid primary key references public.cip_team_ideas(id) on delete cascade,
 responsible uuid not null,
 next_step text not null check(char_length(next_step) between 10 and 500),
 due_on date not null,
 updated_at timestamptz not null default now(),
 version integer not null default 1 check(version>0),
 closed_at timestamptz
);
alter table public.cip_idea_followups enable row level security;
revoke all on public.cip_idea_followups from public,anon,authenticated;
grant select on public.cip_idea_followups to authenticated;
create policy cip_followup_staff_select on public.cip_idea_followups for select to authenticated using(
 exists(select 1 from public.cip_team_ideas i where i.id=idea_id and public.cip_idea_group_role(i.company) is not null)
);

create function public.cip_idea_followup_people(p_id uuid)
returns table(user_id uuid,label text) language sql stable security definer set search_path='' as $$
 select p.user_id,coalesce(nullif(trim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),''),d.email,
   'Equipe · '||p.role||' · '||left(p.user_id::text,6))
 from public.cip_team_ideas i join public.cip_profiles p on p.active and p.role in('superadm','diretoria','gestor')
 left join public.cip_directory d on d.user_id=p.user_id
 where i.id=p_id and i.author<>(select auth.uid()) and public.cip_idea_group_role(i.company) is not null
   and (p.role='superadm' or (i.company in ('shopping_prohospital','distribuidora_prohospital')
     and (p.pilot_modules is null or 'ideias'=any(p.pilot_modules))
     and exists(select 1 from public.cip_memberships m where m.user_id=p.user_id and m.active and m.role=p.role
       and m.company_id in ('shopping_prohospital','distribuidora_prohospital'))))
 order by 2,1
$$;

create function public.cip_idea_followup(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i public.cip_team_ideas; f public.cip_idea_followups; role_now text; can_manage boolean; person text;
begin
 select * into i from public.cip_team_ideas where id=p_id;
 if not found then raise exception 'idea_forbidden' using errcode='42501';end if;
 role_now:=public.cip_idea_flow_role(i.company);
 can_manage:=coalesce(role_now in ('superadm','diretoria','gestor') and i.author<>auth.uid(),false);
 if role_now is null or (not can_manage and i.author<>auth.uid()) then raise exception 'idea_forbidden' using errcode='42501';end if;
 select * into f from public.cip_idea_followups where idea_id=p_id;
 if not found then return jsonb_build_object('can_manage',can_manage,'version',0);end if;
 if can_manage then
  select label into person from public.cip_idea_followup_people(p_id) where user_id=f.responsible;
 end if;
 return jsonb_build_object('can_manage',can_manage,'next_step',f.next_step,'due_on',f.due_on,
   'closed',f.closed_at is not null,'overdue',f.closed_at is null and f.due_on<(now() at time zone 'America/Sao_Paulo')::date,
   'version',f.version,'responsible',case when can_manage then f.responsible end,'responsible_label',person);
end;$$;

create function public.cip_idea_followup_save(p_id uuid,p_version integer,p_responsible uuid,p_due date,p_step text,p_close boolean)
returns void language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; f public.cip_idea_followups; r text; n text:=trim(coalesce(p_step,'')); person text;
today date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found or i.author=auth.uid() then raise exception 'idea_forbidden' using errcode='42501';end if;
 r:=public.cip_idea_group_role(i.company);
 if r is null then raise exception 'idea_forbidden' using errcode='42501';end if;
 select * into f from public.cip_idea_followups where idea_id=p_id;
 if p_version is distinct from coalesce(f.version,0) then raise exception 'idea_refresh_required';end if;
 if p_close is null or char_length(n) not between 10 and 500 then raise exception 'idea_invalid_note';end if;
 if p_close then
  if f.idea_id is null or f.closed_at is not null or p_due is not null or p_responsible is not null then raise exception 'idea_invalid_followup';end if;
  update public.cip_idea_followups set closed_at=now(),updated_at=now(),version=version+1 where idea_id=p_id;
  insert into public.cip_idea_events(idea_id,actor,kind,message)
   values(p_id,auth.uid(),'resposta','Retorno concluído: '||n);
 else
  if p_due is null or p_due<today or p_due>today+365 then raise exception 'idea_invalid_followup_date';end if;
  select label into person from public.cip_idea_followup_people(p_id) where user_id=p_responsible;
  if not found then raise exception 'idea_invalid_assignee';end if;
  insert into public.cip_idea_followups(idea_id,responsible,next_step,due_on)
   values(p_id,p_responsible,n,p_due)
   on conflict(idea_id) do update set responsible=excluded.responsible,next_step=excluded.next_step,
    due_on=excluded.due_on,updated_at=now(),version=cip_idea_followups.version+1,closed_at=null;
  insert into public.cip_idea_events(idea_id,actor,kind,message)
   values(p_id,auth.uid(),'resposta','Próximo passo: '||n||' · Retorno até '||to_char(p_due,'DD/MM/YYYY'));
  insert into public.cip_idea_triage_events(idea_id,actor,kind,note)
   values(p_id,auth.uid(),'evolucao','Responsável pelo retorno: '||left(person,200)||' · Prazo: '||to_char(p_due,'DD/MM/YYYY'));
 end if;
end;$$;

create index cip_idea_followups_open_due on public.cip_idea_followups(due_on) where closed_at is null;
revoke all on function public.cip_idea_followup_people(uuid),public.cip_idea_followup(uuid),public.cip_idea_followup_save(uuid,integer,uuid,date,text,boolean) from public,anon,authenticated;
grant execute on function public.cip_idea_followup_people(uuid),public.cip_idea_followup(uuid),public.cip_idea_followup_save(uuid,integer,uuid,date,text,boolean) to authenticated;
