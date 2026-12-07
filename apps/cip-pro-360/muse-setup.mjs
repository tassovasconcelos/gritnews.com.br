const messages={
 login:'Entre novamente na Central de Ideias.',
 recent_login:'Sua sessão passou do prazo de configuração. Saia e entre novamente.',
 forbidden:'Esta conta não tem acesso a esta configuração.',
 busy:'Já houve uma tentativa recente. Aguarde um minuto e tente novamente.',
 invalid_key:'Confira se você colou somente a chave de API do Muse, sem espaços.',
 provider_credential:'A Meta recusou a chave. Verifique a chave e a permissão para usar o Muse.',
 provider_limit:'A Meta limitou o teste. Verifique a cota da conta e tente novamente.',
 provider_output:'O Muse não devolveu os dois formatos esperados. A configuração não mudou.',
 provider_unavailable:'O Muse não respondeu ao teste. A configuração não mudou.',
 unavailable:'Não confirmei a configuração. Atualize a página para verificar o status antes de tentar novamente.',
 not_saved:'Não foi possível confirmar a gravação. Atualize a página para verificar o status.',
 activated:'Muse testado e ativado no Doquita.'
};
export function mountMuseSetup(db,documentRef=document){
 const panel=documentRef.querySelector('#muse-setup'), form=panel.querySelector('#muse-form');
 const field=panel.querySelector('#muse-key'), button=form.querySelector('button');
 const state=panel.querySelector('#muse-state'), info=panel.querySelector('#muse-result');
 const renewal=panel.querySelector('#muse-login-needed');
 let epoch=0,ownerCheck=()=>false,working=false;
 function reset(){
  epoch++;ownerCheck=()=>false;working=false;
  field.value='';info.textContent='';state.textContent='';
  button.disabled=false;form.hidden=true;renewal.hidden=true;panel.hidden=true;panel.open=false;
 }
 function render(settings){
  state.textContent=settings.active
   ?(settings.verified_at?'Ativo · teste concluído':'Ativo · configuração anterior')
   :'Muse ainda não ativado.';
  form.hidden=settings.recent!==true;
  renewal.hidden=settings.recent===true;
 }
 async function load({direct=false,current=()=>true}={}){
  const observed=epoch;
  try{
   const {data,error}=await db.rpc('cip_muse_setup_status');
   if(error||!data||observed!==epoch||!current())return;
   ownerCheck=current;render(data);panel.hidden=false;
   if(direct){panel.open=true;panel.querySelector('summary').focus();}
  }catch{/* Never show the form without authorization. */}
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(working||!ownerCheck()||form.hidden)return;
  if(!/^[!-~]{20,300}$/.test(field.value.trim())){info.textContent=messages.invalid_key;return;}
  const start=epoch;
  const body={key:field.value.trim()};
  field.value='';
  working=true;button.disabled=true;info.textContent='Testando com uma ideia fictícia…';
  let result='unavailable';
  try{
   const response=await db.functions.invoke('cip-doquita-muse-setup',{body});
   if(response.error){
    const failure=await response.error.context?.json?.().catch(()=>null);
    result=response.error.context?.status===401?'login':failure?.status??result;
   }else result=response.data?.status??result;
  }catch{/* Show only a fixed message; never log a rejected request. */}
  finally{body.key='';}
  if(epoch!==start||!ownerCheck())return;
  working=false;button.disabled=false;
  info.textContent=Object.hasOwn(messages,result)?messages[result]:messages.unavailable;
  if(result==='activated')render({active:true,verified_at:true,recent:true});
  if(result==='login'||result==='recent_login'){form.hidden=true;renewal.hidden=false;}
 });
 panel.addEventListener('toggle',()=>{if(!panel.open)field.value='';});
 return {load,reset};
}
