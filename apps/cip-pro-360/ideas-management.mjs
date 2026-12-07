export async function mountTeamIdeas({host,actor,scope,supabase,role,isActor,embedded=false}){
 const V='shopping_prohospital', B='distribuidora_prohospital';
 if(!document.querySelector('[data-cip-ideas-style]')){
  const style=document.createElement('link');style.rel='stylesheet';style.href='./ideas-dashboard.css';style.dataset.cipIdeasStyle='';document.head.append(style);
 }
 const canReview=['gestor','diretoria','superadm'].includes(role);
 const reviewScope=canReview?[V,B]:scope; // Database policies, not this filter, authorize reads.
 const intelligence=canReview?import('./ideas-intelligence.mjs').catch(()=>null):Promise.resolve(null);
 const alerts=canReview?import('./idea-alert-settings.mjs').catch(()=>null):Promise.resolve(null);
 const root=document.createElement('section');root.className='card ideas-dashboard';host.replaceChildren(root);
 let mountIdeaWorkflow,ideaAttachments,ideaCalendarDay,ideaCalendarLabel;
 try{
  [{mountIdeaWorkflow,ideaCalendarDay,ideaCalendarLabel},{ideaAttachments}]=await Promise.all([import('./ideas-workflow.mjs'),import('./ideas-attachments.mjs')]);
 }catch{
  if(root.isConnected&&isActor())root.textContent='A Central de Ideias não carregou. Verifique a conexão e reabra a página.';
  return;
 }
 if(!root.isConnected||!isActor())return;
 root.innerHTML='<header class="ideas-header"><div><span class="ideas-eyebrow">CIP 360 · Colaboração</span><h1>Central de Ideias</h1><p>'+(canReview?'Acompanhe e evolua as ideias do Varejo e do Atacado numa só fila.':'Envie e acompanhe suas ideias.')+'</p></div><a class="btn secondary" href="./ideias.html">Abrir app do colaborador</a></header><nav class="ideas-workbench-nav" aria-label="Atalhos por etapa" data-ideas-quick></nav><details class="ideas-compose"'+(canReview?'':' open')+'><summary>Enviar uma ideia</summary><form><label>Operação <select name="company"></select></label><label>Tipo <select name="category"><option value="dica">Dica</option><option value="ideia">Ideia</option><option value="melhoria">Melhoria</option><option value="oportunidade">Oportunidade</option></select></label><label>Título <input name="title" required minlength="5" maxlength="120"></label><label>Proposta e efeito esperado <textarea name="description" required minlength="15" maxlength="2500"></textarea></label><button class="btn" type="submit">Enviar contribuição</button></form></details><fieldset class="ideas-filters"><legend>Filtrar contribuições</legend><label>Protocolo <input type="search" data-protocol placeholder="Protocolo"></label><label>Empresa <select data-company></select></label><label>Mês <input type="month" data-month></label><label>Status <select data-stage></select></label><label>Ordem <select data-idea-order><option value="recent">Mais recentes</option><option value="old">Mais antigas primeiro</option></select></label><button type="button" class="btn secondary" data-ideas-clear>Limpar filtros</button></fieldset><div data-ideas-author-filter hidden></div><p role="status"></p><div data-ideas></div>';
 if(embedded){root.querySelector('header h1').textContent='Todas as ideias do Grupo';root.querySelector('header a[href="./ideias.html"]')?.remove();root.querySelector('.ideas-compose').hidden=true;}
 const form=root.querySelector('form'),status=root.querySelector('[role=status]'),list=root.querySelector('[data-ideas]');
 const company=form.elements.namedItem('company');
 for(const id of scope)company.add(new Option(id===V?'Varejo · Shopping Prohospital':'Atacado · Distribuidora Prohospital',id));
 const active=()=>root.isConnected&&isActor();
 if(canReview){
  const panel=document.createElement('details'),label=document.createElement('summary');
  panel.className='ideas-compose';label.textContent='Configurar meus avisos no Telegram';panel.append(label);
  root.querySelector('.ideas-workbench-nav').after(panel);
  panel.addEventListener('toggle',async()=>{
   if(!panel.open||panel.dataset.mounted)return;
   const mod=await alerts;
   if(!active()||!panel.open||panel.dataset.mounted)return;
   if(!mod){label.textContent='Avisos no Telegram · indisponível';return;}
   panel.dataset.mounted='true';
   const settings=document.createElement('div');
   settings.innerHTML=mod.ideaAlertFrame();panel.append(settings);
   mod.mountIdeaAlerts({db:supabase,host:settings.firstElementChild});
  });
 }
 const labels={recebida:'Recebida',em_analise:'Em análise',validada:'Validada',implantada:'Implantada'};
 const filterCompany=root.querySelector('[data-company]'),month=root.querySelector('[data-month]'),stage=root.querySelector('[data-stage]');
 filterCompany.add(new Option(canReview?'Grupo Prohospital · todas':'Todas as autorizadas',''));
 for(const id of reviewScope)filterCompany.add(new Option(id===V?'Varejo · Shopping Prohospital':'Atacado · Distribuidora Prohospital',id));
 const order=root.querySelector('[data-idea-order]');
 const overdueButton=document.createElement('button');overdueButton.type='button';overdueButton.className='btn secondary';
 overdueButton.textContent='Retornos atrasados';overdueButton.setAttribute('aria-pressed','false');
 if(canReview)order.closest('fieldset').append(overdueButton);
 let overdue=false;
 stage.add(new Option('Todos os status',''));
 for(const [id,label] of Object.entries(labels))stage.add(new Option(label,id));
 const quick=root.querySelector('[data-ideas-quick]');
 for(const [key,label] of [['','Todas'],...Object.entries(labels)]){
  const button=document.createElement('button');button.type='button';button.textContent=label;
  button.dataset.ideaStageShortcut=key;button.setAttribute('aria-pressed',String(!key));
  button.addEventListener('click',()=>{stage.value=key;stage.dispatchEvent(new Event('change'));});
  quick.append(button);
 }
 const syncQuick=()=>{for(const button of quick.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.ideaStageShortcut===stage.value));};
 stage.addEventListener('change',syncQuick);
 const protocol=new URLSearchParams(location.search).get('ideia');
 const protocolFilter=root.querySelector('[data-protocol]');
 if(/^IdeiaProh-[0-9]{3}-[0-9]{8}$/.test(protocol||''))protocolFilter.value=protocol;
 let loading=0,page=0,authorFilter=null;
 overdueButton.addEventListener('click',()=>{
  overdue=!overdue;overdueButton.setAttribute('aria-pressed',String(overdue));page=0;void draw();
 });
 const authorChip=root.querySelector('[data-ideas-author-filter]');
 const relevance={baixa:'Baixa',media:'Média',alta:'Alta'};
 const dateText=value=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});

 const el=(tag,value)=>Object.assign(document.createElement(tag),{textContent:value});
 async function draw(){
  const tick=++loading;
  const pageSize=25;
  const day=ideaCalendarDay();
  const selection=canReview?(overdue?'*,cip_idea_followups!inner(due_on,closed_at)':'*,cip_idea_followups(due_on,closed_at)'):'*';
  let query=supabase.from('cip_team_ideas').select(selection,{count:'exact'}).in('company',reviewScope);
  if(overdue)query=query.is('cip_idea_followups.closed_at',null).lt('cip_idea_followups.due_on',day).order('cip_idea_followups(due_on)',{ascending:true});
  if(protocolFilter.value.trim())query=query.ilike('protocol',protocolFilter.value.trim());
  if(filterCompany.value)query=query.eq('company',filterCompany.value);
  if(authorFilter)query=query.eq('author',authorFilter.id);
  if(stage.value)query=query.eq('stage',stage.value);
  if(month.value){
   const [year,number]=month.value.split('-').map(Number);
   const end=new Date(Date.UTC(year,number,1)).toISOString().slice(0,10);
   query=query.gte('created_at',month.value+'-01T00:00:00-03:00').lt('created_at',end+'T00:00:00-03:00');
  }
  const [result,stats]=await Promise.all([
   query.order('created_at',{ascending:order.value==='old'}).order('id',{ascending:false}).range(page*pageSize,(page+1)*pageSize-1),
   authorFilter?Promise.resolve({data:null}):supabase.rpc('cip_idea_dashboard',{p_company:filterCompany.value||null,p_month:month.value?month.value+'-01':null,p_stage:stage.value||null,p_protocol:protocolFilter.value.trim()||null})
  ]);
  if(!active()||tick!==loading)return;
  list.replaceChildren();
  if(result.error){list.append(el('p','Contribuições indisponíveis.'));return;}
  const rows=result.data||[];
  const ids=rows.map(row=>row.id);
  const authors=ids.length?await supabase.rpc('cip_idea_author_labels',{p_ids:ids}):{data:[]};
  if(!active()||tick!==loading)return;
  const authorById=new Map((authors.data||[]).map(row=>[row.idea_id,row.author_label]));
  if(canReview&&!authorFilter){
   const follow=el('button','Priorizar as ideias recebidas há mais tempo');follow.type='button';follow.className='btn secondary';
   follow.addEventListener('click',()=>{overdue=false;overdueButton.setAttribute('aria-pressed','false');stage.value='recebida';order.value='old';stage.dispatchEvent(new Event('change'));});
   list.append(follow);
  }
  if(!authorFilter)list.append(el('h2','Indicadores das contribuições'));
  if(stats.data){
   const dashboard=stats.data;
   const number=new Intl.NumberFormat('pt-BR');
   const cards=el('dl','');cards.className='ideas-kpis';
   const indicators=[
    ['Contribuições',dashboard.total],['Colaboradores',dashboard.contributors],
    ['Aguardando análise',dashboard.received],['Em análise',dashboard.reviewing],
    ['Aprovadas',dashboard.approved],['Implantadas',dashboard.implemented],
    ['Com relevância avaliada',dashboard.rated],['Alta relevância',dashboard.high],
   ];
   for(const [label,value] of indicators){
    const card=el('div','');card.append(el('dt',label),el('dd',number.format(value)));cards.append(card);
   }
   list.append(cards);
   const monthly=el('section','');monthly.className='ideas-volume';
   monthly.append(el('h3','Contribuições por mês'));
   const months=el('ul','');
   const ceiling=Math.max(1,...dashboard.months.map(row=>row.total));
   const monthLabel=new Intl.DateTimeFormat('pt-BR',{month:'short',year:'numeric',timeZone:'UTC'});
   for(const row of dashboard.months){
    const item=el('li',''),label=monthLabel.format(new Date(row.month+'-01T00:00:00Z'));
    const bar=el('meter','');bar.max=ceiling;bar.value=row.total;bar.setAttribute('aria-hidden','true');
    item.append(el('span',label),bar,el('strong',number.format(row.total)));months.append(item);
   }
   monthly.append(months);list.append(monthly);
   if(month.value)monthly.append(el('small','O gráfico mantém a série dos últimos 12 meses.'));
  }else if(!authorFilter){
   list.append(el('p','Indicadores temporariamente indisponíveis.'));
  }
  list.append(el('h2','Contribuições · '+(result.count??0)));
  if(!rows.length)list.append(el('p',overdue?'Nenhum retorno atrasado com estes filtros.':'Nenhuma contribuição registrada nesta operação.'));
  for(const item of rows){
   const entry=el('article','');entry.className='card';
   const heading=el('div',''),badge=el('span',labels[item.stage]||'Sem etapa');
   heading.className='ideas-card-heading';badge.className='ideas-stage';badge.dataset.stage=item.stage;
   const identity=el('div',''),protocol=el('small',item.protocol||'Sem protocolo');
   protocol.className='ideas-protocol';identity.append(protocol,el('h3',item.title));
   heading.append(identity,badge);entry.append(heading);
   const commitment=item.cip_idea_followups;
   if(commitment?.due_on&&!commitment.closed_at){
    const late=commitment.due_on<day;
    entry.append(el('p',(late?'Retorno atrasado desde ':'Retorno previsto para ')+ideaCalendarLabel(commitment.due_on)));
   }
   const description=el('p',item.description);description.className='ideas-description';
   const author=el('p','');author.className='ideas-author';
   const name=authorById.get(item.id)||'Identificação indisponível';
   author.append(el('span','Enviada por'),el('strong',name));
   if(item.author===actor)author.append(el('small','Você'));
   if(canReview&&!authorFilter){
    const byAuthor=el('button','Ver ideias deste autor');byAuthor.type='button';byAuthor.className='ideas-author-link';
    byAuthor.addEventListener('click',()=>{
     authorFilter={id:item.author,name};page=0;protocolFilter.value='';
     const clear=el('button','Remover filtro de autor');clear.type='button';clear.className='btn secondary';
     clear.addEventListener('click',()=>{order.value='recent';authorFilter=null;authorChip.hidden=true;page=0;void draw();});
     authorChip.replaceChildren(el('strong','Autor: '+authorFilter.name),clear);
     authorChip.hidden=false;clear.focus();void draw();
    });
    author.append(byAuthor);
   }
   entry.append(author,description);
   const operation=Array.from(filterCompany.options).find(option=>option.value===item.company)?.text||item.company;
   entry.append(el('p',item.category+' · '+operation+' · '+dateText(item.created_at)));
   entry.append(el('p','Relevância: '+(relevance[item.relevance]||'A avaliar')));
   entry.append(mountIdeaWorkflow({db:supabase,item,active,onChange:draw,
    onSaved:message=>{status.textContent=message;}}));
   if(canReview&&item.author!==actor){
    const doquita=document.createElement('div');entry.append(doquita);
    void intelligence.then(mod=>{if(mod&&active()&&doquita.isConnected)doquita.replaceChildren(mod.mountIdeaIntelligence({
      db:supabase,item,active:()=>active()&&doquita.isConnected,onSaved:message=>{status.textContent=message;}
    }));});
    const reply=el('textarea','');reply.maxLength=1000;reply.placeholder='Escreva uma devolutiva';reply.setAttribute('aria-label','Devolutiva ao colaborador');
    const score=el('select','');score.setAttribute('aria-label','Relevância da ideia');score.add(new Option('Escolher relevância',''));
    for(const [id,label] of Object.entries(relevance))score.add(new Option(label,id));
    score.value=item.relevance||'';
    const controls=el('div','');
    for(const [kind,label,input] of [['resposta','Enviar mensagem ao autor',reply],['agradecimento','Agradecer',null],['relevancia','Salvar relevância',score]]){
     const action=el('button',label);action.type='button';controls.append(action);
     action.addEventListener('click',async()=>{
      action.disabled=true;
      const result=await supabase.rpc('cip_idea_interact',{p_id:item.id,p_kind:kind,p_message:input?.value||''});
      action.disabled=false;
      status.textContent=result.error?'Confira o preenchimento e suas permissões.':'Interação registrada. O colaborador pode consultá-la no histórico.';
      if(!result.error)void draw();
     });
    }
    const response=el('details','');response.className='ideas-response';
    response.append(el('summary','Devolutiva e relevância'),reply,score,controls);
    entry.append(response);
   }
   if(item.impact)entry.append(el('p','Impacto registrado: '+item.impact));
   entry.append(ideaAttachments({db:supabase,ideaId:item.id,active}));
   if(role==='superadm'&&['validada','implantada'].includes(item.stage)){
    const release=document.createElement('div');entry.append(release);
    void alerts.then(mod=>{
     if(!mod||!active()||!release.isConnected)return;
     release.innerHTML=mod.ideaAlertReleaseFrame();
     mod.mountIdeaAlertRelease({db:supabase,ideaId:item.id,host:release.firstElementChild});
    });
   }
   list.append(entry);
  }
  const pagination=el('nav','');pagination.className='ideas-pages';pagination.setAttribute('aria-label','Paginação');
  for(const [offset,label] of [[-1,'Página anterior'],[1,'Próxima página']]){
   const button=el('button',label);button.type='button';button.disabled=offset<0?page===0:(page+1)*pageSize>=(result.count||0);
   button.className='btn secondary';button.addEventListener('click',()=>{page+=offset;void draw();});pagination.append(button);
  }
  if((result.count??0)>pageSize)list.append(pagination);
 }
 root.querySelector('[data-ideas-clear]').addEventListener('click',()=>{
  for(const filter of [filterCompany,month,stage,protocolFilter])filter.value='';syncQuick();
  order.value='recent';overdue=false;overdueButton.setAttribute('aria-pressed','false');authorFilter=null;authorChip.hidden=true;page=0;void draw();
 });
 for(const filter of [filterCompany,month,stage,protocolFilter,order])filter.addEventListener('change',()=>{page=0;void draw();});
 form.addEventListener('submit',async event=>{
  event.preventDefault();
  const data=Object.fromEntries(new FormData(form)),button=form.querySelector('button');button.disabled=true;
  data.author=actor;
  data.title=data.title.trim();data.description=data.description.trim();
  const result=await supabase.from('cip_team_ideas').insert(data);
  if(!active())return;
  button.disabled=false;status.textContent=result.error?'Confira os campos e o acesso à operação.':'Contribuição registrada.';
  if(!result.error){form.elements.namedItem('title').value='';form.elements.namedItem('description').value='';void draw();}
 });
 await draw();
}
