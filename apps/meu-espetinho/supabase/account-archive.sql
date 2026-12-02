-- Requires management-adjustments.sql. Archive is a review state, never deletion or a new sale.
create table if not exists private.me_account_archives(
 order_id uuid primary key references public.orders(id),tenant_id uuid not null references public.tenants(id),approved_by uuid not null references auth.users(id),approved_at timestamptz not null default now(),
 snapshot jsonb not null,revoked_at timestamptz,revoked_by uuid references auth.users(id),reason text
);
create index if not exists me_archives_scope on private.me_account_archives(tenant_id,approved_at desc);
alter table private.me_account_archives enable row level security;
revoke all on private.me_account_archives from public,anon,authenticated;
create or replace function private.me_archive_valid(s uuid,o uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.orders ord where ord.tenant_id=s and ord.id=o and ord.status='closed')
 and (exists(select 1 from private.me_account_archives where tenant_id=s and order_id=o and revoked_at is null and not exists(select 1 from private.me_closed_adjustments ca where ca.tenant_id=s and ca.order_id=o and ca.updated_at>me_account_archives.approved_at)) or exists(select 1 from private.me_account_closures where tenant_id=s and order_id=o and review_status='approved' and not exists(select 1 from private.me_closed_adjustments ca where ca.tenant_id=s and ca.order_id=o and ca.updated_at>coalesce(me_account_closures.reviewed_at,'1970-01-01'::timestamptz))))
 and not exists(select 1 from private.me_account_partials where tenant_id=s and order_id=o and review_status<>'approved')
 and not exists(select 1 from private.me_closed_adjustments where tenant_id=s and order_id=o and discount_amount-refunded_amount-credit_relief>0)
$$;
revoke all on function private.me_archive_valid(uuid,uuid) from public,anon,authenticated;
create or replace function private.me_account_before_archive(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if a='receipt' and exists(select 1 from private.me_closed_adjustments where tenant_id=s and order_id=(v->>'order_id')::uuid) and coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'adjusted_receipt_management_only' using errcode='42501';end if;
 return private.me_account_before_management(a,s,v)||case when a='receipt' and exists(select 1 from public.orders where tenant_id=s and id=(v->>'order_id')::uuid and cover_waived_by is not null) then jsonb_build_object('coverRemoved',true) else '{}'::jsonb end;
end $$;

revoke all on function private.me_account_before_archive(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_extra_before_archive(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r text;oid uuid;o public.orders;before_now jsonb;after_now jsonb;d jsonb;q jsonb;i record;why text;paid numeric;pg integer;term text;status_filter text;
begin
 r:=private.me_operation_role(s);
 if a='adjustments_map' then return private.me_extra_before_management(a,s,v);end if;
 if coalesce(r,'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 if a='management_orders' then
  pg:=greatest(0,least(100000,coalesce((v->>'page')::integer,0)));term:=left(btrim(coalesce(v->>'search','')),100);status_filter:=coalesce(v->>'status','all');
  if status_filter not in ('all','open','closed','archived') then raise exception 'invalid_status';end if;
  return jsonb_build_object('page',pg,'rows',coalesce((select jsonb_agg(x order by x.opened_at desc,x.id) from (
   select ord.id,ord.label,ord.status,ord.opened_at,ord.closed_at,ord.settlement_status,c.name customer_name,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'total')::numeric else ord.total end original_total,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'total')::numeric else coalesce(adj.adjusted_total,ord.total) end adjusted_total,
    case when ord.status='open' then (private.me_service_quote(s,ord.id,false)->>'serviceFee')::numeric else ord.service_fee end service_fee,
    coalesce(adj.discount_amount,0) discount_amount,coalesce(adj.refunded_amount,0) refunded_amount,coalesce(adj.credit_relief,0) credit_relief,private.me_archive_valid(s,ord.id) archived,(select coalesce(ar.approved_at,cl.reviewed_at) from (select 1) z left join private.me_account_archives ar on ar.tenant_id=s and ar.order_id=ord.id left join private.me_account_closures cl on cl.tenant_id=s and cl.order_id=ord.id) approved_at,(select p.full_name from (select 1) z left join private.me_account_archives ar on ar.tenant_id=s and ar.order_id=ord.id left join private.me_account_closures cl on cl.tenant_id=s and cl.order_id=ord.id left join public.profiles p on p.id=coalesce(ar.approved_by,cl.reviewed_by)) approved_name,(select count(*) from private.me_account_partials pp where pp.tenant_id=s and pp.order_id=ord.id and pp.review_status<>'approved') pending_partials,
    case when ord.status='open' then ord.service_waived_by is not null else coalesce(adj.service_removed,false) or ord.service_waived_by is not null end service_removed,
    (coalesce(adj.cover_removed,false) or ord.cover_waived_by is not null) cover_removed,adj.reason,case when ord.status='open' then greatest(0,(select coalesce(sum(amount),0) from private.me_account_partials where tenant_id=s and order_id=ord.id)-(private.me_service_quote(s,ord.id,false)->>'total')::numeric) else 0 end overpaid,
    (select coalesce(sum(oi.total),0) from public.order_items oi where oi.tenant_id=s and oi.order_id=ord.id and oi.item_kind='cover') cover_amount
   from public.orders ord left join public.customers c on c.id=ord.customer_id and c.tenant_id=s left join private.me_closed_adjustments adj on adj.order_id=ord.id and adj.tenant_id=s
   where ord.tenant_id=s and ord.status in ('open','closed') and ((status_filter='archived' and private.me_archive_valid(s,ord.id)) or (status_filter<>'archived' and not private.me_archive_valid(s,ord.id) and (status_filter='all' or ord.status=status_filter)))
    and (nullif(v->>'from','') is null or ord.closed_at>=(v->>'from')::date::timestamp at time zone 'America/Sao_Paulo') and (nullif(v->>'to','') is null or ord.closed_at<(((v->>'to')::date+1)::timestamp at time zone 'America/Sao_Paulo'))
    and (term='' or ord.label ilike '%'||term||'%' or c.name ilike '%'||term||'%')
   order by ord.opened_at desc,ord.id limit 50 offset pg*50)x),'[]'::jsonb));
 end if;
 if a='adjustment_history' then
  oid:=(v->>'order_id')::uuid;if not exists(select 1 from public.orders where tenant_id=s and id=oid) then raise exception 'order_not_found';end if;
  return jsonb_build_object('rows',coalesce((select jsonb_agg(x order by x.created_at desc) from (
   select * from (select h.id::text id,h.action,h.reason,h.before_state,h.after_state,h.created_at,p.full_name actor_name
   from private.me_fee_adjustment_history h left join public.profiles p on p.id=h.actor_id where h.tenant_id=s and h.order_id=oid
   union all select 'anterior-'||l.id::text,l.action,coalesce(l.metadata->>'reason',l.metadata->>'note','Ajuste registrado'),null::jsonb,null::jsonb,l.created_at,p.full_name
   from public.audit_logs l left join public.profiles p on p.id=l.user_id where l.tenant_id=s and l.entity_id=oid::text and l.action in ('closed_adjust','refund_record','account_archived','archive_reopened','archive_invalidated') and not exists(select 1 from private.me_fee_adjustment_history h where h.tenant_id=s and h.order_id=oid and h.actor_id=l.user_id and h.action=l.action and h.created_at=l.created_at)) all_events order by created_at desc,id limit 100)x),'[]'::jsonb));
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

revoke all on function private.me_extra_before_archive(text,uuid,jsonb) from public,anon,authenticated;
create or replace function private.me_archive_approve(s uuid,v jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare oid uuid:=(v->>'order_id')::uuid;o public.orders;p record;note_now text:=btrim(coalesce(v->>'note',''));snap jsonb;
begin
 if coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
 select * into o from public.orders where tenant_id=s and id=oid for update;if not found or o.status<>'closed' then raise exception 'closed_order_required';end if;
 if private.me_archive_valid(s,oid) then return jsonb_build_object('ok',true,'replayed',true);end if;
 if exists(select 1 from private.me_closed_adjustments where tenant_id=s and order_id=oid and discount_amount-refunded_amount-credit_relief>0) then raise exception 'refund_pending_before_archive';end if;
 if exists(select 1 from private.me_account_partials where tenant_id=s and order_id=oid and review_status<>'approved') and not coalesce((v->>'confirm_all')::boolean,false) then raise exception 'review_partials_before_archive';end if;
 if (exists(select 1 from private.me_account_partials where tenant_id=s and order_id=oid and review_status='disputed') or exists(select 1 from private.me_account_closures where tenant_id=s and order_id=oid and review_status='disputed')) and length(note_now)<3 then raise exception 'review_note_required';end if;
 for p in select id from private.me_account_partials where tenant_id=s and order_id=oid and review_status<>'approved' loop
  perform private.me_account_before_archive('partial_approve',s,jsonb_build_object('id',p.id,'note',note_now));
 end loop;
 if exists(select 1 from private.me_account_closures where tenant_id=s and order_id=oid) then perform private.me_account_before_archive('approve',s,jsonb_build_object('order_id',oid,'note',note_now));end if;
 snap:=private.me_account_before_archive('receipt',s,jsonb_build_object('order_id',oid));
 insert into private.me_account_archives(order_id,tenant_id,approved_by,snapshot,reason) values(oid,s,auth.uid(),snap,nullif(note_now,''))
 on conflict(order_id) do update set approved_by=auth.uid(),approved_at=now(),snapshot=excluded.snapshot,revoked_at=null,revoked_by=null,reason=excluded.reason;
 insert into public.audit_logs(tenant_id,user_id,action,entity,entity_id,metadata) values(s,auth.uid(),'account_archived','order',oid::text,jsonb_build_object('note',note_now,'total',snap->'total'));
 return jsonb_build_object('ok',true,'archived',true);
end $$;
revoke all on function private.me_archive_approve(uuid,jsonb) from public,anon,authenticated;

create or replace function private.me_extra(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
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
revoke all on function private.me_extra(text,uuid,jsonb) from public,anon;
grant execute on function private.me_extra(text,uuid,jsonb) to authenticated;

create or replace function private.me_account(a text,s uuid,v jsonb default '{}'::jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare d jsonb;dashboard jsonb;begin
 if a='approve' then return private.me_archive_approve(s,v);end if;
 d:=private.me_account_before_archive(a,s,v);
 if a='review_summary' then dashboard:=private.me_extra('operation_dashboard',s);d:=d||jsonb_build_object('pendingCount',dashboard->'pendingCount');end if;
 return d;
end $$;
revoke all on function private.me_account(text,uuid,jsonb) from public,anon;
grant execute on function private.me_account(text,uuid,jsonb) to authenticated;
