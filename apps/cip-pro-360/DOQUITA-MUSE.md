# Muse Spark no Doquita · Central de Ideias

O piloto de texto usa a Meta Model API oficial, modelo muse-spark-1.3. Não usa a conta do Meta AI pessoal nem credenciais de mídia social. O motor não recebe ferramentas, dados de Telegram, arquivos, imagens ou áudios. Anexos seguem no CIP, sem mudança no processo de autorização e revisão.

## Ativar

1. Um administrador cria uma chave no projeto corporativo no [Meta Model API](https://dev.meta.ai/docs/authentication). Confirme as permissões, política de uso de dados e limites de cobrança. Nunca compartilhe a chave no chat, em código ou em logs.
2. No [painel de segredos das Edge Functions do CIP](https://supabase.com/dashboard/project/pcrwtoddavpvkaxwtstc/functions/secrets), adicione somente `CIP_MUSE_API_KEY`. Não substitua a chave do bot nem a do provedor anterior.
3. A equipe de implantação roda o teste autorizado `synthetic-muse`. Ele usa apenas um texto fictício, não lê ideias nem envia ao Telegram. Só após retorno positivo deve ativar o seletor privado. A presença da chave, por si só, não liga Muse.
4. Com Muse ativo, alertas privados habilitados usam Muse em texto permitido. Se falhar, seguem com prévia local identificada como sem IA, ou apenas link protegido. Não há troca silenciosa para outro provedor. O parecer solicitado no CIP trata o resultado como rascunho interno.

Voz, leitura de documentos e o roteamento de outros comandos do bot não migram nesta etapa. Conteúdo identificado como sensível continua no CIP. Nenhuma chave sai do servidor.
