-- Dedicated artisan/convenience POS reuses orders, receipts, cash and lot allocation.
alter table private.me_account_closures drop constraint if exists me_account_closures_method_check;
alter table private.me_account_closures add constraint me_account_closures_method_check check(method in ('cash','pix','credit_card','debit_card','other','fiado'));
create or replace function private.me_art_shop(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text;key uuid;entity uuid;previous private.me_art_requests;result jsonb;customer_now public.customers;pr public.products;c record;oid uuid;qty_now numeric;price_now numeric;total_now numeric:=0;fee_now numeric:=0;method_now text;received_now numeric;expected_now numeric;context_created integer;credit_limit_now numeric;balance_now numeric;receipt_now jsonb;profile_now text;delivery_now private.me_art_deliveries;
begin
 r:=private.me_operation_role(s);if coalesce(r,'') not in ('owner','manager','cashier') then raise exception 'forbidden' using errcode='42501';end if;
 if a='state' then return jsonb_build_object('role',r,'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'category',cat.name,'unit',p.measure_unit,'price',case when p.happy_hour then coalesce(p.happy_hour_price,p.price) else p.price end,'wholesale_price',p.wholesale_price,'image_url',p.image_url,'available',case when p.traceable then private.me_art_available(s,p.id) else p.stock_qty end)) from public.products p left join public.categories cat on cat.id=p.category_id and cat.tenant_id=s where p.tenant_id=s and p.item_kind='product' and p.shop_visible and private.me_product_available(s,p.id)),'[]'::jsonb),'customers',coalesce((select jsonb_agg(to_jsonb(cu)||jsonb_build_object('credit_enabled',coalesce(ca.enabled,false))) from public.customers cu left join public.customer_credit_accounts ca on ca.tenant_id=s and ca.customer_id=cu.id where cu.tenant_id=s),'[]'::jsonb),'deliveryProduct', (select jsonb_build_object('id',p.id,'price',p.price,'name',p.name,'active',p.active) from private.me_art_settings st join public.products p on p.id=st.delivery_product_id and p.tenant_id=s where st.tenant_id=s),'deliveries',coalesce((select jsonb_agg(to_jsonb(x)) from(select d.*,cu.name customer_name,cu.phone,o.label from private.me_art_deliveries d join public.orders o on o.id=d.order_id and o.tenant_id=s left join public.customers cu on cu.id=d.customer_id and cu.tenant_id=s where d.tenant_id=s order by d.created_at desc limit 100)x),'[]'::jsonb));end if;
 if a='customer_history' then
  if not exists(select 1 from public.customers where tenant_id=s and id=(v->>'customer_id')::uuid) then raise exception 'invalid_customer';end if;
  return jsonb_build_object('orders',coalesce((select jsonb_agg(to_jsonb(x)) from(select o.id,o.label,o.closed_at,o.status,coalesce(ad.adjusted_total,o.total) total,o.settlement_status,d.status delivery_status,(select jsonb_agg(jsonb_build_object('name',i.product_name,'quantity',i.quantity,'price',i.unit_price)) from public.order_items i where i.tenant_id=s and i.order_id=o.id) items from public.orders o left join private.me_closed_adjustments ad on ad.tenant_id=s and ad.order_id=o.id left join private.me_art_deliveries d on d.tenant_id=s and d.order_id=o.id where o.tenant_id=s and o.customer_id=(v->>'customer_id')::uuid order by o.opened_at desc limit 100)x),'[]'::jsonb));end if;
 key:=(v->>'request_id')::uuid;if key is null then raise exception 'artisan_request_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-art-request:'||key::text,0));perform pg_advisory_xact_lock(hashtextextended('me-art:'||s::text,0));
 select * into previous from private.me_art_requests where id=key;if found then if previous.tenant_id<>s or previous.actor_id<>auth.uid() or previous.action<>a or previous.payload<>v then raise exception 'artisan_request_conflict';end if;return previous.result;end if;
 insert into private.me_art_context values(s,auth.uid(),txid_current()) on conflict do nothing;get diagnostics context_created=row_count;
 if a='customer_save' then
  if length(btrim(coalesce(v->>'name','')))<2 or length(v->>'name')>120 or coalesce(v->>'customer_kind','consumer') not in ('consumer','reseller') then raise exception 'invalid_customer';end if;
  entity:=nullif(v->>'id','')::uuid;
  if entity is null then insert into public.customers(tenant_id,name,phone,customer_kind,business_name,document,address,notes,resale_approved) values(s,btrim(v->>'name'),nullif(v->>'phone',''),coalesce(v->>'customer_kind','consumer'),nullif(v->>'business_name',''),nullif(v->>'document',''),nullif(v->>'address',''),nullif(v->>'notes',''),r in ('owner','manager') and coalesce((v->>'resale_approved')::boolean,false)) returning id into entity;
  else
   select * into customer_now from public.customers where tenant_id=s and id=entity for update;if not found then raise exception 'invalid_customer';end if;
   update public.customers set name=btrim(v->>'name'),phone=nullif(v->>'phone',''),customer_kind=coalesce(v->>'customer_kind','consumer'),business_name=nullif(v->>'business_name',''),document=nullif(v->>'document',''),address=nullif(v->>'address',''),notes=nullif(v->>'notes',''),resale_approved=case when r in ('owner','manager') then coalesce((v->>'resale_approved')::boolean,false) else customer_now.resale_approved end where tenant_id=s and id=entity;
  end if;
 elsif a='delivery_settings' then
  if r not in ('owner','manager') then raise exception 'forbidden';end if;price_now:=(v->>'price')::numeric;
  if price_now is null or price_now<=0 or price_now>999999 or round(price_now,2)<>price_now or price_now::text in ('NaN','Infinity','-Infinity') then raise exception 'artisan_invalid_price';end if;
  select id into entity from public.products where tenant_id=s and delivery_service for update;
  if entity is null then insert into public.products(tenant_id,name,price,item_kind,delivery_service,active,stock_qty,expiry_required) values(s,'Entrega',price_now,'service',true,coalesce((v->>'active')::boolean,true),0,false) returning id into entity;
  else update public.products set price=price_now,active=coalesce((v->>'active')::boolean,true) where tenant_id=s and id=entity;end if;
  insert into private.me_art_settings(tenant_id,delivery_product_id) values(s,entity) on conflict(tenant_id) do update set delivery_product_id=excluded.delivery_product_id;
 elsif a='delivery_status' then
  select * into delivery_now from private.me_art_deliveries where tenant_id=s and id=(v->>'id')::uuid for update;if not found then raise exception 'artisan_delivery_not_found';end if;entity:=delivery_now.id;
  if v->>'status' not in ('pending','in_transit','delivered','cancelled') or length(btrim(coalesce(v->>'note','')))<3 then raise exception 'artisan_reason_required';end if;
  update private.me_art_deliveries set status=v->>'status',note=v->>'note',updated_by=auth.uid(),updated_at=now() where tenant_id=s and id=entity;
 elsif a='checkout' then
  if jsonb_typeof(v->'items') is distinct from 'array' or jsonb_array_length(v->'items')<1 or jsonb_array_length(v->'items')>100 then raise exception 'empty_order';end if;
  if (select count(*) from jsonb_array_elements(v->'items'))<>(select count(distinct x->>'id') from jsonb_array_elements(v->'items') x) then raise exception 'artisan_duplicate_cart_item';end if;
  profile_now:=coalesce(v->>'profile','retail');if profile_now not in ('retail','reseller') then raise exception 'artisan_invalid_profile';end if;
  if nullif(v->>'customer_id','') is not null then select * into customer_now from public.customers where tenant_id=s and id=(v->>'customer_id')::uuid for update;if not found then raise exception 'invalid_customer';end if;end if;
  if profile_now='reseller' and (customer_now.id is null or customer_now.customer_kind<>'reseller' or not customer_now.resale_approved) then raise exception 'artisan_reseller_not_approved';end if;
  oid:=gen_random_uuid();entity:=oid;
  insert into public.orders(id,tenant_id,customer_id,label,opened_by,assigned_to,sales_channel,commercial_profile) values(oid,s,customer_now.id,'Loja · '||coalesce(customer_now.name,'Balcão'),auth.uid(),auth.uid(),'artisan',profile_now);
  for c in select value from jsonb_array_elements(v->'items') order by value->>'id' loop
   select * into pr from public.products where tenant_id=s and id=(c.value->>'id')::uuid and item_kind='product' and shop_visible for update;
   if not found or not coalesce(private.me_product_available(s,pr.id),false) then raise exception 'product_unavailable';end if;
   qty_now:=private.me_art_qty((c.value->>'quantity')::numeric,pr.measure_unit,pr.measure_unit);
   if round(qty_now,3)<>qty_now or (pr.measure_unit='un' and trunc(qty_now)<>qty_now) then raise exception 'artisan_product_precision';end if;
   price_now:=private.me_product_order_price(s,oid,pr.id);
   if price_now is null or price_now<=0 then raise exception 'artisan_price_required';end if;
   insert into public.order_items(tenant_id,order_id,product_id,product_name,unit_price,quantity,total,created_by) values(s,oid,pr.id,pr.name,price_now,qty_now,round(price_now*qty_now,2),auth.uid());total_now:=total_now+round(price_now*qty_now,2);
  end loop;
  if coalesce((v->>'delivery')::boolean,false) then
   if length(btrim(coalesce(v->>'address','')))<5 then raise exception 'artisan_address_required';end if;
   select p.* into pr from private.me_art_settings st join public.products p on p.id=st.delivery_product_id and p.tenant_id=s and p.active where st.tenant_id=s;
   if not found then raise exception 'artisan_delivery_not_configured';end if;fee_now:=pr.price;total_now:=total_now+fee_now;
   insert into public.order_items(tenant_id,order_id,product_id,product_name,unit_price,quantity,total,created_by) values(s,oid,pr.id,pr.name,fee_now,1,fee_now,auth.uid());
   insert into private.me_art_deliveries(tenant_id,order_id,customer_id,address,fee,created_by) values(s,oid,customer_now.id,btrim(v->>'address'),fee_now,auth.uid());
  end if;
  update public.orders set subtotal=total_now,total=total_now where tenant_id=s and id=oid;
  expected_now:=(v->>'expected_total')::numeric;method_now:=v->>'method';received_now:=(v->>'received')::numeric;
  if expected_now is null or expected_now<>total_now then raise exception 'order_total_changed_refresh_required';end if;
  if method_now='fiado' then
   if customer_now.id is null then raise exception 'customer_required';end if;
   select credit_limit into credit_limit_now from public.customer_credit_accounts where tenant_id=s and customer_id=customer_now.id and enabled;if not found then raise exception 'credit_not_authorized';end if;
   select coalesce(sum(case when entry_type='charge' then amount else -amount end),0) into balance_now from public.customer_credit_entries where tenant_id=s and customer_id=customer_now.id;
   if credit_limit_now is not null and balance_now+total_now>credit_limit_now then raise exception 'credit_limit_exceeded';end if;
   perform private.close_order_atomic_internal(s,oid,auth.uid(),total_now,'fiado',customer_now.id,false);
   receipt_now:=jsonb_build_object('id',oid,'label','Loja · '||customer_now.name,'customerId',customer_now.id,'customerName',customer_now.name,'customerPhone',customer_now.phone,'businessName',(select name from public.tenants where id=s),'logoUrl',(select logo_url from public.tenants where id=s),'openedAt',now(),'closedAt',now(),'total',total_now,'subtotal',total_now,'discount',0,'serviceFee',0,'servicePercent',0,'serviceWaived',false,'method','fiado','received',0,'changeDue',0,'items',(select jsonb_agg(jsonb_build_object('productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price)) from public.order_items where tenant_id=s and order_id=oid));
   insert into private.me_account_closures(order_id,tenant_id,submitted_by,method,amount,received,change_due,receipt) values(oid,s,auth.uid(),'fiado',total_now,0,0,receipt_now);
  else perform private.me_account('close',s,jsonb_build_object('order_id',oid,'method',method_now,'received',received_now,'expected_total',total_now));end if;
 else raise exception 'artisan_unknown_action';end if;
 if context_created>0 then delete from private.me_art_context where tenant_id=s;end if;
 result:=jsonb_build_object('ok',true,'id',entity,'total',total_now);
 insert into private.me_art_requests(id,tenant_id,actor_id,action,payload,result) values(key,s,auth.uid(),a,v,result);
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'artisan_'||a,'artisan',entity::text,'{"module":"artisan"}');return result;
end $$;
revoke all on function private.me_art_shop(text,uuid,jsonb) from public,anon;
grant execute on function private.me_art_shop(text,uuid,jsonb) to authenticated;
create or replace function public.me_art_shop(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.me_art_shop(a,s,v)$$;
revoke all on function public.me_art_shop(text,uuid,jsonb) from public,anon;
grant execute on function public.me_art_shop(text,uuid,jsonb) to authenticated;

create or replace function private.me_service_quote(s uuid,o uuid,w boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;current_order public.orders;rate numeric;base numeric;subtotal_now numeric;fee numeric;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if coalesce(w,false) and r not in ('owner','manager') then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
 select * into current_order from public.orders where tenant_id=s and id=o;
 if not found or current_order.status<>'open' then raise exception 'order_not_open';end if;
 select case when current_order.sales_channel='artisan' then 0 when service_charge_enabled then service_charge_percent else 0 end into rate from public.tenants where id=s;
 select coalesce(sum(total),0) into subtotal_now from public.order_items where tenant_id=s and order_id=o;
 base:=greatest(0,subtotal_now-current_order.discount);fee:=case when coalesce(w,false) or current_order.service_waived_by is not null then 0 else round(base*rate/100,2) end;
 return jsonb_build_object('subtotal',subtotal_now,'discount',current_order.discount,'servicePercent',rate,'serviceFee',fee,'serviceWaived',coalesce(w,false) or current_order.service_waived_by is not null,'canWaiveService',r in ('owner','manager'),'total',base+fee);
end $$;
revoke all on function private.me_service_quote(uuid,uuid,boolean) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION private.me_order_settlement_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare subtotal_now numeric;role_now text;configured_percent numeric;expected_fee numeric;
begin
 role_now:=private.me_operation_role(new.tenant_id);
 if new.status='closed' and (tg_op='INSERT' or old.status is distinct from new.status) then
  if coalesce(role_now,'') not in ('owner','manager','cashier') and not (
   coalesce(role_now,'')='attendant' and tg_op='UPDATE' and new.closed_by=auth.uid() and exists(
    select 1 from private.me_account_closures c where c.order_id=new.id and c.tenant_id=new.tenant_id
     and c.submitted_by=auth.uid() and c.review_status='pending' and c.amount=new.total
   )
  ) then raise exception 'settlement_forbidden';end if;
  select coalesce(sum(total),0) into subtotal_now from public.order_items where tenant_id=new.tenant_id and order_id=new.id;
  select case when new.sales_channel='artisan' then 0 when service_charge_enabled then service_charge_percent else 0 end into configured_percent from public.tenants where id=new.tenant_id;
  if new.service_waived_by is not null and not (tg_op='UPDATE' and old.service_waived_by is not null and old.service_waived_by=new.service_waived_by) and (role_now not in ('owner','manager') or new.service_waived_by is distinct from auth.uid()) then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
  expected_fee:=case when new.service_waived_by is not null then 0 else round(greatest(0,subtotal_now-new.discount)*configured_percent/100,2) end;
  if new.subtotal<>subtotal_now or new.service_percent<>configured_percent or new.service_fee<>expected_fee or new.total<>greatest(0,subtotal_now-new.discount)+expected_fee then raise exception 'order_total_changed_refresh_required';end if;
 end if;
 if tg_op='UPDATE' and old.status='closed' and role_now not in ('owner','manager') and
  (new.total is distinct from old.total or new.discount is distinct from old.discount or new.service_fee is distinct from old.service_fee or new.service_percent is distinct from old.service_percent or new.service_waived_by is distinct from old.service_waived_by)
 then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
 if tg_op='INSERT' and role_now='attendant' then
  if new.status<>'open' or new.opened_by is distinct from auth.uid() or new.assigned_to is distinct from auth.uid()
   or new.subtotal<>0 or new.total<>0 or new.discount<>0 or new.closed_at is not null or new.closed_by is not null then raise exception 'invalid_waiter_order';end if;
  if new.customer_id is not null and not exists(select 1 from public.customers where id=new.customer_id and tenant_id=new.tenant_id) then raise exception 'invalid_customer';end if;
 end if;
 if ((tg_op='INSERT' and new.service_waived_by is not null) or (tg_op='UPDATE' and old.service_waived_by is distinct from new.service_waived_by)) and new.status='open' and (coalesce(role_now,'') not in ('owner','manager') or (new.service_waived_by is not null and new.service_waived_by is distinct from auth.uid())) then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
 if tg_op='UPDATE' and old.status='closed' and new.cover_waived_by is distinct from old.cover_waived_by then raise exception 'closed_sale_locked';end if;
 if ((tg_op='INSERT' and new.cover_waived_by is not null) or (tg_op='UPDATE' and old.cover_waived_by is distinct from new.cover_waived_by)) and (coalesce(role_now,'') not in ('owner','manager') or (new.cover_waived_by is not null and new.cover_waived_by is distinct from auth.uid())) then raise exception 'cover_removal_forbidden' using errcode='42501';end if;
 return new;
end $function$;
revoke all on function private.me_order_settlement_guard() from public,anon,authenticated;
