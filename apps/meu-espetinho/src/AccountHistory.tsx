import {useRef,useState} from 'react';
import {accountCall,paymentLabels,reviewLabels,type ClosureList,type ClosureRow} from './accountApi';
import {localBusinessDay,mobileError,mobileMoney,mobileTime,periodStart} from './mobileApi';
import {useMobileData} from './useMobileData';
export default function AccountHistory({client,scope,manager=false,onReceipt,onChanged}:{client:any;scope:string;manager?:boolean;onReceipt:(id:string)=>void;onChanged?:()=>void}){
 const[from,setFrom]=useState(localBusinessDay),[to,setTo]=useState(localBusinessDay),[page,setPage]=useState(0),[staff,setStaff]=useState('');
 const[tab,setTab]=useState<'pending'|'period'>('pending'),[query,setQuery]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false);
 const data=useMobileData<ClosureList>(client,scope,manager?'review_list':'history',{from,to,page,staff_id:staff||null},'account');
 function period(days:number){setFrom(periodStart(days));setTo(localBusinessDay());setPage(0)}
 async function review(id:string,action:'approve'|'dispute',note:string){if(lock.current)return;lock.current=true;setBusy(true);setMessage('');
  try{await accountCall(client,action,scope,{order_id:id,note});await data.refresh();onChanged?.();setMessage(action==='approve'?'Conta conferida. O recebimento não foi duplicado.':'Divergência registrada para acompanhamento.')}catch(e){setMessage(mobileError(e))}finally{lock.current=false;setBusy(false)}
 }
 const d=data.data,rows=(tab==='pending'?d?.pending:d?.rows)||[];
 return <section className="me-account-history"><h2>{manager?'Conferência e prestação de contas':'Minha prestação de contas'}</h2><p>{manager?'Confira quem fechou, o consumo e o recebimento. O OK valida a conta já registrada.':'Suas contas fechadas ficam aqui até a gestão conferir. Você pode abrir, imprimir e compartilhar cada conta.'}</p>
  <div className="me-mobile-period"><div className="me-mobile-chips"><button onClick={()=>period(1)}>Hoje</button><button onClick={()=>period(7)}>7 dias</button><button onClick={()=>period(30)}>30 dias</button></div><div><label>De<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setPage(0)}}/></label><label>Até<input type="date" value={to} onChange={e=>{setTo(e.target.value);setPage(0)}}/></label></div></div>
  {manager&&<label className="me-filter-label">Garçom / responsável<select value={staff} onChange={e=>{setStaff(e.target.value);setPage(0)}}><option value="">Todos</option>{d?.staff.map(s=><option key={s.id} value={s.id}>{s.name||'Responsável sem nome'}</option>)}</select></label>}
  {data.error&&<p className="me-mobile-error" role="alert">{data.error}<button onClick={()=>void data.refresh()}>Atualizar</button></p>}
  {message&&<p className="me-mobile-notice" role="status">{message}</p>}
  {d&&<><div className="me-manager-metrics"><article><small>Fechadas no período</small><strong>{mobileMoney(d.metrics.total)}</strong><span>{d.metrics.count} contas</span></article><article><small>Conferência no período</small><strong>{d.metrics.approvedCount} OK</strong><span>{d.metrics.pendingCount} aguardando / divergentes</span></article></div>
   <div className="me-segment"><button className={tab==='pending'?'active':''} onClick={()=>{setTab('pending');setQuery('')}}>Pendentes · {d.pending.length}</button><button className={tab==='period'?'active':''} onClick={()=>{setTab('period');setQuery('')}}>Contas do período</button></div><p className="me-help">{tab==='pending'?'Pendências de todos os dias para este responsável.':'Contas fechadas nas datas selecionadas, em horário de Brasília.'}</p>
   <label className="me-filter-label">Buscar nesta lista<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Mesa, cliente ou responsável"/></label>
   <div className="me-mobile-list">{rows.filter(o=>`${o.label} ${o.customer_name||''} ${o.staff_name||''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(o=><ReviewCard key={o.id} row={o} manager={manager} busy={busy||data.loading||!!data.error} onReceipt={onReceipt} onReview={review}/>)}</div>
   {!rows.length&&<div className="me-empty">{tab==='pending'?'Nenhuma conta pendente de conferência.':'Nenhuma conta fechada nesse período.'}</div>}
   {tab==='period'&&<div className="me-pagination"><button disabled={!page||data.loading} onClick={()=>setPage(p=>p-1)}>Anterior</button><span>Página {page+1}</span><button disabled={(page+1)*d.pageSize>=d.metrics.count||data.loading} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>}
  </>}
  {data.loading&&<p role="status">Atualizando prestação de contas…</p>}
 </section>;
}
function ReviewCard({row:o,manager,busy,onReceipt,onReview}:{row:ClosureRow;manager:boolean;busy:boolean;onReceipt:(id:string)=>void;onReview:(id:string,a:'approve'|'dispute',note:string)=>Promise<void>}){
 const[note,setNote]=useState('');return <details className={`me-mobile-card me-review-card ${o.review_status==='approved'?'me-reviewed':'me-pending'}`}><summary><div><strong>{o.label}</strong><small>{o.customer_name||'Sem identificação'} · {mobileTime(o.closed_at)}</small><span className="me-status">{reviewLabels[o.review_status]}</span></div><b>{mobileMoney(o.total)}</b></summary>
  <p>Fechada por <strong>{o.staff_name||'Responsável sem nome'}</strong></p><div className="me-line"><span>Forma informada</span><b>{paymentLabels[o.method]||o.method}</b></div><div className="me-line"><span>Recebido</span><b>{mobileMoney(o.received)}</b></div>{Number(o.change_due)>0&&<div className="me-line"><span>Troco</span><b>{mobileMoney(o.change_due)}</b></div>}{o.review_note&&<p className="me-mobile-notice">{o.review_note}</p>}
  <button className="me-secondary me-full" disabled={!!o.management_adjusted&&!manager} onClick={()=>onReceipt(o.id)}>{o.management_adjusted&&!manager?'Conta ajustada: solicite o cupom à gestão':'Abrir conta · WhatsApp · impressão · imagem'}</button>
  {manager&&o.review_status!=='approved'&&<div className="me-mobile-form"><label>Observação de conferência<textarea maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="Se houver diferença, descreva aqui"/></label><button className="me-primary" disabled={busy} onClick={()=>void onReview(o.id,'approve',note)}>OK, conta conferida</button><button className="me-secondary" disabled={busy||note.trim().length<3} onClick={()=>void onReview(o.id,'dispute',note)}>Apontar divergência</button></div>}
 </details>;
}
