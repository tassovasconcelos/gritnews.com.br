import {createClient} from './supabase-js-2.57.0.mjs';
const db=createClient('https://pcrwtoddavpvkaxwtstc.supabase.co','sb_publishable_m11Lb0v2t5Cp-BrooNWE6g_np421eYS',{auth:{storageKey:'cip-ideas-session-v1',detectSessionInUrl:false}});
const login=document.querySelector('#login'), idea=document.querySelector('#idea'), status=document.querySelector('#status'), logout=document.querySelector('#logout');
const operations={shopping_prohospital:'Varejo · Shopping Prohospital',distribuidora_prohospital:'Atacado · Distribuidora Prohospital'};
const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'};
let pending=null;
async function open(){
 const {data:{session}}=await db.auth.getSession();
 login.hidden=!!session;idea.hidden=true;logout.hidden=!session;
 if(!session){status.textContent='Entre com sua conta do CIP.';return;}
 const entries=Object.entries(operations);
 const responses=await Promise.all(entries.map(([p_company])=>db.rpc('cip_can_access',{p_company})));
 const select=idea.elements.namedItem('company');
 select.replaceChildren(...entries.filter((_,i)=>responses[i].data===true).map(([id,name])=>new Option(name,id)));
 idea.hidden=!select.options.length;
 status.textContent=idea.hidden?'Seu acesso ainda não está habilitado para uma operação. Procure a liderança da sua unidade.':'';
}
login.addEventListener('submit',async e=>{
 e.preventDefault();const button=login.querySelector('button');button.disabled=true;
 try{
  const {email,password}=Object.fromEntries(new FormData(login));
  const {error}=await db.auth.signInWithPassword({email:email.trim(),password});
  if(error){status.textContent='Acesso não confirmado. Confira o e-mail e a senha.';return;}
  login.reset();await open();
 }finally{button.disabled=false;}
});
logout.addEventListener('click',async()=>{const {error}=await db.auth.signOut({scope:'local'});if(error)return;pending=null;idea.reset();await open();});
idea.addEventListener('submit',async e=>{
 e.preventDefault();const button=idea.querySelector('button');
 const {company,category,title,description,file}=Object.fromEntries(new FormData(idea));
 const hasFile=file.size>0;
 if(!pending&&(title.trim().length<5||description.trim().length<15&&!hasFile)){status.textContent='Digite um título e dê mais detalhes ou inclua um anexo.';return;}
 if(hasFile&&(!formats[file.type]||file.size>10485760)){status.textContent='Escolha uma foto, PDF ou DOCX de até 10 MB.';return;}
 button.disabled=true;
 try{
  if(!pending){
   const {data,error}=await db.from('cip_team_ideas').insert({company,category,title:title.trim(),description:description.trim().length>=15?description.trim():'Encaminhado por anexo. '+description.trim()}).select('id').single();
   if(error){status.textContent='Não foi possível registrar a contribuição. Tente novamente.';return;}
   pending=data.id;
  }
  if(hasFile){
   const {error}=await db.storage.from('cip-idea-files').upload(pending+'/'+formats[file.type],file,{contentType:file.type});
   if(error){button.textContent='Tentar anexar novamente';status.textContent='Ideia registrada. Protocolo '+pending+'. O anexo falhou. Você pode tentar novamente.';return;}
  }
  status.textContent='Contribuição registrada. Protocolo '+pending;pending=null;idea.reset();button.textContent='Enviar contribuição';
 }finally{button.disabled=false;}
});
void open().catch(()=>{status.textContent='Não foi possível verificar o acesso.';});
