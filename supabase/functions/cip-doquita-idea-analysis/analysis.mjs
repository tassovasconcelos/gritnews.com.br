export const MAX_BYTES=8*1024*1024;
export const formats={
 jpg:'image/jpeg',png:'image/png',webp:'image/webp',pdf:'application/pdf',
 docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',wav:'audio/wav',webm:'audio/webm',
};
const lists=['evidencias','pendencias','riscos','evolucoes','criterios'];
const texts=['resumo','beneficio','justificativa','proximo_passo'];
const stringArray={type:'array',items:{type:'string'}};
const string={type:'string'};
export const schema={
 type:'object',additionalProperties:false,
 properties:{
  ...Object.fromEntries(texts.map(k=>[k,string])),
  ...Object.fromEntries(lists.map(k=>[k,stringArray])),
  viabilidade:{type:'string',enum:['promissora','condicionada','nao_avaliada']},
  evidencias_suficientes:{type:'boolean'},anexos_compreendidos:{type:'boolean'},
 },
 required:[...texts,...lists,'viabilidade','evidencias_suficientes','anexos_compreendidos'],
};
const clean=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const cleanList=v=>Array.isArray(v)?v.map(e=>clean(e,300)).filter(Boolean).slice(0,6):[];
export function normalizeDraft(value,files=[],included=true){
 const out={
  ...Object.fromEntries(texts.map(k=>[k,clean(value?.[k],600)])),
  ...Object.fromEntries(lists.map(k=>[k,cleanList(value?.[k])])),
  viabilidade:'nao_avaliada',files:files.map(f=>({tipo:f.tipo,estado:f.estado})),
 };
 if(!out.resumo)throw new Error('empty_analysis');
 const unread=files.some(f=>f.estado!=='processado');
 const canAssess=value.evidencias_suficientes===true&&(!files.length||(included&&!unread&&value.anexos_compreendidos===true));
 if(canAssess&&['promissora','condicionada'].includes(value.viabilidade))out.viabilidade=value.viabilidade;
 if(unread||files.length&&value.anexos_compreendidos!==true){
  out.evidencias=[];
  out.pendencias.push('Conferir conteúdo dos anexos que não foram analisados ou compreendidos.');
  if(included&&files.length){
   out.resumo='A leitura dos anexos não foi confirmada integralmente. Consulte o relato original e os arquivos no CIP antes de concluir.';
   out.beneficio='';out.riscos=[];out.evolucoes=[];out.criterios=[];
   out.proximo_passo='Revisar as fontes no CIP ou registrar um parecer manual.';
  }
 }
 if(!canAssess){
  out.pendencias.push('Validar evidências e premissas antes de decidir a viabilidade.');
  out.justificativa='Viabilidade não avaliada: falta confirmar evidências suficientes.';
 }
 return {state:canAssess?'pronta':'precisa_revisao',result:out};
}
export function failureDraft(files,reason){
 return {state:'precisa_revisao',result:{
  resumo:'Rascunho automático não gerado.',viabilidade:'nao_avaliada',
  justificativa:'Não há avaliação de viabilidade sem leitura confirmada.',evidencias:[],
  pendencias:['Consulte a ideia e seus anexos no CIP. Se necessário, faça a análise manual.'],
  riscos:[],evolucoes:[],criterios:[],files,reason,
 }};
}
export function contentForSource(source,mode='text'){
 const title=clean(source.title,120), description=clean(source.description,2500);
 const category=clean(source.category,40);
 return {type:'input_text',text:JSON.stringify({titulo:title,descricao:description,categoria:category,modo_anexos:mode})};
}
export function responseDraft(body){
 const text=body?.output?.flatMap(x=>x.content??[]).filter(x=>x.type==='output_text').map(x=>x.text).join('');
 if(!text||body?.status!=='completed')throw new Error('unreadable_provider_response');
 return JSON.parse(text);
}
