-- Apply as a single migration. Private implementation needs elevated table access
-- to serialize item changes; every entry validates the authenticated tenant/role.
create or replace function private.me_operation_role(s uuid) returns text
language sql stable security definer set search_path='' as $$
 select case when auth.uid() is null or private.ops_account_requires_change() then null
 when private.ops_support('meu-espetinho',s) then 'owner'
 when not private.user_has_tenant_access(s) then null
 when exists(select 1 from public.tenants where id=s and owner_user_id=auth.uid()) then 'owner'
 else (select role from public.tenant_users where tenant_id=s and user_id=auth.uid() and active) end
$$;
revoke all on function private.me_operation_role(uuid) from public,anon;
grant execute on function private.me_operation_role(uuid) to authenticated;

create or replace function private.me_order_item(s uuid,o uuid,p uuid,d integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_role text; v_order public.orders; v_product public.products;
 v_item public.order_items; v_qty numeric; v_total numeric;
begin
 v_role:=private.me_operation_role(s);
 if v_role is null then raise exception 'forbidden'; end if;
 if d is null or d not in (-1,1) then raise exception 'invalid_delta'; end if;
 select * into v_order from public.orders where tenant_id=s and id=o for update;
 if not found or v_order.status<>'open' then raise exception 'order_not_open'; end if;
 select * into v_product from public.products where tenant_id=s and id=p;
 if not found then raise exception 'product_not_found'; end if;
 select * into v_item from public.order_items where tenant_id=s and order_id=o and product_id=p;
 if d>0 and not v_product.active then raise exception 'product_unavailable'; end if;
 v_qty:=greatest(0,coalesce(v_item.quantity,0)+d);
 if v_qty=0 then delete from public.order_items where tenant_id=s and order_id=o and product_id=p;
 elsif v_item.id is null then
  insert into public.order_items(tenant_id,order_id,product_id,product_name,unit_price,quantity,total,created_by)
   values(s,o,p,v_product.name,v_product.price,v_qty,v_qty*v_product.price,auth.uid());
 else update public.order_items set quantity=v_qty,total=v_qty*unit_price where id=v_item.id and tenant_id=s;
 end if;
 select coalesce(sum(total),0) into v_total from public.order_items where tenant_id=s and order_id=o;
 update public.orders set subtotal=v_total,total=greatest(0,v_total-discount) where tenant_id=s and id=o;
 return jsonb_build_object('ok',true,'items',coalesce((select jsonb_agg(jsonb_build_object(
  'productId',product_id,'name',product_name,'qty',quantity,'unitPrice',unit_price,'createdAt',created_at) order by created_at,id)
  from public.order_items where tenant_id=s and order_id=o),'[]'::jsonb));
end $$;

create or replace function private.me_category(s uuid,n text,c uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_name text:=btrim(n); v_id uuid;
begin
 if coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'forbidden'; end if;
 if v_name is null or length(v_name)=0 or length(v_name)>80 then raise exception 'invalid_category_name'; end if;
 perform 1 from public.tenants where id=s for update;
 if exists(select 1 from public.categories where tenant_id=s and lower(btrim(name))=lower(v_name) and (c is null or id<>c)) then raise exception 'category_already_exists'; end if;
 if c is null then insert into public.categories(tenant_id,name) values(s,v_name) returning id into v_id;
 else update public.categories set name=v_name where id=c and tenant_id=s returning id into v_id;
  if v_id is null then raise exception 'category_not_found'; end if;
 end if;
 return jsonb_build_object('ok',true,'id',v_id);
end $$;
revoke all on function private.me_category(uuid,text,uuid) from public,anon;
grant execute on function private.me_category(uuid,text,uuid) to authenticated;
create or replace function public.me_category(s uuid,n text,c uuid default null) returns jsonb
language sql security invoker set search_path='' as $$select private.me_category(s,n,c)$$;
revoke all on function public.me_category(uuid,text,uuid) from public,anon;
grant execute on function public.me_category(uuid,text,uuid) to authenticated;
revoke all on function private.me_order_item(uuid,uuid,uuid,integer) from public,anon;
grant execute on function private.me_order_item(uuid,uuid,uuid,integer) to authenticated;
create or replace function public.me_order_item(s uuid,o uuid,p uuid,d integer) returns jsonb
language sql security invoker set search_path='' as $$select private.me_order_item(s,o,p,d)$$;
revoke all on function public.me_order_item(uuid,uuid,uuid,integer) from public,anon;
grant execute on function public.me_order_item(uuid,uuid,uuid,integer) to authenticated;

create or replace function private.me_order_settlement_guard() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_subtotal numeric;
begin
 if new.status='closed' and (tg_op='INSERT' or old.status is distinct from new.status) then
  if coalesce(private.me_operation_role(new.tenant_id),'') not in ('owner','manager','cashier') then raise exception 'settlement_forbidden'; end if;
  select coalesce(sum(total),0) into v_subtotal from public.order_items where tenant_id=new.tenant_id and order_id=new.id;
  if new.subtotal<>v_subtotal or new.total<>greatest(0,v_subtotal-new.discount) then raise exception 'order_total_changed_refresh_required'; end if;
 end if;
 if tg_op='INSERT' and private.me_operation_role(new.tenant_id)='attendant' then
  if new.status<>'open' or new.opened_by is distinct from auth.uid() or new.assigned_to is distinct from auth.uid()
   or new.subtotal<>0 or new.total<>0 or new.discount<>0 or new.closed_at is not null or new.closed_by is not null then raise exception 'invalid_waiter_order'; end if;
  if new.customer_id is not null and not exists(select 1 from public.customers where id=new.customer_id and tenant_id=new.tenant_id) then raise exception 'invalid_customer'; end if;
 end if;
 return new;
end $$;
revoke all on function private.me_order_settlement_guard() from public,anon;
drop trigger if exists me_order_settlement_guard on public.orders;
create trigger me_order_settlement_guard before insert or update on public.orders for each row execute function private.me_order_settlement_guard();

-- Restrictive policies compose with existing tenant and password gates.
do $$declare t text; op text; allowed text; begin
 foreach t in array array['products','categories','orders','order_items','payments_received','cash_registers','cash_movements','customer_credit_accounts','customer_credit_entries'] loop
  allowed:=case when t in ('products','categories') then '(''owner'',''manager'')'
   when t in ('customer_credit_accounts','customer_credit_entries') then '(''owner'')'
   else '(''owner'',''manager'',''cashier'')' end;
  foreach op in array array['INSERT','UPDATE','DELETE'] loop
   if t='orders' and op='INSERT' then continue; end if;
   execute format('drop policy if exists %I on public.%I','me_role_'||lower(op),t);
   execute format('create policy %I on public.%I as restrictive for %s to authenticated %s %s',
    'me_role_'||lower(op),t,op,
    case when op in ('UPDATE','DELETE') then 'using (private.me_operation_role(tenant_id) in '||allowed||')' else '' end,
    case when op in ('UPDATE','INSERT') then 'with check (private.me_operation_role(tenant_id) in '||allowed||')' else '' end);
  end loop;
 end loop;
end $$;
