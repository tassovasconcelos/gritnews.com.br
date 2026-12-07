type LoginFailure={status?:number;code?:string;name?:string};

export function passwordLoginMessage(error:unknown,customer=false,unexpected=false){
 const failure=error&&typeof error==='object'?error as LoginFailure:{};
 if(failure.status===429||failure.code==='over_request_rate_limit'){
  return 'Muitas tentativas em pouco tempo. Aguarde alguns minutos antes de tentar novamente.';
 }
 if(unexpected||(failure.status??0)>=500||failure.name==='AuthRetryableFetchError'||failure.name==='TypeError'){
  return 'Não foi possível conectar ao serviço de login. Confira sua conexão e tente novamente.';
 }
 return customer
  ? 'Não foi possível entrar. Confira o e-mail, a senha e, no primeiro acesso, o link de confirmação.'
  : 'E-mail ou senha inválidos.';
}
