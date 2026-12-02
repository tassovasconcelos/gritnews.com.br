import {defaultPreferences,type ReceiptPreferences} from './receipt';
import {withOperationDeadline} from './request';
export async function loadPreferences(client:any,app:'meu-espetinho'|'sr-padeiro',scopeId:string,fallback:Partial<ReceiptPreferences>={}):Promise<ReceiptPreferences>{
 const {data,error}:any=await withOperationDeadline(client.from('operation_preferences').select('preferences').eq('app',app).eq('scope_id',scopeId).maybeSingle());
 if(error)throw error;
 return {...defaultPreferences,...fallback,...(data?.preferences||{})};
}
