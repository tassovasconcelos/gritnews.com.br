# Caixa diário e fechamento mensal — 04/12/2026

## Operação

O menu Caixa está disponível na versão web e no gestor mobile. Proprietário, gerente e caixa podem abrir o dia, registrar suprimento/retirada/despesa e fechar informando o dinheiro contado. Garçom continua limitado ao atendimento; recebimentos registrados no atendimento alimentam o caixa automaticamente.

- Abertura representa troco existente na gaveta, não receita. Um caixa aberto por empresa e uma abertura gerenciada por dia evitam duplicação. A jornada mantém seu dia operacional após meia-noite até o fechamento.
- Dinheiro esperado = abertura + recebimentos em dinheiro + suprimentos − retiradas, despesas e devoluções em dinheiro. PIX e cartões são apresentados separadamente. Fiado só entra quando há recebimento real; desconto de taxa abatido do fiado não é nova entrada.
- Parcial e recebimento final entram pelo valor de cada recebimento, uma única vez. O fechamento da venda não soma novamente parciais.
- Sem caixa aberto, o recebimento continua salvo e aparece como lançamento sem caixa. A gestão vincula explicitamente os lançamentos do dia a um caixa aberto. Não se inventa abertura nem contagem histórica.
- Gerente ou proprietário pode reabrir, corrigir abertura/movimentações e conferir o dia, com justificativa e histórico. Somente proprietário ou suporte autorizado conclui o mês. Gerente pode vincular lançamentos a caixa já aberto. Para reabrir, é necessária justificativa e não pode haver outro caixa aberto.
- O dinheiro contado e o previsto ficam preservados. Diferenças exigem justificativa no fechamento e aceitação explícita do proprietário na conferência.
- Comandas, parciais, devoluções e valores sem caixa pendentes impedem a conferência definitiva. Datas anteriores são reconciliadas com valores reais informados pelo responsável.
- O mês só pode ser concluído depois de terminar e com os dias/lançamentos conferidos. Há resumo por forma, diferenças, devoluções e exportação CSV de todos os caixas do mês. Aberturas não são somadas como receita mensal.
- Novos lançamentos tardios, ajustes de taxas/devoluções e divergências posteriores reabrem a conferência pertinente. O histórico de aprovações e justificativas permanece em auditoria.
- Movimentos legados do tipo venda não são somados novamente a recebimentos. Quando existem, há aviso para conciliação, sem presumir correspondência automática.

## Integridade e validação

Migração: `me_daily_cash_owner_monthly_control`, projeto `pcrwtoddavpvkaxwtstc`. Novo razão de caixa em tabelas privadas com proteção de acesso; fontes de recebimentos preservadas. Travas de escrita, escopo por empresa, contagem concorrente e solicitações idempotentes. Confirmação pendente de rede é mantida para o usuário confirmar com a mesma solicitação, inclusive ao sair e voltar à tela.

Validação local: testes de operação e integração com abertura, movimentos, parcial/final, fiado, desconto sem entrada, devolução, diferenças, permissões, fechamento mensal, reabertura de conferência e confirmação de rede. TypeScript e build verificados; CI do PR fornece a verificação final.

Validação hospedada em transação revertida: papéis reais de atendimento/caixa/gestão e proprietário em empresa temporária; recebimento sem caixa, abertura e movimentação repetidas, vinculação explícita, dinheiro/PIX, contagem desatualizada, diferenças, conferência exclusiva do proprietário, conciliação histórica, aprovação/exportação mensal, lançamento tardio e preservação de estoque/fiscal/vendas. Zero empresas temporárias restantes. Segurança, desempenho e saúde: verificações críticas completas sem achados críticos.

Nenhum caixa real foi aberto/fechado e nenhum pagamento ou cobrança real foi executado nesta implantação. A leitura pública de arquivos comprova versão/disponibilidade, sem substituir teste acompanhado no aparelho e a contagem física pelo responsável.

## Roteiro para a equipe

1. Acesse Caixa → Caixa atual. Informe o dia e o troco real e toque em Abrir caixa.
2. Lance vendas normalmente. Use Suprimento, retirada ou despesa para movimentos de dinheiro, sempre com motivo.
3. No fim da jornada, conte o dinheiro e use Fechar caixa do dia. Informe diferença e observação, se houver.
4. O proprietário entra em Dias e pendências, confere lançamentos/comandas/parciais/devoluções e dá OK. Recebimentos antigos sem caixa precisam de conciliação explícita.
5. Depois do fim do mês, selecione o mês, resolva pendências e confirme o fechamento mensal. Use Baixar resumo mensal CSV para arquivar a conferência.
