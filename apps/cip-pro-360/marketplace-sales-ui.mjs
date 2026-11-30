const brl = new Intl.NumberFormat('pt-BR', {style:'currency',currency:'BRL'});
const number = new Intl.NumberFormat('pt-BR', {maximumFractionDigits:1});
const pct = value => value === null ? '—' : number.format(value * 100) + '%';
const money = value => value === null ? '—' : brl.format(value);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sample = [
 {sku:'DEMO-101',name:'Cadeira de rodas dobrável',price:719.90,previousPrice:749.90,productCost:487,fee:.16,tax:.06,freight:43,adCost:15,stock:7,sales:24,orders:21,visits:760,lead:12,catalog:'Vinculado',promotion:'Com desconto',campaign:'Ativa',competitor:699.90},
 {sku:'DEMO-203',name:'Andador articulado',price:249.90,previousPrice:249.90,productCost:116,fee:.15,tax:.06,freight:22,adCost:8,stock:82,sales:18,orders:16,visits:480,lead:9,catalog:'Revisar vínculo',promotion:'Sem oferta',campaign:'Pausada',competitor:259.90},
 {sku:'DEMO-307',name:'Colchão pneumático',price:389.90,previousPrice:369.90,productCost:210,fee:.16,tax:.06,freight:26,adCost:12,stock:33,sales:34,orders:31,visits:1240,lead:14,catalog:'Vinculado',promotion:'Sem oferta',campaign:'Ativa',competitor:379.90},
 {sku:'DEMO-409',name:'Cadeira de banho',price:319.90,previousPrice:329.90,productCost:156,fee:.16,tax:.06,freight:29,adCost:9,stock:68,sales:37,orders:35,visits:1360,lead:8,catalog:'Vinculado',promotion:'Com desconto',campaign:'Ativa',competitor:329.90},
];
const costFields=['productCost','fee','tax','freight','adCost'];
export function marketplaceMetrics(item,price=item.price){
 const valid=Number.isFinite(price)&&price>0&&costFields.every(key=>Number.isFinite(item[key])&&item[key]>=0)&&item.fee+item.tax<1;
 const contribution=valid?price*(1-item.fee-item.tax)-item.productCost-item.freight-item.adCost:null;
 return {contribution,margin:contribution===null?null:contribution/price,
  cover:Number.isFinite(item.stock)&&item.stock>=0&&item.sales>0?item.stock*30/item.sales:null,
  conversion:item.visits>0&&item.orders>=0?item.orders/item.visits:null,
  priceChange:item.previousPrice>0&&Number.isFinite(price)?(price-item.previousPrice)/item.previousPrice:null};
}
function opportunities(item){
 const m=marketplaceMetrics(item), list=[];
 if(m.cover!==null&&m.cover<item.lead)list.push(['estoque','Alta','Cobertura abaixo do prazo de reposição','Conferir saldo disponível e pedidos a caminho antes de ampliar mídia ou promoção.']);
 if(m.margin!==null&&m.margin<.12)list.push(['margem','Alta','Margem abaixo do piso de demonstração (12%)','Simular preço, custo, comissão e frete. Confirmar piso e alçada antes de agir.']);
 if(m.cover!==null&&m.cover>90)list.push(['estoque','Média','Cobertura acima de 90 dias','Avaliar campanha com limite de desconto e meta de giro.']);
 if(item.catalog==='Revisar vínculo')list.push(['catalogo','Média','Vínculo de catálogo a conferir','Conferir EAN, modelo e embalagem para evitar comparação incorreta.']);
 if(item.competitor>0&&item.price>item.competitor)list.push(['vendas','Média','Preço acima da oferta comparada','Conferir equivalência, condição, reputação, frete e prazo antes de ajustar preço.']);
 return list;
}
export function mountMarketplaceSales(host,items=sample){
 host.innerHTML=`<section class="card"><h1>Mercado Livre · Gestão de vendas</h1><p><strong>Modo demonstração</strong> · Conta desconectada. Os números abaixo são exemplos para testar o painel.</p><div class="fieldrow"><label>Buscar SKU ou produto <input type="search" data-ml-search></label><label>Frente <select data-ml-area><option value="">Todas</option><option value="estoque">Estoque</option><option value="margem">Margem</option><option value="vendas">Vendas</option><option value="catalogo">Catálogo</option></select></label></div><div class="cards" data-ml-summary></div><h2>Fila de oportunidades</h2><div data-ml-opportunities></div><h2>Monitoramento por anúncio</h2><p>Unidades, pedidos e visitas dos últimos 30 dias da amostra. Conversão usa pedidos ÷ visitas. O frete exibido é o custo unitário do vendedor.</p><div class="erp-table-scroll"><table><thead><tr><th>SKU e produto</th><th>Preço atual / anterior</th><th>Margem</th><th>Saldo / cobertura</th><th>Unidades vendidas</th><th>Conversão</th><th>Catálogo</th><th>Frete</th><th>Promoção / mídia</th></tr></thead><tbody data-ml-rows></tbody></table></div><h2>Simular contribuição</h2><form data-ml-sim class="fieldrow"><label>Produto <select name="sku">${items.map(i=>`<option value="${escape(i.sku)}">${escape(i.name)}</option>`).join('')}</select></label><label>Preço proposto <input name="price" type="number" min="0.01" step="0.01" required></label><button class="btn" type="submit">Calcular</button></form><p role="status" data-ml-result></p></section>`;
 const find=selector=>host.querySelector(selector);
 const search=find('[data-ml-search]'),area=find('[data-ml-area]'),form=find('[data-ml-sim]');
 function render(){
  const query=search.value.trim().toLocaleLowerCase('pt-BR');
  const rows=items.filter(item=>(item.sku+' '+item.name).toLocaleLowerCase('pt-BR').includes(query));
  const actions=rows.flatMap(item=>opportunities(item).map(action=>({item,action}))).filter(({action})=>!area.value||action[0]===area.value);
  actions.sort((a,b)=>Number(b.action[1]==='Alta')-Number(a.action[1]==='Alta'));
  const units=rows.reduce((sum,item)=>sum+item.sales,0),orders=rows.reduce((sum,item)=>sum+item.orders,0),visits=rows.reduce((sum,item)=>sum+item.visits,0);
  find('[data-ml-summary]').innerHTML=[['SKUs na seleção',rows.length],['Unidades em 30 dias',units],['Conversão da amostra',pct(visits>0?orders/visits:null)],['Ações prioritárias',actions.filter(x=>x.action[1]==='Alta').length]].map(([label,value])=>`<article class="card"><p>${escape(label)}</p><strong>${escape(value)}</strong></article>`).join('');
  find('[data-ml-opportunities]').innerHTML=actions.length?actions.map(({item,action:[,priority,title,next]})=>`<article class="card"><strong>${escape(priority)} · ${escape(title)}</strong><p>${escape(item.sku)} · ${escape(item.name)}</p><p>${escape(next)}</p></article>`).join(''):'<p>Sem recomendações nesta seleção.</p>';
  find('[data-ml-rows]').innerHTML=rows.map(item=>{
   const m=marketplaceMetrics(item);
   return `<tr><td>${escape(item.sku)} · ${escape(item.name)}</td><td>${money(item.price)} / ${money(item.previousPrice)} (${pct(m.priceChange)})</td><td>${pct(m.margin)}</td><td>${escape(item.stock)} / ${m.cover===null?'—':number.format(m.cover)+' dias'}</td><td>${escape(item.sales)}</td><td>${pct(m.conversion)}</td><td>${escape(item.catalog)}</td><td>${money(item.freight)}</td><td>${escape(item.promotion)} / ${escape(item.campaign)}</td></tr>`;
  }).join('');
 }
 search.addEventListener('input',render);area.addEventListener('change',render);
 form.addEventListener('submit',event=>{
  event.preventDefault();event.stopPropagation();
  const item=items.find(row=>row.sku===form.elements.sku.value);
  if(!item)return;
  const result=marketplaceMetrics(item,form.elements.price.valueAsNumber);
  find('[data-ml-result]').textContent=result.margin===null?'Preço ou custos insuficientes para calcular.':'Contribuição estimada por unidade '+money(result.contribution)+' · margem '+pct(result.margin)+'.';
 });
 render();
}
