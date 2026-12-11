import TableTransfer, {moveOrderTable} from './TableTransfer';
import OpenAccountActions, {changeOpenAccount, type OpenAccountChange} from './OpenAccountActions';
import {OrderPriceTable,ItemCorrection,ItemCorrectionHistory} from './CatalogTools';
import OperationDashboard from './OperationDashboard';
import PartialPrintButton from './PartialPrintButton';
import {PartialPayment,PartialHistory} from './PartialPayments';
import OpenOrders from './OpenOrders';
import {ServiceChargeSummary,useClosingQuote} from './ServiceCharge';
import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,Check,Plus,Receipt,Search,Users,ListChecks} from 'lucide-react';
import AccountReceipt from './AccountReceipt';
import {accountCall,paymentLabels} from './accountApi';
import AccountHistory from './AccountHistory';
import MobileFrame from './MobileFrame';
import {mobileCall,mobileChangeItem,itemRequestRejected,mobileError,mobileMoney,mobileTime,type MobileContext,type MobileCustomer,type MobileState} from './mobileApi';
import {useMobileData} from './useMobileData';

export default function WaiterMobile({client,tenantId,context}:{client:any;tenantId:string;context:MobileContext}){
 const source=useMobileData<MobileState>(client,tenantId,'state');
 const[view,setView]=useState<'orders'|'new'|'order'|'customers'|'history'>(new URLSearchParams(location.search).has('order')?'order':new URLSearchParams(location.search).has('new')?'new':'orders'),[activeId,setActiveId]=useState(new URLSearchParams(location.search).get('order')||'');
 const[receiptId,setReceiptId]=useState(''),[closing,setClosing]=useState(false),[method,setMethod]=useState('pix'),[received,setReceived]=useState('');
 const[query,setQuery]=useState(''),[category,setCategory]=useState('Todos'),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const[kind,setKind]=useState<'table'|'free'>('table'),[label,setLabel]=useState(''),[customerId,setCustomerId]=useState('');
 const[name,setName]=useState(''),[phone,setPhone]=useState(''),[returnToOrder,setReturnToOrder]=useState(false);
 const[waiveService,setWaiveService]=useState(false);
 const lock=useRef(false),pendingOpen=useRef('');
 const pendingItem=useRef<{key:string;order:string;product:string;delta:number}|null>(null);
 const order=source.data?.orders.find(o=>o.id===activeId);
 const quote=useClosingQuote(client,tenantId,order?.id||null,String(order?.total||0),waiveService);
 const manager=['owner','manager'].includes(context.role);
 const blocked=busy||!!source.error||!source.data;
 const categories=useMemo(()=>['Todos',...new Set(source.data?.products.map(p=>p.category)||[])],[source.data?.products]);
 const products=useMemo(()=>source.data?.products.filter(p=>(category==='Todos'||p.category===category)&&`${p.name} ${p.category}`.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR')))||[],[source.data?.products,category,query]);
 useEffect(()=>{if(activeId&&source.data&&!source.loading&&!source.data.orders.some(o=>o.id===activeId)){setActiveId('');setClosing(false);setView('history');setMessage('Conta encerrada. Consulte a prestação de contas.')}},[activeId,source.data,source.loading]);
 async function run<T>(work:()=>Promise<T>,done?:(result:T)=>void){
  if(lock.current||blocked)return;lock.current=true;setBusy(true);setMessage('');
  try{const result=await work();await source.refresh();done?.(result);}
  catch(e){setMessage(mobileError(e));await Promise.all([source.refresh(),quote.refresh()]);}
  finally{lock.current=false;setBusy(false)}
 }
 async function updateOpenAccount(expectedLabel:string,change:OpenAccountChange){
  if(!manager||!order||pendingItem.current||lock.current||blocked)return false;
  let saved=false;
  await run(()=>changeOpenAccount(client,tenantId,order.id,expectedLabel,change),()=>{
   saved=true;
   if('reason' in change){
    setActiveId('');setClosing(false);setView('orders');setWaiveService(false);
    setMessage('Conta cancelada. O atendimento foi retirado do salão.');
   }else setMessage('Nome da conta atualizado.');
  });
  return saved;
 }
 async function transferTable(table:string,expectedLabel:string){
  if(!order||order.closeRequestedAt||pendingItem.current||lock.current||blocked)return false;
  let saved=false;
  await run(()=>moveOrderTable(client,tenantId,{id:order.id,label:expectedLabel},table),label=>{
   saved=true;
   setMessage(`Atendimento transferido para ${label}.`);
  });
  return saved;
 }
 function selectAccount(id:string){if(busy)return;setActiveId(id);setView('order');setClosing(false);setWaiveService(false);setQuery('');setCategory('Todos');setMessage('');setReturnToOrder(false);}
 function newOrder(){if(busy)return;setWaiveService(false);setClosing(false);setActiveId('');setLabel('');setCustomerId('');pendingOpen.current='';setQuery('');setView('new');setMessage('')}
 async function openOrder(e:React.FormEvent){e.preventDefault();if(!label.trim())return;
  if(!pendingOpen.current)pendingOpen.current=crypto.randomUUID();
  await run(()=>mobileCall<{ok:boolean;id:string}>(client,'open',tenantId,{id:pendingOpen.current,kind,label:label.trim(),customer_id:customerId||null}),r=>{setActiveId(r.id);setView('order');setQuery('');setCategory('Todos');pendingOpen.current='';setMessage('Comanda aberta e salva.')});
 }
 async function saveCustomer(e:React.FormEvent){e.preventDefault();await run(async()=>{const r=await mobileCall<{ok:boolean;customer:MobileCustomer}>(client,'customer_save',tenantId,{name,phone});if(returnToOrder&&activeId)await accountCall(client,'attach_customer',tenantId,{order_id:activeId,customer_id:r.customer.id});return r},r=>{setCustomerId(r.customer.id);setName('');setPhone('');setMessage(`Cliente ${r.customer.name} salvo.`);if(returnToOrder){setView(activeId?'order':'new');setReturnToOrder(false)}})}
 function chooseCustomer(id:string){if(activeId){void run(()=>accountCall(client,'attach_customer',tenantId,{order_id:activeId,customer_id:id}),()=>{setView('order');setReturnToOrder(false);setQuery('')})}else{setCustomerId(id);setView('new');setReturnToOrder(false)}}
 function finish(e:React.FormEvent){e.preventDefault();if(!order||pendingItem.current||!quote.data||quote.loading)return;const closingTotal=quote.data.remaining??quote.data.total;const id=order.id;void run(()=>accountCall(client,'close',tenantId,{order_id:id,method,received:Number(received.replace(',','.')),expected_total:Number(closingTotal),waive_service:waiveService}),()=>{setActiveId('');setClosing(false);setView('history');setReceiptId(id);setMessage('Conta fechada. Recebimento registrado e pendente de conferência pela gestão.')})}
 function retryItem(){const pending=pendingItem.current;if(!pending)return;void run(async()=>{try{return await mobileChangeItem(client,tenantId,pending.order,pending.product,pending.delta,pending.key)}catch(e){if(itemRequestRejected(e))pendingItem.current=null;throw e}},()=>{pendingItem.current=null;setMessage('Pedido salvo e confirmado.')})}
 function item(product:string,delta:number){if(!order||order.closeRequestedAt||blocked)return;if(pendingItem.current){setMessage('Confirme o último lançamento pendente antes de continuar.');return;}pendingItem.current={key:crypto.randomUUID(),order:order.id,product,delta};retryItem()}
 useEffect(()=>{if(closing&&quote.data)setReceived(Number(quote.data.remaining??quote.data.total).toFixed(2).replace('.',','))},[closing,quote.data?.remaining,quote.data?.total]);
 useEffect(()=>{window.scrollTo({top:0,behavior:'auto'})},[view]);
 const title=view==='new'?'Novo atendimento':view==='customers'?'Clientes':view==='history'?'Minhas contas':view==='order'?order?.label||'Conta':'Mesas e comandas';
 return <MobileFrame title={title} businessName={context.businessName} mode="waiter" scopeId={tenantId} client={client} loading={source.loading} error={source.error} updatedAt={source.updatedAt} onRefresh={()=>void source.refresh()} nav={<>
  <button aria-current={view==='orders'||view==='order'?'page':undefined} className={view==='orders'||view==='order'?'active':''} onClick={()=>{setView('orders');setClosing(false);setWaiveService(false);setQuery('')}}><Receipt size={22}/><span>Salão</span></button>
  <button className={view==='new'?'active':''} onClick={newOrder}><Plus size={22}/><span>Abrir mesa</span></button>
  <button className={view==='customers'?'active':''} onClick={()=>{setView('customers');setReturnToOrder(false);setQuery('')}}><Users size={22}/><span>Clientes</span></button>
  <button className={view==='history'?'active':''} onClick={()=>{setView('history');setQuery('')}}><ListChecks size={22}/><span>Minhas contas</span></button>
 </>}>
  <div className="me-mobile-role">Garçom · atendimento{context.userName?` · ${context.userName}`:''}</div>
  {view==='order'&&<OpenOrders compact orders={source.data?.orders||[]} activeId={activeId} onSelect={selectAccount} onNew={newOrder} disabled={busy} renderAction={o=><PartialPrintButton client={client} scope={tenantId} orderId={o.id} label={o.label} disabled={busy||!!pendingItem.current}/>}/>}
  {message&&<p className="me-mobile-notice" role="status">{message}</p>}
  {pendingItem.current&&!busy&&<div className="me-mobile-error" role="alert">O último lançamento precisa de confirmação. Repetir esta confirmação não duplica o item.<button disabled={blocked} onClick={retryItem}>Confirmar último lançamento</button></div>}
  {receiptId&&<AccountReceipt client={client} scope={tenantId} orderId={receiptId} onClose={()=>setReceiptId('')}/>}
  {view==='history'&&<><AccountHistory client={client} scope={tenantId} onReceipt={setReceiptId}/><PartialHistory client={client} scope={tenantId}/></>}
  {!source.data&&source.loading&&<p role="status">Carregando a operação…</p>}
  {view==='orders'&&<><details className="me-disclosure"><summary>Conferência dos meus recebimentos</summary><OperationDashboard client={client} scope={tenantId} onView={value=>{if(value==='closed')setView('history')}}/></details><div className="me-mobile-section-head"><h2>{source.data?.orders.length||0} contas abertas</h2><button className="me-primary" onClick={newOrder}><Plus size={18}/>Abrir</button></div>
   <label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar mesa ou cliente" placeholder="Mesa, comanda ou cliente" value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <OpenOrders orders={(source.data?.orders||[]).filter(o=>`${o.label} ${o.customerName||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(o=>({...o,itemsCount:o.items.reduce((n,i)=>n+Number(i.qty),0)}))} activeId={activeId} onNew={newOrder} onSelect={selectAccount} disabled={busy} renderAction={o=><PartialPrintButton client={client} scope={tenantId} orderId={o.id} label={o.label} disabled={busy||!!pendingItem.current}/>}/>
  </>}
  {view==='new'&&<form className="me-mobile-card me-mobile-form" onSubmit={openOrder}>
   <div className="me-segment" role="group" aria-label="Tipo de atendimento"><button type="button" className={kind==='table'?'active':''} onClick={()=>{setKind('table');pendingOpen.current=''}}>Mesa</button><button type="button" className={kind==='free'?'active':''} onClick={()=>{setKind('free');pendingOpen.current=''}}>Comanda</button></div>
   <label>{kind==='table'?'Número ou nome da mesa':'Comanda ou nome do cliente'}<input required autoFocus maxLength={60} inputMode="text" value={label} onChange={e=>{setLabel(e.target.value);pendingOpen.current=''}} placeholder={kind==='table'?'Ex.: 04':'Ex.: João / Balcão 12'}/></label>
   <label>Cliente <small>(opcional)</small><select value={customerId} onChange={e=>{setCustomerId(e.target.value);pendingOpen.current=''}}><option value="">Sem identificação</option>{source.data?.customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?` · ${c.phone}`:''}</option>)}</select></label>
   <button type="button" className="me-secondary" onClick={()=>{setReturnToOrder(true);setView('customers')}}>Cadastrar cliente</button>
   <button className="me-primary" disabled={blocked||!label.trim()}>{busy?'Abrindo…':'Abrir e lançar produtos'}</button>
  </form>}
  {view==='customers'&&<><form className="me-mobile-card me-mobile-form" onSubmit={saveCustomer}><h2>Cadastrar cliente</h2><label>Nome<input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={e=>setName(e.target.value)}/></label><label>Telefone <small>(opcional)</small><input inputMode="tel" autoComplete="tel" value={phone} maxLength={22} onChange={e=>setPhone(e.target.value)}/></label><button className="me-primary" disabled={blocked||name.trim().length<2}>{busy?'Salvando…':'Salvar cliente'}</button>{returnToOrder&&<button type="button" className="me-secondary" onClick={()=>setView('new')}>Voltar à abertura</button>}</form>
   <label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar cliente" placeholder="Buscar cliente" value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <div className="me-mobile-list">{source.data?.customers.filter(c=>`${c.name} ${c.phone||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(c=><article key={c.id}><div><strong>{c.name}</strong><small>{c.phone||'Sem telefone'}</small></div><button disabled={blocked} className="me-secondary" onClick={()=>{if(returnToOrder)chooseCustomer(c.id);else{setActiveId('');setKind('free');setLabel(c.name);setCustomerId(c.id);pendingOpen.current='';setView('new')}}}>{returnToOrder?'Usar':'Atender'}</button></article>)}</div>
  </>}
  {view==='order'&&order&&<><button className="me-back" onClick={()=>{setView('orders');setClosing(false);setWaiveService(false);setQuery('')}}><ArrowLeft size={18}/>Voltar às comandas</button>
   <div className="me-mobile-card"><div className="me-mobile-section-head"><h2>{order.label}</h2><strong>{mobileMoney(order.total)}</strong></div>{/^mesa /i.test(order.label.trim())&&<TableTransfer key={order.id} label={order.label} disabled={blocked||closing||!!order.closeRequestedAt||!!pendingItem.current} onSave={transferTable}/>}{manager&&<OpenAccountActions key={order.id} label={order.label} disabled={blocked||closing||!!pendingItem.current} canRename={!/^mesa /i.test(order.label.trim())&&!order.closeRequestedAt} hasPayments={Number(quote.data?.paid??order.paid)>0} onSave={updateOpenAccount}/>}<div className="me-quick-actions"><PartialPrintButton client={client} scope={tenantId} orderId={order.id} label={order.label} disabled={blocked||!!pendingItem.current}/><button className="me-secondary" disabled={blocked||!!order.closeRequestedAt} onClick={()=>{setReturnToOrder(true);setView('customers');setQuery('')}}>{order.customerName||'Identificar cliente'}</button><button className="me-secondary" disabled={busy} onClick={()=>setReceiptId(order.id)}>Conta · WhatsApp · imprimir</button></div>{order.assignedName&&<small>Atendimento: {order.assignedName}</small>}
    {order.closeRequestedAt&&<p className="me-pending" role="status">Fechamento solicitado anteriormente. Você pode informar o recebimento e fechar abaixo.</p>}
    <OrderPriceTable key={order.id} client={client} scope={tenantId} order={order} manager={manager} onChanged={source.refresh} disabled={blocked}/><details className="me-consumed"><summary>{manager?'Editar pedido':'Consumo lançado'} · {order.items.reduce((s,i)=>s+Number(i.qty),0)} itens · {mobileMoney(order.total)}</summary><div className="me-mobile-list">{order.items.map(i=><article key={i.productId}><div><strong>{i.name}</strong><small>{mobileMoney(i.unitPrice)} cada{i.note?` · ${i.note}`:''}</small>{manager&&<ItemCorrection key={`${order.id}-${i.productId}`} client={client} scope={tenantId} orderId={order.id} item={i} onChanged={async()=>{await source.refresh();await quote.refresh()}} disabled={blocked||closing||!!order.closeRequestedAt||!!pendingItem.current}/>}</div><div className="me-qty"><b>{i.qty}</b><button aria-label={`Aumentar ${i.name}`} disabled={blocked||!!order.closeRequestedAt} onClick={()=>item(i.productId,1)}>+</button></div></article>)}</div></details>{manager&&<ItemCorrectionHistory key={order.id} client={client} scope={tenantId} orderId={order.id}/>}
    {!order.items.length&&<p>Escolha um produto abaixo para lançar.</p>}
   </div>
   {!order.closeRequestedAt&&!closing&&<><div className="me-product-search"><label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar produto" value={query} placeholder="Digite para lançar um produto" onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="Limpar busca" onClick={()=>setQuery('')}>×</button>}</label><div className="me-mobile-chips">{categories.map(c=><button key={c} className={category===c?'active':''} onClick={()=>setCategory(c)}>{c}</button>)}</div></div>
    <div className="me-product-grid">{products.map(p=>{const qty=order.items.find(i=>i.productId===p.id)?.qty||0;return <article className={qty?'me-product selected':'me-product'} key={p.id}><button className="me-product-add" disabled={blocked||(p.kind==='cover'&&order.coverWaived)} onClick={()=>item(p.id,1)}>{p.imageUrl&&<img src={p.imageUrl} alt="" loading="lazy"/>}<small>{p.category}</small><strong>{p.name}</strong><b>{mobileMoney(order.items.find(i=>i.productId===p.id)?.unitPrice??(order.priceTable==='friends'&&p.kind!=='cover'?p.friendPrice??p.price:p.price))}</b></button><div className="me-product-stepper"><b aria-label={`Quantidade de ${p.name}`}>{qty}</b><button aria-label={`Lançar ${p.name}`} disabled={blocked||(p.kind==='cover'&&order.coverWaived)} onClick={()=>item(p.id,1)}>+</button></div></article>})}</div>
    {!products.length&&<p className="me-empty">Nenhum produto encontrado.</p>}
   </>}
   {closing&&<PartialPayment key={order.id} client={client} scope={tenantId} orderId={order.id} quote={quote.data} disabled={blocked||quote.loading||!!pendingItem.current} onSaved={async()=>{await Promise.all([source.refresh(),quote.refresh()])}}/>}
   {closing&&<form className="me-mobile-card me-mobile-form" onSubmit={finish}><h2>Receber e fechar</h2><p>O recebimento ficará pendente do OK do gerente ou proprietário.</p><label>Forma recebida<select value={method} disabled={busy} onChange={e=>{setMethod(e.target.value);setReceived(Number(quote.data?.remaining??quote.data?.total??order.total).toFixed(2).replace('.',','))}}>{Object.entries(paymentLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><label>Valor recebido<input required inputMode="decimal" value={received} disabled={busy} onChange={e=>setReceived(e.target.value)}/></label><ServiceChargeSummary quote={quote.data} error={quote.error} loading={quote.loading} waive={waiveService} onWaive={setWaiveService}/><p>{method==='cash'&&quote.data&&Number(received.replace(',','.'))>=Number(quote.data.remaining??quote.data.total)?`Troco ${mobileMoney(Number(received.replace(',','.'))-Number(quote.data.remaining??quote.data.total))}`:''}</p><button className="me-primary" disabled={blocked||!!pendingItem.current||quote.loading||!quote.data||Number(quote.data.remaining??quote.data.total)<=0||Number(quote.data.overpaid)>0}>{busy?'Registrando…':'Confirmar recebimento e fechar'}</button><button className="me-secondary" type="button" disabled={busy} onClick={()=>setClosing(false)}>Continuar atendimento</button></form>}
   {!closing&&<div className="me-waiter-close"><div><small>Saldo com serviço</small><strong>{mobileMoney(quote.data?.remaining??quote.data?.total??order.total)}</strong></div><button className="me-primary" disabled={blocked||!order.items.length||!!pendingItem.current||quote.loading||!quote.data} onClick={()=>{setMethod('pix');setReceived(Number(quote.data?.remaining??quote.data?.total??order.total).toFixed(2).replace('.',','));setClosing(true);window.scrollTo({top:document.body.scrollHeight,behavior:'smooth'})}}>Receber e fechar</button></div>}
  </>}
 </MobileFrame>;
}
