import {mountMuseSetup} from './muse-setup.mjs';
import {mountIdeasShell} from './ideas-shell.mjs';
import {createClient} from './supabase-js-2.57.0.mjs';
const db=createClient('https://pcrwtoddavpvkaxwtstc.supabase.co','sb_publishable_m11Lb0v2t5Cp-BrooNWE6g_np421eYS',{auth:{storageKey:'cip-ideas-session-v1',detectSessionInUrl:false}});
const museSetup=mountMuseSetup(db);
const login=document.querySelector('#login'), idea=document.querySelector('#idea'), status=document.querySelector('#status'), logout=document.querySelector('#logout');
const operations={shopping_prohospital:'Varejo · Shopping Prohospital',distribuidora_prohospital:'Atacado · Distribuidora Prohospital'};
const formats={'audio/mpeg':'mp3','audio/mp4':'m4a','audio/x-m4a':'m4a','audio/ogg':'ogg','audio/wav':'wav','audio/x-wav':'wav','audio/webm':'webm','image/jpeg':'jpg','image/png':'png','image/webp':'webp','application/pdf':'pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'};
const startVoice=document.querySelector('#voice-start'), stopVoice=document.querySelector('#voice-stop'), clearVoice=document.querySelector('#voice-clear'), preview=document.querySelector('#voice-preview'), voiceStatus=document.querySelector('#voice-status');
const submitIdea=idea.querySelector('button[type=submit]');
const attachment=document.querySelector('#attachment'), fileName=document.querySelector('#file-name');
const receipt=document.querySelector('#receipt'), receiptId=document.querySelector('#receipt-id'), copyProtocol=document.querySelector('#copy-protocol');
let lastProtocol=null;
let recorder=null, recordingStream=null, recording=null, previewUrl=null, recordingTimer=null, voiceBusy=false;
function clearRecording(){
 recording=null;
 if(previewUrl)URL.revokeObjectURL(previewUrl);
 previewUrl=null;preview.removeAttribute('src');preview.hidden=true;clearVoice.hidden=true;
 voiceStatus.textContent='';
}
clearVoice.addEventListener('click',clearRecording);
stopVoice.addEventListener('click',()=>{if(recorder?.state==='recording')recorder.stop();});
startVoice.addEventListener('click',async()=>{
 if(submitIdea.disabled||idea.hidden||!actor)return;
 const stillCurrent=currentAccess();
 if(voiceBusy||!navigator.mediaDevices?.getUserMedia||!globalThis.MediaRecorder){voiceStatus.textContent='Use o campo Anexo para enviar um áudio gravado no celular.';return;}
 voiceBusy=true; field('file').disabled=true; startVoice.disabled=true;submitIdea.disabled=true;logout.disabled=true;
 let stream;
 const unlock=()=>{clearTimeout(recordingTimer);field('file').disabled=false;stream?.getTracks().forEach(track=>track.stop());recordingStream=null;recorder=null;stopVoice.hidden=true;startVoice.hidden=false;voiceBusy=false;startVoice.disabled=false;submitIdea.disabled=false;logout.disabled=false;};
 try{
  stream=await navigator.mediaDevices.getUserMedia({audio:true});
   if(!stillCurrent()){stream.getTracks().forEach(track=>track.stop());return;}
   recordingStream=stream;
  const supported=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(type=>MediaRecorder.isTypeSupported(type));
  const chunks=[];
  const capture=supported?new MediaRecorder(stream,{mimeType:supported}):new MediaRecorder(stream);
  recorder=capture;
  capture.addEventListener('dataavailable',event=>{if(event.data.size)chunks.push(event.data);});
  capture.addEventListener('error',()=>{if(!stillCurrent())return;voiceStatus.textContent='A gravação foi interrompida. Tente novamente.';unlock();},{once:true});
  capture.addEventListener('stop',()=>{
   if(recorder!==capture||!stillCurrent())return;
   const mime=(capture.mimeType||chunks[0]?.type||'').split(';')[0];
   const blob=new Blob(chunks,{type:mime});
   unlock();
   if(!blob.size||blob.size>10485760||!Object.hasOwn(formats,mime)){voiceStatus.textContent='Áudio vazio, incompatível ou acima de 10 MB. Grave novamente ou use Anexo.';return;}
   clearRecording();clearAttachment();
   recording=new File([blob],'ideia.'+formats[mime],{type:mime});
   previewUrl=URL.createObjectURL(recording);preview.src=previewUrl;preview.hidden=false;clearVoice.hidden=false;
   voiceStatus.textContent='Gravação pronta. Ouça e envie quando quiser.';
  },{once:true});
  capture.start();startVoice.hidden=true;stopVoice.hidden=false;
  voiceStatus.textContent='Gravando. Toque em Parar quando terminar.';
  recordingTimer=setTimeout(()=>{if(capture.state==='recording')capture.stop();},180000);
 }catch{if(!stillCurrent()){stream?.getTracks().forEach(track=>track.stop());return;}unlock();voiceStatus.textContent='Não foi possível acessar o microfone. Confira a permissão ou use Anexo.';}
});
let pending=null, pendingDetails=null, actor=null, installPrompt=null;
const install=document.querySelector('#install'), help=document.querySelector('#install-help'), history=document.querySelector('#history');
const fields=['company','category','title','description'];
const field=name=>idea.elements.namedItem(name);
function clearAttachment(){
 field('file').value='';
 attachment.hidden=true;
 fileName.textContent='';
}
document.querySelector('#write').addEventListener('click',()=>field('description').focus());
document.querySelector('#file-clear').addEventListener('click',()=>{
 clearAttachment();
 field('file').focus();
});
field('file').addEventListener('change',()=>{
 const file=field('file').files[0];
 if(!file){clearAttachment();return;}
 if(!formats[file.type]||file.size>10485760||!file.size){
  clearAttachment();
  status.textContent='Escolha uma foto, PDF, DOCX ou áudio de até 10 MB.';
  return;
 }
 clearRecording();
 status.textContent='';
 fileName.textContent=file.name;
 attachment.hidden=false;
});
document.querySelector('#open-history').addEventListener('click',()=>{
 history.open=true;
 history.querySelector('summary').focus();
});
copyProtocol.addEventListener('click',async()=>{
 if(!lastProtocol)return;
 try{
  await navigator.clipboard.writeText(lastProtocol);
  status.textContent='Protocolo copiado.';
 }catch{
  status.textContent='Toque e segure o número acima para copiá-lo.';
 }
});
function updateSubmission(){
 for(const name of fields)field(name).disabled=!!pending;
 document.querySelector('#write').disabled=!!pending;
 submitIdea.textContent=pending?'Concluir envio do anexo':'Enviar ideia';
}
const labels={recebida:'Recebida',em_analise:'Em análise',validada:'Validada',implantada:'Implantada'};
const hints={ideia:'Que problema observou? Qual é sua proposta?',dica:'Qual dica já funcionou e em que situação ela ajuda?',melhoria:'O que poderia mudar? Qual seria o benefício para o time?',oportunidade:'Qual oportunidade você identificou e qual pode ser o primeiro passo?'};
const draftKey=()=> 'cip-ideas-draft:'+actor;
function saveDraft(){
 if(!actor||idea.hidden)return;
 try{
  sessionStorage.setItem(draftKey(),JSON.stringify({pending,fields:Object.fromEntries(fields.map(name=>[name,field(name).value]))}));
 }catch{}
}
function restoreDraft(){
 try{
  const draft=JSON.parse(sessionStorage.getItem(draftKey())||'null');
  if(!draft)return;
  for(const name of fields){
   const element=field(name),value=draft.fields?.[name];
   if(typeof value==='string'&&(!element.options||Array.from(element.options).some(option=>option.value===value)))element.value=value;
  }
  if(/^[0-9a-f-]{36}$/.test(draft.pending||'')){pending=draft.pending;status.textContent='A ideia já foi registrada. Selecione o anexo novamente para concluir.';}
 }catch{}
}
function clearDraft(){try{if(actor)sessionStorage.removeItem(draftKey());}catch{}}
const templates={
 ideia:['O que observei','Minha proposta','Quem se beneficia'],
 dica:['Onde a dica se aplica','O que fiz','Qual foi o resultado'],
 melhoria:['Como funciona hoje','O que eu mudaria','Qual benefício espero'],
 oportunidade:['Oportunidade identificada','Por que vale avaliar','Primeiro passo possível'],
};
function guide(){
 const description=field('description');
 const question=hints[field('category').value]||hints.ideia;
 description.placeholder=question;
 document.querySelector('#guide-copy').textContent=question;
 document.querySelector('#idea-count').textContent=description.value.length+' de '+description.maxLength+' caracteres';
 document.querySelector('#apply-template').disabled=!!pending;
}
document.querySelector('#apply-template').addEventListener('click',()=>{
 const description=field('description');
 const sections=templates[field('category').value]||templates.ideia;
 const addition=sections.filter(section=>!description.value.includes(section+':')).map(section=>section+': ').join('\n\n');
 if(!addition){description.focus();return;}
 const prefix=description.value.trimEnd();
 const merged=prefix?prefix+'\n\n'+addition:addition;
 if(merged.length>description.maxLength){status.textContent='Não há espaço para adicionar o roteiro. Seu texto foi preservado.';return;}
 description.value=merged;description.focus();
 description.setSelectionRange(merged.length-addition.length+sections.find(section=>addition.startsWith(section)).length+2,merged.length-addition.length+sections.find(section=>addition.startsWith(section)).length+2);
 guide();saveDraft();
});
idea.addEventListener('input',()=>{guide();saveDraft();});
const search=document.querySelector('#history-search'), stage=document.querySelector('#history-stage'), historyCount=document.querySelector('#history-count');
let historyRows=[];
const management=document.querySelector('#idea-management'),managementTab=document.querySelector('#management-tab');
let managementRole=null,managementEpoch=0,managementMounted=false,accessibleOperations=[];
function resetManagement(){
 museSetup.reset();
 managementEpoch++;managementRole=null;managementMounted=false;accessibleOperations=[];
 managementTab.hidden=true;management.hidden=true;management.replaceChildren();
}
const ideaShell=mountIdeasShell({root:document.querySelector('[data-ideas-main]'),form:idea,history,management,onManagement:()=>{
 if(!managementRole||managementMounted)return;
 managementMounted=true;
 const epoch=managementEpoch,owner=actor,role=managementRole;
 const isActor=()=>managementEpoch===epoch&&actor===owner&&!!owner;
 management.textContent='Carregando a fila de ideias do Grupo…';
 import('./ideas-management.mjs').then(m=>{
  if(isActor())return m.mountTeamIdeas({host:management,actor:owner,scope:accessibleOperations,supabase:db,role,isActor,embedded:true});
 }).catch(()=>{if(isActor()){managementMounted=false;management.textContent='Não foi possível abrir a fila. Selecione a aba novamente.';}});
}});
let closeIdeaAttachment=()=>{};
let ideaComponents;
const loadIdeaComponents=()=>ideaComponents??=Promise.all([import('./ideas-workflow.mjs'),import('./ideas-attachments.mjs')]).catch(error=>{ideaComponents=undefined;throw error;});
const normalize=value=>String(value??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
function renderHistory(){
 const list=history.querySelector('ul'),term=normalize(search.value.trim());
 const matches=historyRows.filter(row=>(!stage.value||row.stage===stage.value)&&normalize(row.title+' '+row.protocol+' '+row.id).includes(term));
 list.replaceChildren();historyCount.textContent=matches.length+' de '+historyRows.length+' contribuições recentes';
 if(!matches.length){const empty=document.createElement('li');empty.className='ideas-empty';empty.textContent=historyRows.length?'Nenhuma ideia corresponde a esses filtros.':'As propostas que você enviar e seus protocolos vão aparecer aqui.';list.append(empty);}
 for(const row of matches){
  const item=document.createElement('li'),title=document.createElement('strong'),step=document.createElement('p'),protocol=document.createElement('small');
  title.textContent=row.title;step.textContent='Etapa atual: '+(labels[row.stage]||row.stage);protocol.textContent=row.protocol;
  const received=document.createElement('p');
  received.textContent='Recebida em '+new Date(row.created_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
  item.append(title,received,step);
  if(row.impact){const note=document.createElement('p');note.textContent='Devolutiva: '+row.impact;item.append(note);}
  const currentActor=actor;
  item.append(protocol);list.append(item);
  void loadIdeaComponents().then(([{mountIdeaWorkflow},files])=>{
   if(actor!==currentActor||!item.isConnected)return;
   closeIdeaAttachment=files.closeIdeaAttachment;
   const active=()=>actor===currentActor&&item.isConnected&&!history.hidden;
   item.append(mountIdeaWorkflow({db,item:row,authorOnly:true,active,onChange:loadHistory,
    onSaved:message=>{status.textContent=message;}}),files.ideaAttachments({db,ideaId:row.id,active}));
  }).catch(()=>{if(actor===currentActor&&item.isConnected){const note=document.createElement('p');note.textContent='Conecte-se para abrir a linha do tempo e os arquivos.';item.append(note);}});
 }
}
search.addEventListener('input',renderHistory);stage.addEventListener('change',renderHistory);
async function loadHistory(){
 const stillCurrent=currentAccess();
 const owner=actor;if(!owner||history.hidden)return;
 const {data,error}=await db.from('cip_team_ideas').select('id,protocol,title,description,category,stage,impact,created_at').eq('author',owner).order('created_at',{ascending:false}).limit(20);
 if(!stillCurrent()||history.hidden)return;
 historyRows=data||[];renderHistory();
 if(error)historyCount.textContent='Histórico indisponível no momento.';
}
function showInstallHelp(visible){
 help.hidden=!visible;
 install.setAttribute('aria-expanded',String(visible));
}
addEventListener('beforeinstallprompt',event=>{
 event.preventDefault();
 installPrompt=event;
});
addEventListener('appinstalled',()=>{
 install.hidden=true;
 showInstallHelp(false);
 installPrompt=null;
});
if(matchMedia('(display-mode: standalone)').matches||navigator.standalone===true)install.hidden=true;
install.addEventListener('click',async()=>{
 if(!installPrompt){
  showInstallHelp(help.hidden);
  return;
 }
 const prompt=installPrompt;
 installPrompt=null;
 showInstallHelp(false);
 install.disabled=true;
 try{
  await prompt.prompt();
 }catch{
  showInstallHelp(true);
 }finally{
  install.disabled=false;
 }
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});

const changePassword=document.querySelector('#change-password');
const renewSession=document.querySelector('#renew-ideas-session');
let renewingActor=null;
function currentAccess(){
 const owner=actor,epoch=managementEpoch;
 return ()=>!!owner&&actor===owner&&managementEpoch===epoch;
}
// Synchronous, no Supabase calls: auth events may arrive while its internal lock is held.
function clearPrivateSession({preserve=false,message='Entre com sua conta do CIP.'}={}){
 if(!preserve)clearDraft();
 actor=null;resetManagement();closeIdeaAttachment();
 const capture=recorder,stream=recordingStream;
 recorder=null;recordingStream=null;clearTimeout(recordingTimer);voiceBusy=false;
 stream?.getTracks().forEach(track=>track.stop());
 if(capture&&capture.state!=='inactive'){try{capture.stop();}catch{}}
 startVoice.hidden=false;startVoice.disabled=false;stopVoice.hidden=true;
 submitIdea.disabled=false;field('file').disabled=false;logout.disabled=false;
 clearRecording();clearAttachment();
 idea.hidden=true;history.hidden=true;logout.hidden=true;renewSession.hidden=true;changePassword.hidden=true;
 history.open=false;login.reset();changePassword.reset();
 ideasResetForRenewal();ideaShell.sync();login.hidden=false;
 status.textContent=message;
}
renewSession.addEventListener('click',async()=>{
 renewSession.disabled=true;
 saveDraft();renewingActor=actor;
 try{
  const {error}=await db.auth.signOut({scope:'local'});
  if(error&&error.status!==401&&error.status!==403)throw error;
  clearPrivateSession({preserve:true,message:'Entre com a mesma conta para recuperar seu texto nesta aba. Se havia um anexo, será preciso selecioná-lo novamente.'});
  login.elements.namedItem('email').focus();
 }catch{status.textContent='Não consegui renovar a sessão. Copie o seu texto antes de fechar a aba.';}
 finally{renewingActor=null;renewSession.disabled=false;}
});
function ideasResetForRenewal(){
 pending=null;pendingDetails=null;lastProtocol=null;receipt.hidden=true;receiptId.textContent='';document.querySelector('#receipt-date').textContent='';
 historyRows=[];search.value='';stage.value='';renderHistory();idea.reset();history.hidden=true;updateSubmission();
}
changePassword.addEventListener('submit',async event=>{
 event.preventDefault();
 const form=event.currentTarget,values=new FormData(form),button=form.querySelector('button');
 const password=String(values.get('password'));
 if(password!==values.get('confirmation')){status.textContent='As duas senhas precisam ser iguais.';return;}
 button.disabled=true;
 const stillCurrent=currentAccess();
 try{
  const result=await db.functions.invoke('cip-admin',{body:{action:'complete_direct_password',password}});
  if(!stillCurrent())return;
  if(result.error||result.data?.activated!==true){status.textContent='Não foi possível concluir a troca. Confira a senha ou entre novamente.';return;}
  form.reset();
  await db.auth.signOut({scope:'local'});
  await open();
  status.textContent='Senha atualizada. Entre com seu e-mail e a nova senha.';
 }catch{if(stillCurrent())status.textContent='A conexão falhou. Tente novamente.';}
 finally{button.disabled=false;}
});
async function open(){
 const before=managementEpoch;
 const {data:{session}}=await db.auth.getSession();
 if(before!==managementEpoch)return;
 const nextActor=session?.user.id??null;
 if(actor&&actor!==nextActor)clearPrivateSession();
 resetManagement();actor=nextActor;
 const stillCurrent=currentAccess();
 renewSession.hidden=true;changePassword.hidden=true;login.hidden=!!session;idea.hidden=true;logout.hidden=!session;history.hidden=true;
 if(!session){status.textContent='Entre com sua conta do CIP.';return;}
 const entries=Object.entries(operations);
 const pending=await db.rpc('cip_needs_initial_password');
 if(!stillCurrent())return;
 if(pending.error){status.textContent='Não foi possível confirmar o primeiro acesso.';return;}
 if(pending.data===true){changePassword.hidden=false;status.textContent='Crie sua senha antes de acessar a Central de Ideias.';return;}
 const current=await db.rpc('cip_has_current_activation_session');
 if(!stillCurrent())return;
 if(current.error||current.data!==true){
  status.textContent='A sessão não está mais válida. Entre novamente para continuar.';renewSession.hidden=false;return;
 }
 const permission=await db.rpc('cip_can_use_pilot_module',{p_module:'ideias'});
 if(!stillCurrent())return;
 if(permission.error||permission.data!==true){status.textContent='A Central de Ideias não está liberada para sua conta. Procure a administração do CIP.';return;}
 const expected=actor, epoch=managementEpoch;
 const [responses,group]=await Promise.all([Promise.all(entries.map(([p_company])=>db.rpc('cip_can_access',{p_company}))),
  db.rpc('cip_idea_group_role',{p_company:'shopping_prohospital'})]);
 if(actor!==expected||epoch!==managementEpoch)return;
 accessibleOperations=entries.filter((_,i)=>responses[i].data===true).map(([id])=>id);
 managementRole=!group.error&&['superadm','diretoria','gestor'].includes(group.data)?group.data:null;
 managementTab.hidden=!managementRole;
 if(managementRole==='superadm')void museSetup.load({direct:new URLSearchParams(location.search).get('config')==='muse',
  current:()=>actor===expected&&epoch===managementEpoch});
 const select=idea.elements.namedItem('company');
 select.replaceChildren(...entries.filter((_,i)=>responses[i].data===true).map(([id,name])=>new Option(name,id)));
 idea.hidden=!select.options.length;
 status.textContent=responses.every(result=>result.error)?'Conecte-se para verificar seu acesso.':idea.hidden?'Seu acesso ainda não está habilitado para uma operação. Procure a liderança da sua unidade.':'';
 document.querySelector('#operation').hidden=select.options.length===1;
 if(!idea.hidden){
  restoreDraft();updateSubmission();guide();history.hidden=false;void loadHistory();
  ideaShell.sync();
  if(managementRole&&/^IdeiaProh-[0-9]{3}-[0-9]{8}$/.test(new URLSearchParams(location.search).get('ideia')||''))ideaShell.select('gestao');
 }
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
logout.addEventListener('click',async()=>{const owner=actor;const {error}=await db.auth.signOut({scope:'local'});if(!error&&actor===owner)clearPrivateSession();});
idea.addEventListener('submit',async e=>{
 e.preventDefault();const button=submitIdea;
 if(voiceBusy||idea.hidden||!actor)return;
 const stillCurrent=currentAccess();
 const {company,category,title,description}=Object.fromEntries(fields.map(name=>[name,field(name).value]));
 const attached=field('file').files[0];
 if(recording&&attached?.size){status.textContent='Envie a gravação ou o arquivo selecionado. Remova um deles para continuar.';return;}
 const file=recording||attached;
 const hasFile=!!file?.size;
 if(!navigator.onLine){saveDraft();status.textContent='Sem conexão. O texto fica guardado nesta aba para você tentar novamente.';return;}
 if(pending&&!hasFile){status.textContent='Selecione o anexo da contribuição já registrada.';return;}
 if(!pending&&!hasFile&&description.trim().length<15){status.textContent='Escreva pelo menos 15 caracteres, grave um áudio ou anexe um arquivo.';field('description').focus();return;}
 if(hasFile&&(!formats[file.type]||file.size>10485760)){status.textContent='Escolha uma foto, PDF, DOCX ou áudio de até 10 MB.';return;}
 button.disabled=true;logout.disabled=true;field('file').disabled=true;
 status.textContent='Enviando sua ideia…';
 try{
  if(!pending){
   const {data,error}=await db.from('cip_team_ideas').insert({company,category,title:title.trim().length>=5?title.trim():(hasFile?(file.type.startsWith('audio/')?'Ideia por áudio':'Ideia com anexo'):(description.trim().split('\n')[0].slice(0,80).trim().length>=5?description.trim().split('\n')[0].slice(0,80).trim():'Ideia da equipe')),description:description.trim().length>=15?description.trim():'Encaminhado por anexo. '+description.trim()}).select('id,protocol,created_at').single();
   if(!stillCurrent())return;
   if(error){
    saveDraft();
    if(['42501','PGRST301','PGRST303'].includes(error.code)){
     renewSession.hidden=false;
     status.textContent='O acesso da sua conta não confirmou o envio. Seu texto está guardado nesta aba. Entre novamente; se persistir, peça à administração para conferir seu acesso à operação.';
    }else if(error.code==='23514'){status.textContent='Confira a operação, o título e a descrição. Seu texto foi preservado.';}
    else{status.textContent='Não foi possível registrar. Confira em Ideias enviadas antes de tentar de novo. Seu texto foi preservado.';}
    return;
   }
   pending=data.id;pendingDetails=data;updateSubmission();guide();saveDraft();
  }
  if(!pendingDetails){
   const {data,error}=await db.from('cip_team_ideas').select('protocol,created_at').eq('id',pending).single();
   if(!stillCurrent())return;
   if(error){status.textContent='Não foi possível recuperar o protocolo. Tente novamente.';return;}
   pendingDetails=data;
  }
  if(hasFile){
   const {error}=await db.storage.from('cip-idea-files').upload(pending+'/'+formats[file.type],file,{contentType:file.type});
   if(!stillCurrent())return;
   if(error){button.textContent='Tentar anexar novamente';status.textContent='Ideia registrada. Protocolo '+pendingDetails.protocol+'. O anexo falhou. Você pode tentar novamente.';return;}
  }
  lastProtocol=pendingDetails.protocol;
  receiptId.textContent=lastProtocol;
  document.querySelector('#receipt-date').textContent='Enviada em '+new Date(pendingDetails.created_at).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · Recebida';
  receipt.hidden=false;
  status.textContent='Obrigado pela contribuição! Acompanhe em Ideias enviadas.';
  const companySelection=field('company').value;
  pending=null;pendingDetails=null;clearDraft();clearRecording();clearAttachment();idea.reset();
  field('company').value=companySelection;
  document.querySelector('#extra').open=false;updateSubmission();guide();void loadHistory();
 }catch{if(stillCurrent()){saveDraft();status.textContent='A conexão falhou. Confira o histórico antes de tentar outra vez.';}}finally{if(stillCurrent()){button.disabled=false;logout.disabled=false;field('file').disabled=false;}}
});
db.auth.onAuthStateChange?.((event,session)=>{
 if(event==='SIGNED_OUT'){clearPrivateSession({preserve:!!actor&&renewingActor===actor});return;}
 if(event==='SIGNED_IN'&&actor&&session?.user?.id&&session.user.id!==actor){
  clearPrivateSession();
  setTimeout(()=>{if(!actor)void open().catch(()=>{});},0);
 }
});
void open().catch(()=>{status.textContent='Não foi possível verificar o acesso.';});


