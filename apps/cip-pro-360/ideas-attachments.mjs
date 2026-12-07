const formats=Object.freeze({
 jpg:['Foto JPEG','image/jpeg','image'],png:['Imagem PNG','image/png','image'],webp:['Imagem WebP','image/webp','image'],
 pdf:['Documento PDF','application/pdf','pdf'],docx:['Documento Word','application/vnd.openxmlformats-officedocument.wordprocessingml.document','download'],
 mp3:['Áudio MP3','audio/mpeg','audio'],m4a:['Áudio M4A','audio/mp4','audio'],ogg:['Áudio OGG','audio/ogg','audio'],
 wav:['Áudio WAV','audio/wav','audio'],webm:['Áudio WebM','audio/webm','audio']
});
const maxBytes=10*1024*1024;
const validIdea=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
const node=(type,text)=>Object.assign(document.createElement(type),{textContent:text||''});
const latin=(b,a,z)=>String.fromCharCode(...b.slice(a,z));

export async function safeIdeaBlob(file,extension){
 if(!Object.hasOwn(formats,extension)||!file||!Number.isFinite(file.size)||!file.size||file.size>maxBytes)return null;
 const b=new Uint8Array(await file.slice(0,20).arrayBuffer());
 const prefix=latin(b,0,4);
 const checks={jpg:b[0]===255&&b[1]===216&&b[2]===255,png:b[0]===137&&latin(b,1,4)==='PNG',
  webp:prefix==='RIFF'&&latin(b,8,12)==='WEBP',pdf:latin(b,0,5)==='%PDF-',
  docx:prefix==='PK\x03\x04',mp3:latin(b,0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224),
  m4a:latin(b,4,8)==='ftyp',ogg:prefix==='OggS',wav:prefix==='RIFF'&&latin(b,8,12)==='WAVE',
  webm:b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163};
 return checks[extension]?file.slice(0,file.size,formats[extension][1]):null;
}
export function visibleIdeaFiles(files){
 return [...new Set((Array.isArray(files)?files:[]).map(row=>row?.name).filter(name=>typeof name==='string'&&Object.hasOwn(formats,name)))];
}

let closeCurrent=()=>{};
export const closeIdeaAttachment=()=>closeCurrent();
export function ideaAttachments({db,ideaId,active=()=>true}){
 const panel=node('details');panel.className='idea-files';
 panel.append(node('summary','Arquivos enviados'));
 const message=node('p');message.setAttribute('role','status');
 const items=node('div');items.className='idea-files-items';panel.append(message,items);
 if(!validIdea(ideaId)){message.textContent='Arquivos indisponíveis.';return panel;}
 let request=0,loaded=false;
 panel.addEventListener('toggle',async()=>{
  if(!panel.open||loaded)return;
  const ticket=++request;message.textContent='Consultando arquivos…';
  try{
   const bucket=db.storage.from('cip-idea-files');
   const {data,error}=await bucket.list(ideaId,{limit:10});
   if(ticket!==request||!panel.isConnected||!panel.open||!active())return;
   if(error)throw error;
   const files=visibleIdeaFiles(data);
   items.replaceChildren();
   for(const extension of files){
    const label=node('button',formats[extension][2]==='audio'?'Ouvir '+formats[extension][0]:formats[extension][0]);label.type='button';label.className='idea-file-action';
    label.addEventListener('click',()=>void viewFile({bucket,ideaId,extension,anchor:label,active}));
    items.append(label);
   }
   loaded=true;
   message.textContent=files.length?files.length===1?'1 arquivo disponível':files.length+' arquivos disponíveis':'Não há arquivos enviados nesta ideia.';
  }catch{if(panel.open&&panel.isConnected&&active())message.textContent='Não foi possível consultar. Feche e abra os arquivos para tentar novamente.';}
 });
 return panel;
}
async function viewFile({bucket,ideaId,extension,anchor,active}){
 if(!active()||!anchor.isConnected)return;
 closeIdeaAttachment();
 const dialog=node('dialog');dialog.className='idea-file-dialog';dialog.setAttribute('aria-label','Visualizar arquivo da ideia');
 const heading=node('header'),title=node('h2',formats[extension][0]),close=node('button','Fechar');close.type='button';
 const body=node('div');body.className='idea-file-content';
 const status=node('p','Carregando com acesso privado…');status.setAttribute('role','status');
 heading.append(title,close);body.append(status);dialog.append(heading,body);document.body.append(dialog);
 let url='',done=false;
 const controller=new AbortController();
 const observe=new MutationObserver(()=>{if(!anchor.isConnected||!active())cleanup();});
 function cleanup(){
  if(done)return;done=true;controller.abort();observe.disconnect();
  if(url)URL.revokeObjectURL(url);
  dialog.remove();if(anchor.isConnected&&active())anchor.focus({preventScroll:true});
  if(closeCurrent===cleanup)closeCurrent=()=>{};
 }
 closeCurrent=cleanup;close.addEventListener('click',cleanup);
 dialog.addEventListener('cancel',event=>{event.preventDefault();cleanup();});
 dialog.addEventListener('close',cleanup);observe.observe(document.body,{childList:true,subtree:true});
 dialog.showModal();
 try{
  const response=bucket.download(ideaId+'/'+extension);
  const result=await (typeof response?.abortSignal==='function'?response.abortSignal(controller.signal):response);
  if(done||!active()||!anchor.isConnected)return cleanup();
  if(result.error)throw result.error;
  const file=await safeIdeaBlob(result.data,extension);
  if(done||!active()||!anchor.isConnected)return cleanup();
  if(!file){status.textContent='O arquivo não corresponde ao formato esperado ou excede 10 MB.';return;}
  url=URL.createObjectURL(file);
  const [, ,mode]=formats[extension];
  const actions=node('div');actions.className='idea-file-actions';
  const save=node('a','Baixar arquivo');save.href=url;save.download='ideia-anexo.'+extension;actions.append(save);
  body.replaceChildren();
  if(mode==='image'){
   const image=node('img');image.src=url;image.alt='Imagem anexada à ideia';body.append(image);
  }else if(mode==='audio'){
   const audio=node('audio');audio.src=url;audio.controls=true;audio.preload='metadata';body.append(audio);
  }else if(mode==='pdf'){
   body.append(node('p','Abra o PDF no leitor do navegador ou salve uma cópia.'));
   const open=node('a','Abrir PDF');open.href=url;open.target='_blank';open.rel='noopener noreferrer';actions.prepend(open);
  }else body.append(node('p','O Word fica disponível para download, sem enviar o documento a um visualizador externo.'));
  body.append(actions);
 }catch{if(!done)status.textContent='Não foi possível abrir o arquivo. Confira sua sessão e tente novamente.';}
}
