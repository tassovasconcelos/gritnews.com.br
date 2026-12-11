import {withOperationDeadline} from '@gritnews/operations';
export type MobileRole='owner'|'manager'|'cashier'|'attendant';
export type MobileContext={role:MobileRole;businessName:string;userName?:string|null};
export type MobileCustomer={id:string;name:string;phone:string|null};
export type MobileItem={revision?:number;note?:string|null;kind?:string;productId:string;name:string;qty:number;unitPrice:number};
export type MobileOrder={priceTable?:string;pricingLocked?:boolean;coverWaived?:boolean;paid?:number;remaining?:number;id:string;label:string;customerId:string|null;customerName:string|null;openedAt:string;assignedName:string|null;total:number;closeRequestedAt:string|null;items:MobileItem[]};
export type MobileProduct={friendPrice?:number|null;kind?:string;id:string;name:string;category:string;price:number;imageUrl?:string|null};
export type MobileState=MobileContext&{orders:MobileOrder[];customers:MobileCustomer[];products:MobileProduct[]};
export type ManagerOverview={from:string;to:string;updatedAt:string;metrics:{revenue:number;sales:number;ticket:number};openOrders:MobileOrder[];salesCount:number;page:number;pageSize:number;
 sales:{id:string;label:string;total:number;closed_at:string;customer_name:string|null;seller_name:string|null;settlement_status:string;items:{name:string;quantity:number;unitPrice:number}[]}[];
 visitors:{id:string;name:string;phone:string|null;visits:number;last_visit:string;spent:number}[];
 products:(MobileProduct&{cost:number|null;stock:number;active:boolean})[];
 payments:{method:string;amount:number}[];cashRegisters:{id:string;status:string;opening_amount:number;closing_amount:number|null;opened_at:string;closed_at:string|null}[];
 cashMovements:{type:string;amount:number}[];receivables:number;inventoryMovements:{id:string;product_name:string;movement_type:string;quantity_delta:number;balance_after:number;created_at:string}[]};

export function mobileExperience(role:MobileRole,mode:string|null,small:boolean){
 if(role==='attendant')return 'waiter';
 if(mode==='waiter')return 'waiter';
 if((role==='owner'||role==='manager')&&(mode==='manager'||(small&&mode!=='web')))return 'manager';
 return 'web';
}
export function localBusinessDay(date=new Date()){
 const p=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
 return `${p.find(x=>x.type==='year')!.value}-${p.find(x=>x.type==='month')!.value}-${p.find(x=>x.type==='day')!.value}`;
}
export function periodStart(days:number,today=localBusinessDay()){
 const d=new Date(`${today}T12:00:00Z`);d.setUTCDate(d.getUTCDate()-(days-1));return d.toISOString().slice(0,10);
}
export function experienceUrl(mode:'web'|'waiter'|'manager',href=location.href){const u=new URL(href);u.searchParams.set('mode',mode);u.searchParams.delete('section');return u.pathname+u.search;}
export const mobileMoney=(v:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v)||0);
export const mobileTime=(v:string)=>new Date(v).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const errors:Record<string,string>={operation_module_unavailable:'Este módulo não está habilitado para seu perfil nesta operação.',invalid_product_fields:'Confira nome, categoria, preço, custo e estoque. Use valores válidos e preço maior que zero.',promo_must_discount:'O preço do Happy Hour deve ser menor que o preço normal do produto.',item_correction_required:'Peça à gestão para corrigir o lançamento com justificativa.',price_table_locked:'A tabela fica travada após o primeiro lançamento. Abra um novo atendimento.',friends_table_empty:'Cadastre ao menos um preço na tabela Amigos antes de usar.',invalid_friend_price:'Informe um preço maior que zero com até dois centavos.',item_changed_refresh_required:'Este item mudou. Atualize e confira antes de corrigir.',correction_below_received:'O novo total ficaria igual ou abaixo dos valores já recebidos. Confira os parciais antes de corrigir.',invalid_item_correction:'Confira quantidade, preço e observação.',edit_conflict:'Essa solicitação já foi usada. Atualize e confira.',refund_pending_before_archive:'Há devolução pendente. Registre a devolução antes de arquivar.',review_partials_before_archive:'Confira os pagamentos parciais antes de arquivar.',cover_waived_for_order:'O couvert foi dispensado pela gestão nesta conta e não pode ser relançado.',adjusted_receipt_management_only:'Somente gerente, proprietário ou suporte autorizado pode reimprimir esta conta ajustada.',cover_removal_forbidden:'Somente gerente ou proprietário pode retirar o couvert.',invalid_cover_price:'Informe um valor válido para o couvert.',invalid_promo_price:'Informe um preço promocional maior que zero.',adjustment_reason_required:'Informe uma justificativa de 3 a 500 caracteres.',select_adjustment:'Selecione a taxa ou o couvert que deseja retirar.',closed_order_required:'Selecione uma conta já fechada.',invalid_refund:'Confira a devolução pendente e atualize a conta.',credit_adjustment_requires_reconciliation:'Conta fiada exige conciliação do crédito antes de ajustar.',product_price_changed_refresh_required:'O preço mudou. Atualize os produtos antes de lançar.',invalid_partial_amount:'Informe um valor parcial válido com até dois centavos.',partial_must_be_less_than_remaining:'O parcial deve ser menor que o saldo. Para quitar, use o fechamento final.',partial_conflict:'Este parcial já existe com outros dados. Confira o histórico.',invalid_remaining_amount:'O saldo precisa ser conferido pela gestão antes de fechar.',service_waiver_forbidden:'Somente gerente ou proprietário pode retirar a taxa de serviço.',invalid_service_percent:'Informe uma taxa entre 0 e 30%.',invalid_received_amount:'Confira o valor recebido. Para PIX ou cartão, informe o total exato; em dinheiro, informe o valor entregue para calcular o troco.',order_total_changed_refresh_required:'O consumo mudou. Confira o total atualizado antes de fechar.',closure_conflict:'Esta conta já foi fechada. Consulte Minhas contas antes de repetir.',review_note_required:'Descreva a divergência com pelo menos 3 caracteres.',already_reviewed:'Esta conta já está conferida.',forbidden:'Seu perfil não tem permissão para esta ação.',closing_requested:'O fechamento já foi solicitado. Peça ao caixa para liberar novos itens.',table_already_open:'Essa mesa ou comanda já está aberta. Atualize a lista e selecione-a.',empty_order:'Lance ao menos um produto antes de solicitar o fechamento.',invalid_customer_name:'Informe um nome com pelo menos 2 caracteres.',invalid_customer_phone:'Confira o telefone: informe de 10 a 15 dígitos, ou deixe vazio.',order_not_open:'A conta já foi encerrada. Atualize a lista.',invalid_period:'Escolha um período válido de até 366 dias.',product_unavailable:'Esse produto foi desativado. Atualize o cardápio.'};
Object.assign(errors,{
 invalid_destination_table:'Informe o número ou nome da mesa de destino.',
 order_table_changed:'A mesa desta conta mudou em outro dispositivo. Confira o salão e tente novamente.',
 order_not_table:'Este atendimento não está vinculado a uma mesa.',
 account_has_payments:'Esta conta tem recebimento registrado. Confira os pagamentos antes de cancelar.',
 invalid_account_label:'Informe um nome válido para a comanda. Para mudar uma mesa, use Trocar mesa.',
 order_label_changed:'O nome da conta mudou em outro dispositivo. Confira o salão e tente novamente.',
 product_not_found:'O produto saiu do cardápio. Escolha outro produto.',
 item_not_found:'Este item já foi removido. Confira o pedido atualizado.',
});
export function mobileError(e:unknown){const m=String((e as {message?:string})?.message||'');return Object.entries(errors).find(([k])=>m.includes(k))?.[1]||'Não foi possível confirmar. Atualize os dados e confira antes de repetir.';}
export async function mobileCall<T>(client:any,action:string,scope:string,payload:Record<string,unknown>={}):Promise<T>{
 if(!client)throw new Error('offline');
 const r:any=await withOperationDeadline(client.rpc('me_mobile',{a:action,s:scope,v:payload}));if(r.error)throw r.error;return r.data as T;
}
export function itemRequestRejected(error:unknown){
 const failure=error as {code?:string;message?:string}|null;
 if(/^(P0001|42501|22\d{3}|23\d{3})$/.test(failure?.code||''))return true;
 const message=String(failure?.message||'');
 return /closing_requested|order_not_open|product_unavailable|product_not_found|forbidden|cover_waived_for_order|operation_module_unavailable|product_price_changed_refresh_required|item_request_conflict|item_correction_required|invalid_item_request/.test(message);
}
export async function mobileChangeItem(client:any,scope:string,order:string,product:string,delta:number,requestId:string){const r=await mobileCall<{ok:boolean;items?:MobileItem[]}>(client,'item',scope,{order_id:order,product_id:product,delta,request_id:requestId});if(!r?.ok)throw new Error('not_saved');return r;}
