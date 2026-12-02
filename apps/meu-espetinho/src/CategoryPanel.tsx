import {useEffect,useState} from 'react';
import {supabase} from './lib/supabase';

type Category={id:string;name:string};
export default function CategoryPanel({tenantId,onChanged}:{tenantId:string;onChanged:()=>Promise<void>}){
 const[categories,setCategories]=useState<Category[]>([]);
 const[selected,setSelected]=useState('');
 const[name,setName]=useState('');
 const[busy,setBusy]=useState(false);
 const[message,setMessage]=useState('');
 async function load(){
  if(!supabase)throw new Error('offline');
  const{data,error}=await supabase.from('categories').select('id,name').eq('tenant_id',tenantId).order('name');
  if(error)throw error;setCategories(data||[]);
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
 return <section className="panel category-admin"><h2>Categorias do cardápio</h2><p>Crie categorias ou ajuste seus nomes mantendo os produtos vinculados.</p><div className="form-two"><label>Categoria<select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setName(categories.find(c=>c.id===e.target.value)?.name||'')}}><option value="">Criar nova categoria</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Nome da categoria<input value={name} maxLength={80} disabled={busy} onChange={e=>setName(e.target.value)}/></label></div><button className="secondary" disabled={busy||!name.trim()} onClick={()=>void save()}>{busy?'Salvando…':selected?'Renomear categoria':'Criar categoria'}</button><p role="status">{message}</p></section>;
}
