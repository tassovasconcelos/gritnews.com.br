import {useEffect,useRef,useState,type FormEvent} from 'react';
import {operationPlatforms} from './supportNavigation';
import {withOperationDeadline} from './request';

type OwnerIdentity={fullName:string;reason:string;verified:boolean};
export type TemporaryAccessCredential={email:string;password:string;expiresAt:string;displayUntil:number};
export type IssuedOwnerAccess=TemporaryAccessCredential & {customerId:string};
const readable:Record<string,string>={
 account_exists_use_link:'Esse e-mail já tem conta. Use a opção de vincular a conta existente; nenhuma senha foi alterada.',
 draft_not_ready:'O rascunho não está pronto para criar o proprietário. Salve novamente com o e-mail correto.',
 account_busy:'Já existe uma alteração em andamento. Aguarde e confira a ficha antes de tentar de novo.',
 operation_failed:'Não foi possível confirmar a criação e a senha. Confira a ficha do cliente antes de repetir a solicitação.',
};

export function ownerAccessError(error:unknown){
 const code=error instanceof Error?error.message:'';
 return readable[code]||readable.operation_failed;
}

export async function createGritOwner(client:any,draftId:string,email:string,identity:OwnerIdentity):Promise<IssuedOwnerAccess>{
 const fullName=identity.fullName.trim(),reason=identity.reason.trim();
 if(!identity.verified||fullName.length<2||fullName.length>120||reason.length<5||reason.length>500)throw new Error('draft_not_ready');
 const {data,error}=await withOperationDeadline<any>(client.functions.invoke('ops-admin-accounts',{body:{
  action:'create_grit_owner',app:'meu-espetinho',scope_id:draftId,full_name:fullName,identity_verified:true,reason,email:email.trim().toLowerCase()
 }}),30000);
 let details=data;
 if(error?.context instanceof Response){try{details=await error.context.clone().json()}catch{/* Gateway error: no provider details shown. */}}
 if(error||details?.error||!data?.ok)throw new Error(typeof details?.error==='string'?details.error:'operation_failed');
 if(typeof data.customer_id!=='string'||!data.customer_id||typeof data.email!=='string'||!data.email||
  typeof data.temporary_password!=='string'||!data.temporary_password||typeof data.expires_at!=='string'||
  !Number.isFinite(Date.parse(data.expires_at))||Date.parse(data.expires_at)<=Date.now())throw new Error('operation_failed');
 return {customerId:data.customer_id,email:data.email,password:data.temporary_password,expiresAt:data.expires_at,displayUntil:Math.min(Date.now()+120000,Date.parse(data.expires_at))};
}

export function NewOwnerAccess({email,busy,error,onCancel,onCreate}:{email:string;busy:boolean;error:string;onCancel:()=>void;onCreate:(identity:OwnerIdentity)=>Promise<void>}){
 const [fullName,setName]=useState(''),[reason,setReason]=useState(''),[verified,setVerified]=useState(false);
 const input=useRef<HTMLInputElement|null>(null);
 useEffect(()=>{input.current?.focus()},[]);
 const valid=verified&&fullName.trim().length>=2&&reason.trim().length>=5;
 async function submit(e:FormEvent){e.preventDefault();if(!busy&&valid)await onCreate({fullName,reason,verified})}
 return <section className="oh-owner-access" id="oh-new-owner-access" aria-labelledby="oh-create-owner-title">
  <h3 id="oh-create-owner-title">Criar proprietário e gerar acesso</h3>
  <p>Será criada uma conta de proprietário para <strong className="oh-break-text">{email}</strong>. A operação fica em implantação, sem envio automático nem cobrança.</p>
  <form onSubmit={submit} aria-busy={busy}>
   <fieldset disabled={busy}>
    <label>Nome completo do proprietário<input required minLength={2} maxLength={120} ref={input} value={fullName} onChange={e=>setName(e.target.value)}/></label>
    <label>Motivo da criação do acesso<textarea required minLength={5} maxLength={500} rows={2} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <label className="oh-owner-confirm"><input type="checkbox" required checked={verified} onChange={e=>setVerified(e.target.checked)}/> Confirmei a identidade do proprietário e que este e-mail pertence a ele.</label>
   </fieldset>
   <div className="oh-setup-actions">
    <button type="submit" disabled={busy||!valid}>{busy?'Criando acesso…':'Confirmar criação e gerar senha temporária'}</button>
    <button type="button" className="oh-secondary" disabled={busy} onClick={onCancel}>Cancelar criação de conta</button>
   </div>
  </form>
  {error&&<p role="alert" className="oh-error">{error}</p>}
 </section>;
}

export function TemporaryOwnerAccess({access,onClear,title='Acesso do proprietário gerado'}:{access:TemporaryAccessCredential;onClear:()=>void;title?:string}){
 const [visible,setVisible]=useState(false),[message,setMessage]=useState('');
 const loginUrl=new URL('/app',operationPlatforms['meu-espetinho'].origin).href;
 const expires=new Date(access.expiresAt);
 const expired=access.displayUntil<=Date.now();
 async function copy(summary=false){
  if(access.displayUntil<=Date.now())return;
  const value=summary?[
   'Primeiro acesso ao Meu Espetinho',
   `Link: ${loginUrl}`,
   `E-mail: ${access.email}`,
   `Senha temporária: ${access.password}`,
   'Troque a senha no primeiro acesso.',
   'Use esta informação somente por um canal privado e seguro.'
  ].join('\n'):access.password;
  try{await navigator.clipboard.writeText(value);setMessage(summary?'Resumo copiado. Entregue diretamente à pessoa autorizada.':'Senha temporária copiada.');}
  catch{setMessage('Não consegui copiar. Revele a senha para copiar manualmente.')}
 }
 return <section className="oh-owner-access" aria-labelledby="oh-owner-credential-heading">
  <h3 id="oh-owner-credential-heading">{title}</h3>
  <p>A pessoa precisa trocar a senha no primeiro acesso. Esta é a única exibição da senha temporária e ela desaparece em até 2 minutos.</p>
  <dl className="oh-credential-list">
   <div><dt>Link de acesso</dt><dd><a href={loginUrl} target="_blank" rel="noreferrer">{loginUrl}</a></dd></div>
   <div><dt>E-mail da conta</dt><dd className="oh-break-text">{access.email}</dd></div>
   <div><dt>Senha temporária</dt><dd>{visible&&!expired?<code className="oh-break-text">{access.password}</code>:<span aria-label="Senha oculta">••••••••</span>}</dd></div>
   <div><dt>Validade da senha</dt><dd><time dateTime={access.expiresAt}>{expires.toLocaleString('pt-BR',{timeZoneName:'short'})}</time></dd></div>
  </dl>
  <p>O resumo contém a senha. Entregue-o diretamente à pessoa autorizada por um canal seguro. Nada foi enviado automaticamente.</p>
  <div className="oh-setup-actions">
   <button type="button" className="oh-secondary" disabled={expired} onClick={()=>{if(access.displayUntil>Date.now())setVisible(v=>!v)}}>{visible?'Ocultar senha':'Mostrar senha'}</button>
   <button type="button" className="oh-secondary" disabled={expired} onClick={()=>void copy()}>Copiar senha</button>
   <button type="button" className="oh-secondary" disabled={expired} onClick={()=>void copy(true)}>Copiar resumo de primeiro acesso</button>
   <button type="button" onClick={onClear}>Fechar e ocultar definitivamente</button>
  </div>
  <p role="status">{message}</p>
 </section>;
}
