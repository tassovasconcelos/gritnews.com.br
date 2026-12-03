import {withOperationDeadline,loadPreferences,type ReceiptData,type ReceiptPreferences,defaultPreferences} from '@gritnews/operations';
import type {MobileItem} from './mobileApi';
export const paymentLabels:Record<string,string>={cash:'Dinheiro',pix:'PIX',credit_card:'Cartão de crédito',debit_card:'Cartão de débito',other:'Outro'};
export const reviewLabels:Record<string,string>={legacy:'Registro anterior',open:'Conta aberta',pending:'Pendente de conferência',approved:'Conferida',disputed:'Divergência apontada'};
export type AccountReceipt={priceTable?:string;id:string;label:string;customerId:string|null;customerName:string|null;customerPhone:string|null;businessName:string;logoUrl?:string|null;openedAt:string;closedAt?:string;assignedName:string|null;total:number;discount:number;serviceFee?:number;servicePercent?:number;serviceWaived?:boolean;method?:string;received?:number;changeDue?:number;creditRelief?:number;originalTotal?:number;adjustmentDiscount?:number;adjustmentReason?:string;refundPending?:number;refunded?:number;coverRemoved?:boolean;paid?:number;remaining?:number;finalPayment?:number;partialPayments?:{id:string;amount:number;method:string;date:string;staffName:string|null;reviewStatus:string}[];reviewStatus:string;reviewNote?:string|null;items:MobileItem[]};
export type ClosureRow={id:string;label:string;customer_name:string|null;staff_id:string;staff_name:string|null;closed_at:string;total:number;method:string;received:number;change_due:number;review_status:string;review_note:string|null;management_adjusted?:boolean};
export type ClosureList={page:number;pageSize:number;metrics:{count:number;total:number;pendingCount:number;approvedCount:number};pending:ClosureRow[];rows:ClosureRow[];staff:{id:string;name:string|null}[]};
export async function accountCall<T>(client:any,action:string,scope:string,payload:Record<string,unknown>={}):Promise<T>{
 const r:any=await withOperationDeadline(client.rpc('me_account',{a:action,s:scope,v:payload}));if(r.error)throw r.error;return r.data;
}
export function accountDocument(r:AccountReceipt):{data:ReceiptData;preferences:ReceiptPreferences}{return {
 data:{id:r.id,label:r.label,date:r.closedAt||r.openedAt,documentTitle:r.closedAt?'CONTA NÃO FISCAL':'PRÉ-CONTA NÃO FISCAL',customer:r.customerName||undefined,
 items:r.items.map(i=>({name:i.note?`${i.name} · ${i.note}`:i.name,quantity:Number(i.qty),unitPrice:Number(i.unitPrice)})),total:Number(r.total),discount:Number(r.discount)||0,serviceFee:r.serviceFee,servicePercent:r.servicePercent,serviceWaived:r.serviceWaived,
 payment:r.method?`${r.method==='fiado'?'Fiado':paymentLabels[r.method]||r.method} · informado pelo atendente`:r.partialPayments?.length?'Pagamentos parciais registrados':'Ainda não registrado',operator:r.assignedName||undefined,
 status:[r.priceTable==='friends'?'Tabela Amigos':'',Number(r.creditRelief)>0?`Abatido do fiado: R$ ${Number(r.creditRelief).toFixed(2).replace('.',',')} (sem recebimento)`:'',Number(r.adjustmentDiscount)>0?`Total original: R$ ${Number(r.originalTotal).toFixed(2).replace('.',',')} · Ajuste: R$ ${Number(r.adjustmentDiscount).toFixed(2).replace('.',',')} · Devolução pendente: R$ ${Number(r.refundPending).toFixed(2).replace('.',',')} · Devolvido: R$ ${Number(r.refunded).toFixed(2).replace('.',',')}`:'',r.coverRemoved?'Couvert dispensado pela gestão':'',r.adjustmentReason||'',...(r.partialPayments||[]).map(p=>`Parcial ${new Date(p.date).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} · ${paymentLabels[p.method]||p.method}: R$ ${Number(p.amount).toFixed(2).replace('.',',')}`),(!r.closedAt||r.partialPayments?.length)?`Já pago: R$ ${Number(r.paid??0).toFixed(2).replace('.',',')} · Saldo restante: R$ ${Number(r.remaining??r.total).toFixed(2).replace('.',',')}`:'',reviewLabels[r.reviewStatus]||r.reviewStatus,r.received!=null?`Valor recebido: R$ ${Number(r.received).toFixed(2).replace('.',',')}`:'',Number(r.changeDue)>0?`Troco: R$ ${Number(r.changeDue).toFixed(2).replace('.',',')}`:'',r.reviewNote||''].filter(Boolean).join(' · ')},
 preferences:{...defaultPreferences,businessName:r.businessName,logoUrl:r.logoUrl||'',footer:'Obrigado pela preferência!'}
};}

export async function loadAccountDocument(client:any,scope:string,receipt:AccountReceipt){
 const doc=accountDocument(receipt);
 doc.preferences=await loadPreferences(client,'meu-espetinho',scope,doc.preferences);
 return doc;
}
