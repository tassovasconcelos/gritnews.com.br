-- Requires mobile-experiences.sql. Receipts and review authorization are server-only.
create table if not exists private.me_account_closures(
 order_id uuid primary key references public.orders(id),tenant_id uuid not null references public.tenants(id),
 submitted_by uuid not null references auth.users(id),submitted_at timestamptz not null default now(),
 method text not null check(method in ('cash','pix','credit_card','debit_card','other')),
 amount numeric(12,2) not null check(amount>0),received numeric(12,2) not null,change_due numeric(12,2) not null,
 receipt jsonb not null,review_status text not null default 'pending' check(review_status in ('pending','approved','disputed')),
 reviewed_by uuid references auth.users(id),reviewed_at timestamptz,review_note text
);
create index if not exists me_closures_staff on private.me_account_closures(tenant_id,submitted_by,submitted_at desc);
create index if not exists me_closures_pending on private.me_account_closures(tenant_id,submitted_at) where review_status<>'approved';
alter table private.me_account_closures enable row level security;
revoke all on private.me_account_closures from public,anon,authenticated;

CREATE OR REPLACE FUNCTION private.close_order_atomic_internal(p_tenant_id uuid, p_order_id uuid, p_user_id uuid, p_amount numeric, p_method text, p_customer_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_label text; v_status text; v_item record; v_balance numeric;
begin
  if auth.uid() is null or p_user_id<>auth.uid() then raise exception 'invalid_user'; end if;
  if not private.user_has_tenant_access(p_tenant_id) then raise exception 'forbidden'; end if;
  if p_amount<0 then raise exception 'invalid_amount'; end if;
  if p_method not in ('cash','pix','credit_card','debit_card','other','fiado') then raise exception 'invalid_payment_method'; end if;
  select label,status into v_label,v_status from public.orders where id=p_order_id and tenant_id=p_tenant_id for update;
  if v_label is null then raise exception 'order_not_found'; end if;
  if v_status='closed' then return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',true); end if;
  if v_status<>'open' then raise exception 'order_not_open'; end if;

  update public.orders set status='closed',settlement_status=case when p_method='fiado' then 'credit' else 'paid' end,subtotal=(select coalesce(sum(total),0) from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id),total=p_amount,closed_by=p_user_id,closed_at=now() where id=p_order_id and tenant_id=p_tenant_id;

  for v_item in select product_id,sum(quantity)::numeric as qty from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id and product_id is not null group by product_id loop
    update public.products set stock_qty=greatest(coalesce(stock_qty,0)-v_item.qty,0) where id=v_item.product_id and tenant_id=p_tenant_id returning stock_qty into v_balance;
    if found then
      insert into public.inventory_movements(tenant_id,product_id,order_id,movement_type,quantity_delta,balance_after,created_by)
      values(p_tenant_id,v_item.product_id,p_order_id,'sale',-v_item.qty,v_balance,p_user_id);
    end if;
  end loop;

  if p_method='fiado' then
    if p_customer_id is null then raise exception 'customer_required'; end if;
    if not exists(select 1 from public.customer_credit_accounts where tenant_id=p_tenant_id and customer_id=p_customer_id and enabled=true) then raise exception 'credit_not_authorized'; end if;
    insert into public.customer_credit_entries(tenant_id,customer_id,order_id,entry_type,amount,description,created_by) values(p_tenant_id,p_customer_id,p_order_id,'charge',p_amount,'Venda fiada - '||v_label,p_user_id);
  elsif p_amount>0 then
    insert into public.payments_received(tenant_id,order_id,method,amount,created_by) values(p_tenant_id,p_order_id,p_method,p_amount,p_user_id);
  end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(p_tenant_id,p_user_id,'order_closed','order',p_order_id::text,jsonb_build_object('amount',p_amount,'method',p_method));
  return jsonb_build_object('ok',true,'order_id',p_order_id,'already_closed',false);
end;$function$;


-- Only a validated, server-created closure authorizes an attendant settlement.
create or replace function private.me_order_settlement_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare subtotal_now numeric;role_now text;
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
  if new.subtotal<>subtotal_now or new.total<>greatest(0,subtotal_now-new.discount) then raise exception 'order_total_changed_refresh_required';end if;
 end if;
 if tg_op='INSERT' and role_now='attendant' then
  if new.status<>'open' or new.opened_by is distinct from auth.uid() or new.assigned_to is distinct from auth.uid()
   or new.subtotal<>0 or new.total<>0 or new.discount<>0 or new.closed_at is not null or new.closed_by is not null then raise exception 'invalid_waiter_order';end if;
  if new.customer_id is not null and not exists(select 1 from public.customers where id=new.customer_id and tenant_id=new.tenant_id) then raise exception 'invalid_customer';end if;
 end if;
 return new;
end $$;
revoke all on function private.me_order_settlement_guard() from public,anon,authenticated;

create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text; oid uuid; o public.orders; previous private.me_account_closures;customer_key uuid;
 method_now text;expected numeric;received_now numeric;d jsonb;receipt_now jsonb;
 start_day date;end_day date;start_at timestamptz;end_at timestamptz;page_no integer;staff_key uuid;note_now text;decision text;
begin
 r:=private.me_operation_role(s);if r is null then raise exception 'forbidden' using errcode='42501';end if;
 if a in ('close','receipt','attach_customer','approve','dispute') then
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
 if a='close' then
  method_now:=v->>'method';expected:=(v->>'expected_total')::numeric;received_now:=(v->>'received')::numeric;
  if method_now is null or method_now not in ('cash','pix','credit_card','debit_card','other') then raise exception 'invalid_payment_method';end if;
  if expected is null or received_now is null or expected::text in ('NaN','Infinity','-Infinity') or received_now::text in ('NaN','Infinity','-Infinity')
    or expected<=0 or expected>99999999 or received_now>99999999 or received_now<expected or round(received_now,2)<>received_now
    or (method_now<>'cash' and received_now<>expected) then raise exception 'invalid_received_amount';end if;
  if previous.order_id is not null then
   if previous.submitted_by<>auth.uid() or previous.method<>method_now or previous.amount<>expected or previous.received<>received_now then raise exception 'closure_conflict';end if;
   return jsonb_build_object('ok',true,'replayed',true);
  end if;
  if o.status<>'open' then raise exception 'order_not_open';end if;
  if o.total<>expected then raise exception 'order_total_changed_refresh_required';end if;
  if not exists(select 1 from public.order_items where tenant_id=s and order_id=oid) then raise exception 'empty_order';end if;
  receipt_now:=jsonb_build_object('id',o.id,'label',o.label,'customerId',o.customer_id,
   'customerName',(select name from public.customers where tenant_id=s and id=o.customer_id),
   'customerPhone',(select phone from public.customers where tenant_id=s and id=o.customer_id),
   'businessName',(select name from public.tenants where id=s),'logoUrl',(select logo_url from public.tenants where id=s),
   'openedAt',o.opened_at,'closedAt',now(),'assignedName',(select full_name from public.profiles where id=auth.uid()),
   'total',o.total,'discount',o.discount,'method',method_now,'received',received_now,'changeDue',received_now-o.total,
   'items',(select jsonb_agg(jsonb_build_object('productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price) order by created_at,id) from public.order_items where tenant_id=s and order_id=oid));
  insert into private.me_account_closures(order_id,tenant_id,submitted_by,method,amount,received,change_due,receipt)
   values(oid,s,auth.uid(),method_now,o.total,received_now,received_now-o.total,receipt_now);
  perform private.close_order_atomic_internal(s,oid,auth.uid(),o.total,method_now,o.customer_id);
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata)
   values(s,auth.uid(),'waiter_closed_pending_review','order',oid::text,jsonb_build_object('method',method_now,'amount',o.total,'received',received_now));
  return jsonb_build_object('ok',true,'replayed',false);
 end if;
 if a='receipt' then
  if previous.order_id is not null then
   if r='attendant' and previous.submitted_by<>auth.uid() then raise exception 'forbidden' using errcode='42501';end if;
   return previous.receipt||jsonb_build_object('reviewStatus',previous.review_status,'reviewNote',previous.review_note,'reviewedAt',previous.reviewed_at);
  end if;
  if o.status<>'open' then raise exception 'forbidden' using errcode='42501';end if;
  return jsonb_build_object('id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',(select name from public.customers where tenant_id=s and id=o.customer_id),
   'customerPhone',(select phone from public.customers where tenant_id=s and id=o.customer_id),'businessName',(select name from public.tenants where id=s),'logoUrl',(select logo_url from public.tenants where id=s),
   'openedAt',o.opened_at,'total',o.total,'discount',o.discount,'reviewStatus','open','assignedName',(select full_name from public.profiles where id=o.assigned_to),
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
end $$;
revoke all on function private.me_account(text,uuid,jsonb) from public,anon;
grant execute on function private.me_account(text,uuid,jsonb) to authenticated;
create or replace function public.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language sql security invoker set search_path='' as $$select private.me_account(a,s,v)$$;
revoke all on function public.me_account(text,uuid,jsonb) from public,anon;
grant execute on function public.me_account(text,uuid,jsonb) to authenticated;
