import {lazy,Suspense,useEffect,useState,type ReactNode} from 'react';
import {mobileExperience,type MobileContext} from './mobileApi';
import {useMobileData} from './useMobileData';
import './mobile-experiences.css';
const WaiterMobile=lazy(()=>import('./WaiterMobile'));
const ManagerMobile=lazy(()=>import('./ManagerMobile'));
export default function OperationExperience({client,tenantId,children}:{client:any;tenantId:string;children:ReactNode}){
 const context=useMobileData<MobileContext>(client,tenantId,'context');
 const[small,setSmall]=useState(()=>matchMedia('(max-width:900px)').matches);
 useEffect(()=>{if(context.data?.role==='attendant'){try{localStorage.removeItem(`meu-espetinho-v1:${tenantId}`)}catch{}}},[context.data?.role,tenantId]);
 useEffect(()=>{const q=matchMedia('(max-width:900px)');const change=()=>setSmall(q.matches);q.addEventListener('change',change);return()=>q.removeEventListener('change',change)},[]);
 if(context.error)return <main className="ops-panel"><h1>Não foi possível conferir seu perfil</h1><p role="alert">{context.error}</p><button onClick={()=>void context.refresh()}>Tentar novamente</button><button onClick={()=>void client.auth.signOut()}>Sair</button></main>;
 if(!context.data)return <main className="ops-panel" role="status">Carregando seu aplicativo…</main>;
 const view=mobileExperience(context.data.role,new URLSearchParams(location.search).get('mode'),small);
 if(view==='web')return <>{children}</>;
 return <Suspense fallback={<main className="ops-panel" role="status">Abrindo versão mobile…</main>}>{view==='waiter'?<WaiterMobile client={client} tenantId={tenantId} context={context.data}/>:<ManagerMobile client={client} tenantId={tenantId} context={context.data}/>}</Suspense>;
}
