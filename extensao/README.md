# Extensão Fila GLPI

Lê a tabela de chamados da tela do GLPI e envia para o painel no Google Apps Script.

## Instalar no Chrome ou Edge

1. Descompacte o pacote.
2. Abra `chrome://extensions` ou `edge://extensions`.
3. Ative o **Modo do desenvolvedor**.
4. Clique em **Carregar sem compactação** e selecione a pasta `extensao`.
5. Abra a fila de chamados no GLPI e deixe a página aberta.
6. Clique no ícone da extensão e troque `URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI` pela URL do seu Apps Script com a sua chave.
7. Para contar só os técnicos da sua equipe, escreva um nome por linha, igual aparece no GLPI.
8. Salve e recarregue a página do GLPI.

## Como funciona

- A extensão procura uma tabela com coluna de número/ID do chamado.
- Lê título, categoria, prioridade, status, técnico, abertura e atualização quando essas colunas aparecem.
- Lê a fila a cada 15 segundos, recarrega a página a cada 1 minuto e lê todas as páginas da fila.
- Só envia de novo quando a tabela muda.
- Chamados sem técnico continuam aparecendo na fila aguardando.

## Limites

- A página do GLPI precisa ficar aberta e logada.
- Se alguma página da fila falhar na leitura, o painel atualiza o que viu sem marcar nada como concluído naquela leitura.
- Respeite as regras internas sobre extensão de navegador e envio de dados para o Google. Não use com dados reais sem autorização.

- Antes de usar, troque `seu grupo tecnico` em `content.js` pelo nome normalizado do seu grupo técnico no GLPI e ajuste a lista de técnicos.
