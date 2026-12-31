
/* ---- Tempo até assumir + resumo do fim do dia (v21) ----
   Tempo até assumir: da abertura do chamado até o registro da
   assumida no histórico da vez (giro/fora_da_vez/assumiu_sem_vez),
   só assumidas de hoje com abertura conhecida. É a espera real do
   usuário até alguém da equipe pegar o chamado.
   Resumo do fim do dia: e-mail para o dono do painel às 18h em dias
   úteis (gatilho instalado por instalarResumoDiario), com botão
   manual no painel para enviar na hora. */
function tempoAteAssumir_(planilha, chamados) {
  var aberturaPorNumero = {};
  (chamados || []).forEach(function (c) {
    if (c.numero && c.abertura) aberturaPorNumero[String(c.numero)] = new Date(c.abertura);
  });
  var aba = planilha.getSheetByName(CONFIG.ABA_VEZ_HISTORICO);
  if (!aba || aba.getLastRow() < 2) return { mediaMin: null, qtd: 0 };
  var valores = valoresAba_(aba, 5, 3000);
  var soma = 0, qtd = 0, vistos = {};
  for (var i = 0; i < valores.length; i++) {
    var acao = String(valores[i][1] || '');
    if (acao !== 'giro' && acao !== 'fora_da_vez' && acao !== 'assumiu_sem_vez') continue;
    var numero = String(valores[i][3] || '');
    if (!numero || vistos[numero] || !ehHoje_(valores[i][0])) continue;
    var abertura = aberturaPorNumero[numero];
    if (!abertura || isNaN(abertura.getTime())) continue;
    var minutos = (new Date(valores[i][0]) - abertura) / 60000;
    if (minutos < 0 || minutos > 60 * 24) continue;
    vistos[numero] = true;
    soma += minutos;
    qtd++;
  }
  return { mediaMin: qtd ? Math.round(soma / qtd) : null, qtd: qtd };
}
function montarResumoFimDoDia_() {
  var estado = obterEstado();
  var r = estado.resumo;
  var hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy');
  var linhas = [
    'Resumo da fila de chamados — ' + hoje,
    '',
    'Aguardando: ' + r.aguardando,
    'Em atendimento: ' + r.emAtendimento,
    'Concluídos hoje: ' + r.concluidosHoje,
    'SLA vencido: ' + (estado.chamados || []).filter(function (c) {
      return c.sla_prazo && new Date(c.sla_prazo) < new Date() &&
        !ehConcluido_(normalizar_(c.status));
    }).length,
    'Tempo médio até assumir: ' + (r.tempoAssumir && r.tempoAssumir.mediaMin != null
      ? r.tempoAssumir.mediaMin + ' min (' + r.tempoAssumir.qtd + ' chamados assumidos hoje)'
      : 'sem assumidas registradas hoje'),
    'Próximo da vez: ' + ((estado.vez && estado.vez.proximo) || 'ninguém na vez'),
    '',
    'Carga por técnico (atendendo/concluídos):'
  ];
  (estado.porTecnico || []).forEach(function (t) {
    linhas.push('- ' + t.tecnico + ': ' + t.emAtendimento + '/' + t.concluidosHoje +
      (t.ajusteManual ? ' (ajustado na mão)' : ''));
  });
  linhas.push('', 'Painel da fila GLPI (v39). Resumo automático das 18h em dias úteis.');
  return { assunto: 'Resumo da fila de chamados — ' + hoje +
    ' (' + r.concluidosHoje + ' concluídos)', corpo: linhas.join('\n') };
}
function enviarResumoFimDoDia(manual) {
  var dia = new Date().getDay();
  if (!manual && (dia === 0 || dia === 6)) return { enviado: false, motivo: 'fim de semana' };
  var resumo = montarResumoFimDoDia_();
  var destinatario = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail(destinatario, resumo.assunto, resumo.corpo);
  return { enviado: true, destinatario: destinatario, assunto: resumo.assunto };
}
function instalarResumoDiario() {
  ScriptApp.getProjectTriggers().forEach(function (g) {
    if (g.getHandlerFunction() === 'enviarResumoFimDoDia') ScriptApp.deleteTrigger(g);
  });
  ScriptApp.newTrigger('enviarResumoFimDoDia').timeBased()
    .everyDays(1).atHour(18).nearMinute(0).create();
  return { instalado: true, horario: '18h em dias úteis' };
}
