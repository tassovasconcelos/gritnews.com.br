-- Corrections preserve the original ledger and record who changed what.
create table private.me_cash_movement_overrides(tenant_id uuid not null references public.tenants(id),movement_id uuid primary key references public.cash_movements(id),movement_type text not null check(movement_type in ('supply','withdrawal','expense')),amount numeric(12,2) not null check(amount>0),note text not null,updated_by uuid not null,updated_at timestamptz not null default now());
create table private.me_cash_movement_corrections(id uuid primary key,tenant_id uuid not null references public.tenants(id),register_id uuid not null references public.cash_registers(id),movement_id uuid not null references public.cash_movements(id),actor_id uuid not null,reason text not null,details jsonb not null,created_at timestamptz not null default now());
alter table private.me_cash_movement_overrides enable row level security;alter table private.me_cash_movement_corrections enable row level security;
revoke all on private.me_cash_movement_overrides,private.me_cash_movement_corrections from public,anon,authenticated;
create index me_cash_corrections_scope on private.me_cash_movement_corrections(tenant_id,register_id,created_at);
create or replace function private.me_cash(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare role_now text;today date:=(now() at time zone 'America/Sao_Paulo')::date;day_now date;month_now date;end_month date;reg public.cash_registers;summary jsonb;result jsonb;request_key uuid;previous private.me_cash_requests;amt numeric;expected numeric;reason_now text;entry_id uuid;page_now integer;pending integer;snapshot_now jsonb;movement_now public.cash_movements;old_type text;old_amount numeric;new_type text;delta_now numeric;correction_id uuid;
begin
 role_now:=private.me_operation_role(s);if coalesce(role_now,'') not in ('owner','manager','cashier') then raise exception 'forbidden' using errcode='42501';end if;
 month_now:=date_trunc('month',coalesce(nullif(v->>'month','')::date,today))::date;end_month:=(month_now+interval '1 month')::date;
 if a='export' then
  if role_now not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
  return jsonb_build_object('month',month_now,'rows',coalesce((select jsonb_agg(private.me_cash_summary(s,id) order by business_date,opened_at) from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month),'[]'::jsonb));
 end if;
 if a='status' then return jsonb_build_object('today',today,'current',(select jsonb_build_object('id',id,'day',business_date,'accepts_live',accepts_live) from public.cash_registers where tenant_id=s and status='open'),'unallocated',(select count(*) from private.me_cash_entries where tenant_id=s and business_date=today and cash_register_id is null),'closedToday',exists(select 1 from public.cash_registers where tenant_id=s and business_date=today and status='closed'));end if;
 if a='state' then
  page_now:=greatest(0,coalesce((v->>'page')::integer,0));
  return jsonb_build_object('actor',auth.uid(),'role',role_now,'today',today,'month',month_now,'current',(select private.me_cash_summary(s,id) from public.cash_registers where tenant_id=s and status='open'),
   'days',coalesce((select jsonb_agg(x order by x->>'business_date' desc) from (select private.me_cash_summary(s,id) x from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month order by business_date desc,opened_at desc limit 40 offset page_now*40)d),'[]'::jsonb),
   'monthClosing',(select to_jsonb(m)||case when m.status='approved' and private.me_cash_month_pending(s,month_now)>0 then jsonb_build_object('status','reopened','reason','Pendências de conferência posteriores ao fechamento') else '{}'::jsonb end from private.me_cash_months m where tenant_id=s and month=month_now),
   'monthSummary',jsonb_build_object('pending',private.me_cash_month_pending(s,month_now),'receipts',(select coalesce(sum(amount),0) from private.me_cash_entries where tenant_id=s and business_date>=month_now and business_date<end_month and source_kind in ('payment','credit')),'refunds',(select coalesce(-sum(amount),0) from private.me_cash_entries where tenant_id=s and business_date>=month_now and business_date<end_month and source_kind='refund'),'difference',(select coalesce(sum(cash_difference),0) from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month and status='closed'),'pendingDays',(select count(*) from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month and (status='open' or review_status<>'approved')),'unallocated',(select count(*) from private.me_cash_entries where tenant_id=s and business_date>=month_now and business_date<end_month and cash_register_id is null),'methods',coalesce((select jsonb_agg(x) from (select method,sum(amount) amount from private.me_cash_entries where tenant_id=s and business_date>=month_now and business_date<end_month group by method)x),'[]'::jsonb)),
   'unallocatedDays',coalesce((select jsonb_agg(x order by x.day desc) from (select business_date as "day",count(*) entries,sum(amount) amount from private.me_cash_entries where tenant_id=s and cash_register_id is null group by business_date order by business_date desc limit 60)x),'[]'::jsonb),
   'legacySaleMovements',(select count(*) from public.cash_movements where tenant_id=s and type='sale'));
 end if;
 if a='detail' then
  select * into reg from public.cash_registers where tenant_id=s and id=(v->>'register_id')::uuid;if not found then raise exception 'cash_not_found';end if;
  page_now:=greatest(0,coalesce((v->>'page')::integer,0));
  return jsonb_build_object('register',private.me_cash_summary(s,reg.id),'entries',coalesce((select jsonb_agg(to_jsonb(x) order by x.recorded_at desc,x.id) from (select e.*,o.label,p.full_name actor_name,cm.type original_movement_type,coalesce(ov.movement_type,cm.type) effective_type,coalesce(ov.amount,cm.amount) effective_amount,ov.note correction_note from private.me_cash_entries e left join public.cash_movements cm on cm.id=e.source_id and cm.tenant_id=s and e.source_kind='movement' left join private.me_cash_movement_overrides ov on ov.movement_id=cm.id and ov.tenant_id=s left join public.orders o on o.tenant_id=s and o.id=e.order_id left join public.profiles p on p.id=e.actor_id where e.tenant_id=s and e.cash_register_id=reg.id order by e.recorded_at desc,e.id limit 50 offset page_now*50)x),'[]'::jsonb),'history',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select l.id,l.action,l.metadata,l.created_at,p.full_name actor_name from public.audit_logs l left join public.profiles p on p.id=l.user_id where l.tenant_id=s and l.entity='cash_register' and l.entity_id=reg.id::text order by l.created_at desc limit 30)x),'[]'::jsonb));
 end if;
 request_key:=(v->>'request_id')::uuid;if request_key is null then raise exception 'cash_request_required';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-cash:'||s::text,0));
 select * into previous from private.me_cash_requests where id=request_key;
 if found then if previous.tenant_id<>s or previous.actor_id<>auth.uid() or previous.action<>a or previous.payload<>v then raise exception 'cash_request_conflict';end if;return previous.result;end if;
 reason_now:=btrim(coalesce(v->>'note',''));
 if length(reason_now)>500 then raise exception 'cash_note_required';end if;
 insert into private.me_cash_write_context values(s,auth.uid(),txid_current());
 if a='open' then
  day_now:=coalesce(nullif(v->>'day','')::date,today);amt:=(v->>'opening')::numeric;
  if day_now>today or (day_now<today and role_now not in ('owner','manager')) then raise exception 'cash_historical_owner_only';end if;
  if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<0 or amt>99999999 or round(amt,2)<>amt then raise exception 'cash_invalid_amount';end if;
  if exists(select 1 from public.cash_registers where tenant_id=s and status='open') then raise exception 'cash_already_open';end if;
  if exists(select 1 from public.cash_registers where tenant_id=s and business_date=day_now and managed) then raise exception 'cash_day_exists';end if;
  insert into public.cash_registers(tenant_id,opened_by,opening_amount,business_date,managed,accepts_live) values(s,auth.uid(),amt,day_now,true,day_now=today) returning * into reg;
  perform private.me_cash_invalidate(s,day_now,'Abertura ou conciliação de caixa no mês');
 elsif a in ('movement','close','review','reopen','assign','edit_opening','edit_movement') then
  select * into reg from public.cash_registers where tenant_id=s and id=(v->>'register_id')::uuid for update;if not found then raise exception 'cash_not_found';end if;
  if a in ('edit_opening','edit_movement') then
   if role_now not in ('owner','manager') then raise exception 'cash_management_only' using errcode='42501';end if;
   if reg.status<>'open' then raise exception 'cash_reopen_to_edit';end if;
   if length(reason_now)<3 then raise exception 'cash_note_required';end if;
   amt:=(v->>'amount')::numeric;
   if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<0 or amt>99999999 or round(amt,2)<>amt then raise exception 'cash_invalid_amount';end if;
   if a='edit_opening' then
    if v->>'expected_opening' is null or reg.opening_amount<>(v->>'expected_opening')::numeric then raise exception 'cash_changed_refresh';end if;
    update public.cash_registers set opening_amount=amt where tenant_id=s and id=reg.id;
   else
    select * into movement_now from public.cash_movements where tenant_id=s and cash_register_id=reg.id and id=(v->>'movement_id')::uuid for update;
    if not found or movement_now.type='sale' then raise exception 'cash_movement_not_found';end if;
    select movement_type,amount into old_type,old_amount from private.me_cash_movement_overrides where tenant_id=s and movement_id=movement_now.id;
    if not found then old_type:=movement_now.type;old_amount:=movement_now.amount;end if;
    if v->>'expected_type' is distinct from old_type or v->>'expected_amount' is null or (v->>'expected_amount')::numeric<>old_amount then raise exception 'cash_changed_refresh';end if;
    new_type:=v->>'type';if coalesce(new_type,'') not in ('supply','withdrawal','expense') or amt<=0 then raise exception 'cash_invalid_movement';end if;
    delta_now:=(case when new_type='supply' then amt else -amt end)-(case when old_type='supply' then old_amount else -old_amount end);
    expected:=(private.me_cash_summary(s,reg.id)->>'expected')::numeric;if expected+delta_now<0 then raise exception 'cash_insufficient_balance';end if;
    correction_id:=gen_random_uuid();snapshot_now:=jsonb_build_object('movement_id',movement_now.id,'before',jsonb_build_object('type',old_type,'amount',old_amount),'after',jsonb_build_object('type',new_type,'amount',amt),'delta',delta_now);
    insert into private.me_cash_movement_corrections(id,tenant_id,register_id,movement_id,actor_id,reason,details) values(correction_id,s,reg.id,movement_now.id,auth.uid(),reason_now,snapshot_now);
    insert into private.me_cash_movement_overrides(tenant_id,movement_id,movement_type,amount,note,updated_by) values(s,movement_now.id,new_type,amt,reason_now,auth.uid()) on conflict(movement_id) do update set movement_type=excluded.movement_type,amount=excluded.amount,note=excluded.note,updated_by=auth.uid(),updated_at=now();
    if delta_now<>0 then insert into private.me_cash_entries(tenant_id,cash_register_id,source_kind,source_id,method,amount,business_date,recorded_at,actor_id,description) values(s,reg.id,'movement',correction_id,'cash',delta_now,reg.business_date,now(),auth.uid(),'Correção de movimentação: '||reason_now);end if;
   end if;
  elsif a='movement' then
   if reg.status<>'open' then raise exception 'cash_not_open';end if;
   if coalesce(v->>'type','') not in ('supply','withdrawal','expense') then raise exception 'cash_invalid_movement';end if;
   amt:=(v->>'amount')::numeric;if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<=0 or amt>99999999 or round(amt,2)<>amt then raise exception 'cash_invalid_amount';end if;
   if length(reason_now)<3 then raise exception 'cash_note_required';end if;
   expected:=(private.me_cash_summary(s,reg.id)->>'expected')::numeric;
   if v->>'type'<>'supply' and amt>expected then raise exception 'cash_insufficient_balance';end if;
   insert into public.cash_movements(tenant_id,cash_register_id,type,amount,description,created_by) values(s,reg.id,v->>'type',amt,reason_now,auth.uid());
  elsif a='close' then
   if reg.status<>'open' then raise exception 'cash_not_open';end if;
   amt:=(v->>'counted')::numeric;expected:=(private.me_cash_summary(s,reg.id)->>'expected')::numeric;
   if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<0 or amt>99999999 or round(amt,2)<>amt then raise exception 'cash_invalid_amount';end if;
   if v->>'expected' is null or expected<>(v->>'expected')::numeric then raise exception 'cash_changed_refresh';end if;
   if amt<>expected and length(reason_now)<3 then raise exception 'cash_difference_note';end if;
   update public.cash_registers set status='closed',closing_amount=amt,expected_cash=expected,cash_difference=amt-expected,closing_note=reason_now,closed_by=auth.uid(),closed_at=now(),review_status='pending',reviewed_by=null,reviewed_at=null where id=reg.id;
  elsif a='review' then
   if role_now not in ('owner','manager') then raise exception 'cash_management_only' using errcode='42501';end if;
   if reg.status<>'closed' then raise exception 'cash_not_closed';end if;
   summary:=private.me_cash_summary(s,reg.id);
   if (summary->>'unreviewed')::integer>0 or (summary->>'refund_pending')::numeric>0 or (summary->>'unallocated')::integer>0 then raise exception 'cash_review_pending';end if;
   if coalesce(reg.cash_difference,0)<>0 and (not coalesce((v->>'accept_difference')::boolean,false) or length(reason_now)<3) then raise exception 'cash_difference_accept';end if;
   update public.cash_registers set review_status='approved',reviewed_by=auth.uid(),reviewed_at=now() where id=reg.id;
  elsif a='reopen' then
   if role_now not in ('owner','manager') then raise exception 'cash_management_only' using errcode='42501';end if;
   if reg.status<>'closed' then raise exception 'cash_not_closed';end if;
   if length(reason_now)<3 then raise exception 'cash_note_required';end if;
   if exists(select 1 from public.cash_registers where tenant_id=s and status='open') then raise exception 'cash_already_open';end if;
   update public.cash_registers set status='open',accepts_live=business_date=today,closing_amount=null,expected_cash=null,cash_difference=null,closing_note=null,closed_by=null,closed_at=null,review_status='pending',reviewed_by=null,reviewed_at=null where id=reg.id;
  else
   if role_now not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
   if reg.status<>'open' then raise exception 'cash_not_open';end if;
   if length(reason_now)<3 then raise exception 'cash_note_required';end if;
   update private.me_cash_entries set cash_register_id=reg.id where tenant_id=s and business_date=reg.business_date and cash_register_id is null;
  end if;
  perform private.me_cash_invalidate(s,reg.business_date,'Caixa alterado ou reaberto após o fechamento mensal');
 elsif a='month_close' then
  if role_now<>'owner' then raise exception 'cash_owner_only' using errcode='42501';end if;
  if month_now>=date_trunc('month',today)::date then raise exception 'cash_month_in_progress';end if;
  if not exists(select 1 from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month) then raise exception 'cash_month_empty';end if;
  if exists(select 1 from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month and (status='open' or review_status<>'approved')) or exists(select 1 from private.me_cash_entries where tenant_id=s and business_date>=month_now and business_date<end_month and cash_register_id is null) then raise exception 'cash_month_pending';end if;
  -- Recheck current account/refund reviews, including changes made after the daily approval.
  if exists(select 1 from public.cash_registers where tenant_id=s and business_date>=month_now and business_date<end_month and (((private.me_cash_summary(s,id)->>'unreviewed')::integer>0) or ((private.me_cash_summary(s,id)->>'refund_pending')::numeric>0))) then raise exception 'cash_month_pending';end if;
  snapshot_now:=private.me_cash('state',s,jsonb_build_object('month',month_now))->'monthSummary';
  insert into private.me_cash_months(tenant_id,month,status,snapshot,approved_by,approved_at,reason) values(s,month_now,'approved',snapshot_now,auth.uid(),now(),reason_now) on conflict(tenant_id,month) do update set status='approved',snapshot=excluded.snapshot,approved_by=auth.uid(),approved_at=now(),reason=reason_now;
 else raise exception 'cash_unknown_action';end if;
 delete from private.me_cash_write_context where tenant_id=s;
 result:=jsonb_build_object('ok',true,'register_id',reg.id,'month',month_now);
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'cash_'||a,case when a='month_close' then 'cash_month' else 'cash_register' end,case when a='month_close' then month_now::text else reg.id::text end,jsonb_build_object('request',v,'before',to_jsonb(reg),'snapshot',snapshot_now));
 insert into private.me_cash_requests(id,tenant_id,actor_id,action,payload,result) values(request_key,s,auth.uid(),a,v,result);return result;
end $$;

create or replace function private.me_cash_report_store(s uuid,rid uuid,historical boolean default false) returns uuid language plpgsql security definer set search_path='' as $$
declare r public.cash_registers;report_id uuid;doc jsonb;begin
 select * into r from public.cash_registers where tenant_id=s and id=rid;if not found or r.status<>'closed' then raise exception 'cash_report_closed_required';end if;
 if r.closed_at is null or r.closing_amount is null then raise exception 'cash_report_incomplete';end if;
 select id into report_id from private.me_cash_closing_reports where tenant_id=s and register_id=rid and closing_revision=r.closing_revision;if found then return report_id;end if;
 with sold as materialized (
  select o.*,case when not historical then coalesce(a.adjusted_total,o.total) else o.total end net_total,
   case when not historical then coalesce(a.discount_amount,0) else 0 end adjustment_amount
  from public.orders o left join private.me_closed_adjustments a on a.tenant_id=s and a.order_id=o.id
  where o.tenant_id=s and o.status='closed' and o.closed_at<=r.closed_at and (
   (r.accepts_live and o.closed_at>=r.opened_at) or
   ((o.closed_at at time zone 'America/Sao_Paulo')::date=r.business_date and (not r.accepts_live or exists(select 1 from private.me_cash_entries e where e.tenant_id=s and e.cash_register_id=rid and e.order_id=o.id and e.source_kind='payment')))
  )
 ), products as (
  select i.product_id,i.product_name,i.unit_price,sum(i.quantity) quantity,sum(i.total) total from public.order_items i join sold o on o.id=i.order_id where i.tenant_id=s and i.item_kind<>'cover' group by i.product_id,i.product_name,i.unit_price
 ), receipts as (
  select method,sum(amount) amount from private.me_cash_entries where tenant_id=s and cash_register_id=rid and source_kind in ('payment','credit') group by method
 ), refunds as (
  select method,-sum(amount) amount from private.me_cash_entries where tenant_id=s and cash_register_id=rid and source_kind='refund' group by method
 )
 select jsonb_build_object('registerId',rid,'revision',r.closing_revision,'day',r.business_date,'openedAt',r.opened_at,'closedAt',r.closed_at,'historical',historical,
  'businessName',t.name,'address',t.address,'phone',t.phone,'logoUrl',t.logo_url,'openedBy',op.full_name,'closedBy',cl.full_name,
  'sales',jsonb_build_object('count',(select count(*) from sold),'products',coalesce((select sum(total) from products),0),'cover',coalesce((select sum(i.total) from public.order_items i join sold o on o.id=i.order_id where i.tenant_id=s and i.item_kind='cover'),0),'discount',coalesce((select sum(discount) from sold),0),'service',coalesce((select sum(service_fee) from sold),0),'adjustments',coalesce((select sum(adjustment_amount) from sold),0),'total',coalesce((select sum(net_total) from sold),0),'fiado',coalesce((select sum(net_total) from sold where settlement_status='credit'),0)),
  'products',coalesce((select jsonb_agg(jsonb_build_object('id',product_id,'name',product_name,'unitPrice',unit_price,'quantity',quantity,'total',total) order by product_name,unit_price) from products),'[]'::jsonb),
  'methods',coalesce((select jsonb_agg(jsonb_build_object('method',m.method,'received',coalesce(rc.amount,0),'refunded',coalesce(rf.amount,0)) order by m.pos) from (values('cash',1),('pix',2),('credit_card',3),('debit_card',4),('other',5)) m(method,pos) left join receipts rc on rc.method=m.method left join refunds rf on rf.method=m.method),'[]'::jsonb),
  'received',coalesce((select sum(amount) from receipts),0),'refunded',coalesce((select sum(amount) from refunds),0),
  'fiadoReceived',coalesce((select sum(amount) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and source_kind='credit'),0),
  'drawer',jsonb_build_object('opening',r.opening_amount,'cashReceived',coalesce((select amount from receipts where method='cash'),0),'cashRefunded',coalesce((select amount from refunds where method='cash'),0),'supply',coalesce((select sum(coalesce(ov.amount,m.amount)) from public.cash_movements m left join private.me_cash_movement_overrides ov on ov.tenant_id=s and ov.movement_id=m.id where m.tenant_id=s and m.cash_register_id=rid and coalesce(ov.movement_type,m.type)='supply'),0),'withdrawal',coalesce((select sum(coalesce(ov.amount,m.amount)) from public.cash_movements m left join private.me_cash_movement_overrides ov on ov.tenant_id=s and ov.movement_id=m.id where m.tenant_id=s and m.cash_register_id=rid and coalesce(ov.movement_type,m.type)='withdrawal'),0),'expense',coalesce((select sum(coalesce(ov.amount,m.amount)) from public.cash_movements m left join private.me_cash_movement_overrides ov on ov.tenant_id=s and ov.movement_id=m.id where m.tenant_id=s and m.cash_register_id=rid and coalesce(ov.movement_type,m.type)='expense'),0),'expected',case when historical then r.expected_cash else coalesce(r.expected_cash,r.opening_amount+(select coalesce(sum(amount),0) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and method='cash')) end,'counted',r.closing_amount,'difference',r.cash_difference,'note',r.closing_note),
  'pendingAtClose',private.me_cash_summary(s,rid)->'unreviewed','refundPendingAtClose',private.me_cash_summary(s,rid)->'refund_pending','unallocatedAtClose',private.me_cash_summary(s,rid)->'unallocated') into doc
 from public.tenants t left join public.profiles op on op.id=r.opened_by left join public.profiles cl on cl.id=r.closed_by where t.id=s;
 insert into private.me_cash_closing_reports(tenant_id,register_id,closing_revision,snapshot,created_by) values(s,rid,r.closing_revision,doc,auth.uid()) returning id into report_id;
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'cash_report_created','cash_register',rid::text,jsonb_build_object('report_id',report_id,'revision',r.closing_revision,'historical',historical));
 return report_id;
end $$;
