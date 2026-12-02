import './open-accounts.css';
export type OpenAccount={id:string;label:string;customerName?:string|null;total?:number;closeRequestedAt?:string|null};
export default function OpenOrders({orders,activeId,onSelect,onNew,disabled=false}:{orders:OpenAccount[];activeId:string|null;onSelect:(id:string)=>void;onNew:()=>void;disabled?:boolean}){
 return <section className="me-open-accounts" aria-label="Todas as contas abertas"><div className="me-open-heading"><strong>Mesas e comandas abertas · {orders.length}</strong><button disabled={disabled} onClick={onNew}>+ Nova comanda</button></div><div className="me-open-switcher">{orders.map(o=><button key={o.id} aria-pressed={o.id===activeId} className={o.id===activeId?'active':''} disabled={disabled} onClick={()=>onSelect(o.id)}><strong>{o.label}</strong>{o.customerName&&<small>{o.customerName}</small>}{o.closeRequestedAt&&<small>Fechamento solicitado</small>}</button>)}{!orders.length&&<small>Nenhuma conta aberta.</small>}</div></section>;
}
