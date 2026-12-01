create table public.cip_idea_triage_events (
 id bigint generated always as identity primary key,
 idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
 actor uuid not null,
 kind text not null check(kind in ('analise','sugestao','evolucao','parecer','triagem')),
 note text not null check(char_length(note) between 2 and 4000),
 priority text check(priority in ('baixa','normal','alta','urgente')),
 category text,
 assignee uuid,
 created_at timestamptz not null default now()
);
create index cip_idea_triage_timeline on public.cip_idea_triage_events(idea_id,id);
alter table public.cip_idea_triage_events enable row level security;
revoke all on public.cip_idea_triage_events from public,anon,authenticated;
grant select on public.cip_idea_triage_events to authenticated;
create policy cip_triage_management_read on public.cip_idea_triage_events for select to authenticated using (
 exists(select 1 from public.cip_team_ideas i join public.cip_profiles p on p.user_id=(select auth.uid())
 where i.id=idea_id and p.active and (p.role in ('superadm','diretoria') or (p.role='gestor' and assignee=p.user_id)))
);
create function public.cip_idea_triage_people(p_id uuid)
returns table(user_id uuid,label text) language sql stable security definer set search_path='' as $$
 select p.user_id,coalesce(nullif(trim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),''),d.email,p.role)
 from public.cip_team_ideas i join public.cip_profiles p on p.active and p.role in ('diretoria','gestor')
 left join public.cip_directory d on d.user_id=p.user_id
 where i.id=p_id and exists(select 1 from public.cip_profiles a where a.user_id=auth.uid() and a.active and a.role='superadm')
 and exists(select 1 from public.cip_memberships m where m.user_id=p.user_id and m.company_id=i.company and m.active)
 order by 2,1;
$$;
create function public.cip_idea_triage_record(p_id uuid,p_kind text,p_note text,p_priority text,p_category text,p_assignee uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.cip_profiles where user_id=auth.uid() and active and role='superadm')
 or not exists(select 1 from public.cip_team_ideas where id=p_id) then raise exception 'Acesso indisponível'; end if;
 if p_kind='triagem' then
  if p_priority is null or nullif(trim(p_category),'') is null or char_length(p_category)>100 then raise exception 'Informe prioridade e categoria'; end if;
  if p_assignee is not null and not exists(select 1 from public.cip_idea_triage_people(p_id) p where p.user_id=p_assignee) then raise exception 'Responsável indisponível'; end if;
 elsif p_priority is not null or p_category is not null or p_assignee is not null then raise exception 'Ação inválida'; end if;
 insert into public.cip_idea_triage_events(idea_id,actor,kind,note,priority,category,assignee)
 values(p_id,auth.uid(),p_kind,trim(p_note),p_priority,trim(p_category),p_assignee);
end;$$;
revoke all on function public.cip_idea_triage_people(uuid),public.cip_idea_triage_record(uuid,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.cip_idea_triage_people(uuid),public.cip_idea_triage_record(uuid,text,text,text,text,uuid) to authenticated;