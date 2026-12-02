# Experiências mobile

O perfil ativo no banco decide o acesso. Garçom (`attendant`) sempre abre o atendimento simplificado, inclusive ao tentar `mode=web` ou `mode=manager`. Proprietário e gerente abrem o gestor em telas de até 900 px; `mode=web` mantém a experiência completa. Caixa continua na operação web.

## Garçom

1. Entrar com a conta individual e senha.
2. Abrir mesa ou comanda; selecionar ou cadastrar o cliente com nome e telefone opcional.
3. Buscar produtos por nome ou categoria e tocar para lançar. Aguardar a confirmação de gravação.
4. Tocar em **Solicitar fechamento**. A conta permanece aberta para o caixa receber e concluir. Novos itens ficam bloqueados; somente caixa ou gestão pode liberá-los.

O atendimento recebe apenas produtos ativos sem custo/estoque, clientes sem fiado/notas e contas abertas. Não recebe vendas encerradas, financeiro ou gestão. Alterar a URL não aumenta permissões. Uma confirmação repetida do mesmo lançamento não duplica o produto.

## Gestor

Resumo, Vendas, Mesas, Clientes, Estoque e Mais. Selecionar Hoje, 7 dias, 30 dias ou datas próprias. Vendas usam a data de fechamento; visitas identificadas usam a abertura da comanda. O período usa o horário de Brasília. Mesas abertas, estoque e fiado a receber mostram a situação atual. As vendas têm paginação de 50 contas. As movimentações de estoque mostram as últimas 100 do período. A versão completa fica em **Mais → Abrir versão web completa**.

## Instalação e conexão

Abrir o acesso da empresa com `mode=waiter` ou `mode=manager` e tocar em **Instalar**. O manifesto preserva o identificador da empresa e o modo, sem sessão de suporte. No iPhone, usar Safari → Compartilhar → Adicionar à Tela de Início. Instalar não concede acesso; o vínculo ativo e o perfil continuam obrigatórios.

Os dados atualizam a cada 30 segundos com a página visível e ao voltar ao aplicativo. O botão Atualizar permite conferir imediatamente. Pedidos precisam de conexão e só são confirmados após a resposta do servidor. Se um lançamento ficar incerto, usar **Confirmar último lançamento** antes de continuar.

## Publicação e validação

Aplicar `apps/meu-espetinho/supabase/mobile-experiences.sql` em duas etapas: primeiro a API e o bloqueio de itens; publicar o frontend; somente depois aplicar o bloco final de políticas restritivas. O frontend depende da API. Um rollback de frontend exige reverter também as novas políticas para não interromper o atendimento legado.

Validação automatizada: `test:waiter` cobre acesso por perfil, isolamento entre empresas, cadastro sem duplicação, itens idempotentes, fechamento sem recebimento, bloqueio/liberação, datas e totais gerenciais, manifesto e servidor HTTP. `test:fiscal` mantém a cobertura de regressão fiscal. A compilação valida os componentes. Instalação em aparelho e operação visual autenticada devem ser conferidas separadamente; esses testes não comprovam instalação física.
