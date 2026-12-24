// Teste das rotas /redes/direct (direct-bot.js) com o Direct Bot simulado. Dados SINTÉTICOS.
// Rodar: node scripts/teste-direct-bot.js  (sai com código 1 se falhar)
const assert = require('assert');
const http = require('http');
const express = require('express');
const fetch = require('node-fetch');
const { registrar } = require('../direct-bot');

const ouvir = (h) => new Promise((ok) => { const s = http.createServer(h).listen(0, '127.0.0.1', () => ok(s)); });
const url = (s) => `http://127.0.0.1:${s.address().port}`;

(async () => {
  const pedidos = []; let resposta = [200, { contas: [] }];
  const bot = await ouvir((q, r) => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => {
    pedidos.push({ rota: `${q.method} ${q.url}`, conta: q.headers['x-direct-conta'], auth: q.headers.authorization, corpo: b && JSON.parse(b) });
    r.writeHead(resposta[0], { 'content-type': 'application/json' }); r.end(typeof resposta[1] === 'string' ? resposta[1] : JSON.stringify(resposta[1])); }); });
  const app = express(); app.use(express.json());
  registrar(app, {
    fetch,
    opAutorizado: (req, res) => { if (req.headers['x-cdv-op'] === 'op-teste') return true; res.status(401).json({ ok: false, erro: 'op' }); return false; },
    // Como no proxy: sem o header, a operação padrão. O módulo não pode confiar nisso.
    tenantDaReq: async (req) => { const t = req.headers['x-tsp-token']; if (t === 'quebra') throw new Error('fora do ar'); return { principal: 'tsp', outro: 'loja2' }[t] || (t ? null : 'tsp'); },
  });
  const proxy = await ouvir(app), OP = { 'x-cdv-op': 'op-teste' }, TSP = { 'x-tsp-token': 'principal' };
  const logs = [], erroOriginal = console.error; console.error = (...a) => logs.push(a.join(' '));
  const pede = async (metodo, rota, headers = {}, corpo) => {
    const r = await fetch(`${url(proxy)}/redes/direct/${rota}`, { method: metodo, headers: { ...headers, ...(corpo ? { 'Content-Type': 'application/json' } : {}) }, body: corpo && JSON.stringify(corpo) });
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
    return { status: r.status, j, t, cache: r.headers.get('cache-control'), tipo: r.headers.get('content-type') };
  };
  try {
    delete process.env.DIRECT_BOT_URL; delete process.env.DIRECT_BOT_KEY;
    let r = await pede('GET', 'estado?painel=cdv', OP);
    assert.deepStrictEqual([r.status, r.j.erro, r.cache], [503, 'O Direct Bot ainda não foi ligado ao proxy.', 'no-store']);
    process.env.DIRECT_BOT_URL = url(bot) + '/'; process.env.DIRECT_BOT_KEY = 'chave-de-teste';

    for (const [painel, h, st, motivo] of [['cdv', {}, 401], ['cdv', TSP, 401], ['tica', {}, 401, 'sessao'], ['tica', { 'x-tsp-token': 'vencido' }, 401, 'sessao'],
      ['tica', { 'x-tsp-token': 'outro' }, 403, 'operador'], ['tica', { 'x-tsp-token': 'quebra' }, 503], ['tica', { 'x-cdv-op': 'errada' }, 401], ['', OP, 400], ['toString', OP, 400]]) {
      r = await pede('GET', `estado?painel=${painel}`, h);
      assert.strictEqual(r.status, st, `${painel} ${JSON.stringify(h)}`); if (motivo) assert.strictEqual(r.j.motivo, motivo); assert.strictEqual(r.cache, 'no-store');
    }
    assert.strictEqual(pedidos.length, 0, 'sem autorização nada chega ao bot');

    for (const [painel, h, conta] of [['cdv', OP, 'davi'], ['tica', TSP, 'tica'], ['tica', OP, 'tica']]) {
      r = await pede('GET', `estado?painel=${painel}`, h);
      assert.deepStrictEqual([r.status, r.j.ok, r.cache], [200, true, 'no-store']);
      assert.deepStrictEqual(pedidos.pop(), { rota: 'GET /api/estado', conta, auth: 'Bearer chave-de-teste', corpo: '' });
    }

    // Posts para escolher: só o cursor segue, a conta vem da sessão.
    r = await pede('GET', 'midias?painel=tica&conta=davi', TSP); assert.deepStrictEqual([r.status, r.j.ok], [200, true]);
    assert.deepStrictEqual(pedidos.pop(), { rota: 'GET /api/midias', conta: 'tica', auth: 'Bearer chave-de-teste', corpo: '' });
    await pede('GET', `midias?painel=cdv&after=${encodeURIComponent('QVF+/&x=1')}`, OP); assert.strictEqual(pedidos.pop().rota, 'GET /api/midias?after=QVF%2B%2F%26x%3D1');
    for (const ruim of ['a%20b', 'x'.repeat(601), 'a&after=b']) assert.strictEqual((await pede('GET', `midias?painel=cdv&after=${ruim}`, OP)).status, 400);
    assert.strictEqual((await pede('GET', 'midias?painel=tica')).status, 401); assert.strictEqual(pedidos.length, 0);
    await pede('POST', 'regras', TSP, { painel: 'tica', media_id: '9', media_rotulo: 'Post [novo]', media_link: 'https://www.instagram.com/p/x/' });
    assert.deepStrictEqual(pedidos.pop().corpo, { media_id: '9', media_rotulo: 'Post [novo]', media_link: 'https://www.instagram.com/p/x/' });

    // Stories, período das métricas e campos novos da regra.
    r = await pede('GET', 'stories?painel=tica&conta=davi', TSP); assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(pedidos.pop(), { rota: 'GET /api/stories', conta: 'tica', auth: 'Bearer chave-de-teste', corpo: '' });
    assert.strictEqual((await pede('GET', 'stories?painel=tica')).status, 401);
    await pede('GET', 'estado?painel=cdv&dias=30', OP); assert.strictEqual(pedidos.pop().rota, 'GET /api/estado?dias=30');
    for (const ruim of ['', '8', '30&dias=7', '7%26x=1']) assert.strictEqual((await pede('GET', `estado?painel=cdv&dias=${ruim}`, OP)).status, 400);
    assert.strictEqual(pedidos.length, 0);
    const nova = { palavra: 'X', onde: 'story', exata: true, qualquer: false, sequencia: ['a', 'b'], story_id: '5', story_rotulo: 'Foto', story_em: 9, vincular: true, armada_em: 7 };
    await pede('POST', 'regras?painel=tica', TSP, { ...nova, media_link: ['x'] }); assert.deepStrictEqual(pedidos.pop().corpo, nova);
    await pede('POST', 'simular?painel=tica', TSP, { texto: 'x', canal: 'story', story_id: '5' }); assert.deepStrictEqual(pedidos.pop().corpo, { texto: 'x', canal: 'story', story_id: '5' });

    resposta = [200, { regra: null, motivo: 'citou' }]; r = await pede('POST', 'simular?painel=tica', TSP, { texto: 'meu carro' }); assert.deepStrictEqual([r.status, r.j.regra, r.j.motivo], [200, null, 'citou']); pedidos.pop(); resposta = [200, {}];

    // Palavras usadas: lista, conferência e a sugestão que volta no erro.
    r = await pede('GET', 'palavras?painel=tica&conta=davi', TSP); assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(pedidos.pop(), { rota: 'GET /api/palavras', conta: 'tica', auth: 'Bearer chave-de-teste', corpo: '' });
    assert.strictEqual((await pede('GET', 'palavras?painel=tica')).status, 401); assert.strictEqual((await pede('POST', 'palavras/livre', {}, { painel: 'cdv', palavras: ['A'] })).status, 401); assert.strictEqual(pedidos.length, 0);
    await pede('POST', 'palavras/livre', TSP, { painel: 'tica', conta: 'davi', palavras: ['A', 'B'], id: 3 });
    assert.deepStrictEqual(pedidos.pop(), { rota: 'POST /api/palavras/livre', conta: 'tica', auth: 'Bearer chave-de-teste', corpo: { palavras: ['A', 'B'], id: 3 } });
    resposta = [400, { erro: 'já foi usada', sugestao: 'LISTA2', palavra: 'LISTA', intruso: 1 }]; r = await pede('POST', 'regras?painel=tica', TSP, { palavra: 'LISTA' });
    assert.deepStrictEqual([r.status, r.j], [400, { ok: false, erro: 'já foi usada', sugestao: 'LISTA2', palavra: 'LISTA' }]); pedidos.pop(); resposta = [200, {}];

    await pede('POST', 'regras', TSP, { painel: 'tica', conta: 'davi', id: 3, palavra: 'X', ativa: false, intruso: 1, url: { a: 1 } });
    assert.deepStrictEqual(pedidos.pop(), { rota: 'POST /api/regras', conta: 'tica', auth: 'Bearer chave-de-teste', corpo: { id: 3, palavra: 'X', ativa: false } });
    await pede('POST', 'regras/excluir?painel=cdv', OP, { id: 7 });
    assert.strictEqual(pedidos.pop().rota, 'DELETE /api/regras/7');
    assert.strictEqual((await pede('POST', 'regras/excluir?painel=cdv', OP, { id: '7/../x' })).status, 400);
    for (const [acao, corpo] of [['segredo', { valor: 'v' }], ['conectar', { token: 'segredinho' }], ['modo', { modo: 'ensaio' }], ['simular', { texto: 'oi' }]]) {
      await pede('POST', `${acao}?painel=cdv`, OP, corpo);
      const p = pedidos.pop(); assert.deepStrictEqual([p.rota, p.conta, p.corpo], [`POST /api/${acao}`, 'davi', corpo]);
    }

    for (const st of [400, 403, 404, 429]) { resposta = [st, { erro: 'motivo do bot' }]; r = await pede('GET', 'estado?painel=cdv', OP); assert.deepStrictEqual([r.status, r.j.erro], [st, 'motivo do bot']); }
    resposta = [401, { erro: 'Senha errada.' }]; r = await pede('GET', 'estado?painel=cdv', OP);
    assert.deepStrictEqual([r.status, r.j.erro], [502, 'A chave do Direct Bot no proxy está errada.']);
    resposta = [404, { erro: 'não existe' }]; r = await pede('GET', 'midias?painel=cdv', OP); assert.strictEqual(r.status, 404); assert.match(r.j.erro, /ainda não sabe listar os posts/);
    r = await pede('GET', 'stories?painel=cdv', OP); assert.strictEqual(r.status, 404); assert.match(r.j.erro, /ainda não sabe listar os stories/);
    resposta = [502, { erro: 'A Meta não devolveu os posts agora.' }]; r = await pede('GET', 'midias?painel=cdv', OP); assert.deepStrictEqual([r.status, r.j.erro], [502, 'A Meta não devolveu os posts agora.']);
    resposta = [500, { erro: 'interno' }]; assert.strictEqual((await pede('GET', 'estado?painel=cdv', OP)).status, 502);
    resposta = [502, '<html>']; assert.strictEqual((await pede('POST', 'conectar?painel=cdv', OP, { token: 'segredinho' })).status, 502);
    await new Promise((ok) => bot.close(ok));
    r = await pede('POST', 'conectar?painel=cdv', OP, { token: 'segredinho' }); assert.strictEqual(r.status, 502);
    assert.ok(!/segredinho|chave-de-teste/.test(logs.join('\n')), 'segredo no log');

    r = await pede('GET', 'ui.js'); assert.strictEqual(r.status, 200); assert.match(r.tipo, /javascript/); assert.match(r.t, /window\.DirectBot/); assert.strictEqual(r.cache, 'public, max-age=300');

    // A ligação de verdade: é o redes-conteudo.js que registra as rotas, e nenhuma rota /redes/ as captura antes.
    const rotas = [], anota = (m) => (c) => rotas.push(`${m} ${c}`);
    require('../redes-conteudo').registrar({ get: anota('GET'), post: anota('POST') }, { fetch, ghHeaders: () => ({}), opAutorizado: () => true, tenantDaReq: async () => 'tsp' });
    const direct = ['GET ui.js', 'GET estado', 'GET midias', 'GET stories', 'GET palavras', 'POST segredo', 'POST conectar', 'POST modo', 'POST simular', 'POST regras', 'POST palavras/livre', 'POST regras/excluir', 'POST palavras/sincronizar', 'GET palavras/situacao', 'POST publicar/sincronizar', 'GET publicar/situacao'].map((x) => x.replace(' ', ' /redes/direct/'));
    assert.deepStrictEqual(rotas.filter((x) => x.includes('/redes/direct/')), direct);
    const outras = rotas.filter((x) => !x.includes('/redes/direct/')); assert.ok(outras.length > 5);
    for (const o of outras) {
      const [m, c] = o.split(' '), re = new RegExp('^' + c.replace(/[.]/g, '\\.').replace(/:[a-z]+/gi, '[^/]+') + '$');
      for (const d of direct) assert.ok(!(d.startsWith(m + ' ') && re.test(d.split(' ')[1])), `${o} captura ${d}`);
    }

    // Calendário: a palavra que a legenda pede, lida pela tela (conteudo-ui.js).
    const janela = {}; require('vm').runInNewContext(require('fs').readFileSync(require.resolve('../conteudo-ui.js'), 'utf8'), { window: janela });
    const le = janela.Conteudo10x.palavraDaLegenda;
    for (const [l, p] of [['Comenta FAXINA que eu te mando o link', 'FAXINA'], ['💬 comente a palavra MARÇO', 'MARÇO'], ['Comenta: “PARIS”', 'PARIS'], ['Pode comentar aqui embaixo a palavra ROMA', 'ROMA'], ['Comenta aqui LISTA2!', 'LISTA2'], ['Comenta SOFÁ', 'SOFÁ'], ['comenta PÓDIO', 'PÓDIO'], ['Comenta CAMPEÃ'.normalize('NFD'), 'CAMPEÃ'],
      ['Texto.\n\nCOMENTA LISTA\n#BEBE', 'LISTA'], ['Comenta o que achou. PARIS te espera', ''], ['comenta #PROMO', ''], ['comenta um dois tres quatro cinco ROMA', ''], ['comenta EU quero', ''], ['comenta 2027', ''], ['Comenta faxina', ''], ['PARIS é linda', ''], ['', ''], [null, ''], [undefined, '']])
      assert.strictEqual(le(l), p, String(l));
    console.log('ok: teste-direct-bot');
  } finally { console.error = erroOriginal; proxy.close(); if (bot.listening) bot.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
