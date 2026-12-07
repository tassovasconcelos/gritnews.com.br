# Doquita — alertas da Central de Ideias

A automação de voz e seu destinatário privado atual não mudam. O canal abaixo é um fluxo novo e começa desligado: não encaminha histórico, não usa grupos, não escolhe destinatário por texto, não envia anexos automaticamente nem publica o bucket. O alerta informa tipo de evento e empresa, sem título, texto, autor ou conteúdo da ideia. O botão abre a ideia no CIP, com sessão e acesso normais.

## Implantação técnica

1. Aplicar `20261207144500_cip_idea_telegram_alerts.sql` após as migrações de Ideias, perfis piloto e Telegram. A fila fica vazia enquanto não houver adesão.
2. Implantar a função Supabase `cip-idea-alerts` com os arquivos `index.ts` e `handler.mjs`. Configure o segredo dedicado `CIP_IDEA_ALERT_WORKER_SECRET` no ambiente da função (valor aleatório com pelo menos 32 caracteres, nunca no navegador). A credencial do bot continua no Vault através de `cip_bot_config_read`.
3. Só depois de autorização de operação, configure no agendador de produção um POST periódico ao endpoint da função, com JWT de serviço interno no cabeçalho `Authorization` e o mesmo segredo em `x-cip-idea-alert-worker`, ambos provenientes de armazenamento protegido. Não preencha parâmetros de chat, protocolo, eventos ou conteúdo no pedido. Verifique status HTTP e contadores agregados usando homologação sintética antes de ativar. Não envie mensagens reais só para testar.
4. A interface opcional `ideaAlertFrame()` / `mountIdeaAlerts()` pode integrar as configurações de Doquita. Alternativamente, um operador autenticado na própria conta elegível chama `cip_idea_alert_preferences()` para status e `cip_idea_alert_preferences(p_company,p_enabled,p_file_links,p_file_delivery)` para mudar sua preferência. O RPC nunca retorna credenciais, destinatários nem dados da ideia.

## Operação e limites

- A pessoa habilita uma empresa de cada vez somente para sua **própria** conversa privada previamente pareada. O papel e o escopo são conferidos novamente no momento do envio. No caso da Diretoria ou Gestão, a empresa precisa estar em sua lista ativa. Não se amplia o pareamento nem a consulta do Mensageiro: sem vínculo privado verificado previamente disponível, o Telegram não entrega (a Central de Ideias no CIP continua disponível).
- A opção **anexos** começa desligada e, quando habilitada, só demonstra a existência de um anexo em ideia aprovada/implantada e dirige a pessoa ao **CIP autenticado**. Nesse aviso automático, o Telegram nunca recebe bytes, nomes de objetos, transcrição, nem URLs do Storage. O bucket permanece privado.
- Novos envios, mudanças de etapa, edição e movimentações recebem aviso genérico. Parecer, respostas e demais conteúdos nunca saem do sistema nesta fila. Alertas de anexos ainda não revisados não são emitidos.
- Opt-out, suspensão, retirada da empresa ou novo pareamento desautorizam itens pendentes. Uma requisição que já chegou ao Telegram não pode ser recolhida por este fluxo.
- 429 comprovado é repetido com espera limitada. Resposta ambígua não se repete. A interface mostra contadores de sucesso e atenção (janela de sete dias) sem expor chat, segredo ou conteúdo. Registros operacionais são retidos por até 14 dias. O CIP continua sendo a fonte principal.

## Envio excepcional de um arquivo real

Além do aviso com link, há um envio individual separado. Ele requer que a pessoa tenha habilitado **Aceitar cópia** para a empresa e continue com vínculo privado, acesso ativo à empresa e ao módulo. A empresa, a conversa e a versão do arquivo são revalidadas no processamento. Somente PDF, JPEG, PNG e WebP de até 5 MB são elegíveis; áudio, Office e outros formatos seguem pelo CIP.

No detalhe de uma ideia aprovada ou implantada, integre `ideaAlertReleaseFrame()` + `mountIdeaAlertRelease({db,ideaId,host,onDispose})` somente para Superadm, ou use as operações autenticadas `cip_idea_alert_document_options(p_idea)` e `cip_idea_alert_release_document(p_idea,p_object,p_user,p_confirm)`. O Superadm precisa selecionar exatamente um arquivo e um destinatário e confirmar que revisou a ausência de informação sensível ou restrita e autoriza aquela cópia. Não há envio em massa, arquivo automático, substituição por nova versão, ou reenvio após resultado ambíguo. Após o envio, Telegram terá uma cópia; `protect_content` não substitui a revisão humana nem permite revogação retroativa. Não usar para dados identificáveis de pacientes, credenciais, documentos pessoais ou arquivos sujeitos a sigilo.
