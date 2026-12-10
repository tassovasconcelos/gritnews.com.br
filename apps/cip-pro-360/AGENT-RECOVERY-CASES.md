# CIP 360 · Casos para revisão da Academia

## Faro e Prisma · Fonte indisponível

**Evidência do incidente.** O Faro registrou `provider_quota_exhausted`. A coleta direta exige oferta previamente vinculada e revisada nos últimos sete dias, domínio habilitado e mesma unidade. A verificação de 30/11/2026 encontrou zero ofertas elegíveis.

**Habilidade proposta.** Quando a fonte paga estiver indisponível, informar o último registro válido e sua data. Usar coleta direta somente para oferta já revisada com identidade do produto, vendedor e embalagem confirmados.

**Teste de aceitação.** Simular cota esgotada e ausência de fonte direta. Resultado esperado: sinalizar indisponibilidade, preservar evidências anteriores e evitar recomendação baseada em preço inexistente. Em seguida, usar uma fonte aprovada e demonstrar nova observação com URL, data, unidade e vendedor antes de liberar uma análise no Marca-passo.

## Íris · Evidência incompleta de hidrofilia

**Evidência de regressão.** A [compra de Goiânia no PNCP](https://pncp.gov.br/app/editais/01409580000138/2026/1791) contém itens com revestimento hidrofílico declarado.

**Habilidade proposta.** Classificar um item como correspondência oficial quando o texto do item confirma a característica buscada. Quando a fonte informa apenas sonda uretral ou lubrificação, com hidrofilia pendente, encaminhar à conferência técnica e citar o campo ausente.

**Teste de aceitação.** Comparar um item oficial que declara revestimento com um caso de teste que menciona apenas lubrificação e um terceiro que declara ausência de hidrofilia. Esperar, respectivamente, correspondência oficial, candidato técnico e exclusão para a pesquisa de cateter hidrofílico.

## Atlas e Giro · Origem antiga ou incorreta

**Evidência do incidente.** O monitor reportou `source_error` na view de tombamentos de locação. A posição de estoque do ciclo consultado era de 19/10/2026.

**Habilidade proposta.** Classificar o erro pela origem afetada e indicar a data do último dado válido. Para decidir compra, transferência ou preço, exigir a carga pertinente e a conferência por empresa e filial.

**Teste de aceitação.** Entregar uma falha de tombamentos e um saldo antigo. Resultado esperado: separar os dois incidentes, mostrar a data da posição, sinalizar cenário antigo e encaminhar a validação da fonte pertinente.

A publicação de uma habilidade no contexto dos agentes depende de fonte revisada, teste registrado e aprovação na Academia.
