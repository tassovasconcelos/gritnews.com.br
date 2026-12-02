import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import ts from 'typescript';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const owner=id(1),waiter=id(2),cashier=id(3),stranger=id(4),tenant=id(10),other=id(11),product=id(20),foreign=id(21),order=id(30);
async function fixture(){
 const db=new PGlite();
 const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
 await db.exec(`create role anon;create role authenticated;create schema auth;create schema private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create table auth.users(id uuid primary key);insert into auth.users values('${owner}'),('${waiter}'),('${cashier}'),('${stranger}');`);
 await db.exec(schema.slice(schema.indexOf('create table if not exists public.tenants'),schema.indexOf('create index if not exists tenants_owner')));
 await db.exec(`alter table orders add assigned_to uuid; create table customer_credit_accounts(tenant_id uuid);create table customer_credit_entries(tenant_id uuid);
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
 await db.exec(await readFile(new URL('../supabase/waiter-operations.sql',import.meta.url),'utf8'));
 await as(db,waiter);return db;
}
async function as(db,u){await db.exec(`reset role;select set_config('request.jwt.claim.sub','${u}',false);set role authenticated`)}
async function change(db,d=1,p=product,s=tenant,o=order){return(await db.query('select me_order_item($1,$2,$3,$4) result',[s,o,p,d])).rows[0].result}

test('waiter launches items with server prices and decrements without negative quantities',async()=>{const db=await fixture();try{
 assert.equal((await change(db)).items[0].unitPrice,11);assert.equal((await change(db)).items[0].qty,2);
 await change(db,-1);assert.equal((await change(db,-1)).items.length,0);assert.equal((await change(db,-1)).items.length,0);
 await change(db);assert.equal((await db.query('select total from orders')).rows[0].total,'11.00');
}finally{await db.close()}});
test('waiter cannot modify catalog, assign orders, close or delete orders directly',async()=>{const db=await fixture();try{
 for(const sql of [`update products set price=1 where id='${product}'`,`update orders set status='closed' where id='${order}'`,`delete from orders where id='${order}'`])assert.equal((await db.query(sql)).affectedRows,0);
 await assert.rejects(db.query(`insert into order_items(tenant_id,order_id,product_id,product_name,unit_price,quantity,total) values('${tenant}','${order}','${product}','Carne',1,1,1)`));
}finally{await db.close()}});
test('RPC rejects other tenants, foreign products, closed orders, disabled members and pending password changes',async()=>{const db=await fixture();try{
 await assert.rejects(change(db,1,foreign));await assert.rejects(change(db,2));await assert.rejects(change(db,1,foreign,other));
 await db.exec("select set_config('test.password_blocked','true',false)");await assert.rejects(change(db));await db.exec("select set_config('test.password_blocked','false',false)");
 await as(db,owner);await db.exec(`update orders set status='closed' where id='${order}'`);await as(db,waiter);await assert.rejects(change(db));
 await as(db,owner);await db.exec(`update tenant_users set active=false where user_id='${waiter}'`);await as(db,waiter);await assert.rejects(change(db));
}finally{await db.close()}});
test('cashier can settle while waiter cannot insert a closed order',async()=>{const db=await fixture();try{
 await assert.rejects(db.query(`insert into orders(tenant_id,label,status,opened_by,assigned_to) values('${tenant}','Mesa 2','closed','${waiter}','${waiter}')`));
 await as(db,cashier);assert.equal((await db.query(`update orders set status='closed' where id='${order}'`)).affectedRows,1);
}finally{await db.close()}});
test('role and URL modes only narrow the visible screens',async()=>{
 const source=await readFile(new URL('../src/operationAccess.ts',import.meta.url),'utf8');
 const js=ts.transpile(source,{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ES2020});
 const {operationAccess}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 for(const mode of [null,'sales','waiter','garbage']){const a=operationAccess('attendant',mode);assert.deepEqual(a.screens,['orders','sale']);assert.equal(a.canSettle,false)}
 assert.equal(operationAccess('manager','waiter').canSettle,false);assert.equal(operationAccess('cashier',null).canSettle,true);
 assert.equal(operationAccess('cashier',null).screens.includes('products'),false);assert.equal(operationAccess('owner',null).screens.includes('products'),true);
});
test('category creation prevents ambiguous names and renaming preserves product links',async()=>{const db=await fixture();try{
 await assert.rejects(db.query('select me_category($1,$2)',[tenant,'Espetos']));
 await as(db,owner);
 const created=(await db.query('select me_category($1,$2) result',[tenant,'Espetos'])).rows[0].result;
 await db.query('update products set category_id=$1 where id=$2',[created.id,product]);
 await assert.rejects(db.query('select me_category($1,$2)',[tenant,' ESPETOS ']));
 await db.query('select me_category($1,$2,$3)',[tenant,'Espetinhos',created.id]);
 assert.equal((await db.query('select category_id from products where id=$1',[product])).rows[0].category_id,created.id);
 await assert.rejects(db.query('select me_category($1,$2,$3)',[other,'Estranha',created.id]));
}finally{await db.close()}});
test('settlement guard also rejects waiter through an elevated legacy function',async()=>{const db=await fixture();try{
 await db.exec(`reset role;create function public.test_close(o uuid) returns void language sql security definer as $$update public.orders set status='closed' where id=o$$;grant execute on function test_close(uuid) to authenticated;`);
 await as(db,waiter);await assert.rejects(db.query('select test_close($1)',[order]));
 await as(db,cashier);await db.query('select test_close($1)',[order]);
 assert.equal((await db.query('select status from orders where id=$1',[order])).rows[0].status,'closed');
}finally{await db.close()}});
test('settlement rejects a stale amount after another item was added',async()=>{const db=await fixture();try{
 await change(db);await as(db,cashier);
 await assert.rejects(db.query(`update orders set status='closed',subtotal=1,total=1 where id='${order}'`));
 assert.equal((await db.query('select status,total from orders where id=$1',[order])).rows[0].status,'open');
}finally{await db.close()}});
