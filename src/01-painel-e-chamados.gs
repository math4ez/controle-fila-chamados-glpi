var CONFIG = {
  NOME_PASTA_DRIVE: 'Fila GLPI',
  NOME_PLANILHA: 'Controle de Fila de Chamados',
  ABA_CHAMADOS: 'Chamados',
  ABA_HISTORICO: 'Historico',
  ABA_IMPORTACOES: 'Importacoes',
  ABA_VEZ: 'Vez',
  ABA_VEZ_HISTORICO: 'VezHistorico',
  HORAS_ALERTA_PARADO: 4,
  CHAVE: 'SUA_CHAVE_AQUI'
};
var COLUNAS = [
  'numero', 'titulo', 'categoria', 'prioridade', 'status',
  'tecnico', 'abertura', 'atualizacao', 'importado_em',
  'sla_prazo', 'sla_progresso'
];

/* v36 performance: leitura limitada as colunas usadas e, quando pedido,
   so a cauda da aba. getDataRange() numa aba que ja teve milhares de
   linhas (Historico/VezHistorico/Chamados apos clearContent) devolve
   a dimensao inteira e era o gargalo do 'tempo maximo excedido'. */
function valoresAba_(aba, cols, cauda) {
  if (!aba) return [];
  var ultima = aba.getLastRow();
  if (ultima < 1) return [];
  var inicio = 1;
  if (cauda && ultima > cauda + 1) inicio = ultima - cauda;
  var linhas = ultima - inicio + 1;
  if (aba.getRange) return aba.getRange(inicio, 1, linhas, cols).getValues();
  return aba.getDataRange().getValues();
}

function doGet(e) {
  if (!e || !e.parameter || e.parameter.chave !== CONFIG.CHAVE) {
    return HtmlService.createHtmlOutput('Acesso negado. Use o link com a chave do painel.');
  }
  if (e.parameter.acao === 'alimentador') {
    var r = reivindicarAlimentador_(e.parameter.id);
    if (r.lider) PropertiesService.getScriptProperties().setProperty('ultimaLeitura', new Date().toISOString());
    return jsonSaida_({
      ok: true,
      lider: r.lider,
      espera: !r.lider,
      expiraEmSegundos: r.expiraEmSegundos || 0
    });
  }
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Controle de Fila de Chamados')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function configurar() {
  var pasta = obterOuCriarPasta_();
  var planilha = obterOuCriarPlanilha_();
  garantirAbas_(planilha);
  ScriptApp.getProjectTriggers().forEach(function (g) {
    if (g.getHandlerFunction() === 'importarCsvsDaPasta') ScriptApp.deleteTrigger(g);
  });
  ScriptApp.newTrigger('importarCsvsDaPasta').timeBased().everyMinutes(1).create();
  return {
    pasta: pasta.getName(),
    planilha: planilha.getName(),
    urlPlanilha: planilha.getUrl()
  };
}

function importarCsvsDaPasta() {
  var pasta = obterOuCriarPasta_();
  var planilha = obterOuCriarPlanilha_();
  garantirAbas_(planilha);
  var importacoes = lerImportacoes_(planilha);
  var arquivos = pasta.getFilesByType(MimeType.CSV);
  var novos = 0, atualizados = 0, processados = 0;
  while (arquivos.hasNext()) {
    var arquivo = arquivos.next();
    var chave = arquivo.getId() + '|' + arquivo.getLastUpdated().getTime();
    if (importacoes[chave]) continue;
    var chamados = lerCsvGlpi_(arquivo.getBlob().getDataAsString('UTF-8'));
    var resultado = gravarChamados_(planilha, chamados, arquivo.getName());
    registrarImportacao_(planilha, arquivo, chamados.length, resultado);
    novos += resultado.novos;
    atualizados += resultado.atualizados;
    processados++;
  }
  if (processados) tocarEstado_();
  return {
    arquivosProcessados: processados,
    novos: novos,
    atualizados: atualizados,
    em: new Date().toISOString()
  };
}

function minutosUteis_(inicio, fim) {
  if (!inicio || !fim || fim <= inicio) return 0;
  var total = 0;
  var dia = new Date(inicio);
  dia.setHours(0, 0, 0, 0);
  while (dia <= fim) {
    var dow = dia.getDay();
    if (dow >= 1 && dow <= 5) {
      var ini = new Date(dia);
      ini.setHours(7, 0, 0, 0);
      var fimDia = new Date(dia);
      fimDia.setHours(18, 0, 0, 0);
      var a = Math.max(inicio.getTime(), ini.getTime());
      var b = Math.min(fim.getTime(), fimDia.getTime());
      if (b > a) total += (b - a) / 60000;
    }
    dia.setDate(dia.getDate() + 1);
  }
  return total;
}

/* Versão do estado: sobe a cada mudança gravada; o painel manda a versão
   que já tem e o servidor responde 'sem mudança' sem reler a planilha. */
function versaoEstado_() {
  return PropertiesService.getScriptProperties().getProperty('estadoVersao') || '0';
}

function tocarEstado_() {
  var p = PropertiesService.getScriptProperties();
  var v = String((Number(p.getProperty('estadoVersao')) || 0) + 1);
  p.setProperty('estadoVersao', v);
  return v;
}

function obterEstado() {
  var planilha = obterOuCriarPlanilha_();
  garantirViradaDia_(planilha);
  garantirAba_(planilha, CONFIG.ABA_CHAMADOS, COLUNAS);
  var chamados = lerChamados_(planilha);
  var agora = new Date();
  var porTecnico = {};
  var aguardando = 0, emAtendimento = 0, concluidosHoje = 0, parados = 0;

  chamados.forEach(function (c) {
    var status = normalizar_(c.status);
    var tecnico = String(c.tecnico || '').trim();
    var abertura = c.abertura ? new Date(c.abertura) : null;
    var horas = abertura ? (agora - abertura) / 36e5 : 0;
    c.horasEspera = Math.round(horas * 10) / 10;
    c.minutosUteis = abertura ? minutosUteis_(abertura, agora) : 0;
    c.parado = !tecnico && horas >= CONFIG.HORAS_ALERTA_PARADO && !ehConcluido_(status);
    if (c.parado) parados++;
    var reaberto = String(c.categoria || '').indexOf('[reaberto]') >= 0;

    if (ehConcluido_(status)) {
      if (ehHoje_(c.atualizacao || c.importado_em) && !reaberto) concluidosHoje++;
    } else if (tecnico) {
      emAtendimento++;
    } else {
      aguardando++;
    }

    if (tecnico) {
      if (!porTecnico[tecnico]) {
        porTecnico[tecnico] = { tecnico: tecnico, emAtendimento: 0, assumidosHoje: 0, concluidosHoje: 0 };
      }
      if (!ehConcluido_(status)) porTecnico[tecnico].emAtendimento++;
      if (ehHoje_(c.importado_em)) porTecnico[tecnico].assumidosHoje++;
      if (ehConcluido_(status) && ehHoje_(c.atualizacao || c.importado_em) && !reaberto) {
        porTecnico[tecnico].concluidosHoje++;
      }
    }
  });

  aplicarAjustesCarga_(planilha, porTecnico);
  var somaAtend = 0, somaConcl = 0, ativos = 0;
  Object.keys(porTecnico).forEach(function (k) {
    somaAtend += porTecnico[k].emAtendimento;
    somaConcl += porTecnico[k].concluidosHoje;
    if (porTecnico[k].emAtendimento + porTecnico[k].concluidosHoje > 0) ativos++;
  });
  emAtendimento = somaAtend;
  concluidosHoje = somaConcl;

  return {
    diag: {
      totalLidos: chamados.length,
      diaPainel: PropertiesService.getScriptProperties().getProperty('diaPainel')
    },
    versao: versaoEstado_(),
    atualizadoEm: agora.toISOString(),
    ultimaLeitura: PropertiesService.getScriptProperties().getProperty('ultimaLeitura'),
    resumo: {
      aguardando: aguardando,
      emAtendimento: emAtendimento,
      concluidosHoje: concluidosHoje,
      parados: parados,
      tecnicosAtivos: ativos,
      tempoAssumir: tempoAteAssumir_(planilha, chamados)
    },
    porTecnico: Object.keys(porTecnico).map(function (k) { return porTecnico[k]; }).sort(function (a, b) {
      return b.emAtendimento - a.emAtendimento ||
        b.concluidosHoje - a.concluidosHoje ||
        a.tecnico.localeCompare(b.tecnico);
    }),
    chamados: chamados.sort(function (a, b) { return b.horasEspera - a.horasEspera; }),
    vez: (function () {
      var v = lerVez_(planilha);
      delete v._estado;
      return v;
    })()
  };
}

/* Ajuste manual da carga por técnico: quando a automação erra a contagem,
   o operador corrige na mão no painel. Guardamos a diferença (ajuste) em
   relação ao que a automação contou, numa aba própria; o ajuste vale para
   o dia e é limpo no reset. Para desfazer, basta voltar o número para o
   valor que a automação contou. */
var ABA_AJUSTES_CARGA = 'AjustesCarga';
var COLUNAS_AJUSTES_CARGA = ['tecnico', 'ajuste_atend', 'ajuste_concl', 'atualizado_em', 'motivo'];

function lerAjustesCarga_(planilha) {
  var aba = garantirAba_(planilha, ABA_AJUSTES_CARGA, COLUNAS_AJUSTES_CARGA);
  var ajustes = {};
  if (aba.getLastRow() > 1) {
    valoresAba_(aba, COLUNAS_AJUSTES_CARGA.length).slice(1).forEach(function (l) {
      var nome = canonicoTecnico_(l[0]);
      if (nome) {
        ajustes[nome] = {
          atend: Math.floor(Number(l[1]) || 0),
          concl: Math.floor(Number(l[2]) || 0),
          motivo: String(l[4] || '')
        };
      }
    });
  }
  return ajustes;
}

function aplicarAjustesCarga_(planilha, porTecnico) {
  var ajustes = lerAjustesCarga_(planilha);
  TECNICOS.forEach(function (nome) {
    if (!porTecnico[nome]) {
      porTecnico[nome] = { tecnico: nome, emAtendimento: 0, assumidosHoje: 0, concluidosHoje: 0 };
    }
  });
  Object.keys(porTecnico).forEach(function (nome) {
    var t = porTecnico[nome];
    t.atendAutomacao = t.emAtendimento;
    t.conclAutomacao = t.concluidosHoje;
    var aj = ajustes[nome];
    t.ajusteManual = !!(aj && (aj.atend || aj.concl));
    if (aj) {
      t.emAtendimento = Math.max(0, t.emAtendimento + aj.atend);
      t.concluidosHoje = Math.max(0, t.concluidosHoje + aj.concl);
    }
  });
}

function ajustarCarga(tecnico, atendDesejado, conclDesejado, motivo) {
  var canonico = canonicoTecnico_(tecnico);
  if (!canonico) throw new Error('Técnico não reconhecido: ' + tecnico);
  var atend = Math.floor(Number(atendDesejado));
  var concl = Math.floor(Number(conclDesejado));
  if (isNaN(atend) || isNaN(concl) || atend < 0 || concl < 0 || atend > 999 || concl > 999) {
    throw new Error('Números inválidos para o ajuste.');
  }
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(30000)) throw new Error('Painel ocupado, tente de novo em alguns segundos.');
  try {
    var planilha = obterOuCriarPlanilha_();
    garantirAba_(planilha, CONFIG.ABA_CHAMADOS, COLUNAS);
    var derivadoAtend = 0, derivadoConcl = 0;
    lerChamados_(planilha).forEach(function (c) {
      if (canonicoTecnico_(c.tecnico) !== canonico) return;
      var status = normalizar_(c.status);
      var reaberto = String(c.categoria || '').indexOf('[reaberto]') >= 0;
      if (ehConcluido_(status)) {
        if (ehHoje_(c.atualizacao || c.importado_em) && !reaberto) derivadoConcl++;
      } else {
        derivadoAtend++;
      }
    });
    var aba = garantirAba_(planilha, ABA_AJUSTES_CARGA, COLUNAS_AJUSTES_CARGA);
    var linha = 0;
    if (aba.getLastRow() > 1) {
      var valores = aba.getDataRange().getValues();
      for (var i = 1; i < valores.length; i++) {
        if (canonicoTecnico_(valores[i][0]) === canonico) {
          linha = i + 1;
          break;
        }
      }
    }
    var registro = [
      canonico,
      atend - derivadoAtend,
      concl - derivadoConcl,
      new Date(),
      String(motivo || '').slice(0, 200)
    ];
    if (linha) aba.getRange(linha, 1, 1, COLUNAS_AJUSTES_CARGA.length).setValues([registro]);
    else aba.appendRow(registro);
    registrarVezHistorico_(
      planilha,
      'ajuste_carga',
      canonico,
      '',
      'atend. ' + derivadoAtend + ' -> ' + atend +
        '; concl. ' + derivadoConcl + ' -> ' + concl +
        (motivo ? '; motivo: ' + motivo : '')
    );
    tocarEstado_();
    return obterEstado();
  } finally {
    trava.releaseLock();
  }
}

function obterEstadoComLeitura(versaoCliente) {
  var versao = versaoEstado_();
  var ultimaLeitura = PropertiesService.getScriptProperties().getProperty('ultimaLeitura');
  if (versaoCliente != null && String(versaoCliente) === versao) {
    return {
      semMudanca: true,
      versao: versao,
      ultimaLeitura: ultimaLeitura,
      atualizadoEm: new Date().toISOString()
    };
  }
  var estado = obterEstado();
  estado.ultimaLeitura = ultimaLeitura;
  return estado;
}

function doPost(e) {
  var dados = JSON.parse(e.postData.contents || '{}');
  if (!e || !e.parameter || e.parameter.chave !== CONFIG.CHAVE) {
    return jsonSaida_({ ok: false, erro: 'chave invalida' });
  }
  var travaAlimentador = reivindicarAlimentador_(dados.alimentadorId);
  if (!travaAlimentador.lider) {
    return jsonSaida_({
      ok: false,
      espera: true,
      expiraEmSegundos: travaAlimentador.expiraEmSegundos || 0
    });
  }
  PropertiesService.getScriptProperties().setProperty('ultimaLeitura', new Date().toISOString());
  if (dados.heartbeat) {
    return jsonSaida_({ ok: true, heartbeat: true });
  }

  var chamados = (dados.chamados || []).map(function (c) {
    return {
      numero: String(c.numero || '').replace(/\D/g, ''),
      titulo: c.titulo || '',
      categoria: c.categoria || '',
      prioridade: c.prioridade || '',
      status: c.status || 'Novo',
      tecnico: c.tecnico || '',
      abertura: converterData_(c.abertura),
      atualizacao: converterData_(c.atualizacao),
      sla_prazo: c.slaPrazo ? new Date(c.slaPrazo) : '',
      sla_progresso: c.slaProgresso == null ? '' : c.slaProgresso
    };
  }).filter(function (c) { return c.numero; });

  var planilha = obterOuCriarPlanilha_();
  garantirViradaDia_(planilha);

  var trava = LockService.getScriptLock();
  if (!trava.tryLock(5000)) {
    return jsonSaida_({ ok: false, ocupado: true });
  }
  try {
    garantirAba_(planilha, CONFIG.ABA_CHAMADOS, COLUNAS);
    garantirAba_(planilha, CONFIG.ABA_HISTORICO, ['quando', 'numero', 'acao', 'tecnico', 'origem']);
    var valoresChamados = valoresAba_(planilha.getSheetByName(CONFIG.ABA_CHAMADOS), COLUNAS.length);
    var foraDeOrdem = leituraForaDeOrdem_(dados);
    var avaliacao = foraDeOrdem
      ? { reconciliar: false, suspeito: true, desaparecidos: 0, abertosAntes: 0, motivo: 'leitura fora de ordem ignorada na reconciliacao' }
      : avaliarSnapshot_(planilha, chamados, dados, valoresChamados);
    var resultado = gravarChamados_(planilha, chamados, dados.origem || 'extensao-glpi', valoresChamados, true);
    if (avaliacao.reconciliar) {
      reconciliarSnapshot_(planilha, chamados, valoresChamados, avaliacao.confirmados);
    }
    SpreadsheetApp.flush();
    var diagAba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
    var diagTotal = lerChamados_(planilha).length;
    tocarEstado_();
    return jsonSaida_({
      ok: true,
      diag: {
        ultimaLinha: diagAba.getLastRow(),
        totalApos: diagTotal,
        diaPainel: PropertiesService.getScriptProperties().getProperty('diaPainel')
      },
      recebidos: chamados.length,
      novos: resultado.novos,
      atualizados: resultado.atualizados,
      reconciliado: !!avaliacao.reconciliar,
      suspeito: !!avaliacao.suspeito,
      desaparecidos: avaliacao.desaparecidos,
      abertosAntes: avaliacao.abertosAntes,
      motivo: avaliacao.motivo || ''
    });
  } finally {
    trava.releaseLock();
  }
}

function reconciliarSnapshot_(planilha, visiveisLista, valoresProntos, confirmados) {
  var visiveis = {};
  visiveisLista.forEach(function (c) { visiveis[String(c.numero)] = true; });
  var soConfirmados = confirmados ? {} : null;
  if (confirmados) confirmados.forEach(function (n) { soConfirmados[String(n)] = true; });
  var aba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
  var valores = valoresProntos || valoresAba_(aba, COLUNAS.length);
  var agora = new Date();
  var historicoLote = [];
  var mudou = false;

  for (var i = 1; i < valores.length; i++) {
    var numero = String(valores[i][0] || '');
    if (numero && !visiveis[numero] && (!soConfirmados || soConfirmados[numero]) &&
        !ehConcluido_(normalizar_(valores[i][4]))) {
      valores[i][4] = 'Solucionado';
      valores[i][7] = agora;
      mudou = true;
      historicoLote.push([agora, numero, 'solucionado', valores[i][5] || '', 'extensao-glpi']);
    }
  }
  if (mudou && valores.length > 1) {
    aba.getRange(2, 5, valores.length - 1, 1).setValues(valores.slice(1).map(function (l) { return [l[4]]; }));
    aba.getRange(2, 8, valores.length - 1, 1).setValues(valores.slice(1).map(function (l) { return [l[7]]; }));
  }
  gravarHistoricoLote_(planilha, historicoLote);
}

function resetarPainel() {
  var planilha = obterOuCriarPlanilha_();
  garantirAbas_(planilha);
  ['Chamados', 'Historico', 'Importacoes', CONFIG.ABA_VEZ, 'VezEventos', ABA_AJUSTES_CARGA].forEach(function (nome) {
    var aba = planilha.getSheetByName(nome);
    if (aba && aba.getLastRow() > 1) {
      aba.getRange(2, 1, aba.getLastRow() - 1, Math.max(aba.getLastColumn(), 1)).clearContent();
    }
    if (aba && aba.getLastRow() > 2) {
      aba.deleteRows(3, aba.getLastRow() - 2);
    }
  });
  tocarEstado_();
  return obterEstado();
}

function arquivarDia() {
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(30000)) return obterEstado();
  try {
    return arquivarDiaInterno_();
  } finally {
    trava.releaseLock();
  }
}

function arquivarDiaInterno_() {
  var planilha = obterOuCriarPlanilha_();
  garantirAbas_(planilha);
  var aba = garantirAba_(planilha, 'HistoricoDiario', ['data_arquivo'].concat(COLUNAS));
  var chamados = lerChamados_(planilha);
  var hoje = diaAnteriorStr_(new Date());
  var existentes = {};
  if (aba.getLastRow() > 1) {
    aba.getDataRange().getValues().slice(1).forEach(function (l) {
      existentes[l[0] + '|' + l[1]] = true;
    });
  }
  var novas = [];
  chamados.forEach(function (c) {
    if (!existentes[hoje + '|' + c.numero]) {
      novas.push([
        hoje,
        c.numero,
        c.titulo,
        c.categoria,
        c.prioridade,
        c.status,
        c.tecnico,
        c.abertura,
        c.atualizacao,
        c.importado_em,
        c.sla_prazo || '',
        c.sla_progresso == null ? '' : c.sla_progresso
      ]);
    }
  });
  if (novas.length) {
    aba.getRange(aba.getLastRow() + 1, 1, novas.length, novas[0].length).setValues(novas);
  }
  arquivarAjustesDoDia_(planilha, hoje);
  return resetarPainel();
}

function instalarArquivoDiario() {
  ScriptApp.getProjectTriggers().forEach(function (g) {
    if (['arquivarDia', 'resetarPainel'].indexOf(g.getHandlerFunction()) >= 0) {
      ScriptApp.deleteTrigger(g);
    }
  });
  ScriptApp.newTrigger('arquivarDia').timeBased().everyDays(1).atHour(0).nearMinute(5).create();
}

/* Virada de dia (v23/v38): na primeira leitura ou abertura do painel num
   dia novo, reivindica diaPainel antes de arquivar e zerar o painel
   inteiro, incluindo a fila da vez. */
function diaAnteriorStr_(agora) {
  var d = new Date(agora.getTime() - 86400000);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

function garantirViradaDia_(planilha) {
  var props = PropertiesService.getScriptProperties();
  var hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (props.getProperty('diaPainel') === hoje) return;
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(10000)) return;
  try {
    if (props.getProperty('diaPainel') === hoje) return;
    props.setProperty('diaPainel', hoje);
    arquivarDiaInterno_();
  } catch (e) {
    try {
      registrarVezHistorico_(planilha, 'erro_virada_dia', '', '', String(e && e.message || e));
    } catch (e2) {}
  } finally {
    trava.releaseLock();
  }
}

function backupDiario() {
  var planilha = obterOuCriarPlanilha_();
  var pasta = obterOuCriarPasta_();
  var sub = pasta.getFoldersByName('Backups');
  var backups = sub.hasNext() ? sub.next() : pasta.createFolder('Backups');
  var data = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var nome = 'Controle de Fila de Chamados - backup ' + data;
  var existentes = backups.getFilesByName(nome);
  if (existentes.hasNext()) return { backup: nome, jaExistia: true };
  DriveApp.getFileById(planilha.getId()).makeCopy(nome, backups);
  var arquivos = [];
  var it = backups.getFiles();
  while (it.hasNext()) arquivos.push(it.next());
  arquivos.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
  arquivos.slice(30).forEach(function (f) { f.setTrashed(true); });
  return { backup: nome, jaExistia: false };
}

function instalarBackupDiario() {
  ScriptApp.getProjectTriggers().forEach(function (g) {
    if (g.getHandlerFunction() === 'backupDiario') ScriptApp.deleteTrigger(g);
  });
  ScriptApp.newTrigger('backupDiario').timeBased().everyDays(1).atHour(0).nearMinute(15).create();
}

function obterRelatorio(dias) {
  var planilha = obterOuCriarPlanilha_();
  garantirAba_(planilha, CONFIG.ABA_CHAMADOS, COLUNAS);
  garantirAba_(planilha, 'HistoricoDiario', ['data_arquivo'].concat(COLUNAS));
  var limite = new Date();
  limite.setDate(limite.getDate() - Number(dias || 7));
  var registros = [];
  var aba = planilha.getSheetByName('HistoricoDiario');
  if (aba && aba.getLastRow() > 1) {
    aba.getDataRange().getValues().slice(1).forEach(function (l) {
      registros.push({
        data: l[0],
        numero: l[1],
        categoria: l[3],
        prioridade: l[4],
        status: l[5],
        tecnico: l[6],
        abertura: l[7],
        atualizacao: l[8],
        sla_prazo: l[10] || ''
      });
    });
  }
  lerChamados_(planilha).forEach(function (c) {
    registros.push({
      data: new Date(),
      numero: c.numero,
      categoria: c.categoria,
      prioridade: c.prioridade,
      status: c.status,
      tecnico: c.tecnico,
      abertura: c.abertura,
      atualizacao: c.atualizacao,
      sla_prazo: c.sla_prazo
    });
  });

  var porTecnico = {}, porCategoria = {}, porHora = {}, porDia = {};
  var total = 0, concluidos = 0, slaOk = 0, slaVencido = 0, soma = 0, qtd = 0;

  registros.forEach(function (r) {
    var data = r.data instanceof Date ? r.data : new Date(r.data);
    if (isNaN(data.getTime()) || data < limite) return;
    total++;
    var dia = Utilities.formatDate(data, Session.getScriptTimeZone(), 'yyyy-MM-dd');
    porDia[dia] = (porDia[dia] || 0) + 1;
    var tecnico = String(r.tecnico || 'Sem técnico').trim();
    if (!porTecnico[tecnico]) {
      porTecnico[tecnico] = { tecnico: tecnico, total: 0, concluidos: 0, slaVencido: 0 };
    }
    porTecnico[tecnico].total++;
    var categoria = String(r.categoria || 'Sem categoria').replace(' [reaberto]', '');
    porCategoria[categoria] = (porCategoria[categoria] || 0) + 1;
    if (r.abertura) {
      var hora = new Date(r.abertura).getHours();
      porHora[hora] = (porHora[hora] || 0) + 1;
    }
    if (ehConcluido_(normalizar_(r.status))) {
      concluidos++;
      porTecnico[tecnico].concluidos++;
      if (r.abertura && r.atualizacao) {
        soma += (new Date(r.atualizacao) - new Date(r.abertura)) / 60000;
        qtd++;
      }
    }

    var slaVencidoAgora = false, slaOkAgora = false;
    if (r.sla_prazo) {
      var prazo = new Date(r.sla_prazo);
      var fim = ehConcluido_(normalizar_(r.status)) ? new Date(r.atualizacao || r.data) : new Date();
      if (!isNaN(prazo.getTime()) && !isNaN(fim.getTime())) {
        if (fim > prazo) slaVencidoAgora = true;
        else slaOkAgora = true;
      }
    } else {
      var p = normalizar_(r.prioridade);
      var limiteSla = p.indexOf('alta') >= 0 ? 30 : p.indexOf('media') >= 0 ? 240 : null;
      if (limiteSla && r.abertura && r.atualizacao) {
        var minutos = minutosUteis_(new Date(r.abertura), new Date(r.atualizacao));
        if (minutos > limiteSla) slaVencidoAgora = true;
        else slaOkAgora = true;
      }
    }
    if (slaVencidoAgora) {
      slaVencido++;
      porTecnico[tecnico].slaVencido++;
    } else if (slaOkAgora) {
      slaOk++;
    }
  });

  var ajRel = aplicarAjustesRelatorio_(planilha, limite, porTecnico);
  return {
    dias: Number(dias || 7),
    total: total,
    concluidos: Math.max(0, concluidos + ajRel.totalConcl),
    ajustesManuais: ajRel.totalConcl,
    slaOk: slaOk,
    slaVencido: slaVencido,
    tempoMedioMinutos: qtd ? Math.round(soma / qtd) : 0,
    porCategoria: porCategoria,
    porHora: porHora,
    porDia: porDia,
    porTecnico: Object.keys(porTecnico).map(function (k) { return porTecnico[k]; }).sort(function (a, b) {
      return b.concluidos - a.concluidos;
    })
  };
}

function gravarChamados_(planilha, chamados, nomeArquivo, valoresProntos, semTravaVez) {
  var aba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
  var valores = valoresProntos || valoresAba_(aba, COLUNAS.length);
  var linhaPorNumero = {};
  for (var i = 1; i < valores.length; i++) {
    if (String(valores[i][0] || '')) linhaPorNumero[String(valores[i][0])] = i + 1;
  }
  var novos = 0, atualizados = 0;
  var agora = new Date();
  var girosVez = [], historicoLote = [], novasLinhas = [];

  function igual_(a, b) {
    var da = a instanceof Date ? a.getTime() : a;
    var db = b instanceof Date ? b.getTime() : b;
    return String(da == null ? '' : da) === String(db == null ? '' : db);
  }

  chamados.forEach(function (c) {
    var tecnicoCanonico = canonicoTecnico_(c.tecnico);
    var tecnicoAnterior = existenteDaVez_(valores, linhaPorNumero, c.numero);
    var estavaConcluido = tecnicoAnterior.concluido;
    if (!ehConcluido_(normalizar_(c.status)) &&
        tecnicoAnterior.existe &&
        tecnicoAnterior.tecnico &&
        !estavaConcluido &&
        tecnicoAnterior.tecnico !== tecnicoCanonico) {
      girosVez.push({ tecnico: tecnicoCanonico, numero: String(c.numero), transferidoDe: tecnicoAnterior.tecnico });
    } else if (tecnicoCanonico &&
        !ehConcluido_(normalizar_(c.status)) &&
        (!tecnicoAnterior.existe || tecnicoAnterior.tecnico !== tecnicoCanonico || estavaConcluido)) {
      girosVez.push({ tecnico: tecnicoCanonico, numero: String(c.numero), reaberto: !!(tecnicoAnterior.existe && estavaConcluido) });
    }

    var existente = linhaPorNumero[String(c.numero)];
    if (existente && ehConcluido_(normalizar_(valores[existente - 1][4])) && !ehConcluido_(normalizar_(c.status))) {
      c.status = 'Reaberto';
      if (String(c.categoria).indexOf('[reaberto]') < 0) c.categoria = (c.categoria || '') + ' [reaberto]';
      historicoLote.push([agora, c.numero, 'reaberto', c.tecnico || '', nomeArquivo || '']);
    }

    var importadoEm = existente ? valores[existente - 1][8] : agora;
    var linha = [
      c.numero, c.titulo, c.categoria, c.prioridade, c.status,
      c.tecnico, c.abertura, c.atualizacao, importadoEm,
      c.sla_prazo || '', c.sla_progresso == null ? '' : c.sla_progresso
    ];

    if (existente) {
      var atual = valores[existente - 1];
      var mudou = false;
      for (var k = 0; k < COLUNAS.length; k++) {
        if (!igual_(atual[k], linha[k])) {
          mudou = true;
          break;
        }
      }
      if (mudou) {
        aba.getRange(existente, 1, 1, COLUNAS.length).setValues([linha]);
        valores[existente - 1] = linha;
      }
      atualizados++;
      /* v36: sem historico 'atualizado' a cada leitura (30s) - era o crescimento sem fim da aba Historico */
    } else {
      novasLinhas.push(linha);
      linhaPorNumero[String(c.numero)] = valores.length + novasLinhas.length;
      valores.push(linha);
      novos++;
      historicoLote.push([agora, c.numero, c.tecnico ? 'assumido' : 'novo', c.tecnico || '', nomeArquivo || '']);
    }
  });

  if (novasLinhas.length) {
    aba.getRange(aba.getLastRow() + 1, 1, novasLinhas.length, COLUNAS.length).setValues(novasLinhas);
  }
  gravarHistoricoLote_(planilha, historicoLote);
  if (girosVez.length) girarVezPorAssumidos_(planilha, girosVez, nomeArquivo, semTravaVez);
  return { novos: novos, atualizados: atualizados };
}

function lerChamados_(planilha) {
  var aba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
  var valores = valoresAba_(aba, COLUNAS.length);
  if (valores.length < 2) return [];
  var cabecalho = COLUNAS;
  return valores.slice(1).filter(function (linha) {
    return String(linha[0] || '').trim() !== '';
  }).map(function (linha) {
    var obj = {};
    cabecalho.forEach(function (coluna, i) {
      obj[coluna] = linha[i] instanceof Date ? linha[i].toISOString() : linha[i];
    });
    return obj;
  });
}

function lerCsvGlpi_(texto) {
  var linhas = Utilities.parseCsv(texto, detectarDelimitador_(texto));
  if (!linhas.length) return [];
  var mapa = mapearColunas_(linhas[0].map(normalizarCabecalho_));
  return linhas.slice(1).filter(function (l) {
    return l.join('').trim() !== '';
  }).map(function (l) {
    return {
      numero: valor_(l, mapa.numero),
      titulo: valor_(l, mapa.titulo),
      categoria: valor_(l, mapa.categoria),
      prioridade: valor_(l, mapa.prioridade),
      status: valor_(l, mapa.status) || 'Novo',
      tecnico: valor_(l, mapa.tecnico),
      abertura: converterData_(valor_(l, mapa.abertura)),
      atualizacao: converterData_(valor_(l, mapa.atualizacao))
    };
  }).filter(function (c) { return c.numero; });
}

function detectarDelimitador_(texto) {
  return (texto.split(/\r?\n/)[0] || '').indexOf(';') >= 0 ? ';' : ',';
}

function mapearColunas_(cabecalho) {
  function achar(nomes) {
    for (var i = 0; i < cabecalho.length; i++) {
      if (nomes.indexOf(cabecalho[i]) >= 0) return i;
    }
    return -1;
  }
  return {
    numero: achar(['id', 'numero', 'n', 'ticket', 'chamado']),
    titulo: achar(['titulo', 'title', 'assunto', 'descricao']),
    categoria: achar(['categoria', 'category']),
    prioridade: achar(['prioridade', 'priority', 'urgencia']),
    status: achar(['status', 'situacao', 'estado']),
    tecnico: achar(['tecnico', 'atribuido', 'atribuido a', 'responsavel', 'assigned', 'tecnico responsavel']),
    abertura: achar(['data de abertura', 'abertura', 'data abertura', 'created', 'date']),
    atualizacao: achar(['ultima atualizacao', 'atualizacao', 'modificado', 'updated', 'data de modificacao'])
  };
}

function valor_(linha, indice) {
  return indice >= 0 && linha[indice] != null ? String(linha[indice]).trim() : '';
}

function converterData_(valor) {
  if (!valor) return '';
  var m = String(valor).match(/(\d{2})[\/-](\d{2})[\/-](\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0));
  var d = new Date(valor);
  return isNaN(d.getTime()) ? '' : d;
}

function garantirAbas_(planilha) {
  garantirAba_(planilha, CONFIG.ABA_CHAMADOS, COLUNAS);
  garantirAba_(planilha, CONFIG.ABA_HISTORICO, ['quando', 'numero', 'acao', 'tecnico', 'origem']);
  garantirAba_(planilha, CONFIG.ABA_IMPORTACOES, ['quando', 'arquivo', 'arquivo_id', 'modificado_em', 'chamados', 'novos', 'atualizados']);
  garantirAba_(planilha, CONFIG.ABA_VEZ, COLUNAS_VEZ);
  garantirAba_(planilha, CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
  // Planilha antiga não tem as colunas de SLA do GLPI: acrescenta no fim.
  var aba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
  var cab = aba.getRange(1, 1, 1, Math.max(aba.getLastColumn(), 1)).getValues()[0].map(function (v) {
    return String(v || '').trim();
  });
  ['sla_prazo', 'sla_progresso'].forEach(function (c) {
    if (cab.indexOf(c) < 0) {
      aba.getRange(1, cab.length + 1).setValue(c);
      cab.push(c);
    }
  });
}

function garantirAba_(planilha, nome, cabecalho) {
  var aba = planilha.getSheetByName(nome) || planilha.insertSheet(nome);
  if (aba.getLastRow() === 0) aba.appendRow(cabecalho);
  return aba;
}

function registrarHistorico_(planilha, numero, acao, tecnico, origem) {
  gravarHistoricoLote_(planilha, [[new Date(), numero, acao, tecnico || '', origem || '']]);
}

function gravarHistoricoLote_(planilha, linhas) {
  if (!linhas || !linhas.length) return;
  var aba = planilha.getSheetByName(CONFIG.ABA_HISTORICO) ||
    garantirAba_(planilha, CONFIG.ABA_HISTORICO, ['quando', 'numero', 'acao', 'tecnico', 'origem']);
  aba.getRange(aba.getLastRow() + 1, 1, linhas.length, 5).setValues(linhas);
}

function registrarImportacao_(planilha, arquivo, total, resultado) {
  planilha.getSheetByName(CONFIG.ABA_IMPORTACOES).appendRow([
    new Date(),
    arquivo.getName(),
    arquivo.getId(),
    arquivo.getLastUpdated(),
    total,
    resultado.novos,
    resultado.atualizados
  ]);
}

function lerImportacoes_(planilha) {
  var valores = planilha.getSheetByName(CONFIG.ABA_IMPORTACOES).getDataRange().getValues();
  var mapa = {};
  for (var i = 1; i < valores.length; i++) {
    var modificado = valores[i][3] instanceof Date ? valores[i][3].getTime() : new Date(valores[i][3]).getTime();
    mapa[valores[i][2] + '|' + modificado] = true;
  }
  return mapa;
}

function obterOuCriarPasta_() {
  var pastas = DriveApp.getFoldersByName(CONFIG.NOME_PASTA_DRIVE);
  return pastas.hasNext() ? pastas.next() : DriveApp.createFolder(CONFIG.NOME_PASTA_DRIVE);
}

function obterOuCriarPlanilha_() {
  var props = PropertiesService.getScriptProperties();
  var idGuardado = props.getProperty('planilhaId');
  if (idGuardado) {
    try {
      return SpreadsheetApp.openById(idGuardado);
    } catch (e) {
      props.deleteProperty('planilhaId');
    }
  }
  var arquivos = DriveApp.getFilesByName(CONFIG.NOME_PLANILHA);
  while (arquivos.hasNext()) {
    var arquivo = arquivos.next();
    if (arquivo.getMimeType() === MimeType.GOOGLE_SHEETS) {
      props.setProperty('planilhaId', arquivo.getId());
      return SpreadsheetApp.openById(arquivo.getId());
    }
  }
  var nova = SpreadsheetApp.create(CONFIG.NOME_PLANILHA);
  props.setProperty('planilhaId', nova.getId());
  return nova;
}

function normalizar_(texto) {
  return String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function normalizarCabecalho_(texto) {
  return normalizar_(texto).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
}

function ehConcluido_(status) {
  return /solucionado|fechado|concluido|resolvido|closed|solved/.test(status);
}

function ehHoje_(valor) {
  if (!valor) return false;
  var d = new Date(valor);
  var hoje = new Date();
  return d.getFullYear() === hoje.getFullYear() &&
    d.getMonth() === hoje.getMonth() &&
    d.getDate() === hoje.getDate();
}
