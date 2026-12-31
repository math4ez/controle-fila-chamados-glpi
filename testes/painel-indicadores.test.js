'use strict';
/* Testes do domínio visual/indicadores do painel (previsão da vez,
   cartões numerados, equilíbrio do dia, radar de incidente, duplicados
   e termômetro operacional).
   Rode: node testes/painel-indicadores.test.js */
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
const {
  preverDistribuicao, tempoEspera, equilibrioDia, radarIncidente,
  detectarDuplicados, calcularTermometro, LIMITE_TEMPO_VEZ_MIN,
  montarCartoesVez, previsaoComPulo, classificarNovosAlertas
} = ctx;

let total = 0;
function ok(nome, cond) {
  total++;
  if (!cond) { console.error('FALHOU - ' + nome); process.exit(1); }
  console.log('ok - ' + nome);
}
function igual(nome, a, b) {
  ok(nome + ' [' + JSON.stringify(a) + ']', JSON.stringify(a) === JSON.stringify(b));
}

const base = new Date('2026-12-21T09:00:00').getTime();
const iso = (min) => new Date(base + min * 60000).toISOString();
const chamado = (numero, categoria, titulo, min, status) =>
  ({ numero, categoria, titulo, abertura: iso(min), status: status || 'Novo', tecnico: '' });

/* Previsão de distribuição */
igual('previsão 5 chamados Técnico 02/Técnico 05/Técnico 03',
  preverDistribuicao(['Técnico 02', 'Técnico 05', 'Técnico 03'], {}, 5),
  ['Técnico 02', 'Técnico 05', 'Técnico 03', 'Técnico 02', 'Técnico 05']);
igual('previsão respeita crédito já atendeu (pulo)',
  preverDistribuicao(['Técnico 02', 'Técnico 05', 'Técnico 03'], { 'Técnico 05': 1 }, 4),
  ['Técnico 02', 'Técnico 03', 'Técnico 02', 'Técnico 05']);
igual('previsão sem ninguém na vez', preverDistribuicao([], {}, 5), []);

/* Tempo de espera na vez */
igual('espera há 2h10', tempoEspera(iso(0), base + 130 * 60000), 'há 2h10');
igual('espera há 45min', tempoEspera(iso(0), base + 45 * 60000), 'há 45min');
igual('espera sem chegada', tempoEspera('', base), '');

/* Equilíbrio do dia */
const eq = equilibrioDia([
  { tecnico: 'A', emAtendimento: 3, concluidosHoje: 5 },
  { tecnico: 'B', emAtendimento: 1, concluidosHoje: 1 },
  { tecnico: 'C', emAtendimento: 1, concluidosHoje: 1 },
  { tecnico: 'D', emAtendimento: 0, concluidosHoje: 0 }
]);
ok('equilíbrio média 3', eq.media === 3);
ok('equilíbrio sinaliza desvio alto de A', eq.itens.A.nivel === 'alto');
ok('equilíbrio não sinaliza B', eq.itens.B.nivel === null);

/* Radar de incidente */
const cinco = [0, 5, 10, 15, 25].map((m, i) =>
  chamado('10' + i, 'Rede > Sem internet', 'Sem internet na sala ' + (i + 1), m));
const radar = radarIncidente(cinco);
ok('radar alerta com 5 em 30 min', !!radar && radar.qtd === 5 && radar.tipo === 'categoria');
ok('radar sem alerta com 3', radarIncidente(cinco.slice(0, 3)) === null);
const espalhados = [0, 40, 80, 120, 160].map((m, i) =>
  chamado('20' + i, 'Rede > Sem internet', 'Sem internet', m));
ok('radar sem alerta fora da janela de 30 min', radarIncidente(espalhados) === null);
const concluidos = cinco.map((c) => Object.assign({}, c, { status: 'Solucionado' }));
ok('radar ignora concluídos', radarIncidente(concluidos) === null);

/* Possíveis duplicados */
const dup = detectarDuplicados([
  chamado('301', 'Impressora', 'Impressora da sala 204 não imprime', 0),
  chamado('302', 'Impressora', 'Impressora sala 204 não imprime nada', 20),
  chamado('303', 'Impressora', 'Trocar toner da impressora do térreo', 25),
  chamado('304', 'Rede', 'Impressora da sala 204 não imprime', 10)
]);
ok('duplicado detectado nos dois semelhantes', dup['301'] && dup['302']);
ok('duplicado não marca título diferente', !dup['303']);
ok('duplicado não marca categoria diferente', !dup['304']);
const dupLonge = detectarDuplicados([
  chamado('401', 'Impressora', 'Impressora da sala 204 não imprime', 0),
  chamado('402', 'Impressora', 'Impressora da sala 204 não imprime', 180)
]);
ok('duplicado não marca fora da janela de 60 min', !dupLonge['401'] && !dupLonge['402']);

/* Termômetro operacional */
igual('termômetro saudável',
  calcularTermometro({ aguardando: 1, aguardandoAntigo: 0, slaVencido: 0, tempoAssumirMedia: 20, concentracao: 0.2 }).estado,
  'saudavel');
igual('termômetro atenção (SLA vencido)',
  calcularTermometro({ aguardando: 2, aguardandoAntigo: 0, slaVencido: 1, tempoAssumirMedia: 20, concentracao: 0.2 }).estado,
  'atencao');
igual('termômetro atenção (tempo até assumir alto)',
  calcularTermometro({ aguardando: 0, aguardandoAntigo: 0, slaVencido: 0, tempoAssumirMedia: 120, concentracao: 0 }).estado,
  'atencao');
igual('termômetro crítica (3 SLA vencidos)',
  calcularTermometro({ aguardando: 0, aguardandoAntigo: 0, slaVencido: 3, tempoAssumirMedia: 20, concentracao: 0 }).estado,
  'critica');
ok('termômetro sempre traz motivo',
  !!calcularTermometro({}).motivo && !!calcularTermometro({ slaVencido: 1 }).motivo);

/* Cartões numerados da vez */
const AGORA = new Date('2026-12-21T12:00:00').getTime();
const h = (min) => new Date(AGORA - min * 60000).toISOString();
const MAT = 'Técnico 02';
const MAR = 'Técnico 05';
const FAB = 'Técnico 03';

const cartoes = montarCartoesVez([MAT, MAR, FAB], {
  [MAT]: { chegada_em: h(130), credito: 0 },
  [MAR]: { chegada_em: h(60), credito: 0 },
  [FAB]: { chegada_em: h(30), credito: 0 }
}, AGORA);
ok('3 cartões numerados 1º 2º 3º', cartoes.map((c) => c.posicao).join(',') === '1,2,3');
ok('ordem preservada Técnico 02/Técnico 05/Técnico 03', cartoes.map((c) => c.nome).join('|') === [MAT, MAR, FAB].join('|'));
ok('só o 1º é primeiro/destacado', cartoes[0].primeiro && !cartoes[1].primeiro && !cartoes[2].primeiro);
ok('1º mostra tempo na vez', cartoes[0].tempoTexto === 'há 2h10');
ok('demais abaixo de 3h sem tempo', cartoes[1].tempoTexto === '' && cartoes[2].tempoTexto === '');

const cartoes2 = montarCartoesVez([MAT, MAR, FAB], {
  [MAT]: { chegada_em: h(20) },
  [MAR]: { chegada_em: h(179) },
  [FAB]: { chegada_em: h(180) }
}, AGORA);
ok('179min sem tempo, 180min com tempo (limite 3h)', cartoes2[1].tempoTexto === '' && cartoes2[2].tempoTexto === 'há 3h');
ok('limite documentado = 180', LIMITE_TEMPO_VEZ_MIN === 180);

const cartoes3 = montarCartoesVez([MAT, MAR], { [MAT]: {}, [MAR]: { credito: 2 } }, AGORA);
ok('crédito do cartão = 2', cartoes3[1].credito === 2 && cartoes3[0].credito === 0);
ok('render usa selo já atendeu ×N', html.includes("já atendeu' + (c.credito > 1 ? ' ×' + c.credito : '')"));

ok('sem crédito: previsão oculta (null)', previsaoComPulo([MAT, MAR, FAB], {}) === null);
const prev = previsaoComPulo([MAT, MAR, FAB], { [MAR]: 1 });
ok('com crédito: pulado é o Técnico 05', prev && prev.pulados.join() === MAR);
ok('previsão com pulo: Técnico 02, Técnico 03, Técnico 02, Técnico 05...',
  prev.previsao.slice(0, 4).join('|') === [MAT, FAB, MAT, MAR].join('|'));
ok('previsão vazia não quebra', previsaoComPulo([], {}) === null);

ok('ninguém na vez: zero cartões', montarCartoesVez([], {}, AGORA).length === 0);
const onze = Array.from({ length: 11 }, (_, i) => 'Tecnico ' + (i + 1));
ok('11 na vez: 11 cartões numerados', montarCartoesVez(onze, {}, AGORA).length === 11);
ok('cartões quebram linha (flex-wrap)', /#vezOrdem\{display:flex;flex-wrap:wrap/.test(html));

/* Fiação estrutural no HTML */
ok('rodapé exibe versão do painel', /Painel v39 · extensão v\d+\.\d+\.\d+/.test(html));
ok('Gerenciar equipe discreto no topo da seção', html.includes('class="vez-topo"') && html.includes('id="equipeCard"'));
ok('linha pausados/não chegaram presente', html.includes('id="vezFora"'));
ok('histórico e desfazer preservados', html.includes('id="historicoVez"') && html.includes('id="btnDesfazerVez"'));
ok('termômetro e radar presentes', html.includes('calcularTermometro') && html.includes('id="radarIncidente"'));
ok('banner de tela congelada e título dinâmico presentes', html.includes('id="alertaCongelado"') && html.includes('function atualizarTituloAba()'));

/* Classificação de alertas sonoros (normal vs alta, sem bug do 1º alta) */
const vistosVazio = {};
igual('1ª carga vazia não dispara som', classificarNovosAlertas([], vistosVazio, false), null);
igual('1º chamado alta do dia após carga vazia dispara novo-alta',
  classificarNovosAlertas([{ numero: '501', prioridade: 'Alta', status: 'Novo' }], vistosVazio, true),
  'novo-alta');
igual('mesmo chamado repetido não dispara de novo',
  classificarNovosAlertas([{ numero: '501', prioridade: 'Alta', status: 'Novo' }], vistosVazio, true),
  null);
igual('novo chamado normal dispara novo-normal',
  classificarNovosAlertas([
    { numero: '501', prioridade: 'Alta', status: 'Novo' },
    { numero: '502', prioridade: 'Média', status: 'Novo' }
  ], vistosVazio, true),
  'novo-normal');
igual('normal e alta chegando juntos prioriza novo-alta',
  classificarNovosAlertas([
    { numero: '503', prioridade: 'Média', status: 'Novo' },
    { numero: '504', prioridade: 'Alta', status: 'Novo' }
  ], vistosVazio, true),
  'novo-alta');
igual('chamado já solucionado não dispara som',
  classificarNovosAlertas([{ numero: '505', prioridade: 'Alta', status: 'Solucionado' }], vistosVazio, true),
  null);

console.log(total + ' testes de indicadores do painel');
