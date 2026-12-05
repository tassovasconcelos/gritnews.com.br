# Resumo térmico e correções do caixa — 05/12/2026

Ao confirmar **Fechar caixa e imprimir resumo**, o banco salva automaticamente uma versão do fechamento e o navegador prepara a impressão térmica. O relatório reúne produtos/quantidades das vendas concluídas, descontos, couvert/serviço, ajustes, total vendido, fiado a receber, recebimentos por modalidade, devoluções, abertura, suprimentos, retiradas, despesas, dinheiro previsto/contado e diferença.

Vendas concluídas e recebimentos são blocos separados: parciais e baixas de fiado de outros dias não são novas vendas. Fichas financeiras originais são preservadas. Reimprimir usa o mesmo snapshot; reabrir e fechar novamente gera outra revisão. Fechamentos anteriores sem snapshot são identificados como reconstituição histórica; valores não apurados não são apresentados como zero.

A impressão usa a configuração salva de 58/80 mm, logo, tamanho de letra, cópias e visibilidade dos campos. A janela é reservada no clique, antes de aguardar a rede. Falha de impressora ou configuração não repete nem desfaz o fechamento: o resumo pode ser reimpresso nos detalhes do dia. O navegador abre a seleção de impressora; não é afirmado que houve impressão física apenas porque o comando foi enviado.

Gerente/proprietário podem corrigir o troco de abertura e as movimentações com caixa aberto; caixa fechado deve ser reaberto com motivo. A movimentação original não é apagada: há evento compensatório e histórico de antes/depois, motivo e usuário. Correções repetidas com a mesma solicitação não duplicam ajustes. O mês continua exclusivo do proprietário.

Validação: testes de banco, relatório imutável/revisões, parcial/fiado, permissões, impressão 58/80 mm, configuração, falha de impressora e preservação do fechamento. Teste hospedado revertido confirmou gerente corrigindo/reabrindo, resumo exato por modalidade, lançamentos originais preservados e ausência de duplicação de pagamentos/estoque/fiscal; zero empresas temporárias restantes. Impressão física depende do equipamento selecionado pelo operador e não foi executada como teste.
