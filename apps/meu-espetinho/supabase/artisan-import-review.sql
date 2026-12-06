-- Private imported costing drafts. No import creates purchases, stock or active sales.
create table private.me_art_import_batches(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),file_hash text not null check(file_hash~'^[a-f0-9]{64}$'),file_name text not null,summary jsonb not null,catalog jsonb not null,created_by uuid not null,created_at timestamptz not null default now(),unique(tenant_id,file_hash));
create table private.me_art_import_rows(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),batch_id uuid not null references private.me_art_import_batches(id),product_key text not null,name text not null,kind text not null check(kind in ('recipe','kit')),source jsonb not null,review jsonb,revision integer not null default 0,status text not null default 'pending' check(status in ('pending','reviewed','promoted')),product_id uuid references public.products(id),recipe_id uuid references private.me_art_sheets(id),updated_by uuid,updated_at timestamptz,unique(batch_id,product_key));
create index me_art_import_scope on private.me_art_import_rows(tenant_id,batch_id,status);
create table private.me_art_import_history(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),row_id uuid not null references private.me_art_import_rows(id),actor_id uuid not null,action text not null,before_state jsonb,after_state jsonb not null,created_at timestamptz not null default now());
create index me_art_import_history_scope on private.me_art_import_history(tenant_id,row_id,created_at);
do $$declare n text;begin foreach n in array array['me_art_import_batches','me_art_import_rows','me_art_import_history'] loop execute format('alter table private.%I enable row level security',n);execute format('revoke all on private.%I from public,anon,authenticated',n);end loop;end $$;
create or replace function private.me_art_import(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare batch_now private.me_art_import_batches;row_now private.me_art_import_rows;prior private.me_art_requests;key uuid;entity uuid;result jsonb;entry record;material_now private.me_art_materials;product_now public.products;components_now jsonb:='[]';component_id uuid;product_id_now uuid;recipe_id_now uuid;review_now jsonb;amount_now numeric;unit_now text;direct_now numeric;indirect_now numeric;yield_now numeric;before_now jsonb;
begin
 if coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a='list' then return jsonb_build_object('batches',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object('catalog',null) order by b.created_at desc) from private.me_art_import_batches b where b.tenant_id=s),'[]'::jsonb),'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.name) from private.me_art_import_rows r where r.tenant_id=s and (nullif(v->>'batch_id','') is null or r.batch_id=(v->>'batch_id')::uuid)),'[]'::jsonb));end if;
 if a='catalog' then select * into batch_now from private.me_art_import_batches where tenant_id=s and id=(v->>'batch_id')::uuid;if not found then raise exception 'artisan_import_not_found';end if;return jsonb_build_object('rows',batch_now.catalog);end if;
 key:=(v->>'request_id')::uuid;if key is null then raise exception 'artisan_request_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-art-request:'||key::text,0));perform pg_advisory_xact_lock(hashtextextended('me-art:'||s::text,0));
 select * into prior from private.me_art_requests where id=key;if found then if prior.tenant_id<>s or prior.actor_id<>auth.uid() or prior.action<>('import_'||a) or prior.payload<>v then raise exception 'artisan_request_conflict';end if;return prior.result;end if;
 if a='ingest' then
  if length(coalesce(v->>'file_name',''))<1 or length(v->>'file_name')>200 or coalesce(v->>'file_hash','')!~'^[a-f0-9]{64}$' or jsonb_typeof(v->'products') is distinct from 'array' or jsonb_array_length(v->'products') not between 1 and 500 or jsonb_typeof(v->'catalog') is distinct from 'array' or jsonb_array_length(v->'catalog')>1000 or pg_column_size(v)>1800000 then raise exception 'artisan_invalid_import';end if;
  select * into batch_now from private.me_art_import_batches where tenant_id=s and file_hash=v->>'file_hash';
  if batch_now.id is not null then result:=jsonb_build_object('ok',true,'id',batch_now.id,'existing',true);else
   insert into private.me_art_import_batches(tenant_id,file_hash,file_name,summary,catalog,created_by) values(s,v->>'file_hash',v->>'file_name',coalesce(v->'summary','{}'),v->'catalog',auth.uid()) returning id into entity;
   for entry in select value from jsonb_array_elements(v->'products') loop
    if length(coalesce(entry.value->>'key',''))<1 or length(coalesce(entry.value->>'name',''))<2 or coalesce(entry.value->>'kind','') not in ('recipe','kit') or jsonb_typeof(entry.value->'variants') is distinct from 'array' or jsonb_array_length(entry.value->'variants')<1 then raise exception 'artisan_invalid_import';end if;
    insert into private.me_art_import_rows(tenant_id,batch_id,product_key,name,kind,source) values(s,entity,entry.value->>'key',entry.value->>'name',entry.value->>'kind',entry.value);
   end loop;
   result:=jsonb_build_object('ok',true,'id',entity,'existing',false);
  end if;
 else
  select * into row_now from private.me_art_import_rows where tenant_id=s and id=(v->>'id')::uuid for update;if not found then raise exception 'artisan_import_not_found';end if;entity:=row_now.id;before_now:=to_jsonb(row_now);
  if row_now.status='promoted' then if a='promote' then return jsonb_build_object('ok',true,'id',row_now.id,'product_id',row_now.product_id,'recipe_id',row_now.recipe_id,'existing',true);end if;raise exception 'artisan_import_already_promoted';end if;
  if row_now.revision is distinct from (v->>'revision')::integer then raise exception 'artisan_import_changed';end if;
  if a='review' then
   review_now:=v->'review';if jsonb_typeof(review_now) is distinct from 'object' or pg_column_size(review_now)>100000 then raise exception 'artisan_invalid_import';end if;
   update private.me_art_import_rows set review=review_now,status='reviewed',revision=revision+1,updated_by=auth.uid(),updated_at=now() where tenant_id=s and id=row_now.id;
   result:=jsonb_build_object('ok',true,'id',row_now.id,'revision',row_now.revision+1);
  elsif a='promote' then
   review_now:=row_now.review;yield_now:=nullif(review_now->>'yield','')::numeric;direct_now:=nullif(review_now->>'labor_cost','')::numeric;indirect_now:=nullif(review_now->>'overhead_cost','')::numeric;
   if review_now is null or coalesce((review_now->>'confirmed')::boolean,false) is not true or length(btrim(coalesce(review_now->>'resolution_note','')))<8 or coalesce(review_now->>'unit','') not in ('kg','l','un') or length(btrim(coalesce(review_now->>'name','')))<2 or yield_now is null or direct_now is null or indirect_now is null or yield_now<=0 or yield_now>999999 or direct_now<0 or indirect_now<0 or direct_now>99999999 or indirect_now>99999999 or exists(select 1 from unnest(array[yield_now,direct_now,indirect_now]) n where n::text in ('NaN','Infinity','-Infinity')) or jsonb_typeof(review_now->'components') is distinct from 'array' or jsonb_array_length(review_now->'components')<1 then raise exception 'artisan_import_confirm_required';end if;
   for entry in select value from jsonb_array_elements(review_now->'components') loop
    amount_now:=nullif(entry.value->>'quantity','')::numeric;unit_now:=entry.value->>'unit';
    if length(btrim(coalesce(entry.value->>'name','')))<2 or amount_now is null or amount_now<=0 or amount_now>999999 or amount_now::text in ('NaN','Infinity','-Infinity') or coalesce(unit_now,'') not in ('kg','l','un') or coalesce(entry.value->>'kind','') not in ('material','product') then raise exception 'artisan_import_component_required';end if;
    if entry.value->>'kind'='product' then
     component_id:=nullif(entry.value->>'id','')::uuid;select * into product_now from public.products where tenant_id=s and id=component_id and item_kind='product';if not found or product_now.measure_unit<>unit_now then raise exception 'artisan_import_component_required';end if;
    else
     component_id:=nullif(entry.value->>'id','')::uuid;
     if component_id is not null then select * into material_now from private.me_art_materials where tenant_id=s and id=component_id and active;if not found or material_now.base_unit<>unit_now then raise exception 'artisan_import_component_required';end if;
     else
      select * into material_now from private.me_art_materials where tenant_id=s and lower(btrim(name))=lower(btrim(entry.value->>'name')) limit 1;
      if found then if material_now.base_unit<>unit_now or not material_now.active then raise exception 'artisan_import_component_required';end if;component_id:=material_now.id;
      else component_id:=(private.me_artisan('material_save',s,jsonb_build_object('request_id',gen_random_uuid(),'name',btrim(entry.value->>'name'),'unit',unit_now,'min_stock',0,'expiry_required',true))->>'id')::uuid;end if;
     end if;
    end if;
    components_now:=components_now||jsonb_build_array(jsonb_build_object('kind',entry.value->>'kind','id',component_id,'quantity',amount_now,'unit',unit_now));
   end loop;
   product_id_now:=nullif(review_now->>'product_id','')::uuid;
   if product_id_now is null then
    if exists(select 1 from public.products where tenant_id=s and lower(btrim(name))=lower(btrim(review_now->>'name'))) then raise exception 'artisan_import_link_existing_product';end if;
    product_id_now:=(private.me_artisan('product_save',s,jsonb_build_object('request_id',gen_random_uuid(),'name',btrim(review_now->>'name'),'unit',review_now->>'unit','family',case when row_now.kind='kit' then 'kit' else 'artisan' end,'category',case when row_now.kind='kit' then 'Kits para churrasco' else 'Artesanais' end,'price',0,'active',false,'shop_visible',true,'expiry_required',true))->>'id')::uuid;
   else
    select * into product_now from public.products where tenant_id=s and id=product_id_now and item_kind='product';if not found or product_now.measure_unit<>(review_now->>'unit') then raise exception 'artisan_import_link_existing_product';end if;
    if exists(select 1 from private.me_art_sheets where tenant_id=s and product_id=product_id_now) then raise exception 'artisan_import_recipe_exists';end if;
   end if;
   recipe_id_now:=(private.me_artisan('recipe_save',s,jsonb_build_object('request_id',gen_random_uuid(),'product_id',product_id_now,'yield',yield_now,'labor_cost',direct_now,'overhead_cost',indirect_now,'target_margin',null,'instructions',coalesce(review_now->>'instructions','')||E'\nRevisão da importação: '||(review_now->>'resolution_note'),'components',components_now))->>'id')::uuid;
   update private.me_art_import_rows set status='promoted',product_id=product_id_now,recipe_id=recipe_id_now,revision=revision+1,updated_by=auth.uid(),updated_at=now() where tenant_id=s and id=row_now.id;
   result:=jsonb_build_object('ok',true,'id',row_now.id,'product_id',product_id_now,'recipe_id',recipe_id_now);
  else raise exception 'artisan_unknown_action';end if;
  insert into private.me_art_import_history(tenant_id,row_id,actor_id,action,before_state,after_state) values(s,row_now.id,auth.uid(),a,before_now,result||jsonb_build_object('review',review_now));
 end if;
 insert into private.me_art_requests(id,tenant_id,actor_id,action,payload,result) values(key,s,auth.uid(),'import_'||a,v,result);
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'artisan_import_'||a,'artisan_import',coalesce(entity,batch_now.id)::text,'{"module":"artisan_import"}');return result;
end $$;
revoke all on function private.me_art_import(text,uuid,jsonb) from public,anon;
grant execute on function private.me_art_import(text,uuid,jsonb) to authenticated;
create or replace function public.me_art_import(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.me_art_import(a,s,v)$$;
revoke all on function public.me_art_import(text,uuid,jsonb) from public,anon;
grant execute on function public.me_art_import(text,uuid,jsonb) to authenticated;
