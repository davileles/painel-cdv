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
//   GET /anuncios/diario?painel=tica&dias=90
//                                  X-CDV-Op OU X-TSP-Token ('tsp'). Gasto e
//                                  entradas por dia e por item (conjunto), o
//                                  mapa nome do conjunto na Meta -> item e o
//                                  nome legível de cada item. Lido pelo
//                                  baileys-server. Só painel=tica; dias 1-120.
//     Fontes (repo privado): anuncios/historico-diario.json (gravado pela
//     rotina diária; ausente = dias: []), anuncios/mapa.json (ausente =
//     conjuntos: {}) e anuncios-meta.json (nomes).
//   GET /anuncios/publico?painel=cdv&lista=membros|ex-membros|grupos
//                                  X-CDV-Op. CSV de uma coluna para subir como
//                                  público personalizado na Meta: membros e
//                                  ex-membros (email, de membros.json) ou quem
//                                  está nos grupos do Clube (phone, sem nossas
//                                  contas nem administradores). Só painel=cdv:
//                                  as listas da Tica vêm do baileys-server
//                                  (GET /grupos/membros/publicos). Nunca registra
//                                  e-mail nem telefone em log.
//
// A seção "Sugestões da semana" da tela lê `semana` de cada painel em
// anuncios-meta.json (escrito pela rotina de dados/anuncios/ROTINA.md).
//
// Cada painel recebe só a parte dele: o outro nunca vai na resposta.

const path = require('path');

const ARQUIVO = 'anuncios-meta.json';
const ARQUIVO_DIARIO = 'anuncios/historico-diario.json';
const ARQUIVO_MAPA = 'anuncios/mapa.json';
const ARQUIVO_UI = path.join(__dirname, 'anuncios-ui.js');
const PAINEIS = ['cdv', 'tica'];
const LISTAS_CDV = ['ex-membros', 'grupos', 'membros'];
const FUSO_MS = -3 * 3600 * 1000;   // America/Sao_Paulo, -03:00 fixo
const TTL_MS = 60 * 1000;

function registrar(app, { ghGetJson, opAutorizado, tenantDaReq, coletarGruposCdv }) {
  let cache = null;   // { em, data }

  async function lerArquivo() {
    if (cache && Date.now() - cache.em < TTL_MS) return cache.data;
    const { data } = await ghGetJson(ARQUIVO, null);
    if (!data || typeof data !== 'object' || !data.paineis) throw new Error(`${ARQUIVO} ausente ou fora do formato`);
    cache = { em: Date.now(), data };
    return data;
  }

  let cacheDiario = null;   // { em, historico, mapa }
  async function lerDiario() {
    if (cacheDiario && Date.now() - cacheDiario.em < TTL_MS) return cacheDiario;
    const [h, m] = await Promise.all([ghGetJson(ARQUIVO_DIARIO, null), ghGetJson(ARQUIVO_MAPA, null)]);
    const historico = (h && Array.isArray(h.data)) ? h.data : [];
    const mapa = (m && m.data && typeof m.data === 'object') ? m.data : {};
    cacheDiario = { em: Date.now(), historico, mapa };
    return cacheDiario;
  }

  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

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

  app.get('/anuncios/diario', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const painel = String(req.query.painel || '');
    if (painel !== 'tica') return res.status(400).json({ ok: false, erro: 'painel inválido (use tica)' });
    const n = Math.min(120, Math.max(1, parseInt(req.query.dias, 10) || 90));
    try {
      // opAutorizado responde 401 sozinho: só entra nele quem mandou X-CDV-Op.
      if (req.headers['x-cdv-op']) { if (!opAutorizado(req, res)) return; }
      else if (!(await ticaAutorizado(req, res))) return;

      const { historico, mapa } = await lerDiario();
      const dias = historico
        .filter(r => r && typeof r.dia === 'string' && r.tica && typeof r.tica === 'object')
        .map(r => {
          const itens = {};
          for (const [id, it] of Object.entries(r.tica.itens || {})) {
            if (!it || typeof it !== 'object') continue;
            itens[id] = { gasto: num(it.gasto), entradas: num(it.entradas) };
          }
          return { dia: r.dia, gasto: num(r.tica.gasto), entradas: num(r.tica.entradas), itens };
        })
        .sort((a, b) => a.dia.localeCompare(b.dia))
        .slice(-n);

      const conjuntos = (mapa.tica && mapa.tica.conjuntos && typeof mapa.tica.conjuntos === 'object') ? mapa.tica.conjuntos : {};

      const nomes = {};
      const arq = await lerArquivo();
      const pt = (arq.paineis && arq.paineis.tica) || {};
      const lista = [].concat(Array.isArray(pt.historico) ? pt.historico : [], Array.isArray(pt.itens) ? pt.itens : []);
      for (const it of lista) {
        if (it && it.id != null && it.nome) nomes[String(it.id)] = String(it.nome);
      }

      res.json({ ok: true, dias, conjuntos, nomes });
    } catch (e) {
      console.error('[anuncios/diario]', e.message);
      res.status(503).json({ ok: false, erro: 'Os dados dos anúncios não estão disponíveis agora. Tente de novo em instantes.' });
    }
  });

  // ── Públicos para subir na Meta (CSV) ──────────────────────────────────────
  function emailLimpo(v) { return String(v || '').toLowerCase().replace(/\s+/g, ''); }

  async function listaEmails(lista) {
    const { data } = await ghGetJson('membros.json', null);
    const membros = data && Array.isArray(data.membros) ? data.membros : null;
    if (!membros) throw new Error('membros.json ausente ou fora do formato');
    const ativos = new Set();
    const outros = new Set();
    for (const m of membros) {
      if (!m) continue;
      const e = emailLimpo(m.email);
      if (!e.includes('@')) continue;
      if (m.status === 'ativo') ativos.add(e); else outros.add(e);
    }
    if (lista === 'membros') return [...ativos];
    return [...outros].filter(e => !ativos.has(e));
  }

  async function listaTelefones() {
    if (typeof coletarGruposCdv !== 'function') throw new Error('coletarGruposCdv indisponível');
    const bruto = await coletarGruposCdv(false);
    const casa = new Set((bruto && bruto.contas) || []);
    const tels = new Set();
    for (const g of ((bruto && bruto.grupos) || [])) {
      for (const m of (g.membros || [])) {
        if (!m || m.conta || m.admin) continue;
        const t = String(m.telefone || '').replace(/\D/g, '');
        if (!t || casa.has(t)) continue;
        tels.add(t);
      }
    }
    return [...tels];
  }

  app.get('/anuncios/publico', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const painel = String(req.query.painel || '');
    const lista = String(req.query.lista || '');
    if (painel !== 'cdv') {
      return res.status(400).json({ ok: false, erro: 'Só painel=cdv. As listas da Tica vêm do servidor do WhatsApp (GET /grupos/membros/publicos).' });
    }
    if (!opAutorizado(req, res)) return;
    if (!LISTAS_CDV.includes(lista)) {
      return res.status(400).json({ ok: false, erro: 'lista inválida (use ' + LISTAS_CDV.join(', ') + ')' });
    }
    try {
      const valores = lista === 'grupos' ? await listaTelefones() : await listaEmails(lista);
      valores.sort();
      const cab = lista === 'grupos' ? 'phone' : 'email';
      const dia = new Date(Date.now() + FUSO_MS).toISOString().slice(0, 10);
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="cdv-${lista}-${dia}.csv"`);
      res.set('X-Total', String(valores.length));
      res.set('Access-Control-Expose-Headers', 'X-Total, Content-Disposition');
      res.send([cab].concat(valores).join('\n') + '\n');
    } catch (e) {
      console.error('[anuncios/publico]', e.message);
      res.status(503).json({ ok: false, erro: 'A lista não está disponível agora. Tente de novo em instantes.' });
    }
  });
}

module.exports = { registrar };
