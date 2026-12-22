'use strict';
// ══════════════════════════════════════════════════════════════════════════
//  Anexos das reservas do concierge → pasta de documentos do roteiro
//  (desde 23/11/2026, decisão do Davi)
//
//  Os vouchers, bilhetes e apólices anexados às reservas do concierge ficam em
//  davileles/dados/concierge/arquivos/<RES-id>_<n>.json (privado). A pasta de
//  documentos da página do roteiro lê davileles/dados/roteiros/<_slug>/docs-meta.json
//  e os arquivos de roteiros/<_slug>/docs/ (mesmo repo privado). Este módulo copia os anexos das
//  reservas ligadas à viagem (atividades[].reservaId) para a pasta do roteiro
//  (viagens[].slugRoteiro), cada um no cartão do tipo dele:
//    hotel → Hospedagem · voo → Cartão de embarque/Passagens · trem, transfer,
//    ônibus, ferry → Transporte · locação → Locação/Transporte · passeio →
//    Ingressos · seguro → Seguro · pacote (aéreo + hospedagem) → Pacote. Sem cartão do tipo, cria um cartão extra
//    (_extraCards), como o "+ Adicionar documento" da página.
//  Desde 21/12/2026 os arquivos ficam no repo PRIVADO de dados e saem pelo proxy
//  (GET /roteiros/doc, sem login: quem tem o endereço da página abre). O repo
//  davileles/roteiros é público: dele só se LÊ a página, nunca se grava anexo.
//
//  Nunca copia duas vezes: cada anexo copiado entra em docs-meta._importados
//  (<RES-id>_<n>:<sha>). Arquivo removido na página não volta; cartão removido
//  na página (_deletedCards) não recebe mais anexos. Anexo trocado na reserva
//  (sha novo) é copiado de novo. Reserva com anexosNoRoteiro:false (chave
//  desmarcada na Nova Reserva) não manda arquivo para o roteiro.
//
//  Quando roda: a cada 30 min para todas as viagens com roteiro (só lê página e
//  docs-meta se o conjunto de anexos mudou desde a última rodada), logo depois
//  de /roteiros/publicar com viagemId e pelo botão do Gerar Roteiro do concierge
//  (POST /concierge/roteiro/anexos {viagemId?}, sessão do concierge). Desde
//  04/12/2026 também na hora em que uma reserva é salva (roteiro-reservas.js).
// ══════════════════════════════════════════════════════════════════════════

const roteiroReservas = require('./roteiro-reservas');

const ROTEIROS_REPO = 'davileles/roteiros'; // público: só leitura da página
const DOCS_PASTA = 'roteiros/';             // dentro do repo privado de dados
const GH = 'https://api.github.com';
const INTERVALO_MIN = 30;
const MAX_MB = 25;

const CATEGORIAS = {
  hotel:      { re: /hosped|hotel|voucher/, titulo: 'Hospedagem', icon: '🏨' },
  voo:        { re: /embarque|passage|voo|aere/, titulo: 'Passagens aéreas', icon: '✈️' },
  transporte: { re: /transporte|trem|transfer|onibus|ferry|bilhete/, titulo: 'Transporte', icon: '🚆' },
  locacao:    { re: /locac|aluguel|carro|veicul/, titulo: 'Locação de carro', icon: '🚗', depois: 'transporte' },
  passeio:    { re: /ingresso|passeio|atrac|ticket/, titulo: 'Ingressos', icon: '🎟️' },
  seguro:     { re: /seguro/, titulo: 'Seguro Viagem', icon: '🛡️' },
  // Pacote (aéreo + hospedagem do concierge): o voucher costuma trazer os dois, então tem cartão próprio
  pacote:     { re: /pacote/, titulo: 'Pacote (aéreo + hospedagem)', icon: '📦' },
  outro:      { re: /^reservas?$/, titulo: 'Reservas', icon: '📎' },
};

function categoriaDaReserva(r) {
  const t = String((r && r.tipo) || '').toLowerCase();
  if (t === 'hotel') return 'hotel';
  if (t === 'voo') return 'voo';
  if (['transfer', 'trem', 'onibus', 'ferry'].includes(t)) return 'transporte';
  if (t === 'carro' || t === 'locacao') return 'locacao';
  if (t === 'passeio') return 'passeio';
  if (t === 'seguro') return 'seguro';
  if (t === 'pacote') return 'pacote';
  return 'outro';
}

function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

// Recorta o literal de ROTEIRO_DATA da página e faz JSON.parse (nunca executa a página).
function extrairRoteiroData(html) {
  const m = /ROTEIRO_DATA\s*=\s*\{/.exec(String(html || ''));
  if (!m) return null;
  const ini = m.index + m[0].length - 1;
  let prof = 0, emStr = false, esc = false;
  for (let i = ini; i < html.length; i++) {
    const c = html[i];
    if (emStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') emStr = false;
      continue;
    }
    if (c === '"') emStr = true;
    else if (c === '{') prof++;
    else if (c === '}') {
      prof--;
      if (prof === 0) {
        try { return JSON.parse(html.slice(ini, i + 1)); } catch (e) { return null; }
      }
    }
  }
  return null;
}

// O cartão "Cartão de Embarque · Praga → Estocolmo" é do trecho da reserva? Confere origem e
// destino (ida ou volta) pelo código, pela cidade em português ou pelo nome da base de aeroportos.
const PALAVRA_GENERICA = new Set(['sao', 'san', 'santa', 'santo', 'new', 'nova', 'novo', 'belo', 'porto', 'cidade', 'los', 'las', 'el', 'la', 'rio']);
function tituloCita(titulo, iata) {
  const t = ' ' + normalizar(titulo).replace(/[^a-z0-9]+/g, ' ') + ' ';
  return roteiroReservas.nomesAeroporto(iata).some(n => {
    const nome = n.replace(/[^a-z0-9]+/g, ' ').trim();
    if (!nome) return false;
    if (t.includes(' ' + nome + ' ')) return true;
    const p = nome.split(' ');
    // "Rio de Janeiro" escrito só como "Rio": vale a primeira palavra, se não for genérica demais
    return p.length > 1 && p[0].length >= 3 && (!PALAVRA_GENERICA.has(p[0]) || p[0] === 'rio') && t.includes(' ' + p[0] + ' ');
  });
}
function cartaoDoTrecho(titulo, r) {
  if (!r) return false;
  const trechos = [[r.origem, r.destino]];
  if (r.dataVolta) trechos.push([r.origemVolta || r.destino, r.destinoVolta || r.origem]);
  return trechos.some(([o, d]) => o && d && tituloCita(titulo, o) && tituloCita(titulo, d));
}
const TEM_TRECHO = /→|->|➝|➜|⇄|↔/;

function extensaoDe(nome, mediaType) {
  const m = /\.([a-z0-9]{2,5})$/i.exec(String(nome || ''));
  if (m) return m[1].toLowerCase();
  const mt = String(mediaType || '').toLowerCase();
  if (mt.includes('pdf')) return 'pdf';
  if (mt.includes('png')) return 'png';
  if (mt.includes('jpeg') || mt.includes('jpg')) return 'jpg';
  if (mt.includes('webp')) return 'webp';
  if (mt.includes('heic')) return 'heic';
  if (mt.includes('html')) return 'html';
  return 'pdf';
}

function nomeDescritivo(r) {
  const partes = {
    hotel: r.hotelNome, voo: [r.cia, r.origem && r.destino ? r.origem + '-' + r.destino : ''].filter(Boolean).join(' '),
    transfer: r.origem, trem: [r.origem, r.destino].filter(Boolean).join(' - '), onibus: [r.origem, r.destino].filter(Boolean).join(' - '),
    ferry: [r.origem, r.destino].filter(Boolean).join(' - '), carro: r.locadora, locacao: r.locadora,
    passeio: r.passeioNome, seguro: r.seguradora,
    pacote: ['Pacote', r.pacoteOperadora, r.origem && r.destino ? r.origem + '-' + r.destino : ''].filter(Boolean).join(' '),
  }[String(r.tipo || '').toLowerCase()];
  return String(partes || r.tipo || 'Reserva').trim() || 'Reserva';
}

function registrar(app, { fetch, GITHUB_TOKEN, getConciergeFile, CONCIERGE_DADOS_REPO, CONCIERGE_PASTA }) {
  const H = () => ({
    'Authorization': `token ${GITHUB_TOKEN}`,
    'User-Agent': 'cdv-proxy',
    'Accept': 'application/vnd.github+json',
  });

  async function lerRaw(repo, caminho) {
    const r = await fetch(`${GH}/repos/${repo}/contents/${encodeURI(caminho)}`, {
      headers: { ...H(), 'Accept': 'application/vnd.github.raw', 'Cache-Control': 'no-cache' },
    });
    if (r.status === 404) return null;
    if (!r.ok) { const e = new Error(`GitHub GET ${repo}/${caminho} falhou (${r.status})`); e.status = r.status; throw e; }
    return r.text();
  }

  async function lerMeta(slug) {
    const r = await fetch(`${GH}/repos/${CONCIERGE_DADOS_REPO}/contents/${DOCS_PASTA}${encodeURI(slug)}/docs-meta.json`, { headers: { ...H(), 'Cache-Control': 'no-cache' } });
    if (r.status === 404) return { meta: {}, sha: null };
    if (!r.ok) throw new Error(`docs-meta de ${slug} (${r.status})`);
    const d = await r.json();
    let meta = {};
    try { meta = JSON.parse(Buffer.from(String(d.content || '').replace(/\n/g, ''), 'base64').toString('utf-8')) || {}; } catch (e) { meta = {}; }
    return { meta, sha: d.sha };
  }

  // Grava em davileles/dados/roteiros/<caminho>.
  async function putDocs(caminho, conteudoB64, mensagem, sha) {
    const r = await fetch(`${GH}/repos/${CONCIERGE_DADOS_REPO}/contents/${DOCS_PASTA}${encodeURI(caminho)}`, {
      method: 'PUT',
      headers: { ...H(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: mensagem, content: conteudoB64, ...(sha ? { sha } : {}) }),
    });
    if (!r.ok) { const e = new Error(`GitHub PUT ${caminho} falhou (${r.status}) ${(await r.text()).slice(0, 160)}`); e.status = r.status; throw e; }
    return r.json();
  }

  // Arquivo novo (nome único, sem SHA). O repo de dados recebe commits o tempo todo:
  // em 409 tenta de novo, até 5 vezes ao todo.
  async function gravarArquivo(caminho, conteudoB64, mensagem) {
    for (let t = 0; ; t++) {
      try { return await putDocs(caminho, conteudoB64, mensagem); }
      catch (e) {
        if (e.status !== 409 || t >= 4) throw e;
        await new Promise(r => setTimeout(r, 400 * (t + 1) + Math.floor(Math.random() * 300)));
      }
    }
  }

  // Anexos de todas as reservas: { 'RES-x': [{idx, path, sha}] }
  async function listarAnexos() {
    // Árvore do git (a Contents API corta a listagem de pasta em 1.000 itens).
    const pasta = `${CONCIERGE_PASTA}arquivos`;
    const r = await fetch(`${GH}/repos/${CONCIERGE_DADOS_REPO}/git/trees/HEAD:${encodeURI(pasta)}`, { headers: H() });
    if (r.status === 404) return {};
    if (!r.ok) throw new Error(`lista de anexos (${r.status})`);
    const d = await r.json();
    const porReserva = {};
    for (const f of Array.isArray(d.tree) ? d.tree : []) {
      if (f.type !== 'blob') continue;
      const m = /^(.+)_(\d+)\.json$/.exec(f.path || '');
      if (!m) continue;
      (porReserva[m[1]] = porReserva[m[1]] || []).push({ idx: parseInt(m[2], 10), path: `${pasta}/${f.path}`, sha: f.sha || '', tamanho: f.size || 0 });
    }
    for (const k of Object.keys(porReserva)) porReserva[k].sort((a, b) => a.idx - b.idx);
    return porReserva;
  }

  function escolherCard(cat, cards, deletados, reserva) {
    const ordem = [cat];
    if (CATEGORIAS[cat] && CATEGORIAS[cat].depois) ordem.push(CATEGORIAS[cat].depois);
    for (const c of ordem) {
      const re = CATEGORIAS[c].re;
      let candidatos = cards.filter(d => re.test(normalizar(d.titulo)));
      if (c === 'voo' && candidatos.length > 1) {
        // Roteiro com um cartão por trecho (desde 04/12/2026): o anexo vai para o cartão do trecho
        // da reserva; sem ele, para um cartão geral de passagens — nunca para o trecho de outro voo
        // (antes caía sempre no primeiro cartão de embarque da página).
        const doTrecho = candidatos.filter(d => cartaoDoTrecho(d.titulo, reserva));
        candidatos = doTrecho.length ? doTrecho : candidatos.filter(d => !TEM_TRECHO.test(String(d.titulo || '')));
      }
      const achado = candidatos[0];
      if (achado) return deletados.has(achado.docId) ? { removido: true } : { card: achado };
    }
    return null;
  }

  const ultimaAssinatura = new Map(); // viagemId → anexos+slug da última rodada sem pendência

  async function sincronizarViagem(v, reservasPorId, anexosPorReserva, forcar) {
    const slugRoteiro = String(v.slugRoteiro || '').replace(/^\/+|\/+$/g, '');
    if (!slugRoteiro) return { viagemId: v.id, pulado: 'sem roteiro' };
    const ids = [...new Set((v.atividades || []).map(a => a && a.reservaId).filter(Boolean))];
    const itens = [];
    for (const id of ids) {
      const r = reservasPorId.get(id);
      if (r && r.anexosNoRoteiro === false) continue; // desmarcado na Nova Reserva do concierge
      for (const an of anexosPorReserva[String(id).replace(/[^a-zA-Z0-9\-_]/g, '')] || []) {
        itens.push({ reserva: r || { id, tipo: '' }, ...an, chave: `${id}_${an.idx}:${String(an.sha).slice(0, 10)}` });
      }
    }
    const assinatura = slugRoteiro + '|' + itens.map(i => i.chave).sort().join(',');
    if (!itens.length) return { viagemId: v.id, slug: slugRoteiro, novos: 0, semAnexos: true };
    if (!forcar && ultimaAssinatura.get(v.id) === assinatura) return { viagemId: v.id, slug: slugRoteiro, novos: 0, semMudanca: true };

    const html = await lerRaw(ROTEIROS_REPO, `${slugRoteiro}/index.html`);
    if (!html) return { viagemId: v.id, slug: slugRoteiro, erro: 'página do roteiro não encontrada' };
    if (!html.includes('/roteiros/doc-upload')) return { viagemId: v.id, slug: slugRoteiro, pulado: 'página sem pasta de documentos' };
    const D = extrairRoteiroData(html);
    const docsSlug = D && D._slug ? String(D._slug) : '';
    if (!docsSlug) return { viagemId: v.id, slug: slugRoteiro, pulado: 'página sem _slug (pasta de documentos desligada)' };

    const { meta } = await lerMeta(docsSlug);
    const importados = new Set(Array.isArray(meta._importados) ? meta._importados : []);
    const pendentes = itens.filter(i => !importados.has(i.chave));
    if (!pendentes.length) { ultimaAssinatura.set(v.id, assinatura); return { viagemId: v.id, slug: slugRoteiro, novos: 0 }; }

    const deletados = new Set(Array.isArray(meta._deletedCards) ? meta._deletedCards : []);
    const extrasAntigos = Array.isArray(meta._extraCards) ? meta._extraCards : [];
    const cards = (Array.isArray(D.documentos) ? D.documentos : []).map((d, i) => ({ ...d, docId: d.docId || ('doc_' + i) }));
    for (const ex of extrasAntigos) if (ex && ex.docId && !cards.some(c => c.docId === ex.docId)) cards.push(ex);

    const novosMeta = {}, novasChaves = [], novosExtras = [], copiados = [], ignorados = [];
    let n = 0;
    for (const it of pendentes) {
      const cat = categoriaDaReserva(it.reserva);
      let esc = escolherCard(cat, cards, deletados, it.reserva);
      if (esc && esc.removido) { novasChaves.push(it.chave); ignorados.push({ reservaId: it.reserva.id, motivo: 'cartão removido na página' }); continue; }
      let card = esc && esc.card;
      if (!card) {
        const c = CATEGORIAS[cat];
        card = { icon: c.icon, titulo: c.titulo, meta: 'Arquivos das reservas', docId: 'doc_res_' + cat };
        cards.push(card); novosExtras.push(card);
      }
      if (it.tamanho > MAX_MB * 1024 * 1024 * 1.4) { novasChaves.push(it.chave); ignorados.push({ reservaId: it.reserva.id, motivo: 'arquivo grande demais' }); continue; }
      const txt = await lerRaw(CONCIERGE_DADOS_REPO, it.path);
      if (!txt) continue;
      let arq;
      try { arq = JSON.parse(txt); } catch (e) { continue; }
      if (!arq || !arq.base64) continue;
      const b64 = String(arq.base64).replace(/^data:[^,]*,/, '');
      const ext = extensaoDe(arq.nome, arq.mediaType);
      const nome = String(arq.nome || '').trim() || (nomeDescritivo(it.reserva) + '.' + ext);
      const fileName = `${card.docId}_${Date.now() + (n++)}.${ext}`;
      await gravarArquivo(`${docsSlug}/docs/${fileName}`, b64, `doc (reserva ${it.reserva.id}): ${docsSlug}/${fileName}`);
      novosMeta[fileName] = {
        nome, tipo: ext, mediaType: arq.mediaType || 'application/octet-stream',
        uploadEm: new Date().toISOString(), origem: 'reserva', reservaId: it.reserva.id, idx: it.idx,
      };
      novasChaves.push(it.chave);
      copiados.push({ reservaId: it.reserva.id, tipo: it.reserva.tipo || '', nome, cartao: card.titulo });
    }

    if (novasChaves.length) {
      for (let t = 0; t < 4; t++) {
        const { meta: atual, sha } = await lerMeta(docsSlug);
        Object.assign(atual, novosMeta);
        atual._importados = [...new Set([...(Array.isArray(atual._importados) ? atual._importados : []), ...novasChaves])];
        const extras = Array.isArray(atual._extraCards) ? atual._extraCards : [];
        for (const ex of novosExtras) if (!extras.some(e => e && e.docId === ex.docId)) extras.push(ex);
        if (extras.length) atual._extraCards = extras;
        try {
          await putDocs(`${docsSlug}/docs-meta.json`, Buffer.from(JSON.stringify(atual, null, 2)).toString('base64'), `doc-meta (reservas): ${docsSlug}`, sha);
          break;
        } catch (e) {
          if ((e.status === 409 || e.status === 422) && t < 3) { await new Promise(r => setTimeout(r, 800 * (t + 1))); continue; }
          throw e;
        }
      }
    }
    ultimaAssinatura.set(v.id, assinatura);
    if (copiados.length) console.log(`[roteiro-anexos] ${v.id} → ${docsSlug}: ${copiados.length} anexo(s) copiado(s)`);
    return { viagemId: v.id, slug: slugRoteiro, docsSlug, novos: copiados.length, copiados, ignorados };
  }

  let fila = Promise.resolve();
  function sincronizar(opcoes = {}) {
    const rodada = fila.then(async () => {
      const [{ content: viagens }, { content: reservas }, anexos] = await Promise.all([
        getConciergeFile('viagens.json'), getConciergeFile('reservas.json'), listarAnexos(),
      ]);
      const reservasPorId = new Map((Array.isArray(reservas) ? reservas : []).filter(r => r && r.id).map(r => [r.id, r]));
      const alvo = (Array.isArray(viagens) ? viagens : []).filter(v => v && v.slugRoteiro && (!opcoes.viagemId || v.id === opcoes.viagemId));
      const resultados = [];
      for (const v of alvo) {
        try { resultados.push(await sincronizarViagem(v, reservasPorId, anexos, !!opcoes.forcar)); }
        catch (e) { console.error('[roteiro-anexos]', v.id, e.message); resultados.push({ viagemId: v.id, slug: v.slugRoteiro, erro: e.message }); }
      }
      return {
        viagens: alvo.length,
        copiados: resultados.reduce((s, r) => s + (r.novos || 0), 0),
        resultados,
      };
    });
    fila = rodada.catch(() => {});
    return rodada;
  }

  app.post('/concierge/roteiro/anexos', async (req, res) => {
    try {
      const { viagemId } = req.body || {};
      const r = await sincronizar({ viagemId: viagemId ? String(viagemId) : '', forcar: true });
      if (viagemId && !r.viagens) return res.status(404).json({ ok: false, erro: 'Viagem sem roteiro publicado' });
      res.json({ ok: true, ...r });
    } catch (e) {
      console.error('[concierge/roteiro/anexos]', e.message);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  const rodar = () => sincronizar().then(r => {
    if (r.copiados) console.log(`[roteiro-anexos] rodada: ${r.copiados} anexo(s) copiado(s) em ${r.viagens} viagem(ns)`);
  }).catch(e => console.error('[roteiro-anexos] rodada', e.message));
  setTimeout(rodar, 3 * 60 * 1000);
  setInterval(rodar, INTERVALO_MIN * 60 * 1000);

  // Reservas → dados da página do roteiro (voos, hospedagem, serviços): roteiro-reservas.js.
  // Fica registrado aqui porque usa as mesmas dependências e, a cada mudança nas reservas,
  // chama esta sincronização de anexos na hora (sem esperar os 30 min).
  roteiroReservas.registrar(app, { fetch, GITHUB_TOKEN, getConciergeFile, CONCIERGE_DADOS_REPO, CONCIERGE_PASTA, sincronizarAnexos: () => sincronizar() });

  // Portal do cliente: ROTEIRO_DATA da pagina do roteiro (so leitura), com cache de
  // 10 min e teto de espera — o portal nunca fica preso nem quebra se o GitHub falhar.
  const _cacheRoteiro = new Map();
  async function lerRoteiroData(slug, esperaMs) {
    const s = String(slug || '').replace(/^\/+|\/+$/g, '');
    if (!s || /\.\./.test(s)) return null;
    const c = _cacheRoteiro.get(s);
    if (c && Date.now() - c.em < 10 * 60 * 1000) return c.dados;
    const busca = lerRaw(ROTEIROS_REPO, s + '/index.html')
      .then(html => { const dados = html ? extrairRoteiroData(html) : null; _cacheRoteiro.set(s, { em: Date.now(), dados }); return dados; })
      .catch(() => (c ? c.dados : null));
    const teto = new Promise(ok => setTimeout(() => ok(c ? c.dados : null), esperaMs || 4000));
    return Promise.race([busca, teto]);
  }

  // Leitura de um arquivo do repo de roteiros pela API (token do servidor), ex.: regras-roteiro.md.
  const lerArquivo = (caminho) => lerRaw(ROTEIROS_REPO, caminho);

  return { sincronizar, lerRoteiroData, lerArquivo };
}

module.exports = { registrar, extrairRoteiroData, categoriaDaReserva, cartaoDoTrecho };
