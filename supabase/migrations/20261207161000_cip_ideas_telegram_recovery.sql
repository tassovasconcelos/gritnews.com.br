-- Restore missing protocol notices only to the viewer's verified private chat.
-- Substantive briefs/blobs remain human-reviewed, revision- and recipient-bound.
alter table private.cip_idea_alert_documents
 alter column object_id drop not null,alter column object_updated_at drop not null,
 add column brief text,add column idea_revision integer,
 add constraint cip_idea_alert_package_content check (
 (object_id is null)=(object_updated_at is null)
 and (object_id is not null or brief is not null)
 and (brief is null or char_length(brief) between 15 and 600));

create or replace function private.cip_enqueue_idea_alert(p_idea uuid,p_kind text,p_key text)
returns void language sql security definer set search_path='' as $$
 insert into private.cip_idea_alerts(idea_id,user_id,company,event_key,kind,pref_revision,destination,binding_at,run_after)
 select i.id,p.user_id,i.company,p_key,p_kind,p.revision,b.chat_id,b.binding_at,now()+interval '10 seconds'
 from public.cip_team_ideas i
 join private.cip_idea_alert_preferences p on p.company=i.company
 cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
 where i.id=p_idea and (p_kind<>'file' or p.file_links)
 on conflict(idea_id,user_id,event_key) do nothing;
$$;

create or replace function private.cip_idea_alert_releasable_file(p_idea uuid,p_object uuid default null)
returns table(object_id uuid,object_name text,object_updated_at timestamptz)
language sql stable security definer set search_path='' as $$
 select o.id,o.name,o.updated_at
 from public.cip_team_ideas i
 join storage.buckets b on b.id='cip-idea-files' and not b.public
 join storage.objects o on o.bucket_id=b.id and split_part(o.name,'/',1)=i.id::text
 where i.id=p_idea and (p_object is null or o.id=p_object)
  and o.name~'^[a-f0-9-]{36}/(pdf|jpg|png|webp|docx|mp3|m4a|ogg|wav|webm)$' and o.updated_at is not null
  and coalesce(o.metadata->>'size','')~'^[0-9]{1,8}$'
  and case when coalesce(o.metadata->>'size','')~'^[0-9]{1,8}$' then (o.metadata->>'size')::integer between 1 and 10485760 else false end;
$$;

create or replace function public.cip_idea_alert_document_options(p_idea uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c text;
begin
 if auth.uid() is null or not public.cip_has_current_activation_session() or not exists(select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and p.excluded_at is null and p.role='superadm')
 then raise exception 'Superadmin required' using errcode='42501';end if;
 select company into c from public.cip_team_ideas where id=p_idea;
 if not found then return jsonb_build_object('eligible',false,'files','[]'::jsonb,'recipients','[]'::jsonb);end if;
 return jsonb_build_object('eligible',true,
  'files',coalesce((select jsonb_agg(jsonb_build_object('id',f.object_id,'format',split_part(f.object_name,'/',2)) order by f.object_name)
    from private.cip_idea_alert_releasable_file(p_idea) f),'[]'::jsonb),
  'recipients',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,
    'label',coalesce(nullif(trim(concat_ws(' ',u.work_profile->>'first_name',u.work_profile->>'last_name')),''),d.email,'Conta CIP verificada')) order by p.user_id)
    from private.cip_idea_alert_preferences p join public.cip_profiles u on u.user_id=p.user_id
    left join public.cip_directory d on d.user_id=p.user_id
    cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) v
    where p.company=c and p.file_delivery),'[]'::jsonb));
end;$$;

create or replace function public.cip_idea_alert_begin(p_job uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.cip_idea_alerts; i public.cip_team_ideas; file_ok boolean;
begin
 select * into j from private.cip_idea_alerts where id=p_job and lease=p_lease and state='leased' and lease_until>now() for update;
 if not found then return null;end if;
 select * into i from public.cip_team_ideas where id=j.idea_id and company=j.company;
 if not found or not exists(select 1 from private.cip_idea_alert_preferences p
  cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
  where p.user_id=j.user_id and p.company=j.company and p.revision=j.pref_revision
    and b.chat_id=j.destination and b.binding_at=j.binding_at and (j.kind<>'file' or p.file_links) and (j.kind<>'document' or p.file_delivery)) then
  update private.cip_idea_alerts set state='suppressed',result_code='recipient_ineligible' where id=p_job;return null;
 end if;
 file_ok:=exists(select 1 from private.cip_idea_alert_preferences p where p.user_id=j.user_id and p.company=j.company and p.file_links)
  and exists(select 1 from storage.buckets b where b.id='cip-idea-files' and not b.public)
  and exists(select 1 from storage.objects o where o.bucket_id='cip-idea-files'
   and o.name~'^[a-f0-9-]{36}/(jpg|png|webp|pdf|docx|mp3|m4a|ogg|wav|webm)$' and split_part(o.name,'/',1)=i.id::text);
 if j.kind='file' and not file_ok then
   update private.cip_idea_alerts set state='suppressed',result_code='file_unavailable' where id=p_job;return null;
 end if;
 update private.cip_idea_alerts set state='sending',attempts=attempts+1,lease_until=now()+interval '2 minutes' where id=p_job;
 return jsonb_build_object('chat',j.destination,'company',j.company,'kind',j.kind,'protocol',i.protocol,'file_link',file_ok,'stage',i.stage,'category',i.category);
end;$$;


create or replace function public.cip_idea_alert_document_material(p_job uuid,p_lease uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('object_name',f.object_name,'brief',d.brief)
 from private.cip_idea_alerts a join private.cip_idea_alert_documents d on d.alert_id=a.id
 join private.cip_idea_alert_preferences p on p.user_id=a.user_id and p.company=a.company and p.revision=a.pref_revision
 join public.cip_team_ideas i on i.id=a.idea_id and i.company=a.company
 join public.cip_profiles approver on approver.user_id=d.approved_by and approver.active and approver.excluded_at is null and approver.role='superadm'
 cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
 left join lateral private.cip_idea_alert_releasable_file(a.idea_id,d.object_id) f on d.object_id is not null
 where a.id=p_job and a.lease=p_lease and a.state='sending' and a.kind='document' and a.lease_until>now()
  and p.file_delivery and b.chat_id=a.destination and b.binding_at=a.binding_at and (d.idea_revision is null or d.idea_revision=i.flow_revision)
  and (d.object_id is null or f.object_updated_at=d.object_updated_at);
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
  if coalesce(p_priority,'') not in ('baixa','normal','alta','urgente') or char_length(trim(coalesce(p_category,''))) not between 1 and 100 then
   raise exception 'idea_invalid_routing';
  end if;
  if p_assignee is not null and not exists(select 1 from public.cip_idea_triage_people(p_id) p where p.user_id=p_assignee) then raise exception 'idea_invalid_assignee';end if;
 elsif p_priority is not null or p_category is not null or p_assignee is not null then raise exception 'idea_invalid_routing';end if;
 insert into public.cip_idea_triage_events(idea_id,actor,kind,note,priority,category,assignee)
 values(p_id,auth.uid(),p_kind,n,p_priority,trim(p_category),p_assignee);
end;$$;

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
  'canReview', staff, 'canRoute',staff);
end;$$;


create or replace function public.cip_idea_triage_people(p_id uuid)
returns table(user_id uuid,label text) language sql stable security definer set search_path='' as $$
 select user_id,label from public.cip_idea_followup_people(p_id)
$$;

create function public.cip_idea_alert_recover(p_company text) returns integer
language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); pref private.cip_idea_alert_preferences; b record; cnt integer;
begin
 if actor is null or not public.cip_has_current_activation_session()
  or p_company not in('shopping_prohospital','distribuidora_prohospital') then raise exception 'idea_forbidden' using errcode='42501';end if;
 select * into pref from private.cip_idea_alert_preferences where user_id=actor and company=p_company;
 if not found then raise exception 'Private alerts must be enabled' using errcode='42501';end if;
 select * into b from private.cip_idea_alert_bound(actor,p_company);
 if not found then raise exception 'Verified private chat required' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('idea-recover:'||actor::text,0));
 insert into private.cip_idea_alerts(idea_id,user_id,company,event_key,kind,pref_revision,destination,binding_at)
 select i.id,actor,p_company,'new','new',pref.revision,b.chat_id,b.binding_at
 from public.cip_team_ideas i where i.company=p_company and i.created_at>=now()-interval '7 days'
 and not exists(select 1 from private.cip_idea_alerts q where q.idea_id=i.id and q.user_id=actor and q.event_key='new')
 order by i.created_at,i.id limit 50
 on conflict(idea_id,user_id,event_key) do nothing;
 get diagnostics cnt=row_count;
 return cnt;
end;$$;

create function public.cip_idea_alert_release_package(p_idea uuid,p_object uuid,p_user uuid,p_brief text,p_confirm boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); i public.cip_team_ideas; object_id uuid; object_version timestamptz;
 p private.cip_idea_alert_preferences; b record;j uuid; note text:=nullif(trim(coalesce(p_brief,'')),'');
begin
 if actor is null or not public.cip_has_current_activation_session() or p_confirm is distinct from true
 or not exists(select 1 from public.cip_profiles u where u.user_id=actor and u.active and u.excluded_at is null and u.role='superadm')
 then raise exception 'Explicit superadmin approval required' using errcode='42501';end if;
 select * into i from public.cip_team_ideas where id=p_idea for share;
 if not found or (note is null and p_object is null) or (note is not null and char_length(note) not between 15 and 600)
 then raise exception 'Reviewed brief or attachment required';end if;
 if note ~* '(https?://|[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}|[0-9]{3}[.]?[0-9]{3}[.]?[0-9]{3}[- ]?[0-9]{2})'
 then raise exception 'Remove links and personal identifiers';end if;
 if p_object is not null then
  select f.object_id,f.object_updated_at into object_id,object_version from private.cip_idea_alert_releasable_file(p_idea,p_object) f;
  if not found then raise exception 'Attachment unavailable';end if;
 end if;
 select * into p from private.cip_idea_alert_preferences where user_id=p_user and company=i.company and file_delivery;
 if not found then raise exception 'Recipient has not opted in' using errcode='42501';end if;
 select * into b from private.cip_idea_alert_bound(p_user,i.company);
 if not found then raise exception 'Verified private chat required' using errcode='42501';end if;
 insert into private.cip_idea_alerts(idea_id,user_id,company,event_key,kind,pref_revision,destination,binding_at)
 values(p_idea,p.user_id,i.company,'pack:'||coalesce(object_id::text,'brief')||':'||coalesce(object_version::text,'')||':'||i.flow_revision||':'||md5(coalesce(note,'')),'document',p.revision,b.chat_id,b.binding_at)
 on conflict(idea_id,user_id,event_key) do nothing returning id into j;
 if j is null then return false;end if;
 insert into private.cip_idea_alert_documents(alert_id,object_id,object_updated_at,approved_by,brief,idea_revision)
 values(j,object_id,object_version,actor,note,i.flow_revision);
 return true;
end;$$;
revoke all on function public.cip_idea_alert_recover(text),public.cip_idea_alert_release_package(uuid,uuid,uuid,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_recover(text),public.cip_idea_alert_release_package(uuid,uuid,uuid,text,boolean) to authenticated;
