create or replace function public.cip_idea_triage_record(p_id uuid,p_kind text,p_note text,p_priority text,p_category text,p_assignee uuid)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(
  select 1 from public.cip_team_ideas i
  join public.cip_profiles p on p.user_id=auth.uid() and p.active
  where i.id=p_id and (p.role='superadm' or (
   p.role='diretoria' and p_kind in ('analise','sugestao','evolucao','parecer') and exists (
    select 1 from public.cip_memberships m
    where m.user_id=p.user_id and m.company_id=i.company and m.active
   )
  ))
 ) then raise exception 'Acesso indisponível'; end if;
 if p_kind='triagem' then
  if p_priority is null or nullif(trim(p_category),'') is null or char_length(p_category)>100 then raise exception 'Informe prioridade e categoria'; end if;
  if p_assignee is not null and not exists(select 1 from public.cip_idea_triage_people(p_id) p where p.user_id=p_assignee) then raise exception 'Responsável indisponível'; end if;
 elsif p_priority is not null or p_category is not null or p_assignee is not null then raise exception 'Ação inválida'; end if;
 insert into public.cip_idea_triage_events(idea_id,actor,kind,note,priority,category,assignee)
 values(p_id,auth.uid(),p_kind,trim(p_note),p_priority,trim(p_category),p_assignee);
end;$$;

-- Read only the generated audio summary. Raw transcripts and job internals stay private.
create function public.cip_idea_audio_brief(p_id uuid)
returns table(summary text)
language sql stable security definer set search_path='' as $$
 select j.summary
 from public.cip_idea_voice_jobs j
 join public.cip_team_ideas i on i.id=j.idea_id
 join public.cip_profiles p on p.user_id=auth.uid() and p.active
 where i.id=p_id and nullif(trim(j.summary),'') is not null and (
  p.role='superadm' or (
   p.role in ('diretoria','gestor') and exists (
    select 1 from public.cip_memberships m
    where m.user_id=p.user_id and m.company_id=i.company and m.active
   )
  )
 )
 order by j.created_at desc,j.object_name
 limit 1;
$$;
revoke all on function public.cip_idea_audio_brief(uuid) from public,anon,authenticated;
grant execute on function public.cip_idea_audio_brief(uuid) to authenticated;
