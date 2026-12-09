import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fixture,as,id,owner,tenant,order,stranger} from './fixtures/waiter.mjs';

const admin=id(51), next=id(60), stock=id(61), sale=id(62), till=id(63), bakery=id(64);
const source=path=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
const sql=async(db,q,args=[])=>(await db.query(q,args)).rows;
const one=async(db,q,args=[])=>(await sql(db,q,args))[0];
const rpc=async(db,fn,a,s,v={})=>(await one(db,`select public.${fn}($1,$2,$3::jsonb) d`,[a,s,JSON.stringify(v)])).d;
const setup={app:'meu-espetinho',name:'Empresa fictícia de teste',slug:'ficticia-implantacao',email:'owner@example.test',phone:'(85) 0000-0000',address:'Rua Teste',taxId:'',logoUrl:'https://example.test/logo.png',profile:'bar',enabled:['bar','cash','reports']};
async function setupFixture(){
 const db=await fixture({artisan:true});
 try{
  await db.exec(`reset role;
  alter table auth.users add email text,add email_confirmed_at timestamptz;
  update auth.users set email='owner@example.test',email_confirmed_at=now() where id='${owner}';
  insert into auth.users values('${admin}','admin@example.test',now());
  create schema storage;
  create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  grant usage on schema storage to authenticated;
  grant insert on storage.objects to authenticated;
  create role service_role bypassrls;
  grant usage on schema auth,private,public to service_role;
  alter table auth.users add raw_app_meta_data jsonb default '{}';
  create table operation_password_requirements(user_id uuid primary key,app text,scope_id uuid,reset_id uuid,required boolean,temporary_hash text,issued_at timestamptz,expires_at timestamptz,created_by uuid);
  create table srp_members(user_id uuid);
  create table admin_users(user_id uuid,active boolean,role text);insert into admin_users values('${admin}',true,'superadmin');
  create function private.ops_super() returns boolean language sql stable security definer as $$select auth.uid()='${admin}'::uuid$$;
  create or replace function private.ops_support(a text,s uuid) returns boolean language sql stable as $$select auth.uid()='${admin}'::uuid$$;
  alter table tenants add setup_status text default 'approved',add activation_paid_at timestamptz,add setup_requested_at timestamptz,add setup_approved_at timestamptz,add courtesy_type text;
  alter table fiscal_documents add status text default 'pending',add environment text default 'homologacao',add attempt_id uuid,add result_code text;
  create table fiscal_settings(tenant_id uuid primary key);
  create table operation_preferences(app text,scope_id uuid,preferences jsonb,primary key(app,scope_id));
  create table operation_audit(app text,scope_id uuid,actor_id uuid,action text,details jsonb);
  create table srp_organizations(id uuid primary key,name text,environment text,logo text,phone text,owner_user_id uuid);
  create function private.srp_admin_console(a text,s uuid,v jsonb) returns jsonb language plpgsql security definer as $$begin
   if a='create' then insert into public.srp_organizations values((v->>'request_id')::uuid,v->>'name','homologation',null,null,null);
   else update public.srp_organizations set logo=v->>'logo_url',phone=v->>'phone' where id=s;end if;return '{}'::jsonb;end$$;
  `);
  await db.exec(await source('client-onboarding-custody.sql'));
  await db.exec(await source('migrations/20261207130000_grit_client_setup.sql'));
  await db.exec(await source('migrations/20261207131000_grit_test_sales_reset.sql'));
  await db.exec(await source('migrations/20261209152224_grit_resume_onboarding_and_logo.sql'));
  await db.exec(await source('migrations/20261209154135_grit_supervised_owner_access.sql'));
  await db.exec('create trigger fiscal_items_guard before insert or update or delete on order_items for each row execute function private.guard_fiscal_items()');
  return db;
 }catch(err){await db.close();throw err}
}

test('Central provisions only a confirmed owner and resets only sandbox sales and cash, restoring stock exactly',async()=>{
 const db=await setupFixture();
 try{
  await as(db,stranger);
  await assert.rejects(rpc(db,'grit_client_setup','save',next,setup),/forbidden/);
  await assert.rejects(rpc(db,'grit_sales_test','status',next),/forbidden/);
  await as(db,admin);
  await assert.rejects(rpc(db,'grit_client_setup','save',next,{...setup,enabled:['invalid']}),/invalid_modules/);
  assert.equal((await rpc(db,'grit_client_setup','save',next,{...setup,email:'unverified@example.test'})).id,next);
  await assert.rejects(rpc(db,'grit_client_setup','provision',next,{confirmed_email:'unverified@example.test'}),/owner_not_confirmed/);
  assert.equal((await rpc(db,'grit_client_setup','list',null)).length,1);
  assert.equal((await rpc(db,'grit_client_setup','save',next,setup)).id,next);
  assert.equal((await rpc(db,'grit_client_setup','provision',next,{confirmed_email:setup.email})).customer_id,next);
  assert.equal((await rpc(db,'grit_client_setup','provision',next,{confirmed_email:setup.email})).customer_id,next);
  assert.equal((await rpc(db,'grit_sales_test','status',tenant)).eligible,false);
  assert.equal((await rpc(db,'grit_client_setup','create_srp',bakery,{...setup,app:'sr-padeiro',slug:'ficticia-padaria'})).customer_id,bakery);
  assert.equal((await rpc(db,'grit_client_setup','create_srp',bakery,{...setup,app:'sr-padeiro',slug:'ficticia-padaria'})).customer_id,bakery);
  await db.exec('reset role');
  assert.equal((await one(db,'select owner_user_id,setup_status from tenants where id=$1',[next])).owner_user_id,owner);
  assert.equal((await one(db,'select preferences from operation_preferences where scope_id=$1',[next])).preferences.logoUrl,setup.logoUrl);
  assert.deepEqual((await one(db,'select enabled from private.me_operation_features where tenant_id=$1',[next])).enabled,['bar','cash','reports']);
  await db.query('insert into products(id,tenant_id,name,price,stock_qty) values($1,$2,$3,11,1)',[stock,next,'Espeto teste']);
  const open=()=>db.query('insert into orders(id,tenant_id,label,opened_by,assigned_to) values($1,$2,$3,$4,$4)',[sale,next,'Mesa teste',admin]);
  await assert.rejects(open(),/grit_start_test_first/);
  await as(db,admin);
  const started=await rpc(db,'grit_sales_test','start',next);
  assert.equal(started.active,true);
  await db.exec('reset role');
  await assert.rejects(db.query('update products set stock_qty=5 where id=$1',[stock]),/grit_finish_test_before_stock_changes/);
  await assert.rejects(db.query("update tenants set setup_status='approved' where id=$1",[next]),/grit_finish_test_first/);
  await open();
  await db.query('select me_order_item($1,$2,$3,1)',[next,sale,stock]);
  await db.query('select me_order_item($1,$2,$3,1)',[next,sale,stock]);
  const state=await rpc(db,'grit_sales_test','status',next);
  await db.query('select close_order_atomic($1,$2,$3,22,$4)',[next,sale,admin,'cash']);
  await db.query("select me_cash('open',$1,$2::jsonb)",[next,JSON.stringify({request_id:till,opening:10})]);
  await assert.rejects(rpc(db,'grit_sales_test','reset',next,{confirm:'ZERAR TESTES',fingerprint:state.fingerprint}),/grit_test_review_again/);
  const preview=await rpc(db,'grit_sales_test','status',next);
  assert.equal(preview.counts.orders,1);
  assert.equal(preview.counts.payments,1);
  assert.equal(preview.counts.registers,1);
  await assert.rejects(rpc(db,'grit_sales_test','reset',next,{confirm:'NÃO',fingerprint:preview.fingerprint}),/grit_test_review_again/);
  assert.equal((await rpc(db,'grit_sales_test','reset',next,{confirm:'ZERAR TESTES',fingerprint:preview.fingerprint})).active,false);
  assert.equal((await one(db,'select stock_qty from products where id=$1',[stock])).stock_qty,'1');
  assert.equal((await one(db,'select count(*)::int n from orders where tenant_id=$1',[next])).n,0);
  assert.equal((await one(db,'select count(*)::int n from orders where id=$1',[order])).n,1);
  await db.query("update tenants set setup_status='approved' where id=$1",[next]);
  await db.query("update tenants set setup_status='pending_setup' where id=$1",[next]);
  assert.equal((await rpc(db,'grit_sales_test','start',next)).eligible,false);
 }finally{await db.close()}
});


test('Legacy drafts resume explicitly, preserve import custody and accept only a matching uploaded draft logo',async()=>{
 const db=await setupFixture();
 const held=id(70), newId=id(71), legacy='ficticia-legado', reserved=id(73);
 const hybrid={...setup,name:'Cliente fictício legado',slug:legacy,email:'',profile:'hybrid',enabled:['production','shop','bar','cash','customers','reports'],logoUrl:''};
 const path=`meu-espetinho/${held}/${id(72)}.png`, logo=`https://example.test/storage/v1/object/public/operation-logos/${path}`;
 const custody=[{label:'Arquivo fictício de importação'}];
 const placeFile=(name=path)=>db.query("insert into storage.objects values ('operation-logos',$1)",[name]);
 try{
  await db.query('insert into private.me_client_onboarding(id,name,slug,configuration,import_custody,created_by) values($1,$2,$3,$4,$5,$6)',
   [held,hybrid.name,legacy,JSON.stringify({business_profile:'artisan',modules:['production','shop']}),JSON.stringify(custody),admin]);
  await db.query('insert into private.me_client_onboarding(id,name,slug,configuration,created_by) values($1,$2,$3,$4,$5)',
   [reserved,'Outro rascunho fictício','ficticia-reservada',JSON.stringify({origin:'independent_flow'}),admin]);
  await as(db,admin);
  const rows=await rpc(db,'grit_client_setup','list',null);
  assert.equal(rows.length,1);
  assert.equal(rows[0].id,held);
  assert.equal(rows[0].configuration.profile,'artisan');
  assert.deepEqual(rows[0].configuration.enabled,['production','shop']);
  assert.equal(Object.hasOwn(rows[0],'import_custody'),false);
  await assert.rejects(rpc(db,'grit_client_setup','save',newId,hybrid),/grit_draft_slug_exists/);
  await assert.rejects(rpc(db,'grit_client_setup','save',newId,{...hybrid,slug:'ficticia-reservada'}),/grit_identifier_reserved/);
  await assert.rejects(rpc(db,'grit_client_setup','save',newId,{...hybrid,slug:'teste'}),/tenant_slug_exists/);
  await assert.rejects(placeFile(),/row-level security/);
  await rpc(db,'grit_client_setup','save',held,hybrid);
  await assert.rejects(rpc(db,'grit_client_setup','save',held,{...hybrid,logoUrl:logo,logoObjectPath:path}),/grit_logo_not_uploaded/);
  await as(db,stranger);
  await assert.rejects(placeFile(),/row-level security/);
  await as(db,admin);
  await assert.rejects(placeFile(`meu-espetinho/${newId}/${id(72)}.png`),/row-level security/);
  await placeFile();
  await rpc(db,'grit_client_setup','save',held,{...hybrid,logoUrl:logo,logoObjectPath:path,email:setup.email});
  assert.equal((await rpc(db,'grit_client_setup','provision',held,{confirmed_email:setup.email})).customer_id,held);
  assert.equal((await rpc(db,'grit_client_setup','list',null)).length,0);
  await assert.rejects(placeFile(`meu-espetinho/${held}/${id(73)}.png`),/row-level security/);
  await db.exec('reset role');
  const draft=await one(db,'select import_custody from private.me_client_onboarding where id=$1',[held]);
  assert.deepEqual(draft.import_custody,custody);
  const created=await one(db,'select logo_url,setup_status from tenants where id=$1',[held]);
  assert.equal(created.logo_url,logo); assert.equal(created.setup_status,'pending_setup');
  const features=await one(db,'select business_profile,enabled,role_modules from private.me_operation_features where tenant_id=$1',[held]);
  assert.equal(features.business_profile,'hybrid');
  assert.deepEqual(features.enabled,['bar','cash','customers','production','reports','shop']);
  assert.equal(features.role_modules.attendant.includes('production'),false);
  assert.equal(features.role_modules.cashier.includes('production'),false);
  assert.equal((await one(db,"select count(*)::int n from operation_audit where scope_id=$1 and action='grit_draft_saved' and details->>'logo_attached'='true'",[held])).n,1);
 }finally{await db.close()}
});


test('Only verified server calls can create a new owner and gated operation from the saved draft',async()=>{
 const db=await setupFixture();
 const hold=id(81), user=id(82), email='first-access@example.test', digest='a'.repeat(64);
 const call=async(actor,e=email,options=[]) => (await one(db,'select public.grit_supervised_owner_access($1,$2,$3,$4,$5,$6,$7) r',[actor,hold,e,...(options.length?options:[null,null,null,null])])).r;
 try{
  await as(db,admin);
  await rpc(db,'grit_client_setup','save',hold,{...setup,slug:'ficticia-primeiro-acesso',email});
  await assert.rejects(call(admin),/permission denied/);
  await db.exec('reset role;set role service_role');
  await assert.rejects(call(stranger),/forbidden/);
  await assert.rejects(call(admin,'different@example.test'),/draft_not_ready/);
  assert.deepEqual(await call(admin),{retry_user_id:null});
  await db.exec('reset role');
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())',[user,email]);
  await db.exec('set role service_role');
  await assert.rejects(call(admin),/account_exists_use_link/);
  await db.exec('reset role');
  await db.query('update auth.users set raw_app_meta_data=$1 where id=$2',[JSON.stringify({grit_owner_draft:hold,ops_password_required:true}),user]);
  await db.exec('set role service_role');
  assert.deepEqual(await call(admin),{retry_user_id:user});
  const result=await call(admin,email,[user,id(83),digest,'Identidade verificada para teste']);
  assert.equal(result.customer_id,hold);assert.ok(result.expires_at);
  await assert.rejects(call(admin),/draft_not_ready/);
  await db.exec('reset role');
  const row=await one(db,'select t.owner_user_id,t.setup_status,t.subscription_status,r.required,r.temporary_hash from tenants t join operation_password_requirements r on r.scope_id=t.id where t.id=$1',[hold]);
  assert.deepEqual(row,{owner_user_id:user,setup_status:'pending_setup',subscription_status:'pending',required:true,temporary_hash:digest});
  const audit=await one(db,"select details from operation_audit where scope_id=$1 and action='account_created_with_temporary_password'",[hold]);
  assert.equal(audit.details.identity_verified_by_admin,true);
  assert.equal(JSON.stringify(audit).includes(digest),false);
 }finally{await db.close()}
});
