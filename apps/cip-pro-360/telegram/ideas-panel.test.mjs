import test from 'node:test';
import assert from 'node:assert/strict';
const engine=process.env.CIP_PGLITE_MODULE;
import fs from 'node:fs/promises';
import {renderIdeasPanel,ideasPanelMenu} from './ideas-panel.mjs';
import {interpret} from './intents.mjs';
import {callbackIntent,menu,parseUpdate} from './conversation.mjs';
import {makeIdeaBrief,ideaBriefSource,extractIdeaBrief,renderIdeaAlert} from '../../../supabase/functions/cip-idea-alerts/handler.mjs';
test('menu, filter, stats and protected links',()=>{
 assert.equal(menu().inline_keyboard.flat()[0].text,'💡 Central de Ideias');
 assert.deepEqual(interpret('/ideias pendências'),{kind:'ideas_panel',range:'pending'});
 assert.deepEqual(callbackIntent('ideas_all'),{kind:'ideas_panel',range:'all'});
 assert.equal(parseUpdate({update_id:1,message:{chat:{type:'group',id:2},from:{id:2},text:'/ideias'}}),null);
 assert.equal(ideasPanelMenu().inline_keyboard[2][0].url,'https://cip.gritnews.com.br/ideias.html');
 assert.match(renderIdeasPanel({authorized:true,range:'30d',operations:[{company:'shopping_prohospital',total:3},{company:'distribuidora_prohospital',total:4}],contributors:[{name:'Nome Fictício',total:2}],months:[{month:'2026-12',total:7}]}),/7 ideias[\s\S]+Varejo[\s\S]+Atacado[\s\S]+Nome Fictício/);
});
test('model sees ordinary text only, author label cannot contain email, invalid drafts fail closed',async()=>{
 assert.equal(ideaBriefSource('Prontuário do paciente e CPF 12345678900'),null);
 const ok={kind:'new',brief_source:'Organizar materiais de escritório para ajudar a equipe a encontrar caixas.'};
 const output='Organizar as caixas por tipo para reduzir o tempo de procura.';
 const cfg={ai_enabled:true,ai_key:'sk-'+ 'a'.repeat(30)};
 let api=0;
 const fetcher=async(url,opt)=>{api++;assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(JSON.parse(opt.body).store,false);return Response.json({output:[{type:'message',content:[{type:'output_text',text:output}]}]});};
 assert.equal(await makeIdeaBrief(ok,cfg,fetcher),output);
 assert.equal(await makeIdeaBrief({...ok,brief_source:'Encaminhado por anexo. Material.'},cfg,fetcher),null);
 assert.equal(api,1);
 assert.equal(extractIdeaBrief('Título da ideia\nOrganizar caixas por tipo para reduzir procura. Depois medir o tempo.'),'Organizar caixas por tipo para reduzir procura.');
 assert.equal(extractIdeaBrief('Tratar prontuário e CPF 12345678900'),null);
 const meta={chat:'12345',protocol:'IdeiaProh-001-07122026',company:'shopping_prohospital',kind:'new'};
 assert.match(renderIdeaAlert({...meta,author_label:'Nome Fictício'}).text,/Enviada por: Nome Fictício/);
 assert.doesNotMatch(renderIdeaAlert({...meta,author_label:'foo@example.test'}).text,/example|Enviada por/);
});
test('db validates binding, rights, filters, and optional alert material',{skip:!engine},async()=>{
 const {PGlite}=await import(engine);
 const db=new PGlite();await db.waitReady;
 const id=n=>'10000000-1000-4000-8000-'+String(n).padStart(12,'0');
 try{
 await db.exec(`create role anon;create role authenticated;create role service_role;
 create schema auth;create schema storage;create schema private;
 create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
 create function public.cip_has_current_activation_session() returns boolean language sql stable as $$select true$$;
 create function public.cip_idea_alert_preferences_change() returns boolean language sql as $$select true$$;
 create table auth.users(id uuid primary key,raw_user_meta_data jsonb);
 create table public.cip_profiles(user_id uuid,role text,active bool,excluded_at timestamptz,pilot_modules text[],work_profile jsonb);
 create table public.cip_bot_bindings(user_id uuid,active bool,company_id text,all_companies bool,telegram_id text,chat_id text);
 create table public.cip_companies(id text);
 create table public.cip_memberships(user_id uuid,company_id text,active bool,role text);
 create table public.cip_team_ideas(id uuid,company text,author uuid,stage text,created_at timestamptz,protocol text,category text,title text,description text,flow_revision int);
 create table public.cip_idea_followups(idea_id uuid,closed_at timestamptz,due_on date);
 create table private.cip_idea_alert_preferences(user_id uuid,company text,file_links bool,file_delivery bool,revision uuid,updated_at timestamptz,primary key(user_id,company));
 create table private.cip_idea_alerts(id uuid,idea_id uuid,user_id uuid,company text,lease uuid,state text,lease_until timestamptz,pref_revision uuid,destination text,binding_at timestamptz,kind text,result_code text,attempts int,created_at timestamptz);
 create table storage.buckets(id text,public bool);create table storage.objects(bucket_id text,name text);
 create function private.cip_idea_alert_bound(p_user uuid,p_company text) returns table(chat_id text,binding_at timestamptz) language sql stable as $$select b.chat_id,now() from public.cip_bot_bindings b where b.user_id=p_user and b.active$$;
 insert into auth.users values ('${id(1)}','{}'),('${id(2)}','{}'),('${id(3)}','{"full_name":"Outra Pessoa"}');
 insert into public.cip_profiles values ('${id(1)}','superadm',true,null,null,'{"first_name":"Gestão"}'),('${id(2)}','gestor',true,null,array['ideias'],'{"first_name":"Nome","last_name":"Fictício"}');
 insert into public.cip_bot_bindings values ('${id(1)}',true,'shopping_prohospital',false,'12345','12345'),('${id(2)}',true,'shopping_prohospital',false,'99999','99999');
 insert into public.cip_memberships values ('${id(2)}','shopping_prohospital',true,'gestor');
 insert into public.cip_companies values ('shopping_prohospital'),('distribuidora_prohospital'),('outra');
 insert into public.cip_team_ideas values
 ('${id(11)}','shopping_prohospital','${id(2)}','recebida',now(),'IdeiaProh-001-07122026','ideia','Título fictício','Descrição fictícia',0),
 ('${id(12)}','distribuidora_prohospital','${id(3)}','em_analise',now()-interval '60 days','IdeiaProh-002-07122026','ideia','Título fictício','Descrição fictícia',0),
 ('${id(13)}','outra','${id(3)}','em_analise',now(),'IdeiaProh-003-07122026','ideia','Título fictício','Descrição fictícia',0);
 insert into public.cip_idea_followups values ('${id(11)}',null,current_date-1);`);
 await db.exec(await fs.readFile(new URL('../../../supabase/migrations/20261207165000_cip_doquita_ideas_dashboard.sql',import.meta.url),'utf8'));
 const ask=async(t,c,r)=> (await db.query('select public.cip_bot_ideas_dashboard($1,$2,$3) result',[t,c,r])).rows[0].result;
 assert.equal((await ask('12345','-12345','all')).authorized,false);
 assert.equal((await ask('12345','99999','all')).authorized,false);
 assert.equal((await ask('99999','99999','all')).operations.length,1);
 assert.equal((await ask('12345','12345','all')).operations.length,2);
 const recent=await ask('12345','12345','30d');
 assert.equal(recent.operations.reduce((sum,x)=>sum+x.total,0),1);
 assert.equal(recent.contributors[0].name,'Nome Fictício');
 assert.equal((await ask('12345','12345','pending')).operations.find(x=>x.company==='shopping_prohospital').overdue,1);
 await db.exec('update public.cip_bot_bindings set active=false;');
 assert.equal((await ask('12345','12345','all')).authorized,false);
 await db.exec('set role anon');
 await assert.rejects(ask('12345','12345','all'),/permission denied/);
 }finally{await db.close();}
});
