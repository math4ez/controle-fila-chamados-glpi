const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';

chrome.storage.sync.get({
  endpoint: DEFAULT_ENDPOINT,
  tecnicos: `Leandro Soares de Almeida Ferreira\nMatheus Lavra Brasil\nFábio de Araujo Luna\nRenato da Silva Pereira\nMarcus Vinicius Souza Santos\nGuilherme de Oliveira Nunes\nVictor Hugo de Carvalho Pereira\nJeane do Nascimento Baldez\nLeandro Mario dos Santos Rodrigues`,
  ativo: true,
  intervaloSegundos: 15
}, (config) => {
  document.getElementById('ativo').checked = config.ativo;
  document.getElementById('endpoint').value = config.endpoint;
  document.getElementById('intervalo').value = config.intervaloSegundos;
  document.getElementById('tecnicos').value = config.tecnicos;
});

function carregarDebug() {
  chrome.storage.local.get({ debugFilaGlpi: null }, (r) => {
    const el = document.getElementById('debug');
    el.textContent = r.debugFilaGlpi
      ? JSON.stringify(r.debugFilaGlpi, null, 2)
      : 'Ainda sem leitura. Abra a fila do GLPI e aguarde alguns segundos.';
  });
}
carregarDebug();
document.getElementById('atualizarDebug').addEventListener('click', carregarDebug);
document.getElementById('copiarDebug').addEventListener('click', async () => {
  const texto = document.getElementById('debug').textContent;
  try {
    await navigator.clipboard.writeText(texto);
    document.getElementById('msgDebug').textContent = 'Debug copiado. Cole no chat para análise.';
  } catch (e) {
    document.getElementById('msgDebug').textContent = 'Não consegui copiar automaticamente. Selecione o texto manualmente.';
  }
});

document.getElementById('salvar').addEventListener('click', () => {
  chrome.storage.sync.set({
    ativo: document.getElementById('ativo').checked,
    endpoint: document.getElementById('endpoint').value.trim() || DEFAULT_ENDPOINT,
    intervaloSegundos: Math.max(10, Number(document.getElementById('intervalo').value) || 15),
    tecnicos: document.getElementById('tecnicos').value
  }, () => {
    document.getElementById('msg').textContent = 'Salvo. Recarregue a página do GLPI.';
  });
});
