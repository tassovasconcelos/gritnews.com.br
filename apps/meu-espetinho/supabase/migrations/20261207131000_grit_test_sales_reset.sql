-- A test run starts only on a clean GRIT-created implementation before go-live.
-- Reset is transactional and only touches the marked tenant's sales and cash records.
create table private.grit_sales_test (
 tenant_id uuid primary key references public.tenants(id), started_by uuid references auth.users(id) not null,
 started_at timestamptz not null default now(), stock_before jsonb not null, active boolean not null default true,
 completed_at timestamptz
);
create table private.grit_sales_reset_context(
 tenant_id uuid primary key, actor_id uuid not null, tx bigint not null
);
alter table private.grit_sales_test enable row level security;
alter table private.grit_sales_reset_context enable row level security;
revoke all on private.grit_sales_test,private.grit_sales_reset_context from public,anon,authenticated;
create function private.grit_reset_context(s uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.grit_sales_reset_context where tenant_id=s and actor_id=auth.uid() and tx=txid_current())
$$;
revoke all on function private.grit_reset_context(uuid) from public,anon,authenticated;
-- Serialize relevant active test writes without locking other customers. Freeze stock configuration while testing.
create function private.grit_sales_test_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare s uuid; enabled boolean;
begin
 if tg_table_name='tenants' then s:=old.id;
 elsif tg_op='DELETE' then s:=old.tenant_id;
 else s:=new.tenant_id;end if;
 if not exists(select 1 from private.me_client_onboarding d where d.tenant_id=s and d.configuration->>'origin'='grit_setup' and not (d.configuration?'sales_released')) then
  if tg_op='DELETE' then return old;else return new;end if;
 end if;
 if private.grit_reset_context(s) then if tg_op='DELETE' then return old;else return new;end if;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('grit-sales-test:'||s::text,0)) then raise exception 'grit_test_busy';end if;
 select active into enabled from private.grit_sales_test where tenant_id=s;
 if tg_table_name='tenants' then
  if new.setup_status='approved' or new.subscription_status='active' or new.courtesy_type is not null then
   if enabled then raise exception 'grit_finish_test_first';end if;
   update private.me_client_onboarding set configuration=configuration||'{"sales_released":true}'::jsonb where tenant_id=s;
  end if;
 elsif not coalesce(enabled,false) and tg_op='INSERT' and tg_table_name in ('orders','cash_registers','payments_received','cash_movements') then
  raise exception 'grit_start_test_first';
 elsif coalesce(enabled,false) then
  if tg_table_name in ('orders','cash_registers','payments_received','cash_movements') and not private.ops_support('meu-espetinho',s) then
   raise exception 'grit_test_support_only';
  end if;
  if tg_table_name='products' then
   if tg_op<>'UPDATE' then raise exception 'grit_finish_test_before_stock_changes';end if;
   if (new.stock_qty,new.traceable,new.measure_unit) is distinct from (old.stock_qty,old.traceable,old.measure_unit) then
    if old.traceable or new.traceable or new.measure_unit<>old.measure_unit
      or not exists(select 1 from private.me_art_context where tenant_id=s and actor_id=auth.uid() and transaction_id=txid_current()) then
     raise exception 'grit_finish_test_before_stock_changes';
    end if;
   end if;
  elsif tg_table_name='inventory_movements' then
   if tg_op<>'INSERT' then raise exception 'grit_finish_test_before_stock_changes';end if;
   if new.movement_type<>'sale' or new.order_id is null or exists(select 1 from public.products where tenant_id=s and id=new.product_id and traceable) then
    raise exception 'grit_finish_test_before_stock_changes';
   end if;
  elsif tg_table_name in ('customer_credit_entries','fiscal_settings','me_manual_refunds','me_art_deliveries') then
   raise exception 'grit_test_standard_sales_only';
  elsif tg_table_name='fiscal_documents' then
   if tg_op<>'INSERT' then raise exception 'grit_test_no_fiscal';end if;
   if new.status<>'pending' then raise exception 'grit_test_no_fiscal';end if;
  end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function private.grit_sales_test_guard() from public,anon,authenticated;
create trigger aa_grit_test_go_live before update of setup_status,subscription_status,courtesy_type on public.tenants for each row execute function private.grit_sales_test_guard();
do $$declare t text;begin
 foreach t in array array['orders','order_items','cash_registers','cash_movements','payments_received','products','inventory_movements','customer_credit_entries','fiscal_documents','fiscal_settings'] loop
  execute format('create trigger aa_grit_sales_test before insert or update or delete on public.%I for each row execute function private.grit_sales_test_guard()',t);
 end loop;
 foreach t in array array['me_manual_refunds','me_art_deliveries','me_account_archives','me_account_closures','me_account_partials','me_cash_months','me_cash_entries','me_cash_requests'] loop
  execute format('create trigger aa_grit_sales_test before insert or update or delete on private.%I for each row execute function private.grit_sales_test_guard()',t);
 end loop;
end $$;

-- Controlled exception for deletes issued by the tenant-bound private reset transaction.
create or replace function private.guard_fiscal_items() returns trigger language plpgsql security definer set search_path='' as $$
declare s text;
begin
 if tg_op='DELETE' and private.grit_reset_context(old.tenant_id) then return old;end if;
 if TG_OP in ('UPDATE','DELETE') then
  select status into s from public.orders where id=old.order_id and tenant_id=old.tenant_id for update;
  if s is distinct from 'open' then raise exception 'sale_items_locked'; end if;
 end if;
 if TG_OP in ('INSERT','UPDATE') then
  select status into s from public.orders where id=new.order_id and tenant_id=new.tenant_id for update;
  if s is distinct from 'open' then raise exception 'sale_items_locked'; end if;
  if new.total <> round(new.unit_price*new.quantity,2) then raise exception 'invalid_item_total'; end if;
 end if;
 if TG_OP='DELETE' then return old; end if;
 return new;
end $$;
create or replace function private.me_extra_item_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.products;ord public.orders;r text;authorized boolean;begin
 if tg_op='DELETE' and private.grit_reset_context(old.tenant_id) then return old;end if;
 r:=private.me_operation_role(coalesce(new.tenant_id,old.tenant_id));
 select * into ord from public.orders where id=coalesce(new.order_id,old.order_id) and tenant_id=coalesce(new.tenant_id,old.tenant_id) for update;
 authorized:=r in ('owner','manager') and exists(select 1 from private.me_item_correction_context ctx where ctx.order_id=ord.id and ctx.tenant_id=ord.tenant_id and ctx.actor_id=auth.uid() and ctx.transaction_id=txid_current());
 if ord.status<>'open' then raise exception 'closed_sale_locked';end if;
 if tg_op<>'INSERT' and (tg_op='DELETE' or new.quantity<old.quantity) and not authorized then raise exception 'item_correction_required';end if;
 if tg_op<>'INSERT' and old.item_kind='cover' and (tg_op='DELETE' or new.quantity<old.quantity) and coalesce(r,'') not in ('owner','manager') then raise exception 'cover_removal_forbidden';end if;
 if tg_op='DELETE' then return old;end if;
 select * into p from public.products where id=new.product_id and tenant_id=new.tenant_id;
 if tg_op='INSERT' then new.item_kind:=coalesce(p.item_kind,'product');
 elsif (new.tenant_id,new.order_id,new.product_id,new.product_name,new.item_kind,new.unit_price,new.note) is distinct from (old.tenant_id,old.order_id,old.product_id,old.product_name,old.item_kind,old.unit_price,old.note) and not authorized then raise exception 'item_identity_locked';end if;
 if tg_op='INSERT' or new.quantity>old.quantity then
  if p.item_kind='cover' and ord.cover_waived_by is not null then raise exception 'cover_waived_for_order';end if;
  if p.id is not null and (not coalesce(private.me_product_available(new.tenant_id,p.id),false)) then raise exception 'product_unavailable';end if;
  if tg_op='INSERT' and p.id is not null and not authorized and new.unit_price<>private.me_product_order_price(new.tenant_id,new.order_id,p.id) then raise exception 'product_price_changed_refresh_required';end if;
 end if;
 if new.quantity<=0 or new.unit_price<=0 or new.total<>round(new.quantity*new.unit_price,2) then raise exception 'invalid_item_correction';end if;
 if tg_op='INSERT' then new.item_revision:=0;update public.orders set pricing_started_at=coalesce(pricing_started_at,now()) where tenant_id=new.tenant_id and id=new.order_id;else new.item_revision:=old.item_revision+1;end if;
 return new;
end $$;
create or replace function private.me_pending_item_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare requested timestamptz;
begin
 if tg_op='DELETE' and private.grit_reset_context(old.tenant_id) then return old;end if;
 select close_requested_at into requested from public.orders where id=case when tg_op='DELETE' then old.order_id else new.order_id end for update;
 if requested is not null then raise exception 'closing_requested';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create or replace function private.me_feature_order_guard() returns trigger language plpgsql security definer set search_path='' as $$declare s uuid;channel_now text;begin
 if tg_op='DELETE' and private.grit_reset_context(old.tenant_id) then return old;end if;
 s:=case when tg_op='DELETE' then old.tenant_id else new.tenant_id end;
 if not exists(select 1 from private.me_operation_features where tenant_id=s) then if tg_op='DELETE' then return old;end if;return new;end if;
 if tg_table_name='orders' then channel_now:=case when tg_op='DELETE' then old.sales_channel else new.sales_channel end;
 else select sales_channel into channel_now from public.orders where tenant_id=s and id=case when tg_op='DELETE' then old.order_id else new.order_id end;end if;
 perform private.me_require_feature(s,case when channel_now='artisan' then 'shop' else 'bar' end);
 if tg_op='DELETE' then return old;end if;return new;
end $$;

create function private.grit_sales_test(a text, s uuid, v jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); run private.grit_sales_test; t public.tenants; counts jsonb; fingerprint text; blocked boolean;
begin
 if not private.ops_super() then raise exception 'forbidden' using errcode='42501';end if;
 if not exists(select 1 from private.me_client_onboarding where tenant_id=s and status='provisioned'
  and configuration->>'origin'='grit_setup' and not(configuration?'sales_released')) then
  return jsonb_build_object('eligible',false);
 end if;
 if not pg_try_advisory_xact_lock(hashtextextended('grit-sales-test:'||s::text,0)) then raise exception 'grit_test_busy';end if;
 select * into t from public.tenants where id=s for update;
 if not found or t.setup_status<>'pending_setup' or t.subscription_status<>'pending'
   or t.activation_paid_at is not null or t.setup_approved_at is not null or t.courtesy_type is not null
   or exists(select 1 from public.subscriptions where tenant_id=s)
   or exists(select 1 from public.fiscal_settings where tenant_id=s) then return jsonb_build_object('eligible',false);end if;
 select * into run from private.grit_sales_test where tenant_id=s for update;
 select jsonb_build_object(
  'orders',(select count(*) from public.orders where tenant_id=s),
  'payments',(select count(*) from public.payments_received where tenant_id=s),
  'registers',(select count(*) from public.cash_registers where tenant_id=s),
  'movements',(select count(*) from public.cash_movements where tenant_id=s)
 ) into counts;
 blocked:=exists(select 1 from public.customer_credit_entries where tenant_id=s)
  or exists(select 1 from private.me_manual_refunds where tenant_id=s)
  or exists(select 1 from private.me_art_deliveries where tenant_id=s)
  or exists(select 1 from private.me_art_consumptions where tenant_id=s and order_id is not null)
  or exists(select 1 from public.fiscal_documents where tenant_id=s and (status<>'pending' or environment<>'homologacao' or attempt_id is not null or result_code is not null))
  or exists(select 1 from public.fiscal_events where tenant_id=s and event<>'obligation_created');
 if a='start' and not coalesce(run.active,false) then
  if blocked or counts<> '{"orders":0,"payments":0,"registers":0,"movements":0}'::jsonb
   or exists(select 1 from private.me_cash_entries where tenant_id=s) then raise exception 'grit_test_requires_clean_operation';end if;
  insert into private.grit_sales_test(tenant_id,started_by,stock_before)
  values(s,actor,coalesce((select jsonb_object_agg(id::text,to_jsonb(stock_qty)) from public.products where tenant_id=s),'{}'::jsonb))
  on conflict(tenant_id) do update set active=true,started_at=now(),started_by=actor,stock_before=excluded.stock_before,completed_at=null
  returning * into run;
  insert into public.operation_audit(app,scope_id,actor_id,action) values('meu-espetinho',s,actor,'sales_test_started');
 elsif a not in ('status','start','reset') then raise exception 'invalid_action';end if;
 fingerprint:=md5(concat(s,':',run.started_at,':',counts,':',
  (select md5(coalesce(string_agg(o.id::text||':'||o.xmin::text,',' order by o.id),'')) from public.orders o where o.tenant_id=s),':',
  (select md5(coalesce(string_agg(r.id::text||':'||r.xmin::text,',' order by r.id),'')) from public.cash_registers r where r.tenant_id=s)));
 if a='reset' then
  if not coalesce(run.active,false) or blocked then raise exception 'grit_test_not_resettable';end if;
  if v->>'confirm' is distinct from 'ZERAR TESTES' or v->>'fingerprint' is distinct from fingerprint then raise exception 'grit_test_review_again';end if;
  insert into private.grit_sales_reset_context values(s,actor,txid_current());
  insert into private.me_cash_write_context values(s,actor,txid_current());
  delete from private.me_cash_movement_corrections where tenant_id=s;
  delete from private.me_cash_movement_overrides where tenant_id=s;
  delete from private.me_cash_entries where tenant_id=s;
  delete from private.me_cash_closing_reports where tenant_id=s;
  delete from private.me_cash_months where tenant_id=s;
  delete from private.me_cash_requests where tenant_id=s;
  delete from public.cash_movements where tenant_id=s;
  delete from public.cash_registers where tenant_id=s;
  delete from public.fiscal_events where tenant_id=s;
  delete from public.fiscal_documents where tenant_id=s;
  delete from private.me_account_archives where tenant_id=s;
  delete from private.me_account_closures where tenant_id=s;
  delete from private.me_account_partials where tenant_id=s;
  delete from private.me_closed_adjustments where tenant_id=s;
  delete from private.me_fee_adjustment_history where tenant_id=s;
  delete from private.me_item_correction_context where tenant_id=s;
  delete from private.me_mobile_item_requests where tenant_id=s;
  delete from private.me_art_requests where tenant_id=s and action='checkout';
  -- Reapply the exact pre-test stock (no oversell/clamping error) and remove only sale-linked movements.
  update public.products p set stock_qty=(run.stock_before->>p.id::text)::numeric
   where p.tenant_id=s and run.stock_before?p.id::text and not p.traceable
    and p.stock_qty is distinct from (run.stock_before->>p.id::text)::numeric;
  delete from public.inventory_movements where tenant_id=s and order_id is not null and movement_type='sale';
  delete from public.order_items where tenant_id=s;
  delete from public.payments_received where tenant_id=s;
  delete from public.orders where tenant_id=s;
  delete from private.me_cash_write_context where tenant_id=s;
  delete from private.grit_sales_reset_context where tenant_id=s;
  update private.grit_sales_test set active=false,completed_at=now(),stock_before='{}' where tenant_id=s;
  insert into public.operation_audit(app,scope_id,actor_id,action,details)
   values('meu-espetinho',s,actor,'sales_test_reset',counts);
  return jsonb_build_object('eligible',true,'active',false,'cleared',counts);
 end if;
 return jsonb_build_object('eligible',true,'active',coalesce(run.active,false),'blocked',blocked,'counts',counts,'fingerprint',fingerprint);
end $$;
revoke all on function private.grit_sales_test(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function private.grit_sales_test(text,uuid,jsonb) to authenticated;
create function public.grit_sales_test(a text,s uuid,v jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$select private.grit_sales_test(a,s,v)$$;
revoke all on function public.grit_sales_test(text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.grit_sales_test(text,uuid,jsonb) to authenticated;
