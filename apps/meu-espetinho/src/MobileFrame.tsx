import './navigation-refinement.css';
import {useEffect,useState,type ReactNode} from 'react';
import {Download,LogOut,RefreshCw} from 'lucide-react';
import {mobileTime} from './mobileApi';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
export default function MobileFrame({title,businessName,mode,scopeId,client,loading,error,updatedAt,onRefresh,children,nav}:{title:string;businessName:string;mode:'waiter'|'manager';scopeId:string;client:any;loading:boolean;error:string;updatedAt:string;onRefresh:()=>void;children:ReactNode;nav:ReactNode}){
 const[install,setInstall]=useState<InstallEvent|null>(null),[hint,setHint]=useState('');
 useEffect(()=>{document.body.classList.add('me-mobile-active');const link=document.querySelector<HTMLLinkElement>('link[rel="manifest"]');const previous=link?.href;if(link)link.href=`/manifest-mobile.webmanifest?mode=${mode}&operation_scope=${encodeURIComponent(scopeId)}`;
  const receive=(e:Event)=>{e.preventDefault();setInstall(e as InstallEvent)};window.addEventListener('beforeinstallprompt',receive);
  return()=>{document.body.classList.remove('me-mobile-active');window.removeEventListener('beforeinstallprompt',receive);if(link&&previous)link.href=previous};
 },[mode,scopeId]);
 return <div className="me-mobile"><header className="me-mobile-header"><div><small>{businessName}</small><h1>{title}</h1></div><div><button aria-label="Atualizar dados" disabled={loading} onClick={onRefresh}><RefreshCw size={21} className={loading?'me-spin':''}/></button><button aria-label="Sair da conta" onClick={()=>void client.auth.signOut()}><LogOut size={21}/></button></div></header>
  <div className="me-mobile-sync"><span role="status" aria-live="polite">{loading?'Atualizando…':updatedAt?`Atualizado ${mobileTime(updatedAt)}`:'Conectando…'}</span><button onClick={async()=>{if(install){try{await install.prompt();await install.userChoice;setInstall(null)}catch{setHint('Use o menu do navegador para instalar.')}}else setHint('Android: menu do Chrome → Instalar aplicativo. iPhone: Safari → Compartilhar → Adicionar à Tela de Início.')}}><Download size={15}/>Instalar</button></div>
  {hint&&<div className="me-mobile-notice" role="status">{hint}<button onClick={()=>setHint('')}>Entendi</button></div>}
  {error&&<div className="me-mobile-error" role="alert">{error} {updatedAt&&'Os dados abaixo são da última atualização.'}<button onClick={onRefresh}>Tentar atualizar</button></div>}
  <main className="me-mobile-main" id="mobile-content">{children}</main><nav className="me-mobile-nav" aria-label={mode==='waiter'?'Menu do garçom':'Menu do gestor'}>{nav}</nav>
 </div>;
}
