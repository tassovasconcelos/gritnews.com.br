import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {inspectOnboardingLogo,ONBOARDING_LOGO_LIMIT} from '../src/onboardingLogo.ts';
const require=createRequire(import.meta.url);
const {build}=require('esbuild');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUxoAAAAASUVORK5CYII=','base64');
const image=new File([png],'marca.png',{type:'image/png'});

test('validates PNG, JPEG and WebP file signatures and rejects mismatched or oversized input',async()=>{
 assert.equal((await inspectOnboardingLogo(image)).extension,'png');
 assert.equal((await inspectOnboardingLogo(new File([Buffer.from([255,216,255,224])],'marca.jpg'))).type,'image/jpeg');
 assert.equal((await inspectOnboardingLogo(new File([Buffer.from('RIFF1234WEBPVP8L')],'marca.webp',{type:'image/webp'}))).extension,'webp');
 await assert.rejects(inspectOnboardingLogo(new File([png],'marca.jpg',{type:'image/jpeg'})),/logo_file_type/);
 await assert.rejects(inspectOnboardingLogo(new File(['<svg></svg>'],'marca.svg',{type:'image/svg+xml'})),/logo_file_type/);
 await assert.rejects(inspectOnboardingLogo(new File([new Uint8Array(ONBOARDING_LOGO_LIMIT+1)],'marca.png',{type:'image/png'})),/logo_file_size/);
});

const viewBundle=await build({entryPoints:[fileURLToPath(new URL('../src/NewOperationClient.tsx',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'operation-fixture',setup(b){
 b.onResolve({filter:/^(react(\/jsx-runtime)?|\.\/supportNavigation|\.\/request)$/},a=>({path:a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='react'?'module.exports=globalThis.onboardFixture.react':a.path==='react/jsx-runtime'?'exports.jsx=exports.jsxs=globalThis.onboardFixture.react.jsx;exports.Fragment="fragment"':a.path==='./supportNavigation'? 'exports.operationPlatforms={"meu-espetinho":{name:"Meu Espetinho",origin:"https://app.example.invalid"},"sr-padeiro":{name:"Sr. Padeiro",origin:"https://bakery.example.invalid"}}':'exports.withOperationDeadline=t=>Promise.resolve(t)'}));
}}]});

const rows=n=>!n||typeof n!=='object'?[]:[n,...[n.props?.children].flat(Infinity).flatMap(rows)];
const visible=n=>typeof n==='string'||typeof n==='number'?String(n):n&&typeof n==='object'?[n.props?.children].flat(Infinity).map(visible).join(' '):'';
const tick=()=>new Promise(r=>setImmediate(r));
async function mount(client,draftApp='meu-espetinho'){
 let i=0,states=[],effects=[],pending=[];
 const React={
  useState(initial){const k=i++;if(!(k in states))states[k]=typeof initial==='function'?initial():initial;return[states[k],v=>states[k]=typeof v==='function'?v(states[k]):v]},
  useRef(v){const k=i++;return states[k]??={current:v}},
  useEffect(fn,deps){const k=i++;const prev=effects[k];if(!prev||deps.some((a,j)=>a!==prev.deps[j]))pending.push(()=>{prev?.dispose?.();effects[k]={deps,dispose:fn()}})},
  jsx:(type,props)=>({type,props})
 };
 globalThis.onboardFixture={react:React};
 const m={exports:{}};new Function('module','exports',viewBundle.outputFiles[0].text)(m,m.exports);
 const render=()=>{i=0;const tree=m.exports.NewOperationClient({client,currentApp:draftApp,onCreated(){},onClose(){}});pending.splice(0).forEach(run=>run());return tree};
 render();await tick();render();
 return {render,dispose:()=>effects.forEach(e=>e?.dispose?.())};
}
const event={preventDefault(){}};
const model=find=>find(n=>n.type==='select'&&rows(n).some(r=>r.type==='option'&&r.props.value==='hybrid'));
const form=find=>find(n=>n.type==='form');

test('combined preset remains editable; save reserves before upload, and retries linking the same object',async()=>{
 const operations=[];let failLink=true;
 const client={
  rpc(_rpc,args){const {a,s,v}=args;if(a==='list')return Promise.resolve({data:[]});
   operations.push([a,s,v]);
   if(v.logoObjectPath&&failLink){failLink=false;return Promise.resolve({error:{message:'unavailable'}})}
   return Promise.resolve({data:{id:s,app:'meu-espetinho'}})},
  storage:{from(bucket){assert.equal(bucket,'operation-logos');return{
   upload(path,file,o){operations.push(['upload',path,file,o]);return Promise.resolve({error:null})},
   getPublicUrl(path){return {data:{publicUrl:'https://storage.example.invalid/'+path}}}
  }}}
 };
 const view=await mount(client);
 try{
  const find=predicate=>rows(view.render()).find(predicate);
  assert.equal(find(n=>n.type==='input'&&n.props.type==='url'),undefined);
  model(find).props.onChange({target:{value:'hybrid'}});
  let label=find(n=>n.type==='label'&&visible(n).includes('Relatórios'));
  const checkbox=rows(label).find(n=>n.type==='input');
  assert.equal(checkbox.props.checked,true);checkbox.props.onChange({target:{checked:false}});
  find(n=>n.type==='input'&&n.props.id==='oh-client-logo').props.onChange({target:{files:[image]}});
  await tick();view.render();find(n=>n.type==='img').props.onLoad();
  await form(find).props.onSubmit(event);
  assert.deepEqual(operations.map(x=>x[0]),['save','upload','save']);
  assert.match(operations[1][1],new RegExp('^meu-espetinho/'+operations[0][1]+'/[a-f0-9-]+\\.png$'));
  assert.deepEqual(operations[2][2].enabled,['bar','production','shop','cash','customers']);
  assert.equal(operations[2][2].logoObjectPath,operations[1][1]);
  assert.equal(find(n=>n.type==='button'&&visible(n).includes('Criar operação')),undefined);
  await form(find).props.onSubmit(event);
  assert.deepEqual(operations.map(x=>x[0]),['save','upload','save','save']);
  assert.equal(operations[3][2].logoObjectPath,operations[1][1]);
  assert.ok(find(n=>n.props?.role==='status'&&visible(n).includes('logo salvos')));
  assert.ok(find(n=>n.type==='button'&&visible(n)==='Remover logo'));
  find(n=>n.type==='button'&&visible(n)==='Remover logo').props.onClick();
  await form(find).props.onSubmit(event);
  assert.equal(operations[4][2].logoUrl,'');
  assert.equal(operations[4][2].logoObjectPath,undefined);
 }finally{view.dispose()}
});

test('duplicate slug offers the matching draft, preserving its UUID and module choices',async()=>{
 const calls=[];
 const draft={id:'matching-draft',name:"Biruka's",slug:'birukas',owner_email:null,configuration:{preferences:{logoUrl:'',address:'',taxId:'',phone:''},primaryColor:'#fff000',profile:'artisan',enabled:['production','shop','cash']}};
 const client={rpc(_rpc,{a,s,v}){if(a==='list')return Promise.resolve({data:[draft]});calls.push({s,v});return s===draft.id?Promise.resolve({data:{id:s,app:'meu-espetinho'}}):Promise.resolve({error:{code:'23505',message:'grit_draft_slug_exists'}})}};
 const view=await mount(client);
 try{
  const find=predicate=>rows(view.render()).find(predicate);
  find(n=>n.type==='input'&&n.props.placeholder?.includes('Espetinho')).props.onChange({target:{value:"Biruka's"}});
  find(n=>n.type==='input'&&n.props.pattern).props.onChange({target:{value:'birukas'}});
  await form(find).props.onSubmit(event);
  find(n=>n.type==='button'&&visible(n).includes('Retomar rascunho de')).props.onClick();
  assert.equal(model(find).props.value,'artisan');
  await form(find).props.onSubmit(event);
  assert.equal(calls[1].s,draft.id);
  assert.deepEqual(calls[1].v.enabled,draft.configuration.enabled);
 }finally{view.dispose()}
});

test('Sr Padeiro retains its existing URL and homologation form',async()=>{
 const view=await mount({rpc(){return Promise.resolve({data:[]})}},'sr-padeiro');
 try{
  const tree=rows(view.render());
  assert.ok(tree.some(n=>n.type==='input'&&n.props.type==='url'));
  assert.ok(tree.some(n=>n.type==='button'&&visible(n)==='Criar homologação'));
  assert.ok(!tree.some(n=>n.type==='input'&&n.props.type==='file'));
 }finally{view.dispose()}
});
