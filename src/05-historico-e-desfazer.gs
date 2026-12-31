
/* ---- Histórico da vez visível + desfazer última ação (v20) ----
   O histórico lê a aba VezHistorico (mais recentes primeiro).
   Desfazer cancela o último evento válido da vez e reconstrói a
   ordem repetindo os demais a partir da foto base: vale para clique
   errado (cheguei/saiu/correção) e também para assumida registrada
   por engano. O chamado continua com o técnico no GLPI; só o efeito
   na vez é desfeito, e a leitura seguinte não recria o giro porque o
   técnico do chamado não mudou. */
function obterHistoricoVez(limite) {
  var planilha = obterOuCriarPlanilha_();
  var aba = planilha.getSheetByName(CONFIG.ABA_VEZ_HISTORICO);
  if (!aba || aba.getLastRow() < 2) return [];
  var valores = valoresAba_(aba, 5, Math.min(Math.max(Number(limite) || 30, 1), 100));
  var max = Math.min(Math.max(Number(limite) || 30, 1), 100);
  var itens = [];
  for (var i = valores.length - 1; i >= 0 && itens.length < max; i--) {
    itens.push({
      quando: isoVez_(valores[i][0]),
      acao: String(valores[i][1] || ''),
      tecnico: String(valores[i][2] || ''),
      chamado: String(valores[i][3] || ''),
      detalhe: String(valores[i][4] || '')
    });
  }
  return itens;
}
function desfazerUltimaAcaoVez() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(5000)) throw new Error('Painel ocupado, tente de novo em alguns segundos.');
  try {
    var planilha = obterOuCriarPlanilha_();
    garantirAba_(planilha, CONFIG.ABA_VEZ, COLUNAS_VEZ);
    garantirAba_(planilha, CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
    var aba = abaVezEventos_(planilha);
    var valores = aba.getDataRange().getValues();
    for (var i = valores.length - 1; i >= 1; i--) {
      var tipo = String(valores[i][2] || '');
      if (tipo === 'base' || String(valores[i][6] || '') === 'sim') continue;
      var tecnico = String(valores[i][3] || '');
      var numero = String(valores[i][4] || '');
      aba.getRange(i + 1, 7).setValue('sim');
      var estado = reconstruirVez_(planilha);
      if (!estado) throw new Error('Não foi possível reconstruir a vez para desfazer.');
      salvarVez_(planilha, estado);
      registrarVezHistorico_(planilha, 'desfazer', tecnico, numero,
        'última ação da vez desfeita manualmente (' + tipo + (numero ? ', chamado ' + numero : '') + ')');
      var vez = montarVez_(estado);
      vez.versaoEstado = tocarEstado_();
      vez.desfeito = { tipo: tipo, tecnico: tecnico, chamado: numero };
      return vez;
    }
    throw new Error('Nada para desfazer: nenhuma ação da vez registrada ainda.');
  } finally {
    trava.releaseLock();
  }
}
