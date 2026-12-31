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

