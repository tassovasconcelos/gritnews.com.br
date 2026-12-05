-- Requires daily-cash.sql. Immutable financial snapshot per closing revision.
alter table public.cash_registers add column if not exists closing_revision integer not null default 0;
create table private.me_cash_closing_reports(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),register_id uuid not null references public.cash_registers(id),
 closing_revision integer not null,snapshot jsonb not null,created_by uuid,created_at timestamptz not null default now(),unique(register_id,closing_revision)
);
alter table private.me_cash_closing_reports enable row level security;
revoke all on private.me_cash_closing_reports from public,anon,authenticated;
create index me_cash_reports_scope on private.me_cash_closing_reports(tenant_id,register_id);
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
  'drawer',jsonb_build_object('opening',r.opening_amount,'cashReceived',coalesce((select amount from receipts where method='cash'),0),'cashRefunded',coalesce((select amount from refunds where method='cash'),0),'supply',coalesce((select sum(amount) from public.cash_movements where tenant_id=s and cash_register_id=rid and type='supply'),0),'withdrawal',coalesce((select sum(amount) from public.cash_movements where tenant_id=s and cash_register_id=rid and type='withdrawal'),0),'expense',coalesce((select sum(amount) from public.cash_movements where tenant_id=s and cash_register_id=rid and type='expense'),0),'expected',case when historical then r.expected_cash else coalesce(r.expected_cash,r.opening_amount+(select coalesce(sum(amount),0) from private.me_cash_entries where tenant_id=s and cash_register_id=rid and method='cash')) end,'counted',r.closing_amount,'difference',r.cash_difference,'note',r.closing_note),
  'pendingAtClose',private.me_cash_summary(s,rid)->'unreviewed','refundPendingAtClose',private.me_cash_summary(s,rid)->'refund_pending','unallocatedAtClose',private.me_cash_summary(s,rid)->'unallocated') into doc
 from public.tenants t left join public.profiles op on op.id=r.opened_by left join public.profiles cl on cl.id=r.closed_by where t.id=s;
 insert into private.me_cash_closing_reports(tenant_id,register_id,closing_revision,snapshot,created_by) values(s,rid,r.closing_revision,doc,auth.uid()) returning id into report_id;
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'cash_report_created','cash_register',rid::text,jsonb_build_object('report_id',report_id,'revision',r.closing_revision,'historical',historical));
 return report_id;
end $$;
revoke all on function private.me_cash_report_store(uuid,uuid,boolean) from public,anon,authenticated;
create or replace function private.me_cash_report_revision() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.status='open' and new.status='closed' then new.closing_revision:=old.closing_revision+1;else new.closing_revision:=old.closing_revision;end if;return new;
end $$;
create or replace function private.me_cash_report_capture() returns trigger language plpgsql security definer set search_path='' as $$
begin if old.status='open' and new.status='closed' then perform private.me_cash_report_store(new.tenant_id,new.id,false);end if;return new;end $$;
revoke all on function private.me_cash_report_revision(),private.me_cash_report_capture() from public,anon,authenticated;
create trigger me_cash_report_revision before update on public.cash_registers for each row execute function private.me_cash_report_revision();
create trigger me_cash_report_capture after update on public.cash_registers for each row execute function private.me_cash_report_capture();
create or replace function private.me_cash_report(s uuid,rid uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.cash_registers;key uuid;begin
 if coalesce(private.me_operation_role(s),'') not in ('owner','manager','cashier') then raise exception 'forbidden' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('me-cash:'||s::text,0));
 select * into r from public.cash_registers where tenant_id=s and id=rid for share;if not found then raise exception 'cash_not_found';end if;if r.status<>'closed' then raise exception 'cash_report_closed_required';end if;
 key:=private.me_cash_report_store(s,rid,true);
 return (select snapshot||jsonb_build_object('id',id,'generatedAt',created_at,'reviewStatus',r.review_status,'reviewedAt',r.reviewed_at,'reviewedBy',(select full_name from public.profiles where id=r.reviewed_by)) from private.me_cash_closing_reports where tenant_id=s and id=key);
end $$;
revoke all on function private.me_cash_report(uuid,uuid) from public,anon;
grant execute on function private.me_cash_report(uuid,uuid) to authenticated;
create or replace function public.me_cash_report(s uuid,rid uuid) returns jsonb language sql security invoker set search_path='' as $$select private.me_cash_report(s,rid)$$;
revoke all on function public.me_cash_report(uuid,uuid) from public,anon;
grant execute on function public.me_cash_report(uuid,uuid) to authenticated;
