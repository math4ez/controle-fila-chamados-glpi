# Controle de Fila de Chamados — Antônio Carlos

Painel de controle de fila de chamados de suporte N2, criado em 10/12/2026 para a operação do TRT1-RJ (grupo CONTRATADA > PRESENCIAL ANTONIO CARLOS), sem acesso à API do GLPI.

## O que é

Uma extensão de navegador lê a tela da fila do GLPI e envia os chamados para um painel em Google Apps Script, que mostra fila, carga por técnico, SLA, histórico diário e relatórios. O painel é somente leitura: o GLPI continua sendo a fonte da verdade.

## Como funciona

1. A página da fila do GLPI fica aberta e logada (pode ser em outra guia).
2. A extensão lê a tabela a cada **15 segundos**, recarrega a página a cada **5 minutos** e lê **todas as páginas** da fila (páginas extras só são buscadas de novo quando o total da fila mudar ou após 60s).
3. Os chamados são enviados ao Apps Script, gravados numa planilha do Google sem duplicar (chave: número do chamado) e exibidos no painel, que se atualiza a cada 10 segundos.
4. Todo dia às **0h05**, os chamados são arquivados na aba HistoricoDiario e o painel começa zerado.

## Regras

### Leitura
- Só lê a fila **Não solucionado** do grupo **CONTRATADA > PRESENCIAL ANTONIO CARLOS**. Outro grupo ou a fila dos solucionados: a tela é ignorada.
- Só aceita status **Novo** ou **Em atendimento (atribuído)**.
- Lê número, título, categoria, prioridade, status, técnico atribuído, abertura e última atualização.
- Na célula do técnico, o nome é texto solto e só o “i” de informação é um link: a extensão remove os links que são só o “i” e usa o texto completo da célula (nunca só o primeiro link), para não ler “i” como técnico e não perder o status quando a célula tem um link vazio/ícone. O título continua sem o código qTip/CDATA do GLPI (scripts removidos antes da leitura).
- O mapeamento de colunas casa pela frase mais longa contida no cabeçalho (ex.: “Atribuído - Técnico”), e a linha de cabeçalho é procurada na tabela, não assumida como a primeira linha.
- **Debug da leitura:** a cada envio, a extensão grava em `chrome.storage.local` (`debugFilaGlpi`) os cabeçalhos detectados, o mapa de colunas, os chamados lidos e os filtrados, e registra no console (`[FilaGLPI] debug`). O ícone da extensão mostra essa última leitura na seção “Última leitura (debug)”, com botão para copiar — use-a quando o painel não identificar um técnico: se o nome estiver vazio ali, o problema é a leitura da tela; se estiver ali mas não no painel, é o envio/planilha.
- Se alguma página da fila falhar na leitura, atualiza o que viu, mas **não marca nada como concluído** naquela leitura.
- A extensão avisa o painel a cada leitura; se passar de **2 minutos** sem leitura, o painel mostra alerta vermelho de tela sem atualizar.

### Contagem
- Chamado sem técnico entra em **aguardando**.
- Com técnico, só conta se for um dos 9 técnicos da Antônio Carlos: Leandro Soares de Almeida Ferreira, Matheus Lavra Brasil, Fábio de Araujo Luna, Renato da Silva Pereira, Marcus Vinicius Souza Santos, Guilherme de Oliveira Nunes, Victor Hugo de Carvalho Pereira, Jeane do Nascimento Baldez e Leandro Mario dos Santos Rodrigues.
- Quando o chamado some da tela após solucionado, conta **1 concluído** para o técnico, e a hora em que sumiu é a hora da solução.
- Chamado solucionado que volta para a fila aparece como **Reaberto**, fica no histórico e não duplica o concluído se sumir de novo.
- Parado sem técnico: aguardando há **4h ou mais**.
- Assumidos hoje usa a data da primeira entrada do chamado, que não é sobrescrita nas atualizações.

### SLA
- SLA copiado do GLPI: a extensão lê o prazo e o % da coluna “Tempo interno para solução + Progresso” (ex.: prazo 14-12-2026 11:02, 49%). O painel mostra só o % do GLPI, igual ao GLPI, e marca vencido depois do prazo. Sem % do GLPI, mostra o tempo restante; sem prazo no GLPI, usa a estimativa antiga: alta 30 min, média 240 min, seg–sex 7h–18h. Não há chamados de prioridade baixa nesta operação.

### Alertas de alta prioridade
- Chamado de **alta prioridade com SLA a partir de 80%** (ou vencido) sobe para o topo da lista, pisca em vermelho e ganha selo **URGENTE**.
- **Som no modo TV** (e com o botão “Som” no cabeçalho): 2 tons diferentes quando um chamado de alta prioridade cai na fila e 3 bipes quando um chamado de alta prioridade entra em risco (≥80%), no máximo 1 vez por minuto por chamado. O som só ativa após um clique, por exigência do navegador.
- O modo TV também mostra um banner vermelho com os chamados de alta prioridade em risco.

### Painel
- Cards: Aguardando, Em atendimento, Concluídos hoje e SLA vencido (layout igual aos prints do portfólio).
- Carga por técnico com em atendimento e concluídos, com barra de carga.
- Lista de chamados com busca, filtro por status e rolagem própria; colunas Número, Título, Status e SLA (tempo restante no formato 1h42 / 12min, ou “vencido”).
- Botões Atualizar, Modo TV, Exportar e Relatório; botão discreto **Novo dia (resetar)** no rodapé para zerar manualmente.
- **Modo TV**: tela cheia com gráfico de rosca (donut) com o total no centro e legenda (aguardando, em atendimento, concluídos hoje e SLA vencido) à esquerda e chamados por técnico com barras à direita, atualizando em tempo real.
- **Relatório da operação** em tela própria de 7 ou 30 dias: 4 cards (total no período, concluídos, SLA cumprido %, tempo médio), gráfico de chamados por dia, por técnico, horário de pico e categorias.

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

- Depende da tela do GLPI aberta e logada; mitigado com recarregamento a cada 5 minutos e alerta de tela congelada.
- Chamado que some da tela conta como concluído, mesmo se foi transferido de grupo ou excluído.
- Dados numa conta pessoal do Google; backup diário da planilha na pasta Backups do Drive, mantendo as últimas 30 cópias. Para virar ferramenta oficial, precisaria de API do GLPI e hospedagem própria.

## Arquivos do projeto

- Link do painel e zip da extensão: pasta `projeto-fila-glpi` (atualizar os dois a cada mudança).
- Código do Apps Script: `Code.gs` e `Index-html.txt` na mesma pasta.
- Extensão: pasta `extensao-glpi-fila` (Chrome, Edge, Brave e Opera).

## Links

- Painel: ver `link-do-painel.txt` nesta pasta (link com chave).
- Editor do Google Apps Script: https://script.google.com/home/projects/1aOhcIu5IIDOu0rFSIlPYGFgCn7w5pcW4DZxuwHCbZUUS8DS0xkeugMeu/edit

## Correção 11/12/2026 (extensão v1.2.0)

- A célula do técnico no GLPI vem com o tooltip completo; a extensão agora procura o nome permitido dentro do texto e usa o nome canônico da lista. Sem ele, fica só o primeiro nome, sem iniciais, usuário, e-mail ou localização.
- Título sem o "Carregando..." do tooltip.
- Chamado "Em atendimento (atribuído)" sem técnico fica em atendimento, não em aguardando (aguardando só para status Novo). Painel e extensão atualizados para essa regra.
- Paginação: os links "start=" da tela são de ordenação, não de paginação; a extensão só busca outras páginas quando o "Exibindo 1 a X de Y" indica que há mais chamados que os da página atual.
