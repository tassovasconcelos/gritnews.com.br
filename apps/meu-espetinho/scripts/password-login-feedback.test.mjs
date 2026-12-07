import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {passwordLoginMessage} from '../src/lib/passwordLoginMessage.ts';

test('password feedback maps rate limits and hides provider details',()=>{
 assert.match(passwordLoginMessage({status:429,message:'private provider detail'}),/Muitas tentativas/);
 assert.match(passwordLoginMessage({code:'over_request_rate_limit'},true),/Muitas tentativas/);
 assert.equal(passwordLoginMessage({code:'invalid_credentials'},true),passwordLoginMessage({code:'email_not_confirmed'},true));
 assert.doesNotMatch(passwordLoginMessage({code:'email_not_confirmed',message:'private account detail'},true),/private|email_not_confirmed/);
 assert.match(passwordLoginMessage({status:503}),/Não foi possível conectar/);
 assert.match(passwordLoginMessage(new Error('raw exception'),true,true),/Não foi possível conectar/);
});

for(const [file,handler,afterAuth] of [['Admin.tsx','authenticate','loadAccess'],['AppGate.tsx','login','loadContext']]){
 test(file+' ignores duplicate submission and releases the lock after rate limit and transport failure',async()=>{
  const source=readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
  const start=source.indexOf(' async function '+handler+'(');
  const end=source.indexOf('\n }',start)+3;
  assert.ok(start>=0&&end>start);
  const fn=stripTypeScriptTypes(source.slice(start,end));
  const callState={calls:0,busy:[],messages:[],sessions:[],resolved:[]};
  const loginInFlight={current:false};
  let respond;
  const supabase={auth:{signInWithPassword:()=>{callState.calls++;return respond()}}};
  const submit=new Function('supabase','loginInFlight','setBusy','setMsg','setSession',afterAuth,'FormData','passwordLoginMessage',
    fn+'\nreturn '+handler)(supabase,loginInFlight,v=>callState.busy.push(v),v=>callState.messages.push(v),
    v=>callState.sessions.push(v),async v=>callState.resolved.push(v),class {get(k){return k==='email'?'test@example.invalid':'temporary-fixture-password'}},passwordLoginMessage);
  const event={preventDefault(){},currentTarget:{}};
  let finish;
  respond=()=>new Promise(r=>{finish=r});
  const pending=submit(event);await submit(event);
  assert.equal(callState.calls,1);
  finish({error:{status:429,message:'raw provider error'},data:{session:null}});
  await pending;assert.match(callState.messages.at(-1),/Muitas tentativas/);assert.equal(loginInFlight.current,false);
  respond=()=>Promise.reject(new TypeError('network detail'));
  await submit(event);assert.match(callState.messages.at(-1),/Não foi possível conectar/);
  assert.deepEqual(callState.busy,[true,false,true,false]);
  const session={user:{id:'mock-user'}};
  respond=()=>Promise.resolve({data:{session},error:null});
  await submit(event);assert.deepEqual(callState.sessions,[session]);assert.deepEqual(callState.resolved,['mock-user']);
 });
}
