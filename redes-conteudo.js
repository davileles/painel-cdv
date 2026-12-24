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
//                              col ∈ dias | ideias | feed | anuncios
//                              feed aceita mais de um post por dia: o 1º tem o id AAAA-MM-DD; os
//                              seguintes, AAAA-MM-DD-2, AAAA-MM-DD-3… (até 99). dias: um por dia.
//                              anuncios (desde 22/12/2026): peças só para anúncio, fora do feed; id por slug.
//   conteudo/img/<id>.<ext>    imagens (id = 16 a 64 hex; png|jpg|webp|gif)
//   conteudo/arte/<id>.json    arte editável (editor de artes, desde 18/12/2026): formato, px, base,
//                              css (id), html, realce, origem; id = 32 hex do sha256 do JSON canônico
//   conteudo/arte/css-<id>.css CSS completo (fontes em base64) compartilhado; id = sha256 do texto
//   conteudo/arte/a-<sha32>.<ext> foto/print de arte, guardado uma vez só (desde 18/12/2026): todo
//                              data URI com mais de 4096 caracteres sai do JSON da arte e vira o token
//                              cdvasset:<sha32>.<ext> (sha256 dos bytes); o id da arte é o sha do JSON
//                              já tokenizado. O GET reidrata os tokens (arte antiga sem token: igual).
//                              Mesma extração em stories/scripts/conteudo.py (comando arte).
//   No documento: artes {<imgId>: <arteId>} (imagem editável) e versoes [{em, de, para, arteDe, artePara}]
//   e videoTextos {<n>: {textos: [{html, left, top, de, ate}], em}} (caixas de texto do "Vídeo com texto"
//   do editor, para refazer com o mesmo vídeo; o vídeo em si não sobe), gravado por /redes/doc/atualizar.
//
// Leitura: a listagem vem da git trees API (sem o limite de 1000 itens da
// Contents API) e o conteúdo de cada arquivo por git/blobs/{sha}, com cache em
// memória por sha (blob é imutável). Escrita pela Contents API com SHA fresco.
//
// Perfis (desde 19/12/2026): `perfil` na query (GET) ou no corpo JSON (POST), padrão `cdv`.
//   cdv  → pasta conteudo/       calendário do @davileles (Gestor CDV). Exige X-CDV-Op.
//   tica → pasta conteudo-tica/  feed do @ticapromos (painel Tica Promos). Aceita X-CDV-Op
//          OU X-TSP-Token da operação principal ('tsp'); sem sessão 401, outro operador 403.
//   Outro valor → 400. Mesma estrutura de pastas e caches separados por perfil.
// Tela: GET /redes/ui.js (pública, só código) serve conteudo-ui.js, a mesma tela nos dois
// painéis (window.Conteudo10x.abrir). Mudou lá, muda nos dois.

const crypto = require('crypto');
const path = require('path');

const ARQUIVO_UI = path.join(__dirname, 'conteudo-ui.js');

const COLECOES = ['anuncios', 'dias', 'feed', 'ideias'];
const RE_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const RE_IMG_ID = /^[a-f0-9]{16,64}$/;
const TIPOS_IMG = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const EXT_TIPO = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const PASTAS = { cdv: 'conteudo', tica: 'conteudo-tica' };   // perfil → pasta no repo
const BRANCH = 'main';
const LISTA_TTL_MS = 20 * 1000;
const IMG_LISTA_TTL_MS = 5 * 60 * 1000;
const IMG_RELER_MIN_MS = 15 * 1000;     // id desconhecido: relê a lista de imagens se ela tem mais que isto
const IMG_CACHE_MAX = 60 * 1024 * 1024; // ~60 MB de bytes de imagem em memória (LRU)
const IMG_MAX_BYTES = 15 * 1024 * 1024;
const RE_ARTE_ID = /^[a-f0-9]{32}$/;
const ARTE_CACHE_MAX = 40 * 1024 * 1024; // artes e css lidos (imutáveis), LRU por tamanho
const ARTE_MAX_BYTES = 15 * 1024 * 1024;
const ASSET_CACHE_MAX = 60 * 1024 * 1024; // assets das artes (base64) em memória, LRU por tamanho
const ASSET_MIN_CHARS = 4096;             // data URI acima disto vira asset
// Mapa mime ↔ extensão de ida e volta (só estes saem do JSON; outro mime fica embutido).
const ASSET_MIME_EXT = {
  'font/otf': 'otf', 'font/ttf': 'ttf', 'font/woff': 'woff', 'font/woff2': 'woff2',
  'image/avif': 'avif', 'image/gif': 'gif', 'image/jpeg': 'jpg', 'image/png': 'png',
  'image/svg+xml': 'svg', 'image/webp': 'webp',
};
const ASSET_EXT_MIME = Object.fromEntries(Object.entries(ASSET_MIME_EXT).map(([m, e]) => [e, m]));
const RE_DATA_URI = /data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+\/]+={0,2})/g;
const RE_ASSET_TOKEN = /cdvasset:([a-f0-9]{32})\.([a-z0-9]{2,5})/g;

// Troca, em todas as strings do JSON da arte, cada data URI grande pelo token cdvasset:<sha32>.<ext>.
// Só extrai quando a volta é exata (mime conhecido e base64 canônico), para o GET devolver o mesmo
// texto. Devolve { arte, assets: Map(nome do arquivo → Buffer) }.
function extrairAssets(arte) {
  const assets = new Map();
  const trocar = (s) => s.replace(RE_DATA_URI, (uri, mime, b64) => {
    const ext = ASSET_MIME_EXT[mime];
    if (uri.length <= ASSET_MIN_CHARS || !ext) return uri;
    const buf = Buffer.from(b64, 'base64');
    if (!buf.length || buf.toString('base64') !== b64) return uri;
    const sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);
    assets.set(`a-${sha}.${ext}`, buf);
    return `cdvasset:${sha}.${ext}`;
  });
  const andar = (v) => {
    if (typeof v === 'string') return v.indexOf('data:') >= 0 ? trocar(v) : v;
    if (Array.isArray(v)) return v.map(andar);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = andar(v[k]); return o; }
    return v;
  };
  return { arte: andar(arte), assets };
}

// Nomes de arquivo (a-<sha>.<ext>) dos tokens que aparecem no JSON da arte.
function tokensAssets(arte) {
  const nomes = new Set();
  const andar = (v) => {
    if (typeof v === 'string') { if (v.indexOf('cdvasset:') >= 0) for (const m of v.matchAll(RE_ASSET_TOKEN)) if (ASSET_EXT_MIME[m[2]]) nomes.add(`a-${m[1]}.${m[2]}`); }
    else if (Array.isArray(v)) v.forEach(andar);
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) andar(v[k]);
  };
  andar(arte);
  return [...nomes];
}

// Volta os tokens para data URIs. b64 = Map(nome do arquivo → base64 dos bytes).
function reidratarAssets(arte, b64) {
  const trocar = (s) => s.replace(RE_ASSET_TOKEN, (tok, sha, ext) => {
    const mime = ASSET_EXT_MIME[ext], dados = b64.get(`a-${sha}.${ext}`);
    return mime && dados != null ? `data:${mime};base64,${dados}` : tok;
  });
  const andar = (v) => {
    if (typeof v === 'string') return v.indexOf('cdvasset:') >= 0 ? trocar(v) : v;
    if (Array.isArray(v)) return v.map(andar);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = andar(v[k]); return o; }
    return v;
  };
  return andar(arte);
}
const VERSOES_MAX = 50;
// Campos do documento que guardam histórico ou controle: a troca de imagem não mexe neles.
const CAMPOS_FORA_DA_TROCA = ['artes', 'versoes', 'imgAnterior', 'printsCrus'];
const PARALELO = 8;
const TENTATIVAS = 5;

function registrar(app, { fetch, ghHeaders, opAutorizado, tenantDaReq }) {
  const REPO = process.env.CONTEUDO_REPO || 'davileles/dados';
  const API = `https://api.github.com/repos/${REPO}`;

  function erroHttp(status, msg) { const e = new Error(msg); e.status = status; return e; }

  async function ghJson(url, opcoes = {}) {
    const r = await fetch(url, Object.assign({ headers: ghHeaders(true) }, opcoes));
    let corpo = null;
    try { corpo = await r.json(); } catch (_) { corpo = null; }
    return { status: r.status, ok: r.ok, corpo };
  }

  // Executa fn em cada item com no máximo n em paralelo.
  async function emLotes(itens, n, fn) {
    let i = 0;
    const trab = Array.from({ length: Math.min(n, itens.length) }, async () => {
      while (i < itens.length) { const it = itens[i++]; await fn(it); }
    });
    await Promise.all(trab);
  }

  const conflitoSha = (s) => s === 409 || s === 422;

  // JSON canônico: chaves em ordem, sem espaços (o mesmo do scripts/conteudo.py do repo stories).
  function canonico(v) {
    if (Array.isArray(v)) return '[' + v.map(canonico).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonico(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  const hash32 = (texto) => crypto.createHash('sha256').update(Buffer.from(texto, 'utf8')).digest('hex').slice(0, 32);

  // ── Uma "loja" por perfil (caches e caminhos próprios) ──────────────────────
  // perfil cdv  → pasta conteudo/      (calendário do @davileles, Gestor CDV)
  // perfil tica → pasta conteudo-tica/ (feed do @ticapromos, painel Tica Promos)
  function criarLoja(PERFIL) {
    const PASTA = PASTAS[PERFIL];
    const ORIGEM = PERFIL === 'tica' ? 'tica' : 'gestor';
    // ── Caches ──────────────────────────────────────────────────────────────────
    const blobDocs = new Map();   // sha → data (JSON já interpretado)
    const listas = new Map();     // col → { em, itens: [{id, sha}] }
    let imgLista = null;          // { em, mapa: Map(id → {path, sha, ext}) }
    const imgBytes = new Map();   // sha → Buffer (ordem de uso = LRU)
    let imgBytesTotal = 0;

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
        `conteudo: ${acao} ${col}/${id} (${ORIGEM})`);
      invalidar(col);
      if (r.ok && r.sha) blobDocs.set(r.sha, JSON.parse(texto));
      return r;
    }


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

    let arteLista = null;          // { em, mapa: Map(nome → sha) } da pasta conteudo/arte
    const arteCache = new Map();   // nome do arquivo → texto (LRU por tamanho)
    let arteCacheTotal = 0;
    const assetCache = new Map();  // nome do asset (a-<sha>.<ext>) → base64 dos bytes (LRU por tamanho)
    let assetCacheTotal = 0;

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
    function guardarAsset(nome, b64) {
      if (assetCache.has(nome)) { assetCache.delete(nome); assetCache.set(nome, b64); return; }
      if (b64.length > ASSET_CACHE_MAX) return;
      assetCache.set(nome, b64);
      assetCacheTotal += b64.length;
      for (const [k, v] of assetCache) {
        if (assetCacheTotal <= ASSET_CACHE_MAX) break;
        assetCache.delete(k); assetCacheTotal -= v.length;
      }
    }
    // Lê o asset conteudo/arte/<nome> e devolve o base64 dos bytes; null se não existe.
    async function lerAssetArte(nome) {
      if (assetCache.has(nome)) { const b = assetCache.get(nome); guardarAsset(nome, b); return b; }
      let mapa = await mapaArtes(false);
      if (!mapa.has(nome) && arteLista && Date.now() - arteLista.em > IMG_RELER_MIN_MS) mapa = await mapaArtes(true);
      const sha = mapa.get(nome);
      if (!sha) return null;
      const b64 = (await lerBlob(sha)).toString('base64');
      guardarAsset(nome, b64);
      return b64;
    }
    // Grava conteudo/arte/<nome> se ainda não existe (idempotente; 422 = outro escritor criou antes).
    // conteudo: texto (arte, css) ou Buffer (asset).
    async function gravarArquivoArte(nome, conteudo, mensagem) {
      const mapa = await mapaArtes(true);
      if (mapa.has(nome)) return { existia: true };
      const buf = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, 'utf8');
      const r = await putArquivo(`${PASTA}/arte/${nome}`, buf.toString('base64'), null, mensagem);
      if (!r.ok) {
        if (r.status === 422) { const m2 = await mapaArtes(true); if (m2.has(nome)) return { existia: true }; }
        throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar arte ${nome}`);
      }
      if (r.sha) mapa.set(nome, r.sha);
      if (Buffer.isBuffer(conteudo)) guardarAsset(nome, buf.toString('base64'));
      else guardarArte(nome, conteudo);
      return { existia: false };
    }
    return {
      PERFIL, PASTA, ORIGEM, imgBytes,
      get imgLista() { return imgLista; },
      itensColecao, lerColecao, invalidar, lerDoc, gravarDoc, mapaImagens, guardarImg, lerBlob, putArquivo, caminhoDoc, lerArquivoArte, lerAssetArte, gravarArquivoArte, mapaArtes, listarPasta,
    };
  }
  const lojas = {};
  for (const p of Object.keys(PASTAS)) lojas[p] = criarLoja(p);

  // perfil vem na query (GET) ou no corpo JSON (POST); padrão cdv.
  // cdv: só X-CDV-Op. tica: X-CDV-Op OU X-TSP-Token da operação principal ('tsp').
  async function lojaDaReq(req, res) {
    const doCorpo = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body.perfil : undefined;
    const bruto = (req.query && req.query.perfil != null && req.query.perfil !== '') ? req.query.perfil : doCorpo;
    const perfil = bruto == null || bruto === '' ? 'cdv' : String(bruto);
    if (!Object.prototype.hasOwnProperty.call(PASTAS, perfil)) {
      res.status(400).json({ ok: false, erro: 'perfil invalido (use cdv ou tica)' });
      return null;
    }
    if (perfil === 'cdv' || req.headers['x-cdv-op']) return opAutorizado(req, res) ? lojas[perfil] : null;
    // Sem X-TSP-Token o tenantDaReq devolve 'tsp' (operação padrão): o header é conferido antes.
    let tid = null;
    try { tid = req.headers['x-tsp-token'] && tenantDaReq ? await tenantDaReq(req) : null; }
    catch (e) {
      console.error('[redes-conteudo] autenticação:', e.message);
      res.status(503).json({ ok: false, erro: 'Não consegui conferir a sessão agora. Tente de novo em instantes.' });
      return null;
    }
    if (!tid) {
      res.status(401).json({ ok: false, erro: 'sessao invalida — faca login novamente', motivo: 'sessao' });
      return null;
    }
    if (tid !== 'tsp') {
      res.status(403).json({ ok: false, erro: 'O Conteúdo 10x é só da operação principal.', motivo: 'operador' });
      return null;
    }
    return lojas[perfil];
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
  // Código da tela (público, sem nenhum dado), no padrão do /anuncios/ui.js.
  app.get('/redes/ui.js', (req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    res.sendFile(ARQUIVO_UI);
  });

  app.get('/redes/status', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    try {
      const r = await ghJson(API);
      if (!r.ok) return res.json({ ok: true, repo: REPO, acesso: false, erro: `GitHub HTTP ${r.status} ao acessar o repositório` });
      const colecoes = {};
      for (const col of COLECOES) { L.invalidar(col); colecoes[col] = (await L.itensColecao(col)).length; }
      const imagens = (await L.mapaImagens(true)).size;
      res.json({ ok: true, repo: REPO, perfil: L.PERFIL, pasta: L.PASTA, acesso: true, colecoes, imagens });
    } catch (e) {
      res.json({ ok: true, repo: REPO, acesso: false, erro: e.message });
    }
  });

  app.get('/redes/colecao/:col', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const col = req.params.col;
    if (!validarColId(res, col, null, false)) return;
    try {
      res.json({ ok: true, docs: await L.lerColecao(col) });
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/salvar', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const { col, id, data, sha } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!ehObjeto(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await L.lerDoc(col, id);
        if (sha && (!atual || atual.sha !== sha)) {
          return res.status(409).json({ ok: false, erro: 'conflito', atual: atual ? { data: atual.data, sha: atual.sha } : null });
        }
        const r = await L.gravarDoc(col, id, data, atual && atual.sha, 'salvar');
        if (r.ok) return res.json({ ok: true, id, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
        // SHA vencido entre a leitura e o PUT: relê (com sha pedido, vira 409 ao cliente)
      }
      throw erroHttp(409, 'conflito persistente ao gravar');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/atualizar', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const { col, id, campos } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!ehObjeto(campos)) return res.status(400).json({ ok: false, erro: 'campos deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await L.lerDoc(col, id);
        if (!atual) return res.status(404).json({ ok: false, erro: 'documento nao encontrado' });
        const base = ehObjeto(atual.data) ? atual.data : {};
        const novo = Object.assign({}, base, campos);
        for (const k of Object.keys(campos)) if (campos[k] === null) delete novo[k];
        const r = await L.gravarDoc(col, id, novo, atual.sha, 'atualizar');
        if (r.ok) return res.json({ ok: true, id, data: novo, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao atualizar');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/novo', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const { col, data } = req.body || {};
    if (!validarColId(res, col, null, false)) return;
    if (!ehObjeto(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um objeto' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const aleat = crypto.randomBytes(4).readUInt32BE(0).toString(36).padStart(4, '0').slice(-4);
        const id = 'g' + Date.now().toString(36) + aleat;
        const r = await L.gravarDoc(col, id, data, null, 'novo');
        if (r.ok) return res.json({ ok: true, id, sha: r.sha });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao criar em ${col}`);
      }
      throw erroHttp(409, 'nao foi possivel gerar id livre');
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/doc/excluir', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const { col, id } = req.body || {};
    if (!validarColId(res, col, id)) return;
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await L.lerDoc(col, id);
        if (!atual) { L.invalidar(col); return res.json({ ok: true, existia: false }); }
        const r = await ghJson(`${API}/contents/${L.caminhoDoc(col, id)}`, {
          method: 'DELETE', headers: ghHeaders(),
          body: JSON.stringify({ message: `conteudo: excluir ${col}/${id} (${L.ORIGEM})`, sha: atual.sha, branch: BRANCH }),
        });
        L.invalidar(col);
        if (r.ok) return res.json({ ok: true });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao excluir ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao excluir');
    } catch (e) { falha(res, e); }
  });

  app.get('/redes/img/:id', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const id = String(req.params.id || '');
    if (!RE_IMG_ID.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    try {
      let mapa = await L.mapaImagens(false);
      if (!mapa.has(id) && L.imgLista && Date.now() - L.imgLista.em > IMG_RELER_MIN_MS) mapa = await L.mapaImagens(true);
      const info = mapa.get(id);
      if (!info) return res.status(404).json({ ok: false, erro: 'imagem nao encontrada' });
      let buf = L.imgBytes.get(info.sha);
      if (!buf) buf = await L.lerBlob(info.sha);
      L.guardarImg(info.sha, buf);
      res.setHeader('Content-Type', EXT_TIPO[info.ext]);
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.send(buf);
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/img', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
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
      const mapa = await L.mapaImagens(true);
      if (mapa.has(id)) return res.json({ ok: true, id, existia: true });
      const caminho = `${L.PASTA}/img/${id}.${ext}`;
      const r = await L.putArquivo(caminho, buf.toString('base64'), null, `conteudo: imagem ${id} (${L.ORIGEM})`);
      if (!r.ok) {
        // 422 = arquivo criado por outro escritor nesse meio-tempo
        if (r.status === 422) { const m2 = await L.mapaImagens(true); if (m2.has(id)) return res.json({ ok: true, id, existia: true }); }
        throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar imagem ${id}`);
      }
      if (r.sha) { mapa.set(id, { path: caminho, sha: r.sha, ext }); L.guardarImg(r.sha, buf); }
      res.json({ ok: true, id });
    } catch (e) { falha(res, e); }
  });

  // ── Artes editáveis (editor de artes do Gestor, desde 18/12/2026) ───────────
  // Arquivos imutáveis (endereçados pelo conteúdo): o cache é por id, sem prazo.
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
    const L = await lojaDaReq(req, res); if (!L) return;
    const id = String(req.params.id || '');
    if (!RE_ARTE_ID.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    try {
      const texto = await L.lerArquivoArte(`${id}.json`);
      if (texto == null) return res.status(404).json({ ok: false, erro: 'arte nao encontrada' });
      let arte = JSON.parse(texto);
      const cssId = String(arte.css || '');
      const css = RE_ARTE_ID.test(cssId) ? await L.lerArquivoArte(`css-${cssId}.css`) : null;
      if (css == null) return res.status(404).json({ ok: false, erro: 'css da arte nao encontrado' });
      // fotos guardadas à parte (cdvasset:<sha>.<ext>) voltam para data URI; arte antiga não tem token
      const nomes = tokensAssets(arte);
      if (nomes.length) {
        const b64 = new Map();
        for (const nome of nomes) {
          const dados = await L.lerAssetArte(nome);
          if (dados == null) return res.status(404).json({ ok: false, erro: `imagem da arte nao encontrada (${nome})` });
          b64.set(nome, dados);
        }
        arte = reidratarAssets(arte, b64);
      }
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.json({ ok: true, id, arte, css });
    } catch (e) { falha(res, e); }
  });

  app.post('/redes/arte', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const corpo = req.body || {};
    const invalida = validarArte(corpo.arte);
    if (invalida) return res.status(400).json({ ok: false, erro: invalida });
    const arte = Object.assign({}, corpo.arte);
    if (Buffer.byteLength(arte.html, 'utf8') > ARTE_MAX_BYTES) return res.status(413).json({ ok: false, erro: 'arte acima de 15 MB' });
    try {
      let cssId;
      if (typeof corpo.css === 'string' && corpo.css) {
        cssId = hash32(corpo.css);
        await L.gravarArquivoArte(`css-${cssId}.css`, corpo.css, `conteudo: css de arte ${cssId} (${L.ORIGEM})`);
      } else {
        // sem css no corpo: vale o css já gravado que a arte aponta
        cssId = String(arte.css || '');
        if (!RE_ARTE_ID.test(cssId) || (await L.lerArquivoArte(`css-${cssId}.css`)) == null) {
          return res.status(400).json({ ok: false, erro: 'css ausente' });
        }
      }
      arte.css = cssId;
      // fotos e prints em data URI saem do JSON (um arquivo por foto, gravado uma vez só);
      // os assets sobem antes da arte, para a arte nunca apontar para asset que falta
      const ext = extrairAssets(arte);
      for (const [nome, buf] of ext.assets) {
        await L.gravarArquivoArte(nome, buf, `conteudo: imagem de arte ${nome} (${L.ORIGEM})`);
      }
      const texto = canonico(ext.arte);
      const id = hash32(texto);
      const r = await L.gravarArquivoArte(`${id}.json`, texto + '\n', `conteudo: arte ${id} (${L.ORIGEM})`);
      res.json({ ok: true, id, cssId, existia: r.existia, assets: ext.assets.size });
    } catch (e) { falha(res, e); }
  });

  // Troca a imagem `de` por `para` em todo o documento (prints, stories[].img, capa.img,
  // slides[].img...), liga artes[para] = arte e anota em versoes. Serve também para voltar
  // à versão anterior (de = atual, para = antiga). SHA fresco e nova tentativa em conflito.
  // arteDe (opcional): arte da imagem `de` quando ela ainda não tinha uma (o editor monta a arte de
  // uma foto ou print na hora); liga artes[de] = arteDe e vale como versão anterior.
  app.post('/redes/arte/aplicar', async (req, res) => {
    const L = await lojaDaReq(req, res); if (!L) return;
    const { col, id, de, para, arte, arteDe: arteDeCorpo } = req.body || {};
    if (!validarColId(res, col, id)) return;
    if (!RE_IMG_ID.test(String(de || '')) || !RE_IMG_ID.test(String(para || ''))) return res.status(400).json({ ok: false, erro: 'imagem invalida' });
    if (de === para) return res.status(400).json({ ok: false, erro: 'imagem nova igual a atual' });
    if (!RE_ARTE_ID.test(String(arte || ''))) return res.status(400).json({ ok: false, erro: 'arte invalida' });
    if (arteDeCorpo != null && !RE_ARTE_ID.test(String(arteDeCorpo))) return res.status(400).json({ ok: false, erro: 'arteDe invalida' });
    try {
      for (let t = 0; t < TENTATIVAS; t++) {
        const atual = await L.lerDoc(col, id);
        if (!atual) return res.status(404).json({ ok: false, erro: 'documento nao encontrado' });
        const base = ehObjeto(atual.data) ? atual.data : {};
        const troca = trocarImg(base, de, para, true);
        if (!troca.n) return res.status(409).json({ ok: false, erro: 'a imagem mudou: ela nao esta mais no documento' });
        const novo = troca.v;
        const artes = ehObjeto(base.artes) ? Object.assign({}, base.artes) : {};
        let arteDe = artes[de] || null;
        if (!arteDe && arteDeCorpo) { arteDe = String(arteDeCorpo); artes[de] = arteDe; }
        artes[para] = arte;
        novo.artes = artes;
        const versoes = Array.isArray(base.versoes) ? base.versoes.slice() : [];
        versoes.push({ em: agoraSP(), de, para, arteDe, artePara: arte });
        novo.versoes = versoes.slice(-VERSOES_MAX);
        const r = await L.gravarDoc(col, id, novo, atual.sha, 'editar arte');
        if (r.ok) return res.json({ ok: true, id, data: novo, sha: r.sha, trocas: troca.n });
        if (!conflitoSha(r.status)) throw erroHttp(502, `GitHub HTTP ${r.status} ao gravar ${col}/${id}`);
      }
      throw erroHttp(409, 'conflito persistente ao aplicar a arte');
    } catch (e) { falha(res, e); }
  });

  // Aba Direct do Conteúdo 10x: rotas /redes/direct/* (ponte para o serviço direct-bot).
  require('./direct-bot').registrar(app, { fetch, opAutorizado, tenantDaReq });
  // Palavras dos posts aprovados (campo `direct` do feed) gravadas no bot a cada 5 minutos.
  require('./direct-palavras').registrar(app, { fetch, lojas, opAutorizado });
  // Posts agendados com `publicar.via = "bot"`: ordem de publicação ao bot, também a cada 5 minutos.
  require('./direct-publicar').registrar(app, { fetch, lojas, opAutorizado });

  return { lerColecao: lojas.cdv.lerColecao, lerDoc: lojas.cdv.lerDoc, lojas, COLECOES, canonico };
}

module.exports = { registrar, extrairAssets, reidratarAssets, tokensAssets };
