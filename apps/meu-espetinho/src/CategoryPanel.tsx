import {useEffect,useState} from 'react';
import {extraCall} from './extraApi';
import {supabase} from './lib/supabase';

type Category={id:string;name:string;active:boolean;happyHour:boolean;products:number};
export default function CategoryPanel({tenantId,onChanged}:{tenantId:string;onChanged:()=>Promise<void>}){
 const[categories,setCategories]=useState<Category[]>([]);
 const[selected,setSelected]=useState('');
 const[name,setName]=useState('');
 const[busy,setBusy]=useState(false);
 const[message,setMessage]=useState('');
 async function load(){
  if(!supabase)throw new Error('offline');
  const data=await extraCall<{rows:Category[]}>(supabase,tenantId,'menu_categories');setCategories(data.rows);
 }
 useEffect(()=>{void load().catch(()=>setMessage('Não foi possível carregar as categorias.'))},[tenantId]);
 async function save(){
  if(busy||!name.trim()||!supabase)return;setBusy(true);setMessage('');
  try{
   const{data,error}=await supabase.rpc('me_category',{s:tenantId,n:name.trim(),c:selected||null});
   if(error||!data?.ok)throw error||new Error('category_not_saved');
   await Promise.all([load(),onChanged()]);setSelected('');setName('');setMessage('Categoria salva. Os produtos continuam vinculados.');
  }catch(error){setMessage(String((error as {message?:string})?.message||'').includes('category_already_exists')?'Já existe uma categoria com esse nome.':'Não foi possível salvar. Confira a conexão e atualize antes de tentar novamente.');}
  finally{setBusy(false)}
 }
 async function toggle(category:Category){if(busy)return;setBusy(true);try{await extraCall(supabase,tenantId,'category_toggle',{category_id:category.id,active:!category.active});await load();await onChanged();setMessage(category.active?'Categoria desativada para novos pedidos. As comandas já lançadas mantêm os valores.':'Categoria ativada. Produtos individualmente desativados continuam bloqueados.')}catch{setMessage('Não foi possível confirmar. Atualize e confira.')}finally{setBusy(false)}}
 async function happyMenu(){if(busy)return;setBusy(true);try{await extraCall(supabase,tenantId,'happy_category_prepare');await load();await onChanged();setMessage('Categoria Happy Hour pronta. Adicione produtos com desconto na seção Couvert e Happy Hour.')}catch{setMessage('Não foi possível preparar o Happy Hour.')}finally{setBusy(false)}}
 return <section className="panel category-admin"><h2>Categorias do cardápio</h2><p>Ative o que será vendido hoje. Desativar uma categoria bloqueia novos pedidos dos seus produtos e preserva as comandas em andamento.</p><div className="me-category-cards">{categories.map(c=><article key={c.id}><strong>{c.name}</strong><small>{c.products} produtos{c.happyHour?' · cardápio exclusivo com desconto':''}</small><button type="button" aria-pressed={c.active} disabled={busy} className={`me-product-toggle ${c.active?'enabled':''}`} onClick={()=>void toggle(c)}>{c.active?'● Ativa · desativar':'○ Desativada · ativar'}</button></article>)}</div>{!categories.some(c=>c.happyHour)&&<button className="secondary" disabled={busy} onClick={()=>void happyMenu()}>Criar categoria Happy Hour</button>}<div className="form-two"><label>Categoria<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setName(categories.find(c=>c.id===e.target.value)?.name||'')}}><option value="">Criar nova categoria</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Nome da categoria<input value={name} maxLength={80} disabled={busy} onChange={e=>setName(e.target.value)}/></label></div><button className="secondary" disabled={busy||!name.trim()} onClick={()=>void save()}>{busy?'Salvando…':selected?'Renomear categoria':'Criar categoria'}</button><p role="status">{message}</p></section>;
}
