import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,product,order} from './fixtures/waiter.mjs';
const call=async(db,a,v={},s=tenant)=>(await db.query('select me_account($1,$2,$3) result',[a,s,v])).rows[0].result;
const payload={order_id:order,method:'cash',expected_total:11,received:20};
test('waiter closes once with a declared payment, stock movement and private pending-review receipt',async()=>{const db=await fixture({review:true});try{
 await change(db);await call(db,'close',payload);const receipt=await call(db,'receipt',{order_id:order});assert.equal(receipt.total,11);assert.equal(receipt.received,20);assert.equal(receipt.changeDue,9);assert.equal(receipt.reviewStatus,'pending');assert.equal(receipt.items[0].qty,1);
 const h=await call(db,'history');assert.equal(h.pending.length,1);assert.equal(h.metrics.total,11);assert.equal(h.rows[0].staff_id,waiter);
 await assert.rejects(db.query('select * from private.me_account_closures'));await assert.rejects(call(db,'review_list'));await assert.rejects(call(db,'review_summary'));
 await as(db,owner);assert.equal((await db.query('select status from orders where id=$1',[order])).rows[0].status,'closed');assert.equal((await db.query('select amount from payments_received')).rows[0].amount,'11.00');assert.equal(Number((await db.query('select quantity_delta from inventory_movements')).rows[0].quantity_delta),-1);
 await as(db,waiter);assert.equal((await db.query("select me_mobile('state',$1) d",[tenant])).rows[0].d.orders.length,0);
}finally{await db.close()}});
test('closure replay and approval do not duplicate the sale, payment or stock movement',async()=>{const db=await fixture({review:true});try{
 await change(db);await call(db,'close',payload);assert.equal((await call(db,'close',payload)).replayed,true);await assert.rejects(call(db,'close',{...payload,method:'pix',received:11}),/closure_conflict/);
 await as(db,cashier);await assert.rejects(call(db,'approve',{order_id:order}));await assert.rejects(call(db,'review_list'));await assert.rejects(call(db,'review_summary'));await assert.rejects(call(db,'receipt',{order_id:order},other));
 await as(db,owner);assert.equal((await call(db,'review_summary')).pendingCount,1);await call(db,'approve',{order_id:order});assert.equal((await call(db,'approve',{order_id:order})).replayed,true);const d=await call(db,'review_list');assert.equal(d.pending.length,0);assert.equal((await call(db,'review_summary')).pendingCount,0);assert.equal(d.metrics.approvedCount,1);assert.equal((await call(db,'receipt',{order_id:order})).reviewStatus,'approved');
 assert.equal((await db.query('select count(*) n from payments_received')).rows[0].n,1);assert.equal((await db.query('select count(*) n from inventory_movements')).rows[0].n,1);
 await as(db,waiter);await assert.rejects(call(db,'approve',{order_id:order}));await assert.rejects(call(db,'dispute',{order_id:order,note:'diferença'}));
}finally{await db.close()}});
test('management records discrepancies and confirms them without changing the recorded payment',async()=>{const db=await fixture({review:true});try{
 await change(db);await call(db,'close',payload);await as(db,owner);await assert.rejects(call(db,'dispute',{order_id:order,note:''}));await call(db,'dispute',{order_id:order,note:'Conferir comprovante PIX'});assert.equal((await call(db,'review_list')).pending[0].review_status,'disputed');
 await db.query('insert into tenant_users(tenant_id,user_id,role) values($1,$2,$3)',[tenant,stranger,'manager']);await as(db,stranger);await call(db,'approve',{order_id:order,note:'Valor localizado'});assert.equal((await call(db,'receipt',{order_id:order})).reviewStatus,'approved');await assert.rejects(call(db,'dispute',{order_id:order,note:'alterar'}),/already_reviewed/);
}finally{await db.close()}});
test('stale totals, underpayments, invalid methods and foreign scopes leave no partial settlement',async()=>{const db=await fixture({review:true});try{
 await change(db);for(const v of [{...payload,expected_total:10,received:10},{...payload,received:5},{...payload,method:'pix'},{...payload,method:'fiado'},{...payload,received:'NaN'}])await assert.rejects(call(db,'close',v));
 await assert.rejects(call(db,'close',payload,other));await as(db,owner);assert.equal((await db.query('select status from orders where id=$1',[order])).rows[0].status,'open');assert.equal((await db.query('select count(*) n from payments_received')).rows[0].n,0);
 await db.exec('reset role');assert.equal((await db.query('select count(*) n from private.me_account_closures')).rows[0].n,0);
 await db.exec('set role anon');await assert.rejects(call(db,'close',payload));
}finally{await db.close()}});
test('waiter only sees own closed accounts and can identify an open table with a customer',async()=>{const db=await fixture({review:true});try{
 const c=(await db.query("select me_mobile('customer_save',$1,$2) d",[tenant,{name:'Cliente',phone:'85999998888'}])).rows[0].d.customer.id;await call(db,'attach_customer',{order_id:order,customer_id:c});await assert.rejects(call(db,'attach_customer',{order_id:order,customer_id:id(999)}));await change(db);await call(db,'close',payload);assert.equal((await call(db,'receipt',{order_id:order})).customerPhone,'85999998888');
 await as(db,owner);const o=id(888);await db.query("select me_mobile('open',$1,$2)",[tenant,{id:o,kind:'free',label:'Outra'}]);await change(db,1,product,tenant,o);await call(db,'close',{...payload,order_id:o});
 await as(db,waiter);assert.equal((await call(db,'history')).metrics.count,1);await assert.rejects(call(db,'receipt',{order_id:o}));await assert.rejects(call(db,'attach_customer',{order_id:order,customer_id:c}));
 await as(db,owner);assert.equal((await call(db,'review_list',{staff_id:waiter})).metrics.count,1);
}finally{await db.close()}});
test('discounted totals keep the original subtotal and only the net amount is received',async()=>{const db=await fixture({review:true});try{
 await change(db);await as(db,owner);await db.query('update orders set discount=1,total=10 where id=$1',[order]);await as(db,waiter);await call(db,'close',{...payload,method:'pix',expected_total:10,received:10});const r=await call(db,'receipt',{order_id:order});assert.equal(r.discount,1);assert.equal(r.total,10);
 await as(db,owner);assert.equal((await db.query('select subtotal,total from orders')).rows[0].subtotal,'11.00');assert.equal((await db.query('select amount from payments_received')).rows[0].amount,'10.00');
}finally{await db.close()}});
