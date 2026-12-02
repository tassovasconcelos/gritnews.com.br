# Senha salva e sessão antiga revogada

Ao concluir uma troca de senha administrada, o servidor atualiza a senha e remove a exigência de troca. Essa atualização pode invalidar o refresh token da sessão anterior. O frontend tentava `refreshSession()` imediatamente depois de receber sucesso e apresentava `Invalid Refresh Token: Refresh Token Not Found` como falha de gravação.

O fluxo agora considera a confirmação do servidor como o resultado da troca. Em seguida encerra a sessão local, apresenta **Senha salva com sucesso** e pede entrada com a nova senha. O endereço da operação é preservado. Eventos de autenticação e consultas antigas não podem substituir esse resultado durante a conclusão. Uma falha ao encerrar a sessão não refaz a troca nem transforma sucesso em erro; falhas reais na gravação continuam sendo apresentadas.

Reprodução: `node --test scripts/password-session.test.mjs`, em `apps/meu-espetinho`. O teste chama o adaptador real usado pelo formulário de senha. Antes da correção, a confirmação do servidor seguida de revogação do refresh token retornava o erro exato. Após a correção, retorna sucesso sem renovar o token antigo e solicita saída somente local. Outros testes cobrem falha de gravação e falha de saída após sucesso.

Verificações: testes do fluxo de senha, gestão de contas e equipe; TypeScript e build. Nenhuma senha real foi alterada durante a validação.
