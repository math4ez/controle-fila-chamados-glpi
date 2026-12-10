const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';

chrome.storage.sync.get({
  endpoint: DEFAULT_ENDPOINT,
  tecnicos: `Técnico 1\nTécnico 2\nTécnico 3`,
  ativo: true,
  intervaloSegundos: 15
}, (config) => {
  document.getElementById('ativo').checked = config.ativo;
  document.getElementById('endpoint').value = config.endpoint;
  document.getElementById('intervalo').value = config.intervaloSegundos;
  document.getElementById('tecnicos').value = config.tecnicos;
});

document.getElementById('salvar').addEventListener('click', () => {
  chrome.storage.sync.set({
    ativo: document.getElementById('ativo').checked,
    endpoint: document.getElementById('endpoint').value.trim() || DEFAULT_ENDPOINT,
    intervaloSegundos: Math.max(15, Number(document.getElementById('intervalo').value) || 60),
    tecnicos: document.getElementById('tecnicos').value
  }, () => {
    document.getElementById('msg').textContent = 'Salvo. Recarregue a página do GLPI.';
  });
});
