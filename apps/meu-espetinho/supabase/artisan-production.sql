-- Professional workshop: no sample recipes, prices or expiry dates are seeded.
alter table public.products add column if not exists measure_unit text not null default 'un' check(measure_unit in ('kg','l','un'));
alter table public.products add column if not exists product_family text not null default 'bar' check(product_family in ('bar','artisan','kit','complement'));
alter table public.products add column if not exists shop_visible boolean not null default false;
alter table public.products add column if not exists wholesale_price numeric(12,2) check(wholesale_price>=0);
alter table public.products add column if not exists traceable boolean not null default false;
alter table public.products add column if not exists expiry_required boolean not null default true;
alter table public.products add column if not exists barcode text;
alter table public.products add column if not exists delivery_service boolean not null default false;
alter table public.products drop constraint if exists products_item_kind_check;
alter table public.products add constraint products_item_kind_check check(item_kind in ('product','cover','service'));
alter table public.order_items drop constraint if exists order_items_item_kind_check;
alter table public.order_items add constraint order_items_item_kind_check check(item_kind in ('product','cover','service'));
alter table public.customers add column if not exists customer_kind text not null default 'consumer' check(customer_kind in ('consumer','reseller'));
alter table public.customers add column if not exists business_name text;
alter table public.customers add column if not exists document text;
alter table public.customers add column if not exists address text;
alter table public.customers add column if not exists resale_approved boolean not null default false;
alter table public.orders add column if not exists commercial_profile text not null default 'retail' check(commercial_profile in ('retail','reseller'));
alter table public.orders add column if not exists sales_channel text not null default 'bar' check(sales_channel in ('bar','artisan'));
create unique index me_art_delivery_product on public.products(tenant_id) where delivery_service;
create unique index me_art_barcode on public.products(tenant_id,barcode) where nullif(barcode,'') is not null;
create table private.me_art_context(tenant_id uuid primary key,actor_id uuid not null,transaction_id bigint not null);
create table private.me_art_requests(id uuid primary key,tenant_id uuid not null references public.tenants(id),actor_id uuid not null,action text not null,payload jsonb not null,result jsonb not null,created_at timestamptz not null default now());
create table private.me_art_materials(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),name text not null,base_unit text not null check(base_unit in ('kg','l','un')),expiry_required boolean not null default true,min_stock numeric(18,6) not null default 0 check(min_stock>=0),active boolean not null default true,created_at timestamptz not null default now(),unique(tenant_id,name));
create table private.me_art_material_lots(receipt_sequence bigint generated always as identity unique,id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),material_id uuid not null references private.me_art_materials(id),code text not null,quantity numeric(18,6) not null check(quantity>0),remaining numeric(18,6) not null check(remaining>=0),unit_cost numeric(18,6) not null check(unit_cost>=0),received_on date not null,expires_on date,supplier text,reference text,blocked boolean not null default false,created_by uuid not null,created_at timestamptz not null default now(),unique(tenant_id,material_id,code));
create index me_art_material_fefo on private.me_art_material_lots(tenant_id,material_id,expires_on,received_on) where remaining>0 and not blocked;
create table private.me_art_sheets(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),product_id uuid not null references public.products(id),revision integer not null default 1,yield_quantity numeric(12,3) not null check(yield_quantity>0),labor_cost numeric(12,2) not null default 0 check(labor_cost>=0),overhead_cost numeric(12,2) not null default 0 check(overhead_cost>=0),target_margin numeric(6,2) check(target_margin>=0 and target_margin<100),instructions text,updated_by uuid not null,updated_at timestamptz not null default now(),unique(tenant_id,product_id));
create table private.me_art_components(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),sheet_id uuid not null references private.me_art_sheets(id),material_id uuid references private.me_art_materials(id),product_id uuid references public.products(id),quantity numeric(18,6) not null check(quantity>0),check((material_id is not null)::integer+(product_id is not null)::integer=1));
create index me_art_components_sheet on private.me_art_components(tenant_id,sheet_id);
create table private.me_art_batches(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),product_id uuid not null references public.products(id),sheet_id uuid not null references private.me_art_sheets(id),recipe_revision integer not null,code text not null,produced_on date not null,expires_on date,recipe_scale numeric(12,3) not null check(recipe_scale>0),planned_quantity numeric(12,3) not null,actual_quantity numeric(12,3) not null check(actual_quantity>0),total_cost numeric(18,6) not null,unit_cost numeric(18,6) not null,recipe_snapshot jsonb not null,status text not null default 'released' check(status in ('released','voided')),produced_by uuid not null,created_at timestamptz not null default now(),unique(tenant_id,product_id,code));
create table private.me_art_product_lots(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),product_id uuid not null references public.products(id),batch_id uuid references private.me_art_batches(id),code text not null,quantity numeric(12,3) not null check(quantity>0),remaining numeric(12,3) not null check(remaining>=0),unit_cost numeric(18,6) not null check(unit_cost>=0),received_on date not null,expires_on date,source text not null check(source in ('production','purchase','opening')),supplier text,blocked boolean not null default false,created_by uuid not null,created_at timestamptz not null default now(),unique(tenant_id,product_id,code));
create index me_art_product_fefo on private.me_art_product_lots(tenant_id,product_id,expires_on,received_on) where remaining>0 and not blocked;
create table private.me_art_consumptions(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),kind text not null check(kind in ('material','product')),lot_id uuid not null,quantity numeric(18,6) not null check(quantity>0),unit_cost numeric(18,6) not null,batch_id uuid references private.me_art_batches(id),order_id uuid references public.orders(id),movement_id uuid,created_by uuid,created_at timestamptz not null default now(),reversed boolean not null default false);
create index me_art_consumptions_order on private.me_art_consumptions(tenant_id,order_id);
create index me_art_consumptions_batch on private.me_art_consumptions(tenant_id,batch_id);
create unique index me_art_consumption_sale on private.me_art_consumptions(movement_id,lot_id) where movement_id is not null;
create table private.me_art_settings(tenant_id uuid primary key references public.tenants(id),shop_published boolean not null default false,delivery_product_id uuid references public.products(id));
create table private.me_art_deliveries(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),order_id uuid not null unique references public.orders(id),customer_id uuid references public.customers(id),address text not null,fee numeric(12,2) not null check(fee>=0),status text not null default 'pending' check(status in ('pending','in_transit','delivered','cancelled')),note text,created_by uuid not null,created_at timestamptz not null default now(),updated_by uuid,updated_at timestamptz);
do $$declare t text;begin foreach t in array array['me_art_context','me_art_requests','me_art_materials','me_art_material_lots','me_art_sheets','me_art_components','me_art_batches','me_art_product_lots','me_art_consumptions','me_art_settings','me_art_deliveries'] loop execute format('alter table private.%I enable row level security',t);execute format('revoke all on private.%I from public,anon,authenticated',t);end loop;end $$;
create or replace function private.me_art_qty(q numeric,u text,base text) returns numeric language plpgsql immutable set search_path='' as $$begin
 if q is null or q::text in ('NaN','Infinity','-Infinity') or q<=0 or q>999999999 then raise exception 'artisan_invalid_quantity';end if;
 if round(case when u in ('g','ml') then q/1000 else q end,6)<=0 then raise exception 'artisan_invalid_quantity';end if;
 if u=base then return round(q,6);elsif (u='g' and base='kg') or (u='ml' and base='l') then return round(q/1000,6);end if;raise exception 'artisan_unit_mismatch';end $$;
revoke all on function private.me_art_qty(numeric,text,text) from public,anon,authenticated;
create or replace function private.me_art_available(s uuid,p uuid) returns numeric language sql stable security definer set search_path='' as $$select coalesce(sum(remaining),0) from private.me_art_product_lots where tenant_id=s and product_id=p and not blocked and remaining>0 and (expires_on is null or expires_on>=(now() at time zone 'America/Sao_Paulo')::date)$$;
revoke all on function private.me_art_available(uuid,uuid) from public,anon,authenticated;
create or replace function private.me_art_take(s uuid,kind_now text,target_id uuid,q numeric,b uuid,oid uuid default null,mov uuid default null,production_day date default null) returns numeric language plpgsql security definer set search_path='' as $$
declare remaining_now numeric:=q;lot record;used numeric;cost_now numeric:=0;today date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if q<=0 then raise exception 'artisan_invalid_quantity';end if;
 if kind_now='material' then
  for lot in select * from private.me_art_material_lots where tenant_id=s and material_id=target_id and remaining>0 and not blocked and (expires_on is null or expires_on>=today) and received_on<=coalesce(production_day,today) order by expires_on nulls last,received_on,id for update loop
   used:=least(remaining_now,lot.remaining);update private.me_art_material_lots set remaining=remaining-used where id=lot.id;
   insert into private.me_art_consumptions(tenant_id,kind,lot_id,quantity,unit_cost,batch_id,order_id,movement_id,created_by) values(s,'material',lot.id,used,lot.unit_cost,b,oid,mov,auth.uid());cost_now:=cost_now+used*lot.unit_cost;remaining_now:=remaining_now-used;exit when remaining_now=0;
  end loop;
 else
  for lot in select * from private.me_art_product_lots where tenant_id=s and product_id=target_id and remaining>0 and not blocked and (expires_on is null or expires_on>=today) and received_on<=coalesce(production_day,today) order by expires_on nulls last,received_on,id for update loop
   used:=least(remaining_now,lot.remaining);update private.me_art_product_lots set remaining=remaining-used where id=lot.id;
   insert into private.me_art_consumptions(tenant_id,kind,lot_id,quantity,unit_cost,batch_id,order_id,movement_id,created_by) values(s,'product',lot.id,used,lot.unit_cost,b,oid,mov,auth.uid());cost_now:=cost_now+used*lot.unit_cost;remaining_now:=remaining_now-used;exit when remaining_now=0;
  end loop;
 end if;
 if remaining_now>0 then raise exception 'artisan_insufficient_valid_lots';end if;return cost_now;
end $$;
revoke all on function private.me_art_take(uuid,text,uuid,numeric,uuid,uuid,uuid,date) from public,anon,authenticated;
create or replace function private.me_art_stock_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare allowed boolean;begin
 allowed:=exists(select 1 from private.me_art_context where tenant_id=new.tenant_id and actor_id=auth.uid() and transaction_id=txid_current());
 if tg_op='UPDATE' and old.traceable and not allowed then
  if new.stock_qty is distinct from old.stock_qty or not new.traceable or new.measure_unit<>old.measure_unit then raise exception 'artisan_controlled_stock';end if;new.cost:=old.cost;
 end if;
 if tg_op='INSERT' and new.traceable and not allowed then raise exception 'artisan_controlled_stock';end if;
 if tg_op='UPDATE' and not old.traceable and new.traceable and not allowed then raise exception 'artisan_controlled_stock';end if;
 return new;
end $$;
create trigger me_art_stock_guard before insert or update on public.products for each row execute function private.me_art_stock_guard();
revoke all on function private.me_art_stock_guard() from public,anon,authenticated;
create or replace function private.me_art_sale_allocate() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.products where tenant_id=new.tenant_id and id=new.product_id and traceable) then
  if not exists(select 1 from private.me_art_context where tenant_id=new.tenant_id and actor_id=auth.uid() and transaction_id=txid_current()) then raise exception 'artisan_controlled_stock';end if;
  if new.movement_type='sale' then
  if new.quantity_delta>=0 then raise exception 'artisan_invalid_quantity';end if;
  perform private.me_art_take(new.tenant_id,'product',new.product_id,-new.quantity_delta,null,new.order_id,new.id,null);
  update public.products set cost=round((select sum(remaining*unit_cost)/nullif(sum(remaining),0) from private.me_art_product_lots where tenant_id=new.tenant_id and product_id=new.product_id and not blocked and remaining>0 and (expires_on is null or expires_on>=(now() at time zone 'America/Sao_Paulo')::date)),2) where tenant_id=new.tenant_id and id=new.product_id;
  end if;
 end if;return new;
end $$;
revoke all on function private.me_art_sale_allocate() from public,anon,authenticated;
create trigger me_art_sale_allocate after insert on public.inventory_movements for each row execute function private.me_art_sale_allocate();
create or replace function private.me_art_recipe_cost(s uuid,sheet uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r private.me_art_sheets;c record;unit_now numeric;total_now numeric:=0;missing boolean:=false;rows_now jsonb:='[]';base_now numeric;
begin
 select * into r from private.me_art_sheets where tenant_id=s and id=sheet;if not found then raise exception 'artisan_recipe_required';end if;
 for c in select x.*,coalesce(m.name,p.name) name from private.me_art_components x left join private.me_art_materials m on m.id=x.material_id and m.tenant_id=s left join public.products p on p.id=x.product_id and p.tenant_id=s where x.tenant_id=s and x.sheet_id=r.id loop
  if c.material_id is not null then select sum(remaining*unit_cost)/nullif(sum(remaining),0) into unit_now from private.me_art_material_lots where tenant_id=s and material_id=c.material_id and not blocked and remaining>0 and (expires_on is null or expires_on>=(now() at time zone 'America/Sao_Paulo')::date);
  else select sum(remaining*unit_cost)/nullif(sum(remaining),0) into unit_now from private.me_art_product_lots where tenant_id=s and product_id=c.product_id and not blocked and remaining>0 and (expires_on is null or expires_on>=(now() at time zone 'America/Sao_Paulo')::date);end if;
  if unit_now is null then missing:=true;else total_now:=total_now+c.quantity*unit_now;end if;
  rows_now:=rows_now||jsonb_build_array(jsonb_build_object('name',c.name,'quantity',c.quantity,'unitCost',unit_now,'cost',c.quantity*unit_now));
 end loop;
 total_now:=total_now+r.labor_cost+r.overhead_cost;base_now:=total_now/r.yield_quantity;
 return jsonb_build_object('known',not missing,'total',case when not missing then total_now end,'unitCost',case when not missing then base_now end,'suggestedPrice',case when not missing and r.target_margin is not null then ceil(base_now/(1-r.target_margin/100)*100)/100 end,'components',rows_now);
end $$;
revoke all on function private.me_art_recipe_cost(uuid,uuid) from public,anon,authenticated;

create or replace function private.close_order_atomic_internal(p_tenant_id uuid,p_order_id uuid,p_user_id uuid,p_amount numeric,p_method text,p_customer_id uuid,p_waive_service boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.orders;q jsonb;item record;balance_now numeric;paid_now numeric;due_now numeric;context_created integer;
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
 perform pg_advisory_xact_lock(hashtextextended('me-art:'||p_tenant_id::text,0));
 insert into private.me_art_context values(p_tenant_id,auth.uid(),txid_current()) on conflict do nothing;get diagnostics context_created=row_count;
 for item in select product_id,sum(quantity)::numeric qty from public.order_items where tenant_id=p_tenant_id and order_id=p_order_id and product_id is not null and item_kind='product' group by product_id loop
  update public.products set stock_qty=greatest(coalesce(stock_qty,0)-item.qty,0) where tenant_id=p_tenant_id and id=item.product_id returning stock_qty into balance_now;
  if found then insert into public.inventory_movements(tenant_id,product_id,order_id,movement_type,quantity_delta,balance_after,created_by) values(p_tenant_id,item.product_id,p_order_id,'sale',-item.qty,balance_now,p_user_id);end if;
 end loop;
 if context_created>0 then delete from private.me_art_context where tenant_id=p_tenant_id;end if;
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

create or replace function private.me_product_available(s uuid,p uuid) returns boolean language sql stable security definer set search_path='' as $$
 select pr.active and (not pr.delivery_service or exists(select 1 from private.me_art_context where tenant_id=s and actor_id=auth.uid() and transaction_id=txid_current())) and (not pr.traceable or private.me_art_available(s,p)>0) and case when pr.happy_hour then t.happy_hour_enabled and coalesce((select active from public.categories where tenant_id=s and happy_hour_menu),true) else coalesce(c.active,true) and not coalesce(c.happy_hour_menu,false) end
 from public.products pr join public.tenants t on t.id=pr.tenant_id left join public.categories c on c.id=pr.category_id and c.tenant_id=s where pr.tenant_id=s and pr.id=p
$$;

create or replace function private.me_product_order_price(s uuid,o uuid,p uuid) returns numeric language sql stable security definer set search_path='' as $$
 select case when ord.commercial_profile='reseller' and pr.wholesale_price is not null then pr.wholesale_price when ord.price_table='friends' and pr.item_kind='product' and pr.friend_price is not null then pr.friend_price when pr.happy_hour then coalesce(pr.happy_hour_price,pr.price) else pr.price end from public.orders ord join public.products pr on pr.tenant_id=ord.tenant_id where ord.tenant_id=s and ord.id=o and pr.id=p
$$;
create or replace function private.me_art_order_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare controlled boolean;begin
 controlled:=exists(select 1 from private.me_art_context where tenant_id=new.tenant_id and actor_id=auth.uid() and transaction_id=txid_current());
 if tg_op='INSERT' then if (new.commercial_profile<>'retail' or new.sales_channel<>'bar') and not controlled then raise exception 'artisan_checkout_required';end if;
 elsif (new.commercial_profile,new.sales_channel) is distinct from (old.commercial_profile,old.sales_channel) then
  if not controlled or old.pricing_started_at is not null or old.status<>'open' then raise exception 'artisan_price_profile_locked';end if;
 end if;
 if new.commercial_profile='reseller' and (tg_op='INSERT' or new.customer_id is distinct from old.customer_id or new.commercial_profile is distinct from old.commercial_profile) then
  if not controlled or not exists(select 1 from public.customers where tenant_id=new.tenant_id and id=new.customer_id and customer_kind='reseller' and resale_approved) then raise exception 'artisan_reseller_not_approved';end if;
 end if;return new;
end $$;
create trigger me_art_order_guard before insert or update on public.orders for each row execute function private.me_art_order_guard();
revoke all on function private.me_art_order_guard() from public,anon,authenticated;
create or replace function private.me_art_customer_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then if new.resale_approved and coalesce(private.me_operation_role(new.tenant_id),'') not in ('owner','manager') then raise exception 'artisan_reseller_management_only';end if;
 elsif new.resale_approved is distinct from old.resale_approved and coalesce(private.me_operation_role(new.tenant_id),'') not in ('owner','manager') then raise exception 'artisan_reseller_management_only';end if;return new;
end $$;
create trigger me_art_customer_guard before insert or update on public.customers for each row execute function private.me_art_customer_guard();
revoke all on function private.me_art_customer_guard() from public,anon,authenticated;
create table private.me_art_history(id uuid primary key default gen_random_uuid(),tenant_id uuid not null references public.tenants(id),actor_id uuid not null,action text not null,entity_id uuid,details jsonb not null,created_at timestamptz not null default now());
alter table private.me_art_history enable row level security;revoke all on private.me_art_history from public,anon,authenticated;
create index me_art_history_scope on private.me_art_history(tenant_id,created_at desc);
