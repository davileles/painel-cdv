'use strict';
// ── REPASSE DO WHATSAPP PARA O CONCIERGE (28/12/2026) ─────────────────────────
// O painel, o lembrete-voo.js e a extensão do concierge não têm credencial do
// baileys-server. Eles chamam estas rotas e o proxy repassa com a chave de
// operador. O destino é SEMPRE o BAILEYS_URL da env, nunca um endereço vindo do
// cliente ou de configuração.
//
// Autenticação: o filtro de /concierge/* do index.js (X-CDV-Auth ou
// X-CDV-Servico; X-CDV-Robo só em /concierge/checkin/*). Registrar DEPOIS dele.
// Teste sem rede: node scripts/teste-concierge-wa.js
const { PassThrough } = require('stream');

const RE_CONTA = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const MAX_MULTIPART = 25 * 1024 * 1024;
const TEMPO_CURTO = 30 * 1000;    // leituras e conectar conta
const TEMPO_ENVIO = 150 * 1000;   // o baileys pode levar até ~130 s num envio em grupo

function registrar(app, dep) {
  const { fetch, cabecalhosBaileys } = dep;
  const base = String(dep.BAILEYS_URL || '').replace(/\/+$/, '');

  // Chama o baileys e devolve o status do repasse. Só vão os cabeçalhos montados
  // aqui: nada do pedido original (credencial, cookie) segue adiante.
  async function repassar(req, res, caminho, { metodo = 'GET', cabecalhos, corpo, tempo = TEMPO_CURTO } = {}) {
    const ctl = new AbortController();
    const relogio = setTimeout(() => ctl.abort(), tempo);
    // Cliente que cai no meio do upload: solta também o pedido ao baileys.
    const cancelar = () => ctl.abort();
    const ehFluxo = !!corpo && typeof corpo.pipe === 'function';
    if (ehFluxo) req.once('aborted', cancelar);
    try {
      const r = await fetch(base + caminho, {
        method: metodo,
        headers: cabecalhosBaileys(base, cabecalhos),
        body: corpo,
        redirect: 'manual',
        signal: ctl.signal,
      });
      const dados = await r.buffer();
      const tipo = r.headers.get('content-type');
      res.status(r.status);
      if (tipo) res.setHeader('Content-Type', tipo);
      res.end(dados);
      return r.status;
    } catch (e) {
      console.error('[concierge-wa]', metodo, caminho.split('?')[0], e.message);
      res.status(502).json({ ok: false, erro: 'servidor do WhatsApp indisponível' });
      return 502;
    } finally {
      clearTimeout(relogio);
      if (ehFluxo) req.removeListener('aborted', cancelar);
    }
  }

  function repassarJson(req, res, caminho, tempo) {
    return repassar(req, res, caminho, {
      metodo: 'POST', cabecalhos: { 'Content-Type': 'application/json' },
      corpo: JSON.stringify(req.body || {}), tempo,
    });
  }

  function registrarEnvio(res, status) {
    const l = res.locals || {};
    const quem = l.conciergeEmail ? 'sessao' : l.conciergeServico ? 'servico' : l.conciergeRobo ? 'robo' : '?';
    console.log(`[concierge-wa] enviar por ${quem} status ${status}`);
  }

  const enviarJson = (caminho) => async (req, res) => {
    registrarEnvio(res, await repassarJson(req, res, caminho, TEMPO_ENVIO));
  };

  // Imagem e arquivo: o painel e a extensão mandam JSON com base64 (já lido pelo
  // express.json, até 20 MB); multipart é repassado em fluxo.
  const enviarMultipart = (caminho) => async (req, res) => {
    const tipo = String(req.headers['content-type'] || '');
    if (/^application\/json\b/i.test(tipo)) {
      return registrarEnvio(res, await repassarJson(req, res, caminho, TEMPO_ENVIO));
    }
    if (!/^multipart\/form-data\b/i.test(tipo)) {
      return res.status(400).json({ ok: false, erro: 'envie o arquivo em JSON (base64) ou multipart/form-data' });
    }
    const tamanho = req.headers['content-length'];
    if (Number(tamanho) > MAX_MULTIPART) {
      return res.status(413).json({ ok: false, erro: 'arquivo acima de 25 MB' });
    }
    const cabecalhos = { 'Content-Type': tipo };
    if (tamanho) cabecalhos['Content-Length'] = tamanho;
    // Passa por um fluxo do meio: no tempo esgotado o node-fetch destrói o corpo
    // que recebeu e, se fosse o próprio req, a resposta 502 não chegaria.
    const corpo = req.pipe(new PassThrough());
    registrarEnvio(res, await repassar(req, res, caminho, { metodo: 'POST', cabecalhos, corpo, tempo: TEMPO_ENVIO }));
  };

  // Valida o :id e devolve o começo do caminho, ou responde 400 e devolve null.
  function caminhoConta(req, res) {
    const id = String(req.params.id || '');
    if (RE_CONTA.test(id)) return '/contas/' + id;
    res.status(400).json({ ok: false, erro: 'conta inválida' });
    return null;
  }

  app.get('/concierge/wa/status', (req, res) => repassar(req, res, '/status'));
  app.get('/concierge/wa/grupos', (req, res) => {
    const url = String(req.originalUrl || req.url || '');
    const i = url.indexOf('?');
    return repassar(req, res, '/grupos' + (i >= 0 ? url.slice(i) : ''));
  });
  app.get('/concierge/wa/contas', (req, res) => repassar(req, res, '/contas'));
  app.post('/concierge/wa/contas/:id/conectar', (req, res) => {
    const c = caminhoConta(req, res);
    return c && repassarJson(req, res, c + '/conectar', TEMPO_CURTO);
  });
  app.get('/concierge/wa/contas/:id/qr', (req, res) => {
    const c = caminhoConta(req, res);
    return c && repassar(req, res, c + '/qr');
  });

  app.post('/concierge/wa/enviar', enviarJson('/enviar'));
  app.post('/concierge/wa/enviar-imagem', enviarMultipart('/enviar-imagem'));
  app.post('/concierge/wa/enviar-arquivo', enviarMultipart('/enviar-arquivo'));

  // Robô de check-in da extensão (X-CDV-Robo só vale neste prefixo).
  app.post('/concierge/checkin/enviar', enviarJson('/enviar'));
  app.post('/concierge/checkin/enviar-arquivo', enviarMultipart('/enviar-arquivo'));
}

module.exports = { registrar, MAX_MULTIPART };
