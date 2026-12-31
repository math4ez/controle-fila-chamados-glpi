'use strict';
/* Testes do domínio da vez, eventos/replay, pausa/volta, desfazer,
   tempo até assumir, resumo diário e ajustes manuais no relatório.
   Rode: node testes/vez.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const codigo = fs.readFileSync(
  path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const ctx = vm.createContext({ console });
vm.runInContext(codigo, ctx);

const A = 'Técnico 01';
const B = 'Técnico 02';
const C = 'Técnico 03';
const D = 'Técnico 04';
const E = 'Técnico 05';

function estado(ordem, creditos) {
  const detalhes = {};
  ordem.forEach((n) => {
    detalhes[n] = { estado: 'na_vez', chegada_em: '', credito: (creditos || {})[n] || 0 };
  });
  return { ordem: ordem.slice(), detalhes };
}

function abaFalsa(cabecalho) {
  return {
    linhas: [cabecalho.slice()],
    getLastRow() { return this.linhas.length; },
    getLastColumn() { return this.linhas[0].length; },
    getDataRange() { const l = this.linhas; return { getValues: () => l.map((r) => r.slice()) }; },
    appendRow(r) { this.linhas.push(r.slice()); },
    insertRowsAfter(pos, qtd) { for (let i = 0; i < qtd; i++) this.linhas.splice(pos, 0, []); },
    deleteRows(pos, qtd) { this.linhas.splice(pos - 1, qtd); },
    getRange(linha, coluna, nLinhas, nColunas) {
      const aba = this;
      return {
        setValue(v) { aba.linhas[linha - 1][coluna - 1] = v; },
        setValues(vals) { vals.forEach((r, i) => r.forEach((v, j) => { aba.linhas[linha - 1 + i][coluna - 1 + j] = v; })); },
        getValues() { return aba.linhas.slice(linha - 1, linha - 1 + (nLinhas || 1)).map((r) => r.slice(coluna - 1, coluna - 1 + (nColunas || 1))); }
      };
    }
  };
}

function planilhaFalsa() {
  const abas = {};
  return {
    abas,
    getSheetByName(nome) { return abas[nome] || null; },
    insertSheet(nome) { abas[nome] = abaFalsa([]); abas[nome].linhas = []; return abas[nome]; }
  };
}

let total = 0;
function teste(nome, fn) {
  total++;
  try { fn(); console.log('ok -', nome); }
  catch (e) { console.error('FALHOU -', nome, '\n ', e.message); process.exitCode = 1; }
}

teste('cheguei: quem chega por último atende primeiro', () => {
  const e = estado([A, B]);
  ctx.vezChegar_(e, C, new Date());
  assert.deepStrictEqual(e.ordem, [C, A, B]);
});
teste('primeiro assume: gira para o fim, ordem dos demais mantida', () => {
  const e = estado([A, B, C, D]);
  const r = ctx.vezAssumir_(e, A, new Date());
  assert.strictEqual(r.tipo, 'giro');
  assert.deepStrictEqual(e.ordem, [B, C, D, A]);
});
teste('assume fora da vez: mantém posição e ganha crédito', () => {
  const e = estado([A, B, C]);
  const r = ctx.vezAssumir_(e, C, new Date());
  assert.strictEqual(r.tipo, 'fora_da_vez');
  assert.deepStrictEqual(e.ordem, [A, B, C]);
  assert.strictEqual(e.detalhes[C].credito, 1);
});
teste('crédito acumula em assumidas repetidas fora da vez', () => {
  const e = estado([A, B, C]);
  ctx.vezAssumir_(e, C, new Date());
  ctx.vezAssumir_(e, C, new Date());
  assert.strictEqual(e.detalhes[C].credito, 2);
});
teste('pulo automático: crédito consome e vai para o fim ao chegar a vez', () => {
  const e = estado([A, B, C], { [B]: 1 });
  ctx.vezAssumir_(e, A, new Date());
  assert.deepStrictEqual(e.ordem, [C, A, B]);
  assert.strictEqual(e.detalhes[B].credito, 0);
});
teste('quem não está na vez assume: não entra nem ganha crédito', () => {
  const e = estado([A, B]);
  e.detalhes[C] = { estado: 'nao_chegou', chegada_em: '', credito: 0 };
  const r = ctx.vezAssumir_(e, C, new Date());
  assert.strictEqual(r.tipo, 'sem_vez');
  assert.deepStrictEqual(e.ordem, [A, B]);
  assert.strictEqual(e.detalhes[C].credito, 0);
});
teste('"É a vez dele" na vez: gira mantendo a ordem relativa', () => {
  const e = estado([A, B, C, D]);
  assert.strictEqual(ctx.vezMover_(e, C, 'vez', new Date()), true);
  assert.deepStrictEqual(e.ordem, [C, D, A, B]);
});
teste('"É a vez dele" fora da vez: entra como próximo e zera crédito', () => {
  const e = estado([A, B], { [C]: 2 });
  e.detalhes[C] = { estado: 'fora', chegada_em: '', credito: 2 };
  assert.strictEqual(ctx.vezMover_(e, C, 'vez', new Date()), true);
  assert.deepStrictEqual(e.ordem, [C, A, B]);
  assert.strictEqual(e.detalhes[C].credito, 0);
});
teste('correções manuais subir/descer/frente/fim', () => {
  const e = estado([A, B, C]);
  ctx.vezMover_(e, C, 'subir'); assert.deepStrictEqual(e.ordem, [A, C, B]);
  ctx.vezMover_(e, A, 'fim'); assert.deepStrictEqual(e.ordem, [C, B, A]);
  ctx.vezMover_(e, A, 'frente'); assert.deepStrictEqual(e.ordem, [A, C, B]);
});
teste('replay de eventos reproduz a ordem (transferência desfaz)', () => {
  const e = estado([A, B, C]);
  ctx.aplicarEventoVez_(e, 'correcao', C, 'vez', new Date());
  assert.deepStrictEqual(e.ordem, [C, A, B]);
  ctx.aplicarEventoVez_(e, 'saiu', A, '', new Date());
  assert.deepStrictEqual(e.ordem, [C, B]);
});
teste('canônico reconhece nome exato e ignora desconhecido', () => {
  assert.strictEqual(ctx.canonicoTecnico_(B), B);
  assert.strictEqual(ctx.canonicoTecnico_('Fulano'), '');
  assert.strictEqual(ctx.canonicoTecnico_(''), '');
});
teste('sem técnico não é concluído; status resolvido é', () => {
  assert.strictEqual(ctx.ehConcluido_('em atendimento (atribuido)'), false);
  assert.strictEqual(ctx.ehConcluido_('solucionado'), true);
});
teste('converterData aceita GLPI e ISO da API', () => {
  assert.strictEqual(ctx.converterData_('17/12/2026 09:10').getHours(), 9);
  assert.strictEqual(ctx.converterData_('2026-12-17 09:10:00').getHours(), 9);
});
teste('desfazer cancela o último evento e reconstrói a ordem', () => {
  const planilha = planilhaFalsa();
  ctx.LockService = { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) };
  ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: () => '1', setProperty() {} }) };
  ctx.obterOuCriarPlanilha_ = () => planilha;
  const base = estado([A, B, C]);
  ctx.garantirBaseVez_(planilha, base);
  ctx.registrarEventoVez_(planilha, 'correcao', C, '', 'vez');
  const vez = ctx.desfazerUltimaAcaoVez();
  assert.strictEqual(JSON.stringify(vez.ordem), JSON.stringify([A, B, C]));
  assert.strictEqual(vez.desfeito.tipo, 'correcao');
});
teste('desfazer sem eventos avisa que não há nada', () => {
  const planilha = planilhaFalsa();
  ctx.obterOuCriarPlanilha_ = () => planilha;
  ctx.garantirBaseVez_(planilha, estado([A, B]));
  assert.throws(() => ctx.desfazerUltimaAcaoVez(), /Nada para desfazer/);
});
teste('histórico devolve mais recentes primeiro', () => {
  const planilha = planilhaFalsa();
  ctx.obterOuCriarPlanilha_ = () => planilha;
  const aba = ctx.garantirAba_(planilha, ctx.CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
  aba.appendRow([new Date(), 'cheguei', A, '', '']);
  aba.appendRow([new Date(), 'giro', A, '123', '']);
  const itens = ctx.obterHistoricoVez(30);
  assert.strictEqual(itens[0].acao, 'giro');
  assert.strictEqual(itens[0].chamado, '123');
});
teste('tempo até assumir: média da abertura até a assumida de hoje', () => {
  const planilha = planilhaFalsa();
  const aba = ctx.garantirAba_(planilha, ctx.CONFIG.ABA_VEZ_HISTORICO, ['quando', 'acao', 'tecnico', 'chamado', 'detalhe']);
  const agora = new Date();
  aba.appendRow([agora, 'giro', A, '111', '']);
  aba.appendRow([agora, 'fora_da_vez', B, '222', '']);
  aba.appendRow([agora, 'giro', A, '111', '']);
  const chamados = [
    { numero: '111', abertura: new Date(agora - 30 * 60000).toISOString() },
    { numero: '222', abertura: new Date(agora - 10 * 60000).toISOString() }
  ];
  const r = ctx.tempoAteAssumir_(planilha, chamados);
  assert.strictEqual(r.qtd, 2);
  assert.strictEqual(r.mediaMin, 20);
});
teste('resumo do fim do dia monta assunto e corpo com os números', () => {
  ctx.Utilities = { formatDate: () => '17/12/2026' };
  ctx.Session = { getScriptTimeZone: () => 'America/Sao_Paulo' };
  ctx.obterEstado = () => ({
    resumo: { aguardando: 1, emAtendimento: 2, concluidosHoje: 8, tempoAssumir: { mediaMin: 20, qtd: 5 } },
    chamados: [{ numero: '1', status: 'Novo', sla_prazo: new Date(Date.now() - 60000).toISOString() }],
    vez: { proximo: A },
    porTecnico: [{ tecnico: A, emAtendimento: 1, concluidosHoje: 3, ajusteManual: false }]
  });
  const r = ctx.montarResumoFimDoDia_();
  assert.ok(r.assunto.includes('8 concluídos'));
  assert.ok(r.corpo.includes('Tempo médio até assumir: 20 min'));
  assert.ok(r.corpo.includes('SLA vencido: 1'));
});
teste('ajustes arquivados e de hoje somam no relatório do período', () => {
  const planilha = planilhaFalsa();
  const abaAj = ctx.garantirAba_(planilha, 'AjustesCarga', ['tecnico', 'ajuste_atend', 'ajuste_concl', 'atualizado_em', 'motivo']);
  abaAj.appendRow([A, 0, -1, new Date(), 'chamado duplicado']);
  const ontem = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  assert.strictEqual(ctx.arquivarAjustesDoDia_(planilha, ontem), 1);
  abaAj.linhas = [abaAj.linhas[0]];
  abaAj.appendRow([B, 0, -2, new Date(), 'chamado de ontem']);
  const porTecnico = { [A]: { tecnico: A, total: 5, concluidos: 5, slaVencido: 0 } };
  const limite = new Date(Date.now() - 7 * 86400000);
  const r = ctx.aplicarAjustesRelatorio_(planilha, limite, porTecnico);
  assert.strictEqual(r.totalConcl, -3);
  assert.strictEqual(porTecnico[A].concluidos, 4);
  assert.strictEqual(porTecnico[B].ajusteManual, -2);
});
teste('pausar e voltar mantém a posição original e a chegada', () => {
  const e = estado([A, B, C, D]);
  e.detalhes[B].chegada_em = '2026-12-27T08:00:00.000Z';
  ctx.vezSair_(e, B, new Date());
  assert.deepStrictEqual(e.ordem, [A, C, D]);
  assert.strictEqual(e.detalhes[B].posicao_pausa, 2);
  ctx.vezVoltar_(e, B, new Date());
  assert.deepStrictEqual(e.ordem, [A, B, C, D]);
  assert.strictEqual(e.detalhes[B].chegada_em, '2026-12-27T08:00:00.000Z');
});
teste('pausar e voltar quando alguém novo chega durante a pausa mantém ordem relativa', () => {
  const e = estado([A, B, C]);
  ctx.vezSair_(e, B, new Date());
  ctx.vezChegar_(e, E, new Date());
  ctx.vezVoltar_(e, B, new Date());
  assert.deepStrictEqual(e.ordem, [E, A, B, C]);
});
teste('pausar em 1º com crédito e voltar dispara o pulo automático', () => {
  const e = estado([A, B, C], { [A]: 1 });
  ctx.vezSair_(e, A, new Date());
  assert.deepStrictEqual(e.ordem, [B, C]);
  const pulos = ctx.vezVoltar_(e, A, new Date());
  assert.deepStrictEqual(Array.from(pulos), [A]);
  assert.deepStrictEqual(e.ordem, [B, C, A]);
  assert.strictEqual(e.detalhes[A].credito, 0);
});
teste('salvarVez_ e lerVez_ preservam posicao_pausa na coluna posicao', () => {
  const planilha = planilhaFalsa();
  const e = estado([A, B, C]);
  ctx.vezSair_(e, B, new Date());
  ctx.salvarVez_(planilha, e);
  const lido = ctx.lerVez_(planilha);
  assert.deepStrictEqual(Array.from(lido.ordem), [A, C]);
  assert.strictEqual(lido._estado.detalhes[B].posicao_pausa, 2);
  ctx.vezVoltar_(lido._estado, B, new Date());
  assert.deepStrictEqual(Array.from(lido._estado.ordem), [A, B, C]);
});

console.log(total + ' testes de vez');
