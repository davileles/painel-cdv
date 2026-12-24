// ── Publicação do feed pelo Direct Bot (direct-publicar.js, desde 23/12/2026) ──
// O post do feed (Conteúdo 10x) leva o campo `publicar` e esta rotina manda a ordem ao Direct Bot a cada
// 5 minutos; quem publica no Instagram, na hora, é o bot (API oficial da Meta):
//   publicar: { via: "bot", tipo: "reels" | "carrossel" | "imagem", arquivos: [{ nome, sha256, bytes }],
//               capa: { nome, sha256, bytes }, ia: true }     (capa só em Reels; capa e ia são opcionais)
// Só vai post com via "bot" e status Agendado. Dia = id do post; hora = `horario`, de São Paulo (-03:00).
// Volta para o post, em `publicar`: hash, enviadaEm, situacao, faltam (arquivos que o bot não recebeu), erro,
// mediaId, link e publicadoEm. Publicou: status Postado e postadoEm.
// Definição inválida → publicar.erro (motivo em português) e publicar.erroHash. Bot fora do ar não mexe no post.
// O post saiu das condições, mudou de dia ou sumiu → a ordem é cancelada no bot, antes de qualquer envio.
//
// Rotas (X-CDV-Op): POST /redes/direct/publicar/sincronizar (roda agora) e
//                   GET  /redes/direct/publicar/situacao (última rodada).
// DIRECT_PUBLICAR_AUTO=false desliga só a rodada automática. Texto, token e chave nunca vão para o log.

const crypto = require('crypto');
const { chamarBot, botConfigurado, CONTAS } = require('./direct-bot');

const INTERVALO_MS = 5 * 60 * 1000;
const PRIMEIRA_MS = 90 * 1000;   // depois da primeira rodada das palavras (60 s)
const TENTATIVAS = 5;
const MB = 1024 * 1024;
const RE_REF = /^(\d{4}-\d{2}-\d{2})(-\d+)?$/;
const RE_NOME = /^\w[\w.-]{0,75}\.(jpe?g|mp4|mov)$/i;
const QUANTOS = { reels: [1, 1], imagem: [1, 1], carrossel: [2, 20] };
const EM_ANDAMENTO = ['aguardando', 'na-fila', 'preparando', 'pronta'];
const SAIU = ['publicando', 'publicado', 'incerto'];   // já saiu ou pode ter saído: nunca reenviar

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => (typeof v === 'string' ? v : '');
const isoSP = (ms) => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 19) + '-03:00';
const agoraSP = () => isoSP(Date.now());

// "2027-01-13-2" + "12:00" → milissegundos; null se o dia ou a hora não existe.
function quandoDe(id, horario) {
  const d = RE_REF.exec(String(id || ''));
  if (!d || typeof horario !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) return null;
  const ms = Date.parse(`${d[1]}T${horario}:00-03:00`);
  return Number.isFinite(ms) && isoSP(ms).slice(0, 10) === d[1] ? ms : null;
}

// O que vai para o bot (menos o hash). Aceita post incompleto: quem recusa é o validar.
function definicao(conta, id, post) {
  const p = ehObjeto(post.publicar) ? post.publicar : {};
  const arq = (a) => (ehObjeto(a) ? { nome: a.nome, sha256: a.sha256, bytes: a.bytes } : null);
  return {
    conta, ref: id, quando: quandoDe(id, post.horario), tipo: p.tipo, legenda: texto(post.legenda), comentario: texto(post.primeiroComentario).trim(),
    arquivos: Array.isArray(p.arquivos) ? p.arquivos.map(arq) : [], capa: p.capa ? arq(p.capa) || {} : null, ia: p.ia === true,
  };
}
const hashDe = (def) => crypto.createHash('sha256').update(JSON.stringify(def), 'utf8').digest('hex').slice(0, 32);

function validarArquivo(a, video) {
  if (!a || typeof a.nome !== 'string' || !RE_NOME.test(a.nome)) return 'Nome de arquivo inválido: só letras sem acento, números, ponto, hífen e _, terminando em .jpg, .jpeg, .mp4 ou .mov.';
  const ehVideo = /\.(mp4|mov)$/i.test(a.nome);
  if (video === true && !ehVideo) return `${a.nome}: aqui precisa ser vídeo (.mp4 ou .mov).`;
  if (video === false && ehVideo) return `${a.nome}: aqui precisa ser imagem JPEG (.jpg).`;
  if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) return `${a.nome}: falta o sha256 (64 letras e números minúsculos).`;
  const max = ehVideo ? 300 : 8;
  if (!Number.isSafeInteger(a.bytes) || a.bytes < 1 || a.bytes > max * MB) return `${a.nome}: tamanho inválido (até ${max} MB).`;
  return '';
}

// Motivo da recusa, ou '' quando o post pode ir para o bot.
function validar(post, def) {
  if (!RE_REF.test(def.ref)) return 'O id do post precisa ser a data (AAAA-MM-DD ou AAAA-MM-DD-N).';
  if (def.quando === null) return 'Falta um horário válido (HH:MM).';
  if (!Object.prototype.hasOwnProperty.call(QUANTOS, def.tipo)) return 'O tipo precisa ser reels, carrossel ou imagem.';
  const [min, max] = QUANTOS[def.tipo];
  if (def.arquivos.length < min || def.arquivos.length > max) return def.tipo === 'carrossel' ? 'O carrossel precisa de 2 a 20 arquivos.' : `O tipo ${def.tipo} leva exatamente 1 arquivo.`;
  if (def.capa && def.tipo !== 'reels') return 'Só Reels leva capa separada.';
  for (const a of def.arquivos) { const m = validarArquivo(a, { reels: true, imagem: false }[def.tipo]); if (m) return m; }
  if (def.capa) { const m = validarArquivo(def.capa, false); if (m) return m; }
  const nomes = def.arquivos.concat(def.capa || []).map((a) => a.nome);
  if (new Set(nomes).size !== nomes.length) return 'Dois arquivos com o mesmo nome.';
  if (!def.legenda.trim()) return 'Falta a legenda.';
  if (def.legenda.length > 2200) return `A legenda passou do limite de 2200 letras (tem ${def.legenda.length}).`;
  if (def.comentario.length > 2200) return `O primeiro comentário passou do limite de 2200 letras (tem ${def.comentario.length}).`;
  if ((def.legenda.match(/#[\p{L}\d_]/gu) || []).length > 30) return 'A legenda pode ter até 30 hashtags.';
  if (/[[\]]/.test(def.legenda + def.comentario)) return 'Tem texto entre colchetes na legenda ou no primeiro comentário. Preencha antes de publicar.';
  const d = post.direct;
  if (ehObjeto(d) && texto(d.palavra).trim()) {
    if (d.erro) return `A palavra ${d.palavra} deu erro no bot do direct. Resolva antes de publicar.`;
    if (!d.gravadaEm) return `A palavra ${d.palavra} ainda não foi gravada no bot do direct.`;
  }
  return '';
}

// O que fazer com um post, dada a ordem que o bot tem para ele (ou null).
// → { acao: 'enviar' | 'cancelar' | 'ignorar', erro, def, hash }
function decidir(conta, id, post, ordem) {
  const doBot = ehObjeto(post) && ehObjeto(post.publicar) && post.publicar.via === 'bot';
  const status = ehObjeto(post) ? post.status : null;
  const def = doBot ? definicao(conta, id, post) : null, hash = def && hashDe(def);
  const marcado = doBot && status === 'Agendado';
  const erro = marcado && !(ordem && SAIU.includes(ordem.situacao)) && post.publicar.situacao !== 'publicado' ? validar(post, def) : '';
  const sai = (acao) => ({ acao, erro, def, hash });
  if (!marcado || erro) {
    if (!ordem || ordem.situacao === 'cancelada') return sai('ignorar');
    // Postado à mão com a ordem ainda de pé também cancela: senão sairia em dobro.
    if (EM_ANDAMENTO.includes(ordem.situacao)) return sai('cancelar');
    // Ordem que já terminou (ensaiado, atrasado, falhou, incerto): só tirar o post de Agendado a libera para um novo envio.
    const liberou = ehObjeto(post) && !['Agendado', 'Postado'].includes(status) && !['publicando', 'publicado'].includes(ordem.situacao);
    return sai(liberou ? 'cancelar' : 'ignorar');
  }
  if (post.publicar.situacao === 'publicado' || (ordem && SAIU.includes(ordem.situacao))) return sai('ignorar');
  return sai(!ordem || ordem.situacao === 'cancelada' || ordem.hash !== hash ? 'enviar' : 'ignorar');
}

// Post com as marcas novas, ou null se nada mudou (sem commit). Não altera o que recebeu.
function comMarcas(post, { ordem, erro, hash, enviadaEm }) {
  const p = Object.assign({}, post.publicar), novo = Object.assign({}, post, { publicar: p });
  if (ordem) {
    p.hash = ordem.hash;
    p.enviadaEm = enviadaEm || p.enviadaEm || isoSP(ordem.criada_em);
    p.situacao = ordem.situacao;
    if (Array.isArray(ordem.faltam) && ordem.faltam.length) p.faltam = ordem.faltam; else delete p.faltam;
    if (ordem.media_id) p.mediaId = ordem.media_id;
    if (ordem.link) p.link = ordem.link;
    if (ordem.publicado_em) p.publicadoEm = isoSP(ordem.publicado_em);
    if (ordem.situacao === 'publicado' && post.status !== 'Postado') { novo.status = 'Postado'; novo.postadoEm = p.publicadoEm || agoraSP(); }
  }
  if (erro) { p.erro = erro; p.erroHash = hash; }
  else if (ordem) { delete p.erroHash; if (ordem.erro) p.erro = ordem.erro; else delete p.erro; }
  return JSON.stringify(novo) === JSON.stringify(post) ? null : novo;
}

function registrar(app, { fetch, lojas, opAutorizado }) {
  let emCurso = false, avisouSemBot = false;
  let ultima = { em: null, contas: {}, resultado: [] };

  // Grava as marcas com SHA fresco. Devolve false se o post deixou de ser do bot ou mudou no meio do caminho.
  async function marcar(L, conta, id, marcas) {
    for (let t = 0; t < TENTATIVAS; t++) {
      const atual = await L.lerDoc('feed', id);
      if (!atual || !ehObjeto(atual.data) || !ehObjeto(atual.data.publicar) || atual.data.publicar.via !== 'bot') return false;
      if (marcas.erro && hashDe(definicao(conta, id, atual.data)) !== marcas.hash) return false;   // o erro é de outra versão do post
      const novo = comMarcas(atual.data, marcas);
      if (!novo) return true;
      const r = await L.gravarDoc('feed', id, novo, atual.sha, 'publicação');
      if (r.ok) return true;
      if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub HTTP ${r.status} ao gravar o post`);
    }
    throw new Error('conflito persistente ao gravar o post');
  }

  async function sincronizarPerfil(perfil, resultado, contas) {
    const L = lojas[perfil], conta = CONTAS[perfil];
    const log = (id, t) => console.log(`[direct-publicar] ${perfil} ${id}: ${t}`);
    const anotar = (id, situacao, erro) => resultado.push(Object.assign({ perfil, id, situacao }, erro ? { erro } : {}));

    L.invalidar('feed');   // pega o post recém-escrito por fora (git, outra sessão)
    const docs = await L.lerColecao('feed');
    if (!docs.length) return;   // o GitHub responde vazio quando o acesso cai: não é motivo para cancelar tudo
    const estado = await chamarBot(fetch, conta, 'GET', `publicacoes?conta=${conta}`);
    if (!estado.ok || !estado.corpo || !Array.isArray(estado.corpo.publicacoes)) {
      const motivo = estado.status === 401 ? 'A chave do Direct Bot no proxy está errada.' : 'O Direct Bot não respondeu. Tento de novo na próxima rodada.';
      contas[perfil] = { conta, erro: motivo };
      console.log(`[direct-publicar] ${perfil}: ${estado.status ? `HTTP ${estado.status}` : 'sem resposta'} do bot`);
      return;
    }
    contas[perfil] = { conta, modo: estado.corpo.modo, permissao: estado.corpo.permissao };
    const ordens = new Map(estado.corpo.publicacoes.map((o) => [o.ref, o]));

    const itens = docs.filter((d) => ehObjeto(d.data) && !d.data._erro).map(({ id, data }) => ({ id, post: data }));
    const conhecidos = new Set(docs.map((d) => d.id));
    for (const ref of ordens.keys()) if (!conhecidos.has(ref)) itens.push({ id: ref, post: null });   // o post sumiu ou mudou de dia
    for (const it of itens) Object.assign(it, decidir(conta, it.id, it.post, ordens.get(it.id) || null));

    // Primeiro os cancelamentos: um post que mudou de dia não pode ficar com duas ordens de pé.
    let parou = false;
    for (const it of itens.filter((x) => x.acao === 'cancelar')) {
      const r = await chamarBot(fetch, conta, 'DELETE', `publicacoes/${conta}/${it.id}`);
      if (r.ok && r.corpo) { ordens.set(it.id, r.corpo); log(it.id, 'cancelada no bot'); if (!it.post) anotar(it.id, 'cancelada'); }
      else { log(it.id, `não cancelada: ${r.status ? `HTTP ${r.status}` : 'sem resposta'}`); if (![404, 409].includes(r.status)) parou = true; }
    }

    for (const it of itens.filter((x) => x.acao === 'enviar')) {
      if (parou) { it.adiado = true; continue; }
      const r = await chamarBot(fetch, conta, 'PUT', 'publicacoes', Object.assign({ hash: it.hash }, it.def));
      if (r.ok && r.corpo && r.corpo.situacao) { ordens.set(it.id, r.corpo); it.enviadaEm = agoraSP(); log(it.id, `enviada ao bot (${r.corpo.situacao})`); continue; }
      if (r.status === 400 || r.status === 409) {
        it.erro = String((r.corpo && r.corpo.erro) || 'O Direct Bot recusou a publicação.'); log(it.id, `recusada HTTP ${r.status}`);
        // A versão antiga não pode sair no lugar da que foi recusada.
        const antes = ordens.get(it.id);
        if (antes && EM_ANDAMENTO.includes(antes.situacao)) {
          const c = await chamarBot(fetch, conta, 'DELETE', `publicacoes/${conta}/${it.id}`);
          if (c.ok && c.corpo) ordens.set(it.id, c.corpo);
        }
        continue;
      }
      it.adiado = true;
      if (!r.status || r.status === 401) parou = true;   // bot fora do ar ou chave errada: não insiste nesta rodada
      log(it.id, `aguardando ${r.status ? `HTTP ${r.status}` : 'sem resposta'}`);
    }

    for (const it of itens) {
      if (!it.def) continue;   // não é do bot
      if (it.adiado) { anotar(it.id, 'aguardando', 'O Direct Bot não respondeu. Tento de novo na próxima rodada.'); continue; }
      const ordem = ordens.get(it.id) || null;
      if (!ordem && !it.erro) continue;
      const marcas = { ordem, erro: it.erro, hash: it.hash, enviadaEm: it.enviadaEm };
      try {
        if (comMarcas(it.post, marcas)) {
          if (!await marcar(L, conta, it.id, marcas)) { anotar(it.id, 'aguardando', 'O post mudou durante a gravação.'); continue; }
          log(it.id, it.erro ? 'erro na definição' : ordem.situacao);
        }
        anotar(it.id, it.erro ? 'erro' : ordem.situacao, it.erro || ordem.erro);
      } catch (e) {
        console.error(`[direct-publicar] ${perfil} ${it.id}: post não marcado:`, e.message);
        anotar(it.id, 'aguardando', 'Não consegui gravar a marca no post. Tento de novo na próxima rodada.');
      }
    }
  }

  // Uma rodada nos dois perfis. Nunca lança; com outra em curso, devolve { emCurso: true }.
  async function sincronizarPublicacoes() {
    if (emCurso) return { emCurso: true, resultado: [] };
    emCurso = true;
    try {
      if (!botConfigurado()) {
        if (!avisouSemBot) console.log('[direct-publicar] Direct Bot não configurado no proxy: nada a fazer.');
        avisouSemBot = true;
        return { configurado: false, resultado: [] };
      }
      const resultado = [], contas = {};
      for (const perfil of Object.keys(CONTAS)) {
        if (!lojas[perfil]) continue;
        try { await sincronizarPerfil(perfil, resultado, contas); }
        catch (e) { console.error(`[direct-publicar] ${perfil}:`, e.message); }
      }
      ultima = { em: agoraSP(), contas, resultado };
      return { configurado: true, contas, resultado };
    } finally { emCurso = false; }
  }

  app.post('/redes/direct/publicar/sincronizar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const r = await sincronizarPublicacoes();
    if (r.emCurso) return res.status(409).json({ ok: false, erro: 'Já tem uma sincronização em curso. Tente de novo em instantes.' });
    res.json(Object.assign({ ok: true }, r));
  });

  app.get('/redes/direct/publicar/situacao', (req, res) => {
    if (!opAutorizado(req, res)) return;
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({ ok: true }, ultima));
  });

  if (process.env.DIRECT_PUBLICAR_AUTO !== 'false') {
    const rodar = () => { sincronizarPublicacoes().catch((e) => console.error('[direct-publicar]', e.message)); };
    setTimeout(rodar, PRIMEIRA_MS).unref();
    setInterval(rodar, INTERVALO_MS).unref();
  }

  return { sincronizarPublicacoes };
}

module.exports = { registrar, quandoDe, definicao, hashDe, validar, decidir, comMarcas };
