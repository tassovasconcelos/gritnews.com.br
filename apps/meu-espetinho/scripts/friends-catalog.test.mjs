import {readFile} from 'node:fs/promises';
import test from 'node:test';import assert from 'node:assert/strict';
import {fixture,as,change,id,owner,waiter,cashier,tenant,other,order,product} from './fixtures/waiter.mjs';
const extra=async(db,a,v={},s=tenant)=>(await db.query('select me_extra($1,$2,$3::jsonb) d',[a,s,JSON.stringify(v)])).rows[0].d;
const correction=(v={})=>({order_id:order,product_id:product,request_id:id(150),revision:0,quantity:2,unit_price:9,note:'Sem sal',reason:'Correção solicitada',...v});
test('Friends is management-only, locks at first launch and preserves old item price',async()=>{const db=await fixture({friends:true});try{await as(db,waiter);await assert.rejects(extra(db,'friends_save',{product_id:product,price:9}),/forbidden/);await as(db,owner);await extra(db,'friends_save',{product_id:product,price:9});await extra(db,'price_table',{order_id:order,table:'friends'});await as(db,waiter);await change(db);await as(db,owner);assert.equal((await db.query('select unit_price from order_items')).rows[0].unit_price,'9.00');await as(db,owner);await extra(db,'friends_save',{product_id:product,price:8});await change(db);assert.equal((await db.query('select unit_price from order_items')).rows[0].unit_price,'9.00');await assert.rejects(extra(db,'price_table',{order_id:order,table:'standard'}),/price_table_locked/);const state=(await db.query('select me_mobile($1,$2) d',['state',tenant])).rows[0].d;assert.equal(state.orders[0].priceTable,'friends');assert.equal(state.orders[0].items[0].revision,1);assert.equal(state.products[0].friendPrice,8);}finally{await db.close()}});
test('Clone is an inactive same-category draft, zero stock, retry safe and isolated',async()=>{const db=await fixture({friends:true});try{await as(db,owner);await db.query('update products set stock_qty=20,friend_price=9 where id=$1',[product]);const v={product_id:product,request_id:id(151)};const c=await extra(db,'product_clone',v);assert.deepEqual(await extra(db,'product_clone',v),c);const p=(await db.query('select * from products where id=$1',[c.id])).rows[0];assert.equal(p.stock_qty,'0');assert.equal(p.active,false);assert.equal(p.name,'Carne (cópia)');assert.equal(p.friend_price,'9.00');assert.equal((await db.query('select count(*) n from inventory_movements')).rows[0].n,0);await assert.rejects(extra(db,'product_clone',v,other),/forbidden/);await as(db,waiter);await assert.rejects(extra(db,'product_clone',{product_id:product,request_id:id(152)}),/forbidden/);}finally{await db.close()}});
test('Corrections require management, reason, revision and audit; cannot alter closed fiscal sale',async()=>{const db=await fixture({friends:true});try{await as(db,waiter);await change(db);await assert.rejects(extra(db,'item_correct',correction()),/forbidden/);await assert.rejects(change(db,-1),/item_correction_required/);await as(db,owner);const v=correction();const res=await extra(db,'item_correct',v);assert.deepEqual(await extra(db,'item_correct',v),res);assert.equal((await db.query('select total from orders where id=$1',[order])).rows[0].total,'18.00');assert.equal((await extra(db,'item_history',{order_id:order})).rows.length,1);await assert.rejects(extra(db,'item_correct',correction({request_id:id(153)})),/item_changed_refresh_required/);await assert.rejects(db.query('update order_items set unit_price=1'),/item_identity_locked/);await db.query('select close_order_atomic($1,$2,$3,18,$4)',[tenant,order,owner,'pix']);await assert.rejects(extra(db,'item_correct',correction({request_id:id(154),revision:1})),/order_not_open/);assert.equal((await db.query('select count(*) n from fiscal_documents')).rows[0].n,1);}finally{await db.close()}});
test('Partial receipts prevent corrections below received; audit and all state roll back on error',async()=>{const db=await fixture({friends:true});try{await as(db,owner);await change(db);await db.query('select me_account($1,$2,$3::jsonb)',['partial',tenant,JSON.stringify({order_id:order,request_id:id(160),amount:5,method:'pix',expected_remaining:11})]);await assert.rejects(extra(db,'item_correct',correction({quantity:0})),/correction_below_received/);assert.equal((await db.query('select quantity from order_items')).rows[0].quantity,'1.000');assert.equal((await extra(db,'item_history',{order_id:order})).rows.length,0);}finally{await db.close()}});
test('Happy Hour blocking, cover waiver and empty-after-removal table lock remain enforced',async()=>{const db=await fixture({friends:true});try{await as(db,owner);await extra(db,'friends_save',{product_id:product,price:8});await extra(db,'price_table',{order_id:order,table:'friends'});await extra(db,'happy_assign',{product_id:product,price:7,enabled:true});await assert.rejects(change(db),/product_unavailable/);await extra(db,'happy_toggle',{enabled:true});await change(db);await extra(db,'item_correct',correction({quantity:0}));await assert.rejects(extra(db,'price_table',{order_id:order,table:'standard'}),/price_table_locked/);await extra(db,'settings_save',{cover_price:15,cover_enabled:true});const cover=(await db.query("select id from products where item_kind='cover'")).rows[0].id;await change(db,1,cover);await extra(db,'open_adjust',{order_id:order,remove_cover:true,reason:'Dispensa pela gestão'});await assert.rejects(change(db,1,cover),/cover_waived_for_order/);}finally{await db.close()}});
test('Existing consumed accounts are locked during migration without repricing; managers can correct, cashiers cannot',async()=>{const db=await fixture({archive:true});try{await as(db,owner);await change(db);await db.exec('reset role');const{readFile}=await import('node:fs/promises');await db.exec(await readFile(new URL('../supabase/friends-catalog-corrections.sql',import.meta.url),'utf8'));await as(db,owner);await extra(db,'friends_save',{product_id:product,price:7});await assert.rejects(extra(db,'price_table',{order_id:order,table:'friends'}),/price_table_locked/);assert.equal((await db.query('select unit_price from order_items')).rows[0].unit_price,'11.00');await as(db,cashier);await assert.rejects(extra(db,'item_correct',correction()),/forbidden/);await db.exec('reset role');await db.query("update tenant_users set role='manager' where user_id=$1",[cashier]);await as(db,cashier);await extra(db,'item_correct',correction());assert.equal((await extra(db,'item_history',{order_id:order})).rows.length,1);const receipt=(await db.query('select me_account($1,$2,$3::jsonb) d',['receipt',tenant,JSON.stringify({order_id:order})])).rows[0].d;assert.equal(receipt.items[0].note,'Sem sal');assert.equal(receipt.priceTable,'standard');}finally{await db.close()}});
test('Daily menu: category and product toggles block only new launches, Happy Hour is an exclusive discounted category',async()=>{const db=await fixture({friends:true});try{await as(db,owner);const category=(await db.query("select me_category($1,'Espetos') d",[tenant])).rows[0].d.id;await db.query('update products set category_id=$1 where id=$2',[category,product]);await extra(db,'category_toggle',{category_id:category,active:false});await assert.rejects(change(db),/product_unavailable/);await extra(db,'category_toggle',{category_id:category,active:true});await change(db);await extra(db,'product_toggle',{product_id:product,active:false});await assert.rejects(change(db),/product_unavailable/);assert.equal((await db.query('select quantity from order_items')).rows[0].quantity,'1.000');await extra(db,'product_toggle',{product_id:product,active:true});await assert.rejects(extra(db,'happy_assign',{product_id:product,price:12,enabled:true}),/promo_must_discount/);await extra(db,'happy_assign',{product_id:product,price:8,enabled:true});await extra(db,'happy_toggle',{enabled:true});const state=(await db.query('select me_mobile($1,$2) d',['state',tenant])).rows[0].d;assert.equal(state.products[0].category,'Happy Hour');assert.equal(state.products[0].price,8);const c=(await extra(db,'menu_categories')).rows.find(c=>c.happyHour);assert.equal(c.products,1);await extra(db,'category_toggle',{category_id:c.id,active:false});await assert.rejects(change(db),/product_unavailable/);await as(db,waiter);await assert.rejects(extra(db,'category_toggle',{category_id:c.id,active:true}),/forbidden/);}finally{await db.close()}});
test('Atomic product editor saves promotion and base catalog together, rejects invalid drafts, repeats safely',async()=>{const db=await fixture({friends:true});try{await as(db,owner);const v={request_id:id(170),name:'Refrigerante',category:'Bebidas',price:10,cost:4,stock:12,happy_hour:true,promo_price:8,active:true};const saved=await extra(db,'product_save',v);assert.deepEqual(await extra(db,'product_save',v),saved);let p=(await db.query('select * from products where id=$1',[saved.id])).rows[0];assert.equal(p.price,'10.00');assert.equal(p.happy_hour_price,'8.00');await assert.rejects(extra(db,'product_save',{...v,request_id:id(171),product_id:saved.id,price:7}),/promo_must_discount/);p=(await db.query('select * from products where id=$1',[saved.id])).rows[0];assert.equal(p.price,'10.00');await db.query('update products set stock_qty=11 where id=$1',[saved.id]);await extra(db,'product_save',{...v,product_id:saved.id,original_stock:12,request_id:id(174)});assert.equal((await db.query('select stock_qty from products where id=$1',[saved.id])).rows[0].stock_qty,'11');await assert.rejects(extra(db,'product_save',{...v,product_id:saved.id,original_stock:12,stock:14,request_id:id(175)}),/stock_changed_refresh_required/);const clone=await extra(db,'product_clone',{product_id:saved.id,request_id:id(172)});p=(await db.query('select * from products where id=$1',[clone.id])).rows[0];assert.equal(p.category_id,(await db.query('select category_id from products where id=$1',[saved.id])).rows[0].category_id);assert.equal(p.stock_qty,'0');assert.equal(p.active,false);assert.equal(p.happy_hour_price,'8.00');await as(db,waiter);await assert.rejects(extra(db,'product_save',{...v,request_id:id(173)}),/forbidden/);}finally{await db.close()}});

test('Moving an open table preserves the order, items and receipts and rejects collisions and stale moves', async () => {
 const db = await fixture({artisan:true});
 const move = async (destination, expected = 'Mesa 1', scope = tenant) =>
  (await db.query('select me_move_open_table($1,$2,$3,$4) label', [scope, order, expected, destination])).rows[0].label;
 const open = (number, key) => db.query("select me_mobile('open',$1,$2::jsonb)", [
  tenant, JSON.stringify({id:id(key),kind:'table',label:number}),
 ]);
 try {
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261211225600_meu_espetinho_move_open_table.sql', import.meta.url), 'utf8'));
  await as(db,owner);
  await change(db);
  await db.query("select me_account('partial',$1,$2::jsonb)", [
   tenant, JSON.stringify({order_id:order,request_id:id(180),amount:5,method:'pix',expected_remaining:11}),
  ]);
  await open('2',181);
  await as(db,waiter);
  await assert.rejects(move('2'), /table_already_open/);
  assert.equal(await move('3'), 'Mesa 3');
  assert.equal(await move('3'), 'Mesa 3');
  await assert.rejects(move('4'), /order_table_changed/);
  await assert.rejects(open('3',182), /table_already_open/);
  await open('1',182);

  const state = (await db.query("select me_mobile('state',$1) data", [tenant])).rows[0].data;
  const moved = state.orders.find(row => row.id === order);
  assert.equal(moved.label, 'Mesa 3');
  assert.equal(Number(moved.items[0].qty), 1);
  assert.equal(Number(moved.paid), 5);
  await db.query("select me_mobile('request_close',$1,$2::jsonb)", [tenant, JSON.stringify({order_id:order})]);
  await assert.rejects(move('4','Mesa 3'), /closing_requested/);
  await assert.rejects(move('4','Mesa 3',other), /forbidden/);
  await db.exec('reset role');
  const history = await db.query("select metadata from audit_logs where action='order_table_changed'");
  assert.deepEqual(history.rows, [{metadata:{from:'Mesa 1',to:'Mesa 3'}}]);
 } finally {
  await db.close();
 }
});

test('Management can rename and cancel an unpaid account while preserving its items and releasing the table', async () => {
 const db = await fixture({artisan:true});
 const accountChange = (id, expected, name, reason, scope = tenant) =>
  db.query('select me_change_open_account($1,$2,$3,$4,$5) result', [scope,id,expected,name,reason]);
 const open = (kind, label, key) => db.query("select me_mobile('open',$1,$2::jsonb)", [
  tenant, JSON.stringify({id:id(key),kind,label}),
 ]);

 try {
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../supabase/migrations/20261211225600_meu_espetinho_move_open_table.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../supabase/migrations/20261211231756_meu_espetinho_open_account_changes.sql', import.meta.url), 'utf8'));
  await as(db,waiter);
  await change(db);
  await assert.rejects(accountChange(order,'Mesa 1',null,'Abertura incorreta'),/forbidden/);
  await as(db,owner);
  await assert.rejects(accountChange(order,'Mesa 1',null,'Abertura incorreta',other),/forbidden/);
  await open('free','Balcão',200);
  await assert.rejects(accountChange(id(200),'Nome antigo','Balcão 2',null),/order_label_changed/);
  assert.equal((await accountChange(id(200),'Comanda Balcão','Balcão 2',null)).rows[0].result,'Balcão 2');
  await assert.rejects(accountChange(order,'Mesa 1',null,'x'),/adjustment_reason_required/);
  await db.query("select me_account('partial',$1,$2::jsonb)", [
   tenant, JSON.stringify({order_id:order,request_id:id(201),amount:5,method:'pix',expected_remaining:11}),
  ]);
  await assert.rejects(accountChange(order,'Mesa 1',null,'Abertura incorreta'),/account_has_payments/);
  await open('table','9',202);
  await db.query('select me_order_item($1,$2,$3,1)',[tenant,id(202),product]);
  assert.equal((await accountChange(id(202),'Mesa 9',null,'Abertura incorreta')).rows[0].result,'cancelled');
  await accountChange(id(202),'Mesa 9',null,'Abertura incorreta');
  await open('table','9',203);
  await assert.rejects(db.query('select me_order_item($1,$2,$3,1)',[tenant,id(202),product]),/order_not_open/);
  const state = (await db.query("select me_mobile('state',$1) data",[tenant])).rows[0].data;
  assert.ok(!state.orders.some(row=>row.id===id(202)));
  assert.ok(state.orders.some(row=>row.id===id(203)));
  await db.exec('reset role');
  assert.equal((await db.query('select count(*) n from order_items where order_id=$1',[id(202)])).rows[0].n,1);
  assert.equal((await db.query("select count(*) n from audit_logs where action='order_cancelled' and entity_id=$1",[id(202)])).rows[0].n,1);
 } finally {
  await db.close();
 }
});
