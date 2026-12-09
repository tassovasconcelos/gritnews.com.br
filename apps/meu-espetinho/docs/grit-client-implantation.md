# Central GRIT: configuração e testes de novos clientes

Acesse **Central GRIT → Operações dos clientes → Novo cliente** como Super Admin.

1. **Identificação:** informe o nome, confirme o identificador e preencha os dados do negócio. No Meu Espetinho, anexe a logo em PNG, JPG ou WebP (até 2 MB), confira a prévia e escolha a cor. A logo é um ativo público da marca: não anexe documentos ou dados pessoais.
2. **Modelo e módulos:** para atender mesas, vender produtos de conveniência e produzir receitas ou kits na mesma empresa, use **Produção artesanal + conveniência + mesas**. Revise cada módulo antes de salvar. A escolha não amplia os privilégios dos papéis de gerente, caixa e atendente.
3. **Rascunho e criação:** salve para retomar depois. Se o identificador estiver em um rascunho, abra o existente: não é preciso duplicar o cliente. Se já houver uma operação, consulte sua ficha ou use outro identificador se for realmente outro negócio.

Para criar a operação, vincule uma conta de proprietário já confirmada ou use **Criar proprietário e gerar acesso**. O Super Admin verifica a identidade e registra o motivo. O resumo contém link, e-mail e senha temporária para entrega privada. A senha vale até 24 horas, só aparece nessa emissão e deve ser trocada antes de acessar os dados. A ficha do cliente também permite criar gerente, caixa e atendente com o mesmo fluxo de primeiro acesso. A operação fica em implantação, sem cobrança, convite ou liberação comercial. Retomar um rascunho anterior preserva os materiais em custódia; não importa produtos automaticamente. No Sr. Padeiro, mantém-se o cadastro em homologação, com os módulos padrão.

## Testar e começar com vendas e caixa limpos

1. Prepare produtos, fichas, estoque inicial e marca antes de iniciar.
2. Abra **Testes de vendas e caixa → Iniciar modo de teste** no cartão do novo cliente do Meu Espetinho. Somente operações criadas pela Central, nunca liberadas e sem lançamentos anteriores podem iniciar o teste.
3. Use **Abrir operação de teste** para entrar pelo suporte auditado. Teste comandas, vendas, recebimentos manuais simulados e caixa, sem cobrar ou movimentar dinheiro. A emissão fiscal, o fiado, a entrega, os estornos e a baixa de estoque rastreado não fazem parte deste fluxo.
4. Feche outras abas de teste. Atualize a prévia, confira a empresa e os totais e digite `ZERAR TESTES`. A operação remove só as vendas e o caixa dessa implantação, preserva dados de cadastro, marca, fichas, usuários, produtos e restaura o saldo anterior ao teste.
5. A liberação comercial continua sendo uma ação separada. Depois de liberado, o cliente nunca mais é elegível para essa limpeza, mesmo se voltar a um status pendente.

A migração de cada recurso e a função de contas devem estar publicadas antes de liberar a interface. As alterações do teste são auditadas e o reset é transacional. Não executar o fluxo sobre empresas antigas nem com pagamentos, emissão fiscal ou dados reais.
