(() => {
  const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';
  let timer = null;
  let lastHash = '';

  function normalizar(texto) {
    return String(texto || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }


  // O GLPI injeta na célula do título um <script> com qTip/CDATA. textContent
  // puxa esse código junto; por isso usamos só o texto visível e cortamos
  // qualquer resto de script a partir dos marcadores.
  function limparTextoCelula(celula) {
    if (celula == null) return '';
    if (typeof celula === 'string') return limparTextoBruto_(celula);
    const clone = celula.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, template').forEach((e) => e.remove());
    // No título, o link é o texto visível; o script fica fora dele.
    const link = clone.querySelector('a');
    return limparTextoBruto_(link ? link.textContent : clone.textContent);
  }
  function limparTextoCompleto_(celula) {
    if (celula == null) return '';
    if (typeof celula === 'string') return limparTextoBruto_(celula);
    const clone = celula.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, template').forEach((e) => e.remove());
    return limparTextoBruto_(clone.textContent);
  }
  function limparTextoBruto_(texto) {
    return String(texto || '')
      .split(/\/\/\s*<!\[CDATA\[|<!\[CDATA\[|\bqTip\b|\$\(function|\/\*<!\[CDATA\*/i)[0]
      .replace(/\s+/g, ' ')
      .trim();
  }

  function mapearColunas(cabecalhos) {
    const mapa = {};
    const regras = {
      numero: ['id', 'numero', 'n', 'ticket', 'chamado'],
      titulo: ['titulo', 'title', 'assunto', 'descricao'],
      categoria: ['categoria', 'category'],
      prioridade: ['prioridade', 'priority', 'urgencia'],
      status: ['status', 'situacao', 'estado'],
      tecnico: ['tecnico', 'atribuido', 'atribuido a', 'responsavel', 'assigned', 'tecnico responsavel', 'atribuido tecnico'],
      abertura: ['data de abertura', 'abertura', 'data abertura', 'created', 'date'],
      atualizacao: ['ultima atualizacao', 'atualizacao', 'modificado', 'updated', 'data de modificacao'],
      grupo: ['atribuido grupo tecnico', 'grupo tecnico']
    };

    cabecalhos.forEach((cabecalho, indice) => {
      const nome = normalizar(cabecalho);
      Object.entries(regras).forEach(([campo, nomes]) => {
        if (mapa[campo] === undefined && nomes.includes(nome)) mapa[campo] = indice;
      });
    });
    // Coluna do GLPI: "Tempo interno para solução + progresso". O cabeçalho
    // varia, então casa por trecho em vez de nome exato.
    if (mapa.slaGlpi === undefined) {
      cabecalhos.forEach((cabecalho, indice) => {
        const nome = normalizar(cabecalho);
        if (nome.includes('tempo interno') || nome.includes('sla') || (nome.includes('tempo') && nome.includes('solucao'))) mapa.slaGlpi = indice;
      });
    }
    return mapa;
  }

  function lerTabela(doc) {
    const tabelas = [...(doc || document).querySelectorAll('table')];
    let melhor = [];

    for (const tabela of tabelas) {
      const linhas = [...tabela.querySelectorAll('tr')];
      if (linhas.length < 2) continue;

      const cabecalhos = [...linhas[0].querySelectorAll('th,td')].map((c) => limparTextoCelula(c));
      const mapa = mapearColunas(cabecalhos);
      if (mapa.numero === undefined) continue;

      const chamados = linhas.slice(1).map((linha) => {
        const celulas = [...linha.querySelectorAll('td,th')].map((c) => limparTextoCelula(c));
        const celulasBrutas = [...linha.querySelectorAll('td,th')];
        const valor = (campo) => mapa[campo] === undefined ? '' : (celulas[mapa[campo]] || '');
        const valorSla = () => mapa.slaGlpi === undefined ? '' : limparTextoCompleto_(celulasBrutas[mapa.slaGlpi]);
        return {
          numero: valor('numero').replace(/\D/g, ''),
          titulo: valor('titulo'),
          categoria: valor('categoria'),
          prioridade: valor('prioridade'),
          status: valor('status') || 'Novo',
          tecnico: valor('tecnico').replace(/\s+i\s*$/i, '').trim(),
          abertura: valor('abertura'),
          atualizacao: valor('atualizacao'),
          grupo: valor('grupo'),
          slaGlpi: valorSla()
        };
      }).filter((c) => c.numero);

      if (chamados.length > melhor.length) melhor = chamados;
    }
    return melhor;
  }

  async function enviar() {
    const config = await chrome.storage.sync.get({
      endpoint: DEFAULT_ENDPOINT,
      tecnicos: `Técnico 1
Técnico 2
Técnico 3`,
      ativo: true,
      intervaloSegundos: 5
    });
    if (!config.ativo) return;
    if (!String(config.endpoint).includes('chave=')) config.endpoint = DEFAULT_ENDPOINT;
    const textoPagina = normalizar(document.body.innerText);
    if (!textoPagina.includes('seu grupo tecnico') || !textoPagina.includes('nao solucionado')) return;

    const tecnicosPermitidos = config.tecnicos
      .split(/\r?\n|,/)
      .map((nome) => normalizar(nome))
      .filter(Boolean);

    let todos = lerTabela(document);
    let completo = true;
    const urls = [...new Set([...document.querySelectorAll('a[href*="start="]')].map((a) => a.href).filter((u) => u !== location.href))];
    for (const url of urls.slice(0, 20)) {
      try {
        const resposta = await fetch(url, { credentials: 'include' });
        if (!resposta.ok) throw new Error('pagina');
        const doc = new DOMParser().parseFromString(await resposta.text(), 'text/html');
        const daPagina = lerTabela(doc);
        if (!daPagina.length) throw new Error('vazia');
        todos = todos.concat(daPagina);
      } catch (e) { completo = false; }
    }
    if (urls.length > 20) completo = false;
    const vistos = new Set();
    todos = todos.filter((c) => !vistos.has(c.numero) && vistos.add(c.numero));
    let chamados = todos.filter((c) => normalizar(c.grupo).includes('seu grupo tecnico') && ['novo', 'em atendimento atribuido'].includes(normalizar(c.status)));
    if (tecnicosPermitidos.length) {
      chamados = chamados.filter((c) => !c.tecnico || tecnicosPermitidos.includes(normalizar(c.tecnico)));
    }
    const filaVazia = /nenhum item encontrado/i.test(document.body.innerText);
    if (!chamados.length && !filaVazia) return;

    const hash = JSON.stringify(chamados);
    if (hash === lastHash) {
      await fetch(config.endpoint, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ origem: 'extensao-glpi', heartbeat: true }) });
      return;
    }
    lastHash = hash;

    await fetch(config.endpoint, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ origem: 'extensao-glpi', snapshot: completo, chamados })
    });
  }

  async function agendar() {
    const config = await chrome.storage.sync.get({ intervaloSegundos: 5 });
    clearInterval(timer);
    timer = setInterval(() => enviar().catch(() => {}), 5 * 1000);
    enviar().catch(() => {});
  }

  setInterval(() => {
    const texto = normalizar(document.body.innerText);
    if (texto.includes('seu grupo tecnico') && texto.includes('nao solucionado')) location.reload();
  }, 60 * 1000);
  chrome.storage.onChanged.addListener(agendar);
  agendar();
})();
