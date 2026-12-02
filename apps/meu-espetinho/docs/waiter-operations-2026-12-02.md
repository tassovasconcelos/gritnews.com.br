# Orlandinho bar — revisão de operação em 02/12/2026

## Evidência do ambiente atual

Cliente confirmado pelo usuário: Orlandinho bar (`ad825690-65b5-4a60-8c2a-6d4376132afc`). Consulta somente de leitura ao projeto gritnews (`pcrwtoddavpvkaxwtstc`).

- Painel online abriu em sessão administrativa de suporte e mostrou a empresa correta.
- Banco: 50 produtos, 43 ativos e 7 inativos; 13 categorias; zero comandas.
- Nenhum nome de produto repetido após normalização de espaços externos e letras maiúsculas/minúsculas. “Carne” e “Espeto de carne - Simples” não são duplicatas exatas; confirmar com responsável antes de unir ou inativar.
- Categorias: Espetinhos (3), Bebidas (5), Acompanhamentos (0), Outros (0), Espetos (10), Linguiças artesanais Biruka (8), Pra forrar (2), Caldos (2), Porções (3), Bebidas alcoólicas (3), Boa ideia (5), Outros destilados (7), Petisco de boteco (2).
- Proprietário Orlando Soares consta tanto como proprietário da empresa quanto em tenant_users. A contagem anterior de dois usuários era uma duplicação na apresentação, não dois funcionários identificados.
- Nenhum produto, categoria, usuário, venda ou pagamento real foi criado ou modificado nesta revisão.

## Alterações propostas

- Perfil atendente abre apenas Comandas e Nova venda, mesmo sem `mode=waiter` ou com atalhos de gestão na URL. Gerentes podem abrir visualização simplificada `mode=waiter`; esse parâmetro apenas reduz a interface, não altera o perfil real.
- Pagamento permanece com proprietário, gerente e caixa. Regras no banco restringem alterações diretas e bloqueiam o fechamento por atendentes, inclusive pela função elevada antiga.
- Itens são alterados em transação, com bloqueio da comanda, preço consultado no catálogo e total calculado no servidor. Incrementos não sobrescrevem quantidades de outro aparelho.
- Tela só confirma lançamento após resposta de gravação. Falha ambígua exige atualizar a operação antes de novo lançamento. Sem promessa de venda offline.
- Criar e renomear categorias conserva vínculos; impede nomes repetidos com diferenças apenas de caixa/espaços externos. Não une categorias automaticamente.
- Proprietário é contado uma vez. Acesso normal não gera produtos de demonstração ao carregar um catálogo vazio.

## Validação

11 testes aprovados, incluindo 8 testes locais de operação/permissões/categorias com Postgres embarcado (PGlite) e 3 fiscais existentes. Cobertura: lançamento/retirada de itens, preço do servidor, total, bloqueio de catálogo/fechamento/exclusão por atendente, isolamento entre empresas e produtos, comanda fechada, membro inativo, troca de senha pendente, fechamento pelo caixa, limitação de modos por perfil, categorias e preservação de vínculos, fechamento por função elevada e valor desatualizado. Testes fiscais existentes também executados.

Compilação TypeScript e produção Vite passaram. O pacote principal continua acima de 500 kB, com aviso do Vite. Dependências locais foram instaladas para validação; não se propõe atualização do manifesto nem do lockfile do repositório.

Validação visual local realizada em quadro de 390 × 844, usando o componente real do aplicativo e conexões simuladas: abrir Mesa 4, adicionar carne a R$ 11,00, aumentar para duas unidades/R$ 22,00, concluir atendimento e atualizar comandas mantendo os dois itens. A tela apresentou apenas Nova venda e Comandas, sem pagamento. Evidência local: audit/orlandinho-garcom-local-2026-12-02.png. Isso não comprova persistência no Supabase real. A Hostinger foi acessada e a sessão conectada foi confirmada por controle visual alternativo; a nova versão ainda não foi publicada. Não aplicar o SQL restritivo isoladamente: clientes antigos de atendentes ainda usam gravação direta de itens e deixariam de funcionar.

## Publicação pendente

1. Autorizar a publicação conjunta da proposta. A conferência visual local no celular está concluída; faltam rede interrompida e dois aparelhos na mesma comanda em homologação.
2. Publicar `supabase/waiter-operations.sql` e o aplicativo correspondente na mesma janela; exigir recarregamento dos clientes/PWA antigos. A mudança de permissões abrange todos os tenants de Meu Espetinho. Não afeta tabelas Sr. Padeiro.
3. Confirmar usuários de teste nos perfis atendente, caixa e gerente. Não usar contas de funcionários sem identificação fornecida.
4. Conferir comanda → lançamento → outro aparelho → caixa → histórico com dados de teste em homologação. Não foram criadas vendas em produção para isso.
5. Registrar evidências e liberar o uso após essas verificações.

## Dados ainda necessários

- Novos produtos, preços, categorias desejadas e disponibilidade.
- Quais categorias existentes devem ser renomeadas ou consolidadas.
- Nomes, e-mails e funções dos novos usuários. Não criar identidades fictícias. Convites e eventuais usuários adicionais devem mostrar o custo antes da confirmação.

## Roteiro de treinamento do garçom (5 minutos)

1. Entrar com a própria conta e conferir Orlandinho bar no cabeçalho.
2. Abrir Comandas e atualizar antes de iniciar o turno.
3. Abrir a mesa ou selecionar uma comanda existente; evitar abrir duas para a mesma mesa.
4. Buscar produto ou escolher categoria; tocar no produto e aguardar “Pedido salvo”. Conferir quantidades usando + e −.
5. Concluir atendimento para voltar às comandas. O caixa finaliza o pagamento.
6. Se houver falha de conexão, atualizar a operação e conferir os itens antes de repetir. Não considerar uma mensagem de erro como confirmação de pedido.

Treinamento acima descreve a versão proposta, ainda não publicada.

## Reproduzir a prévia local

Na pasta apps/meu-espetinho, iniciar `node node_modules/vite/bin/vite.js --config scripts/waiter-preview/vite.config.ts` e abrir `http://127.0.0.1:5183/scripts/waiter-preview/index.html`. A prévia substitui as conexões por dados fictícios em memória; não comunica pedidos ao banco real. `pnpm run test:waiter` executa os testes de permissão e operação.
