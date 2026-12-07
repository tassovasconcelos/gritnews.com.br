-- Optional tenant feature configuration; missing rows preserve existing operations.
create table private.me_operation_features(tenant_id uuid primary key references public.tenants(id),business_profile text not null check(business_profile in ('bar','artisan','convenience','hybrid')),enabled text[] not null,role_modules jsonb not null,revision integer not null default 1,updated_by uuid not null,updated_at timestamptz not null default now());
alter table private.me_operation_features enable row level security;revoke all on private.me_operation_features from public,anon,authenticated;
create or replace function private.me_feature_allowed(s uuid,m text) returns boolean language plpgsql stable security definer set search_path='' as $$declare r text;c private.me_operation_features;begin
 r:=private.me_operation_role(s);if r is null then return false;end if;select * into c from private.me_operation_features where tenant_id=s;if not found then return true;end if;
 return m=any(c.enabled) and (r='owner' or coalesce((c.role_modules->r)?m,false));end $$;
revoke all on function private.me_feature_allowed(uuid,text) from public,anon,authenticated;
create or replace function private.me_require_feature(s uuid,m text) returns void language plpgsql stable security definer set search_path='' as $$begin if private.me_operation_role(s) is null then raise exception 'forbidden' using errcode='42501';end if;if not private.me_feature_allowed(s,m) then raise exception 'operation_module_unavailable' using errcode='42501';end if;end $$;
revoke all on function private.me_require_feature(uuid,text) from public,anon,authenticated;
create or replace function private.me_operation_configuration(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text;c private.me_operation_features;mods text[];key_now text;entry record;allowed_now text[];roles_now jsonb;before_now jsonb;begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a='save' then
  if r<>'owner' then raise exception 'operation_owner_only' using errcode='42501';end if;
  perform pg_advisory_xact_lock(hashtextextended('me-features:'||s::text,0));select * into c from private.me_operation_features where tenant_id=s for update;
  if coalesce(c.revision,0) is distinct from (v->>'revision')::integer then raise exception 'operation_configuration_changed';end if;
  if coalesce(v->>'business_profile','') not in ('bar','artisan','convenience','hybrid') or jsonb_typeof(v->'enabled') is distinct from 'array' or jsonb_typeof(v->'role_modules') is distinct from 'object' then raise exception 'operation_invalid_configuration';end if;
  select coalesce(array_agg(distinct x),'{}') into mods from jsonb_array_elements_text(v->'enabled') x;
  if not mods<@array['bar','production','shop','cash','customers','reports'] then raise exception 'operation_invalid_configuration';end if;
  roles_now:=v->'role_modules';
  for key_now in select unnest(array['manager','cashier','attendant']) loop
   if jsonb_typeof(roles_now->key_now) is distinct from 'array' then raise exception 'operation_invalid_configuration';end if;
   allowed_now:=case key_now when 'manager' then array['bar','production','shop','cash','customers','reports'] when 'cashier' then array['bar','shop','cash','customers'] else array['bar','customers'] end;
   if exists(select 1 from jsonb_array_elements_text(roles_now->key_now) m where not m=any(allowed_now) or not m=any(mods)) then raise exception 'operation_profile_escalation';end if;
  end loop;
  if exists(select 1 from jsonb_object_keys(roles_now) k where k not in ('owner','manager','cashier','attendant')) then raise exception 'operation_invalid_configuration';end if;
  roles_now:=jsonb_set(roles_now,'{owner}',to_jsonb(mods));before_now:=to_jsonb(c);
  insert into private.me_operation_features(tenant_id,business_profile,enabled,role_modules,updated_by) values(s,v->>'business_profile',mods,roles_now,auth.uid()) on conflict(tenant_id) do update set business_profile=excluded.business_profile,enabled=excluded.enabled,role_modules=excluded.role_modules,revision=me_operation_features.revision+1,updated_by=auth.uid(),updated_at=now();
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'operation_modules_configured','tenant',s::text,jsonb_build_object('before',before_now,'profile',v->>'business_profile','enabled',mods,'role_modules',roles_now));
 elsif a<>'get' then raise exception 'invalid_action';end if;
 select * into c from private.me_operation_features where tenant_id=s;
 return jsonb_build_object('role',r,'canConfigure',r='owner','business_profile',coalesce(c.business_profile,'hybrid'),'revision',coalesce(c.revision,0),'enabled',coalesce(c.enabled,array['bar','production','shop','cash','customers','reports']),'role_modules',coalesce(c.role_modules,jsonb_build_object('owner',array['bar','production','shop','cash','customers','reports'],'manager',array['bar','production','shop','cash','customers','reports'],'cashier',array['bar','shop','cash','customers'],'attendant',array['bar','customers'])),'allowed',(select jsonb_object_agg(m,private.me_feature_allowed(s,m)) from unnest(array['bar','production','shop','cash','customers','reports']) m));
end $$;
revoke all on function private.me_operation_configuration(text,uuid,jsonb) from public,anon;grant execute on function private.me_operation_configuration(text,uuid,jsonb) to authenticated;
create or replace function public.me_operation_configuration(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.me_operation_configuration(a,s,v)$$;
revoke all on function public.me_operation_configuration(text,uuid,jsonb) from public,anon;grant execute on function public.me_operation_configuration(text,uuid,jsonb) to authenticated;
-- Guard actual module APIs as well as navigation. Existing role checks remain inside each implementation.
alter function private.me_artisan(text,uuid,jsonb) rename to me_artisan_before_features;
create or replace function private.me_artisan(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin if a<>'availability' then perform private.me_require_feature(s,'production');end if;return private.me_artisan_before_features(a,s,v);end $$;
revoke all on function private.me_artisan(text,uuid,jsonb) from public,anon;grant execute on function private.me_artisan(text,uuid,jsonb) to authenticated;revoke all on function private.me_artisan_before_features(text,uuid,jsonb) from public,anon,authenticated;
alter function private.me_art_performance(text,uuid,jsonb) rename to me_art_performance_before_features;
create or replace function private.me_art_performance(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin perform private.me_require_feature(s,'production');return private.me_art_performance_before_features(a,s,v);end $$;
revoke all on function private.me_art_performance(text,uuid,jsonb) from public,anon;grant execute on function private.me_art_performance(text,uuid,jsonb) to authenticated;revoke all on function private.me_art_performance_before_features(text,uuid,jsonb) from public,anon,authenticated;
alter function private.me_art_import(text,uuid,jsonb) rename to me_art_import_before_features;
create or replace function private.me_art_import(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin perform private.me_require_feature(s,'production');return private.me_art_import_before_features(a,s,v);end $$;
revoke all on function private.me_art_import(text,uuid,jsonb) from public,anon;grant execute on function private.me_art_import(text,uuid,jsonb) to authenticated;revoke all on function private.me_art_import_before_features(text,uuid,jsonb) from public,anon,authenticated;
alter function private.me_art_shop(text,uuid,jsonb) rename to me_art_shop_before_features;
create or replace function private.me_art_shop(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$declare d jsonb;begin
 if a in ('customer_save','customer_history') then perform private.me_require_feature(s,'customers');else perform private.me_require_feature(s,'shop');end if;
 if a='checkout' and nullif(v->>'customer_id','') is not null then perform private.me_require_feature(s,'customers');end if;
 d:=private.me_art_shop_before_features(a,s,v);if a='state' and not private.me_feature_allowed(s,'customers') then d:=jsonb_set(d,'{customers}','[]');end if;return d;
end $$;
revoke all on function private.me_art_shop(text,uuid,jsonb) from public,anon;grant execute on function private.me_art_shop(text,uuid,jsonb) to authenticated;revoke all on function private.me_art_shop_before_features(text,uuid,jsonb) from public,anon,authenticated;
alter function private.me_cash(text,uuid,jsonb) rename to me_cash_before_features;
create or replace function private.me_cash(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin perform private.me_require_feature(s,'cash');return private.me_cash_before_features(a,s,v);end $$;
revoke all on function private.me_cash(text,uuid,jsonb) from public,anon;grant execute on function private.me_cash(text,uuid,jsonb) to authenticated;revoke all on function private.me_cash_before_features(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_feature_order_guard() returns trigger language plpgsql security definer set search_path='' as $$declare s uuid;channel_now text;begin
 s:=case when tg_op='DELETE' then old.tenant_id else new.tenant_id end;
 if not exists(select 1 from private.me_operation_features where tenant_id=s) then if tg_op='DELETE' then return old;end if;return new;end if;
 if tg_table_name='orders' then channel_now:=case when tg_op='DELETE' then old.sales_channel else new.sales_channel end;
 else select sales_channel into channel_now from public.orders where tenant_id=s and id=case when tg_op='DELETE' then old.order_id else new.order_id end;end if;
 perform private.me_require_feature(s,case when channel_now='artisan' then 'shop' else 'bar' end);
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.me_feature_order_guard() from public,anon,authenticated;
create trigger me_feature_order_guard before insert or update or delete on public.orders for each row execute function private.me_feature_order_guard();
create trigger me_feature_item_guard before insert or update or delete on public.order_items for each row execute function private.me_feature_order_guard();

alter function private.me_mobile(text,uuid,jsonb) rename to me_mobile_before_features;
create or replace function private.me_mobile(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$begin if a='overview' then perform private.me_require_feature(s,'reports');elsif a<>'context' then perform private.me_require_feature(s,'bar');end if;return private.me_mobile_before_features(a,s,v);end $$;
revoke all on function private.me_mobile(text,uuid,jsonb) from public,anon;grant execute on function private.me_mobile(text,uuid,jsonb) to authenticated;revoke all on function private.me_mobile_before_features(text,uuid,jsonb) from public,anon,authenticated;
do $$declare n text;begin foreach n in array array['me_artisan','me_art_performance','me_art_import','me_art_shop','me_cash','me_mobile'] loop
 execute format('create or replace function public.%I(a text,s uuid,v jsonb default ''{}''::jsonb) returns jsonb language sql security invoker set search_path='''' as $body$select private.%I(a,s,v)$body$',n,n);
end loop;end $$;
