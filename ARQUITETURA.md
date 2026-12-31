# Arquitetura — controle de fila de chamados GLPI

Painel v39 + extensão v2.3.4, em uso real com equipe de 11 técnicos. Versão pública genericizada: Técnico 01–11, grupo `seu grupo tecnico`, chave/URL em placeholders.

## 1) Como foi moldado o banco de dados?
Google Sheets criado pelo próprio script, uma aba por responsabilidade:
- `Chamados`: foto atual da fila (número, título, categoria, prioridade, status, técnico, abertura, atualização, importado_em, sla_prazo, sla_progresso), chave pelo número sem duplicar.
- `Vez`: estado da vez dos 11 técnicos (estado, chegada, posição, crédito "já atendeu", posição de pausa).
- `VezEventos`: eventos da vez com foto base, para desfazer transferência via replay.
- `Historico` e `VezHistorico`: trilha de auditoria de chamados e da vez.
- `AjustesCarga`: ajuste manual da carga como diferença sobre a contagem automática.
- `HistoricoDiario` e `AjustesHistorico`: arquivo do dia para relatório de 7/30 dias.
Propriedades do script guardam ID da planilha, última leitura, versão do estado, pendência de leitura segura e trava do alimentador.

## 2) Como foi resolvida a parte de autenticação?
- Painel e envios: chave secreta no link (`?chave=...`) conferida no `doGet`/`doPost`; sem a chave, acesso negado. A chave real só existe no projeto publicado (placeholder `SUA_CHAVE_AQUI` aqui).
- GLPI: nenhuma senha guardada. A extensão lê a tela de quem já está logado.
- Limite conhecido: quem tem o link pode operar o painel pela equipe.

## 3) Como foram integrados os serviços externos?
- Sem API do GLPI: extensão Chromium lê o DOM da fila Não solucionado do grupo configurado a cada 30s, pagina quando o total exige (extras em cache por até 3 min), recarrega a aba líder a cada 2 min e envia JSON ao Apps Script pelo service worker.
- Alimentador único: trava no servidor com expiração; só uma aba/computador lê e envia, as demais esperam.
- Apps Script recebe, grava no Sheets, aplica as regras da vez e serve o painel; o painel consulta novidades a cada 10s (`estadoVersao`) e o estado completo a cada 60s.
- Importação opcional de CSV do GLPI via pasta do Drive.

## 4) Como foram tratados os erros?
- Leitura segura: desaparecimento só reconcilia na 2ª leitura seguida da mesma aba, confirmação por chamado; leitura parcial nunca marca concluído; fora de ordem não reconcilia; fila vazia real é completa desde a v2.3.4, ainda com 2 leituras.
- Lock único no `doPost`; ocupado retorna sem gravar pela metade e a extensão reenvia no ciclo seguinte.
- Freio automático com retries na extensão, um ciclo por vez, timeouts em toda chamada, debug no popup.
- Correção manual onde a automação pode errar: ajuste de carga, subir/descer, "É a vez dele", desfazer por replay.
- Painel mostra "última leitura há Xs" e alerta quando a tela do GLPI para de alimentar.

## 5) Como foi estruturado o projeto e por quê?
- `src/` com 8 módulos (painel/chamados, vez, alimentador único, eventos/transferência, histórico/desfazer, resumo/métricas, ajustes e leitura segura) porque o Apps Script publica um arquivo só: `node build.js` gera `apps-script/Code.gs`. Editar módulo, rodar build e testes, publicar o gerado.
- `extensao/` coleta, `apps-script/Index.html` apresenta (painel, modo TV, relatório), Sheets guarda. Sem servidor próprio porque a operação não tinha API nem hospedagem.
- `testes/rodar-todos.js`: valida sincronia do `Code.gs` e roda 6 suítes (123 verificações) fora do Apps Script.
- Regra da vez determinística: último a chegar atende primeiro, só o 1º gira ao assumir, fora da vez ganha crédito "já atendeu" e é pulado; sugestões nunca reordenam.

## 6) Como foi utilizada a IA dentro desse software?
Não há IA em produção: regras determinísticas (vez, crédito, SLA copiado do GLPI, leitura segura). IA foi usada no desenvolvimento, testes e documentação, com validação em operação real antes de promover versão. IA/base de conhecimento sobre chamados é visão futura dependente de API — não está no ar.
