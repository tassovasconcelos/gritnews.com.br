import {useEffect,useRef,useState,type FormEvent} from 'react';
import type {OperationApp} from './SettingsPanel';
import {operationPlatforms} from './supportNavigation';
import {withOperationDeadline} from './request';

const labels={bar:'Mesas e comandas',production:'Produção e fichas técnicas',shop:'Loja / PDV',cash:'Caixa',customers:'Clientes',reports:'Relatórios'};
type Module=keyof typeof labels;
const presets:Record<string,Module[]>={bar:['bar','cash','customers','reports'],artisan:['production','shop','cash','customers','reports'],convenience:['shop','cash','customers','reports'],hybrid:Object.keys(labels) as Module[]};
const types={bar:'Bar e atendimento',artisan:'Produção artesanal',convenience:'Conveniência e loja',hybrid:'Operação combinada'};
const slugFor=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,80).replace(/-$/,'');
const logoValid=(s:string)=>/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:[/?#][^\s]*)?$/.test(s);
const empty=(app:OperationApp)=>({app,name:'',slug:'',email:'',phone:'',address:'',taxId:'',logoUrl:'',primaryColor:'#f97316',profile:'bar',enabled:[...presets.bar]});
type Draft={id:string;name:string;slug:string;owner_email:string|null;configuration:{preferences:Pick<ReturnType<typeof empty>,'phone'|'address'|'taxId'|'logoUrl'>;primaryColor:string;profile:string;enabled:Module[]}};
type Receipt={app:OperationApp;id:string;customer_id?:string};
async function setup<T>(client:any,a:string,s?:string,v?:unknown):Promise<T>{
 const response=await withOperationDeadline<{error?:{message:string;code?:string};data:T}>(client.rpc('grit_client_setup',{a,...(s?{s}:{}),...(v?{v}:{})}));
 if(response.error)throw new Error(response.error.code==='23505'?'slug_in_use':response.error.message);
 if(!response.data)throw new Error('setup_unavailable');
 return response.data;
}

function friendly(err:unknown){
 const s=err instanceof Error?err.message:'';
 if(s.includes('owner_not_confirmed'))return 'O e-mail ainda não corresponde a uma conta confirmada. O rascunho foi salvo; confira a conta antes de criar a operação.';
 if(s.includes('slug_in_use')||s.includes('customer_already_exists'))return 'Já existe um registro com esse identificador ou negócio. Confira a carteira antes de continuar.';
 if(s.includes('invalid_modules'))return 'Selecione pelo menos um módulo válido.';
 if(s.includes('invalid_business_details'))return 'Confira nome, identificador, contatos e endereço da logo.';
 return 'Não consegui concluir. Confira a sessão e tente novamente sem abrir outro cadastro.';
}

export function NewOperationClient({client,currentApp,onCreated,onClose}:{client:any;currentApp:OperationApp;onCreated:()=>void;onClose:()=>void}){
 const [form,setForm]=useState(()=>empty(currentApp)),[drafts,setDrafts]=useState<Draft[]>([]),[draftError,setDraftError]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState(''),[saved,setSaved]=useState(false),[confirm,setConfirm]=useState(false),[result,setResult]=useState<Receipt>();
 const [badLogo,setBadLogo]=useState(false);const id=useRef<string|null>(null),locking=useRef(false);
 const load=()=>setup<Draft[]>(client,'list').then(setDrafts).catch(()=>setDraftError(true));
 useEffect(()=>{void load()},[client]);
 function change<K extends keyof typeof form>(k:K,value:(typeof form)[K]){
  setForm(f=>({...f,[k]:value}));setSaved(false);setConfirm(false);setStatus('');
 }
 function reset(app:OperationApp){
  id.current=null;setForm(empty(app));setSaved(false);setConfirm(false);setResult(undefined);setStatus('');setError('');setBadLogo(false);
 }
 function open(d:Draft){
  reset('meu-espetinho');id.current=d.id;
  setForm({...empty('meu-espetinho'),...d.configuration.preferences,name:d.name,slug:d.slug,email:d.owner_email||'',primaryColor:d.configuration.primaryColor,profile:d.configuration.profile,enabled:d.configuration.enabled});
  setSaved(true);setStatus('Rascunho recuperado.');
 }
 async function submit(e:FormEvent){
  e.preventDefault();if(locking.current)return;
  if(form.app==='meu-espetinho'&&!form.enabled.length){setError('Escolha pelo menos um módulo.');return}
  if(form.logoUrl&&!logoValid(form.logoUrl)){setError('O endereço da logo precisa começar com https://.');return}
  locking.current=true;setBusy(true);setError('');
  try{
   const key=id.current??=crypto.randomUUID();
   const output=await setup<Receipt>(client,form.app==='sr-padeiro'?'create_srp':'save',key,form);
   if(output.customer_id){setResult(output);onCreated()}else{setSaved(true);setStatus('Rascunho salvo. Não foi criado acesso para o cliente.');void load()}
  }catch(e){setError(friendly(e))}finally{locking.current=false;setBusy(false)}
 }
 async function provision(){
  if(locking.current||!saved||!confirm||!id.current||!form.email.trim())return;
  locking.current=true;setBusy(true);setError('');
  try{
   const output=await setup<Receipt>(client,'provision',id.current,{confirmed_email:form.email});
   setResult(output);onCreated();void load();
  }catch(e){setError(friendly(e))}finally{locking.current=false;setBusy(false)}
 }
 return <section className="oh-onboarding" id="novo-cliente" aria-labelledby="oh-new-heading">
  <header><div><small>IMPLANTAÇÃO</small><h2 id="oh-new-heading">Novo cliente</h2><p>Configure o negócio antes de liberar o acesso. Este cadastro não gera cobrança nem dispara convite.</p></div><button type="button" onClick={onClose} disabled={busy}>Fechar cadastro</button></header>
  {!!drafts.length&&<label>Retomar rascunho<select value="" disabled={busy} onChange={e=>{const d=drafts.find(row=>row.id===e.target.value);if(d)open(d)}}>
   <option value="">Selecione um cadastro pendente</option>{drafts.map(d=><option key={d.id} value={d.id}>{d.name} · {d.slug}</option>)}</select></label>}
  {draftError&&<p>Rascunhos indisponíveis no momento.</p>}
  {result?<div className="oh-success" role="status"><h3>{form.name} cadastrado</h3><p>{result.app==='sr-padeiro'?'O cliente está em homologação.':'Operação criada em implantação. A liberação comercial continua separada.'}</p>
   <a href={`${operationPlatforms[result.app].origin}/admin?client=${encodeURIComponent(result.customer_id||'')}`}>Abrir ficha do cliente</a> · <button type="button" onClick={()=>reset(currentApp)}>Cadastrar outro</button>
  </div>:<form onSubmit={submit}>
   <fieldset disabled={busy}><legend>1. Plataforma e identificação</legend><div className="oh-form-grid">
    <label>Aplicativo<select value={form.app} onChange={e=>reset(e.target.value as OperationApp)}>{Object.entries(operationPlatforms).map(([app,p])=><option key={app} value={app}>{p.name}</option>)}</select></label>
    <label>Nome do negócio<input required minLength={2} maxLength={120} value={form.name} onChange={e=>{const name=e.target.value;const slug=form.slug===slugFor(form.name)?slugFor(name):form.slug;setForm({...form,name,slug});setSaved(false);setConfirm(false);setStatus('')}} placeholder="Ex.: Espetinho do Bairro"/></label>
    <label>Identificador<input required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={80} value={form.slug} onChange={e=>change('slug',e.target.value)} /></label>
    <label>{form.app==='meu-espetinho'?'E-mail do proprietário':'E-mail de contato'}<input type="email" required={form.app==='sr-padeiro'} maxLength={254} value={form.email} onChange={e=>change('email',e.target.value)} /></label>
    <label>Telefone / WhatsApp<input type="tel" maxLength={40} value={form.phone} onChange={e=>change('phone',e.target.value)}/></label>
    <label>CPF/CNPJ no recibo<input maxLength={30} value={form.taxId} onChange={e=>change('taxId',e.target.value)}/></label>
    <label>Endereço<input maxLength={240} value={form.address} onChange={e=>change('address',e.target.value)}/></label>
   </div></fieldset>
   <fieldset disabled={busy}><legend>2. Identidade visual</legend><div className="oh-form-grid">
    <label>Logo do negócio (link HTTPS)<input type="url" value={form.logoUrl} maxLength={1024} placeholder="https://…" onChange={e=>{setBadLogo(false);change('logoUrl',e.target.value)}}/></label>
    <label>Cor principal<input type="color" value={form.primaryColor} onChange={e=>change('primaryColor',e.target.value)}/></label>
   </div>{logoValid(form.logoUrl)&&!badLogo?<img className="oh-brand-preview" src={form.logoUrl} alt="Prévia da logo" referrerPolicy="no-referrer" onError={()=>setBadLogo(true)}/>:badLogo?<p>Não consegui carregar a prévia dessa logo.</p>:null}</fieldset>
   <fieldset disabled={busy}><legend>3. Módulos e acesso</legend>{form.app==='meu-espetinho'?<>
    <label>Tipo de operação<select value={form.profile} onChange={e=>{const profile=e.target.value;setForm({...form,profile,enabled:[...presets[profile]]});setSaved(false);setConfirm(false);setStatus('')}}>{Object.entries(types).map(([k,l])=><option key={k} value={k}>{l}</option>)}</select></label>
    <div className="oh-module-grid">{(Object.keys(labels) as Module[]).map(m=><label key={m}><input type="checkbox" checked={form.enabled.includes(m)} onChange={e=>change('enabled',e.target.checked?[...form.enabled,m]:form.enabled.filter(x=>x!==m))}/>{labels[m]}</label>)}</div>
    <p>O proprietário configura os módulos ativos. Gerente, caixa e atendente continuam limitados pelas suas permissões.</p>
   </>:<p>O Sr. Padeiro começa em homologação com os módulos padrão e permissões configuráveis pela ficha do cliente.</p>}</fieldset>
   <div className="oh-setup-actions"><button type="submit" disabled={busy}>{busy?'Processando…':form.app==='sr-padeiro'?'Criar homologação':'Salvar rascunho'}</button>
   {form.app==='meu-espetinho'&&saved&&(form.email.trim()?<>
    <label><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> Confirmo que {form.email} é a conta do proprietário.</label>
    <button type="button" disabled={busy||!confirm} onClick={()=>void provision()}>Criar operação em implantação</button>
   </>:<p>Informe e salve o e-mail do proprietário para criar a operação.</p>)}</div>
   {status&&<p role="status">{status}</p>}{error&&<p role="alert" className="oh-error">{error}</p>}
  </form>}
 </section>;
}
