# Extensão Fila GLPI

Lê a tabela de chamados da tela do GLPI e envia para o painel no Google Apps Script.

## Instalar no Chrome ou Edge

1. Descompacte o pacote.
2. Abra `chrome://extensions` ou `edge://extensions`.
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta `extensao-glpi-fila`.
5. Abra a fila de chamados no GLPI e deixe a página aberta.
6. Clique no ícone da extensão e confira a URL do Apps Script.
7. Para contar só os técnicos da Antônio Carlos, escreva um nome por linha, igual aparece no GLPI.
8. Salve e recarregue a página do GLPI.

## Como funciona

- A extensão procura uma tabela com coluna de número/ID do chamado.
- Lê título, categoria, prioridade, status, técnico, abertura e atualização quando essas colunas aparecem.
- Envia para o Apps Script a cada 15 segundos, ou no intervalo configurado (mínimo 10s).
- Só envia de novo quando a tabela muda.
- Chamados sem técnico continuam aparecendo na fila aguardando.

## Limites

- A página do GLPI precisa ficar aberta e logada.
- Só enxerga os chamados visíveis na tela/busca atual. Se a fila tiver paginação, configure a busca para mostrar os chamados desejados.
- Respeite as regras internas sobre extensão de navegador e envio de dados para o Google. Não use com dados reais sem autorização.
