import {useRef,useState} from 'react';
import {printReceipt} from '@gritnews/operations';
import {accountCall,accountDocument,type AccountReceipt as Receipt} from './accountApi';
import {mobileError} from './mobileApi';
import AccountReceipt from './AccountReceipt';
export default function PartialPrintButton({client,scope,orderId,label,disabled=false}:{client:any;scope:string;orderId:string;label:string;disabled?:boolean}){
 const[busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState(false);const lock=useRef(false);
 async function print(){if(lock.current||disabled)return;lock.current=true;setBusy(true);setError('');let popup:Window|null=null;
  try{
   // Reserve the print window inside the click, before the network request.
   popup=window.open('','_blank','width=440,height=760');if(!popup)throw Error('Permita a janela de impressão ou abra a prévia abaixo.');popup.opener=null;popup.document.write('<p>Carregando parcial de consumo…</p>');
   const receipt=await accountCall<Receipt>(client,'receipt',scope,{order_id:orderId});
   if(receipt.closedAt)throw Error('Esta conta já foi fechada. Atualize as comandas para consultar o cupom final.');
   if(popup.closed)throw Error('A janela de impressão foi fechada. Toque em Imprimir parcial para tentar novamente.');
   const doc=accountDocument(receipt);doc.data.documentTitle='PARCIAL DE CONSUMO — NÃO FISCAL';doc.data.date=new Date().toISOString();
   doc.data.status=[doc.data.status,'Conferência de consumo. A conta permanece aberta.'].filter(Boolean).join(' · ');
   doc.preferences.footer='Confira os itens com a equipe. Esta parcial não comprova pagamento.';
   await printReceipt(doc.data,doc.preferences,popup);
  }catch(e){try{popup?.close()}catch{}setError(e instanceof Error&&/^(Permita|Esta conta|A janela)/.test(e.message)?e.message:mobileError(e));}
  finally{lock.current=false;setBusy(false)}
 }
 return <div className="me-print-partial"><button type="button" disabled={disabled||busy} aria-label={`Imprimir parcial de ${label}`} onClick={()=>void print()}>{busy?'Preparando parcial…':'Imprimir parcial'}</button>{error&&<><small role="alert">{error}</small><button type="button" onClick={()=>setPreview(true)}>Abrir prévia da conta</button></>}{preview&&<AccountReceipt client={client} scope={scope} orderId={orderId} onClose={()=>setPreview(false)}/>}</div>;
}
