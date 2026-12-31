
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
