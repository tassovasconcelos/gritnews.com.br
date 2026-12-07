import test from 'node:test';
import assert from 'node:assert/strict';
import {createIdeaAlertHandler,renderIdeaAlert,verifiedIdeaFile} from '../../supabase/functions/cip-idea-alerts/handler.mjs';
const secret='fixture-worker-secret-000000000001',token='1234:'+ 'A'.repeat(30);
const job={id:'00000000-0000-4000-8000-000000000001',lease:'00000000-0000-4000-8000-000000000002'};
const valid={chat:'1234500000',protocol:'IdeiaProh-001-07122026',company:'shopping_prohospital',kind:'new',file_link:false};
const request=key=>new Request('https://fixture.invalid',{method:'POST',headers:key?{'x-cip-idea-alert-worker':key}:{}});
function fixture({grant=valid,delivery='sent',ack=true,document=null,revoked=false}={}){
 const calls=[];
 let rechecks=0;
 const db={storage:{from:bucket=>({download:async path=>{assert.equal(bucket,'cip-idea-files');calls.push(['download',path]);return {data:document};}})},rpc:async(n,p)=>{calls.push([n,p]);switch(n){
  case 'cip_bot_config_read':return {data:{token}};
  case 'cip_idea_alert_claim':return {data:[job]};
  case 'cip_idea_alert_begin':return {data:grant};
  case 'cip_idea_alert_document_material':return {data:++rechecks===2&&revoked?null:{object_name:job.id+'/pdf'}};
  case 'cip_idea_alert_finish':return {data:ack};default:throw Error('unexpected');}}};
 const fetcher=async(url,opts)=>{
  const body=opts.body instanceof FormData?Object.fromEntries(opts.body):JSON.parse(opts.body);calls.push(['fetch',body]);
  assert.equal(url,'https://api.telegram.org/bot'+token+'/'+(opts.body instanceof FormData?'sendDocument':'sendMessage'));
  if(delivery==='timeout')throw Error('network');
  if(delivery==='rate')return Response.json({ok:false,parameters:{retry_after:91}},{status:429});
  if(delivery==='verify_error')return Response.json({ok:false},{status:403});
  return Response.json({ok:true,result:{message_id:12}});
 };
 return {handler:createIdeaAlertHandler({db,secret,fetcher}),calls};
}
test('unauthorized requests can neither read secrets nor reserve or send jobs',async()=>{
 const f=fixture();assert.equal((await f.handler(request(null))).status,401);
 assert.equal((await f.handler(request(secret+'x'))).status,401);assert.deepEqual(f.calls,[]);
});
test('restricted or stale recipients never reach Telegram',async()=>{
 const f=fixture({grant:null});const r=await f.handler(request(secret));
 assert.equal(r.status,200);assert.equal((await r.json()).suppressed,1);assert.equal(f.calls.some(([n])=>n==='fetch'),false);
});
test('alert payload contains one authenticated CIP link and never passes title, content, names or attachment URLs',async()=>{
 const payload=renderIdeaAlert({...valid,file_link:true,kind:'file',title:'Private title',description:'Private body',signed_url:'https://fixture.invalid/token',file_name:'secret.pdf'});
 const s=JSON.stringify(payload);
 assert.match(s,/cip\.gritnews\.com\.br/);assert.match(s,/#\/ideias/);assert.match(s,/protect_content/);
 assert.doesNotMatch(s,/Private title|Private body|secret\.pdf|fixture\.invalid|storage/);
 for(const chat of [-123456,'-123456','@group','1\n2',123456])assert.equal(renderIdeaAlert({...valid,chat}),null);
 assert.equal(renderIdeaAlert({...valid,protocol:'IdeiaProh-001-07122026&token=x'}),null);
});
test('reserve before posting; only declared 429 is eligible for retry, ambiguous attempts remain unknown',async()=>{
 for(const [delivery,outcome] of [['sent','sent'],['rate','rate_limited'],['timeout','unknown'],['verify_error','rejected']]){
  const f=fixture({delivery}),r=await f.handler(request(secret));
  assert.equal(r.status,200);assert.equal((await r.json())[outcome],1);
  assert.deepEqual(f.calls.map(([n])=>n),['cip_bot_config_read','cip_idea_alert_claim','cip_idea_alert_begin','fetch','cip_idea_alert_finish']);
  assert.equal(f.calls.at(-1)[1].p_result,outcome);
  if(delivery==='rate')assert.equal(f.calls.at(-1)[1].p_retry_seconds,91);
 }
});

test('original bytes require a per-file grant, type check and reauthorization before sendDocument',async()=>{
 const document=new Blob(['%PDF-1.7 fixture PDF']);assert.ok(await verifiedIdeaFile(document,'pdf'));assert.equal(await verifiedIdeaFile(document,'jpg'),null);
 let f=fixture({grant:{...valid,kind:'document'},document});
 let r=await f.handler(request(secret));assert.equal((await r.json()).sent,1);
 const last=f.calls.find(([n])=>n==='fetch')[1];assert.equal(last.document.name,valid.protocol+'.pdf');
 assert.equal(last.protect_content,'true');
 assert.deepEqual(f.calls.map(([n])=>n),['cip_bot_config_read','cip_idea_alert_claim','cip_idea_alert_begin','cip_idea_alert_document_material','download','cip_idea_alert_document_material','fetch','cip_idea_alert_finish']);
 f=fixture({grant:{...valid,kind:'document'},document,revoked:true});r=await f.handler(request(secret));
 assert.equal((await r.json()).rejected,1);assert.equal(f.calls.some(([n])=>n==='fetch'),false);
 f=fixture({grant:{...valid,kind:'document'},document:new Blob(['not-a-pdf example'])});await f.handler(request(secret));
 assert.equal(f.calls.some(([n])=>n==='fetch'),false);
});
