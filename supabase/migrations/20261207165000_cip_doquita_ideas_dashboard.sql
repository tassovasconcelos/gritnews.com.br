create function public.cip_idea_professional_name(p_user uuid)
returns text language sql stable security definer set search_path='' as $$
 select case when char_length(s.n) between 3 and 80 and s.n~'^[[:alpha:]][[:alpha:] .''’–-]+$' then s.n end
 from (select coalesce(nullif(trim(concat_ws(' ',p.work_profile->>'first_name',p.work_profile->>'last_name')),''),
   nullif(trim(u.raw_user_meta_data->>'full_name'),''),
   nullif(trim(u.raw_user_meta_data->>'name'),'')) as n
   from auth.users u left join public.cip_profiles p on p.user_id=u.id where u.id=p_user) s
$$;
revoke all on function public.cip_idea_professional_name(uuid) from public,anon,authenticated,service_role;

alter table private.cip_idea_alert_preferences add column doquita_brief boolean not null default false;
-- Read-only, private Doquita panel. Confirm the Telegram binding again on every call.
create function public.cip_bot_ideas_dashboard(p_telegram text,p_chat text,p_range text)
returns jsonb language sql stable security definer set search_path='' as $$
with access as (
 select p.user_id,p.role,b.company_id,b.all_companies
 from public.cip_bot_bindings b join public.cip_profiles p on p.user_id=b.user_id
 where b.active and p.active and p.excluded_at is null
 and p.role in ('superadm','diretoria','gestor')
 and (p.role='superadm' or p.pilot_modules is null or 'ideias'=any(p.pilot_modules))
 and p_telegram~'^[1-9][0-9]{0,19}$' and p_chat=p_telegram
 and b.telegram_id=p_telegram and b.chat_id=p_chat
 and p_range in ('30d','all','pending')
), scope as (
 select a.user_id,c.id from access a cross join public.cip_companies c
 where c.id in ('shopping_prohospital','distribuidora_prohospital')
 and (a.role='superadm' or exists(select 1 from public.cip_memberships m
  where m.user_id=a.user_id and m.company_id=c.id and m.active and m.role=a.role))
), items as (
 select i.id,i.company,i.author,i.stage,i.created_at,f.idea_id as commitment,f.closed_at,f.due_on
 from public.cip_team_ideas i join scope s on s.id=i.company
 left join public.cip_idea_followups f on f.idea_id=i.id
 where p_range<>'30d' or i.created_at>=((now() at time zone 'America/Sao_Paulo')::date-29)::timestamp at time zone 'America/Sao_Paulo'
), ops as (
 select s.id as company,count(i.id) as total,
 count(i.id) filter(where i.stage='recebida') as inbox,
 count(i.id) filter(where i.stage='em_analise') as reviewing,
 count(i.id) filter(where i.stage='validada') as approved,
 count(i.id) filter(where i.stage='implantada') as implemented,
 count(i.id) filter(where i.stage in ('recebida','em_analise','validada') and (i.commitment is null or i.closed_at is not null)) as unplanned,
 count(i.id) filter(where i.closed_at is null and i.due_on<(now() at time zone 'America/Sao_Paulo')::date) as overdue
 from scope s left join items i on s.id=i.company group by s.id
), contributors as (
 select coalesce(public.cip_idea_professional_name(i.author),'Nome não cadastrado') as name,count(*) as total
 from items i group by i.author order by count(*) desc,i.author limit 5
), months as (
 select to_char(day.month,'YYYY-MM') as month,
 (select count(*) from public.cip_team_ideas i join scope s on s.id=i.company
  where date_trunc('month',i.created_at at time zone 'America/Sao_Paulo')=day.month) as total
 from generate_series(date_trunc('month',now() at time zone 'America/Sao_Paulo')-interval '5 months',
 date_trunc('month',now() at time zone 'America/Sao_Paulo'),interval '1 month') day(month)
)
select case when not exists(select 1 from scope) then jsonb_build_object('authorized',false)
 else jsonb_build_object('authorized',true,'range',p_range,
  'operations',(select jsonb_agg(to_jsonb(ops) order by company) from ops),
  'contributors',coalesce((select jsonb_agg(to_jsonb(contributors) order by total desc,name) from contributors),'[]'::jsonb),
  'months',(select jsonb_agg(to_jsonb(months) order by month) from months)) end
$$;
revoke all on function public.cip_bot_ideas_dashboard(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cip_bot_ideas_dashboard(text,text,text) to service_role;

create or replace function public.cip_idea_alert_begin(p_job uuid,p_lease uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.cip_idea_alerts; i public.cip_team_ideas; file_ok boolean; include_brief boolean;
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
 select doquita_brief into include_brief from private.cip_idea_alert_preferences p where p.user_id=j.user_id and p.company=j.company;
 update private.cip_idea_alerts set state='sending',attempts=attempts+1,lease_until=now()+interval '2 minutes' where id=p_job;
 return jsonb_build_object('chat',j.destination,'company',j.company,'kind',j.kind,'protocol',i.protocol,'file_link',file_ok,'stage',i.stage,'category',i.category,
 'brief_revision',i.flow_revision,
 'author_label',case when include_brief and j.kind='new' then public.cip_idea_professional_name(i.author) end,
 'brief_source',case when include_brief and j.kind='new' then left(i.title,120)||chr(10)||left(i.description,1400) end);
end;$$;


create function public.cip_idea_brief_delivery_check(p_job uuid,p_lease uuid,p_revision integer)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
 select 1 from private.cip_idea_alerts j
 join public.cip_team_ideas i on i.id=j.idea_id and i.company=j.company and i.flow_revision=p_revision
 join private.cip_idea_alert_preferences p on p.user_id=j.user_id and p.company=j.company and p.revision=j.pref_revision and p.doquita_brief
 cross join lateral private.cip_idea_alert_bound(p.user_id,p.company) b
 where j.id=p_job and j.lease=p_lease and j.state='sending' and j.lease_until>now()
 and j.kind='new' and b.chat_id=j.destination and b.binding_at=j.binding_at)
$$;
revoke all on function public.cip_idea_brief_delivery_check(uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_brief_delivery_check(uuid,uuid,integer) to service_role;

create or replace function private.cip_idea_alert_preferences_change(p_company text,p_enabled boolean,p_file_links boolean,p_file_delivery boolean)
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
   exists(select 1 from private.cip_idea_alert_bound(actor,c.id)),'enabled',p.user_id is not null,'file_links',coalesce(p.file_links,false),'file_delivery',coalesce(p.file_delivery,false),'doquita_brief',coalesce(p.doquita_brief,false),
   'sent',coalesce((select count(*) from private.cip_idea_alerts a where a.user_id=actor and a.company=c.id and a.state='sent' and a.created_at>=now()-interval '7 days'),0),
   'attention',coalesce((select count(*) from private.cip_idea_alerts a where a.user_id=actor and a.company=c.id and a.state in ('failed','unknown','sending') and a.created_at>=now()-interval '7 days'),0)) order by c.id),'[]'::jsonb))
 into info from public.cip_companies c left join private.cip_idea_alert_preferences p on p.company=c.id and p.user_id=actor
 where c.id in('shopping_prohospital','distribuidora_prohospital')
 and exists(select 1 from public.cip_profiles u where u.user_id=actor and (u.role='superadm' or
  exists(select 1 from public.cip_memberships m where m.user_id=actor and m.company_id=c.id and m.active)));
 return info;
end;$$;

create function public.cip_idea_alert_set_brief(p_company text,p_enabled boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.cip_has_current_activation_session()
 or p_enabled is null or not exists(select 1 from private.cip_idea_alert_bound(auth.uid(),p_company))
 then raise exception 'Verified private chat required' using errcode='42501';end if;
 update private.cip_idea_alert_preferences p
 set doquita_brief=p_enabled,revision=case when doquita_brief<>p_enabled then gen_random_uuid() else p.revision end
 where p.user_id=auth.uid() and p.company=p_company;
 if not found then raise exception 'Enable protocol notices first';end if;
 return true;
end;$$;
revoke all on function public.cip_idea_alert_set_brief(text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.cip_idea_alert_set_brief(text,boolean) to authenticated;
