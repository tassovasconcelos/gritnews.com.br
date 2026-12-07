export function mountIdeasShell({root,form,history,management,onManagement}){
 const nav=root.querySelector('[data-ideas-switch]');
 const info=root.parentElement?.querySelector('[data-ideas-guide]');
 const views=[...nav.querySelectorAll('button')];
 function select(view,{focus=false}={}){
  if(!['escrever','historico','gestao'].includes(view)||nav.hidden)return;
  if(view==='gestao'&&!views.some(b=>b.dataset.view===view&&!b.hidden))view='escrever';
  root.dataset.view=view;
  for(const button of views)button.setAttribute('aria-pressed',String(button.dataset.view===view));
  if(management)management.hidden=view!=='gestao';
  if(info)info.hidden=view==='gestao';
  if(view==='gestao'){onManagement?.();if(focus)management?.focus();}
  else if(view==='historico'){history.open=true;if(focus)history.querySelector('summary')?.focus();}
  else if(focus)form.querySelector('h2')?.focus();
 }
 function sync(){
  const allowed=!form.hidden&&!history.hidden;
  nav.hidden=!allowed;
  if(info)info.hidden=!allowed;
  if(!allowed){root.dataset.view='escrever';if(management)management.hidden=true;}
  else select(root.dataset.view||'escrever');
 }
 for(const button of views)button.addEventListener('click',()=>select(button.dataset.view,{focus:true}));
 root.querySelector('#open-history')?.addEventListener('click',()=>select('historico',{focus:true}));
 const observer=new MutationObserver(sync);
 for(const target of [form,history])observer.observe(target,{attributes:true,attributeFilter:['hidden']});
 sync();return {select,sync};
}

