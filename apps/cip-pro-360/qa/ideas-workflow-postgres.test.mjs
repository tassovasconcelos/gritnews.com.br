import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
const engine=process.env.CIP_PGLITE_MODULE;
const resolve=path=>readFile(new URL(path,import.meta.url),'utf8');
const id=n=>'10000000-1000-4000-8000-'+String(n).padStart(12,'0');
const author=id(1),manager=id(2),director=id(3),other=id(4),limited=id(5),admin=id(6),unrelated=id(7),revoked=id(8),pending=id(9),idea=id(11),outside=id(12);
const SHOP='shopping_prohospital',WHOLE='distribuidora_prohospital';

for(const mode of ['baseline','group','telegram'])test('edits, access boundaries and private workflow: '+mode,{skip:!engine},async()=>{
 const group=mode!=='baseline',telegram=mode==='telegram';
 const {PGlite}=await import(engine);
 const db=new PGlite();
 const as=actor=>db.exec(`reset role; select set_config('request.jwt.claim.sub','${actor}',false); set role authenticated;`);
 const query=(q,args=[])=>db.query(q,args);
 const rpc=async(name,q,args)=>(await query('select public.'+name+'('+q+') as result',args)).rows[0].result;
 const flow=(i=idea)=>rpc('cip_idea_workflow','$1',[i]);
 const advance=(from,to,reason='')=>rpc('cip_idea_progress','$1,$2,$3,$4',[idea,from,to,reason]);
 try{
  await db.exec(`
   create role anon;create role authenticated;create role service_role;
   create schema auth;
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create schema storage;create schema private;
   create table storage.objects(id uuid,bucket_id text,name text,updated_at timestamptz default now(),metadata jsonb default '{"size":24}');
   create table storage.buckets(id text,public boolean);insert into storage.buckets values ('cip-idea-files',false);
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated;
   grant select on storage.objects to authenticated;
   create policy cip_idea_file_read on storage.objects for select to authenticated using(false);
   create function public.cip_has_current_activation_session() returns boolean language sql stable as $$
    select auth.uid() is distinct from '${pending}'::uuid
   $$;
   create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
   create table public.cip_profiles(user_id uuid primary key,active boolean,role text,work_profile jsonb,can_ideas boolean default true);
   create table public.cip_memberships(user_id uuid,company_id text,active boolean,role text);
   create table public.cip_directory(user_id uuid,email text);
   create table public.cip_bot_bindings(user_id uuid,active boolean);
   grant usage on schema auth to authenticated;
   grant select on cip_profiles,cip_memberships to authenticated;
   create function public.cip_can_access(c text) returns boolean language sql stable security definer as $$
    select exists(select 1 from public.cip_profiles p join public.cip_memberships m on m.user_id=p.user_id where p.user_id=auth.uid() and p.active and m.active and m.company_id=c)
   $$;
   create function public.cip_can_use_pilot_module(c text) returns boolean language sql stable security definer as $$
    select exists(select 1 from public.cip_profiles where user_id=auth.uid() and active and can_ideas and c='ideias')
   $$;
   insert into cip_profiles values
   ('${author}',true,'colaborador','{"first_name":"Aline"}',true),
   ('${manager}',true,'gestor','{"first_name":"Gerência"}',true),
   ('${director}',true,'diretoria','{"first_name":"Diretoria"}',true),
   ('${other}',true,'diretoria','{"first_name":"Outra"}',true),
   ('${limited}',true,'superadm','{}',false),
   ('${admin}',true,'superadm','{}',true),('${unrelated}',true,'gestor','{}',true),('${revoked}',false,'gestor','{}',true),('${pending}',true,'gestor','{}',true);
   insert into cip_memberships values
    ('${author}','${SHOP}',true,'colaborador'),('${manager}','${SHOP}',true,'gestor'),
    ('${director}','${SHOP}',true,'diretoria'),('${other}','${WHOLE}',true,'diretoria'),
    ('${limited}','${SHOP}',true,'superadm'),('${admin}','${SHOP}',true,'superadm'),('${unrelated}','outra_empresa',true,'gestor'),('${revoked}','${SHOP}',true,'gestor'),('${pending}','${SHOP}',true,'gestor');
  `);
  for(const migration of ['../team-ideas.sql','../../../supabase/migrations/20261201153000_cip_idea_visibility_and_suspension.sql','../../../supabase/migrations/20261201155000_cip_idea_collaboration.sql','../../../supabase/migrations/20261201231000_cip_idea_management_triage_timeline.sql','../../../supabase/migrations/20261207140000_cip_idea_workflow.sql'])await db.exec(await resolve(migration));
  await db.exec(`alter table public.cip_profiles add column pilot_modules text[],add column excluded_at timestamptz;
   alter table public.cip_bot_bindings add column chat_id text,add column telegram_id text,add column created_at timestamptz default now();
   create table public.cip_companies(id text primary key);
   insert into public.cip_companies values ('${SHOP}'),('${WHOLE}');
   insert into auth.users select user_id,user_id::text||'@example.test','{}'::jsonb from cip_profiles;
   alter table public.cip_team_ideas add column protocol text default 'IdeiaProh-123-07122026';`);
  if(group)for(const migration of ['../../../supabase/migrations/20261207141000_cip_doquita_idea_analysis.sql','../../../supabase/migrations/20261207152000_cip_ideas_group_management.sql','../../../supabase/migrations/20261207154000_cip_idea_followups.sql'])await db.exec(await resolve(migration));
  if(telegram)for(const migration of ['../../../supabase/migrations/20261207144500_cip_idea_telegram_alerts.sql','../../../supabase/migrations/20261207161000_cip_ideas_telegram_recovery.sql'])await db.exec(await resolve(migration));
  await db.exec(`grant select,insert on public.cip_team_ideas to authenticated; insert into storage.objects values ('${id(22)}','cip-idea-files','${idea}/pdf'),('${id(23)}','cip-idea-files','${outside}/pdf');insert into cip_team_ideas(id,company,author,title,description,category) values
   ('${idea}','${SHOP}','${author}','Ideia teste','Uma descrição inicial fictícia','ideia'),
   ('${outside}','${WHOLE}','${other}','Outra ideia teste','Uma descrição interna fictícia','ideia');`);
  if(telegram){
   await db.exec(`insert into public.cip_bot_bindings(user_id,active,chat_id,telegram_id) values ('${admin}',true,'10001','10001');`);
   await as(author);
   await assert.rejects(rpc('cip_idea_alert_recover','$1',[SHOP]),/Private alerts must/);
   await as(admin);
   await rpc('cip_idea_alert_preferences','$1,$2,$3,$4',[SHOP,true,true,true]);
   assert.equal(await rpc('cip_idea_alert_recover','$1',[SHOP]),1);
   assert.equal(await rpc('cip_idea_alert_recover','$1',[SHOP]),0);
   const pack=(note,confirm=true)=>rpc('cip_idea_alert_release_package','$1,$2,$3,$4,$5',[idea,id(22),admin,note,confirm]);
   await assert.rejects(pack('Resumo interno de uma ideia em teste',false),/approval required/);
   await assert.rejects(pack('Contato pessoal email@example.test para triagem'),/personal identifiers/);
   assert.equal(await pack('Teste numa loja para diminuir o retrabalho.'),true);
   assert.equal(await pack('Teste numa loja para diminuir o retrabalho.'),false);
   await db.exec('reset role;');
   assert.equal((await query("select count(*)::int n from private.cip_idea_alerts where kind='document'")).rows[0].n,1);
   await as(author);assert.equal((await flow()).canRoute,false);
  }
  if(group){
   await as(manager);
   assert.equal((await flow(outside)).role,'gestor');
   assert.equal((await query('select company from cip_team_ideas order by company')).rows.length,2);
   assert.equal((await query('select name from storage.objects')).rows.length,2);
   await rpc('cip_idea_progress','$1,$2,$3,$4',[outside,'recebida','em_analise','']);
   assert.equal((await rpc('cip_idea_ai_latest','$1',[outside])).state,'sem_solicitacao');
   const due=(await query("select ((now() at time zone 'America/Sao_Paulo')::date+3)::text due")).rows[0].due;
   const saveReturn=(version,person,dueOn,step,done=false)=>rpc('cip_idea_followup_save','$1,$2,$3,$4,$5,$6',[idea,version,person,dueOn,step,done]);
   const follow=()=>rpc('cip_idea_followup','$1',[idea]);
   assert.equal((await follow()).version,0);
   await assert.rejects(saveReturn(0,unrelated,due,'Testar no Varejo e atualizar a equipe'),/idea_invalid_assignee/);
   await assert.rejects(saveReturn(0,manager,'2020-01-01','Testar no Varejo e atualizar a equipe'),/idea_invalid_followup_date/);
   await saveReturn(0,manager,due,'Testar no Varejo e atualizar a equipe');
   assert.equal((await follow()).responsible,manager);
   await assert.rejects(saveReturn(0,director,due,'Atualização simultânea deve ser recusada'),/idea_refresh_required/);
   await as(author);
   assert.equal((await follow()).responsible,null);
   assert.equal((await follow()).due_on,due);
   assert.equal((await query('select count(*)::int n from public.cip_idea_followups')).rows[0].n,0);
   await assert.rejects(saveReturn(1,manager,due,'Autor não altera o compromisso'),/idea_forbidden/);
   await as(manager);
   await saveReturn(1,null,null,'O piloto começou em uma loja e já está sendo medido',true);
   assert.equal((await follow()).closed,true);
   await as(author);
   assert.equal((await follow()).closed,true);
   await as(manager);
   await assert.rejects(query("insert into cip_team_ideas(company,author,title,description,category) values ($1,$2,'Outro negócio','Descrição fictícia, não pode enviar','ideia')",[WHOLE,manager]),/row-level security/);
   for(const denied of [unrelated,revoked,pending,limited]){
    await as(denied);await assert.rejects(flow(),/idea_forbidden/);
    assert.equal((await query('select company from cip_team_ideas')).rows.length,0);
    assert.equal((await query('select name from storage.objects')).rows.length,0);
   }
   await as(admin);assert.equal((await flow(outside)).role,'superadm');
  }
  await as(author);
  if(group)assert.equal((await query('select name from storage.objects')).rows.length,1);
  assert.equal((await flow()).events[0].kind,'recebimento');
  const edit=(rev,title)=>rpc('cip_idea_edit','$1,$2,$3,$4,$5',[idea,rev,title,'Uma descrição alterada fictícia','melhoria']);
  assert.equal(await edit(0,'Título revisado'),1);
  await assert.rejects(edit(0,'Título obsoleto'),/idea_refresh_required/);
  assert.equal((await flow()).idea.title,'Título revisado');
  assert.equal((await flow()).events.at(-1).kind,'edicao');
  assert.equal((await flow()).events.at(-1).diff,null);
  await assert.rejects(flow(outside),/idea_forbidden/);
  await assert.rejects(query('select * from cip_idea_revisions'),/permission denied/);
  await assert.rejects(advance('recebida','em_analise'),/idea_forbidden/);
  await as(manager);
  assert.equal((await flow()).events.find(e=>e.kind==='edicao').diff.before.title,'Ideia teste');
  await advance('recebida','em_analise');
  await assert.rejects(advance('recebida','em_analise'),/idea_refresh_required/);
  const record=(kind,note,assignee=null)=>rpc('cip_idea_triage_record','$1,$2,$3,$4,$5,$6',[idea,kind,note,kind==='triagem'?'alta':null,kind==='triagem'?'Atendimento':null,assignee]);
  await record('parecer','Parecer simulado e interno da gestão');
  if(telegram)await record('triagem','Encaminhamento fictício para liderança',director);
  else await assert.rejects(record('triagem','Encaminhamento fictício'),/idea_forbidden/);
  await assert.rejects(rpc('cip_idea_review','$1,$2,$3',[idea,'validada','Gestor não decide aprovação']),/idea_invalid_transition/);
  await as(other);
  if(group){assert.equal((await flow()).role,'diretoria');assert.ok((await flow()).events.some(e=>e.kind==='parecer'&&e.internal));}
  else await assert.rejects(flow(),/idea_forbidden/);
  assert.equal((await query('select count(*)::int n from cip_idea_triage_events where idea_id=$1',[idea])).rows[0].n,telegram?3:group?2:0);
  await as(limited);
  await assert.rejects(flow(),/idea_forbidden/);
  await assert.rejects(advance('em_analise','validada','Acesso ao módulo bloqueado'),/idea_forbidden/);
  await as(director);
  if(telegram)await record('triagem','Gestão da outra operação do grupo',other);
  else await assert.rejects(record('triagem','Gestão de outra operação',other),/idea_invalid_assignee/);
  await record('triagem','Encaminhamento ao gestor da operação',manager);
  await advance('em_analise','validada','Decisão fictícia de aprovação');
  await as(manager);
  assert.ok((await flow()).events.some(x=>x.internal&&x.kind==='triagem'));
  await advance('validada','implantada','Evidência fictícia da implantação');
  await as(author);
  const result=await flow();
  assert.equal(result.stage,'implantada');assert.equal(result.canEdit,false);
  assert.ok(!result.events.some(x=>x.internal||x.kind==='parecer'));
  assert.ok(result.events.some(x=>x.message==='Decisão fictícia de aprovação'));
  assert.ok(result.events.some(x=>x.message==='Evidência fictícia da implantação'));
  assert.ok(!result.events.some(x=>x.diff||x.person));
  await as(admin);await assert.rejects(edit(4,'Título pós implantação'),/idea_forbidden/);
  await db.exec('reset role;set role anon;');
  await assert.rejects(flow(),/permission denied/);
 }finally{await db.close();}
});

