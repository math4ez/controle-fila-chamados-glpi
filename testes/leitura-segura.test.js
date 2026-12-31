'use strict';
/* Testes do domínio de coleta segura, alimentador único, lock do doPost,
   otimização de leitura, virada de dia e arquivamento de SLA.
   Rode: node testes/leitura-segura.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const raiz = path.join(__dirname, '..');
const codeGs = fs.readFileSync(path.join(raiz, 'apps-script', 'Code.gs'), 'utf8');
const src01 = fs.readFileSync(path.join(raiz, 'src', '01-painel-e-chamados.gs'), 'utf8');

function novoCtx() {
  const ctx = vm.createContext({ console });
  vm.runInContext(codeGs, ctx);
  return ctx;
}

function planilhaCom(nums) {
  const linhas = [['numero', 'titulo', 'categoria', 'prioridade', 'status']];
  nums.forEach((n) => linhas.push([n, 't', 'c', 'Média', 'Em atendimento (atribuido)']));
  const aba = { getLastRow: () => linhas.length, getDataRange: () => ({ getValues: () => linhas }) };
  return { getSheetByName: () => aba };
}

const ch = (ns) => ns.map((n) => ({ numero: n }));
const dez = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'];

let total = 0;
function teste(nome, fn) {
  total++;
  try { fn(); console.log('ok -', nome); }
  catch (e) { console.error('FALHOU -', nome, '\n ', e.message); process.exitCode = 1; }
}

function comProps(ctx) {
  const props = {};
  ctx.PropertiesService = {
    getScriptProperties: () => ({
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: (k) => { delete props[k]; }
    })
  };
  return props;
}

function envelhecer(props) {
  const p = JSON.parse(props.snapshotPendente);
  p.quando = Date.now() - 20000;
  if (p.mapa) Object.values(p.mapa).forEach((e) => { e.quando = Date.now() - 20000; });
  props.snapshotPendente = JSON.stringify(p);
}

/* ---- Trava de duas leituras e confirmação por chamado ---- */
teste('leitura vazia sobre fila cheia não reconcilia na 1ª vez', () => {
  const ctx = novoCtx(); comProps(ctx);
  const r = ctx.avaliarSnapshot_(planilhaCom(dez), [], { snapshot: true });
  assert.strictEqual(r.reconciliar, false);
  assert.strictEqual(r.suspeito, true);
});
teste('leitura vazia repetida igual confirma na 2ª', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  ctx.avaliarSnapshot_(planilhaCom(dez), [], { snapshot: true });
  envelhecer(props);
  const r = ctx.avaliarSnapshot_(planilhaCom(dez), [], { snapshot: true });
  assert.strictEqual(r.reconciliar, true);
});
teste('fila vazia confirmada não reconcilia de imediato', () => {
  const ctx = novoCtx(); comProps(ctx);
  const r = ctx.avaliarSnapshot_(planilhaCom(dez), [], { snapshot: true, filaVaziaConfirmada: true });
  assert.strictEqual(r.reconciliar, false);
  assert.strictEqual(r.suspeito, true);
});
teste('leitura parcial declarada nunca reconcilia', () => {
  const ctx = novoCtx(); comProps(ctx);
  const r = ctx.avaliarSnapshot_(planilhaCom(dez), ch(['1']), { snapshot: false });
  assert.strictEqual(r.reconciliar, false);
  assert.strictEqual(r.suspeito, false);
});
teste('queda pequena (2 de 10) segura na 1ª e confirma na 2ª igual', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  const a = ctx.avaliarSnapshot_(planilhaCom(dez), ch(dez.slice(0, 8)), { snapshot: true });
  assert.strictEqual(a.reconciliar, false);
  assert.strictEqual(a.desaparecidos, 2);
  envelhecer(props);
  const b = ctx.avaliarSnapshot_(planilhaCom(dez), ch(dez.slice(0, 8)), { snapshot: true });
  assert.strictEqual(b.reconciliar, true);
});
teste('um único desaparecido segura na 1ª e leitura boa limpa pendência', () => {
  const ctx = novoCtx(); comProps(ctx);
  const a = ctx.avaliarSnapshot_(planilhaCom(dez), ch(dez.slice(0, 9)), { snapshot: true });
  assert.strictEqual(a.reconciliar, false);
  ctx.avaliarSnapshot_(planilhaCom(dez), ch(dez), { snapshot: true });
  const b = ctx.avaliarSnapshot_(planilhaCom(dez), ch(dez.slice(0, 9)), { snapshot: true });
  assert.strictEqual(b.reconciliar, false);
});
teste('queda em massa diferente não confirma a anterior', () => {
  const ctx = novoCtx(); comProps(ctx);
  ctx.avaliarSnapshot_(planilhaCom(dez), ch(['1', '2', '3']), { snapshot: true });
  const r = ctx.avaliarSnapshot_(planilhaCom(dez), ch(['4', '5', '6']), { snapshot: true });
  assert.strictEqual(r.reconciliar, false);
});
teste('retry com mesma leituraEm não confirma desaparecimento', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  const d = { snapshot: true, alimentadorId: 'a:1', leituraEm: 1000 };
  assert.strictEqual(ctx.avaliarSnapshot_(planilhaCom(['1']), [], d).reconciliar, false);
  envelhecer(props);
  assert.strictEqual(ctx.avaliarSnapshot_(planilhaCom(['1']), [], d).reconciliar, false);
});
teste('outro alimentador/aba não confirma desaparecimento', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  ctx.avaliarSnapshot_(planilhaCom(['1']), [], { snapshot: true, alimentadorId: 'a:1', leituraEm: 1000 });
  envelhecer(props);
  assert.strictEqual(
    ctx.avaliarSnapshot_(planilhaCom(['1']), [], { snapshot: true, alimentadorId: 'b:2', leituraEm: 2000 }).reconciliar,
    false
  );
});
teste('mesmo alimentador com leitura nova >= 15s confirma', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  ctx.avaliarSnapshot_(planilhaCom(['1']), [], { snapshot: true, alimentadorId: 'a:1', leituraEm: 1000 });
  envelhecer(props);
  assert.strictEqual(
    ctx.avaliarSnapshot_(planilhaCom(['1']), [], { snapshot: true, alimentadorId: 'a:1', leituraEm: 2000 }).reconciliar,
    true
  );
});
teste('assinatura mudando (outro chamado some depois) não zera relógio dos primeiros', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  const pl = planilhaCom(['41', '42', '45']);
  let r = ctx.avaliarSnapshot_(pl, [{ numero: '45' }], { snapshot: true, alimentadorId: 'perfilA:aba1', leituraEm: 1000 });
  assert.strictEqual(r.reconciliar, false);
  envelhecer(props);
  r = ctx.avaliarSnapshot_(pl, [], { snapshot: true, alimentadorId: 'perfilA:aba1', leituraEm: 2000 });
  assert.strictEqual(Array.from(r.confirmados).sort().join(','), '41,42');
  assert.strictEqual(r.reconciliar, true);
});
teste('perfil muda ao reinstalar extensão, mas mesma aba confirma', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  const pl = planilhaCom(['41']);
  ctx.avaliarSnapshot_(pl, [], { snapshot: true, alimentadorId: 'perfilA:aba1', leituraEm: 1000 });
  envelhecer(props);
  const r = ctx.avaliarSnapshot_(pl, [], { snapshot: true, alimentadorId: 'perfilB:aba1', leituraEm: 2000 });
  assert.strictEqual(r.reconciliar, true);
});
teste('leitura fora de ordem é detectada; sem leituraEm não bloqueia', () => {
  const ctx = novoCtx(); comProps(ctx);
  assert.strictEqual(ctx.leituraForaDeOrdem_({ leituraEm: 2000 }), false);
  assert.strictEqual(ctx.leituraForaDeOrdem_({ leituraEm: 1000 }), true);
  assert.strictEqual(ctx.leituraForaDeOrdem_({}), false);
});

/* ---- Alimentador único ---- */
teste('alimentador legado principal nunca lidera; novo toma dele na hora', () => {
  const ctx = novoCtx(); const props = comProps(ctx);
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) };
  assert.strictEqual(ctx.reivindicarAlimentador_('principal').lider, false);
  props.alimentadorId = 'principal';
  props.alimentadorQuando = String(Date.now());
  assert.strictEqual(ctx.reivindicarAlimentador_('perfil:aba1').lider, true);
  assert.strictEqual(ctx.reivindicarAlimentador_('perfil:aba2').lider, false);
});

/* ---- Performance, lock no doPost, virada de dia e arquivamento ---- */
teste('valoresAba_ lê apenas a cauda e colunas pedidas', () => {
  const ctx = novoCtx();
  let pedido = null;
  const aba = {
    getLastRow: () => 10001,
    getRange: (r, c, l, cols) => {
      pedido = [r, c, l, cols];
      return { getValues: () => Array.from({ length: l }, () => [r]) };
    }
  };
  const v = ctx.valoresAba_(aba, 5, 30);
  assert.deepStrictEqual(pedido, [9971, 1, 31, 5]);
  assert.strictEqual(v.length, 31);
});
teste('gravarChamados_ não grava histórico atualizado nem reescreve linha igual', () => {
  const ctx = novoCtx();
  const linhas = [
    ctx.COLUNAS,
    ['1', 't', 'c', 'Média', 'Em atendimento (atribuído)', 'Técnico 05', new Date(2026, 11, 22, 8), new Date(2026, 11, 22, 8), new Date(2026, 11, 22, 8), '', 1]
  ];
  let writes = 0, hist = null;
  const abaCh = { getLastRow: () => linhas.length, getRange: () => ({ setValues: () => { writes++; } }) };
  const abaHist = { getLastRow: () => 1, getRange: () => ({ setValues: (v) => { hist = v; } }) };
  const planilha = { getSheetByName: (n) => (n === 'Historico' ? abaHist : abaCh) };
  ctx.girarVezPorAssumidos_ = () => {};
  const r = ctx.gravarChamados_(planilha, [{
    numero: '1', titulo: 't', categoria: 'c', prioridade: 'Média',
    status: 'Em atendimento (atribuído)', tecnico: 'Técnico 05',
    abertura: new Date(2026, 11, 22, 8), atualizacao: new Date(2026, 11, 22, 8), sla_prazo: '', sla_progresso: 1
  }], 'ext', linhas.map((l) => l.slice()));
  assert.strictEqual(r.atualizados, 1);
  assert.strictEqual(writes, 0);
  assert.strictEqual(hist, null);
});
teste('obterEstadoComLeitura sem mudança não abre planilha', () => {
  const ctx = novoCtx();
  ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: (k) => (k === 'estadoVersao' ? '7' : null) }) };
  ctx.obterOuCriarPlanilha_ = () => { throw new Error('não deveria abrir planilha'); };
  assert.strictEqual(ctx.obterEstadoComLeitura('7').semMudanca, true);
});
teste('virada de dia reivindica diaPainel antes de arquivar + flush + diag', () => {
  assert.ok(/props\.setProperty\(\s*'diaPainel'\s*,\s*hoje\s*\)\s*;\s*arquivarDiaInterno_\(\)/.test(src01));
  assert.ok(/totalApos\s*:\s*diagTotal/.test(src01));
  assert.ok(/totalLidos\s*:\s*chamados\.length/.test(src01));
  assert.ok(src01.includes('SpreadsheetApp.flush()'));
});
teste('doPost retorna ocupado:true quando ScriptLock está ocupado', () => {
  const ctx = novoCtx();
  const props = comProps(ctx);
  props.diaPainel = '2026-12-27';
  ctx.Utilities = { formatDate: () => '2026-12-27' };
  ctx.Session = { getScriptTimeZone: () => 'America/Sao_Paulo' };
  ctx.ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: (texto) => ({ _texto: texto, setMimeType() { return this; } })
  };
  let chamadasLock = 0;
  ctx.LockService = {
    getScriptLock: () => ({ tryLock: () => (++chamadasLock === 1), releaseLock: () => {} })
  };
  ctx.obterOuCriarPlanilha_ = () => ({});
  const resp = ctx.doPost({
    parameter: { chave: ctx.CONFIG.CHAVE },
    postData: { contents: JSON.stringify({ alimentadorId: 'perfil1:aba1', chamados: [] }) }
  });
  const corpo = JSON.parse(resp._texto);
  assert.strictEqual(corpo.ok, false);
  assert.strictEqual(corpo.ocupado, true);
});
teste('AjustesCarga declara as 5 colunas incluindo motivo', () => {
  const ctx = novoCtx();
  assert.deepStrictEqual(
    Array.from(ctx.COLUNAS_AJUSTES_CARGA),
    ['tecnico', 'ajuste_atend', 'ajuste_concl', 'atualizado_em', 'motivo']
  );
});
teste('arquivarDiaInterno_ preserva sla_prazo e sla_progresso (12 colunas)', () => {
  const ctx = novoCtx();
  const abas = {};
  function criarAba(nome) {
    const linhas = [];
    return {
      nome, linhas,
      getLastRow: () => linhas.length,
      getLastColumn: () => (linhas[0] ? linhas[0].length : 0),
      appendRow: (r) => linhas.push(r.slice()),
      getDataRange: () => ({ getValues: () => linhas.map((l) => l.slice()) }),
      getRange: (r, c, nr, nc) => ({
        getValues: () => linhas.slice(r - 1, r - 1 + nr).map((l) => l.slice(c - 1, c - 1 + nc)),
        setValues: (vals) => {
          for (let i = 0; i < vals.length; i++) {
            const idx = r - 1 + i;
            if (!linhas[idx]) linhas[idx] = [];
            for (let j = 0; j < vals[i].length; j++) linhas[idx][c - 1 + j] = vals[i][j];
          }
        },
        setValue: (val) => {
          if (!linhas[r - 1]) linhas[r - 1] = [];
          linhas[r - 1][c - 1] = val;
        },
        clearContent: () => {}
      }),
      deleteRows: () => {}
    };
  }
  const planilha = {
    getSheetByName: (n) => abas[n] || null,
    insertSheet: (n) => { abas[n] = criarAba(n); return abas[n]; }
  };
  ctx.obterOuCriarPlanilha_ = () => planilha;
  ctx.Utilities = { formatDate: () => '2026-12-26' };
  ctx.Session = { getScriptTimeZone: () => 'America/Sao_Paulo' };
  ctx.resetarPainel = () => ({ ok: true });
  ctx.arquivarAjustesDoDia_ = () => 0;

  const abaCh = planilha.insertSheet('Chamados');
  abaCh.appendRow(ctx.COLUNAS.slice());
  abaCh.appendRow([
    '999', 'Sem rede', 'Rede', 'Alta', 'Solucionado',
    'Técnico 02', '2026-12-26T10:00:00Z', '2026-12-26T10:20:00Z',
    '2026-12-26T10:01:00Z', '2026-12-26T10:30:00Z', 66
  ]);
  ctx.arquivarDiaInterno_();
  const hist = abas.HistoricoDiario;
  assert.strictEqual(hist.linhas.length, 2);
  assert.strictEqual(hist.linhas[1].length, 12);
  assert.strictEqual(hist.linhas[1][10], '2026-12-26T10:30:00Z');
  assert.strictEqual(hist.linhas[1][11], 66);
});

console.log(total + ' testes de leitura segura e servidor');
