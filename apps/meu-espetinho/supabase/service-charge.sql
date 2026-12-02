-- Service is calculated in the server from the tenant configuration.

alter table public.tenants add column if not exists service_charge_enabled boolean not null default false;
alter table public.tenants add column if not exists service_charge_percent numeric not null default 10;
alter table public.orders add column if not exists service_fee numeric(12,2) not null default 0;
alter table public.orders add column if not exists service_percent numeric not null default 0;
alter table public.orders add column if not exists service_waived_by uuid references auth.users(id);

create or replace function private.me_service_quote(s uuid,o uuid,w boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;current_order public.orders;rate numeric;base numeric;subtotal_now numeric;fee numeric;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if coalesce(w,false) and r not in ('owner','manager') then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
 select * into current_order from public.orders where tenant_id=s and id=o;
 if not found or current_order.status<>'open' then raise exception 'order_not_open';end if;
 select case when service_charge_enabled then service_charge_percent else 0 end into rate from public.tenants where id=s;
 select coalesce(sum(total),0) into subtotal_now from public.order_items where tenant_id=s and order_id=o;
 base:=greatest(0,subtotal_now-current_order.discount);fee:=case when coalesce(w,false) then 0 else round(base*rate/100,2) end;
 return jsonb_build_object('subtotal',subtotal_now,'discount',current_order.discount,'servicePercent',rate,'serviceFee',fee,'serviceWaived',coalesce(w,false),'canWaiveService',r in ('owner','manager'),'total',base+fee);
end $$;
revoke all on function private.me_service_quote(uuid,uuid,boolean) from public,anon,authenticated;

create or replace function private.me_service_settings(s uuid,p numeric default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if p is not null then
  if p::text in ('NaN','Infinity','-Infinity') or p<0 or p>30 or round(p,2)<>p then raise exception 'invalid_service_percent';end if;
  update public.tenants set service_charge_enabled=true,service_charge_percent=p where id=s;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'service_charge_configured','tenant',s::text,jsonb_build_object('percent',p));
 end if;
 return (select jsonb_build_object('enabled',service_charge_enabled,'percent',service_charge_percent) from public.tenants where id=s);
end $$;
revoke all on function private.me_service_settings(uuid,numeric) from public,anon;
grant execute on function private.me_service_settings(uuid,numeric) to authenticated;
create or replace function public.me_service_settings(s uuid,p numeric default null) returns jsonb
language sql security invoker set search_path='' as $$select private.me_service_settings(s,p)$$;
revoke all on function public.me_service_settings(uuid,numeric) from public,anon;
grant execute on function public.me_service_settings(uuid,numeric) to authenticated;

create or replace function private.close_order_atomic_internal(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid,p_waive_service boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.orders;q jsonb;item record;balance_now numeric;
begin
 if auth.uid() is null or p_user_id is distinct from auth.uid() then raise exception 'invalid_user';end if;
 if private.me_operation_role(p_tenant_id) is null then raise exception 'forbidden';end if;
 if p_method is null or p_method not in ('cash','pix','credit_card','debit_card','other','fiado') then raise exception 'invalid_payment_method';end if;
 select * into o from public.orders where id=p_order_id and tenant_id=p_tenant_id for update;
 if not found then raise exception 'order_not_found';end if;
 if o.status='closed' then return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',true);end if;
 q:=private.me_service_quote(p_tenant_id,p_order_id,p_waive_service);
 if p_amount is null or p_amount::text in ('NaN','Infinity','-Infinity') or p_amount<>(q->>'total')::numeric then raise exception 'order_total_changed_refresh_required';end if;
 update public.orders set status='closed',settlement_status=case when p_method='fiado' then 'credit' else 'paid' end,
  subtotal=(q->>'subtotal')::numeric,total=p_amount,service_percent=(q->>'servicePercent')::numeric,service_fee=(q->>'serviceFee')::numeric,
  service_waived_by=case when coalesce(p_waive_service,false) then auth.uid() else null end,closed_by=p_user_id,closed_at=now()
 where tenant_id=p_tenant_id and id=p_order_id;
 for item in select product_id,sum(quantity)::numeric qty from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id and product_id is not null group by product_id loop
  update public.products set stock_qty=greatest(coalesce(stock_qty,0)-item.qty,0) where tenant_id=p_tenant_id and id=item.product_id returning stock_qty into balance_now;
  if found then insert into public.inventory_movements(tenant_id,product_id,order_id,movement_type,quantity_delta,balance_after,created_by) values(p_tenant_id,item.product_id,p_order_id,'sale',-item.qty,balance_now,p_user_id);end if;
 end loop;
 if p_method='fiado' then
  if p_customer_id is null or p_customer_id is distinct from o.customer_id then raise exception 'customer_required';end if;
  if not exists(select 1 from public.customer_credit_accounts where tenant_id=p_tenant_id and customer_id=p_customer_id and enabled) then raise exception 'credit_not_authorized';end if;
  insert into public.customer_credit_entries(tenant_id,customer_id,order_id,entry_type,amount,description,created_by) values(p_tenant_id,p_customer_id,p_order_id,'charge',p_amount,'Venda fiada - '||o.label,p_user_id);
 elsif p_amount>0 then
  insert into public.payments_received(tenant_id,order_id,method,amount,created_by) values(p_tenant_id,p_order_id,p_method,p_amount,p_user_id);
 end if;
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(p_tenant_id,p_user_id,'order_closed','order',p_order_id::text,q||jsonb_build_object('method',p_method));
 return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',false,'total',p_amount,'serviceFee',(q->>'serviceFee')::numeric);
end $$;
revoke all on function private.close_order_atomic_internal(uuid,uuid,uuid,numeric,text,uuid,boolean) from public,anon;
grant execute on function private.close_order_atomic_internal(uuid,uuid,uuid,numeric,text,uuid,boolean) to authenticated;
create or replace function private.close_order_atomic_internal(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid default null) returns jsonb
language sql security definer set search_path='' as $$select private.close_order_atomic_internal(p_tenant_id,p_order_id,p_user_id,p_amount,p_method,p_customer_id,false)$$;
revoke all on function private.close_order_atomic_internal(uuid,uuid,uuid,numeric,text,uuid) from public,anon;
grant execute on function private.close_order_atomic_internal(uuid,uuid,uuid,numeric,text,uuid) to authenticated;
create or replace function public.close_order_atomic(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid default null) returns jsonb
language sql security invoker set search_path='' as $$select private.close_order_atomic_internal(p_tenant_id,p_order_id,p_user_id,p_amount,p_method,p_customer_id,false)$$;
revoke all on function public.close_order_atomic(uuid,uuid,uuid,numeric,text,uuid) from public,anon;
grant execute on function public.close_order_atomic(uuid,uuid,uuid,numeric,text,uuid) to authenticated;
create or replace function public.close_order_atomic(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid,p_waive_service boolean) returns jsonb
language sql security invoker set search_path='' as $$select private.close_order_atomic_internal(p_tenant_id,p_order_id,p_user_id,p_amount,p_method,p_customer_id,p_waive_service)$$;
revoke all on function public.close_order_atomic(uuid,uuid,uuid,numeric,text,uuid,boolean) from public,anon;
grant execute on function public.close_order_atomic(uuid,uuid,uuid,numeric,text,uuid,boolean) to authenticated;
CREATE OR REPLACE FUNCTION private.me_account(a text, s uuid, v jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r text; oid uuid; o public.orders; previous private.me_account_closures;customer_key uuid;
 method_now text;expected numeric;received_now numeric;d jsonb;receipt_now jsonb;
 start_day date;end_day date;start_at timestamptz;end_at timestamptz;page_no integer;staff_key uuid;note_now text;decision text;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a in ('close','quote','receipt','attach_customer','approve','dispute') then
  oid:=(v->>'order_id')::uuid;
  select * into o from public.orders where tenant_id=s and id=oid for update;
  if not found then raise exception 'order_not_found';end if;
  select * into previous from private.me_account_closures where tenant_id=s and order_id=oid;
 end if;
 if a='attach_customer' then
  if o.status<>'open' or o.close_requested_at is not null then raise exception 'order_not_open';end if;
  customer_key:=nullif(v->>'customer_id','')::uuid;
  if customer_key is not null and not exists(select 1 from public.customers where tenant_id=s and id=customer_key) then raise exception 'invalid_customer';end if;
  update public.orders set customer_id=customer_key where tenant_id=s and id=oid;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'order_customer_updated','order',oid::text,jsonb_build_object('customer_id',customer_key));
  return jsonb_build_object('ok',true);
 end if;
 if a='quote' then return private.me_service_quote(s,oid,coalesce((v->>'waive_service')::boolean,false));end if;
 if a='close' then
  if coalesce((v->>'waive_service')::boolean,false) and r not in ('owner','manager') then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
  method_now:=v->>'method';expected:=(v->>'expected_total')::numeric;received_now:=(v->>'received')::numeric;
  if method_now is null or method_now not in ('cash','pix','credit_card','debit_card','other') then raise exception 'invalid_payment_method';end if;
  if expected is null or received_now is null or expected::text in ('NaN','Infinity','-Infinity') or received_now::text in ('NaN','Infinity','-Infinity')
    or expected<=0 or expected>99999999 or received_now>99999999 or received_now<expected or round(received_now,2)<>received_now
    or (method_now<>'cash' and received_now<>expected) then raise exception 'invalid_received_amount';end if;
  if previous.order_id is not null then
   if previous.submitted_by<>auth.uid() or previous.method<>method_now or previous.amount<>expected or previous.received<>received_now or coalesce((previous.receipt->>'serviceWaived')::boolean,false)<>coalesce((v->>'waive_service')::boolean,false) then raise exception 'closure_conflict';end if;
   return jsonb_build_object('ok',true,'replayed',true);
  end if;
  if o.status<>'open' then raise exception 'order_not_open';end if;
  d:=private.me_service_quote(s,oid,coalesce((v->>'waive_service')::boolean,false));
  if (d->>'total')::numeric<>expected then raise exception 'order_total_changed_refresh_required';end if;
  if not exists(select 1 from public.order_items where tenant_id=s and order_id=oid) then raise exception 'empty_order';end if;
  receipt_now:=jsonb_build_object('id',o.id,'label',o.label,'customerId',o.customer_id,
   'customerName',(select name from public.customers where tenant_id=s and id=o.customer_id),
   'customerPhone',(select phone from public.customers where tenant_id=s and id=o.customer_id),
   'businessName',(select name from public.tenants where id=s),'logoUrl',(select logo_url from public.tenants where id=s),
   'openedAt',o.opened_at,'closedAt',now(),'assignedName',(select full_name from public.profiles where id=auth.uid()),
   'total',expected,'subtotal',(d->>'subtotal')::numeric,'discount',o.discount,'servicePercent',(d->>'servicePercent')::numeric,'serviceFee',(d->>'serviceFee')::numeric,'serviceWaived',(d->>'serviceWaived')::boolean,'method',method_now,'received',received_now,'changeDue',received_now-expected,
   'items',(select jsonb_agg(jsonb_build_object('productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price) order by created_at,id) from public.order_items where tenant_id=s and order_id=oid));
  insert into private.me_account_closures(order_id,tenant_id,submitted_by,method,amount,received,change_due,receipt)
   values(oid,s,auth.uid(),method_now,expected,received_now,received_now-expected,receipt_now);
  perform private.close_order_atomic_internal(s,oid,auth.uid(),expected,method_now,o.customer_id,coalesce((v->>'waive_service')::boolean,false));
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata)
   values(s,auth.uid(),'waiter_closed_pending_review','order',oid::text,jsonb_build_object('method',method_now,'amount',expected,'received',received_now));
  return jsonb_build_object('ok',true,'replayed',false);
 end if;
 if a='receipt' then
  if previous.order_id is not null then
   if r='attendant' and previous.submitted_by<>auth.uid() then raise exception 'forbidden' using errcode='42501';end if;
   return previous.receipt||jsonb_build_object('reviewStatus',previous.review_status,'reviewNote',previous.review_note,'reviewedAt',previous.reviewed_at);
  end if;
  if o.status<>'open' then raise exception 'forbidden' using errcode='42501';end if;
  d:=private.me_service_quote(s,oid,false);
  return d||jsonb_build_object('id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',(select name from public.customers where tenant_id=s and id=o.customer_id),
   'customerPhone',(select phone from public.customers where tenant_id=s and id=o.customer_id),'businessName',(select name from public.tenants where id=s),'logoUrl',(select logo_url from public.tenants where id=s),
   'openedAt',o.opened_at,'total',(d->>'total')::numeric,'discount',o.discount,'reviewStatus','open','assignedName',(select full_name from public.profiles where id=o.assigned_to),
   'items',coalesce((select jsonb_agg(jsonb_build_object('productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price) order by created_at,id) from public.order_items where tenant_id=s and order_id=oid),'[]'::jsonb));
 end if;
 if a in ('approve','dispute') then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  if previous.order_id is null or o.status<>'closed' then raise exception 'closure_not_found';end if;
  if o.total<>previous.amount then raise exception 'order_total_changed_refresh_required';end if;
  if previous.review_status='approved' then
   if a='approve' then return jsonb_build_object('ok',true,'replayed',true);end if;
   raise exception 'already_reviewed';
  end if;
  note_now:=btrim(coalesce(v->>'note',''));if length(note_now)>500 or (a='dispute' and length(note_now)<3) then raise exception 'review_note_required';end if;
  decision:=case when a='approve' then 'approved' else 'disputed' end;
  update private.me_account_closures set review_status=decision,reviewed_by=auth.uid(),reviewed_at=now(),review_note=nullif(note_now,'') where order_id=oid and tenant_id=s;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'account_'||decision,'order',oid::text,jsonb_build_object('note',note_now,'submitted_by',previous.submitted_by));
  return jsonb_build_object('ok',true);
 end if;
 if a='review_summary' then
  if r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  return (select jsonb_build_object('pendingCount',count(*),'pendingAmount',coalesce(sum(amount),0)) from private.me_account_closures where tenant_id=s and review_status<>'approved');
 end if;
 if a in ('history','review_list') then
  if a='review_list' and r not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  start_day:=coalesce((v->>'from')::date,(now() at time zone 'America/Sao_Paulo')::date);end_day:=coalesce((v->>'to')::date,start_day);
  if end_day<start_day or end_day-start_day>365 then raise exception 'invalid_period';end if;
  start_at:=start_day::timestamp at time zone 'America/Sao_Paulo';end_at:=(end_day+1)::timestamp at time zone 'America/Sao_Paulo';
  page_no:=greatest(0,least(coalesce((v->>'page')::integer,0),100000));
  staff_key:=case when a='history' then auth.uid() else nullif(v->>'staff_id','')::uuid end;
  -- Pending work stays visible across days; the dated list is paginated separately.
  return jsonb_build_object('page',page_no,'pageSize',50,
   'pending',coalesce((select jsonb_agg(x order by x.closed_at,x.id) from (
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount total,c.method,c.received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.review_status<>'approved' and (staff_key is null or c.submitted_by=staff_key))x),'[]'::jsonb),
   'metrics',(select jsonb_build_object('count',count(*),'total',coalesce(sum(amount),0),'pendingCount',count(*) filter(where review_status<>'approved'),'approvedCount',count(*) filter(where review_status='approved'))
    from private.me_account_closures where tenant_id=s and submitted_at>=start_at and submitted_at<end_at and (staff_key is null or submitted_by=staff_key)),
   'staff',case when a='review_list' then coalesce((select jsonb_agg(x) from (select distinct c.submitted_by id,p.full_name name from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s)x),'[]'::jsonb) else '[]'::jsonb end,
   'rows',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount total,c.method,c.received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.submitted_at>=start_at and c.submitted_at<end_at and (staff_key is null or c.submitted_by=staff_key)
    order by c.submitted_at desc,c.order_id limit 50 offset page_no*50)x),'[]'::jsonb));
 end if;
 raise exception 'invalid_action';
end $function$;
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
  select case when service_charge_enabled then service_charge_percent else 0 end into configured_percent from public.tenants where id=new.tenant_id;
  if new.service_waived_by is not null and (role_now not in ('owner','manager') or new.service_waived_by is distinct from auth.uid()) then raise exception 'service_waiver_forbidden' using errcode='42501';end if;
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
 return new;
end $function$;
revoke all on function private.me_order_settlement_guard() from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.guard_fiscal_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare item_sum numeric; item_count integer;
begin
 if TG_OP='UPDATE' and old.status='closed' and
  (new.status,new.tenant_id,new.total,new.subtotal,new.discount,new.customer_id,new.closed_at,new.service_fee,new.service_percent,new.service_waived_by) is distinct from
  (old.status,old.tenant_id,old.total,old.subtotal,old.discount,old.customer_id,old.closed_at,old.service_fee,old.service_percent,old.service_waived_by)
 then raise exception 'closed_sale_locked'; end if;
 if new.status='closed' and (TG_OP='INSERT' or old.status is distinct from 'closed') then
  select count(*),coalesce(sum(round(unit_price*quantity,2)),0) into item_count,item_sum
  from public.order_items where order_id=new.id and tenant_id=new.tenant_id;
  if item_count=0 or new.total<>greatest(item_sum-coalesce(new.discount,0),0)+coalesce(new.service_fee,0) then raise exception 'sale_total_mismatch'; end if;
 end if;
 return new;
end $function$;
CREATE OR REPLACE FUNCTION private.capture_fiscal_sale()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d uuid;
begin
 if new.status='closed' and (TG_OP='INSERT' or old.status is distinct from 'closed') then
  insert into public.fiscal_documents(tenant_id,order_id,snapshot)
  values(new.tenant_id,new.id,jsonb_build_object('order_id',new.id,'total',new.total,'subtotal',new.subtotal,'discount',new.discount,'service_percent',new.service_percent,'service_fee',new.service_fee,'service_waived',new.service_waived_by is not null,'closed_at',new.closed_at,
   'items',coalesce((select jsonb_agg(jsonb_build_object('product_id',product_id,'name',product_name,'quantity',quantity,'unit_price',unit_price,'total',total))
    from public.order_items where order_id=new.id and tenant_id=new.tenant_id),'[]'::jsonb)))
  returning id into d;
  insert into public.fiscal_events(tenant_id,document_id,actor_id,event) values(new.tenant_id,d,auth.uid(),'obligation_created');
 end if;
 return new;
end $function$;
revoke all on function private.guard_fiscal_order(),private.capture_fiscal_sale() from public,anon,authenticated;



