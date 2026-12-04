import test from 'node:test';
import assert from 'node:assert/strict';
import {completeInitialPassword} from '../../../supabase/functions/cip-admin/initial-password.mjs';
function run({pending=true,ok=true,revoked=true,password='test-password-2026'}={}){
 const calls=[];
 const args={body:{password,user_id:'ignored'},client:{rpc:async()=>({data:pending})},db:{auth:{admin:{signOut:async(token,scope)=>{assert.equal(token,'fixture');assert.equal(scope,'global');calls.push('revoke');return {error:!revoked};}}},rpc:async(name,{p_user})=>{assert.equal(name,'cip_complete_direct');assert.equal(p_user,'verified');calls.push('activate');return {}; }},authorization:'Bearer fixture',anonKey:'public-fixture',url:'http://localhost:54321',userId:'verified',reply:(status)=>status,fetch:async(url,options)=>{assert.equal(url.href,'http://localhost:54321/auth/v1/user');assert.equal(options.method,'PUT');assert.equal(options.headers.Authorization,'Bearer fixture');assert.equal(options.headers.apikey,'public-fixture');assert.deepEqual(JSON.parse(options.body),{password});calls.push('change');return {ok};}};
 return completeInitialPassword(args).then(status=>({status,calls}));
}
for(const [name,options,status,calls] of [
 ['changes own password before activation',{},200,['change','revoke','activate']],
 ['requires pending first access',{pending:false},403,[]],
 ['rejects a short password',{password:'short'},400,[]],
 ['does not activate after provider rejection',{ok:false},400,['change']],
 ['does not activate after failed revocation',{revoked:false},503,['change','revoke']]
])test(name,async()=>assert.deepEqual(await run(options),{status,calls}));
