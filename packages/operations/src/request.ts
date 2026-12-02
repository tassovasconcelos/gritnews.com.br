import {defaultPreferences,type ReceiptPreferences} from './receipt';
export async function withOperationDeadline<T>(task:PromiseLike<T>,ms=15000):Promise<T>{
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{return await Promise.race([Promise.resolve(task),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('operation_timeout')),ms);})]);}
 finally{clearTimeout(timer);}
}

export async function loadPreferences(client:any,app:'meu-espetinho'|'sr-padeiro',scopeId:string,fallback:Partial<ReceiptPreferences>={}):Promise<ReceiptPreferences>{
 const {data,error}:any=await withOperationDeadline(client.from('operation_preferences').select('preferences').eq('app',app).eq('scope_id',scopeId).maybeSingle());
 if(error)throw error;
 return {...defaultPreferences,...fallback,...(data?.preferences||{})};
}
