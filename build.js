'use strict';
/* Gera apps-script/Code.gs (arquivo único que vai para o Apps Script)
   a partir dos módulos em src/. Edite os módulos, rode `node build.js`
   e publique o Code.gs gerado. Nunca edite o gerado na mão. */
const fs = require('fs');
const path = require('path');
const raiz = __dirname;
const modulos = fs.readdirSync(path.join(raiz, 'src'))
  .filter((n) => n.endsWith('.gs')).sort();
const cabecalho = '/* GERADO por build.js a partir de src/ (' + modulos.join(', ') +
  '). Não edite este arquivo: edite os módulos e rode node build.js. */\n';
const corpo = modulos.map((n) =>
  fs.readFileSync(path.join(raiz, 'src', n), 'utf8')).join('');
const destino = path.join(raiz, 'apps-script', 'Code.gs');
fs.writeFileSync(destino, cabecalho + corpo);
console.log('Code.gs gerado de', modulos.length, 'módulos,',
  (cabecalho + corpo).length, 'caracteres');
