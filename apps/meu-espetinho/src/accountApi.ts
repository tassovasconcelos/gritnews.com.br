import {withOperationDeadline,type ReceiptData,type ReceiptPreferences,defaultPreferences} from '@gritnews/operations';
import type {MobileItem} from './mobileApi';
export const paymentLabels:Record<string,string>={cash:'Dinheiro',pix:'PIX',credit_card:'Cartão de crédito',debit_card:'Cartão de débito',other:'Outro'};
export const reviewLabels:Record<string,string>={open:'Conta aberta',pending:'Pendente de conferência',approved:'Conferida',disputed:'Divergência apontada'};
export type AccountReceipt={id:string;label:string;customerId:string|null;customerName:string|null;customerPhone:string|null;businessName:string;logoUrl?:string|null;openedAt:string;closedAt?:string;assignedName:string|null;total:number;discount:number;serviceFee?:number;servicePercent?:number;serviceWaived?:boolean;method?:string;received?:number;changeDue?:number;paid?:number;remaining?:number;finalPayment?:number;partialPayments?:{id:string;amount:number;method:string;date:string;staffName:string|null;reviewStatus:string}[];reviewStatus:string;reviewNote?:string|null;items:MobileItem[]};
export type ClosureRow={id:string;label:string;customer_name:string|null;staff_id:string;staff_name:string|null;closed_at:string;total:number;method:string;received:number;change_due:number;review_status:string;review_note:string|null};
export type ClosureList={page:number;pageSize:number;metrics:{count:number;total:number;pendingCount:number;approvedCount:number};pending:ClosureRow[];rows:ClosureRow[];staff:{id:string;name:string|null}[]};
export async function accountCall<T>(client:any,action:string,scope:string,payload:Record<string,unknown>={}):Promise<T>{
 const r:any=await withOperationDeadline(client.rpc('me_account',{a:action,s:scope,v:payload}));if(r.error)throw r.error;return r.data;
}
export function accountDocument(r:AccountReceipt):{data:ReceiptData;preferences:ReceiptPreferences}{return {
 data:{id:r.id,label:r.label,date:r.closedAt||r.openedAt,documentTitle:r.closedAt?'CONTA NÃO FISCAL':'PRÉ-CONTA NÃO FISCAL',customer:r.customerName||undefined,
 items:r.items.map(i=>({name:i.name,quantity:Number(i.qty),unitPrice:Number(i.unitPrice)})),total:Number(r.total),discount:Number(r.discount)||0,serviceFee:r.serviceFee,servicePercent:r.servicePercent,serviceWaived:r.serviceWaived,
 payment:r.method?`${paymentLabels[r.method]||r.method} · informado pelo atendente`:r.partialPayments?.length?'Pagamentos parciais registrados':'Ainda não registrado',operator:r.assignedName||undefined,
 status:[...(r.partialPayments||[]).map(p=>`Parcial ${new Date(p.date).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})} · ${paymentLabels[p.method]||p.method}: R$ ${Number(p.amount).toFixed(2).replace('.',',')}`),r.partialPayments?.length?`Já pago: R$ ${Number(r.paid).toFixed(2).replace('.',',')} · Saldo restante: R$ ${Number(r.remaining).toFixed(2).replace('.',',')}`:'',reviewLabels[r.reviewStatus]||r.reviewStatus,r.received!=null?`Valor recebido: R$ ${Number(r.received).toFixed(2).replace('.',',')}`:'',Number(r.changeDue)>0?`Troco: R$ ${Number(r.changeDue).toFixed(2).replace('.',',')}`:'',r.reviewNote||''].filter(Boolean).join(' · ')},
 preferences:{...defaultPreferences,businessName:r.businessName,logoUrl:r.logoUrl||'',footer:'Obrigado pela preferência!'}
};}
