import {escapeHtml as esc} from './agents-data.mjs';

const companies={shopping_prohospital:'Shopping Prohospital',distribuidora_prohospital:'Distribuidora Prohospital'};
export function ideaAlertFrame(){return '<section class="card section" id="cipIdeaAlerts"><h3>Alertas da Central de Ideias no Telegram</h3><p>Receba um aviso em sua conversa privada verificada com Doquita. Cada aviso traz o protocolo e um link protegido. Um resumo ou uma cópia só sai se o Super Admin revisar e liberar o conteúdo para um destinatário privado.</p><p role="status">Consultando preferências…</p><div data-alert-companies></div></section>';}
export function mountIdeaAlerts({db,onDispose,host=document.querySelector('#cipIdeaAlerts')}){
 if(!host)return;let active=true,busy=false;
 const note=host.querySelector('[role=status]'),list=host.querySelector('[data-alert-companies]');
 const live=()=>active&&host.isConnected;
 async function load(args={},saved=false){
  if(busy||!live())return;
  const {briefChange,...preferences}=args;
  busy=true;note.textContent='Consultando preferências…';
  const controls=Array.from(list.querySelectorAll('button,input'),o=>[o,o.disabled]);
  controls.forEach(([o])=>o.disabled=true);
  try{
   let {data,error}=await db.rpc('cip_idea_alert_preferences',preferences);
   if(!error&&preferences.p_enabled&&typeof briefChange==='boolean'){
    const changed=await db.rpc('cip_idea_alert_set_brief',{p_company:preferences.p_company,p_enabled:briefChange});
    if(changed.error)throw changed.error;
    ({data,error}=await db.rpc('cip_idea_alert_preferences'));
   }
   if(!live())return;
   if(error||!Array.isArray(data?.companies))throw Error('settings_unavailable');
   note.textContent=saved?'Preferências atualizadas. Não foi enviado nenhum aviso de teste.':'Os alertas são opcionais por empresa.';
   list.innerHTML=data.companies.filter(c=>Object.hasOwn(companies,c.company)).map(c=>`<form class="card section" data-alert-company="${c.company}"><div class="row"><strong>${esc(companies[c.company])}</strong><span class="pill ${c.enabled&&c.eligible?'ok':'neutral'}">${c.enabled&&c.eligible?'Ativo':c.enabled?'Pausado por falta de vínculo':'Desativado'}</span></div><label><input type="checkbox" name="enabled" ${c.enabled?'checked':''} ${!c.eligible&&!c.enabled?'disabled':''}> Receber novos protocolos e atualizações</label><label><input type="checkbox" name="file_links" ${c.file_links?'checked':''} ${!c.eligible?'disabled':''}> Avisar quando houver anexos (somente link protegido)</label><label><input type="checkbox" name="file_delivery" ${c.file_delivery?'checked':''} ${!c.eligible?'disabled':''}> Aceitar resumo ou arquivo revisado e liberado especificamente para mim</label><label><input type="checkbox" name="doquita_brief" ${c.doquita_brief?'checked':''} ${!c.eligible?'disabled':''}> Receber autor e resumo de IA quando o texto puder ser compartilhado</label><p class="mini">Últimos 7 dias: ${Number(c.sent)||0} enviados · ${Number(c.attention)||0} entregas sem confirmação ou com falha.</p>${!c.eligible?'<p class="mini">Vincule uma conversa privada em Doquita no Telegram para habilitar.</p>':''}<button type="submit" class="btn secondary" ${!c.eligible&&!c.enabled?'disabled':''}>Salvar preferência</button>${c.enabled&&c.eligible?'<button type="button" class="btn secondary" data-recover>Recuperar avisos dos últimos 7 dias</button>':''}</form>`).join('')||'<p>Nenhuma empresa liberada para este perfil.</p>';
  }catch{if(live()){note.textContent='Não foi possível consultar ou salvar. Confira seu perfil e vínculo com Doquita.';controls.forEach(([o,disabled])=>o.disabled=disabled);}}
  finally{busy=false;}
 }
 const submit=e=>{const form=e.target.closest('form[data-alert-company]');if(!form||!list.contains(form))return;e.preventDefault();const enabled=form.elements.namedItem('enabled').checked;
   void load({p_company:form.dataset.alertCompany,p_enabled:enabled,p_file_links:enabled&&form.elements.namedItem('file_links').checked,p_file_delivery:enabled&&form.elements.namedItem('file_delivery').checked,briefChange:form.elements.namedItem('doquita_brief').checked},true);
 };
 const recover=async e=>{
  const b=e.target.closest('[data-recover]');if(!b||busy||!live())return;
  busy=true;b.disabled=true;note.textContent='Procurando protocolos sem aviso…';
  try{
   const r=await db.rpc('cip_idea_alert_recover',{p_company:b.form.dataset.alertCompany});
   if(r.error)throw r.error;
   if(live())note.textContent=r.data>0?r.data+' avisos pendentes foram enfileirados. Nenhuma entrega foi confirmada ainda.':'Não há protocolos novos sem aviso neste período.';
  }catch{if(live())note.textContent='A recuperação exige alertas ativos e uma conversa privada verificada.';}
  finally{busy=false;b.disabled=false;}
 };
 host.addEventListener('submit',submit);host.addEventListener('click',recover);
 onDispose?.(()=>{active=false;host.removeEventListener('submit',submit);host.removeEventListener('click',recover);});void load();
}

const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export function ideaAlertReleaseFrame(){
 return '<details class="card section" data-idea-alert-release><summary>Liberar resumo e arquivo no Telegram</summary><div data-idea-alert-content></div><p role="status"></p></details>';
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
   if(!r.data?.eligible||!people.length){note.textContent='Nenhum destinatário com conversa privada verificada e aceite nesta empresa.';return;}
   panel.innerHTML=`<form><p>Este conteúdo sairá do CIP para uma conversa privada. Não inclua nomes de pacientes, credenciais nem dados pessoais ou restritos.</p><label>Resumo para o Telegram<textarea name="brief" minlength="15" maxlength="600" rows="4" placeholder="Problema, proposta e próximo passo aprovado"></textarea></label><label>Arquivo revisado (opcional)<select name="file"><option value="">Sem anexo</option>${files.map(f=>`<option value="${f.id}">${esc(f.format.toUpperCase())}</option>`).join('')}</select></label><label>Destinatário<select name="recipient" required><option value="">Selecione</option>${people.map(r=>`<option value="${r.id}">${esc(r.label)}</option>`).join('')}</select></label><label><input type="checkbox" name="confirm" required> Revisei o resumo e o arquivo selecionado. Não contêm dados sensíveis ou restrições. Autorizo o envio só para este destinatário.</label><button type="submit" class="btn secondary">Autorizar envio revisado</button></form>`;
   note.textContent='';
  }catch{if(live())note.textContent='Não consegui consultar esta liberação. Feche e abra novamente.';}
  finally{busy=false;}
 }
 async function submit(e){
  const form=e.target;if(!form.matches('form')||busy||!live())return;e.preventDefault();
  const data=new FormData(form),file=data.get('file'),recipient=data.get('recipient'),brief=String(data.get('brief')||'').trim();
  if((file&&!uuid.test(file))||!uuid.test(recipient)||data.get('confirm')!=='on')return;
  if(!file&&brief.length<15){note.textContent='Escreva um resumo de pelo menos 15 caracteres ou selecione um arquivo revisado.';return;}
  const b=form.querySelector('button');busy=true;b.disabled=true;note.textContent='Registrando autorização…';
  try{
   const r=await db.rpc('cip_idea_alert_release_package',{p_idea:ideaId,p_object:file||null,p_user:recipient,p_brief:brief||null,p_confirm:true});
   if(!live())return;
   if(r.error)throw Error('unavailable');
   form.reset();note.textContent=r.data===true?'Envio autorizado e enfileirado. A entrega ainda não foi confirmada.':'Já existe uma autorização para esta versão e este destinatário.';
  }catch{if(live())note.textContent='O envio não foi autorizado. Confira o destinatário, o arquivo e se o resumo está sem links ou dados pessoais.';}
  finally{busy=false;b.disabled=false;}
 }
 host.addEventListener('toggle',open);host.addEventListener('submit',submit);
 onDispose?.(()=>{active=false;host.removeEventListener('toggle',open);host.removeEventListener('submit',submit);});
 if(host.open)void open();
}


