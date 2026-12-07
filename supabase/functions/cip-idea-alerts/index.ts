import {createClient} from 'npm:@supabase/supabase-js@2.57.0';
import {createIdeaAlertHandler} from './handler.mjs';
const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
const secret=Deno.env.get('CIP_IDEA_ALERT_WORKER_SECRET');
Deno.serve(createIdeaAlertHandler({db,secret}));
