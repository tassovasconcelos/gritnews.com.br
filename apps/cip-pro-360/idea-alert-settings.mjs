import {escapeHtml as esc} from './agents-data.mjs';

const companies={shopping_prohospital:'Shopping Prohospital',distribuidora_prohospital:'Distribuidora Prohospital'};
export function ideaAlertFrame(){return '<section class="card section" id="cipIdeaAlerts"><h3>Alertas da Central de Ideias no Telegram</h3><p>Receba um aviso em sua conversa privada verificada com Doquita. O conteúdo da ideia e os arquivos ficam no CIP, protegidos pelo login.</p><p role="status">Consultando preferências…</p><div data-alert-companies></div></section>';}
export function mountIdeaAlerts({db,onDispose,host=document.querySelector('#cipIdeaAlerts')}){
 if(!host)return;let active=true,busy=false;
 const note=host.querySelector('[role=status]'),list=host.querySelector('[data-alert-companies]');
 const live=()=>active&&host.isConnected;
 async function load(args={},saved=false){
  if(busy||!live())return;
  busy=true;note.textContent='Consultando preferências…';
  const controls=Array.from(list.querySelectorAll('button,input'),o=>[o,o.disabled]);
  controls.forEach(([o])=>o.disabled=true);
  try{
   const {data,error}=await db.rpc('cip_idea_alert_preferences',args);
   if(!live())return;
   if(error||!Array.isArray(data?.companies))throw Error('settings_unavailable');
   note.textContent=saved?'Preferências atualizadas. Não foi enviado nenhum aviso de teste.':'Os alertas são opcionais por empresa.';
   list.innerHTML=data.companies.filter(c=>Object.hasOwn(companies,c.company)).map(c=>`<form class="card section" data-alert-company="${c.company}"><div class="row"><strong>${esc(companies[c.company])}</strong><span class="pill ${c.enabled&&c.eligible?'ok':'neutral'}">${c.enabled&&c.eligible?'Ativo':c.enabled?'Pausado por falta de vínculo':'Desativado'}</span></div><label><input type="checkbox" name="enabled" ${c.enabled?'checked':''} ${!c.eligible&&!c.enabled?'disabled':''}> Receber novos protocolos e atualizações</label><label><input type="checkbox" name="file_links" ${c.file_links?'checked':''} ${!c.eligible?'disabled':''}> Avisar quando houver anexos em ideias aprovadas (somente link protegido)</label><label><input type="checkbox" name="file_delivery" ${c.file_delivery?'checked':''} ${!c.eligible?'disabled':''}> Aceitar cópia de um arquivo quando o Superadm revisar e liberar especificamente para mim</label><p class="mini">Últimos 7 dias: ${Number(c.sent)||0} enviados · ${Number(c.attention)||0} entregas sem confirmação ou com falha.</p>${!c.eligible?'<p class="mini">Vincule uma conversa privada em Doquita no Telegram para habilitar.</p>':''}<button type="submit" class="btn secondary" ${!c.eligible&&!c.enabled?'disabled':''}>Salvar preferência</button></form>`).join('')||'<p>Nenhuma empresa liberada para este perfil.</p>';
  }catch{if(live()){note.textContent='Não foi possível consultar ou salvar. Confira seu perfil e vínculo com Doquita.';controls.forEach(([o,disabled])=>o.disabled=disabled);}}
  finally{busy=false;}
 }
 const submit=e=>{const form=e.target.closest('form[data-alert-company]');if(!form||!list.contains(form))return;e.preventDefault();const enabled=form.elements.namedItem('enabled').checked;
   void load({p_company:form.dataset.alertCompany,p_enabled:enabled,p_file_links:enabled&&form.elements.namedItem('file_links').checked,p_file_delivery:enabled&&form.elements.namedItem('file_delivery').checked},true);
 };
 host.addEventListener('submit',submit);onDispose?.(()=>{active=false;host.removeEventListener('submit',submit);});void load();
}

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function ideaAlertReleaseFrame(){
 return '<details class="card section" data-idea-alert-release><summary>Liberar um arquivo revisado no Telegram</summary><div data-idea-alert-content></div><p role="status"></p></details>';
}
export function mountIdeaAlertRelease({db,ideaId,host,onDispose}){
 if(!host||!uuid.test(ideaId))return;
 let active=true,loaded=false,busy=false;
 const panel=host.querySelector('[data-idea-alert-content]'),note=host.querySelector('[role=status]');
 const live=()=>active&&host.isConnected;
 async function open(){
  if(!host.open||loaded||busy||!live())return;
  busy=true;note.textContent='Consultando arquivos e destinatários autorizados…';
  try{
   const r=await db.rpc('cip_idea_alert_document_options',{p_idea:ideaId});
   if(!live())return;
   if(r.error)throw Error('unavailable');
   loaded=true;
   const files=r.data?.files?.filter(f=>uuid.test(f.id))??[], people=r.data?.recipients?.filter(f=>uuid.test(f.id))??[];
   if(!r.data?.eligible||!files.length||!people.length){note.textContent='Requer uma ideia aprovada ou implantada, um PDF ou imagem de até 5 MB e um destinatário verificado que aceite arquivos desta empresa.';return;}
   panel.innerHTML=`<form><p>A cópia sairá do CIP para uma conversa privada. O arquivo original e o bucket continuam privados.</p><label>Arquivo<select name="file" required><option value="">Selecione</option>${files.map(f=>`<option value="${f.id}">${esc(f.format.toUpperCase())}</option>`).join('')}</select></label><label>Destinatário<select name="recipient" required><option value="">Selecione</option>${people.map(r=>`<option value="${r.id}">${esc(r.label)}</option>`).join('')}</select></label><label><input type="checkbox" name="confirm" required> Revisei este arquivo, não há dado sensível ou restrição de compartilhamento e autorizo esta cópia somente para o destinatário selecionado.</label><button type="submit" class="btn secondary">Autorizar envio de uma cópia</button></form>`;
   note.textContent='';
  }catch{if(live())note.textContent='Não consegui consultar esta liberação. Feche e abra novamente.';}
  finally{busy=false;}
 }
 async function submit(e){
  const form=e.target;if(!form.matches('form')||busy||!live())return;e.preventDefault();
  const data=new FormData(form),file=data.get('file'),recipient=data.get('recipient');
  if(!uuid.test(file)||!uuid.test(recipient)||data.get('confirm')!=='on')return;
  const b=form.querySelector('button');busy=true;b.disabled=true;note.textContent='Registrando autorização…';
  try{
   const r=await db.rpc('cip_idea_alert_release_document',{p_idea:ideaId,p_object:file,p_user:recipient,p_confirm:true});
   if(!live())return;
   if(r.error)throw Error('unavailable');
   form.reset();note.textContent=r.data===true?'Cópia autorizada e enfileirada. A entrega ainda não foi confirmada.':'Já existe uma autorização para esta versão e este destinatário.';
  }catch{if(live())note.textContent='A cópia não foi autorizada. Atualize para conferir o acesso e a versão do arquivo.';}
  finally{busy=false;b.disabled=false;}
 }
 host.addEventListener('toggle',open);host.addEventListener('submit',submit);
 onDispose?.(()=>{active=false;host.removeEventListener('toggle',open);host.removeEventListener('submit',submit);});
 if(host.open)void open();
}
