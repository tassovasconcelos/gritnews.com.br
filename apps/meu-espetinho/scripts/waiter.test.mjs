import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';

import {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,product,foreign,order} from './fixtures/waiter.mjs';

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
