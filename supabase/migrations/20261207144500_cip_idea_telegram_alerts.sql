-- Opt-in Telegram delivery for Ideas. This does not change historical voice
-- routing, bot credentials or the privacy of the storage bucket.
create table private.cip_idea_alert_preferences (
 user_id uuid not null references auth.users(id) on delete cascade,
 company text not null references public.cip_companies(id),
 file_links boolean not null default false,
 file_delivery boolean not null default false,
 revision uuid not null default gen_random_uuid(),
 updated_at timestamptz not null default now(),
 primary key(user_id,company)
);
create table private.cip_idea_alerts (
 id uuid primary key default gen_random_uuid(),
 idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 company text not null,
 event_key text not null,
 kind text not null check(kind in ('new','stage','activity','file','document')),
 pref_revision uuid not null,
 destination text not null,
 binding_at timestamptz not null,
 state text not null default 'pending' check(state in ('pending','leased','sending','sent','failed','unknown','suppressed')),
 attempts integer not null default 0,
 lease uuid,
 lease_until timestamptz,
 run_after timestamptz not null default now(),
 result_code text,
 created_at timestamptz not null default now(),
 unique(idea_id,user_id,event_key)
);
create table private.cip_idea_alert_documents (
 alert_id uuid primary key references private.cip_idea_alerts(id) on delete cascade,
 object_id uuid not null,object_updated_at timestamptz not null,
 approved_by uuid not null references auth.users(id)
);
alter table private.cip_idea_alert_documents enable row level security;
revoke all on private.cip_idea_alert_documents from public,anon,authenticated,service_role;
alter table private.cip_idea_alert_preferences enable row level security;
alter table private.cip_idea_alerts enable row level security;
revoke all on private.cip_idea_alert_preferences,private.cip_idea_alerts from public,anon,authenticated,service_role;
create index cip_idea_alert_queue on private.cip_idea_alerts(run_after,id) where state in ('pending','leased');
create index cip_idea_alerts_own on private.cip_idea_alerts(user_id,company,created_at desc);

create function private.cip_idea_alert_bound(p_user uuid,p_company text)
returns table(chat_id text,binding_at timestamptz)
language sql stable security definer set search_path='' as $$
 select b.chat_id,b.created_at
 from public.cip_bot_bindings b join public.cip_profiles p on p.user_id=b.user_id
 where b.user_id=p_user and b.active and b.chat_id=b.telegram_id and b.chat_id~'^[1-9][0-9]{0,19}$'
 and p.active and p.excluded_at is null and p.role in ('superadm','diretoria','gestor')
 and (p.role='superadm' or p.pilot_modules is null or 'ideias'=any(p.pilot_modules))
 and (p.role='superadm' or exists(select 1 from public.cip_memberships m
  where m.user_id=p_user and m.company_id=p_company and m.active));
$$;
revoke all on function private.cip_idea_alert_bound(uuid,text) from public,anon,authenticated,service_role;

create function private.cip_idea_alert_preferences_change(p_company text,p_enabled boolean,p_file_links boolean,p_file_delivery boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); info jsonb;
begin
 if actor is null or not exists(select 1 from public.cip_profiles p where p.user_id=actor and p.active
  and p.excluded_at is null and p.role in ('superadm','diretoria','gestor'))
 then raise exception 'Alert settings unavailable' using errcode='42501';end if;
 if p_enabled is not null then
  if p_company is null or p_company not in ('shopping_prohospital','distribuidora_prohospital') then raise exception 'Invalid company';end if;
  if p_enabled then
   if not exists(select 1 from private.cip_idea_alert_bound(actor,p_company))
   then raise exception 'Verified private Telegram binding required' using errcode='42501';end if;
   insert into private.cip_idea_alert_preferences(user_id,company,file_links,file_delivery)
   values(actor,p_company,coalesce(p_file_links,false),coalesce(p_file_delivery,false))
   on conflict(user_id,company) do update set file_links=excluded.file_links,file_delivery=excluded.file_delivery,revision=gen_random_uuid(),updated_at=now()
   where (cip_idea_alert_preferences.file_links,cip_idea_alert_preferences.file_delivery) is distinct from (excluded.file_links,excluded.file_delivery);
  else
   delete from private.cip_idea_alert_preferences where user_id=actor and company=p_company;
  end if;
 end if;
 select jsonb_build_object('companies',coalesce(jsonb_agg(jsonb_build_object('company',c.id,'eligible',
   exists(select 1 from private.cip_idea_alert_bound(actor,c.id)),'enabled',p.user_id is not null,'file_links',coalesce(p.file_links,false),'file_delivery',coalesce(p.file_delivery,false),
   'sent',coalesce((select count(*) from private.cip_idea_alerts a where a.user_id=actor and a.company=c.id and a.state='sent' and a.created_at>=now()-interval '7 days'),0),
   'attention',coalesce((select count(*) from private.cip_idea_alerts a where a.user_id=actor and a.company=c.id and a.state in ('failed','unknown','sending') and a.created_at>=now()-interval '7 days'),0)) order by c.id),'[]'::jsonb))
 into info from public.cip_companies c left join private.cip_idea_alert_preferences p on p.company=c.id and p.user_id=actor
 where c.id in('shopping_prohospital','distribuidora_prohospital')
 and exists(select 1 from public.cip_profiles u where u.user_id=actor and (u.role='superadm' or
  exists(select 1 from public.cip_memberships m where m.user_id=actor and m.company_id=c.id and m.active)));
 return info;
end;$$;
revoke all on function private.cip_idea_alert_preferences_change(text,boolean,boolean,boolean) from public,anon,authenticated,service_role;
create function public.cip_idea_alert_preferences(p_company text default null,p_enabled boolean default null,p_file_links boolean default false,p_file_delivery boolean default false)
returns jsonb language sql security definer set search_path='' as $$
 select private.cip_idea_alert_preferences_change(p_company,p_enabled,p_file_links,p_file_delivery);
$$;
revoke all on function public.cip_idea_alert_preferences(text,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_preferences(text,boolean,boolean,boolean) to authenticated;

create function private.cip_enqueue_idea_alert(p_idea uuid,p_kind text,p_key text)
returns void language sql security definer set search_path='' as $$
 insert into private.cip_idea_alerts(idea_id,user_id,company,event_key,kind,pref_revision,destination,binding_at,run_after)
 select i.id,p.user_id,i.company,p_key,p_kind,p.revision,b.chat_id,b.binding_at,now()+interval '10 seconds'
 from public.cip_team_ideas i
 join private.cip_idea_alert_preferences p on p.company=i.company
 cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
 where i.id=p_idea and (p_kind<>'file' or (p.file_links and i.stage in ('validada','implantada')))
 on conflict(idea_id,user_id,event_key) do nothing;
$$;
revoke all on function private.cip_enqueue_idea_alert(uuid,text,text) from public,anon,authenticated,service_role;
create function private.cip_idea_alert_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_schema='storage' then
  if new.bucket_id='cip-idea-files' and new.name~'^[a-f0-9-]{36}/(jpg|png|webp|pdf|docx|mp3|m4a|ogg|wav|webm)$'
  and split_part(new.name,'/',1)~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  then perform private.cip_enqueue_idea_alert(split_part(new.name,'/',1)::uuid,'file','file:'||new.id::text);end if;
 elsif tg_table_name='cip_team_ideas' then
  if tg_op='INSERT' then perform private.cip_enqueue_idea_alert(new.id,'new','new');
  elsif old.stage is distinct from new.stage then
   perform private.cip_enqueue_idea_alert(new.id,'stage','stage:'||gen_random_uuid()::text);
  elsif (old.title,old.description,old.category) is distinct from (new.title,new.description,new.category) then
   perform private.cip_enqueue_idea_alert(new.id,'activity','edit:'||gen_random_uuid()::text);end if;
 elsif tg_table_name='cip_idea_events' then
  -- Stage has its own trigger. Do not send private messages from the timeline.
  if new.kind in ('resposta','agradecimento','relevancia') then perform private.cip_enqueue_idea_alert(new.idea_id,'activity','event:'||new.id::text);end if;
 elsif tg_table_name='cip_idea_triage_events' then
  perform private.cip_enqueue_idea_alert(new.idea_id,'activity','triage:'||new.id::text);
 end if;
 return new;
end;$$;
revoke all on function private.cip_idea_alert_event() from public,anon,authenticated,service_role;
create trigger cip_idea_alert_insert after insert on public.cip_team_ideas for each row execute function private.cip_idea_alert_event();
create trigger cip_idea_alert_change after update of title,description,category,stage on public.cip_team_ideas for each row execute function private.cip_idea_alert_event();
create trigger cip_idea_alert_events after insert on public.cip_idea_events for each row execute function private.cip_idea_alert_event();
create trigger cip_idea_alert_triage after insert on public.cip_idea_triage_events for each row execute function private.cip_idea_alert_event();
create trigger cip_idea_alert_file after insert on storage.objects for each row when(new.bucket_id='cip-idea-files') execute function private.cip_idea_alert_event();

-- Only a reviewed, immutable reference to one supported attachment is queued.
create function private.cip_idea_alert_releasable_file(p_idea uuid,p_object uuid default null)
returns table(object_id uuid,object_name text,object_updated_at timestamptz)
language sql stable security definer set search_path='' as $$
 select o.id,o.name,o.updated_at
 from public.cip_team_ideas i
 join storage.buckets b on b.id='cip-idea-files' and not b.public
 join storage.objects o on o.bucket_id=b.id and split_part(o.name,'/',1)=i.id::text
 where i.id=p_idea and i.stage in ('validada','implantada') and (p_object is null or o.id=p_object)
  and o.name~'^[a-f0-9-]{36}/(pdf|jpg|png|webp)$' and o.updated_at is not null
  and coalesce(o.metadata->>'size','')~'^[0-9]{1,7}$'
  and case when coalesce(o.metadata->>'size','')~'^[0-9]{1,7}$' then (o.metadata->>'size')::integer between 1 and 5242880 else false end;
$$;
revoke all on function private.cip_idea_alert_releasable_file(uuid,uuid) from public,anon,authenticated,service_role;
create function public.cip_idea_alert_document_options(p_idea uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c text;
begin
 if auth.uid() is null or not exists(select 1 from public.cip_profiles p where p.user_id=auth.uid() and p.active and p.excluded_at is null and p.role='superadm')
 then raise exception 'Superadmin required' using errcode='42501';end if;
 select company into c from public.cip_team_ideas where id=p_idea and stage in ('validada','implantada');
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
create function public.cip_idea_alert_release_document(p_idea uuid,p_object uuid,p_user uuid,p_confirm boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); c text; f record; p private.cip_idea_alert_preferences; b record;j uuid;
begin
 if actor is null or p_idea is null or p_object is null or p_user is null or p_confirm is distinct from true or not exists(select 1 from public.cip_profiles u where u.user_id=actor and u.active and u.excluded_at is null and u.role='superadm')
 then raise exception 'Explicit superadmin approval required' using errcode='42501';end if;
 select company into c from public.cip_team_ideas where id=p_idea and stage in ('validada','implantada');
 if not found then raise exception 'Approved idea required';end if;
 select * into f from private.cip_idea_alert_releasable_file(p_idea,p_object);
 if not found then raise exception 'Attachment unavailable';end if;
 select * into p from private.cip_idea_alert_preferences where user_id=p_user and company=c and file_delivery;
 if not found then raise exception 'Recipient has not opted into files';end if;
 select * into b from private.cip_idea_alert_bound(p_user,c);
 if not found then raise exception 'Verified private Telegram binding required';end if;
 insert into private.cip_idea_alerts(idea_id,user_id,company,event_key,kind,pref_revision,destination,binding_at)
 values(p_idea,p.user_id,c,'document:'||f.object_id::text||':'||f.object_updated_at::text,'document',p.revision,b.chat_id,b.binding_at)
 on conflict(idea_id,user_id,event_key) do nothing returning id into j;
 if j is null then return false;end if;
 insert into private.cip_idea_alert_documents(alert_id,object_id,object_updated_at,approved_by)
 values(j,f.object_id,f.object_updated_at,actor);
 return true;
end;$$;
revoke all on function public.cip_idea_alert_document_options(uuid),public.cip_idea_alert_release_document(uuid,uuid,uuid,boolean)
 from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_document_options(uuid),public.cip_idea_alert_release_document(uuid,uuid,uuid,boolean) to authenticated;

create function public.cip_idea_alert_document_material(p_job uuid,p_lease uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('object_name',f.object_name)
 from private.cip_idea_alerts a join private.cip_idea_alert_documents d on d.alert_id=a.id
 join private.cip_idea_alert_preferences p on p.user_id=a.user_id and p.company=a.company and p.revision=a.pref_revision
 join public.cip_team_ideas i on i.id=a.idea_id and i.company=a.company
 join public.cip_profiles approver on approver.user_id=d.approved_by and approver.active and approver.excluded_at is null and approver.role='superadm'
 cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
 cross join lateral private.cip_idea_alert_releasable_file(a.idea_id,d.object_id) f
 where a.id=p_job and a.lease=p_lease and a.state='sending' and a.kind='document' and a.lease_until>now()
  and p.file_delivery and b.chat_id=a.destination and b.binding_at=a.binding_at and f.object_updated_at=d.object_updated_at;
$$;
revoke all on function public.cip_idea_alert_document_material(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_document_material(uuid,uuid) to service_role;

create function public.cip_idea_alert_claim()
returns table(id uuid,lease uuid) language plpgsql security definer set search_path='' as $$
begin
 -- A lease never authorizes external I/O; expired leased jobs can be retried.
 -- A sending job might already have left the worker; never send it again.
 update private.cip_idea_alerts a set state='unknown',result_code='delivery_unconfirmed'
 where a.state='sending' and a.lease_until<now();
 delete from private.cip_idea_alerts a where a.created_at<now()-interval '14 days';
 return query with candidate as (
  select a.id from private.cip_idea_alerts a
  where (a.state='pending' or (a.state='leased' and a.lease_until<now())) and a.run_after<=now()
   and a.created_at>=now()-interval '7 days' and a.attempts<4
  order by a.run_after,a.id for update skip locked limit 10
 ) update private.cip_idea_alerts a set state='leased',lease=gen_random_uuid(),lease_until=now()+interval '4 minutes'
  from candidate where a.id=candidate.id returning a.id,a.lease;
end;$$;

create function public.cip_idea_alert_begin(p_job uuid,p_lease uuid)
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
 file_ok:=i.stage in('validada','implantada')
  and exists(select 1 from private.cip_idea_alert_preferences p where p.user_id=j.user_id and p.company=j.company and p.file_links)
  and exists(select 1 from storage.buckets b where b.id='cip-idea-files' and not b.public)
  and exists(select 1 from storage.objects o where o.bucket_id='cip-idea-files'
   and o.name~'^[a-f0-9-]{36}/(jpg|png|webp|pdf|docx|mp3|m4a|ogg|wav|webm)$' and split_part(o.name,'/',1)=i.id::text);
 if (j.kind='file' and not file_ok) or (j.kind='document' and i.stage not in('validada','implantada')) then
   update private.cip_idea_alerts set state='suppressed',result_code='file_unavailable' where id=p_job;return null;
 end if;
 update private.cip_idea_alerts set state='sending',attempts=attempts+1,lease_until=now()+interval '2 minutes' where id=p_job;
 return jsonb_build_object('chat',j.destination,'company',j.company,'kind',j.kind,'protocol',i.protocol,'file_link',file_ok);
end;$$;

create function public.cip_idea_alert_finish(p_job uuid,p_lease uuid,p_result text,p_retry_seconds integer default 60)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if coalesce(p_result,'') not in ('sent','rate_limited','rejected','unknown') then return false;end if;
 update private.cip_idea_alerts set state=case p_result when 'sent' then 'sent'
  when 'rate_limited' then case when attempts<4 then 'pending' else 'failed' end
  when 'unknown' then 'unknown' else 'failed' end,
  result_code=p_result,lease=null,lease_until=null,
  run_after=now()+make_interval(secs=>least(3600,greatest(60,coalesce(p_retry_seconds,60))))
 where id=p_job and lease=p_lease and state='sending';
 return found;
end;$$;
revoke all on function public.cip_idea_alert_claim(),public.cip_idea_alert_begin(uuid,uuid),public.cip_idea_alert_finish(uuid,uuid,text,integer)
 from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_claim(),public.cip_idea_alert_begin(uuid,uuid),public.cip_idea_alert_finish(uuid,uuid,text,integer)
 to service_role;
