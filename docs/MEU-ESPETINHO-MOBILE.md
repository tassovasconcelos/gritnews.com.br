# Experiências mobile

O perfil ativo no banco decide o acesso. Garçom (`attendant`) sempre abre o atendimento simplificado, inclusive ao tentar `mode=web` ou `mode=manager`. Proprietário e gerente abrem o gestor em telas de até 900 px; `mode=web` mantém a experiência completa. Caixa continua na operação web.

## Garçom

1. Entrar com a conta individual e senha.
2. Abrir mesa ou comanda; selecionar ou cadastrar o cliente com nome e telefone opcional.
3. Buscar produtos por nome ou categoria e tocar para lançar. Aguardar a confirmação de gravação.
4. Tocar em **Receber e fechar**, informar a forma e o valor recebido e confirmar. Em dinheiro, o aplicativo calcula o troco; PIX e cartão exigem o total exato. A venda e a baixa de estoque são registradas uma única vez. A mesa é liberada e a conta fica **Pendente de conferência**.
5. Abrir **Minhas contas** para prestar contas. As pendências continuam visíveis nos dias seguintes. A gestão marca **OK, conta conferida** ou aponta uma divergência.
6. Em uma conta aberta ou nas próprias contas fechadas, tocar em **Conta · WhatsApp · imprimir** para revisar o telefone, abrir o WhatsApp com o texto, imprimir, compartilhar a imagem ou salvar PNG. O envio é confirmado no WhatsApp pelo operador. A pré-conta informa que o pagamento ainda não foi registrado; a conta fechada mostra o recebimento informado e a situação da conferência.

O atendimento recebe produtos ativos sem custo/estoque, clientes sem fiado/notas, contas abertas e somente os próprios fechamentos para prestação de contas. Não recebe o histórico financeiro dos outros garçons. Alterar a URL não aumenta permissões. Uma confirmação repetida do mesmo lançamento ou fechamento não duplica a operação. O registro do recebimento não aciona cobrança em gateway.

## Gestor

Resumo, Vendas, Mesas, Clientes, Estoque e Mais. Selecionar Hoje, 7 dias, 30 dias ou datas próprias. Vendas usam a data de fechamento; visitas identificadas usam a abertura da comanda. O período usa o horário de Brasília. Mesas abertas, estoque e fiado a receber mostram a situação atual. As vendas têm paginação de 50 contas. As movimentações de estoque mostram as últimas 100 do período. A versão completa fica em **Mais → Abrir versão web completa**.

Em **Conferir contas**, filtrar por responsável e período. A aba Pendentes reúne os fechamentos ainda não conferidos, inclusive de dias anteriores. Abrir a conta, conferir o consumo, a forma recebida, o valor entregue e o troco; marcar **OK, conta conferida**. Esse OK não registra uma nova venda, recebimento ou movimentação de estoque. Somente gerente e proprietário conferem. Divergências exigem uma observação e permanecem pendentes de resolução; não alteram ou estornam o recebimento automaticamente. Vendas e recebimentos já incluem as contas pendentes de conferência.

## Instalação e conexão

Abrir o acesso da empresa com `mode=waiter` ou `mode=manager` e tocar em **Instalar**. O manifesto preserva o identificador da empresa e o modo, sem sessão de suporte. No iPhone, usar Safari → Compartilhar → Adicionar à Tela de Início. Instalar não concede acesso; o vínculo ativo e o perfil continuam obrigatórios.

Links de instalação separados: `/instalar?mode=waiter&operation_scope=UUID` e `/instalar?mode=manager&operation_scope=UUID`. Disponíveis nas configurações da operação e em Mais no gestor.

Os dados atualizam a cada 30 segundos com a página visível e ao voltar ao aplicativo. O botão Atualizar permite conferir imediatamente. Pedidos precisam de conexão e só são confirmados após a resposta do servidor. Se um lançamento ficar incerto, usar **Confirmar último lançamento** antes de continuar.

## Publicação e validação

Aplicar `apps/meu-espetinho/supabase/mobile-experiences.sql` em duas etapas: primeiro a API e o bloqueio de itens; publicar o frontend; somente depois aplicar o bloco final de políticas restritivas. O frontend depende da API. Um rollback de frontend exige reverter também as novas políticas para não interromper o atendimento legado.

Depois da base mobile, aplicar `apps/meu-espetinho/supabase/account-review.sql` antes do frontend de conferência. A tabela privada guarda o recibo do fechamento e sua revisão; não concede acesso direto ao atendente. A autorização para fechar é criada somente pelo procedimento validado no servidor, na mesma transação do recebimento e estoque.

Validação automatizada: `test:waiter` cobre acesso por perfil, isolamento entre empresas, cadastro sem duplicação, itens idempotentes, fechamento sem recebimento, bloqueio/liberação, datas e totais gerenciais, manifesto e servidor HTTP. `test:fiscal` mantém a cobertura de regressão fiscal. A compilação valida os componentes. Instalação em aparelho e operação visual autenticada devem ser conferidas separadamente; esses testes não comprovam instalação física.

## Taxa de serviço e contas abertas

Em Configurações na web, ou Mais no gestor mobile, definir a taxa de serviço (0 a 30%). O salvamento habilita a aplicação automática nos próximos fechamentos. A implantação do Orlandinho usa 10%. Somente gerente e proprietário podem retirar a taxa de uma conta ao fechar; a isenção fica registrada com o responsável. Garçom e caixa recebem o total calculado no servidor e não podem reduzir a taxa. Consumo, desconto existente, serviço e total aparecem separados no fechamento e no recibo. O percentual incide sobre o consumo líquido do desconto, com arredondamento em centavos. Recibos já fechados preservam o percentual original.

A faixa Mesas e comandas abertas permanece disponível durante a operação. Toque na conta para alternar ou em + Nova comanda para abrir outra mesa, comanda ou atendimento identificado por cliente. Nova venda na web limpa a seleção anterior. Trocar de conta no garçom retorna à inclusão de produtos, sem carregar o formulário de recebimento da conta anterior. Contas encerradas por outra pessoa saem da lista após atualização.

Aplicar service-charge.sql antes de publicar este frontend; o script preserva a validação fiscal e a conferência idempotente. Habilitar a taxa no cliente somente depois de verificar os novos arquivos publicados. Os testes de serviço cobrem autorização, cálculo, arredondamento, recibo, fechamento, estoque, revisão e alterações concorrentes de percentual.

## Pagamentos parciais

No fechamento da mesa, comanda ou cliente: Vai ser pago parcial? → Sim → informar valor efetivamente recebido e forma → Registrar pagamento parcial. O valor precisa ser positivo e menor que o saldo; para quitar, usar o fechamento final. Parciais em dinheiro registram o valor líquido destinado à conta, sem cálculo de troco nessa etapa. O troco é calculado no recebimento final.

A conta continua aberta, novos produtos recalculam o saldo, e o cupom/pré-conta informa os parciais e o residual. Parciais não geram baixa de estoque nem obrigação fiscal até encerrar a conta. O financeiro registra o dinheiro na data do recebimento; faturamento da venda permanece na data do fechamento. A soma de parciais e recebimento final coincide com o total, sem duplicação.

Em Minhas contas, o garçom acompanha seus parciais. Em Conferir contas, a gestão confere cada parcial e o recebimento final separadamente. Os resumos de conferência final excluem os parciais já recebidos. Conferir não gera novo recebimento. A lista mostra até os últimos 100 registros do filtro, com opção de somente pendentes na gestão.

Depois de um resultado incerto, Confirmar último parcial usa a mesma identificação para impedir duplicação, inclusive ao voltar à tela na mesma aba. Revisar o histórico antes de registrar outro valor. Valores recebidos acima de um total reduzido bloqueiam o fechamento e exigem conferência da gestão. Não há estorno automático. Conta com parciais deve ter o residual quitado por dinheiro, PIX ou cartão; fiado não é liberado nesse fluxo.

Aplicar partial-payments.sql após service-charge.sql e antes do novo frontend. Não reaplicar scripts antigos sobre a nova versão da API. Testes: partial-payments.test.mjs e teste transacional real com rollback em audit/partial-payments-hosted.sql.

## Couvert, Happy Hour e ajustes após fechamento

Produtos → Couvert e Happy Hour na web; Mais → Couvert e Happy Hour no gestor. Couvert artístico cadastrado uma vez por empresa, valor configurável (Orlandinho: R$ 15), lançado por clique e sem estoque físico. Somente gerente/proprietário retira o item de conta aberta. A taxa de serviço configurada incide sobre o consumo, inclusive couvert; ao dispensar couvert em conta fechada, sua parcela de serviço também é descontada.

Na aba Happy Hour, selecionar produto cadastrado e preço promocional próprio, inserir/atualizar. Ativar Happy Hour libera os produtos marcados; desativar bloqueia novos lançamentos desses produtos. Bloquear/Liberar produto permite controle individual. Retirar do Happy Hour devolve o produto à venda normal e ao preço de cadastro. Preço dos itens existentes na comanda não é alterado. Promoção compartilha o mesmo produto e estoque, sem duplicação.

Comandas na web, ou Conferir contas no gestor → Gestão de comandas e taxas. Abrir a conta, marcar Retirar taxa de serviço e/ou Retirar couvert artístico, justificar e salvar. O recibo e faturamento mostram total ajustado. Venda, recebimentos e snapshot fiscal originais permanecem imutáveis para auditoria. O desconto fica separado e sinaliza a devolução pendente. Após devolver manualmente, a gestão marca Já devolvi e registra a forma; a ação apenas registra a devolução já realizada, sem executar transação de gateway. Relatório de ajustes mostra descontos, devoluções e pendências. Conferência original não é novo recebimento.

Contas fiadas também podem ter taxas dispensadas pela gestão: o desconto reduz a dívida existente, identificado como abatimento sem recebimento; eventual excedente fica como devolução pendente. A alteração não cancela/reemite documento fiscal. Fiscal emitido deve ser tratado no fluxo fiscal próprio. Impressora física, instalação e envio efetivo WhatsApp exigem validação separada.

Aplicar operation-extras.sql após partial-payments.sql, antes do frontend. Não reaplicar APIs antigas sobre esta versão.

## Impressão parcial de consumo

Cada comanda aberta tem Imprimir parcial na faixa de contas e no cartão da lista, tanto na web como no garçom; também está dentro do atendimento e na lista de contas abertas do gestor. Um clique reserva a janela de impressão e consulta a pré-conta atual no servidor. O documento informa itens, quantidades, valores, couvert, taxa de serviço, pagamentos parciais registrados e saldo restante. Identifica PARCIAL DE CONSUMO — NÃO FISCAL, horário de emissão e conta aberta.

Imprimir não encerra nem solicita fechamento, não registra recebimento e não altera itens ou estoque. O cliente confere e a equipe corrige pelo atendimento existente, respeitando as permissões. Depois da correção, imprimir novamente consulta novos dados. Se o navegador bloquear a janela, há Abrir prévia da conta como alternativa. Cancelar a impressão não muda a comanda. Impressão física depende da impressora configurada no aparelho e não foi executada durante os testes.

## Central profissional de comandas e permissões

Em Comandas (web) ou Conferir contas (gestor), a central Gestão de comandas e taxas permite filtrar Todas/Abertas/Fechadas e buscar mesa, comanda ou cliente em todas as páginas. O histórico informa responsável, data, motivo, ação e valores antes/depois; incorpora também registros de ajustes anteriores da auditoria, sem inventar valores ausentes.

Somente gerente, proprietário e Super Admin com sessão de suporte válida e específica da empresa podem editar taxas, consultar o histórico e reimprimir contas fechadas já ajustadas. Garçom e caixa não recebem essa permissão. A impressão da parcial de uma conta aberta pelo garçom continua disponível. O controle é validado no servidor, inclusive para chamadas diretas e sessão de suporte expirada.

Dispensa de serviço/couvert em conta aberta permanece salva para os demais atendentes. O garçom pode concluir o recebimento com o total autorizado; não pode reintroduzir o couvert dispensado. Se o desconto reduzir o total abaixo dos parciais já recebidos, a taxa é retirada e o excedente fica destacado para conferência da gestão; a conta permanece aberta, sem gerar recebimento ou estorno automático.

No fiado fechado, o desconto é abatido da dívida atual do cliente uma única vez, com descrição específica e is_fee_adjustment=true. Não é dinheiro recebido e não é inserido em payments_received. Se a dívida já estiver paga, o valor não torna o saldo negativo: aparece como devolução pendente. Abatimentos do fiado e devoluções ficam separados no resumo e no cupom.

Aplicar management-adjustments.sql após operation-extras.sql e antes do novo frontend. Venda, recebimentos e snapshot fiscal originais continuam preservados.

## Padrão integrado de impressão

Imprimir parcial e a prévia/cupom usam as preferências salvas em Configurações → Impressão para a mesma empresa e aplicação. A leitura é feita novamente ao abrir/imprimir: logo e sua opção de exibição, nome, cabeçalho, endereço/contato/documento conforme visibilidade, operador, papel 58/80 mm, fonte, vias e rodapé. A parcial não substitui o rodapé configurado; a identificação de conferência e conta aberta fica no corpo do documento.

Produtos, quantidades e valores consumidos são sempre impressos. Taxas, pagamentos registrados e saldo usam os dados atuais da comanda. Se não existe preferência salva, aplica-se o padrão compartilhado com a identidade da empresa; se a consulta falha, não imprime um padrão silencioso e permite tentar novamente/abrir prévia. Configurar logo e habilitar sua exibição determina sua presença no recibo. A impressora física permanece sob o diálogo de impressão do aparelho.

## Painel, conferência e arquivo

O painel da operação distingue Em atendimento, Aguardando conferência e Arquivo. O garçom vê as mesas abertas e suas pendências de conferência. Gestor/proprietário têm o painel completo, com busca e avaliação por período no Arquivo.

Fechar a conta libera a mesa imediatamente para outro atendimento, criando outra comanda com identidade própria. A conta anterior permanece fechada e pendente; não é apagada nem reutilizada. Gerente/proprietário (ou suporte Super Admin autorizado) conferem consumo, recebimentos, troco, parciais e taxas e tocam Conferir e arquivar. O comando pode validar os parciais e final juntos, mediante confirmação explícita. Divergências exigem observação; devolução pendente impede arquivamento.

Uma conta conferida sai das listas diárias e fica no Arquivo, com data/responsável e consulta por mesa/cliente e datas de fechamento. Vendas arquivadas continuam nos relatórios financeiros; arquivar não gera nova venda, pagamento, estoque nem documento fiscal. Contas antigas fechadas pela web também podem ser validadas.

Se uma conta arquivada tiver taxas ajustadas, ela retorna à conferência. Reabrir conferência exige justificativa e só reabre a revisão: mantém a venda fechada e a mesa livre. Histórico registra aprovação, reabertura e invalidação, preservando o contexto de cada atendimento. Aprovações anteriores só continuam válidas se não houver alteração posterior, parciais não conferidos ou devolução pendente.

Aplicar account-archive.sql após management-adjustments.sql, antes do frontend. O arquivo é uma classificação de revisão, sem alteração do status fiscal/financeiro fechado.
