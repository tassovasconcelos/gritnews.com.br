export function mobileManifest(mode,scope){
 if(!['waiter','manager'].includes(mode)||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope||''))throw new Error('invalid_manifest');
 const start='/app?'+new URLSearchParams({mode,operation_scope:scope});
 return {id:start,name:mode==='waiter'?'Meu Espetinho · Garçom':'Meu Espetinho · Gestor',short_name:mode==='waiter'?'Garçom':'Gestor',description:mode==='waiter'?'Mesas, comandas, produtos e clientes.':'Vendas, mesas abertas, clientes e estoque.',start_url:start,scope:'/',display:'standalone',background_color:'#f2f4f7',theme_color:'#17212e',lang:'pt-BR',categories:['business','food'],icons:[{src:'/app-icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},{src:'/app-icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'}]};
}
