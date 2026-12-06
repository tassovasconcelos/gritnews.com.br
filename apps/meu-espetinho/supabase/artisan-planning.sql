-- Demand planning: estimates only; never posts purchases, production or payments.
create or replace function private.me_art_planning(s uuid,days_now integer) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare demands jsonb:='{}';materials_now jsonb:='{}';plans jsonb:='[]';buy jsonb:='[]';r record;component_now record;need numeric;available_now numeric;make_now numeric;scale_now numeric;raw_need numeric;today date:=(now() at time zone 'America/Sao_Paulo')::date;last_cost numeric;
begin
 if days_now<1 or days_now>90 then raise exception 'artisan_invalid_horizon';end if;
 for r in select i.product_id,sum(i.quantity)/30*days_now quantity from public.order_items i join public.orders o on o.id=i.order_id and o.tenant_id=s where i.tenant_id=s and i.item_kind='product' and o.status='closed' and o.closed_at>=((today-29)::timestamp at time zone 'America/Sao_Paulo') and o.closed_at<((today+1)::timestamp at time zone 'America/Sao_Paulo') group by i.product_id loop demands:=jsonb_set(demands,array[r.product_id::text],to_jsonb(r.quantity));end loop;
 -- Active targets contribute only their proportional remaining demand in the horizon.
 for r in select g.*,p.traceable,p.stock_qty from private.me_art_goals g join public.products p on p.id=g.product_id and p.tenant_id=s where g.tenant_id=s and g.date_from<=today+days_now-1 and g.date_to>=today loop
  select coalesce(sum(actual_quantity),0) into make_now from private.me_art_batches where tenant_id=s and product_id=r.product_id and status='released' and produced_on between r.date_from and r.date_to;
  select coalesce(sum(i.quantity),0) into need from public.order_items i join public.orders o on o.id=i.order_id and o.tenant_id=s where i.tenant_id=s and i.product_id=r.product_id and o.status='closed' and (o.closed_at at time zone 'America/Sao_Paulo')::date between r.date_from and r.date_to;
  available_now:=case when r.traceable then private.me_art_available(s,r.product_id) else coalesce(r.stock_qty,0) end;
  scale_now:=(least(r.date_to,today+days_now-1)-greatest(r.date_from,today)+1)::numeric/(r.date_to-greatest(r.date_from,today)+1);
  raw_need:=greatest(greatest(coalesce(r.production_target,0)-make_now,0)*scale_now+available_now,greatest(coalesce(r.sales_target,0)-need,0)*scale_now);
  if r.production_target is null then raw_need:=greatest(coalesce(r.sales_target,0)-need,0)*scale_now;end if;
  demands:=jsonb_set(demands,array[r.product_id::text],to_jsonb(greatest(coalesce((demands->>r.product_id::text)::numeric,0),raw_need)));
 end loop;
 -- Highest ancestor first: kits add component demand before component production is planned.
 for r in with recursive graph(id,depth,path) as (
 select p.id,0,array[p.id] from public.products p where p.tenant_id=s and p.item_kind='product'
 union all select c.product_id,g.depth+1,g.path||c.product_id from graph g join private.me_art_sheets sh on sh.tenant_id=s and sh.product_id=g.id join private.me_art_components c on c.tenant_id=s and c.sheet_id=sh.id and c.product_id is not null where g.depth<19 and not c.product_id=any(g.path)
 ), ranked as(select id,max(depth) depth from graph group by id)
 select p.*,sh.id sheet_id,sh.yield_quantity,rk.depth from public.products p join ranked rk on rk.id=p.id left join private.me_art_sheets sh on sh.tenant_id=s and sh.product_id=p.id where p.tenant_id=s and p.item_kind='product' order by rk.depth,p.id loop
  need:=coalesce((demands->>r.id::text)::numeric,0);available_now:=case when r.traceable then private.me_art_available(s,r.id) else coalesce(r.stock_qty,0) end;make_now:=greatest(need-available_now,0);
  if r.measure_unit='un' then make_now:=ceil(make_now);else make_now:=ceil(make_now*1000)/1000;end if;
  if r.sheet_id is not null and make_now>0 then
   scale_now:=ceil(make_now/r.yield_quantity);make_now:=scale_now*r.yield_quantity;
   for component_now in select * from private.me_art_components where tenant_id=s and sheet_id=r.sheet_id loop
    if component_now.material_id is not null then materials_now:=jsonb_set(materials_now,array[component_now.material_id::text],to_jsonb(coalesce((materials_now->>component_now.material_id::text)::numeric,0)+component_now.quantity*scale_now));
    else demands:=jsonb_set(demands,array[component_now.product_id::text],to_jsonb(coalesce((demands->>component_now.product_id::text)::numeric,0)+component_now.quantity*scale_now));end if;
   end loop;
  else scale_now:=null;end if;
  if need>0 then plans:=plans||jsonb_build_array(jsonb_build_object('id',r.id,'name',r.name,'unit',r.measure_unit,'demand',need,'available',available_now,'quantity',make_now,'recipe_id',r.sheet_id,'scale',scale_now,'action',case when r.sheet_id is null then 'purchase' else 'produce' end));end if;
 end loop;
 for r in select * from private.me_art_materials where tenant_id=s and active order by name loop
  raw_need:=coalesce((materials_now->>r.id::text)::numeric,0);
  select coalesce(sum(remaining),0) into available_now from private.me_art_material_lots where tenant_id=s and material_id=r.id and not blocked and (expires_on is null or expires_on>=today);
  make_now:=greatest(raw_need+r.min_stock-available_now,0);
  select unit_cost into last_cost from private.me_art_material_lots where tenant_id=s and material_id=r.id order by received_on desc,receipt_sequence desc limit 1;
  if raw_need>0 or make_now>0 then buy:=buy||jsonb_build_array(jsonb_build_object('id',r.id,'name',r.name,'unit',r.base_unit,'need',raw_need,'available',available_now,'minimum',r.min_stock,'purchase',make_now,'estimate',make_now*last_cost));end if;
 end loop;
 return jsonb_build_object('days',days_now,'historyDays',30,'products',plans,'materials',buy,'basis','sales_30_days_and_active_targets','automaticPurchase',false);
end $$;
revoke all on function private.me_art_planning(uuid,integer) from public,anon,authenticated;

create or replace function private.me_art_block_downstream(s uuid,kind_now text,lot_now uuid) returns void language plpgsql security definer set search_path='' as $$begin
 with recursive affected(id) as (
 select l.id from private.me_art_product_lots l where l.tenant_id=s and ((kind_now='product' and l.id=lot_now) or (kind_now='material' and exists(select 1 from private.me_art_consumptions c where c.tenant_id=s and c.kind='material' and c.lot_id=lot_now and c.batch_id=l.batch_id and not c.reversed)))
 union select output.id from affected parent join private.me_art_consumptions c on c.tenant_id=s and c.kind='product' and c.lot_id=parent.id and c.batch_id is not null and not c.reversed join private.me_art_product_lots output on output.tenant_id=s and output.batch_id=c.batch_id
 ) update private.me_art_product_lots set blocked=true where tenant_id=s and id in(select id from affected);
end $$;
revoke all on function private.me_art_block_downstream(uuid,text,uuid) from public,anon,authenticated;
