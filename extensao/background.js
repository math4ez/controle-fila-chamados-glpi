// Ponte de rede da extensão: o fetch sai daqui (service worker), não da
// página do GLPI, então não sofre o bloqueio CORS que a origem
// o domínio do GLPI impõe ao script.google.com.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.tipo !== 'fetchPainel') return;
  (async () => {
    try {
      const controle = new AbortController();
      const relogio = setTimeout(() => controle.abort(), 50000);
      let resposta;
      try {
        resposta = await fetch(msg.url, { credentials: 'include', ...(msg.opcoes || {}), signal: controle.signal });
      } finally { clearTimeout(relogio); }
      const texto = await resposta.text();
      sendResponse({ ok: resposta.ok, status: resposta.status, texto });
    } catch (e) {
      sendResponse({ ok: false, status: 0, texto: '', erro: String(e && e.message || e) });
    }
  })();
  return true;
});
