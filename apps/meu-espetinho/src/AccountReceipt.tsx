import {useEffect,useState} from 'react';
import {ReceiptOutput} from '@gritnews/operations';
import {accountCall,loadAccountDocument,type AccountReceipt as Receipt} from './accountApi';
import {mobileError} from './mobileApi';
export default function AccountReceipt({client,scope,orderId,onClose}:{client:any;scope:string;orderId:string;onClose:()=>void}){
 const[receipt,setReceipt]=useState<Receipt|null>(null),[document,setDocument]=useState<Awaited<ReturnType<typeof loadAccountDocument>>|null>(null),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 useEffect(()=>{let active=true;setReceipt(null);setDocument(null);setError('');void accountCall<Receipt>(client,'receipt',scope,{order_id:orderId}).then(async r=>{const doc=await loadAccountDocument(client,scope,r);if(active){setReceipt(r);setDocument(doc)}}).catch(e=>{if(active)setError(mobileError(e))});return()=>{active=false}},[client,scope,orderId,revision]);
 if(!receipt||!document)return <div className="ops-receipt-backdrop" role="dialog" aria-modal="true" aria-label="Carregando conta"><section className="ops-panel"><button onClick={onClose}>Voltar</button><p role="status">{error||'Carregando conta e configuração de impressão…'}</p>{error&&<button onClick={()=>setRevision(n=>n+1)}>Tentar carregar novamente</button>}</section></div>;
 return <ReceiptOutput data={document.data} preferences={document.preferences} whatsAppPhone={receipt.customerPhone||''} onClose={onClose}/>;
}
