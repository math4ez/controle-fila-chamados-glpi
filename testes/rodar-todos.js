'use strict';
/* Runner único da suíte de testes + verificação de sincronia do Code.gs.
   Rode: npm test  (ou node testes/rodar-todos.js) */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const raiz = path.join(__dirname, '..');
const dirSrc = path.join(raiz, 'src');
const modulos = fs.readdirSync(dirSrc).filter((n) => n.endsWith('.gs')).sort();
const cabecalho = '/* GERADO por build.js a partir de src/ (' + modulos.join(', ') +
  '). Não edite este arquivo: edite os módulos e rode node build.js. */\n';
const esperado = cabecalho + modulos.map((n) => fs.readFileSync(path.join(dirSrc, n), 'utf8')).join('');
const atual = fs.readFileSync(path.join(raiz, 'apps-script', 'Code.gs'), 'utf8');

let falhas = 0;
if (esperado !== atual) {
  console.error('FALHOU - apps-script/Code.gs está fora de sincronia com src/. Rode: npm run build');
  falhas++;
} else {
  console.log('ok - apps-script/Code.gs sincronizado com src/ (' + modulos.length + ' módulos)');
}

const arquivos = fs.readdirSync(__dirname)
  .filter((n) => /\.test\.js$/.test(n))
  .sort();

for (const arq of arquivos) {
  console.log('\n=== ' + arq + ' ===');
  const r = spawnSync(process.execPath, [path.join(__dirname, arq)], {
    cwd: raiz,
    stdio: 'inherit'
  });
  if (r.status !== 0) falhas++;
}

console.log('\n==============================');
if (falhas > 0) {
  console.error('FALHOU: ' + falhas + ' verificação(ões) com erro.');
  process.exit(1);
}
console.log('TUDO OK: sincronia de build + ' + arquivos.length + ' suítes de teste passaram.');
