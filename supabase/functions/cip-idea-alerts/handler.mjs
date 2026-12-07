const origin='https://cip.gritnews.com.br';
const uid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const safeChat=/^[1-9][0-9]{0,19}$/;
const safeToken=/^\d+:[A-Za-z0-9_-]{20,}$/;
const safeSecret=/^[A-Za-z0-9_-]{32,256}$/;
const protocol=/^IdeiaProh-\d{3}-\d{8}$/;
const companies={shopping_prohospital:'Shopping Prohospital',distribuidora_prohospital:'Distribuidora Prohospital'};
const messages={new:'Nova ideia recebida',activity:'Acompanhamento de ideia atualizado',stage:'Etapa da ideia atualizada',file:'Arquivo disponível na Central de Ideias',document:'Arquivo revisado e liberado no CIP'};
const reply=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
export function safeCompare(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;
 let diff=0; for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
export function renderIdeaAlert(info){
 if(!info||typeof info.chat!=='string'||!safeChat.test(info.chat)||!protocol.test(info.protocol)||!Object.hasOwn(companies,info.company)||!Object.hasOwn(messages,info.kind))return null;
 const url=origin+'/?ideia='+encodeURIComponent(info.protocol)+'#/ideias';
 return {chat_id:info.chat,
  text:['Doquita 360° · Central de Ideias',messages[info.kind]+' · '+companies[info.company],
   info.file_link===true?'Prévia e arquivos disponíveis no CIP, após login.':'Veja os detalhes no CIP, após login.'].join('\n'),
  protect_content:true,link_preview_options:{is_disabled:true},
  reply_markup:{inline_keyboard:[[{text:info.file_link===true?'Ver ideia e arquivos no CIP':'Abrir ideia no CIP',url}]]}};
}
const filePath=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\/(pdf|jpg|png|webp)$/i;
export async function verifiedIdeaFile(blob,extension){
 if(!blob||!Number.isFinite(blob.size)||blob.size<12||blob.size>5242880)return null;
 const b=new Uint8Array(await blob.slice(0,12).arrayBuffer());
 const first=(prefix,offset=0)=>prefix.every((v,i)=>b[offset+i]===v);
 const mime=extension==='pdf'&&first([37,80,68,70,45])?'application/pdf':
  extension==='jpg'&&first([255,216,255])?'image/jpeg':
  extension==='png'&&first([137,80,78,71,13,10,26,10])?'image/png':
  extension==='webp'&&first([82,73,70,70])&&first([87,69,66,80],8)?'image/webp':null;
 return mime?new Blob([blob],{type:mime}):null;
}
export function createIdeaAlertHandler({db,secret,authorize,fetcher=fetch}){
 return async req=>{
  if(req.method!=='POST')return reply(405,{error:'method_not_allowed'});
  const supplied=req.headers.get('x-cip-idea-alert-worker')||'';
  if(!safeSecret.test(supplied))return reply(401,{error:'unauthorized'});
  let ok=safeSecret.test(typeof secret==='string'?secret:'')&&safeCompare(supplied,secret);
  if(!secret&&typeof authorize==='function'&&/^[a-f0-9]{64}$/.test(supplied)){
   try{ok=await authorize(supplied)===true;}catch{/* fail closed */}
  }
  if(!ok)return reply(401,{error:'unauthorized'});
  try{
   const config=await db.rpc('cip_bot_config_read');
   if(config.error||typeof config.data?.token!=='string'||!safeToken.test(config.data.token)||config.data.token.length>200)return reply(503,{error:'telegram_not_configured'});
   const claimed=await db.rpc('cip_idea_alert_claim');
   if(claimed.error||!Array.isArray(claimed.data))return reply(503,{error:'queue_unavailable'});
   const counts={sent:0,suppressed:0,rate_limited:0,rejected:0,unknown:0};
   for(const job of claimed.data.slice(0,10)){
    if(!uid.test(job?.id)||!uid.test(job?.lease)){counts.unknown++;continue;}
    const args={p_job:job.id,p_lease:job.lease};
    const grant=await db.rpc('cip_idea_alert_begin',args);
    if(grant.error){counts.unknown++;continue;}
    if(!grant.data){counts.suppressed++;continue;}
    const message=renderIdeaAlert(grant.data);
    let result='unknown',retry=60;
    if(!message)result='rejected';
    else {let attempted=false;try{
     let reqBody=JSON.stringify(message),method='sendMessage',headers={'Content-Type':'application/json'};
     if(grant.data.kind==='document'){
      // Revalidate the exact approved object and scope before reading private bytes.
      const material=await db.rpc('cip_idea_alert_document_material',args);
      const path=material.data?.object_name,extension=typeof path==='string'?filePath.exec(path)?.[1]?.toLowerCase():null;
      if(material.error||!extension)throw new Error('document_not_authorized');
      const file=await db.storage.from('cip-idea-files').download(path);
      const checked=file.error?null:await verifiedIdeaFile(file.data,extension);
      if(!checked)throw new Error('document_unavailable');
      // No public/signed URL; if a new version or revoked recipient is detected, no send.
      const recheck=await db.rpc('cip_idea_alert_document_material',args);
      if(recheck.error||recheck.data?.object_name!==path)throw new Error('document_not_authorized');
      const form=new FormData();
      form.set('chat_id',message.chat_id);form.set('protect_content','true');
      form.set('caption',message.text);form.set('reply_markup',JSON.stringify(message.reply_markup));
      form.set('document',checked,grant.data.protocol+'.'+extension);
      reqBody=form;method='sendDocument';headers={};
     }
     attempted=true;
     const sent=await fetcher('https://api.telegram.org/bot'+config.data.token+'/'+method,{
      method:'POST',headers,signal:AbortSignal.timeout(9000),body:reqBody});
     const receipt=await sent.json();
     if(sent.ok&&receipt.ok===true&&Number.isSafeInteger(receipt.result?.message_id)&&receipt.result.message_id>0)result='sent';
     else if(receipt.ok===false&&sent.status===429){result='rate_limited';retry=Math.min(3600,Math.max(60,Number(receipt.parameters?.retry_after)||60));}
     else if(receipt.ok===false&&sent.status>=400&&sent.status<500)result='rejected';
    }catch{if(!attempted)result='rejected';/* Could have reached Telegram after an attempt. Never retry ambiguity. */ }}
    try{
     const ack=await db.rpc('cip_idea_alert_finish',{...args,p_result:result,p_retry_seconds:retry});
     if(ack.error||ack.data!==true)counts.unknown++;
     else counts[result]++;
    }catch{counts.unknown++;}
   }
   return reply(200,counts);
  }catch{return reply(503,{error:'worker_unavailable'});}
 };
}
