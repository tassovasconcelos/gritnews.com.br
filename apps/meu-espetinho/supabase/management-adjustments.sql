-- Requires operation-extras.sql. Management-only adjustments, including customer credit reconciliation.
alter table public.orders add column if not exists cover_waived_by uuid references auth.users(id);
alter table private.me_closed_adjustments add column if not exists credit_relief numeric(12,2) not null default 0 check(credit_relief>=0);
alter table public.customer_credit_entries add column if not exists is_fee_adjustment boolean not null default false;
create table if not exists private.me_fee_adjustment_history(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),order_id uuid not null references public.orders(id),
 actor_id uuid not null references auth.users(id),action text not null,reason text not null,before_state jsonb not null,after_state jsonb not null,created_at timestamptz not null default now()
);
create index if not exists me_fee_history_order on private.me_fee_adjustment_history(tenant_id,order_id,created_at desc);
alter table private.me_fee_adjustment_history enable row level security;
revoke all on private.me_fee_adjustment_history from public,anon,authenticated;
create or replace function private.me_credit_customer_lock() returns trigger language plpgsql security definer set search_path='' as $$begin
 perform 1 from public.customers where id=new.customer_id and tenant_id=new.tenant_id for update;return new;
end $$;
revoke all on function private.me_credit_customer_lock() from public,anon,authenticated;
drop trigger if exists me_credit_customer_lock on public.customer_credit_entries;
create trigger me_credit_customer_lock before insert or update on public.customer_credit_entries for each row execute function private.me_credit_customer_lock();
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
 base:=greatest(0,subtotal_now-current_order.discount);fee:=case when coalesce(w,false) or current_order.service_waived_by is not null then 0 else round(base*rate/100,2) end;
 return jsonb_build_object('subtotal',subtotal_now,'discount',current_order.discount,'servicePercent',rate,'serviceFee',fee,'serviceWaived',coalesce(w,false) or current_order.service_waived_by is not null,'canWaiveService',r in ('owner','manager'),'total',base+fee);
end $$;
revoke all on function private.me_service_quote(uuid,uuid,boolean) from public,anon,authenticated;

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
  service_waived_by=case when (q->>'serviceWaived')::boolean then coalesce(o.service_waived_by,auth.uid()) else null end,closed_by=p_user_id,closed_at=now()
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
create or replace function private.me_extra_before_management(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;pid uuid;oid uuid;rid uuid;o public.orders;prev private.me_closed_adjustments;refund private.me_manual_refunds;
 delta numeric;relief numeric;balance_now numeric;n numeric;base numeric;cover numeric;fee numeric;target numeric;sr boolean;cr boolean;why text;pg integer;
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
    coalesce(adj.service_removed,false) service_removed,(coalesce(adj.cover_removed,false) or ord.cover_waived_by is not null) cover_removed,adj.reason,case when ord.status='open' then greatest(0,(select coalesce(sum(amount),0) from private.me_account_partials where tenant_id=s and order_id=ord.id)-(private.me_service_quote(s,ord.id,false)->>'total')::numeric) else 0 end overpaid,
    (select coalesce(sum(i.total),0) from public.order_items i where i.tenant_id=s and i.order_id=ord.id and i.item_kind='cover') cover_amount
   from public.orders ord left join public.customers c on c.tenant_id=s and c.id=ord.customer_id
   left join private.me_closed_adjustments adj on adj.tenant_id=s and adj.order_id=ord.id
   where ord.tenant_id=s and ord.status='closed' order by ord.closed_at desc,ord.id limit 50 offset pg*50)x),'[]'::jsonb));
 end if;
 if a in ('closed_adjust','refund_record') then
  oid:=(v->>'order_id')::uuid;select * into o from public.orders where tenant_id=s and id=oid for update;
  if not found or o.status<>'closed' then raise exception 'closed_order_required';end if;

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
   delta:=o.total-target-coalesce(prev.discount_amount,0);
   if o.settlement_status='credit' and delta>0 then
    perform 1 from public.customers where tenant_id=s and id=o.customer_id for update;
    select greatest(0,coalesce(sum(case when entry_type='payment' then -amount else amount end),0)) into balance_now from public.customer_credit_entries where tenant_id=s and customer_id=o.customer_id;
    relief:=least(delta,balance_now);
    if relief>0 then
     insert into public.customer_credit_entries(tenant_id,customer_id,order_id,entry_type,amount,description,created_by,is_fee_adjustment) values(s,o.customer_id,oid,'payment',relief,'Abatimento de taxas da comanda '||o.label,auth.uid(),true);
     update private.me_closed_adjustments set credit_relief=credit_relief+relief where tenant_id=s and order_id=oid;
    end if;
   end if;
  else
   rid:=(v->>'request_id')::uuid;n:=(v->>'amount')::numeric;
   if rid is null or n is null or n::text in ('NaN','Infinity','-Infinity') or n<=0 or round(n,2)<>n or v->>'method' is null or v->>'method' not in ('cash','pix','credit_card','debit_card','other') then raise exception 'invalid_refund';end if;
   select * into refund from private.me_manual_refunds where id=rid;
   if found then
    if refund.tenant_id<>s or refund.order_id<>oid or refund.amount<>n or refund.created_by<>auth.uid() or refund.method<>v->>'method' then raise exception 'refund_conflict';end if;
    return jsonb_build_object('ok',true,'replayed',true);
   end if;
   if prev.order_id is null or n>prev.discount_amount-prev.refunded_amount-prev.credit_relief then raise exception 'invalid_refund';end if;
   insert into private.me_manual_refunds(id,tenant_id,order_id,amount,method,created_by) values(rid,s,oid,n,v->>'method',auth.uid());
   update private.me_closed_adjustments set refunded_amount=refunded_amount+n,updated_by=auth.uid(),updated_at=now() where tenant_id=s and order_id=oid;
  end if;
  insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),a,'order',oid::text,v);
  return jsonb_build_object('ok',true);
 end if;
 if a='summary' then return jsonb_build_object('adjustments',(select coalesce(sum(discount_amount),0) from private.me_closed_adjustments where tenant_id=s),'refundPending',(select coalesce(sum(discount_amount-refunded_amount-credit_relief),0) from private.me_closed_adjustments where tenant_id=s),'creditRelief',(select coalesce(sum(credit_relief),0) from private.me_closed_adjustments where tenant_id=s),'refunded',(select coalesce(sum(refunded_amount),0) from private.me_closed_adjustments where tenant_id=s));end if;
 raise exception 'invalid_action';
end $$;

revoke all on function private.me_extra_before_management(text,uuid,jsonb) from public,anon,authenticated;

create or replace function private.me_extra(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;oid uuid;o public.orders;before_now jsonb;after_now jsonb;d jsonb;q jsonb;i record;why text;paid numeric;pg integer;term text;status_filter text;
begin
 r:=private.me_operation_role(s);
 if a='adjustments_map' then return private.me_extra_before_management(a,s,v);end if;
 if coalesce(r,'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a='management_orders' then
  pg:=greatest(0,least(100000,coalesce((v->>'page')::integer,0)));term:=left(btrim(coalesce(v->>'search','')),100);status_filter:=coalesce(v->>'status','all');
  if status_filter not in ('all','open','closed') then raise exception 'invalid_status';end if;
  return jsonb_build_object('page',pg,'rows',coalesce((select jsonb_agg(x order by x.opened_at desc,x.id) from (
   select ord.id,ord.label,ord.status,ord.opened_at,ord.closed_at,ord.settlement_status,c.name customer_name,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'total')::numeric else ord.total end original_total,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'total')::numeric else coalesce(adj.adjusted_total,ord.total) end adjusted_total,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'serviceFee')::numeric else ord.service_fee end service_fee,
    coalesce(adj.discount_amount,0) discount_amount,coalesce(adj.refunded_amount,0) refunded_amount,coalesce(adj.credit_relief,0) credit_relief,
    case when ord.status='open' then ord.service_waived_by is not null else coalesce(adj.service_removed,false) or ord.service_waived_by is not null end service_removed,
    (coalesce(adj.cover_removed,false) or ord.cover_waived_by is not null) cover_removed,adj.reason,case when ord.status='open' then greatest(0,(select coalesce(sum(amount),0) from private.me_account_partials where tenant_id=s and order_id=ord.id)-(private.me_service_quote(s,ord.id,false)->>'total')::numeric) else 0 end overpaid,
    (select coalesce(sum(oi.total),0) from public.order_items oi where oi.tenant_id=s and oi.order_id=ord.id and oi.item_kind='cover') cover_amount
   from public.orders ord left join public.customers c on c.id=ord.customer_id and c.tenant_id=s left join private.me_closed_adjustments adj on adj.order_id=ord.id and adj.tenant_id=s
   where ord.tenant_id=s and ord.status in ('open','closed') and (status_filter='all' or ord.status=status_filter)
    and (term='' or ord.label ilike '%'||term||'%' or c.name ilike '%'||term||'%')
   order by ord.opened_at desc,ord.id limit 50 offset pg*50)x),'[]'::jsonb));
 end if;
 if a='adjustment_history' then
  oid:=(v->>'order_id')::uuid;if not exists(select 1 from public.orders where tenant_id=s and id=oid) then raise exception 'order_not_found';end if;
  return jsonb_build_object('rows',coalesce((select jsonb_agg(x order by x.created_at desc) from (
   select * from (select h.id::text id,h.action,h.reason,h.before_state,h.after_state,h.created_at,p.full_name actor_name
   from private.me_fee_adjustment_history h left join public.profiles p on p.id=h.actor_id where h.tenant_id=s and h.order_id=oid
   union all select 'anterior-'||l.id::text,l.action,coalesce(l.metadata->>'reason',l.metadata->>'note','Ajuste registrado'),null::jsonb,null::jsonb,l.created_at,p.full_name
   from public.audit_logs l left join public.profiles p on p.id=l.user_id where l.tenant_id=s and l.entity_id=oid::text and l.action in ('closed_adjust','refund_record') and not exists(select 1 from private.me_fee_adjustment_history h where h.tenant_id=s and h.order_id=oid and h.actor_id=l.user_id and h.action=l.action and h.created_at=l.created_at)) all_events order by created_at desc,id limit 100)x),'[]'::jsonb));
 end if;
 if a in ('open_adjust','closed_adjust','refund_record') then
  oid:=(v->>'order_id')::uuid;select * into o from public.orders where tenant_id=s and id=oid for update;
  if not found then raise exception 'order_not_found';end if;
  why:=btrim(coalesce(v->>'reason',''));if length(why)<3 or length(why)>500 then raise exception 'adjustment_reason_required';end if;
  before_now:=jsonb_build_object('status',o.status,'total',o.total,'serviceWaivedBy',o.service_waived_by,'coverWaivedBy',o.cover_waived_by,'adjustment',(select to_jsonb(c) from private.me_closed_adjustments c where c.tenant_id=s and c.order_id=oid));
  if a='open_adjust' then
   if o.status<>'open' then raise exception 'order_not_open';end if;
   q:=private.me_service_quote(s,oid,false);before_now:=before_now||jsonb_build_object('quote',q);
   if not coalesce((v->>'remove_service')::boolean,false) and not coalesce((v->>'remove_cover')::boolean,false) then raise exception 'select_adjustment';end if;
   if coalesce((v->>'remove_service')::boolean,false) then update public.orders set service_waived_by=auth.uid() where tenant_id=s and id=oid and service_waived_by is null;end if;
   if coalesce((v->>'remove_cover')::boolean,false) then
    update public.orders set cover_waived_by=auth.uid() where tenant_id=s and id=oid and cover_waived_by is null;
    for i in select product_id,quantity from public.order_items where tenant_id=s and order_id=oid and item_kind='cover' loop
     for pg in 1..ceil(i.quantity)::integer loop perform private.me_order_item(s,oid,i.product_id,-1);end loop;
    end loop;
   end if;
   q:=private.me_service_quote(s,oid,false);select coalesce(sum(amount),0) into paid from private.me_account_partials where tenant_id=s and order_id=oid;
   d:=jsonb_build_object('ok',true,'balanceReviewNeeded',paid>(q->>'total')::numeric,'overpaid',greatest(0,paid-(q->>'total')::numeric));
  else d:=private.me_extra_before_management(a,s,v);end if;
  after_now:=(select jsonb_build_object('status',ord.status,'total',ord.total,'serviceWaivedBy',ord.service_waived_by,'coverWaivedBy',ord.cover_waived_by,'adjustment',(select to_jsonb(c) from private.me_closed_adjustments c where c.tenant_id=s and c.order_id=oid)) from public.orders ord where ord.tenant_id=s and ord.id=oid);
  if a='open_adjust' then after_now:=after_now||jsonb_build_object('quote',q);end if;
  if before_now is distinct from after_now then insert into private.me_fee_adjustment_history(tenant_id,order_id,actor_id,action,reason,before_state,after_state) values(s,oid,auth.uid(),a,why,before_now,after_now);end if;
  return d;
 end if;
 return private.me_extra_before_management(a,s,v);
end $$;
revoke all on function private.me_extra(text,uuid,jsonb) from public,anon;
grant execute on function private.me_extra(text,uuid,jsonb) to authenticated;

create or replace function private.me_account_before_management(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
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
    'adjustmentReason',x.reason,'adjustmentDiscount',x.discount_amount,'refundPending',x.discount_amount-x.refunded_amount-x.credit_relief,'creditRelief',x.credit_relief,'refunded',x.refunded_amount,'coverRemoved',x.cover_removed);
  end if;
 end if;
 return d;
end $$;

revoke all on function private.me_account_before_management(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if a='receipt' and exists(select 1 from private.me_closed_adjustments where tenant_id=s and order_id=(v->>'order_id')::uuid) and coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'adjusted_receipt_management_only' using errcode='42501';end if;
 return private.me_account_before_management(a,s,v)||case when a='receipt' and exists(select 1 from public.orders where tenant_id=s and id=(v->>'order_id')::uuid and cover_waived_by is not null) then jsonb_build_object('coverRemoved',true) else '{}'::jsonb end;
end $$;
revoke all on function private.me_account(text,uuid,jsonb) from public,anon;
grant execute on function private.me_account(text,uuid,jsonb) to authenticated;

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
   if previous.submitted_by<>auth.uid() or previous.method<>method_now or previous.amount<>expected or previous.received<>received_now or coalesce((previous.receipt->>'serviceWaived')::boolean,false)<>(coalesce((v->>'waive_service')::boolean,false) or o.service_waived_by is not null) then raise exception 'closure_conflict';end if;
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
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) total,c.method,c.received-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name,exists(select 1 from private.me_closed_adjustments ca where ca.tenant_id=s and ca.order_id=c.order_id) management_adjusted
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.review_status<>'approved' and (staff_key is null or c.submitted_by=staff_key))x),'[]'::jsonb),
   'metrics',(select jsonb_build_object('count',count(*),'total',coalesce(sum(amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=me_account_closures.order_id and pp.tenant_id=s)),0),'pendingCount',count(*) filter(where review_status<>'approved'),'approvedCount',count(*) filter(where review_status='approved'))
    from private.me_account_closures where tenant_id=s and submitted_at>=start_at and submitted_at<end_at and (staff_key is null or submitted_by=staff_key)),
   'staff',case when a='review_list' then coalesce((select jsonb_agg(x) from (select distinct c.submitted_by id,p.full_name name from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s)x),'[]'::jsonb) else '[]'::jsonb end,
   'rows',coalesce((select jsonb_agg(x order by x.closed_at desc,x.id) from (
    select c.order_id id,c.submitted_at closed_at,c.submitted_by staff_id,p.full_name staff_name,c.amount-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) total,c.method,c.received-(select coalesce(sum(pp.amount),0) from private.me_account_partials pp where pp.order_id=c.order_id and pp.tenant_id=s) received,c.change_due,c.review_status,c.review_note,c.receipt->>'label' label,c.receipt->>'customerName' customer_name,exists(select 1 from private.me_closed_adjustments ca where ca.tenant_id=s and ca.order_id=c.order_id) management_adjusted
    from private.me_account_closures c left join public.profiles p on p.id=c.submitted_by where c.tenant_id=s and c.submitted_at>=start_at and c.submitted_at<end_at and (staff_key is null or c.submitted_by=staff_key)
    order by c.submitted_at desc,c.order_id limit 50 offset page_no*50)x),'[]'::jsonb));
 end if;
 raise exception 'invalid_action';
end $function$;


revoke all on function private.me_account_before_partials(text,uuid,jsonb) from public,anon,authenticated;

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
  if p.item_kind='cover' and ord.cover_waived_by is not null then raise exception 'cover_waived_for_order';end if;
  if p.id is not null and (not p.active or (p.happy_hour and not (select happy_hour_enabled from public.tenants where id=new.tenant_id))) then raise exception 'product_unavailable';end if;
  if tg_op='INSERT' and p.id is not null and new.unit_price<>(case when p.happy_hour then coalesce(p.happy_hour_price,p.price) else p.price end) then raise exception 'product_price_changed_refresh_required';end if;
 end if;return new;
end $$;

revoke all on function private.me_extra_item_guard() from public,anon,authenticated;

create or replace function private.me_mobile_orders(s uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',o.id,'label',o.label,'customerId',o.customer_id,'customerName',c.name,
  'openedAt',o.opened_at,'assignedName',p.full_name,'total',o.total,
  'coverWaived',o.cover_waived_by is not null,'closeRequestedAt',o.close_requested_at,'paid',coalesce(part.paid,0),'remaining',greatest(0,o.total+round(o.total*case when t.service_charge_enabled then t.service_charge_percent else 0 end/100,2)-coalesce(part.paid,0)),
  'items',coalesce((select jsonb_agg(jsonb_build_object('productId',i.product_id,'name',i.product_name,'kind',i.item_kind,'qty',i.quantity,'unitPrice',i.unit_price) order by i.created_at,i.id)
   from public.order_items i where i.tenant_id=s and i.order_id=o.id),'[]'::jsonb)
 ) order by o.close_requested_at nulls last,o.opened_at),'[]'::jsonb)
 from public.orders o join public.tenants t on t.id=o.tenant_id left join lateral(select sum(amount) paid from private.me_account_partials pp where pp.tenant_id=s and pp.order_id=o.id) part on true left join public.customers c on c.id=o.customer_id and c.tenant_id=s
 left join public.profiles p on p.id=o.assigned_to where o.tenant_id=s and o.status='open'
$$;
revoke all on function private.me_mobile_orders(uuid) from public,anon,authenticated;

