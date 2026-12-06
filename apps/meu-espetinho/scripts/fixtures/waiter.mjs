import {readFile} from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const owner=id(1),waiter=id(2),cashier=id(3),stranger=id(4),tenant=id(10),other=id(11),product=id(20),foreign=id(21),order=id(30);
async function fixture({mobile=false,review=false,service=false,partials=false,extras=false,management=false,archive=false,friends=false,cash=false,cashReport=false,cashEdit=false,artisan=false}={}){
 cashEdit=cashEdit||artisan;cashReport=cashReport||cashEdit;cash=cash||cashReport;friends=friends||cash;archive=archive||friends;management=management||archive;extras=extras||management;partials=partials||extras;service=service||partials;review=review||service;mobile=mobile||review;
 const db=new PGlite();
 const schema=await readFile(new URL('../../supabase/schema.sql',import.meta.url),'utf8');
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${waiter}'),('${cashier}'),('${stranger}');`);
 await db.exec(schema.slice(schema.indexOf('create table if not exists public.tenants'),schema.indexOf('create index if not exists tenants_owner')));
 await db.exec(`alter table orders add assigned_to uuid;alter table orders add settlement_status text default 'paid';alter table products add stock_qty numeric default 0;
create table customer_credit_accounts(tenant_id uuid,customer_id uuid,enabled boolean);
create table customer_credit_entries(tenant_id uuid,customer_id uuid,entry_type text,amount numeric);
create table inventory_movements(id uuid default gen_random_uuid(),tenant_id uuid,product_id uuid,order_id uuid,movement_type text,quantity_delta numeric,balance_after numeric,created_at timestamptz default now());
create table order_activity_logs(id uuid default gen_random_uuid(),tenant_id uuid,order_id uuid,user_id uuid,action text,details jsonb,created_at timestamptz default now());
 create function private.ops_account_requires_change() returns boolean language sql stable as $$select coalesce(current_setting('test.password_blocked',true),'false')='true'$$;
 create function private.ops_support(text,uuid) returns boolean language sql stable as $$select false$$;
 create function private.user_has_tenant_access(s uuid) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.tenants where id=s and owner_user_id=auth.uid()) or exists(select 1 from public.tenant_users where tenant_id=s and user_id=auth.uid() and active)$$;
 insert into tenants(id,owner_user_id,name,slug) values('${tenant}','${owner}','Teste','teste'),('${other}','${stranger}','Outra','outra');
 insert into tenant_users(tenant_id,user_id,role) values('${tenant}','${waiter}','attendant'),('${tenant}','${cashier}','cashier');
 insert into products(id,tenant_id,name,price) values('${product}','${tenant}','Carne',11),('${foreign}','${other}','Outro',50);
 insert into orders(id,tenant_id,label,opened_by,assigned_to) values('${order}','${tenant}','Mesa 1','${waiter}','${waiter}');
 grant usage on schema public,private,auth to authenticated;
 grant all on all tables in schema public to authenticated;
 alter table orders enable row level security;alter table order_items enable row level security;alter table products enable row level security;
 create policy tenant on orders to authenticated using(private.user_has_tenant_access(tenant_id)) with check(private.user_has_tenant_access(tenant_id));
 create policy tenant on order_items to authenticated using(private.user_has_tenant_access(tenant_id)) with check(private.user_has_tenant_access(tenant_id));
 create policy tenant on products to authenticated using(private.user_has_tenant_access(tenant_id)) with check(private.user_has_tenant_access(tenant_id));`);
 await db.exec(await readFile(new URL('../../supabase/waiter-operations.sql',import.meta.url),'utf8'));
 if(mobile){
  await db.exec(`insert into profiles(id,full_name) values('${owner}','Proprietário teste'),('${waiter}','Garçom teste');
  do $$declare t text;begin foreach t in array array['categories','customers','payments_received','cash_registers','cash_movements','customer_credit_accounts','customer_credit_entries','inventory_movements','order_activity_logs'] loop
   execute format('alter table public.%I enable row level security',t);execute format('create policy tenant on public.%I to authenticated using(private.user_has_tenant_access(tenant_id)) with check(private.user_has_tenant_access(tenant_id))',t);
  end loop;end $$;`);
  await db.exec(await readFile(new URL('../../supabase/mobile-experiences.sql',import.meta.url),'utf8'));
 }
 if(review){await db.exec('alter table inventory_movements add column created_by uuid;');await db.exec(await readFile(new URL('../../supabase/account-review.sql',import.meta.url),'utf8'));}
 if(service){
  await db.exec('create table fiscal_documents(id uuid primary key default gen_random_uuid(),tenant_id uuid,order_id uuid,snapshot jsonb);create table fiscal_events(tenant_id uuid,document_id uuid,actor_id uuid,event text);grant select on fiscal_documents,fiscal_events to authenticated;');
  await db.exec(await readFile(new URL('../../supabase/service-charge.sql',import.meta.url),'utf8'));
  await db.exec('create trigger fiscal_order_guard before insert or update on orders for each row execute function private.guard_fiscal_order();create trigger fiscal_sale_capture after insert or update on orders for each row execute function private.capture_fiscal_sale();');
 }
 if(partials)await db.exec(await readFile(new URL('../../supabase/partial-payments.sql',import.meta.url),'utf8'));
 if(extras)await db.exec(await readFile(new URL('../../supabase/operation-extras.sql',import.meta.url),'utf8'));
 if(management){await db.exec('alter table customer_credit_entries add column order_id uuid;alter table customer_credit_entries add column description text;alter table customer_credit_entries add column created_by uuid;alter table customer_credit_entries add column payment_method text;');await db.exec(await readFile(new URL('../../supabase/management-adjustments.sql',import.meta.url),'utf8'));}
 if(archive)await db.exec(await readFile(new URL('../../supabase/account-archive.sql',import.meta.url),'utf8'));
 if(friends)await db.exec(await readFile(new URL('../../supabase/friends-catalog-corrections.sql',import.meta.url),'utf8'));
 if(cash){await db.exec('alter table customer_credit_entries add column id uuid default gen_random_uuid();alter table customer_credit_entries add column created_at timestamptz default now();');await db.exec(await readFile(new URL('../../supabase/daily-cash.sql',import.meta.url),'utf8'));}
 if(cashReport)await db.exec(await readFile(new URL('../../supabase/cash-closing-report.sql',import.meta.url),'utf8'));
 if(cashEdit)await db.exec(await readFile(new URL('../../supabase/cash-management-edit.sql',import.meta.url),'utf8'));
 if(artisan){await db.exec('alter table customer_credit_accounts add column credit_limit numeric');for(const file of ['artisan-production.sql','artisan-planning.sql','artisan-api.sql','artisan-performance.sql','artisan-pos.sql','artisan-import-review.sql','operation-features.sql'])await db.exec(await readFile(new URL('../../supabase/'+file,import.meta.url),'utf8'));}
 await as(db,waiter);return db;
}
async function as(db,u){await db.exec(`reset role;select set_config('request.jwt.claim.sub','${u}',false);set role authenticated`)}
async function change(db,d=1,p=product,s=tenant,o=order){return(await db.query('select me_order_item($1,$2,$3,$4) result',[s,o,p,d])).rows[0].result}


export {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,product,foreign,order};
