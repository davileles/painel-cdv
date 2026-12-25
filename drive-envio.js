'use strict';
// ── Envio de arquivos grandes ao Google Drive (drive-envio.js, desde 25/12/2026) ──
// Abre um envio retomável no Drive, só dentro da pasta "Conteúdo 10x", e devolve o endereço temporário do
// Google. O arquivo NÃO passa pelo proxy: quem chamou faz o PUT direto nesse endereço (vale 7 dias).
//
// Rotas de serviço (header X-CDV-Drive = DRIVE_ENVIO_KEY, 24 caracteres ou mais):
//   POST /drive/envio       { pastaId, nome, mimeType, bytes }   arquivo novo; nome repetido na pasta → 409
//   POST /drive/substituir  { arquivoId, mimeType, bytes }       nova versão de um arquivo, com o mesmo id
//   GET  /drive/conferir/:id   tamanho e sha256 do arquivo, para conferir depois do PUT
//   GET  /drive/status         o que está configurado (sim/não) e se a autorização do Google funciona
// Rotas do dono, no navegador (só funcionam enquanto DRIVE_REFRESH_TOKEN não existe):
//   GET  /drive/autorizar → tela do Google → GET /drive/retorno, que mostra uma vez o token de renovação.
//
// Variáveis: DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_REFRESH_TOKEN, DRIVE_ENVIO_KEY (e DRIVE_REDIRECT_URI, opcional).
// Regras: nada aqui apaga, compartilha, move, renomeia ou lista arquivos. Token, segredo, chave, code, state e
// endereço de envio nunca vão para o log. Este repositório é público: nenhum segredo no código.

const crypto = require('crypto');

const PASTA_RAIZ = '1Ml7MNb73QTcX_a4DNh2CGYFYnfkNyCUu';   // "Conteúdo 10x" (é só um id, não é segredo)
const RETORNO = process.env.DRIVE_REDIRECT_URI || 'https://cdv-proxy-production.up.railway.app/drive/retorno';
const ESCOPO = 'https://www.googleapis.com/auth/drive';
const URL_TOKEN = 'https://oauth2.googleapis.com/token';
const URL_API = 'https://www.googleapis.com/drive/v3';
const URL_ENVIO = 'https://www.googleapis.com/upload/drive/v3/files';
const TIPO_PASTA = 'application/vnd.google-apps.folder';
const CAMPOS_ENVIO = 'id,name,size,sha256Checksum,mimeType,parents';
const MAX_BYTES = 2 * 1024 ** 3;
const MAX_NIVEIS = 12;
const MAX_POR_HORA = 2000;
const MIN_CHAVE = 24;
const TIMEOUT_MS = 20 * 1000;
const CACHE_PASTA_MS = 10 * 60 * 1000;
const STATE_MS = 10 * 60 * 1000;
const COOKIE = 'cdv_drive_state';
const VARIAVEIS = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET', 'DRIVE_REFRESH_TOKEN', 'DRIVE_ENVIO_KEY'];

const env = (nome) => String(process.env[nome] || '').trim();
const chaveConfigurada = () => env('DRIVE_ENVIO_KEY').length >= MIN_CHAVE;
const faltando = () => VARIAVEIS.filter((v) => (v === 'DRIVE_ENVIO_KEY' ? !chaveConfigurada() : !env(v)));
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest();
const ehTipoGoogle = (m) => /^application\/vnd\.google-apps(\.|$)/i.test(String(m || ''));

// Motivo curto para log e resposta: sem endereço e com no máximo 200 caracteres.
const curto = (v) => String(v || 'sem detalhe').replace(/https?:\/\/\S+/gi, '[endereço]').replace(/\s+/g, ' ').slice(0, 200);
const escaparHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Texto dentro de aspas simples na consulta (q) do Drive.
function escaparQ(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

function chaveValida(req) {
  const recebida = req.headers['x-cdv-drive'];
  if (!recebida || !chaveConfigurada()) return false;
  return crypto.timingSafeEqual(sha256(recebida), sha256(env('DRIVE_ENVIO_KEY')));
}

// ── Validações: null quando está certo, ou o motivo da recusa ──
function validarId(v, campo) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{10,100}$/.test(v) ? null : `${campo} inválido`;
}
function validarNome(v) {
  const nome = typeof v === 'string' ? v.trim() : '';
  if (!nome || nome.length > 150) return 'nome precisa ter de 1 a 150 caracteres';
  if (/[/\\\u0000-\u001f\u007f-\u009f]/.test(nome) || nome === '.' || nome === '..') return 'nome inválido: sem barras nem caracteres de controle';
  return null;
}
function validarConteudo(c) {
  const m = c.mimeType;
  if (typeof m !== 'string' || m.length > 100 || !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(m)) return 'mimeType inválido';
  if (ehTipoGoogle(m)) return 'mimeType do Google (pasta, atalho, documento) não é aceito';
  if (!Number.isSafeInteger(c.bytes) || c.bytes < 1 || c.bytes > MAX_BYTES) return `bytes precisa ser um inteiro de 1 a ${MAX_BYTES} (2 GB)`;
  return null;
}
function validarEnvio(corpo) {
  const c = corpo || {};
  return validarId(c.pastaId, 'pastaId') || validarNome(c.nome) || validarConteudo(c);
}
function validarSubstituir(corpo) {
  const c = corpo || {};
  return validarId(c.arquivoId, 'arquivoId') || validarConteudo(c);
}

// ── state do OAuth: "<ts>.<nonce>.<assinatura>", preso ao navegador pelo nonce do cookie ──
function assinarState(nonce, ts, segredo) {
  const base = `${ts}.${nonce}`;
  return `${base}.${crypto.createHmac('sha256', segredo).update(base).digest('hex')}`;
}
function conferirState(state, nonceDoCookie, segredo, agora) {
  const m = /^(\d{10,16})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(String(state || ''));
  if (!m || !nonceDoCookie || !segredo) return false;
  const esperado = assinarState(m[2], m[1], segredo);
  if (!crypto.timingSafeEqual(sha256(m[0]), sha256(esperado))) return false;
  const idade = agora - Number(m[1]);
  return idade >= 0 && idade <= STATE_MS && crypto.timingSafeEqual(sha256(m[2]), sha256(nonceDoCookie));
}
function lerCookie(req, nome) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nome) return parte.slice(i + 1).trim();
  }
  return '';
}

class ErroGoogle extends Error {
  constructor(status, motivo, codigo) {
    super(curto(motivo));
    this.status = status;   // 0 = o Google não respondeu
    this.codigo = codigo || '';
  }
}

function pagina(res, status, titulo, corpo) {
  res.status(status).send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escaparHtml(titulo)}</title>
<style>
body{font:17px/1.5 system-ui,sans-serif;max-width:640px;margin:0 auto;padding:24px 18px;color:#1c2333;background:#fff}
h1{font-size:22px}textarea{width:100%;box-sizing:border-box;height:120px;font:14px monospace;padding:10px}
button{font:600 17px system-ui,sans-serif;padding:12px 22px;margin:10px 0;border:0;border-radius:8px;background:#1c2333;color:#fff}
.ok{color:#14713d}.erro{color:#b3261e;font-weight:600}
</style></head><body><h1>${escaparHtml(titulo)}</h1>
${corpo}
</body></html>`);
}
const paragrafo = (texto, classe) => `<p${classe ? ` class="${classe}"` : ''}>${escaparHtml(texto)}</p>`;

function registrar(app, { fetch }) {
  let token = null;                  // { valor, expira, refresh }
  const pastasDentro = new Map();    // id da pasta → até quando vale o "está dentro"
  let aberturas = [];                // horários das aberturas da última hora

  // Chamada ao Google. Falha (rede ou HTTP) vira ErroGoogle; nada do pedido entra na mensagem.
  async function chamar(url, opcoes) {
    let r;
    try { r = await fetch(url, Object.assign({ timeout: TIMEOUT_MS }, opcoes)); }
    catch (e) { throw new ErroGoogle(0, `sem resposta (${e.code || e.type || 'rede'})`); }
    if (r.ok) return r;
    const c = await r.json().catch(() => null);
    const erro = c && c.error;
    if (erro && typeof erro === 'object') throw new ErroGoogle(r.status, erro.message, erro.status);
    throw new ErroGoogle(r.status, erro, erro);
  }
  async function lerJson(r) {
    try { return await r.json(); }
    catch (e) { throw new ErroGoogle(r.status, 'resposta ilegível'); }
  }
  const pedirToken = async (campos) => lerJson(await chamar(URL_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(campos).toString(),
  }));

  async function tokenDeAcesso() {
    const refresh = env('DRIVE_REFRESH_TOKEN');
    if (token && token.refresh === refresh && Date.now() < token.expira) return token.valor;
    token = null;
    const d = await pedirToken({
      client_id: env('DRIVE_CLIENT_ID'), client_secret: env('DRIVE_CLIENT_SECRET'),
      refresh_token: refresh, grant_type: 'refresh_token',
    });
    if (!d.access_token) throw new ErroGoogle(200, 'resposta sem token de acesso');
    token = { valor: d.access_token, refresh, expira: Date.now() + (Number(d.expires_in || 0) - 60) * 1000 };
    return token.valor;
  }

  async function chamarDrive(url, opcoes, acesso) {
    const o = opcoes || {};
    const valor = acesso || await tokenDeAcesso();
    try {
      return await chamar(url, Object.assign({}, o, { headers: Object.assign({}, o.headers, { Authorization: `Bearer ${valor}` }) }));
    } catch (e) {
      if (e.status === 401 && !acesso) token = null;   // token recusado: o próximo pedido busca outro
      throw e;
    }
  }

  // Dados de um arquivo ou pasta; null se não existe (ou a conta não enxerga).
  async function meta(id, acesso) {
    const campos = 'id,name,mimeType,parents,trashed,size,sha256Checksum,modifiedTime';
    try { return await lerJson(await chamarDrive(`${URL_API}/files/${encodeURIComponent(id)}?fields=${campos}&supportsAllDrives=true`, null, acesso)); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }

  // Sobe pelas pastas até achar a "Conteúdo 10x". Só o "sim" fica em cache, e só para pastas.
  async function dentroDaRaiz(id) {
    const pastas = [];
    let atual = id;
    for (let nivel = 0; atual && nivel <= MAX_NIVEIS; nivel++) {
      let achou = pastasDentro.get(atual) > Date.now();
      if (!achou) {
        const m = await meta(atual);
        if (!m || m.trashed) return false;
        if (m.mimeType === TIPO_PASTA) pastas.push(atual);
        achou = atual === PASTA_RAIZ;
        if (!achou) atual = Array.isArray(m.parents) ? m.parents[0] : null;
      }
      if (achou) {
        for (const p of pastas) pastasDentro.set(p, Date.now() + CACHE_PASTA_MS);
        return true;
      }
    }
    return false;
  }

  function dentroDoLimite() {
    const agora = Date.now();
    aberturas = aberturas.filter((t) => agora - t < 3600 * 1000);
    if (aberturas.length >= MAX_POR_HORA) return false;
    aberturas.push(agora);
    return true;
  }

  // Abre a sessão no Google e devolve o endereço temporário do PUT.
  async function abrirSessao(metodo, url, corpo, { mimeType, bytes }) {
    const r = await chamarDrive(`${url}?uploadType=resumable&supportsAllDrives=true&fields=${CAMPOS_ENVIO}`, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(bytes),
      },
      body: JSON.stringify(corpo),
    });
    const endereco = r.headers.get('location');
    if (!endereco) throw new ErroGoogle(r.status, 'resposta sem o endereço de envio');
    return { ok: true, enderecoEnvio: endereco, metodo: 'PUT', bytes, mimeType, validadeDias: 7 };
  }

  const recusar = (res, status, erro, extra) => res.status(status).json(Object.assign({ ok: false, erro }, extra));
  function registrarFalha(rota, e) {
    const google = e instanceof ErroGoogle;
    console.error(`[Drive] ${rota}: ${google ? e.status || 'sem resposta' : 'erro interno'} ${curto(e.message)}`);
    return google;
  }

  // Rota de serviço: configuração (503), chave (401) e tratamento de erro num lugar só.
  const servico = (rota, faltam, tratar) => async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const f = faltam();
      if (f.length) return recusar(res, 503, 'Envio ao Drive não configurado', { faltam: f });
      if (!chaveValida(req)) return recusar(res, 401, 'não autorizado');
      await tratar(req, res);
    } catch (e) {
      if (!registrarFalha(rota, e)) return recusar(res, 500, 'Erro interno no envio ao Drive');
      if (e.codigo === 'invalid_grant') return recusar(res, 502, 'Autorização do Drive vencida ou revogada: apagar DRIVE_REFRESH_TOKEN e abrir /drive/autorizar');
      recusar(res, 502, 'Falha no Google Drive', { status: e.status, motivo: e.message });
    }
  };

  app.post('/drive/envio', servico('/drive/envio', faltando, async (req, res) => {
    const erro = validarEnvio(req.body);
    if (erro) return recusar(res, 400, erro);
    if (!dentroDoLimite()) return recusar(res, 429, `Limite de ${MAX_POR_HORA} envios por hora atingido`);
    const { pastaId, mimeType, bytes } = req.body, nome = req.body.nome.trim();
    const pasta = await meta(pastaId);
    if (!pasta) return recusar(res, 404, 'Pasta não encontrada');
    if (pasta.mimeType !== TIPO_PASTA) return recusar(res, 400, 'pastaId não é uma pasta');
    if (pasta.trashed || !await dentroDaRaiz(pastaId)) return recusar(res, 403, 'Pasta fora da "Conteúdo 10x"');
    const q = encodeURIComponent(`'${pastaId}' in parents and name = '${escaparQ(nome)}' and trashed = false`);
    const achados = await lerJson(await chamarDrive(`${URL_API}/files?q=${q}&fields=files(id,name,size)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`));
    const igual = Array.isArray(achados.files) && achados.files[0];
    if (igual) return recusar(res, 409, 'Já existe um arquivo com esse nome na pasta', { arquivoId: igual.id });
    res.json(await abrirSessao('POST', URL_ENVIO, { name: nome, parents: [pastaId] }, { mimeType, bytes }));
  }));

  app.post('/drive/substituir', servico('/drive/substituir', faltando, async (req, res) => {
    const erro = validarSubstituir(req.body);
    if (erro) return recusar(res, 400, erro);
    if (!dentroDoLimite()) return recusar(res, 429, `Limite de ${MAX_POR_HORA} envios por hora atingido`);
    const { arquivoId, mimeType, bytes } = req.body;
    const arquivo = await meta(arquivoId);
    if (!arquivo) return recusar(res, 404, 'Arquivo não encontrado');
    if (ehTipoGoogle(arquivo.mimeType)) return recusar(res, 400, 'Pasta ou documento do Google não pode ser substituído');
    if (arquivo.trashed) return recusar(res, 400, 'O arquivo está na lixeira');
    if (!await dentroDaRaiz(arquivoId)) return recusar(res, 403, 'Arquivo fora da "Conteúdo 10x"');
    const sessao = await abrirSessao('PATCH', `${URL_ENVIO}/${encodeURIComponent(arquivoId)}`, {}, { mimeType, bytes });
    res.json(Object.assign(sessao, { arquivoId, nome: arquivo.name }));
  }));

  app.get('/drive/conferir/:id', servico('/drive/conferir', faltando, async (req, res) => {
    const erro = validarId(req.params.id, 'id');
    if (erro) return recusar(res, 400, erro);
    const a = await meta(req.params.id);
    if (!a) return recusar(res, 404, 'Arquivo não encontrado');
    if (a.trashed || !await dentroDaRaiz(a.id)) return recusar(res, 403, 'Arquivo fora da "Conteúdo 10x"');
    res.json({
      ok: true,
      arquivo: {
        id: a.id, nome: a.name, mimeType: a.mimeType, bytes: a.size == null ? null : Number(a.size),
        sha256: a.sha256Checksum || null, modificadoEm: a.modifiedTime, pastaId: (a.parents || [])[0] || null,
      },
    });
  }));

  app.get('/drive/status', servico('/drive/status', () => (chaveConfigurada() ? [] : ['DRIVE_ENVIO_KEY']), async (req, res) => {
    const configurado = { clientId: !!env('DRIVE_CLIENT_ID'), clientSecret: !!env('DRIVE_CLIENT_SECRET'), refreshToken: !!env('DRIVE_REFRESH_TOKEN') };
    let situacao = 'sem-token';
    if (configurado.refreshToken) {
      try { await tokenDeAcesso(); situacao = 'ok'; }
      catch (e) { registrarFalha('/drive/status', e); situacao = 'falhou'; }
    }
    res.json({ ok: true, configurado, retorno: RETORNO, pastaRaiz: PASTA_RAIZ, token: situacao });
  }));

  // Páginas do dono: sem chave, mas só enquanto não existe autorização gravada.
  const paginaDoDono = (rota, tratar) => async (req, res) => {
    try {
      res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Type': 'text/html; charset=utf-8' });
      const f = ['DRIVE_CLIENT_ID', 'DRIVE_CLIENT_SECRET'].filter((v) => !env(v));
      if (f.length) return pagina(res, 503, 'Drive não configurado', paragrafo(`Falta no Railway: ${f.join(', ')}.`));
      if (env('DRIVE_REFRESH_TOKEN')) return pagina(res, 409, 'O Drive já está autorizado', paragrafo('Para autorizar de novo, apague a variável DRIVE_REFRESH_TOKEN no Railway e abra /drive/autorizar outra vez.'));
      await tratar(req, res);
    } catch (e) {
      registrarFalha(rota, e);
      pagina(res, 502, 'Não deu certo', paragrafo(`O Google recusou ou não respondeu: ${curto(e.message)}. Abra /drive/autorizar de novo.`, 'erro'));
    }
  };

  app.get('/drive/autorizar', paginaDoDono('/drive/autorizar', async (req, res) => {
    const nonce = crypto.randomBytes(16).toString('hex');
    res.set('Set-Cookie', `${COOKIE}=${nonce}; Max-Age=${STATE_MS / 1000}; Path=/drive; HttpOnly; Secure; SameSite=Lax`);
    res.redirect(302, 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
      client_id: env('DRIVE_CLIENT_ID'), redirect_uri: RETORNO, response_type: 'code', scope: ESCOPO,
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false',
      state: assinarState(nonce, Date.now(), env('DRIVE_CLIENT_SECRET')),
    }));
  }));

  app.get('/drive/retorno', paginaDoDono('/drive/retorno', async (req, res) => {
    if (req.query.error) return pagina(res, 400, 'Autorização não concluída', paragrafo(`O Google respondeu: ${curto(req.query.error)}. Abra /drive/autorizar de novo.`, 'erro'));
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code || !conferirState(req.query.state, lerCookie(req, COOKIE), env('DRIVE_CLIENT_SECRET'), Date.now())) {
      return pagina(res, 400, 'Pedido vencido ou inválido', paragrafo('Pedido vencido ou inválido, abra /drive/autorizar de novo.', 'erro'));
    }
    res.set('Set-Cookie', `${COOKIE}=; Max-Age=0; Path=/drive; HttpOnly; Secure; SameSite=Lax`);
    const d = await pedirToken({
      code, client_id: env('DRIVE_CLIENT_ID'), client_secret: env('DRIVE_CLIENT_SECRET'),
      redirect_uri: RETORNO, grant_type: 'authorization_code',
    });
    if (!d.refresh_token) {
      return pagina(res, 502, 'O Google não mandou o token de renovação', paragrafo('Remova o acesso deste aplicativo em myaccount.google.com/permissions e abra /drive/autorizar de novo.', 'erro'));
    }

    // Conferências: se falharem, o token aparece do mesmo jeito; só muda o aviso.
    let conta = 'não deu para conferir a conta';
    let aviso = paragrafo('Não deu para conferir a pasta "Conteúdo 10x" agora.', 'erro');
    try {
      const sobre = await lerJson(await chamarDrive(`${URL_API}/about?fields=user(emailAddress,displayName)`, null, d.access_token));
      const u = sobre.user || {};
      if (u.emailAddress) conta = u.displayName ? `${u.displayName} (${u.emailAddress})` : u.emailAddress;
    } catch (e) { registrarFalha('/drive/retorno (conta)', e); }
    try {
      const raiz = await meta(PASTA_RAIZ, d.access_token);
      aviso = raiz && !raiz.trashed
        ? paragrafo('✓ Pasta "Conteúdo 10x" encontrada com esta conta.', 'ok')
        : paragrafo('Esta conta não enxerga a pasta, autorize com a conta certa.', 'erro');
    } catch (e) { registrarFalha('/drive/retorno (pasta)', e); }

    pagina(res, 200, 'Drive autorizado', `${paragrafo(`Conta Google: ${conta}`)}
${aviso}
<textarea id="t" readonly>${escaparHtml(d.refresh_token)}</textarea>
<button type="button" id="b">Copiar</button>
${paragrafo('Cole este valor na variável DRIVE_REFRESH_TOKEN do serviço do proxy no Railway. Ele aparece só desta vez.')}
<script>
document.getElementById('b').onclick = function () {
  var b = this, t = document.getElementById('t');
  t.focus(); t.select();
  function pronto() { b.textContent = 'Copiado'; }
  function reserva() { if (document.execCommand('copy')) pronto(); }
  if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(pronto, reserva); else reserva();
};
</script>`);
  }));

  return { dentroDaRaiz, tokenDeAcesso };
}

module.exports = { registrar, validarEnvio, validarSubstituir, assinarState, conferirState, escaparQ, chaveValida, PASTA_RAIZ, MAX_BYTES };
