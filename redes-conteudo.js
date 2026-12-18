// ── Redes sociais › Conteúdo 10x (redes-conteudo.js) ─────────────────────────
// Migração de 14/12/2026: o calendário de conteúdo do Instagram ("Conteúdo 10x":
// dias do calendário, banco de ideias e feed) saiu da página do Claude e passou a
// morar no repositório privado de dados (`davileles/dados`), pasta `conteudo/`.
// (15/12: começou no repo `stories`, mas o GITHUB_TOKEN do proxy não alcança
// esse repo — GitHub 404 ao gravar; por isso o padrão passou a ser `dados`.) É editado
// no Gestor CDV (menu Redes sociais › Conteúdo 10x) por estas rotas; as tarefas
// agendadas e as sessões do Claude também gravam direto no repo (git ou API).
//
// Armazenamento (repo CONTEUDO_REPO, padrão davileles/dados, branch main):
//   conteudo/<col>/<id>.json   um documento por arquivo (JSON com 2 espaços + "\n")
//                              col ∈ dias | ideias | feed
//   conteudo/img/<id>.<ext>    imagens (id = 16 a 64 hex; png|jpg|webp|gif)
//   conteudo/arte/<id>.json    arte editável (editor de artes, desde 18/12/2026): formato, px, base,
//                              css (id), html, realce, origem; id = 32 hex do sha256 do JSON canônico
//   conteudo/arte/css-<id>.css CSS completo (fontes em base64) compartilhado; id = sha256 do texto
//   No documento: artes {<imgId>: <arteId>} (imagem editável) e versoes [{em, de, para, arteDe, artePara}]
//
// Leitura: a listagem vem da git trees API (sem o limite de 1000 itens da
// Contents API) e o conteúdo de cada arquivo por git/blobs/{sha}, com cache em
// memória por sha (blob é imutável). Escrita pela Contents API com SHA fresco.
// Todas as rotas exigem operador (header X-CDV-Op).

const crypto = require('crypto');

const COLECOES = ['dias', 'feed', 'ideias'];
const RE_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const RE_IMG_ID = /^[a-f0-9]{16,64}$/;
const TIPOS_IMG = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const EXT_TIPO = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const PASTA = 'conteudo';
const BRANCH = 'main';
const LISTA_TTL_MS = 20 * 1000;
const IMG_LISTA_TTL_MS = 5 * 60 * 1000;
const IMG_RELER_MIN_MS = 15 * 1000;     // id desconhecido: relê a lista de imagens se ela tem mais que isto
const IMG_CACHE_MAX = 60 * 1024 * 1024; // ~60 MB de bytes de imagem em memória (LRU)
const IMG_MAX_BYTES = 15 * 1024 * 1024;
const RE_ARTE_ID = /^[a-f0-9]{32}$/;
const ARTE_CACHE_MAX = 40 * 1024 * 1024; // artes e css lidos (imutáveis), LRU por tamanho
const ARTE_MAX_BYTES = 15 * 1024 * 1024;
const VERSOES_MAX = 50;
// Campos do documento que guardam histórico ou controle: a troca de imagem não mexe neles.
const CAMPOS_FORA_DA_TROCA = ['artes', 'versoes', 'imgAnterior', 'printsCrus'];
const PARALELO = 8;
const TENTATIVAS = 5;

function registrar(app, { fetch, ghHeaders, opAutorizado }) {
  const REPO = process.env.CONTEUDO_REPO || 'davileles/dados';
  const API = `https://api.github.com/repos/${REPO}`;

  // ── Caches ──────────────────────────────────────────────────────────────────
  const blobDocs = new Map();   // sha → data (JSON já interpretado)
  const listas = new Map();     // col → { em, itens: [{id, sha}] }
  let imgLista = null;          // { em, mapa: Map(id → {path, sha, ext}) }
  const imgBytes = new Map();   // sha → Buffer (ordem de uso = LRU)
  let imgBytesTotal = 0;

  function erroHttp(status, msg) { const e = new Error(msg); e.status = status; return e; }

  async function ghJson(url, opcoes = {}) {
    const r = await fetch(url, Object.assign({ headers: ghHeaders(true) }, opcoes));
    let corpo = null;
    try { corpo = await r.json(); } catch (_) { corpo = null; }
    return { status: r.status, ok: r.ok, corpo };
  }

  // Lista uma pasta pela git trees API. 404 = pasta vazia/inexistente.
  async function listarPasta(sub) {
    const r = await ghJson(`${API}/git/trees/${BRANCH}:${PASTA}/${sub}`);
    if (r.status === 404) return [];
    if (!r.ok) throw erroHttp(502, `GitHub HTTP ${r.status} ao listar ${PASTA}/${sub}`);
    const tree = (r.corpo && Array.isArray(r.corpo.tree)) ? r.corpo.tree : [];
    return tree.filter(t => t && t.type === 'blob').map(t => ({ name: t.path, sha: t.sha }));
  }

  async function lerBlob(sha) {
    const r = await ghJson(`${API}/git/blobs/${sha}`);
    if (!r.ok || !r.corpo) throw erroHttp(502, `GitHub HTTP ${r.status} ao ler blob ${sha}`);
    const enc = r.corpo.encoding || 'base64';
    return Buffer.from(String(r.corpo.content || ''), enc === 'base64' ? 'base64' : 'utf8');
  }

  // Executa fn em cada item com no máximo n em paralelo.
  async function emLotes(itens, n, fn) {
    let i = 0;
    const trab = Array.from({ length: Math.min(n, itens.length) }, async () => {
      while (i < itens.length) { const it = itens[i++]; await fn(it); }
    });
    await Promise.all(trab);
  }

  async function itensColecao(col) {
    const c = listas.get(col);
    if (c && Date.now() - c.em < LISTA_TTL_MS) return c.itens;
    const arqs = await listarPasta(col);
    const itens = arqs
      .filter(a => a.name.endsWith('.json'))
      .map(a => ({ id: a.name.slice(0, -5), sha: a.sha }))
      .filter(a => RE_ID.test(a.id));
    listas.set(col, { em: Date.now(), itens });
    return itens;
  }

  async function lerColecao(col) {
    const itens = await itensColecao(col);
    const novos = [...new Set(itens.filter(it => !blobDocs.has(it.sha)).map(it => it.sha))];
    await emLotes(novos, PARALELO, async (sha) => {
      const buf = await lerBlob(sha);
      let data;
      try { data = JSON.parse(buf.toString('utf8')); } catch (_) { data = { _erro: 'json invalido' }; }
      blobDocs.set(sha, data);
    });
    return itens.map(it => ({ id: it.id, data: blobDocs.get(it.sha), sha: it.sha }));
  }

  function caminhoDoc(col, id) { return `${PASTA}/${col}/${id}.json`; }
  function invalidar(col) { listas.delete(col); }

  // Lê um documento com SHA fresco (Contents API; acima de 1 MB cai no blob).
  async function lerDoc(col, id) {
    const r = await ghJson(`${API}/contents/${caminhoDoc(col, id)}?ref=${BRANCH}`);
    if (r.status === 404) return null;
    if (!r.ok || !r.corpo) throw erroHttp(502, `GitHub HTTP ${r.status} ao ler ${col}/${id}`);
    const sha = r.corpo.sha;
    if (blobDocs.has(sha)) return { data: blobDocs.get(sha), sha };
    let buf;
    if (r.corpo.encoding === 'base64' && r.corpo.content) buf = Buffer.from(r.corpo.content, 'base64');
    else buf = await lerBlob(sha);
    const data = JSON.parse(buf.toString('utf8'));
    blobDocs.set(sha, data);
    return { data, sha };
  }

  // PUT na Contents API. Devolve { status, sha } (sha do blob novo quando ok).
  async function putArquivo(caminho, conteudoB64, sha, mensagem) {
    const corpo = { message: mensagem, content: conteudoB64, branch: BRANCH };
    if (sha) corpo.sha = sha;
    const r = await ghJson(`${API}/contents/${caminho}`, {
      method: 'PUT', headers: ghHeaders(), body: JSON.stringify(corpo),
    });
    return { status: r.status, ok: r.ok, sha: r.corpo && r.corpo.content && r.corpo.content.sha, corpo: r.corpo };
  }

  async function gravarDoc(col, id, data, sha, acao) {
    const texto = JSON.stringify(data, null, 2) + '\n';
    const r = await putArquivo(caminhoDoc(col, id), Buffer.from(texto, 'utf8').toString('base64'), sha,
      `conteudo: ${acao} ${col}/${id} (gestor)`);
    invalidar(col);
    if (r.ok && r.sha) blobDocs.set(r.sha, JSON.parse(texto));
    return r;
  }

  const conflitoSha = (s) => s === 409 || s === 422;

  // ── Imagens ─────────────────────────────────────────────────────────────────
  async function mapaImagens(forcar) {
    if (!forcar && imgLista && Date.now() - imgLista.em < IMG_LISTA_TTL_MS) return imgLista.mapa;
    const arqs = await listarPasta('img');
    const mapa = new Map();
    for (const a of arqs) {
      const m = /^([a-f0-9]{16,64})\.(png|jpg|webp|gif)$/.exec(a.name);
      if (m) mapa.set(m[1], { path: `${PASTA}/img/${a.name}`, sha: a.sha, ext: m[2] });
    }
    imgLista = { em: Date.now(), mapa };
    return mapa;
  }

  function guardarImg(sha, buf) {
    if (imgBytes.has(sha)) { imgBytes.delete(sha); imgBytes.set(sha, buf); return; }
    if (buf.length > IMG_CACHE_MAX) return;
    imgBytes.set(sha, buf);
    imgBytesTotal += buf.length;
    for (const [k, v] of imgBytes) {
      if (imgBytesTotal <= IMG_CACHE_MAX) break;
      imgBytes.delete(k); imgBytesTotal -= v.length;
    }
  }

  // ── Validações comuns ───────────────────────────────────────────────────────
  function validarColId(res, col, id, comId = true) {
    if (!COLECOES.includes(col)) { res.status(400).json({ ok: false, erro: 'colecao invalida' }); return false; }
    if (comId && !RE_ID.test(String(id || ''))) { res.status(400).json({ ok: false, erro: 'id invalido' }); return false; }
    return true;
  }
  const ehObjeto = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function falha(res, e) {
    console.error('[redes-conteudo]', e.message);
    res.status(e.status || 500).json({ ok: false, erro: e.message });
  }

  // ── Rotas ───────────────────────────────────────────────────────────────────
  app.get('/redes/status', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    try {
      const r = await ghJson(API);
      if (!r.ok) return res.json({ ok: true, repo: REPO, acesso: false, erro: `GitHub HTTP ${r.status} ao acessar o repositório` });
      const colecoes = {};
      for (const col of COLECOES) { invalidar(col); colecoes[col] = (await itensColecao(col)).length; }
      const imagens = (await mapaImagens(true)).size;
      res.json({ ok: true, repo: REPO, acesso: true, colecoes, imagens });
    } catch (e) {
      res.json({ ok: true, repo: REPO, acesso: false, erro: e.message });
    }
  });

  app.get('/redes/colecao/:col', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const col = req.params.col;
    if (!validarColId(res, col, null, false)) return;
    try {
      res.json({ ok: true, docs: await lerColecao(col) });
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/salvar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { col, id, data, sha } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!ehObjeto(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await lerDoc(col, id);
        if (sha && (!atual || atual.sha !== sha)) {
          return res.status(409).json({ ok: false, erro: 'conflito', atual: atual ? { data: atual.data, sha: atual.sha } : null });
        }
        const r = await gravarDoc(col, id, data, atual && atual.sha, 'salvar');
        if (r.ok) return res.json({ ok: true, id, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
        // SHA vencido entre a leitura e o PUT: relê (com sha pedido, vira 409 ao cliente)
      }
      throw erroHttp(409, 'conflito persistente ao gravar');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/atualizar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { col, id, campos } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!ehObjeto(campos)) return res.status(400).json({ ok: false, erro: 'campos deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await lerDoc(col, id);
        if (!atual) return res.status(404).json({ ok: false, erro: 'documento nao encontrado' });
        const base = ehObjeto(atual.data) ? atual.data : {};
        const novo = Object.assign({}, base, campos);
        for (const k of Object.keys(campos)) if (campos[k] === null) delete novo[k];
        const r = await gravarDoc(col, id, novo, atual.sha, 'atualizar');
        if (r.ok) return res.json({ ok: true, id, data: novo, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao atualizar');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/novo', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { col, data } = req.body || {};
    if (!validarColId(res, col, null, false)) return;
    if (!ehObjeto(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const aleat = crypto.randomBytes(4).readUInt32BE(0).toString(36).padStart(4, '0').slice(-4);
        const id = 'g' + Date.now().toString(36) + aleat;
        const r = await gravarDoc(col, id, data, null, 'novo');
        if (r.ok) return res.json({ ok: true, id, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao criar em ${col}`);
      }
      throw erroHttp(409, 'nao foi possivel gerar id livre');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/excluir', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { col, id } = req.body || {};
    if (!validarColId(res, col, id)) return;
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await lerDoc(col, id);
        if (!atual) { invalidar(col); return res.json({ ok: true, existia: false }); }
        const r = await ghJson(`${API}/contents/${caminhoDoc(col, id)}`, {
          method: 'DELETE', headers: ghHeaders(),
          body: JSON.stringify({ message: `conteudo: excluir ${col}/${id} (gestor)`, sha: atual.sha, branch: BRANCH }),
        });
        invalidar(col);
        if (r.ok) return res.json({ ok: true });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao excluir ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao excluir');
    } catch (e) { falha(res, e); }
  });

  app.get('/redes/img/:id', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const id = String(req.params.id || '');
    if (!RE_IMG_ID.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    try {
      let mapa = await mapaImagens(false);
      if (!mapa.has(id) && imgLista && Date.now() - imgLista.em > IMG_RELER_MIN_MS) mapa = await mapaImagens(true);
      const info = mapa.get(id);
      if (!info) return res.status(404).json({ ok: false, erro: 'imagem nao encontrada' });
      let buf = imgBytes.get(info.sha);
      if (!buf) buf = await lerBlob(info.sha);
      guardarImg(info.sha, buf);
      res.setHeader('Content-Type', EXT_TIPO[info.ext]);
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.send(buf);
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/img', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { tipo, base64 } = req.body || {};
    const ext = TIPOS_IMG[String(tipo || '').toLowerCase()];
    if (!ext) return res.status(400).json({ ok: false, erro: 'tipo de imagem invalido' });
    if (typeof base64 !== 'string' || !base64) return res.status(400).json({ ok: false, erro: 'base64 ausente' });
    const buf = Buffer.from(base64, 'base64');
    if (!buf.length) return res.status(400).json({ ok: false, erro: 'imagem vazia' });
    if (buf.length > IMG_MAX_BYTES) return res.status(413).json({ ok: false, erro: 'imagem acima de 15 MB' });
    const id = req.body.id != null && req.body.id !== ''
      ? String(req.body.id)
      : crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
    if (!RE_IMG_ID.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    try {
      const mapa = await mapaImagens(true);
      if (mapa.has(id)) return res.json({ ok: true, id, existia: true });
      const caminho = `${PASTA}/img/${id}.${ext}`;
      const r = await putArquivo(caminho, buf.toString('base64'), null, `conteudo: imagem ${id} (gestor)`);
      if (!r.ok) {
        // 422 = arquivo criado por outro escritor nesse meio-tempo
        if (r.status === 422) { const m2 = await mapaImagens(true); if (m2.has(id)) return res.json({ ok: true, id, existia: true }); }
        throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar imagem ${id}`);
      }
      if (r.sha) { mapa.set(id, { path: caminho, sha: r.sha, ext }); guardarImg(r.sha, buf); }
      res.json({ ok: true, id });
    } catch (e) { falha(res, e); }
  });

  // ── Artes editáveis (editor de artes do Gestor, desde 18/12/2026) ───────────
  // Arquivos imutáveis (endereçados pelo conteúdo): o cache é por id, sem prazo.
  let arteLista = null;          // { em, mapa: Map(nome → sha) } da pasta conteudo/arte
  const arteCache = new Map();   // nome do arquivo → texto (LRU por tamanho)
  let arteCacheTotal = 0;

  // JSON canônico: chaves em ordem, sem espaços (o mesmo do scripts/conteudo.py do repo stories).
  function canonico(v) {
    if (Array.isArray(v)) return '[' + v.map(canonico).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonico(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  const hash32 = (texto) => crypto.createHash('sha256').update(Buffer.from(texto, 'utf8')).digest('hex').slice(0, 32);

  async function mapaArtes(forcar) {
    if (!forcar && arteLista && Date.now() - arteLista.em < IMG_LISTA_TTL_MS) return arteLista.mapa;
    const arqs = await listarPasta('arte');
    const mapa = new Map();
    for (const a of arqs) mapa.set(a.name, a.sha);
    arteLista = { em: Date.now(), mapa };
    return mapa;
  }
  function guardarArte(nome, texto) {
    if (arteCache.has(nome)) { arteCache.delete(nome); arteCache.set(nome, texto); return; }
    arteCache.set(nome, texto);
    arteCacheTotal += texto.length;
    for (const [k, v] of arteCache) {
      if (arteCacheTotal <= ARTE_CACHE_MAX) break;
      arteCache.delete(k); arteCacheTotal -= v.length;
    }
  }
  // Lê conteudo/arte/<nome>; null se não existe. Id desconhecido relê a lista (como as imagens).
  async function lerArquivoArte(nome) {
    if (arteCache.has(nome)) { const t = arteCache.get(nome); guardarArte(nome, t); return t; }
    let mapa = await mapaArtes(false);
    if (!mapa.has(nome) && arteLista && Date.now() - arteLista.em > IMG_RELER_MIN_MS) mapa = await mapaArtes(true);
    const sha = mapa.get(nome);
    if (!sha) return null;
    const texto = (await lerBlob(sha)).toString('utf8');
    guardarArte(nome, texto);
    return texto;
  }
  // Grava conteudo/arte/<nome> se ainda não existe (idempotente; 422 = outro escritor criou antes).
  async function gravarArquivoArte(nome, texto, mensagem) {
    const mapa = await mapaArtes(true);
    if (mapa.has(nome)) return { existia: true };
    const r = await putArquivo(`${PASTA}/arte/${nome}`, Buffer.from(texto, 'utf8').toString('base64'), null, mensagem);
    if (!r.ok) {
      if (r.status === 422) { const m2 = await mapaArtes(true); if (m2.has(nome)) return { existia: true }; }
      throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar arte ${nome}`);
    }
    if (r.sha) mapa.set(nome, r.sha);
    guardarArte(nome, texto);
    return { existia: false };
  }
  const ehNumPos = (n) => Number.isFinite(n) && n > 0 && n <= 10000;
  function validarArte(a) {
    if (!ehObjeto(a)) return 'arte deve ser um objeto';
    if (a.v !== 1) return 'arte.v deve ser 1';
    if (a.formato !== 'story' && a.formato !== 'slide') return 'arte.formato deve ser story ou slide';
    for (const k of ['px', 'base']) if (!ehObjeto(a[k]) || !ehNumPos(a[k].w) || !ehNumPos(a[k].h)) return `arte.${k} invalido`;
    if (typeof a.html !== 'string' || !a.html.trim()) return 'arte.html ausente';
    if (!ehObjeto(a.realce) || !/^[a-z][a-z0-9-]{0,15}$/.test(String(a.realce.tag || ''))) return 'arte.realce invalido';
    if (a.realce.classe != null && typeof a.realce.classe !== 'string') return 'arte.realce.classe invalido';
    if (a.origem != null && typeof a.origem !== 'string') return 'arte.origem invalido';
    return null;
  }
  // Troca toda string igual a `de` por `para` no documento (menos os campos de histórico).
  function trocarImg(v, de, para, raiz) {
    if (typeof v === 'string') return { v: v === de ? para : v, n: v === de ? 1 : 0 };
    if (Array.isArray(v)) {
      let n = 0;
      const out = v.map(x => { const r = trocarImg(x, de, para, false); n += r.n; return r.v; });
      return { v: out, n };
    }
    if (ehObjeto(v)) {
      let n = 0; const out = {};
      for (const k of Object.keys(v)) {
        if (raiz && CAMPOS_FORA_DA_TROCA.includes(k)) { out[k] = v[k]; continue; }
        const r = trocarImg(v[k], de, para, false); n += r.n; out[k] = r.v;
      }
      return { v: out, n };
    }
    return { v, n: 0 };
  }
  function agoraSP() {
    const d = new Date(Date.now() - 3 * 3600 * 1000);
    return d.toISOString().slice(0, 19) + '-03:00';
  }

  app.get('/redes/arte/:id', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const id = String(req.params.id || '');
    if (!RE_ARTE_ID.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    try {
      const texto = await lerArquivoArte(`${id}.json`);
      if (texto == null) return res.status(404).json({ ok: false, erro: 'arte nao encontrada' });
      const arte = JSON.parse(texto);
      const cssId = String(arte.css || '');
      const css = RE_ARTE_ID.test(cssId) ? await lerArquivoArte(`css-${cssId}.css`) : null;
      if (css == null) return res.status(404).json({ ok: false, erro: 'css da arte nao encontrado' });
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.json({ ok: true, id, arte, css });
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/arte', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const corpo = req.body || {};
    const invalida = validarArte(corpo.arte);
    if (invalida) return res.status(400).json({ ok: false, erro: invalida });
    const arte = Object.assign({}, corpo.arte);
    if (Buffer.byteLength(arte.html, 'utf8') > ARTE_MAX_BYTES) return res.status(413).json({ ok: false, erro: 'arte acima de 15 MB' });
    try {
      let cssId;
      if (typeof corpo.css === 'string' && corpo.css) {
        cssId = hash32(corpo.css);
        await gravarArquivoArte(`css-${cssId}.css`, corpo.css, `conteudo: css de arte ${cssId} (gestor)`);
      } else {
        // sem css no corpo: vale o css já gravado que a arte aponta
        cssId = String(arte.css || '');
        if (!RE_ARTE_ID.test(cssId) || (await lerArquivoArte(`css-${cssId}.css`)) == null) {
          return res.status(400).json({ ok: false, erro: 'css ausente' });
        }
      }
      arte.css = cssId;
      const texto = canonico(arte);
      const id = hash32(texto);
      const r = await gravarArquivoArte(`${id}.json`, texto + '\n', `conteudo: arte ${id} (gestor)`);
      res.json({ ok: true, id, cssId, existia: r.existia });
    } catch (e) { falha(res, e); }
  });

  // Troca a imagem `de` por `para` em todo o documento (prints, stories[].img, capa.img,
  // slides[].img...), liga artes[para] = arte e anota em versoes. Serve também para voltar
  // à versão anterior (de = atual, para = antiga). SHA fresco e nova tentativa em conflito.
  app.post('/redes/arte/aplicar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const { col, id, de, para, arte } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!RE_IMG_ID.test(String(de || '')) || !RE_IMG_ID.test(String(para || ''))) return res.status(400).json({ ok: false, erro: 'imagem invalida' });
    if (de === para) return res.status(400).json({ ok: false, erro: 'imagem nova igual a atual' });
    if (!RE_ARTE_ID.test(String(arte || ''))) return res.status(400).json({ ok: false, erro: 'arte invalida' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await lerDoc(col, id);
        if (!atual) return res.status(404).json({ ok: false, erro: 'documento nao encontrado' });
        const base = ehObjeto(atual.data) ? atual.data : {};
        const troca = trocarImg(base, de, para, true);
        if (!troca.n) return res.status(409).json({ ok: false, erro: 'a imagem mudou: ela nao esta mais no documento' });
        const novo = troca.v;
        const artes = ehObjeto(base.artes) ? Object.assign({}, base.artes) : {};
        const arteDe = artes[de] || null;
        artes[para] = arte;
        novo.artes = artes;
        const versoes = Array.isArray(base.versoes) ? base.versoes.slice() : [];
        versoes.push({ em: agoraSP(), de, para, arteDe, artePara: arte });
        novo.versoes = versoes.slice(-VERSOES_MAX);
        const r = await gravarDoc(col, id, novo, atual.sha, 'editar arte');
        if (r.ok) return res.json({ ok: true, id, data: novo, sha: r.sha, trocas: troca.n });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao aplicar a arte');
    } catch (e) { falha(res, e); }
  });

  return { lerColecao, lerDoc, COLECOES, canonico };
}

module.exports = { registrar };
