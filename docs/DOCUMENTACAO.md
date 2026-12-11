# Controle de Fila de Chamados

Painel de controle de fila de chamados de suporte N2, criado em 10/12/2026 para uma operação real de suporte N2 no TRT1-RJ, sem acesso à API do GLPI.

## O que é

Uma extensão de navegador lê a tela da fila do GLPI e envia os chamados para um painel em Google Apps Script, que mostra fila, carga por técnico, SLA, histórico diário e relatórios. O painel é somente leitura: o GLPI continua sendo a fonte da verdade.

## Como funciona

1. A página da fila do GLPI fica aberta e logada (pode ser em outra guia).
2. A extensão lê a tabela a cada **5 segundos**, recarrega a página a cada **1 minuto** e lê **todas as páginas** da fila.
3. Os chamados são enviados ao Apps Script, gravados numa planilha do Google sem duplicar (chave: número do chamado) e exibidos no painel, que se atualiza a cada 15 segundos.
4. Todo dia às **0h05**, os chamados são arquivados na aba HistoricoDiario e o painel começa zerado.

## Regras

### Leitura
- Só lê a fila **Não solucionado** do grupo **SEU GRUPO TÉCNICO**. Outro grupo ou a fila dos solucionados: a tela é ignorada.
- Só aceita status **Novo** ou **Em atendimento (atribuído)**.
- Lê número, título, categoria, prioridade, status, técnico atribuído, abertura, última atualização e o SLA da coluna “Tempo interno para solução + progresso”.
- Se alguma página da fila falhar na leitura, atualiza o que viu, mas **não marca nada como concluído** naquela leitura.
- A extensão avisa o painel a cada leitura; se passar de **2 minutos** sem leitura, o painel mostra alerta vermelho de tela sem atualizar.

### Contagem
- Chamado sem técnico entra em **aguardando**.
- Com técnico, só conta se o nome estiver na lista configurada na extensão (nesta versão pública: Técnico 1, Técnico 2 e Técnico 3 como exemplos).
- Quando o chamado some da tela após solucionado, conta **1 concluído** para o técnico, e a hora em que sumiu é a hora da solução.
- Chamado solucionado que volta para a fila aparece como **Reaberto**, fica no histórico e não duplica o concluído se sumir de novo.
- Parado sem técnico: aguardando há **4h ou mais**.
- Assumidos hoje usa a data da primeira entrada do chamado, que não é sobrescrita nas atualizações.

### SLA
- O SLA é **copiado do GLPI**, da coluna “Tempo interno para solução + progresso”: a extensão lê o texto como aparece no GLPI (ex.: data/hora limite) e o painel mostra esse texto como está, sincronizado com o GLPI. O card de SLA vencido e o filtro só de vencidos usam essa informação do GLPI (data limite passada ou texto “vencido”).
- Se o GLPI não informar o SLA de um chamado, o painel mostra um cálculo **estimado** — prioridade alta 30 minutos, média 240 minutos, contando só segunda a sexta, das 7h às 18h — marcado com “(estimado)”. Não há chamados de prioridade baixa nesta operação. O relatório usa o SLA do GLPI quando existe e o estimado como fallback.

### Painel
- Cards: Aguardando, Em atendimento, Concluídos hoje, Parados sem técnico, SLA vencido e Técnicos ativos.
- Carga por técnico com em atendimento, assumidos e concluídos.
- Lista de chamados com busca, filtro por status e rolagem própria.
- Exportar CSV e botão **Novo dia (resetar)** para zerar manualmente.
- **Modo TV**: tela cheia com números grandes, gráfico de pizza colorido (aguardando, em atendimento, concluídos hoje e SLA vencido) à esquerda e chamados por técnico à direita, atualizando em tempo real.
- **Relatório da operação** de 7 ou 30 dias: total, concluídos por técnico, SLA cumprido/vencido, tempo médio até concluir, categorias, horário de pico e gráfico de chamados por dia.

### Histórico
- Arquivamento diário às 0h05 na aba **HistoricoDiario**, com trava e sem duplicar o mesmo chamado no mesmo dia.
- A planilha funciona como banco simples: dá para filtrar por dia/técnico e exportar CSV.

### Segurança
- Painel e envios da extensão exigem uma **chave no link**. Sem ela, o painel mostra “Acesso negado” e os envios são recusados.
- Compartilhar o link com chave só com quem deve ver o painel.

## As seis perguntas

1. **Como foi moldado o banco de dados?** Planilha do Google com abas Chamados, Historico, Importacoes e HistoricoDiario. Cada chamado é uma linha, chave pelo número, sem duplicar. O histórico diário guarda um registro por chamado por dia.
2. **Como foi resolvida a parte de autenticação?** Sem login de usuário no painel: acesso por chave secreta no link, exigida tanto para abrir o painel quanto para a extensão enviar dados. A sessão do GLPI é a do próprio técnico, na tela aberta.
3. **Como foram integrados os serviços externos?** Sem API do GLPI (sem acesso): a extensão lê a tela da fila no navegador e envia os dados ao Apps Script. Também aceita CSV exportado do GLPI salvo numa pasta do Drive, importado a cada 1 minuto.
4. **Como foram tratados os erros?** Leitura incompleta de páginas não marca concluídos; alerta de tela congelada após 2 minutos sem leitura; arquivamento com trava e deduplicação; reabertos marcados sem duplicar concluído; chave inválida recusa acesso e envios.
5. **Como foi estruturado o projeto e por quê?** Três peças simples e baratas: extensão Chromium (leitura), Apps Script (regras e painel) e planilha (dados). Sem servidor próprio, porque a operação não tinha acesso à API nem infraestrutura para hospedar.
6. **Como foi utilizada a IA dentro desse software?** Não há IA no software: é automação e regra de negócio. A IA foi usada no desenvolvimento, não na operação.

## Limitações conhecidas

- Depende da tela do GLPI aberta e logada; mitigado com recarregamento a cada 1 minuto e alerta de tela congelada.
- Chamado que some da tela conta como concluído, mesmo se foi transferido de grupo ou excluído.
- Dados numa conta pessoal do Google; backup diário da planilha na pasta Backups do Drive, mantendo as últimas 30 cópias. Para virar ferramenta oficial, precisaria de API do GLPI e hospedagem própria.

## Arquivos do projeto

- Nesta versão pública, chave, URL do painel e nomes reais foram substituídos por placeholders.
- Código do Apps Script: pasta `apps-script/` (`Code.gs` e `Index.html`).
- Extensão: pasta `extensao/` (Chrome, Edge, Brave e Opera).

