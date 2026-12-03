# Cardápio do dia e salão — 03/12/2026

## Comportamento entregue

- Salão em quadro de mesas e comandas abertas. Identifica pagamento parcial, recebido, saldo e fechamento solicitado. Contas fechadas não ocupam o quadro; conferência e arquivo são acessados separadamente.
- Categoria Happy Hour com ativação/desativação, catálogo exclusivo e preço próprio menor que o normal. O produto mantém sua categoria original no cadastro para retornar ao cardápio normal ao sair da promoção. Produtos e categorias podem ser bloqueados sem alterar consumo lançado.
- Campos de couvert: falha no catálogo promocional não bloqueia a configuração do couvert. Corrigida regra que limitava campos de texto a 20 pixels. Há recarga explícita das configurações.
- Editor de produto salva base, promoção e disponibilidade em uma transação auditada. Preserva estoque atualizado por vendas quando o campo de estoque não foi alterado; conflitos de ajuste pedem atualização.
- Clonagem exclusiva da gestão: mesma categoria, cópia editável, preço/custo/imagem/descrição/tabela Amigos/promoção preservados; cópia inicialmente inativa, estoque zero e nenhum movimento de estoque. Repetir a mesma solicitação não duplica.
- Tabela Amigos: valores por produto, somente em novos atendimentos, escolhida pela gestão antes do primeiro lançamento. Sem reprecificar consumo existente; sem preço Amigos cadastrado, aplica o preço normal/promocional disponível.
- Correções de itens somente por gerente, proprietário e Super Admin em suporte autorizado. Quantidade, preço e observação com justificativa, histórico e controle de versão. Quantidade zero remove o item. Contas fechadas mantêm proteção financeira/fiscal. Correções não podem deixar o total igual ou abaixo de pagamentos parciais já recebidos.

## Evidências e limites

- Migração `me_daily_menu_friends_catalog_corrections` aplicada no projeto `pcrwtoddavpvkaxwtstc`.
- Teste no banco hospedado: permissões reais, preço anterior preservado, Amigos em nova conta, correção auditada/idempotente, parcial e saldo, clone sem estoque/duplicação, editor transacional, Happy Hour, bloqueio de categoria/produto, recibo com observação e exclusão de conta fechada do salão. Tudo em transação revertida: zero empresas temporárias restantes, proteção de acesso das tabelas privadas ativa.
- Verificação crítica de segurança, desempenho e saúde: três verificações completas, sem problemas críticos retornados.
- Testes locais cobrem operação, permissões, parciais, fiscal, impressão configurada, quadro visual, navegação entre mesas e regressão do campo de couvert. Compilação de produção e TypeScript verificados. CI do PR deve ser consultada para o resultado final.
- Categoria Happy Hour preparada no Orlandinho e desativada (`31b38bd2-a30e-413a-a5da-4afa9fb090e9`). Nenhum produto promocional ou preço Amigos foi inventado; a gestão escolhe os produtos e valores.
- Nenhuma venda, cobrança, mensagem de WhatsApp ou impressão física real foi executada. Validação de impressora e uso por funcionários em aparelhos reais continuam dependendo de teste operacional acompanhado.
- Este documento não comprova publicação por si só. Conferir o registro de publicação e os arquivos efetivamente servidos pelo domínio.

## Uso pela equipe (treinamento curto)

1. Gestão: em Produtos, ative o cardápio do dia pelos botões de categoria e produto. Toque no produto para editar; Clonar cria um rascunho sem estoque.
2. Happy Hour: selecione os produtos e um preço com desconto. Ative a categoria apenas no período desejado; desativar impede novos lançamentos e preserva os anteriores.
3. Atendimento: no Salão agora, toque na mesa ou em Abrir atendimento. Busque o produto e toque em +. Confira o consumo e imprima a parcial quando necessário.
4. Pagamento parcial: informe o valor recebido; o saldo aparece no quadro. O fechamento retira a conta do salão e deixa a conferência na área da gestão.
5. Gestão: para corrigir um item, abra Corrigir lançamento, confira quantidade/preço, informe o motivo e salve. Para preço Amigos, selecione a tabela antes do primeiro item de uma conta nova.
