const labels={
 sem_solicitacao:'Sem análise solicitada',solicitada:'Solicitada',em_analise:'Em análise',
 pronta:'Pronta para revisão humana',precisa_revisao:'Precisa de revisão',revisada:'Registro interno revisado',
};
const viability={promissora:'Promissora, sujeita a validação',condicionada:'Condicionada às premissas',nao_avaliada:'Não avaliada'};
const evidenceSpaces={
 muse_somente_texto:'Muse: anexo não enviado; o piloto lê apenas texto',
 processado:'Enviado para leitura',nao_lido:'Não lido',nao_solicitado:'Leitura não solicitada',limite:'Não processado: limite de tamanho ou quantidade',
 indisponivel:'Não disponível para leitura',formato_invalido:'Formato não reconhecido',transcricao_limite:'Sem transcrição: limite do provedor',
 transcricao_indisponivel:'Sem transcrição: provedor indisponível',transcricao_vazia:'Sem transcrição legível',
 transcricao_parcial:'Transcrição parcial',analise_nao_confirmada:'Leitura não confirmada',
};
const limits={
 muse_text_unavailable:'O piloto Muse recebe somente texto comum autorizado. Anexos ou conteúdo restrito permanecem no CIP.',
 provider_credential:'O provedor recusou a credencial. A análise não foi concluída.',
 provider_missing_key:'A credencial do provedor precisa ser configurada.',
 provider_output:'O provedor não devolveu um rascunho válido.',
 restricted_text:'Conteúdo não elegível para processamento externo.',

 missing_evidence:'Não havia texto suficiente e o anexo não pôde ser usado.',
 provider_limit:'O processador atingiu um limite. A análise não foi concluída.',
 provider_unavailable:'O processador não concluiu a análise.',
 processor_unavailable:'Não foi possível concluir e validar o rascunho.',
 processing_timeout:'A solicitação venceu sem confirmação da análise.',
};
const sections=[
 ['resumo','Resumo'],['beneficio','Benefício esperado'],['justificativa','Por quê'],['evidencias','Evidências informadas'],
 ['pendencias','Lacunas e confirmações'],['riscos','Riscos'],['evolucoes','Como evoluir a proposta'],
 ['criterios','Como medir o piloto'],['proximo_passo','Próximo passo'],
];
export function draftSections(result){
 if(!result||typeof result!=='object')return [];
 const entries=sections.flatMap(([key,label])=>{
  const value=result[key];
  const items=(Array.isArray(value)?value:[value]).filter(x=>typeof x==='string'&&x.trim());
  return items.length?[{label,items}]:[];
 });
 if(result.viabilidade)entries.splice(2,0,{label:'Viabilidade preliminar',items:[viability[result.viabilidade]||viability.nao_avaliada]});
 if(Array.isArray(result.files)&&result.files.length)entries.push({label:'Leitura dos anexos',items:result.files.map(file=>String(file.tipo||'').toUpperCase()+': '+(evidenceSpaces[file.estado]||'Não confirmada'))});
 return entries;
}
export function noteForDraft(result){
 return draftSections(result).map(entry=>entry.label+': '+entry.items.join('; ')).join('\n\n').slice(0,3900);
}
function add(tag,text='',className=''){
 const n=document.createElement(tag);n.textContent=text;if(className)n.className=className;return n;
}
function label(message,control){
 const n=add('label');n.append(control,document.createTextNode(' '+message));return n;
}
function button(text,type='button'){
 const n=add('button',text,'btn');n.type=type;return n;
}
export function mountIdeaIntelligence({db,item,active=()=>true,onSaved=()=>{}}){
 const panel=add('details','','ideas-intelligence'),title=add('summary','Doquita · Triagem assistida');
 const status=add('p');status.setAttribute('role','status');
 const resultView=add('div','','ideas-intelligence-results');
 const request=add('form','','ideas-workflow-form'),consent=add('input'),withFiles=add('input');
 const requestBtn=button('Solicitar rascunho','submit'),refreshBtn=button('Atualizar análise');
 consent.type='checkbox';consent.required=true;withFiles.type='checkbox';
 request.append(
  add('p','A análise é interna e não aprova nem envia a ideia. Gere apenas se o material puder ser processado pelo provedor de IA da empresa. Não inclua dados de pacientes, senhas ou outros dados sensíveis.'),
  label('Autorizo processar título e descrição para esta análise.',consent),
  label('Incluir também anexos autorizados (PDF, DOCX, imagens ou áudio).',withFiles),
  requestBtn,refreshBtn,
 );
 panel.append(title,status,request,resultView);
 request.hidden=true;
 let stamp=0,pending=false;
 const alive=()=>panel.isConnected&&panel.open&&active();
 function render(data){
  resultView.replaceChildren();
  const result=data?.result;
  if(result?.provider==='muse')resultView.append(add('p','Motor: Muse Spark · análise somente do texto.'));
  const reason=limits[data?.reason||result?.reason];
  if(reason)resultView.append(add('p',reason));
  if(data?.stale)resultView.append(add('p','A ideia mudou depois desta análise. Solicite outra revisão para usar o conteúdo atual.'));
  if(data?.state==='precisa_revisao'&&!result)resultView.append(add('p','Nenhuma análise automática foi confirmada. Consulte os arquivos no CIP e use o registro manual de análise se preferir.'));
  for(const entry of draftSections(result)){
   const group=add('section','','ideas-intelligence-section');group.append(add('h4',entry.label));
   if(entry.items.length===1)group.append(add('p',entry.items[0]));
   else{const list=add('ul');for(const item of entry.items)list.append(add('li',item));group.append(list);}
   resultView.append(group);
  }
  if(!data?.can_review||data.stale||!data.id)return;
  const form=add('form','','ideas-workflow-form'),caption=add('label','Parecer revisado (somente equipe autorizada)'),
   note=add('textarea'),reviewed=add('input'),save=button('Registrar análise revisada','submit'),tip=add('p');
  note.value=noteForDraft(result);note.required=true;note.maxLength=3900;note.minLength=10;note.rows=6;
  reviewed.type='checkbox';reviewed.required=true;tip.setAttribute('role','status');
  caption.append(note);
  form.append(caption,label('Conferi as fontes disponíveis, corrigi o texto e explicitei o que falta validar.',reviewed),save,tip);
  resultView.append(form);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(save.disabled||!reviewed.checked)return;
   save.disabled=true;tip.textContent='Registrando…';
   try{
    const {error}=await db.rpc('cip_idea_ai_review',{p_id:item.id,p_request:data.id,p_note:note.value});
    if(error)throw error;
    if(!alive())return;
    onSaved('Análise revisada incluída no histórico interno. Nada foi enviado.');
    void load();
   }catch(error){
    if(alive())tip.textContent=error?.message==='idea_refresh_required'?'A ideia ou o rascunho mudou. Atualize a análise.':'Não foi possível registrar. Confira as permissões e revise o conteúdo.';
   }finally{save.disabled=false;}
  });
 }
 async function load(){
  const turn=++stamp;
  try{
   const {data,error}=await db.rpc('cip_idea_ai_latest',{p_id:item.id});
   if(!alive()||turn!==stamp)return;
   if(error||!data)throw error||new Error('unavailable');
   request.hidden=false;
   const processing=['solicitada','em_analise'].includes(data.state);
   requestBtn.disabled=pending||processing;
   status.textContent=labels[data.state]||'Estado indisponível';
   render(data);
  }catch{
   if(alive()&&turn===stamp){request.hidden=true;status.textContent='Análise assistida indisponível para este acesso. Use o registro manual no histórico da ideia.';}
  }
 }
 panel.addEventListener('toggle',()=>{
  if(panel.open){status.textContent='Consultando análise…';void load();}
  else stamp++;
 });
 refreshBtn.addEventListener('click',()=>void load());
 request.addEventListener('submit',async event=>{
  event.preventDefault();if(pending||requestBtn.disabled||!consent.checked)return;
  pending=true;requestBtn.disabled=true;status.textContent='Solicitada · em análise';
  const attachments=withFiles.checked;consent.checked=false;withFiles.checked=false;
  let errorMessage='';
  try{
   const {error}=await db.functions.invoke('cip-doquita-idea-analysis',{body:{ideaId:item.id,consent:true,includeAttachments:attachments}});
   if(error){
    let code='';
    try{code=(await error.context?.json())?.error||'';}catch{}
    errorMessage=code==='busy'?'Já existe análise em curso ou o limite recente foi atingido. Atualize a situação antes de solicitar outra.':
      code==='processor_disabled'?'Processador de IA desativado. Registre sua análise manual no histórico.':
      'Não houve confirmação da análise. Atualize a situação antes de tentar de novo; você também pode registrar um parecer manual.';
   }
  }catch{errorMessage='Não houve confirmação da análise. Atualize a situação antes de tentar de novo.';}
  finally{
   pending=false;if(alive()){await load();if(errorMessage)status.textContent=errorMessage;}
  }
 });
 return panel;
}

