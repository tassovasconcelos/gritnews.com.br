import type {ReactNode} from 'react';
import './open-accounts.css';
export type OpenAccount={id:string;label:string;customerName?:string|null;total?:number;closeRequestedAt?:string|null};
export default function OpenOrders({orders,activeId,onSelect,onNew,disabled=false,renderAction}:{orders:OpenAccount[];activeId:string|null;onSelect:(id:string)=>void;onNew:()=>void;disabled?:boolean;renderAction?:(order:OpenAccount)=>ReactNode}){
 return <section className="me-open-accounts" aria-label="Todas as contas abertas"><div className="me-open-heading"><strong>Mesas e comandas abertas · {orders.length}</strong><button disabled={disabled} onClick={onNew}>+ Nova comanda</button></div><div className="me-open-switcher">{orders.map(o=><div className="me-open-account" key={o.id}><button aria-pressed={o.id===activeId} className={o.id===activeId?'active':''} disabled={disabled} onClick={()=>onSelect(o.id)}><strong>{o.label}</strong>{o.customerName&&<small>{o.customerName}</small>}{o.closeRequestedAt&&<small>Fechamento solicitado</small>}</button>{renderAction?.(o)}</div>)}{!orders.length&&<small>Nenhuma conta aberta.</small>}</div></section>;
}
