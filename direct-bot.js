// ── Direct Bot nos painéis (direct-bot.js) ───────────────────────────────────
// O Direct Bot (repo davileles/direct-bot, serviço próprio no Railway) manda um direct para
// quem comenta uma palavra no Instagram. Aqui o proxy só faz a ponte entre os painéis e a API
// dele: confere a sessão do painel, escolhe a conta e repassa com a chave guardada no proxy.
//
// `painel` na query ou no corpo decide a conta (uma `conta` vinda do painel é ignorada):
//   cdv  → conta davi (@davileles, Gestor CDV). Exige X-CDV-Op.
//   tica → conta tica (@ticapromos, painel Tica Promos). Aceita X-CDV-Op OU X-TSP-Token da
//          operação principal ('tsp'); sem sessão 401, outro operador 403.
// A conta segue no header x-direct-conta, e o bot recusa qualquer coisa fora dela.
//
// Variáveis: DIRECT_BOT_URL (endereço do serviço) e DIRECT_BOT_KEY (a ADMIN_KEY dele).
// Sem elas, 503. Corpo, token e chave nunca vão para o log.
// Rotas em /redes/direct/*, registradas pelo redes-conteudo.js: os painéis já mandam a autenticação
// pelo próprio fetch em tudo que é /redes/*.
// Tela: GET /redes/direct/ui.js (pública, só código) serve direct-ui.js, a aba Direct do Conteúdo 10x
// (window.DirectBot.abrir), a mesma nos dois painéis. Mudou lá, muda nos dois.

const path = require('path');

const ARQUIVO_UI = path.join(__dirname, 'direct-ui.js');
const CONTAS = { cdv: 'davi', tica: 'tica' };   // painel → conta no bot
const TIMEOUT_MS = 20 * 1000;
const REPASSA = [400, 403, 404, 429];           // status do bot que sobem com a mensagem dele

// Rota do painel → campos aceitos; o resto do corpo é descartado.
const ACOES = {
  segredo: ['valor'],
  conectar: ['token'],
  modo: ['modo'],
  simular: ['texto', 'media_id'],
  regras: ['id', 'palavra', 'variacoes', 'media_id', 'mensagem', 'botao', 'url', 'respostas', 'ativa'],
};

function registrar(app, { fetch, opAutorizado, tenantDaReq }) {
  const corpoDe = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

  // Devolve a conta do bot ou null (já respondeu com o erro).
  async function contaDaReq(req, res) {
    res.set('Cache-Control', 'no-store');
    const daQuery = req.query && req.query.painel;
    const painel = String((daQuery != null && daQuery !== '' ? daQuery : corpoDe(req).painel) || '');
    if (!Object.prototype.hasOwnProperty.call(CONTAS, painel)) {
      res.status(400).json({ ok: false, erro: 'painel invalido (use cdv ou tica)' });
      return null;
    }
    if (painel === 'cdv' || req.headers['x-cdv-op']) return opAutorizado(req, res) ? CONTAS[painel] : null;
    // Sem X-TSP-Token o tenantDaReq devolve 'tsp' (operação padrão): o header é conferido antes.
    let tid = null;
    try { tid = req.headers['x-tsp-token'] && tenantDaReq ? await tenantDaReq(req) : null; }
    catch (e) {
      console.error('[direct-bot] autenticação:', e.message);
      res.status(503).json({ ok: false, erro: 'Não consegui conferir a sessão agora. Tente de novo em instantes.' });
      return null;
    }
    if (!tid) {
      res.status(401).json({ ok: false, erro: 'Sessão inválida. Faça login novamente.', motivo: 'sessao' });
      return null;
    }
    if (tid !== 'tsp') {
      res.status(403).json({ ok: false, erro: 'O Direct Bot é só da operação principal.', motivo: 'operador' });
      return null;
    }
    return CONTAS[painel];
  }

  async function repassar(res, conta, metodo, caminho, corpo) {
    const base = String(process.env.DIRECT_BOT_URL || '').trim().replace(/\/+$/, '');
    const chave = String(process.env.DIRECT_BOT_KEY || '').trim();
    if (!base || !chave) return res.status(503).json({ ok: false, erro: 'O Direct Bot ainda não foi ligado ao proxy.' });
    let r, j;
    try {
      const headers = { Authorization: `Bearer ${chave}`, 'x-direct-conta': conta };
      if (corpo) headers['Content-Type'] = 'application/json';
      r = await fetch(`${base}/api/${caminho}`, { method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined, timeout: TIMEOUT_MS, redirect: 'error' });
      j = await r.json();
    } catch (e) {
      console.error(`[direct-bot] ${metodo} ${caminho}:`, e.type || e.code || e.name, r ? `HTTP ${r.status}` : '');
      return res.status(502).json({ ok: false, erro: 'O Direct Bot não respondeu. Tente de novo em instantes.' });
    }
    if (r.ok) return res.json(Object.assign({}, j, { ok: true }));
    // Nunca 401 para o painel: ele entenderia como sessão vencida e deslogaria.
    if (r.status === 401) return res.status(502).json({ ok: false, erro: 'A chave do Direct Bot no proxy está errada.' });
    if (REPASSA.includes(r.status)) return res.status(r.status).json({ ok: false, erro: String((j && j.erro) || `HTTP ${r.status}`) });
    console.error(`[direct-bot] ${metodo} ${caminho}: HTTP ${r.status}`);
    return res.status(502).json({ ok: false, erro: `O Direct Bot respondeu com erro (HTTP ${r.status}).` });
  }

  // Código da tela (público, sem nenhum dado), no padrão do /redes/ui.js.
  app.get('/redes/direct/ui.js', (req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    res.sendFile(ARQUIVO_UI);
  });

  app.get('/redes/direct/estado', async (req, res) => {
    const conta = await contaDaReq(req, res); if (!conta) return;
    await repassar(res, conta, 'GET', 'estado');
  });

  for (const [acao, campos] of Object.entries(ACOES)) {
    app.post(`/redes/direct/${acao}`, async (req, res) => {
      const conta = await contaDaReq(req, res); if (!conta) return;
      const b = corpoDe(req), limpo = {};
      for (const c of campos) if (['string', 'number', 'boolean'].includes(typeof b[c])) limpo[c] = b[c];
      await repassar(res, conta, 'POST', acao, limpo);
    });
  }

  app.post('/redes/direct/regras/excluir', async (req, res) => {
    const conta = await contaDaReq(req, res); if (!conta) return;
    const id = String(corpoDe(req).id == null ? '' : corpoDe(req).id);
    if (!/^\d{1,15}$/.test(id)) return res.status(400).json({ ok: false, erro: 'id invalido' });
    await repassar(res, conta, 'DELETE', `regras/${id}`);
  });
}

module.exports = { registrar };
