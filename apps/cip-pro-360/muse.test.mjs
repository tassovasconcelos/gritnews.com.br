import test from 'node:test';
import assert from 'node:assert/strict';
import {callMuse,museTextAllowed} from '../../supabase/functions/_shared/cip-muse.mjs';
import {createIdeaAlertHandler,makeIdeaBrief,extractIdeaBrief} from '../../supabase/functions/cip-idea-alerts/handler.mjs';
const key='fictitious-provider-token-012345678901';
const args={key,system:'Resuma sem dados pessoais.',input:'Ideia fictícia: organizar as caixas por tipo para diminuir o tempo de procura.'};
const sample='Organizar as caixas por tipo pode diminuir o tempo de procura.';
const completed=(content=sample)=>Response.json({choices:[{finish_reason:'stop',message:{content}}]});
test('fixed Meta endpoint, scoped length, auth, JSON and no tools',async()=>{
 const schema={type:'object',properties:{resumo:{type:'string'}},additionalProperties:false,required:['resumo']};
 const pick=await callMuse({...args,schema,fetcher:async(url,options)=>{
  assert.equal(url,'https://api.meta.ai/v1/chat/completions');assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer '+key);
  const b=JSON.parse(options.body);assert.equal(b.model,'muse-spark-1.3');
  assert.equal(b.messages[0].role,'developer');assert.equal(b.messages[1].content,args.input);
  assert.equal(b.response_format.json_schema.strict,true);assert.equal(b.tools,undefined);
  return completed(JSON.stringify({resumo:sample}));
 }});
 assert.equal(pick.value.resumo,sample);
});
test('missing secret, restricted text, refusal, and quota fail closed',async()=>{
 let requests=0;
 const fetcher=async()=>{requests++;return completed();};
 assert.equal((await callMuse({...args,key:'',fetcher})).reason,'provider_missing_key');
 assert.equal((await callMuse({...args,input:'Prontuário de paciente CPF 12345678901',fetcher})).reason,'restricted_text');
 assert.equal(requests,0);
 assert.equal(museTextAllowed('envie para contato@empresa.com.br'),false);
 assert.equal((await callMuse({...args,fetcher:async()=>Response.json({error:'fixture'},{status:429})})).reason,'provider_limit');
 assert.equal((await callMuse({...args,fetcher:async()=>completed('REVISAR')})).reason,'provider_output');
});
test('selected Muse never falls back to an external provider; local fallback stays available',async()=>{
 const info={kind:'new',brief_source:'Separar materiais por tamanho\nOrganizar as caixas por tipo para diminuir o tempo de procura.'};
 const old={ai_enabled:true,ai_key:'sk-'+ 'x'.repeat(25)};
 let calls=[];
 const value=await makeIdeaBrief(info,old,async url=>{calls.push(url);return Response.json({}, {status:429});},undefined,{engine:'muse',key});
 assert.deepEqual(calls,['https://api.meta.ai/v1/chat/completions']);assert.equal(value,null);
 assert.match(extractIdeaBrief(info.brief_source),/Organizar as caixas/);
});
test('authenticated synthetic probe never claims idea jobs or sends Telegram',async()=>{
 const secret='a'.repeat(64);
 const worker=createIdeaAlertHandler({db:{rpc:()=>{throw Error('No queue or bot credential access in probe');}},secret,museKey:key,fetcher:async()=>completed()});
 const deny=await worker(new Request('https://test.invalid',{method:'POST',headers:{'x-cip-idea-alert-probe':'synthetic-muse'}}));assert.equal(deny.status,401);
 const response=await worker(new Request('https://test.invalid',{method:'POST',headers:{'x-cip-idea-alert-worker':secret,'x-cip-idea-alert-probe':'synthetic-muse'}}));
 assert.deepEqual(await response.json(),{provider:'muse',synthetic_brief:true,provider_status:200});
});


import '../../supabase/functions/cip-doquita-muse-setup/handler.test.mjs';
