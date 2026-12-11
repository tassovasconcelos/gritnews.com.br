import {test} from 'node:test';import assert from 'node:assert/strict';
import {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,product,order} from './fixtures/waiter.mjs';
import {readFile} from 'node:fs/promises';import ts from 'typescript';
const call=async(db,a,v={},s=tenant)=>(await db.query('select me_account($1,$2,$3) d',[a,s,v])).rows[0].d;
async function configured(){const db=await fixture({service:true});await as(db,owner);await db.query('select me_service_settings($1,10)',[tenant]);await as(db,waiter);return db;}
test('service settings are tenant-scoped, validated and available only to management',async()=>{const db=await configured();try{
 for(const u of [waiter,cashier]){await as(db,u);await assert.rejects(db.query('select me_service_settings($1,0)',[tenant]));await assert.rejects(db.query('select me_service_settings($1)',[tenant]));}
 await as(db,owner);for(const value of [-1,31,10.123])await assert.rejects(db.query('select me_service_settings($1,$2)',[tenant,value]));await assert.rejects(db.query('select me_service_settings($1,10)',[other]));
 assert.equal((await db.query('select me_service_settings($1) d',[tenant])).rows[0].d.percent,10);
}finally{await db.close()}});
test('service is included in server quote, received amount, receipt, sale and idempotent review',async()=>{const db=await configured();try{
 await change(db);await change(db);const q=await call(db,'quote',{order_id:order});assert.equal(q.subtotal,22);assert.equal(q.serviceFee,2.2);assert.equal(q.total,24.2);assert.equal(q.canWaiveService,false);
 await assert.rejects(call(db,'close',{order_id:order,method:'pix',expected_total:22,received:22}),/order_total_changed/);
 const payload={order_id:order,method:'cash',expected_total:24.2,received:30};await call(db,'close',payload);assert.equal((await call(db,'close',payload)).replayed,true);
 const receipt=await call(db,'receipt',{order_id:order});assert.equal(receipt.serviceFee,2.2);assert.equal(receipt.total,24.2);assert.equal(receipt.changeDue,5.8);
 await as(db,owner);const fiscal=(await db.query('select snapshot from fiscal_documents')).rows[0].snapshot;assert.equal(fiscal.service_fee,2.2);assert.equal(fiscal.total,24.2);await as(db,waiter);
 await as(db,owner);await call(db,'approve',{order_id:order});await call(db,'approve',{order_id:order});assert.equal(Number((await db.query('select amount from payments_received')).rows[0].amount),24.2);assert.equal((await db.query('select count(*) n from payments_received')).rows[0].n,1);assert.equal((await db.query('select count(*) n from inventory_movements')).rows[0].n,1);
}finally{await db.close()}});
test('waiter and cashier cannot waive service, while manager or owner can waive it at closing',async()=>{const db=await configured();try{
 await change(db);for(const u of [waiter,cashier]){await as(db,u);await assert.rejects(call(db,'quote',{order_id:order,waive_service:true}),/service_waiver_forbidden/);await assert.rejects(call(db,'close',{order_id:order,method:'pix',expected_total:11,received:11,waive_service:true}),/service_waiver_forbidden/);}
 await as(db,owner);await db.query('insert into tenant_users(tenant_id,user_id,role) values($1,$2,$3)',[tenant,stranger,'manager']);await as(db,stranger);
 const q=await call(db,'quote',{order_id:order,waive_service:true});assert.equal(q.total,11);assert.equal(q.serviceFee,0);await call(db,'close',{order_id:order,method:'pix',expected_total:11,received:11,waive_service:true});
 const r=await call(db,'receipt',{order_id:order});assert.equal(r.servicePercent,10);assert.equal(r.serviceWaived,true);assert.equal(r.serviceFee,0);
 await as(db,owner);assert.equal((await db.query('select service_waived_by from orders')).rows[0].service_waived_by,stranger);
}finally{await db.close()}});
test('legacy settlement cannot bypass the configured fee and cashier cannot edit it after closing',async()=>{const db=await configured();try{
 await change(db);await as(db,cashier);await assert.rejects(db.query('select close_order_atomic($1,$2,$3,11,$4,null)',[tenant,order,cashier,'pix']),/order_total_changed/);
 await db.query('select close_order_atomic($1,$2,$3,12.1,$4,null)',[tenant,order,cashier,'pix']);await assert.rejects(db.query('update orders set service_fee=0 where id=$1',[order]),/service_waiver_forbidden|closed_sale_locked/);
}finally{await db.close()}});
test('cent rounding and pre-existing discounts use the net consumption and retain the original subtotal',async()=>{const db=await configured();try{
 await as(db,owner);await db.query('update products set price=11.11 where id=$1',[product]);await as(db,waiter);await change(db);await change(db);await change(db);await as(db,owner);await db.query('update orders set discount=1,total=32.33 where id=$1',[order]);
 const q=await call(db,'quote',{order_id:order});assert.equal(q.subtotal,33.33);assert.equal(q.serviceFee,3.23);assert.equal(q.total,35.56);
 await call(db,'close',{order_id:order,method:'pix',expected_total:35.56,received:35.56});assert.equal(Number((await db.query('select subtotal from orders')).rows[0].subtotal),33.33);
}finally{await db.close()}});
test('changing the configured percentage rejects an old quote and never changes a receipt already closed',async()=>{const db=await configured();try{
 await change(db);await as(db,owner);await db.query('select me_service_settings($1,15)',[tenant]);await as(db,waiter);await assert.rejects(call(db,'close',{order_id:order,method:'pix',expected_total:12.1,received:12.1}),/order_total_changed/);
 await call(db,'close',{order_id:order,method:'pix',expected_total:12.65,received:12.65});await as(db,owner);await db.query('select me_service_settings($1,20)',[tenant]);const r=await call(db,'receipt',{order_id:order});assert.equal(r.servicePercent,15);assert.equal(r.total,12.65);
}finally{await db.close()}});
test('several tables, accounts and customers stay open together with independent item quantities and quotes',async()=>{const db=await configured();try{
 const c=(await db.query("select me_mobile('customer_save',$1,$2) d",[tenant,{name:'Cliente Teste',phone:''}])).rows[0].d.customer.id;
 for(const [n,kind,label] of [[701,'table','02'],[702,'free','Balcão'],[703,'free','Cliente Teste']]){await db.query("select me_mobile('open',$1,$2)",[tenant,{id:id(n),kind,label,customer_id:n===703?c:null}]);await change(db,1,product,tenant,id(n));}
 await change(db,1,product,tenant,id(702));const d=(await db.query("select me_mobile('state',$1) d",[tenant])).rows[0].d;assert.equal(d.orders.length,4);assert.equal(d.orders.find(o=>o.id===id(701)).items[0].qty,1);assert.equal(d.orders.find(o=>o.id===id(702)).items[0].qty,2);assert.equal((await call(db,'quote',{order_id:id(702)})).total,24.2);
}finally{await db.close()}});
test('receipt text, printable HTML and image lines show only a charged service fee',async()=>{
 const source=await readFile(new URL('../../../packages/operations/src/receipt.ts',import.meta.url),'utf8');
 const js=ts.transpile(source,{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ES2020});const api=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 const data={label:'Mesa 1',date:'2026-12-02T12:00:00Z',items:[{name:'Carne',quantity:2,unitPrice:11}],total:24.2,payment:'PIX',servicePercent:10,serviceFee:2.2};
 const lines=api.receiptLines(data,api.defaultPreferences).join('\n');assert.match(lines,/Consumo:.*22,00/);assert.match(lines,/Serviço \(10%\):.*2,20/);assert.match(lines,/TOTAL:.*24,20/);
 for (const fields of [{serviceWaived:true,serviceFee:0},{serviceWaived:true,serviceFee:2.2},{serviceFee:0},{servicePercent:0,serviceFee:0}]) {
   const html=api.renderReceipt({...data,...fields,total:22},api.defaultPreferences);
   assert.doesNotMatch(html,/Serviço \(|dispensado pela gestão/);
   assert.match(html,/TOTAL:.*22,00/);
 }
 assert.match(api.renderReceipt(data,api.defaultPreferences),/Serviço \(10%\):.*2,20/);
});
