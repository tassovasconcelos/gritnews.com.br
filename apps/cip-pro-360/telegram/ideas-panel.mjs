const labels={shopping_prohospital:'Varejo',distribuidora_prohospital:'Atacado'};
const nf=new Intl.NumberFormat('pt-BR');
const n=x=>Number.isSafeInteger(x)&&x>=0?x:0;
export const ideasPanelMenu=()=>({inline_keyboard:[
 [{text:'📊 Últimos 30 dias',callback_data:'ideas_30d'},{text:'📈 Histórico',callback_data:'ideas_all'}],
 [{text:'⏳ Pendências',callback_data:'ideas_pending'}],
 [{text:'Abrir Central de Ideias ↗',url:'https://cip.gritnews.com.br/ideias.html'}],
 [{text:'← Menu do Doquita',callback_data:'help'}],
]});
export function renderIdeasPanel(data){
 if(!data?.authorized||!Array.isArray(data.operations))return 'Sua conversa precisa estar vinculada a uma conta de gestão com acesso à Central de Ideias.';
 const rows=data.operations.filter(o=>Object.hasOwn(labels,o.company));
 const total=k=>nf.format(rows.reduce((sum,x)=>sum+n(x[k]),0));
 const lines=['💡 Central de Ideias · Doquita',data.range==='30d'?'Últimos 30 dias · datas de Brasília':'Histórico das operações deste escopo',''];
 if(data.range==='pending'){
  lines.push('⏳ Pendências de acompanhamento',total('inbox')+' ainda não analisadas · '+total('reviewing')+' em análise',total('unplanned')+' sem próximo retorno · '+total('overdue')+' com retorno atrasado','');
  for(const o of rows)lines.push(labels[o.company]+' · '+n(o.inbox)+' novas | '+n(o.unplanned)+' sem retorno | '+n(o.overdue)+' atrasadas');
  lines.push('','Uma ideia pode aparecer em mais de um indicador.');
 }else{
  lines.push('📥 '+total('total')+' ideias recebidas','✅ '+total('implemented')+' implantadas · '+total('approved')+' aprovadas, ainda não implantadas','');
  for(const o of rows)lines.push(labels[o.company]+' · '+n(o.total)+' ideias | '+n(o.inbox)+' novas | '+n(o.reviewing)+' em análise');
  if(Array.isArray(data.contributors)&&data.contributors.length){
   lines.push('','🏅 Quem mais contribuiu');
   data.contributors.slice(0,5).forEach((x,i)=>{const label=typeof x.name==='string'?x.name.replace(/[\r\n\t]/g,' ').slice(0,80):'Nome não cadastrado';lines.push((i+1)+'. '+label+' · '+n(x.total));});
  }
  if(Array.isArray(data.months)&&data.months.length){
   lines.push('','📈 Últimos 6 meses · mês a mês');
   const peak=Math.max(1,...data.months.map(x=>n(x.total)));
   for(const m of data.months.filter(x=>/^\d{4}-\d{2}$/.test(x.month)).slice(-6)){
    const count=n(m.total);lines.push(m.month.slice(5)+'/'+m.month.slice(0,4)+'  '+(count?'▰'.repeat(Math.max(1,Math.round(count/peak*8))):'·')+' '+count);
   }
  }
 }
 return lines.join('\n');
}
