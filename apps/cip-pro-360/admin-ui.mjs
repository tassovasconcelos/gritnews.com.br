import {escapeHtml as esc} from './agents-data.mjs';
export const ACCESS_ROLES={diretoria:'Diretor · consulta',supervisor:'Supervisor · consulta',gestor:'Gerente · operação e revisão',analista:'Analista · consulta',vendedor:'Vendedor · operação',leitura:'Somente consulta'};
const pilotModules={'radar-b2g':'Íris','ideias':'Central de Ideias','precos':'Marca-passo'};
const companies={shopping_prohospital:'Shopping Prohospital',distribuidora_prohospital:'Distribuidora Prohospital'};
export const accessState=u=>u.excluded_at?'excluded':u.direct_activation==='pending'?'pending':u.active?'active':'paused';
export const accessLabels={active:'Ativo',pending:'Troca de senha pendente',paused:'Suspenso',excluded:'Excluído do CIP'};
export const canResetDirect=u=>u.role!=='superadm'&&!u.excluded_at&&u.direct_activation&&u.pilot_modules?.includes('ideias')&&(u.active||u.direct_activation==='pending');
const displayName=u=>[u.work_profile?.first_name,u.work_profile?.last_name].filter(Boolean).join(' ')||u.email;
const searchKey=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function filterAccessUsers(users,{query='',state='',company='',role=''}={}) {
 const q=searchKey(query.trim());
 return users.filter(u=>(!state||accessState(u)===state)&&(!company||u.companies.includes(company))&&(!role||u.role===role)
  &&(!q||searchKey([displayName(u),u.email,u.work_profile?.department,u.work_profile?.workplace].join(' ')).includes(q)));
}
const errors={
 account_already_in_cip:'Essa conta já está no CIP. Busque o e-mail e use Editar usuário.',
 existing_identity_confirmation_required:'Já existe uma conta GRIT com esse e-mail. Confirme o vínculo para manter a senha atual.',
 existing_access_not_granted:'Não foi possível vincular. Confira se o e-mail já foi confirmado e se não há convite pendente.',
 invalid_direct_profile:'Confira o nome, a função, as empresas e os módulos.',
 activation_pending:'O titular ainda precisa trocar a senha temporária. Reemita o acesso se necessário.',
 direct_rate_limit:'Limite de cadastros nesta hora atingido. Aguarde antes de tentar novamente.'
};
export function adminFrame(){return `<section class="card section" id="cipAdmin"><h2>Administração de usuários</h2><p>Cadastre, revise permissões e acompanhe o primeiro acesso por empresa. Nenhum e-mail automático é enviado.</p><div class="row"><button type="button" class="btn" data-admin-direct>+ Criar usuário</button> <button type="button" class="btn secondary" data-admin-refresh>Atualizar</button></div><p id="cipAdminStatus" role="status">Carregando usuários…</p><div id="cipAdminEditor"></div><fieldset><legend>Buscar e filtrar usuários</legend><div class="row"><label>Nome, e-mail ou setor<input type="search" data-admin-query placeholder="Ex.: Ana, logística"></label><label>Situação<select data-admin-state><option value="">Todas</option>${Object.entries(accessLabels).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>Empresa<select data-admin-company><option value="">Todas</option>${Object.entries(companies).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><label>Perfil<select data-admin-role><option value="">Todos</option><option value="superadm">Superadm</option>${Object.entries(ACCESS_ROLES).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label></div></fieldset><p class="mini" id="cipAdminCount" aria-live="polite"></p><div id="cipAdminUsers"></div><details><summary>Convites por link e registros anteriores</summary><p class="mini">O cadastro direto acima dispensa convite. Use esta área para administrar links já emitidos ou preparar um link manual.</p><button type="button" class="btn secondary" data-admin-invite>Preparar link manual</button><div id="cipAdminInvites"></div></details><details><summary>Histórico de acessos</summary><div id="cipAdminEvents"></div></details></section>`;}
export function mountAdmin({db,onDispose}){
 const host=document.getElementById('cipAdmin');if(!host)return;
 let alive=true,users=[],invites=[],loading=false;const editor=host.querySelector('#cipAdminEditor'),status=host.querySelector('#cipAdminStatus');
 const live=()=>alive&&host.isConnected&&window.cipAuth?.role==='superadm';
 const api=async body=>{const result=await db.functions.invoke('cip-admin',{body});if(result.error||result.data?.error){let code=result.data?.error; if(!code)try{code=(await result.error?.context?.clone().json())?.error;}catch{} throw Error(code??'operation_failed');}return result.data;};
 const filters=()=>Object.fromEntries(['query','state','company','role'].map(k=>[k,host.querySelector('[data-admin-'+k+']')?.value??'']));
 function showUsers(){
  const visible=filterAccessUsers(users,filters());
  host.querySelector('#cipAdminCount').textContent=visible.length+' de '+users.length+' usuários carregados';
  host.querySelector('#cipAdminUsers').innerHTML=visible.map(u=>{
   const state=accessState(u),editable=u.role!=='superadm'&&state!=='excluded';
   return `<article class="card section"><div class="row"><strong>${esc(displayName(u))}</strong><span class="pill ${state==='active'?'ok':'neutral'}">${esc(accessLabels[state])}</span></div><p>${esc(u.email)} · ${esc(u.work_profile?.job==='logistica'?'Logística':ACCESS_ROLES[u.role]??u.role)} · ${u.companies.map(c=>esc(companies[c]??c)).join(' · ')||'Sem empresa atribuída'}</p><p>${esc(u.work_profile?.workplace||'')} ${esc(u.work_profile?.department||'')}</p><p>${u.pilot_modules?.map(m=>esc(pilotModules[m])).join(' · ')||'Acesso anterior ao piloto'}</p>${editable?`<div class="row"><button type="button" class="btn secondary" data-admin-edit="${esc(u.user_id)}">Editar perfil e acesso</button>${canResetDirect(u)?`<button type="button" class="btn secondary" data-admin-reset="${esc(u.user_id)}">Reemitir acesso</button>`:''}<button type="button" class="btn secondary" data-admin-remove="${esc(u.user_id)}">Excluir do CIP</button></div>`:u.role==='superadm'?'<span class="mini">Superadm protegido</span>':''}</article>`;
  }).join('')||'<p>Nenhum usuário corresponde aos filtros.</p>';
 }
 function revealCredential(result,heading){
  const details=result.recovery_url?['E-mail: '+result.email,'Link pessoal para definir uma nova senha: '+result.recovery_url]:
   result.temporary_password?['Central de Ideias: '+result.access_url,'E-mail: '+result.email,'Senha temporária: '+result.temporary_password,'No primeiro acesso, escolha a sua senha.']:
   ['Central de Ideias: '+result.access_url,'E-mail: '+result.email,'Entre com sua senha GRIT atual.'];
  editor.innerHTML=`<section class="card section"><h3>${esc(heading)}</h3><p>${result.mode==='existing_identity'?'A senha atual foi mantida. Nenhum e-mail foi enviado.':'Compartilhe os dados apenas com o titular. O sistema não envia e-mail nem volta a exibir este segredo.'}</p><label>Dados de acesso<textarea rows="5" readonly autocomplete="off" spellcheck="false" data-direct-details></textarea></label><div class="row"><button type="button" class="btn secondary" data-copy-direct>Copiar dados</button><button type="button" class="btn secondary" data-admin-cancel>Fechar e ocultar</button></div><p role="status"></p></section>`;
  editor.querySelector('[data-direct-details]').value=details.join('\n');
  editor.querySelector('[data-copy-direct]').focus();
 }
 async function load(){if(loading||!live())return;loading=true;status.textContent='Consultando usuários e convites…';
  try{const data=await api({action:'list'});if(!live())return;users=data.users??[];invites=data.invites??[];
   showUsers();
   host.querySelector('#cipAdminInvites').innerHTML=invites.map(i=>{
    const open=['ready','pending'].includes(i.state);
    const label=i.state==='ready'&&Date.parse(i.expires_at)<Date.now()?'Expirado':({ready:'Aguardando ativação',pending:'Em preparação',revoked:'Revogado',accepted:'Aceito'}[i.state]??i.state);
    const account=users.find(u=>u.email?.trim().toLowerCase()===i.email?.trim().toLowerCase());
    const canManageAccount=account&&!account.excluded_at&&account.role!=='superadm';
    return `<article class="card section"><strong>${esc(i.email)}</strong><p>${esc(ACCESS_ROLES[i.role])} · ${esc(label)} · validade ${esc(new Date(i.expires_at).toLocaleString('pt-BR'))}</p>
     ${i.state!=='accepted'?`<button type="button" class="btn secondary" data-admin-renew="${esc(i.id)}">Editar convite</button>`:''}
     ${canManageAccount?`<button type="button" class="btn secondary" data-admin-edit="${esc(account.user_id)}">Editar usuário</button> <button type="button" class="btn secondary" data-admin-remove="${esc(account.user_id)}">Excluir usuário do CIP</button>`:''}
     ${open?`<button type="button" class="btn secondary" data-admin-revoke="${esc(i.id)}">Revogar convite</button>`:''}
     ${i.state==='ready'?`<button type="button" class="btn secondary" data-admin-extend="${esc(i.id)}">Prorrogar por 1 hora</button>`:''}
     <button type="button" class="btn secondary" data-admin-archive="${esc(i.id)}">Excluir convite da lista</button></article>`;
   }).join('')||'<p>Nenhum convite preparado.</p>';
   host.querySelector('#cipAdminEvents').innerHTML=(data.events??[]).map(e=>`<p class="mini">${esc(new Date(e.created_at).toLocaleString('pt-BR'))} · ${esc({invite_archived:'Convite arquivado',user_excluded:'Usuário excluído do CIP',ideas_password_recovery:'Reemissão de acesso solicitada',ideas_direct_provisioned:'Acesso direto cadastrado',ideas_direct_provision_reserved:'Solicitação de cadastro direto',pilot_modules_changed:'Módulos alterados',access_changed:'Permissão alterada',invite_created:'Convite preparado',invite_revoked:'Convite revogado',invite_extended:'Convite prorrogado por 1 hora',invite_accepted:'Convite aceito'}[e.action]??e.action)}</p>`).join('')||'<p>Sem alterações registradas.</p>';
   status.textContent='Até 200 usuários, 100 convites e 30 eventos recentes.';
  }catch{if(live())status.textContent='Não foi possível consultar a administração. Confira sua sessão e conexão.';}finally{loading=false;}
 }
 function form(user,invite){
  const work=user?.work_profile??invite?.work_profile??{};
  const selectedModules=user?.pilot_modules??invite?.pilot_modules??[];
  const currentRole=work.job==='logistica'?'logistica':(user?.role??invite?.role??work.job??'');
  const workFields=[['first_name','Nome',true],['last_name','Sobrenome',true],['workplace','Local de trabalho',!user],['department','Setor',!user],['manager','Gestor direto',false],['team','Equipe que gerencia',false]];
  const jobRoles={...ACCESS_ROLES,logistica:'Logística'};

  editor.innerHTML=`<form class="card section"><h3>${user?'Editar usuário':'Preparar convite por link'}</h3>${user?`<label>E-mail de login (somente leitura)<input type="text" value="${esc(user.email)}" readonly></label>`:`<label>E-mail do convidado<input name="email" type="email" value="${esc(invite?.email??'')}" required maxlength="254" autocomplete="off"></label>`}<label>Função<select name="role" required><option value="">Selecione</option>${Object.entries(jobRoles).map(([k,v])=>`<option value="${k}" ${currentRole===k?'selected':''}>${v}</option>`).join('')}</select></label>
${workFields.map(([key,label,required])=>`<label>${label}<input name="${key}" value="${esc(work[key]??'')}" maxlength="120" ${required?'required':''}></label>`).join('')}
<fieldset><legend>Módulos do piloto</legend>${Object.entries(pilotModules).map(([key,label])=>`<label><input type="checkbox" name="modules" value="${key}" ${selectedModules.includes(key)?'checked':''}> ${label}</label>`).join('')}<p class="mini">Íris exige acesso à Distribuidora Prohospital.</p></fieldset><fieldset><legend>Empresas autorizadas</legend>${Object.entries(companies).map(([k,v])=>`<label><input name="companies" type="checkbox" value="${k}" ${(user?.companies??invite?.companies)?.includes(k)?'checked':''}> ${v}</label>`).join('')}</fieldset>${user?.direct_activation==='pending'?'<p class="mini">O acesso só fica ativo depois que o titular trocar a senha temporária.</p>':user?`<label>Situação<select name="active"><option value="true" ${user.active?'selected':''}>Ativo</option><option value="false" ${!user.active?'selected':''}>Suspenso no CIP</option></select></label>`:'<p class="mini">Contas GRIT mantêm a senha. Novos usuários criam a senha na ativação. Copie o link antes de fechar.</p>'}${user&&canResetDirect(user)?`<fieldset><legend>Senha de acesso</legend><p>Somente o titular deve receber o novo acesso.</p><button type="button" class="btn secondary" data-admin-reset="${esc(user.user_id)}">Gerar novo acesso</button></fieldset>`:''}<button class="btn" type="submit">${user?'Salvar alterações':'Gerar link de convite'}</button><button class="btn secondary" type="button" data-admin-cancel>Cancelar</button><p role="status"></p></form>`;
  const formElement=editor.querySelector('form');
  const roleField=formElement.elements.namedItem('role');
  const teamField=formElement.elements.namedItem('team');
  const refreshTeam=()=>{teamField.disabled=!['gestor','supervisor'].includes(roleField.value);teamField.closest('label').hidden=teamField.disabled;};
  roleField.addEventListener('change',refreshTeam);refreshTeam();
  formElement.addEventListener('submit',async e=>{
   e.preventDefault();const f=e.currentTarget,button=f.querySelector('[type=submit]'),note=f.querySelector('[role=status]'),data=new FormData(f),scope=data.getAll('companies');
   const modules=data.getAll('modules'),job=data.get('role');
   if(!modules.length){note.textContent='Selecione pelo menos um módulo do piloto.';return;}
   if(modules.includes('radar-b2g')&&!scope.includes('distribuidora_prohospital')){note.textContent='Para liberar Íris, selecione a Distribuidora Prohospital.';return;}
   const work_profile={job,...Object.fromEntries(workFields.map(([key])=>[key,String(data.get(key)??'').trim()]))};
   if(!scope.length){note.textContent='Selecione pelo menos uma empresa.';return;}
   button.disabled=true;note.textContent='Salvando…';
   try{const result=await api({action:user?'set_access':'create_invite',...(user?{user_id:user.user_id,active:data.get('active')==='true'}:{email:data.get('email')}),role:job==='logistica'?'leitura':job,companies:scope,modules,work_profile});if(!live())return;
    editor.replaceChildren();await load();
    if(result.activation_url){editor.innerHTML='<section class="card section"><h3>Convite preparado</h3><p>Entregue este link somente ao convidado.</p><label>Link de ativação<textarea readonly rows="4" data-invite-link></textarea></label><a class="btn" data-email-invite>Preparar e-mail</a> <button class="btn secondary" data-copy-invite>Copiar link</button><button class="btn secondary" data-admin-cancel>Fechar e ocultar link</button><p class="mini" role="status"></p></section>';editor.querySelector('[data-invite-link]').value=result.activation_url;
     const email=String(data.get('email')).trim();
     const expiration=new Date(result.expires_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});
     const subject='Convite para acessar o CIP 360';
     const body=['Olá, '+work_profile.first_name+'!','','Seu acesso ao CIP 360 foi preparado para '+email+'.',
      'Módulos: '+modules.map(module=>pilotModules[module]).join(', ')+'.',
      'Abra o link abaixo e siga os passos na tela para ativar sua conta. Use o e-mail deste convite.',
      '',result.activation_url,'','O link CIP é válido até '+expiration+' (horário de Brasília).',
      'O link é pessoal. Se precisar de ajuda, responda a este e-mail.'].join('\r\n');
     const address=email.split('@').map(encodeURIComponent).join('@');
     editor.querySelector('[data-email-invite]').href='mailto:'+address+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
    }
    else status.textContent='Alterações salvas no CIP.';
   }catch(error){if(live()){button.disabled=false;note.textContent=errors[error.message]??'Não foi possível salvar. Confira os dados e sua sessão.';}}
  });formElement.elements.namedItem(user?'first_name':'email')?.focus();editor.scrollIntoView({behavior:'smooth',block:'nearest'});
 }
 const click=async event=>{const b=event.target.closest('button');if(!b||!live())return;
  if(b.hasAttribute('data-admin-invite'))return form();
  if(b.hasAttribute('data-admin-refresh'))return load();
  if(b.dataset.adminArchive){
   const invite=invites.find(i=>i.id===b.dataset.adminArchive);
   if(!invite)return;
   const open=['ready','pending'].includes(invite.state);
   if(!window.confirm(open?'Revogar o link e arquivar este convite?':'Arquivar este convite na lista?'))return;
   b.disabled=true;
   try{
    if(open)await api({action:'revoke_invite',invite_id:invite.id});
    await api({action:'archive_invite',invite_id:invite.id});
    await load();
    if(live())status.textContent='Convite arquivado. O histórico foi preservado.';
   }catch{await load();if(live())status.textContent='Falha ao arquivar. Atualize a lista.';}
   finally{b.disabled=false;}
   return;
  }
  if(b.dataset.adminRenew){const invite=invites.find(i=>i.id===b.dataset.adminRenew);if(invite)return form(null,invite);}
  if(b.hasAttribute('data-admin-cancel'))return editor.replaceChildren();
  if(b.dataset.adminRemove){
   const user=users.find(u=>u.user_id===b.dataset.adminRemove);
   if(!user||user.excluded_at||user.role==='superadm')return;
   if(!window.confirm('Excluir '+user.email+' do CIP? Isso bloqueia o acesso e preserva o histórico das contribuições.'))return;
   b.disabled=true;
   try{
    await api({action:'exclude_user',user_id:user.user_id});
    await load();
    if(live())status.textContent='Usuário excluído do CIP.';
   }catch{
    if(live())status.textContent='Falha ao excluir. Atualize a lista.';
   }finally{b.disabled=false;}
   return;
  }
  if(b.hasAttribute('data-admin-direct')){
   editor.innerHTML=`<form class="card section"><h3>Criar acesso ao CIP</h3><p>Escolha o perfil, as empresas e os módulos. Uma conta nova recebe uma senha individual para trocar no primeiro acesso.</p>
   <fieldset><legend>1. Identificação</legend><div class="row"><label>Nome<input name="first_name" required maxlength="120" autocomplete="off"></label>
   <label>Sobrenome<input name="last_name" required maxlength="120" autocomplete="off"></label>
   <label>E-mail corporativo<input name="email" type="email" required maxlength="254" autocomplete="off"></label></div>
   <div class="row"><label>Local de trabalho<input name="workplace" maxlength="120"></label><label>Setor<input name="department" maxlength="120"></label><label>Gestor direto<input name="manager" maxlength="120"></label></div></fieldset>
   <fieldset><legend>2. Perfil e abrangência</legend><label>Função<select name="job">${Object.entries({...ACCESS_ROLES,logistica:'Logística'}).map(([k,v])=>`<option value="${k}" ${k==='leitura'?'selected':''}>${v}</option>`).join('')}</select></label>
   <label hidden>Equipe que gerencia<input name="team" maxlength="120" disabled></label>
   <div class="row">${Object.entries(companies).map(([key,label])=>`<label><input type="checkbox" name="companies" value="${key}"> ${label}</label>`).join('')}</div></fieldset>
   <fieldset><legend>3. Módulos</legend><div class="row"><label><input type="checkbox" checked disabled> Central de Ideias</label>
   <label><input type="checkbox" name="modules" value="precos"> Marca-passo</label><label><input type="checkbox" name="modules" value="radar-b2g"> Íris</label></div>
   <p class="mini">Para liberar Íris, selecione a Distribuidora Prohospital.</p></fieldset>
   <p data-confirm-existing hidden><label><input type="checkbox" name="keep_existing_password"> Vincular a conta GRIT verificada e manter a senha atual.</label></p>
   <div class="row"><button class="btn" type="submit">Criar acesso</button> <button class="btn secondary" type="button" data-admin-cancel>Cancelar</button></div><p role="status"></p></form>`;
   const form=editor.querySelector('form'),jobField=form.elements.namedItem('job'),teamField=form.elements.namedItem('team'),emailField=form.elements.namedItem('email'),existing=form.querySelector('[data-confirm-existing]');
   form.elements.namedItem('first_name').focus();
   editor.scrollIntoView({behavior:'smooth',block:'nearest'});
   jobField.addEventListener('change',()=>{teamField.disabled=!['gestor','supervisor'].includes(jobField.value);teamField.closest('label').hidden=teamField.disabled;});
   emailField.addEventListener('input',()=>{existing.hidden=true;form.elements.namedItem('keep_existing_password').checked=false;});
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    const values=new FormData(form),submit=form.querySelector('[type=submit]'),note=form.querySelector('[role=status]');
    if(submit.disabled)return;
    const scope=values.getAll('companies'),job=String(values.get('job')),modules=['ideias',...values.getAll('modules')];
    if(!scope.length){note.textContent='Selecione a empresa do colaborador.';return;}
    if(modules.includes('radar-b2g')&&!scope.includes('distribuidora_prohospital')){note.textContent='Para liberar Íris, selecione a Distribuidora Prohospital.';return;}
    if(!existing.hidden&&values.get('keep_existing_password')!=='on'){note.textContent=errors.existing_identity_confirmation_required;return;}
    const work_profile={job,...Object.fromEntries(['first_name','last_name','workplace','department','manager','team'].map(k=>[k,String(values.get(k)??'').trim()]))};
    submit.disabled=true;note.textContent='Criando acesso…';
    try{
     const result=await api({action:'create_direct_ideas',email:values.get('email'),role:job==='logistica'?'leitura':job,companies:scope,modules,work_profile,keep_existing_password:!existing.hidden&&values.get('keep_existing_password')==='on'});
     if(!live()||!form.isConnected)return;
     revealCredential(result,result.mode==='existing_identity'?'Acesso vinculado':'Usuário criado');
     await load();
    }catch(e){if(live()&&form.isConnected){if(e.message==='existing_identity_confirmation_required'){existing.hidden=false;form.elements.namedItem('keep_existing_password').focus();}note.textContent=errors[e.message]??'Não foi possível criar o acesso. Confira os dados e tente novamente.';}}
    finally{submit.disabled=false;}
   });
   return;
  }
  if(b.dataset.adminReset){
   const user=users.find(row=>row.user_id===b.dataset.adminReset);
   if(!user||!canResetDirect(user)||!window.confirm('Gerar um novo acesso para '+user.email+'? Compartilhe o resultado somente com a pessoa titular.'))return;
   b.disabled=true;
   try{
    const result=await api({action:'reset_direct_ideas',user_id:user.user_id});
    if(!live())return;
    revealCredential(result,'Novo acesso preparado');
   }catch{if(live())status.textContent='Não foi possível gerar o acesso. Para contas compartilhadas, use a recuperação na tela de login.';}
   finally{b.disabled=false;}
   return;
  }
  if(b.hasAttribute('data-copy-direct')){
   const details=editor.querySelector('[data-direct-details]');
   try{await navigator.clipboard.writeText(details.value);editor.querySelector('[role=status]').textContent='Dados copiados.';}
   catch{details.focus();details.select();}
   return;
  }
  if(b.dataset.adminEdit){const user=users.find(u=>u.user_id===b.dataset.adminEdit);if(user&&user.role!=='superadm')form(user);return;}
  if(b.hasAttribute('data-copy-invite')){const text=editor.querySelector('[data-invite-link]');try{await navigator.clipboard.writeText(text.value);editor.querySelector('[role=status]').textContent='Link copiado.';}catch{text.focus();text.select();editor.querySelector('[role=status]').textContent='Selecione e copie o link.';}return;}
  if(b.dataset.adminExtend){b.disabled=true;try{const r=await api({action:'extend_invite',invite_id:b.dataset.adminExtend});await load();if(live())status.textContent='Convite prorrogado. Nova validade: '+new Date(r.expires_at).toLocaleString('pt-BR')+'. Se a ativação expirou, prepare novo link.';}catch{if(live())status.textContent='Prorrogação não confirmada. Atualize a lista.';}finally{b.disabled=false;}return;}
  if(b.dataset.adminRevoke){b.disabled=true;try{await api({action:'revoke_invite',invite_id:b.dataset.adminRevoke});await load();}catch{if(live())status.textContent='O convite não foi revogado. Atualize a lista e tente novamente.';}finally{b.disabled=false;}}
 };
 const filterInput=event=>{if(event.target.matches('[data-admin-query],[data-admin-state],[data-admin-company],[data-admin-role]'))showUsers();};
 host.addEventListener('click',click);host.addEventListener('input',filterInput);host.addEventListener('change',filterInput);onDispose(()=>{alive=false;host.removeEventListener('click',click);host.removeEventListener('input',filterInput);host.removeEventListener('change',filterInput);editor.replaceChildren();});load();
}
