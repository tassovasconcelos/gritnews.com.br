import {callMuse,validMuseKey} from '../_shared/cip-muse.mjs';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const synthetic='Proposta fictícia: organizar caixas de materiais por tipo para reduzir o tempo de procura.';
const schema={type:'object',properties:{resumo:{type:'string'}},required:['resumo'],additionalProperties:false};
const providerErrors=new Set(['provider_credential','provider_limit','provider_output','provider_unavailable']);

async function smallBody(req){
 const reader=req.body?.getReader();
 if(!reader)return null;
 try{
  const chunks=[];let count=0;
  for(;;){
   const {value,done}=await reader.read();
   if(done)break;
   count+=value.byteLength;
   if(count>512){void reader.cancel();return null;}
   chunks.push(value);
  }
  const bytes=new Uint8Array(count);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 }catch{return null;}
 finally{reader.releaseLock();}
}

export function createMuseSetup({origin,getCaller,storeKey,probe=callMuse}){
 const headers={'Access-Control-Allow-Origin':origin,
  'Access-Control-Allow-Headers':'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
 const respond=(code,status)=>new Response(JSON.stringify({status}),{status:code,
  headers:{...headers,'Content-Type':'application/json'}});
 return async req=>{
  if(req.headers.get('origin')!==origin)return respond(403,'forbidden');
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(req.method!=='POST')return respond(405,'method');
  const bearer=req.headers.get('authorization')||'';
  if(!/^Bearer [\w.-]+$/i.test(bearer)||bearer.length>8192)return respond(401,'login');
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||''))return respond(415,'invalid_key');
  try{
   const caller=await getCaller(bearer);
   const user=await caller.auth.getUser();
   const actor=user?.data?.user?.id;
   if(user?.error||!uuid.test(actor))return respond(401,'login');
   const info=await caller.rpc('cip_muse_setup_status');
   if(info.error||!info.data)return respond(403,'forbidden');
   if(info.data.recent!==true)return respond(403,'recent_login');
   const input=await smallBody(req);
   if(!input||Object.keys(input).length!==1||!validMuseKey(input.key))return respond(400,'invalid_key');
   const slot=await caller.rpc('cip_muse_setup_reserve');
   if(slot.error)return respond(503,'unavailable');
   if(!uuid.test(slot.data?.ticket)){
    if(slot.data?.error==='busy')return respond(429,'busy');
    return respond(403,slot.data?.error==='recent_login'?'recent_login':'forbidden');
   }
   const result=await Promise.all([
    probe({key:input.key,system:'Resuma a proposta fictícia em uma frase sem inventar dados.',input:synthetic}),
    probe({key:input.key,system:'Escreva um resumo fiel da proposta fictícia em português.',input:synthetic,schema,timeout:15000})
   ]);
   const failed=result.find(r=>!r.ok);
   if(failed)return respond(422,providerErrors.has(failed.reason)?failed.reason:'provider_unavailable');
   if(typeof result[1].value?.resumo!=='string'||result[1].value.resumo.trim().length<10)return respond(422,'provider_output');
   if(await storeKey({p_ticket:slot.data.ticket,p_actor:actor,p_key:input.key})!==true)return respond(503,'not_saved');
   return respond(200,'activated');
  }catch{return respond(503,'unavailable');}
 };
}
