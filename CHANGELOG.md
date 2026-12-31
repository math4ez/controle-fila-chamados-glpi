# Changelog — painel da fila GLPI

Histórico resumido e sanitizado (sem nomes, números de chamado nem dados da operação).

## Painel v39 + extensão v2.3.4 — 28/12/2026
- Versão em uso real com equipe de 11 técnicos: controle da vez completo (chegada invertida, giro só do 1º, crédito "já atendeu" com pulo, pausar/voltar, transferência/desfazer por replay), alimentador único, leitura segura e lock único no `doPost`.
- Extensão v2.3.4: fila vazia real ("Nenhum item encontrado" + 0 lidos/filtrados) passa a ser leitura completa; total aceita "Exibindo 0 a 0 de 0"; debug registra `filaVazia`, `filaVaziaConfirmada` e `totalNaFila`. Servidor segue exigindo 2 leituras seguidas antes de marcar sumidos como solucionados.
- Técnicos sincronizados entre servidor, painel e extensão; extensão sanitizada com placeholder de URL/chave e guarda contra envio sem configuração.
- Testes: 6 suítes, 123 verificações (`node testes/rodar-todos.js`), incluindo sincronia `src/` × `apps-script/Code.gs`.

## Leitura segura (v34–v39) — 22/12/2026
- Qualquer desaparecimento só reconcilia na 2ª leitura seguida da mesma aba, com confirmação por chamado (fila mexendo não zera o relógio dos primeiros).
- Leitura parcial nunca marca concluído; leitura fora de ordem não reconcilia; alimentador legado/concorrente não confirma desaparecimento.
- Performance: leitura limitada de abas, gravação só de linhas mudadas/em lote, sem histórico redundante por leitura.

## Alimentador único e modo leve (extensão v2.3.x)
- Identidade estável por perfil+aba, liderança com trava no servidor, leitura a cada 30s, recarga da aba líder a cada 2 min, paginação com cache, freio automático com retries e debug no popup.

## Base do painel
- Fila, carga por técnico, SLA copiado do GLPI com fallback por prioridade, alertas de alta prioridade, modo TV, relatório de 7/30 dias, arquivamento diário e exportação.
