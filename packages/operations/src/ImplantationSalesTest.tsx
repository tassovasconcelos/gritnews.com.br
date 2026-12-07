import {useEffect,useState} from 'react';
import {withOperationDeadline} from './request';

type TestCounts={orders:number;payments:number;registers:number;movements:number};
type TestState={eligible:boolean;active?:boolean;blocked?:boolean;counts?:TestCounts;fingerprint?:string;cleared?:TestCounts};
export function ImplantationSalesTest({client,scope,name,onClose,onEnter}:{client:any;scope:string;name:string;onClose:()=>void;onEnter:()=>void}){
 const [state,setState]=useState<TestState>(),[busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState(''),[confirmation,setConfirmation]=useState('');
 async function call(a:string,v?:object){
  const r=await withOperationDeadline<{data:TestState;error?:{message:string}}>(client.rpc('grit_sales_test',{a,s:scope,...(v?{v}:{})}));
  if(r.error||!r.data)throw new Error(r.error?.message||'failed');
  return r.data;
 }
 async function action(a:'status'|'start'|'reset'){
  setError('');setBusy(true);setReady(false);
  try{const next=await call(a,a==='reset'?{confirm:confirmation,fingerprint:state?.fingerprint}:undefined);setState(next)}
  catch(e){const m=e instanceof Error?e.message:'';setError(m.includes('requires_clean')?'Já existem lançamentos neste cliente. A central não pode tratá-los como teste.':m.includes('review_again')?'Os lançamentos mudaram. Atualize a prévia e confirme novamente.':'Não foi possível concluir com segurança. Atualize a prévia e confira a implantação.')}
  finally{setBusy(false);setReady(true);setConfirmation('')}
 }
 useEffect(()=>{let active=true;call('status').then(r=>{if(active)setState(r)}).catch(()=>{if(active)setError('Não consegui consultar o modo de teste.')}).finally(()=>{if(active)setReady(true)});return()=>{active=false}},[client,scope]);
 return <section className="oh-onboarding" aria-labelledby="oh-test-heading">
  <header><div><small>IMPLANTAÇÃO • MEU ESPETINHO</small><h2 id="oh-test-heading">Testes de vendas e caixa</h2><p><strong>{name}</strong></p></div><button onClick={onClose} disabled={busy}>Fechar testes</button></header>
  {!ready&&!error&&<p role="status">{busy?'Processando…':'Conferindo implantação…'}</p>}
  {ready&&state?.eligible===false&&<p>A limpeza só vale para um novo cliente criado pela Central GRIT que ainda não entrou em operação real.</p>}
  {state?.cleared&&<div role="status" className="oh-success">Vendas e caixa de teste zerados. Catálogo, fichas, marca, equipe e estoque inicial preservados.</div>}
  {state?.eligible&&!state.active&&<><p>Prepare catálogo e estoque antes de iniciar. Durante o teste, use o acesso de suporte e simule pagamentos sem movimentar dinheiro. Não use emissão fiscal, fiado, estornos ou produtos de estoque rastreado nesta etapa.</p><button disabled={busy} onClick={()=>void action('start')}>Iniciar modo de teste</button></>}
  {state?.active&&<>
   <p><strong>Modo de teste ativo.</strong> Não use este ambiente para transações reais. A liberação comercial fica bloqueada até finalizar o teste.</p>
   <div className="oh-top-actions"><button disabled={busy} onClick={onEnter}>Abrir operação de teste</button><button disabled={busy} onClick={()=>void action('status')}>Atualizar prévia</button></div>
   {state.counts&&<ul><li>{state.counts.orders} vendas ou comandas</li><li>{state.counts.payments} pagamentos registrados</li><li>{state.counts.registers} caixas</li><li>{state.counts.movements} movimentações de caixa</li></ul>}
   <p>Feche as outras abas de teste antes de limpar. Os dados acima serão removidos e o estoque voltará ao saldo anterior ao teste. Isso não libera o cliente para produção.</p>
   {state.blocked?<p role="alert">Há registros fiscais, de fiado ou rastreabilidade. A limpeza automática não está disponível.</p>:<form onSubmit={e=>{e.preventDefault();if(confirmation==='ZERAR TESTES')void action('reset')}}><label>Digite ZERAR TESTES para confirmar<input value={confirmation} autoComplete="off" disabled={busy} onChange={e=>setConfirmation(e.target.value)}/></label><button type="submit" disabled={busy||confirmation!=='ZERAR TESTES'||!state.fingerprint}>Zerar vendas e caixa de teste</button></form>}
  </>}
  {error&&<p className="oh-error" role="alert">{error} <button disabled={busy} onClick={()=>void action('status')}>Atualizar</button></p>}
 </section>;
}
