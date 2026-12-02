import {test} from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {spawn} from 'node:child_process';import {createServer} from 'node:net';import ts from 'typescript';
import {fixture,as,change,id,owner,waiter,cashier,stranger,tenant,other,product,foreign,order} from './fixtures/waiter.mjs';
import {mobileManifest} from '../mobileManifest.mjs';
const call=async(db,a,v={},scope=tenant)=>(await db.query('select me_mobile($1,$2,$3) result',[a,scope,v])).rows[0].result;
test('waiter gets only open operational data and cannot read raw financial/catalog tables',async()=>{const db=await fixture({mobile:true});try{
 const d=await call(db,'state');assert.equal(d.role,'attendant');assert.equal(d.products.length,1);assert.equal(d.orders.length,1);
 assert.deepEqual(Object.keys(d.products[0]).sort(),['category','id','imageUrl','name','price']);assert.equal(JSON.stringify(d).includes(foreign),false);
 for(const table of ['products','orders','order_items','customers','payments_received','cash_registers','customer_credit_entries'])assert.equal((await db.query(`select * from ${table}`)).rows.length,0);
 await assert.rejects(call(db,'overview'));await assert.rejects(call(db,'state',{},other));
 await db.exec("select set_config('test.password_blocked','true',false)");await assert.rejects(call(db,'context'));
}finally{await db.close()}});
test('waiter registers customers, opens named tables without duplicates and cannot bind foreign customers',async()=>{const db=await fixture({mobile:true});try{
 const a=await call(db,'customer_save',{name:'Cliente Teste',phone:'(85) 99999-8888'});
 const b=await call(db,'customer_save',{name:'Outro nome',phone:'85999998888'});assert.equal(a.customer.id,b.customer.id);assert.equal(b.customer.name,'Cliente Teste');
 const payload={id:id(100),kind:'table',label:'04',customer_id:a.customer.id};assert.equal((await call(db,'open',payload)).id,payload.id);assert.equal((await call(db,'open',payload)).id,payload.id);
 await assert.rejects(call(db,'open',{...payload,id:id(101)}),/table_already_open/);
 await assert.rejects(call(db,'open',{id:id(102),kind:'free',label:'12',customer_id:id(999)}));
 const d=await call(db,'state');assert.equal(d.orders.find(o=>o.id===payload.id).customerName,'Cliente Teste');
 await assert.rejects(call(db,'customer_save',{name:'A',phone:''}));await assert.rejects(call(db,'customer_save',{name:'Nome',phone:'123'}));
}finally{await db.close()}});
test('closing request never settles, locks items, is repeatable and can only be resumed by cashier/management',async()=>{const db=await fixture({mobile:true});try{
 await assert.rejects(call(db,'request_close',{order_id:order}),/empty_order/);await change(db);
 await call(db,'request_close',{order_id:order});const first=(await call(db,'state')).orders[0].closeRequestedAt;
 await call(db,'request_close',{order_id:order});assert.equal((await call(db,'state')).orders[0].closeRequestedAt,first);
 await assert.rejects(change(db),/closing_requested/);await assert.rejects(call(db,'resume',{order_id:order}));
 await as(db,owner);assert.equal((await db.query('select status from orders where id=$1',[order])).rows[0].status,'open');assert.equal((await db.query('select * from payments_received')).rows.length,0);assert.equal((await db.query('select * from inventory_movements')).rows.length,0);
 await as(db,cashier);await call(db,'resume',{order_id:order});await as(db,waiter);assert.equal((await change(db)).items[0].qty,2);
}finally{await db.close()}});
test('retrying an uncertain mobile item request does not add the product twice',async()=>{const db=await fixture({mobile:true});try{
 const payload={request_id:id(500),order_id:order,product_id:product,delta:1};await call(db,'item',payload);assert.equal((await call(db,'item',payload)).replayed,true);
 assert.equal((await call(db,'state')).orders[0].items[0].qty,1);
 await assert.rejects(call(db,'item',{...payload,delta:-1}),/item_request_conflict/);
 await assert.rejects(db.query('select * from private.me_mobile_item_requests'));
}finally{await db.close()}});
test('manager periods use São Paulo dates, complete totals, visits, open tables, stock and financial data',async()=>{const db=await fixture({mobile:true});try{
 await as(db,owner);const c=(await call(db,'customer_save',{name:'Visitante',phone:''})).customer.id;
 for(const [n,time] of [[200,'2026-12-02T03:00:00Z'],[201,'2026-12-03T02:59:59Z'],[202,'2026-12-03T03:00:00Z']]){
  await call(db,'open',{id:id(n),kind:'free',label:String(n),customer_id:c});await change(db,1,product,tenant,id(n));
  await db.query("update orders set opened_at=$2,closed_at=$2,status='closed' where id=$1",[id(n),time]);
 }
 await db.query('update products set cost=4,stock_qty=15 where id=$1',[product]);
 await db.query("insert into payments_received(tenant_id,order_id,method,amount,created_at) values($1,$2,'pix',11,'2026-12-02T12:00:00Z')",[tenant,id(200)]);
 await db.query("insert into customer_credit_entries(tenant_id,customer_id,entry_type,amount) values($1,$2,'charge',100),($1,$2,'payment',20),($1,$3,'payment',10)",[tenant,c,id(999)]);
 const d=await call(db,'overview',{from:'2026-12-02',to:'2026-12-02'});assert.equal(d.metrics.sales,2);assert.equal(d.metrics.revenue,22);assert.equal(d.sales.length,2);assert.equal(d.visitors.length,1);assert.equal(d.visitors[0].visits,2);assert.equal(d.openOrders.length,1);assert.equal(d.products[0].stock,15);assert.equal(d.products[0].cost,4);assert.equal(d.payments[0].amount,11);
 assert.equal(d.receivables,80);
 await assert.rejects(call(db,'overview',{from:'2026-12-03',to:'2026-12-02'}));await assert.rejects(call(db,'overview',{from:'2025-01-01',to:'2026-12-02'}));
 await as(db,cashier);await assert.rejects(call(db,'overview'));
}finally{await db.close()}});
test('closed accounts disappear from waiter state and guests cannot execute mobile RPC',async()=>{const db=await fixture({mobile:true});try{
 await change(db);await as(db,owner);await db.query("update orders set status='closed',closed_at=now() where id=$1",[order]);await as(db,waiter);assert.equal((await call(db,'state')).orders.length,0);await assert.rejects(call(db,'request_close',{order_id:order}));
 await db.exec('reset role;set role anon');await assert.rejects(call(db,'context'));
}finally{await db.close()}});
test('PWA manifests keep the company and correct app without support credentials',()=>{
 for(const mode of ['waiter','manager']){const m=mobileManifest(mode,tenant);const u=new URL(m.start_url,'https://example.invalid');assert.equal(u.searchParams.get('operation_scope'),tenant);assert.equal(u.searchParams.get('mode'),mode);assert.equal(m.display,'standalone');assert.equal(m.scope,'/');assert.equal(JSON.stringify(m).includes('support_tenant'),false);}
 assert.throws(()=>mobileManifest('admin',tenant));assert.throws(()=>mobileManifest('manager','invalid'));
});
test('the deployed server entry serves the scoped PWA manifest over HTTP',async t=>{
 const probe=createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const child=spawn(process.execPath,['server.js'],{cwd:new URL('..',import.meta.url),env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','pipe']});t.after(()=>child.kill());
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('server_timeout')),8000);child.stdout.once('data',()=>{clearTimeout(timer);resolve()});child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('exit',code=>{clearTimeout(timer);reject(new Error('server_exit_'+code))})});
 const response=await fetch(`http://127.0.0.1:${port}/manifest-mobile.webmanifest?mode=manager&operation_scope=${tenant}`);assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/manifest\+json/);const m=await response.json();assert.equal(new URL(m.start_url,'https://example.invalid').searchParams.get('operation_scope'),tenant);
 assert.equal((await fetch(`http://127.0.0.1:${port}/manifest-mobile.webmanifest?mode=admin`)).status,400);
});
test('role routing never lets the waiter select management or the full web experience',async()=>{
 const receipt=await readFile(new URL('../../../packages/operations/src/receipt.ts',import.meta.url),'utf8');
 const deadline=(await readFile(new URL('../../../packages/operations/src/request.ts',import.meta.url),'utf8')).replace("import {defaultPreferences,type ReceiptPreferences} from './receipt';",'');
 const source=(await readFile(new URL('../src/mobileApi.ts',import.meta.url),'utf8')).replace("import {withOperationDeadline} from '@gritnews/operations';",'');
 const js=ts.transpile(receipt+'\n'+deadline+'\n'+source,{module:ts.ModuleKind.ES2020,target:ts.ScriptTarget.ES2020});
 const api=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
 for(const mode of [null,'web','manager','waiter'])for(const small of [true,false])assert.equal(api.mobileExperience('attendant',mode,small),'waiter');
 assert.equal(api.mobileExperience('manager',null,true),'manager');assert.equal(api.mobileExperience('owner',null,false),'web');assert.equal(api.mobileExperience('manager','web',true),'web');assert.equal(api.mobileExperience('cashier','manager',true),'web');
 assert.equal(api.localBusinessDay(new Date('2026-12-03T02:59:00Z')),'2026-12-02');assert.equal(api.periodStart(7,'2026-12-02'),'2026-11-26');
 const calls=[];await api.mobileCall({rpc:async(...args)=>{calls.push(args);return {data:{role:'attendant'},error:null}}},'context',tenant);assert.equal(calls[0][0],'me_mobile');
});
