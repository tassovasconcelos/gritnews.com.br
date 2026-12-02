import React from 'react';import {createRoot} from 'react-dom/client';import {TeamPanel} from '@gritnews/operations';
const invites:any[]=[];
const client={rpc:async(name:string,p:any)=>name==='ops_team'?{data:{members:[],invites:[...invites]}}:name==='ops_invite'?(invites.push({id:'local-only',email:p.email,role:p.member_role,expires_at:new Date(Date.now()+7*86400000).toISOString(),accepted:false,revoked:false}),{data:'local-only-not-a-real-invitation'}):{error:new Error('not_supported')}};
createRoot(document.getElementById('root')!).render(<div style={{maxWidth:850,margin:'30px auto',fontFamily:'Arial'}}><p>TESTE LOCAL • não cria contas nem envia mensagens</p><TeamPanel client={client} app="meu-espetinho" scopeId="local"/></div>);
