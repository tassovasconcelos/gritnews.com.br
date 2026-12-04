-- Requires friends-catalog-corrections.sql. Cash accounting never creates sales or payments.
alter table public.cash_registers add column if not exists business_date date;
alter table public.cash_registers add column if not exists managed boolean not null default false;
alter table public.cash_registers add column if not exists accepts_live boolean not null default false;
alter table public.cash_registers add column if not exists expected_cash numeric(12,2);
alter table public.cash_registers add column if not exists cash_difference numeric(12,2);
alter table public.cash_registers add column if not exists closing_note text;
alter table public.cash_registers add column if not exists review_status text not null default 'pending' check(review_status in ('pending','approved'));
alter table public.cash_registers add column if not exists reviewed_by uuid references auth.users(id);
alter table public.cash_registers add column if not exists reviewed_at timestamptz;
update public.cash_registers set business_date=(opened_at at time zone 'America/Sao_Paulo')::date where business_date is null;
alter table public.cash_registers alter column business_date set not null;
alter table public.cash_registers alter column business_date set default ((now() at time zone 'America/Sao_Paulo')::date);
create unique index if not exists me_cash_one_open on public.cash_registers(tenant_id) where status='open';
create unique index if not exists me_cash_one_managed_day on public.cash_registers(tenant_id,business_date) where managed;
create table if not exists private.me_cash_entries(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),cash_register_id uuid references public.cash_registers(id),
 source_kind text not null check(source_kind in ('payment','credit','refund','movement')),source_id uuid not null,order_id uuid,
 method text not null check(method in ('cash','pix','credit_card','debit_card','other')),amount numeric(12,2) not null check(amount<>0),
 business_date date not null,recorded_at timestamptz not null,actor_id uuid,description text,unique(tenant_id,source_kind,source_id)
);
create index if not exists me_cash_entries_register on private.me_cash_entries(tenant_id,cash_register_id);
create index if not exists me_cash_entries_day on private.me_cash_entries(tenant_id,business_date);
create table if not exists private.me_cash_months(tenant_id uuid not null references public.tenants(id),month date not null,status text not null check(status in ('approved','reopened')),snapshot jsonb not null,approved_by uuid,approved_at timestamptz,reason text,primary key(tenant_id,month));
create table if not exists private.me_cash_requests(id uuid primary key,tenant_id uuid not null references public.tenants(id),actor_id uuid not null,action text not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now());
create table if not exists private.me_cash_write_context(tenant_id uuid primary key,actor_id uuid not null,transaction_id bigint not null);
alter table private.me_cash_entries enable row level security;alter table private.me_cash_months enable row level security;alter table private.me_cash_requests enable row level security;alter table private.me_cash_write_context enable row level security;
revoke all on private.me_cash_entries,private.me_cash_months,private.me_cash_requests,private.me_cash_write_context from public,anon,authenticated;
create or replace function private.me_cash_invalidate(s uuid,d date,why text) returns void language plpgsql security definer set search_path='' as $$
begin
 update private.me_cash_months set status='reopened',reason=why where tenant_id=s and month=date_trunc('month',d)::date and status='approved';
 if found then insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'cash_month_invalidated','cash_month',date_trunc('month',d)::date::text,jsonb_build_object('reason',why));end if;
end $$;
revoke all on function private.me_cash_invalidate(uuid,date,text) from public,anon,authenticated;
create or replace function private.me_cash_capture() returns trigger language plpgsql security definer set search_path='' as $$
declare reg public.cash_registers;kind text;amt numeric;method_now text;oid uuid;label_now text;day_now date;
begin
 if tg_table_name='customer_credit_entries' then if new.entry_type<>'payment' or new.is_fee_adjustment then return new;end if;end if;
 if tg_table_name='cash_movements' then if new.type='sale' then return new;end if;end if;
 perform pg_advisory_xact_lock(hashtextextended('me-cash:'||new.tenant_id::text,0));
 if tg_table_name='payments_received' then kind:='payment';amt:=new.amount;method_now:=new.method;oid:=new.order_id;label_now:='Recebimento de venda';
 elsif tg_table_name='customer_credit_entries' then kind:='credit';amt:=new.amount;method_now:=coalesce(new.payment_method,'other');oid:=new.order_id;label_now:='Recebimento de fiado';
 elsif tg_table_name='me_manual_refunds' then kind:='refund';amt:=-new.amount;method_now:=new.method;oid:=new.order_id;label_now:='Devolução manual registrada';
 else kind:='movement';amt:=case when new.type='supply' then new.amount else -new.amount end;method_now:='cash';label_now:=new.description;select * into reg from public.cash_registers where id=new.cash_register_id and tenant_id=new.tenant_id;end if;
 if oid is not null and not exists(select 1 from public.orders where tenant_id=new.tenant_id and id=oid) then raise exception 'cash_order_scope';end if;
 if kind<>'movement' then select * into reg from public.cash_registers where tenant_id=new.tenant_id and status='open' and accepts_live for update;end if;
 day_now:=coalesce(reg.business_date,(new.created_at at time zone 'America/Sao_Paulo')::date);
 insert into private.me_cash_entries(tenant_id,cash_register_id,source_kind,source_id,order_id,method,amount,business_date,recorded_at,actor_id,description) values(new.tenant_id,reg.id,kind,new.id,oid,method_now,amt,day_now,new.created_at,coalesce(auth.uid(),new.created_by),label_now) on conflict(tenant_id,source_kind,source_id) do nothing;
 if found then perform private.me_cash_invalidate(new.tenant_id,day_now,'Novo lançamento ou recebimento após o fechamento mensal');end if;
 return new;
end $$;
revoke all on function private.me_cash_capture() from public,anon,authenticated;
create trigger me_cash_capture after insert on public.payments_received for each row execute function private.me_cash_capture();
create trigger me_cash_capture after insert on public.customer_credit_entries for each row execute function private.me_cash_capture();
create trigger me_cash_capture after insert on public.cash_movements for each row execute function private.me_cash_capture();
create trigger me_cash_capture after insert on private.me_manual_refunds for each row execute function private.me_cash_capture();
-- Existing receipts remain unallocated until explicitly reconciled; no historical register is invented.
insert into private.me_cash_entries(tenant_id,source_kind,source_id,order_id,method,amount,business_date,recorded_at,actor_id,description)
 select tenant_id,'payment',id,order_id,method,amount,(created_at at time zone 'America/Sao_Paulo')::date,created_at,created_by,'Recebimento anterior ao controle de caixa' from public.payments_received on conflict do nothing;
insert into private.me_cash_entries(tenant_id,source_kind,source_id,order_id,method,amount,business_date,recorded_at,actor_id,description)
 select tenant_id,'credit',id,order_id,coalesce(payment_method,'other'),amount,(created_at at time zone 'America/Sao_Paulo')::date,created_at,created_by,'Recebimento anterior de fiado' from public.customer_credit_entries where entry_type='payment' and not is_fee_adjustment on conflict do nothing;
insert into private.me_cash_entries(tenant_id,source_kind,source_id,order_id,method,amount,business_date,recorded_at,actor_id,description)
 select tenant_id,'refund',id,order_id,method,-amount,(created_at at time zone 'America/Sao_Paulo')::date,created_at,created_by,'Devolução anterior ao controle de caixa' from private.me_manual_refunds on conflict do nothing;
insert into private.me_cash_entries(tenant_id,cash_register_id,source_kind,source_id,method,amount,business_date,recorded_at,actor_id,description)
 select m.tenant_id,m.cash_register_id,'movement',m.id,'cash',case when m.type='supply' then m.amount else -m.amount end,r.business_date,m.created_at,m.created_by,m.description from public.cash_movements m join public.cash_registers r on r.id=m.cash_register_id and r.tenant_id=m.tenant_id where m.type<>'sale' on conflict do nothing;
create or replace function private.me_cash_table_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and not exists(select 1 from private.me_cash_write_context where tenant_id=coalesce(new.tenant_id,old.tenant_id) and actor_id=auth.uid() and transaction_id=txid_current()) then raise exception 'cash_use_controlled_operation' using errcode='42501';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.me_cash_table_guard() from public,anon,authenticated;
create trigger me_cash_table_guard before insert or update or delete on public.cash_registers for each row execute function private.me_cash_table_guard();
create trigger me_cash_table_guard before insert or update or delete on public.cash_movements for each row execute function private.me_cash_table_guard();
create or replace function private.me_cash_source_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is not null and tg_table_name='customer_credit_entries' then
  if old.entry_type='payment' then raise exception 'cash_source_immutable';end if;
  if tg_op='UPDATE' then if new.entry_type='payment' then raise exception 'cash_source_immutable';end if;end if;
 end if;
 if auth.uid() is not null and exists(select 1 from private.me_cash_entries where tenant_id=old.tenant_id and source_id=old.id and source_kind=case when tg_table_name='payments_received' then 'payment' when tg_table_name='customer_credit_entries' then 'credit' else 'refund' end) then raise exception 'cash_source_immutable';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.me_cash_source_guard() from public,anon,authenticated;
create trigger me_cash_source_guard before update or delete on public.payments_received for each row execute function private.me_cash_source_guard();
create trigger me_cash_source_guard before update or delete on public.customer_credit_entries for each row execute function private.me_cash_source_guard();
create trigger me_cash_source_guard before update or delete on private.me_manual_refunds for each row execute function private.me_cash_source_guard();
create or replace function private.me_cash_summary(s uuid,rid uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(r)||jsonb_build_object('opened_name',op.full_name,'closed_name',cl.full_name,'reviewed_name',rv.full_name,
 'expected',r.opening_amount+coalesce((select sum(amount) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and method='cash'),0),
 'receipts',coalesce((select sum(amount) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and source_kind in ('payment','credit')),0),
 'refunds',coalesce((select -sum(amount) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and source_kind='refund'),0),
 'methods',coalesce((select jsonb_agg(x) from (select method,sum(amount) amount from private.me_cash_entries where tenant_id=s and cash_register_id=rid group by method)x),'[]'::jsonb),
 'unreviewed', (select count(*) from private.me_account_closures c where c.tenant_id=s and c.review_status<>'approved' and exists(select 1 from private.me_cash_entries e where e.tenant_id=s and e.cash_register_id=rid and e.order_id=c.order_id))+
 (select count(*) from private.me_account_partials c where c.tenant_id=s and c.review_status<>'approved' and exists(select 1 from private.me_cash_entries e where e.tenant_id=s and e.cash_register_id=rid and e.order_id=c.order_id)),
 'refund_pending',coalesce((select sum(greatest(0,a.discount_amount-a.refunded_amount-a.credit_relief)) from private.me_closed_adjustments a where a.tenant_id=s and exists(select 1 from private.me_cash_entries e where e.tenant_id=s and e.cash_register_id=rid and e.order_id=a.order_id)),0),
 'unallocated',(select count(*) from private.me_cash_entries where tenant_id=s and business_date=r.business_date and cash_register_id is null))
 from public.cash_registers r left join public.profiles op on op.id=r.opened_by left join public.profiles cl on cl.id=r.closed_by left join public.profiles rv on rv.id=r.reviewed_by where r.tenant_id=s and r.id=rid
$$;
revoke all on function private.me_cash_summary(uuid,uuid) from public,anon,authenticated;

create or replace function private.me_cash_month_pending(s uuid,m date) returns integer language sql stable security definer set search_path='' as $$
 select ((select count(*) from private.me_cash_entries where tenant_id=s and business_date>=m and business_date<(m+interval '1 month')::date and cash_register_id is null)+(select count(*) from public.cash_registers where tenant_id=s and business_date>=m and business_date<(m+interval '1 month')::date and (status='open' or review_status<>'approved' or (private.me_cash_summary(s,id)->>'unreviewed')::integer>0 or (private.me_cash_summary(s,id)->>'refund_pending')::numeric>0)))::integer
$$;
revoke all on function private.me_cash_month_pending(uuid,date) from public,anon,authenticated;
create or replace function private.me_cash(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare role_now text;today date:=(now() at time zone 'America/Sao_Paulo')::date;day_now date;month_now date;end_month date;reg public.cash_registers;summary jsonb;result jsonb;request_key uuid;previous private.me_cash_requests;amt numeric;expected numeric;reason_now text;entry_id uuid;page_now integer;pending integer;snapshot_now jsonb;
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
  return jsonb_build_object('register',private.me_cash_summary(s,reg.id),'entries',coalesce((select jsonb_agg(to_jsonb(x) order by x.recorded_at desc,x.id) from (select e.*,o.label,p.full_name actor_name from private.me_cash_entries e left join public.orders o on o.tenant_id=s and o.id=e.order_id left join public.profiles p on p.id=e.actor_id where e.tenant_id=s and e.cash_register_id=reg.id order by e.recorded_at desc,e.id limit 50 offset page_now*50)x),'[]'::jsonb),'history',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (select l.id,l.action,l.metadata,l.created_at,p.full_name actor_name from public.audit_logs l left join public.profiles p on p.id=l.user_id where l.tenant_id=s and l.entity='cash_register' and l.entity_id=reg.id::text order by l.created_at desc limit 30)x),'[]'::jsonb));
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
  if day_now>today or (day_now<today and role_now<>'owner') then raise exception 'cash_historical_owner_only';end if;
  if amt is null or amt::text in ('NaN','Infinity','-Infinity') or amt<0 or amt>99999999 or round(amt,2)<>amt then raise exception 'cash_invalid_amount';end if;
  if exists(select 1 from public.cash_registers where tenant_id=s and status='open') then raise exception 'cash_already_open';end if;
  if exists(select 1 from public.cash_registers where tenant_id=s and business_date=day_now and managed) then raise exception 'cash_day_exists';end if;
  insert into public.cash_registers(tenant_id,opened_by,opening_amount,business_date,managed,accepts_live) values(s,auth.uid(),amt,day_now,true,day_now=today) returning * into reg;
  perform private.me_cash_invalidate(s,day_now,'Abertura ou conciliação de caixa no mês');
 elsif a in ('movement','close','review','reopen','assign') then
  select * into reg from public.cash_registers where tenant_id=s and id=(v->>'register_id')::uuid for update;if not found then raise exception 'cash_not_found';end if;
  if a='movement' then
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
   if role_now<>'owner' then raise exception 'cash_owner_only' using errcode='42501';end if;
   if reg.status<>'closed' then raise exception 'cash_not_closed';end if;
   summary:=private.me_cash_summary(s,reg.id);
   if (summary->>'unreviewed')::integer>0 or (summary->>'refund_pending')::numeric>0 or (summary->>'unallocated')::integer>0 then raise exception 'cash_review_pending';end if;
   if coalesce(reg.cash_difference,0)<>0 and (not coalesce((v->>'accept_difference')::boolean,false) or length(reason_now)<3) then raise exception 'cash_difference_accept';end if;
   update public.cash_registers set review_status='approved',reviewed_by=auth.uid(),reviewed_at=now() where id=reg.id;
  elsif a='reopen' then
   if role_now<>'owner' then raise exception 'cash_owner_only' using errcode='42501';end if;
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
revoke all on function private.me_cash(text,uuid,jsonb) from public,anon;
grant execute on function private.me_cash(text,uuid,jsonb) to authenticated;
create or replace function public.me_cash(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language sql security invoker set search_path='' as $$select private.me_cash(a,s,v)$$;
revoke all on function public.me_cash(text,uuid,jsonb) from public,anon;
grant execute on function public.me_cash(text,uuid,jsonb) to authenticated;

-- Raw financial tables remain restricted even when called outside the screens.
do $$declare t text;begin foreach t in array array['cash_registers','cash_movements','payments_received'] loop
 execute format('create policy me_cash_read_role on public.%I as restrictive for select to authenticated using(private.me_operation_role(tenant_id) in (''owner'',''manager'',''cashier''))',t);
end loop;end $$;

-- Later fee/refund adjustments or disputes must invalidate the previous owner's signoff.
create or replace function private.me_cash_order_changed(s uuid,oid uuid,why text) returns void language plpgsql security definer set search_path='' as $$
declare row_now record;created_context integer;begin
 perform pg_advisory_xact_lock(hashtextextended('me-cash:'||s::text,0));
 if auth.uid() is not null then insert into private.me_cash_write_context values(s,auth.uid(),txid_current()) on conflict do nothing;get diagnostics created_context=row_count;else created_context:=0;end if;
 for row_now in select distinct e.cash_register_id,e.business_date from private.me_cash_entries e where e.tenant_id=s and e.order_id=oid loop
  update public.cash_registers set review_status='pending',reviewed_by=null,reviewed_at=null where tenant_id=s and id=row_now.cash_register_id and review_status='approved';
  if found then insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'cash_review_invalidated','cash_register',row_now.cash_register_id::text,jsonb_build_object('reason',why,'order_id',oid));end if;
  perform private.me_cash_invalidate(s,row_now.business_date,why);
 end loop;
 if created_context>0 then delete from private.me_cash_write_context where tenant_id=s;end if;
end $$;
revoke all on function private.me_cash_order_changed(uuid,uuid,text) from public,anon,authenticated;
create or replace function private.me_cash_adjustment_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then perform private.me_cash_order_changed(new.tenant_id,new.order_id,'Taxas ou devoluções alteradas após a conferência');
 elsif (new.adjusted_total,new.refunded_amount,new.credit_relief) is distinct from (old.adjusted_total,old.refunded_amount,old.credit_relief) then perform private.me_cash_order_changed(new.tenant_id,new.order_id,'Taxas ou devoluções alteradas após a conferência');end if;return new;
end $$;
revoke all on function private.me_cash_adjustment_changed() from public,anon,authenticated;
create trigger me_cash_adjustment_changed after insert or update on private.me_closed_adjustments for each row execute function private.me_cash_adjustment_changed();
create or replace function private.me_cash_dispute_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.review_status is distinct from old.review_status and new.review_status<>'approved' then perform private.me_cash_order_changed(new.tenant_id,new.order_id,'Recebimento ou comanda voltou à conferência');end if;return new;
end $$;
revoke all on function private.me_cash_dispute_changed() from public,anon,authenticated;
create trigger me_cash_dispute_changed after update on private.me_account_closures for each row execute function private.me_cash_dispute_changed();
create trigger me_cash_dispute_changed after update on private.me_account_partials for each row execute function private.me_cash_dispute_changed();
