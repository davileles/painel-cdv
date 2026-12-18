// Teste das rotas /redes/arte (redes-conteudo.js) com o GitHub simulado: as fotos em data URI
// saem do JSON da arte (conteudo/arte/a-<sha32>.<ext>, uma vez só) e o GET devolve a arte igual.
// Dados SINTÉTICOS. Rodar: node scripts/teste-redes-arte.js  (sai com código 1 se falhar)
const assert = require('assert');
const crypto = require('crypto');
const { registrar, extrairAssets, reidratarAssets } = require('../redes-conteudo');

const API = 'https://api.github.com/repos/davileles/dados';

// GitHub de mentira: só a pasta conteudo/arte (trees, blobs e PUT contents).
function ghFalso() {
  const arquivos = new Map(); // caminho → { sha, b64 }
  const puts = [];
  const blobs = new Map();    // sha → b64
  async function fetch(url, op = {}) {
    const metodo = (op.method || 'GET').toUpperCase();
    const resp = (status, corpo) => ({ status, ok: status >= 200 && status < 300, json: async () => corpo });
    if (metodo === 'GET' && url === `${API}/git/trees/main:conteudo/arte`) {
      const tree = [...arquivos.entries()].filter(([p]) => p.startsWith('conteudo/arte/'))
        .map(([p, a]) => ({ path: p.slice('conteudo/arte/'.length), type: 'blob', sha: a.sha }));
      return tree.length ? resp(200, { tree }) : resp(404, { message: 'Not Found' });
    }
    let m = /\/git\/blobs\/([a-f0-9]+)$/.exec(url);
    if (metodo === 'GET' && m) return blobs.has(m[1]) ? resp(200, { content: blobs.get(m[1]), encoding: 'base64' }) : resp(404, {});
    m = /\/contents\/(.+)$/.exec(url);
    if (metodo === 'PUT' && m) {
      const caminho = m[1], corpo = JSON.parse(op.body);
      if (arquivos.has(caminho) && !corpo.sha) return resp(422, { message: 'sha wasn\'t supplied' });
      const sha = crypto.createHash('sha1').update(Buffer.from(corpo.content, 'base64')).digest('hex');
      arquivos.set(caminho, { sha, b64: corpo.content }); blobs.set(sha, corpo.content); puts.push(caminho);
      return resp(201, { content: { sha } });
    }
    return resp(404, { message: 'rota nao simulada: ' + metodo + ' ' + url });
  }
  return { fetch, arquivos, puts, texto: (c) => Buffer.from(arquivos.get(c).b64, 'base64').toString('utf8') };
}

// Express de mentira: guarda os handlers e chama como se fosse uma requisição.
function appFalso() {
  const rotas = {};
  const app = { get: (r, fn) => { rotas['GET ' + r] = fn; }, post: (r, fn) => { rotas['POST ' + r] = fn; } };
  async function chamar(metodo, rota, { params = {}, body } = {}) {
    let status = 200, saida = null;
    const res = { setHeader() {}, status(s) { status = s; return res; }, json(j) { saida = j; return res; }, send(b) { saida = b; return res; } };
    await rotas[metodo + ' ' + rota]({ params, body, headers: {} }, res);
    return { status, corpo: saida };
  }
  return { app, chamar };
}

function montar(gh) {
  const { app, chamar } = appFalso();
  registrar(app, { fetch: gh.fetch, ghHeaders: () => ({}), opAutorizado: () => true });
  return chamar;
}

const foto = crypto.randomBytes(9000).toString('base64');      // ~12 KB de base64: vira asset
const icone = crypto.randomBytes(300).toString('base64');      // pequeno: fica embutido
const uriFoto = `data:image/jpeg;base64,${foto}`;
const arteOriginal = {
  v: 1, formato: 'story', px: { w: 1080, h: 1920 }, base: { w: 1080, h: 1920 }, doctype: false,
  html: `<div class="s"><img src="${uriFoto}"><div style="background-image: url(&quot;${uriFoto}&quot;)"></div>` +
        `<img src="data:image/png;base64,${icone}"><b>Oi</b></div>`,
  realce: { tag: 'b', classe: '' }, origem: 'teste',
};
const css = 'body{margin:0}';

let falhas = 0;
async function caso(nome, fn) {
  try { await fn(); console.log('ok   ' + nome); }
  catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + (e && e.stack || e)); }
}

(async () => {
  const gh = ghFalso();
  const chamar = montar(gh);
  let idArte;

  await caso('POST com 2 fotos iguais grava 1 asset, o css e a arte tokenizada', async () => {
    const r = await chamar('POST', '/redes/arte', { body: { arte: arteOriginal, css } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
    assert.strictEqual(r.corpo.ok, true);
    assert.strictEqual(r.corpo.assets, 1);
    idArte = r.corpo.id;
    const assets = gh.puts.filter(p => /\/a-[a-f0-9]{32}\.jpg$/.test(p));
    assert.strictEqual(assets.length, 1);
    assert.strictEqual(gh.puts.length, 3); // css, asset, arte
    const sha = crypto.createHash('sha256').update(Buffer.from(foto, 'base64')).digest('hex').slice(0, 32);
    assert.strictEqual(assets[0], `conteudo/arte/a-${sha}.jpg`);
    assert.strictEqual(gh.arquivos.get(assets[0]).b64, foto); // bytes da foto, não o texto
    const gravada = gh.texto(`conteudo/arte/${idArte}.json`);
    assert.ok(!gravada.includes(foto), 'a foto continua embutida na arte');
    assert.strictEqual(gravada.split(`cdvasset:${sha}.jpg`).length - 1, 2);
    assert.ok(gravada.includes(icone), 'o data URI pequeno deveria ficar embutido');
    // id = sha do JSON canônico já tokenizado
    assert.strictEqual(crypto.createHash('sha256').update(gravada.trimEnd()).digest('hex').slice(0, 32), idArte);
  });

  await caso('GET devolve a arte idêntica à original (mesmo processo, com cache)', async () => {
    const r = await chamar('GET', '/redes/arte/:id', { params: { id: idArte } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
    assert.strictEqual(r.corpo.css, css);
    const esperado = Object.assign({}, arteOriginal, { css: r.corpo.arte.css });
    assert.deepStrictEqual(r.corpo.arte, esperado);
  });

  await caso('GET em processo novo (lê asset e arte do GitHub) devolve a mesma arte', async () => {
    const r = await montar(gh)('GET', '/redes/arte/:id', { params: { id: idArte } });
    assert.strictEqual(r.status, 200, JSON.stringify(r.corpo));
    assert.strictEqual(r.corpo.arte.html, arteOriginal.html);
  });

  await caso('POST de novo da mesma arte: nada é regravado', async () => {
    const antes = gh.puts.length;
    const r = await montar(gh)('POST', '/redes/arte', { body: { arte: arteOriginal, css } });
    assert.strictEqual(r.corpo.ok, true);
    assert.strictEqual(r.corpo.id, idArte);
    assert.strictEqual(r.corpo.existia, true);
    assert.strictEqual(gh.puts.length, antes);
  });

  await caso('arte editada com a mesma foto: só grava a arte nova (asset existente não é regravado)', async () => {
    const antes = gh.puts.length;
    const editada = Object.assign({}, arteOriginal, { html: arteOriginal.html.replace('Oi', 'Olá') });
    const r = await chamar('POST', '/redes/arte', { body: { arte: editada, css } });
    assert.strictEqual(r.corpo.ok, true);
    assert.notStrictEqual(r.corpo.id, idArte);
    assert.deepStrictEqual(gh.puts.slice(antes), [`conteudo/arte/${r.corpo.id}.json`]);
    const g = await montar(gh)('GET', '/redes/arte/:id', { params: { id: r.corpo.id } });
    assert.strictEqual(g.corpo.arte.html, editada.html);
  });

  await caso('arte antiga (sem token, gravada antes da deduplicação) continua igual no GET', async () => {
    const r0 = await chamar('POST', '/redes/arte', { body: { arte: arteOriginal, css } });
    const cssId = (await chamar('GET', '/redes/arte/:id', { params: { id: r0.corpo.id } })).corpo.arte.css;
    const antiga = Object.assign({}, arteOriginal, { css: cssId });
    const texto = JSON.stringify(antiga); // conteúdo qualquer; o GET não confere o id
    const caminho = 'conteudo/arte/' + 'b'.repeat(32) + '.json';
    await gh.fetch(`${API}/contents/${caminho}`, { method: 'PUT', body: JSON.stringify({ content: Buffer.from(texto).toString('base64') }) });
    const g = await montar(gh)('GET', '/redes/arte/:id', { params: { id: 'b'.repeat(32) } });
    assert.strictEqual(g.status, 200, JSON.stringify(g.corpo));
    assert.deepStrictEqual(g.corpo.arte, antiga);
  });

  await caso('token sem asset gravado: GET responde 404 claro', async () => {
    const quebrada = Object.assign({}, arteOriginal, { html: '<img src="cdvasset:' + 'c'.repeat(32) + '.png">' });
    const r = await chamar('POST', '/redes/arte', { body: { arte: quebrada, css } });
    const g = await montar(gh)('GET', '/redes/arte/:id', { params: { id: r.corpo.id } });
    assert.strictEqual(g.status, 404);
  });

  await caso('extrairAssets: mime desconhecido e base64 não canônico ficam embutidos', async () => {
    const grande = crypto.randomBytes(6000).toString('base64');
    const a = { html: `<i style="x:url(data:image/x-foo;base64,${grande})"></i><img src="data:image/png;base64,${grande.replace(/=+$/, '')}A">` };
    const r = extrairAssets(a);
    assert.strictEqual(r.assets.size, 0);
    assert.deepStrictEqual(r.arte, a);
    const b = { html: `<img src="data:image/png;base64,${grande}">`, lista: [`data:image/webp;base64,${grande}`] };
    const rb = extrairAssets(b);
    assert.strictEqual(rb.assets.size, 2);
    const mapa = new Map([...rb.assets].map(([n, buf]) => [n, buf.toString('base64')]));
    assert.deepStrictEqual(reidratarAssets(rb.arte, mapa), b);
  });

  if (falhas) { console.log(`\n${falhas} falha(s)`); process.exit(1); }
  console.log('\ntodos ok');
})();
