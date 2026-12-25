// Teste do envio de arquivos ao Drive (drive-envio.js), com o Google simulado. Dados SINTÉTICOS, sem rede.
// Rodar: node scripts/teste-drive-envio.js  (sai com código 1 se falhar)
const test = require('node:test');
const assert = require('node:assert/strict');
const { registrar, validarEnvio, validarSubstituir, assinarState, conferirState, escaparQ, PASTA_RAIZ, MAX_BYTES } = require('../drive-envio');

const CHAVE = 'chave-falsa-de-teste-com-mais-de-24', SEGREDO = 'segredo-falso', REFRESH = 'refresh-falso', ACESSO = 'acesso-falso';
const ENDERECO = 'https://www.googleapis.com/upload/drive/v3/files?upload_id=sessao-falsa', CODE = 'code-falso';
const PASTA = 'application/vnd.google-apps.folder', NONCE = 'ab'.repeat(16);
const SECRETOS = [CHAVE, SEGREDO, REFRESH, ACESSO, ENDERECO, 'sessao-falsa', CODE];

// Tudo que o módulo mandar para o log durante o teste (conferido no fim).
const logs = [];
for (const m of ['log', 'info', 'warn', 'error']) console[m] = (...a) => { logs.push(a.map(String).join(' ')); };

function configurar(o = {}) {
  const v = { DRIVE_CLIENT_ID: 'cliente-falso', DRIVE_CLIENT_SECRET: SEGREDO, DRIVE_REFRESH_TOKEN: REFRESH, DRIVE_ENVIO_KEY: CHAVE, ...o };
  for (const [k, x] of Object.entries(v)) if (x) process.env[k] = x; else delete process.env[k];
}

const arvore = () => ({
  [PASTA_RAIZ]: { mimeType: PASTA, parents: ['disco-raiz-000'] },
  'disco-raiz-000': { mimeType: PASTA },
  'pasta-mes-0001': { mimeType: PASTA, parents: [PASTA_RAIZ] },
  'pasta-post-001': { mimeType: PASTA, parents: ['pasta-mes-0001'] },
  'pasta-fora-001': { mimeType: PASTA, parents: ['disco-raiz-000'] },
  'pasta-lixo-001': { mimeType: PASTA, parents: [PASTA_RAIZ], trashed: true },
  'pasta-neta-001': { mimeType: PASTA, parents: ['pasta-lixo-001'] },
  'arquivo-video1': { name: 'video.mp4', mimeType: 'video/mp4', parents: ['pasta-post-001'], size: '1234', sha256Checksum: 'f'.repeat(64), modifiedTime: '2026-12-25T10:00:00Z' },
  'arquivo-fora-1': { name: 'x.mp4', mimeType: 'video/mp4', parents: ['pasta-fora-001'], size: '1' },
  'arquivo-lixo-1': { name: 'y.mp4', mimeType: 'video/mp4', parents: ['pasta-post-001'], trashed: true },
});

function monta({ existentes = [], token = {}, falhaToken, falhaSessao, semLocation } = {}) {
  const itens = arvore(), pedidos = [], rotas = {};
  const sai = (corpo, status = 200, location = null) => ({ ok: status < 400, status, headers: { get: (h) => (h.toLowerCase() === 'location' ? location : null) }, json: async () => corpo });
  const fetch = async (url, o = {}) => {
    const u = new URL(url); pedidos.push({ url: u, metodo: o.method || 'GET', headers: o.headers, corpo: o.body });
    if (u.host === 'oauth2.googleapis.com') return falhaToken ? sai({ error: falhaToken }, 400) : sai({ access_token: ACESSO, expires_in: 3600, ...token });
    assert.equal(u.host, 'www.googleapis.com'); assert.equal(o.headers.Authorization, `Bearer ${ACESSO}`);
    if (u.pathname.startsWith('/upload/')) return falhaSessao ? sai({ error: { message: `Cota estourada, veja ${ENDERECO}` } }, 403) : sai(null, 200, semLocation ? null : ENDERECO);
    if (u.pathname.endsWith('/about')) return sai({ user: { emailAddress: 'conta@exemplo.test', displayName: '<b>Conta</b>' } });
    if (u.pathname.endsWith('/files')) return sai({ files: existentes });
    const id = u.pathname.split('/').pop();
    return itens[id] ? sai({ id, ...itens[id] }) : sai({ error: { message: 'File not found' } }, 404);
  };
  const app = { post: (c, f) => { rotas[`POST ${c}`] = f; }, get: (c, f) => { rotas[`GET ${c}`] = f; } };
  const dentro = registrar(app, { fetch });
  const chama = async (rota, { body, params = {}, query = {}, headers = { 'x-cdv-drive': CHAVE } } = {}) => {
    const r = { status: 200, headers: {} };
    const res = {
      status(s) { r.status = s; return res; }, json(c) { r.corpo = c; return res; }, send(c) { r.corpo = c; return res; },
      set(a, b) { for (const [k, v] of Object.entries(typeof a === 'object' ? a : { [a]: b })) r.headers[k.toLowerCase()] = v; return res; },
      redirect(s, u) { r.status = s; r.para = u; },
    };
    await rotas[rota]({ body, params, query, headers }, res);
    return r;
  };
  return { pedidos, itens, rotas, chama, ...dentro };
}

const ENVIO = { pastaId: 'pasta-post-001', nome: "d'água.mp4", mimeType: 'video/mp4', bytes: 1000 };
const TROCA = { arquivoId: 'arquivo-video1', mimeType: 'video/mp4', bytes: 2000 };

test('validações', () => {
  assert.equal(validarEnvio(ENVIO), null); assert.equal(validarEnvio({ ...ENVIO, bytes: MAX_BYTES }), null); assert.equal(validarSubstituir(TROCA), null);
  for (const [o, re] of [[{ nome: 'a/b.mp4' }, /nome/], [{ nome: 'a\\b' }, /nome/], [{ nome: 'a\nb' }, /nome/], [{ nome: '  ' }, /nome/], [{ nome: '..' }, /nome/], [{ nome: 'x'.repeat(151) }, /nome/], [{ nome: 5 }, /nome/],
    [{ mimeType: PASTA }, /Google/], [{ mimeType: 'video' }, /mimeType/], [{ mimeType: 'video/mp4\r\nX: 1' }, /mimeType/], [{ mimeType: undefined }, /mimeType/],
    [{ bytes: 0 }, /bytes/], [{ bytes: MAX_BYTES + 1 }, /bytes/], [{ bytes: 1.5 }, /bytes/], [{ bytes: '10' }, /bytes/],
    [{ pastaId: 'curto' }, /pastaId/], [{ pastaId: "x' or '1'='1" }, /pastaId/], [{ pastaId: ['pasta-post-001'] }, /pastaId/]]) assert.match(validarEnvio({ ...ENVIO, ...o }), re);
  for (const c of [null, undefined, [], {}]) { assert.ok(validarEnvio(c)); assert.ok(validarSubstituir(c)); }
  assert.match(validarSubstituir({ ...TROCA, arquivoId: '../x' }), /arquivoId/);
});

test('escaparQ', () => { assert.equal(escaparQ("d'água \\ fim"), "d\\'água \\\\ fim"); });

test('state do OAuth', () => {
  const t = Date.now(), s = assinarState(NONCE, t, SEGREDO);
  assert.equal(conferirState(s, NONCE, SEGREDO, t + 1000), true);
  assert.equal(conferirState(s, 'cd'.repeat(16), SEGREDO, t), false); assert.equal(conferirState(s, '', SEGREDO, t), false);
  assert.equal(conferirState(s, NONCE, SEGREDO, t + 11 * 60 * 1000), false);
  assert.equal(conferirState(s.slice(0, -1) + (s.endsWith('0') ? '1' : '0'), NONCE, SEGREDO, t), false);
  assert.equal(conferirState(s, NONCE, 'outro', t), false); assert.equal(conferirState(s.replace(String(t), String(t + 1)), NONCE, SEGREDO, t + 1), false);
  for (const x of [undefined, '', 'a.b.c', [s, s]]) assert.equal(conferirState(x, NONCE, SEGREDO, t), false);
});

test('dentroDaRaiz: sobe até a pasta certa, com cache só do sim', async () => {
  configurar(); const x = monta();
  for (const [id, sim] of [[PASTA_RAIZ, true], ['pasta-post-001', true], ['arquivo-video1', true], ['pasta-fora-001', false], ['pasta-lixo-001', false], ['pasta-neta-001', false], ['nao-existe-0001', false]]) assert.equal(await x.dentroDaRaiz(id), sim, id);
  let n = x.pedidos.length; await x.dentroDaRaiz('pasta-post-001'); assert.equal(x.pedidos.length, n);
  await x.dentroDaRaiz('pasta-fora-001'); assert.ok(x.pedidos.length > n);
  for (let i = 0; i < 20; i++) x.itens[`nivel-fundo-${i}`] = { mimeType: PASTA, parents: [i ? `nivel-fundo-${i - 1}` : PASTA_RAIZ] };
  assert.equal(await x.dentroDaRaiz('nivel-fundo-19'), false); assert.equal(await x.dentroDaRaiz('nivel-fundo-11'), true);
});

test('token de acesso: cache e troca do refresh token', async () => {
  configurar(); const x = monta();
  await x.tokenDeAcesso(); await x.tokenDeAcesso(); assert.equal(x.pedidos.length, 1);
  configurar({ DRIVE_REFRESH_TOKEN: 'refresh-novo' }); await x.tokenDeAcesso(); assert.equal(x.pedidos.length, 2);
});

test('503 sem variáveis (só nomes) e 401 com chave errada, sem chamar o Google', async () => {
  const x = monta(), rotas = [['POST /drive/envio', { body: ENVIO }], ['POST /drive/substituir', { body: TROCA }], ['GET /drive/conferir/:id', { params: { id: 'arquivo-video1' } }]];
  configurar({ DRIVE_CLIENT_ID: '', DRIVE_ENVIO_KEY: 'curta' });
  for (const [r, o] of rotas) { const s = await x.chama(r, o); assert.equal(s.status, 503); assert.deepEqual(s.corpo.faltam, ['DRIVE_CLIENT_ID', 'DRIVE_ENVIO_KEY']); }
  assert.equal((await x.chama('GET /drive/status')).status, 503);
  configurar();
  for (const [r, o] of [...rotas, ['GET /drive/status', {}]]) for (const headers of [{}, { 'x-cdv-drive': CHAVE + 'x' }]) assert.equal((await x.chama(r, { ...o, headers })).status, 401);
  assert.equal(x.pedidos.length, 0); assert.equal(Object.keys(x.rotas).length, 6);
});

test('envio: 200 com o endereço do Google', async () => {
  configurar(); const x = monta(), r = await x.chama('POST /drive/envio', { body: ENVIO });
  assert.equal(r.status, 200); assert.deepEqual(r.corpo, { ok: true, enderecoEnvio: ENDERECO, metodo: 'PUT', bytes: 1000, mimeType: 'video/mp4', validadeDias: 7 });
  const busca = x.pedidos.find((p) => p.url.pathname.endsWith('/files') && p.metodo === 'GET'); assert.equal(busca.url.searchParams.get('q'), "'pasta-post-001' in parents and name = 'd\\'água.mp4' and trashed = false");
  const p = x.pedidos.at(-1); assert.equal(p.metodo, 'POST'); assert.equal(p.url.searchParams.get('uploadType'), 'resumable');
  assert.deepEqual(JSON.parse(p.corpo), { name: "d'água.mp4", parents: ['pasta-post-001'] }); assert.equal(p.headers['X-Upload-Content-Length'], '1000'); assert.equal(p.headers['X-Upload-Content-Type'], 'video/mp4');
});

test('envio: recusas', async () => {
  configurar(); const x = monta({ existentes: [{ id: 'arquivo-video1' }] }), st = async (o) => (await x.chama('POST /drive/envio', { body: { ...ENVIO, ...o } }));
  assert.equal((await st({ bytes: 0 })).status, 400); assert.equal((await st({ pastaId: 'nao-existe-0001' })).status, 404); assert.equal((await st({ pastaId: 'arquivo-video1' })).status, 400);
  for (const pastaId of ['pasta-fora-001', 'pasta-lixo-001', 'pasta-neta-001']) assert.equal((await st({ pastaId })).status, 403);
  const r = await st({}); assert.equal(r.status, 409); assert.equal(r.corpo.arquivoId, 'arquivo-video1');
  x.itens['pasta-post-001'].trashed = true; assert.equal((await st({})).status, 403);   // foi para a lixeira com o "sim" ainda em cache
  assert.ok(!x.pedidos.some((p) => p.url.pathname.startsWith('/upload/')));
});

test('limite por hora', async () => {
  configurar(); const x = monta(); let r;
  for (let i = 0; i < 2000; i++) r = await x.chama('POST /drive/envio', { body: ENVIO });
  assert.equal(r.status, 200); assert.equal((await x.chama('POST /drive/substituir', { body: TROCA })).status, 429);
});

test('substituir e conferir', async () => {
  configurar(); const x = monta(), st = async (arquivoId) => x.chama('POST /drive/substituir', { body: { ...TROCA, arquivoId } });
  const r = await st('arquivo-video1'); assert.equal(r.status, 200); assert.equal(r.corpo.enderecoEnvio, ENDERECO); assert.equal(r.corpo.nome, 'video.mp4'); assert.equal(r.corpo.arquivoId, 'arquivo-video1');
  const p = x.pedidos.at(-1); assert.equal(p.metodo, 'PATCH'); assert.equal(p.corpo, '{}'); assert.ok(p.url.pathname.endsWith('/files/arquivo-video1'));
  for (const [id, s] of [['nao-existe-0001', 404], ['pasta-post-001', 400], ['arquivo-lixo-1', 400], ['arquivo-fora-1', 403]]) assert.equal((await st(id)).status, s, id);
  const c = async (id) => x.chama('GET /drive/conferir/:id', { params: { id } });
  assert.deepEqual((await c('arquivo-video1')).corpo.arquivo, { id: 'arquivo-video1', nome: 'video.mp4', mimeType: 'video/mp4', bytes: 1234, sha256: 'f'.repeat(64), modificadoEm: '2026-12-25T10:00:00Z', pastaId: 'pasta-post-001' });
  for (const [id, s] of [['x', 400], ['nao-existe-0001', 404], ['arquivo-fora-1', 403]]) assert.equal((await c(id)).status, s, id);
});

test('falhas do Google viram 502 sem vazar endereço', async () => {
  configurar();
  let r = await monta({ falhaToken: 'invalid_grant' }).chama('POST /drive/envio', { body: ENVIO }); assert.equal(r.status, 502); assert.match(r.corpo.erro, /vencida ou revogada/);
  r = await monta({ falhaSessao: true }).chama('POST /drive/envio', { body: ENVIO }); assert.equal(r.status, 502); assert.equal(r.corpo.status, 403); assert.ok(!r.corpo.motivo.includes('sessao-falsa'));
  assert.equal((await monta({ semLocation: true }).chama('POST /drive/envio', { body: ENVIO })).status, 502);
});

test('status', async () => {
  configurar(); assert.equal((await monta().chama('GET /drive/status')).corpo.token, 'ok'); assert.equal((await monta({ falhaToken: 'invalid_grant' }).chama('GET /drive/status')).corpo.token, 'falhou');
  configurar({ DRIVE_REFRESH_TOKEN: '' }); const r = await monta().chama('GET /drive/status'); assert.equal(r.corpo.token, 'sem-token'); assert.deepEqual(r.corpo.configurado, { clientId: true, clientSecret: true, refreshToken: false });
});

test('autorizar: 409 com token gravado, 503 sem cliente e redirecionamento assinado', async () => {
  const x = monta(); configurar();
  for (const r of ['GET /drive/autorizar', 'GET /drive/retorno']) assert.equal((await x.chama(r)).status, 409);
  configurar({ DRIVE_CLIENT_SECRET: '', DRIVE_REFRESH_TOKEN: '' }); assert.equal((await x.chama('GET /drive/autorizar')).status, 503);
  configurar({ DRIVE_REFRESH_TOKEN: '' }); const r = await x.chama('GET /drive/autorizar'), q = new URL(r.para).searchParams;
  assert.equal(r.status, 302); assert.equal(q.get('access_type'), 'offline'); assert.equal(r.headers['cache-control'], 'no-store'); assert.match(r.headers['set-cookie'], /HttpOnly; Secure; SameSite=Lax/);
  const nonce = /cdv_drive_state=([0-9a-f]{32});/.exec(r.headers['set-cookie'])[1]; assert.equal(conferirState(q.get('state'), nonce, SEGREDO, Date.now()), true);
  assert.equal(x.pedidos.length, 0);
});

test('retorno: confere o state, mostra o token uma vez e escapa o HTML', async () => {
  configurar({ DRIVE_REFRESH_TOKEN: '' });
  const pede = (x, nonce = NONCE, query = {}) => x.chama('GET /drive/retorno', { headers: { cookie: `a=1; cdv_drive_state=${nonce}` }, query: { code: CODE, state: assinarState(NONCE, Date.now(), SEGREDO), ...query } });
  const x = monta({ token: { refresh_token: REFRESH } });
  assert.equal((await pede(x, 'cd'.repeat(16))).status, 400); assert.equal(x.pedidos.length, 0);
  const e = await pede(x, NONCE, { error: '<script>x' }); assert.equal(e.status, 400); assert.ok(!e.corpo.includes('<script>x'));
  let r = await pede(x); assert.equal(r.status, 200); assert.ok(r.corpo.includes(`readonly>${REFRESH}</textarea>`)); assert.ok(r.corpo.includes('conta@exemplo.test')); assert.ok(!r.corpo.includes('<b>Conta')); assert.match(r.corpo, /✓ Pasta/); assert.match(r.headers['set-cookie'], /Max-Age=0/);
  delete x.itens[PASTA_RAIZ]; r = await pede(x); assert.match(r.corpo, /não enxerga a pasta/); assert.ok(r.corpo.includes(REFRESH));
  assert.equal((await pede(monta())).status, 502); assert.equal((await pede(monta({ falhaToken: 'invalid_grant' }))).status, 502);
});

test('nenhum segredo no log', () => {
  assert.ok(logs.length > 0);   // as falhas acima registraram alguma coisa
  for (const l of logs) for (const s of SECRETOS) assert.ok(!l.includes(s), 'segredo no log');
});
