create table public.cip_idea_events (
 id bigint generated always as identity primary key,
 idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
 actor uuid not null,
 kind text not null check(kind in ('resposta','agradecimento','relevancia','etapa')),
 message text not null,
 created_at timestamptz not null default now()
);
create index cip_idea_events_idea_id on public.cip_idea_events(idea_id,id);
alter table public.cip_idea_events enable row level security;
revoke all on public.cip_idea_events from public,anon,authenticated;
grant select on public.cip_idea_events to authenticated;
create policy cip_idea_events_read on public.cip_idea_events for select to authenticated
using (exists(select 1 from public.cip_team_ideas i where i.id=idea_id));
alter table public.cip_team_ideas add column relevance text check(relevance in ('baixa','media','alta'));
create function public.cip_idea_author_labels(p_ids uuid[])
returns table (idea_id uuid, author_label text)
language sql stable security definer set search_path='' as $$
 select i.id,coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'),''),d.email,u.email,'Autor sem identificação')
 from public.cip_team_ideas i left join public.cip_directory d on d.user_id=i.author
 left join auth.users u on u.id=i.author
 where i.id=any(p_ids) and cardinality(p_ids)<=100 and public.cip_can_access(i.company)
 and (i.author=auth.uid() or exists(select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and p.role in ('superadm','diretoria','gestor')));
$$;
create function public.cip_idea_interact(p_id uuid,p_kind text,p_message text)
returns void language plpgsql security definer set search_path='' as $$
declare
 i public.cip_team_ideas;
 msg text := trim(coalesce(p_message,''));
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 if not found or not public.cip_can_access(i.company) or not exists(
 select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and p.role in ('superadm','diretoria','gestor')
 ) then raise exception 'Acesso indisponível'; end if;
 if i.author=auth.uid() then raise exception 'Ação indisponível para o autor'; end if;
 if p_kind='relevancia' and msg in ('baixa','media','alta') then
  update public.cip_team_ideas set relevance=msg where id=p_id;
 elsif p_kind='agradecimento' and msg='' then
  msg:='Obrigado por compartilhar sua ideia e contribuir para melhorar nossa operação!';
 elsif p_kind not in ('resposta','agradecimento') or char_length(msg) not between 2 and 1000 then
  raise exception 'Interação inválida';
 end if;
 insert into public.cip_idea_events(idea_id,actor,kind,message) values(p_id,auth.uid(),p_kind,msg);
end;
$$;
create function public.cip_log_idea_stage() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null then
  insert into public.cip_idea_events(idea_id,actor,kind,message)
   values(new.id,auth.uid(),'etapa',new.stage);
 end if;
 return new;
end;
$$;
create trigger cip_log_idea_stage after update of stage on public.cip_team_ideas
for each row when(old.stage is distinct from new.stage) execute function public.cip_log_idea_stage();
revoke all on function public.cip_idea_author_labels(uuid[]),public.cip_idea_interact(uuid,text,text),public.cip_log_idea_stage() from public,anon,authenticated;
grant execute on function public.cip_idea_author_labels(uuid[]),public.cip_idea_interact(uuid,text,text) to authenticated;