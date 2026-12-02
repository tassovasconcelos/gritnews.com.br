import {useEffect,useState} from 'react';
type InstallEvent=Event&{prompt:()=>Promise<void>;userChoice:Promise<{outcome:string}>};
export default function MobileInstall(){
 const q=new URLSearchParams(location.search),mode=q.get('mode')==='manager'?'manager':'waiter',scope=q.get('operation_scope')||'';
 const valid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope);
 const[install,setInstall]=useState<InstallEvent|null>(null),[message,setMessage]=useState('');
 const name=mode==='waiter'?'App do garçom':'App do gestor';
 const access='/app?'+new URLSearchParams({mode,...(valid?{operation_scope:scope}:{})});
 useEffect(()=>{const link=document.querySelector<HTMLLinkElement>('link[rel="manifest"]'),before=link?.href;if(link&&valid)link.href='/manifest-mobile.webmanifest?'+new URLSearchParams({mode,operation_scope:scope});
  const ready=(e:Event)=>{e.preventDefault();setInstall(e as InstallEvent)};window.addEventListener('beforeinstallprompt',ready);
  return()=>{window.removeEventListener('beforeinstallprompt',ready);if(link&&before)link.href=before};
 },[mode,scope,valid]);
 return <main className="ops-panel ops-invite me-install"><img src="/app-icon-192.png" width={80} height={80} alt="Meu Espetinho"/><h1>Instalar {name.toLowerCase()}</h1><p>{mode==='waiter'?'Mesas, comandas, pedidos e prestação de contas, na tela inicial do celular.':'Vendas, mesas, estoque e conferência das contas dos garçons, onde você estiver.'}</p>
  <a className="ops-primary" href={access}>Entrar no {name.toLowerCase()}</a>
  <button className="ops-primary" disabled={!valid} onClick={async()=>{if(!install){setMessage('Abra o menu do navegador e escolha Instalar aplicativo ou Adicionar à Tela de Início.');return;}try{await install.prompt();const c=await install.userChoice;setMessage(c.outcome==='accepted'?'Instalação solicitada ao navegador.':'Você pode instalar quando quiser.');setInstall(null)}catch{setMessage('Use o menu do navegador para instalar.')}}}>Instalar {name.toLowerCase()}</button>
  {!valid&&<p>Abra o link de instalação disponível nas configurações da sua empresa para manter o acesso correto.</p>}
  <h2>Android</h2><p>No Chrome, abra o menu ⋮ e toque em Instalar aplicativo ou Adicionar à Tela de Início.</p><h2>iPhone</h2><p>No Safari, toque em Compartilhar → Adicionar à Tela de Início.</p><p>Entre com sua conta e senha. O perfil cadastrado define o acesso. Os lançamentos precisam de conexão.</p><p role="status">{message}</p>
 </main>;
}
