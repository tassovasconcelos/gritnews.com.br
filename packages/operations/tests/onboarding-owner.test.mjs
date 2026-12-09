import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');

const supabasePassword='fixture-pass-private';
const action='ops-admin-accounts';
const email='owner@example.invalid';
const identity={fullName:'Pessoa Responsável',reason:'Validação pelo contrato',verified:true};
const fakeResult=()=>({ok:true,customer_id:'fixed-id',email,temporary_password:supabasePassword,expires_at:new Date(Date.now()+5*60*1000).toISOString()});
const source=entry=>build({entryPoints:[fileURLToPath(new URL('../src/'+entry,import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'owner-fixture',setup(b){
 b.onResolve({filter:/^(react(\/jsx-runtime)?|\.\/supportNavigation|\.\/request)$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='react'?'module.exports=globalThis.ownerFixture.react':a.path==='react/jsx-runtime'?'exports.jsx=exports.jsxs=globalThis.ownerFixture.react.jsx;exports.Fragment="fragment"':a.path==='./supportNavigation'? 'exports.operationPlatforms={"meu-espetinho":{name:"Meu Espetinho",origin:"https://app.example.invalid"},"sr-padeiro":{name:"Sr. Padeiro",origin:"https://bakery.example.invalid"}}':'exports.withOperationDeadline=t=>Promise.resolve(t)'}));
}}]});
const [accessBundle,clientBundle]=await Promise.all([source('NewOwnerAccess.tsx'),source('NewOperationClient.tsx')]);
const flatten=n=>!n||typeof n!=='object'?[]:[n,...[n.props?.children].flat(Infinity).flatMap(flatten)];
const visible=n=>typeof n==='string'||typeof n==='number'?String(n):n&&typeof n==='object'?[n.props?.children].flat(Infinity).map(visible).join(' '):'';
const tick=()=>new Promise(r=>setImmediate(r));
function mount(bundle){
 let i=0,states=[],effects=[],pending=[];
 const React={
  useState(initial){const k=i++;if(!(k in states))states[k]=typeof initial==='function'?initial():initial;return[states[k],v=>states[k]=typeof v==='function'?v(states[k]):v]},
  useRef(v){const k=i++;return states[k]??={current:v}},
  useEffect(fn,deps){const k=i++;const prev=effects[k];if(!prev||deps.some((a,j)=>a!==prev.deps[j]))pending.push(()=>{prev?.dispose?.();effects[k]={deps,dispose:fn()}})},
  jsx:(type,props)=>({type,props})
 };
 globalThis.ownerFixture={react:React};
 const m={exports:{}};new Function('module','exports',bundle.outputFiles[0].text)(m,m.exports);
 const render=(name,props)=>{i=0;const tree=m.exports[name](props);pending.splice(0).forEach(run=>run());return tree};
 return {render,exports:m.exports,dispose:()=>effects.forEach(e=>e?.dispose?.())};
}

test('supervised owner action requires verified identity and uses exact scoped request without sending a password',async()=>{
 const {createGritOwner,ownerAccessError}=mount(accessBundle).exports;
 const calls=[];
 const client={functions:{invoke:async(...args)=>{calls.push(args);return {data:fakeResult()}}}};
 await assert.rejects(createGritOwner(client,'draft-id',email,{...identity,verified:false}),/draft_not_ready/);
 await assert.rejects(createGritOwner(client,'draft-id',email,{...identity,reason:'   '}),/draft_not_ready/);
 assert.equal(calls.length,0);
 const r=await createGritOwner(client,'draft-id',email.toUpperCase(),identity);
 assert.deepEqual(calls[0],[action,{body:{action:'create_grit_owner',app:'meu-espetinho',scope_id:'draft-id',full_name:identity.fullName,
  identity_verified:true,reason:identity.reason,email}}]);
 assert.equal(r.customerId,'fixed-id');assert.equal(r.password,supabasePassword);
 assert.ok(r.displayUntil<=Date.now()+120000);
 assert.match(ownerAccessError(new Error('account_exists_use_link')),/já tem conta/);
 assert.doesNotMatch(ownerAccessError(new Error('erro interno não seguro')),/erro interno/);
});

test('credential has no password in the masked view; copy is explicit and reveal is reversible',async()=>{
 const view=mount(accessBundle);
 const creation=fakeResult(),copied=[];
 const old=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 Object.defineProperty(globalThis,'navigator',{value:{clipboard:{writeText:async value=>{copied.push(value)}}},configurable:true});
 let cleared=false;
 try{
  const r=()=>view.render('TemporaryOwnerAccess',{access:{customerId:creation.customer_id,email,password:creation.temporary_password,expiresAt:creation.expires_at,displayUntil:Date.now()+10000},title:'Acesso da equipe gerado',onClear:()=>{cleared=true}});
  const button=label=>flatten(r()).find(n=>n.type==='button'&&visible(n)===label);
  assert.doesNotMatch(JSON.stringify(r()),new RegExp(supabasePassword));assert.deepEqual(copied,[]);
  assert.ok(flatten(r()).some(n=>n.props.href==='https://app.example.invalid/app'));
  assert.match(visible(r()),/Acesso da equipe gerado/);
  button('Mostrar senha').props.onClick();assert.match(visible(r()),new RegExp(supabasePassword));
  button('Ocultar senha').props.onClick();assert.doesNotMatch(JSON.stringify(r()),new RegExp(supabasePassword));
  await button('Copiar senha').props.onClick();assert.deepEqual(copied,[supabasePassword]);
  await button('Copiar resumo de primeiro acesso').props.onClick();
  assert.equal(copied[1],['Primeiro acesso ao Meu Espetinho','Link: https://app.example.invalid/app',`E-mail: ${email}`,`Senha temporária: ${supabasePassword}`,'Troque a senha no primeiro acesso.','Use esta informação somente por um canal privado e seguro.'].join('\n'));
  button('Fechar e ocultar definitivamente').props.onClick();assert.ok(cleared);
 }finally{view.dispose();if(old)Object.defineProperty(globalThis,'navigator',old);else delete globalThis.navigator}
});

test('saved Meu Espetinho draft offers both paths; success uses one view and close clears it',async()=>{
 const draft={id:'draft-id',name:'Empresa fictícia',slug:'empresa-ficticia',owner_email:email,configuration:{preferences:{logoUrl:'',address:'',taxId:'',phone:''},primaryColor:'#fff000',profile:'artisan',enabled:['production']}};
 const calls=[];
 const client={rpc:async()=>({data:[draft]}),functions:{invoke:async(...args)=>{calls.push(args);return{data:fakeResult()}}}};
 const view=mount(clientBundle);
 try{
  const render=()=>view.render('NewOperationClient',{client,currentApp:'meu-espetinho',onCreated(){},onClose(){}});
  const find=predicate=>flatten(render()).find(predicate);
  render();await tick();
  assert.equal(find(n=>n.type==='button'&&visible(n)==='Criar proprietário e gerar acesso'),undefined);
  find(n=>n.type==='select'&&n.props.value==='').props.onChange({target:{value:'draft-id'}});
  assert.ok(find(n=>n.type==='button'&&visible(n)==='Criar operação em implantação'));
  find(n=>n.type==='button'&&visible(n)==='Criar proprietário e gerar acesso').props.onClick();
  assert.equal(calls.length,0);
  await find(n=>n.props.onCreate&&n.props.email===email).props.onCreate(identity);
  assert.equal(calls.length,1);
  const credential=find(n=>n.props.access?.customerId==='fixed-id');
  assert.equal(credential.props.access.email,email);
  credential.props.onClear();
  assert.equal(find(n=>n.props.access?.customerId==='fixed-id'),undefined);
  assert.match(visible(render()),/não está mais visível/);
 }finally{view.dispose()}
});
