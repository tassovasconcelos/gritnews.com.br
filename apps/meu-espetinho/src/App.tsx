import TableTransfer, {moveOrderTable} from './TableTransfer';
import OpenAccountActions, {changeOpenAccount, type OpenAccountChange} from './OpenAccountActions';
import OperationFeatures,{useOperationFeatures,moduleForScreen} from './OperationFeatures';
import {lazy,Suspense} from 'react';
const ArtisanPOS=lazy(()=>import('./ArtisanPOS'));
const ArtisanWorkspace=lazy(()=>import('./ArtisanWorkspace'));
import CashControl,{CashBrief} from './CashControl';
import './navigation-refinement.css';
import {FriendsPrices,OrderPriceTable,ItemCorrection,ItemCorrectionHistory} from './CatalogTools';
import {extraCall} from './extraApi';
import PartialPrintButton from './PartialPrintButton';
import {ExtraSettings,ClosedAccountEdits} from './OperationExtras';
import {PartialPayment} from './PartialPayments';
import {accountCall} from './accountApi';
import OpenOrders from './OpenOrders';
import {ServiceChargeSettings,ServiceChargeSummary,useClosingQuote} from './ServiceCharge';
import OperationTeam from './OperationTeam';
import CategoryPanel from './CategoryPanel';
import {experienceUrl,mobileCall,mobileChangeItem,mobileError,itemRequestRejected} from './mobileApi';
import { operationAccess } from './operationAccess';
import {operationSection} from '@gritnews/operations';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Check, CreditCard, Edit3, Package, Plus, Receipt, Save, Search, Settings, ShoppingBasket, ShoppingCart, Store, UserCog, Users, WalletCards, X } from 'lucide-react';
import { loadState, saveState, type AppState, type Order, type OrderSource, type Product } from './store';
import { assignOrder, cloudCloseOrder, cloudCreateOrder, cloudUpdateCustomer, ensureCustomer, hydrateCloudState, listCustomersWithCredit, listOrderActivity, loadOperationUsers, receiveCustomerCredit, setCustomerCredit, type CustomerCredit, type OperationUser, type SeatSummary } from './cloudStore';
import { CatalogImport, SettingsPanel, ReceiptOutput, usePreferences, AccessLinks } from '@gritnews/operations';
import { supabase } from './lib/supabase';
import ShoppingList from './ShoppingList';
import FiscalPanel from './FiscalPanel';

const money=(v:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(v);
const total=(o:Order)=>o.status==='paid'&&o.total!=null?Number(o.total):o.items.reduce((s,i)=>s+i.qty*i.unitPrice,0);
type Screen='dashboard'|'sale'|'orders'|'products'|'shopping'|'customers'|'users'|'reports'|'settings'|'fiscal'|'cash'|'production'|'shop';
type PaymentMethod='cash'|'pix'|'credit_card'|'debit_card'|'other'|'fiado';
type Props={tenantId:string;userId:string;supportMode?:boolean};
type ProductForm={traceable?:boolean;originalStock:number;happyHour:boolean;promoPrice:string;id:string|null;name:string;price:string;cost:string;stockQty:string;category:string;description:string;imageUrl:string;active:boolean};
const blankProduct=():ProductForm=>({originalStock:0,happyHour:false,promoPrice:'',id:null,name:'',price:'',cost:'',stockQty:'0',category:'Espetinhos',description:'',imageUrl:'',active:true});

export default function App({tenantId,userId,supportMode=false}:Props){
 const operationMode=new URLSearchParams(window.location.search).get('mode') as 'waiter'|'sales'|null;
 const requestedSection=new URLSearchParams(location.search).get('section');
 const initialScreen:Screen=(['production','shop','cash'].includes(requestedSection||'')?requestedSection as Screen:(operationSection('meu-espetinho',requestedSection) as Screen|null))||(operationMode==='waiter'?'orders':operationMode==='sales'?'sale':'dashboard');
 const[state,setState]=useState<AppState>(()=>loadState());
 const[mutationBusy,setMutationBusy]=useState(false);
 const[operationMessage,setOperationMessage]=useState('');
 const mutationLock=useRef(false);
 const pendingItem=useRef<{orderId:string;productId:string;delta:number;requestId:string}|null>(null);
 const selectedOrder=useRef<string|null>(null);
 const[screen,setScreen]=useState<Screen>('orders');
 const[activeOrderId,setActiveOrderId]=useState<string|null>(null);
 const[productForm,setProductForm]=useState<ProductForm>(()=>blankProduct());
 const[productQuery,setProductQuery]=useState('');
 const[categoryFilter,setCategoryFilter]=useState('Todos');
 const[paymentMethod,setPaymentMethod]=useState<PaymentMethod>('pix');
 const[lastReceipt,setLastReceipt]=useState<{order:Order;paymentMethod:PaymentMethod;paymentSummary?:string}|null>(null);
 const[cloudStatus,setCloudStatus]=useState<'loading'|'online'|'cache'>('loading');
 const[customers,setCustomers]=useState<CustomerCredit[]>([]);
 const[team,setTeam]=useState<OperationUser[]>([]);
 const[seats,setSeats]=useState<SeatSummary>({activeUsers:1,includedUsers:3,extraUsers:0,extraMonthlyAmount:0});
 const[orderMode,setOrderMode]=useState<OrderSource>('table');
 const[tableNo,setTableNo]=useState('');
 const[customerName,setCustomerName]=useState('');
 const[customerPhone,setCustomerPhone]=useState('');
 const[freeLabel,setFreeLabel]=useState('');
 const[newCustomer,setNewCustomer]=useState({name:'',phone:''});
 const[editingCustomer,setEditingCustomer]=useState<CustomerCredit|null>(null);
 const[activity,setActivity]=useState<any[]>([]);
 const[waiveService,setWaiveService]=useState(false);
 const webDataVersion=useRef(0);
 const persist=(next:AppState)=>{webDataVersion.current++;setState(next);saveState(next)};
 const refreshCustomers=()=>listCustomersWithCredit(tenantId).then(setCustomers).catch(()=>{});
 const refreshTeam=()=>loadOperationUsers(tenantId).then(r=>{setTeam(r.users);setSeats(r.summary)}).catch(()=>{});
 const currentRole=supportMode?'manager':team.find(u=>u.userId===userId&&u.active)?.role||'attendant';
 const access=operationAccess(currentRole,operationMode);
 const features=useOperationFeatures(supabase,tenantId);
 const featureProfileApplied=useRef(false);
 useEffect(()=>{if(features.data&&!featureProfileApplied.current){featureProfileApplied.current=true;if(!requestedSection&&features.data.business_profile==='artisan'&&access.manager)setScreen('production');}},[features.data]);
 const canManageUsers=access.manager&&!access.waiter;
 const canSettle=access.canSettle;
 const waiterMode=access.waiter;
 const isOwner=currentRole==='owner'||supportMode;
 const operationPrefs=usePreferences(supabase,'meu-espetinho',tenantId,{businessName:state.settings.businessName,address:state.settings.address,phone:state.settings.whatsapp,logoUrl:state.settings.logoUrl||''});
 const activeStaff=team.filter(u=>u.active);
 const markCloudError=()=>setCloudStatus('cache');

 useEffect(()=>{let mounted=true;Promise.all([hydrateCloudState(tenantId,{seed:false}),listCustomersWithCredit(tenantId),loadOperationUsers(tenantId)]).then(([next,clientList,staff])=>{if(!mounted)return;if(next){setState(next);saveState(next);setScreen(supportMode||staff.users.some(u=>u.userId===userId&&['owner','manager'].includes(u.role))?initialScreen:staff.users.some(u=>u.userId===userId&&u.role==='cashier')?(['shop','cash'].includes(initialScreen)?initialScreen:'sale'):'orders');setCloudStatus('online')}else setCloudStatus('cache');setCustomers(clientList);setTeam(staff.users);setSeats(staff.summary)}).catch(()=>mounted&&setCloudStatus('cache'));return()=>{mounted=false}},[tenantId]);

 useEffect(()=>{if(!access.screens.includes(screen))setScreen(access.screens[0])},[currentRole,operationMode,screen]);

 useEffect(()=>{let active=true;const update=()=>{if(document.visibilityState!=='visible'||mutationLock.current)return;const version=webDataVersion.current;void hydrateCloudState(tenantId,{seed:false}).then(next=>{if(active&&next&&!mutationLock.current&&version===webDataVersion.current){webDataVersion.current++;setState(next);saveState(next)}})};const timer=setInterval(update,30000);window.addEventListener('focus',update);return()=>{active=false;clearInterval(timer);window.removeEventListener('focus',update)}},[tenantId]);

 const openOrders=state.orders.filter(o=>o.status==='open').sort((a,b)=>Number(!!b.closeRequestedAt)-Number(!!a.closeRequestedAt));
 const paidOrders=state.orders.filter(o=>o.status==='paid');
 const revenue=paidOrders.reduce((s,o)=>s+total(o),0);
 const activeOrder=state.orders.find(o=>o.id===activeOrderId&&o.status==='open')||null;
 const quote=useClosingQuote(supabase,tenantId,activeOrder?.status==='open'?activeOrder.id:null,String(activeOrder?total(activeOrder):0),waiveService);
 const ticket=paidOrders.length?revenue/paidOrders.length:0;
 const creditTotal=customers.reduce((s,c)=>s+c.balance,0);
 const customerById=(id?:string)=>customers.find(c=>c.id===id);
 const ranking=useMemo(()=>{const m=new Map<string,{name:string;qty:number;revenue:number}>();paidOrders.forEach(o=>o.items.forEach(i=>{const x=m.get(i.productId)||{name:i.name,qty:0,revenue:0};x.qty+=i.qty;x.revenue+=i.qty*i.unitPrice;m.set(i.productId,x)}));return[...m.values()].sort((a,b)=>b.qty-a.qty)},[paidOrders]);
 const categories=useMemo(()=>['Todos',...Array.from(new Set(state.products.map(p=>p.category)))],[state.products]);
 const visibleProducts=useMemo(()=>state.products.filter(p=>p.active).filter(p=>categoryFilter==='Todos'||p.category===categoryFilter).filter(p=>`${p.name} ${p.category}`.toLowerCase().includes(productQuery.toLowerCase())),[state.products,categoryFilter,productQuery]);

 function newAccount(){if(mutationLock.current)return;selectedOrder.current=null;setActiveOrderId(null);setWaiveService(false);setActivity([]);setProductQuery('');setCategoryFilter('Todos');setTableNo('');setCustomerName('');setCustomerPhone('');setFreeLabel('');setScreen('sale');setOperationMessage('Abra outra mesa, comanda ou atendimento de cliente.');}
 function selectAccount(id:string){if(mutationLock.current)return;selectedOrder.current=id;setActiveOrderId(id);setWaiveService(false);setActivity([]);setProductQuery('');setCategoryFilter('Todos');setScreen('sale');setOperationMessage('');void Promise.resolve(listOrderActivity(tenantId,id)).then(rows=>{if(selectedOrder.current===id)setActivity(rows)}).catch(()=>{});}
 async function startOrder(){
  if(mutationLock.current||cloudStatus!=='online')return;
  mutationLock.current=true;setMutationBusy(true);setOperationMessage('');
  const id=crypto.randomUUID();
  try{
  let label='';let customerId:string|undefined;let phone='';
  if(orderMode==='table'){if(!tableNo.trim())return;label=`Mesa ${tableNo.trim()}`}
  if(orderMode==='free')label=freeLabel.trim()||`Comanda #${state.orders.length+1}`;
  if(orderMode==='customer'){
   if(!customerName.trim())return;const normalized=customerPhone.replace(/\D/g,'');const existing=customers.find(c=>c.name.toLowerCase()===customerName.trim().toLowerCase()&&(!normalized||c.phone===normalized));const customer=existing||await ensureCustomer(tenantId,customerName,customerPhone);if(!customer)return;customerId=customer.id;phone=customer.phone;label=customer.name;if(!existing)refreshCustomers();
  }
  const me=team.find(u=>u.userId===userId);const order:Order={id,label,customer:orderMode==='customer'?label:undefined,customerId,customerPhone:phone||undefined,source:orderMode,assignedTo:userId,assignedName:me?.name||'Você',openedBy:userId,openedByName:me?.name||'Você',openedAt:new Date().toISOString(),items:[],status:'open'};
  await cloudCreateOrder(tenantId,userId,order);persist({...state,orders:[order,...state.orders]});setActiveOrderId(id);setScreen('sale');setTableNo('');setFreeLabel('');setCustomerName('');setCustomerPhone('');setOperationMessage('Comanda aberta e salva.');
  }catch(error){
   if ((error as {code?:string})?.code==='23505' && orderMode==='table') {
    setOperationMessage('Esta mesa já tem uma conta aberta. Selecione outra mesa.');
   } else {
    const updated = await hydrateCloudState(tenantId,{seed:false}).catch(()=>null);
    if(updated)persist(updated);
    if(updated?.orders.some(order=>order.id===id&&order.status==='open')){
     selectedOrder.current=id;setActiveOrderId(id);setScreen('sale');
     setTableNo('');setFreeLabel('');setCustomerName('');setCustomerPhone('');
     setOperationMessage('Comanda aberta e confirmada.');
    }else setOperationMessage(mobileError(error));
   }
  }finally{mutationLock.current=false;setMutationBusy(false)}
 }
 async function confirmItem(){
  const request=pendingItem.current;
  if(!request||mutationLock.current||cloudStatus!=='online')return;
  mutationLock.current=true;setMutationBusy(true);setOperationMessage('Salvando pedido…');
  try{
   const result=await mobileChangeItem(supabase,tenantId,request.orderId,request.productId,request.delta,request.requestId);
   if(result.items){
    const items=result.items.map(item=>({...item,qty:Number(item.qty),unitPrice:Number(item.unitPrice)}));
    persist({...state,orders:state.orders.map(order=>order.id===request.orderId?{...order,items}:order)});
   }else{
    const updated=await hydrateCloudState(tenantId,{seed:false});
    if(!updated)throw new Error('offline');
    persist(updated);
   }
   pendingItem.current=null;
   setOperationMessage('Pedido salvo e confirmado.');
  }catch(error){
   if(itemRequestRejected(error))pendingItem.current=null;
   const updated=await hydrateCloudState(tenantId,{seed:false}).catch(()=>null);
   if(updated)persist(updated);
   setOperationMessage(mobileError(error));
  }finally{mutationLock.current=false;setMutationBusy(false)}
 }
 function changeQty(productId:string,delta:number){
  if(!activeOrder||activeOrder.closeRequestedAt||mutationLock.current||cloudStatus!=='online')return;
  if(pendingItem.current){
   setOperationMessage('Confirme o lançamento pendente antes de continuar.');
   return;
  }
  pendingItem.current={orderId:activeOrder.id,productId,delta,requestId:crypto.randomUUID()};
  void confirmItem();
 }
 function addItem(product:Product){void changeQty(product.id,1)}
 const pendingClone=useRef<{source:string;request:string}|null>(null);
 async function cloneProduct(p:Product){if(mutationLock.current)return;if(pendingClone.current&&pendingClone.current.source!==p.id){setOperationMessage('Confirme a clonagem pendente antes de clonar outro produto.');return}if(!pendingClone.current)pendingClone.current={source:p.id,request:crypto.randomUUID()};mutationLock.current=true;setMutationBusy(true);try{const d=await extraCall<{id:string}>(supabase,tenantId,'product_clone',{product_id:p.id,request_id:pendingClone.current.request});const next=await hydrateCloudState(tenantId,{seed:false});if(!next)throw new Error('sync');persist(next);const copy=next.products.find(x=>x.id===d.id);if(copy)editProduct(copy);pendingClone.current=null;setOperationMessage('Cópia criada na mesma categoria, inativa e com estoque zero. Revise e salve para liberar.')}catch(e){setOperationMessage('Não foi possível confirmar a cópia. Toque em Clonar no mesmo produto para conferir sem duplicar.')}finally{mutationLock.current=false;setMutationBusy(false)}}
 async function reloadOrders(){
  if(mutationLock.current)return;mutationLock.current=true;setMutationBusy(true);
  try{const next=await hydrateCloudState(tenantId,{seed:false});if(!next)throw new Error('sync');persist(next);setCloudStatus('online');setOperationMessage('Comandas atualizadas.');}
  catch{setOperationMessage('Não foi possível atualizar. Confira sua conexão.');}
  finally{mutationLock.current=false;setMutationBusy(false)}
 }
 async function transferTable(table:string,expectedLabel:string){
  if(!activeOrder||mutationLock.current||cloudStatus!=='online')return false;
  mutationLock.current=true;setMutationBusy(true);setOperationMessage('');
  try{
   const label=await moveOrderTable(supabase,tenantId,{id:activeOrder.id,label:expectedLabel},table);
   persist({...state,orders:state.orders.map(order=>order.id===activeOrder.id
    ?{...order,label,customer:order.customerId?order.customer:label}:order)});
   setOperationMessage(`Atendimento transferido para ${label}.`);
   return true;
  }catch(error){
   const next=await hydrateCloudState(tenantId,{seed:false}).catch(()=>null);
   if(next)persist(next);
   setOperationMessage(mobileError(error));
   return false;
  }finally{mutationLock.current=false;setMutationBusy(false)}
 }
 async function updateOpenAccount(expectedLabel:string,change:OpenAccountChange){
  if(!access.manager||!activeOrder||pendingItem.current?.orderId===activeOrder.id||mutationLock.current||cloudStatus!=='online')return false;
  mutationLock.current=true;setMutationBusy(true);setOperationMessage('');
  try{
   const label=await changeOpenAccount(supabase,tenantId,activeOrder.id,expectedLabel,change);
   if('reason' in change){
    persist({...state,orders:state.orders.filter(order=>order.id!==activeOrder.id)});
    selectedOrder.current=null;setActiveOrderId(null);setActivity([]);setWaiveService(false);setScreen('orders');
    setOperationMessage('Conta cancelada. O atendimento foi retirado do salão.');
   }else{
    persist({...state,orders:state.orders.map(order=>order.id===activeOrder.id?{...order,label}:order)});
    setOperationMessage('Nome da conta atualizado.');
   }
   return true;
  }catch(error){
   const updated=await hydrateCloudState(tenantId,{seed:false}).catch(()=>null);
   if(updated)persist(updated);
   setOperationMessage(mobileError(error));
   return false;
  }finally{mutationLock.current=false;setMutationBusy(false)}
 }
 async function resumeItems(){
  if(!activeOrder||!canSettle||mutationLock.current)return;mutationLock.current=true;setMutationBusy(true);
  try{await mobileCall(supabase,'resume',tenantId,{order_id:activeOrder.id});persist({...state,orders:state.orders.map(o=>o.id===activeOrder.id?{...o,closeRequestedAt:undefined}:o)});setOperationMessage('Novos itens liberados para a equipe.');}
  catch{setOperationMessage('Não foi possível liberar novos itens. Atualize e tente novamente.')}
  finally{mutationLock.current=false;setMutationBusy(false)}
 }
 async function reassign(order:Order,nextUserId:string){const u=team.find(x=>x.userId===nextUserId);if(!u)return;if(await assignOrder(tenantId,order.id,nextUserId)){persist({...state,orders:state.orders.map(o=>o.id===order.id?{...o,assignedTo:nextUserId,assignedName:u.name}:o)});if(activeOrderId===order.id)listOrderActivity(tenantId,order.id).then(setActivity)}}
 async function closeOrder(){if(!canSettle||mutationLock.current||!activeOrder||pendingItem.current?.orderId===activeOrder.id||!activeOrder.items.length||!quote.data||quote.loading)return;const amount=Number(quote.data.total);if(paymentMethod==='fiado'&&Number(quote.data.paid)>0){alert('Esta conta já tem pagamentos parciais. Quite o saldo com PIX, cartão ou dinheiro.');return}if(paymentMethod==='fiado'){const c=customerById(activeOrder.customerId);if(!c){alert('Para vender fiado, abra a comanda pelo nome do cliente.');return}if(!c.creditEnabled){alert('Fiado não autorizado. O proprietário deve habilitar em Clientes / Fiado.');return}if(c.creditLimit!=null&&c.balance+amount>c.creditLimit){alert(`Limite excedido. Saldo ${money(c.balance)} • limite ${money(c.creditLimit)}.`);return}}
  mutationLock.current=true;setMutationBusy(true);const paid=Number(quote.data.paid)||0;const remaining=quote.data.remaining??amount;const ok=await (paid>0&&paymentMethod!=='fiado'?accountCall(supabase,'close',tenantId,{order_id:activeOrder.id,method:paymentMethod,received:remaining,expected_total:remaining,waive_service:waiveService}).then(()=>true):cloudCloseOrder(tenantId,userId,activeOrder,amount,paymentMethod,waiveService)).catch(()=>false);mutationLock.current=false;setMutationBusy(false);if(!ok){void quote.refresh();alert('Não foi possível finalizar. Confira o total atualizado antes de tentar novamente.');return}const me=team.find(u=>u.userId===userId);const closedOrder:Order={...activeOrder,total:amount,discount:quote.data.discount,servicePercent:quote.data.servicePercent,serviceFee:quote.data.serviceFee,serviceWaived:waiveService,status:'paid',closedAt:new Date().toISOString(),closedBy:userId,closedByName:me?.name||'Você'};persist({...state,orders:state.orders.map(o=>o.id===activeOrder.id?closedOrder:o)});setLastReceipt({order:closedOrder,paymentMethod,paymentSummary:paid>0?`Parciais já recebidos: ${money(paid)} · Recebimento final: ${money(remaining)} · Saldo restante: R$ 0,00`:undefined});setActiveOrderId(null);setPaymentMethod('pix');setScreen('orders');refreshCustomers();
 }
 function editProduct(p:Product){setCatalogSection('products');setProductForm({traceable:p.traceable,originalStock:(p.traceable?p.physicalStockQty:p.stockQty)||0,happyHour:!!p.happyHour,promoPrice:p.happyHourPrice==null?'':String(p.happyHourPrice).replace('.',','),id:p.id,name:p.name,price:String(p.basePrice??p.price).replace('.',','),cost:p.cost==null?'':String(p.cost).replace('.',','),stockQty:String((p.traceable?p.physicalStockQty:p.stockQty)||0),category:p.catalogCategory??p.category,description:p.description||'',imageUrl:p.imageUrl||'',active:p.catalogActive??p.active});requestAnimationFrame(()=>document.getElementById('product-editor')?.scrollIntoView({behavior:'smooth',block:'start'}))}
 async function toggleProduct(p:Product){if(mutationLock.current)return;mutationLock.current=true;setMutationBusy(true);try{await extraCall(supabase,tenantId,'product_toggle',{product_id:p.id,active:!(p.catalogActive??p.active)});const next=await hydrateCloudState(tenantId,{seed:false});if(!next)throw new Error('sync');persist(next);if(productForm.id===p.id)setProductForm(f=>({...f,active:!(p.catalogActive??p.active)}));setOperationMessage((p.catalogActive??p.active)?'Produto desativado. O consumo já lançado foi preservado.':'Produto ativado. A categoria também precisa estar ativa para vender.')}catch{setOperationMessage('Não foi possível confirmar. Atualize o cardápio antes de tentar novamente.')}finally{mutationLock.current=false;setMutationBusy(false)}}
 const pendingProductSave=useRef<Record<string,unknown>|null>(null);
 async function saveProduct(){if(!canManageUsers||mutationLock.current)return;if(!pendingProductSave.current){const price=Number(productForm.price.replace(',','.')),stock=Number(productForm.stockQty.replace(',','.')),cost=productForm.cost?Number(productForm.cost.replace(',','.')):null,promo=productForm.promoPrice?Number(productForm.promoPrice.replace(',','.')):null;const happy=productForm.happyHour||productForm.category.toLowerCase()==='happy hour';if(!productForm.name.trim()||!Number.isFinite(price)||price<=0||!Number.isFinite(stock)||stock<0||(cost!=null&&(!Number.isFinite(cost)||cost<0))||(happy&&(promo==null||!Number.isFinite(promo)||promo<=0||promo>=price))){setOperationMessage('Confira nome, preço e estoque. No Happy Hour, informe um preço com desconto menor que o normal.');return}pendingProductSave.current={request_id:crypto.randomUUID(),product_id:productForm.id,name:productForm.name.trim(),category:productForm.category.trim()||'Outros',price,cost,stock,original_stock:productForm.originalStock,promo_price:promo,happy_hour:happy,description:productForm.description.trim(),image_url:productForm.imageUrl.trim(),active:productForm.active}}mutationLock.current=true;setMutationBusy(true);try{const saved=await extraCall<{id:string}>(supabase,tenantId,'product_save',pendingProductSave.current);const next=await hydrateCloudState(tenantId,{seed:false});if(!next)throw new Error('sync');persist(next);pendingProductSave.current=null;const product=next.products.find(p=>p.id===saved.id);if(product)editProduct(product);setOperationMessage('Produto salvo. Cardápio atualizado para a equipe.')}catch(e){if(/invalid_|promo_must|stock_changed|product_not_found|forbidden/.test(String((e as Error)?.message)))pendingProductSave.current=null;setOperationMessage(String((e as Error)?.message).includes('stock_changed')?'O estoque mudou durante a edição. Atualize o produto e confira o saldo antes de salvar.':'Não foi possível confirmar. Confira os campos e toque em Salvar para confirmar sem duplicar.')}finally{mutationLock.current=false;setMutationBusy(false)}}

 async function createCustomer(){if(!newCustomer.name.trim())return;const c=await ensureCustomer(tenantId,newCustomer.name,newCustomer.phone);if(c){setNewCustomer({name:'',phone:''});refreshCustomers()}}
 async function saveCustomer(){if(!editingCustomer)return;const ok=await cloudUpdateCustomer(tenantId,editingCustomer.id,editingCustomer.name,editingCustomer.phone);if(ok){setEditingCustomer(null);refreshCustomers()}else alert('Não foi possível atualizar o cliente.')}
 async function toggleFiado(c:CustomerCredit){if(!isOwner){alert('Somente o proprietário pode alterar o fiado.');return}let limit=c.creditLimit;if(!c.creditEnabled){const raw=prompt('Limite opcional em R$ (vazio = sem limite):','');limit=raw?Number(raw.replace(',','.')):null}if(await setCustomerCredit(tenantId,userId,c.id,!c.creditEnabled,limit))refreshCustomers()}
 async function receiveFiado(c:CustomerCredit){if(!isOwner)return;const raw=prompt(`Saldo de ${c.name}: ${money(c.balance)}\nValor recebido:`,'');const amount=Number((raw||'').replace(',','.'));if(!amount||amount<=0)return;const method=prompt('Forma: pix, cash, credit_card, debit_card ou other','pix')||'pix';if(await receiveCustomerCredit(tenantId,userId,c.id,Math.min(amount,c.balance),method))refreshCustomers()}
 async function showActivity(order:Order){selectAccount(order.id);}

 const[catalogSection,setCatalogSection]=useState('products');
 const metrics=[{label:'Vendas registradas',value:money(revenue),helper:`${paidOrders.length} contas fechadas`},{label:'Contas abertas',value:String(openOrders.length),helper:money(openOrders.reduce((s,o)=>s+total(o),0))+' em aberto'},{label:'Ticket médio',value:money(ticket),helper:'Contas fechadas'},{label:'Fiado a receber',value:money(creditTotal),helper:`${customers.filter(c=>c.balance>0).length} cliente(s)`}];
 const fullMenu=[{key:'dashboard',icon:BarChart3,label:'Visão geral'},{key:'sale',icon:ShoppingCart,label:'Nova venda'},{key:'orders',icon:Receipt,label:'Comandas'},{key:'products',icon:Package,label:'Produtos'},{key:'shopping',icon:ShoppingBasket,label:'Compras'},{key:'customers',icon:Users,label:'Clientes'},{key:'users',icon:UserCog,label:'Usuários'},{key:'cash',icon:WalletCards,label:'Caixa'},{key:'production',icon:Package,label:'Produção artesanal'},{key:'shop',icon:ShoppingCart,label:'Loja / PDV'},{key:'reports',icon:WalletCards,label:'Gerencial'},{key:'fiscal',icon:Receipt,label:'Fiscal / NFC-e'},{key:'settings',icon:Settings,label:'Configurações'}] as const;
 const allowedMenu=canManageUsers?fullMenu:fullMenu.filter(m=>!['users','reports','settings'].includes(m.key));
 const menu=allowedMenu.filter(m=>access.screens.includes(m.key)&&(!moduleForScreen[m.key]||features.allowed(moduleForScreen[m.key])));
 useEffect(()=>{const module=moduleForScreen[screen];if(features.data&&module&&!features.allowed(module)){const target=features.allowed('production')&&access.manager?'production':menu[0]?.key;if(target)setScreen(target);}},[features.data,screen]);

 if(cloudStatus!=='online')return <main className="ops-panel"><h1>{cloudStatus==='loading'?'Carregando a operação do cliente…':'Não foi possível sincronizar a operação'}</h1><p role="status">{operationMessage}</p><p>Conecte-se para carregar os dados atuais da empresa. Pedidos precisam de confirmação de gravação.</p>{cloudStatus!=='loading'&&<button onClick={()=>location.reload()}>Tentar novamente</button>}<a href="/admin">Voltar à administração</a></main>;
 return <div className="app-shell"><aside className="sidebar"><div className="brand"><img className="app-logo" src={operationPrefs.value.logoUrl||state.settings.logoUrl||'/logo-meu-espetinho.svg'} alt={operationPrefs.value.businessName||state.settings.businessName}/></div><nav>{menu.map(({key,icon:Icon,label})=><button key={key} onClick={()=>key==='sale'?newAccount():setScreen(key)} className={screen===key?'nav-item active':'nav-item'}><Icon size={19}/><span>{label}</span></button>)}</nav><div className="trial-card"><span>{waiterMode?'Modo garçom':operationMode==='sales'?'Modo venda':'Operação em nuvem'}</span><strong>{cloudStatus==='online'?'Online':cloudStatus==='loading'?'...':'Cache'}</strong><small>{cloudStatus==='online'?'Dados sincronizados com segurança.':'Operação preservada localmente.'}</small></div></aside><main><header className="topbar"><div><span className="eyebrow">{operationPrefs.value.businessName||state.settings.businessName}</span><h1>{screen==='dashboard'?'Seu negócio em um só lugar':fullMenu.find(m=>m.key===screen)?.label}</h1><p>{waiterMode?'Abra a mesa, escolha os produtos e confira o pedido salvo.':'Operação rápida, clara e pensada para o celular.'}</p></div><div className="store-pill"><Store size={18}/> {operationPrefs.value.businessName||state.settings.businessName}</div></header>{access.manager&&<div className="ops-actions"><a className="secondary" href={experienceUrl('manager')}>Gestor mobile</a><a className="secondary" href={experienceUrl('manager')+'&tab=review'}>Conferir contas dos garçons</a><a className="secondary" href={experienceUrl('waiter')}>Atendimento mobile</a></div>}<div className="operation-feedback" role="status" aria-live="polite">{operationMessage}</div>{canSettle&&['orders','sale','dashboard'].includes(screen)&&<CashBrief client={supabase} scope={tenantId} onOpen={()=>setScreen('cash')}/>}
 {['orders','sale','dashboard'].includes(screen)?<OpenOrders compact={screen!=='orders'&&screen!=='dashboard'} orders={openOrders.map(o=>({id:o.id,label:o.label,status:'open',total:o.serviceTotal??total(o),paid:o.paid,remaining:o.remaining,itemsCount:o.items.reduce((n,i)=>n+i.qty,0),assignedName:o.assignedName,priceTable:o.priceTable,customerName:o.customerId?o.customer:null,closeRequestedAt:o.closeRequestedAt}))} activeId={activeOrderId} onNew={newAccount} onSelect={selectAccount} disabled={mutationBusy} renderAction={o=><PartialPrintButton client={supabase} scope={tenantId} orderId={o.id} label={o.label} disabled={mutationBusy}/>}/>:<button className="me-return-floor" onClick={()=>setScreen('orders')}><Receipt size={18}/>Voltar ao salão · {openOrders.length} atendimentos abertos</button>}
 {screen==='dashboard'&&<><section className="metrics-grid">{metrics.map(m=><article className="metric-card" key={m.label}><span>{m.label}</span><strong>{m.value}</strong><small>{m.helper}</small></article>)}</section><section className="content-grid dashboard-actions"><article className="panel"><span className="eyebrow">Atendimento</span><h2>Comece uma venda em poucos toques</h2><p className="muted">Mesa, cliente ou comanda livre com histórico de responsável e pagamento.</p><button className="primary" onClick={newAccount}>+ Nova venda</button></article><article className="panel"><span className="eyebrow">Reposição</span><h2>Lista de compras inteligente</h2><p className="muted">Use vendas e estoque para organizar sua próxima compra.</p><button className="secondary" onClick={()=>setScreen('shopping')}>Abrir lista</button></article><article className="panel"><span className="eyebrow">Equipe</span><h2>{seats.activeUsers} usuário(s) ativo(s)</h2><div className="summary-list"><div><span>Incluídos</span><strong>até 3</strong></div><div><span>Adicionais</span><strong>{seats.extraUsers}</strong></div></div>{canManageUsers&&<button className="secondary" onClick={()=>setScreen('users')}>Gerenciar equipe</button>}</article></section></>}
 {pendingItem.current&&!mutationBusy&&<div className="me-mobile-notice" role="status">Há um lançamento pendente. <button type="button" onClick={()=>void confirmItem()}>Confirmar último lançamento</button></div>}
 {screen==='sale'&&<section className="sale-workspace"><div className="panel sale-main"><div className="panel-head"><div><span className="eyebrow">Venda</span><h2>{activeOrder?activeOrder.label:'Abra uma nova comanda'}</h2></div>{activeOrder&&<span className="live-badge">EM ATENDIMENTO</span>}</div>{!activeOrder&&<div className="order-start modern-order-start"><div className="order-mode"><button className={orderMode==='table'?'active':''} onClick={()=>setOrderMode('table')}>Mesa</button><button className={orderMode==='customer'?'active':''} onClick={()=>setOrderMode('customer')}>Cliente</button><button className={orderMode==='free'?'active':''} onClick={()=>setOrderMode('free')}>Livre</button></div>{orderMode==='table'&&<label>Número da mesa<input value={tableNo} onChange={e=>setTableNo(e.target.value)} placeholder="Ex.: 04" inputMode="numeric"/></label>}{orderMode==='customer'&&<><label>Nome do cliente<input list="customer-list" value={customerName} onChange={e=>setCustomerName(e.target.value)} placeholder="Ex.: João da Silva"/></label><datalist id="customer-list">{customers.map(c=><option key={c.id} value={c.name}/>)}</datalist><label>Telefone <small>(opcional)</small><input value={customerPhone} onChange={e=>setCustomerPhone(e.target.value)} placeholder="(85) 99999-9999" inputMode="tel"/></label></>}{orderMode==='free'&&<label>Nome/número da comanda<input value={freeLabel} onChange={e=>setFreeLabel(e.target.value)} placeholder="Ex.: Comanda 18"/></label>}<button className="primary full big-action" onClick={startOrder} disabled={mutationBusy}>{mutationBusy?'Salvando…':'Abrir comanda'}</button></div>}
 <div className="sale-filter"><label><Search/><input value={productQuery} onChange={e=>setProductQuery(e.target.value)} placeholder="Buscar produto"/></label><div className="category-chips">{categories.map(c=><button key={c} className={categoryFilter===c?'active':''} onClick={()=>setCategoryFilter(c)}>{c}</button>)}</div></div><div className="product-grid">{visibleProducts.map(p=><button className="product-tile" key={p.id} onClick={()=>addItem(p)} disabled={!activeOrder||mutationBusy||!!activeOrder.closeRequestedAt||(p.itemKind==='cover'&&activeOrder.coverWaived)}><div className="product-thumb">{p.imageUrl?<img src={p.imageUrl} alt=""/>:<Package/>}</div><span>{p.category}</span><strong>{p.name}</strong><b>{money(activeOrder?.items.find(i=>i.productId===p.id)?.unitPrice??(activeOrder?.priceTable==='friends'&&p.itemKind!=='cover'?p.friendPrice??p.price:p.price))}</b>{p.stockQty!=null&&<small>{p.stockQty} em estoque</small>}</button>)}</div></div><div className="panel order-panel"><span className="eyebrow">Conta atual</span>{activeOrder?<><h2>{activeOrder.label}</h2>{/^mesa /i.test(activeOrder.label.trim())&&<TableTransfer key={activeOrder.id} label={activeOrder.label} disabled={mutationBusy||cloudStatus!=='online'||!!activeOrder.closeRequestedAt} onSave={transferTable}/>}{access.manager&&<OpenAccountActions key={activeOrder.id} label={activeOrder.label} disabled={mutationBusy||pendingItem.current?.orderId===activeOrder.id} canRename={!/^mesa /i.test(activeOrder.label.trim())&&!activeOrder.closeRequestedAt} hasPayments={Number(quote.data?.paid??activeOrder.paid)>0} onSave={updateOpenAccount}/>}<OrderPriceTable key={activeOrder.id} client={supabase} scope={tenantId} order={activeOrder} manager={canManageUsers} onChanged={reloadOrders} disabled={mutationBusy}/><PartialPrintButton client={supabase} scope={tenantId} orderId={activeOrder.id} label={activeOrder.label} disabled={mutationBusy}/>{activeOrder.closeRequestedAt&&<div className="credit-warning"><strong>Fechamento solicitado ao caixa</strong>{canSettle&&<button disabled={mutationBusy} onClick={()=>void resumeItems()}>Liberar novos itens</button>}</div>}<small>Responsável: <b>{activeOrder.assignedName||'Não atribuído'}</b></small>{activeOrder.customerPhone&&<small> • 📱 {activeOrder.customerPhone}</small>}{canManageUsers&&<label className="payment-choice">Responsável<select value={activeOrder.assignedTo||userId} onChange={e=>reassign(activeOrder,e.target.value)}>{activeStaff.map(u=><option key={u.userId} value={u.userId}>{u.name} — {u.role==='owner'?'Proprietário':u.role==='manager'?'Gerente':'Atendente'}</option>)}</select></label>}{access.manager&&activeOrder.items.length>0&&<h3>Editar pedido</h3>}<div className="order-items">{!activeOrder.items.length&&<p className="muted">Toque em um produto para lançar na conta.</p>}{activeOrder.items.map(i=><div className="order-row" key={i.productId}><div><strong>{i.name}</strong><span>{money(i.unitPrice)} cada</span></div><div className="qty"><b>{i.qty}</b><button disabled={mutationBusy||!!activeOrder.closeRequestedAt} onClick={()=>changeQty(i.productId,1)}>+</button></div><strong>{money(i.qty*i.unitPrice)}</strong>{access.manager&&<ItemCorrection key={`${activeOrder.id}-${i.productId}`} client={supabase} scope={tenantId} orderId={activeOrder.id} item={i} onChanged={async()=>{await reloadOrders();await quote.refresh()}} disabled={mutationBusy||pendingItem.current?.orderId===activeOrder.id||!!activeOrder.closeRequestedAt||cloudStatus!=='online'}/>}</div>)}</div>{access.manager&&<ItemCorrectionHistory key={activeOrder.id} client={supabase} scope={tenantId} orderId={activeOrder.id}/>}<ServiceChargeSummary quote={quote.data} error={quote.error} loading={quote.loading} waive={waiveService} onWaive={setWaiveService}/>{canSettle&&<><PartialPayment key={activeOrder.id} client={supabase} scope={tenantId} orderId={activeOrder.id} quote={quote.data} disabled={mutationBusy||quote.loading} onSaved={async()=>{await Promise.all([quote.refresh(),reloadOrders()])}}/><label className="payment-choice">Forma de pagamento<select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value as PaymentMethod)}><option value="pix">PIX</option><option value="cash">Dinheiro</option><option value="credit_card">Cartão de crédito</option><option value="debit_card">Cartão de débito</option><option value="fiado">Fiado / conta do cliente</option><option value="other">Outro</option></select></label>{paymentMethod==='fiado'&&<div className="credit-warning"><CreditCard size={18}/><span>{activeOrder.customerId?(customerById(activeOrder.customerId)?.creditEnabled?'Cliente autorizado para fiado.':'Fiado depende de autorização do proprietário.'):'Abra a comanda por Cliente para usar fiado.'}</span></div>}<button className="primary full big-action" onClick={closeOrder} disabled={mutationBusy||pendingItem.current?.orderId===activeOrder.id||quote.loading||!quote.data||!activeOrder.items.length||Number(quote.data.remaining??quote.data.total)<=0||Number(quote.data.overpaid)>0}>Finalizar conta</button></>}{waiterMode&&<div className="waiter-confirmation"><p>Os itens são salvos a cada lançamento. O pagamento é finalizado no caixa.</p><button className="primary full big-action" disabled={mutationBusy} onClick={()=>{setActiveOrderId(null);setScreen('orders');setOperationMessage('Pedido salvo. Selecione outra mesa para continuar.')}}>Concluir atendimento</button></div>}{activity.length>0&&<div className="activity-log"><strong>Log de atendimento</strong>{activity.map(a=><small key={a.id}>{new Date(a.created_at).toLocaleString('pt-BR')} • {a.userName} • {a.action}</small>)}</div>}</>:<div className="empty-state compact"><Receipt size={28}/><p>Abra uma comanda para iniciar.</p></div>}</div></section>}

 {screen==='orders'&&canManageUsers&&<details className="me-history-drawer"><summary>Conferir contas encerradas e consultar arquivo</summary><ClosedAccountEdits client={supabase} scope={tenantId} requestedView="closed" onChanged={reloadOrders} onSelectOrder={selectAccount}/></details>}
 {screen==='products'&&canManageUsers&&<nav className="me-workspace-tabs" aria-label="Organizar cardápio">{[['products','Produtos'],['categories','Cardápio do dia'],['promotions','Happy Hour e couvert'],['friends','Tabela Amigos'],['import','Importar catálogo']].map(([key,label])=><button key={key} type="button" aria-pressed={catalogSection===key} onClick={()=>setCatalogSection(key)}>{label}</button>)}</nav>}
 {screen==='products'&&canManageUsers&&catalogSection==='friends'&&<FriendsPrices client={supabase} scope={tenantId} onChanged={reloadOrders}/>}
 {screen==='products'&&canManageUsers&&catalogSection==='promotions'&&<ExtraSettings client={supabase} scope={tenantId} onChanged={reloadOrders}/>}
 {screen==='products'&&canManageUsers&&catalogSection==='categories'&&<CategoryPanel tenantId={tenantId} onChanged={async()=>{const next=await hydrateCloudState(tenantId,{seed:false});if(!next)throw new Error('sync');persist(next);setProductForm(blankProduct());setCategoryFilter('Todos')}}/>}
 {screen==='products'&&canManageUsers&&catalogSection==='import'&&<CatalogImport client={supabase} app="meu-espetinho" scopeId={tenantId} onDone={()=>hydrateCloudState(tenantId,{seed:false}).then(next=>{if(next){setState(next);saveState(next);}})}/>}
 {screen==='products'&&canManageUsers&&catalogSection==='products'&&<section className="content-grid product-admin-grid"><article className="panel"><div className="panel-head"><div><span className="eyebrow">Cardápio</span><h2>Produtos</h2></div><button className="secondary" onClick={()=>setProductForm(blankProduct())}><Plus/> Novo</button></div><label className="inline-search"><Search/><input value={productQuery} onChange={e=>setProductQuery(e.target.value)} placeholder="Buscar produto"/></label><div className="cards-list product-admin-list">{state.products.filter(p=>`${p.name} ${p.category}`.toLowerCase().includes(productQuery.toLowerCase())).map(p=><article className="me-clone-product" key={p.id}><button className="product-admin-card" onClick={()=>editProduct(p)}><div className="product-admin-thumb">{p.imageUrl?<img src={p.imageUrl} alt=""/>:<Package/>}</div><div><strong>{p.name}</strong><span>{p.category} • estoque {p.stockQty||0}</span><small>{(p.catalogActive??p.active)?'Disponível no cadastro':'Desativado'}{p.categoryAvailable===false?' · Categoria desativada':''}{p.cost!=null?` • custo ${money(p.cost)}`:''}</small></div><b>{money(p.price)}</b><Edit3/></button><button className={`me-product-toggle ${(p.catalogActive??p.active)?'enabled':''}`} aria-pressed={p.catalogActive??p.active} disabled={mutationBusy} onClick={()=>void toggleProduct(p)}>{(p.catalogActive??p.active)?'● Ativado · desativar':'○ Desativado · ativar'}</button>{p.itemKind!=='cover'&&<button className="secondary" disabled={mutationBusy} onClick={()=>void cloneProduct(p)}>Clonar produto</button>}</article>)}</div></article><article className="panel sticky-form" id="product-editor"><div className="panel-head"><div><span className="eyebrow">{productForm.id?'Edição':'Cadastro'}</span><h2>{productForm.id?'Editar produto':'Novo produto'}</h2></div>{productForm.id&&<button className="icon-clean" onClick={()=>setProductForm(blankProduct())}><X/></button>}</div><div className="form-grid product-form"><label>Produto<input value={productForm.name} onChange={e=>setProductForm({...productForm,name:e.target.value})} placeholder="Ex.: Espetinho de carne"/></label><div className="form-two"><label>Preço de venda<input value={productForm.price} onChange={e=>setProductForm({...productForm,price:e.target.value})} inputMode="decimal" placeholder="10,00"/></label><label>Custo <small>(opcional)</small><input disabled={productForm.traceable} title={productForm.traceable?'Custo calculado pelos lotes na Produção':undefined} value={productForm.cost} onChange={e=>setProductForm({...productForm,cost:e.target.value})} inputMode="decimal" placeholder="5,20"/></label></div><div className="form-two"><label>Categoria<input value={productForm.category} onChange={e=>setProductForm({...productForm,category:e.target.value})} list="category-options"/><datalist id="category-options">{categories.filter(c=>c!=='Todos').map(c=><option key={c} value={c}/>)}</datalist></label><label>Estoque atual<input disabled={productForm.traceable} title={productForm.traceable?'Estoque controlado por lotes na Produção':undefined} value={productForm.stockQty} onChange={e=>setProductForm({...productForm,stockQty:e.target.value})} inputMode="decimal"/></label></div><label>Descrição<textarea rows={3} value={productForm.description} onChange={e=>setProductForm({...productForm,description:e.target.value})} placeholder="Informação opcional para organizar o cardápio"/></label><label>Imagem do produto <small>(URL opcional)</small><input value={productForm.imageUrl} onChange={e=>setProductForm({...productForm,imageUrl:e.target.value})} placeholder="https://..."/></label><label className="switch-line"><input type="checkbox" checked={productForm.happyHour} onChange={e=>setProductForm({...productForm,happyHour:e.target.checked})}/><span>Faz parte do cardápio exclusivo Happy Hour</span></label>{productForm.happyHour&&<label>Preço com desconto no Happy Hour<input inputMode="decimal" value={productForm.promoPrice} onChange={e=>setProductForm({...productForm,promoPrice:e.target.value})} placeholder="Menor que o preço normal"/></label>}<label className="switch-line"><input type="checkbox" checked={productForm.active} onChange={e=>setProductForm({...productForm,active:e.target.checked})}/><span>Produto disponível para venda</span></label><button className="primary big-action" disabled={mutationBusy} onClick={saveProduct}><Save/> {mutationBusy?'Salvando…':productForm.id?'Salvar alterações':'Cadastrar produto'}</button></div></article></section>}
 {screen==='shop'&&canSettle&&<Suspense fallback={<p>Carregando PDV…</p>}><ArtisanPOS key={tenantId} client={supabase} scope={tenantId}/></Suspense>}
 {screen==='production'&&access.manager&&<Suspense fallback={<p>Carregando produção…</p>}><ArtisanWorkspace key={tenantId} client={supabase} scope={tenantId}/></Suspense>}
 {screen==='cash'&&canSettle&&<CashControl key={tenantId} client={supabase} scope={tenantId}/>}
 {screen==='fiscal'&&<FiscalPanel key={tenantId} tenantId={tenantId} isOwner={isOwner} canEmit={['owner','manager','cashier'].includes(currentRole)}/>}
 {screen==='shopping'&&<ShoppingList tenantId={tenantId} products={state.products} paidOrders={paidOrders}/>} 
 {screen==='customers'&&<section className="content-grid"><article className="panel"><div className="panel-head"><div><span className="eyebrow">Relacionamento</span><h2>Clientes e fiado</h2></div><strong>{money(creditTotal)} a receber</strong></div><div className="cards-list">{customers.map(c=><div className="credit-customer" key={c.id}><div><strong>{c.name}</strong><span>{c.phone||'Sem telefone'} • {c.creditEnabled?'Fiado autorizado':'Fiado bloqueado'}</span></div><div><small>Saldo</small><strong className={c.balance>0?'danger':''}>{money(c.balance)}</strong>{c.creditLimit!=null&&<small>Limite {money(c.creditLimit)}</small>}</div><div className="credit-actions"><button onClick={()=>setEditingCustomer({...c})}>Editar</button>{isOwner&&<button onClick={()=>toggleFiado(c)}>{c.creditEnabled?'Bloquear':'Autorizar fiado'}</button>}{isOwner&&c.balance>0&&<button onClick={()=>receiveFiado(c)}>Receber</button>}</div></div>)}</div></article><article className="panel"><span className="eyebrow">{editingCustomer?'Edição':'Cadastro'}</span><h2>{editingCustomer?'Editar cliente':'Novo cliente'}</h2>{editingCustomer?<div className="form-grid"><label>Nome<input value={editingCustomer.name} onChange={e=>setEditingCustomer({...editingCustomer,name:e.target.value})}/></label><label>Telefone<input value={editingCustomer.phone} onChange={e=>setEditingCustomer({...editingCustomer,phone:e.target.value})} inputMode="tel"/></label><button className="primary" onClick={saveCustomer}>Salvar cliente</button><button className="secondary" onClick={()=>setEditingCustomer(null)}>Cancelar</button></div>:<div className="form-grid"><label>Nome<input value={newCustomer.name} onChange={e=>setNewCustomer({...newCustomer,name:e.target.value})}/></label><label>Telefone<input value={newCustomer.phone} onChange={e=>setNewCustomer({...newCustomer,phone:e.target.value})} inputMode="tel"/></label><button className="primary" onClick={createCustomer}>Cadastrar cliente</button></div>}<p className="muted">O telefone facilita histórico, relacionamento e identificação do fiado.</p></article></section>}
 {screen==='users'&&canManageUsers&&<OperationTeam client={supabase} tenantId={tenantId} supportMode={supportMode} onChanged={refreshTeam}/>}
 {screen==='reports'&&<section className="content-grid"><article className="panel"><span className="eyebrow">Indicadores</span><h2>Visão gerencial</h2><div className="summary-list"><div><span>Faturamento</span><strong>{money(revenue)}</strong></div><div><span>Ticket médio</span><strong>{money(ticket)}</strong></div><div><span>Contas fechadas</span><strong>{paidOrders.length}</strong></div><div><span>Fiado a receber</span><strong>{money(creditTotal)}</strong></div></div></article><article className="panel"><span className="eyebrow">Produtos</span><h2>Mais vendidos</h2><div className="cards-list">{ranking.slice(0,8).map((p,i)=><div className="account-card static" key={p.name}><div><strong>{i+1}. {p.name}</strong><span>{p.qty} unidades</span></div><strong>{money(p.revenue)}</strong></div>)}</div></article></section>}
 {screen==='settings'&&canManageUsers&&<><OperationFeatures client={supabase} scope={tenantId} onChanged={()=>void features.refresh()}/><ServiceChargeSettings client={supabase} scope={tenantId}/><AccessLinks client={supabase} app="meu-espetinho" scopeId={tenantId}/><SettingsPanel client={supabase} app="meu-espetinho" scopeId={tenantId} preferences={operationPrefs.value} ready={operationPrefs.ready} error={operationPrefs.error} onSaved={operationPrefs.setValue}/></>}

 </main>{lastReceipt&&<ReceiptOutput ready={operationPrefs.ready} error={operationPrefs.error} preferences={operationPrefs.value} data={{id:lastReceipt.order.id,label:lastReceipt.order.label,date:lastReceipt.order.closedAt||lastReceipt.order.openedAt,items:lastReceipt.order.items.map(i=>({name:i.name,quantity:i.qty,unitPrice:i.unitPrice})),total:total(lastReceipt.order),discount:lastReceipt.order.discount,serviceFee:lastReceipt.order.serviceFee,servicePercent:lastReceipt.order.servicePercent,serviceWaived:lastReceipt.order.serviceWaived,payment:({cash:'Dinheiro',pix:'PIX',credit_card:'Cartão de crédito',debit_card:'Cartão de débito',fiado:'Fiado',other:'Outro'} as Record<string,string>)[lastReceipt.paymentMethod]||lastReceipt.paymentMethod,status:lastReceipt.paymentSummary,operator:lastReceipt.order.closedByName||lastReceipt.order.assignedName}} onFiscal={()=>{setLastReceipt(null);setScreen('fiscal')}} onClose={()=>setLastReceipt(null)}/>}</div>;
}
