create table public.cip_team_ideas (
 id uuid primary key default gen_random_uuid(),
 company text not null check(company in ('shopping_prohospital','distribuidora_prohospital')),
 author uuid not null default auth.uid(),
 title text not null check(char_length(trim(title)) between 5 and 120),
 description text not null check(char_length(trim(description)) between 15 and 2500),
 category text not null check(category in ('dica','ideia','melhoria','oportunidade')),
 stage text not null default 'recebida' check(stage in ('recebida','em_analise','validada','implantada')),
 impact text check(char_length(impact)<=500),
 created_at timestamptz not null default now()
);
alter table public.cip_team_ideas enable row level security;
revoke all on public.cip_team_ideas from public, anon, authenticated;
grant select on public.cip_team_ideas to authenticated;
grant insert(company,title,description,category) on public.cip_team_ideas to authenticated;
create policy idea_read on public.cip_team_ideas for select to authenticated using (public.cip_can_access(company));
create policy idea_submit on public.cip_team_ideas for insert to authenticated with check (author=(select auth.uid()) and public.cip_can_access(company));
create index cip_team_ideas_company_created on public.cip_team_ideas(company,created_at desc);

create function public.cip_idea_review(p_id uuid,p_stage text,p_impact text)
returns void language plpgsql security definer set search_path='' as $$
begin
 update public.cip_team_ideas i set stage=p_stage,impact=nullif(trim(p_impact),'')
 where id=p_id and author<>auth.uid() and public.cip_can_access(i.company)
 and exists(select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and
 (p.role in ('diretoria','superadm') or exists(select 1 from public.cip_memberships m
 where m.user_id=p.user_id and m.company_id=i.company and m.active and m.role='gestor')))
 and ((i.stage='recebida' and p_stage='em_analise') or (i.stage='em_analise' and p_stage='validada')
 or (i.stage='validada' and p_stage='implantada'))
 and (p_stage='em_analise' or char_length(trim(p_impact)) between 10 and 500);
 if not found then raise exception 'Revisão indisponível'; end if;
end; $$;
revoke all on function public.cip_idea_review(uuid,text,text) from public,anon;
grant execute on function public.cip_idea_review(uuid,text,text) to authenticated;