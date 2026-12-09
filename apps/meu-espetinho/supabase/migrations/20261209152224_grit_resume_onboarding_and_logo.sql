-- Recognize only the previous provisional draft schema, never an active customer.
create function private.grit_resumable_draft(cfg jsonb)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(cfg->>'origin'='grit_setup',false) or (
  not (cfg ? 'origin') and cfg->>'business_profile' in ('bar','artisan','convenience','hybrid')
  and jsonb_typeof(cfg->'modules')='array' and case when jsonb_typeof(cfg->'modules')='array'
   then jsonb_array_length(cfg->'modules')>0 and cfg->'modules' <@ '["bar","production","shop","cash","customers","reports"]'::jsonb
   else false end
 )
$$;
revoke all on function private.grit_resumable_draft(jsonb) from public,anon,authenticated;

-- Assets are public business logos; writing draft logos requires a live superadmin session.
create function private.grit_draft_logo_write(object_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select case when object_name ~ '^meu-espetinho/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(png|jpg|webp)$'
 then (select private.ops_super()) and exists (
  select 1 from private.me_client_onboarding d
  where d.id=split_part(object_name,'/',2)::uuid and d.tenant_id is null and d.configuration->>'origin'='grit_setup'
    and not exists(select 1 from public.tenants t where t.id=d.id or t.slug=d.slug)
 ) else false end
$$;
revoke all on function private.grit_draft_logo_write(text) from public,anon,authenticated;
grant execute on function private.grit_draft_logo_write(text) to authenticated;
create policy grit_draft_logo_insert on storage.objects for insert to authenticated
 with check(bucket_id='operation-logos' and private.grit_draft_logo_write(name));

-- Resume pre-console drafts without editing or overwriting live operations.
create or replace function private.grit_client_setup(a text, s uuid default null, v jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); d private.me_client_onboarding; owner_id uuid; owners int;
 app_name text:=v->>'app'; nm text:=trim(coalesce(v->>'name',''));
 slug_now text:=trim(coalesce(v->>'slug','')); email_now text:=lower(trim(coalesce(v->>'email','')));
 phone_now text:=trim(coalesce(v->>'phone','')); address_now text:=trim(coalesce(v->>'address',''));
 tax_now text:=trim(coalesce(v->>'taxId','')); logo_now text:=trim(coalesce(v->>'logoUrl',''));
 color_now text:=coalesce(v->>'primaryColor','#f97316'); prefs jsonb;
 profile_now text:=v->>'profile'; mods text[]; role_mods jsonb;
 logo_path text:=v->>'logoObjectPath'; conflict_constraint text;
 allowed constant text[]:=array['bar','production','shop','cash','customers','reports'];
begin
 if not private.ops_super() then raise exception 'forbidden' using errcode='42501';end if;
 if a='list' then
  return coalesce((select jsonb_agg(to_jsonb(x) order by x.updated_at desc) from
   (select id,name,slug,owner_email,updated_at,
      case when configuration->>'origin'='grit_setup' then configuration
      else jsonb_build_object('profile',configuration->>'business_profile','enabled',configuration->'modules',
        'primaryColor','#f97316','preferences',jsonb_build_object('phone','','address','','taxId','','logoUrl',''))
      end as configuration
    from private.me_client_onboarding
    where tenant_id is null and private.grit_resumable_draft(configuration)
    order by updated_at desc limit 50) x),'[]'::jsonb);
 end if;
 if s is null or coalesce(a,'') not in ('save','provision','create_srp') then raise exception 'invalid_setup';end if;
 perform pg_advisory_xact_lock(hashtextextended('grit-setup:'||s::text,0));
 if a='provision' then
  select * into d from private.me_client_onboarding where id=s and configuration->>'origin'='grit_setup' for update;
  if not found then raise exception 'draft_not_found';end if;
  if d.tenant_id is not null then return jsonb_build_object('id',s,'customer_id',d.tenant_id,'app','meu-espetinho');end if;
  if d.owner_email is null or lower(trim(coalesce(v->>'confirmed_email','')))<>d.owner_email then raise exception 'owner_email_required';end if;
  select count(*),(array_agg(u.id))[1] into owners,owner_id from auth.users u
   where lower(u.email)=d.owner_email and u.email_confirmed_at is not null
   and not exists(select 1 from public.admin_users x where x.user_id=u.id and x.active and x.role='superadmin');
  if owners<>1 then raise exception 'owner_not_confirmed';end if;
  perform pg_advisory_xact_lock(hashtextextended('grit-slug:'||d.slug,0));
  if exists(select 1 from public.tenants t where t.slug=d.slug) then raise exception 'tenant_slug_exists';end if;
  perform pg_advisory_xact_lock(hashtextextended('grit-owner-name:'||owner_id::text||':'||lower(d.name),0));
  if exists(select 1 from public.tenants t where t.owner_user_id=owner_id and lower(t.name)=lower(d.name)) then
   raise exception 'tenant_owner_name_exists';
  end if;
  prefs:=d.configuration->'preferences';
  mods:=array(select jsonb_array_elements_text(d.configuration->'enabled'));
  role_mods:=jsonb_build_object('owner',mods,'manager',mods,
   'cashier',array(select m from unnest(mods) m where m=any(array['bar','shop','cash','customers'])),
   'attendant',array(select m from unnest(mods) m where 'bar'=any(mods) and m=any(array['bar','customers'])));
  insert into public.tenants(id,owner_user_id,name,slug,phone,address,logo_url,primary_color,subscription_status,setup_status,setup_requested_at)
   values(s,owner_id,d.name,d.slug,nullif(prefs->>'phone',''),nullif(prefs->>'address',''),nullif(prefs->>'logoUrl',''),d.configuration->>'primaryColor','pending','pending_setup',now());
  insert into public.tenant_users(tenant_id,user_id,role) values(s,owner_id,'owner') on conflict do nothing;
  insert into private.me_operation_features(tenant_id,business_profile,enabled,role_modules,updated_by)
   values(s,d.configuration->>'profile',mods,role_mods,actor);
  insert into public.operation_preferences(app,scope_id,preferences) values('meu-espetinho',s,prefs);
  insert into public.operation_audit(app,scope_id,actor_id,action,details) values('meu-espetinho',s,actor,'client_provisioned',jsonb_build_object('modules',mods));
  update private.me_client_onboarding set tenant_id=s,status='provisioned',updated_at=now() where id=s;
  return jsonb_build_object('id',s,'customer_id',s,'app','meu-espetinho');
 end if;
 if nm='' or length(nm) not between 2 and 120 or length(slug_now)>80 or slug_now !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  or length(email_now)>254 or (email_now<>'' and email_now !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
  or length(phone_now)>40 or length(address_now)>240 or length(tax_now)>30 or length(logo_now)>1024
  or (logo_now<>'' and logo_now !~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?([/?#][^[:space:]]*)?$')
  or color_now !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'invalid_business_details';end if;
 prefs:=jsonb_build_object('businessName',nm,'phone',phone_now,'address',address_now,'taxId',tax_now,'logoUrl',logo_now,'showLogo',logo_now<>'');
 if a='create_srp' then
  if app_name is distinct from 'sr-padeiro' or email_now='' then raise exception 'email_required';end if;
  -- Use the established Sr. Padeiro homologation path. Never use the retry key to edit an existing customer.
  if exists(select 1 from public.srp_organizations where id=s) then
   if exists(select 1 from public.operation_audit where app='sr-padeiro' and scope_id=s and actor_id=actor and action='grit_client_setup')
   then return jsonb_build_object('id',s,'customer_id',s,'app','sr-padeiro');end if;
   raise exception 'customer_already_exists';
  end if;
  perform private.srp_admin_console('create',null,jsonb_build_object('name',nm,'slug',slug_now,'email',email_now,'request_id',s));
  perform private.srp_admin_console('profile',s,jsonb_build_object('name',nm,'phone',phone_now,'contact_email',email_now,'primary_color',color_now,'logo_url',logo_now));
  insert into public.operation_preferences(app,scope_id,preferences) values('sr-padeiro',s,prefs);
  insert into public.operation_audit(app,scope_id,actor_id,action) values('sr-padeiro',s,actor,'grit_client_setup');
  return jsonb_build_object('id',s,'customer_id',s,'app','sr-padeiro');
 end if;
 if app_name is distinct from 'meu-espetinho' or coalesce(profile_now,'') not in ('bar','artisan','convenience','hybrid') or jsonb_typeof(v->'enabled') is distinct from 'array' then raise exception 'invalid_modules';end if;
 select array_agg(distinct m order by m) into mods from jsonb_array_elements_text(v->'enabled') m;
 if mods is null or array_position(mods,null) is not null or not mods<@allowed then raise exception 'invalid_modules';end if;
 perform pg_advisory_xact_lock(hashtextextended('grit-slug:'||slug_now,0));
 if exists(select 1 from public.tenants where slug=slug_now) then raise exception 'tenant_slug_exists';end if;
 if exists(select 1 from private.me_client_onboarding where slug=slug_now and id<>s and tenant_id is null and private.grit_resumable_draft(configuration)) then
   raise exception 'grit_draft_slug_exists';
 end if;
 if logo_path is not null then
  if logo_path !~ ('^meu-espetinho/'||s::text||'/[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(png|jpg|webp)$')
     or right(logo_now,length('/storage/v1/object/public/operation-logos/'||logo_path)) is distinct from '/storage/v1/object/public/operation-logos/'||logo_path
     or not exists(select 1 from storage.objects o where o.bucket_id='operation-logos' and o.name=logo_path)
  then raise exception 'grit_logo_not_uploaded';end if;
 end if;
 insert into private.me_client_onboarding(id,name,slug,owner_email,status,configuration,created_by)
 values(s,nm,slug_now,nullif(email_now,''),case when email_now='' then 'awaiting_owner' else 'ready' end,
  jsonb_build_object('origin','grit_setup','profile',profile_now,'enabled',mods,'primaryColor',color_now,'preferences',prefs),actor)
 on conflict(id) do update set name=excluded.name,slug=excluded.slug,owner_email=excluded.owner_email,status=excluded.status,configuration=me_client_onboarding.configuration || excluded.configuration,updated_at=now()
 where me_client_onboarding.tenant_id is null and private.grit_resumable_draft(me_client_onboarding.configuration);
 if not found then raise exception 'customer_already_exists';end if;
 insert into public.operation_audit(app,scope_id,actor_id,action,details)
  values('meu-espetinho',s,actor,'grit_draft_saved',jsonb_build_object('profile',profile_now,'modules',mods,'logo_attached',logo_path is not null));
 return jsonb_build_object('id',s,'app','meu-espetinho');
exception when unique_violation then
 get stacked diagnostics conflict_constraint = CONSTRAINT_NAME;
 if a='save' and conflict_constraint='me_client_onboarding_slug_key' then raise exception 'grit_identifier_reserved';end if;
 if a='provision' and exists(select 1 from private.me_client_onboarding src join public.tenants t on t.slug=src.slug where src.id=s) then
  raise exception 'tenant_slug_exists';
 end if;
 raise;
end $$;
