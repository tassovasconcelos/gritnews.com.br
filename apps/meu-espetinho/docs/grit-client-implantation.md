# Central GRIT: configuração e testes de novos clientes

Acesse **Central GRIT → Operações dos clientes → Novo cliente** como Super Admin. Preencha nome, identificador, e-mail, telefone, endereço e, opcionalmente, CPF/CNPJ para o recibo, cor e link HTTPS da logo. No Meu Espetinho, selecione o perfil e personalize os módulos. O perfil não amplia privilégios dos papéis de gerente, caixa e atendente. A seleção aplica os controles do servidor do Meu Espetinho.

No Meu Espetinho, é possível salvar e retomar um rascunho privado. Para criar a operação, indique explicitamente uma conta de proprietário existente e com e-mail confirmado. A operação fica em implantação, sem cobrança, convite ou liberação comercial. Se o negócio já existe, use a ficha correspondente em vez de cadastrá-lo novamente. No Sr. Padeiro, o assistente reutiliza o cadastro oficial em homologação, com os módulos padrão.

## Testar e começar com vendas e caixa limpos

1. Prepare produtos, fichas, estoque inicial e marca antes de iniciar.
2. Abra **Testes de vendas e caixa → Iniciar modo de teste** no cartão do novo cliente do Meu Espetinho. Somente operações criadas pela Central, nunca liberadas e sem lançamentos anteriores podem iniciar o teste.
3. Use **Abrir operação de teste** para entrar pelo suporte auditado. Teste comandas, vendas, recebimentos manuais simulados e caixa, sem cobrar ou movimentar dinheiro. A emissão fiscal, o fiado, a entrega, os estornos e a baixa de estoque rastreado não fazem parte deste fluxo.
4. Feche outras abas de teste. Atualize a prévia, confira a empresa e os totais e digite `ZERAR TESTES`. A operação remove só as vendas e o caixa dessa implantação, preserva dados de cadastro, marca, fichas, usuários, produtos e restaura o saldo anterior ao teste.
5. A liberação comercial continua sendo uma ação separada. Depois de liberado, o cliente nunca mais é elegível para essa limpeza, mesmo se voltar a um status pendente.

As duas migrações precisam estar aplicadas antes de publicar a interface. As alterações do teste são auditadas e o reset é transacional. Não executar o fluxo sobre empresas antigas nem com pagamentos, emissão fiscal ou dados reais.
