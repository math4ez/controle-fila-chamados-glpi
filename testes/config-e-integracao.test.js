'use strict';
/* Testes de integridade de configuração, sincronia da lista de técnicos,
   sintaxe dos scripts e acessibilidade básica.
   Rode: node testes/config-e-integracao.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const raiz = path.join(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(raiz, 'config.json'), 'utf8'));
const codeGs = fs.readFileSync(path.join(raiz, 'apps-script', 'Code.gs'), 'utf8');
const indexHtml = fs.readFileSync(path.join(raiz, 'apps-script', 'Index.html'), 'utf8');
const contentJs = fs.readFileSync(path.join(raiz, 'extensao', 'content.js'), 'utf8');
const popupJs = fs.readFileSync(path.join(raiz, 'extensao', 'popup.js'), 'utf8');
const popupHtml = fs.readFileSync(path.join(raiz, 'extensao', 'popup.html'), 'utf8');
const bgJs = fs.readFileSync(path.join(raiz, 'extensao', 'background.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(raiz, 'extensao', 'manifest.json'), 'utf8'));

let total = 0;
function teste(nome, fn) {
  total++;
  try { fn(); console.log('ok -', nome); }
  catch (e) { console.error('FALHOU -', nome, '\n ', e.message); process.exitCode = 1; }
}

teste('todos os 11 técnicos de config.json estão em Code.gs, Index.html, content.js e popup.js', () => {
  const ctx = vm.createContext({ console });
  vm.runInContext(codeGs, ctx);
  assert.deepStrictEqual(Array.from(ctx.TECNICOS), config.tecnicos);
  config.tecnicos.forEach((nome) => {
    assert.ok(indexHtml.includes(nome), 'faltando em Index.html: ' + nome);
    assert.ok(contentJs.includes(nome), 'faltando em extensao/content.js: ' + nome);
    assert.ok(popupJs.includes(nome), 'faltando em extensao/popup.js: ' + nome);
  });
});

teste('Index.html usa tecnicosAtuais() com prioridade para ESTADO.vez.tecnicos', () => {
  assert.ok(indexHtml.includes('function tecnicosAtuais()'));
  assert.ok(indexHtml.includes('ESTADO.vez.tecnicos'));
});

teste('sintaxe JavaScript válida em Index.html e na extensão', () => {
  const m = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, 'tag <script> não encontrada em Index.html');
  new Function(m[1]);
  new Function(contentJs);
  new Function(popupJs);
  new Function(bgJs);
});

teste('extensão sem URL/chave secreta hardcoded no padrão', () => {
  assert.ok(!contentJs.includes('script.google.com/macros/s/'));
  assert.ok(!popupJs.includes('script.google.com/macros/s/'));
  assert.ok(!contentJs.includes('chave=teste-'));
  assert.ok(!popupJs.includes('chave=teste-'));
  assert.strictEqual(manifest.version, config.versaoExtensao);
});

teste('popup.html segue tema escuro e mantém todos os IDs usados por popup.js', () => {
  ['ativo', 'endpoint', 'intervalo', 'tecnicos', 'salvar', 'msg', 'debug', 'atualizarDebug', 'copiarDebug', 'msgDebug', 'statusPill']
    .forEach((id) => assert.ok(popupHtml.includes('id="' + id + '"'), 'faltando id=' + id));
  assert.ok(popupHtml.includes('--bg: #0b1220'));
});

teste('Index.html possui modais acessíveis (role=dialog, focus trap) e sem prompt/alert nativos', () => {
  assert.ok(indexHtml.includes('role="dialog"'));
  assert.ok(indexHtml.includes('function ativarOverlay('));
  assert.ok(indexHtml.includes('function desativarOverlay('));
  assert.ok(!/\b(alert|prompt|confirm)\(/.test(indexHtml));
});

console.log(total + ' testes de configuração e integração');
