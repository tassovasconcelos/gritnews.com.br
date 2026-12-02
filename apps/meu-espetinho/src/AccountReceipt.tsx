import {useEffect,useState} from 'react';
import {ReceiptOutput} from '@gritnews/operations';
import {accountCall,accountDocument,type AccountReceipt as Receipt} from './accountApi';
import {mobileError} from './mobileApi';
export default function AccountReceipt({client,scope,orderId,onClose}:{client:any;scope:string;orderId:string;onClose:()=>void}){
 const[receipt,setReceipt]=useState<Receipt|null>(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;void accountCall<Receipt>(client,'receipt',scope,{order_id:orderId}).then(r=>{if(active)setReceipt(r)}).catch(e=>{if(active)setError(mobileError(e))});return()=>{active=false}},[client,scope,orderId]);
 if(!receipt)return <div className="ops-receipt-backdrop" role="dialog" aria-modal="true" aria-label="Carregando conta"><section className="ops-panel"><button onClick={onClose}>Voltar</button><p role="status">{error||'Carregando a conta salva…'}</p></section></div>;
 const document=accountDocument(receipt);return <ReceiptOutput data={document.data} preferences={document.preferences} whatsAppPhone={receipt.customerPhone||''} onClose={onClose}/>;
}
