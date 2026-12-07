-- Deliberate, role-scoped Doquita requests. No integration with Telegram or public ideas.
create table public.cip_idea_ai_drafts(
 id uuid primary key default gen_random_uuid(),
 idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
 actor uuid not null,
 revision integer not null,
 include_attachments boolean not null,
 state text not null default 'solicitada' check(state in('solicitada','em_analise','pronta','precisa_revisao','revisada')),
 result jsonb,
 note text,
 requested_at timestamptz not null default now(),
 finished_at timestamptz,
 reviewed_at timestamptz,
 reviewed_by uuid,
 check(result is null or (jsonb_typeof(result)='object' and pg_column_size(result)<=18000))
);
create index cip_idea_ai_drafts_idea on public.cip_idea_ai_drafts(idea_id,requested_at desc);
create index cip_idea_ai_drafts_actor on public.cip_idea_ai_drafts(actor,requested_at desc);
alter table public.cip_idea_ai_drafts enable row level security;
revoke all on public.cip_idea_ai_drafts from public,anon,authenticated;

create function public.cip_idea_ai_latest(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; draft public.cip_idea_ai_drafts;
begin
 select * into i from public.cip_team_ideas where id=p_id;
 r:=public.cip_idea_flow_role(i.company);
 if not found or r is null or r not in('gestor','diretoria','superadm') or i.author=auth.uid() then
  raise exception 'idea_forbidden' using errcode='42501';
 end if;
 select * into draft from public.cip_idea_ai_drafts where idea_id=i.id and (r in ('diretoria','superadm') or actor=auth.uid()) order by requested_at desc,id desc limit 1;
 if draft.id is null then return jsonb_build_object('state','sem_solicitacao');end if;
 return jsonb_build_object('id',draft.id,'state',case when draft.state in('solicitada','em_analise') and draft.requested_at<now()-interval '5 minutes' then 'precisa_revisao' else draft.state end,
  'requested_at',draft.requested_at,'result',draft.result,'reason',case when draft.state in('solicitada','em_analise') and draft.requested_at<now()-interval '5 minutes' then 'processing_timeout' else null end,
  'stale',draft.revision is distinct from i.flow_revision,'can_review',draft.revision=i.flow_revision and draft.result is not null and draft.state in('pronta','precisa_revisao'));
end;$$;
create function public.cip_idea_ai_begin(p_id uuid,p_include boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; r text; request_id uuid; files jsonb;
begin
 if p_include is null then raise exception 'idea_invalid_request';end if;
 select * into i from public.cip_team_ideas where id=p_id;
 r:=public.cip_idea_flow_role(i.company);
 if not found or r is null or r not in('gestor','diretoria','superadm') or i.author=auth.uid() then
  raise exception 'idea_forbidden' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('cip-idea-ai:'||auth.uid()::text,0));
 perform pg_advisory_xact_lock(hashtextextended('cip-idea-ai-idea:'||i.id::text,0));
 if exists(select 1 from public.cip_idea_ai_drafts where idea_id=i.id and state in('solicitada','em_analise') and requested_at>now()-interval '5 minutes')
 or (select count(*) from public.cip_idea_ai_drafts where actor=auth.uid() and requested_at>now()-interval '1 hour')>=5 then
  raise exception 'idea_ai_rate_limit';
 end if;
 select coalesce(jsonb_agg(right(o.name,strpos(reverse(o.name),'/')-1) order by o.name),'[]'::jsonb) into files
 from storage.objects o where o.bucket_id='cip-idea-files' and split_part(o.name,'/',1)=i.id::text
 and split_part(o.name,'/',2) in('jpg','png','webp','pdf','docx','mp3','m4a','ogg','wav','webm')
 and split_part(o.name,'/',3)='' and right(o.name,1)<>'/';
 insert into public.cip_idea_ai_drafts(idea_id,actor,revision,include_attachments) values(i.id,auth.uid(),i.flow_revision,p_include) returning id into request_id;
 return jsonb_build_object('id',request_id,'idea_id',i.id,'title',i.title,'description',i.description,'category',i.category,'files',files);
end;$$;

-- The service credential is only used by the processor, never supplied by the browser.
create function public.cip_idea_ai_finish(p_request uuid,p_state text,p_result jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_state,'') not in('em_analise','pronta','precisa_revisao') then raise exception 'idea_invalid_request';end if;
 if (p_state='em_analise' and p_result is not null) or
  (p_state in('pronta','precisa_revisao') and (p_result is null or jsonb_typeof(p_result)<>'object' or pg_column_size(p_result)>18000))
 then raise exception 'idea_invalid_request';end if;
 update public.cip_idea_ai_drafts set state=p_state,result=p_result,finished_at=case when p_state='em_analise' then null else now() end
 where id=p_request and (state='solicitada' or (state='em_analise' and p_state<>'em_analise'));
 if not found then raise exception 'idea_invalid_request';end if;
end;$$;
create function public.cip_idea_ai_review(p_id uuid,p_request uuid,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare i public.cip_team_ideas; d public.cip_idea_ai_drafts; r text; n text:=trim(coalesce(p_note,''));
begin
 select * into i from public.cip_team_ideas where id=p_id for update;
 r:=public.cip_idea_flow_role(i.company);
 if not found or r is null or r not in('gestor','diretoria','superadm') or i.author=auth.uid() then
  raise exception 'idea_forbidden' using errcode='42501';
 end if;
 select * into d from public.cip_idea_ai_drafts where id=p_request and idea_id=i.id for update;
 if not found or (r='gestor' and d.actor<>auth.uid()) or d.result is null or d.state not in('pronta','precisa_revisao') then raise exception 'idea_invalid_request';end if;
 if d.revision is distinct from i.flow_revision or exists(select 1 from public.cip_idea_ai_drafts newer where newer.idea_id=i.id and newer.requested_at>d.requested_at) then
  raise exception 'idea_refresh_required';
 end if;
 if char_length(n) not between 10 and 3900 then raise exception 'idea_invalid_note';end if;
 perform public.cip_idea_triage_record(p_id,'analise','Análise Doquita revisada por responsável no CIP:'||chr(10)||n,null,null,null);
 update public.cip_idea_ai_drafts set state='revisada',note=n,reviewed_at=now(),reviewed_by=auth.uid() where id=d.id;
end;$$;
revoke all on function public.cip_idea_ai_latest(uuid),public.cip_idea_ai_begin(uuid,boolean),public.cip_idea_ai_review(uuid,uuid,text),public.cip_idea_ai_finish(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.cip_idea_ai_latest(uuid),public.cip_idea_ai_begin(uuid,boolean),public.cip_idea_ai_review(uuid,uuid,text) to authenticated;
grant execute on function public.cip_idea_ai_finish(uuid,text,jsonb) to service_role;
