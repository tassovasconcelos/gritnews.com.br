import {completeInitialPassword} from './initial-password.mjs';
import {createClient} from 'npm:@supabase/supabase-js@2.57.0';
import {validAccess,validEmail} from './access-model.mjs';
const origin='https://cip.gritnews.com.br',url=Deno.env.get('SUPABASE_URL')!;
const db=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin'};
const reply=(status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store'}});
const temporaryPassword=()=> 'P!'+Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')+'z9';
const hash=async(value:string)=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');
const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v);
function pilotFields(body:any,editing=false){
 if(!Array.isArray(body.modules)||!body.modules.length||body.modules.length>3
 ||new Set(body.modules).size!==body.modules.length||body.modules.some((m:unknown)=>!['ideias','precos','radar-b2g'].includes(String(m)))
 ||(body.modules.includes('radar-b2g')&&!body.companies.includes('distribuidora_prohospital')))return null;
 const source=body.work_profile;
 if(!source||typeof source!=='object')return null;
 const work:Record<string,string>={};
 for(const key of ['first_name','last_name','workplace','department','manager','team','job']){
  if(typeof source[key]!=='string'||source[key].trim().length>120)return null;
  work[key]=source[key].trim();
 }
 if(!(editing?['first_name','last_name']:['first_name','last_name','workplace','department']).every(key=>work[key]))return null;
 if(work.job!==body.role&&!(work.job==='logistica'&&body.role==='leitura'))return null;
 if(!['gestor','supervisor'].includes(work.job))work.team='';
 return {pilot_modules:body.modules,work_profile:work};
}
async function inviteRecord(body:any){
 if(!uuid(body.invite_id)||typeof body.token!=='string'||!/^[a-f0-9]{64}$/.test(body.token))return null;
 const {data,error}=await db.from('cip_user_invites').select('*').eq('id',body.invite_id).eq('token_hash',await hash(body.token)).eq('state','ready').single();
 if(error||!data||Date.parse(data.expires_at)<Date.now())return null;return data;
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
 if(req.headers.get('origin')&&req.headers.get('origin')!==origin)return reply(403,{error:'origin_not_allowed'});
 try{
  if(Number(req.headers.get('content-length'))>16000)return reply(413,{error:'request_too_large'});
  const body=await req.json();
  if(body.action==='preview_invite'){
   const i=await inviteRecord(body);if(!i)return reply(404,{error:'invalid_invitation'});
   return reply(200,{email:i.email,role:i.role,companies:i.companies,expires_at:i.expires_at});
  }
  const authorization=req.headers.get('authorization')??'';
  const client=createClient(url,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:authorization}},auth:{persistSession:false}});
  const {data:auth,error}=await client.auth.getUser();if(error||!auth?.user)return reply(401,{error:'authentication_required'});
  if(body.action==='accept_invite'){
   const i=await inviteRecord(body);if(!i||!auth.user.email_confirmed_at||auth.user.email?.toLowerCase()!==i.email)return reply(403,{error:'invited_account_required'});
   const r=await db.rpc('cip_admin_accept_invite',{p_invite:i.id,p_token_hash:i.token_hash,p_user:auth.user.id,p_email:auth.user.email});
   return r.error?reply(409,{error:'invitation_not_accepted'}):reply(200,{accepted:true,...r.data});
  }
  if(body.action==='complete_direct_password'){
   return await completeInitialPassword({body,client,db,authorization,url,anonKey:Deno.env.get('SUPABASE_ANON_KEY')!,userId:auth.user.id,reply,fetch});
  }
  const profile=await db.from('cip_profiles').select('role,active').eq('user_id',auth.user.id).single();
  if(profile.error||!profile.data?.active||profile.data.role!=='superadm')return reply(403,{error:'superadmin_required'});
  if(body.action==='reset_direct_ideas'){
   if(req.headers.get('origin')!==origin||!uuid(body.user_id)||body.user_id===auth.user.id)return reply(403,{error:'reset_not_allowed'});
   const [target,activation]=await Promise.all([
    db.from('cip_profiles').select('role,active,excluded_at,pilot_modules').eq('user_id',body.user_id).maybeSingle(),
    db.from('cip_direct_activation').select('activated_at').eq('user_id',body.user_id).maybeSingle()
   ]);
   if(target.error||activation.error)return reply(503,{error:'reset_unavailable'});
   if(!target.data||target.data.excluded_at||target.data.role==='superadm'||!activation.data||
    !target.data.pilot_modules?.includes('ideias')||
    (activation.data.activated_at&&!target.data.active))return reply(403,{error:'reset_not_allowed'});
   const identity=await db.auth.admin.getUserById(body.user_id);
   const email=identity.data?.user?.email;
   if(identity.error||!email)return reply(409,{error:'reset_not_available'});
   const recent=await db.from('cip_access_events').select('id',{count:'exact',head:true})
    .eq('actor_id',auth.user.id).eq('action','ideas_password_recovery').gte('created_at',new Date(Date.now()-3600000).toISOString());
   if(recent.error||Number(recent.count)>=20)return reply(429,{error:'reset_rate_limit'});
   const audit=await db.from('cip_access_events').insert({actor_id:auth.user.id,target_id:body.user_id,action:'ideas_password_recovery'});
   if(audit.error)return reply(503,{error:'reset_unavailable'});
   if(!activation.data.activated_at){
    const password=temporaryPassword();
    const updated=await db.auth.admin.updateUserById(body.user_id,{password});
    if(updated.error)return reply(503,{error:'reset_unavailable'});
    return reply(200,{email,temporary_password:password,access_url:origin+'/ideias.html'});
   }
   const link=await db.auth.admin.generateLink({type:'recovery',email});
   const token=link.data?.properties?.hashed_token;
   if(link.error||!token)return reply(503,{error:'reset_unavailable'});
   return reply(200,{email,recovery_url:origin+'/recuperar.html#'+new URLSearchParams({type:'recovery',token_hash:token})});
  }
  if(body.action==='create_direct_ideas'){
   if(req.headers.get('origin')!==origin)return reply(403,{error:'origin_required'});
   const email=String(body.email??'').trim().toLowerCase();
   const role=body.role??'leitura',modules=body.modules??['ideias'];
   const work=body.work_profile??{first_name:body.first_name,last_name:body.last_name,job:role,workplace:'',department:'',manager:'',team:''};
   if(!validEmail(email)||!validAccess({role,companies:body.companies}))return reply(400,{error:'invalid_direct_profile'});
   const pilot=pilotFields({...body,role,modules,work_profile:work},true);
   if(!pilot||!pilot.pilot_modules.includes('ideias'))return reply(400,{error:'invalid_direct_profile'});
   const recent=await db.from('cip_access_events').select('id',{count:'exact',head:true})
    .eq('actor_id',auth.user.id).eq('action','ideas_direct_provision_reserved').gte('created_at',new Date(Date.now()-3600000).toISOString());
   if(recent.error||Number(recent.count)>=20)return reply(429,{error:'direct_rate_limit'});
   // Reserve a bounded attempt without logging the email or credentials.
   const attempt=await db.from('cip_access_events').insert({actor_id:auth.user.id,action:'ideas_direct_provision_reserved'});
   if(attempt.error)return reply(503,{error:'account_not_provisioned'});
   const existing=await db.rpc('cip_admin_identity',{p_actor:auth.user.id,p_email:email});
   if(existing.error)return reply(503,{error:'identity_lookup_unavailable'});
   const current=await db.from('cip_directory').select('user_id').eq('email',email).maybeSingle();
   if(current.error)return reply(503,{error:'identity_lookup_unavailable'});
   if(current.data)return reply(409,{error:'account_already_in_cip'});
   if(existing.data){
    if(body.keep_existing_password!==true)return reply(409,{error:'existing_identity_confirmation_required'});
    const provision=await db.rpc('cip_admin_prepare_direct_v2',{p_actor:auth.user.id,p_target:existing.data,p_email:email,
     p_role:role,p_companies:body.companies,p_modules:pilot.pilot_modules,p_work:pilot.work_profile,p_existing:true});
    return provision.error?reply(409,{error:'existing_access_not_granted'}):reply(200,{email,mode:'existing_identity',access_url:origin+'/ideias.html'});
   }
   const password=temporaryPassword();
   const created=await db.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:pilot.work_profile.first_name+' '+pilot.work_profile.last_name}});
   if(created.error||!created.data.user)return reply(409,{error:'account_not_created'});
   const provision=await db.rpc('cip_admin_prepare_direct_v2',{p_actor:auth.user.id,p_target:created.data.user.id,p_email:email,
    p_role:role,p_companies:body.companies,p_modules:pilot.pilot_modules,p_work:pilot.work_profile,p_existing:false});
   if(provision.error){await db.auth.admin.deleteUser(created.data.user.id);return reply(503,{error:'account_not_provisioned'});}
   return reply(200,{email,mode:'new_identity',temporary_password:password,access_url:origin+'/ideias.html'});
  }
  if(body.action==='list'){
   const [p,i,e]=await Promise.all([
    db.from('cip_profiles').select('user_id,role,active,pilot_modules,work_profile,excluded_at').order('created_at',{ascending:false}).limit(200),
    db.from('cip_user_invites').select('id,email,role,companies,state,expires_at,created_at,pilot_modules,work_profile').is('archived_at',null).order('created_at',{ascending:false}).limit(100),
    db.from('cip_access_events').select('id,action,target_id,created_at').order('created_at',{ascending:false}).limit(30)
   ]);if([p,i,e].some(r=>r.error))return reply(503,{error:'directory_unavailable'});
   const ids=(p.data??[]).map(u=>u.user_id);
   const chunks=Array.from({length:Math.ceil(ids.length/40)},(_,i)=>ids.slice(i*40,i*40+40));
   const [memberPages,dirPages,actPages]=await Promise.all([
    Promise.all(chunks.map(batch=>db.from('cip_memberships').select('user_id,company_id').eq('active',true).in('user_id',batch))),
    Promise.all(chunks.map(batch=>db.from('cip_directory').select('user_id,email').in('user_id',batch))),
    Promise.all(chunks.map(batch=>db.from('cip_direct_activation').select('user_id,activated_at').in('user_id',batch)))
   ]);
   if([...memberPages,...dirPages,...actPages].some(page=>page.error))return reply(503,{error:'directory_unavailable'});
   const memberships=memberPages.flatMap(page=>page.data??[]);
   const directory=new Map(dirPages.flatMap(page=>page.data??[]).map(row=>[row.user_id,row.email]));
   const activations=new Map(actPages.flatMap(page=>page.data??[]).map(row=>[row.user_id,row]));
   return reply(200,{users:(p.data??[]).map(u=>({...u,email:directory.get(u.user_id)??'Conta sem e-mail no diretório CIP',companies:memberships.filter(v=>v.user_id===u.user_id).map(v=>v.company_id),direct_activation:activations.has(u.user_id)?(activations.get(u.user_id)?.activated_at?'completed':'pending'):null})),invites:i.data,events:e.data});
  }
  if(body.action==='exclude_user'){
   if(!uuid(body.user_id))return reply(400,{error:'invalid_user'});
   const r=await db.rpc('cip_admin_exclude_user',{p_actor:auth.user.id,p_target:body.user_id});
   return r.error?reply(409,{error:'user_not_excluded'}):reply(200,{excluded:true});
  }
  if(body.action==='set_access'){
   if(uuid(body.user_id)){
    const [target,activation]=await Promise.all([db.from('cip_profiles').select('excluded_at').eq('user_id',body.user_id).maybeSingle(),db.from('cip_direct_activation').select('activated_at').eq('user_id',body.user_id).maybeSingle()]);
    if(target.error||activation.error||target.data?.excluded_at)return reply(409,{error:'access_not_changed'});
    if(body.active===true&&activation.data&&!activation.data.activated_at)return reply(409,{error:'activation_pending'});
   }
   if(!uuid(body.user_id)||!validAccess(body)||typeof body.active!=='boolean')return reply(400,{error:'invalid_access'});
   const pilot=pilotFields(body,true);
   if(!pilot&&body.active!==false)return reply(400,{error:'invalid_pilot_profile'});
   if(!pilot&&body.modules!==undefined)return reply(400,{error:'invalid_pilot_profile'});
   const args={p_actor:auth.user.id,p_target:body.user_id,p_role:body.role,p_companies:body.companies,p_active:body.active};
   const r=pilot?await db.rpc('cip_admin_apply_pilot',{...args,p_modules:pilot.pilot_modules,p_work:pilot.work_profile}):await db.rpc('cip_admin_apply_access',args);
   return r.error?reply(409,{error:'access_not_changed'}):reply(200,{changed:true});
  }
  if(body.action==='extend_invite'){
   if(req.headers.get('origin')!==origin)return reply(403,{error:'origin_required'});
   if(!uuid(body.invite_id))return reply(400,{error:'invalid_invitation'});
   const r=await db.rpc('cip_admin_extend_invite',{p_actor:auth.user.id,p_invite:body.invite_id});
   return r.error?reply(409,{error:'invitation_not_extended'}):reply(200,{extended:true,expires_at:r.data});
  }
  if(body.action==='archive_invite'){
   if(!uuid(body.invite_id))return reply(400,{error:'invalid_invitation'});
   const r=await db.rpc('cip_admin_delete_invite',{p_actor:auth.user.id,p_invite:body.invite_id});
   if(r.error)return reply(409,{error:'invitation_not_deleted'});
   return reply(200,{archived:true,deleted:true});
  }
  if(body.action==='revoke_invite'){
   if(!uuid(body.invite_id))return reply(400,{error:'invalid_invitation'});
   const r=await db.from('cip_user_invites').update({state:'revoked'}).eq('id',body.invite_id).in('state',['pending','ready']).select('id');if(r.error||!r.data?.length)return reply(409,{error:'invitation_not_revoked'});
   await db.from('cip_access_events').insert({actor_id:auth.user.id,action:'invite_revoked',details:{invitation:body.invite_id}});return reply(200,{revoked:true});
  }
  if(body.action==='create_invite'){
   const email=String(body.email??'').trim().toLowerCase();if(!validEmail(email)||!validAccess(body))return reply(400,{error:'invalid_invitation'});
   const pilot=pilotFields(body);if(!pilot)return reply(400,{error:'invalid_pilot_profile'});
   // Reject existing active CIP accounts; use access management rather than a new invitation.
   const existing=await db.from('cip_directory').select('user_id').eq('email',email).limit(1);if(existing.data?.length)return reply(409,{error:'account_already_in_cip'});
   const count=await db.from('cip_user_invites').select('id',{count:'exact',head:true}).eq('created_by',auth.user.id).gte('created_at',new Date(Date.now()-3600000).toISOString());if(count.error||Number(count.count)>=20)return reply(429,{error:'invitation_rate_limit'});
   const token=[...crypto.getRandomValues(new Uint8Array(32))].map(v=>v.toString(16).padStart(2,'0')).join('');
   const record=await db.from('cip_user_invites').insert({email,role:body.role,companies:body.companies,token_hash:await hash(token),created_by:auth.user.id,...pilot}).select('id,expires_at').single();if(record.error)return reply(503,{error:'invitation_unavailable'});
   const revokePending=()=>db.from('cip_user_invites').update({state:'revoked'}).eq('id',record.data.id).eq('state','pending');
   const identity=await db.rpc('cip_admin_identity',{p_actor:auth.user.id,p_email:email});
   if(identity.error){await revokePending();return reply(503,{error:'identity_lookup_unavailable'});}
   let needsActivation=true;
   if(identity.data){
    const existingAuth=await db.auth.admin.getUserById(identity.data);
    if(existingAuth.error||!existingAuth.data.user){await revokePending();return reply(503,{error:'identity_lookup_unavailable'});}
    needsActivation=!existingAuth.data.user.email_confirmed_at;
   }
   let authHash:string|null=null;
   if(needsActivation){
    const link=await db.auth.admin.generateLink({type:'invite',email});
    authHash=link.data?.properties?.hashed_token??null;
    if(link.error||!authHash){await revokePending();return reply(503,{error:'identity_invitation_unavailable'});}
   }
   const ready=await db.from('cip_user_invites').update({state:'ready'}).eq('id',record.data.id).select('id');if(ready.error||!ready.data?.length)return reply(503,{error:'invitation_unavailable'});
   await db.from('cip_access_events').insert({actor_id:auth.user.id,action:'invite_created',details:{invitation:record.data.id,role:body.role,companies:body.companies}});
   const fragment=new URLSearchParams({invite:record.data.id,token});if(authHash)fragment.set('auth_token',authHash);
   return reply(200,{activation_url:origin+'/ativar.html#'+fragment.toString(),expires_at:record.data.expires_at,delivery:'link_only',mode:authHash?'new_account':'existing_account'});
  }
  return reply(400,{error:'unknown_action'});
 }catch{return reply(503,{error:'admin_unavailable'});}
});
