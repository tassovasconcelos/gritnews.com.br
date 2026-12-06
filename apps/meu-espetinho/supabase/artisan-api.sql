-- Workshop API: manager/owner only. POS/customer actions are defined separately.
create or replace function private.me_artisan(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare role_now text;today date:=(now() at time zone 'America/Sao_Paulo')::date;key uuid;previous private.me_art_requests;result jsonb;entity uuid;old_state jsonb;req_qty numeric;base_qty numeric;cost_now numeric;total_now numeric:=0;scale_now numeric;actual_now numeric;planned_now numeric;extra_now numeric;expiry date;received date;name_now text;unit_now text;code_now text;reason_now text;pr public.products;mat private.me_art_materials;sheet private.me_art_sheets;component record;lot record;batch private.me_art_batches;context_created integer;cycle_found boolean;count_now integer;category_key uuid;unit_cost_now numeric;
begin
 role_now:=private.me_operation_role(s);if role_now is null then raise exception 'forbidden' using errcode='42501';end if;
 if a='availability' then return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'available',private.me_art_available(s,id))) from public.products where tenant_id=s and traceable),'[]'::jsonb));end if;
 if role_now not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a='state' then return jsonb_build_object('actor',auth.uid(),'role',role_now,'today',today,
  'materials',coalesce((select jsonb_agg(to_jsonb(m)||jsonb_build_object('available',(select coalesce(sum(remaining),0) from private.me_art_material_lots where tenant_id=s and material_id=m.id and not blocked and (expires_on is null or expires_on>=today)),'lastUnitCost',(select unit_cost from private.me_art_material_lots where tenant_id=s and material_id=m.id order by received_on desc,receipt_sequence desc limit 1)) order by m.name) from private.me_art_materials m where m.tenant_id=s),'[]'::jsonb),
  'products',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('category',c.name,'available',case when p.traceable then private.me_art_available(s,p.id) else p.stock_qty end) order by p.name) from public.products p left join public.categories c on c.id=p.category_id and c.tenant_id=s where p.tenant_id=s and p.item_kind='product'),'[]'::jsonb),
  'recipes',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('productName',p.name,'unit',p.measure_unit,'cost',private.me_art_recipe_cost(s,r.id),'components',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('name',coalesce(m.name,cp.name),'unit',coalesce(m.base_unit,cp.measure_unit))) from private.me_art_components c left join private.me_art_materials m on m.id=c.material_id and m.tenant_id=s left join public.products cp on cp.id=c.product_id and cp.tenant_id=s where c.tenant_id=s and c.sheet_id=r.id),'[]'::jsonb)) order by p.name) from private.me_art_sheets r join public.products p on p.id=r.product_id and p.tenant_id=s where r.tenant_id=s),'[]'::jsonb),
  'materialLots',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select l.*,m.name,m.base_unit,m.expiry_required from private.me_art_material_lots l join private.me_art_materials m on m.id=l.material_id and m.tenant_id=s where l.tenant_id=s order by l.created_at desc limit 200)x),'[]'::jsonb),
  'productLots',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select l.*,p.name,p.measure_unit,p.expiry_required from private.me_art_product_lots l join public.products p on p.id=l.product_id and p.tenant_id=s where l.tenant_id=s order by l.created_at desc limit 200)x),'[]'::jsonb),
  'batches',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select b.*,p.name,p.measure_unit,u.full_name produced_name from private.me_art_batches b join public.products p on p.id=b.product_id and p.tenant_id=s left join public.profiles u on u.id=b.produced_by where b.tenant_id=s order by b.created_at desc limit 100)x),'[]'::jsonb),
  'history',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select h.*,p.full_name actor_name from private.me_art_history h left join public.profiles p on p.id=h.actor_id where h.tenant_id=s order by h.created_at desc limit 60)x),'[]'::jsonb));end if;
 if a='recipe_cost' then return private.me_art_recipe_cost(s,(v->>'recipe_id')::uuid);end if;
 if a='trace' then
  if v->>'kind'='material' then if not exists(select 1 from private.me_art_material_lots where tenant_id=s and id=(v->>'lot_id')::uuid) then raise exception 'artisan_lot_not_found';end if;
  else if not exists(select 1 from private.me_art_product_lots where tenant_id=s and id=(v->>'lot_id')::uuid) then raise exception 'artisan_lot_not_found';end if;end if;
  with recursive lots(id) as (
   select l.id from private.me_art_product_lots l where l.tenant_id=s and ((v->>'kind'='product' and l.id=(v->>'lot_id')::uuid) or (v->>'kind'='material' and exists(select 1 from private.me_art_consumptions c where c.tenant_id=s and c.kind='material' and c.lot_id=(v->>'lot_id')::uuid and c.batch_id=l.batch_id and not c.reversed)))
   union select out_lot.id from lots parent join private.me_art_consumptions c on c.tenant_id=s and c.kind='product' and c.lot_id=parent.id and c.batch_id is not null and not c.reversed join private.me_art_product_lots out_lot on out_lot.tenant_id=s and out_lot.batch_id=c.batch_id
  ) select jsonb_build_object('lots',coalesce((select jsonb_agg(to_jsonb(l)||jsonb_build_object('productName',p.name)) from lots g join private.me_art_product_lots l on l.id=g.id join public.products p on p.id=l.product_id and p.tenant_id=s),'[]'::jsonb),'sales',coalesce((select jsonb_agg(to_jsonb(x) order by x.closed_at desc) from (select o.id,o.label,o.closed_at,o.customer_id,sold_product.id product_id,sold_product.name product_name,sold_product.measure_unit unit,cu.name customer_name,cu.business_name,cu.phone,sum(c.quantity) quantity,sum(c.quantity*c.unit_cost) cost from lots g join private.me_art_consumptions c on c.tenant_id=s and c.kind='product' and c.lot_id=g.id and c.order_id is not null and not c.reversed join private.me_art_product_lots sold_lot on sold_lot.id=c.lot_id and sold_lot.tenant_id=s join public.products sold_product on sold_product.id=sold_lot.product_id and sold_product.tenant_id=s join public.orders o on o.id=c.order_id and o.tenant_id=s left join public.customers cu on cu.id=o.customer_id and cu.tenant_id=s group by o.id,sold_product.id,sold_product.name,sold_product.measure_unit,cu.id,cu.name,cu.business_name,cu.phone order by o.closed_at desc limit 200)x),'[]'::jsonb)) into result;return result;
 end if;
 if a='planning' then return private.me_art_planning(s,coalesce((v->>'days')::integer,7));end if;
 key:=(v->>'request_id')::uuid;if key is null then raise exception 'artisan_request_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-art-request:'||key::text,0));perform pg_advisory_xact_lock(hashtextextended('me-art:'||s::text,0));
 select * into previous from private.me_art_requests where id=key;if found then if previous.tenant_id<>s or previous.actor_id<>auth.uid() or previous.action<>a or previous.payload<>v then raise exception 'artisan_request_conflict';end if;return previous.result;end if;
 insert into private.me_art_context values(s,auth.uid(),txid_current()) on conflict do nothing;get diagnostics context_created=row_count;
 reason_now:=btrim(coalesce(v->>'note',''));if length(reason_now)>2000 then raise exception 'artisan_invalid_text';end if;
 if a='material_save' then
  name_now:=btrim(v->>'name');unit_now:=v->>'unit';req_qty:=coalesce((v->>'min_stock')::numeric,0);
  if name_now is null or length(name_now)<2 or length(name_now)>120 or unit_now not in ('kg','l','un') or req_qty<0 or req_qty>999999999 or req_qty::text in ('NaN','Infinity','-Infinity') then raise exception 'artisan_invalid_material';end if;
  entity:=nullif(v->>'id','')::uuid;
  if entity is null then insert into private.me_art_materials(tenant_id,name,base_unit,min_stock,expiry_required) values(s,name_now,unit_now,req_qty,coalesce((v->>'expiry_required')::boolean,true)) returning id into entity;
  else select to_jsonb(m) into old_state from private.me_art_materials m where tenant_id=s and id=entity for update;if not found then raise exception 'artisan_material_not_found';end if;
   if old_state->>'base_unit'<>unit_now and exists(select 1 from private.me_art_material_lots where tenant_id=s and material_id=entity) then raise exception 'artisan_unit_locked';end if;
   update private.me_art_materials set name=name_now,base_unit=unit_now,min_stock=req_qty,expiry_required=coalesce((v->>'expiry_required')::boolean,true),active=coalesce((v->>'active')::boolean,true) where tenant_id=s and id=entity;
  end if;
 elsif a='material_receive' then
  select * into mat from private.me_art_materials where tenant_id=s and id=(v->>'material_id')::uuid and active for update;if not found then raise exception 'artisan_material_not_found';end if;
  base_qty:=private.me_art_qty((v->>'quantity')::numeric,v->>'unit',mat.base_unit);total_now:=(v->>'total_cost')::numeric;received:=coalesce(nullif(v->>'received_on','')::date,today);expiry:=nullif(v->>'expires_on','')::date;code_now:=btrim(v->>'code');
  if total_now is null or total_now<0 or total_now>999999999 or total_now::text in ('NaN','Infinity','-Infinity') or round(total_now,2)<>total_now or received>today or length(coalesce(code_now,''))<1 or length(code_now)>80 then raise exception 'artisan_invalid_receipt';end if;
  if (mat.expiry_required and expiry is null) or (expiry is not null and (expiry<today or expiry<received)) then raise exception 'artisan_expiry_required';end if;
  insert into private.me_art_material_lots(tenant_id,material_id,code,quantity,remaining,unit_cost,received_on,expires_on,supplier,reference,created_by) values(s,mat.id,code_now,base_qty,base_qty,total_now/base_qty,received,expiry,nullif(v->>'supplier',''),nullif(v->>'reference',''),auth.uid()) returning id into entity;
 elsif a='product_save' then
  name_now:=btrim(v->>'name');unit_now:=v->>'unit';cost_now:=(v->>'price')::numeric;unit_cost_now:=nullif(v->>'wholesale_price','')::numeric;
  if length(coalesce(name_now,''))<2 or length(name_now)>120 or unit_now not in ('kg','l','un') or cost_now is null or cost_now<0 or cost_now>99999999 or cost_now::text in ('NaN','Infinity','-Infinity') or round(cost_now,2)<>cost_now or (unit_cost_now is not null and (unit_cost_now<=0 or unit_cost_now>99999999 or unit_cost_now::text in ('NaN','Infinity','-Infinity') or round(unit_cost_now,2)<>unit_cost_now)) then raise exception 'artisan_invalid_product';end if;
  if coalesce(v->>'family','') not in ('artisan','kit','complement','bar') then raise exception 'artisan_invalid_product';end if;
  if coalesce((v->>'active')::boolean,false) and cost_now<=0 then raise exception 'artisan_price_required';end if;
  name_now:=btrim(v->>'name');select id into category_key from public.categories where tenant_id=s and lower(name)=lower(coalesce(nullif(v->>'category',''),'Artesanais')) limit 1;
  if category_key is null then category_key:=(private.me_category(s,coalesce(nullif(v->>'category',''),'Artesanais'))->>'id')::uuid;end if;
  entity:=nullif(v->>'id','')::uuid;
  if entity is null then insert into public.products(tenant_id,name,category_id,price,wholesale_price,measure_unit,product_family,shop_visible,active,expiry_required,description,image_url,barcode,stock_qty) values(s,name_now,category_key,cost_now,unit_cost_now,unit_now,v->>'family',coalesce((v->>'shop_visible')::boolean,true),coalesce((v->>'active')::boolean,false),coalesce((v->>'expiry_required')::boolean,true),nullif(v->>'description',''),nullif(v->>'image_url',''),nullif(btrim(v->>'barcode'),''),0) returning id into entity;
  else select * into pr from public.products where tenant_id=s and id=entity and item_kind='product' for update;if not found then raise exception 'product_not_found';end if;old_state:=to_jsonb(pr);
   if (pr.stock_qty>0 or exists(select 1 from private.me_art_product_lots where tenant_id=s and product_id=pr.id)) and pr.measure_unit<>unit_now then raise exception 'artisan_unit_locked';end if;
   update public.products set name=name_now,category_id=category_key,price=cost_now,wholesale_price=unit_cost_now,measure_unit=unit_now,product_family=v->>'family',shop_visible=coalesce((v->>'shop_visible')::boolean,true),active=coalesce((v->>'active')::boolean,false),expiry_required=coalesce((v->>'expiry_required')::boolean,true),description=nullif(v->>'description',''),image_url=nullif(v->>'image_url',''),barcode=nullif(btrim(v->>'barcode'),'') where tenant_id=s and id=entity;
  end if;
 elsif a in ('product_receive','opening_lot') then
  select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid and item_kind='product' for update;if not found then raise exception 'product_not_found';end if;
  base_qty:=private.me_art_qty((v->>'quantity')::numeric,v->>'unit',pr.measure_unit);if base_qty<>round(base_qty,3) or (pr.measure_unit='un' and base_qty<>trunc(base_qty)) then raise exception 'artisan_product_precision';end if;
  total_now:=(v->>'total_cost')::numeric;received:=coalesce(nullif(v->>'received_on','')::date,today);expiry:=nullif(v->>'expires_on','')::date;code_now:=btrim(v->>'code');
  if total_now is null or total_now<0 or total_now>999999999 or total_now::text in ('NaN','Infinity','-Infinity') or round(total_now,2)<>total_now or received>today or length(coalesce(code_now,''))<1 or length(code_now)>80 then raise exception 'artisan_invalid_receipt';end if;
  if (pr.expiry_required and expiry is null) or (expiry is not null and (expiry<today or expiry<received)) then raise exception 'artisan_expiry_required';end if;
  if a='opening_lot' then
   if pr.traceable or pr.stock_qty<>base_qty then raise exception 'artisan_opening_quantity_mismatch';end if;
  elsif not pr.traceable and pr.stock_qty>0 then raise exception 'artisan_opening_lot_required';end if;
  insert into private.me_art_product_lots(tenant_id,product_id,code,quantity,remaining,unit_cost,received_on,expires_on,source,supplier,created_by) values(s,pr.id,code_now,base_qty,base_qty,total_now/base_qty,received,expiry,case when a='opening_lot' then 'opening' else 'purchase' end,nullif(v->>'supplier',''),auth.uid()) returning id into entity;
  update public.products set traceable=true,stock_qty=case when a='opening_lot' then stock_qty else coalesce(stock_qty,0)+base_qty end,cost=round((select sum(remaining*unit_cost)/nullif(sum(remaining),0) from private.me_art_product_lots where tenant_id=s and product_id=pr.id and remaining>0),2) where tenant_id=s and id=pr.id;
  if a='product_receive' then insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,pr.id,'restock',base_qty,stock_qty,auth.uid() from public.products where tenant_id=s and id=pr.id;end if;
 elsif a='recipe_save' then
  select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid and item_kind='product' for update;if not found then raise exception 'product_not_found';end if;
  req_qty:=(v->>'yield')::numeric;cost_now:=coalesce((v->>'labor_cost')::numeric,0);extra_now:=coalesce((v->>'overhead_cost')::numeric,0);unit_cost_now:=nullif(v->>'target_margin','')::numeric;
  if req_qty is null or req_qty<=0 or req_qty>999999 or req_qty<>round(req_qty,3) or req_qty::text in ('NaN','Infinity','-Infinity') or cost_now<0 or cost_now>99999999 or cost_now::text in ('NaN','Infinity','-Infinity') or extra_now<0 or extra_now>99999999 or extra_now::text in ('NaN','Infinity','-Infinity') or (unit_cost_now is not null and (unit_cost_now<0 or unit_cost_now>=100 or unit_cost_now::text in ('NaN','Infinity','-Infinity'))) then raise exception 'artisan_invalid_recipe';end if;
  if pr.measure_unit='un' and req_qty<>trunc(req_qty) then raise exception 'artisan_product_precision';end if;
  if jsonb_typeof(v->'components') is distinct from 'array' or jsonb_array_length(v->'components')<1 or jsonb_array_length(v->'components')>100 then raise exception 'artisan_recipe_components_required';end if;
  select to_jsonb(r) into old_state from private.me_art_sheets r where tenant_id=s and product_id=pr.id for update;
  insert into private.me_art_sheets(tenant_id,product_id,yield_quantity,labor_cost,overhead_cost,target_margin,instructions,updated_by) values(s,pr.id,req_qty,cost_now,extra_now,unit_cost_now,nullif(v->>'instructions',''),auth.uid()) on conflict(tenant_id,product_id) do update set revision=me_art_sheets.revision+1,yield_quantity=excluded.yield_quantity,labor_cost=excluded.labor_cost,overhead_cost=excluded.overhead_cost,target_margin=excluded.target_margin,instructions=excluded.instructions,updated_by=auth.uid(),updated_at=now() returning id into entity;
  delete from private.me_art_components where tenant_id=s and sheet_id=entity;
  for component in select * from jsonb_array_elements(v->'components') x loop
   if component.value->>'kind'='material' then select * into mat from private.me_art_materials where tenant_id=s and id=(component.value->>'id')::uuid and active;if not found then raise exception 'artisan_material_not_found';end if;
    base_qty:=private.me_art_qty((component.value->>'quantity')::numeric,component.value->>'unit',mat.base_unit);insert into private.me_art_components(tenant_id,sheet_id,material_id,quantity) values(s,entity,mat.id,base_qty);
   elsif component.value->>'kind'='product' then
    select * into pr from public.products where tenant_id=s and id=(component.value->>'id')::uuid and item_kind='product';if not found then raise exception 'product_not_found';end if;
    base_qty:=private.me_art_qty((component.value->>'quantity')::numeric,component.value->>'unit',pr.measure_unit);if base_qty<>round(base_qty,3) or (pr.measure_unit='un' and base_qty<>trunc(base_qty)) then raise exception 'artisan_product_precision';end if;
    insert into private.me_art_components(tenant_id,sheet_id,product_id,quantity) values(s,entity,pr.id,base_qty);
   else raise exception 'artisan_invalid_recipe';end if;
  end loop;
  with recursive graph(node,path,cycle) as (select (v->>'product_id')::uuid,array[(v->>'product_id')::uuid],false union all select c.product_id,g.path||c.product_id,c.product_id=any(g.path) from graph g join private.me_art_sheets r on r.tenant_id=s and r.product_id=g.node join private.me_art_components c on c.tenant_id=s and c.sheet_id=r.id and c.product_id is not null where not g.cycle and cardinality(g.path)<20) select coalesce(bool_or(cycle or cardinality(path)>=20),false) into cycle_found from graph;
  if cycle_found then raise exception 'artisan_recipe_cycle';end if;
 elsif a='produce' then
  select * into sheet from private.me_art_sheets where tenant_id=s and id=(v->>'recipe_id')::uuid for update;if not found then raise exception 'artisan_recipe_required';end if;
  select * into pr from public.products where tenant_id=s and id=sheet.product_id for update;
  if not pr.traceable and pr.stock_qty>0 then raise exception 'artisan_opening_lot_required';end if;
  scale_now:=(v->>'scale')::numeric;actual_now:=(v->>'actual_quantity')::numeric;extra_now:=coalesce((v->>'extra_cost')::numeric,0);received:=coalesce(nullif(v->>'produced_on','')::date,today);expiry:=nullif(v->>'expires_on','')::date;code_now:=btrim(v->>'code');
  if scale_now is null or scale_now<=0 or scale_now>999999 or scale_now<>round(scale_now,3) or scale_now::text in ('NaN','Infinity','-Infinity') or actual_now is null or actual_now<=0 or actual_now>999999 or actual_now<>round(actual_now,3) or actual_now::text in ('NaN','Infinity','-Infinity') or extra_now<0 or extra_now>99999999 or extra_now::text in ('NaN','Infinity','-Infinity') or received>today or length(coalesce(code_now,''))<1 or length(code_now)>80 then raise exception 'artisan_invalid_production';end if;
  if pr.measure_unit='un' and actual_now<>trunc(actual_now) then raise exception 'artisan_product_precision';end if;
  if (pr.expiry_required and expiry is null) or (expiry is not null and (expiry<today or expiry<received)) then raise exception 'artisan_expiry_required';end if;
  entity:=gen_random_uuid();planned_now:=sheet.yield_quantity*scale_now;
  insert into private.me_art_batches(id,tenant_id,product_id,sheet_id,recipe_revision,code,produced_on,expires_on,recipe_scale,planned_quantity,actual_quantity,total_cost,unit_cost,recipe_snapshot,produced_by) values(entity,s,pr.id,sheet.id,sheet.revision,code_now,received,expiry,scale_now,planned_now,actual_now,0,0,jsonb_build_object('recipe',to_jsonb(sheet),'extra_cost',extra_now,'components',(select jsonb_agg(to_jsonb(c)) from private.me_art_components c where tenant_id=s and sheet_id=sheet.id)),auth.uid());
  total_now:=(sheet.labor_cost+sheet.overhead_cost)*scale_now+extra_now;
  for component in select * from private.me_art_components where tenant_id=s and sheet_id=sheet.id order by coalesce(material_id,product_id) loop
   req_qty:=round(component.quantity*scale_now,6);
   if component.material_id is not null then
    if not exists(select 1 from private.me_art_materials where tenant_id=s and id=component.material_id and active) then raise exception 'artisan_material_not_found';end if;
    total_now:=total_now+private.me_art_take(s,'material',component.material_id,req_qty,entity,null,null,received);
   else
    if req_qty<>round(req_qty,3) then raise exception 'artisan_product_precision';end if;
    if not exists(select 1 from public.products where tenant_id=s and id=component.product_id and traceable) then raise exception 'artisan_component_lots_required';end if;
    total_now:=total_now+private.me_art_take(s,'product',component.product_id,req_qty,entity,null,null,received);
    update public.products set stock_qty=stock_qty-req_qty where tenant_id=s and id=component.product_id;
    insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,component.product_id,'adjustment',-req_qty,stock_qty,auth.uid() from public.products where tenant_id=s and id=component.product_id;
   end if;
  end loop;
  update private.me_art_batches set total_cost=total_now,unit_cost=total_now/actual_now where tenant_id=s and id=entity;
  insert into private.me_art_product_lots(tenant_id,product_id,batch_id,code,quantity,remaining,unit_cost,received_on,expires_on,source,created_by) values(s,pr.id,entity,code_now,actual_now,actual_now,total_now/actual_now,received,expiry,'production',auth.uid());
  update public.products set traceable=true,stock_qty=coalesce(stock_qty,0)+actual_now,cost=round((select sum(remaining*unit_cost)/nullif(sum(remaining),0) from private.me_art_product_lots where tenant_id=s and product_id=pr.id and remaining>0),2) where tenant_id=s and id=pr.id;
  insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,pr.id,'restock',actual_now,stock_qty,auth.uid() from public.products where tenant_id=s and id=pr.id;
 elsif a in ('block_lot','lot_expiry','writeoff') then
  if length(reason_now)<3 then raise exception 'artisan_reason_required';end if;
  if v->>'kind'='material' then select * into lot from private.me_art_material_lots where tenant_id=s and id=(v->>'lot_id')::uuid for update;
  else select * into lot from private.me_art_product_lots where tenant_id=s and id=(v->>'lot_id')::uuid for update;end if;if not found then raise exception 'artisan_lot_not_found';end if;entity:=lot.id;old_state:=to_jsonb(lot);
  if a='block_lot' then
   if coalesce((v->>'blocked')::boolean,true) then perform private.me_art_block_downstream(s,v->>'kind',lot.id);end if;
   if v->>'kind'='material' then update private.me_art_material_lots set blocked=coalesce((v->>'blocked')::boolean,true) where tenant_id=s and id=lot.id;else update private.me_art_product_lots set blocked=coalesce((v->>'blocked')::boolean,true) where tenant_id=s and id=lot.id;end if;
  elsif a='lot_expiry' then
   expiry:=nullif(v->>'expires_on','')::date;if expiry is null or expiry<lot.received_on then raise exception 'artisan_expiry_required';end if;
   if v->>'kind'='material' then update private.me_art_material_lots set expires_on=expiry where tenant_id=s and id=lot.id;else update private.me_art_product_lots set expires_on=expiry where tenant_id=s and id=lot.id;end if;
  else
   req_qty:=(v->>'quantity')::numeric;if req_qty is null or req_qty<=0 or req_qty>lot.remaining or req_qty::text in ('NaN','Infinity','-Infinity') then raise exception 'artisan_invalid_quantity';end if;
   if v->>'kind'='material' then update private.me_art_material_lots set remaining=remaining-req_qty where tenant_id=s and id=lot.id;
   else if req_qty<>round(req_qty,3) then raise exception 'artisan_product_precision';end if;
    update private.me_art_product_lots set remaining=remaining-req_qty where tenant_id=s and id=lot.id;update public.products set stock_qty=stock_qty-req_qty where tenant_id=s and id=lot.product_id;
    insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,lot.product_id,'correction',-req_qty,stock_qty,auth.uid() from public.products where tenant_id=s and id=lot.product_id;
   end if;
  end if;
 elsif a='produce_void' then
  if length(reason_now)<3 then raise exception 'artisan_reason_required';end if;
  select * into batch from private.me_art_batches where tenant_id=s and id=(v->>'batch_id')::uuid and status='released' for update;if not found then raise exception 'artisan_batch_not_found';end if;entity:=batch.id;old_state:=to_jsonb(batch);
  select * into lot from private.me_art_product_lots where tenant_id=s and batch_id=batch.id for update;if lot.remaining<>lot.quantity then raise exception 'artisan_batch_already_moved';end if;
  update private.me_art_product_lots set remaining=0,blocked=true where tenant_id=s and id=lot.id;update public.products set stock_qty=stock_qty-batch.actual_quantity where tenant_id=s and id=batch.product_id;
  insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,batch.product_id,'correction',-batch.actual_quantity,stock_qty,auth.uid() from public.products where tenant_id=s and id=batch.product_id;
  for component in select * from private.me_art_consumptions where tenant_id=s and batch_id=batch.id and not reversed order by id for update loop
   if component.kind='material' then update private.me_art_material_lots set remaining=remaining+component.quantity where tenant_id=s and id=component.lot_id;
   else update private.me_art_product_lots set remaining=remaining+component.quantity where tenant_id=s and id=component.lot_id returning product_id into category_key;
    update public.products set stock_qty=stock_qty+component.quantity where tenant_id=s and id=category_key;
    insert into public.inventory_movements(tenant_id,product_id,movement_type,quantity_delta,balance_after,created_by) select s,category_key,'correction',component.quantity,stock_qty,auth.uid() from public.products where tenant_id=s and id=category_key;
   end if;
  end loop;
  update private.me_art_consumptions set reversed=true where tenant_id=s and batch_id=batch.id;update private.me_art_batches set status='voided' where tenant_id=s and id=batch.id;
 else raise exception 'artisan_unknown_action';end if;
 if context_created>0 then delete from private.me_art_context where tenant_id=s;end if;
 result:=jsonb_build_object('ok',true,'id',entity,'cost',case when a='produce' then total_now end,'unitCost',case when a='produce' then total_now/actual_now end);
 insert into private.me_art_history(tenant_id,actor_id,action,entity_id,details) values(s,auth.uid(),a,entity,jsonb_build_object('request',v,'before',old_state,'result',result));
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'artisan_'||a,'artisan',entity::text,jsonb_build_object('module','artisan','reason',reason_now));
 insert into private.me_art_requests(id,tenant_id,actor_id,action,payload,result) values(key,s,auth.uid(),a,v,result);return result;
end $$;
revoke all on function private.me_artisan(text,uuid,jsonb) from public,anon;
grant execute on function private.me_artisan(text,uuid,jsonb) to authenticated;
create or replace function public.me_artisan(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.me_artisan(a,s,v)$$;
revoke all on function public.me_artisan(text,uuid,jsonb) from public,anon;
grant execute on function public.me_artisan(text,uuid,jsonb) to authenticated;
