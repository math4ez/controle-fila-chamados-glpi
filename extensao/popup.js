const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';
const TECNICOS_PADRAO = [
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

chrome.storage.sync.get({
  endpoint: DEFAULT_ENDPOINT,
  tecnicos: TECNICOS_PADRAO.join('\n'),
  ativo: true,
  intervaloSegundos: 30,
  configVersao: 0
}, (config) => {
  config = (config && typeof config === 'object') ? config : {};
  config.endpoint = typeof config.endpoint === 'string' && config.endpoint ? config.endpoint : DEFAULT_ENDPOINT;
  config.tecnicos = typeof config.tecnicos === 'string' ? config.tecnicos : '';
  config.ativo = config.ativo === undefined ? true : !!config.ativo;
  config.intervaloSegundos = Math.max(30, Number(config.intervaloSegundos) || 30);

  if ((Number(config.configVersao) || 0) < 2) {
    const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const atuais = String(config.tecnicos || '').split(/\r?\n|,/).map((n) => n.trim()).filter(Boolean);
    const conhecidos = new Set(atuais.map(norm));
    for (const nome of TECNICOS_PADRAO) {
      if (!conhecidos.has(norm(nome))) atuais.push(nome);
    }
    const endpointAtual = /^https?:\/\//i.test(config.endpoint) && config.endpoint.includes('chave=')
      ? config.endpoint
      : DEFAULT_ENDPOINT;
    config = { ...config, endpoint: endpointAtual, tecnicos: atuais.join('\n'), configVersao: 2 };
    chrome.storage.sync.set(config);
  }

  document.getElementById('ativo').checked = config.ativo;
  document.getElementById('endpoint').value = config.endpoint;
  document.getElementById('intervalo').value = config.intervaloSegundos;
  document.getElementById('tecnicos').value = config.tecnicos;
  atualizarStatusPill(null, config);
});

function atualizarStatusPill(debug, config) {
  const pill = document.getElementById('statusPill');
  if (!pill) return;
  if (config && (!config.ativo)) {
    pill.textContent = 'desativada';
    pill.className = 'pill aviso';
    return;
  }
  if (config && (!/^https?:\/\//i.test(config.endpoint) || config.endpoint.includes('SUA_CHAVE_AQUI'))) {
    pill.textContent = 'configurar URL';
    pill.className = 'pill aviso';
    return;
  }
  if (!debug) {
    pill.textContent = 'aguardando GLPI';
    pill.className = 'pill';
    return;
  }
  if (debug.erro) {
    pill.textContent = 'com erro';
    pill.className = 'pill erro';
    return;
  }
  if (String(debug.motivo || '').includes('espera')) {
    pill.textContent = 'em espera';
    pill.className = 'pill aviso';
    return;
  }
  pill.textContent = debug.versaoExtensao ? ('v' + debug.versaoExtensao + ' ativa') : 'ativa';
  pill.className = 'pill';
}

function carregarDebug() {
  chrome.storage.local.get({ debugFilaGlpi: null }, (r) => {
    const el = document.getElementById('debug');
    el.textContent = r.debugFilaGlpi
      ? JSON.stringify(r.debugFilaGlpi, null, 2)
      : 'Ainda sem leitura. Abra a fila do GLPI e aguarde alguns segundos.';
    atualizarStatusPill(r.debugFilaGlpi, null);
  });
}

carregarDebug();
document.getElementById('atualizarDebug').addEventListener('click', carregarDebug);
document.getElementById('copiarDebug').addEventListener('click', async () => {
  const texto = document.getElementById('debug').textContent;
  try {
    await navigator.clipboard.writeText(texto);
    document.getElementById('msgDebug').textContent = 'Debug copiado para a área de transferência.';
  } catch (e) {
    document.getElementById('msgDebug').textContent = 'Não foi possível copiar automaticamente. Selecione manualmente.';
  }
});

document.getElementById('salvar').addEventListener('click', () => {
  const novaConfig = {
    ativo: document.getElementById('ativo').checked,
    endpoint: document.getElementById('endpoint').value.trim() || DEFAULT_ENDPOINT,
    intervaloSegundos: Math.max(30, Number(document.getElementById('intervalo').value) || 30),
    tecnicos: document.getElementById('tecnicos').value,
    configVersao: 2
  };
  chrome.storage.sync.set(novaConfig, () => {
    document.getElementById('msg').textContent = 'Salvo. Recarregue a página do GLPI.';
    atualizarStatusPill(null, novaConfig);
  });
});
