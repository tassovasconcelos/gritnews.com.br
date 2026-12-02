import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import Module from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{build}=createRequire(require.resolve('vite'))('esbuild');
const file=fileURLToPath(new URL('../../../packages/operations/src/ManagedAccounts.tsx',import.meta.url));
const compiled=(await build({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false,jsx:'automatic',packages:'external',plugins:[{name:'gate-state',setup(b){b.onResolve({filter:/^react$/},()=>({path:'gate-hooks',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export function useState(v){return [v==='checking'?'required':v,(next)=>globalThis.__gateStates?.push(next)]}export function useRef(v){return {current:v}}export function useEffect(fn){globalThis.__gateEffects?.push(fn)}"}));}}]})).outputFiles[0].text;
const mod=new Module(file);mod.filename=file;mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('../src',import.meta.url)));mod._compile(compiled,file);
globalThis.location={pathname:'/app',search:'?mode=waiter&operation_scope=tenant'};
test('a confirmed password change is successful even when the old refresh token has been revoked',async()=>{
 const calls=[];const client={functions:{invoke:async(name,{body})=>{calls.push(body.action);return{data:{ok:true},error:null}}},auth:{refreshSession:async()=>{calls.push('refresh');return {error:new Error('Invalid Refresh Token: Refresh Token Not Found')}},signOut:async(options)=>{calls.push(['logout',options]);return {error:null}}}};
 const screen=mod.exports.ManagedPasswordGate({client,children:null});const result=await screen.props.client.auth.updateUser({password:'test-only-password-not-an-account'});
 assert.equal(result.error,null);assert.equal(calls.includes('refresh'),false);assert.deepEqual(calls,["complete",['logout',{scope:'local'}]]);
});
test('failure to save the password never reports success or signs the user out',async()=>{
 let logout=0;const client={functions:{invoke:async()=>({data:{error:'temporary_login_required'},error:null})},auth:{signOut:async()=>{logout++;return {error:null}}}};
 const screen=mod.exports.ManagedPasswordGate({client,children:null});const result=await screen.props.client.auth.updateUser({password:'test-only-password-not-an-account'});
 assert.ok(result.error);assert.equal(logout,0);
});
test('logout failure after a confirmed save does not ask the user to submit the same password again',async()=>{
 let saves=0;const client={functions:{invoke:async()=>{saves++;return {data:{ok:true},error:null}}},auth:{signOut:async()=>{throw new Error('Invalid Refresh Token: Refresh Token Not Found')}}};
 const screen=mod.exports.ManagedPasswordGate({client,children:null});const result=await screen.props.client.auth.updateUser({password:'test-only-password-not-an-account'});
 assert.equal(result.error,null);assert.equal(saves,1);
});
test('a revoked token before saving requests login and never claims the password was saved',async()=>{
 const client={functions:{invoke:async()=>{throw new Error('Invalid Refresh Token: Refresh Token Not Found')}},auth:{signOut:async()=>{throw new Error('must not sign out on an unconfirmed save')}}};
 const screen=mod.exports.ManagedPasswordGate({client,children:null});const result=await screen.props.client.auth.updateUser({password:'test-only-password-not-an-account'});
 assert.match(result.error.message,/sessão expirou/);assert.doesNotMatch(result.error.message,/Invalid Refresh Token/);
});

test('a revoked session opens reauthentication instead of an indefinite security error',async()=>{
 globalThis.__gateEffects=[];globalThis.__gateStates=[];globalThis.window={addEventListener(){},removeEventListener(){}};
 const client={auth:{getSession:async()=>({data:{session:null},error:{code:'refresh_token_not_found',message:'Invalid Refresh Token: Refresh Token Not Found'}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}};
 mod.exports.ManagedPasswordGate({client,children:null});const cleanup=globalThis.__gateEffects[0]();await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(globalThis.__gateStates,['login']);cleanup();delete globalThis.__gateEffects;delete globalThis.__gateStates;
});
