-- Mobile API: all authorization comes from the current authenticated membership.
alter table public.orders add column if not exists close_requested_at timestamptz;
alter table public.orders add column if not exists close_requested_by uuid references auth.users(id);
create index if not exists me_orders_period_closed on public.orders(tenant_id,closed_at) where status='closed';
create index if not exists me_orders_period_opened on public.orders(tenant_id,opened_at);
create table if not exists private.me_mobile_item_requests(
 tenant_id uuid not null references public.tenants(id) on delete cascade,
 request_id uuid not null,user_id uuid not null,order_id uuid not null,product_id uuid not null,delta integer not null,
 created_at timestamptz not null default now(),primary key(tenant_id,request_id)
);
alter table private.me_mobile_item_requests enable row level security;
revoke all on private.me_mobile_item_requests from public,anon,authenticated;

create or replace function private.me_mobile_orders(s uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,
  'openedAt',o.opened_at,'assignedName',p.full_name,'total',o.total,
  'closeRequestedAt',o.close_requested_at,
  'items',coalesce((select jsonb_agg(jsonb_build_object('productId',i.product_id,'name',i.product_name,'qty',i.quantity,'unitPrice',i.unit_price) order by i.created_at,i.id)
   from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb)
 ) order by o.close_requested_at nulls last,o.opened_at),'[]'::jsonb)
 from public.orders o left join public.customers c on c.id=o.customer_id and c.tenant_id=s
 left join public.profiles p on p.id=o.assigned_to where o.tenant_id=s and o.status='open'
$$;
revoke all on function private.me_mobile_orders(uuid) from public,anon,authenticated;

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
   'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'price',p.price,'category',coalesce(c.name,'Outros'),'imageUrl',p.image_url) order by c.sort_order,c.name,p.name)
    from public.products p left join public.categories c on c.id=p.category_id and c.tenant_id=s where p.tenant_id=s and p.active),'[]'::jsonb),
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
   'metrics',(select jsonb_build_object('revenue',coalesce(sum(total),0),'sales',count(*),'ticket',coalesce(avg(total),0)) from public.orders where tenant_id=s and status='closed' and closed_at>=start_at and closed_at<end_at),
   'openOrders',private.me_mobile_orders(s),
   'salesCount',(select count(*) from public.orders where tenant_id=s and status='closed' and closed_at>=start_at and closed_at<end_at),
   'page',page_no,'pageSize',page_size,
   'sales',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
    select o.id,o.label,o.total,o.closed_at,c.name customer_name,p.full_name seller_name,o.settlement_status,
     coalesce((select jsonb_agg(jsonb_build_object('name',i.product_name,'quantity',i.quantity,'unitPrice',i.unit_price)) from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb) items
    from public.orders o left join public.customers c on c.id=o.customer_id and c.tenant_id=s left join public.profiles p on p.id=o.closed_by
    where o.tenant_id=s and o.status='closed' and o.closed_at>=start_at and o.closed_at<end_at order by o.closed_at desc,o.id limit page_size offset page_no*page_size)x),'[]'::jsonb),
   'visitors',coalesce((select jsonb_agg(x order by x.last_visit desc) from (
    select c.id,c.name,c.phone,count(*) visits,max(o.opened_at) last_visit,coalesce(sum(o.total) filter(where o.status='closed'),0) spent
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
revoke all on function private.me_mobile(text,uuid,jsonb) from public,anon;
grant execute on function private.me_mobile(text,uuid,jsonb) to authenticated;
create or replace function public.me_mobile(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.me_mobile(a,s,v)$$;
revoke all on function public.me_mobile(text,uuid,jsonb) from public,anon;
grant execute on function public.me_mobile(text,uuid,jsonb) to authenticated;

-- Freeze item changes after a closing request. Cashier/manager explicitly resumes.
create or replace function private.me_pending_item_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare requested timestamptz;
begin
 select close_requested_at into requested from public.orders where id=case when tg_op='DELETE' then old.order_id else new.order_id end for update;
 if requested is not null then raise exception 'closing_requested';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.me_pending_item_guard() from public,anon;
drop trigger if exists me_pending_item_guard on public.order_items;
create trigger me_pending_item_guard before insert or update or delete on public.order_items for each row execute function private.me_pending_item_guard();

-- Apply this final block only after the role-aware frontend is available.
do $$declare t text;begin
 foreach t in array array['products','categories','orders','order_items','customers','payments_received','cash_registers','cash_movements','customer_credit_accounts','customer_credit_entries','inventory_movements','order_activity_logs'] loop
  execute format('drop policy if exists me_mobile_read on public.%I',t);
  execute format('create policy me_mobile_read on public.%I as restrictive for select to authenticated using (private.me_operation_role(tenant_id) in (''owner'',''manager'',''cashier''))',t);
 end loop;
 foreach t in array array['orders','customers'] loop
  execute format('drop policy if exists me_mobile_insert on public.%I',t);
  execute format('create policy me_mobile_insert on public.%I as restrictive for insert to authenticated with check (private.me_operation_role(tenant_id) in (''owner'',''manager'',''cashier''))',t);
 end loop;
end $$;
