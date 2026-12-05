import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import Module from 'node:module';import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url),{build}=createRequire(require.resolve('vite'))('esbuild');
const file=fileURLToPath(new URL('../src/App.tsx',import.meta.url));
const options={entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false,jsx:'automatic',packages:'external',loader:{'.css':'empty'},plugins:[{name:'operation-fixture',setup(b){
 b.onResolve({filter:/^\.\/useMobileData$/},()=>({path:'mobile-data',namespace:'fixture'}));b.onResolve({filter:/^\.\/ServiceCharge$/},()=>({path:'service',namespace:'fixture'}));
 b.onResolve({filter:/^react$/},()=>({path:'hooks',namespace:'fixture'}));b.onResolve({filter:/^\.\/cloudStore$/},()=>({path:'cloud',namespace:'fixture'}));b.onResolve({filter:/^\.\/lib\/supabase$/},()=>({path:'supabase',namespace:'fixture'}));b.onResolve({filter:/^@gritnews\/operations$/},()=>({path:'operations',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path==='mobile-data'?`export const useMobileData=()=>globalThis.__mobileSource`:path==='service'?`export const ServiceChargeSettings=()=>null;export const ServiceChargeSummary=()=>null;export const useClosingQuote=()=>({data:null,error:'',loading:false})`:path==='hooks'?`export function useState(v){const i=globalThis.__ordersCursor++;if(!(i in globalThis.__ordersState))globalThis.__ordersState[i]=typeof v==='function'?v():v;return [globalThis.__ordersState[i],n=>globalThis.__ordersState[i]=typeof n==='function'?n(globalThis.__ordersState[i]):n]}export function useRef(v){return {current:v}}export function useMemo(f){return f()}export function useEffect(){}export function useCallback(f){return f}`:path==='supabase'?`export const supabase=null;export const supabaseConfigured=false`:path==='operations'?`export const operationSection=()=>null;export const usePreferences=()=>({value:{},ready:true});export const withOperationDeadline=p=>p;export const AccessLinks=()=>null;export const SettingsPanel=()=>null;export const ReceiptOutput=()=>null;export const CatalogImport=()=>null;export const AdminAccounts=()=>null;export const TeamPanel=()=>null;export const defaultPreferences={};export const safeLogo=v=>v;export const printReceipt=async()=>{};export const loadPreferences=async()=>({});`:`export const hydrateCloudState=()=>Promise.resolve(null);export const assignOrder=()=>{};export const cloudAddProduct=()=>{};export const cloudCloseOrder=()=>{};export const cloudCreateOrder=()=>{};export const cloudChangeItem=()=>{};export const cloudUpdateCustomer=()=>{};export const cloudUpdateProduct=()=>{};export const ensureCustomer=()=>{};export const listCustomersWithCredit=()=>{};export const listOrderActivity=()=>{};export const loadOperationUsers=()=>{};export const receiveCustomerCredit=()=>{};export const setCustomerCredit=()=>{};`}));
 }}]};
const compiled=(await build(options)).outputFiles[0].text;
const mobileFile=fileURLToPath(new URL('../src/WaiterMobile.tsx',import.meta.url));
const mobileCompiled=(await build({...options,entryPoints:[mobileFile]})).outputFiles[0].text;
const mobileMod=new Module(mobileFile);mobileMod.filename=mobileFile;mobileMod.paths=Module._nodeModulePaths(fileURLToPath(new URL('../src',import.meta.url)));mobileMod._compile(mobileCompiled,mobileFile);
const mod=new Module(file);mod.filename=file;mod.paths=Module._nodeModulePaths(fileURLToPath(new URL('../src',import.meta.url)));mod._compile(compiled,file);
globalThis.location={search:'',href:'https://example.invalid/app'};globalThis.window={location:globalThis.location};globalThis.sessionStorage={getItem:()=>null};globalThis.localStorage={getItem:()=>null};
function text(node){if(node==null||typeof node==='boolean')return '';if(typeof node==='string'||typeof node==='number')return String(node);if(Array.isArray(node))return node.map(text).join('');return text(node.props?.children)}
function nodes(node,result=[]){if(node==null||typeof node!=='object')return result;if(Array.isArray(node)){node.forEach(n=>nodes(n,result));return result;}result.push(node);nodes(node.props?.children,result);return result;}
function render(){globalThis.__ordersCursor=0;return mod.exports.default({tenantId:'test',userId:'user',supportMode:true})}
test('Nova venda opens another account without retaining the selected table',()=>{
 globalThis.__ordersState=[];render();globalThis.__ordersState[0]={settings:{businessName:'Teste',address:'',whatsapp:''},products:[],orders:[{id:'mesa-1',label:'Mesa 1',status:'open',items:[],openedAt:new Date().toISOString()},{id:'mesa-2',label:'Mesa 2',status:'open',items:[],openedAt:new Date().toISOString()}]};globalThis.__ordersState[3]='sale';globalThis.__ordersState[4]='mesa-1';globalThis.__ordersState[10]='online';
 const first=render();const newSale=nodes(first).find(n=>n.type==='button'&&text(n)==='Nova venda');assert.ok(newSale);newSale.props.onClick();
 const next=render();assert.ok(nodes(next).some(n=>n.type==='button'&&text(n)==='Abrir comanda'),'The new-account form must be reachable while a table is selected');
});

test('switching from a closing table to another open account returns to product entry',()=>{
 const orders=['mesa-1','mesa-2'].map((id,i)=>({id,label:'Mesa '+(i+1),customerName:null,openedAt:new Date().toISOString(),total:22,items:[{productId:'p1',name:'Carne',qty:2,unitPrice:11}]}));
 globalThis.__mobileSource={data:{orders,products:[{id:'p1',name:'Carne',price:11,category:'Espetos'}],customers:[]},loading:false,error:'',updatedAt:'',refresh:async()=>null};globalThis.__ordersState=[];
 function mobile(){globalThis.__ordersCursor=0;return mobileMod.exports.default({client:{},tenantId:'tenant',context:{role:'attendant',businessName:'Teste'}})}
 mobile();globalThis.__ordersState[0]='order';globalThis.__ordersState[1]='mesa-1';globalThis.__ordersState[3]=true;
 const a=mobile();nodes(a.props.nav).find(n=>n.type==='button'&&text(n)==='Salão').props.onClick();
 const list=mobile();const board=nodes(list).find(n=>Array.isArray(n.props?.orders)&&typeof n.props?.onSelect==='function');assert.ok(board);assert.ok(board.props.orders.some(o=>o.id==='mesa-2'));board.props.onSelect('mesa-2');
 const next=mobile();assert.equal(text(next).includes('Confirmar recebimento e fechar'),false,'The closing form from table 1 must not remain active on table 2');assert.ok(nodes(next).some(n=>n.type==='input'&&n.props['aria-label']==='Buscar produto'));
});

test('a remotely closed account stops occupying the entry screen and other open accounts remain visible',()=>{
 globalThis.__ordersState=[];render();globalThis.__ordersState[0]={settings:{businessName:'Teste',address:'',whatsapp:''},products:[],orders:[{id:'mesa-1',label:'Mesa 1',status:'paid',items:[],openedAt:new Date().toISOString()},{id:'mesa-2',label:'Mesa 2',status:'open',items:[],openedAt:new Date().toISOString()}]};globalThis.__ordersState[3]='sale';globalThis.__ordersState[4]='mesa-1';globalThis.__ordersState[10]='online';
 const next=render();assert.ok(nodes(next).some(n=>n.type==='button'&&text(n)==='Abrir comanda'));
 const rail=nodes(next).find(n=>Array.isArray(n.props?.orders)&&typeof n.props?.onSelect==='function');assert.ok(rail);assert.deepEqual(rail.props.orders.map(o=>o.id),['mesa-2']);rail.props.onSelect('mesa-2');const selected=render();assert.ok(text(selected).includes('Mesa 2'));
});
