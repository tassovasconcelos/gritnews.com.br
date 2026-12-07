# Triagem assistida da Doquita

A triagem é **manual, interna e sujeita à revisão humana**. Um gestor, diretor ou superadministrador com acesso ao módulo e à empresa abre o painel da ideia, autoriza o processamento de título/descrição e, opcionalmente, dos anexos permitidos. Não solicitar análise automática de registros sensíveis, dados de pacientes ou credenciais.

A interface distingue solicitada, em análise, pronta para revisão, precisa de revisão e registro revisado. O rascunho separa proposta e benefício, viabilidade preliminar, evidências, lacunas, riscos, evolução, critérios e próximo passo. Se a transcrição ou leitura do anexo não foi confirmada, não se conclui viabilidade e a interface mantém o registro manual como alternativa. Sem anexos, a análise usa só o texto autorizado.

O comando **Registrar análise revisada** exige texto revisado e confirmação humana, verifica o acesso e a revisão da ideia no servidor e grava apenas em **análise interna**. Não envia Telegram, não notifica autores ou diretoria, não aprova e não muda a etapa. O worker de áudio legado, configurado separadamente, não é alterado ou acionado por esse painel. Não executar novamente trabalhos legados durante esta publicação.

## Ativação por ambiente

1. Aplicar a migração de workflow `20261207140000_cip_idea_workflow.sql` antes de `20261207141000_cip_doquita_idea_analysis.sql`.
2. Implantar a Edge Function `cip-doquita-idea-analysis` com verificação do usuário (ela valida o JWT com Supabase Auth mesmo quando a borda não valida esta classe de token).
3. Configurar `OPENAI_API_KEY` como segredo somente do servidor, com orçamento e política de dados habilitados. Configurar `CIP_IDEA_AI_ENABLED=true` exclusivamente quando o ambiente e o tratamento de dados estiverem autorizados. A origem padrão é `https://cip.gritnews.com.br`; outros ambientes exigem `CIP_IDEA_AI_ORIGIN` explícita. Sem a flag/segredo, não há solicitação ao provedor.
4. Publicar o JS com o painel e conferir autorização, arquivos e privacidade usando uma ideia e anexos inteiramente sintéticos antes de atender dados reais.

O processador utiliza PDFs, DOCX, imagens, ou transcrição de áudio com até dois anexos e 8 MB somados. O resultado armazenado é apenas o rascunho estruturado; o novo painel não armazena a transcrição integral. O valor `store:false` da chamada de resumo não substitui os controles de dados e retenção da conta do provedor. Limites, indisponibilidade ou retorno inconclusivo não fazem disparos nem retentativas automáticas.

Validação local: `node --test apps/cip-pro-360/ideas-intelligence.test.mjs`. A validação sintética de SQL em `qa/ideas-intelligence-postgres.test.mjs` recebe o módulo PGlite pelo ambiente `CIP_PGLITE_MODULE`.
