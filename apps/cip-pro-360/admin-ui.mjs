import {escapeHtml as esc} from './agents-data.mjs';
export const ACCESS_ROLES={diretoria:'Diretor · consulta',supervisor:'Supervisor · consulta',gestor:'Gerente · operação e revisão',analista:'Analista · consulta',vendedor:'Vendedor · operação',leitura:'Somente consulta'};
const pilotModules={'radar-b2g':'Íris','ideias':'Central de Ideias','precos':'Marca-passo'};
const companies={shopping_prohospital:'Shopping Prohospital',distribuidora_prohospital:'Distribuidora Prohospital'};
export function adminFrame(){return `<section class="card section" id="cipAdmin"><h2>Administração de usuários</h2><p>Convide pessoas, defina o acesso por empresa e acompanhe as alterações.</p><p class="mini">Nesta fase, a permissão abrange a empresa selecionada. A restrição por loja depende da integração com os cadastros de filiais. Suspender aqui bloqueia somente o CIP.</p><button class="btn" data-admin-direct>Criar usuário da Central de Ideias</button> <button class="btn secondary" data-admin-invite>＋ Preparar convite</button><button class="btn secondary" data-admin-refresh>Atualizar lista</button><p id="cipAdminStatus" role="status">Carregando usuários…</p><div id="cipAdminEditor"></div><div id="cipAdminUsers"></div><h3>Convites recentes</h3><p class="mini">Editar convite prepara um novo link. Excluir convite da lista preserva o histórico e revoga links pendentes.</p><div id="cipAdminInvites"></div><h3>Histórico de acessos</h3><div id="cipAdminEvents"></div></section>`;}
export function mountAdmin({db,onDispose}){
 const host=document.getElementById('cipAdmin');if(!host)return;
 let alive=true,users=[],invites=[],loading=false;const editor=host.querySelector('#cipAdminEditor'),status=host.querySelector('#cipAdminStatus');
 const live=()=>alive&&host.isConnected&&window.cipAuth?.role==='superadm';
 const api=async body=>{const result=await db.functions.invoke('cip-admin',{body});if(result.error||result.data?.error)throw Error(result.data?.error??'operation_failed');return result.data;};
 async function load(){if(loading||!live())return;loading=true;status.textContent='Consultando usuários e convites…';
  try{const data=await api({action:'list'});if(!live())return;users=data.users??[];invites=data.invites??[];
   host.querySelector('#cipAdminUsers').innerHTML=users.map(u=>`<article class="card section"><div class="row"><strong>${esc([u.work_profile?.first_name,u.work_profile?.last_name].filter(Boolean).join(' ')||u.email)}</strong><span class="pill ${u.active?'ok':'neutral'}">${u.excluded_at?'Excluído do CIP':u.active?'Ativo':'Suspenso'}</span></div><p>${esc(u.email)} · ${esc(u.work_profile?.job==='logistica'?'Logística':ACCESS_ROLES[u.role]??u.role)} · ${u.companies.map(c=>esc(companies[c]??c)).join(' · ')||'Sem empresa atribuída'}</p><p>${esc(u.work_profile?.workplace||'')} ${esc(u.work_profile?.department||'')}</p><p>${u.pilot_modules?.map(m=>esc(pilotModules[m])).join(' · ')||'Acesso anterior ao piloto'}</p>${u.role==='superadm'?'<span class="mini">Superadm protegido</span>':u.excluded_at?'':`<button class="btn secondary" data-admin-edit="${esc(u.user_id)}">Editar usuário</button>${u.role==='leitura'&&u.pilot_modules?.length===1&&u.pilot_modules[0]==='ideias'? ` <button type="button" class="btn secondary" data-admin-reset="${esc(u.user_id)}">Gerar novo acesso</button>`:''}${!u.excluded_at?` <button type="button" class="btn secondary" data-admin-remove="${esc(u.user_id)}">Excluir do CIP</button>`:''}`}</article>`).join('')||'<p>Nenhum usuário CIP encontrado.</p>';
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
   host.querySelector('#cipAdminEvents').innerHTML=(data.events??[]).map(e=>`<p class="mini">${esc(new Date(e.created_at).toLocaleString('pt-BR'))} · ${esc({invite_archived:'Convite arquivado',user_excluded:'Usuário excluído do CIP',ideas_password_recovery:'Reemissão de acesso solicitada',access_changed:'Permissão alterada',invite_created:'Convite preparado',invite_revoked:'Convite revogado',invite_extended:'Convite prorrogado por 1 hora',invite_accepted:'Convite aceito'}[e.action]??e.action)}</p>`).join('')||'<p>Sem alterações registradas.</p>';
   status.textContent='Até 200 usuários, 100 convites e 30 eventos recentes. Prorrogar soma 1 hora à validade atual; se venceu, conta a partir de agora. O link CIP permanece o mesmo. O acesso inicial da conta pode exigir novo link se a autenticação também expirou. Após gerar o link, use Preparar e-mail para abrir o convite no seu aplicativo de e-mail.';
  }catch{if(live())status.textContent='Não foi possível consultar a administração. Confira sua sessão e conexão.';}finally{loading=false;}
 }
 function form(user,invite){
  const work=user?.work_profile??invite?.work_profile??{};
  const selectedModules=user?.pilot_modules??invite?.pilot_modules??[];
  const currentRole=work.job??user?.role??invite?.role??'';
  const workFields=[['first_name','Nome',true],['last_name','Sobrenome',true],['workplace','Local de trabalho',!user],['department','Setor',!user],['manager','Gestor direto',false],['team','Equipe que gerencia',false]];
  const jobRoles={...ACCESS_ROLES,logistica:'Logística'};

  editor.innerHTML=`<form class="card section"><h3>${user?'Editar usuário':'Preparar convite por link'}</h3>${user?`<label>E-mail de login (somente leitura)<input type="text" value="${esc(user.email)}" readonly></label>`:`<label>E-mail do convidado<input name="email" type="email" value="${esc(invite?.email??'')}" required maxlength="254" autocomplete="off"></label>`}<label>Função<select name="role" required><option value="">Selecione</option>${Object.entries(jobRoles).map(([k,v])=>`<option value="${k}" ${currentRole===k?'selected':''}>${v}</option>`).join('')}</select></label>
${workFields.map(([key,label,required])=>`<label>${label}<input name="${key}" value="${esc(work[key]??'')}" maxlength="120" ${required?'required':''}></label>`).join('')}
<fieldset><legend>Módulos do piloto</legend>${Object.entries(pilotModules).map(([key,label])=>`<label><input type="checkbox" name="modules" value="${key}" ${selectedModules.includes(key)?'checked':''}> ${label}</label>`).join('')}<p class="mini">Íris exige acesso à Distribuidora Prohospital.</p></fieldset><fieldset><legend>Empresas autorizadas</legend>${Object.entries(companies).map(([k,v])=>`<label><input name="companies" type="checkbox" value="${k}" ${(user?.companies??invite?.companies)?.includes(k)?'checked':''}> ${v}</label>`).join('')}</fieldset>${user?`<label>Situação<select name="active"><option value="true" ${user.active?'selected':''}>Ativo</option><option value="false" ${!user.active?'selected':''}>Suspenso no CIP</option></select></label>`:'<p class="mini">O convite vincula a conta ao CIP após ativação. Contas GRIT existentes usam a senha atual. Contas novas definem a própria senha. O link de ativação é exibido uma única vez.</p>'}${user&&user.active&&!user.excluded_at&&user.role==='leitura'&&user.pilot_modules?.length===1&&user.pilot_modules[0]==='ideias'?`<fieldset><legend>Senha de acesso</legend><p>A senha atual é privada. Gere um novo acesso para a pessoa titular.</p><button type="button" class="btn secondary" data-admin-reset="${esc(user.user_id)}">Gerar novo acesso</button></fieldset>`:''}<button class="btn" type="submit">${user?'Salvar alterações':'Gerar link de convite'}</button><button class="btn secondary" type="button" data-admin-cancel>Cancelar</button><p role="status"></p></form>`;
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
    if(result.activation_url){editor.innerHTML='<section class="card section"><h3>Convite preparado</h3><p>Compartilhe este link diretamente com o convidado. Ele permite ativar o acesso e deve ser tratado como confidencial.</p><label>Link de ativação<textarea readonly rows="4" data-invite-link></textarea></label><a class="btn" data-email-invite>Preparar e-mail</a> <button class="btn secondary" data-copy-invite>Copiar link</button><button class="btn secondary" data-admin-cancel>Fechar e ocultar link</button><p class="mini" role="status"></p></section>';editor.querySelector('[data-invite-link]').value=result.activation_url;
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
    else status.textContent='Permissões atualizadas no CIP. A conta GRIT e os demais aplicativos foram preservados.';
   }catch(error){if(live()){button.disabled=false;note.textContent=error.message==='account_already_in_cip'?'Esta conta já está no CIP. Altere o acesso na lista de usuários.':'Não foi possível concluir. Confira permissões, empresas e conexão.';}}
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
   }catch{await load();if(live())status.textContent='O arquivamento não foi confirmado. Confira a lista e tente novamente.';}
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
    if(live())status.textContent='A remoção não foi confirmada. Atualize a lista e tente novamente.';
   }finally{b.disabled=false;}
   return;
  }
  if(b.hasAttribute('data-admin-direct')){
   editor.innerHTML=`<form class="card section"><h3>Criar usuário da Central de Ideias</h3>
   <label>Nome<input name="first_name" required maxlength="120"></label>
   <label>Sobrenome<input name="last_name" required maxlength="120"></label>
   <label>E-mail corporativo<input name="email" type="email" required maxlength="254"></label>
   <fieldset><legend>Empresa</legend>${Object.entries(companies).map(([key,label])=>`<label><input type="checkbox" name="companies" value="${key}"> ${label}</label>`).join('')}</fieldset>
   <button class="btn" type="submit">Criar usuário</button> <button class="btn secondary" type="button" data-admin-cancel>Cancelar</button><p role="status"></p></form>`;
   const form=editor.querySelector('form');form.elements.namedItem('first_name').focus();
   form.addEventListener('submit',async event=>{
    event.preventDefault();
    const values=new FormData(form),submit=form.querySelector('[type=submit]'),note=form.querySelector('[role=status]');
    const scope=values.getAll('companies');
    if(!scope.length){note.textContent='Selecione a empresa do colaborador.';return;}
    submit.disabled=true;
    try{
     const result=await api({action:'create_direct_ideas',email:values.get('email'),first_name:values.get('first_name'),last_name:values.get('last_name'),companies:scope});
     if(!live())return;
     editor.innerHTML='<section class="card section"><h3>Usuário criado</h3><p>Entregue a senha temporária diretamente ao colaborador. Ela será exibida somente aqui.</p><label>Dados de primeiro acesso<textarea rows="5" readonly data-direct-details></textarea></label><button type="button" class="btn secondary" data-copy-direct>Copiar dados</button> <button type="button" class="btn secondary" data-admin-cancel>Fechar</button><p role="status"></p></section>';
     editor.querySelector('[data-direct-details]').value=['Central de Ideias: '+result.access_url,'E-mail: '+result.email,'Senha temporária: '+result.temporary_password,'No primeiro acesso, escolha sua nova senha.'].join('\n');
     await load();
    }catch{if(live())note.textContent='Não foi possível criar o usuário. Confira se o e-mail já tem uma conta ou um convite anterior.';}
    finally{submit.disabled=false;}
   });
   return;
  }
  if(b.dataset.adminReset){
   const user=users.find(row=>row.user_id===b.dataset.adminReset);
   if(!user||!window.confirm('Gerar um novo acesso para '+user.email+'? Compartilhe o resultado somente com a pessoa titular.'))return;
   b.disabled=true;
   try{
    const result=await api({action:'reset_direct_ideas',user_id:user.user_id});
    if(!live())return;
    editor.innerHTML='<section class="card section"><h3>Novo acesso preparado</h3><p>Entregue os dados diretamente ao titular.</p><label>Dados de acesso<textarea rows="5" readonly data-direct-details></textarea></label><button type="button" class="btn secondary" data-copy-direct>Copiar dados</button> <button type="button" class="btn secondary" data-admin-cancel>Fechar e ocultar</button><p role="status"></p></section>';
    editor.querySelector('[data-direct-details]').value=result.recovery_url?
     ['E-mail: '+result.email,'Link pessoal para definir uma nova senha: '+result.recovery_url].join('\n'):
     ['Central de Ideias: '+result.access_url,'E-mail: '+result.email,'Senha temporária: '+result.temporary_password,'No primeiro acesso, escolha sua nova senha.'].join('\n');
    editor.querySelector('[data-copy-direct]').focus();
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
  if(b.dataset.adminExtend){b.disabled=true;try{const r=await api({action:'extend_invite',invite_id:b.dataset.adminExtend});await load();if(live())status.textContent='Convite prorrogado. Nova validade: '+new Date(r.expires_at).toLocaleString('pt-BR')+'. O link CIP permanece o mesmo; se a autenticação inicial venceu, use Preparar novo link.';}catch{if(live())status.textContent='Prorrogação não confirmada. Convites aceitos ou revogados não podem ser prorrogados. Atualize a lista.';}finally{b.disabled=false;}return;}
  if(b.dataset.adminRevoke){b.disabled=true;try{await api({action:'revoke_invite',invite_id:b.dataset.adminRevoke});await load();}catch{if(live())status.textContent='O convite não foi revogado. Atualize a lista e tente novamente.';}finally{b.disabled=false;}}
 };
 host.addEventListener('click',click);onDispose(()=>{alive=false;host.removeEventListener('click',click);editor.replaceChildren();});load();
}
