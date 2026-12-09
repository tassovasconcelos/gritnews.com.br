import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {OperationApp} from './SettingsPanel';
import {operationPlatforms} from './supportNavigation';
import {withOperationDeadline} from './request';
import {createGritOwner,NewOwnerAccess,ownerAccessError,TemporaryOwnerAccess,type IssuedOwnerAccess} from './NewOwnerAccess';
import {inspectOnboardingLogo,ONBOARDING_LOGO_ACCEPT,storedOnboardingLogoUrl} from './onboardingLogo';

const labels={bar:'Mesas e comandas',production:'Produção e fichas técnicas',shop:'Loja / PDV',cash:'Caixa',customers:'Clientes',reports:'Relatórios'};
type Module=keyof typeof labels;
const presets:Record<string,Module[]>={bar:['bar','cash','customers','reports'],artisan:['production','shop','cash','customers','reports'],convenience:['shop','cash','customers','reports'],hybrid:Object.keys(labels) as Module[]};
const types={bar:'Bar e atendimento',artisan:'Produção artesanal',convenience:'Conveniência e loja',hybrid:'Produção artesanal + conveniência + mesas'};
const slugFor=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80).replace(/-$/,'');
const srpLogoValid=(s:string)=>/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[/?#][^\s]*)?$/.test(s);
const empty=(app:OperationApp)=>({app,name:'',slug:'',email:'',phone:'',address:'',taxId:'',logoUrl:'',primaryColor:'#f97316',profile:'bar',enabled:[...presets.bar]});
type Draft={id:string;name:string;slug:string;owner_email:string|null;configuration:{preferences:Pick<ReturnType<typeof empty>,'phone'|'address'|'taxId'|'logoUrl'>;primaryColor:string;profile:string;enabled:Module[]}};
type Receipt={app:OperationApp;id:string;customer_id?:string};
type SelectedLogo=Awaited<ReturnType<typeof inspectOnboardingLogo>>;
type CachedUpload={draftId:string;file:File;logoUrl:string;logoObjectPath:string};

async function setup<T>(client:any,a:string,s?:string,v?:unknown):Promise<T>{
 const response=await withOperationDeadline<{error?:{message:string;code?:string};data:T}>(client.rpc('grit_client_setup',{a,...(s?{s}:{}),...(v?{v}:{})}));
 if(response.error)throw new Error(/grit_draft_slug_exists|tenant_slug_exists|tenant_owner_name_exists/.test(response.error.message)?response.error.message:response.error.code==='23505'?'slug_in_use':response.error.message);
 if(!response.data)throw new Error('setup_unavailable');
 return response.data;
}

function friendly(err:unknown){
 const s=err instanceof Error?err.message:'';
 if(s.includes('owner_not_confirmed'))return 'O e-mail ainda não corresponde a uma conta confirmada. O rascunho foi salvo; confira a conta antes de criar a operação.';
 if(s.includes('grit_draft_slug_exists'))return 'Já há um rascunho com esse identificador. Retome o cadastro existente para manter seus dados.';
 if(s.includes('grit_identifier_reserved'))return 'O identificador está reservado por outro cadastro. Consulte a equipe de implantação ou informe outro identificador.';
 if(s.includes('tenant_slug_exists'))return 'Esse identificador pertence a uma operação já criada. Confira a carteira ou informe outro identificador.';
 if(s.includes('tenant_owner_name_exists'))return 'Já há uma operação com esse nome vinculada ao proprietário. Confira a carteira antes de criar outra.';
 if(s.includes('slug_in_use')||s.includes('customer_already_exists'))return 'Já existe um registro com esse identificador ou negócio. Confira a carteira antes de continuar.';
 if(s.includes('invalid_modules'))return 'Selecione pelo menos um módulo válido.';
 if(s.includes('invalid_business_details'))return 'Confira nome, identificador, contatos e os dados da marca.';
 return 'Não consegui concluir. Confira a sessão e tente novamente sem abrir outro cadastro.';
}

export function NewOperationClient({client,currentApp,onCreated,onClose}:{client:any;currentApp:OperationApp;onCreated:()=>void;onClose:()=>void}){
 const [form,setForm]=useState(()=>empty(currentApp)),[drafts,setDrafts]=useState<Draft[]>([]),[draftError,setDraftError]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState(''),[saved,setSaved]=useState(false),[confirm,setConfirm]=useState(false),[result,setResult]=useState<Receipt>();
 const [ownerForm,setOwnerForm]=useState(false),[ownerError,setOwnerError]=useState(''),[ownerAccess,setOwnerAccess]=useState<IssuedOwnerAccess|null>(null),[credentialClosed,setCredentialClosed]=useState(false);
 const [logo,setLogo]=useState<SelectedLogo|null>(null),[logoPreview,setLogoPreview]=useState(''),[logoChecking,setLogoChecking]=useState(false),[logoDecoded,setLogoDecoded]=useState(false);
 const [badLogo,setBadLogo]=useState(false),[logoError,setLogoError]=useState(''),[conflictSlug,setConflictSlug]=useState('');
 const id=useRef<string|null>(null),locking=useRef(false),selection=useRef(0),uploaded=useRef<CachedUpload|null>(null);
 const fileInput=useRef<HTMLInputElement|null>(null);
 const resume=drafts.find(d=>d.slug===conflictSlug);
 const load=()=>setup<Draft[]>(client,'list').then(rows=>{setDrafts(rows);setDraftError(false)}).catch(()=>setDraftError(true));
 useEffect(()=>{void load()},[client]);
 useEffect(()=>{
  if(!ownerAccess)return;
  const timer=setTimeout(clearOwnerAccess,Math.max(0,ownerAccess.displayUntil-Date.now()));
  const checkDeadline=()=>{if(Date.now()>=ownerAccess.displayUntil)clearOwnerAccess()};
  if(typeof document!=='undefined')document.addEventListener('visibilitychange',checkDeadline);
  if(typeof window!=='undefined')window.addEventListener('pagehide',clearOwnerAccess);
  return()=>{
   clearTimeout(timer);
   if(typeof document!=='undefined')document.removeEventListener('visibilitychange',checkDeadline);
   if(typeof window!=='undefined')window.removeEventListener('pagehide',clearOwnerAccess);
  };
 },[ownerAccess]);
 useEffect(()=>{
  if(!logo){setLogoPreview('');return}
  const preview=URL.createObjectURL(logo.file);
  setLogoPreview(preview);
  return()=>URL.revokeObjectURL(preview);
 },[logo]);

 function dirty(){setSaved(false);setConfirm(false);setStatus('');setOwnerForm(false);setOwnerError('')}
 function clearOwnerAccess(){setOwnerAccess(null);setCredentialClosed(true)}
 function change<K extends keyof typeof form>(k:K,value:(typeof form)[K]){
  setForm(f=>({...f,[k]:value}));dirty();
  if(k==='slug')setConflictSlug('');
 }
 function clearAttachment(){
  ++selection.current;uploaded.current=null;setLogo(null);setLogoPreview('');setLogoChecking(false);setLogoDecoded(false);setLogoError('');setBadLogo(false);
  if(fileInput.current)fileInput.current.value='';
 }
 function reset(app:OperationApp){
  id.current=null;clearAttachment();setOwnerForm(false);setOwnerError('');setOwnerAccess(null);setCredentialClosed(false);setForm(empty(app));setSaved(false);setConfirm(false);setResult(undefined);setStatus('');setError('');setConflictSlug('');
 }
 function open(d:Draft){
  reset('meu-espetinho');id.current=d.id;
  setForm({...empty('meu-espetinho'),...d.configuration.preferences,name:d.name,slug:d.slug,email:d.owner_email||'',primaryColor:d.configuration.primaryColor,profile:d.configuration.profile,enabled:d.configuration.enabled});
  setSaved(true);setStatus('Rascunho recuperado.');
 }
 function changeProfile(profile:string){
  setForm(f=>({...f,profile,enabled:[...presets[profile]]}));dirty();
 }
 async function chooseLogo(file?:File){
  if(!file)return;
  const current=++selection.current;
  setLogoChecking(true);setLogoError('');
  try{
   const next=await inspectOnboardingLogo(file);
   if(current!==selection.current)return;
   uploaded.current=null;setLogo(next);setLogoDecoded(false);setBadLogo(false);dirty();
  }catch(e){
   if(current!==selection.current)return;
   if(fileInput.current)fileInput.current.value='';
   setLogoError(e instanceof Error&&e.message==='logo_file_size'?'Escolha um arquivo com até 2 MB.':'Escolha uma imagem PNG, JPEG ou WebP válida.');
  }finally{if(current===selection.current)setLogoChecking(false)}
 }
 async function writeLogo(key:string,selected:SelectedLogo){
  if(uploaded.current?.draftId===key&&uploaded.current.file===selected.file)return uploaded.current;
  const bucket=client.storage.from('operation-logos');
  const path=`meu-espetinho/${key}/${crypto.randomUUID()}.${selected.extension}`;
  const response=await withOperationDeadline<{error?:unknown}>(bucket.upload(path,selected.file,{contentType:selected.type,upsert:false}),30000);
  if(response.error)throw new Error('logo_upload_failed');
  const logoUrl=storedOnboardingLogoUrl(bucket.getPublicUrl(path).data.publicUrl);
  if(!logoUrl)throw new Error('logo_upload_failed');
  uploaded.current={draftId:key,file:selected.file,logoUrl,logoObjectPath:path};return uploaded.current;
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(locking.current||logoChecking)return;
  if(form.app==='meu-espetinho'&&!form.enabled.length){setError('Escolha pelo menos um módulo válido.');return}
  if(form.app==='sr-padeiro'&&form.logoUrl&&!srpLogoValid(form.logoUrl)){setError('O endereço da logo precisa começar com https://.');return}
  if(logo&&(badLogo||!logoDecoded)){setLogoError(badLogo?'Não consegui abrir esta imagem. Troque ou remova o arquivo antes de salvar.':'Aguarde a prévia da imagem antes de salvar.');return}
  locking.current=true;setBusy(true);setError('');setConflictSlug('');
  let attachmentStage=false;
  try{
   const key=id.current??=crypto.randomUUID();
   if(form.app==='meu-espetinho'&&logo){
    // The scoped bucket accepts an upload only after the draft exists. If
    // upload succeeded but saving the reference failed, reuse the same asset.
    if(uploaded.current?.draftId!==key||uploaded.current.file!==logo.file)await setup<Receipt>(client,'save',key,form);
    attachmentStage=true;
    const {logoUrl,logoObjectPath}=await writeLogo(key,logo);
    await setup<Receipt>(client,'save',key,{...form,logoUrl,logoObjectPath});
    setForm(f=>({...f,logoUrl}));clearAttachment();
    setSaved(true);setStatus('Rascunho e logo salvos. O cliente ainda não recebeu acesso.');void load();return;
   }
   const output=await setup<Receipt>(client,form.app==='sr-padeiro'?'create_srp':'save',key,form);
   if(output.customer_id){setResult(output);onCreated()}else{setSaved(true);setStatus('Rascunho salvo. Não foi criado acesso para o cliente.');void load()}
  }catch(e){
   setSaved(false);setConfirm(false);
   if(e instanceof Error&&e.message.includes('grit_draft_slug_exists')){setConflictSlug(form.slug);void load()}
   setError(attachmentStage?'O rascunho foi salvo, mas a logo não foi vinculada. Tente salvar novamente ou remova o arquivo para continuar sem logo.':friendly(e));
  }finally{locking.current=false;setBusy(false)}
 }
 async function provision(){
  if(locking.current||!saved||!confirm||!id.current||!form.email.trim()||logo||logoChecking)return;
  locking.current=true;setBusy(true);setError('');
  try{
   const output=await setup<Receipt>(client,'provision',id.current,{confirmed_email:form.email});
   setResult(output);onCreated();void load();
  }catch(e){setError(friendly(e))}finally{locking.current=false;setBusy(false)}
 }
 async function createOwner(identity:{fullName:string;reason:string;verified:boolean}){
  if(locking.current||form.app!=='meu-espetinho'||!saved||!id.current||!form.email.trim()||logo||logoChecking)return;
  locking.current=true;setBusy(true);setOwnerError('');setError('');
  try{
   const access=await createGritOwner(client,id.current,form.email,identity);
   setOwnerAccess(access);setCredentialClosed(false);setOwnerForm(false);
   setResult({app:'meu-espetinho',id:id.current,customer_id:access.customerId});onCreated();void load();
  }catch(e){setOwnerError(ownerAccessError(e))}finally{locking.current=false;setBusy(false)}
 }
 const visibleLogo=logo?logoPreview:storedOnboardingLogoUrl(form.logoUrl);
 const processing=busy||logoChecking;
 return <section className="oh-onboarding" id="novo-cliente" aria-labelledby="oh-new-heading">
  <header><div><small>IMPLANTAÇÃO</small><h2 id="oh-new-heading">Novo cliente</h2><p>Configure o negócio antes de liberar o acesso. Este cadastro não gera cobrança nem dispara convite.</p></div><button type="button" onClick={()=>{clearOwnerAccess();onClose()}} disabled={processing}>Fechar cadastro</button></header>
  {!!drafts.length&&<label>Retomar rascunho<select value="" disabled={processing} onChange={e=>{const d=drafts.find(row=>row.id===e.target.value);if(d)open(d)}}>
   <option value="">Selecione um cadastro pendente</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.name} · {d.slug}</option>)}</select></label>}
  {draftError&&<p>Rascunhos indisponíveis no momento.</p>}
  {result?<div className="oh-success"><div role="status"><h3>{form.name} cadastrado</h3><p>{result.app==='sr-padeiro'?'O cliente está em homologação.':'Operação criada em implantação. A liberação comercial continua separada.'}</p></div>
   {ownerAccess&&<TemporaryOwnerAccess access={ownerAccess} onClear={clearOwnerAccess}/>}
   {credentialClosed&&<p role="status">A senha temporária não está mais visível. Se precisar de outra, use a gestão de acessos.</p>}
   <a href={`${operationPlatforms[result.app].origin}/admin?client=${encodeURIComponent(result.customer_id||'')}`}>Abrir ficha do cliente</a> · <button type="button" onClick={()=>reset(currentApp)}>Cadastrar outro</button>
  </div>:<>
  {form.app==='meu-espetinho'&&<nav aria-label="Etapas do cadastro"><ol className="oh-setup-steps"><li><a href="#oh-step-business">1. Negócio</a></li><li><a href="#oh-step-brand">2. Marca</a></li><li><a href="#oh-step-modules">3. Módulos e acesso</a></li></ol></nav>}
  <form onSubmit={submit} aria-busy={processing}>
   <fieldset id="oh-step-business" disabled={processing}><legend>1. Plataforma e identificação</legend><div className="oh-form-grid">
    <label>Aplicativo<select value={form.app} onChange={e=>reset(e.target.value as OperationApp)}>{Object.entries(operationPlatforms).map(([app,p])=><option key={app} value={app}>{p.name}</option>)}</select></label>
    <label>Nome do negócio<input required minLength={2} maxLength={120} value={form.name} onChange={e=>{const name=e.target.value;const slug=form.slug===slugFor(form.name)?slugFor(name):form.slug;setForm({...form,name,slug});setConflictSlug('');dirty()}} placeholder="Ex.: Espetinho do Bairro"/></label>
    <label>Identificador<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} value={form.slug} onChange={e=>change('slug',e.target.value)} /></label>
    <label>{form.app==='meu-espetinho'?'E-mail do proprietário (opcional no rascunho)':'E-mail de contato'}<input type="email" autoComplete="email" required={form.app==='sr-padeiro'} maxLength={254} value={form.email} onChange={e=>change('email',e.target.value)} /></label>
    <label>Telefone / WhatsApp<input type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={e=>change('phone',e.target.value)}/></label>
    <label>CPF/CNPJ no recibo<input maxLength={30} value={form.taxId} onChange={e=>change('taxId',e.target.value)}/></label>
    <label>Endereço<input autoComplete="street-address" maxLength={240} value={form.address} onChange={e=>change('address',e.target.value)}/></label>
   </div></fieldset>
   <fieldset id="oh-step-brand" disabled={processing}><legend>2. Identidade visual</legend>
    <div className="oh-form-grid">
     {form.app==='meu-espetinho'
      ?<div className="oh-logo-fields"><label htmlFor="oh-client-logo">Anexar logo do negócio</label><input id="oh-client-logo" ref={fileInput} type="file" accept={ONBOARDING_LOGO_ACCEPT} aria-describedby="oh-logo-help" onChange={e=>void chooseLogo(e.target.files?.[0])}/><small id="oh-logo-help">PNG, JPEG ou WebP, até 2 MB. A logo é uma imagem pública da marca; não anexe documentos ou dados pessoais.</small></div>
      :<label>Logo do negócio (link HTTPS)<input type="url" value={form.logoUrl} maxLength={1024} placeholder="https://…" onChange={e=>{setBadLogo(false);change('logoUrl',e.target.value)}}/></label>}
     <label>Cor principal<input type="color" value={form.primaryColor} onChange={e=>change('primaryColor',e.target.value)}/></label>
    </div>
    {visibleLogo&&!badLogo&&<img className="oh-brand-preview" src={visibleLogo} alt="Prévia da logo do negócio" referrerPolicy="no-referrer" onLoad={()=>{if(logo)setLogoDecoded(true)}} onError={()=>{setBadLogo(true);setLogoDecoded(false)}}/>}
    {badLogo&&<p role="status">Não consegui carregar a prévia dessa logo.</p>}
    {form.app==='meu-espetinho'&&(logo||form.logoUrl)&&<div className="oh-logo-actions">{logo&&<p className="oh-logo-filename">{logo.file.name}</p>}{logo&&form.logoUrl&&<button type="button" className="oh-secondary" onClick={clearAttachment}>Cancelar troca</button>}<button type="button" className="oh-secondary" onClick={()=>{clearAttachment();change('logoUrl','')}}>Remover logo</button></div>}
    {logoError&&<p role="alert" className="oh-error">{logoError}</p>}
   </fieldset>
   <fieldset id="oh-step-modules" disabled={processing}><legend>3. Módulos e acesso</legend>{form.app==='meu-espetinho'?<>
    <label>Modelo da operação<select value={form.profile} onChange={e=>changeProfile(e.target.value)}>{Object.entries(types).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
    <p>O modelo marca uma combinação inicial. Ajuste os módulos desta operação antes de salvar.</p>
    <div className="oh-module-grid">{(Object.keys(labels) as Module[]).map(m=><label key={m}><input type="checkbox" checked={form.enabled.includes(m)} onChange={e=>change('enabled',e.target.checked?[...form.enabled,m]:form.enabled.filter(x=>x!==m))}/>{labels[m]}</label>)}</div>
    <small>{form.enabled.length} módulos selecionados. Gerente, caixa e atendente continuam limitados às permissões de seus perfis.</small>
   </>:<p>O Sr. Padeiro começa em homologação com os módulos padrão e permissões configuráveis pela ficha do cliente.</p>}</fieldset>
   <div className="oh-setup-actions"><button type="submit" disabled={processing}>{processing?'Processando…':form.app==='sr-padeiro'?'Criar homologação':'Salvar rascunho'}</button>
   {form.app==='meu-espetinho'&&saved&&(form.email.trim()?<>
    <label><input type="checkbox" checked={confirm} disabled={processing} onChange={e=>setConfirm(e.target.checked)}/> Confirmo que {form.email} é a conta do proprietário.</label>
    <button type="button" disabled={processing||!confirm} onClick={()=>void provision()}>Criar operação em implantação</button>
    <button type="button" className="oh-secondary" disabled={processing} aria-expanded={ownerForm} aria-controls={ownerForm?'oh-new-owner-access':undefined} onClick={()=>{setOwnerForm(v=>!v);setOwnerError('')}}>Criar proprietário e gerar acesso</button>
   </>:<p>Informe e salve o e-mail do proprietário para criar a operação.</p>)}</div>
   {status&&<p role="status">{status}</p>}{error&&<p role="alert" className="oh-error">{error}</p>}
   {resume&&<div className="oh-setup-actions"><button type="button" disabled={processing} onClick={()=>open(resume)}>Retomar rascunho de {resume.name}</button></div>}
  </form>
  {ownerForm&&form.app==='meu-espetinho'&&saved&&form.email.trim()&&<NewOwnerAccess email={form.email} busy={processing} error={ownerError} onCreate={createOwner} onCancel={()=>{setOwnerForm(false);setOwnerError('')}}/>}
  </>}
 </section>;
}
