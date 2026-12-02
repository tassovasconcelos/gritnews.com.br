# Cadastro administrativo com senha direta

Solicitação: cadastrar usuário com senha de pelo menos 8 caracteres, sem convite ou troca obrigatória no primeiro acesso.

Na ficha administrativa do cliente, a seção Usuários e senhas passa a pedir apenas nome, e-mail, perfil e senha. O administrador pode digitar a senha ou usar Gerar senha. Salvar usuário e senha cria uma nova identidade, confirma administrativamente seu e-mail e a vincula ao cliente. Proprietário, Gerente, Caixa e Garçom são perfis do cliente; não concedem acesso à administração da plataforma.

Esta criação direta continua reservada ao Super Admin pelo controle já existente no servidor. Não foi ampliado o poder de criação de contas de gerentes/atendentes. A senha permanece no navegador apenas para preenchimento e entrega imediata, e a cópia pós-criação é ocultada em dois minutos. Não é gravada em tabelas, auditorias ou armazenamento local. O provedor de autenticação recebe a senha para armazená-la com hash. O endpoint não devolve a senha.

A conta começa bloqueada durante a criação e só é liberada depois de confirmada a vinculação à empresa. Uma falha nessa etapa mantém a conta bloqueada. Um e-mail já cadastrado gera conflito; sua senha não é redefinida nem seu acesso ampliado silenciosamente. A redefinição de contas existentes mantém o fluxo de suporte anterior, separado da criação de contas novas.

Corrigido também o carregamento do perfil owner em tenant_users: um usuário criado como Proprietário passa a ser reconhecido com esse perfil pelo aplicativo.

Validação: 15 testes de contas, permissões e preparação de convites aprovados; TypeScript e build Vite aprovados. A cobertura inclui senha com exatamente 8 caracteres nos perfis proprietário, gerente e garçom, rejeição abaixo do mínimo, conflito de identidade e falha no vínculo mantendo bloqueio. Não foram criados usuários reais nem enviadas mensagens.

Publicação pendente: atualizar ops-admin-accounts e os aplicativos que usam os componentes compartilhados. A função hospedada atual foi conferida (versão 4, JWT obrigatório); não foi substituída nesta etapa. Faltam a validação visual do novo formulário e o teste em homologação com conta explicitamente destinada a teste. A configuração real de políticas de senha do provedor ainda deve ser conferida nesse teste.
