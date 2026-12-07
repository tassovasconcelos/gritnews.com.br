import test from 'node:test';import assert from 'node:assert/strict';import{createRequire}from'node:module';
const require=createRequire(import.meta.url),{build}=createRequire(require.resolve('vite'))('esbuild');
const result=await build({entryPoints:['src/ArtisanPOS.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'artisan-ui',setup(b){b.onResolve({filter:/^react$/},()=>({path:'react',namespace:'mock'}));b.onResolve({filter:/^react\/jsx-runtime$/},()=>({path:'jsx',namespace:'mock'}));b.onResolve({filter:/^\.\//},a=>a.importer.endsWith('ArtisanPOS.tsx')?{path:a.path,namespace:'mock'}:null);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='react'?`exports.useState=v=>{const i=globalThis.cursor++;if(!(i in globalThis.states))globalThis.states[i]=typeof v==='function'?v():v;return[globalThis.states[i],v=>globalThis.states[i]=typeof v==='function'?v(globalThis.states[i]):v]};exports.useRef=v=>{const i=globalThis.cursor++;return globalThis.states[i]??={current:v}};exports.useEffect=f=>{if(globalThis.mount)globalThis.effects.push(f)};`:a.path==='jsx'?`exports.jsx=(type,props)=>({type,props:{...props,children:[props?.children]}});exports.jsxs=exports.jsx;exports.Fragment='fragment';`:a.path==='./artisanApi'?`exports.shopCall=(...a)=>globalThis.api(...a);exports.artisanError=e=>e.message;exports.artisanMoney=String;exports.artisanQty=String;exports.artisanNumber=v=>v.trim()===''?null:Number(v.replace(',','.'));`:a.path==='./artisanForms'?`exports.text=()=>({});exports.select=()=>({});exports.decimal=()=>({});`:`exports.default=()=>null;exports.CashBrief=()=>null;`,loader:'js'}))}}]});
const m={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(require,m,m.exports);
const nodes=n=>!n||typeof n!=='object'?[]:[n,...(n.props?.children||[]).flat(Infinity).flatMap(nodes)];const text=n=>typeof n==='string'||typeof n==='number'?String(n):n&&typeof n==='object'?(n.props?.children||[]).flat(Infinity).map(text).join(' '):'';
const tick=()=>new Promise(r=>setImmediate(r));
async function mount(handler){globalThis.states=[];globalThis.effects=[];globalThis.mount=true;globalThis.sessionStorage={getItem:k=>globalThis.saved.get(k)||null,setItem:(k,v)=>globalThis.saved.set(k,v),removeItem:k=>globalThis.saved.delete(k)};globalThis.saved=new Map();globalThis.api=handler;const render=()=>{globalThis.cursor=0;return m.exports.default({client:{},scope:'tenant'})};render();globalThis.mount=false;await Promise.all(globalThis.effects.map(f=>f()));await tick();return render;}
const state={role:'cashier',products:[{id:'p',name:'Artesanal',category:'Carnes',price:40,unit:'kg',available:2}],customers:[],deliveries:[],deliveryProduct:null};
test('cashier launches weighed sale with comma decimal, avoids double click and has no management setting',async()=>{const calls=[];const render=await mount(async(c,s,a,v)=>{if(a==='state')return state;calls.push({a,v});return{id:'sale'}});let tree=render();assert.equal(text(tree).includes('Configurar entrega'),false);const quantity=nodes(tree).find(n=>n.type==='input'&&n.props.placeholder==='0,500');quantity.props.onChange({target:{value:'0,500'}});tree=render();const button=nodes(tree).find(n=>n.type==='button'&&text(n).includes('Finalizar venda'));const first=button.props.onClick();button.props.onClick();await first;await tick();assert.equal(calls.length,1);assert.equal(calls[0].v.items[0].quantity,0.5);assert.equal(calls[0].v.expected_total,20);assert.equal(calls[0].v.received,20);assert.equal(calls[0].v.profile,'retail');});
test('uncertain checkout preserves cart and repeats request identity instead of duplicating sale',async()=>{const requests=[];const render=await mount(async(c,s,a,v)=>{if(a==='state')return state;requests.push(v.request_id);if(requests.length===1)throw Error('conexão interrompida');return{id:'sale'}});nodes(render()).find(n=>n.type==='input'&&n.props.placeholder==='0,500').props.onChange({target:{value:'1'}});let tree=render();nodes(tree).find(n=>n.type==='button'&&text(n).includes('Finalizar venda')).props.onClick();await tick();tree=render();assert.equal(nodes(tree).find(n=>n.type==='input'&&n.props.placeholder==='0,500').props.value,'1');nodes(tree).find(n=>n.type==='button'&&text(n).includes('Finalizar venda')).props.onClick();await tick();assert.equal(requests.length,2);assert.equal(requests[0],requests[1]);});

test('quality CSV preserves evidence and neutralizes spreadsheet formulas',async()=>{const out=await build({entryPoints:['src/artisanExport.ts'],bundle:true,write:false,platform:'node',format:'cjs'});const mod={exports:{}};new Function('module','exports',out.outputFiles[0].text)(mod,mod.exports);const csv=mod.exports.qualityCsv([{batch_code:'=1+1',method_snapshot:{name:'Método; teste'},method_revision:1,recorded_name:'Responsável',conforming:false,evidence:'@SUM(A1:A2)',measurements:[false,3]}]);assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes('"\'=1+1"'));assert.ok(csv.includes('"\'@SUM(A1:A2)"'));assert.ok(csv.includes('"Método; teste"'));assert.ok(csv.includes('Não conforme'));assert.ok(csv.includes('[false,3]'));});

test('recipe shortcut filters destinations and drafts copy only mutable fields',async()=>{
 const out=await build({entryPoints:['src/artisanRecipeEditor.ts'],bundle:true,write:false,platform:'node',format:'cjs'});const mod={exports:{}};new Function('module','exports',out.outputFiles[0].text)(mod,mod.exports);
 const {recipeDraft,eligibleRecipeProducts}=mod.exports;
 const origin={id:'r1',product_id:'p1',productName:'Carne',revision:2,yield_quantity:1,labor_cost:2,overhead_cost:3,target_margin:null,instructions:'Ordem original',components:[{id:'row1',material_id:'m1',quantity:1,unit:'kg'}]};
 const draft=recipeDraft(origin,'clone');
 assert.equal(draft.id,undefined);assert.equal(draft.product_id,'');assert.equal(draft.source_recipe_id,'r1');
 assert.deepEqual(eligibleRecipeProducts([{id:'p1'},{id:'p2'},{id:'p3'}],[origin,{id:'r2',product_id:'p2'}],draft).map(x=>x.id),['p3']);
 draft.components[0].quantity='5';assert.equal(origin.components[0].quantity,1);
 assert.equal(recipeDraft(origin,'edit').expected_recipe_revision,2);
});

test('workshop: clone waits for destination and review, then sends only independent draft data',async()=>{
 const out=await build({entryPoints:['src/ArtisanWorkspace.tsx'],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',plugins:[{name:'workshop-interaction',setup(b){
  b.onResolve({filter:/^react$/},()=>({path:'react',namespace:'fixture'}));
  b.onResolve({filter:/^react\/jsx-runtime$/},()=>({path:'jsx',namespace:'fixture'}));
  b.onResolve({filter:/^\.(\/artisanApi|\/ArtisanFields|\/ArtisanImportReview|\/artisan\.css)$/},a=>({path:a.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='react'? `
   exports.useState=v=>{const i=globalThis.cursor++;if(!(i in globalThis.states))globalThis.states[i]=typeof v==='function'?v():v;return[globalThis.states[i],v=>globalThis.states[i]=typeof v==='function'?v(globalThis.states[i]):v]};
   exports.useRef=v=>{const i=globalThis.cursor++;return globalThis.states[i]??={current:v}};
   exports.useEffect=f=>{if(globalThis.mount)globalThis.effects.push(f)};exports.lazy=()=>()=>null;exports.Suspense=()=>null;
  `:a.path==='jsx'?`exports.jsx=(type,props)=>({type,props:{...props,children:[props?.children]}});exports.jsxs=exports.jsx;exports.Fragment='fragment';`:a.path==='./artisanApi'?`exports.artisanCall=(...a)=>globalThis.api(...a);exports.artisanError=e=>e.message;exports.artisanMoney=String;exports.artisanQty=String;exports.artisanNumber=v=>v.trim()===''?null:Number(v.replace(',','.'));`:`exports.default=()=>null;`}));
 }}]});
 const mod={exports:{}};new Function('require','module','exports',out.outputFiles[0].text)(require,mod,mod.exports);
 const recipe={id:'r1',product_id:'p1',productName:'Espetinho de teste',unit:'kg',revision:2,yield_quantity:1,labor_cost:2,overhead_cost:1,cost:{unitCost:8},components:[{id:'legacy-item',material_id:'m1',name:'Carne',unit:'kg',quantity:1}]};
 const rowData={today:'2026-12-07',products:[{id:'p1',name:'Origem',measure_unit:'kg'},{id:'p2',name:'Destino',measure_unit:'un'}],recipes:[recipe],materials:[{id:'m1',name:'Carne'}],batches:[]};
 const calls=[];
 Object.assign(globalThis,{states:[],effects:[],mount:true,location:{search:''},document:{activeElement:null},
  saved:new Map(),sessionStorage:{getItem:k=>globalThis.saved.get(k)||null,setItem:(k,v)=>globalThis.saved.set(k,v),removeItem:k=>globalThis.saved.delete(k)},
  api:async(c,s,a,v)=>a==='state'?rowData:a==='performance'?{costs:[],quality:{records:0},methods:[],checks:[]}: (calls.push({s,a,v}),{id:'new-id'})});
 const render=()=>{globalThis.cursor=0;return mod.exports.default({client:{},scope:'test-tenant'})};
 const find=(predicate)=>nodes(render()).find(predicate);
 const button=s=>find(n=>n.type==='button'&&text(n).includes(s));
 const fields=()=>find(n=>n.props?.fields?.some(f=>f.key==='product_id'));
 render();globalThis.mount=false;await Promise.all(globalThis.effects.map(f=>f()));await tick();
 button('Fichas técnicas').props.onClick();
 button('Clonar ficha').props.onClick();
 assert.equal(button('Criar ficha independente').props.disabled,true);
 let f=fields();assert.deepEqual(f.props.fields.find(x=>x.key==='product_id').options,[{value:'p2',label:'Destino'}]);
 f.props.onChange({...f.props.value,product_id:'p2'});f=fields();
 assert.equal(f.props.value.yield,''); // Different output units are not silently reused.
 f.props.onChange({...f.props.value,yield:'4'});await tick();
 const form=()=>find(n=>n.type==='form');
 form().props.onSubmit({preventDefault(){}});await tick();assert.equal(calls.length,0);
 find(n=>n.type==='input'&&n.props.type==='checkbox'&&'checked'in n.props).props.onChange({target:{checked:true}});
 assert.equal(button('Criar ficha independente').props.disabled,false);
 form().props.onSubmit({preventDefault(){}});await tick();
 assert.equal(calls.length,1);assert.equal(calls[0].v.recipe_intent,'clone');assert.equal(calls[0].v.product_id,'p2');assert.equal(calls[0].v.source_recipe_id,'r1');
 assert.equal(calls[0].v.id,undefined);assert.equal(calls[0].v.source_name,undefined);assert.equal(calls[0].v.yield,4);assert.equal(recipe.yield_quantity,1);
});
