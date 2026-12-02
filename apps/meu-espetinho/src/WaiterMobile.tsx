import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowLeft,Check,Plus,Receipt,Search,Users} from 'lucide-react';
import MobileFrame from './MobileFrame';
import {mobileCall,mobileChangeItem,mobileError,mobileMoney,mobileTime,type MobileContext,type MobileCustomer,type MobileState} from './mobileApi';
import {useMobileData} from './useMobileData';

export default function WaiterMobile({client,tenantId,context}:{client:any;tenantId:string;context:MobileContext}){
 const source=useMobileData<MobileState>(client,tenantId,'state');
 const[view,setView]=useState<'orders'|'new'|'order'|'customers'>('orders'),[activeId,setActiveId]=useState('');
 const[query,setQuery]=useState(''),[category,setCategory]=useState('Todos'),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const[kind,setKind]=useState<'table'|'free'>('table'),[label,setLabel]=useState(''),[customerId,setCustomerId]=useState('');
 const[name,setName]=useState(''),[phone,setPhone]=useState(''),[returnToOrder,setReturnToOrder]=useState(false);
 const lock=useRef(false),pendingOpen=useRef('');
 const pendingItem=useRef<{key:string;order:string;product:string;delta:number}|null>(null);
 const order=source.data?.orders.find(o=>o.id===activeId);
 const blocked=busy||!!source.error||!source.data;
 const categories=useMemo(()=>['Todos',...new Set(source.data?.products.map(p=>p.category)||[])],[source.data?.products]);
 const products=useMemo(()=>source.data?.products.filter(p=>(category==='Todos'||p.category===category)&&`${p.name} ${p.category}`.toLocaleLowerCase('pt-BR').includes(query.toLocaleLowerCase('pt-BR')))||[],[source.data?.products,category,query]);
 useEffect(()=>{if(activeId&&source.data&&!source.loading&&!source.data.orders.some(o=>o.id===activeId)){setActiveId('');setView('orders');setMessage('Essa conta foi encerrada. A lista está atualizada.')}},[activeId,source.data,source.loading]);
 async function run<T>(work:()=>Promise<T>,done?:(result:T)=>void){
  if(lock.current||blocked)return;lock.current=true;setBusy(true);setMessage('');
  try{const result=await work();await source.refresh();done?.(result);}
  catch(e){setMessage(mobileError(e));await source.refresh();}
  finally{lock.current=false;setBusy(false)}
 }
 function newOrder(){setActiveId('');setLabel('');setCustomerId('');pendingOpen.current='';setQuery('');setView('new');setMessage('')}
 async function openOrder(e:React.FormEvent){e.preventDefault();if(!label.trim())return;
  if(!pendingOpen.current)pendingOpen.current=crypto.randomUUID();
  await run(()=>mobileCall<{ok:boolean;id:string}>(client,'open',tenantId,{id:pendingOpen.current,kind,label:label.trim(),customer_id:customerId||null}),r=>{setActiveId(r.id);setView('order');setQuery('');setCategory('Todos');pendingOpen.current='';setMessage('Comanda aberta e salva.')});
 }
 async function saveCustomer(e:React.FormEvent){e.preventDefault();await run(()=>mobileCall<{ok:boolean;customer:MobileCustomer}>(client,'customer_save',tenantId,{name,phone}),r=>{setCustomerId(r.customer.id);setName('');setPhone('');setMessage(`Cliente ${r.customer.name} disponível para atendimento.`);if(returnToOrder){setView('new');setReturnToOrder(false)}})}
 function retryItem(){const pending=pendingItem.current;if(!pending)return;void run(async()=>{try{return await mobileChangeItem(client,tenantId,pending.order,pending.product,pending.delta,pending.key)}catch(e){if(/closing_requested|order_not_open|product_unavailable|product_not_found|forbidden/.test(String((e as Error)?.message)))pendingItem.current=null;throw e}},()=>{pendingItem.current=null;setMessage('Pedido salvo e confirmado.')})}
 function item(product:string,delta:number){if(!order||order.closeRequestedAt||blocked)return;if(pendingItem.current){setMessage('Confirme o último lançamento pendente antes de continuar.');return;}pendingItem.current={key:crypto.randomUUID(),order:order.id,product,delta};retryItem()}
 const title=view==='new'?'Abrir mesa ou comanda':view==='customers'?'Clientes':view==='order'?order?.label||'Conta':'Mesas e comandas';
 return <MobileFrame title={title} businessName={context.businessName} mode="waiter" scopeId={tenantId} client={client} loading={source.loading} error={source.error} updatedAt={source.updatedAt} onRefresh={()=>void source.refresh()} nav={<>
  <button className={view==='orders'||view==='order'?'active':''} onClick={()=>{setView('orders');setQuery('')}}><Receipt size={22}/><span>Comandas</span></button>
  <button className={view==='new'?'active':''} onClick={newOrder}><Plus size={22}/><span>Abrir mesa</span></button>
  <button className={view==='customers'?'active':''} onClick={()=>{setView('customers');setReturnToOrder(false);setQuery('')}}><Users size={22}/><span>Clientes</span></button>
 </>}>
  <div className="me-mobile-role">Garçom · atendimento{context.userName?` · ${context.userName}`:''}</div>
  {message&&<p className="me-mobile-notice" role="status">{message}</p>}
  {pendingItem.current&&!busy&&<div className="me-mobile-error" role="alert">O último lançamento precisa de confirmação. Repetir esta confirmação não duplica o item.<button disabled={blocked} onClick={retryItem}>Confirmar último lançamento</button></div>}
  {!source.data&&source.loading&&<p role="status">Carregando a operação…</p>}
  {view==='orders'&&<><div className="me-mobile-section-head"><h2>{source.data?.orders.length||0} contas abertas</h2><button className="me-primary" onClick={newOrder}><Plus size={18}/>Abrir</button></div>
   <label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar mesa ou cliente" placeholder="Mesa, comanda ou cliente" value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <div className="me-order-grid">{source.data?.orders.filter(o=>`${o.label} ${o.customerName||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(o=><button className={`me-order-card ${o.closeRequestedAt?'requested':''}`} key={o.id} onClick={()=>{setActiveId(o.id);setView('order');setQuery('');setMessage('')}}>
    <span className="me-status">{o.closeRequestedAt?'Fechamento solicitado':'Em atendimento'}</span><h3>{o.label}</h3><p>{o.customerName||'Cliente não identificado'}</p><div><span>{o.items.reduce((s,i)=>s+Number(i.qty),0)} itens</span><strong>{mobileMoney(o.total)}</strong></div><small>Aberta {mobileTime(o.openedAt)}</small>
   </button>)}</div>{source.data&&!source.data.orders.length&&<div className="me-empty"><Check/><h3>Nenhuma conta aberta</h3><p>Toque em Abrir mesa para começar.</p></div>}</>}
  {view==='new'&&<form className="me-mobile-card me-mobile-form" onSubmit={openOrder}>
   <div className="me-segment" role="group" aria-label="Tipo de atendimento"><button type="button" className={kind==='table'?'active':''} onClick={()=>{setKind('table');pendingOpen.current=''}}>Mesa</button><button type="button" className={kind==='free'?'active':''} onClick={()=>{setKind('free');pendingOpen.current=''}}>Comanda</button></div>
   <label>{kind==='table'?'Número ou nome da mesa':'Número ou nome da comanda'}<input required autoFocus maxLength={60} inputMode={kind==='table'?'numeric':'text'} value={label} onChange={e=>{setLabel(e.target.value);pendingOpen.current=''}} placeholder={kind==='table'?'Ex.: 04':'Ex.: Balcão 12'}/></label>
   <label>Cliente <small>(opcional)</small><select value={customerId} onChange={e=>{setCustomerId(e.target.value);pendingOpen.current=''}}><option value="">Sem identificação</option>{source.data?.customers.map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?` · ${c.phone}`:''}</option>)}</select></label>
   <button type="button" className="me-secondary" onClick={()=>{setReturnToOrder(true);setView('customers')}}>Cadastrar cliente</button>
   <button className="me-primary" disabled={blocked||!label.trim()}>{busy?'Abrindo…':'Abrir e lançar produtos'}</button>
  </form>}
  {view==='customers'&&<><form className="me-mobile-card me-mobile-form" onSubmit={saveCustomer}><h2>Cadastrar cliente</h2><label>Nome<input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={e=>setName(e.target.value)}/></label><label>Telefone <small>(opcional)</small><input inputMode="tel" autoComplete="tel" value={phone} maxLength={22} onChange={e=>setPhone(e.target.value)}/></label><button className="me-primary" disabled={blocked||name.trim().length<2}>{busy?'Salvando…':'Salvar cliente'}</button>{returnToOrder&&<button type="button" className="me-secondary" onClick={()=>setView('new')}>Voltar à abertura</button>}</form>
   <label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar cliente" placeholder="Buscar cliente" value={query} onChange={e=>setQuery(e.target.value)}/></label>
   <div className="me-mobile-list">{source.data?.customers.filter(c=>`${c.name} ${c.phone||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(c=><article key={c.id}><div><strong>{c.name}</strong><small>{c.phone||'Sem telefone'}</small></div>{returnToOrder&&<button className="me-secondary" onClick={()=>{setCustomerId(c.id);setView('new');setReturnToOrder(false)}}>Usar</button>}</article>)}</div>
  </>}
  {view==='order'&&order&&<><button className="me-back" onClick={()=>{setView('orders');setQuery('')}}><ArrowLeft size={18}/>Voltar às comandas</button>
   <div className="me-mobile-card"><div className="me-mobile-section-head"><h2>{order.label}</h2><strong>{mobileMoney(order.total)}</strong></div><p>{order.customerName||'Cliente não identificado'}</p>{order.assignedName&&<small>Atendimento: {order.assignedName}</small>}
    {order.closeRequestedAt&&<p className="me-pending" role="status">Fechamento solicitado {mobileTime(order.closeRequestedAt)}. Aguarde o caixa; novos itens estão bloqueados.</p>}
    <div className="me-mobile-list">{order.items.map(i=><article key={i.productId}><div><strong>{i.name}</strong><small>{mobileMoney(i.unitPrice)} cada</small></div><div className="me-qty"><button aria-label={`Diminuir ${i.name}`} disabled={blocked||!!order.closeRequestedAt} onClick={()=>item(i.productId,-1)}>−</button><b>{i.qty}</b><button aria-label={`Aumentar ${i.name}`} disabled={blocked||!!order.closeRequestedAt} onClick={()=>item(i.productId,1)}>+</button></div></article>)}</div>
    {!order.items.length&&<p>Escolha um produto abaixo para lançar.</p>}
   </div>
   {!order.closeRequestedAt&&<><label className="me-mobile-search"><Search size={19}/><input aria-label="Buscar produto" value={query} placeholder="Buscar produto" onChange={e=>setQuery(e.target.value)}/></label><div className="me-mobile-chips">{categories.map(c=><button key={c} className={category===c?'active':''} onClick={()=>setCategory(c)}>{c}</button>)}</div>
    <div className="me-product-grid">{products.map(p=><button key={p.id} disabled={blocked} onClick={()=>item(p.id,1)}>{p.imageUrl&&<img src={p.imageUrl} alt="" loading="lazy"/>}<small>{p.category}</small><strong>{p.name}</strong><b>{mobileMoney(p.price)}</b><span><Plus size={16}/>Adicionar</span></button>)}</div>
    {!products.length&&<p className="me-empty">Nenhum produto encontrado.</p>}
    <div className="me-waiter-close"><div><small>Total da conta</small><strong>{mobileMoney(order.total)}</strong></div><button className="me-primary" disabled={blocked||!order.items.length||!!pendingItem.current} onClick={()=>void run(()=>mobileCall(client,'request_close',tenantId,{order_id:order.id}),()=>{setMessage('Fechamento solicitado. O caixa concluirá o pagamento.');setView('orders');setQuery('')})}>{busy?'Salvando…':'Solicitar fechamento'}</button></div>
   </>}
  </>}
 </MobileFrame>;
}
