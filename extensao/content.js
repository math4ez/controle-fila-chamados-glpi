(() => {
  const DEFAULT_ENDPOINT = 'URL_DO_SEU_APPS_SCRIPT?chave=SUA_CHAVE_AQUI';
  const VERSAO_EXTENSAO = '2.3.4';
  const CONFIG_VERSAO = 2;
  const TECNICOS_PADRAO = [
    'Técnico 01', 'Técnico 02',
    'Técnico 03', 'Técnico 04',
    'Técnico 05', 'Técnico 06',
    'Técnico 07', 'Técnico 08',
    'Técnico 09', 'Técnico 10',
    'Técnico 11'
  ];
  // Configure com o nome normalizado do seu grupo no GLPI (minúsculas, sem acentos).
  const GRUPO_GLPI_NORMALIZADO = 'seu grupo tecnico';
  // Modo leve (2.3.0): leitura a cada 30s, recarga da página a cada
  // 2 min (só na aba líder), heartbeat a cada 60s, páginas extras da
  // paginação buscadas no máximo a cada 3 min, debug gravado só em
  // erro/mudança, freio automático após falhas e alimentador único:
  // só uma aba/PC alimenta o painel; as outras ficam em espera sem
  // paginar nem recarregar o GLPI.
  const INTERVALO_LEVE_SEGUNDOS = 30;
  const RECARGA_MINUTOS = 2;
  const HEARTBEAT_MINIMO_MS = 60 * 1000;
  const PAGINACAO_CACHE_MS = 3 * 60 * 1000;
  const LIDERANCA_CACHE_MS = 15 * 1000;
  const REENVIO_COMPLETO_MS = 60 * 1000;
  const ID_ABA = (() => { try { let v = sessionStorage.getItem('filaGlpiAbaId'); if (!v) { v = Math.random().toString(36).slice(2, 10); sessionStorage.setItem('filaGlpiAbaId', v); } return v; } catch (e) { return Math.random().toString(36).slice(2, 10); } })(); // v2.3.2: estavel na recarga; antes cada reload era um alimentador novo e esperava o TTL de 120s do anterior (leitura envelhecendo 2min)
  let timer = null;
  let lastHash = '';
  let ultimoHeartbeat = 0;
  let ultimoEnvioCompleto = 0;
  let cachePaginas = { total: null, quando: 0, chamados: [] };
  let configCache = null;

  function configPadrao() {
    return {
      endpoint: DEFAULT_ENDPOINT,
      tecnicos: TECNICOS_PADRAO.join('\n'),
      ativo: true,
      intervaloSegundos: INTERVALO_LEVE_SEGUNDOS,
      configVersao: CONFIG_VERSAO
    };
  }
  // v2.3.3: chrome.storage pode devolver null/undefined ou valores
  // de tipo errado (contexto invalidado ao atualizar a extensao com
  // a aba aberta). Nunca deixar config nula chegar aos usos:
  // content.js:595 quebrava em config.intervaloSegundos e o timer
  // nunca era criado.
  function normalizarConfig(bruta) {
    const base = configPadrao();
    if (!bruta || typeof bruta !== 'object') return base;
    return {
      endpoint: typeof bruta.endpoint === 'string' && bruta.endpoint.includes('chave=') ? bruta.endpoint : base.endpoint,
      tecnicos: typeof bruta.tecnicos === 'string' && bruta.tecnicos.trim() ? bruta.tecnicos : base.tecnicos,
      ativo: bruta.ativo === undefined ? true : !!bruta.ativo,
      intervaloSegundos: Math.max(INTERVALO_LEVE_SEGUNDOS, Number(bruta.intervaloSegundos) || INTERVALO_LEVE_SEGUNDOS),
      configVersao: Number(bruta.configVersao) || 0
    };
  }
  let alimentadorId = null;
  let souLider = false;
  let ultimaChecagemLideranca = 0;
  let falhasSeguidas = 0;
  let proximaTentativaEm = 0;
  let emExecucao = false;
  let assinaturaDebug = '';

  function normalizar(texto) {
    return String(texto || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function textoPaginaCompleto() {
    const partes = [document.body ? document.body.innerText : ''];
    document.querySelectorAll('select').forEach((sel) => {
      const opt = sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
      if (opt) partes.push(opt.text);
    });
    document.querySelectorAll('input, [title], .select2-selection__rendered, .select2-selection').forEach((el) => {
      partes.push(el.value || '');
      partes.push(el.getAttribute && el.getAttribute('title') || '');
      partes.push(el.textContent || '');
    });
    return normalizar(partes.join(' '));
  }

  function ehFilaConfigurada() {
    const texto = textoPaginaCompleto();
    if (texto.includes(GRUPO_GLPI_NORMALIZADO) && texto.includes('nao solucionado')) return true;
    // Ao navegar/recarregar, o nome do grupo pode ficar só no filtro
    // desenhado pelo GLPI, fora do
    // texto legível. Na página de chamados com status Não solucionado,
    // é a fila de trabalho aberta pelo técnico.
    return /ticket\.php/.test(location.href) && texto.includes('nao solucionado');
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
  // nome repetido com iniciais/e-mail/localização no tooltip.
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

  // Debug só é gravado quando o conteúdo muda (erro novo, fila mudou,
  // entrou/saiu da liderança). Antes gravava a cada leitura, escrevendo
  // no disco do PC sem necessidade.
  async function salvarDebug(debug) {
    debug = {
      versaoExtensao: VERSAO_EXTENSAO,
      alimentadorId: alimentadorId || ('aba:' + ID_ABA),
      endpoint: (configCache && configCache.endpoint) || DEFAULT_ENDPOINT,
      ...debug
    };
    const copia = { ...debug };
    delete copia.quando;
    const assinatura = JSON.stringify(copia);
    if (assinatura === assinaturaDebug) return;
    assinaturaDebug = assinatura;
    try {
      await chrome.storage.local.set({ debugFilaGlpi: debug });
    } catch (e) { /* sem storage: ignora */ }
    try { console.log('[FilaGLPI] debug', debug); } catch (e) { /* ignora */ }
  }

  // Identidade desta aba como alimentadora: perfil do navegador + aba.
  // Duas abas da fila no mesmo PC também disputam; só uma lidera.
  async function obterAlimentadorId() {
    if (alimentadorId) return alimentadorId;
    let perfil = '';
    try {
      const guardado = await chrome.storage.local.get({ alimentadorPerfilId: '' });
      perfil = guardado.alimentadorPerfilId;
      if (!perfil) {
        perfil = Math.random().toString(36).slice(2, 12);
        await chrome.storage.local.set({ alimentadorPerfilId: perfil });
      }
    } catch (e) { perfil = 'sem-storage'; }
    alimentadorId = perfil + ':' + ID_ABA;
    return alimentadorId;
  }

  // Freio automático: após falha de rede/GLPI lento, espera cada vez
  // mais (30s, 1, 2 até 4 min) em vez de insistir no mesmo ritmo.
  // Só entra depois dos retries do envio (ver enviarAoPainel).
  function registrarFalha() {
    falhasSeguidas++;
    const esperaMs = Math.min(4 * 60 * 1000, 30 * 1000 * Math.pow(2, falhasSeguidas - 1));
    proximaTentativaEm = Date.now() + esperaMs;
  }
  function registrarSucesso() {
    falhasSeguidas = 0;
    proximaTentativaEm = 0;
  }

  async function buscarComTimeout(url, opcoes, timeoutMs) {
    // Chamadas ao painel (Google) vão pelo service worker da extensão:
    // fetch direto da página do GLPI é bloqueado por CORS. Chamadas ao
    // próprio GLPI (paginação) continuam diretas, mesma origem.
    if (/script\.google/.test(url)) {
      const r = await Promise.race([
        chrome.runtime.sendMessage({ tipo: 'fetchPainel', url, opcoes: opcoes || {} }),
        new Promise((_, rejeitar) => setTimeout(() => rejeitar(new Error('timeout')), timeoutMs))
      ]);
      if (!r || r.erro) throw new Error(r && r.erro || 'sem resposta do service worker');
      return {
        ok: r.ok,
        status: r.status,
        text: async () => r.texto,
        json: async () => JSON.parse(r.texto)
      };
    }
    const controle = new AbortController();
    const relogio = setTimeout(() => controle.abort(), timeoutMs);
    try {
      return await fetch(url, { ...(opcoes || {}), signal: controle.signal });
    } finally {
      clearTimeout(relogio);
    }
  }

  // Alimentador único: pergunta ao painel (Google, não ao GLPI) se esta
  // aba é a líder. Quem não é líder não pagina nem recarrega o GLPI;
  // só reconsulta a liderança a cada minuto. Se a aba líder fechar, a
  // trava expira no servidor em até 2 min e outra assume sozinha.
  async function garantirLideranca(config) {
    config = normalizarConfig(config);
    const agora = Date.now();
    if (agora - ultimaChecagemLideranca < LIDERANCA_CACHE_MS) return souLider;
    const id = await obterAlimentadorId();
    const separador = config.endpoint.includes('?') ? '&' : '?';
    const url = config.endpoint + separador + 'acao=alimentador&id=' + encodeURIComponent(id);
    try {
      const resposta = await buscarComTimeout(url, { method: 'GET' }, 15000);
      const dados = await resposta.json();
      const eraLider = souLider;
      souLider = !!(dados && dados.lider);
      ultimaChecagemLideranca = agora;
      registrarSucesso();
      if (souLider !== eraLider) {
        await salvarDebug({
          quando: new Date().toISOString(),
          motivo: souLider
            ? 'esta aba assumiu como alimentadora única do painel'
            : 'outro computador/aba já alimenta o painel; esta aba fica em espera (sem paginar nem recarregar o GLPI)'
        });
      }
      return souLider;
    } catch (e) {
      // v2.3.2: sem freio aqui; freio na lideranca bloqueava o ciclo inteiro
      await salvarDebug({
        quando: new Date().toISOString(),
        motivo: 'falha ao consultar lideranca no painel',
        erro: String(e && e.message || e)
      });
      // Sem resposta do painel: quem já era líder continua (o servidor
      // barra duplicado); quem não era, espera sem pesar no GLPI.
      ultimaChecagemLideranca = agora;
      return souLider;
    }
  }

  async function carregarConfig() {
    if (configCache) return configCache;
    let salvo = null;
    try {
      salvo = await chrome.storage.sync.get(configPadrao());
    } catch (e) {
      salvo = null; // contexto invalidado/storage indisponivel: defaults
    }
    let config = normalizarConfig(salvo);
    if (config.configVersao < CONFIG_VERSAO) {
      const atuais = String(config.tecnicos || '').split(/\r?\n|,/).map((n) => n.trim()).filter(Boolean);
      const conhecidos = new Set(atuais.map(normalizar));
      for (const nome of TECNICOS_PADRAO) {
        if (!conhecidos.has(normalizar(nome))) atuais.push(nome);
      }
      const endpointAtual = /^https?:\/\//i.test(config.endpoint) && config.endpoint.includes('chave=')
        ? config.endpoint
        : DEFAULT_ENDPOINT;
      config = { ...config, endpoint: endpointAtual, tecnicos: atuais.join('\n'), configVersao: CONFIG_VERSAO };
      try { await chrome.storage.sync.set(config); } catch (e) { /* segue com cache */ }
    }
    configCache = normalizarConfig(config);
    return configCache;
  }

  async function enviarInterno() {
    if (Date.now() < proximaTentativaEm) return; // freio após falha
    const config = normalizarConfig(await carregarConfig());
    if (!config.ativo) {
      await salvarDebug({ quando: new Date().toISOString(), motivo: 'extensao desativada no popup (ativo=false)' });
      return;
    }
    if (!String(config.endpoint).includes('chave=')) config.endpoint = DEFAULT_ENDPOINT;
    if (!/^https?:\/\//i.test(config.endpoint) || config.endpoint.includes('URL_DO_SEU_APPS_SCRIPT') || config.endpoint.includes('SUA_CHAVE_AQUI')) {
      await salvarDebug({ quando: new Date().toISOString(), motivo: 'configure a URL do Apps Script e a chave no popup da extensao' });
      return;
    }
    const textoPagina = textoPaginaCompleto();
    if (!ehFilaConfigurada()) {
      await salvarDebug({
        quando: new Date().toISOString(),
        motivo: 'pagina ignorada: nao e a fila do grupo configurado / nao solucionado',
        temGrupo: textoPagina.includes(GRUPO_GLPI_NORMALIZADO),
        temNaoSolucionado: textoPagina.includes('nao solucionado'),
        url: location.href
      });
      return;
    }

    // Alimentador unico de verdade (v2.3.0): so a aba lider le/envia.
    // Antes souLider era forcado true e toda aba alimentava; uma aba
    // antiga sem tecnicos novos zerava chamados da nova.
    if (!(await garantirLideranca(config))) return;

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
    const mTotal = document.body.innerText.match(/Exibindo\s+\d+\s+a\s+\d+\s+de\s+(\d+)/i);
    if (mTotal) totalNaFila = parseInt(mTotal[1], 10);
    let completo = true;
    let urls = [];
    if (totalNaFila === null || totalNaFila > todos.length) {
      // Páginas extras são buscadas no máximo a cada 3 min, mesmo se o
      // total da fila mudar no meio. Entre buscas, reutiliza o cache:
      // a 1ª página continua fresca, as demais podem atrasar até 3 min.
      const agora = Date.now();
      if (cachePaginas.quando && agora - cachePaginas.quando < PAGINACAO_CACHE_MS) {
        // Extras em cache podem estar velhos: leitura parcial, o
        // servidor nao reconcilia sumidos com ela (v2.2.0).
        completo = false;
        todos = todos.concat(cachePaginas.chamados);
      } else {
        urls = [...new Set([...document.querySelectorAll('a[href*="start="]')]
          .filter((a) => /ticket\.php\?[^"]*start=\d+/.test(a.href) && /^(\d+|proxim[oa]|anterior|>>|<<)$/i.test((a.textContent || '').trim()))
          .map((a) => a.href)
          .filter((u) => u !== location.href))];
        const extras = [];
        for (const url of urls.slice(0, 20)) {
          try {
            const resposta = await buscarComTimeout(url, { credentials: 'include' }, 15000);
            if (!resposta.ok) throw new Error('pagina');
            const doc = new DOMParser().parseFromString(await resposta.text(), 'text/html');
            const daPagina = lerTabela(doc);
            if (!daPagina.chamados.length) throw new Error('vazia');
            extras.push(...daPagina.chamados);
          } catch (e) {
            // GLPI lento/falhando: para de buscar páginas e aciona o
            // freio, em vez de tentar as 20 páginas em sequência.
            completo = false;
            registrarFalha();
            break;
          }
        }
        if (urls.length > 20) completo = false;
        if (!urls.length) completo = false; // total maior que a pagina, sem links = parcial
        cachePaginas = { total: totalNaFila, quando: agora, chamados: extras };
        todos = todos.concat(extras);
      }
    }
    // Canonicaliza o técnico de TODAS as páginas lidas.
    todos = todos.map((c) => ({ ...c, tecnico: canonicalizarTecnico(c.tecnico, tecnicosCanonicos) }));
    const vistos = new Set();
    todos = todos.filter((c) => !vistos.has(c.numero) && vistos.add(c.numero));
    let chamados = todos.filter((c) => normalizar(c.grupo).includes(GRUPO_GLPI_NORMALIZADO) && ['novo', 'em atendimento atribuido'].includes(normalizar(c.status)));
    if (tecnicosPermitidos.length) {
      // Técnico vazio com status "Em atendimento (atribuído)" fica como
      // em atendimento sem técnico — não é descartado nem vira aguardando.
      chamados = chamados.filter((c) => !c.tecnico || tecnicosPermitidos.includes(normalizar(c.tecnico)));
    }
    const filaVazia = /nenhum item encontrado/i.test(document.body.innerText);
    // v2.3.4 (28/12/2026): tela vazia real do GLPI nao traz tabela nem
    // "Exibindo 1 a X de Y" (totalNaFila fica null) e a leitura ia como
    // parcial para sempre: chamado atendido/sumido nunca reconciliava.
    // "Nenhum item encontrado" + 0 lidos + 0 filtrados e prova de fila
    // vazia; o servidor ainda exige 2 leituras seguidas da mesma aba
    // (>=15s) antes de marcar sumidos como solucionados.
    const filaVaziaConfirmada = filaVazia && !todos.length && !chamados.length &&
      (totalNaFila === null || totalNaFila === 0);
    if (filaVaziaConfirmada) completo = true;
    // Snapshot completo exige prova: total declarado pelo GLPI lido
    // por inteiro, ou tela de fila vazia. Sem prova = parcial, e o
    // servidor nao marca sumidos como solucionados (contadores
    // zerando em 22/12/2026 vinham de snapshot parcial disfarcado).
    if (completo && !filaVazia && (totalNaFila === null || todos.length < totalNaFila)) completo = false;
    // v2.3.2: pagina tinha chamados mas nenhum passou no filtro = parcial,
    // nunca snapshot completo vazio (zerava o painel na 2a leitura igual)
    if (!chamados.length && todos.length) completo = false;

    await salvarDebug({
      quando: new Date().toISOString(), url: location.href,
      cabecalhos: leitura.cabecalhos, mapa: leitura.mapa,
      lidos: todos.slice(0, 10), filtrados: chamados.slice(0, 10),
      tecnicosPermitidos, completo, filaVazia, filaVaziaConfirmada, totalNaFila, paginasExtras: urls.length,
      totalLidos: todos.length, totalFiltrados: chamados.length
    });

    const id = await obterAlimentadorId();
    const leituraEmCorpo = Date.now();
    const enviarAoPainel = async (corpo, tentativa) => {
      tentativa = tentativa || 0;
      let resposta;
      try {
        resposta = await buscarComTimeout(config.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ origem: 'extensao-glpi', alimentadorId: id, versaoExtensao: VERSAO_EXTENSAO, leituraEm: leituraEmCorpo, ...corpo })
        }, 45000);
      } catch (e) {
        // Timeout/rede: tenta de novo (3s, 8s) antes do freio. O
        // servidor ignora reconciliacao de leitura fora de ordem.
        if (tentativa < 1) {
          await new Promise((r) => setTimeout(r, 3000));
          return enviarAoPainel(corpo, tentativa + 1);
        }
        throw e;
      }
      const textoResposta = await resposta.text().catch(() => '');
      let dados = null;
      try { dados = JSON.parse(textoResposta); } catch (e) { dados = null; }
      await salvarDebug({
        quando: new Date().toISOString(),
        motivo: 'resposta do painel ao envio',
        status: resposta.status,
        ok: resposta.ok,
        inicioResposta: String(textoResposta || '').slice(0, 200)
      });
      if (dados && dados.espera) {
        souLider = false;
        ultimaChecagemLideranca = Date.now();
        await salvarDebug({
          quando: new Date().toISOString(),
          motivo: 'outro computador/aba assumiu como alimentador; esta aba fica em espera'
        });
        return false;
      }
      if (dados && dados.ocupado) return false; // servidor ocupado: reenvia no proximo ciclo, sem freio nem perder lideranca
      if (!dados || dados.ok === false) { if (!corpo.heartbeat) registrarFalha(); return false; }
      registrarSucesso();
      // Servidor achou a queda suspeita e nao reconciliou: retorna
      // false sem freio p/ a proxima leitura (30s) reenviar igual e
      // confirmar (trava de duas leituras, v34/v2.2.0).
      if (dados && dados.suspeito) return false;
      return true;
    };

    const hash = JSON.stringify(chamados.map((x) => ({ ...x, slaProgresso: null, slaTexto: '' })));
    // Reenvio completo a cada 2 min mesmo sem mudanca: se algo marcou
    // chamado como solucionado por fora, o painel se autocorrige em
    // vez de esperar o hash mudar (ex.: SLA % virar).
    if (hash === lastHash && Date.now() - ultimoEnvioCompleto < REENVIO_COMPLETO_MS) {
      // Sem mudança na fila: heartbeat no máximo a cada 60s (também
      // renova a trava de alimentador único no servidor).
      if (Date.now() - ultimoHeartbeat < HEARTBEAT_MINIMO_MS) return;
      ultimoHeartbeat = Date.now();
      try { await enviarAoPainel({ heartbeat: true }); }
      catch (e) { /* heartbeat falho nao freia a leitura */ }
      return;
    }

    try {
      if (await enviarAoPainel({ snapshot: completo, chamados, totalNaFila, totalLidos: todos.length, filaVaziaConfirmada })) { lastHash = hash; ultimoEnvioCompleto = Date.now(); }
    } catch (e) {
      registrarFalha();
      await salvarDebug({
        quando: new Date().toISOString(),
        motivo: 'falha ao enviar ao painel; freio automático acionado',
        erro: String(e && e.message || e)
      });
    }
  }

  // Um ciclo por vez: se o painel/GLPI demorar, o próximo ciclo não
  // empilha em cima do anterior.
  async function enviar() {
    if (emExecucao) return;
    emExecucao = true;
    try { await enviarInterno(); } finally { emExecucao = false; }
  }

  async function agendar() {
    const config = normalizarConfig(await carregarConfig().catch(() => null));
    // Modo leve: nunca ler mais rápido que a cada 30s, mesmo se um
    // intervalo menor tiver ficado salvo de uma versão anterior.
    const intervalo = Math.max(INTERVALO_LEVE_SEGUNDOS, Number(config.intervaloSegundos) || INTERVALO_LEVE_SEGUNDOS) * 1000;
    clearInterval(timer);
    timer = setInterval(() => enviar().catch(() => {}), intervalo);
    enviar().catch(() => {});
  }

  // Não iniciar os timers fora de uma página do GLPI: o content script
  // é carregado em todas as abas, mas só a fila precisa da leitura
  // (antes, até o timer de recarga rodava em qualquer site).
  if (/ticket\.php|front\/|glpi/i.test(location.href) || /glpi/i.test(document.title)) {
    setInterval(() => {
      if (!souLider) return; // aba em espera não recarrega o GLPI
      const texto = textoPaginaCompleto();
      if (ehFilaConfigurada()) location.reload();
    }, RECARGA_MINUTOS * 60 * 1000);
    chrome.storage.onChanged.addListener(() => { configCache = null; agendar().catch(() => {}); });
    agendar().catch(() => {});
  }
})();
