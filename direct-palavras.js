// ── Palavras do direct a partir do calendário (direct-palavras.js, desde 23/12/2026) ──
// O post do feed (Conteúdo 10x) leva o campo `direct` e esta rotina grava a palavra no Direct Bot
// sozinha, a cada 5 minutos, sem ninguém abrir a tela:
//   direct: { palavra, mensagem, botao, url, respostas }   opcionais: variacoes,
//           onde (comentario | story | ambos), assumir (true = troca o texto de uma regra já criada fora daqui)
// Só entra post liberado: `aprovado` preenchido, ou status Agendado/Postado (Pulado nunca).
// Deu certo  → direct.gravadaEm, direct.regraId e direct.hash; sai a pendência `mc`.
// Deu errado → direct.erro (motivo em português) e direct.erroHash. Bot fora do ar não mexe no post.
//
// Rotas (X-CDV-Op): POST /redes/direct/palavras/sincronizar (roda agora) e
//                   GET  /redes/direct/palavras/situacao (última rodada).
// DIRECT_PALAVRAS_AUTO=false desliga só a rodada automática. Texto, token e chave nunca vão para o log.

const crypto = require('crypto');
const { chamarBot, botConfigurado, CONTAS } = require('./direct-bot');

const INTERVALO_MS = 5 * 60 * 1000;
const PRIMEIRA_MS = 60 * 1000;
const TENTATIVAS = 5;
const LIBERADOS = ['Agendado', 'Postado'];
const ONDE = ['comentario', 'story', 'ambos'];
const CAMPOS = ['palavra', 'variacoes', 'mensagem', 'botao', 'url', 'respostas', 'onde'];
const LIMITES = { palavra: 40, variacoes: 200, mensagem: 900, botao: 20, url: 500, respostas: 900 };   // os mesmos do bot
const ERRO_CHAVE = 'A chave do Direct Bot no proxy está errada.';

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const aparar = (v) => (typeof v === 'string' ? v.trim() : '');
// Mesma normalização do bot (regras.js do direct-bot): maiúsculas, sem acento, só letras e números.
const normalizar = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
const agoraSP = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19) + '-03:00';

function definicao(direct) {
  const def = {};
  for (const c of CAMPOS) def[c] = aparar(direct[c]);
  def.onde = def.onde || 'comentario';
  return def;
}
const hashDe = (def) => crypto.createHash('sha256').update(JSON.stringify(def, Object.keys(def).sort()), 'utf8').digest('hex').slice(0, 32);

// Motivo da recusa, ou '' quando a definição pode ir para o bot.
function validar(direct, def) {
  for (const c of CAMPOS) if (direct[c] != null && typeof direct[c] !== 'string') return `O campo ${c} precisa ser um texto.`;
  for (const [c, max] of Object.entries(LIMITES)) if (def[c].length > max) return `O campo ${c} passou do limite de ${max} letras (tem ${def[c].length}).`;
  if (!normalizar(def.palavra)) return 'A palavra precisa ter letras ou números.';
  if (!ONDE.includes(def.onde)) return 'O campo onde precisa ser comentario, story ou ambos.';
  if (def.url) {
    let valida = def.url.startsWith('https://');
    try { new URL(def.url); } catch (_) { valida = false; }
    if (!valida) return 'O link precisa ser um endereço válido e começar com https://.';
  }
  if (/[[\]]/.test(def.mensagem + def.url + def.respostas)) return 'Tem texto entre colchetes. Preencha antes de gravar.';
  return '';
}

function registrar(app, { fetch, lojas, opAutorizado }) {
  let emCurso = false, avisouSemBot = false;
  let ultima = { em: null, resultado: [] };

  // Aplica a marca no post com SHA fresco. Devolve false se o texto mudou no meio do caminho.
  async function marcar(L, item, mudar) {
    for (let t = 0; t < TENTATIVAS; t++) {
      const atual = await L.lerDoc('feed', item.id);
      if (!atual || !ehObjeto(atual.data) || !ehObjeto(atual.data.direct)) return false;
      if (hashDe(definicao(atual.data.direct)) !== item.hash) return false;
      const novo = Object.assign({}, atual.data, { direct: Object.assign({}, atual.data.direct) });   // o lido é do cache: não altera
      if (!mudar(novo)) return true;
      const r = await L.gravarDoc('feed', item.id, novo, atual.sha, 'palavra');
      if (r.ok) return true;
      if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub HTTP ${r.status} ao gravar o post`);
    }
    throw new Error('conflito persistente ao gravar o post');
  }

  async function sincronizarPerfil(perfil, resultado) {
    const L = lojas[perfil], conta = CONTAS[perfil];
    const anotar = (it, situacao, erro) => resultado.push(Object.assign({ perfil, id: it.id, palavra: it.def.palavra, situacao }, erro ? { erro } : {}));
    const log = (it, texto) => console.log(`[direct-palavras] ${perfil} ${it.id}: ${texto}`);

    // Marca todos os posts do grupo; falha ao gravar fica para a próxima rodada.
    async function marcarTodos(itens, situacao, texto, resumo, mudar) {
      for (const it of itens) {
        try {
          if (!await marcar(L, it, (d) => mudar(d, it))) { anotar(it, 'aguardando', 'O post mudou durante a gravação.'); continue; }
          anotar(it, situacao, texto);
          log(it, situacao + (resumo ? ' ' + resumo : ''));
        } catch (e) {
          console.error(`[direct-palavras] ${perfil} ${it.id}: post não marcado:`, e.message);
          anotar(it, 'aguardando', 'Não consegui gravar a marca no post. Tento de novo na próxima rodada.');
        }
      }
    }
    const comErro = (itens, texto, resumo) => marcarTodos(itens, 'erro', texto, resumo, (d, it) => {
      if (d.direct.erro === texto && d.direct.erroHash === it.hash) return false;   // nada mudou: sem commit
      d.direct.erro = texto;
      d.direct.erroHash = it.hash;
      return true;
    });
    const comSucesso = (itens, regraId) => marcarTodos(itens, 'gravada', '', '', (d, it) => {
      Object.assign(d.direct, { gravadaEm: agoraSP(), regraId, hash: it.hash });
      delete d.direct.erro; delete d.direct.erroHash; delete d.direct.assumir;
      if (Array.isArray(d.pendencias)) d.pendencias = d.pendencias.filter((p) => !(p && p.id === 'mc'));
      return true;
    });
    const adiar = (itens, resumo) => itens.forEach((it) => {
      log(it, `aguardando ${resumo}`);
      anotar(it, 'aguardando', 'O Direct Bot não respondeu. Tento de novo na próxima rodada.');
    });

    L.invalidar('feed');   // pega o post recém-escrito por fora (git, outra sessão)
    const grupos = new Map();   // palavra normalizada → posts
    for (const { id, data } of await L.lerColecao('feed')) {
      if (!ehObjeto(data) || !ehObjeto(data.direct) || data.status === 'Pulado') continue;
      const def = definicao(data.direct);
      if (!def.palavra || !def.mensagem) continue;
      const it = { id, direct: data.direct, def, hash: hashDe(def) };
      if (!data.aprovado && !LIBERADOS.includes(data.status)) { anotar(it, 'aguardando'); continue; }
      const k = normalizar(def.palavra);
      if (!grupos.has(k)) grupos.set(k, []);
      grupos.get(k).push(it);
    }

    const gravar = [];
    for (const [k, itens] of grupos) {
      if (k && itens.some((it) => it.hash !== itens[0].hash)) {
        const ids = itens.map((it) => it.id);
        const lista = `${ids.slice(0, -1).join(', ')} e ${ids[ids.length - 1]}`;
        const quantos = ids.length === 2 ? 'dois' : String(ids.length);
        await comErro(itens, `A palavra ${itens[0].def.palavra} está em ${quantos} posts com textos diferentes (${lista}). Deixe a definição igual ${ids.length === 2 ? 'nos dois' : 'em todos'}.`, 'palavra em posts diferentes');
        continue;
      }
      const novos = [];
      for (const it of itens) {
        if (it.direct.hash === it.hash && it.direct.gravadaEm && !it.direct.erro) { anotar(it, 'igual'); continue; }
        const motivo = validar(it.direct, it.def);
        if (motivo) await comErro([it], motivo, 'definição inválida');
        else novos.push(it);
      }
      if (novos.length) gravar.push({ k, itens: novos, regraIds: itens.map((it) => Number(it.direct.regraId)).filter(Boolean) });
    }
    if (!gravar.length) return;

    const estado = await chamarBot(fetch, conta, 'GET', 'estado');
    const regras = estado.ok && estado.corpo && Array.isArray(estado.corpo.regras) ? estado.corpo.regras : null;
    let parou = regras ? 0 : estado.status || -1;   // 401 ou bot fora do ar: não insiste nesta rodada

    for (const { k, itens, regraIds } of gravar) {
      if (parou === 401) { await comErro(itens, ERRO_CHAVE, 'HTTP 401'); continue; }
      if (parou) { adiar(itens, parou > 0 ? `HTTP ${parou}` : 'sem resposta'); continue; }
      const def = itens[0].def;
      const regra = regras.find((r) => r && !r.qualquer && normalizar(r.palavra) === k);
      let corpo;
      if (!regra) corpo = Object.assign({}, def, { ativa: true, vincular: def.onde !== 'story' });
      else {
        const minha = regraIds.includes(Number(regra.id)) || itens.some((it) => it.direct.assumir === true);
        const igual = ['palavra', 'mensagem', 'botao', 'url', 'respostas'].every((c) => aparar(regra[c]) === def[c]);
        if (!minha && !igual) {
          await comErro(itens, `A palavra ${def.palavra} já existe no bot com outro texto (criada fora do calendário). Para trocar pelo texto deste post, marque assumir.`, 'já existe no bot');
          continue;
        }
        // Mesmo texto, ligada e valendo onde o post precisa: só adota.
        const atende = regra.ativa && (regra.onde === 'ambos' || (regra.onde || 'comentario') === def.onde)
          && (!def.variacoes || aparar(regra.variacoes) === def.variacoes);
        if (!minha && atende) { await comSucesso(itens, regra.id); continue; }
        corpo = Object.assign({ id: regra.id }, def, { ativa: true });
      }
      const r = await chamarBot(fetch, conta, 'POST', 'regras', corpo);
      const id = r.corpo && r.corpo.id;
      if (r.ok && id) await comSucesso(itens, id);
      else if (r.status === 400) {
        const c = r.corpo || {};
        const texto = String(c.erro || 'O Direct Bot recusou a palavra.') + (typeof c.sugestao === 'string' && c.sugestao ? ` Sugestão: ${c.sugestao}` : '');
        await comErro(itens, texto, 'HTTP 400');
      } else if (r.status === 401) { parou = 401; await comErro(itens, ERRO_CHAVE, 'HTTP 401'); }
      else { if (!r.status) parou = -1; adiar(itens, r.status ? `HTTP ${r.status}` : 'sem resposta'); }
    }
  }

  // Uma rodada nos dois perfis. Nunca lança; com outra em curso, devolve { emCurso: true }.
  async function sincronizarPalavras() {
    if (emCurso) return { emCurso: true, resultado: [] };
    emCurso = true;
    try {
      if (!botConfigurado()) {
        if (!avisouSemBot) console.log('[direct-palavras] Direct Bot não configurado no proxy: nada a fazer.');
        avisouSemBot = true;
        return { configurado: false, resultado: [] };
      }
      const resultado = [];
      for (const perfil of Object.keys(CONTAS)) {
        if (!lojas[perfil]) continue;
        try { await sincronizarPerfil(perfil, resultado); }
        catch (e) { console.error(`[direct-palavras] ${perfil}:`, e.message); }
      }
      ultima = { em: agoraSP(), resultado };
      return { configurado: true, resultado };
    } finally { emCurso = false; }
  }

  app.post('/redes/direct/palavras/sincronizar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const r = await sincronizarPalavras();
    if (r.emCurso) return res.status(409).json({ ok: false, erro: 'Já tem uma sincronização em curso. Tente de novo em instantes.' });
    res.json(Object.assign({ ok: true }, r));
  });

  app.get('/redes/direct/palavras/situacao', (req, res) => {
    if (!opAutorizado(req, res)) return;
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({ ok: true }, ultima));
  });

  if (process.env.DIRECT_PALAVRAS_AUTO !== 'false') {
    const rodar = () => { sincronizarPalavras().catch((e) => console.error('[direct-palavras]', e.message)); };
    setTimeout(rodar, PRIMEIRA_MS).unref();
    setInterval(rodar, INTERVALO_MS).unref();
  }

  return { sincronizarPalavras };
}

module.exports = { registrar };
