export function teamRoleLabel(app: string, role: string) {
  return ({owner:'Proprietário',manager:'Gerente',cashier:'Caixa',attendant:app==='meu-espetinho'?'Garçom':'Atendente',stockist:'Estoque',viewer:'Consulta'} as Record<string,string>)[role] || role;
}

export function prepareTeamInvite(app:string, form:{name:string;email:string;role:string}, members:{email:string}[], invites:{email:string;accepted:boolean;revoked:boolean;expires_at:string}[], now=Date.now()) {
  const name=form.name.trim(),email=form.email.trim().toLowerCase();
  if(!name||name.length>120)throw new Error('Informe o nome da pessoa.');
  if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Informe um e-mail válido.');
  const roles=app==='sr-padeiro'?['manager','cashier','stockist','viewer']:['manager','cashier','attendant'];
  if(!roles.includes(form.role))throw new Error('Escolha uma função válida.');
  if(members.some(m=>m.email?.trim().toLowerCase()===email))throw new Error('Essa pessoa já está na equipe. Ajuste a função ou ative o acesso na lista abaixo.');
  if(invites.some(i=>i.email.trim().toLowerCase()===email&&!i.accepted&&!i.revoked&&new Date(i.expires_at).getTime()>now))throw new Error('Já existe um convite válido para esse e-mail. Use o link já criado ou cancele o convite abaixo para gerar outro.');
  return {name,email,role:form.role};
}

export function teamInviteUrl(origin:string,app:string,token:string) {
  const url=new URL('/app',origin);
  url.searchParams.set('convite',token);
  url.searchParams.set('operation_app',app);
  return url.href;
}
