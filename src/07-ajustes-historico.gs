
/* ---- Ajustes manuais no histórico e no relatório (v22) ----
   Antes, o ajuste de carga evaporava no reset das 0h05 e o relatório
   de 7/30 dias, que lê o histórico arquivado, divergia da carga
   ajustada exibida no dia. Agora, ao arquivar o dia, os ajustes são
   gravados em AjustesHistorico com data, técnico, diferenças e
   motivo; o relatório soma os ajustes do período e mostra a linha
   "ajustes manuais", batendo com o que foi exibido em cada dia. */
var ABA_AJUSTES_HISTORICO = 'AjustesHistorico';
var COLUNAS_AJUSTES_HISTORICO = ['data', 'tecnico', 'ajuste_atend', 'ajuste_concl', 'motivo'];
function arquivarAjustesDoDia_(planilha, dataStr) {
  var ajustes = lerAjustesCarga_(planilha);
  var nomes = Object.keys(ajustes).filter(function (n) {
    return ajustes[n].atend || ajustes[n].concl;
  });
  if (!nomes.length) return 0;
  var aba = garantirAba_(planilha, ABA_AJUSTES_HISTORICO, COLUNAS_AJUSTES_HISTORICO);
  var valores = aba.getDataRange().getValues();
  var linhaPorChave = {};
  for (var i = 1; i < valores.length; i++) {
    linhaPorChave[String(valores[i][0]) + '|' + canonicoTecnico_(valores[i][1])] = i + 1;
  }
  nomes.forEach(function (nome) {
    var registro = [dataStr, nome, ajustes[nome].atend, ajustes[nome].concl,
      ajustes[nome].motivo || ''];
    var linha = linhaPorChave[dataStr + '|' + nome];
    if (linha) aba.getRange(linha, 1, 1, COLUNAS_AJUSTES_HISTORICO.length).setValues([registro]);
    else aba.appendRow(registro);
  });
  return nomes.length;
}
function aplicarAjustesRelatorio_(planilha, limite, porTecnico) {
  var aba = planilha.getSheetByName(ABA_AJUSTES_HISTORICO);
  var totalConcl = 0;
  if (aba && aba.getLastRow() > 1) {
    aba.getDataRange().getValues().slice(1).forEach(function (l) {
      var data = new Date(l[0] + 'T12:00:00');
      if (isNaN(data.getTime()) || data < limite) return;
      var nome = canonicoTecnico_(l[1]) || String(l[1] || '');
      var delta = Math.floor(Number(l[3]) || 0);
      if (!nome || !delta) return;
      if (!porTecnico[nome]) {
        porTecnico[nome] = { tecnico: nome, total: 0, concluidos: 0, slaVencido: 0 };
      }
      porTecnico[nome].concluidos = Math.max(0, porTecnico[nome].concluidos + delta);
      porTecnico[nome].ajusteManual = (porTecnico[nome].ajusteManual || 0) + delta;
      totalConcl += delta;
    });
  }
  // Ajustes de hoje ainda não arquivados também entram no relatório.
  var hoje = lerAjustesCarga_(planilha);
  Object.keys(hoje).forEach(function (nome) {
    var delta = hoje[nome].concl;
    if (!delta) return;
    if (!porTecnico[nome]) {
      porTecnico[nome] = { tecnico: nome, total: 0, concluidos: 0, slaVencido: 0 };
    }
    porTecnico[nome].concluidos = Math.max(0, porTecnico[nome].concluidos + delta);
    porTecnico[nome].ajusteManual = (porTecnico[nome].ajusteManual || 0) + delta;
    totalConcl += delta;
  });
  return { totalConcl: totalConcl };
}
