import {mountMarketplaceSales} from './marketplace-sales-ui.mjs';
import {readinessFrame,mountReadiness} from './readiness.mjs';
import {initNavigation,resetNavigation,navigationChanged,homeFrame,solutionsFrame,preferencesFrame} from './navigation-ui.mjs';
import {stockActionsFrame,mountStockActions} from './stock-actions-ui.mjs';
import {shoppingPositionFrame,mountShoppingPosition} from './shopping-position.mjs';
import {stockReferenceFrame,mountStockReference} from './stock-reference.mjs';
import {pricingFrame,mountPricing} from './pricing-ui.mjs';
import {erpFrame,mountERP} from './erp-ui.mjs';
import {processFrame,mountProcesses} from './process-ui.mjs';
import {botFrame,mountBot} from './bot-ui.mjs';
import { createClient } from "./supabase-js-2.57.0.mjs";
import {adminFrame,mountAdmin} from "./admin-ui.mjs";
import {knowledgeContext} from "./academy-engine.mjs";
import {summarizeDoquita} from "./doquita-insights.mjs";
import {renderSquadPage,mountSquad} from "./agents-ui.mjs";
// CIP credentials stay in this tab. Never fall back to persistent localStorage.
const authMemory=new Map();
const authStorage={
 getItem(key){try{return globalThis.sessionStorage?.getItem(key)??authMemory.get(key)??null;}catch{return authMemory.get(key)??null;}},
 setItem(key,value){authMemory.set(key,value);try{globalThis.sessionStorage?.setItem(key,value);}catch{}},
 removeItem(key){authMemory.delete(key);try{globalThis.sessionStorage?.removeItem(key);}catch{}}
};
try{globalThis.localStorage?.removeItem('sb-pcrwtoddavpvkaxwtstc-auth-token');}catch{}
const supabase = createClient("https://pcrwtoddavpvkaxwtstc.supabase.co", "sb_publishable_m11Lb0v2t5Cp-BrooNWE6g_np421eYS", {
  auth:{storage:authStorage,storageKey:"cip-auth-session-v2",autoRefreshToken:true,persistSession:true,detectSessionInUrl:false}
});
const V="shopping_prohospital", B="distribuidora_prohospital";
const PRESENTATION_ROLES=['superadm','diretoria'];let presentationPromise=null;
function ensurePresentation(){
 if(!document.querySelector('link[data-cip-presentation-style]')){const css=document.createElement('link');css.rel='stylesheet';css.href='./presentation.css';css.dataset.cipPresentationStyle='';document.head.append(css);}
 if(!presentationPromise)presentationPromise=import('./presentation.mjs').catch(error=>{presentationPromise=null;throw error;});return presentationPromise;
}
let user=null,profile=null,companies=new Set();
let authEpoch=0,loginBusy=false,signoutBusy=false,checkingAccess=false;
const IDLE_MS=30*60*1000,MAX_SESSION_MS=8*60*60*1000;
let lastActivity=0,sessionStarted=0,lastAccessCheck=0;
const securityKey='cip-session-clock-v2';
function saveClock(){try{globalThis.sessionStorage?.setItem(securityKey,JSON.stringify({user:user?.id,lastActivity,sessionStarted}));}catch{}}
function startClock(){
 let saved;try{saved=JSON.parse(globalThis.sessionStorage?.getItem(securityKey)||'null');}catch{}
 const now=Date.now();
 if(saved?.user===user.id&&Number.isFinite(saved.lastActivity)&&Number.isFinite(saved.sessionStarted)){
  lastActivity=saved.lastActivity;sessionStarted=saved.sessionStarted;
 }else{lastActivity=now;sessionStarted=now;saveClock();}
 return now-lastActivity<IDLE_MS&&now-sessionStarted<MAX_SESSION_MS&&lastActivity<=now&&sessionStarted<=now;
}
function clearCredentialStorage(){
 if(typeof authStorage!=='undefined')authStorage.removeItem('cip-auth-session-v2');
 try{globalThis.sessionStorage?.removeItem(securityKey);}catch{}
}
let disposeSquad=()=>{};
window.cipRenderSquad=page=>renderSquadPage(page);
window.cipRenderAdmin=()=>adminFrame();
window.cipRenderProcesses=()=>processFrame();
window.cipRenderBot=()=>botFrame();
window.cipRenderERP=()=>erpFrame();
window.cipRenderStockActions=()=>stockActionsFrame();
window.cipRenderStock=compact=>stockActionsFrame()+(companies.has(V)?shoppingPositionFrame()+'<details class="section card"><summary>Referências históricas parciais · não somar à posição geral</summary>'+stockReferenceFrame({compact})+'</details>':'');
window.cipRenderPricing=()=>pricingFrame();
window.cipRenderMarket=()=>'<section data-market-loading><h1>Radar B2B2C · Faro</h1><p role="status">Carregando o radar…</p></section>';
window.cipRenderPresentation=()=>'<section data-presentation-loading><h1>Apresentação executiva</h1><p role="status">Carregando a apresentação…</p></section>';
window.cipRenderConsumption=()=>'<i data-ops-loading></i>';
window.cipRenderCommandCenter=()=>'<section data-command-loading role="status">Carregando ações...</section>';
window.cipRenderTower=()=>'<section data-tower-loading role="status"><h1>Torre de Comando CIP360</h1><p>Carregando os especialistas...</p></section>';
window.cipHomeFrame=()=>homeFrame();window.cipSolutionsFrame=()=>solutionsFrame();window.cipPreferencesFrame=()=>preferencesFrame();window.cipNavigationChanged=(...args)=>navigationChanged(...args);
const routes={ [V]:["varejo","estoque","precos"], [B]:["b2b","cotacoes","caderninho","radar-b2g","precos"] };
const $=id=>document.getElementById(id);
const escape=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=n=>Number(n||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const note=(s)=>{const el=$("loginMessage");if(el)el.textContent=s;};
function toLogin(){
 ++authEpoch;user=null;profile=null;companies=new Set();window.cipAuth=null;window.cipMarketPick=null;window.cipPricingPick=null;
 $("interface")?.classList.add("hide");$("login")?.classList.remove("hide");
 disposeSquad();disposeSquad=()=>{};
 if(typeof resetNavigation==='function')resetNavigation();window.closeMenu?.();
 $("content")?.replaceChildren();
 document.querySelectorAll?.(".whoami").forEach(el=>el.textContent='');
 const password=$("password");if(password){password.value='';password.type='password';}
}
async function closeSession(message){
 if(signoutBusy)return;signoutBusy=true;
 toLogin();note(message);
 try{const result=await supabase.auth.signOut({scope:'local'});if(result?.error)note(message+' A revogação no servidor não foi confirmada; feche esta aba em um dispositivo compartilhado.');}
 catch{note(message+' A revogação no servidor não foi confirmada; feche esta aba em um dispositivo compartilhado.');}
 finally{clearCredentialStorage();signoutBusy=false;}
}
async function enter(){
  if(!user)return toLogin();
  const actor=user.id,epoch=authEpoch;
  const p=await supabase.from("cip_profiles").select("role,active,pilot_modules").eq("user_id",user.id).maybeSingle();
  if(epoch!==authEpoch||user?.id!==actor)return;
  if(p.error||!p.data?.active){await closeSession("Seu acesso ao CIP não pôde ser autorizado. Solicite liberação ao administrador.");return;}
  profile=p.data;
  if(profile.role==="superadm"){companies=new Set([V,B]);}
  else {
    const m=await supabase.from("cip_memberships").select("company_id").eq("user_id",user.id).eq("active",true);
    if(epoch!==authEpoch||user?.id!==actor)return;
    if(m.error)throw m.error;
    companies=new Set((m.data||[]).map(x=>x.company_id));
  }
  if(!startClock()){await closeSession("Sessão encerrada por tempo de uso ou inatividade. Entre novamente.");return;}
  lastAccessCheck=Date.now();
  let allowedRoutes=[...(companies.has(V)?['marketplace-ml']:[]),...(companies.size?["acoes","ideias"]:[]),...(["superadm","diretoria"].includes(profile.role)?["consumo"]:[]),"torre","inicio","solucoes","preferencias","cronograma","doquita","quartel","escola","processos","mensageiro","concorrentes","radar-mercado",...(profile.role==="superadm"?["integracoes"]:[]),...(["superadm","diretoria"].includes(profile.role)?["procfit","apresentacao"]:[]),...[...companies].flatMap(x=>routes[x]||[])];
  if(profile.role!=='superadm'&&Array.isArray(profile.pilot_modules)){
   allowedRoutes=allowedRoutes.filter(route=>['inicio','solucoes','preferencias',...profile.pilot_modules].includes(route));
  }
  window.cipAuth={email:user.email,role:profile.role,allowedRoutes,companies:[...companies]};
  document.querySelector('[data-presentation-menu]')?.classList.toggle('hide',!PRESENTATION_ROLES.includes(profile.role));
  document.querySelectorAll("[data-route]").forEach(b=>b.classList.toggle("hide",!allowedRoutes.includes(b.dataset.route)));
  document.querySelectorAll(".whoami").forEach(el=>el.textContent=user.email+" · "+profile.role);
  const chip=document.getElementById('procfitConnectionChip');
  if(chip){chip.textContent='PROCFIT · PARCIAL';chip.title='Cadastro de produtos integrado; vendas e saldos comerciais automáticos pendentes.';}
  if(profile.role==='superadm'){
    const actor=user.id;
    supabase.from('cip_procfit_catalog_batches').select('captured_at').eq('active',true).maybeSingle().then(({data,error})=>{
      if(user?.id!==actor||!chip)return;
      if(!error&&data){chip.textContent='PROCFIT · CADASTRO';chip.title='Cadastro integrado · captura '+new Date(data.captured_at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' (Brasília). Vendas e saldos automáticos pendentes.';}
    }).catch(()=>{});
  }
  const start=initNavigation({userId:user.id,allowedRoutes});
  window.showPreview();
  window.navigate(start==='inicio'?'torre':start,{recordHistory:false});
  return true;
}
async function verify(){
  const epoch=authEpoch;
  try{
    const {data,error}=await supabase.auth.getUser();
    if(epoch!==authEpoch)return;
    if(error||!data?.user){toLogin();return;}
    user=data.user;await enter();
  }catch(e){if(epoch!==authEpoch)return;toLogin();note("Erro ao validar acesso. Verifique sua conexão.");}
}
window.cipLogin=async e=>{
 e.preventDefault();if(loginBusy||signoutBusy)return;loginBusy=true;const epoch=++authEpoch;const btn=document.querySelector("#loginForm button[type=submit]");if(btn)btn.disabled=true;
 note("Validando acesso...");
 try{
   const email=$("email")?.value?.trim().toLowerCase(),password=$("password")?.value;
   if(!email||!password)throw Error("Preencha e-mail e senha.");
   const {data,error}=await supabase.auth.signInWithPassword({email,password});
   $("password").value="";
   if(epoch!==authEpoch){await supabase.auth.signOut({scope:"local"});clearCredentialStorage();return;}
   if(error?.code==="invalid_credentials"){note("E-mail ou senha não conferem. Confira os dados ou recupere seu acesso.");return;}
   if(error?.status===429){note("Muitas tentativas. Aguarde antes de tentar novamente.");return;}
   if(error||!data?.user)throw Error("authentication_unavailable");
   try{globalThis.sessionStorage?.removeItem(securityKey);}catch{}
   user=data.user;if(await enter())note("");
 }catch(e){if(epoch===authEpoch)note(e.message==="Preencha e-mail e senha."?e.message:"Não foi possível concluir o acesso. Verifique sua conexão ou tente novamente mais tarde.");}
 finally{
  loginBusy=false;const field=$("password");if(field){field.value="";field.type="password";}
  if(btn)btn.disabled=false;
 }
};
let recoveryBusy=false;
window.cipResetPassword=async()=>{
 if(recoveryBusy)return;
 const email=$("email")?.value?.trim().toLowerCase();
 if(!email){note("Informe primeiro seu e-mail.");return;}
 const button=$("recoverAccess");recoveryBusy=true;
 if(button){button.disabled=true;button.textContent="Solicitando recuperação…";}
 let cooldown=false;
 try {
  const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:"https://cip.gritnews.com.br/recuperar.html"});
  if(error)throw error;
  cooldown=true;note("Solicitação de recuperação GRIT aceita. Confira o e-mail mais recente, inclusive Spam. Aguarde 60 segundos antes de pedir outro link.");
 }catch(e){
  if(e?.status===429||["over_email_send_rate_limit","over_request_rate_limit"].includes(e?.code)){
   cooldown=true;note("Aguarde 60 segundos: o servidor limitou os pedidos de recuperação em sequência. Confira o e-mail GRIT mais recente, inclusive Spam. Esse limite não bloqueia sua conta.");
  }else{note("Recuperação indisponível no momento. Tente novamente mais tarde; nenhum envio foi confirmado.");}
 }finally{
  const release=()=>{recoveryBusy=false;if(button){button.disabled=false;button.textContent="Recuperar acesso por e-mail →";}};
  if(cooldown){if(button)button.textContent="Novo pedido disponível em 60 segundos";setTimeout(release,60000);}else release();
 }
};
window.cipSignOut=()=>closeSession("Sessão encerrada neste dispositivo.");
async function checkAccess(){
 if(!user)return;
 if(Date.now()-lastActivity>=IDLE_MS||Date.now()-sessionStarted>=MAX_SESSION_MS){await closeSession("Sessão encerrada por tempo de uso ou inatividade. Entre novamente.");return;}
 if(checkingAccess||Date.now()-lastAccessCheck<5*60*1000)return;
 checkingAccess=true;const actor=user.id,epoch=authEpoch;lastAccessCheck=Date.now();
 try{
  const identity=await supabase.auth.getUser();
  const p=await supabase.from('cip_profiles').select('role,active,pilot_modules').eq('user_id',actor).maybeSingle();
  if(epoch!==authEpoch||user?.id!==actor)return;
  if(identity.error||identity.data?.user?.id!==actor||p.error||!p.data?.active||p.data.role!==profile?.role||JSON.stringify(p.data.pilot_modules)!==JSON.stringify(profile?.pilot_modules)){await closeSession("Não foi possível confirmar suas permissões. Entre novamente.");return;}
  if(profile.role!=='superadm'){
   const m=await supabase.from('cip_memberships').select('company_id').eq('user_id',actor).eq('active',true);
   if(epoch!==authEpoch||user?.id!==actor)return;
   const next=new Set((m.data||[]).map(x=>x.company_id));
   if(m.error||next.size!==companies.size||[...next].some(x=>!companies.has(x)))await closeSession("Suas permissões foram atualizadas. Entre novamente.");
  }
 }catch{if(epoch===authEpoch)await closeSession("Não foi possível validar a sessão. Verifique a conexão e entre novamente.");}
 finally{checkingAccess=false;}
}
function activity(event){
 if(!user||event.isTrusted!==true)return;
 const now=Date.now();
 if(now-lastActivity>=IDLE_MS||now-sessionStarted>=MAX_SESSION_MS){void checkAccess();return;}
 if(now-lastActivity>1000){lastActivity=now;saveClock();}
}
for(const name of ['pointerdown','keydown','scroll'])document.addEventListener?.(name,activity,{passive:true,capture:true});
document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState==='visible')void checkAccess();});
setInterval(()=>{void checkAccess();},30000);
async function reloadMilestones(){
  const timeline=$("cipTimeline");if(!timeline)return;
  const {data,error}=await supabase.from("cip_milestones").select("id,title,date_range,detail,status").order("id");
  if(!timeline.isConnected||timeline!==$("cipTimeline"))return;
  if(error){$("cipTimeline").textContent="Não foi possível carregar as etapas.";return;}
  $("cipTimeline").innerHTML=(data||[]).map((r,i)=>'<div class="milestone"><span class="pill neutral">'+escape(r.date_range)+'</span><h3>'+String(i+1).padStart(2,"0")+'. '+escape(r.title)+'</h3><p>'+escape(r.detail)+'</p><span class="mini">Status: '+escape(r.status)+'</span>'+(profile.role==="superadm"?'<div><select onchange="cipUpdateMilestone(\''+escape(r.id)+'\',this.value)"><option '+(r.status==="planejada"?"selected":"")+' value="planejada">Planejada</option><option '+(r.status==="em_andamento"?"selected":"")+' value="em_andamento">Em andamento</option><option '+(r.status==="bloqueada"?"selected":"")+' value="bloqueada">Bloqueada</option><option '+(r.status==="homologada"?"selected":"")+' value="homologada">Homologada</option></select></div>':"")+'</div>').join("");
}
window.cipUpdateMilestone=async(id,status)=>{
 if(profile?.role!=="superadm")return;
 const {error}=await supabase.from("cip_milestones").update({status,updated_at:new Date().toISOString()}).eq("id",Number(id));
 if(error)alert("Falha ao atualizar cronograma.");else reloadMilestones();
};
async function reloadQuoteRows(){
 const host=$("cipQuoteRows");if(!host)return;
 const {data,error}=await supabase.from("cip_quotes").select("id,customer,value,status,loss_reason,created_at").eq("company_id",B).order("created_at",{ascending:false}).limit(100);
 if(error){host.textContent="Não foi possível acessar as cotações.";return;}
 if(!data?.length){host.textContent="Nenhuma cotação manual cadastrada.";return;}
 const tr=data.map(x=>'<tr><td>'+escape(x.customer)+'</td><td>'+money(x.value)+'</td><td><select onchange="cipQuoteStatus(\''+escape(x.id)+'\',this.value)">'+["rascunho","enviada","negociacao","ganha","perdida"].map(k=>'<option value="'+k+'" '+(k===x.status?"selected":"")+'>'+k+'</option>').join("")+'</select></td><td>'+escape(x.loss_reason||"—")+'</td></tr>').join("");
 host.innerHTML='<div class="tablewrap"><table><thead><tr><th>Cliente</th><th>Valor manual</th><th>Situação</th><th>Motivo de perda</th></tr></thead><tbody>'+tr+'</tbody></table></div>';
}
window.cipQuoteStatus=async(id,status)=>{
 const patch={status};if(status!=="perdida")patch.loss_reason=null;
 if(status==="perdida"){
   const reason=prompt("Informe o motivo da perda (até 500 caracteres):");
   if(reason===null||!reason.trim()||reason.trim().length>500){reloadQuoteRows();return;}
   patch.loss_reason=reason.trim();
 }
 const {error}=await supabase.from("cip_quotes").update(patch).eq("id",id).eq("company_id",B);
 if(error)alert("Sem permissão para alterar esta cotação.");reloadQuoteRows();
};
async function reloadDemandRows(){
 const host=$("cipDemandRows");if(!host)return;
 const {data,error}=await supabase.from("cip_demands").select("id,product,customer,requested_quantity,reason,status").eq("company_id",B).order("created_at",{ascending:false}).limit(100);
 if(error){host.textContent="Não foi possível acessar as demandas.";return;}
 if(!data?.length){host.textContent="Nenhuma demanda manual cadastrada.";return;}
 const tr=data.map(x=>'<tr><td>'+escape(x.product)+'</td><td>'+escape(x.customer||"—")+'</td><td>'+escape(x.requested_quantity)+'</td><td>'+escape(x.reason)+'</td><td><select onchange="cipDemandStatus(\''+escape(x.id)+'\',this.value)">'+["registrado","em_busca","cotado","convertido","perdido"].map(k=>'<option value="'+k+'" '+(k===x.status?"selected":"")+'>'+k+'</option>').join("")+'</select></td></tr>').join("");
 host.innerHTML='<div class="tablewrap"><table><thead><tr><th>Produto procurado</th><th>Cliente</th><th>Qtd.</th><th>Motivo</th><th>Status</th></tr></thead><tbody>'+tr+'</tbody></table></div>';
}
window.cipDemandStatus=async(id,status)=>{
 const {error}=await supabase.from("cip_demands").update({status,updated_at:new Date().toISOString()}).eq("id",id).eq("company_id",B);
 if(error)alert("Sem permissão para alterar a demanda.");reloadDemandRows();
};
window.cipSaveQuote=async()=>{
 const customer=$("quoteCustomer")?.value.trim(),value=Number($("quoteValue")?.value);
 if(!customer||!Number.isFinite(value)||value<0){alert("Informe cliente e valor válido.");return;}
 const {error}=await supabase.from("cip_quotes").insert({company_id:B,created_by:user.id,customer,value,status:"rascunho"});
 if(error){alert("Cotação não salva: verifique suas permissões.");return;}
 $("quoteCustomer").value="";$("quoteValue").value="";reloadQuoteRows();
};
window.cipSaveDemand=async()=>{
 const product=$("demandProduct")?.value.trim(),customer=$("demandCustomer")?.value.trim(),q=Number($("demandQty")?.value);
 if(!product||!Number.isFinite(q)||q<=0){alert("Informe o produto e a quantidade.");return;}
 const {error}=await supabase.from("cip_demands").insert({company_id:B,created_by:user.id,product,customer,requested_quantity:q,reason:"nao_cadastrado"});
 if(error){alert("Demanda não salva: verifique suas permissões.");return;}
 $("demandProduct").value="";$("demandCustomer").value="";$("demandQty").value="1";reloadDemandRows();
};
window.cipSaveScenario=async()=>{
 const obj={company_id:V,user_id:user.id,stock_value:Number($("stock")?.value),revenue_monthly:Number($("sales")?.value),cmv_pct:Number($("cmv")?.value),target_days:Number($("days")?.value)};
 const m=$("scenarioMessage");
 const validMoney=n=>Number.isFinite(n)&&n>=0&&n<1e14;
 if(!["stock","sales","cmv","days"].every(id=>$(id)?.value?.trim())||!validMoney(obj.stock_value)||!validMoney(obj.revenue_monthly)||!Number.isFinite(obj.cmv_pct)||obj.cmv_pct<0||obj.cmv_pct>100||!Number.isInteger(obj.target_days)||obj.target_days<1||obj.target_days>365){
   if(m)m.textContent="Informe valores válidos: estoque e vendas entre 0 e 99 trilhões, CMV de 0 a 100% e cobertura de 1 a 365 dias.";return;
 }
 const {error}=await supabase.from("cip_scenarios").insert(obj);
 if(m)m.textContent=error?"Não foi possível registrar a simulação.":"Simulação registrada em seu histórico.";
 if(!error)reloadScenarios();
};
async function reloadScenarios(){
 const el=$("cipScenarioHistory");if(!el)return;
 const {data,error}=await supabase.from("cip_scenarios").select("name,stock_value,revenue_monthly,cmv_pct,target_days,created_at").eq("company_id",V).order("created_at",{ascending:false}).limit(5);
 if(error){el.textContent="Histórico indisponível.";return;}
 el.innerHTML=(data||[]).map(x=>'<p>'+escape(new Date(x.created_at).toLocaleDateString("pt-BR"))+' · '+escape(x.target_days)+' dias · Estoque '+money(x.stock_value)+'</p>').join("")||"Nenhuma simulação salva.";
}

async function reloadPriceReviews(){
 const host=$("cipPriceRows");if(!host)return;
 const {data,error}=await supabase.from("cip_price_reviews").select("id,sku,product,cost,current_price,expense_pct,target_margin_pct,reference_price,status").eq("company_id",V).order("created_at",{ascending:false}).limit(100);
 if(error){host.textContent="Falha ao consultar simulações de preços.";return;}
 if(!data?.length){host.textContent="Nenhuma revisão de preço cadastrada.";return;}
 const rows=data.map(x=>{
  const current=x.current_price>0?(1-x.cost/x.current_price-x.expense_pct/100)*100:null;
  const denominator=1-(Number(x.expense_pct)+Number(x.target_margin_pct))/100;
  const floor=denominator>0?x.cost/denominator:null;
  const warn=current!==null&&current<x.target_margin_pct?'<span class="pill">MARGEM EM RISCO</span>':'<span class="pill ok">EM FAIXA</span>';
  const opts=["em_analise","aprovado","rejeitado"].map(k=>'<option '+(x.status===k?'selected':'')+' value="'+k+'">'+k+'</option>').join('');
  return '<tr><td>'+escape(x.sku)+' · '+escape(x.product)+'</td><td>'+money(x.current_price)+'</td><td>'+(current===null?'—':current.toFixed(1)+'%')+'</td><td>'+(floor===null?'Inviável':money(floor))+'</td><td>'+(x.reference_price===null?'—':money(x.reference_price))+'</td><td>'+warn+'</td><td><select class="cip-price-status" data-rowid="'+escape(x.id)+'">'+opts+'</select></td></tr>';
 }).join("");
 host.innerHTML='<div class="tablewrap"><table><thead><tr><th>SKU / Produto</th><th>Preço atual</th><th>Margem simulada</th><th>Preço teórico alvo</th><th>Referência manual</th><th>Diagnóstico</th><th>Revisão</th></tr></thead><tbody>'+rows+'</tbody></table></div>';
 host.querySelectorAll(".cip-price-status").forEach(el=>el.addEventListener("change",()=>window.cipPriceReviewStatus(el.dataset.rowid,el.value)));
}
window.cipPriceReviewStatus=async(id,status)=>{
 const {error}=await supabase.from("cip_price_reviews").update({status,updated_at:new Date().toISOString()}).eq("id",id).eq("company_id",V);
 if(error)alert("Atualização não permitida.");reloadPriceReviews();
};
window.cipSavePriceReview=async()=>{
 const sku=$("priceSku")?.value.trim(),product=$("priceProduct")?.value.trim(),
  cost=Number($("priceCost")?.value),current_price=Number($("priceCurrent")?.value),
  expense_pct=Number($("priceExpense")?.value),target_margin_pct=Number($("priceTarget")?.value),
  referenceRaw=$("priceReference")?.value?.trim(),reference_price=referenceRaw?Number(referenceRaw):null;
 if(!sku||!product||!Number.isFinite(cost)||cost<0||!Number.isFinite(current_price)||current_price<=0||!Number.isFinite(expense_pct)||expense_pct<0||!Number.isFinite(target_margin_pct)||target_margin_pct<0||expense_pct+target_margin_pct>=100){
   alert("Informe SKU, produto, custos/preço e percentuais válidos. Despesas + margem devem ser inferiores a 100%.");return;
 }
 const {error}=await supabase.from("cip_price_reviews").insert({company_id:V,created_by:user.id,sku,product,cost,current_price,expense_pct,target_margin_pct,reference_price});
 if(error){alert("Revisão não registrada: confira suas permissões.");return;}
 for(const id of ["priceSku","priceProduct","priceCost","priceCurrent","priceReference"])$(id).value="";
 reloadPriceReviews();
};

async function doquitaSource(table,company,columns){
 const {data,error,count}=await supabase.from(table).select(columns,{count:"exact"})
   .eq("company_id",company).order("created_at",{ascending:false}).limit(150);
 return error?{error:true,rows:[],total:0}:{rows:data||[],total:Number(count??(data||[]).length)};
}
const doquitaSanitize=s=>escape(String(s??""));
async function loadDoquita(){
 const host=$("cipDoquitaBoard");if(!host||!user||!profile)return;
 const currentUser=user.id;
 host.textContent="Consultando os registros manuais permitidos…";
 try{
  const retail=companies.has(V),b2b=companies.has(B);
  const [prices,quotes,demands]=await Promise.all([
   retail?doquitaSource("cip_price_reviews",V,"status,cost,current_price,expense_pct,target_margin_pct"):Promise.resolve(null),
   b2b?doquitaSource("cip_quotes",B,"status,loss_reason"):Promise.resolve(null),
   b2b?doquitaSource("cip_demands",B,"status"):Promise.resolve(null)
  ]);
  if(!user||user.id!==currentUser||!$("cipDoquitaBoard"))return;
  const board=summarizeDoquita({companies:[...companies],prices,quotes,demands});
  if(!board.available){host.textContent=board.reason;return;}
  const metricCards=board.metrics.map(m=>'<div class="card metric"><span class="label">'+doquitaSanitize(m.label)+'</span><b>'+doquitaSanitize(m.value)+'</b><small>'+doquitaSanitize(m.detail)+'</small></div>').join("");
  const recommendations=board.signals.length?board.signals.map(x=>{
   const allowed=window.cipAuth?.allowedRoutes?.includes(x.route);
   return '<article class="card doquita-recommendation"><div class="row"><span class="pill '+(x.priority==="MEDIA"?"neutral":"")+'">'+doquitaSanitize(x.priority)+'</span><span class="mini">'+doquitaSanitize(x.source)+'</span></div><h3>'+doquitaSanitize(x.title)+'</h3><p>'+doquitaSanitize(x.detail)+'</p><div class="doquita-action"><strong>Próxima ação sugerida</strong><p>'+doquitaSanitize(x.action)+'</p></div>'+(allowed?'<button class="btn secondary" type="button" data-doquita-route="'+doquitaSanitize(x.route)+'">Revisar no módulo →</button>':"")+'</article>';
  }).join(""):'<div class="empty"><strong>Sem novos sinais nesta amostra</strong><span>Isso não confirma ausência de riscos. Confira o ERP e os fluxos operacionais.</span></div>';
  host.innerHTML='<div class="cards doquita-metrics">'+metricCards+'</div><div class="row section"><h3>Próximas melhores ações</h3><span class="pill neutral">REVISÃO HUMANA</span></div><div class="grid2 doquita-grid">'+recommendations+'</div><p class="foot">'+doquitaSanitize(board.dataScope)+' '+doquitaSanitize(board.limitations)+'</p>';
  loadAcademyGuidance(host,currentUser);
  host.querySelectorAll("[data-doquita-route]").forEach(button=>button.addEventListener("click",()=>{
    if(window.cipAuth?.allowedRoutes?.includes(button.dataset.doquitaRoute))window.navigate(button.dataset.doquitaRoute);
  }));
 }catch(e){if($("cipDoquitaBoard"))host.textContent="Não foi possível analisar os registros no momento. Nenhuma decisão foi executada.";}
}
async function loadAcademyGuidance(host,currentUser){
 const section=document.createElement('section');section.className='card section';host.append(section);
 section.textContent='Consultando orientações aprovadas na Escola…';
 try{
  const [m,s]=await Promise.all([
   supabase.from('cip_academy_materials').select('*').in('company_id',[...companies]).order('created_at',{ascending:false}).limit(200),
   supabase.from('cip_academy_skills').select('*').in('company_id',[...companies]).order('created_at',{ascending:false}).limit(200)
  ]);
  if(!user||user.id!==currentUser||!section.isConnected)return;
  if(m.error||s.error)throw Error('knowledge_unavailable');
  const contexts=[...companies].map(company=>knowledgeContext({materials:m.data??[],skills:s.data??[],company}));
  const guidance=contexts.flatMap(c=>c.skills.map(skill=>({...skill,company:c.company}))),pending=contexts.reduce((n,c)=>n+c.review_due+c.blocked_skills,0);
  section.innerHTML='<h3>Orientações aprovadas da Escola</h3><p class="mini">Consulta de até 200 versões recentes. Fontes vencidas, retiradas ou substituídas ficam fora. '+escape(pending)+' pendências de renovação neste recorte.</p>'+(guidance.length?guidance.slice(0,6).map(g=>'<details><summary>'+escape(g.title)+' · '+escape(g.company===V?'Shopping':'Distribuidora')+'</summary><p>'+escape(g.instructions)+'</p><p><strong>Limites:</strong> '+escape(g.limits)+'</p><p><strong>Fontes:</strong> '+g.sources.map(source=>escape(source.title)+' · revisar até '+escape(source.review_due)).join('; ')+'</p></details>').join(''):'<p>Nenhuma habilidade aprovada e atual disponível neste recorte.</p>')+'<p class="mini">Orientações para revisão do time; nenhuma ação é executada automaticamente.</p><label>Pesquisar nos arquivos aprovados<input data-knowledge-query type="search" maxlength="300" placeholder="Ex.: cobertura, margem, cotação"></label><button class="btn secondary" data-knowledge-search>Consultar conteúdo dos arquivos</button><div data-knowledge-results role="status"></div><button class="btn secondary" data-academy-open>Ir à Escola →</button>';
  section.querySelector('[data-knowledge-search]').addEventListener('click',async()=>{
   const button=section.querySelector('[data-knowledge-search]'),results=section.querySelector('[data-knowledge-results]');button.disabled=true;results.textContent='Buscando trechos aprovados…';
   try{const responses=await Promise.all([...companies].map(company=>supabase.rpc('cip_academy_search',{p_company:company,p_query:section.querySelector('[data-knowledge-query]').value,p_agent:null,p_limit:6})));if(responses.some(r=>r.error))throw Error('search_failed');if(!section.isConnected||!user||user.id!==currentUser)return;const rows=responses.flatMap(r=>r.data??[]);results.innerHTML=rows.map(r=>'<article class="card"><h4>'+escape(r.title)+'</h4><small>'+escape(r.locator)+' · versão '+escape(r.extraction_id.slice(0,8))+'</small><p>'+escape(r.content)+'</p></article>').join('')||'Nenhum trecho aprovado encontrado. Confira a revisão dos materiais na Escola.';}
   catch{if(section.isConnected)results.textContent='Consulta indisponível. Nenhum conteúdo foi inferido.';}finally{button.disabled=false;}
  });
  section.querySelector('[data-academy-open]').addEventListener('click',()=>{if(window.cipAuth?.allowedRoutes?.includes('escola'))window.navigate('escola');});
 }catch{if(section.isConnected)section.textContent='Conhecimento da Escola indisponível. Nenhuma orientação foi inferida.';}
}
window.cipRenderReadiness=()=>readinessFrame();
window.cipRefreshDoquita=()=>{if(window.cipAuth?.allowedRoutes?.includes("doquita"))loadDoquita();};

window.cipLoadPage=(page)=>{
 disposeSquad();disposeSquad=()=>{};
 if(page==='consumo'&&window.cipAuth?.allowedRoutes?.includes(page)){
  const host=document.getElementById('content'),pending=host?.querySelector('[data-ops-loading]'),actor=user?.id;
  if(!document.querySelector('link[data-cip-ops-style]')){const style=document.createElement('link');style.rel='stylesheet';style.href='./ops-consumption.css';style.dataset.cipOpsStyle='';document.head.append(style);}
  import('./ops-consumption-ui.mjs').then(mod=>{if(user?.id!==actor||!pending?.isConnected||!window.cipAuth?.allowedRoutes?.includes(page))return;host.innerHTML=mod.consumptionFrame();mod.mountConsumption({db:supabase,user,companies:[...companies],onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});}).catch(()=>{if(pending?.isConnected)pending.textContent='Centro de consumo indisponível. Refaça o acesso.';});
 }

 if(['inicio','varejo','b2b'].includes(page)&&window.cipAuth?.allowedRoutes?.includes('ideias')){
  const link=document.createElement('button');link.className='btn secondary';link.type='button';link.dataset.route='ideias';link.textContent='Central de Ideias e Reconhecimento';document.getElementById('content').prepend(link);
 }
 if(['inicio','varejo','radar-mercado'].includes(page)&&companies.has(V)){
  const link=document.createElement('button');link.className='btn secondary';link.type='button';link.dataset.route='marketplace-ml';link.textContent='Mercado Livre · Gestão de vendas';document.getElementById('content').prepend(link);
 }
 if(page==='marketplace-ml'&&companies.has(V))mountMarketplaceSales(document.getElementById('content'));
 if(page==='ideias'&&companies.size)void mountTeamIdeas(document.getElementById('content'),user.id,[...companies].filter(x=>[V,B].includes(x)));
 if(page==='acoes'&&window.cipAuth?.allowedRoutes?.includes(page)){
  const host=document.getElementById('content'),pending=host?.querySelector('[data-command-loading]'),actor=user?.id;
  if(!document.querySelector('link[data-cip-command-style]')){const style=document.createElement('link');style.rel='stylesheet';style.href='./command-center.css';style.dataset.cipCommandStyle='';document.head.append(style);}
  import('./command-center-ui.mjs').then(mod=>{if(user?.id!==actor||!pending?.isConnected||!window.cipAuth?.allowedRoutes?.includes(page))return;host.innerHTML=mod.commandCenterFrame();mod.mountCommandCenter({db:supabase,user,companies:[...companies],allowedRoutes:window.cipAuth.allowedRoutes,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});}).catch(()=>{if(pending?.isConnected)pending.textContent='Central indisponível. Verifique a conexão e tente novamente.';});
 }
 if(page==='torre'&&window.cipAuth?.allowedRoutes?.includes(page)){
  const host=document.getElementById('content'),pending=host?.querySelector('[data-tower-loading]'),actor=user?.id;
  if(!document.querySelector('link[data-cip-tower-style]')){const style=document.createElement('link');style.rel='stylesheet';style.href='./tower.css';style.dataset.cipTowerStyle='';document.head.append(style);}
  if(!document.querySelector('link[data-cip-live-style]')){const liveStyle=document.createElement('link');liveStyle.rel='stylesheet';liveStyle.href='./tower-live-office.css';liveStyle.dataset.cipLiveStyle='';document.head.append(liveStyle);}
  import('./tower-ui.mjs').then(mod=>{if(user?.id!==actor||!pending?.isConnected||!window.cipAuth?.allowedRoutes?.includes(page))return;host.innerHTML=mod.towerFrame();mod.mountTower({db:supabase,user,companies:[...companies],allowedRoutes:window.cipAuth.allowedRoutes,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});}).catch(()=>{if(pending?.isConnected)pending.textContent='Torre indisponível. Verifique a conexão e tente novamente.';});
 }
 if(!user)return;
 if(page==='concorrentes'&&window.cipAuth?.allowedRoutes?.includes(page)){
  const actor=user.id,host=document.getElementById('content'),pending=host.querySelector('[data-directory-page-loading]');
  import('./market-directory-ui.mjs').then(mod=>{if(user?.id!==actor||!pending?.isConnected)return;host.innerHTML='<section><h1>Concorrentes do Brasil</h1><label>Empresa <select data-directory-company></select></label><div data-directory-root></div></section>';const select=host.querySelector('[data-directory-company]');for(const c of companies){const option=document.createElement('option');option.value=c;option.textContent=c==='shopping_prohospital'?'Shopping Prohospital':'Distribuidora Prohospital';select.append(option);}mod.mountMarketDirectory(host.querySelector('[data-directory-root]'),{db:supabase,companyElement:select,onDispose:fn=>{const prev=disposeSquad;disposeSquad=()=>{prev();fn();};}});}).catch(()=>{if(user?.id===actor&&pending?.isConnected)pending.textContent='Diretório indisponível. Abra novamente para tentar.';});
 }
 if(page==='radar-mercado'&&window.cipAuth?.allowedRoutes?.includes(page)){
  const actor=user.id,host=document.getElementById('content'),pending=host.querySelector('[data-market-loading]'),pick=window.cipMarketPick;window.cipMarketPick=null;
  import('./market-radar-ui.mjs').then(mod=>{if(user?.id!==actor||!pending?.isConnected||pending!==host.querySelector('[data-market-loading]'))return;mod.mountMarketRadar(host,{db:supabase,companies:[...companies],pick,onDispose:fn=>{const prev=disposeSquad;disposeSquad=()=>{prev();fn();};}});}).catch(()=>{if(user?.id===actor&&pending?.isConnected&&pending===host.querySelector('[data-market-loading]'))host.textContent='Radar indisponível. Verifique a conexão e abra novamente.';});
 }
 if(page==='apresentacao'&&PRESENTATION_ROLES.includes(profile?.role)&&window.cipAuth?.allowedRoutes?.includes(page)){
  const actor=user.id;ensurePresentation().then(mod=>{const host=document.getElementById('content');if(user?.id!==actor||!PRESENTATION_ROLES.includes(profile?.role)||!window.cipAuth?.allowedRoutes?.includes(page)||!host.querySelector('[data-presentation-loading]'))return;host.innerHTML=mod.presentationFrame();const {mountPresentation,presentationReturn}=mod;
  mountPresentation({root:document.getElementById('content'),role:profile.role,allowedRoutes:window.cipAuth.allowedRoutes,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};},preview:route=>({precos:()=>pricingFrame(),estoque:()=>stockReferenceFrame({compact:false}),processos:()=>processFrame(),mensageiro:()=>botFrame(),procfit:()=>erpFrame(),quartel:()=>renderSquadPage('quartel'),escola:()=>renderSquadPage('escola'),'radar-b2g':()=>renderSquadPage('radar-b2g')})[route]?.()||'',onOpen:route=>{if(!window.cipAuth?.allowedRoutes?.includes(route))return;window.navigate(route);const remove=presentationReturn(document.getElementById('content'),()=>{if(window.cipAuth?.allowedRoutes?.includes('apresentacao'))window.navigate('apresentacao');});const previous=disposeSquad;disposeSquad=()=>{previous();remove();};}});
  window.cipNavigationChanged?.(page,{recordHistory:false});
  }).catch(()=>{const pending=document.querySelector('[data-presentation-loading]');if(pending)pending.innerHTML='<h1>Apresentação executiva</h1><p role="status">Não foi possível carregar. Verifique a conexão e abra novamente esta solução.</p>';});
 }
 if(["quartel","escola","radar-b2g"].includes(page)&&window.cipAuth?.allowedRoutes?.includes(page))mountSquad(page,{db:supabase,user,companies:[...companies],onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(page==="integracoes"&&profile?.role==="superadm")mountAdmin({db:supabase,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(page==='processos'&&window.cipAuth?.allowedRoutes?.includes(page))mountProcesses({db:supabase,user,companies:[...companies],onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(page==='mensageiro'&&window.cipAuth?.allowedRoutes?.includes(page))mountBot({db:supabase,companies:[...companies],onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(page==='procfit'&&['superadm','diretoria'].includes(profile?.role))mountERP({db:supabase,user,canManage:profile.role==='superadm',companies:[...companies],onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(['estoque','varejo','doquita'].includes(page)&&companies.has(V)&&window.cipAuth?.allowedRoutes?.includes(page))mountStockReference({db:supabase,root:document.getElementById('content'),companies:[...companies],isAlive:()=>!!user,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};},autoLoad:true,onOpen:()=>{if(window.cipAuth?.allowedRoutes?.includes('estoque'))window.navigate('estoque');}});
 if(['estoque','varejo','doquita'].includes(page)&&companies.has(V)&&window.cipAuth?.allowedRoutes?.includes(page))mountShoppingPosition({db:supabase,canReview:['diretoria','superadm'].includes(profile?.role),onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(['estoque','varejo','doquita','b2b'].includes(page)&&window.cipAuth?.allowedRoutes?.includes(page))mountStockActions({db:supabase,companies:page==='b2b'?[B]:[...companies],canReview:['diretoria','superadm'].includes(profile?.role),onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
 if(page==="doquita")loadDoquita();
 if(page==="cronograma"){reloadMilestones();if(profile?.role==='superadm')mountReadiness(document.getElementById('content'),{db:supabase,isAlive:()=>!!user&&window.cipAuth?.role==='superadm'&&document.getElementById('readinessTitle')!==null,onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});}
 if(page==="cotacoes")reloadQuoteRows();
 if(page==="caderninho")reloadDemandRows();
 if(page==="estoque")reloadScenarios();
 if(page==='precos'&&window.cipAuth?.allowedRoutes?.includes(page))mountPricing({db:supabase,companies:[...companies],canReview:['diretoria','superadm'].includes(profile?.role),onDispose:fn=>{const previous=disposeSquad;disposeSquad=()=>{previous();fn();};}});
};
window.addEventListener("cip:navigate",e=>window.cipLoadPage(e.detail.page));
supabase.auth.onAuthStateChange((_event,session)=>{if(!session && user)toLogin();});
await verify();


async function mountTeamIdeas(host,actor,scope){
 if(!document.querySelector('[data-cip-ideas-style]')){
  const style=document.createElement('link');style.rel='stylesheet';style.href='./ideas-dashboard.css';style.dataset.cipIdeasStyle='';document.head.append(style);
 }
 const canReview=['gestor','diretoria','superadm'].includes(profile?.role);
 const root=document.createElement('section');root.className='card ideas-dashboard';host.replaceChildren(root);
 root.innerHTML='<header class="ideas-header"><div><h1>Central de Ideias</h1><p>'+(canReview?'Acompanhe os protocolos, consulte as contribuições de cada autor e registre suas devolutivas.':'Envie sua ideia e acompanhe as respostas da equipe.')+'</p></div><a class="btn secondary" href="./ideias.html">Abrir app de ideias</a></header><details class="ideas-compose"'+(canReview?'':' open')+'><summary>Enviar uma ideia</summary><form><label>Operação <select name="company"></select></label><label>Tipo <select name="category"><option value="dica">Dica</option><option value="ideia">Ideia</option><option value="melhoria">Melhoria</option><option value="oportunidade">Oportunidade</option></select></label><label>Título <input name="title" required minlength="5" maxlength="120"></label><label>Proposta e efeito esperado <textarea name="description" required minlength="15" maxlength="2500"></textarea></label><button class="btn" type="submit">Enviar contribuição</button></form></details><fieldset class="ideas-filters"><legend>Filtrar contribuições</legend><label>Protocolo <input type="search" data-protocol placeholder="IdeiaProh-000-DDMMAAAA"></label><label>Empresa <select data-company></select></label><label>Mês <input type="month" data-month></label><label>Status <select data-stage></select></label><button type="button" class="btn secondary" data-ideas-clear>Limpar filtros</button></fieldset><div data-ideas-author-filter hidden></div><p role="status"></p><div data-ideas></div>';
 const form=root.querySelector('form'),status=root.querySelector('[role=status]'),list=root.querySelector('[data-ideas]');
 const company=form.elements.namedItem('company');
 for(const id of scope)company.add(new Option(id===V?'Varejo · Shopping Prohospital':'Atacado · Distribuidora Prohospital',id));
 const active=()=>root.isConnected&&user?.id===actor;
 const labels={recebida:'Recebida',em_analise:'Em análise',validada:'Validada',implantada:'Implantada'};
 const next={recebida:'em_analise',em_analise:'validada',validada:'implantada'};
 const filterCompany=root.querySelector('[data-company]'),month=root.querySelector('[data-month]'),stage=root.querySelector('[data-stage]');
 filterCompany.add(new Option('Todas as autorizadas',''));
 for(const option of company.options)filterCompany.add(new Option(option.text,option.value));
 stage.add(new Option('Todos os status',''));
 for(const [id,label] of Object.entries(labels))stage.add(new Option(label,id));
 const protocol=new URLSearchParams(location.search).get('ideia');
 const protocolFilter=root.querySelector('[data-protocol]');
 if(/^IdeiaProh-[0-9]{3}-[0-9]{8}$/.test(protocol||''))protocolFilter.value=protocol;
 let loading=0,page=0,authorFilter=null;
 const authorChip=root.querySelector('[data-ideas-author-filter]');
 const relevance={baixa:'Baixa',media:'Média',alta:'Alta'};
 const dateText=value=>new Date(value).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'});

 const el=(tag,value)=>Object.assign(document.createElement(tag),{textContent:value});
 async function draw(){
  const tick=++loading;
  const pageSize=25;
  let query=supabase.from('cip_team_ideas').select('*',{count:'exact'}).in('company',scope);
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
   query.order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*pageSize,(page+1)*pageSize-1),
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
  if(!rows.length)list.append(el('p','Nenhuma contribuição registrada nesta operação.'));
  for(const item of rows){
   const entry=el('article','');entry.className='card';
   const heading=el('div',''),badge=el('span',labels[item.stage]||'Etapa indisponível');
   heading.className='ideas-card-heading';badge.className='ideas-stage';badge.dataset.stage=item.stage;
   const identity=el('div',''),protocol=el('small',item.protocol||'Protocolo indisponível');
   protocol.className='ideas-protocol';identity.append(protocol,el('h3',item.title));
   heading.append(identity,badge);entry.append(heading);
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
     clear.addEventListener('click',()=>{authorFilter=null;authorChip.hidden=true;page=0;void draw();});
     authorChip.replaceChildren(el('strong','Autor: '+authorFilter.name),clear);
     authorChip.hidden=false;clear.focus();void draw();
    });
    author.append(byAuthor);
   }
   entry.append(author,description);
   const operation=Array.from(filterCompany.options).find(option=>option.value===item.company)?.text||item.company;
   const categoryName={dica:'Dica',ideia:'Ideia',melhoria:'Melhoria',oportunidade:'Oportunidade'}[item.category];
   entry.append(el('p',[categoryName,operation,dateText(item.created_at)].filter(Boolean).join(' · ')));
   entry.append(el('p','Relevância: '+(relevance[item.relevance]||'A avaliar')));
   const timeline=el('details',''), events=el('ol','');
   timeline.append(el('summary','Histórico e devolutivas'),events);entry.append(timeline);
   timeline.addEventListener('toggle',async()=>{
    if(!timeline.open)return;
    events.replaceChildren(el('li','Recebida · '+dateText(item.created_at)));
    const result=await supabase.from('cip_idea_events').select('kind,message,created_at').eq('idea_id',item.id).order('id');
    if(result.error){events.append(el('li','Histórico indisponível.'));return;}
    for(const ev of result.data)events.append(el('li',dateText(ev.created_at)+' · '+({etapa:'Etapa',resposta:'Resposta da gestão',agradecimento:'Agradecimento',relevancia:'Relevância'}[ev.kind])+' · '+(labels[ev.message]||relevance[ev.message]||ev.message)));
   });
   if(canReview){
    const triage=el('details',''),entries=el('ol','');
    triage.append(el('summary','Análise interna e encaminhamentos'),entries);
    entry.append(triage);
    const kinds={analise:'Análise',sugestao:'Sugestão',evolucao:'Evolução da ideia',parecer:'Parecer',triagem:'Triagem e encaminhamento'};
    const priorities={baixa:'Baixa',normal:'Normal',alta:'Alta',urgente:'Urgente'};
    triage.addEventListener('toggle',async()=>{
     if(!triage.open)return;
     entries.replaceChildren(el('li','Carregando histórico…'));
     const result=await supabase.from('cip_idea_triage_events').select('kind,note,priority,category,assignee,created_at').eq('idea_id',item.id).order('id');
     if(!triage.open||!active())return;
     entries.replaceChildren();
     if(result.error){entries.append(el('li','Histórico indisponível.'));return;}
     if(!result.data.length){entries.append(el('li','Sem registros internos.'));return;}
     for(const event of result.data){
      const metadata=[event.category,priorities[event.priority],event.assignee?'Encaminhada no CIP':null].filter(Boolean);
      const row=el('li','');
      row.append(el('strong',kinds[event.kind]+' · '+dateText(event.created_at)),el('p',event.note));
      if(metadata.length)row.append(el('small',metadata.join(' · ')));
      entries.append(row);
     }
    });
    if(profile?.role==='superadm'){
     const review=el('form','');
     review.innerHTML='<label>Tipo de registro <select name="kind"></select></label><label>Registro interno <textarea name="note" minlength="2" maxlength="4000" required></textarea></label><fieldset hidden><legend>Triagem</legend><label>Prioridade <select name="priority"></select></label><label>Categoria <input name="category" maxlength="100"></label><label>Diretor ou gestor responsável <select name="assignee"><option value="">Sem responsável por enquanto</option></select></label></fieldset><button type="submit" class="btn">Salvar no histórico</button><p role="status"></p>';
     const fields=review.elements;
     const kind=fields.namedItem('kind'),priority=fields.namedItem('priority'),assignee=fields.namedItem('assignee');
     const category=fields.namedItem('category'),fieldset=review.querySelector('fieldset');
     const feedback=review.querySelector('[role=status]');
     for(const [key,label] of Object.entries(kinds))kind.add(new Option(label,key));
     for(const [key,label] of Object.entries(priorities))priority.add(new Option(label,key,key==='normal',key==='normal'));
     kind.addEventListener('change',async()=>{
      const routing=kind.value==='triagem';
      fieldset.hidden=!routing;category.required=routing;
      if(!routing||assignee.options.length>1)return;
      const result=await supabase.rpc('cip_idea_triage_people',{p_id:item.id});
      if(result.error){feedback.textContent='Não foi possível consultar responsáveis.';return;}
      assignee.replaceChildren(new Option('Sem responsável por enquanto',''));
      for(const person of result.data)assignee.add(new Option(person.label,person.user_id));
     });
     review.addEventListener('submit',async event=>{
      event.preventDefault();
      const submit=review.querySelector('button');submit.disabled=true;
      const routing=kind.value==='triagem';
      try{
       const result=await supabase.rpc('cip_idea_triage_record',{p_id:item.id,p_kind:kind.value,
        p_note:fields.namedItem('note').value,p_priority:routing?priority.value:null,
        p_category:routing?category.value:null,p_assignee:routing?assignee.value||null:null});
       if(result.error)throw result.error;
       status.textContent='Registro interno salvo.';
       await draw();
      }catch{feedback.textContent='Não foi possível registrar. Confira os dados.';}
      finally{submit.disabled=false;}
     });
     triage.append(review);
    }
   }
   if(canReview&&item.author!==actor){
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
    response.append(el('summary','Enviar devolutiva ou registrar relevância'),reply,score,controls);
    entry.append(response);
   }
   if(item.impact)entry.append(el('p','Impacto registrado: '+item.impact));
   const attachment=el('button','Consultar anexo');attachment.type='button';attachment.className='btn secondary';entry.append(attachment);
   attachment.addEventListener('click',async()=>{
    attachment.disabled=true;
    try{
     const bucket=supabase.storage.from('cip-idea-files');
     const {data:files,error}=await bucket.list(item.id,{limit:5});
     if(!active())return;
     if(error||!files?.length){status.textContent=error?'Não foi possível consultar o anexo.':'Esta contribuição não tem anexo.';return;}
     for(const file of files){
      if(!/^(jpg|png|webp|pdf|docx|mp3|m4a|ogg|wav|webm)$/.test(file.name))continue;
      const result=await bucket.createSignedUrl(item.id+'/'+file.name,60,{download:'ideia-'+item.id+'.'+file.name});
      if(!active())return;
      if(!result.error){const link=el('a','Baixar '+file.name.toUpperCase());link.href=result.data.signedUrl;link.rel='noopener';entry.append(link);}
     }
    }finally{attachment.disabled=false;}
   });
   if(item.author!==actor&&next[item.stage]&&['gestor','diretoria','superadm'].includes(profile?.role)){
    const review=el('form',''),target=next[item.stage],impact=document.createElement('input'),button=el('button',({em_analise:'Iniciar análise',validada:'Aprovar ideia',implantada:'Registrar implantação'})[target]);
    if(target!=='em_analise'){impact.required=true;impact.minLength=10;impact.maxLength=500;impact.setAttribute('aria-label','Impacto ou evidência da decisão');impact.placeholder='Impacto ou evidência da decisão';review.append(impact);}
    button.className='btn';review.className='ideas-stage-form';review.append(button);entry.append(review);
    review.addEventListener('submit',async event=>{
     event.preventDefault();button.disabled=true;
     const result=await supabase.rpc('cip_idea_review',{p_id:item.id,p_stage:target,p_impact:impact.value});
     if(!active())return;
     button.disabled=false;status.textContent=result.error?'A revisão exige acesso de gestor da operação e uma etapa válida.':'Revisão registrada.';
     if(!result.error)void draw();
    });
   }
   list.append(entry);
  }
  const pagination=el('nav','');pagination.className='ideas-pages';pagination.setAttribute('aria-label','Páginas de contribuições');
  for(const [offset,label] of [[-1,'Página anterior'],[1,'Próxima página']]){
   const button=el('button',label);button.type='button';button.disabled=offset<0?page===0:(page+1)*pageSize>=(result.count||0);
   button.className='btn secondary';button.addEventListener('click',()=>{page+=offset;void draw();});pagination.append(button);
  }
  if((result.count??0)>pageSize)list.append(pagination);
 }
 root.querySelector('[data-ideas-clear]').addEventListener('click',()=>{
  for(const filter of [filterCompany,month,stage,protocolFilter])filter.value='';
  authorFilter=null;authorChip.hidden=true;page=0;void draw();
 });
 for(const filter of [filterCompany,month,stage,protocolFilter])filter.addEventListener('change',()=>{page=0;void draw();});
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
