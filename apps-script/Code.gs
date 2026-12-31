/* GERADO por build.js a partir de src/ (01-painel-e-chamados.gs, 02-vez.gs, 03-alimentador-unico.gs, 04-eventos-e-transferencia.gs, 05-historico-e-desfazer.gs, 06-resumo-e-metricas.gs, 07-ajustes-historico.gs, 08-leitura-segura.gs). Não edite este arquivo: edite os módulos e rode node build.js. */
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

/* ===== Controle da vez ("Cheguei") — controle da vez =====
   Regra da equipe: quem chega mais cedo atende por último; quem chega
   por último atende primeiro (fila invertida). A ordem é mantida:
   só o 1º, ao assumir um chamado, vai para o fim da vez. Quem assume
   fora da vez mantém a posição e ganha crédito "já atendeu" (acumula);
   quando chegaria a vez dele, é pulado automaticamente para o fim e
   um crédito é consumido. Quem não está na vez (não chegou/fora) e
   assume um chamado não entra na vez nem ganha crédito. */
var TECNICOS = [
  'Técnico 01',
  'Técnico 02',
  'Técnico 03',
  'Técnico 04',
  'Técnico 05',
  'Técnico 06',
  'Técnico 07',
  'Técnico 08',
  'Técnico 09',
  'Técnico 10',
  'Técnico 11'
];
var COLUNAS_VEZ = ['tecnico', 'estado', 'chegada_em', 'posicao', 'atualizado_em', 'credito'];

function canonicoTecnico_(nome) {
  var n = normalizar_(nome);
  if (!n) return '';
  for (var i = 0; i < TECNICOS.length; i++) {
    if (normalizar_(TECNICOS[i]) === n) return TECNICOS[i];
  }
  return '';
}

function existenteDaVez_(valores, linhaPorNumero, numero) {
  var linha = linhaPorNumero[String(numero)];
  if (!linha) return { existe: false, tecnico: '', concluido: false };
  return {
    existe: true,
    tecnico: canonicoTecnico_(valores[linha - 1][5]),
    concluido: ehConcluido_(normalizar_(valores[linha - 1][4]))
  };
}

/* Lógica pura da vez (testável fora do Apps Script):
   estado = {ordem:[nomes na vez, primeiro = próximo], detalhes:{nome:{estado,chegada_em}}} */
function isoVez_(quando) {
  if (!quando) return '';
  var d = quando instanceof Date ? quando : new Date(quando);
  return isNaN(d.getTime()) ? String(quando) : d.toISOString();
}

function creditoVez_(estado, tecnico) {
  var d = estado.detalhes[tecnico] || {};
  return Math.max(0, Math.floor(Number(d.credito) || 0));
}

/* Pulo automático: enquanto o 1º tiver crédito "já atendeu", consome um
   crédito e ele vai para o fim, sem atender. Garante que o próximo a
   atender nunca seja quem já atendeu fora da vez. Retorna os pulados. */
function vezPularCreditos_(estado) {
  var pulos = [];
  while (estado.ordem.length) {
    var primeiro = estado.ordem[0];
    var credito = creditoVez_(estado, primeiro);
    if (!credito) break;
    estado.detalhes[primeiro].credito = credito - 1;
    estado.ordem.shift();
    estado.ordem.push(primeiro);
    pulos.push(primeiro);
  }
  return pulos;
}

function vezChegar_(estado, tecnico, quando) {
  var jaEstava = estado.ordem.indexOf(tecnico) >= 0;
  estado.ordem = estado.ordem.filter(function (n) { return n !== tecnico; });
  estado.ordem.unshift(tecnico);
  if (!jaEstava) {
    Object.keys(estado.detalhes).forEach(function (n) {
      var det = estado.detalhes[n];
      if (n !== tecnico && det && det.estado === 'fora' && det.posicao_pausa > 0) {
        det.posicao_pausa++;
      }
    });
  }
  estado.detalhes[tecnico] = {
    estado: 'na_vez',
    chegada_em: isoVez_(quando),
    credito: creditoVez_(estado, tecnico),
    posicao_pausa: null
  };
  return vezPularCreditos_(estado);
}

function vezSair_(estado, tecnico, quando) {
  var pos = estado.ordem.indexOf(tecnico);
  estado.ordem = estado.ordem.filter(function (n) { return n !== tecnico; });
  var d = estado.detalhes[tecnico] || {};
  var posPausa = pos >= 0 ? (pos + 1) : (Number(d.posicao_pausa) || null);
  estado.detalhes[tecnico] = {
    estado: 'fora',
    chegada_em: d.chegada_em || '',
    credito: creditoVez_(estado, tecnico),
    posicao_pausa: posPausa
  };
  return vezPularCreditos_(estado);
}

/* Voltar da pausa (almoço/saída rápida): mantém a ordem onde o técnico
   estava ao pausar (sem jogar para 1º nem apagar a chegada original). */
function vezVoltar_(estado, tecnico, quando) {
  var d = estado.detalhes[tecnico] || {};
  var posPausa = Math.floor(Number(d.posicao_pausa) || 0);
  estado.ordem = estado.ordem.filter(function (n) { return n !== tecnico; });
  var idx = posPausa > 0
    ? Math.min(posPausa - 1, estado.ordem.length)
    : estado.ordem.length;
  estado.ordem.splice(idx, 0, tecnico);
  estado.detalhes[tecnico] = {
    estado: 'na_vez',
    chegada_em: d.chegada_em || isoVez_(quando),
    credito: creditoVez_(estado, tecnico),
    posicao_pausa: null
  };
  return vezPularCreditos_(estado);
}

/* Assumir chamado: 1º gira para o fim; fora do 1º mantém a posição e
   acumula crédito; fora da vez não entra nem ganha crédito. Depois do
   giro, quem tiver crédito e chegar ao 1º é pulado automaticamente. */
function vezAssumir_(estado, tecnico, quando) {
  var pos = estado.ordem.indexOf(tecnico);
  if (pos < 0) {
    return { tipo: 'sem_vez', posicao: null, credito: creditoVez_(estado, tecnico), pulos: [] };
  }
  if (pos > 0) {
    estado.detalhes[tecnico].credito = creditoVez_(estado, tecnico) + 1;
    return { tipo: 'fora_da_vez', posicao: pos + 1, credito: estado.detalhes[tecnico].credito, pulos: [] };
  }
  estado.ordem.shift();
  estado.ordem.push(tecnico);
  return { tipo: 'giro', posicao: 1, credito: creditoVez_(estado, tecnico), pulos: vezPularCreditos_(estado) };
}

function vezMover_(estado, tecnico, acao, quando) {
  var i = estado.ordem.indexOf(tecnico);
  if (i < 0) {
    if (acao !== 'vez') return false;
    var d0 = estado.detalhes[tecnico] || {};
    estado.ordem.unshift(tecnico);
    Object.keys(estado.detalhes).forEach(function (n) {
      var det = estado.detalhes[n];
      if (n !== tecnico && det && det.estado === 'fora' && det.posicao_pausa > 0) {
        det.posicao_pausa++;
      }
    });
    estado.detalhes[tecnico] = {
      estado: 'na_vez',
      chegada_em: d0.chegada_em || isoVez_(quando || new Date()),
      credito: 0,
      posicao_pausa: null
    };
    return true;
  }
  if (acao === 'vez') {
    estado.ordem = estado.ordem.slice(i).concat(estado.ordem.slice(0, i));
    if (estado.detalhes[tecnico]) estado.detalhes[tecnico].credito = 0;
    return true;
  }
  estado.ordem.splice(i, 1);
  if (acao === 'frente') estado.ordem.unshift(tecnico);
  else if (acao === 'fim') estado.ordem.push(tecnico);
  else if (acao === 'subir') estado.ordem.splice(Math.max(0, i - 1), 0, tecnico);
  else if (acao === 'descer') estado.ordem.splice(Math.min(estado.ordem.length, i + 1), 0, tecnico);
  else {
    estado.ordem.splice(i, 0, tecnico);
    return false;
  }
  return true;
}

function garantirCabecalhoVez_(aba) {
  if (aba.getLastRow() === 0) aba.appendRow(COLUNAS_VEZ);
  return aba;
}

function lerVez_(planilha) {
  var aba = garantirCabecalhoVez_(garantirAba_(planilha, CONFIG.ABA_VEZ, COLUNAS_VEZ));
  var valores = valoresAba_(aba, COLUNAS_VEZ.length);
  var estado = { ordem: [], detalhes: {} };
  var linhas = [];
  var vistos = {};
  for (var i = 1; i < valores.length; i++) {
    var tecnico = canonicoTecnico_(valores[i][0]);
    if (!tecnico || vistos[tecnico]) continue;
    vistos[tecnico] = true;
    var est = String(valores[i][1] || '').trim();
    if (est !== 'na_vez' && est !== 'fora') est = 'nao_chegou';
    var chegada = isoVez_(valores[i][2]);
    estado.detalhes[tecnico] = {
      estado: est,
      chegada_em: chegada,
      credito: Math.max(0, Math.floor(Number(valores[i][5]) || 0)),
      posicao_pausa: est === 'fora' ? (Math.floor(Number(valores[i][3]) || 0) || null) : null
    };
    if (est === 'na_vez') {
      linhas.push({ tecnico: tecnico, posicao: Number(valores[i][3]) || 999, chegada_em: chegada });
    }
  }
  linhas.sort(function (a, b) {
    return a.posicao - b.posicao || String(b.chegada_em).localeCompare(String(a.chegada_em));
  });
  estado.ordem = linhas.map(function (l) { return l.tecnico; });
  var vez = montarVez_(estado);
  vez._estado = estado;
  return vez;
}

function montarVez_(estado) {
  var fora = [], naoChegaram = [];
  var lista = TECNICOS.map(function (nome) {
    var pos = estado.ordem.indexOf(nome);
    var d = estado.detalhes[nome] || {};
    if (pos >= 0) {
      return {
        tecnico: nome,
        estado: 'na_vez',
        posicao: pos + 1,
        chegada_em: d.chegada_em || '',
        credito: creditoVez_(estado, nome)
      };
    }
    if (d.estado === 'fora') {
      fora.push(nome);
      return {
        tecnico: nome,
        estado: 'fora',
        posicao: null,
        posicao_pausa: Math.floor(Number(d.posicao_pausa) || 0) || null,
        chegada_em: d.chegada_em || '',
        credito: creditoVez_(estado, nome)
      };
    }
    naoChegaram.push(nome);
    return {
      tecnico: nome,
      estado: 'nao_chegou',
      posicao: null,
      chegada_em: '',
      credito: creditoVez_(estado, nome)
    };
  });
  return {
    tecnicos: TECNICOS.slice(),
    ordem: estado.ordem.slice(),
    proximo: estado.ordem.length ? estado.ordem[0] : null,
    fora: fora,
    naoChegaram: naoChegaram,
    lista: lista
  };
}

function salvarVez_(planilha, estado) {
  var aba = garantirCabecalhoVez_(garantirAba_(planilha, CONFIG.ABA_VEZ, COLUNAS_VEZ));
  var agora = isoVez_(new Date());
  var linhas = TECNICOS.map(function (nome) {
    var pos = estado.ordem.indexOf(nome);
    var d = estado.detalhes[nome] || {};
    if (pos >= 0) return [nome, 'na_vez', isoVez_(d.chegada_em), pos + 1, agora, creditoVez_(estado, nome)];
    if (d.estado === 'fora') return [nome, 'fora', isoVez_(d.chegada_em), Math.floor(Number(d.posicao_pausa) || 0) || '', agora, creditoVez_(estado, nome)];
    return [nome, 'nao_chegou', '', '', agora, creditoVez_(estado, nome)];
  });
  var ultima = aba.getLastRow();
  if (ultima < 1 + linhas.length) {
    aba.insertRowsAfter(Math.max(ultima, 1), 1 + linhas.length - Math.max(ultima, 1));
  }
  aba.getRange(2, 1, linhas.length, COLUNAS_VEZ.length).setValues(linhas);
  if (aba.getLastRow() > 1 + linhas.length) {
    aba.deleteRows(2 + linhas.length, aba.getLastRow() - (1 + linhas.length));
  }
}

function registrarVezHistorico_(planilha, acao, tecnico, chamado, detalhe) {
  var aba = planilha.getSheetByName(CONFIG.ABA_VEZ_HISTORICO) ||
    garantirAba_(planilha, CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
  aba.appendRow([new Date(), acao, tecnico || '', chamado || '', detalhe || '']);
}

function estadoVezAtual_(planilha) {
  var vez = lerVez_(planilha);
  return vez._estado;
}

function registrarChegada(tecnico) { return acaoVez_(tecnico, 'cheguei'); }
function sairDaVez(tecnico) { return acaoVez_(tecnico, 'saiu'); }
function voltarParaVez(tecnico) { return acaoVez_(tecnico, 'voltou'); }
function corrigirOrdemVez(tecnico, acao) { return acaoVez_(tecnico, 'correcao', acao); }

/* ---- Modo leve: alimentador único ----
   Só uma aba/computador alimenta o painel. Quem reivindica primeiro
   fica líder e renova a trava a cada leitura/heartbeat; as outras
   extensões recebem espera:true e ficam paradas, sem paginar nem
   recarregar o GLPI. Se o líder sumir, a trava expira em 2 min e
   outra extensão assume sozinha. Extensão antiga (sem id) conta como
   'legado' e também segura a trava enquanto estiver ativa. */
var ALIMENTADOR_TTL_MS = 120000;
function jsonSaida_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function reivindicarAlimentador_(id) {
  id = String(id || 'legado');
  // v35: extensao antiga mandava alimentadorId fixo 'principal' para
  // toda aba/PC — todos viravam lider e um alimentador antigo (sem
  // tecnicos novos) zerava chamados do novo. Legado nunca lidera.
  if (id === 'principal' || id === 'legado') {
    return { lider: false, expiraEmSegundos: 5 };
  }
  var trava = LockService.getScriptLock();
  if (!trava.tryLock(3000)) return { lider: false, expiraEmSegundos: 5 };
  try {
    var props = PropertiesService.getScriptProperties();
    var atual = props.getProperty('alimentadorId');
    var quando = Number(props.getProperty('alimentadorQuando')) || 0;
    var agora = Date.now();
    if (!atual || atual === 'principal' || atual === 'legado' || atual === id || agora - quando > ALIMENTADOR_TTL_MS) {
      props.setProperty('alimentadorId', id);
      props.setProperty('alimentadorQuando', String(agora));
      return { lider: true };
    }
    return { lider: false, expiraEmSegundos: Math.ceil((ALIMENTADOR_TTL_MS - (agora - quando)) / 1000) };
  } finally {
    trava.releaseLock();
  }
}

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

/* ---- v37: sem bypass de fila vazia; confirmacao exige mesmo alimentador, leitura mais nova e >=15s depois (retry/duplicado nao confirma). v35: leitura segura total (contadores zerando, 22/12/2026) ----
   Causa: reconciliarSnapshot_ marca como Solucionado todo chamado
   aberto que não veio na leitura. Uma leitura vazia/parcial (filtro
   falhou, paginação incompleta, página recarregando) declarada como
   snapshot completo zerava aguardando/em atendimento de uma vez.
   Trava: QUALQUER desaparecimento (1+ chamado) só reconcilia na
   SEGUNDA leitura igual seguida (dentro de 5 min) — alimentador
   concorrente antigo sem um técnico novo sumia 1 chamado por vez
   e a trava de massa (>=3) não segurava. Leitura vazia sobre fila cheia
   idem, salvo fila vazia confirmada pela tela do GLPI. Queda real
   (chamados fechados de verdade) entra ~30-60s depois, na leitura
   seguinte; falha isolada nunca grava por cima. */
var SNAPSHOT_SUSPEITO_MIN_DESAPARECIDOS = 1;
var SNAPSHOT_SUSPEITO_FRACAO = 0;
var SNAPSHOT_CONFIRMACAO_MS = 5 * 60 * 1000;

function abertosNaPlanilha_(planilha, valoresProntos) {
  var aba = planilha.getSheetByName(CONFIG.ABA_CHAMADOS);
  if (!valoresProntos && (!aba || aba.getLastRow() < 2)) return [];
  var valores = valoresProntos || valoresAba_(aba, COLUNAS.length);
  var abertos = [];
  for (var i = 1; i < valores.length; i++) {
    var numero = String(valores[i][0] || '');
    if (numero && !ehConcluido_(normalizar_(valores[i][4]))) abertos.push(numero);
  }
  return abertos;
}

/* Decide se o snapshot pode reconciliar (marcar sumidos como
   solucionados). Retorna {reconciliar, suspeito, desaparecidos,
   abertosAntes, motivo}. Efeito colateral: grava/limpa a pendência
   de confirmação nas propriedades do script. */
function avaliarSnapshot_(planilha, chamados, dados, valoresProntos) {
  dados = dados || {};
  var abertos = abertosNaPlanilha_(planilha, valoresProntos);
  var visiveis = {};
  (chamados || []).forEach(function (c) { visiveis[String(c.numero)] = true; });
  var desaparecidos = abertos.filter(function (n) { return !visiveis[n]; });
  var props = PropertiesService.getScriptProperties();
  var resultado = {
    reconciliar: true, suspeito: false,
    desaparecidos: desaparecidos.length, abertosAntes: abertos.length,
    motivo: ''
  };
  if (!dados.snapshot) {
    resultado.reconciliar = false;
    resultado.motivo = 'leitura parcial declarada; sem reconciliacao';
    return resultado;
  }
  var vaziaSobreCheia = !(chamados || []).length && abertos.length > 0 &&
    !dados.filaVaziaConfirmada;
  var quedaEmMassa = desaparecidos.length >= SNAPSHOT_SUSPEITO_MIN_DESAPARECIDOS &&
    abertos.length > 0 &&
    desaparecidos.length / abertos.length > SNAPSHOT_SUSPEITO_FRACAO;
  // v37: filaVaziaConfirmada NAO reconcilia de imediato; tela transitoria
  // 'nenhum item encontrado' zerava o painel numa leitura so.
  if (!vaziaSobreCheia && !quedaEmMassa) {
    props.deleteProperty('snapshotPendente');
    return resultado;
  }
  /* v39: pendencia POR CHAMADO, nao por assinatura exata do conjunto.
     Assinatura exata nunca confirmava com fila mexendo (um chamado
     fecha, outro entra/sai, assinatura muda e o relogio de 15s zera
     a cada leitura - dois técnicos fechados seguiam em atendimento).
     Cada desaparecido confirma sozinho: 2 leituras, mesma aba
     (sufixo do alimentadorId; perfil muda ao reinstalar extensao),
     leituraEm maior e >=15s. Confirmados reconciliam mesmo se
     outros ainda aguardam. */
  var agora = Date.now();
  var pendente = null;
  try { pendente = JSON.parse(props.getProperty('snapshotPendente') || 'null'); }
  catch (e) { pendente = null; }
  var mapa = (pendente && pendente.mapa) || {};
  // compat: pendencia antiga {assinatura,quando,...} vira mapa
  if (pendente && pendente.assinatura && !pendente.mapa) {
    pendente.assinatura.split(',').forEach(function (n) {
      if (n) mapa[n] = { quando: pendente.quando, alimentadorId: pendente.alimentadorId, leituraEm: pendente.leituraEm };
    });
  }
  function abaDe_(id) { id = String(id || ''); var i = id.lastIndexOf(':'); return i >= 0 ? id.slice(i + 1) : id; }
  var confirmados = [], novoMapa = {};
  desaparecidos.forEach(function (n) {
    var ent = mapa[n];
    var mesmaFonte = !ent || !ent.alimentadorId || !dados.alimentadorId ||
      abaDe_(ent.alimentadorId) === abaDe_(dados.alimentadorId);
    var leituraNova = !ent || !ent.leituraEm || !dados.leituraEm ||
      Number(dados.leituraEm) > Number(ent.leituraEm);
    if (ent && mesmaFonte && leituraNova &&
        agora - Math.min(Number(ent.quando || agora), Number(pendente.quando || agora)) >= 15000 &&
        agora - Math.min(Number(ent.quando || agora), Number(pendente.quando || agora)) <= SNAPSHOT_CONFIRMACAO_MS) {
      confirmados.push(n);
    } else {
      // mantem o relogio original se ja aguardava da mesma aba;
      // fonte diferente comeca de novo (nao confirma pelo outro)
      novoMapa[n] = (ent && mesmaFonte) ? ent
        : { quando: agora, alimentadorId: dados.alimentadorId || '', leituraEm: Number(dados.leituraEm) || 0 };
    }
  });
  resultado.confirmados = confirmados;
  if (Object.keys(novoMapa).length) {
    props.setProperty('snapshotPendente', JSON.stringify({
      assinatura: desaparecidos.slice().sort().join(','), quando: agora,
      alimentadorId: dados.alimentadorId || '', leituraEm: Number(dados.leituraEm) || 0,
      mapa: novoMapa
    }));
    resultado.suspeito = true;
    resultado.motivo = 'desaparecimento; aguardando segunda leitura (' +
      confirmados.length + '/' + desaparecidos.length + ' confirmados)';
  } else {
    props.deleteProperty('snapshotPendente');
    resultado.motivo = 'queda confirmada em duas leituras';
  }
  resultado.reconciliar = confirmados.length > 0;
  return resultado;
}

/* Leitura fora de ordem (retry atrasado chegando depois de uma mais
   nova) não pode reconciliar por cima do estado atual. A extensão
   manda leituraEm (epoch ms); sem o campo, comportamento antigo. */
function leituraForaDeOrdem_(dados) {
  var leituraEm = Number(dados && dados.leituraEm) || 0;
  if (!leituraEm) return false;
  var props = PropertiesService.getScriptProperties();
  var ultima = Number(props.getProperty('ultimaLeituraEm')) || 0;
  if (leituraEm < ultima) return true;
  props.setProperty('ultimaLeituraEm', String(leituraEm));
  return false;
}
