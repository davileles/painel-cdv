// Teste de concierge-wa.js. Sem rede (app e fetch falsos, dados sintéticos).
// Rodar: node scripts/teste-concierge-wa.js  (sai com código 1 se falhar)
const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('stream');
const { registrar, MAX_MULTIPART } = require('../concierge-wa');

const BASE = 'https://baileys.exemplo.test';
const logs = [];
for (const m of ['log', 'error']) console[m] = (...a) => { logs.push(a.map(String).join(' ')); };

const CREDENCIAIS = { 'x-cdv-auth': 'sessao-falsa', 'x-cdv-servico': 'servico-falso', 'x-cdv-robo': 'robo-falso', cookie: 'c=cookie-falso', host: 'proxy.exemplo.test' };
const TIPO_MP = 'multipart/form-data; boundary=abc123';

function monta({ status = 200, tipo = 'application/json; charset=utf-8', corpo = '{"ok":true}', falha, aoChamar } = {}) {
  const rotas = {}, pedidos = [];
  const app = { get: (c, f) => { rotas['GET ' + c] = f; }, post: (c, f) => { rotas['POST ' + c] = f; } };
  const fetch = async (url, o) => {
    const p = { url, o };
    pedidos.push(p);
    if (aoChamar) return aoChamar(o);
    if (falha) throw new Error(falha);
    if (o.body && typeof o.body.pipe === 'function') {
      const partes = [];
      for await (const x of o.body) partes.push(x);
      p.recebido = Buffer.concat(partes).toString();
    }
    return { status, headers: { get: h => (h.toLowerCase() === 'content-type' ? tipo : null) }, buffer: async () => Buffer.from(corpo) };
  };
  registrar(app, {
    fetch, BAILEYS_URL: BASE + '/',
    cabecalhosBaileys: (u, extras) => ({ ...(extras || {}), 'X-CDV-Op': new URL(u).origin === BASE ? 'chave-falsa' : 'DESTINO ERRADO' }),
  });
  const chama = async (rota, { params = {}, url, body = {}, headers = {}, dados = '', locals = {} } = {}) => {
    const req = Object.assign(Readable.from(dados ? [Buffer.from(dados)] : []), {
      params, body, originalUrl: url || rota.split(' ')[1], headers: { ...CREDENCIAIS, ...headers },
    });
    const r = { status: 200, headers: {} };
    const res = {
      locals,
      status(s) { r.status = s; return res; },
      setHeader(k, v) { r.headers[k.toLowerCase()] = v; },
      end(b) { r.corpo = String(b); },
      json(j) { r.corpo = j; return res; },
    };
    await rotas[rota](req, res);
    return r;
  };
  return { rotas, pedidos, chama };
}

// rota do proxy -> [caminho no baileys, tipo do corpo, params]
const ID = { id: 'tico-02' };
const ROTAS = {
  'GET /concierge/wa/status': ['/status'],
  'GET /concierge/wa/grupos': ['/grupos'],
  'GET /concierge/wa/contas': ['/contas'],
  'POST /concierge/wa/contas/:id/conectar': ['/contas/tico-02/conectar', 'json', ID],
  'GET /concierge/wa/contas/:id/qr': ['/contas/tico-02/qr', null, ID],
  'POST /concierge/wa/enviar': ['/enviar', 'json'],
  'POST /concierge/wa/enviar-imagem': ['/enviar-imagem', 'mp'],
  'POST /concierge/wa/enviar-arquivo': ['/enviar-arquivo', 'mp'],
  'POST /concierge/checkin/enviar': ['/enviar', 'json'],
  'POST /concierge/checkin/enviar-arquivo': ['/enviar-arquivo', 'mp'],
};
const MULTIPART = Object.keys(ROTAS).filter(r => ROTAS[r][1] === 'mp');

test('só as rotas do contrato são registradas', () => {
  assert.deepEqual(Object.keys(monta().rotas).sort(), Object.keys(ROTAS).sort());
});

for (const [rota, [caminho, corpo, params]] of Object.entries(ROTAS)) {
  test(`${rota} -> ${caminho}`, async () => {
    const m = monta({ status: 207 });
    const mp = corpo === 'mp';
    const body = { mensagem: 'oi', baileys: 'https://outro.exemplo.test' };
    const r = await m.chama(rota, {
      params, body, dados: mp ? 'conteudo-do-arquivo' : '',
      headers: mp ? { 'content-type': TIPO_MP, 'content-length': '19' } : {},
    });
    assert.equal(r.status, 207);
    assert.equal(r.corpo, '{"ok":true}');
    assert.equal(r.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(m.pedidos.length, 1);
    const { url, o, recebido } = m.pedidos[0];
    assert.equal(url, BASE + caminho);
    assert.equal(o.method, rota.split(' ')[0]);
    // Lista exata: nenhum cabeçalho do cliente vaza.
    assert.deepEqual(o.headers, {
      'X-CDV-Op': 'chave-falsa',
      ...(corpo === 'json' ? { 'Content-Type': 'application/json' } : {}),
      ...(mp ? { 'Content-Type': TIPO_MP, 'Content-Length': '19' } : {}),
    });
    if (corpo === 'json') assert.deepEqual(JSON.parse(o.body), body);
    else if (mp) assert.equal(recebido, 'conteudo-do-arquivo');
    else assert.equal(o.body, undefined);
  });
}

test('grupos repassa a query inteira', async () => {
  const m = monta();
  await m.chama('GET /concierge/wa/grupos', { url: '/concierge/wa/grupos?conta=tico-02&x=a%20b' });
  assert.equal(m.pedidos[0].url, BASE + '/grupos?conta=tico-02&x=a%20b');
});

test('qr devolve o HTML e o status do baileys', async () => {
  const m = monta({ status: 404, tipo: 'text/html; charset=utf-8', corpo: '<html>x</html>' });
  const r = await m.chama('GET /concierge/wa/contas/:id/qr', { params: ID });
  assert.deepEqual([r.status, r.headers['content-type'], r.corpo], [404, 'text/html; charset=utf-8', '<html>x</html>']);
});

test('conta inválida -> 400 sem chamar o baileys', async () => {
  for (const id of ['', '-a', '../status', 'a/b', 'a?b', 'a b', 'a\n', 'a'.repeat(42)]) {
    for (const rota of ['POST /concierge/wa/contas/:id/conectar', 'GET /concierge/wa/contas/:id/qr']) {
      const m = monta();
      assert.equal((await m.chama(rota, { params: { id } })).status, 400, JSON.stringify(id));
      assert.equal(m.pedidos.length, 0);
    }
  }
});

test('multipart: tipo errado -> 400, acima de 25 MB -> 413, no limite passa', async () => {
  for (const rota of MULTIPART) {
    const m = monta();
    for (const t of [undefined, 'text/plain', 'text/plain; multipart/form-data']) {
      assert.equal((await m.chama(rota, { headers: { 'content-type': t } })).status, 400);
    }
    const tamanho = n => ({ headers: { 'content-type': TIPO_MP, 'content-length': String(n) } });
    assert.equal((await m.chama(rota, tamanho(MAX_MULTIPART + 1))).status, 413);
    assert.equal(m.pedidos.length, 0);
    assert.equal((await m.chama(rota, tamanho(MAX_MULTIPART))).status, 200);
  }
});

test('erro de rede -> 502 em todas as rotas', async () => {
  for (const [rota, [, corpo, params]] of Object.entries(ROTAS)) {
    const r = await monta({ falha: 'ECONNREFUSED' }).chama(rota, { params, headers: corpo === 'mp' ? { 'content-type': TIPO_MP } : {} });
    assert.equal(r.status, 502, rota);
    assert.deepEqual(r.corpo, { ok: false, erro: 'servidor do WhatsApp indisponível' });
  }
});

test('tempo esgotado -> 502 (30 s na leitura, 150 s no envio)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pendente = o => new Promise((_, falhar) => o.signal.addEventListener('abort', () => falhar(new Error('aborted'))));
  for (const [rota, ms] of [['GET /concierge/wa/status', 30000], ['POST /concierge/wa/enviar', 150000], ['POST /concierge/wa/enviar-arquivo', 150000]]) {
    const m = monta({ aoChamar: pendente });
    const p = m.chama(rota, { headers: { 'content-type': TIPO_MP } });
    t.mock.timers.tick(ms - 1);
    assert.equal(m.pedidos[0].o.signal.aborted, false, rota);
    t.mock.timers.tick(1);
    assert.equal((await p).status, 502);
  }
});

test('log do envio diz só quem mandou e o status', async () => {
  logs.length = 0;
  const m = monta();
  await m.chama('POST /concierge/wa/enviar', { body: { mensagem: 'texto-reservado' }, locals: { conciergeEmail: 'identidade-reservada' } });
  await m.chama('POST /concierge/wa/enviar', { locals: { conciergeServico: true } });
  await m.chama('POST /concierge/checkin/enviar', { locals: { conciergeRobo: true } });
  assert.deepEqual(logs, ['sessao', 'servico', 'robo'].map(q => `[concierge-wa] enviar por ${q} status 200`));
});
