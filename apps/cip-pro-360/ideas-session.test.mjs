import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('ideas-app.mjs',import.meta.url),'utf8')
 .replace(/^import [^\n]+\n/gm,'');
const later=()=>{
 let resolve;const promise=new Promise(r=>{resolve=r;});
 return {promise,resolve};
};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
class Element{
 events={};children=[];selected=[];named={};files=[];
 hidden=false;open=false;value='';textContent='';disabled=false;isConnected=true;
 constructor(id){this.id=id;this.elements={namedItem:name=>this.named[name]??=new Element(name)};}
 addEventListener(type,callback){(this.events[type]??=[]).push(callback);}
 fire(type,event={}){return Promise.all((this.events[type]??[]).map(fn=>fn({preventDefault(){},currentTarget:this,...event})));}
 querySelector(sel){return this.selected[sel]??=new Element(sel);}
 setAttribute(){}
 removeAttribute(){}
 focus(){}
 reset(){for(const field of Object.values(this.named))field.value='';}
 append(...list){this.children.push(...list);}
 replaceChildren(...list){for(const child of this.children)child.isConnected=false;this.children=list;}
}
const person='author-fixture';
const row={id:'13000000-0000-0000-0000-000000000001',title:'Ideia fictícia',protocol:'IdeiaProh-412-07122026',stage:'recebida',created_at:'2026-12-07T00:00:00Z'};
async function fixture({historyResult=Promise.resolve({data:[row]}),accessResult=Promise.resolve({data:true}),microphone}={}){
 const dom=new Map(),store=new Map(),request={};
 const node=id=>{if(!dom.has(id))dom.set(id,new Element(id));return dom.get(id);};
 const form=node('#idea'),operation=form.elements.namedItem('company');
 Object.defineProperty(operation,'options',{get(){return this.children;}});
 const login=node('#login'),history=node('#history'),status=node('#status');
 let notify,session={user:{id:person}},museResets=0;
 const response={eq(){return this;},order(){return this;},limit(){return historyResult;}};
 const db={auth:{
  async getSession(){return {data:{session}};},
  async signOut(){session=null;notify('SIGNED_OUT',null);return {error:null};},
  onAuthStateChange(cb){notify=cb;},
 },rpc:async(name)=>name==='cip_needs_initial_password'?{data:false}:name==='cip_idea_group_role'?{data:'superadm'}:name==='cip_can_access'?accessResult:{data:true},
 from:()=>({select:()=>response,insert:()=>({select:()=>({single:()=>request.insert??Promise.resolve({data:row})})})})};
 const document={querySelector:node,createElement:tag=>new Element(tag)};
 const sessionStorage={setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k),removeItem:k=>store.delete(k)};
 runInNewContext(source,{document,navigator:{onLine:true,mediaDevices:microphone?{getUserMedia:()=>microphone}:undefined},
  sessionStorage,location:{search:''},URLSearchParams,URL,clearTimeout,setTimeout,addEventListener(){},matchMedia(){return {matches:false};},
  MediaRecorder: class {},
  Option:class{constructor(label,value){this.label=label;this.value=value;}},
  mountIdeasShell:()=>({sync(){},select(){}}),mountMuseSetup:()=>({reset(){museResets++;},load(){}}),createClient:()=>db
 },{filename:'ideas-app.mjs'});
 await flush();
 return {node,form,history,login,status,store,request,db,get museResets(){return museResets;},
  signOut:()=>{session=null;notify('SIGNED_OUT',null);}};
}
test('a sign-out event clears the private screen, local draft and sensitive panels immediately',async()=>{
 const f=await fixture();
 assert.equal(f.form.hidden,false);assert.equal(f.history.querySelector('ul').children[0].children[0].textContent,row.title);
 f.form.elements.namedItem('description').value='Apenas um rascunho fictício todos os dias.';
 await f.form.fire('input');
 assert.ok(f.store.get('cip-ideas-draft:'+person));
 const before=f.museResets;
 f.signOut();
 assert.equal(f.form.hidden,true);assert.equal(f.history.hidden,true);assert.equal(f.login.hidden,false);
 assert.equal(f.form.elements.namedItem('description').value,'');assert.equal(f.node('#idea-management').hidden,true);
 assert.equal(f.node('#receipt-id').textContent,'');assert.equal(f.node('#receipt-date').textContent,'');
 assert.equal(f.store.has('cip-ideas-draft:'+person),false);assert.ok(f.museResets>before);
 assert.equal(f.history.querySelector('ul').children.some(item=>item.children?.some(n=>n.textContent===row.title)),false);
});
test('late access, history, and submission responses cannot repopulate a signed-out screen',async()=>{
 const access=later(), first=await fixture({accessResult:access.promise});
 first.signOut();access.resolve({data:true});await flush();
 assert.equal(first.form.hidden,true);assert.equal(first.node('#management-tab').hidden,true);
 const history=later(), submission=later(),f=await fixture({historyResult:history.promise});
 f.form.elements.namedItem('description').value='Apenas um rascunho fictício todos os dias.';
 f.request.insert=submission.promise;
 const sending=f.form.fire('submit');
 f.signOut();history.resolve({data:[row]});submission.resolve({data:row});await sending;await flush();
 assert.equal(f.history.hidden,true);assert.equal(f.node('#receipt').hidden,true);assert.equal(f.node('#receipt-id').textContent,'');
 assert.equal(f.status.textContent,'Entre com sua conta do CIP.');
});
test('permission arriving for the microphone after sign-out immediately releases it',async()=>{
 const m=later(),f=await fixture({microphone:m.promise});let stop=0;
 const listening=f.node('#voice-start').fire('click');
 f.signOut();m.resolve({getTracks:()=>[{stop(){stop++;}}]});await listening;
 assert.equal(stop,1);assert.equal(f.node('#voice-preview').hidden,true);
});
test('explicit renewal retains only the account-scoped draft, never visible to the login screen',async()=>{
 const f=await fixture();
 f.form.elements.namedItem('description').value='Rascunho reservado para o mesmo colaborador.';
 await f.node('#renew-ideas-session').fire('click');
 assert.equal(f.form.hidden,true);assert.equal(f.form.elements.namedItem('description').value,'');
 assert.equal(JSON.parse(f.store.get('cip-ideas-draft:'+person)).fields.description,'Rascunho reservado para o mesmo colaborador.');
});
