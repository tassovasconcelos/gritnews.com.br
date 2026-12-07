import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createMuseSetup} from './handler.mjs';
import {resolveMuseKey} from '../_shared/cip-muse.mjs';
const origin='https://cip.gritnews.com.br';
const sample='synthetic-only.not-a-real-credential';
const actor='bbbbbbbb-1234-1234-9876-000000000001';
const ticket='cccccccc-1234-1234-9876-000000000001';
function setup({auth=true,info={recent:true},slot={ticket},pass=true,saved=true}={}){
 const events=[];
 const handler=createMuseSetup({origin,getCaller:()=>({
  auth:{getUser:async()=>auth?{data:{user:{id:actor}}}:{error:true}},
  rpc:async name=>{events.push(name);return {data:name.endsWith('_status')?info:slot};}
 }),probe:async({schema,input,key})=>{
  assert.match(input,/fictícia/);assert.equal(key,sample);events.push(schema?'structured':'brief');
  return pass?{ok:true,value:schema?{resumo:'Proposta sintética para arrumar caixas.'}:'Organizar caixas por tipo.'}:{ok:false,reason:'provider_credential'};
 },storeKey:async data=>{
  assert.deepEqual(data,{p_ticket:ticket,p_actor:actor,p_key:sample});
  events.push('saved');return saved;
 }});
 return {handler,events};
}
const request=(o=origin,body={key:sample})=>new Request('https://test.local',{method:'POST',headers:{origin:o,authorization:'Bearer dummy.header.token','content-type':'application/json'},body:JSON.stringify(body)});
test('only saves after both synthetic checks',async()=>{
 const {handler,events}=setup();const response=await handler(request());
 assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
 assert.deepEqual(await response.json(),{status:'activated'});
 assert.deepEqual(events,['cip_muse_setup_status','cip_muse_setup_reserve','brief','structured','saved']);
});
test('no provider calls without correct origin, access and fresh session',async()=>{
 for(const [o,args,status] of [['https://wrong.example',{},403],[origin,{auth:false},401],[origin,{info:null},403],[origin,{info:{recent:false}},403],[origin,{slot:{error:'busy'}},429]]){
  const {handler,events}=setup(args);assert.equal((await handler(request(o))).status,status);
  assert.ok(!events.includes('brief')&&!events.includes('saved'));
 }
});
test('rejects extra fields and over-size payload before reserving',async()=>{
 const {handler,events}=setup();
 for(const body of [{key:sample,attachment:'no'},{key:'x'.repeat(800)},{key:'tiny'}])assert.equal((await handler(request(origin,body))).status,400);
 assert.ok(!events.includes('cip_muse_setup_reserve'));
});
test('rejected Meta key never reaches storage or response',async()=>{
 const {handler,events}=setup({pass:false});const response=await handler(request());
 assert.equal(response.status,422);
 assert.deepEqual(await response.json(),{status:'provider_credential'});
 assert.ok(!events.includes('saved'));
});
test('cannot report activated when save failed',async()=>{
 const {handler}=setup({saved:false});assert.deepEqual(await (await handler(request())).json(),{status:'not_saved'});
});
test('runtime prefers vault key and leaves env fallback only when vault is empty',async()=>{
 const client=(data,error)=>({rpc:async()=>({data,error})});
 const fallback='alternative-synthetic-muse-key';
 assert.equal(await resolveMuseKey(client(sample),fallback),sample);
 assert.equal(await resolveMuseKey(client(null),fallback),fallback);
 assert.equal(await resolveMuseKey(client(null,true),fallback),'');
});
