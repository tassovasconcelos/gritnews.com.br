import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const {API_URL:base,ANON_KEY:anon,SERVICE_ROLE_KEY:service}=process.env;
assert.ok(['http://127.0.0.1:54321','http://localhost:54321'].includes(base),'loopback only');
const pwd=()=>randomBytes(24).toString('hex')+'!a3';
async function call(path,token,body,expected=200,key=anon){
 const r=await fetch(base+path,{method:'POST',headers:{apikey:key,authorization:'Bearer '+token,'content-type':'application/json',origin:'https://cip.gritnews.com.br'},body:JSON.stringify(body)});
 const d=await r.json().catch(()=>null);
 if(r.status!==expected)throw Error(path+' expected '+expected+' got '+r.status+' '+String(d?.error_code??d?.code??(typeof d?.error==='string'?d.error:'')).slice(0,100));
 return d;
}
const adminMail='qa-admin@example.invalid',email='qa-ideas@example.invalid',ap=pwd(),final=pwd();
const admin=await call('/auth/v1/admin/users',service,{email:adminMail,password:ap,email_confirm:true},200,service);
await call('/rest/v1/cip_profiles',service,{user_id:admin.id,role:'superadm',active:true},201,service);
const login=(e,p,status=200)=>call('/auth/v1/token?grant_type=password',anon,{email:e,password:p},status);
const fn=(token,body,status)=>call('/functions/v1/cip-admin',token,body,status);
const root=(await login(adminMail,ap)).access_token;
const companies=['shopping_prohospital'];
const created=await fn(root,{action:'create_direct_ideas',email,first_name:'Pessoa',last_name:'Teste',companies});
assert.ok(created.temporary_password);
const first=await login(email,created.temporary_password);
const target=first.user.id;
await fn(first.access_token,{action:'list'},403);
assert.equal((await fn(root,{action:'list'})).users.find(row=>row.user_id===target)?.direct_activation,'pending');
await fn(root,{action:'set_access',user_id:target,role:'leitura',companies,modules:['ideias'],active:true},409);
const regen=await fn(root,{action:'reset_direct_ideas',user_id:target});
assert.ok(regen.temporary_password!==created.temporary_password);
await login(email,created.temporary_password,400);
const second=await login(email,regen.temporary_password);
await fn(second.access_token,{action:'complete_direct_password',password:final});
await login(email,regen.temporary_password,400);
const fresh=await login(email,final);
assert.equal(fresh.user.id,target);
await fn(fresh.access_token,{action:'complete_direct_password',password:pwd()},403);
console.log('PASS create, reissue, first access, definitive login, rejection of old passwords');
const work_profile={first_name:'Pessoa editada',last_name:'Teste',workplace:'',department:'',manager:'',team:'',job:'leitura'};
await fn(root,{action:'set_access',user_id:target,role:'leitura',companies,modules:['ideias'],active:true,work_profile});
const again=(await login(adminMail,ap)).access_token;
const row=(await fn(again,{action:'list'})).users.find(x=>x.user_id===target);
assert.equal(row.work_profile.first_name,work_profile.first_name);assert.deepEqual(row.companies,companies);assert.equal(row.active,true);
console.log('PASS persisted name and company in a new authenticated read');
const existingEmail='qa-existing@example.invalid',existingPassword=pwd();
const existing=await call('/auth/v1/admin/users',service,{email:existingEmail,password:existingPassword,email_confirm:true},200,service);
const access={action:'create_direct_ideas',email:existingEmail,role:'gestor',companies,modules:['ideias'],
 work_profile:{first_name:'Gestor',last_name:'QA',workplace:'',department:'',manager:'',team:'',job:'gestor'}};
await fn(again,access,409);
const linked=await fn(again,{...access,keep_existing_password:true});
assert.equal(linked.mode,'existing_identity');assert.equal('temporary_password' in linked,false);
assert.equal((await login(existingEmail,existingPassword)).user.id,existing.id);
assert.equal((await fn(again,{action:'list'})).users.find(u=>u.user_id===existing.id)?.role,'gestor');
console.log('PASS explicit link of a verified identity without changing its password');

const {chromium}=await import(process.env.CIP_QA_PLAYWRIGHT);
const {readFile}=await import('node:fs/promises');
const browser=await chromium.launch({executablePath:process.env.CIP_QA_CHROME,headless:true});
try{
 const page=await browser.newPage();
 // Only the page shell and transport adapter are fixtures. The admin component and function are real.
 const origin='https://cip.gritnews.com.br';
 await page.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();
   if(u.pathname==='/test-invoke'){
     const res=await fetch(base+'/functions/v1/cip-admin',{method:'POST',headers:{authorization:'Bearer '+again,apikey:anon,origin,'content-type':'application/json'},body:req.postData()});
     return route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});
   }
   if(['/admin-ui.mjs','/agents-data.mjs'].includes(u.pathname))return route.fulfill({contentType:'text/javascript',body:await readFile(new URL('../..'+u.pathname,import.meta.url),'utf8')});
   if(u.pathname!=='/qa')return route.abort();
   return route.fulfill({contentType:'text/html',body:`<main></main><script type="module">
   import {adminFrame,mountAdmin} from '/admin-ui.mjs';
   window.cipAuth={role:'superadm'};document.querySelector('main').innerHTML=adminFrame();
   mountAdmin({onDispose(){},db:{functions:{async invoke(_,params){const r=await fetch('/test-invoke',{method:'POST',body:JSON.stringify(params.body)});return {data:await r.json(),error:!r.ok};}}}});
   </script>`});
 });
 await page.goto(origin+'/qa');
 const card=page.locator('#cipAdminUsers article').filter({hasText:email});
 await card.getByRole('button',{name:'Editar perfil e acesso',exact:true}).click();
 const name=page.getByLabel('Nome',{exact:true});assert.equal(await name.inputValue(),'Pessoa editada');
 assert.equal(await name.evaluate(e=>document.activeElement===e),true);
 await name.fill('Nome pelo painel');await page.getByRole('button',{name:'Salvar alterações'}).click();
 await card.getByText('Nome pelo painel Teste').waitFor();await page.reload();
 await card.getByText('Nome pelo painel Teste').waitFor();await card.getByRole('button',{name:'Editar perfil e acesso',exact:true}).click();
 page.once('dialog',d=>d.accept());
 await page.locator('#cipAdminEditor').getByRole('button',{name:'Reemitir acesso'}).click();
 const details=page.locator('[data-direct-details]');await details.waitFor();
 assert.ok((await details.inputValue()).includes('/recuperar.html#'),'recovery link displayed only to admin');
 console.log('PASS browser edit, field focus, save, reload and generation of private recovery link');
}finally{await browser.close()}
