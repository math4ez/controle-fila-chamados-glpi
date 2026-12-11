(() => {
  const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';
  // Versão leve (1.3.0): leitura a cada 15s, recarga da página a cada
  // 5 min, heartbeat no máximo a cada 30s e páginas extras da paginação
  // só buscadas de novo quando o total da fila mudar (ou após 60s).
  const INTERVALO_LEVE_SEGUNDOS = 15;
  const RECARGA_MINUTOS = 5;
  const HEARTBEAT_MINIMO_MS = 30 * 1000;
  const PAGINACAO_CACHE_MS = 60 * 1000;
  let timer = null;
  let lastHash = '';
  let ultimoHeartbeat = 0;
  let cachePaginas = { total: null, quando: 0, chamados: [] };
  let configCache = null;

  function normalizar(texto) {
    return String(texto || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // O GLPI injeta na célula do título um <script> com qTip/CDATA e usa
  // links/ícones "i" de informação dentro das células (técnico, status,
  // requerente...). A versão anterior retornava só o texto do PRIMEIRO <a>
  // da célula: no técnico isso era o "i" (nome ficava vazio) e no status
  // podia ser um link vazio/ícone (status virava "Novo").
  // Nova regra: nunca usar só o primeiro link. Remove scripts e os links
  // que são apenas o "i" de informação, e usa o texto completo da célula.
  function limparTextoCelula(celula) {
    if (celula == null) return '';
    if (typeof celula === 'string') return limparTextoBruto_(celula);
    // Caminho rápido: sem script/link "i", não precisa clonar a célula.
    if (!celula.querySelector('script, style, noscript, template, a')) {
      return limparTextoBruto_(celula.textContent);
    }
    const clone = celula.cloneNode(true);
    clone.querySelectorAll('script, style, noscript, template').forEach((e) => e.remove());
    // Links que são só o "i" de informação: removem-se, o texto do nome fica.
    clone.querySelectorAll('a').forEach((a) => {
      const t = (a.textContent || '').trim();
      if (/^i$|^[ⓘℹ️]$/i.test(t)) a.remove();
    });
    return limparTextoBruto_(clone.textContent);
  }
  function limparTextoBruto_(texto) {
    return String(texto || '')
      .split(/\/\/\s*<!\[CDATA\[|<!\[CDATA\[|\bqTip\b|\$\(function|\/\*<!\[CDATA\*/i)[0]
      .replace(/\s+/g, ' ')
      // Título ainda com "Carregando..." (tooltip do GLPI ainda carregando).
      .replace(/\s*carregando\.{0,3}\s*$/i, '')
      // "i" solto no fim (ícone de informação que sobrou como texto).
      .replace(/\s+i$/i, '')
      .trim();
  }


  // A célula do técnico vem com o tooltip completo do GLPI, ex.:
  // "Guilherme de Oliveira Nunes GD Guilherme de Oliveira Nunes
  //  gnunes.stef ...@... Centro > Rio de Janeiro - ...".
  // O nome permitido aparece dentro desse texto, mas o texto inteiro
  // nunca é igual ao nome. Canonicaliza pelo nome permitido contido
  // no texto; sem ele, fica só o primeiro nome, sem iniciais,
  // usuário, e-mail ou localização.
  function canonicalizarTecnico(texto, permitidos) {
    const bruto = String(texto || '').trim();
    if (!bruto) return '';
    const norm = normalizar(bruto);
    for (const p of permitidos) {
      if (p.normalizado && norm.includes(p.normalizado)) return p.nome;
    }
    let t = bruto
      .replace(/\S+@\S+/g, '')
      .replace(/\b[a-z]+\.[a-z]+\b/gi, '')
      .replace(/\s*>\s*.*/s, '')
      .replace(/\s+(Centro|Av\.?|Avenida|Rua|Rodovia|Praca)\b.*/i, '')
      .replace(/\b[A-Z]{2}\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    // Nome repetido ("Nome Nome"): fica só a primeira ocorrência.
    const palavras = t.split(' ').filter(Boolean);
    for (let n = Math.floor(palavras.length / 2); n >= 2; n--) {
      const a = palavras.slice(0, n).join(' ');
      const b = palavras.slice(n, 2 * n).join(' ');
      if (normalizar(a) === normalizar(b)) { t = a; break; }
    }
    return t;
  }

  // Mapeia por frase mais longa contida no cabeçalho (com limite de palavra),
  // não por igualdade exata: o GLPI varia o texto ("Atribuído - Técnico",
  // "Atribuído - Grupo técnico"...). Regras curtas (<=2 letras) só valem
  // exatas, para "id" não casar dentro de outra palavra. "grupo" tem
  // prioridade sobre "tecnico" porque "atribuido grupo tecnico" contém
  // "tecnico".
  function mapearColunas(cabecalhos) {
    const mapa = {};
    const regras = {
      numero: ['id', 'numero', 'ticket', 'chamado'],
      titulo: ['titulo', 'title', 'assunto', 'descricao'],
      categoria: ['categoria', 'category'],
      prioridade: ['prioridade', 'priority', 'urgencia'],
      status: ['status', 'situacao', 'estado'],
      tecnico: ['tecnico', 'atribuido a', 'responsavel', 'assigned', 'tecnico responsavel', 'atribuido tecnico', 'atribuido'],
      abertura: ['data de abertura', 'abertura', 'data abertura', 'created', 'date'],
      atualizacao: ['ultima atualizacao', 'atualizacao', 'modificado', 'updated', 'data de modificacao'],
      grupo: ['atribuido grupo tecnico', 'grupo tecnico'],
      sla: ['tempo interno para solucao', 'tempo interno', 'sla']
    };
    const ordem = ['grupo', 'numero', 'titulo', 'categoria', 'prioridade', 'status', 'tecnico', 'abertura', 'atualizacao', 'sla'];
    cabecalhos.forEach((cabecalho, indice) => {
      const nome = normalizar(cabecalho);
      if (!nome) return;
      for (const campo of ordem) {
        if (mapa[campo] !== undefined) continue;
        const nomes = [...regras[campo]].sort((a, b) => b.length - a.length);
        for (const regra of nomes) {
          const casa = regra.length <= 2
            ? nome === regra
            : new RegExp('\\b' + regra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(nome);
          if (casa) { mapa[campo] = indice; break; }
        }
        if (mapa[campo] !== undefined) break;
      }
    });
    return mapa;
  }

  // SLA copiado do GLPI: a coluna "Tempo interno para solução +
  // Progresso" traz o prazo (ex.: "14-12-2026 11:02") e o % já
  // decorrido (ex.: "49%"). O painel usa o prazo do GLPI; sem ele,
  // volta para a estimativa alta 30 / média 240 min.
  function parseSlaGlpi(texto) {
    const t = String(texto || '');
    const m = t.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2})/);
    const p = t.match(/(\d+)\s*%/);
    if (!m && !p) return { prazo: '', progresso: null, texto: t.trim() };
    return {
      prazo: m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).toISOString() : '',
      progresso: p ? Number(p[1]) : null,
      texto: t.trim()
    };
  }

  // A linha de cabeçalho nem sempre é a primeira <tr> da tabela (o GLPI
  // pode ter linhas de filtro/ação antes). Procura a primeira linha que
  // contenha uma coluna de número (id/número/ticket).
  function lerTabela(doc) {
    const tabelas = [...(doc || document).querySelectorAll('table')];
    let melhor = { chamados: [], cabecalhos: [], mapa: {} };

    for (const tabela of tabelas) {
      const linhas = [...tabela.querySelectorAll('tr')];
      if (linhas.length < 2) continue;

      let idxCabecalho = -1;
      let cabecalhos = [];
      let mapa = {};
      for (let i = 0; i < linhas.length; i++) {
        const c = [...linhas[i].querySelectorAll('th,td')].map((x) => limparTextoCelula(x));
        const m = mapearColunas(c);
        if (m.numero !== undefined) { idxCabecalho = i; cabecalhos = c; mapa = m; break; }
      }
      if (idxCabecalho < 0) continue;

      const chamados = linhas.slice(idxCabecalho + 1).map((linha) => {
        const celulas = [...linha.querySelectorAll('td,th')].map((c) => limparTextoCelula(c));
        const valor = (campo) => mapa[campo] === undefined ? '' : (celulas[mapa[campo]] || '');
        const sla = parseSlaGlpi(valor('sla'));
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
          slaPrazo: sla.prazo,
          slaProgresso: sla.progresso,
          slaTexto: sla.texto
        };
      }).filter((c) => c.numero);

      if (chamados.length > melhor.chamados.length) melhor = { chamados, cabecalhos, mapa };
    }
    return melhor;
  }

  async function salvarDebug(debug) {
    try {
      await chrome.storage.local.set({ debugFilaGlpi: debug });
    } catch (e) { /* sem storage: ignora */ }
    try { console.log('[FilaGLPI] debug', debug); } catch (e) { /* ignora */ }
  }

  async function carregarConfig() {
    if (configCache) return configCache;
    configCache = await chrome.storage.sync.get({
      endpoint: DEFAULT_ENDPOINT,
      tecnicos: `Leandro Soares de Almeida Ferreira\nMatheus Lavra Brasil\nFábio de Araujo Luna\nRenato da Silva Pereira\nMarcus Vinicius Souza Santos\nGuilherme de Oliveira Nunes\nVictor Hugo de Carvalho Pereira\nJeane do Nascimento Baldez\nLeandro Mario dos Santos Rodrigues`,
      ativo: true,
      intervaloSegundos: INTERVALO_LEVE_SEGUNDOS
    });
    return configCache;
  }

  async function enviar() {
    const config = await carregarConfig();
    if (!config.ativo) {
      await salvarDebug({ quando: new Date().toISOString(), motivo: 'extensao desativada no popup (ativo=false)' });
      return;
    }
    if (!String(config.endpoint).includes('chave=')) config.endpoint = DEFAULT_ENDPOINT;
    const textoPagina = normalizar(document.body.innerText);
    if (!textoPagina.includes('presencial antonio carlos') || !textoPagina.includes('nao solucionado')) {
      await salvarDebug({
        quando: new Date().toISOString(),
        motivo: 'pagina ignorada: nao e a fila "presencial antonio carlos / nao solucionado"',
        temGrupo: textoPagina.includes('presencial antonio carlos'),
        temNaoSolucionado: textoPagina.includes('nao solucionado'),
        url: location.href
      });
      return;
    }

    const tecnicosPermitidos = config.tecnicos
      .split(/\r?\n|,/)
      .map((nome) => normalizar(nome))
      .filter(Boolean);
    const tecnicosCanonicos = config.tecnicos
      .split(/\r?\n|,/)
      .map((nome) => nome.trim())
      .filter(Boolean)
      .map((nome) => ({ nome, normalizado: normalizar(nome) }));

    const leitura = lerTabela(document);
    let todos = leitura.chamados;
    // Paginação real: o GLPI mostra "Exibindo 1 a X de Y". Se o total
    // já está na página atual, não há outras páginas — os links
    // "start=" da tela são de ordenação/filtro, não de paginação
    // (antes, 9 deles marcavam completo:false à toa).
    let totalNaFila = null;
    const mTotal = document.body.innerText.match(/Exibindo\s+1\s+a\s+\d+\s+de\s+(\d+)/i);
    if (mTotal) totalNaFila = parseInt(mTotal[1], 10);
    let completo = true;
    let urls = [];
    if (totalNaFila === null || totalNaFila > todos.length) {
      // Páginas extras só são buscadas de novo quando o total mudou
      // ou o cache venceu (60s); senão, reutiliza os chamados em cache.
      const agora = Date.now();
      if (cachePaginas.total === totalNaFila && agora - cachePaginas.quando < PAGINACAO_CACHE_MS) {
        todos = todos.concat(cachePaginas.chamados);
      } else {
        urls = [...new Set([...document.querySelectorAll('a[href*="start="]')]
          .filter((a) => /ticket\.php\?[^"]*start=\d+/.test(a.href) && /^(\d+|proxim[oa]|anterior|>>|<<)$/i.test((a.textContent || '').trim()))
          .map((a) => a.href)
          .filter((u) => u !== location.href))];
        const extras = [];
        for (const url of urls.slice(0, 20)) {
          try {
            const resposta = await fetch(url, { credentials: 'include' });
            if (!resposta.ok) throw new Error('pagina');
            const doc = new DOMParser().parseFromString(await resposta.text(), 'text/html');
            const daPagina = lerTabela(doc);
            if (!daPagina.chamados.length) throw new Error('vazia');
            extras.push(...daPagina.chamados);
          } catch (e) { completo = false; }
        }
        if (urls.length > 20) completo = false;
        cachePaginas = { total: totalNaFila, quando: agora, chamados: extras };
        todos = todos.concat(extras);
      }
    }
    // Canonicaliza o técnico de TODAS as páginas lidas.
    todos = todos.map((c) => ({ ...c, tecnico: canonicalizarTecnico(c.tecnico, tecnicosCanonicos) }));
    const vistos = new Set();
    todos = todos.filter((c) => !vistos.has(c.numero) && vistos.add(c.numero));
    let chamados = todos.filter((c) => normalizar(c.grupo).includes('presencial antonio carlos') && ['novo', 'em atendimento atribuido'].includes(normalizar(c.status)));
    if (tecnicosPermitidos.length) {
      // Técnico vazio com status "Em atendimento (atribuído)" fica como
      // em atendimento sem técnico — não é descartado nem vira aguardando.
      chamados = chamados.filter((c) => !c.tecnico || tecnicosPermitidos.includes(normalizar(c.tecnico)));
    }
    const filaVazia = /nenhum item encontrado/i.test(document.body.innerText);
    if (!chamados.length && !filaVazia) {
      await salvarDebug({
        quando: new Date().toISOString(), url: location.href,
        motivo: 'nenhum chamado passou no filtro (nada enviado ao painel)',
        cabecalhos: leitura.cabecalhos, mapa: leitura.mapa,
        lidos: todos.slice(0, 10), tecnicosPermitidos,
        completo, paginasExtras: urls.length
      });
      return;
    }

    await salvarDebug({
      quando: new Date().toISOString(), url: location.href,
      cabecalhos: leitura.cabecalhos, mapa: leitura.mapa,
      lidos: todos.slice(0, 10), filtrados: chamados.slice(0, 10),
      tecnicosPermitidos, completo, paginasExtras: urls.length,
      totalLidos: todos.length, totalFiltrados: chamados.length
    });

    const hash = JSON.stringify(chamados);
    if (hash === lastHash) {
      // Sem mudança na fila: heartbeat no máximo a cada 30s.
      if (Date.now() - ultimoHeartbeat < HEARTBEAT_MINIMO_MS) return;
      ultimoHeartbeat = Date.now();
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
    const config = await carregarConfig();
    const intervalo = Math.max(10, Number(config.intervaloSegundos) || INTERVALO_LEVE_SEGUNDOS) * 1000;
    clearInterval(timer);
    timer = setInterval(() => enviar().catch(() => {}), intervalo);
    enviar().catch(() => {});
  }

  // Não iniciar os timers fora de uma página do GLPI: o content script
  // é carregado em todas as abas, mas só a fila precisa da leitura
  // (antes, até o timer de recarga rodava em qualquer site).
  if (/ticket\.php|front\/|glpi/i.test(location.href) || /glpi/i.test(document.title)) {
    setInterval(() => {
      const texto = normalizar(document.body.innerText);
      if (texto.includes('presencial antonio carlos') && texto.includes('nao solucionado')) location.reload();
    }, RECARGA_MINUTOS * 60 * 1000);
    chrome.storage.onChanged.addListener(() => { configCache = null; agendar(); });
    agendar();
  }
})();
