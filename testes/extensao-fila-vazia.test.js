'use strict';
/* Regressão 28/12/2026: fila GLPI vazia (tela sem tabela, sem
   "Exibindo 1 a X de Y") ia como leitura parcial para sempre e
   chamado atendido/sumido nunca reconciliava no painel.
   Rode: node testes/extensao-fila-vazia.test.js */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const raiz = path.join(__dirname, '..');
const contentJs = fs.readFileSync(path.join(raiz, 'extensao', 'content.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(raiz, 'extensao', 'manifest.json'), 'utf8'));
const config = JSON.parse(fs.readFileSync(path.join(raiz, 'config.json'), 'utf8'));

let total = 0;
function teste(nome, fn) {
  total++;
  try { fn(); console.log('ok -', nome); }
  catch (e) { console.error('FALHOU -', nome, '\n ', e.message); process.exitCode = 1; }
}

teste('total da fila aceita "Exibindo 0 a 0 de 0"', () => {
  const m = contentJs.match(/Exibindo\\s\+(.+?)\\s\+a\\s\+/);
  assert.ok(m, 'regex do total não encontrada');
  assert.ok(!m[1].includes('1'), 'regex ainda exige começar em 1: ' + m[0]);
  const re = /Exibindo\s+\d+\s+a\s+\d+\s+de\s+(\d+)/i;
  assert.strictEqual('Exibindo 0 a 0 de 0'.match(re)[1], '0');
  assert.strictEqual('Exibindo 1 a 12 de 12'.match(re)[1], '12');
});

teste('fila vazia confirmada exige texto + 0 lidos + 0 filtrados', () => {
  assert.ok(contentJs.includes('const filaVaziaConfirmada = filaVazia && !todos.length && !chamados.length'));
  assert.ok(contentJs.includes('(totalNaFila === null || totalNaFila === 0)'));
  assert.ok(contentJs.includes('if (filaVaziaConfirmada) completo = true;'));
});

teste('snapshot enviado leva filaVaziaConfirmada calculado, sem exigir total 0', () => {
  assert.ok(contentJs.includes('snapshot: completo'));
  assert.ok(!contentJs.includes('filaVazia && totalNaFila === 0'));
});

teste('debug registra filaVazia, filaVaziaConfirmada e totalNaFila', () => {
  assert.ok(contentJs.includes('completo, filaVazia, filaVaziaConfirmada, totalNaFila'));
});

teste('versão da extensão sincronizada (manifest, config, content)', () => {
  assert.strictEqual(manifest.version, config.versaoExtensao);
  assert.ok(contentJs.includes("VERSAO_EXTENSAO = '" + manifest.version + "'"));
});

console.log(total + ' testes de fila vazia da extensão');
