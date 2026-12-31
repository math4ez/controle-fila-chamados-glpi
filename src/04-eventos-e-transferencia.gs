/* ---- Transferência de chamado desfaz o efeito na vez ----
   Cada ação da vez (cheguei/saiu/voltou/correção/assumir) vira um
   evento na aba VezEventos, a partir de uma foto inicial (base) do
   estado. Quando um chamado troca de técnico, o evento "assumir" de
   quem estava antes é cancelado e a vez é reconstruída repetindo os
   demais eventos: o efeito da assumida errada some (giro ou crédito
   "já atendeu") e só fica o efeito de quem assumiu de verdade, mesmo
   que outras coisas tenham acontecido no meio. Chamado reaberto não
   desfaz nada: a assumida anterior foi concluída de verdade.
   Assumida anterior a esta versão (sem evento gravado): reversão
   simplificada pelo histórico — crédito "já atendeu" é retirado, ou
   quem tinha girado para o fim volta para a frente. É uma aproximação:
   se muita coisa mudou depois da assumida antiga, a posição exata de
   antes não é recuperável. Daqui para frente, com eventos, é exata.
   As duas funções abaixo substituem as definições anteriores de
   girarVezPorAssumidos_ e acaoVez_ (no Apps Script vale a última). */
var COLUNAS_VEZ_EVENTOS = ['id', 'quando', 'tipo', 'tecnico', 'numero', 'detalhe', 'cancelado'];
function abaVezEventos_(planilha) {
  return garantirAba_(planilha, 'VezEventos', COLUNAS_VEZ_EVENTOS);
}
function garantirBaseVez_(planilha, estadoAntes) {
  var aba = abaVezEventos_(planilha);
  if (aba.getLastRow() > 1) return;
  aba.appendRow(['base', new Date(), 'base', '', '', JSON.stringify(estadoAntes), '']);
}
function registrarEventoVez_(planilha, tipo, tecnico, numero, detalhe) {
  abaVezEventos_(planilha).appendRow([
    Date.now() + '-' + Math.random().toString(36).slice(2, 8),
    new Date(), tipo, tecnico || '', numero || '', detalhe || '', ''
  ]);
}
function vezDesfazerLegado_(estado, tecnico, tipoEfeito) {
  var pos = estado.ordem.indexOf(tecnico);
  if (tipoEfeito === 'fora_da_vez' && creditoVez_(estado, tecnico) > 0) {
    estado.detalhes[tecnico].credito = creditoVez_(estado, tecnico) - 1;
    return;
  }
  if ((tipoEfeito === 'giro' || tipoEfeito === 'fora_da_vez') && pos > 0) {
    estado.ordem.splice(pos, 1);
    estado.ordem.unshift(tecnico);
  }
}
function aplicarEventoVez_(estado, tipo, tecnico, detalhe, quando) {
  if (tipo === 'cheguei') return vezChegar_(estado, tecnico, quando);
  if (tipo === 'voltou') return vezVoltar_(estado, tecnico, quando);
  if (tipo === 'saiu') return vezSair_(estado, tecnico, quando);
  if (tipo === 'correcao') { vezMover_(estado, tecnico, detalhe, quando); return vezPularCreditos_(estado); }
  if (tipo === 'reversao_legado') { vezDesfazerLegado_(estado, tecnico, detalhe); return vezPularCreditos_(estado); }
  return [];
}
function reconstruirVez_(planilha) {
  var valores = abaVezEventos_(planilha).getDataRange().getValues();
  var estado = null;
  for (var i = 1; i < valores.length; i++) {
    var tipo = String(valores[i][2] || '');
    if (tipo === 'base') { estado = JSON.parse(valores[i][5]); continue; }
    if (!estado || String(valores[i][6] || '') === 'sim') continue;
    var tecnico = String(valores[i][3] || '');
    var detalhe = String(valores[i][5] || '');
    if (tipo === 'assumir') vezAssumir_(estado, tecnico, valores[i][1]);
    else aplicarEventoVez_(estado, tipo, tecnico, detalhe, valores[i][1]);
  }
  return estado;
}
function tipoEfeitoLegado_(planilha, tecnico, numero) {
  var aba = planilha.getSheetByName(CONFIG.ABA_VEZ_HISTORICO);
  if (!aba || aba.getLastRow() < 2) return '';
  var valores = valoresAba_(aba, 5, 2000);
  for (var i = valores.length - 1; i >= 0; i--) {
    var acao = String(valores[i][1] || '');
    if ((acao === 'giro' || acao === 'fora_da_vez' || acao === 'assumiu_sem_vez') &&
        String(valores[i][2] || '') === tecnico &&
        String(valores[i][3] || '') === String(numero)) return acao;
  }
  return '';
}
function desfazerAssumidaTransferida_(planilha, estado, g, origem) {
  garantirBaseVez_(planilha, estado);
  var aba = abaVezEventos_(planilha);
  var valores = aba.getDataRange().getValues();
  for (var i = valores.length - 1; i >= 1; i--) {
    if (String(valores[i][2] || '') === 'assumir' &&
        String(valores[i][3] || '') === g.transferidoDe &&
        String(valores[i][4] || '') === String(g.numero) &&
        String(valores[i][6] || '') !== 'sim') {
      aba.getRange(i + 1, 7).setValue('sim');
      var reconstruido = reconstruirVez_(planilha);
      registrarVezHistorico_(planilha, 'transferencia_desfeita', g.transferidoDe, g.numero,
        'chamado transferido para ' + (g.tecnico || 'sem técnico') + '; efeito da assumida anterior desfeito (' + (origem || '') + ')');
      return reconstruido || estado;
    }
  }
  var tipo = tipoEfeitoLegado_(planilha, g.transferidoDe, g.numero);
  if (tipo && tipo !== 'assumiu_sem_vez') {
    registrarEventoVez_(planilha, 'reversao_legado', g.transferidoDe, g.numero, tipo);
    vezDesfazerLegado_(estado, g.transferidoDe, tipo);
    vezPularCreditos_(estado);
    registrarVezHistorico_(planilha, 'transferencia_desfeita', g.transferidoDe, g.numero,
      'chamado transferido para ' + (g.tecnico || 'sem técnico') + '; efeito anterior (' + tipo + ') revertido de forma simplificada, assumida anterior ao registro de eventos (' + (origem || '') + ')');
  } else {
    registrarVezHistorico_(planilha, 'transferencia_sem_efeito', g.transferidoDe, g.numero,
      'chamado transferido para ' + (g.tecnico || 'sem técnico') + '; assumida anterior não tinha efeito na vez para desfazer (' + (origem || '') + ')');
  }
  return estado;
}
function girarVezPorAssumidos_(planilha, giros, origem, semTrava) {
  var trava = null;
  if (!semTrava) {
    trava = LockService.getScriptLock();
    if (!trava.tryLock(5000)) return; // correcao manual no painel cobre
  }
  try {
    var estado = estadoVezAtual_(planilha);
    var agora = new Date();
    giros.forEach(function (g) {
      if (g.transferidoDe) estado = desfazerAssumidaTransferida_(planilha, estado, g, origem);
      if (!g.tecnico) return;
      garantirBaseVez_(planilha, estado);
      registrarEventoVez_(planilha, 'assumir', g.tecnico, g.numero, g.reaberto ? 'reaberto' : '');
      var r = vezAssumir_(estado, g.tecnico, agora);
      var prefixo = g.reaberto ? 'chamado reaberto assumido; ' : (g.transferidoDe ? 'chamado transferido de ' + g.transferidoDe + '; ' : '');
      if (r.tipo === 'giro') registrarVezHistorico_(planilha, 'giro', g.tecnico, g.numero, prefixo + 'era o 1º da vez; foi para o fim (' + (origem || '') + ')');
      else if (r.tipo === 'fora_da_vez') registrarVezHistorico_(planilha, 'fora_da_vez', g.tecnico, g.numero, prefixo + 'assumiu fora da vez na posição ' + r.posicao + '; ordem mantida, crédito já atendeu = ' + r.credito + ' (' + (origem || '') + ')');
      else registrarVezHistorico_(planilha, 'assumiu_sem_vez', g.tecnico, g.numero, prefixo + 'assumiu sem estar na vez; não entrou na vez nem ganhou crédito (' + (origem || '') + ')');
      r.pulos.forEach(function (nome) { registrarVezHistorico_(planilha, 'pulo_automatico', nome, g.numero, 'já tinha atendido fora da vez; pulado para o fim, crédito consumido (' + (origem || '') + ')'); });
    });
    salvarVez_(planilha, estado);
  } finally {
    if (trava) trava.releaseLock();
  }
}
function acaoVez_(tecnico, acao, detalheAcao) {
  var canonico = canonicoTecnico_(tecnico);
  if (!canonico) throw new Error('Técnico não reconhecido: ' + tecnico);
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(5000)) throw new Error('Painel ocupado, tente de novo em alguns segundos.');
  try {
    var planilha = obterOuCriarPlanilha_();
    garantirAba_(planilha, CONFIG.ABA_VEZ, COLUNAS_VEZ);
    garantirAba_(planilha, CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
    var estado = estadoVezAtual_(planilha);
    garantirBaseVez_(planilha, estado);
    var agora = new Date();
    var pulos = [];
    if (acao === 'cheguei') pulos = vezChegar_(estado, canonico, agora);
    else if (acao === 'voltou') pulos = vezVoltar_(estado, canonico, agora);
    else if (acao === 'saiu') pulos = vezSair_(estado, canonico, agora);
    else if (!vezMover_(estado, canonico, detalheAcao, agora)) throw new Error('Só dá para corrigir a ordem de quem está na vez.');
    else pulos = vezPularCreditos_(estado);
    registrarEventoVez_(planilha, acao === 'correcao' ? 'correcao' : acao, canonico, '', detalheAcao || '');
    salvarVez_(planilha, estado);
    registrarVezHistorico_(planilha, acao, canonico, '', detalheAcao || '');
    pulos.forEach(function (nome) { registrarVezHistorico_(planilha, 'pulo_automatico', nome, '', 'já tinha atendido fora da vez; pulado para o fim, crédito consumido'); });
    var vez = montarVez_(estado);
    vez.versaoEstado = tocarEstado_();
    return vez;
  } finally {
    trava.releaseLock();
  }
}
