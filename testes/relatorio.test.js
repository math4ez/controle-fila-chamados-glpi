'use strict';
/* Testes do domínio do relatório (separação de "Sem técnico",
   decodificação segura de categorias e fiação HTML).
   Rode: node testes/relatorio.test.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Index.html'), 'utf8');
const bloco = html.match(/\/\* ===== dominio-painel-inicio[\s\S]*?\/\* ===== dominio-painel-fim ===== \*\//);
if (!bloco) {
  console.error('bloco dominio-painel não encontrado no Index.html');
  process.exit(1);
}
const ctx = vm.createContext({ Date, Math, Number, String, Object, Array });
vm.runInContext(bloco[0], ctx);
const { separarRelatorioTecnicos, decodificarCategoria } = ctx;

let total = 0;
function ok(nome, cond) {
  total++;
  if (!cond) { console.error('FALHOU - ' + nome); process.exit(1); }
  console.log('ok - ' + nome);
}

const porTecnico = [
  { tecnico: 'Sem técnico', concluidos: 27 },
  { tecnico: 'Técnico 05', concluidos: 23 },
  { tecnico: 'Técnico 01', concluidos: 21 },
  { tecnico: 'Técnico 09', concluidos: 13 },
  { tecnico: 'Técnico 02', concluidos: 11 },
  { tecnico: 'Técnico 07', concluidos: 4 },
  { tecnico: 'Técnico 06', concluidos: 1 }
];
const sep = separarRelatorioTecnicos(porTecnico);
ok('ranking sem "Sem técnico"', sep.ranking.every((t) => t.tecnico !== 'Sem técnico'));
ok('ranking mantém os 6 técnicos', sep.ranking.length === 6);
ok('ranking soma 73', sep.ranking.reduce((a, t) => a + t.concluidos, 0) === 73);
ok('sem técnico separado = 27', sep.semTecnicoConcluidos === 27);
ok('reconcilia: 73 + 27 = 100 concluídos',
  sep.ranking.reduce((a, t) => a + t.concluidos, 0) + sep.semTecnicoConcluidos === 100);
ok('ordem do ranking preservada (Técnico 05 primeiro)', sep.ranking[0].tecnico.startsWith('Técnico 05'));

const sep2 = separarRelatorioTecnicos([{ tecnico: 'Técnico 02', concluidos: 5 }]);
ok('sem sem-técnico: nota zerada', sep2.semTecnicoConcluidos === 0 && sep2.ranking.length === 1);

const sep3 = separarRelatorioTecnicos([
  { tecnico: '', concluidos: 2 },
  { tecnico: 'sem tecnico', concluidos: 3 },
  { tecnico: '  Sem Técnico  ', concluidos: 1 },
  { tecnico: 'Técnico 08', concluidos: 4 }
]);
ok('vazio/sem acento/espaços somam fora do ranking', sep3.semTecnicoConcluidos === 6 && sep3.ranking.length === 1);
ok('lista vazia não quebra', separarRelatorioTecnicos(null).semTecnicoConcluidos === 0);

ok('categoria &gt; exibida com >',
  decodificarCategoria('Equipamentos de TIC &gt; Notebook &gt; Configurar') ===
  'Equipamentos de TIC > Notebook > Configurar');
ok('categoria com > puro intacta',
  decodificarCategoria('Rede > Sem internet') === 'Rede > Sem internet');
ok('escape duplo decodifica uma vez só', decodificarCategoria('A &amp;gt; B') === 'A &gt; B');

ok('nota relSemTecnico presente', html.includes('id="relSemTecnico"'));
ok('indicador de carregamento relStatus presente', html.includes('id="relStatus"'));
ok('gráfico por hora relGraficoHora presente', html.includes('id="relGraficoHora"'));
ok('relCategorias usa decodificarCategoria', html.includes('decodificarCategoria(c)'));
ok('relCategorias não usa esc(c) em textContent', !html.includes('cats.map(function (c) { return esc(c); })'));
ok('ranking usa sep.ranking', html.includes('sep.ranking.map'));

console.log(total + ' testes de relatório');
