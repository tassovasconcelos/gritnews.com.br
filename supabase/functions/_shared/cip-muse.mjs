export const MUSE_MODEL='muse-spark-1.3';
export const MUSE_URL='https://api.meta.ai/v1/chat/completions';
const unavailable='provider_unavailable';
export function validMuseKey(key){
 return typeof key==='string'&&/^[!-~]{20,300}$/.test(key);
}
export function museTextAllowed(value){
 return typeof value==='string'&&value.trim().length>=20&&value.length<=4000
 && !/[\u202a-\u202e\u2066-\u2069]/u.test(value)
 && !/\b(?:pacientes?|prontu[aá]rios?|prescri[cç][aã]o|diagn[oó]stico|cpf|rg|cnpj|senha|token|credencial|segredo|contrat[oa]s?|pix|banc[aá]ri[oa]s?|den[uú]ncia|sal[aá]rio|demiss[aã]o|ass[eé]dio|sigiloso|confidencial|restrit[oa]s?|documento pessoal)\b|[\w.%+-]+@[\w.-]+\.[a-z]{2,}|https?:\/\/|(?:\+?\d[ .()-]*){8,}/iu.test(value);
}
export async function callMuse({key,system,input,schema=null,fetcher=fetch,timeout=8500}){
 if(!validMuseKey(key))return {ok:false,reason:'provider_missing_key'};
 if(!museTextAllowed(input)||typeof system!=='string'||system.length>5000)return {ok:false,reason:'restricted_text'};
 try{
  const response=await fetcher(MUSE_URL,{
   method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
   signal:AbortSignal.timeout(timeout),
   body:JSON.stringify({model:MUSE_MODEL,messages:[{role:'developer',content:system},{role:'user',content:input}],
    reasoning_effort:schema?'low':'minimal',max_completion_tokens:schema?1800:400,
    ...(schema?{response_format:{type:'json_schema',json_schema:{name:'doquita_ideia',strict:true,schema}}}:{})}),
  });
  if(!response.ok)return {ok:false,status:response.status,reason:response.status===429?'provider_limit':[401,403].includes(response.status)?'provider_credential':unavailable};
  const data=await response.json();const choice=data?.choices?.[0];
  const text=choice?.message?.content;
  if(typeof text!=='string'||choice.finish_reason!=='stop'||!text.trim()||text.length>9000)
   return {ok:false,status:response.status,reason:'provider_output'};
  if(schema){
   const item=JSON.parse(text);
   if(!item||typeof item!=='object'||Array.isArray(item))return {ok:false,status:response.status,reason:'provider_output'};
   return {ok:true,value:item,status:response.status};
  }
  const brief=text.replace(/\s+/gu,' ').trim();
  if(brief.length<30||brief.length>380||!museTextAllowed(brief)||/^revisar\b/i.test(brief))
   return {ok:false,status:response.status,reason:'provider_output'};
  return {ok:true,value:brief,status:response.status};
 }catch{return {ok:false,reason:unavailable};}
}


// Only server-side service clients may call this RPC. Do not fall back on a Vault outage.
export async function resolveMuseKey(db,envKey){
 try{
  const {data,error}=await db.rpc('cip_doquita_muse_runtime_key');
  if(error)return '';
  return data==null?(validMuseKey(envKey)?envKey:''):(validMuseKey(data)?data:'');
 }catch{return '';}
}
