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
    resposta = [500, { erro: 'interno' }]; assert.strictEqual((await pede('GET', 'estado?painel=cdv', OP)).status, 502);
    resposta = [502, '<html>']; assert.strictEqual((await pede('POST', 'conectar?painel=cdv', OP, { token: 'segredinho' })).status, 502);
    await new Promise((ok) => bot.close(ok));
    r = await pede('POST', 'conectar?painel=cdv', OP, { token: 'segredinho' }); assert.strictEqual(r.status, 502);
    assert.ok(!/segredinho|chave-de-teste/.test(logs.join('\n')), 'segredo no log');

    r = await pede('GET', 'ui.js'); assert.strictEqual(r.status, 200); assert.match(r.tipo, /javascript/); assert.match(r.t, /window\.DirectBot/); assert.strictEqual(r.cache, 'public, max-age=300');

    // A ligação de verdade: é o redes-conteudo.js que registra as rotas, e nenhuma rota /redes/ as captura antes.
    const rotas = [], anota = (m) => (c) => rotas.push(`${m} ${c}`);
    require('../redes-conteudo').registrar({ get: anota('GET'), post: anota('POST') }, { fetch, ghHeaders: () => ({}), opAutorizado: () => true, tenantDaReq: async () => 'tsp' });
    const direct = ['GET ui.js', 'GET estado', 'POST segredo', 'POST conectar', 'POST modo', 'POST simular', 'POST regras', 'POST regras/excluir'].map((x) => x.replace(' ', ' /redes/direct/'));
    assert.deepStrictEqual(rotas.filter((x) => x.includes('/redes/direct/')), direct);
    const outras = rotas.filter((x) => !x.includes('/redes/direct/')); assert.ok(outras.length > 5);
    for (const o of outras) {
      const [m, c] = o.split(' '), re = new RegExp('^' + c.replace(/[.]/g, '\\.').replace(/:[a-z]+/gi, '[^/]+') + '$');
      for (const d of direct) assert.ok(!(d.startsWith(m + ' ') && re.test(d.split(' ')[1])), `${o} captura ${d}`);
    }
    console.log('ok: teste-direct-bot');
  } finally { console.error = erroOriginal; proxy.close(); if (bot.listening) bot.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
