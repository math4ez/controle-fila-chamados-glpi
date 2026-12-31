# Documentação — Controle de Fila de Chamados GLPI

Painel v39 + extensão v2.3.4, em uso real com equipe de 11 técnicos. Esta versão pública é genericizada: Técnico 01–11, grupo `seu grupo tecnico`, chave/URL em placeholders. Painel real privado, sem demo pública; prints com dados fictícios em `docs/prints/`.

## Como funciona
1. A fila **Não solucionado** do grupo configurado fica aberta e logada numa aba do navegador.
2. A extensão lê a tabela a cada **30 segundos**, recarrega a aba líder a cada **2 minutos** e busca páginas extras quando o total da fila exige (cache de até 3 min). Só uma aba/computador alimenta (**alimentador único**).
3. O Apps Script valida a chave, aplica lock e leitura segura, grava no Sheets sem duplicar (chave: número do chamado), aplica as regras da vez e serve o painel, que consulta novidades a cada 10s.
4. Na virada do dia, chamados e ajustes são arquivados e o painel começa zerado.

## Regras de leitura e contagem
- Só status **Novo** ou **Em atendimento (atribuído)** do grupo configurado; chamado com técnico fora da lista configurada não conta na carga da equipe.
- Sem técnico em status Novo: **aguardando**. Em atendimento sem técnico continua em atendimento.
- Chamado que some da tela só vira **concluído** após confirmação em **2 leituras seguidas** da mesma aba; leitura parcial nunca conclui. Fila vazia real é leitura completa (v2.3.4), ainda com 2 leituras.
- SLA copiado do GLPI (prazo e %); sem prazo, estimativa alta 30 min / média 240 min em horário útil. Alta prioridade com SLA ≥ 80% ou vencido ganha destaque URGENTE e alerta opcional.

## Regra da vez
- **Último a chegar atende primeiro**; só o **1º**, ao assumir, gira para o fim.
- Assumir **fora da vez** mantém a posição e gera crédito **"já atendeu"**; em 1º, o técnico é pulado consumindo o crédito.
- **Pausar/Voltar** preserva posição, chegada e créditos. Transferência e **Desfazer** reconstroem a fila por replay de `VezEventos`.
- Previsão de distribuição, equilíbrio e radar são leituras visuais: nunca reordenam a vez.

## Painel
Cards de aguardando/em atendimento/concluídos/SLA vencido, vez da equipe, carga por técnico, lista com busca e filtro, modo TV, relatório de 7/30 dias, exportação CSV e resumo do dia. Correções manuais: ajuste de carga, subir/descer na vez, "É a vez dele", desfazer e reset do dia.

## As seis perguntas
1. **Como foi moldado o banco de dados?** Sheets com abas `Chamados`, `Vez`, `VezEventos`, `Historico`, `VezHistorico`, `AjustesCarga`, `Importacoes`, `HistoricoDiario` e `AjustesHistorico`; propriedades do script guardam trava, última leitura e versão do estado.
2. **Como foi resolvida a autenticação?** Chave secreta no link para painel e envios; sessão do GLPI é a do técnico logado, sem senha guardada.
3. **Como foram integrados os serviços externos?** Sem API do GLPI: extensão lê o DOM da fila e envia JSON ao Apps Script; Sheets guarda; CSV via Drive é importação opcional.
4. **Como foram tratados os erros?** Leitura segura em 2 leituras, parcial sem concluir, fora de ordem sem reconciliar, lock único, alimentador único, freio/retries, debug no popup e correções manuais auditáveis.
5. **Como foi estruturado o projeto e por quê?** Extensão coleta, Apps Script decide e apresenta, Sheets guarda — sem servidor próprio. Servidor em 8 módulos `src/` gerando um `Code.gs`; 6 suítes/123 verificações com Node.
6. **Como foi utilizada a IA dentro desse software?** Não há IA em produção; automação determinística e regra de negócio. IA apoiou desenvolvimento/testes/documentação.

## Limitações
Depende da tela do GLPI aberta e logada; sumir da fila conta como concluído mesmo em transferência de grupo/exclusão (após 2 leituras); dados numa conta Google; quem tem o link opera o painel. Ferramenta oficial exigiria API do GLPI e hospedagem própria.

## Direitos
© 2026 Matheus Brasil. Todos os direitos reservados, sem licença de uso/cópia/modificação/redistribuição sem autorização prévia.
