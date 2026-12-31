# Controle de Fila de Chamados — GLPI

Painel de controle da fila de chamados de suporte N2, em uso real com uma equipe de 11 técnicos, criado sem acesso à API do GLPI. Versão atual: **painel v39 + extensão v2.3.4**.

> Esta versão pública é **genericizada e sanitizada**: técnicos viraram Técnico 01–11, o grupo virou `seu grupo tecnico` (configurável) e chave/URL são placeholders (`SUA_CHAVE_AQUI`, `URL_DO_SEU_APPS_SCRIPT`). O painel real é privado, com acesso por chave no link — por isso **não há demo pública**. Os prints abaixo são da **interface real** do painel, renderizada com dados de exemplo anonimizados.

### Painel principal
![Interface real do painel principal com dados de exemplo: indicadores, vez de atender, chamados com SLA e carga por técnico](docs/prints/painel-glpi-principal.webp)

### Automação da vez
![Detalhe da vez com dados de exemplo: próximo destacado, já atendeu com previsão de pulo, pausado e quem ainda não chegou](docs/prints/painel-glpi-vez.webp)

### Gerenciar equipe
![Gerenciar equipe e histórico da vez, interface real com dados de exemplo](docs/prints/painel-glpi-equipe.webp)

### Modo TV
![Modo TV com dados de exemplo: próximo a atender, sequência, alerta de SLA, donut do dia e chamados por técnico](docs/prints/painel-glpi-tv.webp)

### Relatório de 7 dias
![Relatório de 7 dias com dados de exemplo: totais, SLA cumprido, tempo médio, chamados por dia, pico e por técnico](docs/prints/painel-glpi-relatorio.webp)

## O que faz

Uma extensão Chromium lê a tela da fila do GLPI a cada **30 segundos** e alimenta um painel em Google Apps Script + Sheets: aguardando, em atendimento, concluídos hoje, SLA vencido, carga por técnico, lista de chamados, modo TV, relatório de 7/30 dias e — o coração do projeto — o **controle da vez** da equipe. O GLPI continua sendo a fonte da verdade; o painel nunca escreve no GLPI.

## Regra da vez

- **Último a chegar atende primeiro** (`Cheguei` entra em 1º), para equilibrar o dia com quem chegou cedo.
- Só o **1º da vez**, ao assumir um chamado, gira para o fim; a ordem dos demais não muda.
- Quem assume **fora da vez** mantém a posição e ganha crédito **“já atendeu”**; ao chegar em 1º, é pulado automaticamente, consumindo o crédito.
- **Pausar/Voltar** guarda e restaura a posição; transferência e **Desfazer** reconstroem a fila por replay de eventos.
- Sugestões/previsões nunca reordenam a vez.

## Confiabilidade da leitura

- **Alimentador único:** só uma aba/computador alimenta o painel (trava com expiração no servidor); as demais esperam sem pesar no GLPI. Nunca deixe duas extensões ativas na mesma tela.
- **Leitura segura:** chamado que some da tela só vira concluído na **2ª leitura seguida** da mesma aba (confirmação por chamado). Leitura parcial nunca marca concluído; leitura fora de ordem não reconcilia.
- **Fila vazia real** (“Nenhum item encontrado” + 0 lidos) é leitura completa desde a extensão v2.3.4, ainda sujeita às 2 leituras.
- Lock único no `doPost`, freio automático com retries na extensão e debug no popup (`completo`, `filaVaziaConfirmada`, `totalNaFila`).

## Estrutura

- `src/` — 8 módulos do servidor (fonte para edição); `node build.js` gera `apps-script/Code.gs`.
- `apps-script/` — `Code.gs` gerado + `Index.html` (painel, modo TV, relatório), prontos para colar no Apps Script.
- `extensao/` — extensão Chromium alimentadora (content script, service worker, popup).
- `testes/` — 6 suítes, **123 verificações**: `node testes/rodar-todos.js` valida a sincronia `src/` × `Code.gs` e roda tudo.
- `config.json` — versões, grupo e lista de técnicos de referência. `docs/DOCUMENTACAO.md` e `ARQUITETURA.md` detalham regras e desenho.

## Como adaptar

1. Crie um projeto no Google Apps Script, cole `apps-script/Code.gs` e `apps-script/Index.html` (arquivo HTML chamado `Index`).
2. Troque `SUA_CHAVE_AQUI` no `CONFIG` por uma chave secreta sua, ajuste pasta/planilha se quiser e publique como aplicativo da Web.
3. Configure sua equipe e seu grupo: lista de técnicos em `config.json`, `src/02-vez.gs`, `apps-script/Index.html`, `extensao/content.js` e `extensao/popup.js`; grupo normalizado em `GRUPO_GLPI_NORMALIZADO` (`extensao/content.js`) e `grupoGlpiNormalizado` (`config.json`). Rode `node build.js` e `node testes/rodar-todos.js` depois de editar `src/`.
4. Carregue `extensao/` em `chrome://extensions` (modo desenvolvedor), cole no popup a URL publicada com `?chave=...` e deixe a fila **Não solucionado** do seu grupo aberta e logada.

Respeite as regras internas da sua organização sobre extensões e envio de dados. Não use com dados reais sem autorização.

## As seis perguntas

### 1) Como foi moldado o banco de dados?
Google Sheets criado pelo próprio script, uma aba por responsabilidade: `Chamados` (foto atual, chave pelo número, com SLA prazo/progresso), `Vez` e `VezEventos` (estado e eventos da vez, com replay para desfazer), `Historico`/`VezHistorico` (auditoria), `AjustesCarga` (ajuste manual como diferença sobre a contagem automática), `Importacoes` e `HistoricoDiario`/`AjustesHistorico` (arquivo do dia para relatórios). Propriedades do script guardam ID da planilha, última leitura, versão do estado e trava do alimentador.

### 2) Como foi resolvida a parte de autenticação?
Painel e envios da extensão exigem a chave secreta no link (`?chave=...`), conferida no Apps Script; sem ela, acesso negado. Nenhuma senha do GLPI é guardada: a extensão lê a tela de quem já está logado. Limite conhecido: quem tem o link pode operar o painel pela equipe.

### 3) Como foram integrados os serviços externos?
Sem API do GLPI: a extensão lê o DOM da fila no navegador a cada 30s (paginação quando necessário, recarga da aba líder a cada 2 min) e envia JSON ao Apps Script pelo service worker. O Apps Script grava no Sheets, aplica as regras da vez e serve o painel, que consulta novidades a cada 10s. Também há importação de CSV do GLPI via pasta do Drive.

### 4) Como foram tratados os erros?
Leitura segura com confirmação em 2 leituras por chamado; parcial nunca conclui; fora de ordem não reconcilia; lock único no `doPost` retornando “ocupado” sem gravar pela metade; alimentador único contra abas concorrentes; freio/retries e debug na extensão; correção manual onde a automação pode errar (ajuste de carga, subir/descer, “É a vez dele”, desfazer).

### 5) Como foi estruturado o projeto e por quê?
Três peças sem servidor próprio: extensão Chromium (coleta), Apps Script (regras + painel) e Sheets (dados) — porque a operação não tinha API nem hospedagem. O servidor é editado em 8 módulos em `src/` e concatenado em um `Code.gs` único, que é o formato que o Apps Script publica; testes rodam fora do Apps Script com Node.

### 6) Como foi utilizada a IA dentro desse software?
Não há IA em produção: é automação determinística e regra de negócio (vez, crédito, SLA copiado do GLPI). IA foi usada no desenvolvimento, testes e documentação, com validação em operação real antes de promover versão. Base de conhecimento/IA sobre os chamados é visão futura, dependente de acesso à API — não está no ar.

## Limitações conhecidas

- Depende da tela do GLPI aberta e logada numa aba; mitigado com recarga automática e alerta de leitura velha.
- Chamado que some da fila conta como concluído mesmo se foi transferido de grupo ou excluído (confirmado em 2 leituras).
- Dados numa conta Google; para virar ferramenta oficial, precisaria de API do GLPI e hospedagem própria.
- Sem demo pública: o painel real contém dados da operação e fica atrás da chave.

## Direitos

© 2026 Matheus Brasil. Todos os direitos reservados. Código disponibilizado apenas para visualização no portfólio; não é permitido copiar, usar, modificar ou redistribuir sem autorização prévia. Sem licença de uso.
