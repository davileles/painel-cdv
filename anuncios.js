// ── Anúncios da Meta (anuncios.js, desde 15/12/2026) ─────────────────────────
// Aba "Anúncios" do Gestor CDV (só os anúncios do @davileles) e do painel Tica
// Promos (só os do Tica Promos). A tela é uma só, `anuncios-ui.js`, servida
// daqui para os dois painéis: mudou aqui, muda nos dois.
//
// Dados: `anuncios-meta.json` no repo PRIVADO de dados (ARQUIVOS_SENSIVEIS).
// Não há coleta automática: o Claude lê o Gerenciador de Anúncios e grava o
// arquivo. Este módulo só lê, nunca grava.
//
//   GET /anuncios/ui.js            código da tela (público, sem nenhum dado)
//   GET /anuncios?painel=cdv       X-CDV-Op (chave de operador)
//   GET /anuncios?painel=tica      X-TSP-Token da operação principal ('tsp')
//
// Cada painel recebe só a parte dele: o outro nunca vai na resposta.

const path = require('path');

const ARQUIVO = 'anuncios-meta.json';
const ARQUIVO_UI = path.join(__dirname, 'anuncios-ui.js');
const PAINEIS = ['cdv', 'tica'];
const TTL_MS = 60 * 1000;

function registrar(app, { ghGetJson, opAutorizado, tenantDaReq }) {
  let cache = null;   // { em, data }

  async function lerArquivo() {
    if (cache && Date.now() - cache.em < TTL_MS) return cache.data;
    const { data } = await ghGetJson(ARQUIVO, null);
    if (!data || typeof data !== 'object' || !data.paineis) throw new Error(`${ARQUIVO} ausente ou fora do formato`);
    cache = { em: Date.now(), data };
    return data;
  }

  // Sem X-TSP-Token o tenantDaReq devolve 'tsp' (operação padrão): a presença do
  // header é conferida ANTES, senão qualquer um leria os números.
  async function ticaAutorizado(req, res) {
    const tid = req.headers['x-tsp-token'] ? await tenantDaReq(req) : null;
    if (!tid) {
      res.status(401).json({ ok: false, erro: 'sessao invalida — faca login novamente', motivo: 'sessao' });
      return false;
    }
    if (tid !== 'tsp') {
      res.status(403).json({ ok: false, erro: 'Os anúncios são só da operação principal.', motivo: 'operador' });
      return false;
    }
    return true;
  }

  app.get('/anuncios/ui.js', (req, res) => {
    res.set('Content-Type', 'application/javascript; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    res.sendFile(ARQUIVO_UI);
  });

  app.get('/anuncios', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const painel = String(req.query.painel || '');
    if (!PAINEIS.includes(painel)) return res.status(400).json({ ok: false, erro: 'painel inválido (use cdv ou tica)' });
    try {
      if (painel === 'cdv') { if (!opAutorizado(req, res)) return; }
      else if (!(await ticaAutorizado(req, res))) return;
      const arq = await lerArquivo();
      const dados = arq.paineis[painel];
      if (!dados) throw new Error(`${ARQUIVO} sem o painel ${painel}`);
      res.json({ ok: true, atualizadoEm: arq.atualizadoEm || null, fonte: arq.fonte || null, dados });
    } catch (e) {
      console.error('[anuncios]', e.message);
      res.status(503).json({ ok: false, erro: 'Os dados dos anúncios não estão disponíveis agora. Tente de novo em instantes.' });
    }
  });
}

module.exports = { registrar };
