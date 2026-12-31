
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
