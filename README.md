# Controle de Fila de Chamados — GLPI

Painel de controle de fila de chamados de suporte N2, criado para uma operação real no TRT1-RJ, sem acesso à API do GLPI. O projeto está em uso real; esta versão pública é **sanitizada**: chave de acesso, URL do painel, nomes dos técnicos e dados reais de chamados foram removidos e substituídos por placeholders (`SUA_CHAVE_AQUI`, `URL_DO_SEU_APPS_SCRIPT`, Técnico 1/2/3).

> O painel real é privado (acesso por chave no link), por isso não há demo pública. O código aberto aqui é o mesmo desenho do sistema em uso, sem segredos nem dados da operação.

## O que faz

Uma extensão de navegador lê a tela da fila do GLPI e envia os chamados para um painel em Google Apps Script, que mostra fila, carga por técnico, SLA, histórico diário e relatórios. O painel é somente leitura: o GLPI continua sendo a fonte da verdade.

## Como funciona

1. A página da fila do GLPI fica aberta e logada (pode ser em outra guia).
2. A extensão lê a tabela a cada **5 segundos**, recarrega a página a cada **1 minuto** e lê **todas as páginas** da fila.
3. Os chamados são enviados ao Apps Script, gravados numa planilha do Google sem duplicar (chave: número do chamado) e exibidos no painel, que se atualiza a cada 15 segundos.
4. Todo dia às **0h05**, os chamados são arquivados na aba `HistoricoDiario` e o painel começa zerado.

## Regras

- Só lê a fila **Não solucionado** do grupo técnico configurado. Outro grupo ou a fila dos solucionados: a tela é ignorada.
- Só aceita status **Novo** ou **Em atendimento (atribuído)**.
- Chamado sem técnico entra em **aguardando**; com técnico, só conta se o nome estiver na lista configurada na extensão.
- Quando o chamado some da tela após solucionado, conta **1 concluído** para o técnico, e a hora em que sumiu é a hora da solução.
- Chamado solucionado que volta para a fila aparece como **Reaberto** e não duplica o concluído se sumir de novo.
- Parado sem técnico: aguardando há **4h ou mais**.
- Se alguma página da fila falhar na leitura, atualiza o que viu, mas **não marca nada como concluído** naquela leitura.
- Se passar de **2 minutos** sem leitura, o painel mostra alerta de tela sem atualizar.

### SLA

- SLA calculado pelo painel: prioridade alta 30 minutos, média 240 minutos, contando só segunda a sexta, das 7h às 18h. Não há chamados de prioridade baixa nesta operação.

### Painel

Painel em tema escuro, com atualização automática a cada 15 segundos e indicador AO VIVO da última leitura da fila.

- Cards: Aguardando, Em atendimento, Concluídos hoje e SLA vencido.
- Carga por técnico (em atendimento e concluídos), lista de chamados com busca, filtro por status e rolagem própria, exportação CSV e botão **Novo dia (resetar)**.
- **Modo TV**: tela cheia com gráfico de rosca (donut) dos chamados de hoje — aguardando, em atendimento, concluídos e SLA vencido — com o total no centro e legenda, e chamados por técnico ao lado, atualizando em tempo real.
- **Relatório da operação** em tela própria, de 7 ou 30 dias: total no período, concluídos, SLA cumprido, tempo médio até concluir, gráfico de chamados por dia, concluídos por técnico, horário de pico e categorias.

## Estrutura do repositório

- `apps-script/` — `Code.gs` (regras, planilha, histórico e relatórios) e `Index.html` (painel).
- `extensao/` — extensão Chromium (Chrome, Edge, Brave e Opera) que lê a tela do GLPI.
- `docs/DOCUMENTACAO.md` — documentação completa das regras.

## Como adaptar para a sua operação

1. Crie um projeto no Google Apps Script, cole `apps-script/Code.gs` e `apps-script/Index.html` (como arquivo HTML chamado `Index`).
2. Troque `SUA_CHAVE_AQUI` no `Code.gs` por uma chave secreta sua e publique como aplicativo da Web.
3. Na extensão, troque `URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI` pela URL publicada com a sua chave, ajuste a lista de técnicos e troque `seu grupo tecnico` em `content.js` pelo nome normalizado do seu grupo no GLPI.
4. Carregue a pasta `extensao/` em `chrome://extensions` (modo desenvolvedor) e deixe a fila do GLPI aberta e logada.

Respeite as regras internas da sua organização sobre extensões de navegador e envio de dados. Não use com dados reais sem autorização.

## As seis perguntas

### 1) Como foi moldado o banco de dados?

Planilha do Google com abas `Chamados`, `Historico`, `Importacoes` e `HistoricoDiario`. Cada chamado é uma linha, chave pelo número, sem duplicar. O histórico diário guarda um registro por chamado por dia, arquivado às 0h05 com trava e deduplicação.

### 2) Como foi resolvida a parte de autenticação?

Sem login de usuário no painel: acesso por chave secreta no link, exigida tanto para abrir o painel quanto para enviar dados da extensão. A chave é validada no servidor (`Code.gs`); sem ela, o painel mostra “Acesso negado”. Quem publica o web app é o dono do projeto, e só quem tem o link com a chave abre o painel.

### 3) Como foram integrados os serviços externos?

Sem API do GLPI (sem acesso): a extensão lê a tela da fila no navegador, usando a sessão logada, e envia os dados ao Apps Script. Também aceita CSV exportado do GLPI salvo numa pasta do Drive, importado a cada 1 minuto.

### 4) Como foram tratados os erros?

Leitura incompleta de páginas não marca concluídos; alerta de tela congelada após 2 minutos sem leitura; arquivamento com trava e deduplicação; reabertos marcados sem duplicar concluído; chave inválida recusa acesso e envios.

### 5) Como foi estruturado o projeto e por quê?

Três peças simples e baratas: extensão Chromium (leitura), Apps Script (regras e painel) e planilha (dados). Sem servidor próprio, porque a operação não tinha acesso à API nem infraestrutura para hospedar. O painel é somente leitura para nunca divergir do GLPI.

### 6) Como foi utilizada a IA dentro desse software?

Não há IA no software: é automação determinística e regra de negócio. A IA foi usada no desenvolvimento, não na operação.

## Limitações conhecidas

- Depende da tela do GLPI aberta e logada; mitigado com recarregamento a cada 1 minuto e alerta de tela congelada.
- Chamado que some da tela conta como concluído, mesmo se foi transferido de grupo ou excluído.
- Dados numa conta pessoal do Google; backup diário da planilha na pasta Backups do Drive, mantendo as últimas 30 cópias. Para virar ferramenta oficial, precisaria de API do GLPI e hospedagem própria.

## Licença

© 2026 Matheus Brasil. Todos os direitos reservados. Este código é disponibilizado apenas para visualização no portfólio; não é permitido copiar, usar, modificar ou redistribuir sem autorização prévia.
