export const IDEA_STAGES={recebida:'Recebida',em_analise:'Em análise',validada:'Aprovada',implantada:'Implantada'};
const kinds={recebimento:'Recebida',etapa:'Mudança de etapa',resposta:'Devolutiva da gestão',agradecimento:'Agradecimento',relevancia:'Relevância',edicao:'Dados da ideia revisados',analise:'Análise interna',sugestao:'Sugestão interna',evolucao:'Evolução da proposta',parecer:'Parecer',triagem:'Triagem e encaminhamento'};
const priorities={baixa:'Baixa',normal:'Normal',media:'Média',alta:'Alta',urgente:'Urgente'};
const categories={dica:'Dica',ideia:'Ideia',melhoria:'Melhoria',oportunidade:'Oportunidade'};
const fieldLabels={title:'Título',description:'Descrição',category:'Categoria'};
export function workflowNext(stage,role){
 if(!['gestor','diretoria','superadm'].includes(role))return null;
 if(stage==='recebida')return {stage:'em_analise',label:'Iniciar análise'};
 if(stage==='em_analise'&&role!=='gestor')return {stage:'validada',label:'Aprovar ideia',note:'Justificativa ou impacto esperado'};
 if(stage==='validada')return {stage:'implantada',label:'Registrar implantação',note:'Resultado ou evidência da implantação'};
 return null;
}
export const ideaCalendarDay=()=>new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeZone:'America/Sao_Paulo'}).format(new Date());
export const ideaCalendarLabel=value=>/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value.split('-').reverse().join('/'):'—';
const dateText=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
function create(tag,text='',className=''){
 const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;return node;
}
function field(label,control){
 const title=create('label',label);title.append(control);return title;
}
function select(options,selected){
 const control=create('select');for(const [key,label] of Object.entries(options))control.add(new Option(label,key));control.value=selected||Object.keys(options)[0];return control;
}
function button(label,type='submit'){
 const btn=create('button',label,'btn');btn.type=type;return btn;
}
function eventLine(event){
 const li=create('li','','ideas-timeline-event');
 if(event.internal)li.dataset.visibility='interna';
 const group=create('div','','ideas-timeline-meta');
 let label=kinds[event.kind]||'Atualização';
 if(event.kind==='etapa')label=IDEA_STAGES[event.message]||label;
 group.append(create('strong',label));
 const dt=new Date(event.created_at);
 if(Number.isFinite(dt.getTime())){const time=create('time',dateText.format(dt));time.dateTime=dt.toISOString();group.append(time);}
 if(event.person)group.append(create('small',event.person));
 if(event.internal)group.append(create('small','Só equipe autorizada'));
 li.append(group);
 if(event.kind!=='etapa'&&event.kind!=='recebimento'){
  li.append(create('p',event.kind==='relevancia'?(priorities[event.message]||event.message):event.message));
 }
 const metadata=[event.category,event.priority&&priorities[event.priority]].filter(Boolean).join(' · ');
 if(metadata)li.append(create('small',metadata));
 if(event.diff){
  const revisions=create('details');revisions.append(create('summary','Ver alterações'));
  for(const [key,label] of Object.entries(fieldLabels)){
   if(event.diff.before?.[key]===event.diff.after?.[key])continue;
   const before=event.diff.before?.[key],after=event.diff.after?.[key];
   const display=value=>key==='category'?(categories[value]||value||'—'):(value||'—');
   revisions.append(create('p',label+' antes: '+display(before)),create('p',label+' depois: '+display(after)));
  }
  li.append(revisions);
 }
 return li;
}
function errorText(error){
 const m=String(error?.message||'');
 if(m.includes('idea_refresh_required'))return 'A ideia mudou enquanto você trabalhava. Feche e reabra a linha do tempo antes de tentar novamente.';
 if(m.includes('idea_forbidden'))return 'Este cadastro ou etapa não permite a ação com seu perfil.';
 if(m.includes('idea_invalid_followup_date'))return 'Escolha uma data entre hoje e os próximos 365 dias.';
 if(m.includes('idea_invalid_assignee'))return 'O responsável não está mais disponível nesta operação.';
 return 'Não foi possível salvar. Confira o preenchimento e tente novamente.';
}
export function mountIdeaWorkflow({db,item,active=()=>true,onChange=()=>{},onSaved=()=>{},authorOnly=false}){
 const details=create('details','','ideas-workflow'),caption=create('summary','Linha do tempo e próximos passos');
 const commitment=create('div','','ideas-commitment');commitment.hidden=true;
 const list=create('ol','','ideas-timeline'),actions=create('div','','ideas-workflow-actions');
 const status=create('p');status.setAttribute('role','status');details.append(caption,status,commitment,list,actions);
 let revision=0;
 const connected=()=>active()&&details.isConnected&&details.open;
 function formShell(title){
  const panel=create('details'),summary=create('summary',title),form=create('form','','ideas-workflow-form');
  const feedback=create('p');feedback.setAttribute('role','status');panel.append(summary,form);return {panel,form,feedback};
 }
 function save(form,submit,feedback,fn){
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(submit.disabled)return;submit.disabled=true;feedback.textContent='Salvando…';
   try{
    const response=await fn();if(response.error)throw response.error;
    if(connected()){
     onSaved('Atualização registrada na linha do tempo.');
     await onChange();
     if(connected())void load();
    }
   }catch(error){if(connected())feedback.textContent=errorText(error);}
   finally{submit.disabled=false;}
  });
 }
 function showEdit(state){
  const {panel,form,feedback}=formShell('Editar dados da ideia');
  const title=create('input'),description=create('textarea'),category=select(categories,state.idea.category);
  title.required=true;title.minLength=5;title.maxLength=120;title.value=state.idea.title||'';
  description.required=true;description.minLength=15;description.maxLength=2500;description.rows=4;description.value=state.idea.description||'';
  const submit=button('Salvar alterações');
  form.append(field('Título',title),field('Descrição',description),field('Categoria',category),submit,feedback);
  save(form,submit,feedback,()=>db.rpc('cip_idea_edit',{p_id:item.id,p_revision:state.revision,p_title:title.value,p_description:description.value,p_category:category.value}));
  actions.append(panel);
 }
 function showProgress(state){
  const next=workflowNext(state.stage,state.role);
  if(!next){
   if(state.stage==='em_analise'&&state.role==='gestor')actions.append(create('p','Depois do parecer, a aprovação é feita pela Diretoria ou pelo Super Admin.'));
   return;
  }
  const {panel,form,feedback}=formShell(next.label), note=create('textarea'),submit=button(next.label);
  if(next.note){note.required=true;note.minLength=10;note.maxLength=500;note.rows=3;form.append(create('p','A justificativa é visível ao colaborador. Use o registro interno para observações reservadas.'),field(next.note,note));}
  form.append(submit,feedback);
  save(form,submit,feedback,()=>db.rpc('cip_idea_progress',{p_id:item.id,p_expected_stage:state.stage,p_stage:next.stage,p_impact:note.value}));
  actions.append(panel);
 }
 function showNotes(state){
  const {panel,form,feedback}=formShell('Registrar análise, parecer ou encaminhamento');
  const noteOptions={analise:'Análise',sugestao:'Sugestão',evolucao:'Evolução da proposta',parecer:'Parecer',...(state.canRoute?{triagem:'Triagem e encaminhamento'}:{})};
  const kind=select(noteOptions),note=create('textarea'),priority=select({baixa:'Baixa',normal:'Normal',alta:'Alta',urgente:'Urgente'},'normal');
  const routing=create('fieldset'),category=create('input'),assignee=select({'':'Ainda sem responsável'});
  const submit=button('Registrar no histórico');
  note.required=true;note.minLength=2;note.maxLength=4000;note.rows=3;
  category.maxLength=100;routing.hidden=true;
  routing.append(create('legend','Encaminhamento'),field('Prioridade',priority),field('Categoria da triagem',category),field('Responsável',assignee));
  form.append(create('p','Registro interno. O colaborador não vê este conteúdo.'),field('Tipo de atualização',kind),field('Registro',note),routing,submit,feedback);
  kind.addEventListener('change',async()=>{
   const isRouting=kind.value==='triagem';routing.hidden=!isRouting;category.required=isRouting;
   if(!isRouting||assignee.options.length>1)return;
   try{
    const response=await db.rpc('cip_idea_triage_people',{p_id:item.id});
    if(response.error)throw response.error;
    if(connected())for(const person of response.data||[])assignee.add(new Option(person.label,person.user_id));
   }catch{if(connected())feedback.textContent='Não foi possível carregar a lista de responsáveis.';}
  });
  save(form,submit,feedback,()=>{
   const isRouting=kind.value==='triagem';
   return db.rpc('cip_idea_triage_record',{p_id:item.id,p_kind:kind.value,p_note:note.value,p_priority:isRouting?priority.value:null,p_category:isRouting?category.value:null,p_assignee:isRouting?assignee.value||null:null});
  });
  actions.append(panel);
 }
 function showPilot(){
  const {panel,form,feedback}=formShell('Montar um piloto e medir o resultado');
  const prompts=[
   ['Mudança a testar', 'O que vai mudar, em qual unidade e quem acompanha?'],
   ['Como medir', 'Ex.: minutos por atendimento, rupturas, devoluções ou retrabalho. Compare antes e depois.'],
   ['Próxima revisão', 'Quando a equipe retorna para decidir se ajusta, replica ou encerra o teste?'],
  ];
  const inputs=prompts.map(([name,hint])=>{
   const control=create('textarea');control.required=true;control.minLength=3;control.maxLength=500;control.rows=2;control.placeholder=hint;
   return [name,control];
  });
  const submit=button('Registrar plano de piloto');
  form.append(create('p','Faça um teste pequeno, veja o resultado e só então decida se vale expandir. Este plano é um registro interno, não é uma aprovação.'),...inputs.map(([name,control])=>field(name,control)),submit,feedback);
  save(form,submit,feedback,()=>db.rpc('cip_idea_triage_record',{p_id:item.id,p_kind:'evolucao',p_note:'Plano de piloto\n'+inputs.map(([name,control])=>name+': '+control.value.trim()).join('\n'),p_priority:null,p_category:null,p_assignee:null}));
  actions.append(panel);
 }
 function showFollowup(current){
  if(!current)return;
  if(current.due_on){
   commitment.hidden=false;commitment.dataset.state=current.closed?'concluido':current.overdue?'atrasado':'previsto';
   const prefix=current.closed?'Retorno concluído':current.overdue?'Retorno atrasado':'Retorno previsto';
   commitment.append(create('strong',prefix+(current.closed?'':' · '+ideaCalendarLabel(current.due_on))),create('p',current.next_step||''));
   if(current.can_manage&&!authorOnly)commitment.append(create('small','Responsável: '+(current.responsible_label||'Cadastro indisponível; atribua outro responsável')));
  }
  if(authorOnly||!current.can_manage)return;
  const {panel,form,feedback}=formShell(current.due_on&&!current.closed?'Alterar compromisso de retorno':'Definir próximo passo e prazo');
  const person=create('select'),due=create('input'),step=create('textarea'),submit=button('Registrar compromisso');
  person.required=true;person.add(new Option('Selecione o responsável',''));due.type='date';due.required=true;due.min=ideaCalendarDay();
  if(!current.closed&&current.due_on>=due.min)due.value=current.due_on;
  step.required=true;step.minLength=10;step.maxLength=500;step.rows=2;step.value=current.closed?'':current.next_step||'';
  form.append(create('p','O autor verá o próximo passo e o prazo no próprio protocolo. O nome do responsável aparece apenas para a gestão.'),field('Responsável pelo retorno',person),field('Data de retorno',due),field('Próximo passo para o autor',step),submit,feedback);
  panel.addEventListener('toggle',async()=>{
   if(!panel.open||person.options.length>1)return;
   try{
    const {data,error}=await db.rpc('cip_idea_followup_people',{p_id:item.id});
    if(error)throw error;
    if(!connected())return;
    person.replaceChildren(new Option('Selecione o responsável',''));
    for(const entry of data||[])person.add(new Option(entry.label,entry.user_id));
    person.value=person.querySelector('option[value="'+CSS.escape(current.responsible||'')+'"]')?current.responsible||'':'';
    if(person.options.length===1)feedback.textContent='Não há responsáveis ativos disponíveis.';
   }catch{if(connected())feedback.textContent='Não foi possível carregar os responsáveis. Reabra este formulário.';}
  });
  save(form,submit,feedback,()=>db.rpc('cip_idea_followup_save',{p_id:item.id,p_version:current.version,p_responsible:person.value,p_due:due.value,p_step:step.value,p_close:false}));
  actions.append(panel);
  if(current.due_on&&!current.closed){
   const done=formShell('Dar retorno e concluir compromisso');
   const note=create('textarea'),send=button('Registrar devolutiva','submit');
   note.required=true;note.minLength=10;note.maxLength=500;note.rows=3;
   done.form.append(field('Devolutiva visível ao autor',note),send,done.feedback);
   save(done.form,send,done.feedback,()=>db.rpc('cip_idea_followup_save',{p_id:item.id,p_version:current.version,p_responsible:null,p_due:null,p_step:note.value,p_close:true}));
   actions.append(done.panel);
  }
 }
 async function load(){
  const stamp=++revision;status.textContent='Carregando linha do tempo…';actions.replaceChildren();commitment.replaceChildren();commitment.hidden=true;
  try{
   const [{data,error},commit]=await Promise.all([db.rpc('cip_idea_workflow',{p_id:item.id}),Promise.resolve(db.rpc('cip_idea_followup',{p_id:item.id})).catch(()=>null)]);
   if(!connected()||stamp!==revision)return;
   if(error||!data)throw error||new Error('unavailable');
   list.replaceChildren(...(data.events||[]).map(eventLine));
   status.textContent='';
   if(!commit?.error)showFollowup(commit?.data);
   if(data.canEdit&&data.idea)showEdit(data);
   if(data.canReview&&!authorOnly){showProgress(data);showNotes(data);showPilot();}
  }catch{
   if(connected()&&stamp===revision){list.replaceChildren();status.textContent='Não foi possível carregar. Feche e abra novamente para tentar.';}
  }
 }
 details.addEventListener('toggle',()=>{if(details.open)void load();else revision++;});
 return details;
}

