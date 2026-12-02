import test from 'node:test';import assert from 'node:assert/strict';
import {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,order,product} from './fixtures/waiter.mjs';
async function api(db,a,v={},s=tenant){return(await db.query('select public.me_account($1,$2,$3::jsonb) result',[a,s,JSON.stringify(v)])).rows[0].result}
async function setup(){const db=await fixture({partials:true});await as(db,owner);await db.query('select me_service_settings($1,10)',[tenant]);await db.exec(`update products set stock_qty=20 where id='${product}'`);await as(db,waiter);await change(db);await change(db);return db}
const partial=(n,amount,remaining,method='pix')=>({order_id:order,request_id:id(n),amount,method,expected_remaining:remaining});
test('partial payments reduce the balance, keep the table open and settle only the residual once',async()=>{const db=await setup();try{
 let q=await api(db,'quote',{order_id:order});assert.equal(q.total,24.2);assert.equal(q.remaining,24.2);
 await api(db,'partial',partial(70,10,24.2));await api(db,'partial',partial(70,10,24.2));
 q=await api(db,'quote',{order_id:order});assert.equal(q.paid,10);assert.equal(q.remaining,14.2);const mobile=(await db.query('select me_mobile($1,$2) result',['state',tenant])).rows[0].result;assert.equal(mobile.orders[0].paid,10);assert.equal(mobile.orders[0].remaining,14.2);
 await as(db,owner);assert.equal((await db.query(`select status from orders where id='${order}'`)).rows[0].status,'open');assert.equal((await db.query(`select stock_qty from products where id='${product}'`)).rows[0].stock_qty,'20');assert.equal((await db.query('select count(*) n from fiscal_documents')).rows[0].n,0);await as(db,waiter);
 await change(db,1);q=await api(db,'quote',{order_id:order});assert.equal(q.total,36.3);assert.equal(q.remaining,26.3);
 await api(db,'partial',partial(71,6.3,26.3,'cash'));q=await api(db,'quote',{order_id:order});assert.equal(q.paid,16.3);assert.equal(q.remaining,20);
 await assert.rejects(api(db,'close',{order_id:order,expected_total:36.3,received:36.3,method:'pix'}),/refresh_required/);
 const close={order_id:order,expected_total:20,received:25,method:'cash'};await api(db,'close',close);await api(db,'close',close);
 const receipt=await api(db,'receipt',{order_id:order});assert.equal(receipt.total,36.3);assert.equal(receipt.remaining,0);assert.equal(receipt.partialPayments.length,2);assert.equal(receipt.received,25);assert.equal(receipt.changeDue,5);assert.equal(receipt.finalPayment,20);
 await as(db,owner);const summary=await api(db,'review_summary');assert.equal(summary.pendingAmount,20);assert.equal((await db.query('select sum(amount) amount,count(*) n from payments_received')).rows[0].amount,'36.30');assert.equal((await db.query('select count(*) n from payments_received')).rows[0].n,3);assert.equal((await db.query('select count(*) n from inventory_movements')).rows[0].n,1);assert.equal((await db.query('select count(*) n from fiscal_documents')).rows[0].n,1);
 }finally{await db.close()}});
test('invalid, conflicting, stale, foreign and over-balance partials do not record money',async()=>{const db=await setup();try{
 for(const amount of [0,-1,24.2,25,1.111])await assert.rejects(api(db,'partial',partial(72,amount,24.2)),/invalid_partial|less_than/);
 await assert.rejects(api(db,'partial',partial(72,5,22)),/refresh_required/);await assert.rejects(api(db,'partial',partial(72,5,24.2),other),/forbidden/);
 await api(db,'partial',partial(72,5,24.2));await as(db,owner);await assert.rejects(db.query('select close_order_atomic($1,$2,$3,24.2,$4)',[tenant,order,owner,'pix']),/partial_requires_account_close/);await as(db,waiter);await assert.rejects(api(db,'partial',partial(72,6,19.2)),/partial_conflict/);
 await as(db,owner);assert.equal((await db.query('select count(*) n from payments_received')).rows[0].n,1);
 }finally{await db.close()}});
test('each partial remains reviewable while open; approval does not duplicate payment and waiter cannot approve',async()=>{const db=await setup();try{
 await api(db,'partial',partial(73,5,24.2));await assert.rejects(api(db,'partial_approve',{id:id(73)}),/forbidden/);
 assert.equal((await api(db,'partial_list')).rows.length,1);await as(db,cashier);assert.equal((await api(db,'partial_list')).rows.length,1);await assert.rejects(api(db,'partial_approve',{id:id(73)}),/forbidden/);
 await as(db,owner);await api(db,'partial_dispute',{id:id(73),note:'Conferir PIX'});await api(db,'partial_approve',{id:id(73)});await api(db,'partial_approve',{id:id(73)});assert.equal((await api(db,'partial_list',{pending_only:true})).rows.length,0);assert.equal((await db.query('select sum(amount) amount from payments_received')).rows[0].amount,'5.00');
 await as(db,stranger);await assert.rejects(api(db,'partial_list'),/forbidden/);
 }finally{await db.close()}});
test('concurrent partials serialize on the table and cannot consume the same residual twice',async()=>{const db=await setup();try{
 const results=await Promise.allSettled([api(db,'partial',partial(74,15,24.2)),api(db,'partial',partial(75,15,24.2))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);const q=await api(db,'quote',{order_id:order});assert.equal(q.remaining,9.2);
 }finally{await db.close()}});
