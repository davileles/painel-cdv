// Teste de renovacao-avisos.js (avisos de renovação no WhatsApp). Dados SINTÉTICOS.
// Rodar: node scripts/teste-renovacao-avisos.js  (sai com código 1 se falhar)
const assert = require('assert');
const R = require('../renovacao-avisos');

const sp = s => new Date(s + ':00-03:00').getTime();      // 'AAAA-MM-DDTHH:MM' em São Paulo
const iso = s => new Date(sp(s)).toISOString();
const LINK = R.LINK_PADRAO;
const linha = (x = {}) => Object.assign({ jid: 'g1@g.us', grupo: 'Grupo 1', mapeado: true, telefone: '5531900000001', chave: '553100000001',
  situacao: 'vencido', nome: 'Fulano Teste', email: '', produtos: ['Clube do Viajante'], venceuEm: iso('2026-12-25T10:00') }, x);
const cands = (detalhe, agora, carenciaDias = 3) => R.candidatosAviso({ detalhe }, { carenciaDias, agora: sp(agora) });
const ligado = () => { const e = R.estadoVazio(); e.config.modo = 'on'; return e; };

let falhas = 0;
function caso(nome, fn) {
  try { fn(); console.log('ok   ' + nome); }
  catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); }
}

caso('dias de calendário de São Paulo', () => {
  for (const v of ['2026-12-25T23:50', '2026-12-25T00:10']) {
    assert.strictEqual(R.diasCorridosSP(iso(v), sp('2026-12-25T23:59')), 0);
    assert.strictEqual(R.diasCorridosSP(iso(v), sp('2026-12-26T00:05')), 1);
    assert.strictEqual(R.diasCorridosSP(iso(v), sp('2026-12-28T09:00')), 3);
  }
  assert.strictEqual(R.diasCorridosSP(null, Date.now()), null);
  assert.strictEqual(R.diaSP(sp('2026-12-25T23:50')), '2026-12-25');
  assert.strictEqual(R.horaSP(sp('2026-12-25T23:50')), 23);
});
caso('candidato só de 1 até a carência, com o tipo do dia', () => {
  const tipos = ['2026-12-25T12:00', '2026-12-26T12:00', '2026-12-27T12:00', '2026-12-28T12:00', '2026-12-29T12:00']
    .map(d => cands([linha()], d).map(c => c.tipo + c.dia + c.ultimoDia)[0]);
  assert.deepStrictEqual(tipos, [undefined, 'dia1' + 1 + false, 'meio' + 2 + false, 'ultimoDia' + 3 + true, undefined]);
  assert.strictEqual(cands([linha()], '2026-12-26T12:00', 1)[0].tipo, 'ultimoDia');
  assert.strictEqual(cands([linha()], '2026-12-25T12:00', 0).length, 0);
});
caso('uma linha por pessoa: vencimento mais recente, grupos e produtos somados', () => {
  const l = cands([linha(), linha({ jid: 'g2@g.us', venceuEm: iso('2026-12-26T08:00'), produtos: ['Escola do Viajante'] })], '2026-12-27T12:00');
  assert.strictEqual(l.length, 1);
  assert.strictEqual(l[0].dia, 1);
  assert.strictEqual(l[0].grupos, 2);
  assert.deepStrictEqual(l[0].produtos, ['Clube do Viajante', 'Escola do Viajante']);
  assert.strictEqual(l[0].ref, '553100000001|2026-12-26');
});
caso('ficam fora: concierge, grupo sem regra, outra situação, sem telefone, sem data', () => {
  const fora = [{ produtos: ['Travel Concierge'] }, { mapeado: false }, { situacao: 'sem_direito' }, { telefone: '' }, { chave: null }, { venceuEm: null }];
  for (const f of fora) assert.strictEqual(cands([linha(f)], '2026-12-26T12:00').length, 0, JSON.stringify(f));
  assert.strictEqual(R.ehSoConcierge(['Travel Concierge', 'Clube do Viajante']), false);
  assert.strictEqual(R.ehSoConcierge([]), false);
});
caso('ordem: último dia primeiro, depois dia maior, depois nome', () => {
  const p = (n, nome, v) => linha({ chave: 'k' + n, telefone: '553190000000' + n, nome, venceuEm: iso(v) });
  const l = cands([p(1, 'Beltrano Teste', '2026-12-27T10:00'), p(2, 'Abel Teste', '2026-12-27T10:00'), p(3, 'Zeca Teste', '2026-12-25T10:00'), p(4, 'Ciclano Teste', '2026-12-26T10:00')], '2026-12-28T12:00');
  assert.deepStrictEqual(l.map(x => x.chave), ['k3', 'k4', 'k2', 'k1']);
});
caso('textos: link, sem asterisco, sem emoji, datas certas', () => {
  const t = tipo => R.textoAviso(tipo, { nome: 'FULANO teste', link: LINK, venceuEm: iso('2026-12-30T23:50'), carenciaDias: 3 });
  for (const tipo of ['dia1', 'meio', 'ultimoDia', 'removido']) {
    const x = t(tipo);
    assert.ok(x.includes(LINK), tipo);
    assert.ok(x.includes('Clube do Viajante'), tipo);
    assert.ok(x.includes('Fulano, '), tipo);
    assert.ok(!x.includes('*') && !/\p{Extended_Pictographic}/u.test(x) && !/undefined|null|\{/.test(x), tipo);
  }
  assert.ok(t('dia1').includes('venceu no dia 30/12'));
  assert.ok(t('meio').includes('até o dia 02/01'));
  assert.ok(t('removido').includes('venceu no dia 30/12'));
  assert.throws(() => t('outro'));
});
caso('sem nome (ou nome que é número/e-mail) a frase continua gramatical', () => {
  const ini = { dia1: 'Oi, tudo bem?', meio: 'Passando para lembrar', ultimoDia: 'Hoje é o último dia', removido: 'Sua assinatura' };
  for (const nome of ['', null, '5531900000001', 'fulano@exemplo.test']) for (const [tipo, i] of Object.entries(ini)) {
    assert.ok(R.textoAviso(tipo, { nome, link: LINK, venceuEm: iso('2026-12-25T10:00'), carenciaDias: 3 }).startsWith(i), tipo + ' ' + nome);
  }
});
caso('modelos para a tela usam o link da config', () => {
  const m = R.modelosDeTexto({ link: 'https://exemplo.test/x' }, 3);
  assert.deepStrictEqual(Object.keys(m), ['dia1', 'meio', 'ultimoDia', 'removido']);
  for (const x of Object.values(m)) assert.ok(x.includes('https://exemplo.test/x') && x.includes('Fulano'));
});
caso('não repete o aviso do mesmo dia e libera o do dia seguinte', () => {
  const e = ligado(), agora = sp('2026-12-26T10:00');
  R.virarODia(e, agora);
  const [c] = R.pendentes(e, cands([linha()], '2026-12-26T10:00')).aEnviar;
  assert.strictEqual(c.situacao, 'a_enviar');
  R.marcarEnvio(e, c, { ok: true, conta: 'tico-02', agora });
  const p = R.pendentes(e, cands([linha()], '2026-12-26T15:00'));
  assert.strictEqual(p.aEnviar.length, 0);
  assert.strictEqual(p.todos[0].situacao, 'enviado_hoje');
  assert.strictEqual(p.todos[0].enviadoEm, new Date(agora).toISOString());
  assert.strictEqual(R.pendentes(e, cands([linha()], '2026-12-27T10:00')).aEnviar.length, 1);
  assert.deepStrictEqual(e.hoje, { dia: '2026-12-26', enviados: 1, falhas: 0 });
  assert.strictEqual(e.historico[0].conta, 'tico-02');
  assert.strictEqual(R.virarODia(e, sp('2026-12-27T09:00')).hoje.enviados, 0);
});
caso('3 falhas param o dia, não o seguinte', () => {
  const e = ligado(), agora = sp('2026-12-26T10:00');
  for (let i = 0; i < 3; i++) {
    const [c] = R.pendentes(e, cands([linha()], '2026-12-26T10:00')).aEnviar;
    assert.ok(c, 'tentativa ' + (i + 1));
    R.marcarEnvio(e, c, { ok: false, erro: 'teste', agora });
  }
  const p = R.pendentes(e, cands([linha()], '2026-12-26T10:00'));
  assert.strictEqual(p.aEnviar.length, 0);
  assert.strictEqual(p.todos[0].situacao, 'falhou');
  assert.strictEqual(e.hoje.falhas, 3);
  assert.strictEqual(R.pendentes(e, cands([linha()], '2026-12-27T10:00')).aEnviar.length, 1);
});
caso('seguraRemocao', () => {
  const alvo = { chave: '553100000001', venceuEm: iso('2026-12-25T08:00'), produtos: ['Clube do Viajante'] };
  const seg = (e, agora, a = alvo, carenciaDias = 3) => R.seguraRemocao(e, a, { carenciaDias, agora: sp(agora) });
  assert.strictEqual(seg(R.estadoVazio(), '2026-12-28T10:00'), false, 'sombra');
  const off = R.estadoVazio(); off.config.modo = 'off';
  assert.strictEqual(seg(off, '2026-12-28T10:00'), false, 'off');
  const e = ligado();
  assert.strictEqual(seg(e, '2026-12-28T10:00'), true, 'último dia, sem aviso, antes das 14h');
  assert.strictEqual(seg(e, '2026-12-28T14:00'), false, 'depois das 14h');
  assert.strictEqual(seg(e, '2026-12-29T10:00'), false, 'passou do último dia');
  assert.strictEqual(seg(e, '2026-12-28T10:00', { ...alvo, produtos: ['Travel Concierge'] }), false, 'concierge não recebe aviso');
  assert.strictEqual(seg(e, '2026-12-25T10:00', alvo, 0), false, 'sem carência');
  const [c] = cands([linha({ venceuEm: alvo.venceuEm })], '2026-12-28T12:00');
  R.marcarEnvio(e, c, { ok: true, agora: sp('2026-12-28T12:00') });
  assert.strictEqual(seg(e, '2026-12-28T13:00'), true, 'aviso há 1 h');
  assert.strictEqual(seg(e, '2026-12-28T14:30'), true, 'aviso há 2h30, mesmo depois das 14h');
  assert.strictEqual(seg(e, '2026-12-28T16:00'), false, 'aviso há 4 h');
  const f = ligado();
  for (let i = 0; i < 3; i++) R.marcarEnvio(f, c, { ok: false, agora: sp('2026-12-28T10:00') });
  assert.strictEqual(seg(f, '2026-12-28T11:00'), false, '3 falhas');
});
caso('aviso de remoção: uma vez só, fora do limite do dia', () => {
  const e = ligado(), v = { chave: '553100000001', telefone: '5531900000001', nome: 'Fulano Teste', venceuEm: iso('2026-12-25T08:00'), produtos: ['Clube do Viajante'] };
  assert.strictEqual(R.deveAvisarRemocao(R.estadoVazio(), v), false, 'sombra');
  assert.strictEqual(R.deveAvisarRemocao(e, { ...v, venceuEm: null }), false);
  assert.strictEqual(R.deveAvisarRemocao(e, { ...v, produtos: ['Travel Concierge'] }), false);
  assert.strictEqual(R.deveAvisarRemocao(e, v), true);
  R.marcarEnvio(e, v, { ok: true, agora: sp('2026-12-28T15:00'), tipo: 'removido' });
  assert.strictEqual(R.deveAvisarRemocao(e, v), false);
  assert.strictEqual(e.hoje.enviados, 0);
  assert.strictEqual(e.historico[0].tipo, 'removido');
  const s = ligado(); s.config.avisarRemocao = false;
  assert.strictEqual(R.deveAvisarRemocao(s, v), false);
});
caso('normalizarConfig', () => {
  const p = R.configPadrao();
  assert.strictEqual(p.modo, 'sombra');
  assert.deepStrictEqual(R.normalizarConfig({ modo: 'ligar', link: 'http://exemplo.test', limiteDia: 51, avisarRemocao: 'sim', porCiclo: 99 }, p), p);
  assert.deepStrictEqual(R.normalizarConfig({ link: 'https://' + 'a'.repeat(300), limiteDia: 2.5 }, p), p);
  assert.deepStrictEqual(R.normalizarConfig(undefined, undefined), p);
  const n = R.normalizarConfig({ modo: 'on', link: ' https://exemplo.test/p ', limiteDia: '20', avisarRemocao: false }, p);
  assert.deepStrictEqual([n.modo, n.link, n.limiteDia, n.avisarRemocao, n.porCiclo], ['on', 'https://exemplo.test/p', 20, false, 2]);
  assert.strictEqual(R.normalizarConfig({ limiteDia: 5 }, n).modo, 'on', 'mantém o que não veio');
});
caso('estado corrompido vira padrão', () => {
  for (const b of [null, 'x', [], { enviados: [], hoje: 3, historico: {}, config: 'x' }]) assert.deepStrictEqual(R.normalizarEstado(b), R.estadoVazio());
  assert.deepStrictEqual(R.normalizarEstado({ enviados: { r: null } }).enviados.r.dias, {});
});
caso('podar: 60 dias e 200 no histórico, mais recente primeiro', () => {
  const e = ligado(), agora = sp('2026-12-28T12:00');
  e.enviados = R.normalizarEstado({ enviados: { velho: { venceuEm: iso('2026-10-20T10:00') }, novo: { venceuEm: iso('2026-12-20T10:00') } } }).enviados;
  e.historico = Array.from({ length: 250 }, (_, i) => ({ em: new Date(agora - (250 - i) * 60000).toISOString() }));
  R.podar(e, agora);
  assert.deepStrictEqual(Object.keys(e.enviados), ['novo']);
  assert.strictEqual(e.historico.length, 200);
  assert.ok(e.historico[0].em > e.historico[199].em);
});

if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
console.log('tudo certo');
