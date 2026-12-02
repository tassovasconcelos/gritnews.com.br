-- Requires partial-payments.sql. Closed-sale originals remain immutable.
alter table public.products add column if not exists item_kind text not null default 'product' check(item_kind in ('product','cover'));
alter table public.products add column if not exists happy_hour boolean not null default false;
alter table public.products add column if not exists happy_hour_price numeric(12,2) check(happy_hour_price>0);
alter table public.tenants add column if not exists happy_hour_enabled boolean not null default false;
alter table public.order_items add column if not exists item_kind text not null default 'product' check(item_kind in ('product','cover'));
create unique index if not exists me_one_cover_per_tenant on public.products(tenant_id) where item_kind='cover';
create table if not exists private.me_closed_adjustments(
 order_id uuid primary key references public.orders(id),tenant_id uuid not null references public.tenants(id),
 service_removed boolean not null default false,cover_removed boolean not null default false,
 original_total numeric(12,2) not null,adjusted_total numeric(12,2) not null,adjusted_service numeric(12,2) not null,
 discount_amount numeric(12,2) not null check(discount_amount>=0),refunded_amount numeric(12,2) not null default 0 check(refunded_amount>=0 and refunded_amount<=discount_amount),
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),reason text not null
);
create table if not exists private.me_manual_refunds(
 id uuid primary key,tenant_id uuid not null references public.tenants(id),order_id uuid not null references private.me_closed_adjustments(order_id),
 amount numeric(12,2) not null check(amount>0),method text not null check(method in ('cash','pix','credit_card','debit_card','other')),created_by uuid not null references auth.users(id),created_at timestamptz not null default now()
);
create index if not exists me_closed_adjustments_scope on private.me_closed_adjustments(tenant_id,updated_at desc);
create index if not exists me_manual_refunds_scope on private.me_manual_refunds(tenant_id,created_at desc);
alter table private.me_closed_adjustments enable row level security;alter table private.me_manual_refunds enable row level security;
revoke all on private.me_closed_adjustments,private.me_manual_refunds from public,anon,authenticated;
create or replace function private.close_order_atomic_internal(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid,p_waive_service boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.orders;q jsonb;item record;balance_now numeric;paid_now numeric;due_now numeric;
begin
 if auth.uid() is null or p_user_id is distinct from auth.uid() then raise exception 'invalid_user';end if;
 if private.me_operation_role(p_tenant_id) is null then raise exception 'forbidden';end if;
 if p_method is null or p_method not in ('cash','pix','credit_card','debit_card','other','fiado') then raise exception 'invalid_payment_method';end if;
 select * into o from public.orders where id=p_order_id and tenant_id=p_tenant_id for update;
 if not found then raise exception 'order_not_found';end if;
 if o.status='closed' then return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',true);end if;
 q:=private.me_service_quote(p_tenant_id,p_order_id,p_waive_service);
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<>(q->>'total')::numeric then raise exception 'order_total_changed_refresh_required';end if;
 select coalesce(sum(amount),0) into paid_now from private.me_account_partials where tenant_id=p_tenant_id and order_id=p_order_id;
 if paid_now>0 and not exists(select 1 from private.me_account_closures c where c.tenant_id=p_tenant_id and c.order_id=p_order_id and c.submitted_by=auth.uid() and c.review_status='pending') then raise exception 'partial_requires_account_close';end if;
 due_now:=p_amount-paid_now;if due_now<=0 then raise exception 'invalid_remaining_amount';end if;
 update public.orders set status='closed',settlement_status=case when p_method='fiado' then 'credit' else 'paid' end,
  subtotal=(q->>'subtotal')::numeric,total=p_amount,service_percent=(q->>'servicePercent')::numeric,service_fee=(q->>'serviceFee')::numeric,
  service_waived_by=case when coalesce(p_waive_service,false) then auth.uid() else null end,closed_by=p_user_id,closed_at=now()
 where tenant_id=p_tenant_id and id=p_order_id;
 for item in select product_id,sum(quantity)::numeric qty from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id and product_id is not null and item_kind<>'cover' group by product_id loop
  update public.products set stock_qty=greatest(coalesce(stock_qty,0)-item.qty,0) where tenant_id=p_tenant_id and id=item.product_id returning stock_qty into balance_now;
  if found then insert into public.inventory_movements(tenant_id,product_id,order_id,movement_type,quantity_delta,balance_after,created_by) values(p_tenant_id,item.product_id,p_order_id,'sale',-item.qty,balance_now,p_user_id);end if;
 end loop;
 if p_method='fiado' then
  if p_customer_id is null or p_customer_id is distinct from o.customer_id then raise exception 'customer_required';end if;
  if not exists(select 1 from public.customer_credit_accounts where tenant_id=p_tenant_id and customer_id=p_customer_id and enabled) then raise exception 'credit_not_authorized';end if;
  insert into public.customer_credit_entries(tenant_id,customer_id,order_id,entry_type,amount,description,created_by) values(p_tenant_id,p_customer_id,p_order_id,'charge',due_now,'Venda fiada - '||o.label,p_user_id);
 elsif due_now>0 then
  insert into public.payments_received(tenant_id,order_id,method,amount,created_by) values(p_tenant_id,p_order_id,p_method,due_now,p_user_id);
 end if;
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(p_tenant_id,p_user_id,'order_closed','order',p_order_id::text,q||jsonb_build_object('method',p_method));
 return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',false,'total',p_amount,'serviceFee',(q->>'serviceFee')::numeric);
end $$;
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
 if d>0 and (not v_product.active or (v_product.happy_hour and not (select happy_hour_enabled from public.tenants where id=s))) then raise exception 'product_unavailable';end if;
 if d<0 and v_product.item_kind='cover' and v_role not in ('owner','manager') then raise exception 'cover_removal_forbidden';end if;
 if v_product.happy_hour and v_product.happy_hour_price is not null then v_product.price:=v_product.happy_hour_price;end if;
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
  'productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price,'createdAt',created_at) order by created_at,id)
  from public.order_items where tenant_id=s and order_id=o),'[]'::jsonb));
end $$;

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
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price',case when p.happy_hour then coalesce(p.happy_hour_price,p.price) else p.price end,'kind',p.item_kind,'happyHour',p.happy_hour,'category',coalesce(c.name,'Outros'),'imageUrl',p.image_url) order by c.sort_order,c.name,p.name)
    from public.products p left join public.categories c on c.id=p.category_id and c.tenant_id=s where p.tenant_id=s and p.active and (not p.happy_hour or (select happy_hour_enabled from public.tenants where id=s))),'[]'::jsonb),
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
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'category',coalesce(c.name,'Outros'),'price',p.price,'cost',p.cost,'stock',p.stock_qty,'active',p.active) order by c.name,p.name)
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
create or replace function private.me_extra(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;pid uuid;oid uuid;rid uuid;o public.orders;prev private.me_closed_adjustments;refund private.me_manual_refunds;
 n numeric;base numeric;cover numeric;fee numeric;target numeric;sr boolean;cr boolean;why text;pg integer;
begin
 r:=private.me_operation_role(s);if a='adjustments_map' and r in ('owner','manager','cashier') then return jsonb_build_object('orders',coalesce((select jsonb_agg(jsonb_build_object('id',order_id,'total',adjusted_total,'originalTotal',original_total)) from private.me_closed_adjustments where tenant_id=s),'[]'::jsonb));end if;
 if coalesce(r,'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a in ('settings','settings_save','happy_toggle') then
  perform 1 from public.tenants where id=s for update;
  if a='settings_save' then
   n:=(v->>'cover_price')::numeric;if n is null or n::text in ('NaN','Infinity','-Infinity') or n<0 or n>999999 or round(n,2)<>n then raise exception 'invalid_cover_price';end if;
   insert into public.products(tenant_id,name,price,active,item_kind,stock_qty) values(s,'Couvert artístico',n,coalesce((v->>'cover_enabled')::boolean,true),'cover',0)
   on conflict(tenant_id) where item_kind='cover' do update set price=excluded.price,active=excluded.active;
  end if;
  if a='happy_toggle' then
   if v->>'enabled' is null then raise exception 'invalid_happy_hour';end if;
   update public.tenants set happy_hour_enabled=(v->>'enabled')::boolean where id=s;
  end if;
  if a<>'settings' then insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),a,'tenant',s::text,v);end if;
  return jsonb_build_object('happyEnabled',(select happy_hour_enabled from public.tenants where id=s),'cover',
   (select jsonb_build_object('id',id,'price',price,'enabled',active) from public.products where tenant_id=s and item_kind='cover'));
 end if;
 if a='happy_product_toggle' then
  if v->>'active' is null then raise exception 'invalid_happy_hour';end if;
  update public.products set active=(v->>'active')::boolean where tenant_id=s and id=(v->>'product_id')::uuid and happy_hour and item_kind='product';if not found then raise exception 'product_not_found';end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'happy_product_toggled','product',v->>'product_id',v);return jsonb_build_object('ok',true);
 end if;
 if a='happy_assign' then
  pid:=(v->>'product_id')::uuid;n:=(v->>'price')::numeric;
  if coalesce((v->>'enabled')::boolean,false) and (n is null or n::text in ('NaN','Infinity','-Infinity') or n<=0 or n>999999 or round(n,2)<>n) then raise exception 'invalid_promo_price';end if;
  update public.products set happy_hour=coalesce((v->>'enabled')::boolean,false),happy_hour_price=case when coalesce((v->>'enabled')::boolean,false) then n else null end
   where tenant_id=s and id=pid and item_kind='product';if not found then raise exception 'product_not_found';end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'happy_product_changed','product',pid::text,v);
  return jsonb_build_object('ok',true);
 end if;
 if a='happy_products' then return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'price',price,'promoPrice',happy_hour_price,'happyHour',happy_hour,'active',active) order by name) from public.products where tenant_id=s and item_kind='product'),'[]'::jsonb));end if;
 if a='closed_orders' then
  pg:=greatest(0,coalesce((v->>'page')::integer,0));
  return jsonb_build_object('page',pg,'rows',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
   select ord.id,ord.label,ord.total original_total,ord.service_fee,ord.closed_at,ord.settlement_status,c.name customer_name,
    coalesce(adj.adjusted_total,ord.total) adjusted_total,coalesce(adj.discount_amount,0) discount_amount,coalesce(adj.refunded_amount,0) refunded_amount,
    coalesce(adj.service_removed,false) service_removed,coalesce(adj.cover_removed,false) cover_removed,adj.reason,
    (select coalesce(sum(i.total),0) from public.order_items i where i.tenant_id=s and i.order_id=ord.id and i.item_kind='cover') cover_amount
   from public.orders ord left join public.customers c on c.tenant_id=s and c.id=ord.customer_id
   left join private.me_closed_adjustments adj on adj.tenant_id=s and adj.order_id=ord.id
   where ord.tenant_id=s and ord.status='closed' order by ord.closed_at desc,ord.id limit 50 offset pg*50)x),'[]'::jsonb));
 end if;
 if a in ('closed_adjust','refund_record') then
  oid:=(v->>'order_id')::uuid;select * into o from public.orders where tenant_id=s and id=oid for update;
  if not found or o.status<>'closed' then raise exception 'closed_order_required';end if;
  if o.settlement_status='credit' then raise exception 'credit_adjustment_requires_reconciliation';end if;
  select * into prev from private.me_closed_adjustments where tenant_id=s and order_id=oid;
  why:=btrim(coalesce(v->>'reason',''));if length(why)<3 or length(why)>500 then raise exception 'adjustment_reason_required';end if;
  if a='closed_adjust' then
   sr:=coalesce(prev.service_removed,false) or coalesce((v->>'remove_service')::boolean,false);cr:=coalesce(prev.cover_removed,false) or coalesce((v->>'remove_cover')::boolean,false);
   if not sr and not cr then raise exception 'select_adjustment';end if;
   base:=greatest(0,o.subtotal-o.discount);select least(base,coalesce(sum(total),0)) into cover from public.order_items where tenant_id=s and order_id=oid and item_kind='cover';
   if cr then base:=greatest(0,base-cover);end if;
   fee:=case when sr then 0 when o.subtotal-o.discount>0 then round(o.service_fee*base/(o.subtotal-o.discount),2) else 0 end;target:=base+fee;
   if target>o.total or o.total-target<coalesce(prev.refunded_amount,0) then raise exception 'invalid_adjustment';end if;
   insert into private.me_closed_adjustments(order_id,tenant_id,service_removed,cover_removed,original_total,adjusted_total,adjusted_service,discount_amount,updated_by,reason)
   values(oid,s,sr,cr,o.total,target,fee,o.total-target,auth.uid(),why)
   on conflict(order_id) do update set service_removed=excluded.service_removed,cover_removed=excluded.cover_removed,adjusted_total=excluded.adjusted_total,adjusted_service=excluded.adjusted_service,discount_amount=excluded.discount_amount,updated_by=auth.uid(),updated_at=now(),reason=excluded.reason;
  else
   rid:=(v->>'request_id')::uuid;n:=(v->>'amount')::numeric;
   if rid is null or n is null or n::text in ('NaN','Infinity','-Infinity') or n<=0 or round(n,2)<>n or v->>'method' is null or v->>'method' not in ('cash','pix','credit_card','debit_card','other') then raise exception 'invalid_refund';end if;
   select * into refund from private.me_manual_refunds where id=rid;
   if found then
    if refund.tenant_id<>s or refund.order_id<>oid or refund.amount<>n or refund.created_by<>auth.uid() or refund.method<>v->>'method' then raise exception 'refund_conflict';end if;
    return jsonb_build_object('ok',true,'replayed',true);
   end if;
   if prev.order_id is null or n>prev.discount_amount-prev.refunded_amount then raise exception 'invalid_refund';end if;
   insert into private.me_manual_refunds(id,tenant_id,order_id,amount,method,created_by) values(rid,s,oid,n,v->>'method',auth.uid());
   update private.me_closed_adjustments set refunded_amount=refunded_amount+n,updated_by=auth.uid(),updated_at=now() where tenant_id=s and order_id=oid;
  end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),a,'order',oid::text,v);
  return jsonb_build_object('ok',true);
 end if;
 if a='summary' then return jsonb_build_object('adjustments',(select coalesce(sum(discount_amount),0) from private.me_closed_adjustments where tenant_id=s),'refundPending',(select coalesce(sum(discount_amount-refunded_amount),0) from private.me_closed_adjustments where tenant_id=s),'refunded',(select coalesce(sum(refunded_amount),0) from private.me_closed_adjustments where tenant_id=s));end if;
 raise exception 'invalid_action';
end $$;
revoke all on function private.me_extra(text,uuid,jsonb) from public,anon;
grant execute on function private.me_extra(text,uuid,jsonb) to authenticated;
create or replace function public.me_extra(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.me_extra(a,s,v)$$;
revoke all on function public.me_extra(text,uuid,jsonb) from public,anon;
grant execute on function public.me_extra(text,uuid,jsonb) to authenticated;

create or replace function private.me_extra_item_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.products;ord public.orders;r text;begin
 r:=private.me_operation_role(coalesce(new.tenant_id,old.tenant_id));
 select * into ord from public.orders where id=coalesce(new.order_id,old.order_id) and tenant_id=coalesce(new.tenant_id,old.tenant_id) for update;
 if ord.status<>'open' then raise exception 'closed_sale_locked';end if;
 if tg_op<>'INSERT' and old.item_kind='cover' and (tg_op='DELETE' or new.quantity<old.quantity) and coalesce(r,'') not in ('owner','manager') then raise exception 'cover_removal_forbidden';end if;
 if tg_op='DELETE' then return old;end if;
 select * into p from public.products where id=new.product_id and tenant_id=new.tenant_id;
 if tg_op='INSERT' then new.item_kind:=coalesce(p.item_kind,'product');
 elsif (new.product_id,new.item_kind,new.unit_price) is distinct from (old.product_id,old.item_kind,old.unit_price) then raise exception 'item_identity_locked';end if;
 if tg_op='INSERT' or new.quantity>old.quantity then
  if p.id is not null and (not p.active or (p.happy_hour and not (select happy_hour_enabled from public.tenants where id=new.tenant_id))) then raise exception 'product_unavailable';end if;
  if tg_op='INSERT' and p.id is not null and new.unit_price<>(case when p.happy_hour then coalesce(p.happy_hour_price,p.price) else p.price end) then raise exception 'product_price_changed_refresh_required';end if;
 end if;return new;
end $$;
revoke all on function private.me_extra_item_guard() from public,anon,authenticated;
drop trigger if exists me_extra_item_guard on public.order_items;
create trigger me_extra_item_guard before insert or update or delete on public.order_items for each row execute function private.me_extra_item_guard();

create or replace function private.me_account_before_extras(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;oid uuid;o public.orders;q jsonb;d jsonb;paid numeric;due numeric;amt numeric;rid uuid;method_now text;prev private.me_account_partials;decision text;note_now text;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a='partial_list' then
  return jsonb_build_object('rows',coalesce((select jsonb_agg(x order by x.submitted_at desc) from (
   select p.id,p.order_id,ord.label,c.name customer_name,p.amount,p.method,p.submitted_at,p.review_status,p.review_note,f.full_name staff_name
   from private.me_account_partials p join public.orders ord on ord.id=p.order_id and ord.tenant_id=p.tenant_id
   left join public.customers c on c.id=ord.customer_id and c.tenant_id=s left join public.profiles f on f.id=p.submitted_by
   where p.tenant_id=s and (r in ('owner','manager','cashier') or p.submitted_by=auth.uid())
    and (nullif(v->>'order_id','') is null or p.order_id=(v->>'order_id')::uuid)
    and (not coalesce((v->>'pending_only')::boolean,false) or p.review_status<>'approved')
   order by p.submitted_at desc limit 100)x),'[]'::jsonb));
 end if;
 if a in ('partial_approve','partial_dispute') then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  rid:=(v->>'id')::uuid;select * into prev from private.me_account_partials where tenant_id=s and id=rid for update;
  if not found then raise exception 'partial_not_found';end if;
  if prev.review_status='approved' then
   if a='partial_approve' then return jsonb_build_object('ok',true,'replayed',true);end if;raise exception 'already_reviewed';
  end if;
  note_now:=btrim(coalesce(v->>'note',''));if length(note_now)>500 or (a='partial_dispute' and length(note_now)<3) then raise exception 'review_note_required';end if;
  decision:=case when a='partial_approve' then 'approved' else 'disputed' end;
  update private.me_account_partials set review_status=decision,reviewed_by=auth.uid(),reviewed_at=now(),review_note=nullif(note_now,'') where tenant_id=s and id=rid;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'partial_'||decision,'order',prev.order_id::text,jsonb_build_object('partial_id',rid,'note',note_now));
  return jsonb_build_object('ok',true);
 end if;
 if a in ('partial','quote','close','receipt') then
  oid:=(v->>'order_id')::uuid;select * into o from public.orders where tenant_id=s and id=oid for update;
  if not found then raise exception 'order_not_found';end if;
  select coalesce(sum(amount),0) into paid from private.me_account_partials where tenant_id=s and order_id=oid;
 end if;
 if a in ('partial','quote') or (a='close' and o.status='open') then
  q:=private.me_service_quote(s,oid,coalesce((v->>'waive_service')::boolean,false));due:=(q->>'total')::numeric-paid;
  if a='quote' then return q||jsonb_build_object('paid',paid,'remaining',greatest(0,due),'overpaid',greatest(0,-due));end if;
 end if;
 if a='partial' then
  rid:=(v->>'request_id')::uuid;amt:=(v->>'amount')::numeric;method_now:=v->>'method';
  if rid is null or amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<=0 or amt>99999999 or round(amt,2)<>amt or method_now is null or method_now not in ('cash','pix','credit_card','debit_card','other') then raise exception 'invalid_partial_amount';end if;
  select * into prev from private.me_account_partials where id=rid;
  if found then
   if prev.tenant_id<>s or prev.order_id<>oid or prev.submitted_by<>auth.uid() or prev.amount<>amt or prev.method<>method_now then raise exception 'partial_conflict';end if;
   return jsonb_build_object('ok',true,'replayed',true,'paid',paid,'remaining',greatest(0,due));
  end if;
  if amt>=due then raise exception 'partial_must_be_less_than_remaining';end if;
  if (v->>'expected_remaining')::numeric is distinct from due then raise exception 'order_total_changed_refresh_required';end if;
  insert into private.me_account_partials(id,tenant_id,order_id,amount,method,submitted_by) values(rid,s,oid,amt,method_now,auth.uid());
  insert into public.payments_received(tenant_id,order_id,method,amount,created_by) values(s,oid,method_now,amt,auth.uid());
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'partial_received_pending_review','order',oid::text,jsonb_build_object('partial_id',rid,'amount',amt,'remaining',due-amt,'method',method_now));
  return jsonb_build_object('ok',true,'replayed',false,'paid',paid+amt,'remaining',due-amt);
 end if;
 if a='close' and paid>0 then
  if o.status='closed' then due:=o.total-paid;elsif due<=0 then raise exception 'invalid_remaining_amount';end if;
  if (v->>'expected_total')::numeric is distinct from due then raise exception 'order_total_changed_refresh_required';end if;
  if (v->>'received')::numeric<due then raise exception 'invalid_received_amount';end if;
  v:=v||jsonb_build_object('expected_total',due+paid,'received',(v->>'received')::numeric+paid);
 end if;
 d:=private.me_account_before_partials(a,s,v);
 if a='review_summary' then return d||(select jsonb_build_object('pendingPartialCount',count(*),'pendingPartialAmount',coalesce(sum(amount),0)) from private.me_account_partials where tenant_id=s and review_status<>'approved');end if;
 if a='receipt' then
  d:=d||jsonb_build_object('paid',case when o.status='closed' then o.total else paid end,'remaining',case when o.status='closed' then 0 else greatest(0,(d->>'total')::numeric-paid) end,
   'partialPayments',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'amount',p.amount,'method',p.method,'date',p.submitted_at,'staffName',f.full_name,'reviewStatus',p.review_status) order by p.submitted_at,p.id) from private.me_account_partials p left join public.profiles f on f.id=p.submitted_by where p.tenant_id=s and p.order_id=oid),'[]'::jsonb));
  if o.status='closed' and paid>0 then d:=d||jsonb_build_object('received',(d->>'received')::numeric-paid,'finalPayment',o.total-paid);end if;
 end if;
 return d;
end $$;

revoke all on function private.me_account_before_extras(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d jsonb;x private.me_closed_adjustments;cover numeric;base numeric;begin
 if a='receipt' and private.me_operation_role(s) in ('owner','manager') and exists(select 1 from public.orders where tenant_id=s and id=(v->>'order_id')::uuid and status='closed') and not exists(select 1 from private.me_account_closures where tenant_id=s and order_id=(v->>'order_id')::uuid) then
  select jsonb_build_object('id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,'customerPhone',c.phone,'businessName',t.name,'logoUrl',t.logo_url,'openedAt',o.opened_at,'closedAt',o.closed_at,'assignedName',p.full_name,
   'total',o.total,'discount',o.discount,'serviceFee',o.service_fee,'servicePercent',o.service_percent,'serviceWaived',o.service_waived_by is not null,'remaining',0,'paid',o.total,'reviewStatus','legacy',
   'method',case when o.settlement_status='credit' then 'fiado' else (select method from public.payments_received where tenant_id=s and order_id=o.id order by created_at desc limit 1) end,
   'received',(select coalesce(sum(amount),0) from public.payments_received where tenant_id=s and order_id=o.id),'changeDue',0,
   'items',coalesce((select jsonb_agg(jsonb_build_object('productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price) order by created_at,id) from public.order_items where tenant_id=s and order_id=o.id),'[]'::jsonb)) into d
  from public.orders o join public.tenants t on t.id=o.tenant_id left join public.customers c on c.id=o.customer_id and c.tenant_id=s left join public.profiles p on p.id=o.closed_by where o.tenant_id=s and o.id=(v->>'order_id')::uuid;
 else d:=private.me_account_before_extras(a,s,v);end if;
 if a='receipt' then
  select * into x from private.me_closed_adjustments where tenant_id=s and order_id=(v->>'order_id')::uuid;
  if found then
   select least(greatest(0,o.subtotal-o.discount),coalesce((select sum(total) from public.order_items where tenant_id=s and order_id=o.id and item_kind='cover'),0)) into cover from public.orders o where tenant_id=s and id=x.order_id;
   d:=d||jsonb_build_object('originalTotal',x.original_total,'total',x.adjusted_total,'discount',(d->>'discount')::numeric+case when x.cover_removed then cover else 0 end,'serviceFee',x.adjusted_service,'serviceWaived',x.service_removed or coalesce((d->>'serviceWaived')::boolean,false),
    'adjustmentReason',x.reason,'adjustmentDiscount',x.discount_amount,'refundPending',x.discount_amount-x.refunded_amount,'refunded',x.refunded_amount,'coverRemoved',x.cover_removed);
  end if;
 end if;
 return d;
end $$;
revoke all on function private.me_account(text,uuid,jsonb) from public,anon;
grant execute on function private.me_account(text,uuid,jsonb) to authenticated;

create or replace function private.me_effective_total(s uuid,o uuid,t numeric) returns numeric language sql stable security definer set search_path='' as $$select coalesce((select adjusted_total from private.me_closed_adjustments where tenant_id=s and order_id=o),t)$$;
revoke all on function private.me_effective_total(uuid,uuid,numeric) from public,anon,authenticated;

create or replace function private.me_mobile_orders(s uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,
  'openedAt',o.opened_at,'assignedName',p.full_name,'total',o.total,
  'closeRequestedAt',o.close_requested_at,'paid',coalesce(part.paid,0),'remaining',greatest(0,o.total+round(o.total*case when t.service_charge_enabled then t.service_charge_percent else 0 end/100,2)-coalesce(part.paid,0)),
  'items',coalesce((select jsonb_agg(jsonb_build_object('productId',i.product_id,'name',i.product_name,'kind',i.item_kind,'qty',i.quantity,'unitPrice',i.unit_price) order by i.created_at,i.id)
   from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb)
 ) order by o.close_requested_at nulls last,o.opened_at),'[]'::jsonb)
 from public.orders o join public.tenants t on t.id=o.tenant_id left join lateral(select sum(amount) paid from private.me_account_partials pp where pp.tenant_id=s and pp.order_id=o.id) part on true left join public.customers c on c.id=o.customer_id and c.tenant_id=s
 left join public.profiles p on p.id=o.assigned_to where o.tenant_id=s and o.status='open'
$$;
revoke all on function private.me_mobile_orders(uuid) from public,anon,authenticated;

