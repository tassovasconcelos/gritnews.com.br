// The Edge Function has the caller's bearer token but no persisted browser session.
export async function completeInitialPassword({body,client,db,authorization,url,anonKey,userId,reply,fetch}){
   const password=body.password;
   if(typeof password!=='string'||password.length<12||new TextEncoder().encode(password).length>72)return reply(400,{error:'invalid_password'});
   const pending=await client.rpc('cip_needs_initial_password');
   if(pending.error||pending.data!==true)return reply(403,{error:'activation_not_pending'});
   const updated=await fetch(new URL('/auth/v1/user',url),{method:'PUT',redirect:'error',headers:{Authorization:authorization,apikey:anonKey,'Content-Type':'application/json'},body:JSON.stringify({password})});
   if(!updated.ok)return reply(400,{error:'password_not_changed'});
   const revoked=await db.auth.admin.signOut(authorization.replace(/^Bearer /i,''),'global');
   if(revoked.error)return reply(503,{error:'sessions_not_revoked'});
   const complete=await db.rpc('cip_complete_direct',{p_user:userId});
   return complete.error?reply(409,{error:'activation_not_completed'}):reply(200,{activated:true});
}
