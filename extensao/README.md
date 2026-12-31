# Extensão Fila GLPI — v2.3.4 (modo leve)

Alimenta o painel de controle da fila com controle da vez. Lê a tela do GLPI já logada; nenhuma senha é guardada ou enviada.

## Instalar
1. Carregue esta pasta em `chrome://extensions` com o modo desenvolvedor ligado ("Carregar sem compactação").
2. Abra o popup e cole a URL do Apps Script publicado com a chave (`.../exec?chave=...`), confira intervalo (30s) e a lista de técnicos, e salve. Sem URL configurada, a extensão não envia nada.
3. Configure o grupo em `GRUPO_GLPI_NORMALIZADO` no `content.js` (nome normalizado: minúsculas, sem acentos) igual ao `grupoGlpiNormalizado` do `config.json` da raiz.
4. Abra a fila **Não solucionado** do seu grupo no GLPI e recarregue a página.

## Comportamento
- Leitura a cada 30s, recarga da aba líder a cada 2 min, paginação quando o total exige.
- **Alimentador único:** só uma aba/computador envia; as demais esperam. Nunca deixe duas extensões ativas na mesma tela do GLPI.
- Fila vazia real é enviada como leitura completa confirmada; o servidor ainda exige 2 leituras seguidas antes de concluir chamados sumidos.
- O popup mostra a última leitura (debug) com `completo`, `filaVaziaConfirmada` e totais — não compartilhe o debug fora da equipe, ele pode conter a URL com a chave.
