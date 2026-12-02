import {withOperationDeadline} from '@gritnews/operations';
export async function extraCall<T>(client:any,scope:string,a:string,v:Record<string,unknown>={}):Promise<T>{
 const r:any=await withOperationDeadline(client.rpc('me_extra',{a,s:scope,v}));if(r.error)throw r.error;return r.data;
}
