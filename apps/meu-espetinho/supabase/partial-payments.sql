-- Requires service-charge.sql. Partial receipts do not close the sale or move stock.
create table if not exists private.me_account_partials(
 id uuid primary key,tenant_id uuid not null references public.tenants(id),order_id uuid not null references public.orders(id),
 amount numeric(12,2) not null check(amount>0),method text not null check(method in ('cash','pix','credit_card','debit_card','other')),
 submitted_by uuid not null references auth.users(id),submitted_at timestamptz not null default now(),
 review_status text not null default 'pending' check(review_status in ('pending','approved','disputed')),
 reviewed_by uuid references auth.users(id),reviewed_at timestamptz,review_note text
);
create index if not exists me_partials_order on private.me_account_partials(tenant_id,order_id);
create index if not exists me_partials_review on private.me_account_partials(tenant_id,submitted_at desc);
alter table private.me_account_partials enable row level security;
revoke all on private.me_account_partials from public,anon,authenticated;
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
 for item in select product_id,sum(quantity)::numeric qty from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id and product_id is not null group by product_id loop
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
CREATE OR REPLACE FUNCTION private.me_account_before_partials(a text, s uuid, v jsonb DEFAULT '{}'::jsonb)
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
  return (select jsonb_build_object('pendingCount',count(*),'pendingAmount',coalesce(sum(amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=me_account_closures.order_id and pp.tenant_id=s)),0)) from private.me_account_closures where tenant_id=s and review_status<>'approved');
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
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) total,c.method,c.received-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.review_status<>'approved' and (staff_key is null or c.submitted_by=staff_key))x),'[]'::jsonb),
   'metrics',(select jsonb_build_object('count',count(*),'total',coalesce(sum(amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=me_account_closures.order_id and pp.tenant_id=s)),0),'pendingCount',count(*) filter(where review_status<>'approved'),'approvedCount',count(*) filter(where review_status='approved'))
    from private.me_account_closures where tenant_id=s and submitted_at>=start_at and submitted_at<end_at and (staff_key is null or submitted_by=staff_key)),
   'staff',case when a='review_list' then coalesce((select jsonb_agg(x) from (select distinct c.submitted_by id,p.full_name name from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s)x),'[]'::jsonb) else '[]'::jsonb end,
   'rows',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) total,c.method,c.received-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.submitted_at>=start_at and c.submitted_at<end_at and (staff_key is null or c.submitted_by=staff_key)
    order by c.submitted_at desc,c.order_id limit 50 offset page_no*50)x),'[]'::jsonb));
 end if;
 raise exception 'invalid_action';
end $function$;

revoke all on function private.me_account_before_partials(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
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
revoke all on function private.me_account(text,uuid,jsonb) from public,anon;
grant execute on function private.me_account(text,uuid,jsonb) to authenticated;

create or replace function private.me_mobile_orders(s uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,
  'openedAt',o.opened_at,'assignedName',p.full_name,'total',o.total,
  'closeRequestedAt',o.close_requested_at,'paid',coalesce(part.paid,0),'remaining',greatest(0,o.total+round(o.total*case when t.service_charge_enabled then t.service_charge_percent else 0 end/100,2)-coalesce(part.paid,0)),
  'items',coalesce((select jsonb_agg(jsonb_build_object('productId',i.product_id,'name',i.product_name,'qty',i.quantity,'unitPrice',i.unit_price) order by i.created_at,i.id)
   from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb)
 ) order by o.close_requested_at nulls last,o.opened_at),'[]'::jsonb)
 from public.orders o join public.tenants t on t.id=o.tenant_id left join lateral(select sum(amount) paid from private.me_account_partials pp where pp.tenant_id=s and pp.order_id=o.id) part on true left join public.customers c on c.id=o.customer_id and c.tenant_id=s
 left join public.profiles p on p.id=o.assigned_to where o.tenant_id=s and o.status='open'
$$;
revoke all on function private.me_mobile_orders(uuid) from public,anon,authenticated;

