-- Requires account-archive.sql. Friends pricing is chosen before the first launch.
alter table public.products add column if not exists friend_price numeric(12,2) check(friend_price>0 and friend_price<=9999999999.99);
alter table public.orders add column if not exists price_table text not null default 'standard' check(price_table in ('standard','friends'));
alter table public.orders add column if not exists pricing_started_at timestamptz;
alter table public.order_items add column if not exists item_revision integer not null default 0;
alter table public.order_items add column if not exists note text;
create table if not exists private.me_catalog_edit_requests(id uuid primary key,tenant_id uuid not null references public.tenants(id),actor_id uuid not null references auth.users(id),action text not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now());
create table if not exists private.me_item_correction_context(order_id uuid primary key references public.orders(id),tenant_id uuid not null references public.tenants(id),actor_id uuid not null references auth.users(id),transaction_id bigint not null);
alter table private.me_catalog_edit_requests enable row level security;alter table private.me_item_correction_context enable row level security;
revoke all on private.me_catalog_edit_requests,private.me_item_correction_context from public,anon,authenticated;

alter table public.categories add column if not exists active boolean not null default true;
alter table public.categories add column if not exists happy_hour_menu boolean not null default false;
create unique index if not exists me_one_happy_category on public.categories(tenant_id) where happy_hour_menu;
create or replace function private.me_product_available(s uuid,p uuid) returns boolean language sql stable security definer set search_path='' as $$
 select pr.active and case when pr.happy_hour then t.happy_hour_enabled and coalesce((select active from public.categories where tenant_id=s and happy_hour_menu),true) else coalesce(c.active,true) and not coalesce(c.happy_hour_menu,false) end
 from public.products pr join public.tenants t on t.id=pr.tenant_id left join public.categories c on c.id=pr.category_id and c.tenant_id=s where pr.tenant_id=s and pr.id=p
$$;
revoke all on function private.me_product_available(uuid,uuid) from public,anon,authenticated;
create or replace function private.me_happy_category(s uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare c uuid;begin
 perform 1 from public.tenants where id=s for update;
 select id into c from public.categories where tenant_id=s and happy_hour_menu;
 if c is null then
  select id into c from public.categories where tenant_id=s and lower(name)='happy hour' order by id limit 1;
  if c is null then insert into public.categories(tenant_id,name,active,happy_hour_menu) values(s,'Happy Hour',(select happy_hour_enabled from public.tenants where id=s),true) returning id into c;
  else update public.categories set happy_hour_menu=true,active=(select happy_hour_enabled from public.tenants where id=s) where id=c;end if;
 end if;return c;
end $$;
revoke all on function private.me_happy_category(uuid) from public,anon,authenticated;
create or replace function private.me_product_order_price(s uuid,o uuid,p uuid) returns numeric language sql stable security definer set search_path='' as $$
 select case when ord.price_table='friends' and pr.item_kind='product' and pr.friend_price is not null then pr.friend_price when pr.happy_hour then coalesce(pr.happy_hour_price,pr.price) else pr.price end
 from public.orders ord join public.products pr on pr.tenant_id=ord.tenant_id where ord.tenant_id=s and ord.id=o and pr.id=p
$$;
revoke all on function private.me_product_order_price(uuid,uuid,uuid) from public,anon,authenticated;
create or replace function private.me_order_pricing_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r text;begin
 r:=private.me_operation_role(new.tenant_id);
 if tg_op='INSERT' then
  if new.price_table<>'standard' and coalesce(r,'') not in ('owner','manager') then raise exception 'friends_price_forbidden';end if;
 elsif old.price_table is distinct from new.price_table then
  if old.status<>'open' or old.pricing_started_at is not null or exists(select 1 from public.order_items where tenant_id=old.tenant_id and order_id=old.id) then raise exception 'price_table_locked';end if;
  if coalesce(r,'') not in ('owner','manager') then raise exception 'friends_price_forbidden';end if;
 end if;
 if tg_op='UPDATE' and old.pricing_started_at is not null and new.pricing_started_at is distinct from old.pricing_started_at then raise exception 'price_table_locked';end if;
 return new;
end $$;
revoke all on function private.me_order_pricing_guard() from public,anon,authenticated;
drop trigger if exists me_order_pricing_guard on public.orders;
create trigger me_order_pricing_guard before insert or update on public.orders for each row execute function private.me_order_pricing_guard();
update public.orders ord set pricing_started_at=coalesce(ord.opened_at,now()) where ord.pricing_started_at is null and exists(select 1 from public.order_items where tenant_id=ord.tenant_id and order_id=ord.id);
create or replace function private.me_order_item(s uuid,o uuid,p uuid,d integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_role text; v_order public.orders; v_product public.products;
 v_item public.order_items; v_qty numeric; v_total numeric;
begin
 v_role:=private.me_operation_role(s);
 if v_role is null then raise exception 'forbidden'; end if;
 if d is null or d not in (-1,1) then raise exception 'invalid_delta'; end if;
 select * into v_order from public.orders where tenant_id=s and id=o for update;
 if not found or v_order.status<>'open' then raise exception 'order_not_open'; end if;
 select * into v_product from public.products where tenant_id=s and id=p;
 if not found then raise exception 'product_not_found'; end if;
 select * into v_item from public.order_items where tenant_id=s and order_id=o and product_id=p;
 if d>0 and (not coalesce(private.me_product_available(s,p),false)) then raise exception 'product_unavailable';end if;
 if d<0 and not exists(select 1 from private.me_item_correction_context ctx where ctx.order_id=o and ctx.tenant_id=s and ctx.actor_id=auth.uid() and ctx.transaction_id=txid_current()) then raise exception 'item_correction_required';end if;
 v_product.price:=private.me_product_order_price(s,o,p);
 v_qty:=greatest(0,coalesce(v_item.quantity,0)+d);
 if v_qty=0 then delete from public.order_items where tenant_id=s and order_id=o and product_id=p;
 elsif v_item.id is null then
  insert into public.order_items(tenant_id,order_id,product_id,product_name,unit_price,quantity,total,created_by)
   values(s,o,p,v_product.name,v_product.price,v_qty,v_qty*v_product.price,auth.uid());
 else update public.order_items set quantity=v_qty,total=v_qty*unit_price where id=v_item.id and tenant_id=s;
 end if;
 select coalesce(sum(total),0) into v_total from public.order_items where tenant_id=s and order_id=o;
 update public.orders set subtotal=v_total,total=greatest(0,v_total-discount) where tenant_id=s and id=o;
 return jsonb_build_object('ok',true,'items',coalesce((select jsonb_agg(jsonb_build_object(
  'productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price,'createdAt',created_at,'revision',item_revision,'note',note,'kind',item_kind) order by created_at,id)
  from public.order_items where tenant_id=s and order_id=o),'[]'::jsonb));
end $$;

create or replace function private.me_extra_item_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.products;ord public.orders;r text;authorized boolean;begin
 r:=private.me_operation_role(coalesce(new.tenant_id,old.tenant_id));
 select * into ord from public.orders where id=coalesce(new.order_id,old.order_id) and tenant_id=coalesce(new.tenant_id,old.tenant_id) for update;
 authorized:=r in ('owner','manager') and exists(select 1 from private.me_item_correction_context ctx where ctx.order_id=ord.id and ctx.tenant_id=ord.tenant_id and ctx.actor_id=auth.uid() and ctx.transaction_id=txid_current());
 if ord.status<>'open' then raise exception 'closed_sale_locked';end if;
 if tg_op<>'INSERT' and (tg_op='DELETE' or new.quantity<old.quantity) and not authorized then raise exception 'item_correction_required';end if;
 if tg_op<>'INSERT' and old.item_kind='cover' and (tg_op='DELETE' or new.quantity<old.quantity) and coalesce(r,'') not in ('owner','manager') then raise exception 'cover_removal_forbidden';end if;
 if tg_op='DELETE' then return old;end if;
 select * into p from public.products where id=new.product_id and tenant_id=new.tenant_id;
 if tg_op='INSERT' then new.item_kind:=coalesce(p.item_kind,'product');
 elsif (new.tenant_id,new.order_id,new.product_id,new.product_name,new.item_kind,new.unit_price,new.note) is distinct from (old.tenant_id,old.order_id,old.product_id,old.product_name,old.item_kind,old.unit_price,old.note) and not authorized then raise exception 'item_identity_locked';end if;
 if tg_op='INSERT' or new.quantity>old.quantity then
  if p.item_kind='cover' and ord.cover_waived_by is not null then raise exception 'cover_waived_for_order';end if;
  if p.id is not null and (not coalesce(private.me_product_available(new.tenant_id,p.id),false)) then raise exception 'product_unavailable';end if;
  if tg_op='INSERT' and p.id is not null and not authorized and new.unit_price<>private.me_product_order_price(new.tenant_id,new.order_id,p.id) then raise exception 'product_price_changed_refresh_required';end if;
 end if;
 if new.quantity<=0 or new.unit_price<=0 or new.total<>round(new.quantity*new.unit_price,2) then raise exception 'invalid_item_correction';end if;
 if tg_op='INSERT' then new.item_revision:=0;update public.orders set pricing_started_at=coalesce(pricing_started_at,now()) where tenant_id=new.tenant_id and id=new.order_id;else new.item_revision:=old.item_revision+1;end if;
 return new;
end $$;


revoke all on function private.me_extra_item_guard() from public,anon,authenticated;
create or replace function private.me_extra_before_friends(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text;d jsonb;oid uuid;before_now jsonb;after_now jsonb;was_archived boolean;reason_now text;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a='operation_dashboard' then
  return jsonb_build_object('openCount',(select count(*) from public.orders where tenant_id=s and status='open'),
   'openTotal',(select coalesce(sum(greatest(0,ord.subtotal-ord.discount)+case when ord.service_waived_by is not null then 0 else round(greatest(0,ord.subtotal-ord.discount)*case when t.service_charge_enabled then t.service_charge_percent else 0 end/100,2) end),0) from public.orders ord join public.tenants t on t.id=ord.tenant_id where ord.tenant_id=s and ord.status='open'),
   'pendingCount',(select count(*) from public.orders ord where ord.tenant_id=s and ord.status='closed' and not private.me_archive_valid(s,ord.id) and (r<>'attendant' or ord.closed_by=auth.uid())),
   'archivedCount',case when r in ('owner','manager') then (select count(*) from public.orders ord where ord.tenant_id=s and private.me_archive_valid(s,ord.id)) else 0 end);
 end if;
 if a='archive_approve' then return private.me_archive_approve(s,v);end if;
 if a='archive_reopen' then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  oid:=(v->>'order_id')::uuid;reason_now:=btrim(coalesce(v->>'reason',''));if length(reason_now)<3 or length(reason_now)>500 then raise exception 'adjustment_reason_required';end if;
  perform 1 from public.orders where tenant_id=s and id=oid and status='closed' for update;if not found then raise exception 'closed_order_required';end if;
  update private.me_account_archives set revoked_at=now(),revoked_by=auth.uid(),reason=reason_now where tenant_id=s and order_id=oid;
  update private.me_account_closures set review_status='pending',review_note=reason_now where tenant_id=s and order_id=oid;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'archive_reopened','order',oid::text,jsonb_build_object('reason',reason_now));
  return jsonb_build_object('ok',true,'reopenedReview',true);
 end if;
 if a in ('closed_adjust','refund_record') then
  oid:=(v->>'order_id')::uuid;perform 1 from public.orders where tenant_id=s and id=oid for update;
  was_archived:=private.me_archive_valid(s,oid);
  select jsonb_build_object('total',adjusted_total,'discount',discount_amount,'credit',credit_relief,'refunded',refunded_amount,'reason',reason) into before_now from private.me_closed_adjustments where tenant_id=s and order_id=oid;
  d:=private.me_extra_before_archive(a,s,v);
  select jsonb_build_object('total',adjusted_total,'discount',discount_amount,'credit',credit_relief,'refunded',refunded_amount,'reason',reason) into after_now from private.me_closed_adjustments where tenant_id=s and order_id=oid;
  if was_archived and before_now is distinct from after_now then
   update private.me_account_archives set revoked_at=now(),revoked_by=auth.uid(),reason='Conta ajustada após conferência' where tenant_id=s and order_id=oid;
   update private.me_account_closures set review_status='pending',review_note='Conta ajustada após conferência' where tenant_id=s and order_id=oid;
   insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'archive_invalidated','order',oid::text,jsonb_build_object('reason','Conta ajustada após conferência'));
   d:=d||jsonb_build_object('reopenedReview',true);
  end if;
  return d;
 end if;
 return private.me_extra_before_archive(a,s,v);
end $$;

revoke all on function private.me_extra_before_friends(text,uuid,jsonb) from public,anon,authenticated;

create or replace function private.me_extra(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare r text;pr public.products;it public.order_items;ord public.orders;result jsonb;previous private.me_catalog_edit_requests;key uuid;newid uuid;candidate text;n integer:=1;qty numeric;edit_price numeric;reason text;before_state jsonb;after_state jsonb;subtotal_now numeric;paid_now numeric;quote_now jsonb;catalog_name text;catalog_category text;catalog_cost numeric;catalog_stock numeric;catalog_promo numeric;catalog_happy boolean;category_key uuid;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;

 if a in ('happy_category_prepare','category_toggle','product_toggle','menu_categories','happy_assign','happy_toggle') then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  if a='menu_categories' then return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'active',c.active,'happyHour',c.happy_hour_menu,'products',(select count(*) from public.products p where p.tenant_id=s and case when c.happy_hour_menu then p.happy_hour else p.category_id=c.id and not p.happy_hour end)) order by c.name) from public.categories c where c.tenant_id=s),'[]'::jsonb));end if;
  if a='product_toggle' then
   if v->>'active' is null then raise exception 'invalid_menu';end if;
   update public.products set active=(v->>'active')::boolean where tenant_id=s and id=(v->>'product_id')::uuid returning * into pr;if not found then raise exception 'product_not_found';end if;
   insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'product_availability_changed','product',pr.id::text,v);return jsonb_build_object('ok',true);
  end if;
  if a='category_toggle' then
   if v->>'active' is null then raise exception 'invalid_menu';end if;
   perform 1 from public.tenants where id=s for update;
   update public.categories set active=(v->>'active')::boolean where tenant_id=s and id=(v->>'category_id')::uuid returning id into newid;if not found then raise exception 'category_not_found';end if;
   if exists(select 1 from public.categories where id=newid and happy_hour_menu) then update public.tenants set happy_hour_enabled=(v->>'active')::boolean where id=s;end if;
   insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'category_availability_changed','category',newid::text,v);return jsonb_build_object('ok',true);
  end if;
  newid:=private.me_happy_category(s);
  if a='happy_category_prepare' then return jsonb_build_object('ok',true,'id',newid);end if;
  if a='happy_assign' and coalesce((v->>'enabled')::boolean,false) then
   select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid;
   if (v->>'price')::numeric>=pr.price then raise exception 'promo_must_discount';end if;
  end if;
  result:=private.me_extra_before_friends(a,s,v);
  if a='happy_toggle' then update public.categories set active=(v->>'enabled')::boolean where id=newid and tenant_id=s;end if;
  return result;
 end if;
 if a='adjustments_map' then return private.me_extra_before_friends(a,s,v)||jsonb_build_object('openBalances',private.me_mobile_orders(s));end if;
 if a='open_adjust' then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  select * into ord from public.orders where tenant_id=s and id=(v->>'order_id')::uuid for update;if not found or ord.status<>'open' then raise exception 'order_not_open';end if;
  insert into private.me_item_correction_context values(ord.id,s,auth.uid(),txid_current());result:=private.me_extra_before_friends(a,s,v);delete from private.me_item_correction_context where order_id=ord.id;return result;
 end if;
 if a not in ('friends_products','friends_save','price_table','product_clone','product_save','item_correct','item_history') then return private.me_extra_before_friends(a,s,v);end if;
 if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a='friends_products' then return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',prd.name,'price',prd.price,'friendPrice',prd.friend_price,'active',prd.active) order by prd.name) from public.products prd where prd.tenant_id=s and prd.item_kind='product'),'[]'::jsonb));end if;
 if a='friends_save' then
  edit_price:=nullif(v->>'price','')::numeric;
  if edit_price is not null and (edit_price::text in ('NaN','Infinity','-Infinity') or edit_price<=0 or edit_price>9999999999.99 or edit_price<>round(edit_price,2)) then raise exception 'invalid_friend_price';end if;
  select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid and item_kind='product' for update;if not found then raise exception 'product_not_found';end if;
  update public.products set friend_price=edit_price where tenant_id=s and id=pr.id;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'friends_price_saved','product',pr.id::text,jsonb_build_object('before',pr.friend_price,'after',edit_price));return jsonb_build_object('ok',true);
 end if;
 if a='item_history' then return jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at desc) from (select l.id,l.created_at,p.full_name actor_name,l.metadata from public.audit_logs l left join public.profiles p on p.id=l.user_id where l.tenant_id=s and l.entity_id=v->>'order_id' and l.action='item_corrected' order by l.created_at desc limit 50) h),'[]'::jsonb));end if;
 if a='price_table' then
  if coalesce(v->>'table','') not in ('standard','friends') then raise exception 'invalid_price_table';end if;
  select * into ord from public.orders where tenant_id=s and id=(v->>'order_id')::uuid for update;if not found or ord.status<>'open' then raise exception 'order_not_open';end if;
  if ord.price_table=v->>'table' then return jsonb_build_object('ok',true);end if;
  if v->>'table'='friends' and not exists(select 1 from public.products where tenant_id=s and active and item_kind='product' and friend_price is not null) then raise exception 'friends_table_empty';end if;
  update public.orders set price_table=v->>'table' where tenant_id=s and id=ord.id;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'price_table_selected','order',ord.id::text,jsonb_build_object('before',ord.price_table,'after',v->>'table'));return jsonb_build_object('ok',true);
 end if;
 key:=(v->>'request_id')::uuid;if key is null then raise exception 'invalid_request';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-catalog:'||key::text,0));
 select * into previous from private.me_catalog_edit_requests where id=key;
 if found then if previous.tenant_id<>s or previous.actor_id<>auth.uid() or previous.action<>a or previous.payload<>v then raise exception 'edit_conflict';end if;return previous.result;end if;
 if a='product_save' then
  perform 1 from public.tenants where id=s for update;
  catalog_name:=btrim(v->>'name');catalog_category:=btrim(coalesce(nullif(v->>'category',''),'Outros'));edit_price:=(v->>'price')::numeric;catalog_cost:=nullif(v->>'cost','')::numeric;catalog_stock:=(v->>'stock')::numeric;catalog_happy:=coalesce((v->>'happy_hour')::boolean,false);catalog_promo:=nullif(v->>'promo_price','')::numeric;
  if catalog_name is null or length(catalog_name)<1 or length(catalog_name)>120 or length(catalog_category)>80 or edit_price is null or edit_price<=0 or edit_price>99999999 or edit_price::text='NaN' or round(edit_price,2)<>edit_price or catalog_stock is null or catalog_stock<0 or catalog_stock>999999 or catalog_stock::text='NaN' or round(catalog_stock,3)<>catalog_stock or (catalog_cost is not null and (catalog_cost<0 or catalog_cost>99999999 or catalog_cost::text='NaN' or round(catalog_cost,2)<>catalog_cost)) then raise exception 'invalid_product_fields';end if;
  if lower(catalog_category)='happy hour' then catalog_happy:=true;catalog_category:='Outros';end if;
  if catalog_happy and (catalog_promo is null or catalog_promo<=0 or catalog_promo>=edit_price or catalog_promo::text='NaN' or round(catalog_promo,2)<>catalog_promo) then raise exception 'promo_must_discount';end if;
  if nullif(v->>'product_id','') is not null then select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid for update;if not found then raise exception 'product_not_found';end if;before_state:=to_jsonb(pr);end if;
  if pr.id is not null and v->>'original_stock' is not null then
   if catalog_stock=(v->>'original_stock')::numeric then catalog_stock:=pr.stock_qty;elsif pr.stock_qty<>(v->>'original_stock')::numeric then raise exception 'stock_changed_refresh_required';end if;
  end if;
  if pr.item_kind='cover' and catalog_happy then raise exception 'cover_clone_forbidden';end if;
  select id into category_key from public.categories where tenant_id=s and lower(btrim(name))=lower(catalog_category) and not happy_hour_menu limit 1;
  if category_key is null then category_key:=(private.me_category(s,catalog_category)->>'id')::uuid;end if;
  if catalog_happy then perform private.me_happy_category(s);end if;
  if pr.id is null then
   insert into public.products(tenant_id,category_id,name,description,price,cost,image_url,active,stock_qty,happy_hour,happy_hour_price) values(s,category_key,catalog_name,nullif(v->>'description',''),edit_price,catalog_cost,nullif(v->>'image_url',''),coalesce((v->>'active')::boolean,true),catalog_stock,catalog_happy,case when catalog_happy then catalog_promo else null end) returning id,to_jsonb(products.*) into newid,after_state;
  else
   update public.products set category_id=category_key,name=catalog_name,description=nullif(v->>'description',''),price=edit_price,cost=catalog_cost,image_url=nullif(v->>'image_url',''),active=coalesce((v->>'active')::boolean,true),stock_qty=case when pr.item_kind='cover' then 0 else catalog_stock end,happy_hour=catalog_happy,happy_hour_price=case when catalog_happy then catalog_promo else null end where tenant_id=s and id=pr.id returning id,to_jsonb(products.*) into newid,after_state;
  end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'product_saved','product',newid::text,jsonb_build_object('before',before_state,'after',after_state));result:=jsonb_build_object('ok',true,'id',newid);
 elsif a='product_clone' then
  perform 1 from public.tenants where id=s for update;
  select * into pr from public.products where tenant_id=s and id=(v->>'product_id')::uuid;if not found then raise exception 'product_not_found';end if;if pr.item_kind<>'product' then raise exception 'cover_clone_forbidden';end if;
  candidate:=pr.name||' (cópia)';while exists(select 1 from public.products where tenant_id=s and name=candidate) loop n:=n+1;candidate:=pr.name||' (cópia '||n||')';end loop;
  insert into public.products(tenant_id,category_id,name,description,price,cost,image_url,active,stock_qty,item_kind,happy_hour,happy_hour_price,friend_price) values(s,pr.category_id,candidate,pr.description,pr.price,pr.cost,pr.image_url,false,0,'product',pr.happy_hour,pr.happy_hour_price,pr.friend_price) returning id into newid;
  result:=jsonb_build_object('ok',true,'id',newid);
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'product_cloned','product',newid::text,jsonb_build_object('source',pr.id,'stock',0,'active',false));
 else
  select * into ord from public.orders where tenant_id=s and id=(v->>'order_id')::uuid for update;if not found or ord.status<>'open' then raise exception 'order_not_open';end if;
  select * into it from public.order_items where tenant_id=s and order_id=ord.id and product_id=(v->>'product_id')::uuid for update;if not found then raise exception 'item_not_found';end if;
  if v->>'revision' is null or it.item_revision<>(v->>'revision')::integer then raise exception 'item_changed_refresh_required';end if;
  qty:=(v->>'quantity')::numeric;edit_price:=(v->>'unit_price')::numeric;reason:=btrim(coalesce(v->>'reason',''));
  if qty is null or qty::text in ('NaN','Infinity','-Infinity') or qty<0 or qty>999999 or qty<>round(qty,3) or edit_price is null or edit_price::text in ('NaN','Infinity','-Infinity') or edit_price<=0 or edit_price>99999999 or edit_price<>round(edit_price,2) or length(coalesce(v->>'note',''))>300 then raise exception 'invalid_item_correction';end if;
  if length(reason)<3 or length(reason)>500 then raise exception 'adjustment_reason_required';end if;
  before_state:=to_jsonb(it);
  insert into private.me_item_correction_context values(ord.id,s,auth.uid(),txid_current());
  if qty=0 then delete from public.order_items where id=it.id;after_state:='null'::jsonb;
  else update public.order_items set quantity=qty,unit_price=edit_price,total=round(qty*edit_price,2),note=nullif(btrim(v->>'note'),'') where id=it.id returning to_jsonb(order_items.*) into after_state;end if;
  delete from private.me_item_correction_context where order_id=ord.id;
  select coalesce(sum(total),0) into subtotal_now from public.order_items where tenant_id=s and order_id=ord.id;
  update public.orders set subtotal=subtotal_now,total=greatest(0,subtotal_now-discount) where tenant_id=s and id=ord.id;
  quote_now:=private.me_service_quote(s,ord.id,false);
  select coalesce(sum(amount),0) into paid_now from private.me_account_partials where tenant_id=s and order_id=ord.id;
  if paid_now>0 and paid_now>=(quote_now->>'total')::numeric then raise exception 'correction_below_received';end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'item_corrected','order',ord.id::text,jsonb_build_object('reason',reason,'before',before_state,'after',after_state));
  result:=jsonb_build_object('ok',true,'total',quote_now->'total');
 end if;
 insert into private.me_catalog_edit_requests(id,tenant_id,actor_id,action,payload,result) values(key,s,auth.uid(),a,v,result);return result;
end $$;
revoke all on function private.me_extra(text,uuid,jsonb) from public,anon,authenticated;

create or replace function private.me_mobile_orders(s uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'priceTable',o.price_table,'pricingLocked',o.pricing_started_at is not null,'id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,
  'openedAt',o.opened_at,'assignedName',p.full_name,'status','open','total',(private.me_service_quote(s,o.id,false)->>'total')::numeric,
  'coverWaived',o.cover_waived_by is not null,'closeRequestedAt',o.close_requested_at,'paid',coalesce(part.paid,0),'remaining',greatest(0,(private.me_service_quote(s,o.id,false)->>'total')::numeric-coalesce(part.paid,0)),
  'items',coalesce((select jsonb_agg(jsonb_build_object('revision',i.item_revision,'note',i.note,'productId',i.product_id,'name',i.product_name,'kind',i.item_kind,'qty',i.quantity,'unitPrice',i.unit_price) order by i.created_at,i.id)
   from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb)
 ) order by o.close_requested_at nulls last,o.opened_at),'[]'::jsonb)
 from public.orders o join public.tenants t on t.id=o.tenant_id left join lateral(select sum(amount) paid from private.me_account_partials pp where pp.tenant_id=s and pp.order_id=o.id) part on true left join public.customers c on c.id=o.customer_id and c.tenant_id=s
 left join public.profiles p on p.id=o.assigned_to where o.tenant_id=s and o.status='open'
$$;


create or replace function private.me_mobile(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text; n text; ph text; c uuid; oid uuid; label_text text; kind text;
 existing public.orders; start_day date; end_day date; start_at timestamptz; end_at timestamptz;
 result jsonb; page_no integer; page_size integer:=50;request_key uuid;product_key uuid;item_delta integer;previous_request private.me_mobile_item_requests;
begin
 r:=private.me_operation_role(s);
 if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a='context' then
  return jsonb_build_object('role',r,'businessName',(select name from public.tenants where id=s),'userName',(select full_name from public.profiles where id=auth.uid()));
 end if;
 if a='state' then
  return jsonb_build_object('role',r,'businessName',(select name from public.tenants where id=s),'userName',(select full_name from public.profiles where id=auth.uid()),
   'orders',private.me_mobile_orders(s),
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price',case when p.happy_hour then coalesce(p.happy_hour_price,p.price) else p.price end,'friendPrice',p.friend_price,'kind',p.item_kind,'happyHour',p.happy_hour,'category',case when p.happy_hour then 'Happy Hour' else coalesce(c.name,'Outros') end,'imageUrl',p.image_url) order by c.sort_order,c.name,p.name)
    from public.products p left join public.categories c on c.id=p.category_id and c.tenant_id=s where p.tenant_id=s and private.me_product_available(s,p.id)),'[]'::jsonb),
   'customers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'phone',phone) order by name) from public.customers where tenant_id=s),'[]'::jsonb));
 end if;
 if a='item' then
  request_key:=(v->>'request_id')::uuid;oid:=(v->>'order_id')::uuid;product_key:=(v->>'product_id')::uuid;item_delta:=(v->>'delta')::integer;
  if request_key is null or oid is null or product_key is null or item_delta is null or item_delta not in (-1,1) then raise exception 'invalid_item_request';end if;
  perform pg_advisory_xact_lock(hashtextextended(s::text||':item:'||request_key::text,0));
  select * into previous_request from private.me_mobile_item_requests where tenant_id=s and request_id=request_key;
  if found then
   if previous_request.user_id<>auth.uid() or previous_request.order_id<>oid or previous_request.product_id<>product_key or previous_request.delta<>item_delta then raise exception 'item_request_conflict';end if;
   return jsonb_build_object('ok',true,'replayed',true);
  end if;
  result:=private.me_order_item(s,oid,product_key,item_delta);
  insert into private.me_mobile_item_requests(tenant_id,request_id,user_id,order_id,product_id,delta) values(s,request_key,auth.uid(),oid,product_key,item_delta);
  return result;
 end if;
 if a='customer_save' then
  n:=btrim(v->>'name');ph:=regexp_replace(coalesce(v->>'phone',''),'[^0-9]','','g');
  if n is null or length(n) not between 2 and 120 then raise exception 'invalid_customer_name';end if;
  if length(ph)>0 and length(ph) not between 10 and 15 then raise exception 'invalid_customer_phone';end if;
  perform pg_advisory_xact_lock(hashtextextended(s::text||':'||case when ph<>'' then ph else lower(n) end,0));
  select id into c from public.customers where tenant_id=s and
   ((ph<>'' and regexp_replace(coalesce(phone,''),'[^0-9]','','g')=ph)
    or (ph='' and coalesce(phone,'')='' and lower(btrim(name))=lower(n))) order by created_at limit 1;
  if c is null then insert into public.customers(tenant_id,name,phone) values(s,n,nullif(ph,'')) returning id into c;end if;
  return jsonb_build_object('ok',true,'customer',(select jsonb_build_object('id',id,'name',name,'phone',phone) from public.customers where id=c and tenant_id=s));
 end if;
 if a='open' then
  oid:=(v->>'id')::uuid;kind:=v->>'kind';n:=btrim(v->>'label');c:=nullif(v->>'customer_id','')::uuid;
  if oid is null or kind not in ('table','free') or kind is null or n is null or length(n) not between 1 and 60 then raise exception 'invalid_order';end if;
  if c is not null and not exists(select 1 from public.customers where id=c and tenant_id=s) then raise exception 'invalid_customer';end if;
  label_text:=case when kind='table' then 'Mesa ' else 'Comanda ' end||n;
  perform pg_advisory_xact_lock(hashtextextended(s::text||':'||lower(label_text),0));
  select * into existing from public.orders where id=oid;
  if found then
   if existing.tenant_id<>s or existing.opened_by<>auth.uid() or existing.label<>label_text or existing.customer_id is distinct from c then raise exception 'order_conflict';end if;
   return jsonb_build_object('ok',true,'id',oid);
  end if;
  if exists(select 1 from public.orders where tenant_id=s and status='open' and lower(label)=lower(label_text)) then raise exception 'table_already_open';end if;
  insert into public.orders(id,tenant_id,label,customer_id,opened_by,assigned_to) values(oid,s,label_text,c,auth.uid(),auth.uid());
  return jsonb_build_object('ok',true,'id',oid);
 end if;
 if a in ('request_close','resume') then
  oid:=(v->>'order_id')::uuid;
  select * into existing from public.orders where tenant_id=s and id=oid for update;
  if not found or existing.status<>'open' then raise exception 'order_not_open';end if;
  if a='resume' then
   if r not in ('owner','manager','cashier') then raise exception 'forbidden' using errcode='42501';end if;
   update public.orders set close_requested_at=null,close_requested_by=null where tenant_id=s and id=oid;
  else
   if not exists(select 1 from public.order_items where tenant_id=s and order_id=oid) then raise exception 'empty_order';end if;
   update public.orders set close_requested_at=coalesce(close_requested_at,now()),close_requested_by=coalesce(close_requested_by,auth.uid()) where tenant_id=s and id=oid;
  end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata)
   values(s,auth.uid(),case when a='request_close' then 'order_close_requested' else 'order_items_resumed' end,'order',oid::text,'{}'::jsonb);
  return jsonb_build_object('ok',true);
 end if;
 if a='overview' then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  start_day:=coalesce((v->>'from')::date,(now() at time zone 'America/Sao_Paulo')::date);
  end_day:=coalesce((v->>'to')::date,start_day);
  if end_day<start_day or end_day-start_day>366 then raise exception 'invalid_period';end if;
  start_at:=start_day::timestamp at time zone 'America/Sao_Paulo';end_at:=(end_day+1)::timestamp at time zone 'America/Sao_Paulo';
  page_no:=greatest(0,least(coalesce((v->>'page')::integer,0),100000));
  result:=jsonb_build_object('from',start_day,'to',end_day,'timezone','America/Sao_Paulo','updatedAt',now(),
   'metrics',(select jsonb_build_object('revenue',coalesce(sum(private.me_effective_total(s,id,total)),0),'sales',count(*),'ticket',coalesce(avg(private.me_effective_total(s,id,total)),0)) from public.orders where tenant_id=s and status='closed' and closed_at>=start_at and closed_at<end_at),
   'openOrders',private.me_mobile_orders(s),
   'salesCount',(select count(*) from public.orders where tenant_id=s and status='closed' and closed_at>=start_at and closed_at<end_at),
   'page',page_no,'pageSize',page_size,
   'sales',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
    select o.id,o.label,private.me_effective_total(s,o.id,o.total) total,o.closed_at,c.name customer_name,p.full_name seller_name,o.settlement_status,
     coalesce((select jsonb_agg(jsonb_build_object('name',i.product_name,'quantity',i.quantity,'unitPrice',i.unit_price)) from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb) items
    from public.orders o left join public.customers c on c.id=o.customer_id and c.tenant_id=s left join public.profiles p on p.id=o.closed_by
    where o.tenant_id=s and o.status='closed' and o.closed_at>=start_at and o.closed_at<end_at order by o.closed_at desc,o.id limit page_size offset page_no*page_size)x),'[]'::jsonb),
   'visitors',coalesce((select jsonb_agg(x order by x.last_visit desc) from (
    select c.id,c.name,c.phone,count(*) visits,max(o.opened_at) last_visit,coalesce(sum(private.me_effective_total(s,o.id,o.total)) filter(where o.status='closed'),0) spent
    from public.orders o join public.customers c on c.id=o.customer_id and c.tenant_id=s
    where o.tenant_id=s and o.status<>'cancelled' and o.opened_at>=start_at and o.opened_at<end_at group by c.id,c.name,c.phone)x),'[]'::jsonb),
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'category',case when p.happy_hour then 'Happy Hour' else coalesce(c.name,'Outros') end,'price',p.price,'cost',p.cost,'stock',p.stock_qty,'active',p.active) order by c.name,p.name)
    from public.products p left join public.categories c on c.id=p.category_id and c.tenant_id=s where p.tenant_id=s),'[]'::jsonb),
   'payments',coalesce((select jsonb_agg(x) from (select method,sum(amount) amount from public.payments_received where tenant_id=s and created_at>=start_at and created_at<end_at group by method)x),'[]'::jsonb),
   'cashRegisters',coalesce((select jsonb_agg(x order by x.opened_at desc) from (select id,status,opening_amount,closing_amount,opened_at,closed_at from public.cash_registers where tenant_id=s and (status='open' or (opened_at>=start_at and opened_at<end_at)))x),'[]'::jsonb),
   'cashMovements',coalesce((select jsonb_agg(x) from (select type,sum(amount) amount from public.cash_movements where tenant_id=s and created_at>=start_at and created_at<end_at group by type)x),'[]'::jsonb),
   'receivables',coalesce((select sum(greatest(x.balance,0)) from (select customer_id,sum(case when entry_type='payment' then -amount else amount end) balance from public.customer_credit_entries where tenant_id=s group by customer_id)x),0),
   'inventoryMovements',coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select m.id,p.name product_name,m.movement_type,m.quantity_delta,m.balance_after,m.created_at from public.inventory_movements m left join public.products p on p.id=m.product_id and p.tenant_id=s
    where m.tenant_id=s and m.created_at>=start_at and m.created_at<end_at order by m.created_at desc limit 100)x),'[]'::jsonb));
  return result;
 end if;
 raise exception 'invalid_action';
end $$;

grant execute on function private.me_extra(text,uuid,jsonb) to authenticated;

create or replace function private.me_account_before_friends(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d jsonb;dashboard jsonb;begin
 if a='approve' then return private.me_archive_approve(s,v);end if;
 d:=private.me_account_before_archive(a,s,v);
 if a='review_summary' then dashboard:=private.me_extra('operation_dashboard',s);d:=d||jsonb_build_object('pendingCount',dashboard->'pendingCount');end if;
 return d;
end $$;
revoke all on function private.me_account_before_friends(text,uuid,jsonb) from public,anon,authenticated;

create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d jsonb;begin
 d:=private.me_account_before_friends(a,s,v);
 if a='receipt' then d:=d||jsonb_build_object('priceTable',(select price_table from public.orders where tenant_id=s and id=(v->>'order_id')::uuid),'items',coalesce((select jsonb_agg(item||jsonb_build_object('note',i.note)) from jsonb_array_elements(d->'items') item left join public.order_items i on i.tenant_id=s and i.order_id=(v->>'order_id')::uuid and i.product_id=(item->>'productId')::uuid),'[]'::jsonb));end if;
 return d;
end $$;
