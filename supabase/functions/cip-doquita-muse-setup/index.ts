import {createClient} from 'npm:@supabase/supabase-js@2.57.0';
import {createMuseSetup} from './handler.mjs';
const url=Deno.env.get('SUPABASE_URL')!;
const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const flags={auth:{persistSession:false,autoRefreshToken:false}};
const db=createClient(url,service,flags);
Deno.serve(createMuseSetup({
 origin:'https://cip.gritnews.com.br',
 getCaller:(Authorization:string)=>createClient(url,anon,{...flags,global:{headers:{Authorization}}}),
 storeKey:async(args:{p_ticket:string,p_actor:string,p_key:string})=>{
  const {data,error}=await db.rpc('cip_muse_setup_save',args);
  return !error&&data===true;
 }
}));
