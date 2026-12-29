// CDV Proxy — redeploy 2026-07-12 env-dev
const express = require('express');
const fetch = require('node-fetch');
const crypto = require('crypto');
const zlib = require('zlib');
const { caminhoAuth, criarLimitador, fetchExterno } = require('./seguranca-http');

const app = express();
const PORT = process.env.PORT || 3000;
const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPO = process.env.GITHUB_REPO || 'davileles/cdv-compras-bonificadas';

// ── Separação de dados sensíveis ─────────────────────────────────────────────
// Arquivos com dados pessoais devem viver em repositório PRIVADO. O repo de
// código (painel-cdv) precisa continuar público porque serve o GitHub Pages.
// Enquanto GITHUB_REPO_DADOS não estiver definido no Railway, tudo continua
// lendo/escrevendo em GITHUB_REPO — comportamento idêntico ao atual.
const GITHUB_REPO_DADOS = process.env.GITHUB_REPO_DADOS || GITHUB_REPO;
// Dados do Tica Promos vivem em repo privado proprio. Regra por PREFIXO
// de path (tsp/...), nao por lista de nomes: qualquer arquivo novo do TSP cai
// no lugar certo sem precisar editar codigo.
// O repo de dados foi renomeado de `cdv-tsp-dados` para `dados`. O GitHub
// responde 301 no nome antigo — fetch segue o redirect, https.get NAO. Para nao
// depender disso (nem da env do Railway estar atualizada), o nome legado e
// normalizado aqui, num unico ponto.
const GITHUB_REPO_TSP = (function () {
  const v = String(process.env.GITHUB_REPO_TSP || '').trim() || 'davileles/dados';
  return v === 'davileles/cdv-tsp-dados' ? 'davileles/dados' : v;
})();
// Contas do Edificio Castanheiras: dado pessoal de moradores (nome, apto,
// pagamentos). Vive no mesmo repo PRIVADO, sob o prefixo castanheiras/.
const GITHUB_REPO_CASTANHEIRAS = GITHUB_REPO_TSP;

// FASE 1 — arquivos tocados APENAS pelo proxy. Migração sem efeito colateral.
const ARQUIVOS_SENSIVEIS = new Set([
  'membros.json',
  'perfis.json',
  'cartoes.json',
  'assinaturas.json',
  'desejos.json',
  // Base das campanhas de WhatsApp: nome, telefone e e-mail de gente real.
  // Nunca pode viver no painel-cdv, que e publico por servir o GitHub Pages.
  'campanhas.json',
  // Indice de roteiros por membro (e-mail + slug): dado pessoal, repo privado.
  'roteiros-membros.json',
  // Log dos payloads recebidos da Hubla (e-mail/nome de membros): repo privado.
  'hubla-webhooks-log.json',
  // Gestão de Milhas dos membros (e-mail + saldos). Até 13/10/2026 vivia no
  // painel-cdv público e era servido pelo Pages — migrado (ver MIGRAR_DO_PUBLICO).
  'milhas.json',
  // Pedidos de Planejamento Estratégico (e-mail, gastos, saldos, viagem): repo privado.
  'consultorias.json',
  // Assinaturas da Hubla (nome, e-mail, telefone, início/fim): repo privado.
  'hubla-assinaturas.json',
  // Vendas antigas da Hotmart (nome, contato, cidade): repo privado.
  'hotmart-vendas.json',
  // Tokens de usuário do Méliuz (access + refresh rotacionado): repo privado.
  'meliuz-token.json',
  // Celulares dos membros (chave do Face ID/digital em hash + token de push): repo privado.
  'dispositivos.json',
  // Alertas pessoais de passagem e de transferência bonificada (e-mail): repo privado.
  'alertas-membros.json',
  // Exceções de acesso ao painel sem assinatura vigente (e-mail + justificativa): repo privado.
  'painel-excecoes.json',
  // Regras de quais ofertas da Hubla liberam o painel (decididas no gestor): repo privado.
  'painel-regras-acesso.json',
  // Remoção dos grupos pelo Tico (configuração + histórico com telefone/nome): repo privado.
  'grupos-remocao.json',
  // Avisos de renovação no WhatsApp (configuração + quem recebeu, com telefone/nome): repo privado.
  'renovacao-avisos.json',
  // Grupos do Clube: qual grupo do WhatsApp é cada produto e os grupos aposentados: repo privado.
  'grupos-clube.json',
  // Último relatório do Apps Script do Google Contatos (nomes e telefones de alunos): repo privado.
  'contatos-sync.json',
  // Alertas de compra bonificada dos membros (e-mail + parceiro + meta): repo privado
  // desde 14/11/2026. O coletar.js lê e consome por /alertas-compra (membro-app.js).
  'alertas.json',
  // Registro das exclusões de conta feitas pelo app (para cancelar na Hubla): repo privado.
  'exclusoes-conta.json',
  // Notas fiscais (NFS-e Nacional): CPF/nome/e-mail dos compradores + XML das notas: repo privado.
  'notas-fiscais.json',
  // Anúncios da Meta (gasto, resultado e análise por anúncio): repo privado.
  'anuncios-meta.json',
  // Gasto/entradas por dia e por conjunto (rotina diária) e mapa conjunto da Meta -> item: repo privado.
  'anuncios/historico-diario.json',
  'anuncios/mapa.json',
  // Marcas do plano de ação dos anúncios (gravadas pela tela via POST /anuncios/plano): repo privado.
  'anuncios/plano-marcas.json',
]);
// Arquivos que saíram do painel-cdv: na 1ª leitura sem cópia no repo de dados,
// o proxy copia a versão do repo público para lá (uma vez por arquivo).
const MIGRAR_DO_PUBLICO = new Set(['milhas.json', 'alertas.json']);
const _migracoesEmCurso = new Map();
// Migra já no boot, sem esperar o primeiro membro abrir a Gestão de Milhas.
setTimeout(() => {
  for (const f of MIGRAR_DO_PUBLICO) {
    ghGetJson(f, null).then(r => console.log(`[migracao] ${f}: ${r && r.data ? 'ok no repo de dados' : 'sem dados'}`))
      .catch(e => console.error(`[migracao] ${f} falhou:`, e.message));
  }
}, 15000);
// 'passagens.json', 'historico.json', 'ofertas.json', 'lounges-db.json' não têm
// dado pessoal (são conteúdo do painel). 'milhas.json' TEM (Gestão de Milhas
// por e-mail) e foi migrado em 13/10/2026.
//
// 'alertas.json' (e-mail de membro) migrado em 14/11/2026: o coletar.js deixou
// de ler o arquivo do checkout e passou a usar GET /alertas-compra e
// POST /alertas-compra/consumir (X-CDV-Op), em membro-app.js.

// Caminho do arquivo dentro do repo onde ele mora (ver repoDoArquivo).
function caminhoNoRepo(filePath) {
  return String(filePath || '');
}

// Aceita tanto 'membros.json' quanto a variante dev 'membros-dev.json'
function repoDoArquivo(filePath) {
  const base = String(filePath || '').replace(/-dev\.json$/, '.json');
  if (base.startsWith('tsp/')) return GITHUB_REPO_TSP;
  if (base.startsWith('castanheiras/')) return GITHUB_REPO_CASTANHEIRAS;
  return ARQUIVOS_SENSIVEIS.has(base) ? GITHUB_REPO_DADOS : GITHUB_REPO;
}

const ALLOWED = ['comparemania.com.br', 'passageirodeprimeira.com', 'marketplace-api.web.bancointer.com.br', 'meliuz.com.br', 'topcashback.co.uk', 'topcashback.com'];

// ── Modo DEV ──────────────────────────────────────────────────────────────────
// Requisições com header "x-cdv-env: dev" lêem/escrevem arquivos *-dev.json
// Ex: milhas.json → milhas-dev.json, membros.json → membros-dev.json
// O middleware abaixo injeta req.isDevMode e sobrescreve ghGetJson/ghPutJson
// localmente via res.locals para não afetar o contexto de produção.
function devPath(filePath) {
  return filePath.replace(/\.json$/, '-dev.json');
}
app.use((req, res, next) => {
  res.locals.isDevMode = req.headers['x-cdv-env'] === 'dev';
  next();
});
function ghGetJsonDev(filePath, fallback, devMode) {
  return ghGetJson(devMode ? devPath(filePath) : filePath, fallback);
}
function ghPutJsonDev(filePath, jsonData, sha, message, devMode) {
  const path = devMode ? devPath(filePath) : filePath;
  const msg  = devMode ? `[DEV] ${message}` : message;
  return ghPutJson(path, jsonData, sha, msg);
}

app.use(express.json({ limit: '20mb' }));

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-TSP-Token, X-CDV-Env, X-CDV-Op, X-CDV-Auth, X-CDV-Servico, X-CDV-Robo, X-CDV-Portal, X-CDV-Membro, X-CDV-Roteiros, X-CDV-Balcao');
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

// ── AUTENTICAÇÃO DE ROTAS (membro, operador, concierge) ─────────────────────
// Até 13/10/2026 as rotas abaixo confiavam no e-mail vindo da URL/corpo e as de
// envio não pediam nada: sabendo o e-mail de um membro dava para ler e apagar a
// Gestão de Milhas dele, e qualquer um mandava texto no grupo de Ofertas.
//
// - Membro: /membros/verificar-codigo devolve um token HMAC (7 dias). O painel
//   manda em X-CDV-Membro; aqui o e-mail SAI DO TOKEN e sobrescreve o que vier
//   em req.query.email / req.body.email — os handlers continuam iguais.
//   O status 'ativo' em membros.json é revalidado (cache de 5 min).
// - Operador (envio/aprovação de ofertas, exclusão de passagem): X-CDV-Op =
//   CAMPANHAS_KEY (gestor-cdv, baileys, Actions) ou sessão de membro de ADMIN_EMAILS.
// - /ia/extrair-reserva: sessão do concierge (X-CDV-Auth) ou de membro.
// - POST /roteiros/publicar: sessão do concierge (livre), chave X-CDV-Roteiros
//   (= ROTEIROS_PUBLICAR_KEY, assistente de roteiros no Claude; livre, só esta
//   rota) ou de membro (só slug membro-*, e só o próprio roteiro).
const MEMBRO_SESSAO_TTL = 7 * 24 * 60 * 60 * 1000;
function membroSegredo() {
  const base = process.env.MEMBRO_SESSION_SECRET || process.env.CONCIERGE_SESSION_SECRET || process.env.GITHUB_TOKEN || '';
  if (!base) return null;
  return crypto.createHash('sha256').update('membro-sessao-v1|' + base).digest();
}
function assinarSessaoMembro(email) {
  const segredo = membroSegredo();
  if (!segredo) return null;
  const payload = Buffer.from(JSON.stringify({
    tipo: 'membro', email: String(email).toLowerCase().trim(), exp: Date.now() + MEMBRO_SESSAO_TTL,
  })).toString('base64url');
  return payload + '.' + crypto.createHmac('sha256', segredo).update(payload).digest('base64url');
}
function emailDoTokenMembro(token) {
  const segredo = membroSegredo();
  if (!segredo || !token) return null;
  const partes = String(token).split('.');
  if (partes.length !== 2) return null;
  const esperada = crypto.createHmac('sha256', segredo).update(partes[0]).digest();
  let recebida;
  try { recebida = Buffer.from(partes[1], 'base64url'); } catch (e) { return null; }
  if (recebida.length !== esperada.length || !crypto.timingSafeEqual(recebida, esperada)) return null;
  let dados;
  try { dados = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!dados || dados.tipo !== 'membro' || !dados.email || !(Number(dados.exp) > Date.now())) return null;
  return dados.email;
}
// Conjunto de e-mails ativos, por modo (prod/dev). Falha ao ler o GitHub sem
// cache anterior = deixa passar (o token já prova a identidade; só não dá para
// conferir cancelamento naquele minuto).
const _membrosAtivos = { prod: { set: null, ts: 0 }, dev: { set: null, ts: 0 } };
// Conta de revisão das lojas (App Store / Google Play): o revisor não recebe o
// e-mail do código, então REVISAO_EMAIL entra com o código fixo REVISAO_CODIGO
// (≥ 6 dígitos) sem envio de e-mail e conta como membro ativo. Sem as duas env
// (ou código curto), fica desligada. Tirar as env depois da aprovação.
function revisaoLoja() {
  const email = String(process.env.REVISAO_EMAIL || '').toLowerCase().trim();
  const codigo = String(process.env.REVISAO_CODIGO || '').trim();
  if (!email || !/^\d{6,}$/.test(codigo)) return null;
  return { email, codigo };
}
function ehContaRevisao(email) {
  const r = revisaoLoja();
  return !!r && String(email || '').toLowerCase().trim() === r.email;
}
async function membroAtivo(email, devMode) {
  if (ehContaRevisao(email)) return true;
  const c = _membrosAtivos[devMode ? 'dev' : 'prod'];
  if (!c.set || Date.now() - c.ts > 5 * 60 * 1000) {
    try {
      // ghGetJson devolve o fallback em silêncio quando o GitHub falha (5xx,
      // rate limit): fallback null = falha, para não deslogar todo mundo.
      const dados = await ghGetJsonDev(MEMBROS_PATH, null, devMode);
      const lista = dados && dados.data && Array.isArray(dados.data.membros) ? dados.data.membros : null;
      if (!lista || !lista.length) throw new Error('membros.json indisponível ou vazio');
      c.set = new Set(lista.filter(m => m && m.status === 'ativo').map(m => String(m.email || '').toLowerCase().trim()));
      c.ts = Date.now();
    } catch (e) {
      console.warn('[auth-membro] falha ao ler membros.json:', e.message);
      if (!c.set) return true;
      c.ts = Date.now() - 4 * 60 * 1000; // tenta de novo em ~1 min
    }
  }
  return c.set.has(email);
}
async function sessaoMembroDaReq(req, devMode) {
  const email = emailDoTokenMembro(req.headers['x-cdv-membro']);
  if (!email) return null;
  return (await membroAtivo(email, devMode)) ? email : null;
}
function emailEhAdmin(email) {
  return !!email && ADMIN_EMAILS.includes(String(email).toLowerCase());
}
// Chave exclusiva para publicar roteiros (assistente de roteiros no Claude).
// Vale só para POST /roteiros/publicar; sem ROTEIROS_PUBLICAR_KEY (ou curta), fica desligada.
function roteirosChaveValida(chave) {
  const esperado = process.env.ROTEIROS_PUBLICAR_KEY || '';
  if (!chave || esperado.length < 24) return false;
  const a = crypto.createHash('sha256').update(String(chave)).digest();
  const b = crypto.createHash('sha256').update(esperado).digest();
  return crypto.timingSafeEqual(a, b);
}
const ROTAS_MEMBRO = new Set([
  '/assinaturas/listar', '/assinaturas/salvar',
  '/cartoes/listar', '/cartoes/salvar',
  '/ia/reclamacao', '/ia/roteiro-chat', '/ia/roteiro-extrair', '/ia/roteiro-extrair/status',
  '/membros/tema',
  '/milhas/excluir', '/milhas/listar', '/milhas/salvar',
  '/perfis/listar', '/perfis/salvar',
  '/roteiros/meus',
  '/consultoria/meus', '/consultoria/enviar', '/consultoria/listar', '/consultoria/responder',
  // Celulares (Face ID/digital, push) e alertas pessoais — membro-app.js
  '/membros/dispositivo/registrar', '/membros/dispositivo/remover', '/membros/dispositivo/push',
  '/membros/alertas/listar', '/membros/alertas/salvar', '/membros/alertas/excluir',
  // Exclusão de conta pelo próprio membro (exigência das lojas) — membro-app.js
  '/membros/excluir-conta',
]);
// Conteúdo do painel (o que o membro paga para ver): membro logado OU operador.
// GET em todas; o e-mail não é sobrescrito (as rotas não dependem dele).
const ROTAS_CONTEUDO_GET = new Set([
  '/ofertas/pendentes', '/passagens/comportamento', '/passagens/listar', '/passagens/panorama',
]);
// Exigem sessão de membro mas mantêm o e-mail digitado (alerta pode ir para outro e-mail).
const ROTAS_SO_MEMBRO = new Set(['/alerta']);
const ROTAS_OPERADOR_POST = new Set([
  '/ofertas/aprovar', '/ofertas/aprovar-e-enviar', '/ofertas/enviar', '/ofertas/publicar',
  '/ofertas/rejeitar', '/ofertas/rejeitar-todas', '/passagens/excluir', '/ofertas/prorrogar',
]);
// Fase 1 da segurança (29/11/2026) — rotas que respondiam sem login:
// - Distribuidor de grupos do Tica Promos: listar/criar/editar/excluir link só
//   com o token do painel TSP (X-TSP-Token; o handler confere o token). Sem
//   token o tenantDaReqGg tratava o pedido como a operação principal.
//   /gg/convite fica de fora por ora: o baileys-server chama sem token.
const ROTAS_GG_TOKEN = new Set(['/gg/links', '/gg/links/excluir']);
// - Catálogo de cartões: gravar, excluir e IA (gastam créditos) só para membro
//   de ADMIN_EMAILS ou operador. Leitura continua aberta. Também a rota de
//   teste de busca de página (/parceiros/testar-fetch).
function rotaSoAdmin(req) {
  const p = caminhoAuth(req.path);
  if (p === '/parceiros/testar-fetch') return true;
  if (p === '/catalogo-cartoes/analisar' || p === '/catalogo-cartoes/extrair') return true;
  if (p === '/catalogo-cartoes' && req.method === 'POST') return true;
  if (p.startsWith('/catalogo-cartoes/') && req.method === 'DELETE') return true;
  return false;
}
function negar(res, status, erro, motivo) {
  res.status(status).json({ ok: false, erro, motivo });
}
app.use(async (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  // Caminho normalizado: o Express atende a mesma rota com maiúscula ou barra final.
  const p = caminhoAuth(req.path);
  const devMode = !!res.locals.isDevMode;
  try {
    if (ROTAS_GG_TOKEN.has(p) && !req.headers['x-tsp-token']) {
      return negar(res, 401, 'sessao invalida — faca login novamente', 'sessao');
    }

    if (rotaSoAdmin(req)) {
      if (req.headers['x-cdv-op']) return opAutorizado(req, res) ? next() : undefined;
      if (emailEhAdmin(await sessaoMembroDaReq(req, devMode))) return next();
      return negar(res, 401, 'nao autorizado', 'operador');
    }

    if (ROTAS_MEMBRO.has(p)) {
      const email = await sessaoMembroDaReq(req, devMode);
      if (!email) return negar(res, 401, 'Sessão expirada. Entre novamente.', 'sessao');
      res.locals.membroEmail = email;
      if (req.query) req.query.email = email;
      if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) req.body.email = email;
      return next();
    }

    if (ROTAS_SO_MEMBRO.has(p) && req.method === 'POST') {
      if (await sessaoMembroDaReq(req, devMode)) return next();
      return negar(res, 401, 'Sessão expirada. Entre novamente.', 'sessao');
    }

    if (req.method === 'GET' && (ROTAS_CONTEUDO_GET.has(p) || p.startsWith('/conteudo/') || p.startsWith('/ofertas/mensagem/'))) {
      if (req.headers['x-cdv-op']) return opAutorizado(req, res) ? next() : undefined;
      if (await sessaoMembroDaReq(req, devMode)) return next();
      return negar(res, 401, 'Sessão expirada. Entre novamente.', 'sessao');
    }

    const ehOperador = req.method === 'POST' && (ROTAS_OPERADOR_POST.has(p) || p.startsWith('/ofertas/mensagem/'));
    if (ehOperador) {
      if (req.headers['x-cdv-op']) return opAutorizado(req, res) ? next() : undefined;
      const email = await sessaoMembroDaReq(req, devMode);
      if (emailEhAdmin(email)) return next();
      return negar(res, 401, 'nao autorizado', 'operador');
    }

    if (p === '/ia/extrair-reserva') {
      if (sessaoConciergeValida(req.headers['x-cdv-auth'])) return next();
      if (await sessaoMembroDaReq(req, devMode)) return next();
      return negar(res, 401, 'nao autorizado', 'sessao');
    }

    if (p === '/roteiros/publicar' && req.method === 'POST') {
      if (sessaoConciergeValida(req.headers['x-cdv-auth'])) return next();
      if (roteirosChaveValida(req.headers['x-cdv-roteiros'])) return next();
      const email = await sessaoMembroDaReq(req, devMode);
      if (!email) return negar(res, 401, 'Sessão expirada. Entre novamente.', 'sessao');
      const body = req.body || {};
      const slug = String(body.slug || '');
      if (!/^membro-[a-z0-9-]{1,80}$/.test(slug)) return negar(res, 403, 'slug não permitido', 'slug');
      const { data } = await ghGetJson(ROTEIROS_MEMBROS_PATH, []);
      const dono = (Array.isArray(data) ? data : []).find(r => r && r.slug === slug);
      if (dono && dono.email && String(dono.email).toLowerCase().trim() !== email) {
        return negar(res, 403, 'Este roteiro pertence a outro membro.', 'dono');
      }
      body.email = email;
      delete body.viagemId; // vincular a viagem do concierge é só do concierge
      return next();
    }
  } catch (e) {
    console.error('[auth]', p, e.message);
    return negar(res, 500, 'Falha ao validar acesso', 'erro');
  }
  next();
});

// ── CONTEÚDO DO PAINEL (GET /conteudo/:arquivo) ─────────────────────────────
// O painel do membro, o gestor e o baileys leem o conteúdo pago por aqui, com
// sessão (o middleware acima exige membro ou X-CDV-Op), em vez de baixar o JSON
// do GitHub Pages. O proxy lê do repo onde o arquivo mora (repoDoArquivo), guarda
// em memória e responde gzip + ETag.
const CONTEUDO_LIBERADO = new Set([
  'historico.json', 'historico-transferencias.json', 'ofertas.json', 'ofertas-pendentes.json',
  'passagens.json', 'validades-livelo.json',
]);
const CONTEUDO_TTL = { 'historico.json': 5 * 60 * 1000 };
const _conteudoCache = new Map();   // nome -> { ts, texto, gz, etag } | { promessa }
async function lerConteudo(nome) {
  const ttl = CONTEUDO_TTL[nome] || 60 * 1000;
  const atual = _conteudoCache.get(nome);
  if (atual && atual.texto && Date.now() - atual.ts < ttl) return atual;
  if (atual && atual.promessa) return atual.promessa;
  const promessa = (async () => {
    const url = `https://api.github.com/repos/${repoDoArquivo(nome)}/contents/${caminhoNoRepo(nome)}`;
    const r = await fetch(url, { compress: false, headers: { ...ghHeaders(true), Accept: 'application/vnd.github.raw' } });
    if (!r.ok) {
      if (atual && atual.texto) return atual; // GitHub fora: serve a última cópia
      throw new Error(`GitHub ${r.status} ao ler ${nome}`);
    }
    const texto = await r.text();
    const entrada = {
      ts: Date.now(), texto,
      gz: zlib.gzipSync(texto),
      etag: '"' + crypto.createHash('sha1').update(texto).digest('hex') + '"',
    };
    _conteudoCache.set(nome, entrada);
    return entrada;
  })();
  _conteudoCache.set(nome, { ...(atual || {}), promessa });
  try { return await promessa; }
  catch (e) { if (atual && atual.texto) _conteudoCache.set(nome, atual); else _conteudoCache.delete(nome); throw e; }
}
app.get('/conteudo/:arquivo', async (req, res) => {
  const nome = String(req.params.arquivo || '');
  if (!CONTEUDO_LIBERADO.has(nome)) return res.status(404).json({ ok: false, erro: 'arquivo não disponível' });
  try {
    const c = await lerConteudo(nome);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', c.etag);
    res.setHeader('Vary', 'Accept-Encoding, X-CDV-Membro, X-CDV-Op');
    if (req.headers['if-none-match'] === c.etag) return res.status(304).end();
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.setHeader('Content-Encoding', 'gzip');
      return res.end(c.gz);
    }
    res.end(c.texto);
  } catch (e) {
    console.error('[conteudo]', nome, e.message);
    res.status(502).json({ ok: false, erro: 'Falha ao ler o conteúdo. Tente de novo em instantes.' });
  }
});

// Health check / warm-up
app.get('/ping', (req, res) => res.json({ ok: true, ts: Date.now() }));

// ══ CONCIERGE: autenticacao das rotas /concierge/* ═══════════════════════════
// A base do concierge tem CPF, passaporte, endereco e senhas de programas de
// fidelidade. Toda rota /concierge/* exige um destes:
//   X-CDV-Auth    token de sessao assinado, emitido pelo /admin/verificar-codigo
//                 (login OTP do painel concierge e da extensao do Chrome)
//   X-CDV-Servico chave de servico dos jobs do GitHub Actions (lembrete-voo.js).
//                 Aqui fica so o SHA-256 da chave — a chave em si vive no secret
//                 CDV_SERVICO_CONCIERGE do repo davileles/concierge.
// Rotas publicas de proposito: o formulario de cadastro, o portal do cliente e
// as duas que o coletar.js (Actions do painel-cdv) chama sem credencial.
const CONC_AUTH_EXIGIR   = true;
const CONC_SESSAO_TTL    = 12 * 3600 * 1000;
const CONC_SERVICO_HASH  = 'da33dfbf889a93327c0f9f22c2b129bdddb2cc9e1936384aa97234b58d426933';
const CONC_ROTAS_PUBLICAS = new Set([
  'POST /concierge/cadastro',
  'POST /concierge/ds160',
  'GET /concierge/ds160/rascunho',
  'POST /concierge/ds160/rascunho',
  'GET /concierge/portal',
  'GET /concierge/portal/tema',
  'POST /concierge/portal/enviar-codigo',
  'POST /concierge/portal/verificar-codigo',
]);
// Lidas/chamadas pelo coletar.js (Actions do painel-cdv) com a chave de
// operador (X-CDV-Op = secret CDV_OP_KEY). Até 29/11/2026 eram públicas e
// expunham nomes de clientes e viagens; agora exigem sessão ou a chave.
const CONC_ROTAS_OPERADOR = new Set([
  'GET /concierge/alertas',
  'POST /concierge/alerta/disparar',
]);

// Segredo derivado: CONCIERGE_SESSION_SECRET se existir, senao o GITHUB_TOKEN
// do Railway (que ja e segredo e sempre esta presente). Trocar qualquer um dos
// dois derruba todas as sessoes — efeito desejado num vazamento.
function concSegredo() {
  const base = process.env.CONCIERGE_SESSION_SECRET || process.env.GITHUB_TOKEN || '';
  if (!base) return null;
  return crypto.createHash('sha256').update('concierge-sessao-v1|' + base).digest();
}

function assinarSessaoConcierge(email) {
  const segredo = concSegredo();
  if (!segredo) return null;
  const payload = Buffer.from(JSON.stringify({
    email: String(email).toLowerCase(), exp: Date.now() + CONC_SESSAO_TTL,
  })).toString('base64url');
  const assinatura = crypto.createHmac('sha256', segredo).update(payload).digest('base64url');
  return payload + '.' + assinatura;
}

// Devolve o e-mail da sessao ou null. Revalida a allowlist a cada chamada:
// e-mail removido de ADMIN_EMAILS/ADMIN_EMAILS_APP perde o acesso na hora.
function sessaoConciergeValida(token) {
  const segredo = concSegredo();
  if (!segredo || !token) return null;
  const partes = String(token).split('.');
  if (partes.length !== 2) return null;
  const esperada = crypto.createHmac('sha256', segredo).update(partes[0]).digest();
  let recebida;
  try { recebida = Buffer.from(partes[1], 'base64url'); } catch (e) { return null; }
  if (recebida.length !== esperada.length || !crypto.timingSafeEqual(recebida, esperada)) return null;
  let dados;
  try { dados = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!dados || !dados.email || !(Number(dados.exp) > Date.now())) return null;
  if (!adminAutorizado(dados.email, 'concierge')) return null;
  return dados.email;
}

// Robô de check-in (extensão do Concierge no Chrome do Davi): chave própria,
// colada uma vez nas opções da extensão, que só abre as rotas
// /concierge/checkin/*. Aqui fica só o SHA-256; a chave nunca vai para o código.
const CONC_ROBO_HASH = '9d56bc683999bb94c6eb942799613bbc37432ac25180dd1fe9b48737adb835c8';
function roboCheckinValido(chave) {
  if (!chave) return false;
  const h = crypto.createHash('sha256').update(String(chave)).digest();
  return crypto.timingSafeEqual(h, Buffer.from(CONC_ROBO_HASH, 'hex'));
}

function servicoConciergeValido(chave) {
  if (!chave) return false;
  const h = crypto.createHash('sha256').update(String(chave)).digest();
  return crypto.timingSafeEqual(h, Buffer.from(CONC_SERVICO_HASH, 'hex'));
}

app.use((req, res, next) => {
  const p = caminhoAuth(req.path);
  if (p !== '/concierge' && !p.startsWith('/concierge/')) return next();
  if (CONC_ROTAS_PUBLICAS.has(req.method + ' ' + p)) return next();
  const email = sessaoConciergeValida(req.headers['x-cdv-auth']);
  if (email) { res.locals.conciergeEmail = email; return next(); }
  if (servicoConciergeValido(req.headers['x-cdv-servico'])) { res.locals.conciergeServico = true; return next(); }
  if (p.startsWith('/concierge/checkin/') && roboCheckinValido(req.headers['x-cdv-robo'])) { res.locals.conciergeRobo = true; return next(); }
  if (req.headers['x-cdv-op'] && CONC_ROTAS_OPERADOR.has(req.method + ' ' + p)) {
    return opAutorizado(req, res) ? next() : undefined;
  }
  if (!CONC_AUTH_EXIGIR) return next();
  return res.status(401).json({ ok: false, erro: 'nao autorizado', motivo: 'sessao' });
});

// Checagem do token (usada pela extensao do Chrome e pelo painel ao abrir)
app.get('/concierge-auth/status', (req, res) => {
  const email = sessaoConciergeValida(req.headers['x-cdv-auth']);
  res.json({ ok: !!email, email: email || null });
});

// ══════════════════════════════════════════════════════════════════════════════
// LINKS MASCARADOS / AFILIADO — ir.clubedoviajante.com.br
// ══════════════════════════════════════════════════════════════════════════════
// Redireciona 302 para o destino do programa de fidelidade com os parâmetros de
// afiliado (utm_*) anexados. O mapa vive em links.json — trocar destino/params
// lá NÃO exige redeploy nem reeditar mensagens já enviadas.
//
// Formatos aceitos:
//   https://ir.clubedoviajante.com.br/smiles          → destino padrão do slug
//   .../smiles?o=grupo-emissao                        → registra origem do clique
//   .../smiles?u=<deep link>                          → aplica os params de afiliado
//                                                       em uma URL específica.
//                                                       Só aceita URLs dos domínios
//                                                       declarados no slug (trava
//                                                       contra open redirect).
//   https://cdv-proxy-production.up.railway.app/ir/smiles  (mesma coisa, sem máscara)
//
// Cliques ficam em buffer na memória e são gravados em cliques.json a cada 10min
// — escrever a cada clique geraria 409 de SHA e latência no redirect.
const LINKS_FILE     = 'links.json';
const CLIQUES_FILE   = 'cliques.json';
const LINKS_HOST     = 'ir.clubedoviajante.com.br';
const LINKS_TTL_MS   = 5 * 60 * 1000;
const CLIQUES_FLUSH_MS = 10 * 60 * 1000;
const LINKS_FALLBACK = 'https://davileles.com/clube-do-viajante/';
const PREVIEW_BOT_RE = /whatsapp|facebookexternalhit|telegrambot|twitterbot|slackbot|discordbot|linkedinbot|skypeuripreview|bingbot|googlebot/i;

// Slugs cb-<parceiro>: compra bonificada de parceiro unico (Tier 1). Nao tem
// entrada em links.json — todos usam a config virtual CB_CFG de
// link-parceiro.js; cada parceiro conta clique na propria chave.
const { CB_CFG, CB_HERDAR_DE, linkParceiroCb } = require('./link-parceiro.js');
// Busca de voos ja preenchida atras do link mascarado (?bo=&bd=&bi=...), ver
// busca-links.js. Os parametros de afiliado do slug sao aplicados por cima.
const { CHAVES_BUSCA, lerBuscaDaQuery, montarLinkBusca } = require('./busca-links.js');
const CB_SLUG_RE = /^cb-[a-z0-9-]{1,37}$/;
function cfgDoSlug(links, slug) {
  if (links && links[slug]) return links[slug];
  if (CB_SLUG_RE.test(slug)) return CB_CFG;
  return null;
}

const RESERVADOS_IR = new Set(['ir', 'ir-stats', 'g', 'gg', 'ping', 'health', 'fetch', 'parceiros', 'bandeiras', 'links']);

// ── DEFESA DO ENCURTADOR: O QUE NAO E GENTE NAO CONTA ───────────────────────
// Tres classes de trafego que inflam clique e distorcem custo por entrada:
//   preview  — WhatsApp/Telegram/Facebook buscando a previa do link (ja tratado)
//   meta     — faixas de IP da Meta (AS32934): o robo que revisa anuncios abre o
//              link de cada campanha; sem isto, campanha em revisao "converte"
//   robo     — cliente HTTP sem cara de navegador (curl, python, Go, scrapers)
// Nada e bloqueado: todo mundo segue para o destino. So a contagem muda —
// esses cliques vao para 'b' (bots) em vez de 't'. Um IP abrindo varios links
// nossos em segundos (copiador montando previa/repasse) e 'rajada': conta em
// 't' mas nao em 'u', e soma em 'v' (vigiados). Tudo aparece em GET /links/vigia.
const META_CIDRS_V4 = [
  '31.13.24.0/21', '31.13.64.0/18', '45.64.40.0/22', '57.141.0.0/16', '57.144.0.0/14',
  '66.220.144.0/20', '69.63.176.0/20', '69.171.224.0/19', '74.119.76.0/22', '102.132.96.0/20',
  '103.4.96.0/22', '129.134.0.0/16', '147.75.208.0/20', '157.240.0.0/16', '163.70.128.0/17',
  '173.252.64.0/18', '179.60.192.0/22', '185.60.216.0/22', '185.89.218.0/23', '204.15.20.0/22',
].map(cidr => { const [b, m] = cidr.split('/'); return { base: ipv4ToInt(b), mask: m === '0' ? 0 : (~0 << (32 - Number(m))) >>> 0 }; });
const META_PREFIXOS_V6 = ['2a03:2880:', '2620:0:1c', '2620:10d:c0'];
function ipv4ToInt(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}
function ipDaMeta(ip) {
  const s = String(ip || '').trim();
  if (!s) return false;
  const v4 = ipv4ToInt(s.startsWith('::ffff:') ? s.slice(7) : s);
  if (v4 != null) return META_CIDRS_V4.some(r => (v4 & r.mask) >>> 0 === (r.base & r.mask) >>> 0);
  const lower = s.toLowerCase();
  return META_PREFIXOS_V6.some(p => lower.startsWith(p));
}
const ROBO_UA_RE = /curl\/|wget\/|python-requests|python-urllib|aiohttp|go-http-client|java\/|dalvik\/|okhttp|axios\/|node-fetch|undici|libwww|httpclient|headlesschrome|phantomjs|puppeteer|playwright|scrapy|crawler|spider|\bbot\b|monitor|uptime|pingdom|semrush|ahrefs|mj12/i;
function ipDoPedido(req) {
  return String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
}
// 'humano' | 'preview' | 'meta' | 'robo'
function classificarTrafego(req) {
  const ua = String(req.headers['user-agent'] || '');
  if (PREVIEW_BOT_RE.test(ua)) return 'preview';
  if (ipDaMeta(ipDoPedido(req))) return 'meta';
  if (!ua || ROBO_UA_RE.test(ua)) return 'robo';
  return 'humano';
}

// Vigia: contadores do dia por classe e as ultimas ocorrencias (IP em hash).
const VIGIA_RAJADA_N  = 4;            // codigos distintos...
const VIGIA_RAJADA_MS = 60 * 1000;    // ...no mesmo minuto, do mesmo IP
const vigiaDia   = { dia: null, preview: 0, meta: 0, robo: 0, rajada: 0, humano: 0 };
const vigiaLog   = [];                // { em, tipo, ipHash, ua, alvo }
const vigiaPorIp = new Map();         // ipHash -> [{ codigo, em }]
function vigiaHashIp(ip) { return crypto.createHash('sha1').update('vigia|' + ip).digest('base64').slice(0, 10); }
function vigiaRegistrar(tipo, req, alvo) {
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  if (vigiaDia.dia !== hoje) { vigiaDia.dia = hoje; for (const k of ['preview', 'meta', 'robo', 'rajada', 'humano']) vigiaDia[k] = 0; }
  vigiaDia[tipo] = (vigiaDia[tipo] || 0) + 1;
  if (tipo === 'humano') return;
  vigiaLog.push({ em: new Date().toISOString(), tipo, ipHash: vigiaHashIp(ipDoPedido(req)),
    ua: String(req.headers['user-agent'] || '').slice(0, 120), alvo: String(alvo || '').slice(0, 60) });
  if (vigiaLog.length > 300) vigiaLog.shift();
}
// Rajada: o mesmo IP abrindo VIGIA_RAJADA_N codigos distintos em VIGIA_RAJADA_MS.
function vigiaEhRajada(req, codigo) {
  const agora = Date.now();
  const h = vigiaHashIp(ipDoPedido(req));
  let lista = vigiaPorIp.get(h);
  if (!lista) { lista = []; vigiaPorIp.set(h, lista); }
  while (lista.length && agora - lista[0].em > VIGIA_RAJADA_MS) lista.shift();
  lista.push({ codigo, em: agora });
  if (vigiaPorIp.size > 5000) {
    for (const [k, l] of vigiaPorIp) { if (!l.length || agora - l[l.length - 1].em > VIGIA_RAJADA_MS) vigiaPorIp.delete(k); }
  }
  return new Set(lista.map(x => x.codigo)).size >= VIGIA_RAJADA_N;
}

app.get('/links/vigia', (req, res) => {
  const n = Math.min(300, Math.max(1, parseInt(req.query.n, 10) || 50));
  res.json({ ok: true, hoje: { ...vigiaDia }, regras: { rajadaCodigos: VIGIA_RAJADA_N, rajadaJanelaS: VIGIA_RAJADA_MS / 1000, metaFaixasV4: META_CIDRS_V4.length },
    ultimos: vigiaLog.slice(-n).reverse() });
});

let linksCache = { data: null, ts: 0 };

async function carregarLinks() {
  if (linksCache.data && (Date.now() - linksCache.ts) < LINKS_TTL_MS) return linksCache.data;
  const { data } = await ghGetJson(LINKS_FILE, {});
  linksCache = { data: (data && typeof data === 'object') ? data : {}, ts: Date.now() };
  return linksCache.data;
}

// Monta a URL final. Se urlAlvo vier preenchida (?u=), valida o domínio contra a
// whitelist do slug antes de anexar os params — sem isso vira open redirect.
function hostPermitido(cfg, host) {
  host = String(host || '').toLowerCase();
  return (cfg.dominios || []).some(function (d) {
    d = String(d).toLowerCase();
    return host === d || host.endsWith('.' + d);
  });
}

// Monta a URL final em tres modos:
//   1. padrao      -> destino fixo do slug
//   2. passthrough -> /<slug>/<resto do path> reconstroi no dominio do programa,
//                     preservando a query original. Ex: /smiles/portal/campanhas/x
//   3. ?u=<url>    -> URL completa, usada quando a campanha vive em outro host
//                     do mesmo programa (ex: latampass.latam.com)
// Em todos, os params de afiliado do links.json sao anexados por ultimo.
// Slug com "limparUtm": true descarta os utm_* que vieram do link original
// (fonte/concorrente) antes de anexar os nossos -- utm_* do proprio cfg.destino
// continuam intactos. Sem a flag, comportamento antigo (LATAM depende dele).
function montarDestinoIr(cfg, opts) {
  opts = opts || {};
  let base;
  if (opts.urlAlvo) {
    let u;
    try { u = new URL(String(opts.urlAlvo)); } catch (e) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (!hostPermitido(cfg, u.hostname)) return null;
    if (cfg.limparUtm) {
      for (const k of Array.from(u.searchParams.keys())) {
        if (/^utm_/i.test(k)) u.searchParams.delete(k);
      }
    }
    base = u.toString();
  } else if (opts.resto) {
    let origem;
    try { origem = new URL(cfg.destino).origin; } catch (e) { return null; }
    base = origem + (opts.resto.charAt(0) === '/' ? opts.resto : '/' + opts.resto);
  } else {
    base = cfg.destino;
  }
  let final;
  try { final = new URL(base); } catch (e) { return null; }
  // Repassa a query original da campanha, menos os parametros de controle
  if (opts.query) {
    for (const k of Object.keys(opts.query)) {
      if (k === 'o' || k === 'u' || CHAVES_BUSCA.includes(k)) continue;
      if (cfg.limparUtm && /^utm_/i.test(k)) continue;
      const v = opts.query[k];
      if (typeof v === 'string') final.searchParams.set(k, v);
    }
  }
  const params = cfg.params || {};
  if (opts.preservarBusca) {
    // Busca preenchida (busca-links.js): a query da pesquisa fica EXATAMENTE
    // como o site espera (c[0].ds=, datas com barra — URLSearchParams
    // reescreveria em %5B/%2F) e os params do slug sao anexados em texto. O
    // parametro funcional da pesquisa (ex. origin=CNF da LATAM) vence o de
    // campanha de mesmo nome (origin=all); utm_*/s_kwcid entram sempre.
    if (!hostPermitido(cfg, final.hostname)) return null;
    const extra = [];
    for (const k of Object.keys(params)) {
      if (final.searchParams.has(k) && !/^(utm_|s_kwcid)/i.test(k)) continue;
      extra.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    }
    if (!extra.length) return base;
    return base + (base.includes('?') ? '&' : '?') + extra.join('&');
  }
  for (const k of Object.keys(params)) final.searchParams.set(k, params[k]);
  // Defesa em profundidade: nada sai fora dos dominios declarados no slug
  if (!hostPermitido(cfg, final.hostname)) return null;
  return final.toString();
}

// cb-*: quando o destino cai no dominio de um programa com afiliacao (ex.:
// shoppingsmiles -> 'smiles'), reaplica os params daquele slug — o mesmo que
// o link teria pela mascara do programa.
function herdarParamsAfiliado(links, destino) {
  let u;
  try { u = new URL(destino); } catch (e) { return destino; }
  for (const s of CB_HERDAR_DE) {
    const cfg = links && links[s];
    if (!cfg || !hostPermitido(cfg, u.hostname)) continue;
    if (cfg.limparUtm) {
      for (const k of Array.from(u.searchParams.keys())) if (/^utm_/i.test(k)) u.searchParams.delete(k);
    }
    const params = cfg.params || {};
    for (const k of Object.keys(params)) u.searchParams.set(k, params[k]);
    break;
  }
  return u.toString();
}

// ── Contador de cliques (buffer em memória + flush periódico) ────────────────
const cliquesBuffer = {};
let cliquesDirty = false;

function registrarClique(slug, origem) {
  const b = cliquesBuffer[slug] || (cliquesBuffer[slug] = { total: 0, origens: {} });
  b.total++;
  const o = String(origem || 'direto').slice(0, 40).replace(/[^\w.\-]/g, '') || 'direto';
  b.origens[o] = (b.origens[o] || 0) + 1;
  cliquesDirty = true;
}

async function flushCliques() {
  if (!cliquesDirty) return;
  const pendentes = JSON.parse(JSON.stringify(cliquesBuffer));
  for (const k of Object.keys(cliquesBuffer)) delete cliquesBuffer[k];
  cliquesDirty = false;
  try {
    // SHA sempre fresco, imediatamente antes do PUT
    const { data, sha } = await ghGetJson(CLIQUES_FILE, {});
    const acc = (data && typeof data === 'object') ? data : {};
    const agora = new Date().toISOString();
    for (const slug of Object.keys(pendentes)) {
      const d = pendentes[slug];
      const a = acc[slug] || (acc[slug] = { total: 0, origens: {} });
      a.total = (a.total || 0) + d.total;
      a.origens = a.origens || {};
      for (const o of Object.keys(d.origens)) a.origens[o] = (a.origens[o] || 0) + d.origens[o];
      a.ultimo = agora;
    }
    await ghPutJson(CLIQUES_FILE, acc, sha, 'cliques: flush de redirects /ir');
  } catch (e) {
    console.error('[cliques flush]', e.message);
    // devolve ao buffer para não perder contagem
    for (const slug of Object.keys(pendentes)) {
      const d = pendentes[slug];
      const b = cliquesBuffer[slug] || (cliquesBuffer[slug] = { total: 0, origens: {} });
      b.total += d.total;
      for (const o of Object.keys(d.origens)) b.origens[o] = (b.origens[o] || 0) + d.origens[o];
    }
    cliquesDirty = true;
  }
}

const cliquesTimer = setInterval(flushCliques, CLIQUES_FLUSH_MS);
if (cliquesTimer.unref) cliquesTimer.unref();

// Preview do WhatsApp/Telegram: o bot segue o 302 e mostraria a marca do programa.
// Servimos HTML com OG do Clube do Viajante só para bots; humano continua no 302.
function paginaPreviewIr(destino, cfg) {
  const titulo = 'Clube do Viajante';
  const desc = cfg.programa ? ('Acesse ' + cfg.programa + ' pelo Clube do Viajante') : 'Economize até 90% nas suas passagens';
  const esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(titulo) + '</title>' +
    '<meta property="og:title" content="' + esc(titulo) + '">' +
    '<meta property="og:description" content="' + esc(desc) + '">' +
    '<meta property="og:type" content="website">' +
    '<meta name="robots" content="noindex,nofollow">' +
    '<meta http-equiv="refresh" content="0;url=' + esc(destino) + '">' +
    '</head><body><a href="' + esc(destino) + '">Continuar</a>' +
    '<script>location.replace(' + JSON.stringify(destino) + ');</scr' + 'ipt>' +
    '</body></html>';
}

async function handleIr(req, res, slug, resto) {
  let links;
  try { links = await carregarLinks(); } catch (e) { links = linksCache.data || {}; }
  const cfg = cfgDoSlug(links, slug);
  if (!cfg || !cfg.destino) return res.redirect(302, LINKS_FALLBACK);
  // ?bo=&bd=&bi= (busca preenchida): monta a pagina de pesquisa do programa e
  // trata como deep link (?u=), com os params de afiliado do slug por cima.
  // Slug sem builder, ou busca invalida, segue para o destino padrao.
  const busca = req.query.u ? null : lerBuscaDaQuery(req.query);
  const urlBusca = busca ? montarLinkBusca(slug, busca) : null;
  let destino = montarDestinoIr(cfg, { urlAlvo: urlBusca || req.query.u, resto: urlBusca ? '' : resto, query: req.query, preservarBusca: !!urlBusca });
  if (!destino && cfg === CB_CFG) destino = CB_CFG.destino; // link cb fora da lista: painel, nunca 400
  if (!destino) return res.status(400).send('Destino inválido para este link.');
  if (cfg === CB_CFG) destino = herdarParamsAfiliado(links, destino);
  if (PREVIEW_BOT_RE.test(req.headers['user-agent'] || '')) {
    res.set('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(paginaPreviewIr(destino, cfg));
  }
  registrarClique(slug, req.query.o);
  res.set('Cache-Control', 'no-store');
  return res.redirect(302, destino);
}

// Host mascarado: ir.clubedoviajante.com.br/<slug> → mesmo tratamento de /ir/<slug>
app.use(async (req, res, next) => {
  const host = String(req.hostname || '').toLowerCase();
  if (host !== LINKS_HOST) return next();
  // Domínio reserva do painel (16/11/2026): quando a rede do membro bloqueia
  // *.up.railway.app, o painel repete a chamada por este host. Chamada de API
  // (método ≠ GET/HEAD ou fetch do navegador, que manda Origin) segue para as
  // rotas normais; clique em link (navegação, sem Origin) continua no encurtador.
  if ((req.method !== 'GET' && req.method !== 'HEAD') || req.get('origin')) return next();
  if (req.path === '/' || req.path === '') return res.redirect(302, LINKS_FALLBACK);
  const m = req.path.match(/^\/([a-zA-Z0-9\-_]{1,40})(\/.*)?$/);
  if (!m) return next();
  const slug = m[1].toLowerCase();
  const resto = (m[2] && m[2] !== '/') ? m[2] : '';
  // Paths operacionais do proxy continuam funcionando mesmo neste host
  if (RESERVADOS_IR.has(slug)) return next();
  let links;
  try { links = await carregarLinks(); } catch (e) { links = linksCache.data || {}; }
  // Slug desconhecido (typo em mensagem antiga, link cadastrado errado): manda
  // para o site do Clube em vez de devolver 404 do Express na cara do membro.
  if (!cfgDoSlug(links, slug)) return res.redirect(302, LINKS_FALLBACK);
  return handleIr(req, res, slug, resto);
});

app.get(/^\/ir\/([a-zA-Z0-9\-_]{1,40})(\/.*)?$/, (req, res) =>
  handleIr(req, res, String(req.params[0] || '').toLowerCase(), req.params[1] || ''));

// Consulta de métricas (acumulado gravado + buffer ainda não persistido)
app.get('/ir-stats', async (req, res) => {
  try {
    const { data } = await ghGetJson(CLIQUES_FILE, {});
    res.json({ ok: true, gravado: data || {}, buffer: cliquesBuffer });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// Força a gravação imediata do buffer (útil para testar sem esperar 10min)
app.post('/ir-stats/flush', async (req, res) => {
  try { await flushCliques(); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});


// ══ DISTRIBUIDOR DE ENTRADAS EM GRUPOS ═══════════════════════════════════════
// Um link (/g/<slug>) que reveza entre varios grupos de WhatsApp. Usado em
// trafego pago: um unico criativo alimenta N grupos sem link manual por grupo.
//
// O clique NUNCA toca GitHub nem Baileys — tudo resolve em memoria. A contagem
// real de membros vem de um worker de fundo; o ponteiro e os cliques sao
// gravados por flush periodico, como o contador do /ir.
const ggPausa          = require('./gg-pausa.js');   // pausa temporaria de um grupo no rodizio
const GG_FILE          = 'tsp/grupos-links.json';
const GG_BAILEYS       = process.env.BAILEYS_URL || 'https://baileys-server-production-ebfe.up.railway.app';
const GG_SYNC_MS       = 4 * 60 * 1000;
const GG_FLUSH_MS      = 2 * 60 * 1000;
const GG_LIMITE_PADRAO = 1010;
const GG_TETO_WA       = 1500;   // limite duro de um grupo de WhatsApp (era 1024 ate nov/2026)

// Convites de emergencia. Vivem em env var — fora do GitHub — justamente para
// continuarem acessiveis quando o GitHub e que esta fora do ar. Trafego pago nao
// pode cair na home: sem estado, o clique vai direto para um grupo real.
// Formato: GG_EMERGENCIA=https://chat.whatsapp.com/AAA,https://chat.whatsapp.com/BBB
const GG_EMERGENCIA = String(process.env.GG_EMERGENCIA || '')
  .split(',').map(s => s.trim())
  .filter(s => /^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/.test(s));
let ggEmergIdx = 0;

// Rodizio entre os convites de emergencia: empilhar toda a degradacao num grupo
// so estouraria o teto de 1500 do WhatsApp e o convite pararia de funcionar.
function ggConviteEmergencia() {
  if (!GG_EMERGENCIA.length) return null;
  const url = GG_EMERGENCIA[ggEmergIdx % GG_EMERGENCIA.length];
  ggEmergIdx = (ggEmergIdx + 1) % 1000000;
  return url;
}

let ggEstado = null;
let ggCarregado = false;
let ggDirty = false;

// ghGetJson devolve o fallback tanto em 404 quanto em QUALQUER falha de leitura
// (rate limit, 5xx do GitHub). Um sentinela proprio torna "nao consegui ler"
// distinguivel de "arquivo legitimamente vazio" — a confusao entre os dois foi
// o que apagou os links do distribuidor.
const GG_FALHA_LEITURA = { __falhaLeitura: true };

async function ggCarregar() {
  if (ggCarregado && ggEstado) return ggEstado;
  const { data } = await ghGetJson(GG_FILE, GG_FALHA_LEITURA);
  // Leitura falhou: NAO marca ggCarregado, para a proxima chamada tentar de novo.
  // Antes, uma indisponibilidade momentanea do GitHub travava ggEstado={links:{}}
  // ate o restart seguinte, e o flush periodico gravava esse vazio por cima dos
  // links reais.
  if (data === GG_FALHA_LEITURA) {
    throw new Error('nao foi possivel ler ' + GG_FILE + ' no GitHub');
  }
  ggEstado = (data && typeof data === 'object' && data.links) ? data : { links: {} };
  ggCarregado = true;
  return ggEstado;
}

async function ggSalvar(msg) {
  if (!ggEstado) return;
  const { data: remoto, sha } = await ghGetJson(GG_FILE, GG_FALHA_LEITURA);   // SHA sempre fresco
  if (remoto === GG_FALHA_LEITURA) {
    throw new Error('leitura de ' + GG_FILE + ' falhou — gravacao abortada');
  }

  // Guarda anti-destruicao: um estado local vazio nunca substitui um arquivo que
  // ainda tem links. Se isso acontecer, quem esta furado e o estado local —
  // adota o remoto como verdade em vez de propagar o vazio.
  const nLocal  = Object.keys((ggEstado && ggEstado.links) || {}).length;
  const nRemoto = Object.keys((remoto && remoto.links) || {}).length;
  if (nLocal === 0 && nRemoto > 0) {
    console.error('[gg] gravacao ABORTADA: memoria vazia sobrescreveria ' +
                  nRemoto + ' link(s). Recarregando do GitHub.');
    ggEstado = remoto;
    ggCarregado = true;
    ggDirty = false;
    return;
  }

  ggEstado.atualizadoEm = new Date().toISOString();
  await ghPutJson(GG_FILE, ggEstado, sha, msg || 'chore: distribuidor de grupos');
  ggDirty = false;
}

// Ocupacao = contagem real da ultima sincronizacao + cliques desde entao.
// Sem esse "entradas", entre duas sincronizacoes de 4 min poderiam entrar
// centenas de pessoas num grupo que ja estava perto do teto.
function ggOcupacao(g) {
  return (g.membros == null ? 0 : g.membros) + (g.entradas || 0);
}

function ggLimite(link) {
  return Math.min(Number(link.limite) || GG_LIMITE_PADRAO, GG_TETO_WA);
}

// ── VALIDACAO DE CONVITE ──────────────────────────────────────────────────────
// ggSincronizar so confere a CONTAGEM de membros: um convite revogado no
// WhatsApp continua com souAdmin=true, erro=null e membros atualizado, e o
// distribuidor segue mandando trafego para um link morto. Em modo sequencial o
// primeiro grupo da fila recebe 100% dos cliques — foi assim que o slug
// "groups" queimou campanha inteira apontando para um convite invalido.
//
// A checagem e o proprio comportamento do chat.whatsapp.com: convite vivo
// devolve og:title com o nome do grupo; convite morto devolve og:title vazio.
// Convite travado = lead perdido: o grupo que recebe gente e revisto de hora
// em hora (era 6 h, e o Bebidas ficou um dia mandando para a landing geral).
// 5 por ciclo de 4 min = ate 75 checagens/h, folga para os ~40 grupos.
const GG_CONVITE_TTL_MS   = Math.max(15, parseInt(process.env.GG_CONVITE_TTL_MIN || '60', 10) || 60) * 60 * 1000;
const GG_VALIDA_POR_CICLO = 5;                    // teto de checagens por ciclo de sync
// Pausa entre uma checagem e outra: em 18/10/2026 uma rajada de 38 seguidas
// fez o WhatsApp devolver pagina vazia e marcar grupo vivo como morto.
const GG_VALIDA_PAUSA_MS  = 2500;
const GG_UA_BROWSER = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
  'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function ggCodigoConvite(url) {
  const m = /^https:\/\/chat\.whatsapp\.com\/([A-Za-z0-9]{10,})/.exec(String(url || ''));
  return m ? m[1] : null;
}

// true = vivo, false = morto, null = INCONCLUSIVO.
// O null e o ponto central: timeout, 5xx, bloqueio por IP de datacenter ou HTML
// fora do formato esperado nao provam nada sobre o convite. Tratar duvida como
// "morto" tiraria todos os grupos do rodizio de uma vez.
async function ggConviteVivo(url) {
  const cod = ggCodigoConvite(url);
  if (!cod) return null;
  try {
    const r = await fetch('https://chat.whatsapp.com/' + cod, {
      headers: { 'User-Agent': GG_UA_BROWSER, 'Accept-Language': 'pt-BR,pt;q=0.9' },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
    if (r.status !== 200) return null;
    const html = await r.text();
    const m = /<meta property="og:title" content="([^"]*)"/i.exec(html);
    if (!m) return null;
    return m[1].trim() !== '';
  } catch (e) {
    return null;
  }
}

// Grupo com convite valido, com vaga e sem pausa em curso. Grupo RESERVA (g.reserva) fica fora do
// rodizio enquanto houver titular elegivel e entra sozinho quando nenhum
// titular serve (cheio ou convite travado) — o lead nao espera alguem ver o aviso.
function ggPodeReceber(g, lim) {
  return g.ativo !== false && g.convite && g.conviteMorto !== true && ggOcupacao(g) < lim && !ggPausa.pausado(g);
}
function ggElegiveis(link) {
  const lim = ggLimite(link);
  const todos = (link.grupos || []).filter(g => ggPodeReceber(g, lim));
  const titulares = todos.filter(g => g.reserva !== true);
  return titulares.length ? titulares : todos;
}
// true quando o rodizio esta rodando so com reserva (hora de criar a proxima).
function ggUsandoReserva(link) {
  const eleg = ggElegiveis(link);
  return eleg.length > 0 && eleg.every(g => g.reserva === true);
}

function ggEscolher(link) {
  const eleg = ggElegiveis(link);
  if (!eleg.length) return null;
  if (link.modo === 'sequencial') return eleg[0];            // enche um, depois o proximo
  if (link.modo === 'aleatorio')  return eleg[Math.floor(Math.random() * eleg.length)];
  const p = Number.isFinite(link.ponteiro) ? link.ponteiro : 0;   // rodizio (padrao)
  link.ponteiro = (p + 1) % 1000000;
  return eleg[p % eleg.length];
}

function ggEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Preview do WhatsApp: o bot NAO pode consumir uma vaga do rodizio, senao o
// contador infla so de colar o link. Ele recebe OG estatico; o humano cai no
// mesmo endereco com ?e=1 e passa pelo fluxo normal.
// semAuto: sem o redirecionamento automatico. Usado quando o pedido ja veio com
// ?e=1 e mesmo assim recebe a previa (anti-monitor), senao a pagina recarregaria
// a si mesma sem parar.
function ggPaginaPreview(link, slug, semAuto) {
  const titulo = link.ogTitulo || link.nome || 'Entre no grupo';
  const desc   = link.ogDesc   || 'Toque para entrar no grupo do WhatsApp.';
  const destino = '/g/' + encodeURIComponent(slug) + '?e=1';
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + ggEsc(titulo) + '</title>' +
    '<meta property="og:title" content="' + ggEsc(titulo) + '">' +
    '<meta property="og:description" content="' + ggEsc(desc) + '">' +
    (link.ogImagem ? '<meta property="og:image" content="' + ggEsc(link.ogImagem) + '">' : '') +
    '<meta property="og:type" content="website">' +
    '<meta name="robots" content="noindex,nofollow">' +
    '</head><body style="font-family:system-ui;text-align:center;padding:40px">' +
    (semAuto ? '' : '<p>Redirecionando…</p>') + '<a href="' + ggEsc(destino) + '">Entrar no grupo</a>' +
    (semAuto ? '' : '<script>location.replace(' + JSON.stringify(destino) + ');</scr' + 'ipt>') +
    '</body></html>';
}

async function ggHandle(req, res, slug, leituraFalhou) {
  let est;
  try { est = await ggCarregar(); }
  catch (e) { est = ggEstado || { links: {} }; leituraFalhou = true; }
  const link = est.links[slug];

  // Degradacao: sem estado nao da para saber se o slug existe nem quais grupos
  // ele tem. Manda para um grupo real em vez de queimar o clique pago na home.
  if (leituraFalhou && !link) {
    const emerg = ggConviteEmergencia();
    if (emerg) {
      res.set('Cache-Control', 'no-store');
      return res.redirect(302, emerg);
    }
  }
  if (!link) return res.redirect(302, LINKS_FALLBACK);
  if (link.ativo === false) return res.redirect(302, link.fallback || LINKS_FALLBACK);

  // Preview, revisor de anuncios da Meta e cliente sem cara de navegador
  // recebem a pagina de previa: nao consomem vaga do rodizio nem contam
  // como clique no convite (a base do custo por entrada). ?e=1 forca a entrada,
  // menos para robo e para bloqueio duro do anti-monitor (HEAD, reincidente,
  // muitos convites no dia): esses recebem a previa sempre.
  const classe = classificarTrafego(req);
  const entrar = req.query.e === '1';
  const ipG = ipDoPedido(req);
  const ipHashG = vigiaHashIp(ipG);
  let bloqG = { bloquear: false };
  try { bloqG = antiMonitor.decidirConvite({ ip: ipG, ipHash: ipHashG, metodo: req.method, classe, slug, ua: req.headers['user-agent'] }) || bloqG; } catch (e) { /* libera */ }
  if (bloqG.bloquear && (bloqG.duro || !entrar)) {
    vigiaRegistrar('robo', req, '/g/' + slug);
    res.set('Cache-Control', 'no-store');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(ggPaginaPreview(link, slug, entrar));
    setImmediate(() => {
      try {
        antiMonitor.observarConvite({ ip: ipG, ipHash: ipHashG, ua: req.headers['user-agent'], slug,
          bloqueado: true, motivoBloqueio: bloqG.motivo, duro: bloqG.duro === true });
      } catch (e) { console.error('[convite] anti-monitor', e.message); }
    });
    return;
  }
  if (classe !== 'humano' && (classe === 'robo' || !entrar)) {
    vigiaRegistrar(classe, req, '/g/' + slug);
    res.set('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(ggPaginaPreview(link, slug, entrar));
  }
  vigiaRegistrar('humano', req, '/g/' + slug);

  const g = ggEscolher(link);
  // Todos cheios ou sem convite. Ordem: fallback proprio do link (escolha
  // explicita do operador) > grupo de emergencia > fallback global.
  if (!g) {
    // Clique que nao achou grupo: conta por dia para medir o lead desviado
    // (antes ele sumia sem rastro — nao entrava em cliques nem em origens).
    const diaDesvio = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
    link.desviosDia = link.desviosDia || {};
    if (!link.desviosDia[diaDesvio]) {
      const dd = Object.keys(link.desviosDia).sort();
      while (dd.length >= 60) delete link.desviosDia[dd.shift()];
    }
    link.desviosDia[diaDesvio] = (link.desviosDia[diaDesvio] || 0) + 1;
    link.ultimoDesvio = new Date().toISOString();
    ggDirty = true;
    if (link.fallback) return res.redirect(302, link.fallback);
    const emerg = ggConviteEmergencia();
    if (emerg) {
      res.set('Cache-Control', 'no-store');
      return res.redirect(302, emerg);
    }
    return res.redirect(302, LINKS_FALLBACK);
  }

  g.entradas = (g.entradas || 0) + 1;
  g.cliques  = (g.cliques  || 0) + 1;
  link.cliques = (link.cliques || 0) + 1;
  // Historico diario por link (dia no fuso de SP; Brasil sem horario de verao,
  // entao -03:00 fixo e seguro). Mantem no maximo ~400 dias para o JSON nao crescer sem fim.
  const diaSP = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  link.cliquesDia = link.cliquesDia || {};
  if (!link.cliquesDia[diaSP]) {
    const dias = Object.keys(link.cliquesDia).sort();
    while (dias.length >= 400) delete link.cliquesDia[dias.shift()];
  }
  link.cliquesDia[diaSP] = (link.cliquesDia[diaSP] || 0) + 1;
  const origem = String(req.query.o || 'direto').slice(0, 40).replace(/[^\w.\-]/g, '') || 'direto';
  link.origens = link.origens || {};
  link.origens[origem] = (link.origens[origem] || 0) + 1;
  link.ultimoClique = new Date().toISOString();
  ggDirty = true;
  try { ccRegistrar(slug, g, origem, req); } catch (e) { console.error('[convite] registrar', e.message); }
  setImmediate(() => {
    try { antiMonitor.observarConvite({ ip: ipG, ipHash: ipHashG, ua: req.headers['user-agent'], slug, bloqueado: false }); }
    catch (e) { console.error('[convite] anti-monitor', e.message); }
  });

  res.set('Cache-Control', 'no-store');
  return res.redirect(302, g.convite);
}

// ── CLIQUES NO CONVITE, EVENTO A EVENTO ─────────────────────────────────────
// O rodizio ja soma cliques por link e por origem; para custo por ENTRADA
// CONFIRMADA e preciso o clique com hora e grupo de destino, porque o
// baileys-server casa cada clique com o ADD que o grupo registra nos minutos
// seguintes (ver /grupos/membros/trafego la). Buffer em memoria, gravado a cada
// 5 min em tsp/cliques_convite_<dia SP>.json: { eventos:[{ em, slug, jid, origem, utm?, cj?, an? }] }.
// utm: source/medium/campaign/content/term (até 160 caracteres cada); cj/an: ids
// do conjunto e do anúncio da Meta (?adset_id= / ?ad_id=, só dígitos, até 30).
// So clique HUMANO chega aqui (preview/meta/robo param antes).
const CC_FLUSH_MS = 5 * 60 * 1000;
const CC_DIAS_MEMORIA = 3;
const ccBuffer = {};        // dia -> [eventos]
let ccDirty = false;
function ccDiaSP(ms) { return new Date(ms - 3 * 60 * 60 * 1000).toISOString().slice(0, 10); }
function ccRegistrar(slug, g, origem, req) {
  const agora = Date.now();
  const dia = ccDiaSP(agora);
  const utm = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term']) {
    if (req.query[k]) utm[k.slice(4)] = String(req.query[k]).slice(0, 160);
  }
  // Parâmetro repetido chega como array: vale o primeiro.
  const idMeta = (v) => {
    if (Array.isArray(v)) v = v[0];
    if (v == null) return '';
    return String(v).replace(/\D/g, '').slice(0, 30);
  };
  const cj = idMeta(req.query.adset_id);
  const an = idMeta(req.query.ad_id);
  const ev = { em: new Date(agora).toISOString(), slug, jid: g.jid || null, origem };
  if (Object.keys(utm).length) ev.utm = utm;
  if (cj) ev.cj = cj;
  if (an) ev.an = an;
  (ccBuffer[dia] = ccBuffer[dia] || []).push(ev);
  ccDirty = true;
}
// 15/12/2026: o 1º envio passava e os seguintes falhavam com 409 ("is at <sha>
// but expected <sha>"): os outros flushes do proxy gravam no mesmo repo de dados
// no mesmo instante (timers de 5 min nascem juntos no boot). Agora cada dia tenta
// até 4 vezes relendo o SHA, o timer começa 70 s defasado e dois ciclos não se
// sobrepõem (ccFlushing).
const CC_TENTATIVAS = 4;
const CC_ESPERA_BASE_MS = 1500;
const CC_ATRASO_INICIAL_MS = 70 * 1000;
let ccFlushing = false;
async function ccFlush() {
  if (!ccDirty || ccFlushing) return;
  ccFlushing = true;
  try {
    // Até 15/12/2026 era `const pendentes = ccBuffer`: a mesma referência. Apagar
    // as chaves de ccBuffer esvaziava pendentes junto e nada era gravado. Agora as
    // chaves são movidas para um objeto novo antes de sair do buffer.
    const pendentes = {}; ccDirty = false;
    for (const k of Object.keys(ccBuffer)) { pendentes[k] = ccBuffer[k]; delete ccBuffer[k]; }
    for (const [dia, evs] of Object.entries(pendentes)) {
      const arquivo = 'tsp/cliques_convite_' + dia + '.json';
      let erro = null;
      for (let tentativa = 1; tentativa <= CC_TENTATIVAS; tentativa++) {
        try {
          // Cada tentativa parte do conteúdo recém-lido (SHA fresco) e acrescenta evs uma vez.
          const { data, sha } = await ghGetJson(arquivo, { eventos: [] });
          const acc = (data && Array.isArray(data.eventos)) ? data : { eventos: [] };
          acc.eventos.push(...evs);
          acc.atualizadoEm = new Date().toISOString();
          await ghPutJson(arquivo, acc, sha, 'cliques: convite ' + dia + ' (+' + evs.length + ')');
          erro = null;
          break;
        } catch (e) {
          erro = e;
          if (tentativa < CC_TENTATIVAS) {
            await new Promise(r => setTimeout(r, CC_ESPERA_BASE_MS * tentativa + Math.random() * CC_ESPERA_BASE_MS));
          }
        }
      }
      if (erro) {
        console.error('[convite flush]', dia, erro.message);
        (ccBuffer[dia] = ccBuffer[dia] || []).push(...evs);
        ccDirty = true;
      }
    }
  } finally {
    ccFlushing = false;
  }
}
let ccTimer = null;
const ccTimerInicio = setTimeout(() => {
  ccTimer = setInterval(ccFlush, CC_FLUSH_MS);
  if (ccTimer.unref) ccTimer.unref();
}, CC_ATRASO_INICIAL_MS);
if (ccTimerInicio.unref) ccTimerInicio.unref();

// GET /gg/cliques?dias=7 — eventos de clique no convite (gravados + buffer),
// do mais antigo ao mais novo. E o que o baileys-server le para casar com os ADDs.
app.get('/gg/cliques', async (req, res) => {
  try {
    const n = Math.min(31, Math.max(1, parseInt(req.query.dias, 10) || 7));
    const hojeMs = Date.now();
    const eventos = [];
    for (let i = n - 1; i >= 0; i--) {
      const dia = ccDiaSP(hojeMs - i * 86400000);
      const { data } = await ghGetJson('tsp/cliques_convite_' + dia + '.json', null);
      if (data && Array.isArray(data.eventos)) eventos.push(...data.eventos);
      if (ccBuffer[dia]) eventos.push(...ccBuffer[dia]);
    }
    eventos.sort((a, b) => String(a.em).localeCompare(String(b.em)));
    res.json({ ok: true, dias: n, total: eventos.length, eventos });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// Pergunta ao Baileys a contagem real de cada grupo e zera a estimativa local.
async function ggSincronizar(slugFiltro) {
  const est = await ggCarregar();
  const jids = new Set();
  for (const [slug, link] of Object.entries(est.links)) {
    if (slugFiltro && slug !== slugFiltro) continue;
    for (const g of (link.grupos || [])) if (g.jid) jids.add(g.jid);
  }
  if (!jids.size) return { ok: true, atualizados: 0 };

  let mapa = {};
  try {
    const url = GG_BAILEYS + '/grupos/info?jids=' + encodeURIComponent([...jids].join(','));
    const r = await fetch(url, { headers: cabecalhosBaileys(url), signal: AbortSignal.timeout(30000) });
    const d = await r.json();
    if (!d.ok) return { ok: false, erro: d.erro || 'baileys recusou', atualizados: 0 };
    for (const g of (d.grupos || [])) mapa[g.jid] = g;
  } catch (e) {
    return { ok: false, erro: 'baileys indisponivel: ' + e.message, atualizados: 0 };
  }

  const agora = new Date().toISOString();
  let n = 0;
  for (const [slug, link] of Object.entries(est.links)) {
    if (slugFiltro && slug !== slugFiltro) continue;
    for (const g of (link.grupos || [])) {
      const info = mapa[g.jid];
      if (!info || info.membros == null) { g.erro = (info && info.erro) || 'sem resposta'; continue; }
      g.nome     = info.nome || g.nome;
      g.membros  = info.membros;
      g.entradas = 0;                 // a contagem real ja absorveu quem entrou
      g.souAdmin = info.souAdmin;
      g.sincronizadoEm = agora;
      g.erro = null;
      n++;
    }
  }
  ggDirty = true;
  return { ok: true, atualizados: n };
}

async function ggBuscarConvite(jid, tokenOperador, refresh) {
  let status = 0;
  try {
    const r = await fetch(GG_BAILEYS + '/grupos/convite?' + (refresh ? 'refresh=1&' : '') +
      'jid=' + encodeURIComponent(jid),
      { headers: cabecalhosBaileys(GG_BAILEYS, tokenOperador ? { 'X-TSP-Token': tokenOperador } : {}),
        signal: AbortSignal.timeout(20000) });
    const d = await r.json().catch(() => null);
    if (!d) throw new Error('baileys respondeu HTTP ' + r.status + ' sem JSON');   // status 0: servidor fora
    status = r.status;
    if (!d.ok) throw new Error(d.erro || 'falha ao obter convite');
    return d.url;
  } catch (e) {
    const erro = new Error(e.message);
    erro.temporario = ggConvites.erroTemporario(status, e.message);
    throw erro;
  }
}

// Revalida convites em lotes pequenos e tenta AUTO-RENOVAR o que estiver morto
// antes de tirar o grupo de circulacao — na maioria das vezes o link so foi
// redefinido no app e o Baileys consegue um novo na hora. Fila, contraprova do
// lote inteiro morto e propagacao entre links: gg-convites.js.
const ggConvites    = require('./gg-convites.js');
const GG_BOOT_MS    = Date.now();
const GG_EXTRA_MS   = 2 * 60 * 1000;      // ciclo extra enquanto ha link com clique recente por conferir
const GG_EXTRA_INICIO_MS = 30 * 1000;
const ggConvitesAdiados = new Map();      // jid|convite -> ms da ultima tentativa sem resultado
const ggDescansoPagina = { ativo: false, ate: 0 };   // pagina do WhatsApp sem resposta conclusiva
let ggValidacaoEmCurso = null;

function ggOpcoesConvites() {
  return { agora: Date.now(), boot: GG_BOOT_MS, ttl: GG_CONVITE_TTL_MS, adiados: ggConvitesAdiados, descanso: ggDescansoPagina };
}

async function ggValidarConvites(est, slugFiltro, opcoes) {
  const r = await ggConvites.validar(est.links, Object.assign(ggOpcoesConvites(), {
    slugFiltro, forcar: !!(opcoes && opcoes.forcar), teto: (opcoes && opcoes.max) || GG_VALIDA_POR_CICLO,
  }), {
    vivo: ggConviteVivo,
    buscar: jid => ggBuscarConvite(jid, null, true),
    codigo: ggCodigoConvite,
    pausa: () => new Promise(ok => setTimeout(ok, GG_VALIDA_PAUSA_MS)),
    avisar: t => console.log(t),
    erro: t => console.error(t),
  });
  if (r.checados) ggDirty = true;
  return r;
}

// Um ciclo por vez: o do timer desiste se outro estiver rodando; o pedido a mao
// (/gg/validar) espera a vez.
async function ggValidarConvitesJob(slugFiltro, opcoes) {
  while (ggValidacaoEmCurso) {
    if (!(opcoes && opcoes.forcar)) return { checados: 0, mortos: 0, renovados: 0, inconclusivos: 0, pulado: true };
    await ggValidacaoEmCurso.catch(() => {});
  }
  const p = ggCarregar().then(est => ggValidarConvites(est, slugFiltro, opcoes));
  ggValidacaoEmCurso = p;
  try { return await p; } finally { ggValidacaoEmCurso = null; }
}

// Depois de um reinicio, os links com clique recente sao conferidos logo.
async function ggCicloExtra() {
  const est = await ggCarregar();
  if (ggConvites.temPendentes(est.links, ggOpcoesConvites())) await ggValidarConvitesJob();
}
const ggExtraInicio = setTimeout(() => {
  const rodar = () => ggCicloExtra().catch(e => console.error('[gg convites extra]', e.message));
  rodar();
  const t = setInterval(rodar, GG_EXTRA_MS);
  if (t.unref) t.unref();
}, GG_EXTRA_INICIO_MS);
if (ggExtraInicio.unref) ggExtraInicio.unref();

const ggSyncTimer = setInterval(() => {
  ggSincronizar().catch(e => console.error('[gg sync]', e.message));
  // Independente do sync: o Baileys pode estar fora e o convite continuar
  // precisando de checagem — sao duas falhas diferentes.
  ggValidarConvitesJob().catch(e => console.error('[gg convites]', e.message));
}, GG_SYNC_MS);
if (ggSyncTimer.unref) ggSyncTimer.unref();

const ggFlushTimer = setInterval(() => {
  if (ggDirty) ggSalvar('chore: distribuidor — flush de cliques').catch(e => console.error('[gg flush]', e.message));
}, GG_FLUSH_MS);
if (ggFlushTimer.unref) ggFlushTimer.unref();

// ── Redirect publico ─────────────────────────────────────────────────────────
// Dominio proprio do TSP: <host>/<slug> sem o /g/, para o link caber no anuncio.
// Aponte um CNAME do subdominio para este servico no Railway.
//
// A ORDEM IMPORTA: ggBase() usa o primeiro host da lista, e e ele que o painel
// exibe e copia. Por isso o dominio novo vem primeiro. Os hosts antigos ficam
// na lista de proposito — todo anuncio ja em circulacao aponta para eles, e
// tirar um daqui derruba o link no meio da campanha, nao no proximo deploy.
//
// grupo.* e ir.* convivem porque a landing usava 'grupo' e o distribuidor
// passou a 'ir': uma letra de diferenca entre dois destinos distintos era
// convite a colar o link errado no anuncio.
const GG_HOSTS = new Set(String(process.env.GG_HOSTS ||
  'ir.ticapromos.com.br,grupo.ticapromos.com.br,' +
  'grupo.tudosobrepromos.com,ir.tudosobrepromos.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
// Fallback de quem chega sem slug ou com slug morto: vai para a LANDING, nao
// para o site publico. Quem cai aqui estava tentando entrar num grupo — um
// link de anuncio truncado, um slug desativado — e a landing e a unica pagina
// com o CTA que essa pessoa procurava. O ?o=fallback separa esse trafego em
// origens{} no grupos-links.json; sem ele nao da para saber quanto clique
// esta se perdendo por link quebrado.
const GG_HOME = process.env.GG_HOME || 'https://grupos.ticapromos.com.br/?o=fallback';

// ══ ROTEADOR DO TICO (22/11/2026) ════════════════════════════════════════════
// ir.ticapromos.com.br/tico[?text=...] → wa.me de um dos numeros do Tico.
// Motivo: o link wa.me direto para um numero so, divulgado em todos os grupos,
// derrubou o tico-02 (pico de conversas novas). Quem escolhe o numero e o
// baileys-server (GET /avisos-preco/rodizio): so numero conectado e com o QR do
// envio logado, o com mais folga no dia. O cookie tico_c guarda o numero da
// pessoa: quem ja falou com um Tico volta sempre para ele (se ele estiver no ar).
// Baileys fora do ar: usa a ultima resposta boa (2 h); sem nada, a pagina dos alertas.
const TICO_TEXTO_PADRAO = 'Oi, Tico! Quero criar um alerta de preço';
let ticoUltimo = null;   // { conta, numero, em }
function ticoCookie(req) {
  const m = /(?:^|;\s*)tico_c=([a-z0-9_-]{2,24})/i.exec(String(req.headers.cookie || ''));
  return m ? m[1].toLowerCase() : '';
}
app.use(async (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!GG_HOSTS.has(String(req.hostname || '').toLowerCase())) return next();
  if (!/^\/tico\/?$/i.test(req.path)) return next();
  const atual = ticoCookie(req);
  const preview = classificarTrafego(req) !== 'humano';
  let r = null;
  try {
    const u = GG_BAILEYS + '/avisos-preco/rodizio?atual=' + encodeURIComponent(atual) + (preview ? '&preview=1' : '');
    const resp = await fetch(u, { timeout: 2500, headers: cabecalhosBaileys(u) });
    const j = await resp.json().catch(() => null);
    if (j && j.ok && j.numero) { r = j; ticoUltimo = { conta: j.conta, numero: j.numero, em: Date.now() }; }
  } catch (e) { /* cai no ultimo bom */ }
  if (!r && ticoUltimo && Date.now() - ticoUltimo.em < 2 * 3600000) r = ticoUltimo;
  res.set('Cache-Control', 'no-store');
  if (!r) return res.redirect(302, 'https://ticapromos.com.br/avisos/');
  const texto = String(req.query.text || req.query.t || TICO_TEXTO_PADRAO).slice(0, 500);
  if (!preview && r.conta) {
    res.append('Set-Cookie', 'tico_c=' + r.conta + '; Max-Age=31536000; Path=/; Domain=.ticapromos.com.br; SameSite=Lax; Secure');
  }
  return res.redirect(302, 'https://wa.me/' + String(r.numero).replace(/\D/g, '') + '?text=' + encodeURIComponent(texto));
});

app.use(async (req, res, next) => {
  if (!GG_HOSTS.has(String(req.hostname || '').toLowerCase())) return next();
  if (req.path === '/' || req.path === '') return res.redirect(302, GG_HOME);
  const m = req.path.match(/^\/([a-zA-Z0-9\-_]{1,40})$/);
  if (!m) return next();
  const slug = m[1].toLowerCase();
  if (RESERVADOS_IR.has(slug)) return next();   // /ping, /health etc seguem funcionando
  let est, falhou = false;
  try { est = await ggCarregar(); }
  catch (e) { est = ggEstado || { links: {} }; falhou = true; }
  // Slug desconhecido com leitura OK = slug realmente inexistente -> home.
  // Se a leitura falhou, quem decide e o ggHandle (cai na emergencia).
  if (!falhou && !est.links[slug]) return res.redirect(302, GG_HOME);
  return ggHandle(req, res, slug, falhou);
});

app.get(/^\/g\/([a-zA-Z0-9\-_]{1,40})$/, (req, res) =>
  ggHandle(req, res, String(req.params[0] || '').toLowerCase()));

// ══ LINKS RASTREADOS DO TICA PROMOS ══════════════════════════════════════════
// ir.ticapromos.com.br/<loja>/<codigo>-<grupo>   ex: /amazon/49SiL-15
//
// O baileys-server troca cada link de loja das mensagens do TSP por um destes
// (links-rastreio.js) e e a fonte da verdade do mapa codigo -> destino. Aqui
// so resolvemos e contamos. Ordem de resolucao no clique:
//   1. cache em memoria
//   2. GET no baileys /links-rastreio/:codigo  (link acabou de sair)
//   3. shard diario no repo de dados            (baileys fora do ar)
// O pedaco <loja> e so para quem le: nao entra na resolucao, entao um link com
// a loja errada no caminho continua funcionando e contando.
//
// Cliques: buffer em memoria, gravados a cada 5 min em
// tsp/cliques_links_<dia do envio>.json — { "<base>-<grupo>": { t, u, h } }
//   t = total, u = unicos (IP+UA, janela de 30 min), h = cliques por hora desde
//   o envio (0..47 e "48+"). Bots de preview seguem o 302 mas nao contam.
// Links FIXOS (codigo com prefixo 'z', ex: /shopee/zK3a9-15): mapa permanente
// em tsp/links_fixos.json e cliques por dia em tsp/cliques_links_fixos.json —
// { "<base>-<grupo>": { t, u, h: { "AAAA-MM-DD": n } } }.
// Rota pertence a este host e ao dominio nativo (/l/<loja>/<codigo> para teste).
const RL_B62        = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const RL_EPOCA      = Date.UTC(2026, 0, 1);
const RL_RE_PATH    = /^\/([a-z]{2,20})\/([0-9A-Za-z]{5})-([A-Z0-9]{2,3})\/?$/;
const RL_FALLBACK   = process.env.RASTREIO_FALLBACK || 'https://ticapromos.com.br/';
const RL_FLUSH_MS   = 5 * 60 * 1000;
const RL_UNICO_MS   = 30 * 60 * 1000;
// Anti-monitor: bloqueia so sinal forte antes do 302 e registra o resto (anti-monitor.js)
const antiMonitor   = require('./anti-monitor.js');
antiMonitor.iniciar({ fetch, ghGetJson, ghPutJson });
const rlCache       = new Map();   // base -> registro {url, enviadoEm, grupos:{suf:{destino}}}
const rlShards      = new Map();   // dia -> { ts, links }
const rlUnicos      = new Map();   // hash -> expira
const rlBuffer      = {};          // dia -> { codigo: { t, u, h:{} } }
let   rlDirty       = false;

function rlDiaDoCodigo(base) {
  const idx = RL_B62.indexOf(base[0]) * 62 + RL_B62.indexOf(base[1]);
  return new Date(RL_EPOCA + idx * 86400000).toISOString().slice(0, 10);
}

async function rlResolver(base) {
  if (rlCache.has(base)) return rlCache.get(base);
  let reg = null;
  try {
    const r = await fetch(GG_BAILEYS + '/links-rastreio/' + base, { headers: cabecalhosBaileys(GG_BAILEYS), signal: AbortSignal.timeout(2500) });
    if (r.ok) { const d = await r.json(); if (d && d.ok) reg = d; }
  } catch (e) { /* cai no shard */ }
  if (!reg) {
    const dia = base[0] === 'z' ? 'fixos' : rlDiaDoCodigo(base);
    let sh = rlShards.get(dia);
    if (!sh || Date.now() - sh.ts > 60 * 1000) {
      const arq = dia === 'fixos' ? 'tsp/links_fixos.json' : 'tsp/links_rastreio_' + dia + '.json';
      const { data } = await ghGetJson(arq, null);
      sh = { ts: Date.now(), links: (data && data.links) || {} };
      rlShards.set(dia, sh);
      const dias = [...rlShards.keys()].sort();
      while (dias.length > 10) rlShards.delete(dias.shift());
    }
    reg = sh.links[base] || null;
  }
  if (reg) {
    rlCache.set(base, reg);
    if (rlCache.size > 5000) rlCache.delete(rlCache.keys().next().value);
  }
  return reg;
}

function rlDestinoValido(u) {
  try { const x = new URL(String(u)); return (x.protocol === 'https:' || x.protocol === 'http:') ? x.toString() : null; }
  catch (e) { return null; }
}

function rlHojeSP() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

function rlContar(req, base, suf, reg, classe = 'humano') {
  const fixo = base[0] === 'z';
  const dia = fixo ? 'fixos' : rlDiaDoCodigo(base);
  const codigo = base + '-' + suf;
  const b = (rlBuffer[dia] = rlBuffer[dia] || {});
  const c = (b[codigo] = b[codigo] || { t: 0, u: 0, h: {} });
  // Nao-humano: registra em 'b' e para por aqui — nao entra em t/u/h.
  if (classe !== 'humano') { c.b = (c.b || 0) + 1; rlDirty = true; return; }
  const rajada = vigiaEhRajada(req, codigo);
  req._rlRajada = rajada;
  if (rajada) { c.v = (c.v || 0) + 1; vigiaRegistrar('rajada', req, codigo); }
  c.t++;
  const ip = ipDoPedido(req);
  const chave = crypto.createHash('sha1').update(ip + '|' + (req.headers['user-agent'] || '') + '|' + codigo).digest('base64').slice(0, 16);
  const agora = Date.now();
  const unico = !rajada && !(rlUnicos.get(chave) > agora);
  if (unico) { c.u++; }
  rlUnicos.set(chave, agora + RL_UNICO_MS);
  const env = Date.parse(reg.enviadoEm || '');
  if (fixo) {
    const k = rlHojeSP();
    c.h[k] = (c.h[k] || 0) + 1;
    if (unico) { c.hu = c.hu || {}; c.hu[k] = (c.hu[k] || 0) + 1; }
  } else if (Number.isFinite(env)) {
    const horas = Math.floor(Math.max(0, agora - env) / 3600000);
    const k = horas >= 48 ? '48+' : String(horas);
    c.h[k] = (c.h[k] || 0) + 1;
  }
  rlDirty = true;
}

async function rlFlush() {
  if (!rlDirty) return;
  const pendentes = JSON.parse(JSON.stringify(rlBuffer));
  for (const k of Object.keys(rlBuffer)) delete rlBuffer[k];
  rlDirty = false;
  const agoraMs = Date.now();
  for (const [k, exp] of rlUnicos) if (exp <= agoraMs) rlUnicos.delete(k);
  for (const dia of Object.keys(pendentes)) {
    const arquivo = 'tsp/cliques_links_' + dia + '.json';   // dia 'fixos' -> cliques_links_fixos.json
    try {
      // SHA sempre fresco, imediatamente antes do PUT
      const { data, sha } = await ghGetJson(arquivo, {});
      const acc = (data && typeof data === 'object') ? data : {};
      for (const [codigo, d] of Object.entries(pendentes[dia])) {
        const a = acc[codigo] || (acc[codigo] = { t: 0, u: 0, h: {} });
        a.t = (a.t || 0) + d.t;
        a.u = (a.u || 0) + d.u;
        if (d.b) a.b = (a.b || 0) + d.b;
        if (d.v) a.v = (a.v || 0) + d.v;
        a.h = a.h || {};
        for (const [h, n] of Object.entries(d.h)) a.h[h] = (a.h[h] || 0) + n;
        if (d.hu) { a.hu = a.hu || {}; for (const [h, n] of Object.entries(d.hu)) a.hu[h] = (a.hu[h] || 0) + n; }
        a.ultimo = new Date().toISOString();
      }
      await ghPutJson(arquivo, acc, sha, 'cliques: links rastreados TSP ' + dia);
    } catch (e) {
      console.error('[links flush]', dia, e.message);
      // devolve ao buffer para nao perder contagem
      const b = (rlBuffer[dia] = rlBuffer[dia] || {});
      for (const [codigo, d] of Object.entries(pendentes[dia])) {
        const c = (b[codigo] = b[codigo] || { t: 0, u: 0, h: {} });
        c.t += d.t; c.u += d.u;
        if (d.b) c.b = (c.b || 0) + d.b;
        if (d.v) c.v = (c.v || 0) + d.v;
        for (const [h, n] of Object.entries(d.h)) c.h[h] = (c.h[h] || 0) + n;
        if (d.hu) { c.hu = c.hu || {}; for (const [h, n] of Object.entries(d.hu)) c.hu[h] = (c.hu[h] || 0) + n; }
      }
      rlDirty = true;
    }
  }
}
const rlTimer = setInterval(rlFlush, RL_FLUSH_MS);
if (rlTimer.unref) rlTimer.unref();

async function rlHandle(req, res, base, suf) {
  const t0 = process.hrtime.bigint();
  const origem = rlCache.has(base) ? 'cache' : 'rede';
  let reg = null;
  try { reg = await rlResolver(base); }
  catch (e) { console.error('[links] resolver', base, e.message); }
  if (!reg) return res.redirect(302, RL_FALLBACK);
  const g = (reg.grupos && reg.grupos[suf]) || {};
  const destino = rlDestinoValido(g.destino || reg.url);
  if (!destino) return res.redirect(302, RL_FALLBACK);
  // Anti-monitor (anti-monitor.js): so sinal forte recebe a pagina generica
  // (programa, HEAD, servidor com 5+ cliques, 60+ ofertas no dia). Decisao em memoria, em
  // microssegundos; erro = libera. Todo o resto segue para o destino.
  // A resposta sai PRIMEIRO; contagem e registro rodam depois (setImmediate),
  // para o cliente nunca esperar por elas.
  const ip = ipDoPedido(req);
  const ipHash = vigiaHashIp(ip);
  const classe = classificarTrafego(req);
  let bloq = { bloquear: false };
  try { bloq = antiMonitor.decidir({ ip, ipHash, metodo: req.method, classe, codigo: base + '-' + suf, ua: req.headers['user-agent'] }) || bloq; } catch (e) { /* libera */ }
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  if (bloq.bloquear) res.status(200).type('html').send(antiMonitor.paginaBloqueio(ipHash));
  else res.redirect(302, destino);
  try { antiMonitor.registrarLatencia(Number(process.hrtime.bigint() - t0) / 1e6, origem); } catch (e) { /* so medida */ }
  setImmediate(() => {
    try {
      const codigo = base + '-' + suf;
      // Bloqueado nao conta como clique de gente (vai para 'b', como robo)
      const classeConta = bloq.bloquear && classe === 'humano' ? 'robo' : classe;
      vigiaRegistrar(classeConta, req, codigo);
      rlContar(req, base, suf, reg, classeConta);
      antiMonitor.observar({ ip, ipHash, ua: req.headers['user-agent'], metodo: req.method,
        classe, rajada: req._rlRajada === true, codigo, grupo: suf,
        bloqueado: bloq.bloquear === true, motivoBloqueio: bloq.motivo });
    } catch (e) { console.error('[links] contar', e.message); }
  });
}

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!GG_HOSTS.has(String(req.hostname || '').toLowerCase())) return next();
  const m = req.path.match(RL_RE_PATH);
  if (!m) return next();
  return rlHandle(req, res, m[2], m[3]);
});

app.get(/^\/l\/([a-z]{2,20})\/([0-9A-Za-z]{5})-([A-Z0-9]{2,3})\/?$/, (req, res) =>
  rlHandle(req, res, req.params[1], req.params[2]));

// Relatorio para o painel TSP: envios dos ultimos N dias com cliques por grupo.
// ?dias=7 (max 31). Soma o gravado com o que ainda esta no buffer.
app.get('/links-stats', async (req, res) => {
  try {
    const n = Math.min(31, Math.max(1, parseInt(req.query.dias, 10) || 7));
    const hoje = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00Z');
    const envios = [];
    for (let i = 0; i < n; i++) {
      const dia = new Date(hoje.getTime() - i * 86400000).toISOString().slice(0, 10);
      const [lk, cl] = await Promise.all([
        ghGetJson('tsp/links_rastreio_' + dia + '.json', null),
        ghGetJson('tsp/cliques_links_' + dia + '.json', {}),
      ]);
      const links = (lk.data && lk.data.links) || {};
      const cliques = cl.data || {};
      const buf = rlBuffer[dia] || {};
      for (const [base, r] of Object.entries(links)) {
        const grupos = {};
        let t = 0, u = 0, bots = 0, vig = 0; const h = {};
        for (const [suf, g] of Object.entries(r.grupos || {})) {
          const cod = base + '-' + suf;
          const a = cliques[cod] || {}, b = buf[cod] || {};
          const gt = (a.t || 0) + (b.t || 0), gu = (a.u || 0) + (b.u || 0);
          const gb = (a.b || 0) + (b.b || 0), gv = (a.v || 0) + (b.v || 0);
          grupos[suf] = { jid: g.jid || null, nome: g.nome || null, t: gt, u: gu, b: gb, v: gv };
          t += gt; u += gu; bots += gb; vig += gv;
          for (const src of [a.h || {}, b.h || {}]) for (const [k, v] of Object.entries(src)) h[k] = (h[k] || 0) + v;
        }
        envios.push({
          codigo: base, dia, tipo: r.tipo, loja: r.loja, slugLoja: r.slugLoja, produto: r.produto,
          titulo: r.titulo, preco: r.preco, precoDe: r.precoDe, desconto: r.desconto, categoria: r.categoria,
          cupom: r.cupom, cupomValor: r.cupomValor, cupomTipo: r.cupomTipo, ofertaId: r.ofertaId,
          enviadoEm: r.enviadoEm, url: r.url, cliques: t, unicos: u, bots, vigiados: vig, porHora: h, grupos,
        });
      }
    }
    envios.sort((a, b) => String(b.enviadoEm).localeCompare(String(a.enviadoEm)));

    // Links fixos: cliques e usos (mensagens que levaram o link) dentro do periodo.
    const diasPeriodo = new Set();
    for (let i = 0; i < n; i++) diasPeriodo.add(new Date(hoje.getTime() - i * 86400000).toISOString().slice(0, 10));
    const [fx, fc] = await Promise.all([
      ghGetJson('tsp/links_fixos.json', null),
      ghGetJson('tsp/cliques_links_fixos.json', {}),
    ]);
    const fLinks = (fx.data && fx.data.links) || {};
    const fCliques = fc.data || {};
    const fBuf = rlBuffer.fixos || {};
    const fixos = Object.entries(fLinks).map(([base, r]) => {
      let t = 0, u = 0, usos = 0; const porDia = {}; const grupos = {};
      for (const [d, q] of Object.entries(r.usos || {})) if (diasPeriodo.has(d)) usos += q;
      for (const [suf, g] of Object.entries(r.grupos || {})) {
        const cod = base + '-' + suf;
        let gt = 0;
        for (const src of [fCliques[cod] || {}, fBuf[cod] || {}]) {
          for (const [d, q] of Object.entries(src.h || {})) {
            if (!diasPeriodo.has(d)) continue;
            gt += q; porDia[d] = (porDia[d] || 0) + q;
          }
          for (const [d, q] of Object.entries(src.hu || {})) if (diasPeriodo.has(d)) u += q;
        }
        grupos[suf] = { jid: g.jid || null, nome: g.nome || null, t: gt };
        t += gt;
      }
      return { codigo: base, rotulo: r.rotulo, loja: r.loja, slugLoja: r.slugLoja, url: r.url,
               criadoEm: r.criadoEm, ultimoUso: r.ultimoUso, usos, cliques: t, unicos: u, porDia, grupos };
    }).filter(x => x.usos || x.cliques).sort((a, b) => b.cliques - a.cliques);

    res.json({ ok: true, dias: n, envios, fixos });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// Anti-monitor: quem seria barrado e quem foi bloqueado (modo em ANTI_MONITOR_MODO).
// ?dia=AAAA-MM-DD (padrao hoje) &top=50 (IPs, max 500). IP so em hash.
app.get('/links/monitor', async (req, res) => {
  try {
    const rel = await antiMonitor.relatorio(req.query.dia, parseInt(req.query.top, 10) || 50);
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, ...antiMonitor.estado(), ...rel });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Codigo que a pessoa bloqueada mandou ao suporte: motivo, grupos e cliques
// do IP nos ultimos 7 dias (?dias=, max 14). Operador (X-CDV-Op).
app.get('/links/monitor/codigo/:codigo', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const r = await antiMonitor.buscarCodigo(req.params.codigo, parseInt(req.query.dias, 10) || 7);
    if (!r) return res.status(404).json({ ok: false, erro: 'codigo nao encontrado' });
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, ...r });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Libera o IP do codigo (gente de verdade) ou bloqueia de novo ({desfazer:true}).
// Body: { codigo, obs?, desfazer? }. Operador (X-CDV-Op).
app.post('/links/monitor/liberar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const b = req.body || {};
    const r = await antiMonitor.liberar(b.codigo, b.obs, b.desfazer === true);
    res.status(r.ok ? 200 : 404).json(r);
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

app.post('/links-stats/flush', async (req, res) => {
  try { await rlFlush(); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Deploy do Railway manda SIGTERM: grava os cliques em buffer (deste contador
// e do /ir) antes de sair, com teto para nao segurar o encerramento.
process.once('SIGTERM', () => {
  const sair = () => process.exit(0);
  const teto = setTimeout(sair, 8000);
  Promise.allSettled([rlFlush(), flushCliques(), antiMonitor.flush(), ccFlush()]).finally(() => { clearTimeout(teto); sair(); });
});

// Base publica que o painel de gestao exibe/copia. Sai do GG_HOSTS para nao
// existir URL hardcoded no front quando o dominio mudar.
function ggBase() {
  const h = [...GG_HOSTS][0];
  return h ? 'https://' + h + '/' : 'https://cdv-proxy-production.up.railway.app/g/';
}

// ── Gestao ───────────────────────────────────────────────────────────────────
app.get('/gg/links', async (req, res) => {
  try {
    const tid = await tenantDaReqGg(req);
    if (!tid) return res.status(401).json({ ok:false, erro:'sessao invalida — faca login novamente' });
    const est = await ggCarregar();
    const links = Object.entries(est.links)
      .filter(([, l]) => (l.tenant || 'tsp') === tid)
      .map(([slug, l]) => ({
      slug,
      nome: l.nome || slug,
      modo: l.modo || 'igual',
      limite: ggLimite(l),
      ativo: l.ativo !== false,
      fallback: l.fallback || '',
      cliques: l.cliques || 0,
      cliquesDia: l.cliquesDia || {},
      origens: l.origens || {},
      ultimoClique: l.ultimoClique || null,
      criadoEm: l.criadoEm || null,
      disponiveis: ggElegiveis(l).length,
      usandoReserva: ggUsandoReserva(l),
      desviosDia: l.desviosDia || {},
      ultimoDesvio: l.ultimoDesvio || null,
      grupos: (l.grupos || []).map(g => ({
        jid: g.jid, nome: g.nome || null, convite: g.convite || '',
        ativo: g.ativo !== false, reserva: g.reserva === true,
        membros: g.membros == null ? null : g.membros,
        entradas: g.entradas || 0, ocupacao: ggOcupacao(g), cliques: g.cliques || 0,
        souAdmin: g.souAdmin === undefined ? null : g.souAdmin,
        sincronizadoEm: g.sincronizadoEm || null, erro: g.erro || null,
        cheio: ggOcupacao(g) >= ggLimite(l),
        conviteMorto: g.conviteMorto === true,
        conviteChecadoEm: g.conviteChecadoEm || null,
        conviteErro: g.conviteErro || null,
        pausadoAte: g.pausadoAte || null,
        pausaMotivo: g.pausaMotivo || null,
      })),
    })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    res.json({ ok: true, total: links.length, links, base: ggBase(), atualizadoEm: est.atualizadoEm || null });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Upsert por slug. Grupos novos ganham o convite na hora; os que ja existiam
// preservam contagem, cliques e convite ja obtido.
app.post('/gg/links', async (req, res) => {
  const b = req.body || {};
  const slug = String(b.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9\-_]{1,40}$/.test(slug)) {
    return res.status(400).json({ ok: false, erro: 'slug invalido (use a-z, 0-9, - e _)' });
  }
  if (RESERVADOS_IR.has(slug)) return res.status(400).json({ ok: false, erro: 'slug reservado' });
  try {
    const tid = await tenantDaReqGg(req);
    if (!tid) return res.status(401).json({ ok:false, erro:'sessao invalida — faca login novamente' });
    const est = await ggCarregar();
    // Slug e global (a URL publica /g/<slug> nao tem operador): um operador nao
    // pode assumir o slug de outro.
    if (est.links[slug] && (est.links[slug].tenant || 'tsp') !== tid) {
      return res.status(409).json({ ok:false, erro:'slug ja em uso por outra operacao — escolha outro' });
    }
    const atual = est.links[slug] || { criadoEm: new Date().toISOString(), ponteiro: 0, cliques: 0, origens: {}, tenant: tid };
    atual.tenant = atual.tenant || tid;
    const antigos = new Map((atual.grupos || []).map(g => [g.jid, g]));

    const grupos = [];
    const avisos = [];
    for (const item of (Array.isArray(b.grupos) ? b.grupos : [])) {
      const jid = String(item.jid || '').trim();
      if (!jid.endsWith('@g.us')) continue;
      const velho = antigos.get(jid) || {};
      const g = {
        jid,
        nome: item.nome || velho.nome || null,
        convite: velho.convite || '',
        ativo: item.ativo !== false,
        // Ausente no corpo = mantem o que estava (a tela antiga nao manda o campo).
        reserva: item.reserva !== undefined ? item.reserva === true : velho.reserva === true,
        membros: velho.membros == null ? null : velho.membros,
        entradas: velho.entradas || 0,
        cliques: velho.cliques || 0,
        souAdmin: velho.souAdmin,
        sincronizadoEm: velho.sincronizadoEm || null,
        erro: velho.erro || null,
        // Sem isto, salvar o link pela tela devolvia ao rodizio todo grupo de
        // convite travado (a marca sumia e o lead ia para link morto).
        conviteMorto: velho.conviteMorto === true,
        conviteChecadoEm: velho.conviteChecadoEm || null,
        conviteErro: velho.conviteErro || null,
        pausadoAte: velho.pausadoAte || null,
        pausaMotivo: velho.pausaMotivo || null,
      };
      if (!g.convite) {
        try { g.convite = await ggBuscarConvite(jid, req.headers['x-tsp-token']); g.erro = null; }
        catch (e) { g.erro = e.message; avisos.push((g.nome || jid) + ': ' + e.message); }
      }
      grupos.push(g);
    }

    est.links[slug] = Object.assign(atual, {
      nome: String(b.nome || atual.nome || slug).slice(0, 80),
      modo: ['igual', 'sequencial', 'aleatorio'].includes(b.modo) ? b.modo : (atual.modo || 'igual'),
      limite: Math.min(Math.max(Number(b.limite) || GG_LIMITE_PADRAO, 1), GG_TETO_WA),
      ativo: b.ativo !== false,
      fallback: String(b.fallback || atual.fallback || '').slice(0, 300),
      ogTitulo: String(b.ogTitulo || atual.ogTitulo || '').slice(0, 120),
      ogDesc: String(b.ogDesc || atual.ogDesc || '').slice(0, 200),
      grupos,
    });

    await ggSincronizar(slug).catch(() => {});
    await ggSalvar('chore: distribuidor — salva link ' + slug);
    res.json({ ok: true, slug, avisos });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

app.post('/gg/links/excluir', async (req, res) => {
  const slug = String((req.body || {}).slug || '').trim().toLowerCase();
  if (!slug) return res.status(400).json({ ok: false, erro: 'informe slug' });
  try {
    const tid = await tenantDaReqGg(req);
    if (!tid) return res.status(401).json({ ok:false, erro:'sessao invalida — faca login novamente' });
    const est = await ggCarregar();
    if (!est.links[slug] || (est.links[slug].tenant || 'tsp') !== tid) {
      return res.status(404).json({ ok: false, erro: 'slug nao encontrado' });
    }
    delete est.links[slug];
    await ggSalvar('chore: distribuidor — remove link ' + slug);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Renova o convite de um grupo (usar quando o link for revogado no WhatsApp)
app.post('/gg/convite', async (req, res) => {
  const b = req.body || {};
  const slug = String(b.slug || '').trim().toLowerCase();
  const jid  = String(b.jid || '').trim();
  try {
    const tid = await tenantDaReqGg(req);
    if (!tid) return res.status(401).json({ ok:false, erro:'sessao invalida — faca login novamente' });
    const est = await ggCarregar();
    const link = est.links[slug];
    if (!link || (link.tenant || 'tsp') !== tid) return res.status(404).json({ ok: false, erro: 'slug nao encontrado' });
    const g = (link.grupos || []).find(x => x.jid === jid);
    if (!g) return res.status(404).json({ ok: false, erro: 'grupo nao esta neste link' });
    const r = await fetch(GG_BAILEYS + '/grupos/convite?refresh=1&jid=' + encodeURIComponent(jid),
      { headers: cabecalhosBaileys(GG_BAILEYS, req.headers['x-tsp-token'] ? { 'X-TSP-Token': req.headers['x-tsp-token'] } : {}),
        signal: AbortSignal.timeout(20000) });
    const d = await r.json();
    if (!d.ok) { g.erro = d.erro; ggDirty = true; return res.status(502).json({ ok: false, erro: d.erro }); }
    g.convite = d.url; g.erro = null;
    await ggSalvar('chore: distribuidor — renova convite ' + slug);
    res.json({ ok: true, url: d.url });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Convite que acabou de ser redefinido: o baileys-server avisa na hora, sem esperar
// a revisao periodica. Vale em todos os links do grupo. A url nunca vai para o log.
app.post('/gg/convite-novo', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const jid = String(b.jid || '').trim();
  const cod = ggCodigoConvite(b.url);
  if (!jid.endsWith('@g.us')) return res.status(400).json({ ok: false, erro: 'jid invalido' });
  if (!cod) return res.status(400).json({ ok: false, erro: 'url de convite invalida' });
  const motivo = String(b.motivo || '').replace(/\S*chat\.whatsapp\.com\S*/gi, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  try {
    const est = await ggCarregar();
    const links = ggConvites.adotarConvite(est.links, jid, 'https://chat.whatsapp.com/' + cod, new Date().toISOString());
    if (!links.length) return res.status(404).json({ ok: false, erro: 'grupo nao esta em nenhum link' });
    for (const k of ggConvitesAdiados.keys()) if (k.startsWith(jid + '|')) ggConvitesAdiados.delete(k);
    ggDirty = true;                                // se a gravacao falhar, o flush tenta de novo
    console.log('[gg] convite novo recebido: ' + jid + ' em ' + links.join(', ') + (motivo ? ' (' + motivo + ')' : ''));
    await ggSalvar('chore: distribuidor — convite novo');
    res.json({ ok: true, jid, links });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Tira um grupo do rodizio por um tempo (o baileys-server pede quando ve entrada
// em massa suspeita). minutos 0 libera na hora; a volta e sozinha no prazo. Nunca
// pausa o ultimo grupo elegivel de um link: esses voltam em semPausa.
app.post('/gg/pausar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const jid = String(b.jid || '').trim();
  if (!jid.endsWith('@g.us')) return res.status(400).json({ ok: false, erro: 'jid invalido' });
  if (!ggPausa.minutosValidos(b.minutos)) {
    return res.status(400).json({ ok: false, erro: 'minutos deve ser um inteiro de 0 a ' + ggPausa.MAX_MINUTOS });
  }
  const motivo = String(b.motivo || '').trim().slice(0, 200);
  try {
    const est = await ggCarregar();
    const r = ggPausa.aplicarPausa(est.links, jid, b.minutos, motivo, ggElegiveis);
    if (!r.achou) return res.status(404).json({ ok: false, erro: 'grupo nao esta ativo em nenhum link' });
    ggDirty = true;                                // se a gravacao falhar, o flush tenta de novo
    await ggSalvar('chore: distribuidor — ' + (b.minutos ? 'pausa' : 'libera') + ' grupo');
    res.json({ ok: true, jid, pausadoAte: r.pausadoAte, pausado: r.pausado, semPausa: r.semPausa });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

app.post('/gg/sync', async (req, res) => {
  const slug = String((req.body || {}).slug || '').trim().toLowerCase() || null;
  try {
    const r = await ggSincronizar(slug);
    if (ggDirty) await ggSalvar('chore: distribuidor — sincroniza contagens');
    res.json(r);
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Forca a checagem dos convites agora, ignorando o TTL de 6h. Use depois de
// mexer nos links dentro do WhatsApp.
app.post('/gg/validar', async (req, res) => {
  const b = req.body || {};
  const slug = String(b.slug || '').trim().toLowerCase() || null;
  try {
    const r = await ggValidarConvitesJob(slug, { forcar: true, max: 50 });
    if (ggDirty) await ggSalvar('chore: distribuidor — valida convites');
    res.json(Object.assign({ ok: true }, r));
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Diagnostico do distribuidor: diz se o estado esta carregado, quantos links
// existem e se a emergencia esta armada. Serve para monitorar degradacao sem
// precisar abrir o painel.
app.get('/gg/saude', async (req, res) => {
  let leituraOk = true, erro = null, nLinks = 0;
  try {
    const est = await ggCarregar();
    nLinks = Object.keys(est.links || {}).length;
  } catch (e) { leituraOk = false; erro = e.message; }
  res.json({
    ok: leituraOk && nLinks > 0,
    leituraOk,
    erro,
    estadoCarregado: ggCarregado,
    links: nLinks,
    pendenteGravacao: ggDirty,
    emergenciaConfigurada: GG_EMERGENCIA.length,
    atualizadoEm: (ggEstado && ggEstado.atualizadoEm) || null,
  });
});

// Checagem silenciosa do X-CDV-Op (nao responde nada): serve para rota publica
// que devolve um campo a mais so para quem manda a chave. Sem CAMPANHAS_KEY
// configurada ninguem passa.
function opValido(req) {
  const chave = process.env.CAMPANHAS_KEY || '';
  if (!chave) return false;
  try { return crypto.timingSafeEqual(hashOp(req.headers['x-cdv-op'] || ''), hashOp(chave)); }
  catch (e) { return false; }
}

// Vagas por porta, sem convites: o que o baileys-server precisa para a trava de
// "porta fechada" (nenhum grupo elegivel: a landing esta mandando para a
// emergencia) e para o aviso de porta perto de encher. Publica e sem jids; com
// X-CDV-Op valido cada porta ganha `jids` (grupos ativos), que o baileys-server
// usa como limite por grupo nas vagas de /grupos/membros/hoje.
app.get('/gg/vagas', async (req, res) => {
  try {
    const est = await ggCarregar();
    const comJids = opValido(req);
    const portas = Object.entries(est.links || {}).map(([slug, link]) => {
      const lim = ggLimite(link);
      // `grupos` conta TODO grupo ativo, inclusive de convite travado. Antes ele
      // excluia os travados: com o unico grupo do Bebidas travado a conta dava
      // 0 grupos, `fechada` saia false e a trava nunca disparou (17–18/10/2026).
      const ativos = (link.grupos || []).filter(g => g.ativo !== false);
      const eleg = ggElegiveis(link);
      const vagas = eleg.reduce((s, g) => s + Math.max(0, lim - ggOcupacao(g)), 0);
      const travados = ativos.filter(g => g.convite && g.conviteMorto === true)
        .map(g => ({ nome: g.nome || g.jid, reserva: g.reserva === true, desde: g.conviteChecadoEm || null }));
      const semConvite = ativos.filter(g => !g.convite).length;
      const cheios = ativos.filter(g => g.convite && g.conviteMorto !== true && ggOcupacao(g) >= lim).length;
      const pausados = ativos.filter(g => ggPausa.pausado(g)).map(g => ({ nome: g.nome || null, ate: g.pausadoAte }));
      const fechada = link.ativo !== false && ativos.length > 0 && eleg.length === 0;
      const motivo = !fechada ? null
        : pausados.length ? 'misto'
        : travados.length && !cheios ? 'convite'
        : cheios && !travados.length ? 'teto' : 'misto';
      const diaSP = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const porta = { slug, ativo: link.ativo !== false, limite: lim, grupos: ativos.length, elegiveis: eleg.length, vagas,
        fechada, motivo, travados, cheios, semConvite, pausados,
        usandoReserva: ggUsandoReserva(link),
        reservasLivres: (link.grupos || []).filter(g => g.reserva === true && ggPodeReceber(g, lim)).length,
        fallback: link.fallback || null,
        desviosHoje: (link.desviosDia || {})[diaSP] || 0,
        cliquesHoje: (link.cliquesDia || {})[new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10)] || 0,
        ultimoClique: link.ultimoClique || null };
      if (comJids) porta.jids = ativos.map(g => g.jid).filter(Boolean);
      return porta;
    });
    res.json({ ok: true, atualizadoEm: est.atualizadoEm || null, emergenciaConfigurada: GG_EMERGENCIA.length, portas });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// Lista os grupos ATIVOS de todos os links, para o baileys-server verificar se
// os convites ainda estao vivos. Protegido pelo mesmo X-CDV-Op das campanhas:
// a lista expoe jid e link de convite dos grupos, que e material de invasao
// para quem descobrir a URL.
//
// Existe porque /gg/saude so responde se o ESTADO carregou — um convite
// revogado no WhatsApp deixa o link no ar, o distribuidor entrega normalmente
// e a pessoa cai num 'link redefinido'. Do lado do servidor nada parece
// errado, e a fatia da campanha que caiu naquele grupo se perde em silencio.
app.get('/gg/grupos-ativos', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const est = await ggCarregar();
    const grupos = [];
    for (const [slug, l] of Object.entries(est.links || {})) {
      if (l.ativo === false) continue;
      for (const g of (l.grupos || [])) {
        if (g.ativo === false) continue;
        if (!g.jid) continue;
        grupos.push({
          slug,
          jid: g.jid,
          nome: g.nome || null,
          convite: g.convite || '',
          tenant: l.tenant || 'tsp',
          cliques: g.cliques || 0,
        });
      }
    }
    res.json({ ok: true, total: grupos.length, grupos });
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

app.post('/gg/flush', async (req, res) => {
  try { await ggSalvar('chore: distribuidor — flush manual'); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});


// ── Gift Cards do Shopping Inter ──────────────────────────────────────────────
// Proxy para a API pública do Inter, que bloqueia IPs de datacenter (GitHub Actions).
// O coletar-inter.js chama este endpoint para contornar o bloqueio por ASN.
app.get('/inter/gift-cards', async (req, res) => {
  const API = 'https://marketplace-api.web.bancointer.com.br/site/giftcard/inter/v1/giftcards/search?lang=pt-BR&category=';
  try {
    const response = await fetch(API, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': 'application/json, */*',
        'Accept-Language': 'pt-BR,pt;q=0.9',
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return res.status(response.status).json({ error: `Inter API retornou ${response.status}` });
    const data = await response.json();
    res.json(data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Cashback Méliuz ───────────────────────────────────────────────────────────
// O Méliuz não expõe API pública de cashback: api-seo.meliuz.com.br responde 403
// (CloudFront bloqueia IPs de datacenter, mesmo caso do Inter). O www responde
// normalmente, e o cashback vem no HTML SSR da página de cada loja.
// Recebe até 20 slugs por chamada e devolve JSON já parseado.
const MELIUZ_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// Quebra do cashback por categoria ("Mostrar cashback por categoria"). Vem no
// mesmo HTML SSR, num <nav> oculto — nenhuma requisicao extra. So existe quando
// a loja tem taxa segmentada (ex: Decolar 20% Seguros / 3% Pacotes / 1% resto).
// O <strong data-main> marca a taxa das "Demais categorias", ou seja, a taxa
// base que vale para o restante do site.
function parseMeliuzCategorias(html) {
  const nav = html.match(/<nav class="hero-sec__cashback-category"[^>]*>([\s\S]*?)<\/nav>/);
  if (!nav) return null;
  const out = [];
  for (const li of (nav[1].match(/<li>[\s\S]*?<\/li>/g) || [])) {
    const mNomeCat = li.match(/<span>([\s\S]*?)<\/span>/);
    const mValCat  = li.match(/<strong([^>]*)>([\s\S]*?)<\/strong>/);
    if (!mNomeCat || !mValCat) continue;
    const pct = (mValCat[2].match(/([0-9]+(?:[.,][0-9]+)?)\s*%/) || [])[1];
    if (!pct) continue;
    out.push({
      categoria: mNomeCat[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(),
      pts: parseFloat(pct.replace(',', '.')),
      principal: /data-main/.test(mValCat[1]),
    });
  }
  return out.length ? out : null;
}

function parseMeliuz(html, slug) {
  if (!/data-has-cashback="true"/.test(html)) return { slug, temCashback: false, pts: null };

  const mBtn = html.match(/Ativar\s*<span>([^<]+)<\/span>\s*de cashback/i);
  const mOff = html.match(/<strong>\s*\+?\s*([^<]*?)\s*cashback\s*<\/strong>(?:\s*\.\s*era\s*([0-9.,]+)%)?/i);
  const bruto = (mBtn && mBtn[1]) || (mOff && mOff[1]) || '';

  const ate = /at[ée]/i.test(bruto);
  const num = (bruto.match(/([0-9]+(?:[.,][0-9]+)?)\s*%/) || [])[1];
  if (!num) return { slug, temCashback: false, pts: null };

  const mNome = html.match(/<h1>([^<]+)<\/h1>/);
  const mLink = html.match(/data-redirect-url="([^"]+)"/);
  const mPid  = html.match(/partnerId\s*=\s*(\d+)/);
  const cats = parseMeliuzCategorias(html);
  const catPrincipal = cats ? (cats.find(c => c.principal) || null) : null;

  return {
    slug,
    partnerId: mPid ? parseInt(mPid[1], 10) : null,
    temCashback: true,
    pts: parseFloat(num.replace(',', '.')),
    ate,
    era: (mOff && mOff[2]) ? parseFloat(mOff[2].replace(',', '.')) : null,
    // `categorias` e a quebra do SSR; `ptsBase` e a taxa "Demais categorias".
    // Quando existem, `pts` (que pode vir sobreposto pela api-seo) representa a
    // MAIOR categoria, nao a taxa geral da loja.
    categorias: cats,
    ptsBase: catPrincipal ? catPrincipal.pts : null,
    nome: mNome ? mNome[1].trim() : slug,
    // `link` é a página pública da loja — é o que vai para o grupo e para o modal.
    // O data-redirect-url (/redirecionar2/oferta/ID) exige login no Méliuz e por
    // isso não serve como link compartilhável; fica exposto à parte em `linkAtivar`.
    link: 'https://www.meliuz.com.br/desconto/' + slug,
    linkAtivar: (mLink && mLink[1]) || null,
  };
}

// A página SSR mostra a taxa base (ex: Accor 3%), mas o navegador, após a
// hidratação, chama api-seo.meliuz.com.br/partners/cashback-offers e exibe a
// taxa promocional/turbinada (ex: 15%). O token é anônimo — vem de
// www.meliuz.com.br/oauth/client-seo-v2, sem login. O CloudFront do api-seo
// bloqueia parte dos IPs de datacenter, mas o egress do Railway passa.
// Se qualquer etapa falhar, a taxa SSR continua valendo (fallback silencioso).
let meliuzTokenCache = { token: null, expira: 0 };
async function meliuzTokenAnonimo() {
  if (meliuzTokenCache.token && Date.now() < meliuzTokenCache.expira) return meliuzTokenCache.token;
  try {
    const r = await fetch('https://www.meliuz.com.br/oauth/client-seo-v2', {
      headers: { 'User-Agent': MELIUZ_UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const tok = j && j.data;
    if (tok) meliuzTokenCache = { token: tok, expira: Date.now() + 30 * 60 * 1000 };
    return tok || null;
  } catch (e) {
    return null;
  }
}

// ── Token de usuário (cashback promocional/turbinado) ─────────────────────────
// O cashback-offers exige token de usuário. O access token (cookie mzsync) dura
// ~11h; renovamos sozinhos com o refresh token (cookie mzsync-r).
// Desde nov/2026 o Méliuz removeu o POST api-seo/oauth/refresh-token (404 em
// qualquer corpo). O site passou a renovar pela rota própria
// GET www.meliuz.com.br/oauth/website, que lê os cookies mzsync/mzsync-r e
// devolve customer_token + refresh_token (rotacionado). O proxy faz o mesmo.
// O refresh rotaciona a cada uso, então o par atual é gravado em
// meliuz-token.json (repo privado de dados) — sem isso, todo deploy/reinício
// voltava ao MELIUZ_MZSYNC_R da env, que já tinha sido trocado, e a renovação
// morria. Se a env for trocada à mão (cookie novo), ela vence o arquivo.
//   MELIUZ_MZSYNC   — access token inicial (opcional; serve até o 1º refresh)
//   MELIUZ_MZSYNC_R — refresh token (obrigatório para renovação automática)
const MELIUZ_TOKEN_PATH = 'meliuz-token.json';
const MELIUZ_ENV_ACCESS = (process.env.MELIUZ_MZSYNC || '').trim() || null;
const MELIUZ_ENV_REFRESH = (process.env.MELIUZ_MZSYNC_R || '').trim() || null;
// Impressão da env (não o token): diz se o arquivo nasceu desta mesma env.
const MELIUZ_ENV_ORIGEM = MELIUZ_ENV_REFRESH
  ? crypto.createHash('sha256').update('meliuz-env|' + MELIUZ_ENV_REFRESH).digest('hex').slice(0, 16)
  : null;
let meliuzUserCache = {
  access: MELIUZ_ENV_ACCESS,
  refresh: MELIUZ_ENV_REFRESH,
  accessExpira: 0, // epoch ms; 0 = desconhecido, força validação pelo exp do JWT
  ultimoRefreshErro: null,
  fonte: 'env',
};
let _meliuzCarregado = null;
let _meliuzRenovando = null;

function jwtExp(tok) {
  try {
    const p = JSON.parse(Buffer.from(String(tok).split('.')[1], 'base64').toString());
    return p.exp ? p.exp * 1000 : null;
  } catch (e) {
    return null;
  }
}

// Lê o par salvo no repo de dados uma vez por processo. Só usa o arquivo se
// ele veio da MESMA env atual; env trocada à mão = cookie novo, vence o arquivo.
function meliuzCarregarSalvo() {
  if (!_meliuzCarregado) {
    _meliuzCarregado = (async () => {
      try {
        const { data } = await ghGetJson(MELIUZ_TOKEN_PATH, null);
        if (data && data.refresh && data.origemEnv && data.origemEnv === MELIUZ_ENV_ORIGEM) {
          meliuzUserCache.refresh = data.refresh;
          if (data.access) {
            meliuzUserCache.access = data.access;
            meliuzUserCache.accessExpira = jwtExp(data.access) || 0;
          }
          meliuzUserCache.fonte = 'arquivo';
          console.log('[Méliuz] token carregado de ' + MELIUZ_TOKEN_PATH + ' (atualizado ' + (data.atualizadoEm || '?') + ')');
        }
      } catch (e) {
        console.error('[Méliuz] falha ao ler ' + MELIUZ_TOKEN_PATH + ':', e.message);
      }
    })();
  }
  return _meliuzCarregado;
}

async function meliuzSalvarToken() {
  try {
    const { sha } = await ghGetJson(MELIUZ_TOKEN_PATH, null);
    await ghPutJson(MELIUZ_TOKEN_PATH, {
      access: meliuzUserCache.access,
      refresh: meliuzUserCache.refresh,
      origemEnv: MELIUZ_ENV_ORIGEM,
      atualizadoEm: new Date().toISOString(),
    }, sha, 'chore: méliuz renova token de usuário');
    meliuzUserCache.fonte = 'arquivo';
  } catch (e) {
    console.error('[Méliuz] falha ao salvar ' + MELIUZ_TOKEN_PATH + ':', e.message);
  }
}

// Valor de um cookie num cabeçalho set-cookie (node-fetch v2: raw()).
function meliuzCookieResposta(r, nome) {
  const lista = (r.headers.raw && r.headers.raw()['set-cookie']) || [];
  for (const linha of lista) {
    const m = String(linha).match(new RegExp('^' + nome.replace(/[-]/g, '\\-') + '=([^;]*)'));
    if (m && m[1]) return decodeURIComponent(m[1]);
  }
  return null;
}

async function meliuzRenovarAccess() {
  if (_meliuzRenovando) return _meliuzRenovando; // uma renovação por vez
  _meliuzRenovando = (async () => {
    await meliuzCarregarSalvo();
    if (!meliuzUserCache.refresh) {
      meliuzUserCache.ultimoRefreshErro = 'sem_refresh_token';
      return null;
    }
    try {
      // Access ainda válido vai junto (o site manda os dois); expirado, só o refresh.
      const expAtual = jwtExp(meliuzUserCache.access) || 0;
      const cookies = ['mzsync-r=' + meliuzUserCache.refresh];
      if (meliuzUserCache.access && expAtual > Date.now()) cookies.unshift('mzsync=' + meliuzUserCache.access);
      const r = await fetch('https://www.meliuz.com.br/oauth/website', {
        headers: {
          'User-Agent': MELIUZ_UA,
          'Accept': 'application/json',
          'Referer': 'https://www.meliuz.com.br/',
          'Cookie': cookies.join('; '),
        },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) {
        const corpo = await r.text().catch(() => '');
        meliuzUserCache.ultimoRefreshErro = `http_${r.status}: ${corpo.slice(0, 150)}`;
        return null;
      }
      const d = await r.json();
      if (!d.is_customer_logged) {
        meliuzUserCache.ultimoRefreshErro = 'refresh_recusado: o Méliuz não reconheceu o mzsync-r (sessão encerrada ou cookie vencido)';
        return null;
      }
      const novoAccess = d.customer_token || meliuzCookieResposta(r, 'mzsync');
      const novoRefresh = d.refresh_token || meliuzCookieResposta(r, 'mzsync-r');
      if (!novoAccess) {
        meliuzUserCache.ultimoRefreshErro = 'resposta_sem_access_token';
        return null;
      }
      const mudou = novoAccess !== meliuzUserCache.access || (novoRefresh && novoRefresh !== meliuzUserCache.refresh);
      meliuzUserCache.access = novoAccess;
      if (novoRefresh) meliuzUserCache.refresh = novoRefresh; // rotação
      const exp = jwtExp(novoAccess);
      meliuzUserCache.accessExpira = exp || (Date.now() + 10 * 60 * 60 * 1000);
      meliuzUserCache.ultimoRefreshErro = null;
      if (mudou) await meliuzSalvarToken();
      return novoAccess;
    } catch (e) {
      meliuzUserCache.ultimoRefreshErro = 'excecao: ' + e.message;
      return null;
    }
  })();
  try { return await _meliuzRenovando; } finally { _meliuzRenovando = null; }
}

// Retorna um access token de usuário válido, renovando se estiver perto de expirar.
async function meliuzTokenUsuario() {
  await meliuzCarregarSalvo();
  const MARGEM = 5 * 60 * 1000; // renova 5 min antes de expirar
  const exp = meliuzUserCache.accessExpira || jwtExp(meliuzUserCache.access) || 0;
  if (meliuzUserCache.access && exp && Date.now() < exp - MARGEM) {
    return meliuzUserCache.access;
  }
  // Access ausente ou perto de expirar → tenta renovar via refresh.
  const renovado = await meliuzRenovarAccess();
  if (renovado) return renovado;
  // Refresh falhou: se ainda houver um access não totalmente expirado, usa ele.
  if (meliuzUserCache.access && exp && Date.now() < exp) return meliuzUserCache.access;
  return null;
}

// Decodifica o exp de um JWT sem validar assinatura — só para telemetria.
function jwtExpiraEm(tok) {
  try {
    const p = JSON.parse(Buffer.from(String(tok).split('.')[1], 'base64').toString());
    return p.exp ? new Date(p.exp * 1000).toISOString() : null;
  } catch (e) {
    return null;
  }
}

async function meliuzTaxasAoVivo(out) {
  const ids = out.filter(o => o.partnerId).map(o => o.partnerId);
  if (!ids.length) return { ok: false, status: 'sem_partner_ids' };
  // O cashback-offers exige token de USUÁRIO (cookie mzsync do site logado) —
  // o token anônimo do client-seo retorna 401. O token do usuário vem da env
  // MELIUZ_MZSYNC no Railway; quando expirar, o status abaixo avisa e o
  // comparador segue com a taxa SSR (pública) até o token ser renovado.
  const tokUser = await meliuzTokenUsuario();
  const tok = tokUser || await meliuzTokenAnonimo();
  if (!tok) return { ok: false, status: 'token_falhou', refreshErro: meliuzUserCache.ultimoRefreshErro };
  const fonteToken = tokUser ? 'usuario' : 'anonimo';
  const expiraEm = jwtExpiraEm(tok);
  // Desde nov/2026 a API do client-seo vive sob /seo (a rota antiga sem /seo
  // responde 404 "Partner not found"). Mesmo endereço do partner-logged.js do site.
  const r = await fetch(`https://api-seo.meliuz.com.br/seo/partners/cashback-offers?ids=${[...new Set(ids)].join(',')}`, {
    headers: {
      'Authorization': `Bearer ${tok}`,
      'User-Agent': MELIUZ_UA,
      'Accept': 'application/json',
      'Origin': 'https://www.meliuz.com.br',
      'Referer': 'https://www.meliuz.com.br/',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    const corpo = await r.text().catch(() => '');
    const status = (r.status === 401 && fonteToken === 'usuario')
      ? 'token_usuario_invalido_ou_expirado'
      : `http_${r.status}`;
    return { ok: false, status, fonteToken, expiraEm, corpo: corpo.slice(0, 200) };
  }
  const j = await r.json();
  const porId = new Map((j.data || []).map(o => [o.partner_id, o]));
  const PCT = new Set(['percent', 'percentage']);
  for (const o of out) {
    const off = o.partnerId && porId.get(o.partnerId);
    if (!off || !PCT.has(off.type)) continue; // taxa em R$ fixo: mantém SSR
    const novo = parseFloat(off.value);
    if (!Number.isFinite(novo) || novo <= 0) continue;
    if (o.pts !== null && novo !== o.pts) o.taxaBase = o.pts; // referência: taxa pública SSR
    o.pts = novo;
    o.temCashback = true;
    o.promocional = !!off.promotional;
    if (off.cashback_category) o.ate = true; // varia por categoria → "até X%"
    if (off.previous && PCT.has(off.previous.type)) o.era = parseFloat(off.previous.value);
  }
  return { ok: true, status: 'ok', fonteToken, expiraEm, recebidos: (j.data || []).length };
}

// Diagnóstico do estado do token de usuário (sem expor os tokens em si).
function meliuzEstadoToken() {
  const expAccess = meliuzUserCache.accessExpira || jwtExp(meliuzUserCache.access) || null;
  const expRefresh = jwtExp(meliuzUserCache.refresh);
  return {
    temAccess: !!meliuzUserCache.access,
    temRefresh: !!meliuzUserCache.refresh,
    accessExpiraEm: expAccess ? new Date(expAccess).toISOString() : null,
    refreshExpiraEm: expRefresh ? new Date(expRefresh).toISOString() : null,
    ultimoRefreshErro: meliuzUserCache.ultimoRefreshErro,
    fonte: meliuzUserCache.fonte,
  };
}

app.get('/meliuz/cashback', async (req, res) => {
  const slugs = String(req.query.slugs || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 20);
  if (!slugs.length) return res.status(400).json({ error: 'Parâmetro ?slugs= obrigatório' });

  const CONC = 5;
  const out = [];
  for (let i = 0; i < slugs.length; i += CONC) {
    const lote = await Promise.all(slugs.slice(i, i + CONC).map(async (slug) => {
      try {
        const r = await fetch('https://www.meliuz.com.br/desconto/' + encodeURIComponent(slug), {
          redirect: 'follow',
          headers: {
            'User-Agent': MELIUZ_UA,
            'Accept': 'text/html,application/xhtml+xml',
            'Accept-Language': 'pt-BR,pt;q=0.9',
          },
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) return { slug, erro: `HTTP ${r.status}` };
        return parseMeliuz(await r.text(), slug);
      } catch (e) {
        return { slug, erro: e.message };
      }
    }));
    out.push(...lote);
  }

  // Sobrepõe as taxas SSR com as taxas ao vivo (promocionais/turbinadas) da
  // api-seo. `apiLive` indica se o merge funcionou — se false, os valores são
  // apenas os do HTML público.
  let live = { ok: false, status: 'nao_executado' };
  try {
    live = await meliuzTaxasAoVivo(out);
  } catch (e) {
    console.error('[Méliuz] cashback-offers falhou:', e.message);
    live = { ok: false, status: 'excecao', erro: e.message };
  }

  res.json({ geradoEm: new Date().toISOString(), apiLive: live.ok, apiLiveStatus: live, lojas: out });
});

// Diagnóstico do token de usuário do Méliuz — mostra validade do access/refresh
// e o último erro de renovação, sem expor os tokens. Útil para saber quando o
// refresh token (mzsync-r) precisa ser trocado no Railway.
app.get('/meliuz/token-status', (req, res) => {
  res.json(meliuzEstadoToken());
});

// Força uma renovação do access token via refresh — para validar o fluxo sem
// esperar o access expirar. Retorna o estado antes/depois (sem expor tokens).
app.get('/meliuz/token-refresh', async (req, res) => {
  const antes = meliuzEstadoToken().accessExpiraEm;
  const novo = await meliuzRenovarAccess();
  res.json({
    renovou: !!novo,
    accessExpiraAntes: antes,
    accessExpiraDepois: meliuzEstadoToken().accessExpiraEm,
    ultimoRefreshErro: meliuzUserCache.ultimoRefreshErro,
  });
});

// ── Cashback TopCashback (UK e US) ────────────────────────────────────────────
// Mesma abordagem do Méliuz: não há API pública, o cashback vem do HTML SSR da
// página de cada loja. O TopCashback publica uma ou mais faixas por loja
// (categorias de produto / tipo de cliente), então devolvemos todas as faixas e
// o máximo — que é o número usado como pontuação do parceiro no Comparador.
const TCB_BASES = {
  uk: 'https://www.topcashback.co.uk',
  us: 'https://www.topcashback.com',
};

function decodeEntidades(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .trim();
}

function parseTopcashback(html, slug, pais) {
  // Uma loja pode ter VÁRIOS rate cards (ex: ALL Accor UK tem um para membros e
  // outro para novos clientes), cada um com suas faixas. Os tokens aparecem em
  // ordem — title, (sub-cat, rate)* — então varremos mantendo o título corrente
  // como `grupo`, senão as faixas dos dois cards se misturam e viram duplicata.
  const toks = [...html.matchAll(/class="merch-cat__(title|sub-cat|rate)">([\s\S]*?)<\/(?:h2|span)>/g)]
    .map(m => ({ tipo: m[1], valor: decodeEntidades(m[2].replace(/<[^>]+>/g, '')) }));

  const categorias = [];
  let grupo = '';
  let sub = '';
  for (const t of toks) {
    if (t.tipo === 'title') { grupo = t.valor.replace(/\s*Cash\s*back\s*$/i, '').trim(); sub = ''; continue; }
    if (t.tipo === 'sub-cat') { sub = t.valor; continue; }
    const pct = parseFloat(String(t.valor).replace('%', '').replace(',', '.'));
    if (!isFinite(pct) || pct <= 0) { sub = ''; continue; }
    categorias.push({ grupo, nome: sub, pct });
    sub = '';
  }

  if (!categorias.length) return { slug, pais, temCashback: false, pts: null };

  const valores = categorias.map(x => x.pct);
  const pts = Math.max(...valores);
  const distintos = new Set(valores);

  return {
    slug,
    pais,
    temCashback: true,
    pts,
    ate: distintos.size > 1,
    categorias,
    nome: categorias[0]?.grupo || slug,
    link: `${TCB_BASES[pais]}/${slug}/`,
  };
}

app.get('/topcashback/cashback', async (req, res) => {
  const pais = String(req.query.pais || '').toLowerCase();
  const base = TCB_BASES[pais];
  if (!base) return res.status(400).json({ error: "Parâmetro ?pais= deve ser 'uk' ou 'us'" });

  const slugs = String(req.query.slugs || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 10);
  if (!slugs.length) return res.status(400).json({ error: 'Parâmetro ?slugs= obrigatório' });

  // Uma loja por vez, 45 s de limite e 1 nova tentativa em timeout: em
  // 28/11/2026 o site dos EUA demorou mais de 20 s para responder ao Railway
  // (3 de 4 lojas caíram por timeout com 3 consultas em paralelo).
  // Desde 16/11/2026 o site do Reino Unido bloqueia IP de servidor com a página
  // "Having trouble accessing TopCashback?" (403). Devolvemos `bloqueio:true`
  // para o coletor não confundir com mudança no HTML.
  const consultar = async (slug) => {
    const r = await fetch(`${base}/${encodeURIComponent(slug)}/`, {
      redirect: 'follow',
      headers: {
        'User-Agent': MELIUZ_UA,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': pais === 'uk' ? 'en-GB,en;q=0.9' : 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(45000),
    });
    const html = await r.text();
    if (/Having trouble accessing TopCashback/i.test(html)) {
      return { slug, pais, bloqueio: true, erro: `bloqueio de IP do TopCashback (HTTP ${r.status})` };
    }
    if (!r.ok) return { slug, pais, erro: `HTTP ${r.status}` };
    return parseTopcashback(html, slug, pais);
  };
  const out = [];
  for (const slug of slugs) {
    let item;
    for (let tent = 1; tent <= 2; tent++) {
      try {
        item = await consultar(slug);
        break;
      } catch (e) {
        const timeout = e.name === 'TimeoutError' || e.name === 'AbortError';
        item = { slug, pais, timeout, erro: timeout ? 'timeout (45 s, 2 tentativas)' : e.message };
        if (!timeout) break;
      }
    }
    out.push(item);
  }
  res.json({ geradoEm: new Date().toISOString(), pais, lojas: out });
});

// ── Fetch para análise de ofertas (sem restrição de domínio) ─────────────────
app.get('/fetch-oferta', async (req, res) => {
  const target = req.query.url;
  if (!target) return res.status(400).json({ error: 'Parâmetro ?url= obrigatório' });
  if (!/^https?:\/\//i.test(target)) return res.status(400).json({ error: 'URL inválida' });

  try {
    const response = await fetchExterno(fetch, target, {
      compress: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Encoding': 'identity',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
        'Cache-Control': 'no-cache',
        'Upgrade-Insecure-Requests': '1'
      },
      timeout: 20000
    });
    if (!response.ok) return res.status(response.status).json({ error: `Destino retornou ${response.status}` });
    const html = await response.text();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    if (err.code === 'URL_RECUSADA') return res.status(400).json({ error: 'endereço não permitido' });
    res.status(500).json({ error: err.message });
  }
});

// ── Proxy de fetch (domínios restritos — usado pelo painel público) ───────────
app.get('/fetch', async (req, res) => {
  const target = req.query.url;
  if (!target) return res.status(400).json({ error: 'Parâmetro ?url= obrigatório' });

  const isAllowed = ALLOWED.some(domain => target.includes(domain));
  if (!isAllowed) return res.status(403).json({ error: 'Domínio não permitido' });

  try {
    const response = await fetchExterno(fetch, target, {
      compress: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Encoding': 'identity',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
        'Upgrade-Insecure-Requests': '1'
      },
      timeout: 15000
    });
    if (!response.ok) return res.status(response.status).json({ error: `Destino retornou ${response.status}` });
    const html = await response.text();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    if (err.code === 'URL_RECUSADA') return res.status(400).json({ error: 'endereço não permitido' });
    res.status(500).json({ error: err.message });
  }
});

// ── Salvar alerta ─────────────────────────────────────────────────────────────
app.post('/alerta', async (req, res) => {
  const { email, parceiro, programa, minPts } = req.body || {};

  if (!email || !parceiro || !programa || !minPts) {
    return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: email, parceiro, programa, minPts' });
  }
  if (!GITHUB_TOKEN) {
    return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });
  }

  // alertas.json mora no repo privado de dados (ARQUIVOS_SENSIVEIS). SHA fresco
  // a cada tentativa: o coletar.js consome alertas pelo proxy ao mesmo tempo.
  try {
    for (let t = 0; t < 4; t++) {
      const atual = await ghGetJson('alertas.json', []);
      const alertas = Array.isArray(atual.data) ? atual.data : [];
      const idx = alertas.findIndex(a => a.email === email && a.parceiro === parceiro && a.programa === programa);
      if (idx >= 0) {
        alertas[idx].minPts = minPts;
        alertas[idx].atualizadoEm = new Date().toISOString();
      } else {
        alertas.push({ email, parceiro, programa, minPts, criadoEm: new Date().toISOString() });
      }
      try {
        await ghPutJson('alertas.json', alertas, atual.sha, `chore: alerta de compra (${programa} ≥ ${minPts} pts)`);
        return res.json({ ok: true });
      } catch (e) {
        if (t === 3) throw e;
        await new Promise(ok => setTimeout(ok, 700 * (t + 1)));
      }
    }
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Helpers genéricos de leitura/escrita de arquivos JSON no GitHub ───────────
function ghHeaders(nocache = false) {
  const h = {
    'Authorization': `Bearer ${GITHUB_TOKEN}`,
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };
  if (nocache) {
    h['Cache-Control'] = 'no-cache, no-store';
    h['If-None-Match'] = '';
    h['Pragma'] = 'no-cache';
  }
  return h;
}

async function migrarDoPublico(filePath, fallback) {
  if (_migracoesEmCurso.has(filePath)) return _migracoesEmCurso.get(filePath);
  const p = (async () => {
    const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${filePath}`;
    const r = await fetch(url, { compress: false, headers: { ...ghHeaders(true), Accept: 'application/vnd.github.raw' } });
    if (r.status === 404) return { data: fallback, sha: null };
    if (!r.ok) throw new Error(`migração de ${filePath}: leitura do repo público falhou (${r.status})`);
    const dados = JSON.parse(await r.text());
    const put = await ghPutJson(filePath, dados, null, `migra ${filePath} do repo público para o privado`);
    console.log(`[migracao] ${filePath} copiado de ${GITHUB_REPO} para ${repoDoArquivo(filePath)}`);
    return { data: dados, sha: put && put.content ? put.content.sha : null };
  })();
  _migracoesEmCurso.set(filePath, p);
  try { return await p; } finally { _migracoesEmCurso.delete(filePath); }
}

async function ghGetJson(filePath, fallback) {
  const apiBase = `https://api.github.com/repos/${repoDoArquivo(filePath)}/contents/${caminhoNoRepo(filePath)}`;
  const res = await fetch(apiBase, { compress: false, headers: ghHeaders(true) });
  if (res.status === 404) {
    const base = String(filePath).replace(/-dev\.json$/, '.json');
    if (MIGRAR_DO_PUBLICO.has(base) && repoDoArquivo(filePath) !== GITHUB_REPO) return migrarDoPublico(filePath, fallback);
    return { data: fallback, sha: null };
  }
  const data = await res.json();
  if (!res.ok) return { data: fallback, sha: null };
  // Arquivo >1MB: GitHub retorna encoding:'none' e content vazio.
  // Buscar via git/blobs pelo SHA, e nao repetindo o GET na Contents API:
  // um segundo GET pode cair numa versao diferente da que forneceu o SHA
  // (passagens.json sofre escrita concorrente), e o PUT seguinte usaria um SHA
  // que nao corresponde ao conteudo lido. O blob e imutavel e casa com o SHA.
  // Leitura que falha com o arquivo EXISTENTE lança erro em vez de devolver
  // { fallback, sha real }: com o SHA verdadeiro, o PUT seguinte aceitava o
  // fallback vazio e apagava o arquivo. Foi o que zerou passagens.json em
  // 02/12/2026 03h15 (8.812 -> 1 registro) na rajada de registros da coleta
  // seats.aero, com o proxy reiniciando a cada commit.
  if (data.encoding === 'none' || !data.content) {
    const sha = data.sha || null;
    if (!sha) return { data: fallback, sha: null };
    const blobUrl = `https://api.github.com/repos/${repoDoArquivo(filePath)}/git/blobs/${sha}`;
    const blobRes = await fetch(blobUrl, { compress: false, headers: ghHeaders(true) });
    if (!blobRes.ok) {
      console.error(`[ghGetJson blob] ${filePath}: HTTP ${blobRes.status}`);
      throw new Error(`leitura de ${filePath} falhou (blob HTTP ${blobRes.status})`);
    }
    const blob = await blobRes.json();
    try {
      return { data: JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')), sha };
    } catch (e) {
      console.error(`[ghGetJson blob] ${filePath}:`, e.message);
      throw new Error(`leitura de ${filePath} falhou (JSON do blob: ${e.message})`);
    }
  }
  try {
    return { data: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8')), sha: data.sha };
  } catch (e) {
    console.error(`[ghGetJson] ${filePath}:`, e.message);
    throw new Error(`leitura de ${filePath} falhou (JSON: ${e.message})`);
  }
}

async function ghPutJson(filePath, jsonData, sha, message) {
  const apiBase = `https://api.github.com/repos/${repoDoArquivo(filePath)}/contents/${caminhoNoRepo(filePath)}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(jsonData, null, 2)).toString('base64'),
  };
  if (sha) body.sha = sha;
  const res = await fetch(apiBase, { compress: false, method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `Falha ao salvar ${filePath} no GitHub (status ${res.status})`);
  }
  return res.json();
}

const OFERTAS_PENDENTES_PATH  = 'ofertas-pendentes.json';
const OFERTAS_APROVADAS_PATH  = 'ofertas.json';
const OFERTAS_REJEITADAS_PATH = 'ofertas-rejeitadas.json';
const HISTORICO_TRANSFERENCIAS_PATH = 'historico-transferencias.json';

// ── Histórico de transferências bonificadas ───────────────────────────────────
// normalizarChaveHist, chaveHistorico, prazoParaIso e a regra de "mesma
// campanha" vivem em transferencia-historico.js (compartilhado com o
// coletar-radar.js). function hoisting: os wrappers abaixo valem no arquivo todo.
const transfHist = require('./transferencia-historico.js');
function normalizarChaveHist(s) { return transfHist.normalizarChaveHist(s); }
function chaveHistorico(origem, destino) { return transfHist.chaveHistorico(origem, destino); }
function prazoParaIso(prazoStr) { return transfHist.prazoParaIso(prazoStr); }

// Atualiza historico-transferencias.json após aprovação de uma oferta categoria=transferencia.
// Regra de dedup: mesma chave (origem→destino) + mesmo prazo = mesma campanha (reenvio/lembrete),
// só anexa o ofertaId. Prazo diferente (ou ausente) = campanha nova = novo registro.
// Best-effort: falhas aqui nunca devem quebrar o fluxo de aprovação da oferta.
async function atualizarHistoricoTransferencia(item) {
  if (!item || item.categoria !== 'transferencia') return;
  // Ofertas combo / derivadas (ex: "Esfera -> Azul -> ALL Accor") juntam pernas
  // de campanhas distintas: registra-las duplicaria bonus ja gravados pelas
  // ofertas individuais e colaria o % de uma perna no par da outra.
  if (item.semHistorico) return;
  if (!item.origem || !item.destino || item.bonusMax === undefined || item.bonusMax === null || item.bonusMax === '') return;
  // "Bancos selecionados" vira um registro por banco da lista (29/10/2026).
  // Sem banco marcado nao registra nada (seria um par sem sentido).
  const origensReg = transfHist.origensDaOferta(item);
  if (!origensReg.length) return;

  const dataInicio = (item.publicadoEm ? item.publicadoEm.slice(0, 10) : new Date().toISOString().slice(0, 10));
  // Ano errado no prazo (IA completou "24/11" com 2024) nao vai para o historico.
  const prazoIso = transfHist.prazoIsoAjustado(prazoParaIso(item.prazo), dataInicio) || null;

  const hist = await ghGetJson(HISTORICO_TRANSFERENCIAS_PATH, {
    geradoEm: null,
    descricao: 'Histórico de ofertas de transferência bonificada entre programas.',
    regrasDedup: "Duas ofertas com a mesma chave origem→destino e o MESMO prazo de encerramento são consideradas a mesma campanha e não geram novo registro — apenas anexam o ofertaId ao registro existente.",
    items: [],
  });

  const items = hist.data.items || [];
  const chaves = [];
  // Bancos selecionados x registro antigo "Todos → destino" da MESMA campanha
  // (rotulo errado de antes da opcao existir, ex. fqbp5g): o registro Todos sai
  // e cada banco herda inicio, prazo, bonus e ofertaIds dele.
  let todosReg = null;
  if (item.origem === 'Bancos selecionados' && !item.campanhaNova) {
    const mt = registroMesmaCampanha(items, chaveHistorico('Todos', item.destino), prazoIso, undefined, { bonusMax: item.bonusMax, link: item.link });
    if (mt) {
      todosReg = mt.registro;
      items.splice(items.indexOf(todosReg), 1);
      chaves.push(`${todosReg.chave} (substituído)`);
    }
  }
  for (const origemReg of origensReg) {
  const chave = chaveHistorico(origemReg, item.destino);
  chaves.push(chave);
  // Mesma campanha = mesmo prazo, campanha registrada ainda vigente ou (sem
  // prazo) registrada ha poucos dias. `campanhaNova:true` (escolha explicita no
  // gestor) pula a dedup para o caso raro de duas campanhas do mesmo par no
  // mesmo periodo.
  // Mesmo link da campanha e prorrogacao (terminou ontem, mesmo bonus) tambem
  // contam (18/12/2026: Smiles prorrogou no mesmo link).
  const mesma = item.campanhaNova ? null : registroMesmaCampanha(items, chave, prazoIso, undefined, { bonusMax: item.bonusMax, link: item.link });
  const existente = mesma && mesma.registro;

  if (existente) {
    if (!Array.isArray(existente.ofertaIds)) existente.ofertaIds = [];
    if (todosReg) (todosReg.ofertaIds || []).forEach((oid) => { if (!existente.ofertaIds.includes(oid)) existente.ofertaIds.push(oid); });
    if (!existente.ofertaIds.includes(item.id)) existente.ofertaIds.push(item.id);
    const linkNorm = transfHist.normalizarLinkCampanha(item.link);
    if (linkNorm) {
      if (!Array.isArray(existente.links)) existente.links = [];
      if (!existente.links.some((l) => transfHist.normalizarLinkCampanha(l) === linkNorm)) existente.links.push(item.link);
    }
    // Prorrogacao: o reenvio trouxe prazo mais longo que o registrado.
    if (prazoIso && (!existente.prazo || prazoIso > existente.prazo)) {
      if (!existente.prazoOriginal) existente.prazoOriginal = existente.prazo || '';
      existente.prazo = prazoIso;
    }
    const bonusNovo = Number(item.bonusMax);
    if (!isNaN(bonusNovo) && bonusNovo > Number(existente.bonusMax || 0)) existente.bonusMax = bonusNovo;
  } else {
    const prazoTodos = todosReg && todosReg.prazo ? todosReg.prazo : '';
    items.unshift({
      chave,
      origem: origemReg,
      destino: item.destino,
      origemTipo: origemReg === 'Todos' ? 'todos' : 'especifica',
      bonusMax: todosReg ? Math.max(Number(item.bonusMax), Number(todosReg.bonusMax) || 0) : Number(item.bonusMax),
      tipoBonus: 'percentual_direto',
      dataInicio: (todosReg && todosReg.dataInicio) || dataInicio,
      prazo: (prazoTodos && (!prazoIso || prazoTodos > prazoIso)) ? prazoTodos : (prazoIso || ''),
      ofertaIds: todosReg ? [...new Set([...(todosReg.ofertaIds || []), item.id])] : [item.id],
      links: (() => {
        const ls = Array.isArray(todosReg && todosReg.links) ? todosReg.links.slice() : [];
        const ln = transfHist.normalizarLinkCampanha(item.link);
        if (ln && !ls.some((l) => transfHist.normalizarLinkCampanha(l) === ln)) ls.push(item.link);
        return ls;
      })(),
      observacao: origensReg.length > 1 ? `Campanha de bancos selecionados (${origensReg.length} bancos)` : '',
    });
  }
  }

  await ghPutJson(
    HISTORICO_TRANSFERENCIAS_PATH,
    { geradoEm: new Date().toISOString(), descricao: hist.data.descricao, regrasDedup: hist.data.regrasDedup, items },
    hist.sha,
    `chore: atualiza historico de transferencias (${origensReg.length > 1 ? origensReg.length + ' bancos → ' + normalizarChaveHist(item.destino) + (todosReg ? ', substitui ' + todosReg.chave : '') : chaves.join(', ')})`
  );
}
// ── REENVIO x CAMPANHA NOVA (transferencias) ─────────────────────────────────
// Regra em transferencia-historico.js (mesma usada pelo coletar-radar.js).
function registroMesmaCampanha(items, chave, prazoIso, hojeIso, extra) {
  return transfHist.registroMesmaCampanha(items, chave, prazoIso, hojeIso, extra);
}
// tipo: reenvio | duplicada_fila | nova | indefinida. null = nao se aplica.
function situacaoHistoricoTransferencia(o, histItems, pendentes) {
  return transfHist.situacaoHistoricoTransferencia(o, histItems, pendentes);
}

async function anotarSituacaoHistorico(items) {
  const lista = Array.isArray(items) ? items : [];
  if (!lista.some((o) => o && o.categoria === 'transferencia')) return lista;
  let hist = [];
  try { hist = (await ghGetJson(HISTORICO_TRANSFERENCIAS_PATH, { items: [] })).data.items || []; }
  catch (e) { console.error('[Histórico transferências] leitura para situação falhou:', e.message); return lista; }
  return lista.map((o) => {
    const s = situacaoHistoricoTransferencia(o, hist, lista);
    return s ? { ...o, situacaoHistorico: s } : o;
  });
}

// ── MENSAGEM DE WHATSAPP DA OFERTA DO RADAR ──────────────────────────────────
// Ate aqui esta montagem so existia no browser do gestor-cdv. Isso amarrava a
// aprovacao a uma aba aberta: qualquer outro cliente (bot do Telegram, rotina
// automatica) teria de reimplementar o template e divergir na primeira mudanca.
// Agora o texto nasce no servidor e o gestor pode passar a consumi-lo pelo
// endpoint /ofertas/mensagem/:id — ate la, as duas copias produzem o mesmo
// resultado e qualquer ajuste precisa ser feito NOS DOIS.
const RODAPE_OFERTA = '`Faça parte do Clube do Viajante e economize até 90% nas suas passagens: https://clubedoviajante.com.br/`';

function stripEmojis(str) {
  if (!str) return '';
  return String(str)
    .replace(/[\u{1F000}-\u{1FFFF}]|[\u{2600}-\u{27BF}]|[\u{2300}-\u{23FF}]|[\u{FE00}-\u{FE0F}]|[\u{1F900}-\u{1F9FF}]|\u{20E3}/gu, '')
    .replace(/^\s*[-–]\s*/, '')
    .trim();
}

function formatarDataBR(iso) {
  const m = (iso || '').match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso || '');
}

function compactarLinhasTeto(str) {
  if (!str) return [];
  return String(str).split('\n').map((l) => {
    const limpo = stripEmojis(l.trim()).replace(/^-\s*/, '');
    // "Bônus de X% (perfil): transfira até Y pontos para atingir..." vira a
    // forma curta: no WhatsApp a cauda da frase so empurra o resto para baixo.
    const m = limpo.match(/^(Bônus de .+?)\s*[:：]\s*transfira\s+até\s+([\d.,]+\s+pontos?).*$/i);
    return m ? `${m[1]}: até ${m[2]}` : limpo;
  }).filter(Boolean);
}

function agruparCondicoes(restricoes) {
  const volume = [], tempo = [], gerais = [];
  (restricoes || []).forEach((r) => {
    const s = stripEmojis(r).replace(/^-\s*/, '').trim();
    if (!s) return;
    // "volume" exige numero logo apos "de" ou "acima": sem isso
    // "Transferências devem..." caia no bloco errado.
    if (/^transferências? (?:de \d|acima)/i.test(s)) volume.push(s);
    else if (/^\+\d+%|adicional.*tempo|há mais|entre \d.*ano/i.test(s)) tempo.push(s);
    else gerais.push(s);
  });
  return { volume, tempo, gerais };
}

// Compara a oferta com o que ja foi registrado para a mesma chave origem→destino.
// `items` e o conteudo de historico-transferencias.json — passado de fora para
// esta funcao continuar sincrona e testavel.
function blocoHistoricoTransferencia(o, items) {
  if (o.categoria !== 'transferencia' || !o.origem || !o.destino) return '';
  if (!Array.isArray(items) || !items.length) return '';
  const chave = chaveHistorico(o.origem, o.destino);

  // Exclui o registro da PROPRIA campanha em avaliacao: reenvio ou lembrete
  // nao e ocorrencia anterior. Mesma regra de dedup do resto do arquivo —
  // mesma chave + mesmo prazo = mesma campanha; e campanha ainda ativa
  // (prazo >= hoje) tambem conta como a atual.
  const prazoAtualIso = prazoParaIso(o.prazo);
  const hojeIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  // Tambem sai o registro que a regra unica (transferencia-historico.js)
  // aponta como a mesma campanha: mesmo link ou prorrogacao (18/12/2026, a
  // Smiles prorrogou e a mensagem contou a propria campanha como anterior).
  const mesma = o.campanhaNova ? null
    : registroMesmaCampanha(items, chave, prazoAtualIso, hojeIso, { bonusMax: o.bonusMax, link: o.link });
  const registroAtual = mesma ? mesma.registro : null;
  const anteriores = items.filter((h) => {
    if (h.chave !== chave) return false;
    if (registroAtual && h === registroAtual) return false;
    if (prazoAtualIso && h.prazo && h.prazo === prazoAtualIso) return false;
    if (h.prazo && h.prazo >= hojeIso) return false;
    return true;
  });
  if (!anteriores.length) return '';

  const atual = (o.bonusMax !== undefined && o.bonusMax !== null && o.bonusMax !== '') ? Number(o.bonusMax) : null;
  const linhas = [];

  if (anteriores.length === 1) {
    const h0 = anteriores[0];
    linhas.push(`🔁 Já vimos essa transferência antes: ${h0.bonusMax}% de bônus, em ${formatarDataBR(h0.dataInicio)}`);
  } else {
    const media = anteriores.reduce((s, h) => s + h.bonusMax, 0) / anteriores.length;
    const mediaFmt = media.toFixed(0);
    linhas.push(atual != null
      ? `Bônus atual: ${atual}% (média histórica: ${mediaFmt}%, em ${anteriores.length} ofertas)`
      : `Média histórica: ${mediaFmt}% (em ${anteriores.length} ofertas)`);
    if (atual != null) {
      const diffPct = ((atual - media) / media) * 100;
      if (diffPct >= 10) linhas.push(`📈 Acima do padrão — ${Math.round(diffPct)}% maior que a média`);
      else if (diffPct <= -10) linhas.push(`📉 Abaixo do padrão — ${Math.round(Math.abs(diffPct))}% menor que a média`);
      else linhas.push('➡️ Dentro do padrão histórico');
    }
    // Datas-calendario (meia-noite UTC de cada ISO) e hoje em Sao Paulo: a
    // conta antiga usava a hora atual e errava 1 dia ("há 2 dias" de ontem).
    const isos = anteriores.map((h) => h.dataInicio).filter(Boolean).sort();
    if (isos.length >= 2) {
      const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
      const gaps = [];
      for (let i = 1; i < isos.length; i++) gaps.push((ms(isos[i]) - ms(isos[i - 1])) / 86400000);
      const mediaGap = Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length);
      const ultimaIso = isos[isos.length - 1];
      const diasDesde = Math.round((ms(hojeIso) - ms(ultimaIso)) / 86400000);
      const quando = diasDesde === 0 ? 'hoje' : diasDesde === 1 ? 'há 1 dia' : `há ${diasDesde} dias`;
      linhas.push(`Costuma repetir a cada ~${mediaGap} dias — última vez ${quando} (${formatarDataBR(ultimaIso)})`);
    }
  }

  return '📊 *HISTÓRICO DESSA TRANSFERÊNCIA*\n' + linhas.map((l) => '- ' + l).join('\n') + '\n\n';
}

function montarMensagemRadar(o, histItems) {
  let msg = '';
  if (o.titulo) msg += '*' + o.titulo + '*\n\n';
  if (o.resumo) msg += stripEmojis(o.resumo) + '\n\n';

  msg += blocoHistoricoTransferencia(o, histItems);

  if (o.milheiro) {
    const lm = String(o.milheiro).split('\n').map((l) => stripEmojis(l.trim()).replace(/^-\s*/, '')).filter(Boolean);
    if (lm.length) {
      msg += '*Custo do milheiro*\n';
      lm.forEach((l) => { msg += '- ' + l + '\n'; });
      msg += '\n';
    }
  }

  if (o.tetoTransferencia) {
    const lt = compactarLinhasTeto(o.tetoTransferencia);
    if (lt.length) {
      msg += '*Teto de bônus — máximo a transferir por perfil*\n';
      lt.forEach((l) => { msg += '- ' + l + '\n'; });
      msg += '\n';
    }
  }

  if (o.restricoes && o.restricoes.length) {
    const g = agruparCondicoes(o.restricoes);
    if (g.volume.length) {
      msg += '*Bônus por volume transferido*\n';
      g.volume.forEach((l) => { msg += '- ' + l + '\n'; });
      msg += '\n';
    }
    if (g.tempo.length) {
      msg += '*Bônus adicional por tempo no Clube*\n';
      g.tempo.forEach((l) => { msg += '- ' + l + '\n'; });
      msg += '\n';
    }
    if (g.gerais.length) {
      msg += '*Condições*\n';
      g.gerais.forEach((l) => { msg += '- ' + l + '\n'; });
      msg += '\n';
    }
  }

  if (o.loja) msg += '🛒 *LOJA* ' + o.loja + '\n\n';
  if (o.cupom) msg += '🏷️ *CUPOM* ' + o.cupom + '\n\n';
  if (o.prazo && o.prazo.toLowerCase() !== 'não informado' && o.prazo !== '') {
    msg += '📆 *PRAZO* ' + o.prazo + '\n\n';
  }
  if (o.importante) msg += '⚠️ *IMPORTANTE* ' + stripEmojis(o.importante) + '\n\n';
  // Mascara de afiliado por programa: aplicada pelo gestor (afiliarTexto) na
  // aprovacao manual. Aqui so entra a do parceiro unico de compra bonificada
  // (Tier 1), para medir cliques por parceiro (ver link-parceiro.js).
  msg += '🔗 *LINK* ' + (linkParceiroCb(o) || '—') + '\n\n';
  msg += RODAPE_OFERTA;
  return msg;
}

async function ofertaPendentePorId(id) {
  const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
  const item = (pend.data.items || []).find((o) => o.id === id);
  return item || null;
}

// Oferta pendente (com edits aplicados) + situacaoHistorico, para o card do
// bot do Telegram. Nao usar o retorno para gravar: o campo e so de exibicao.
async function ofertaPendenteComSituacao(id, edits) {
  const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
  const lista = pend.data.items || [];
  const idx = lista.findIndex((o) => o.id === id);
  if (idx < 0) return null;
  const copia = lista.slice();
  copia[idx] = { ...lista[idx], ...(edits || {}) };
  const anotada = await anotarSituacaoHistorico(copia);
  return anotada[idx];
}

async function mensagemDaOferta(item) {
  const hist = await ghGetJson(HISTORICO_TRANSFERENCIAS_PATH, { items: [] });
  return montarMensagemRadar(completarTransferencia(item), hist.data.items || []);
}

const { completarTransferencia } = require('./transferencia-deducao.js');
const { normalizarDatas, resumirDatas } = require('./passagens-datas.js');
const { escopoRota } = require('./passagens-escopo.js');

const PASSAGENS_PATH          = 'passagens.json';
const PASSAGENS_INDEX_PATH    = 'passagens-historico-index.json';
const MAX_OFERTAS_APROVADAS   = 100;
const MAX_DIAS_PASSAGENS      = 180;
const MEMBROS_PATH            = 'membros.json';
const MILHAS_PATH             = 'milhas.json';
const CARTOES_PATH            = 'cartoes.json';
const ASSINATURAS_PATH        = 'assinaturas.json';
const PERFIS_PATH             = 'perfis.json';
const HUBLA_TOKEN             = process.env.HUBLA_TOKEN;

// ── Listar ofertas pendentes (com CORS correto) ───────────────────────────────
app.get('/ofertas/pendentes', async (req, res) => {
  try {
    const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
    // situacaoHistorico (reenvio x campanha nova) e calculada na leitura, nunca
    // gravada: o historico muda quando outra oferta da mesma campanha e aprovada.
    const items = await anotarSituacaoHistorico(pend.data.items || []);
    res.setHeader('Content-Type', 'application/json');
    res.json({ ...pend.data, items });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Inserir oferta na fila de aprovação (captura externa) ────────────────────
// Usado pelo baileys-server quando um grupo de WhatsApp cadastrado como fonte
// de OFERTAS publica uma promoção de pontos/milhas. O item chega no mesmo
// schema que coletar-radar.js grava — o gerador não precisa saber de onde veio
// para montar o card, e o template da mensagem sai igual ao das ofertas de RSS.
//
// A dedup é por chaveDedup (texto normalizado do post), não por link: post de
// grupo muitas vezes não tem link, e o mesmo texto reenviado amanhã não pode
// virar um segundo card. ofertas-processados.json é a memória longa disso —
// sobrevive a zerar pendentes/aprovadas/rejeitadas, exatamente como no coletor.
const OFERTAS_PROCESSADOS_PATH = 'ofertas-processados.json';
const MAX_PENDENTES_GUARDADAS  = 60;
const MAX_DIAS_PENDENTES       = 21;

function idDeChave(chave) {
  const raw = String(chave || '');
  let hash = 0;
  for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

const { corrigirAnoPrazo } = require('./prazo-ano');
app.post('/ofertas/pendentes', async (req, res) => {
  const { item, chaveDedup, fonte, grupoOrigem, grupoNome, conteudoOriginal } = req.body || {};
  if (!item || !item.titulo) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: item.titulo' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });

  try {
    const id = idDeChave(chaveDedup || item.titulo);

    // Quatro listas, uma pergunta só: este conteúdo já passou por aqui?
    const [pend, aprov, rej, proc] = await Promise.all([
      ghGetJson(OFERTAS_PENDENTES_PATH,  { geradoEm: null, items: [] }),
      ghGetJson(OFERTAS_APROVADAS_PATH,  { geradoEm: null, items: [] }),
      ghGetJson(OFERTAS_REJEITADAS_PATH, []),
      ghGetJson(OFERTAS_PROCESSADOS_PATH, []),
    ]);
    const processados = Array.isArray(proc.data) ? proc.data : [];
    const rejeitadas  = Array.isArray(rej.data) ? rej.data : [];
    const jaVisto =
         processados.includes(id)
      || rejeitadas.includes(id)
      || (pend.data.items  || []).some((o) => o.id === id)
      || (aprov.data.items || []).some((o) => o.id === id);
    if (jaVisto) return res.json({ ok: true, id, duplicada: true });

    const novo = {
      id,
      titulo:            String(item.titulo || ''),
      emoji:             item.emoji  || '📰',
      resumo:            String(item.resumo || ''),
      programa:          String(item.programa || ''),
      bonus:             String(item.bonus || ''),
      // Ano chutado pela IA ("02 de dezembro" -> 2025) volta para o ano certo.
      prazo:             corrigirAnoPrazo(String(item.prazo || ''),
                           String(conteudoOriginal || '') + ' ' + String(item.titulo || '')),
      categoria:         item.categoria || 'geral',
      loja:              String(item.loja || ''),
      cupom:             String(item.cupom || ''),
      milheiro:          String(item.milheiro || ''),
      tetoTransferencia: String(item.tetoTransferencia || ''),
      importante:        String(item.importante || ''),
      link:              String(item.link || ''),
      restricoes:        Array.isArray(item.restricoes) ? item.restricoes : [],
      publicadoEm:       new Date().toISOString(),
      // Procedência: o card do gerador mostra de onde veio, e o operador julga
      // uma captura de grupo sabendo que não houve artigo por trás dela.
      fonte:             fonte || 'externa',
      grupoOrigem:       grupoOrigem || '',
      grupoNome:         grupoNome || '',
      conteudoOriginal:  String(conteudoOriginal || '').slice(0, 1500),
    };

    const corteMs = Date.now() - MAX_DIAS_PENDENTES * 24 * 60 * 60 * 1000;
    const items = [novo, ...(pend.data.items || [])]
      .filter((o) => !o.publicadoEm || new Date(o.publicadoEm).getTime() >= corteMs)
      .slice(0, MAX_PENDENTES_GUARDADAS);

    await ghPutJson(
      OFERTAS_PENDENTES_PATH,
      { geradoEm: new Date().toISOString(), items },
      pend.sha,
      `chore: oferta capturada em ${novo.grupoNome || novo.fonte} — "${novo.titulo}"`
    );

    // Memória longa da dedup gravada DEPOIS da fila: se o PUT acima falhar, o
    // post continua elegível na próxima captura em vez de sumir para sempre.
    try {
      await ghPutJson(
        OFERTAS_PROCESSADOS_PATH,
        [...new Set([...processados, id])].slice(-2000),
        proc.sha,
        `chore: registra oferta capturada ${id}`
      );
    } catch (errProc) {
      console.error('[Ofertas] Falha ao registrar id processado:', errProc.message);
    }

    res.json({ ok: true, id });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Aprovar oferta pendente ───────────────────────────────────────────────────
// Aprovacao da oferta pendente, sem HTTP: move de pendentes para aprovadas,
// atualiza o historico de transferencias e dispara os alertas do concierge.
// Extraida da rota para que /ofertas/aprovar-e-enviar use EXATAMENTE o mesmo
// caminho — duas copias divergiriam no primeiro ajuste.
// Devolve { ok:true, item } ou { ok:false, status, erro }.
async function aprovarOfertaPendente(id, edits) {
  if (!id) return { ok: false, status: 400, erro: 'Campo obrigatório: id' };
  if (!GITHUB_TOKEN) return { ok: false, status: 500, erro: 'GITHUB_TOKEN não configurado no servidor' };

  const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
  const idx = (pend.data.items || []).findIndex((o) => o.id === id);
  if (idx < 0) return { ok: false, status: 404, erro: 'Oferta não encontrada nas pendentes (pode já ter sido processada)' };

  // completarTransferencia: ofertas aprovadas pelo bot do Telegram chegam sem
  // origem/destino/bonusMax (a deducao so existia no gestor) e ficavam fora do
  // historico de transferencias. Nunca sobrescreve o que veio nos edits.
  const item = completarTransferencia({ ...pend.data.items[idx], ...(edits || {}) });
  pend.data.items.splice(idx, 1);

  const aprov = await ghGetJson(OFERTAS_APROVADAS_PATH, { geradoEm: null, items: [] });
  const jaExiste = (aprov.data.items || []).some((o) => o.id === id);
  const novosAprovados = jaExiste
    ? aprov.data.items
    : [item, ...(aprov.data.items || [])].slice(0, MAX_OFERTAS_APROVADAS);

  await ghPutJson(
    OFERTAS_APROVADAS_PATH,
    { geradoEm: new Date().toISOString(), items: novosAprovados },
    aprov.sha,
    `chore: aprova oferta "${item.titulo || id}"`
  );
  await ghPutJson(
    OFERTAS_PENDENTES_PATH,
    { geradoEm: pend.data.geradoEm || new Date().toISOString(), items: pend.data.items },
    pend.sha,
    `chore: remove oferta aprovada "${item.titulo || id}" das pendentes`
  );

  try {
    await atualizarHistoricoTransferencia(item);
  } catch (errHist) {
    console.error('[Histórico transferências] Falha ao atualizar:', errHist.message);
  }

  // Alertas de oportunidade do concierge (alvo=transferencia).
  // Best-effort: falha aqui nunca deve quebrar a aprovação da oferta.
  try {
    await verificarAlertasTransferencia(item);
  } catch (errAl) {
    console.error('[Alertas concierge] Falha ao verificar transferências:', errAl.message);
  }
  try {
    await verificarAlertasPalavraChave(item);
  } catch (errAl) {
    console.error('[Alertas concierge] Falha ao verificar palavras-chave:', errAl.message);
  }
  // Alertas de transferência dos membros (push/e-mail), sem segurar a aprovação.
  membroApp.avaliarTransferencia(item).catch((e) => console.error('[alertas membro] transferência:', e.message));

  return { ok: true, item };
}

app.post('/ofertas/aprovar', async (req, res) => {
  const { id, edits } = req.body || {};
  try {
    const r = await aprovarOfertaPendente(id, edits);
    if (!r.ok) return res.status(r.status).json({ ok: false, erro: r.erro });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Mensagem pronta da oferta pendente ────────────────────────────────────────
// Devolve a oferta e o texto exatamente como sai no WhatsApp. Existe para que
// um cliente sem DOM (o bot do Telegram) possa mostrar a previa e decidir sem
// reimplementar o template.
app.get('/ofertas/mensagem/:id', async (req, res) => {
  try {
    const item = await ofertaPendenteComSituacao(req.params.id);
    if (!item) return res.status(404).json({ ok: false, erro: 'Oferta não encontrada nas pendentes' });
    const { situacaoHistorico, ...semSituacao } = item;
    res.json({ ok: true, oferta: item, mensagem: await mensagemDaOferta(semSituacao) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Mesma previa, mas com campos corrigidos aplicados por cima antes de montar.
// O POST existe porque os valores editados (resumo, texto do importante) sao
// longos demais para caber em query string sem virar problema de encoding.
app.post('/ofertas/mensagem/:id', async (req, res) => {
  try {
    const edits = (req.body && req.body.edits) || {};
    const combinado = await ofertaPendenteComSituacao(req.params.id, edits);
    if (!combinado) return res.status(404).json({ ok: false, erro: 'Oferta não encontrada nas pendentes' });
    const { situacaoHistorico, ...semSituacao } = combinado;
    res.json({ ok: true, oferta: combinado, mensagem: await mensagemDaOferta(semSituacao) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Aprovar e enfileirar no WhatsApp num passo só ─────────────────────────────
// O gestor faz isso em duas chamadas porque monta a mensagem no browser e
// permite edita-la antes de enviar. Quem aprova pelo Telegram nao edita: manda
// como esta. A mensagem e montada AQUI, com o mesmo template.
// A ordem importa: aprova primeiro, enfileira depois. Se o envio falhar, a
// oferta ja esta publicada no Radar e o operador reenvia pela tela — o inverso
// deixaria mensagem no grupo sem registro em ofertas.json.
app.post('/ofertas/aprovar-e-enviar', async (req, res) => {
  const { id, edits, grupo } = req.body || {};
  try {
    const item = await ofertaPendentePorId(id);
    if (!item) return res.status(404).json({ ok: false, erro: 'Oferta não encontrada nas pendentes (pode já ter sido processada)' });
    const mensagem = await mensagemDaOferta({ ...item, ...(edits || {}) });

    const ap = await aprovarOfertaPendente(id, edits);
    if (!ap.ok) return res.status(ap.status).json({ ok: false, erro: ap.erro });

    try {
      const r = await fetch(BAILEYS_URL + '/radar/enviar', {
        method: 'POST',
        headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({ id, mensagem, grupo: grupo || 'cdv_ofertas' }),
      });
      const d = await r.json();
      // Aprovada e aprovada: falha no envio nao volta atras, so avisa.
      return res.json({ ok: true, aprovada: true, ...d, enviada: !!d.ok });
    } catch (errEnv) {
      return res.json({ ok: true, aprovada: true, enviada: false, erroEnvio: 'Baileys inacessível: ' + errEnv.message });
    }
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Rejeitar oferta pendente ──────────────────────────────────────────────────
app.post('/ofertas/rejeitar', async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: id' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });

  try {
    const rej = await ghGetJson(OFERTAS_REJEITADAS_PATH, []);
    const listaRejeitadas = Array.isArray(rej.data) ? rej.data : [];
    if (!listaRejeitadas.includes(id)) listaRejeitadas.push(id);
    await ghPutJson(OFERTAS_REJEITADAS_PATH, listaRejeitadas.slice(-1000), rej.sha, `chore: bloqueia oferta rejeitada ${id}`);

    const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
    const idx = (pend.data.items || []).findIndex((o) => o.id === id);
    if (idx >= 0) {
      pend.data.items.splice(idx, 1);
      await ghPutJson(
        OFERTAS_PENDENTES_PATH,
        { geradoEm: pend.data.geradoEm || new Date().toISOString(), items: pend.data.items },
        pend.sha,
        `chore: remove oferta rejeitada ${id} das pendentes`
      );
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Rejeitar (limpar) várias ofertas pendentes de uma vez ────────────────────
// Botão "Limpar todas" da aba Aprovar Ofertas do gestor-cdv. Recebe os ids que
// o operador estava VENDO na tela — oferta que entrou na fila depois do último
// carregamento não é descartada às cegas. Faz 2 commits no total (rejeitadas +
// pendentes) em vez de 2 por oferta, e tenta de novo se o SHA mudar no meio.
app.post('/ofertas/rejeitar-todas', async (req, res) => {
  const ids = Array.isArray((req.body || {}).ids)
    ? [...new Set(req.body.ids.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  if (!ids.length) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: ids (lista não vazia)' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });

  const alvo = new Set(ids);
  const tentar = async (fn) => {
    try { return await fn(); }
    catch (e) { await new Promise((r) => setTimeout(r, 800)); return fn(); }
  };

  try {
    await tentar(async () => {
      const rej = await ghGetJson(OFERTAS_REJEITADAS_PATH, []);
      const lista = Array.isArray(rej.data) ? rej.data : [];
      const novos = ids.filter((id) => !lista.includes(id));
      if (!novos.length) return;
      await ghPutJson(OFERTAS_REJEITADAS_PATH, lista.concat(novos).slice(-1000), rej.sha,
        `chore: bloqueia ${novos.length} oferta(s) rejeitada(s) em lote`);
    });

    let removidas = 0;
    await tentar(async () => {
      const pend = await ghGetJson(OFERTAS_PENDENTES_PATH, { geradoEm: null, items: [] });
      const itens = pend.data.items || [];
      const restantes = itens.filter((o) => !alvo.has(o.id));
      removidas = itens.length - restantes.length;
      if (!removidas) return;
      await ghPutJson(
        OFERTAS_PENDENTES_PATH,
        { geradoEm: pend.data.geradoEm || new Date().toISOString(), items: restantes },
        pend.sha,
        `chore: remove ${removidas} oferta(s) rejeitada(s) em lote das pendentes`
      );
    });

    res.json({ ok: true, rejeitadas: ids.length, removidas });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Enfileirar oferta no baileys-server para envio via WhatsApp ───────────────
// Proxy para /radar/enviar do baileys-server, mantendo o gerador desacoplado.
const BAILEYS_URL = process.env.BAILEYS_URL || 'https://baileys-server-production-ebfe.up.railway.app';
// Desde 23/12/2026 o baileys exige credencial em /grupos-gestao/*.
const BAILEYS_OP = { 'X-CDV-Op': process.env.CAMPANHAS_KEY || '' };
// Cabeçalhos de uma chamada ao baileys, com a chave de operador. A chave só vai
// para o servidor da env BAILEYS_URL: endereço vindo de configuração gravável
// (ou inválido) recebe só os `extras`.
function cabecalhosBaileys(urlDestino, extras) {
  const h = { ...(extras || {}) };
  const chave = process.env.CAMPANHAS_KEY || '';
  try {
    if (chave && new URL(urlDestino).origin === new URL(BAILEYS_URL).origin) h['X-CDV-Op'] = chave;
  } catch (e) { /* endereço inválido: segue sem a chave */ }
  return h;
}

// ── Repasse do WhatsApp para o concierge (concierge-wa.js) ────────────────────
// /concierge/wa/* e /concierge/checkin/enviar*. Fica depois do filtro de acesso
// de /concierge/*, que é quem exige a credencial.
require('./concierge-wa').registrar(app, { fetch, BAILEYS_URL, cabecalhosBaileys });

// ── Alerta operacional para o grupo interno do operador ───────────────────────
// Avisos de infraestrutura (coleta degradada, parser quebrado) — NAO sao ofertas
// e por isso nao passam pela filaRadar: vao diretos, no mesmo grupo onde caem os
// avisos de "Novo cupom capturado".
app.post('/alertas/operador', async (req, res) => {
  const { mensagem } = req.body || {};
  if (!mensagem || !String(mensagem).trim()) {
    return res.status(400).json({ ok: false, erro: 'Campo mensagem obrigatório.' });
  }
  try {
    const r = await fetch(BAILEYS_URL + '/enviar', {
      method: 'POST',
      headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ grupo: 'operador', mensagem, direto: true }),
      signal: AbortSignal.timeout(25000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) {
      return res.status(502).json({ ok: false, erro: d.erro || d.error || `status ${r.status}` });
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ ok: false, erro: e.message });
  }
});

app.post('/ofertas/enviar', async (req, res) => {
  const { id, mensagem, grupo } = req.body || {};
  if (!mensagem?.trim()) return res.status(400).json({ ok: false, erro: 'mensagem obrigatória' });
  try {
    const r = await fetch(BAILEYS_URL + '/radar/enviar', {
      method: 'POST',
      headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ id, mensagem, grupo: grupo || 'cdv_ofertas' }),
    });
    const d = await r.json();
    res.status(r.status).json(d);
  } catch(err) {
    res.status(502).json({ ok: false, erro: 'Baileys inacessível: ' + err.message });
  }
});

// ── PRORROGACAO DE OFERTA ENVIADA (desde 30/10/2026) ─────────────────────────
// Promocao que o programa prorroga. O gestor lista as ofertas que sairam em
// grupo (GET /ofertas/enviadas, vindas do baileys) e informa a nova data:
// - ofertas.json: prazo novo (guarda prazoOriginal e prorrogacoes[]);
// - historico-transferencias.json: ESTENDE o prazo do registro que ja tem a
//   oferta (ofertaIds) — nunca cria registro novo, entao media e frequencia das
//   campanhas nao mudam;
// - baileys POST /radar/prorrogar: reenvia nos mesmos grupos com
//   "🔁 PRORROGADO ATÉ DD/MM!" (opcional) e rearma o ACABA HOJE na data nova.
function _prorrogaDatas(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let iso = m ? s : null;
  if (!iso) {
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  if (!iso) return null;
  const [a, mm, d] = iso.split('-').map(Number);
  if (mm < 1 || mm > 12 || d < 1 || d > 31) return null;
  return { iso, br: `${String(d).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${a}` };
}
// Le, muda e grava um JSON do GitHub; em conflito de SHA rele e tenta de novo.
async function _ghMutarJson(path, fallback, mutar, mensagem) {
  let ultimoErro = null;
  for (let t = 0; t < 3; t++) {
    const atual = await ghGetJson(path, fallback);
    const r = mutar(atual.data);
    if (r === false) return { mudou: false };
    try {
      await ghPutJson(path, atual.data, atual.sha, mensagem);
      return { mudou: true };
    } catch (e) {
      ultimoErro = e;
      await new Promise((ok) => setTimeout(ok, 800 + t * 700));
    }
  }
  throw ultimoErro || new Error('falha ao gravar ' + path);
}

// GET /ofertas/enviadas — ofertas do radar enviadas em grupo nos ultimos 60 dias,
// com o prazo atual do ofertas.json. Operador (X-CDV-Op).
app.get('/ofertas/enviadas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const r = await fetch(BAILEYS_URL + '/radar/enviadas', { timeout: 20000, headers: cabecalhosBaileys(BAILEYS_URL) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return res.status(502).json({ ok: false, erro: j.erro || ('baileys respondeu ' + r.status) });
    let ofertas = [];
    try { ofertas = (await ghGetJson(OFERTAS_APROVADAS_PATH, { items: [] })).data.items || []; }
    catch (e) { console.error('[Prorroga] leitura ofertas.json falhou:', e.message); }
    const porId = new Map(ofertas.map((o) => [o.id, o]));
    const itens = (j.itens || []).map((e) => {
      const o = porId.get(e.id);
      return {
        ...e,
        titulo: (o && o.titulo) || e.titulo,
        emoji: (o && o.emoji) || '',
        prazo: (o && o.prazo) || e.prazo || '',
        prazoOriginal: (o && o.prazoOriginal) || '',
        categoria: (o && o.categoria) || e.categoria || '',
        programa: (o && o.programa) || '',
        prorrogacoes: (o && Array.isArray(o.prorrogacoes) && o.prorrogacoes.length) ? o.prorrogacoes : (e.prorrogacoes || []),
      };
    });
    res.json({ ok: true, itens });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /ofertas/prorrogar { id, novoPrazo:'DD/MM/AAAA'|'AAAA-MM-DD', reenviar?:true }
app.post('/ofertas/prorrogar', async (req, res) => {
  const { id } = req.body || {};
  const reenviar = req.body?.reenviar !== false;
  const idStr = String(id || '').trim();
  if (!idStr) return res.status(400).json({ ok: false, erro: 'id obrigatório' });
  const novo = _prorrogaDatas(req.body?.novoPrazo);
  if (!novo) return res.status(400).json({ ok: false, erro: 'nova data inválida' });
  const hojeIso = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  if (novo.iso < hojeIso) return res.status(400).json({ ok: false, erro: 'a nova data já passou' });
  const ofertasPath = OFERTAS_APROVADAS_PATH;
  const agoraIso = new Date().toISOString();
  const resultado = { ok: true, id: idStr, novoPrazo: novo.br, reenviado: false, grupos: [], ofertas: 'sem_registro', historico: 'nao_se_aplica', avisos: [] };

  // 1) Oferta no ofertas.json (prazo antigo sai daqui para o baileys trocar o texto).
  let oferta = null;
  try {
    const r1 = await _ghMutarJson(ofertasPath, { geradoEm: null, items: [] }, (data) => {
      const o = (data.items || []).find((x) => x.id === idStr);
      if (!o) { oferta = null; return false; }
      oferta = { ...o };
      if (!o.prazoOriginal) o.prazoOriginal = o.prazo || '';
      o.prorrogacoes = [...(Array.isArray(o.prorrogacoes) ? o.prorrogacoes : []), { de: o.prazo || '', para: novo.br, em: agoraIso, reenviado: reenviar }].slice(-10);
      o.prazo = novo.br;
      o.prorrogadaEm = agoraIso;
      data.geradoEm = agoraIso;
    }, `chore: prorroga oferta "${idStr}" até ${novo.br}`);
    resultado.ofertas = r1.mudou ? 'atualizada' : 'sem_registro';
  } catch (e) {
    console.error('[Prorroga] ofertas.json:', e.message);
    resultado.avisos.push('Não consegui gravar o prazo no Radar (ofertas.json): ' + e.message);
  }

  // 2) Baileys: reenvio nos grupos + ACABA HOJE na data nova.
  try {
    const r = await fetch(BAILEYS_URL + '/radar/prorrogar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CDV-Op': process.env.CAMPANHAS_KEY || '' },
      body: JSON.stringify({ id: idStr, novoPrazo: novo.br, prazoAntigo: (oferta && oferta.prazo) || '', reenviar }),
      timeout: 20000,
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) {
      resultado.reenviado = !!j.reenviado;
      resultado.grupos = j.grupos || [];
      resultado.previa = j.previa || null;
    } else if (r.status === 404) {
      resultado.avisos.push('Essa oferta não tem envio registrado em grupo nos últimos 60 dias: nada foi reenviado.');
    } else {
      resultado.avisos.push('O servidor do WhatsApp não aceitou a prorrogação: ' + (j.erro || ('status ' + r.status)));
    }
  } catch (e) {
    resultado.avisos.push('Servidor do WhatsApp fora do ar: ' + e.message);
  }

  // 3) Historico de transferencias: estende o registro existente, sem criar novo.
  try {
    const r3 = await _ghMutarJson(HISTORICO_TRANSFERENCIAS_PATH, { items: [] }, (data) => {
      const items = data.items || [];
      let alvos = items.filter((h) => Array.isArray(h.ofertaIds) && h.ofertaIds.includes(idStr));
      if (!alvos.length && oferta && oferta.categoria === 'transferencia') {
        // Registro antigo sem o ofertaId: casa por origem->destino + prazo antigo.
        const c = completarTransferencia({ ...oferta });
        const prazoAntIso = prazoParaIso(oferta.prazo);
        for (const org of transfHist.origensDaOferta({ ...oferta, ...c })) {
          const mesma = registroMesmaCampanha(items, chaveHistorico(org, c.destino || oferta.destino), prazoAntIso);
          if (mesma && !alvos.includes(mesma.registro)) alvos.push(mesma.registro);
        }
      }
      if (!alvos.length) return false;
      let mudou = false;
      for (const h of alvos) {
        if (!Array.isArray(h.ofertaIds)) h.ofertaIds = [];
        if (!h.ofertaIds.includes(idStr)) h.ofertaIds.push(idStr);
        if (!h.prazo || novo.iso > h.prazo) {
          h.prorrogacoes = [...(Array.isArray(h.prorrogacoes) ? h.prorrogacoes : []), { de: h.prazo || '', para: novo.iso, em: agoraIso }].slice(-10);
          if (!h.prazoOriginal) h.prazoOriginal = h.prazo || '';
          h.prazo = novo.iso;
          mudou = true;
        }
      }
      if (!mudou) return false;
      data.geradoEm = agoraIso;
    }, `chore: prorroga campanha de transferência da oferta ${idStr} até ${novo.br}`);
    resultado.historico = r3.mudou ? 'prazo_estendido' : (oferta && oferta.categoria === 'transferencia' ? 'sem_registro' : 'nao_se_aplica');
  } catch (e) {
    console.error('[Prorroga] histórico:', e.message);
    resultado.avisos.push('Não consegui estender o histórico de transferências: ' + e.message);
  }

  console.log(`[Prorroga] ${idStr} até ${novo.br} — ofertas:${resultado.ofertas} historico:${resultado.historico} reenvio:${resultado.reenviado}`);
  res.json(resultado);
});

// ── Publicar oferta diretamente no radar ──────────────────────────────────────
app.post('/ofertas/publicar', async (req, res) => {
  const oferta = req.body || {};
  if (!oferta.titulo) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: titulo' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });

  try {
    const raw = (oferta.titulo || '') + Date.now();
    let hash = 0;
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
    const id = hash.toString(36);

    const item = {
      id,
      titulo:            oferta.titulo || '',
      emoji:             oferta.emoji  || '📰',
      resumo:            oferta.resumo || oferta.descricao || '',
      programa:          oferta.programa || '',
      bonus:             oferta.bonus || '',
      prazo:             oferta.prazo || '',
      categoria:         oferta.categoria || 'geral',
      loja:              oferta.loja || '',
      cupom:             oferta.cupom || '',
      milheiro:          oferta.milheiro || '',
      tetoTransferencia: oferta.tetoTransferencia || '',
      importante:        oferta.importante || '',
      link:              oferta.link || '',
      restricoes:        Array.isArray(oferta.restricoes) ? oferta.restricoes : [],
      publicadoEm:       new Date().toISOString(),
    };
    // lembrete:false = sem o "⏰ ACABA HOJE" no ultimo dia do prazo (baileys).
    if (oferta.lembrete === false) item.lembrete = false;
    // Transferencia publicada pela aba Oferta do gestor tambem entra no
    // historico de transferencias (antes so /ofertas/aprovar registrava e a
    // campanha nao aparecia como ativa no Comparador — oferta lrstel, Livelo ->
    // LATAM Pass 25%, 22/10/2026). Campos escolhidos na tela valem; o que
    // faltar e deduzido do texto.
    if (item.categoria === 'transferencia') {
      ['origem', 'origens', 'destino', 'bonusMax', 'semHistorico', 'campanhaNova'].forEach((k) => {
        if (oferta[k] !== undefined && oferta[k] !== null && oferta[k] !== '') item[k] = oferta[k];
      });
      Object.assign(item, completarTransferencia(item));
    }

    const aprov = await ghGetJson(OFERTAS_APROVADAS_PATH, { geradoEm: null, items: [] });
    // Mesma oferta publicada de novo (reenvio/duplo clique na aba Oferta):
    // devolve o id existente em vez de criar um segundo card no Radar. Assim o
    // lembrete "ACABA HOJE" (registrado pelo gestor com esse id) fica unico.
    // Mesmo titulo + prazo + link nas ultimas 24 h = mesma oferta.
    const normPub = (s) => String(s || '').trim().toLowerCase();
    const corte24h = Date.now() - 24 * 3600000;
    const repetida = (aprov.data.items || []).find(o =>
      normPub(o.titulo) === normPub(item.titulo) &&
      normPub(o.prazo) === normPub(item.prazo) &&
      normPub(o.link) === normPub(item.link) &&
      o.publicadoEm && new Date(o.publicadoEm).getTime() >= corte24h);
    if (repetida) return res.json({ ok: true, id: repetida.id, duplicada: true });

    const jaExiste = (aprov.data.items || []).some(o => o.id === id);
    const novosItens = jaExiste
      ? aprov.data.items
      : [item, ...(aprov.data.items || [])].slice(0, 100);

    await ghPutJson(
      OFERTAS_APROVADAS_PATH,
      { geradoEm: new Date().toISOString(), items: novosItens },
      aprov.sha,
      `chore: publica oferta "${item.titulo}"`
    );

    res.json({ ok: true, id });
    // Historico de transferencias + alertas de transferencia do concierge
    // (best-effort, depois da resposta, mesma ordem de /ofertas/aprovar).
    if (item.categoria === 'transferencia' && !jaExiste) {
      (async () => {
        try { await atualizarHistoricoTransferencia(item); }
        catch (e) { console.error('[Histórico transferências] Falha ao atualizar (publicar):', e.message); }
        try { await verificarAlertasTransferencia(item); }
        catch (e) { console.error('[Alertas concierge] transferências (publicar):', e.message); }
        try { await membroApp.avaliarTransferencia(item); }
        catch (e) { console.error('[alertas membro] transferência (publicar):', e.message); }
      })();
    }
    // Alertas do concierge por palavra-chave (best-effort, depois da resposta)
    verificarAlertasPalavraChave(item).catch((e) => console.error('[Alertas concierge] palavras-chave (publicar):', e.message));
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Registrar passagem enviada ────────────────────────────────────────────────
// Chamado pelo gerador após envio bem-sucedido via Baileys (aba Emissão e Alertas)
// Body: { origem, destino, cia, programa, pontos, cabine, datas_ida, datas_volta, fonte }
// ── NORMALIZAÇÃO DE NOME DE CIA (siglas e variações → nome canônico) ──────────
// Espelha ALIAS_CIA de baileys-server/server.js. Mantém a grupoKey do histórico
// 180d consistente entre alertas (radar) e emissões manuais (gerador-cdv).
const ALIAS_CIA = {
  'saa':'South African', 'sa':'South African', 'south african airways':'South African', 'south african':'South African',
  'gol':'GOL', 'gol linhas aereas':'GOL', 'g3':'GOL', 'voegol':'GOL',
  'azul':'Azul', 'azul linhas aereas':'Azul', 'ad':'Azul', 'voeazul':'Azul',
  'latam':'LATAM', 'latam airlines':'LATAM', 'tam':'LATAM', 'la':'LATAM',
  'aa':'American Airlines', 'american':'American Airlines', 'american airlines':'American Airlines',
  'tap':'TAP', 'tap air portugal':'TAP', 'tp':'TAP',
  'af':'Air France', 'air france':'Air France', 'airfrance':'Air France',
  'kl':'KLM', 'klm':'KLM', 'klm royal dutch airlines':'KLM',
  'ba':'British Airways', 'british':'British Airways', 'british airways':'British Airways',
  'ib':'Iberia', 'iberia':'Iberia', 'iberia express':'Iberia',
  'cm':'COPA', 'copa':'COPA', 'copa airlines':'COPA',
  'ua':'United', 'united':'United', 'united airlines':'United',
  'dl':'Delta', 'delta':'Delta', 'delta air lines':'Delta',
  'tk':'Turkish', 'turkish':'Turkish', 'turkish airlines':'Turkish',
  'qr':'Qatar Airways', 'qatar':'Qatar Airways', 'qatar airways':'Qatar Airways',
  'ek':'Emirates', 'emirates':'Emirates',
  'ay':'Finnair', 'finnair':'Finnair',
  'lh':'Lufthansa', 'lufthansa':'Lufthansa',
  'ux':'Air Europa', 'air europa':'Air Europa',
  'ar':'Aerolineas Argentinas', 'aerolineas':'Aerolineas Argentinas', 'aerolineas argentinas':'Aerolineas Argentinas',
  'av':'Avianca', 'avianca':'Avianca',
  'et':'Ethiopian', 'ethiopian':'Ethiopian', 'ethiopian airlines':'Ethiopian',
  'ac':'Air Canada', 'air canada':'Air Canada',
  'sq':'Singapore Airlines', 'singapore':'Singapore Airlines', 'singapore airlines':'Singapore Airlines',
  'a3':'Aegean', 'aegean':'Aegean', 'aegean airlines':'Aegean',
  'vs':'Virgin Atlantic', 'virgin atlantic':'Virgin Atlantic',
  'at':'Royal Air Maroc', 'ram':'Royal Air Maroc', 'royal air maroc':'Royal Air Maroc', 'air maroc':'Royal Air Maroc',
  'royal maroc':'Royal Air Maroc', 'royal air marroc':'Royal Air Maroc', 'air marroc':'Royal Air Maroc',
  'royal air morocco':'Royal Air Maroc', 'air morocco':'Royal Air Maroc',
};

// chaveTexto() (declarada mais abaixo, junto de chaveCia) e a unica normalizacao
// de texto do arquivo: minusculas, sem acento, sem ponto, espaco colapsado.
// Declaracao de funcao sobe por hoisting, por isso pode ser usada aqui.
function normalizarCia(cia) {
  const bruto = String(cia == null ? '' : cia).trim();
  if (!bruto) return bruto;
  return ALIAS_CIA[chaveTexto(bruto)] || bruto;
}

// ── NORMALIZACAO DE NOME DE CIDADE ───────────────────────────────────────────
// Mesmo problema do ALIAS_CIA, agora em origem/destino. A IA de extracao devolve
// ora "Amsterdã", ora "Amsterdam", e a grupoKey do historico 180d tratava as
// duas como rotas diferentes: a emissao caia na fila com "sem historico" mesmo
// havendo dezenas de registros da mesma rota (caso #19461, GIG-AMS Smiles).
// A grafia canonica segue o portugues de IATA_CIDADES em baileys-server/server.js.
const ALIAS_CIDADE = {
  'amsterdam':'Amsterdã', 'amsterda':'Amsterdã',
  'cape town':'Cidade do Cabo', 'capetown':'Cidade do Cabo',
  'panama':'Cidade do Panamá', 'panama city':'Cidade do Panamá', 'ciudad de panama':'Cidade do Panamá',
  'san francisco':'São Francisco', 'sao francisco':'São Francisco',
  'bangkok':'Bangcoc', 'bangcoc':'Bangcoc',
  'shangai':'Xangai', 'shanghai':'Xangai',
  'singapore':'Singapura', 'singapora':'Singapura',
  'sidney':'Sydney',
  'caixias do sul':'Caxias do Sul',
  'santiago do chile':'Santiago', 'santiago de chile':'Santiago',
  'st maarten':'St. Maarten', 'st marteen':'St. Maarten', 'sint maarten':'St. Maarten',
  'mauricio':'Ilhas Maurício', 'ilhas mauricio':'Ilhas Maurício',
  'vvi':'Santa Cruz de la Sierra', 'santa cruz de la sierra':'Santa Cruz de la Sierra',
  'iguazu':'Foz do Iguaçu',
  'taiwan':'Taipei',
  'copenhagen':'Copenhague',
  'brigetown':'Bridgetown',
  'mexico city':'Cidade do México',
  'new york':'Nova York', 'nova iorque':'Nova York',
  'lisbon':'Lisboa', 'rome':'Roma', 'milan':'Milão',
};

function normalizarCidade(cidade) {
  const bruto = String(cidade == null ? '' : cidade).trim();
  if (!bruto) return bruto;
  return ALIAS_CIDADE[chaveTexto(bruto)] || bruto;
}

// Chave de agrupamento do historico 180d. Aplica os mesmos alias nos DOIS lados
// da comparacao, entao registro antigo gravado com a grafia velha ("Amsterdam",
// "Qatar", "ECONOMICA") entra no grupo sem precisar reescrever passagens.json.
function chaveGrupoPassagem(p) {
  return [
    chaveTexto(normalizarCidade(p.origem)),
    chaveTexto(normalizarCidade(p.destino)),
    chaveTexto(p.programa),
    chaveTexto(p.cabine),
    chaveTexto(normalizarCia(p.cia)),
  ].join('|');
}

// fonte: 'emissao' | 'alerta'
// ── REFERENCIA DO GATE DE AUTO-ENVIO (metodo assimetrico) ────────────────────
// A media 180d descreve a rota, mas nao serve para AUTORIZAR o proximo
// auto-envio: registro que so foi publicado porque estava abaixo do teto passa
// a elevar o proprio teto, e o criterio vira circular (catraca inflacionaria).
//
// Elegibilidade de cada registro para a referencia, em ordem cronologica:
//   - aprovado na fila (sem `auto`)          -> conta (houve decisao humana)
//   - auto-enviado <= referencia vigente     -> conta (informacao independente)
//   - auto-enviado  > referencia vigente     -> NAO conta (passou por causa do teto)
// O registro entra normalmente em passagens.json e no bloco MIN./MEDIA da
// mensagem; a exclusao vale apenas para o calculo do teto seguinte.
//
// Sem 3 elegiveis a referencia nao e confiavel: devolve base 'completa' e o
// baileys cai no comportamento atual (media do pool inteiro). O pior caso desta
// funcao e, portanto, identico ao gate que ja roda hoje.
const GATE_MIN_ELEGIVEIS = 3;

function medianaPts(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const n = a.length;
  if (!n) return 0;
  return n % 2 ? a[(n - 1) / 2] : Math.round((a[n / 2 - 1] + a[n / 2]) / 2);
}

function refGateAssimetrica(hist180, mediaPts) {
  // hist180 vem na ordem de passagens.json (mais recente primeiro): a decisao
  // de elegibilidade e cronologica, entao percorre do mais antigo para o novo.
  const cronologico = hist180
    .slice()
    .sort((a, b) => new Date(a.enviadoEm).getTime() - new Date(b.enviadoEm).getTime());

  const elegiveis = [];
  for (const p of cronologico) {
    const pts = Number(p.pontos) || 0;
    if (pts <= 0) continue;
    if (p.auto !== true) { elegiveis.push(pts); continue; }
    // sem base suficiente ainda nao ha teto de quem desconfiar: o registro conta
    if (elegiveis.length < GATE_MIN_ELEGIVEIS) { elegiveis.push(pts); continue; }
    if (pts <= medianaPts(elegiveis)) elegiveis.push(pts);
  }

  if (elegiveis.length < GATE_MIN_ELEGIVEIS) {
    return { refGate: mediaPts, countGate: hist180.length, baseGate: 'completa' };
  }
  return {
    refGate: medianaPts(elegiveis),
    countGate: elegiveis.length,
    baseGate: 'assimetrica',
    descartadosGate: hist180.length - elegiveis.length,
  };
}

app.post('/passagens/registrar', async (req, res) => {
  // apenasConsulta: true → calcula e devolve hist180 SEM gravar em passagens.json.
  // Usado pelo baileys-server para montar o rodapé de histórico da mensagem
  // enquanto a emissão ainda está pendente de aprovação.
  const { origem, destino, cia, programa, pontos, cabine, datas_ida, datas_volta, fonte, auto, captura, apenasConsulta } = req.body || {};

  if (!origem || !destino || !programa || !pontos) {
    return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: origem, destino, programa, pontos' });
  }
  if (!GITHUB_TOKEN) {
    return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });
  }

  try {
    // Gera ID estável baseado na rota + programa + pontos + timestamp
    const raw = `${origem}-${destino}-${programa}-${pontos}-${Date.now()}`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
    const id = hash.toString(36);

    const agora = new Date().toISOString();

    const novaPassagem = {
      id,
      origem:      normalizarCidade(origem),
      destino:     normalizarCidade(destino),
      cia:         normalizarCia(cia),
      programa:    programa.trim(),
      pontos:      Number(pontos),
      cabine:      (cabine || '').trim(),
      datas_ida:   (datas_ida || '').trim(),
      datas_volta: (datas_volta || '').trim(),
      fonte:       fonte || 'emissao',
      enviadoEm:   agora,
    };
    // Marca só quando verdadeiro: passagens.json ja passa de 1 MB e gravar
    // "auto:false" em todo registro inflaria o arquivo sem ganho nenhum.
    // Ausencia do campo = envio por aprovacao manual (retrocompativel).
    if (auto === true || auto === 'true' || auto === 1) novaPassagem.auto = true;

    // captura: 'coleta' = achado da varredura seats.aero (Cowork) injetado no
    // baileys-server. Ausencia do campo = captura em grupo/canal monitorado,
    // que e a esmagadora maioria — gravar o default em todo registro inflaria
    // passagens.json (ja acima de 2 MB) sem ganho nenhum, mesma regra do 'auto'.
    if (captura === 'coleta') novaPassagem.captura = 'coleta';

    // Lê passagens existentes
    const atual = await ghGetJson(PASSAGENS_PATH, { items: [] });
    let items = Array.isArray(atual.data.items) ? atual.data.items : [];

    // NAO deletar aqui. A rotacao para os shards semestrais
    // (passagens-historico-{ANO}-S{1|2}.json) e feita por arquivar-passagens.js,
    // que grava o shard ANTES de remover da janela quente. Filtrar por data neste
    // ponto ja causou perda silenciosa do backfill historico da planilha.

    // Calcula stats de histórico 180 dias ANTES de inserir a nova entrada
    // Chave de agrupamento: origem|destino|programa|cabine|cia (igual ao painel),
    // com alias de cidade e de cia aplicados nos dois lados — ver chaveGrupoPassagem.
    const grupoKey = chaveGrupoPassagem(novaPassagem);
    const corteMs180 = Date.now() - 180 * 24 * 60 * 60 * 1000;
    const hist180 = items.filter(p =>
      chaveGrupoPassagem(p) === grupoKey &&
      new Date(p.enviadoEm).getTime() >= corteMs180 &&
      p.pontos > 0
    );

    let hist180Stats = null;
    if (hist180.length >= 1) {
      const pontosArr = hist180.map(h => h.pontos);
      const minPts    = Math.min(...pontosArr);
      const mediaPts  = Math.round(pontosArr.reduce((a, b) => a + b, 0) / pontosArr.length);
      const isMin     = Number(pontos) <= minPts;
      hist180Stats = { minPts, mediaPts, count: hist180.length, isMin };
      Object.assign(hist180Stats, refGateAssimetrica(hist180, mediaPts));
    }

    if (apenasConsulta) {
      return res.json({ ok: true, id: null, apenasConsulta: true, hist180: hist180Stats, ida: resumirDatas(datas_ida, agora) });
    }

    // Trava: arquivo existente que veio sem itens é leitura ruim, nunca janela
    // vazia de verdade — gravar por cima apagaria o histórico de 180 dias.
    if (atual.sha && items.length === 0) {
      console.error('[passagens] leitura vazia com SHA existente — registro recusado para não apagar o histórico');
      return res.status(503).json({ ok: false, erro: 'leitura de passagens.json veio vazia; tente de novo' });
    }

    // Adiciona nova passagem no início
    items.unshift(novaPassagem);

    await ghPutJson(
      PASSAGENS_PATH,
      { atualizadoEm: agora, items },
      atual.sha,
      `chore: registra passagem ${origem} → ${destino} (${programa} ${pontos} pts)`
    );

    // Antecedencia calculada na hora e devolvida ao gerador. NAO e persistida:
    // gravar as datas normalizadas triplicaria passagens.json (1,17 -> 3,48 MB)
    // e o valor e 100% derivavel de datas_ida via normalizarDatas().
    res.json({ ok: true, id, hist180: hist180Stats, ida: resumirDatas(datas_ida, agora) });
    // Alertas de passagem dos membros (push/e-mail), depois da resposta.
    membroApp.avaliarPassagem(novaPassagem).catch((e) => console.error('[alertas membro] passagem:', e.message));
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Listar passagens (para consulta do gerador) ───────────────────────────────
app.get('/passagens/listar', async (req, res) => {
  try {
    const todos = req.query.todos === '1' || req.query.todos === 'true';
    const desde = (req.query.desde || '').trim();   // YYYY-MM-DD

    const atual = await ghGetJson(PASSAGENS_PATH, { items: [] });
    let items = Array.isArray(atual.data.items) ? atual.data.items : [];

    // Sem parametro: comportamento historico preservado (janela de 180 dias).
    // Painel, mapa de emissoes e gerador seguem recebendo exatamente o mesmo payload.
    if (!todos && !desde) {
      const corteMs = Date.now() - MAX_DIAS_PASSAGENS * 24 * 60 * 60 * 1000;
      items = items.filter(p => new Date(p.enviadoEm).getTime() >= corteMs);
      res.setHeader('Content-Type', 'application/json');
      return res.json({ atualizadoEm: atual.data.atualizadoEm || null, items });
    }

    // Com ?todos=1 ou ?desde=YYYY-MM-DD: agrega os shards semestrais do historico.
    const idx = await ghGetJson(PASSAGENS_INDEX_PATH, { shards: [] });
    const shards = Array.isArray(idx.data.shards) ? idx.data.shards : [];
    const relevantes = desde
      ? shards.filter(s => !s.ate || s.ate >= desde)
      : shards;

    for (const s of relevantes) {
      try {
        const sh = await ghGetJson(s.arquivo, { items: [] });
        if (Array.isArray(sh.data.items)) items = items.concat(sh.data.items);
      } catch (e) {
        console.warn(`[passagens/listar] shard ${s.arquivo} indisponivel: ${e.message}`);
      }
    }

    if (desde) items = items.filter(p => String(p.enviadoEm).slice(0, 10) >= desde);
    items.sort((a, b) => String(b.enviadoEm).localeCompare(String(a.enviadoEm)));

    res.setHeader('Content-Type', 'application/json');
    res.json({ atualizadoEm: atual.data.atualizadoEm || null, total: items.length, items });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Comportamento de disponibilidade ──────────────────────────────────────────
// Perfil de antecedencia (dias entre a busca e a data do voo).
// Base: passagens.json + shards semestrais do historico.
//
// GET /passagens/comportamento
//   ?origem= &destino= &programa= &cia= &cabine=   filtros (todos opcionais)
//   ?minRegistros= &minPontos=   limiares de amostra (default 5 / 60), iguais aos
//     do /panorama. Recortes abaixo dos limiares PADRAO continuam saindo, mas
//     marcados com fraca:true — cabe a UI sinalizar em vez de esconder.
//   ?escopo=nacional|internacional  (se omitido, deduzido de origem+destino)
//   ?antecedencia=N    classifica uma oferta especifica dentro de cada nivel
//   ?precisao=dia      (default) descarta registros com granularidade so de mes
//   ?desde=YYYY-MM-DD  limita a janela historica
//
// Devolve TODOS os niveis aplicaveis com amostra suficiente, do mais especifico
// ao mais amplo — a rota exata e a combinacao cia+programa+cabine+escopo contam
// historias diferentes e as duas interessam na hora de aprovar um alerta.

const COMPORTAMENTO_TTL_MS = 30 * 60 * 1000;
let ROTULOS = new Map();

// Devolve a grafia mais frequente para uma chave normalizada ("latam pass" -> "LATAM Pass")
function rotuloDe(chave) {
  const m = ROTULOS.get(chave);
  if (!m || !m.size) return chave;
  let melhor = null, freq = -1;
  for (const [txt, n] of m) if (n > freq) { melhor = txt; freq = n; }
  return melhor;
}
let comportamentoCache = { pontos: null, ts: 0 };

const MIN_REGISTROS = 5;    // snapshots distintos
const MIN_PONTOS    = 60;   // pares (registro x data disponivel)

// Sufixos comerciais que nao distinguem operador: "Turkish" e "Turkish Airlines"
// sao a mesma companhia e precisam cair no mesmo grupo, senao a mesma rota
// aparece duas vezes na analise com amostras partidas ao meio.
const SUFIXOS_CIA = /\s+(airways|airlines|air lines|linhas aereas|aereas|airline)$/;

function chaveTexto(v) {
  return String(v == null ? '' : v)
    .toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[.]/g, '').replace(/\s+/g, ' ').trim();
}

// Chave especifica de companhia: normaliza e remove sufixo comercial.
function chaveCia(v) {
  return chaveTexto(v).replace(SUFIXOS_CIA, '').trim();
}

// Carrega a base inteira (quente + shards) e converte em pontos de antecedencia.
async function carregarPontosComportamento() {
  if (comportamentoCache.pontos && (Date.now() - comportamentoCache.ts) < COMPORTAMENTO_TTL_MS) {
    return comportamentoCache.pontos;
  }

  const arquivos = [PASSAGENS_PATH];
  try {
    const idx = await ghGetJson(PASSAGENS_INDEX_PATH, { shards: [] });
    for (const s of (idx.data.shards || [])) if (s.arquivo) arquivos.push(s.arquivo);
  } catch (e) {
    console.warn(`[comportamento] index indisponivel: ${e.message}`);
  }

  const pontos = [];
  const brutos = [];
  // grafia canonica para exibicao (a chave e normalizada; a UI mostra o original)
  const rotulos = new Map();
  // variante para cia: agrupa por chaveCia mas guarda a grafia original
  const registrarRotuloCia = (valor) => {
    const k = chaveCia(valor);
    if (!k) return k;
    if (!rotulos.get(k)) rotulos.set(k, new Map());
    const m = rotulos.get(k);
    m.set(valor, (m.get(valor) || 0) + 1);
    return k;
  };

  const registrarRotulo = (valor) => {
    const k = chaveTexto(valor);
    if (!k) return k;
    const atual = rotulos.get(k);
    if (!atual) rotulos.set(k, new Map());
    const m = rotulos.get(k);
    m.set(valor, (m.get(valor) || 0) + 1);
    return k;
  };

  for (const arq of arquivos) {
    let dados;
    try {
      dados = await ghGetJson(arq, { items: [] });
    } catch (e) {
      console.warn(`[comportamento] ${arq} indisponivel: ${e.message}`);
      continue;
    }
    for (const p of (dados.data.items || [])) brutos.push(p);
  }

  // ── Deduplicacao de observacoes repetidas ────────────────────────────────
  // O radar roda varias vezes por dia e re-registra a mesma oferta a cada
  // execucao (ate 4x no mesmo dia). Sao observacoes genuinas, mas para a
  // estatistica cada oferta deve pesar uma vez: senao uma oferta que sobrevive
  // o dia inteiro conta varias vezes e a distribuicao pende para ofertas
  // duradouras. Mantem-se a PRIMEIRA ocorrencia do dia, que e a que responde
  // "quando essa disponibilidade apareceu".
  // Os registros originais seguem intactos no arquivo — isto e so leitura.
  brutos.sort((a, b) => String(a.enviadoEm).localeCompare(String(b.enviadoEm)));
  const vistos = new Set();
  const unicos = [];
  for (const p of brutos) {
    const k = [
      chaveTexto(p.origem), chaveTexto(p.destino), chaveTexto(p.programa),
      chaveCia(p.cia), chaveTexto(p.cabine), p.pontos, String(p.enviadoEm).slice(0, 10),
    ].join('|');
    if (vistos.has(k)) continue;
    vistos.add(k);
    unicos.push(p);
  }
  const repetidos = brutos.length - unicos.length;

  for (const p of unicos) {
    const r = normalizarDatas(p.datas_ida, p.enviadoEm);
    if (r.status !== 'ok') continue;
    const ref = new Date(String(p.enviadoEm).slice(0, 10));
    if (!Number.isFinite(ref.getTime())) continue;
    const registro = {
      origem: chaveTexto(p.origem),
      destino: chaveTexto(p.destino),
      programa: registrarRotulo(p.programa),
      cia: registrarRotuloCia(p.cia),
      cabine: registrarRotulo(p.cabine),
      escopo: escopoRota(p.origem, p.destino),
      snap: String(p.enviadoEm).slice(0, 10),
      precisao: r.precisao,
    };
    for (const d of r.datas) {
      const ant = Math.round((new Date(d) - ref) / 86400000);
      if (ant >= 0 && ant <= 800) pontos.push({ ...registro, ant });
    }
  }

  comportamentoCache = { pontos, ts: Date.now() };
  ROTULOS = rotulos;
  console.log(`[comportamento] base carregada: ${pontos.length} pontos | ${unicos.length} registros unicos (${repetidos} observacoes repetidas descartadas) de ${arquivos.length} arquivo(s)`);
  return pontos;
}

function percentil(ordenado, q) {
  if (!ordenado.length) return null;
  const i = Math.min(ordenado.length - 1, Math.max(0, Math.floor(ordenado.length * q)));
  return ordenado[i];
}

function estatisticas(valores) {
  const v = [...valores].sort((a, b) => a - b);
  const n = v.length;
  return {
    pontos: n,
    min: v[0],
    p10: percentil(v, 0.10),
    p25: percentil(v, 0.25),
    mediana: percentil(v, 0.50),
    p75: percentil(v, 0.75),
    p90: percentil(v, 0.90),
    max: v[n - 1],
    media: Math.round(v.reduce((a, b) => a + b, 0) / n),
  };
}

// ── Distribuicao compacta (regua de chance) ───────────────────────────────────
// Percentis dizem onde fica o miolo da amostra, mas nao mostram o FORMATO da
// curva. Para responder "estou a 180 dias do voo, esse e um bom momento?" e
// preciso saber a densidade naquele ponto especifico — nao basta saber que a
// mediana e 150. Bins de 15 dias ate 405 = 27 numeros por combinacao, payload
// desprezivel perto do ganho de leitura no mapa.
const DENS_BIN = 15;
const DENS_TETO = 405;

function densidade(valores) {
  const n = Math.ceil(DENS_TETO / DENS_BIN);
  const dens = new Array(n).fill(0);
  for (const v of valores) {
    if (!Number.isFinite(v) || v < 0) continue;
    dens[Math.min(n - 1, Math.floor(v / DENS_BIN))]++;
  }
  return { bin: DENS_BIN, dens };
}

// ── Dispersao da coleta ──────────────────────────────────────────────────────
// A antecedencia e (data do voo - data da pesquisa). Se todas as pesquisas de
// um recorte cairam no mesmo periodo, a data da pesquisa fica praticamente
// fixa e a distribuicao de antecedencia vira apenas o calendario de datas de
// ida deslocado — ou seja, sazonalidade do destino disfarcada de comportamento
// de abertura. SP-Amsterda/Smiles e o caso limite: 58 pesquisas, todas em
// jul-ago/2026, produzindo um "vale" em 120-180 dias que na verdade e o mes de
// janeiro ter pouca disponibilidade. Sem esta medida a UI nao tem como avisar.
function dispersaoColeta(snaps) {
  const meses = new Set(), dias = new Set();
  let min = null, max = null;
  for (const s of snaps) {
    if (!s) continue;
    dias.add(s);
    meses.add(s.slice(0, 7));
    if (min === null || s < min) min = s;
    if (max === null || s > max) max = s;
  }
  if (!meses.size) return { coleta: null };
  // Vao em meses inteiros entre a primeira e a ultima pesquisa. Contar meses
  // distintos nao serve: 2 pesquisas em jan e 1 em dez dariam "2 meses" para
  // uma janela de quase um ano.
  const [ay, am] = min.slice(0, 7).split('-').map(Number);
  const [by, bm] = max.slice(0, 7).split('-').map(Number);
  const vao = (by - ay) * 12 + (bm - am) + 1;
  return { coleta: { de: min, ate: max, meses: meses.size, vaoMeses: vao, dias: dias.size } };
}

function classificar(valores, alvo) {
  if (!Number.isFinite(alvo)) return null;
  const abaixo = valores.filter(v => v < alvo).length;
  const pct = Math.round(100 * abaixo / valores.length);
  let leitura;
  if (pct <= 10)      leitura = 'muito abaixo do usual — janela curta e atipica';
  else if (pct <= 25) leitura = 'abaixo do usual';
  else if (pct <= 75) leitura = 'dentro do padrao';
  else if (pct <= 90) leitura = 'acima do usual';
  else                leitura = 'muito acima do usual — liberacao antecipada atipica';
  return { antecedencia: alvo, percentil: pct, leitura };
}

// Niveis de agregacao, do mais especifico ao mais amplo.
// Um nivel so e avaliado se TODOS os campos que ele usa foram informados.
const NIVEIS_COMPORTAMENTO = [
  { nome: 'rota_completa',             campos: ['origem', 'destino', 'programa', 'cia', 'cabine'] },
  { nome: 'rota_programa_cabine',      campos: ['origem', 'destino', 'programa', 'cabine'] },
  { nome: 'rota_programa',             campos: ['origem', 'destino', 'programa'] },
  { nome: 'rota',                      campos: ['origem', 'destino'] },
  // Combinacoes cia + programa + cabine dentro do escopo (nacional/internacional):
  // "todo voo Azul emitido em Azul Fidelidade, internacional, executiva"
  { nome: 'cia_programa_cabine_escopo', campos: ['cia', 'programa', 'cabine', 'escopo'] },
  { nome: 'cia_programa_escopo',        campos: ['cia', 'programa', 'escopo'] },
  { nome: 'programa_cabine_escopo',     campos: ['programa', 'cabine', 'escopo'] },
  { nome: 'cia_cabine_escopo',          campos: ['cia', 'cabine', 'escopo'] },
  { nome: 'programa_escopo',            campos: ['programa', 'escopo'] },
  { nome: 'programa_cabine',            campos: ['programa', 'cabine'] },
  { nome: 'programa',                   campos: ['programa'] },
  { nome: 'escopo_cabine',              campos: ['escopo', 'cabine'] },
  { nome: 'geral',                      campos: [] },
];

app.get('/passagens/comportamento', async (req, res) => {
  try {
    const f = {
      origem: chaveTexto(req.query.origem),
      destino: chaveTexto(req.query.destino),
      programa: chaveTexto(req.query.programa),
      cia: chaveCia(req.query.cia),
      cabine: chaveTexto(req.query.cabine),
      escopo: chaveTexto(req.query.escopo),
    };

    // ?par=Origem|Destino — casa os DOIS sentidos, como ja fazia /panorama.
    // O mapa trata a rota como par nao ordenado, entao filtrar uma direcao so
    // descartava metade da amostra e podia zerar os recortes especificos:
    // Sao Paulo->Joanesburgo tinha 23 registros em LATAM Pass economica,
    // Joanesburgo->Sao Paulo tinha zero, e o modal abria no sentido sem dados.
    const par = String(req.query.par || '').split('|').map(chaveTexto).filter(Boolean);
    const bidir = par.length === 2;
    if (bidir) { f.origem = par[0]; f.destino = par[1]; }

    // Escopo deduzido da rota quando nao informado explicitamente
    if (!f.escopo && f.origem && f.destino) {
      f.escopo = escopoRota(bidir ? par[0] : req.query.origem, bidir ? par[1] : req.query.destino);
    }
    if (f.escopo && f.escopo !== 'nacional' && f.escopo !== 'internacional') {
      return res.status(400).json({ ok: false, erro: "escopo deve ser 'nacional' ou 'internacional'" });
    }

    const desde = (req.query.desde || '').trim();
    const soDia = (req.query.precisao || 'dia') === 'dia';
    const alvo = req.query.antecedencia != null && req.query.antecedencia !== ''
      ? Number(req.query.antecedencia) : null;
    // Limiares configuraveis, como ja acontecia no /panorama. Sem isso o modal
    // do mapa perdia os recortes exatos da rota por poucos pontos (SP-Santiago
    // Turkish/Executiva: 51 pontos contra o minimo 60) e ficava sem histograma.
    const minReg = Number(req.query.minRegistros) || MIN_REGISTROS;
    const minPts = Number(req.query.minPontos) || MIN_PONTOS;

    let base = await carregarPontosComportamento();
    if (soDia) base = base.filter(p => p.precisao === 'dia');
    if (desde) base = base.filter(p => p.snap >= desde);

    // Com ?par, a volta e reescrita no sentido canonico para que os niveis que
    // agregam por origem/destino a enxerguem. O sentido original fica em _volta
    // para nao fundir ida e volta do mesmo snapshot num registro so.
    if (bidir) {
      const [a, b] = par;
      base = base
        .filter(p => (p.origem === a && p.destino === b) || (p.origem === b && p.destino === a))
        .map(p => (p.origem === a ? p : { ...p, origem: a, destino: b, _volta: true }));
    }

    const faixas = [[0,30],[31,60],[61,90],[91,120],[121,180],[181,240],[241,300],[301,400]];
    const niveis = [];
    const descartados = [];

    for (const nivel of NIVEIS_COMPORTAMENTO) {
      if (nivel.campos.some(c => !f[c])) continue;

      const sel = base.filter(p => nivel.campos.every(c => p[c] === f[c]));
      const registros = new Set(
        sel.map(p => `${p.origem}|${p.destino}|${p.programa}|${p.cabine}|${p.snap}${p._volta ? '|v' : ''}`)
      ).size;

      if (registros < minReg || sel.length < minPts) {
        descartados.push({ nivel: nivel.nome, registros, pontos: sel.length, motivo: 'amostra_insuficiente' });
        continue;
      }

      const valores = sel.map(p => p.ant);
      niveis.push({
        nivel: nivel.nome,
        agregadoPor: nivel.campos,
        registros,
        pontos: sel.length,
        // Passou pelos limiares pedidos, mas nao pelos padroes: a UI mostra o
        // recorte com aviso em vez de omitir.
        fraca: registros < MIN_REGISTROS || sel.length < MIN_PONTOS,
        ...estatisticas(valores),
        ...densidade(valores),
        ...dispersaoColeta(sel.map(p => p.snap)),
        histograma: faixas.map(([a, b]) => {
          const n = valores.filter(v => v >= a && v <= b).length;
          return { de: a, ate: b, n, pct: Number((100 * n / valores.length).toFixed(1)) };
        }),
        classificacao: classificar(valores, alvo),
      });
    }

    if (!niveis.length) {
      return res.json({
        ok: false, motivo: 'amostra_insuficiente',
        minimos: { registros: minReg, pontos: minPts },
        filtro: f, descartados,
      });
    }

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      filtro: f,
      precisao: soDia ? 'dia' : 'todas',
      // principal = nivel mais especifico com amostra; os demais servem de contexto
      principal: niveis[0].nivel,
      niveis,
      descartados,
    });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Panorama de comportamento ─────────────────────────────────────────────────
// Tabela agregada de todas as combinacoes cia + programa + cabine + escopo com
// amostra suficiente. Payload pequeno (~40 linhas), pensado para o mapa de
// emissoes carregar de uma vez em vez de fazer N chamadas a /comportamento.
//
// GET /passagens/panorama
//   ?escopo=nacional|internacional   filtra o recorte
//   ?destino= &origem=               restringe a uma cidade (usado no modal do mapa)
//   ?precisao=dia (default) &desde=YYYY-MM-DD
//   ?minRegistros= &minPontos=       limiares de amostra (default 5 / 60)

app.get('/passagens/panorama', async (req, res) => {
  try {
    const soDia = (req.query.precisao || 'dia') === 'dia';
    const desde = (req.query.desde || '').trim();
    const fEscopo = chaveTexto(req.query.escopo);
    const fDestino = chaveTexto(req.query.destino);
    const fOrigem = chaveTexto(req.query.origem);
    // ?par=Origem|Destino — casa as DUAS direcoes. O mapa trata a rota como par
    // nao ordenado (combina orig->dest e dest->orig), entao filtrar so um sentido
    // cortaria metade da amostra.
    const par = String(req.query.par || '').split('|').map(chaveTexto).filter(Boolean);
    const minReg = Number(req.query.minRegistros) || MIN_REGISTROS;
    const minPts = Number(req.query.minPontos) || MIN_PONTOS;

    let base = await carregarPontosComportamento();
    if (soDia) base = base.filter(p => p.precisao === 'dia');
    if (desde) base = base.filter(p => p.snap >= desde);
    if (fEscopo) base = base.filter(p => p.escopo === fEscopo);
    if (fDestino) base = base.filter(p => p.destino === fDestino);
    if (fOrigem) base = base.filter(p => p.origem === fOrigem);
    if (par.length === 2) {
      const [a, b] = par;
      base = base.filter(p => (p.origem === a && p.destino === b) || (p.origem === b && p.destino === a));
    }

    const grupos = new Map();
    for (const p of base) {
      const k = `${p.cia}|${p.programa}|${p.cabine}|${p.escopo}`;
      let g = grupos.get(k);
      if (!g) {
        g = { cia: p.cia, programa: p.programa, cabine: p.cabine, escopo: p.escopo, vals: [], regs: new Set(), snaps: new Set() };
        grupos.set(k, g);
      }
      g.vals.push(p.ant);
      g.regs.add(`${p.origem}|${p.destino}|${p.snap}`);
      g.snaps.add(p.snap);
    }

    const combos = [];
    for (const g of grupos.values()) {
      if (g.regs.size < minReg || g.vals.length < minPts) continue;
      // Registros antigos do backfill sem programa/cia nao dizem nada sobre
      // comportamento de programa — ficam de fora do panorama.
      if (!g.programa || !g.cia) continue;
      combos.push({
        cia: rotuloDe(g.cia),
        programa: rotuloDe(g.programa),
        cabine: rotuloDe(g.cabine),
        escopo: g.escopo,
        registros: g.regs.size,
        ...estatisticas(g.vals),
        ...densidade(g.vals),
        ...dispersaoColeta(g.snaps),
      });
    }

    // Ordena por escopo, depois programa, depois cabine — a lista e lida como tabela
    combos.sort((a, b) =>
      a.escopo.localeCompare(b.escopo) ||
      a.programa.localeCompare(b.programa) ||
      a.cabine.localeCompare(b.cabine) ||
      a.cia.localeCompare(b.cia));

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      precisao: soDia ? 'dia' : 'todas',
      filtro: { escopo: fEscopo || null, destino: fDestino || null, origem: fOrigem || null, par: par.length === 2 ? par : null },
      minimos: { registros: minReg, pontos: minPts },
      total: combos.length,
      combos,
    });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Excluir passagem ──────────────────────────────────────────────────────────
app.post('/passagens/excluir', async (req, res) => {
  const { id } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: id' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado no servidor' });

  try {
    const atual = await ghGetJson(PASSAGENS_PATH, { items: [] });
    const items = (atual.data.items || []).filter(p => p.id !== id);

    await ghPutJson(
      PASSAGENS_PATH,
      { atualizadoEm: new Date().toISOString(), items },
      atual.sha,
      `chore: remove passagem ${id}`
    );

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
//  DESEJOS DE COMPRA (assistente de compras no WhatsApp)
//  desejos.json vive no repo PRIVADO de dados (contém telefone).
//  Escrita é item-a-item (upsert por id) e não substituição do array inteiro,
//  porque o assistente grava em paralelo com edições feitas no painel.
// ══════════════════════════════════════════════════════════════════════════════
const DESEJOS_PATH = 'desejos.json';
const DESEJO_STATUS = new Set(['aberto', 'pausado', 'atendido', 'cancelado']);

function normalizarTelefone(t) {
  return String(t || '').replace(/\D+/g, '');
}

function normalizarDesejo(d, anterior) {
  const agora = new Date().toISOString();
  const base = anterior || {};
  const tel = normalizarTelefone(d.telefone != null ? d.telefone : base.telefone);
  return {
    id: base.id || d.id || 'DSJ-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    telefone: tel,
    nome: (d.nome != null ? d.nome : base.nome || '').trim(),
    produto: (d.produto != null ? d.produto : base.produto || '').trim(),
    termos: Array.isArray(d.termos) ? d.termos.map(s => String(s).toLowerCase().trim()).filter(Boolean)
          : (Array.isArray(base.termos) ? base.termos : []),
    categoria: (d.categoria != null ? d.categoria : base.categoria || '').trim(),
    lojas: Array.isArray(d.lojas) ? d.lojas.filter(Boolean) : (Array.isArray(base.lojas) ? base.lojas : []),
    precoAlvo: d.precoAlvo != null ? Number(d.precoAlvo) || null : (base.precoAlvo ?? null),
    precoMax:  d.precoMax  != null ? Number(d.precoMax)  || null : (base.precoMax  ?? null),
    prazo: (d.prazo != null ? d.prazo : base.prazo || '') || '',
    obs: (d.obs != null ? d.obs : base.obs || '').trim(),
    status: DESEJO_STATUS.has(d.status) ? d.status : (base.status || 'aberto'),
    origem: base.origem || d.origem || 'painel',
    avisos: Array.isArray(base.avisos) ? base.avisos : [],
    criadoEm: base.criadoEm || agora,
    atualizadoEm: agora
  };
}

// GET /compras/desejos?telefone=...&status=aberto
app.get('/compras/desejos', async (req, res) => {
  try {
    const { data } = await ghGetJsonDev(DESEJOS_PATH, [], res.locals.isDevMode);
    let itens = Array.isArray(data) ? data : [];
    const tel = normalizarTelefone(req.query.telefone);
    if (tel) itens = itens.filter(d => normalizarTelefone(d.telefone) === tel);
    const st = (req.query.status || '').trim();
    if (st) itens = itens.filter(d => (d.status || 'aberto') === st);
    itens.sort((a, b) => String(b.atualizadoEm || '').localeCompare(String(a.atualizadoEm || '')));
    res.json({ ok: true, total: itens.length, data: itens });
  } catch (e) {
    console.error('[compras/desejos GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /compras/desejos — cria (sem id) ou atualiza (com id) UM desejo
app.post('/compras/desejos', async (req, res) => {
  const body = req.body || {};
  if (!body.id && !normalizarTelefone(body.telefone)) {
    return res.status(400).json({ ok: false, erro: 'telefone obrigatório' });
  }
  if (!body.id && !String(body.produto || '').trim()) {
    return res.status(400).json({ ok: false, erro: 'produto obrigatório' });
  }
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const { data, sha } = await ghGetJsonDev(DESEJOS_PATH, [], res.locals.isDevMode);
      const lista = Array.isArray(data) ? data : [];
      const i = body.id ? lista.findIndex(d => d.id === body.id) : -1;
      if (body.id && i === -1) return res.status(404).json({ ok: false, erro: 'desejo não encontrado' });
      const item = normalizarDesejo(body, i >= 0 ? lista[i] : null);
      if (i >= 0) lista[i] = item; else lista.unshift(item);
      await ghPutJsonDev(DESEJOS_PATH, lista, sha,
        (i >= 0 ? 'chore: atualiza desejo ' : 'chore: novo desejo ') + item.id + ' [skip ci]',
        res.locals.isDevMode);
      return res.json({ ok: true, data: item });
    } catch (e) {
      if (/409|422|sha|conflict|expected|does not match/i.test(e.message) && tentativa < 2) continue;
      console.error('[compras/desejos POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// POST /compras/desejos/aviso — registra que a pessoa já foi avisada desta oferta
// (ledger anti-duplicata, mesmo papel do msgs-enviadas.json no concierge)
app.post('/compras/desejos/aviso', async (req, res) => {
  const { id, ofertaId, canal } = req.body || {};
  if (!id || !ofertaId) return res.status(400).json({ ok: false, erro: 'id e ofertaId obrigatórios' });
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const { data, sha } = await ghGetJsonDev(DESEJOS_PATH, [], res.locals.isDevMode);
      const lista = Array.isArray(data) ? data : [];
      const i = lista.findIndex(d => d.id === id);
      if (i === -1) return res.status(404).json({ ok: false, erro: 'desejo não encontrado' });
      lista[i].avisos = Array.isArray(lista[i].avisos) ? lista[i].avisos : [];
      if (lista[i].avisos.some(a => a.ofertaId === ofertaId)) {
        return res.json({ ok: true, jaAvisado: true });
      }
      lista[i].avisos.push({ ofertaId, canal: canal || 'whatsapp', em: new Date().toISOString() });
      lista[i].atualizadoEm = new Date().toISOString();
      await ghPutJsonDev(DESEJOS_PATH, lista, sha, 'chore: aviso ' + id + ' [skip ci]', res.locals.isDevMode);
      return res.json({ ok: true, jaAvisado: false });
    } catch (e) {
      if (/409|422|sha|conflict|expected|does not match/i.test(e.message) && tentativa < 2) continue;
      console.error('[compras/desejos/aviso]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ── OTP: store em memória (email → { codigo, expira, nome, produtos }) ────────
const otpStore = new Map();
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const OTP_TTL = 10 * 60 * 1000; // 10 minutos

function gerarCodigo() {
  return String(crypto.randomInt(100000, 1000000));
}

// ── Membros: enviar código OTP por e-mail ────────────────────────────────────
app.post('/membros/enviar-codigo', async (req, res) => {
  const email = ((req.body || {}).email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (ehContaRevisao(email)) {
    // Conta de revisão das lojas: código fixo, sem e-mail (ver revisaoLoja).
    otpStore.set(email, { codigo: revisaoLoja().codigo, expira: Date.now() + OTP_TTL, enviadoEm: Date.now(), tentativas: 0, nome: 'Revisão App', produtos: [] });
    console.log('[revisao-loja] pedido de código da conta de revisão');
    return res.json({ ok: true });
  }
  try {
    const devMode = res.locals.isDevMode;
    const dados = await ghGetJsonDev(MEMBROS_PATH, { membros: [] }, devMode);
    const membro = (dados.data.membros || []).find(m => m.email === email);
    if (!membro) return res.json({ ok: false, motivo: 'nao_encontrado' });
    if (membro.status !== 'ativo') return res.json({ ok: false, motivo: 'inativo' });

    const anterior = otpStore.get(email);
    if (anterior && anterior.enviadoEm && Date.now() - anterior.enviadoEm < 45 * 1000) {
      return res.json({ ok: false, motivo: 'aguarde' });
    }
    const codigo = gerarCodigo();
    otpStore.set(email, { codigo, expira: Date.now() + OTP_TTL, enviadoEm: Date.now(), tentativas: 0, nome: membro.nome, produtos: membro.produtos });

    if (!RESEND_API_KEY) {
      // Modo dev sem Resend: loga o código no servidor
      console.log(`[OTP-DEV] ${email} → ${codigo}`);
      return res.json({ ok: true, dev: true });
    }

    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Clube do Viajante <noreply@clubedoviajante.com.br>',
        to: [email],
        subject: `Seu código de acesso: ${codigo}`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
            <h2 style="color:#FF6B5B;margin-bottom:8px">Clube do Viajante</h2>
            <p style="color:#aaa;margin-bottom:24px">Use o código abaixo para acessar seu painel. Ele expira em <strong>10 minutos</strong>.</p>
            <div style="background:#1a1d2e;border-radius:10px;padding:24px;text-align:center;letter-spacing:12px;font-size:32px;font-weight:900;color:#FF6B5B;margin-bottom:24px">${codigo}</div>
            <p style="color:#666;font-size:12px">Se você não solicitou este código, ignore este e-mail.</p>
          </div>`
      })
    });
    if (!emailRes.ok) {
      const errBody = await emailRes.text();
      console.error('[OTP-RESEND]', errBody);
      return res.status(500).json({ ok: false, erro: 'Falha ao enviar e-mail' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Membros: verificar código OTP ────────────────────────────────────────────
app.post('/membros/verificar-codigo', (req, res) => {
  const { email, codigo } = req.body || {};
  const emailNorm = (email || '').toLowerCase().trim();
  const codigoNorm = (codigo || '').trim();
  if (!emailNorm || !codigoNorm) return res.status(400).json({ ok: false, erro: 'E-mail e código obrigatórios' });

  const entrada = otpStore.get(emailNorm);
  if (!entrada) return res.json({ ok: false, motivo: 'nao_encontrado' });
  if (Date.now() > entrada.expira) {
    otpStore.delete(emailNorm);
    return res.json({ ok: false, motivo: 'expirado' });
  }
  if (entrada.codigo !== codigoNorm) {
    entrada.tentativas = (entrada.tentativas || 0) + 1;
    if (entrada.tentativas >= 5) {
      otpStore.delete(emailNorm);
      return res.json({ ok: false, motivo: 'tentativas' });
    }
    return res.json({ ok: false, motivo: 'invalido' });
  }

  otpStore.delete(emailNorm);
  const token = assinarSessaoMembro(emailNorm);
  if (!token) return res.status(500).json({ ok: false, erro: 'Segredo de sessão não configurado no servidor' });
  res.json({ ok: true, acesso: true, nome: hublaAss.nomeProprio(entrada.nome), email: emailNorm, produtos: entrada.produtos, token });
});

// ── Celulares do membro (Face ID/digital, push) e alertas pessoais ───────────
// Rotas /membros/dispositivo/*, /membros/alertas/*, /push/* — ver membro-app.js.
const membroApp = require('./membro-app.js')(app, {
  ghGetJson, ghPutJson, membroAtivo, assinarSessaoMembro, opAutorizado, fetch, MEMBROS_PATH, lerConteudo,
  chaveTexto, normalizarCidade, normalizarDatas,
  normalizarChaveHist, origensDaOferta: (item) => transfHist.origensDaOferta(item),
});

// ── ADMIN OTP: acesso restrito (TSP + Concierge) ─────────────────────────────
// Allowlist fixa — independente de membros.json. Para liberar novos acessos,
// basta adicionar o e-mail (minúsculo) no array abaixo.
// ADMIN_EMAILS      → acesso a TODOS os painéis (TSP + Concierge)
// ADMIN_EMAILS_APP  → acesso restrito a um painel específico
const ADMIN_EMAILS = ['davileles@gmail.com'];

// ── Operadores do TSP hospedado (fase 2.5) ───────────────────────────────────
// O registro de operadores mora em <repo de dados>/tsp/tenants.json (mantido
// pelo baileys-server). O login do painel TSP aceita os e-mails de la, com
// cache curto para nao bater no GitHub a cada OTP.
let _tenantsCache = { emails: [], porEmail: {}, ts: 0 };
async function emailsDosTenantsTsp() {
  if (Date.now() - _tenantsCache.ts < 5 * 60 * 1000) return _tenantsCache.emails;
  try {
    const r = await fetch(`https://api.github.com/repos/${GITHUB_REPO_TSP}/contents/tsp/tenants.json`, {
      headers: { 'Authorization': 'Bearer ' + process.env.GITHUB_TOKEN, 'Accept': 'application/vnd.github.raw' },
    });
    if (r.ok) {
      const reg = await r.json();
      const emails = [];
      for (const t of (reg.tenants || [])) {
        if (t.ativo === false) continue;
        for (const e of (t.emails || [])) emails.push(String(e).toLowerCase().trim());
      }
      const porEmail = {};
      for (const t of (reg.tenants || [])) {
        if (t.ativo === false) continue;
        for (const e of (t.emails || [])) porEmail[String(e).toLowerCase().trim()] = String(t.id || '').toLowerCase();
      }
      _tenantsCache = { emails: [...new Set(emails)], porEmail, ts: Date.now() };
    }
  } catch (e) { console.log('[ADMIN] Falha ao ler tenants.json:', e.message); }
  return _tenantsCache.emails;
}

// Token de sessao do operador: HMAC com segredo compartilhado com o
// baileys-server (env TSP_TENANT_SECRET nos DOIS servicos). 7 dias.
// Verificacao do token (mesmo formato que o baileys-server valida).
function verificarTokenTenant(bruto) {
  const secret = process.env.TSP_TENANT_SECRET || '';
  const tk = String(bruto || '').trim();
  if (!secret || !tk) return null;
  const ponto = tk.lastIndexOf('.');
  if (ponto < 1) return null;
  const payload = tk.slice(0, ponto), assinatura = tk.slice(ponto + 1);
  const esperada = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(assinatura, 'hex'), Buffer.from(esperada, 'hex'))) return null;
  } catch { return null; }
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (!d.email || !d.exp || Date.now() > d.exp) return null;
    return { email: String(d.email).toLowerCase(), exp: d.exp };
  } catch { return null; }
}

// Operador da requisicao no distribuidor: sem token = operacao padrao ('tsp');
// token invalido = null (o endpoint devolve 401, nunca cai na padrao).
async function tenantDaReqGg(req) {
  const bruto = req.headers['x-tsp-token'] || '';
  if (!bruto) return 'tsp';
  const tk = verificarTokenTenant(bruto);
  if (!tk) return null;
  await emailsDosTenantsTsp();   // garante cache do mapa
  return _tenantsCache.porEmail[tk.email] || null;
}

function assinarTokenTenant(email) {
  const secret = process.env.TSP_TENANT_SECRET || '';
  if (!secret) return null;
  const payload = Buffer.from(JSON.stringify({
    email: String(email).toLowerCase(), exp: Date.now() + 7 * 24 * 3600 * 1000,
  })).toString('base64url');
  const assinatura = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return payload + '.' + assinatura;
}
const ADMIN_EMAILS_APP = {
  tsp:       [],
  concierge: ['felipetruta1@gmail.com', 'henriquefrattezi@gmail.com', 'henriquefrattezi@hotmail.com']
};
function adminAutorizado(email, appKey) {
  if (ADMIN_EMAILS.includes(email)) return true;
  if (appKey && ADMIN_EMAILS_APP[appKey]) return ADMIN_EMAILS_APP[appKey].includes(email);
  return Object.values(ADMIN_EMAILS_APP).some(l => l.includes(email));
}
// 'email|app' → { codigo, expira, enviadoEm, tentativas }. Depois de 5 erros o
// codigo vira null (precisa pedir outro), mas a entrada fica: os 45 s entre
// pedidos continuam valendo.
const adminOtpStore = new Map();
const adminPedidosPorIp = criarLimitador({ janelaMs: 60 * 60 * 1000, max: 10 });
const adminVerificacoesPorIp = criarLimitador({ janelaMs: 60 * 60 * 1000, max: 30 });
const ADMIN_MUITAS = { ok: false, motivo: 'aguarde', erro: 'Muitas tentativas. Tente novamente em uma hora.' };
// Sem app valido o login vale como o do concierge (mesmo padrao do e-mail).
const adminOtpChave = (email, appKey) => email + '|' + (appKey || 'concierge');

const ADMIN_APPS = {
  tsp:       { nome: 'Tica Promos',       cor: '#FA5150', from: 'Tica Promos <noreply@clubedoviajante.com.br>' },
  concierge: { nome: 'Travel Concierge',  cor: '#126eff', from: 'Travel Concierge <noreply@clubedoviajante.com.br>' }
};

app.post('/admin/enviar-codigo', async (req, res) => {
  const body  = req.body || {};
  const email = (body.email || '').toLowerCase().trim();
  const app_  = ADMIN_APPS[body.app] || ADMIN_APPS.concierge;
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (!adminPedidosPorIp.permitir(ipDoPedido(req))) return res.status(429).json(ADMIN_MUITAS);
  const appKey_ = ADMIN_APPS[body.app] ? body.app : null;
  const podeEntrar = adminAutorizado(email, appKey_)
    || (appKey_ === 'tsp' && (await emailsDosTenantsTsp()).includes(email));
  if (!podeEntrar) return res.json({ ok: false, motivo: 'nao_autorizado' });

  const chaveOtp = adminOtpChave(email, appKey_);
  const anterior = adminOtpStore.get(chaveOtp);
  if (anterior && Date.now() - anterior.enviadoEm < 45 * 1000) return res.json({ ok: false, motivo: 'aguarde' });
  const codigo = gerarCodigo();
  adminOtpStore.set(chaveOtp, { codigo, expira: Date.now() + OTP_TTL, enviadoEm: Date.now(), tentativas: 0 });

  if (!RESEND_API_KEY) {
    console.log(`[ADMIN-OTP-DEV] ${email} → ${codigo}`);
    return res.json({ ok: true, dev: true });
  }
  try {
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: app_.from,
        to: [email],
        subject: `Seu código de acesso: ${codigo}`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
            <h2 style="color:${app_.cor};margin-bottom:8px">${app_.nome}</h2>
            <p style="color:#aaa;margin-bottom:24px">Use o código abaixo para acessar o painel. Ele expira em <strong>10 minutos</strong>.</p>
            <div style="background:#1a1d2e;border-radius:10px;padding:24px;text-align:center;letter-spacing:12px;font-size:32px;font-weight:900;color:${app_.cor};margin-bottom:24px">${codigo}</div>
            <p style="color:#666;font-size:12px">Se você não solicitou este código, ignore este e-mail.</p>
          </div>`
      })
    });
    if (!emailRes.ok) {
      console.error('[ADMIN-OTP-RESEND]', await emailRes.text());
      return res.status(500).json({ ok: false, erro: 'Falha ao enviar e-mail' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

app.post('/admin/verificar-codigo', async (req, res) => {
  const body   = req.body || {};
  const email  = (body.email || '').toLowerCase().trim();
  const codigo = (body.codigo || '').trim();
  if (!email || !codigo) return res.status(400).json({ ok: false, erro: 'E-mail e código obrigatórios' });
  if (!adminVerificacoesPorIp.permitir(ipDoPedido(req))) return res.status(429).json(ADMIN_MUITAS);
  const appKey = ADMIN_APPS[body.app] ? body.app : null;
  const autorizado = adminAutorizado(email, appKey);
  // Painel TSP: operadores do registro tambem entram (fase 2.5).
  const operadorTsp = !autorizado && appKey === 'tsp'
    ? (await emailsDosTenantsTsp()).includes(email) : false;
  if (!autorizado && !operadorTsp) return res.json({ ok: false, motivo: 'nao_autorizado' });

  const chaveOtp = adminOtpChave(email, appKey);
  const entrada = adminOtpStore.get(chaveOtp);
  if (!entrada || !entrada.codigo) return res.json({ ok: false, motivo: 'nao_encontrado' });
  if (Date.now() > entrada.expira) { adminOtpStore.delete(chaveOtp); return res.json({ ok: false, motivo: 'expirado' }); }
  if (entrada.codigo !== codigo) {
    entrada.tentativas++;
    if (entrada.tentativas >= 5) { entrada.codigo = null; return res.json({ ok: false, motivo: 'tentativas' }); }
    return res.json({ ok: false, motivo: 'invalido' });
  }

  adminOtpStore.delete(chaveOtp);
  // Token de operador so no painel TSP — identifica o tenant no baileys-server.
  const tenantToken = appKey === 'tsp' ? assinarTokenTenant(email) : null;
  // Trava: um OPERADOR sem token cairia na operacao padrao dentro do
  // baileys-server (sem token = raiz). Se o segredo nao esta configurado,
  // melhor recusar o login dele do que deixa-lo operar dados alheios.
  if (operadorTsp && !tenantToken) {
    return res.status(500).json({ ok: false, erro: 'TSP_TENANT_SECRET nao configurado no proxy — login de operador bloqueado por seguranca.' });
  }
  // Token de sessao do concierge: exigido por todas as rotas /concierge/*.
  const conciergeToken = (appKey === 'concierge' || !appKey) && adminAutorizado(email, 'concierge')
    ? assinarSessaoConcierge(email) : null;
  res.json({ ok: true, acesso: true, email,
    ...(tenantToken ? { tenantToken } : {}),
    ...(conciergeToken ? { conciergeToken } : {}) });
});

// ── Membros: verificar acesso por e-mail ─────────────────────────────────────
app.get('/membros/verificar', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const dados = await ghGetJsonDev(MEMBROS_PATH, { membros: [] }, devMode);
    const membro = (dados.data.membros || []).find(m => m.email === email);
    if (!membro) return res.json({ ok: false, acesso: false, motivo: 'nao_encontrado' });
    if (membro.status !== 'ativo') return res.json({ ok: false, acesso: false, motivo: 'inativo' });
    res.json({ ok: true, acesso: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Preferência de tema por membro ───────────────────────────────────────────
app.get('/membros/tema', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const dados = await ghGetJsonDev(MEMBROS_PATH, { membros: [] }, devMode);
    const membro = (dados.data.membros || []).find(m => m.email === email);
    if (!membro) return res.status(404).json({ ok: false, erro: 'Membro não encontrado' });
    res.json({ ok: true, tema: membro.tema || 'dark' });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

app.post('/membros/tema', async (req, res) => {
  const { email, tema } = req.body || {};
  if (!email || !tema) return res.status(400).json({ ok: false, erro: 'E-mail e tema obrigatórios' });
  if (!['dark', 'light'].includes(tema)) return res.status(400).json({ ok: false, erro: 'Tema inválido' });
  try {
    const devMode = res.locals.isDevMode;
    const dados = await ghGetJsonDev(MEMBROS_PATH, { membros: [] }, devMode);
    const membros = dados.data.membros || [];
    const idx = membros.findIndex(m => m.email === email.toLowerCase().trim());
    if (idx === -1) return res.status(404).json({ ok: false, erro: 'Membro não encontrado' });
    membros[idx].tema = tema;
    const shaDados = await ghGetJsonDev(MEMBROS_PATH, { membros: [] }, devMode);
    await ghPutJsonDev(MEMBROS_PATH, { ...shaDados.data, membros }, shaDados.sha, `chore: tema ${tema} para ${email}`, devMode);
    res.json({ ok: true, tema });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Log dos webhooks Hubla (últimos 200 payloads, repo privado) ───────────────
// Best-effort: nunca bloqueia nem derruba o processamento do webhook.
const HUBLA_LOG_PATH = 'hubla-webhooks-log.json';
const HUBLA_LOG_MAX  = 200;
async function registrarWebhookHubla(entrada) {
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      const atual = await ghGetJson(HUBLA_LOG_PATH, { eventos: [] });
      const eventos = Array.isArray(atual.data.eventos) ? atual.data.eventos : [];
      eventos.unshift(entrada);
      await ghPutJson(HUBLA_LOG_PATH, { atualizadoEm: new Date().toISOString(), eventos: eventos.slice(0, HUBLA_LOG_MAX) }, atual.sha, `log: hubla ${entrada.type || ''}`);
      return;
    } catch (err) {
      if (tentativa < 3) { await new Promise(r => setTimeout(r, tentativa * 700)); continue; }
      console.error('[hubla-log]', err.message);
    }
  }
}

// ── Webhook Hubla: member_added / member_removed ──────────────────────────────
app.post('/webhook/hubla-membros', async (req, res) => {
  // Valida token
  const tokenRecebido = req.headers['x-hubla-token'] || req.headers['authorization'];
  if (HUBLA_TOKEN && tokenRecebido !== HUBLA_TOKEN) {
    return res.status(401).json({ ok: false, erro: 'Token inválido' });
  }

  const { type, event } = req.body || {};
  if (!type || !event) return res.status(400).json({ ok: false, erro: 'Payload inválido' });

  const isMemberAdded   = type === 'customer.member_added'   || type === 'member.granted';
  const isMemberRemoved = type === 'customer.member_removed' || type === 'member.revoked';
  if (!isMemberAdded && !isMemberRemoved) return res.json({ ok: true, ignorado: true, type });

  // Payload v2: e-mail em event.user ou event.subscription.payer
  const user   = event.user || event.subscription?.payer || event.member || event.customer || {};
  const email  = (user.email || '').toLowerCase().trim();
  const nome   = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.fullName || user.name || email;
  const produto = event.products?.[0] || event.product || {};
  // ID da assinatura Hubla: o membro pode ter mais de uma (ex.: renovou com
  // assinatura nova e a antiga expirou depois). A remoção passa a ser por
  // assinatura, não por e-mail.
  const assinaturaId = String(
    event.subscription?.id || event.subscriptionId || event.member?.subscriptionId || ''
  ).trim();

  registrarWebhookHubla({ recebidoEm: new Date().toISOString(), type, email, assinaturaId, event });

  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail não encontrado no payload' });

  const r = await aplicarAcessoMembroHubla({ type, isMemberAdded, isMemberRemoved, email, nome, produto, assinaturaId, event });
  return res.status(r.status).json(r.body);
});

// Libera/retira o acesso ao painel em membros.json a partir de um evento de
// acesso da Hubla. Usada pelo webhook antigo (/webhook/hubla-membros) e pelo
// novo (/webhook/hubla-assinaturas, que só chama para ofertas que liberam o painel).
async function aplicarAcessoMembroHubla({ type, isMemberAdded, isMemberRemoved, email, nome, produto, assinaturaId, event }) {
  let acao = isMemberAdded ? 'adicionado' : 'removido';
  nome = hublaAss.nomeProprio(nome);
  // Ajustes de cadastro: o e-mail do painel acompanha o e-mail da Hubla (desde 12/11/2026).
  let ajustesDoEmail = [], excPainel = new Map();
  try {
    const ex = await lerExcecoesPainel();
    excPainel = ex.mapa;
    ajustesDoEmail = ex.ajustes.filter(a => a.emailPainel && _emailNorm(a.emailHubla) === _emailNorm(email) && _emailNorm(a.emailPainel) !== _emailNorm(email));
  } catch (e) { console.warn('[hubla-membros] leitura dos ajustes falhou:', e.message); }
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      acao = isMemberAdded ? 'adicionado' : 'removido';
      const agora = new Date().toISOString();
      const dados = await ghGetJson(MEMBROS_PATH, { atualizadoEm: agora, total: 0, membros: [] });
      let membros = dados.data.membros || [];
      const idx   = membros.findIndex(m => m.email === email);

      if (isMemberAdded) {
        const entrada = {
          oferta:      produto.offers?.[0]?.name || produto.name || '',
          produtoId:   produto.id || '',
          produtoNome: produto.name || ''
        };
        if (idx >= 0) {
          if (membros[idx].status !== 'ativo') membros[idx].ativadoEm = agora;
          membros[idx].status       = 'ativo';
          membros[idx].atualizadoEm = agora;
          delete membros[idx].removidoEm;
          if (!membros[idx].produtos) membros[idx].produtos = [];
          const jaExiste = membros[idx].produtos.some(p => p.produtoId === entrada.produtoId);
          if (!jaExiste) membros[idx].produtos.push(entrada);
          if (assinaturaId) {
            const subs = Array.isArray(membros[idx].assinaturasHubla) ? membros[idx].assinaturasHubla : [];
            if (!subs.includes(assinaturaId)) subs.push(assinaturaId);
            membros[idx].assinaturasHubla = subs;
          }
        } else {
          const novo = { nome, email, status: 'ativo', produtos: [entrada], adicionadoEm: agora, ativadoEm: agora, atualizadoEm: agora, origem: 'webhook' };
          if (assinaturaId) novo.assinaturasHubla = [assinaturaId];
          membros.push(novo);
        }
      }

      if (isMemberRemoved) {
        if (idx >= 0) {
          const subs = Array.isArray(membros[idx].assinaturasHubla) ? membros[idx].assinaturasHubla : [];
          if (assinaturaId && subs.length && !subs.includes(assinaturaId)) {
            // Remoção de uma assinatura que não é a(s) ativa(s) registrada(s)
            // (ex.: a antiga expirou depois de o aluno assinar de novo): ignora.
            console.log(`[hubla-membros] remoção ignorada: ${email} assinatura ${assinaturaId} não está em [${subs.join(', ')}]`);
            return { status: 200, body: { ok: true, type, email, acao: 'ignorado', motivo: 'assinatura_nao_ativa' } };
          }
          // Membro legado (sem assinaturas registradas): ignora a remoção de uma
          // assinatura cuja última ativação é anterior ao início do acesso atual
          // do membro — ela não foi a que concedeu o acesso (ex.: assinatura
          // gratuita antiga de "membros antigos" expirando depois de o aluno
          // ter assinado o Premium).
          if (assinaturaId && !subs.length) {
            const refAcesso = membros[idx].ativadoEm || (membros[idx].origem === 'webhook' ? membros[idx].adicionadoEm : null);
            const sub = event.subscription || {};
            const ativacoes = (Array.isArray(sub.statusAt) ? sub.statusAt : [])
              .filter(s => s && s.status === 'active' && s.when).map(s => s.when).sort();
            const ultimaAtivacao = ativacoes[ativacoes.length - 1] || sub.activatedAt || sub.createdAt || null;
            const UM_DIA = 24 * 60 * 60 * 1000;
            if (refAcesso && ultimaAtivacao && (new Date(ultimaAtivacao).getTime() < new Date(refAcesso).getTime() - UM_DIA)) {
              console.log(`[hubla-membros] remoção ignorada: ${email} assinatura ${assinaturaId} (ativada ${ultimaAtivacao}) é anterior ao acesso atual (${refAcesso})`);
              return { status: 200, body: { ok: true, type, email, acao: 'ignorado', motivo: 'assinatura_anterior_ao_acesso' } };
            }
          }
          const restantes = assinaturaId ? subs.filter(s => s !== assinaturaId) : [];
          membros[idx].atualizadoEm = agora;
          if (restantes.length) {
            // Ainda há outra assinatura ativa: mantém o acesso.
            membros[idx].assinaturasHubla = restantes;
            acao = 'assinatura_removida_mantido_ativo';
          } else {
            // Antes de desativar: a pessoa ainda tem outro acesso válido ao
            // painel? (ex.: o teste Experimental acabou, mas a Escola do Viajante
            // segue liberada). Desde 07/11/2026; antes, o fim do teste derrubava tudo.
            let outro = null;
            try {
              const base = (await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})).data || {};
              outro = hublaAss.outroAcessoPainel(base, email, assinaturaId, membros[idx]);
            } catch (e) { console.warn('[hubla-membros] conferência de outro acesso falhou:', e.message); }
            if (!outro) {
              // Exceção cadastrada no gestor (aba Assinaturas → Exceções): fica com acesso.
              try { if ((await lerExcecoesPainel()).mapa.has(String(email || '').toLowerCase().trim())) outro = 'excecao_do_painel'; }
              catch (e) { console.warn('[hubla-membros] leitura das exceções falhou:', e.message); }
            }
            if (assinaturaId) membros[idx].assinaturasHubla = [];
            if (outro) {
              console.log(`[hubla-membros] remoção ignorada: ${email} assinatura ${assinaturaId || '-'} — ainda tem ${outro}`);
              acao = 'assinatura_removida_mantido_ativo';
            } else {
              // Sem outro acesso: desativa pelo e-mail (comportamento anterior).
              membros[idx].status     = 'inativo';
              membros[idx].removidoEm = agora;
            }
          }
        }
      }

      const hub = membros.find(m => m.email === email);
      if (hub && ajustesDoEmail.length) {
        for (const aj of ajustesDoEmail) {
          const ep = _emailNorm(aj.emailPainel);
          let m = membros.find(x => _emailNorm(x.email) === ep);
          if (hub.status === 'ativo') {
            if (!m) { m = { nome: hub.nome || aj.nome || '', email: ep, status: 'ativo', produtos: [], adicionadoEm: agora, ativadoEm: agora, origem: 'ajuste' }; membros.push(m); }
            else if (m.status !== 'ativo') { m.status = 'ativo'; m.ativadoEm = agora; delete m.removidoEm; delete m.removidoMotivo; }
            m.produtos = (hub.produtos || []).slice(); m.emailHubla = email; m.atualizadoEm = agora;
          } else if (m && m.status === 'ativo' && !excPainel.has(ep)) {
            m.status = 'inativo'; m.removidoEm = agora; m.atualizadoEm = agora; m.removidoMotivo = 'ajuste_assinatura_encerrada';
          }
        }
        acao += ' +ajuste';
      }
      await ghPutJson(MEMBROS_PATH, { atualizadoEm: agora, total: membros.filter(m => m.status === 'ativo').length, membros }, dados.sha, 'webhook: atualiza membros');
      return { status: 200, body: { ok: true, type, email, acao } };

    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) {
        console.warn(`[hubla-membros] SHA conflict, retry ${tentativa}/4 em ${tentativa * 400}ms`);
        await new Promise(r => setTimeout(r, tentativa * 400));
        continue;
      }
      console.error('[webhook-hubla-membros]', err.message);
      return { status: 500, body: { ok: false, erro: err.message } };
    }
  }
  return { status: 500, body: { ok: false, erro: 'falha ao gravar membros.json' } };
}


// ── Webhook Hubla v2: assinaturas + acesso (desde 29/10/2026) ────────────────
// Uma regra só na Hubla (todos os produtos, todas as ofertas) com os eventos
// subscription.*, customer.member_added/removed e invoice.payment_succeeded/refunded.
// - Toda assinatura vai para hubla-assinaturas.json (início, fim, status), dê ou
//   não acesso ao painel.
// - Acesso ao painel (membros.json) só para as ofertas de OFERTAS_PAINEL em
//   hubla-assinaturas.js — a decisão saiu dos filtros da Hubla e veio para cá.
const hublaAss = require('./hubla-assinaturas');
const hublaAssinaturas = hublaAss.criarHublaAssinaturas({ ghGetJson, ghPutJson, fetch });
// Regras de acesso ao painel decididas no gestor (painel-regras-acesso.json).
// Sem o arquivo valem as regras de fábrica de hubla-assinaturas.js. Recarrega
// no boot, a cada 5 min (outra instância/edição manual) e logo após salvar.
const PAINEL_REGRAS_PATH = 'painel-regras-acesso.json';
async function carregarRegrasAcesso() {
  try {
    const { data, sha } = await ghGetJson(PAINEL_REGRAS_PATH, null);
    // Leitura falha (limite da API) também devolve vazio: não apaga regras já carregadas.
    if (!data && hublaAss.regrasAcessoAtivas()) return { data: null, sha, total: null, mantidas: true };
    const r = hublaAss.definirRegrasAcesso(data || null);
    return { data: data || null, sha, total: r.total };
  } catch (e) {
    console.warn('[regras-acesso] leitura falhou (mantém as regras atuais):', e.message);
    return null;
  }
}
setTimeout(carregarRegrasAcesso, 5000);
setInterval(carregarRegrasAcesso, 5 * 60 * 1000);
const _hublaIdempotencia = new Map(); // x-hubla-idempotency → quando (evita reprocessar reenvio)
let _hublaAcessoFila = Promise.resolve(); // um evento de acesso por vez (membros.json)

// Módulo de notas fiscais (registrado mais abaixo): o webhook avisa cada evento
// de fatura para cancelar a nota de venda cancelada/reembolsada na Hubla.
let notasFiscais = null;
app.post('/webhook/hubla-assinaturas', async (req, res) => {
  const tokenRecebido = req.headers['x-hubla-token'] || req.headers['authorization'];
  if (HUBLA_TOKEN && tokenRecebido !== HUBLA_TOKEN) {
    return res.status(401).json({ ok: false, erro: 'Token inválido' });
  }
  const { type, event } = req.body || {};
  if (!type || !event) return res.status(400).json({ ok: false, erro: 'Payload inválido' });

  const idem = String(req.headers['x-hubla-idempotency'] || '');
  if (idem && _hublaIdempotencia.has(idem)) return res.json({ ok: true, duplicado: true, type });

  const isMemberAdded   = type === 'customer.member_added'   || type === 'member.granted';
  const isMemberRemoved = type === 'customer.member_removed' || type === 'member.revoked';
  const user   = event.user || event.subscription?.payer || event.invoice?.payer || event.member || event.customer || {};
  const email  = (user.email || '').toLowerCase().trim();
  const nome   = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.fullName || user.name || email;
  const po = hublaAss.produtoOfertaDoEvento(event);
  // Para membros.json: o produto/oferta que libera o painel (order bump pode vir junto).
  const produto = { id: po.produtoId, name: po.produtoNome, offers: [{ id: po.ofertaId, name: po.ofertaNome }] };
  let liberaPainel = hublaAss.ofertaLiberaPainel(po.produtoId, po.produtoNome, po.ofertaNome, po.ofertaId);
  const assinaturaId = String(
    event.subscription?.id || event.subscriptionId || event.member?.subscriptionId || event.invoice?.subscriptionId || ''
  ).trim();
  // Oferta de outro produto que só dá painel com prazo (Escola do Viajante,
  // 11/11/2026): vitalícia (≥ 3650 créditos) não libera. Créditos do evento;
  // sem eles, os da assinatura já gravada.
  if (liberaPainel && hublaAss.ofertaPainelExigePrazo(po.produtoId, po.produtoNome, po.ofertaNome, po.ofertaId)) {
    let creditos = typeof event.subscription?.credits === 'number' ? event.subscription.credits : null;
    if (creditos === null && assinaturaId) {
      try {
        const base = (await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})).data || {};
        const a = (base.assinaturas || {})[assinaturaId];
        if (a && typeof a.creditos === 'number') creditos = a.creditos;
      } catch (e) { console.warn('[hubla-assinaturas] leitura de créditos falhou:', e.message); }
    }
    if (creditos !== null && creditos >= 3650) liberaPainel = false;
  }

  registrarWebhookHubla({ recebidoEm: new Date().toISOString(), type, email, assinaturaId, liberaPainel, event });

  // Venda cancelada/reembolsada na Hubla: a nota fiscal sai da fila ou é cancelada
  // no Emissor Nacional (segundo plano; não atrasa o 200 da Hubla).
  if (event.invoice && notasFiscais && String(type).startsWith('invoice.')) {
    notasFiscais.aoEventoHubla(type, event).catch(e => console.warn('[notas] webhook:', e.message));
  }

  const resposta = { ok: true, type, email, oferta: po.ofertaNome, liberaPainel };

  // Boas-vindas no WhatsApp (desde 28/11/2026): esta regra recebe todos os
  // produtos e ofertas, então repassa ao baileys-server o acesso concedido e a
  // assinatura ativada (nova ou reativada). Lá a mensagem leva o nome do produto
  // e só sai para quem tem direito a algum grupo do CDV. Segundo plano: não
  // atrasa o 200 da Hubla. Não repassa duplicado (idempotência acima).
  if ((isMemberAdded || type === 'subscription.activated') && process.env.CAMPANHAS_KEY) {
    fetch(`${BAILEYS_URL}/webhook/hubla/repasse`, {
      method: 'POST', timeout: 20000,
      headers: { 'Content-Type': 'application/json', 'X-CDV-Op': process.env.CAMPANHAS_KEY },
      body: JSON.stringify({ type, event, cdv: { produtoNome: po.produtoNome || '', ofertaNome: po.ofertaNome || '' } }),
    }).then(r => { if (!r.ok) console.warn('[hubla-assinaturas] repasse boas-vindas: HTTP ' + r.status); })
      .catch(e => console.warn('[hubla-assinaturas] repasse boas-vindas falhou:', e.message));
  }

  // Acesso ao painel primeiro (é o que o membro sente); a gravação da assinatura
  // vai em segundo plano para a Hubla receber o 200 rápido (ela manda vários
  // eventos de uma vez numa compra). Falhou? A conferência diária pela API corrige.
  if ((isMemberAdded || isMemberRemoved) && email) {
    if (!liberaPainel) {
      resposta.acesso = 'ignorado_oferta_sem_painel';
    } else {
      const tarefa = _hublaAcessoFila.then(() => aplicarAcessoMembroHubla({
        type, isMemberAdded, isMemberRemoved, email, nome, produto, assinaturaId, event,
      }));
      _hublaAcessoFila = tarefa.catch(() => {});
      const r = await tarefa;
      if (r.status !== 200) return res.status(r.status).json(r.body);
      resposta.acesso = r.body.acao;
      if (r.body.motivo) resposta.motivo = r.body.motivo;
    }
  }

  hublaAssinaturas.registrarEvento(type, event)
    .catch(err => console.error('[hubla-assinaturas] registrar', type, assinaturaId, err.message));

  if (idem) {
    _hublaIdempotencia.set(idem, Date.now());
    if (_hublaIdempotencia.size > 2000) {
      for (const k of [..._hublaIdempotencia.keys()].slice(0, 500)) _hublaIdempotencia.delete(k);
    }
  }
  return res.json(resposta);
});

// Lista as assinaturas (gestor-cdv / relatórios). X-CDV-Op.
// ?situacao=vigente,teste,encerrada,pendente  ?painel=1  ?email=
app.get('/hubla/assinaturas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const r = await hublaAssinaturas.listar({ situacao: req.query.situacao, painel: req.query.painel, email: req.query.email });
    for (const a of ((r && r.assinaturas) || [])) if (a && a.nome) a.nome = hublaAss.nomeProprio(a.nome);
    // Vendas antigas da Hotmart (só histórico; ?hotmart=0 tira). Não entram em ?painel=1.
    if (req.query.hotmart !== '0' && req.query.painel !== '1') {
      try {
        let hl = hotmartVendas.linhasAssinaturas((await ghGetJson(HOTMART_VENDAS_PATH, {})).data);
        if (req.query.situacao) { const quer = new Set(String(req.query.situacao).split(',')); hl = hl.filter(a => quer.has(a.situacao)); }
        if (req.query.email) { const e = String(req.query.email).toLowerCase().trim(); hl = hl.filter(a => a.email === e); }
        r.assinaturas = (r.assinaturas || []).concat(hl);
        r.total = r.assinaturas.length;
        r.hotmart = hl.length;
      } catch (e) { console.warn('[hotmart] leitura falhou:', e.message); }
    }
    res.json(Object.assign({ ok: true }, r));
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Vendas antigas da Hotmart (desde 17/11/2026, hotmart-vendas.js) ──
// POST /hubla/hotmart/importar {cabecalho:[...], linhas:[[...]], ensaio?} (X-CDV-Op)
// recebe o CSV de vendas da Hotmart já dividido em colunas (página
// importar-hotmart/). Só "Tudo Sobre Milhas" (→ Escola do Viajante) e "Grupos
// Exclusivos Tudo Sobre Milhas" (→ Clube do Viajante); o resto é ignorado.
// Grava/atualiza por transação em hotmart-vendas.json (nunca apaga venda já
// importada). Só histórico: não dá painel nem grupo. `ensaio` = só conta.
const hotmartVendas = require('./hotmart-vendas');
const HOTMART_VENDAS_PATH = 'hotmart-vendas.json';
app.post('/hubla/hotmart/importar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  if (!Array.isArray(b.cabecalho) || !Array.isArray(b.linhas) || !b.linhas.length) return res.status(400).json({ ok: false, erro: 'cabecalho e linhas obrigatórios' });
  if (b.linhas.length > 20000) return res.status(400).json({ ok: false, erro: 'máximo 20.000 linhas' });
  try {
    const agoraIso = new Date().toISOString();
    const { vendas, ignorados } = hotmartVendas.normalizarCsv(b.cabecalho, b.linhas, agoraIso);
    // Quem tem algum registro na Hubla (mesmo e-mail ou telefone): no Google
    // Contatos segue a Hubla; a venda da Hotmart fica só no histórico.
    const chaveTel = require('./hubla-grupos-auditoria').chaveTelefone;
    const hubla = await hublaAssinaturas.ler();
    const emails = new Set(), tels = new Set();
    const ver = (e, t) => { if (e) emails.add(String(e).toLowerCase().trim()); const k = chaveTel(t); if (k) tels.add(k); };
    for (const a of Object.values((hubla && hubla.assinaturas) || {})) if (a) ver(a.email, a.telefone);
    for (const p of Object.values((hubla && hubla.acessosPorProduto) || {})) for (const [e, m] of Object.entries((p && p.membros) || {})) ver(e, m && m.telefone);
    const pessoas = new Map();
    for (const v of Object.values(vendas)) {
      const k = v.email || chaveTel(v.telefone) || v.id;
      const naHubla = (v.email && emails.has(v.email)) || tels.has(chaveTel(v.telefone));
      const x = pessoas.get(k) || { naHubla: false };
      x.naHubla = x.naHubla || !!naHubla; pessoas.set(k, x);
    }
    const porProduto = {};
    for (const v of Object.values(vendas)) porProduto[v.produto] = (porProduto[v.produto] || 0) + 1;
    const resumo = {
      vendas: Object.keys(vendas).length, porProduto, pessoas: pessoas.size,
      pessoasComCompraNaHubla: [...pessoas.values()].filter(x => x.naHubla).length,
      pessoasSoHotmart: [...pessoas.values()].filter(x => !x.naHubla).length,
      ignorados,
    };
    if (b.ensaio) return res.json({ ok: true, ensaio: true, resumo });
    let novas = 0, atualizadas = 0;
    for (let t = 1; t <= 3; t++) {
      try {
        const { data, sha } = await ghGetJson(HOTMART_VENDAS_PATH, { vendas: {} });
        const atual = Object.assign({}, (data && data.vendas) || {});
        novas = 0; atualizadas = 0;
        for (const [id, v] of Object.entries(vendas)) {
          if (atual[id]) { atualizadas++; v.importadoEm = atual[id].importadoEm || v.importadoEm; } else novas++;
          atual[id] = v;
        }
        await ghPutJson(HOTMART_VENDAS_PATH, { atualizadoEm: agoraIso, vendas: atual }, sha, `hotmart: importa ${Object.keys(vendas).length} vendas antigas`);
        break;
      } catch (e) {
        if (t < 3 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 500)); continue; }
        throw e;
      }
    }
    res.json({ ok: true, resumo: Object.assign(resumo, { novas, atualizadas }) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Importa a oferta de acessos sem assinatura (desde 12/11/2026). X-CDV-Op.
// Corpo: {itens:[{email, produtoId|produtoNome, ofertaNome, ofertaId?}]} (até 5.000).
// Grava em `ofertasAcesso` (hubla-assinaturas.json); não muda acesso a nada.
app.post('/hubla/acessos/ofertas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const itens = Array.isArray(req.body && req.body.itens) ? req.body.itens.slice(0, 5000) : [];
  if (!itens.length) return res.status(400).json({ ok: false, erro: 'itens vazio' });
  try {
    const r = await hublaAssinaturas.gravarOfertasAcesso(itens, 'importacao');
    res.json(Object.assign({ ok: true }, r));
  } catch (e) { res.status(500).json({ ok: false, erro: e.message }); }
});

// ── Google Contatos (desde 13/11/2026, google-contatos.js) ──
// Nome de cada aluno no padrão "<Nome> <SIGLA> <dd/mm/aa>", pela última
// assinatura que dá acesso a grupos. Quem lê é o Apps Script da conta Google do
// Davi (painel-cdv/google-contatos/Codigo.gs), com a chave de operador. X-CDV-Op.
const googleContatos = require('./google-contatos');
const CONTATOS_SYNC_PATH = 'contatos-sync.json';
app.get('/hubla/contatos', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const [hubla, regras, exc] = await Promise.all([hublaAssinaturas.ler(), carregarRegrasAcesso(), lerExcecoesPainel()]);
    let arquivoRegras = regras && regras.data;
    if (!arquivoRegras) arquivoRegras = (await ghGetJson(PAINEL_REGRAS_PATH, null)).data;
    let clientesConcierge = [];
    try { clientesConcierge = (await getConciergeFile('clientes.json')).content || []; } catch (e) { /* sem concierge, segue */ }
    let hotmart = [];
    try { hotmart = hotmartVendas.registrosContatos((await ghGetJson(HOTMART_VENDAS_PATH, {})).data); } catch (e) { /* sem arquivo, segue */ }
    const r = googleContatos.montarContatos({ hubla, arquivoRegras, excecoes: exc.proprias, ajustes: exc.ajustes, clientesConcierge, hotmart });
    res.json(Object.assign({ ok: true }, r));
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});
// O script manda o resultado de cada rodada (ensaio ou de verdade); o gestor mostra.
app.post('/hubla/contatos/relatorio', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const lista = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const rel = {
    recebidoEm: new Date().toISOString(),
    modo: b.modo === 'valendo' ? 'valendo' : 'ensaio',
    inicio: b.inicio || null, fim: b.fim || null, completo: b.completo !== false,
    totais: (b.totais && typeof b.totais === 'object') ? b.totais : {},
    atualizar: lista(b.atualizar, 5000), criar: lista(b.criar, 5000), complementar: lista(b.complementar, 5000), erros: lista(b.erros, 500),
  };
  try {
    for (let t = 1; t <= 3; t++) {
      try {
        const { data, sha } = await ghGetJson(CONTATOS_SYNC_PATH, {});
        const hist = (Array.isArray(data && data.historico) ? data.historico : []).slice(0, 29);
        hist.unshift({ recebidoEm: rel.recebidoEm, modo: rel.modo, totais: rel.totais, erros: rel.erros.length });
        await ghPutJson(CONTATOS_SYNC_PATH, { ultimo: rel, historico: hist }, sha, `contatos: relatório ${rel.modo}`);
        break;
      } catch (e) {
        if (t < 3 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 500)); continue; }
        throw e;
      }
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});
app.get('/hubla/contatos/relatorio', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { data } = await ghGetJson(CONTATOS_SYNC_PATH, {});
    res.json(Object.assign({ ok: true }, data || {}));
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Estado da integração e da última sincronização (sem dados pessoais). X-CDV-Op.
app.get('/hubla/assinaturas/status', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const d = await hublaAssinaturas.ler();
    res.json({
      ok: true,
      chaveApi: hublaAssinaturas.temChaveApi(),
      ofertasPainel: hublaAss.OFERTAS_PAINEL,
      totalAssinaturas: Object.keys(d.assinaturas).length,
      atualizadoEm: d.atualizadoEm,
      sincronizacao: d.sincronizacao,
      progresso: hublaAssinaturas.progresso,
    });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Grupos × acesso: quem está nos grupos do CDV sem acesso ativo na Hubla ──
// SÓ RELATÓRIO (ninguém é removido). Lê grupos e participantes no baileys-server
// (cache dele, sem forçar consulta ao WhatsApp), cruza pelo telefone com
// hubla-assinaturas.json e os clientes do concierge. Cache de 10 min. X-CDV-Op.
const hublaAuditoria = require('./hubla-grupos-auditoria');
const renovacaoAvisos = require('./renovacao-avisos');
// Grupos e participantes lidos no baileys (cache de 10 min). A conta da
// auditoria (quem está ativo em cada grupo) é refeita na hora a partir disto,
// com as regras de grupos atuais — ou com regras ainda não salvas, na prévia.
// ── Grupos do Clube (desde 12/11/2026) ─────────────────────────────────────
// Qual grupo do WhatsApp é cada produto do clube. Arquivo `grupos-clube.json`
// (repo de dados) = {atualizadoEm, papeis:{<papel>: jid}, aposentados:{<jid>:
// {nome, papel, substituto, em}}}. Grupo aposentado (banido ou trocado) some das
// Regras de acesso, da conferência Grupos × acesso e da remoção pelo Tico; ao
// trocar o grupo de um produto, as ofertas que davam o antigo passam a dar o
// novo (painel-regras-acesso.json). Editado em Config → Grupos do Clube do gestor.
const GRUPOS_CLUBE_PATH = 'grupos-clube.json';
const PAPEIS_CLUBE = [
  { id: 'balcao', rotulo: 'Balcão' },
  { id: 'comunidade', rotulo: 'Comunidade' },
  { id: 'emissoes', rotulo: 'Emissões' },
  { id: 'executiva', rotulo: 'Emissões em executiva' },
  { id: 'news', rotulo: 'News' },
  { id: 'superpromos', rotulo: 'Super Promos' },
];
let _gruposClube = { papeis: {}, aposentados: {}, atualizadoEm: null }, _gruposClubeEm = 0;
async function carregarGruposClube(forcar) {
  if (!forcar && _gruposClubeEm && Date.now() - _gruposClubeEm < 60 * 1000) return _gruposClube;
  try {
    const { data, sha } = await ghGetJson(GRUPOS_CLUBE_PATH, null);
    if (data) _gruposClube = { papeis: data.papeis || {}, aposentados: data.aposentados || {}, atualizadoEm: data.atualizadoEm || null };
    _gruposClube.sha = sha || null;
    _gruposClubeEm = Date.now();
  } catch (e) { console.warn('[grupos-clube] leitura falhou (mantém o que tinha):', e.message); }
  return _gruposClube;
}
function grupoAposentado(jid) { return !!(_gruposClube.aposentados || {})[jid]; }
// Aposentado → grupo que ficou no lugar (segue a cadeia: News antigo → News novo).
function substitutoGrupo(jid) {
  let j = jid;
  for (let n = 0; n < 6 && _gruposClube.aposentados[j]; n++) {
    const s = _gruposClube.aposentados[j].substituto;
    if (!s || s === j) return null;
    j = s;
  }
  return j;
}
function papelDoGrupo(jid) { return PAPEIS_CLUBE.find(p => jid && _gruposClube.papeis[p.id] === jid) || null; }
function gruposSemAposentados(lista) {
  const out = [];
  for (const j of (lista || [])) {
    const s = grupoAposentado(j) ? substitutoGrupo(j) : j;
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}
let _gruposBrutos = null, _gruposBrutosEmVoo = null;
async function coletarGruposCdv(forcar) {
  if (!forcar && _gruposBrutos && Date.now() - _gruposBrutos.em < 10 * 60 * 1000) return _gruposBrutos;
  if (_gruposBrutosEmVoo) return _gruposBrutosEmVoo;
  _gruposBrutosEmVoo = (async () => {
    const rg = await fetch(`${BAILEYS_URL}/grupos-gestao/grupos?operacao=cdv`, { timeout: 60000, headers: BAILEYS_OP });
    const dg = await rg.json().catch(() => ({}));
    if (!rg.ok || !dg.ok) throw new Error('baileys-server: ' + (dg.erro || ('HTTP ' + rg.status)));
    const grupos = [];
    await carregarGruposClube();
    for (const g of (dg.grupos || [])) {
      if (grupoAposentado(g.jid)) continue; // banido/trocado: fora da conferência e da remoção
      const r = await fetch(`${BAILEYS_URL}/grupos-gestao/membros?jid=${encodeURIComponent(g.jid)}`, { timeout: 60000, headers: BAILEYS_OP });
      const d = await r.json().catch(() => ({}));
      grupos.push({ jid: g.jid, nome: g.nome, membros: d.ok ? (d.membros || []) : [], executores: g.executores || [] });
      await new Promise(res => setTimeout(res, 600));
    }
    _gruposBrutos = { em: Date.now(), grupos, remocaoSoTico: dg.remocaoSoTico === true,
      contas: (dg.contas || []).map(c => String(c.numero || '').replace(/\D/g, '')).filter(Boolean) };
    return _gruposBrutos;
  })().finally(() => { _gruposBrutosEmVoo = null; });
  return _gruposBrutosEmVoo;
}
// Leitura rápida para telas (17/12/2026): reler cada grupo no baileys leva 30 a
// 45 s, e a visão Entradas e retiradas ficava parada esse tempo sempre que o
// cache de 10 min vencia. Aqui a tela abre na hora com a última leitura (até 6 h)
// e a releitura corre em segundo plano. Auditoria e remoção NÃO usam isto.
async function coletarGruposCdvRapido() {
  const b = _gruposBrutos;
  const idade = b ? Date.now() - b.em : Infinity;
  if (b && idade < 10 * 60 * 1000) return { bruto: b, atualizando: false };
  if (b && idade <= 6 * 3600 * 1000) {
    coletarGruposCdv(true).catch(e => console.warn('[grupos] releitura em segundo plano:', e.message));
    return { bruto: b, atualizando: true };
  }
  return { bruto: await coletarGruposCdv(false), atualizando: false };
}
// Lista leve dos grupos do CDV (nome + jid) para a tela de regras.
let _gruposListaCache = null;
async function listaGruposCdv() {
  await carregarGruposClube();
  return (await _listaGruposCdvBruta()).filter(g => !grupoAposentado(g.jid));
}
async function _listaGruposCdvBruta() {
  if (_gruposBrutos) return _gruposBrutos.grupos.map(g => ({ jid: g.jid, nome: g.nome }));
  if (_gruposListaCache && Date.now() - _gruposListaCache.em < 10 * 60 * 1000) return _gruposListaCache.lista;
  try {
    const rg = await fetch(`${BAILEYS_URL}/grupos-gestao/grupos?operacao=cdv`, { timeout: 30000, headers: BAILEYS_OP });
    const dg = await rg.json().catch(() => ({}));
    if (!rg.ok || !dg.ok) return (_gruposListaCache && _gruposListaCache.lista) || [];
    const lista = (dg.grupos || []).map(g => ({ jid: g.jid, nome: g.nome || g.jid }));
    _gruposListaCache = { em: Date.now(), lista };
    return lista;
  } catch (e) { return (_gruposListaCache && _gruposListaCache.lista) || []; }
}
// Exceções nos grupos, por telefone (chave 55+DDD+8): Map chave → null (todos os
// grupos: admins e exceção sem oferta) ou [{ofertaId, produtoId}] (só os grupos
// que a oferta dá; grupo sem regra aceita). Telefone vem da própria exceção e,
// para quem tem e-mail, dos cadastros da Hubla. Exceção vencida não entra.
function chavesExcecao(base, excecoes) {
  const agora = Date.now();
  const porEmail = new Map(); // e-mail → null | [ofertas]
  const out = new Map();
  const juntar = (mapa, k, v) => {
    if (!k) return;
    if (v === null || mapa.get(k) === null) { mapa.set(k, null); return; }
    const l = mapa.get(k) || []; l.push(v); mapa.set(k, l);
  };
  const valor = x => excecaoTemOferta(x) ? { ofertaId: x.ofertaId || '', produtoId: x.produtoId || '' } : null;
  for (const e of ADMIN_EMAILS) juntar(porEmail, _emailNorm(e), null);
  for (const x of (excecoes || [])) {
    if (!excecaoValida(x, agora)) continue;
    if (x.email) juntar(porEmail, _emailNorm(x.email), valor(x));
    if (x.telefone) juntar(out, hublaAuditoria.chaveTelefone(x.telefone), valor(x));
  }
  const ver = (email, tel) => {
    const e = _emailNorm(email); if (!tel || !porEmail.has(e)) return;
    const k = hublaAuditoria.chaveTelefone(tel); const v = porEmail.get(e);
    if (v === null) juntar(out, k, null); else v.forEach(o => juntar(out, k, o));
  };
  for (const a of Object.values((base && base.assinaturas) || {})) ver(a.email, a.telefone);
  for (const p of Object.values((base && base.acessosPorProduto) || {})) for (const [e, m] of Object.entries(p.membros || {})) ver(e, m.telefone);
  return out;
}
// Acompanhantes do concierge (desde 17/11/2026, decisão do Davi): quem está no
// grupo de WhatsApp de um cliente do concierge (nome "Travel Concierge…" ou
// "Consultoria…") e não é admin nem número da casa ganha o mesmo direito do
// titular nos grupos do CDV, com a mesma validade (contratos do titular; grupo
// com mais de um cliente → o de contrato que vai mais longe). Não entra no
// Google Contatos (não temos o nome).
// Cache de 30 min; uma chamada ao baileys por grupo, com pausa entre elas.
let _acompConcierge = null;
let _acompConciergeEmVoo = null;
// rapido (23/11/2026): a consulta da inclusão (/cdv/inclusao/consultar), que
// segura a resposta do Tico no WhatsApp, não espera a releitura (~30 s, uma
// chamada por grupo): com cache vencido devolve o que tem e relê por trás. A
// auditoria/remoção continua esperando a leitura fresca.
async function membrosGruposConcierge(jids, { rapido = false } = {}) {
  if (_acompConcierge && Date.now() - _acompConcierge.em < 30 * 60 * 1000) return _acompConcierge.porJid;
  if (rapido && _acompConcierge) {
    if (!_acompConciergeEmVoo) membrosGruposConcierge(jids).catch(e => console.warn('[concierge] acompanhantes (releitura):', e.message));
    return _acompConcierge.porJid;
  }
  if (_acompConciergeEmVoo) return _acompConciergeEmVoo;
  _acompConciergeEmVoo = (async () => {
    const nomes = new Map();
    try {
      const rg = await fetch(`${BAILEYS_URL}/grupos`, { timeout: 30000, headers: cabecalhosBaileys(BAILEYS_URL) });
      const dg = await rg.json().catch(() => ({}));
      for (const g of (dg.grupos || [])) nomes.set(g.id || g.jid, g.nome || '');
    } catch (e) { console.warn('[concierge] acompanhantes, lista de grupos:', e.message); }
    const porJid = new Map();
    for (const jid of jids) {
      const n = String(nomes.get(jid) || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
      if (!/^(consultoria|travel concierge)/.test(n)) continue; // nunca o Grupo Operador nem grupo do CDV
      try {
        const r = await fetch(`${BAILEYS_URL}/grupos-gestao/membros?jid=${encodeURIComponent(jid)}`, { timeout: 60000, headers: BAILEYS_OP });
        const d = await r.json().catch(() => ({}));
        if (d.ok) porJid.set(jid, d.membros || []);
      } catch (e) { console.warn('[concierge] acompanhantes', jid, e.message); }
      await new Promise(res => setTimeout(res, 600));
    }
    _acompConcierge = { em: Date.now(), porJid };
    return porJid;
  })().finally(() => { _acompConciergeEmVoo = null; });
  return _acompConciergeEmVoo;
}
async function acompanhantesConcierge(clientes, opcoes = {}) {
  const lista = Array.isArray(clientes) ? clientes : [];
  const porGrupo = new Map();
  for (const c of lista) if (c && String(c.grupo || '').endsWith('g.us')) {
    const l = porGrupo.get(c.grupo) || []; l.push(c); porGrupo.set(c.grupo, l);
  }
  if (!porGrupo.size) return [];
  let membros;
  try { membros = await membrosGruposConcierge([...porGrupo.keys()], opcoes); } catch (e) { console.warn('[concierge] acompanhantes:', e.message); return []; }
  const jaCliente = new Set(lista.map(c => hublaAuditoria.chaveTelefone(c && c.tel)).filter(Boolean));
  const out = [];
  const vistos = new Set();
  for (const [jid, cls] of porGrupo) {
    // Titular de referência: contrato que vai mais longe; sem contrato, o primeiro ativo.
    const tit = cls.slice().sort((a, b) => (fimContratoConcierge(b) - fimContratoConcierge(a)) || ((b.ativo !== false) - (a.ativo !== false)))[0];
    const algumAtivo = cls.some(c => c.ativo !== false);
    for (const m of (membros.get(jid) || [])) {
      if (!m || m.conta || m.admin) continue;
      const k = hublaAuditoria.chaveTelefone(m.telefone);
      if (!k || jaCliente.has(k) || vistos.has(k)) continue;
      vistos.add(k);
      out.push({ nome: 'Acompanhante de ' + (tit.nome || 'cliente do concierge'), tel: String(m.telefone),
        ativo: algumAtivo, contratos: fimContratoConcierge(tit) ? tit.contratos : [], acompanhante: true, titularId: tit.id || null, grupo: jid });
    }
  }
  return out;
}
async function clientesConciergeComAcompanhantes(opcoes = {}) {
  let clientes = [];
  try { clientes = (await getConciergeFile('clientes.json')).content || []; } catch (e) { return []; }
  if (!Array.isArray(clientes)) return [];
  return clientes.concat(await acompanhantesConcierge(clientes, opcoes));
}
// Aquece o cache dos acompanhantes depois do boot, para a 1ª consulta da
// inclusão (resposta do Tico) não pagar a leitura inteira.
setTimeout(() => { clientesConciergeComAcompanhantes().catch(() => {}); }, 90 * 1000).unref?.();
// Insumos da conferência dos grupos (grupos lidos no baileys, Hubla, exceções,
// ajustes, concierge e Balcão). Usados por montarAuditoriaGrupos e, desde
// 17/12/2026, pela visão Entradas e retiradas (GET /hubla/entradas-retiradas).
// Com `rapido` (só telas), aceita a última leitura dos grupos (coletarGruposCdvRapido).
async function insumosAuditoriaGrupos({ forcar = false, rapido = false } = {}) {
  let bruto, atualizando = false;
  if (rapido && !forcar) ({ bruto, atualizando } = await coletarGruposCdvRapido());
  else bruto = await coletarGruposCdv(forcar);
  const [{ data: hubla }, exc, { data: rem }] = await Promise.all([ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}), lerExcecoesPainel(),
    ghGetJson('grupos-remocao.json', null)]);
  // Clientes do concierge + acompanhantes do grupo de cada um (mesma validade).
  const clientes = await clientesConciergeComAcompanhantes();
  // Lista única de exceções (inclui as antigas por telefone do grupos-remocao.json).
  void rem;
  const excecoes = chavesExcecao(hubla, exc.excecoes);
  // Grupo do Balcão (desde 17/11/2026): só fica quem tem a verificação aprovada (balcao.js).
  let balcao = null;
  try {
    const jids = jidsBalcao(bruto.grupos);
    if (jids.size && BALCAO) balcao = Object.assign({ jids,
      liberados: new Set(chavesExcecao(hubla, (exc.excecoes || []).filter(x => x && x.balcaoSemVerificacao)).keys()) },
      await BALCAO.dadosAuditoria());
  } catch (e) { console.warn('[balcao] auditoria sem verificação:', e.message); }
  return { bruto, hubla, exc, clientes, excecoes, balcao, telefonesExtras: ajusteTelefones(exc.ajustes), atualizando };
}
async function montarAuditoriaGrupos({ forcar = false, gruposRegras, tempos } = {}) {
  const ins = await insumosAuditoriaGrupos({ forcar });
  const aud = hublaAuditoria.auditar({ hubla: ins.hubla, grupos: ins.bruto.grupos, clientesConcierge: ins.clientes, telefonesExtras: ins.telefonesExtras,
    gruposRegras: gruposRegras || hublaAss.gruposAcesso(), excecoes: ins.excecoes, tempos, balcao: ins.balcao });
  aud.gruposLidosEm = new Date(ins.bruto.em).toISOString();
  return aud;
}
// Grupos do Balcão: o papel "balcao" de grupos-clube.json (e, por segurança,
// qualquer grupo do CDV com "balcao" no nome). Sem nenhum, a regra não vale.
function jidsBalcao(grupos) {
  const s = new Set();
  const papel = (_gruposClube.papeis || {}).balcao;
  if (papel) s.add(papel);
  for (const g of (grupos || [])) {
    const n = String(g.nome || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (/\bbalcao\b/.test(n) && !grupoAposentado(g.jid)) s.add(g.jid);
  }
  return s;
}
// Tela Balcão do gestor: quem está no grupo do Balcão e por quê (só leitura).
async function grupoBalcao({ forcar = false } = {}) {
  const aud = await montarAuditoriaGrupos({ forcar });
  const bruto = await coletarGruposCdv(false);
  const jids = jidsBalcao(bruto.grupos);
  const { estado, cfg } = await lerEstadoRemocao();
  const grupos = (aud.grupos || []).filter(g => jids.has(g.jid));
  const pessoas = (aud.detalhe || []).filter(d => jids.has(d.jid)).map(d => {
    const visto = (estado.vistos || {})['nv|' + d.jid + '|' + d.chave] || null;
    const saiEm = d.situacao === 'nao_verificado' && visto ? new Date(new Date(visto).getTime() + cfg.esperaVerificacaoH * 3600e3).toISOString() : null;
    return { jid: d.jid, grupo: d.grupo, telefone: d.telefone, chave: d.chave, nome: d.nome, email: d.email,
      situacao: d.situacao, produtos: d.produtos, vistoDesde: visto, saiEm };
  });
  return { grupos, pessoas, gruposLidosEm: aud.gruposLidosEm,
    config: { modo: cfg.modo, balcaoExigirVerificacao: cfg.balcaoExigirVerificacao, esperaVerificacaoH: cfg.esperaVerificacaoH, pausado: estado.pausado || null } };
}
// Lista de aprovados do Balcão (desde 17/11/2026): direito ao grupo do Balcão de
// cada telefone, mesmo de quem não está no grupo (mesmas regras da auditoria).
async function direitoBalcao(chaves) {
  await carregarGruposClube();
  let grupos = [];
  try { grupos = (await coletarGruposCdv(false)).grupos || []; } catch (e) { console.warn('[balcao] grupos:', e.message); }
  const jids = [...jidsBalcao(grupos)];
  if (!jids.length) throw new Error('grupo do Balcão não encontrado');
  const [{ data: hubla }, exc] = await Promise.all([ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}), lerExcecoesPainel()]);
  const clientes = await clientesConciergeComAcompanhantes();
  return hublaAuditoria.direitoNosGrupos({ hubla, jids, chaves, clientesConcierge: clientes,
    telefonesExtras: ajusteTelefones(exc.ajustes), gruposRegras: hublaAss.gruposAcesso(), excecoes: chavesExcecao(hubla, exc.excecoes) });
}
// ── Inclusão nos grupos pelo WhatsApp (desde 18/11/2026) ─────────────────────
// O baileys-server conversa com quem pede para voltar aos grupos (link wa.me do
// tico-02 com "Quero entrar nos grupos do Clube do Viajante") e pergunta aqui a
// que grupos aquele telefone tem direito, com as mesmas regras da auditoria
// (oferta ativa que dá o grupo, exceção, concierge). Só entram grupos com regra
// de grupos salva (mapeados). Balcão: direito + verificação aprovada (ou cliente
// do concierge / exceção liberada). Telefone fora da base: a pessoa informa o
// e-mail da compra, recebe um código nele e, confirmado, o telefone novo vira
// Ajuste de cadastro (o telefone que conversa é o que entra nos grupos).
// Remetente do e-mail do código: env EMAIL_REMETENTE (mesmo remetente dos outros
// e-mails do proxy). Sem ela o código não sai e o caso vai para o grupo do operador.
const INCL_REMETENTE = String(process.env.EMAIL_REMETENTE || '').trim();
const _inclCodigos = new Map(); // email|chave → { codigo, expira, tentativas, enviadoEm }
const INCL_CODIGO_TTL = 15 * 60 * 1000;
function _inclNome(hubla, chave, email) {
  const e = _emailNorm(email);
  for (const a of Object.values((hubla && hubla.assinaturas) || {})) {
    if (!a || !a.nome) continue;
    if ((chave && hublaAuditoria.chavesDaAssinatura(a).includes(chave)) || (e && _emailNorm(a.email) === e)) return hublaAss.nomeProprio(a.nome);
  }
  for (const p of Object.values((hubla && hubla.acessosPorProduto) || {})) {
    for (const [em, m] of Object.entries(p.membros || {})) {
      if (!m || !m.nome) continue;
      if ((chave && hublaAuditoria.chaveTelefone(m.telefone) === chave) || (e && _emailNorm(em) === e)) return hublaAss.nomeProprio(m.nome);
    }
  }
  return '';
}
function _inclEmailNaBase(hubla, email) {
  const e = _emailNorm(email);
  if (!e) return false;
  if (Object.values((hubla && hubla.assinaturas) || {}).some(a => a && _emailNorm(a.email) === e)) return true;
  return Object.values((hubla && hubla.acessosPorProduto) || {}).some(p => Object.keys(p.membros || {}).some(em => _emailNorm(em) === e));
}
async function direitoInclusao({ telefone, email }) {
  const chave = hublaAuditoria.chaveTelefone(telefone);
  if (!chave) throw new Error('telefone inválido');
  await carregarGruposClube();
  const lista = (await listaGruposCdv()).filter(g => !hublaAuditoria.grupoIgnorado(g.nome));
  const regras = hublaAss.gruposAcesso();
  const grupos = lista.filter(g => regras.mapeados.has(g.jid));
  const [{ data: hubla }, exc] = await Promise.all([ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}), lerExcecoesPainel()]);
  const clientes = await clientesConciergeComAcompanhantes({ rapido: true });
  const extras = ajusteTelefones(exc.ajustes);
  const e = _emailNorm(email);
  if (e) { const l = extras.get(e) || []; l.push(String(telefone)); extras.set(e, l); }
  const excecoes = chavesExcecao(hubla, exc.excecoes);
  const liberados = new Set(chavesExcecao(hubla, (exc.excecoes || []).filter(x => x && x.balcaoSemVerificacao)).keys());
  const balcaoJids = jidsBalcao(lista);
  let bal = null;
  if (balcaoJids.size && BALCAO) { try { bal = await BALCAO.dadosAuditoria(); } catch (err) { console.warn('[inclusao] balcão:', err.message); } }
  const base = { hubla, chaves: [chave], clientesConcierge: clientes, telefonesExtras: extras, gruposRegras: regras, excecoes };
  // Grupos de onde o Tico tirou essa pessoa (histórico da remoção): para ela o
  // link de convite não abre, a boas-vindas manda pela inclusão.
  const removidoDe = new Set();
  try {
    const { estado } = await lerEstadoRemocao();
    for (const h of estado.historico || []) {
      if (!h || hublaAuditoria.chaveTelefone(h.telefone) !== chave) continue;
      for (const g of h.grupos || []) if (g && g.jid && g.estado === 'ok') removidoDe.add(g.jid);
    }
  } catch (err) { console.warn('[inclusao] histórico da remoção:', err.message); }
  // Ex-aluno (decisão do Davi, 18/11/2026): a última assinatura encerrada há 3+
  // dias, sem outra que a emendasse (renovação dentro de 3 dias), diz em que
  // grupos a pessoa estava e de onde já saiu nesse intervalo — o link não abre
  // para ela, então esses grupos vão pela inclusão. Vale mesmo antes do
  // histórico de remoções existir.
  const exAlunoDe = new Set();
  try {
    const agora = Date.now(), FOLGA = 3 * 86400e3;
    const emailsDoTel = new Set(e ? [e] : []);
    for (const [em, tels] of extras) if ((tels || []).some(t => hublaAuditoria.chaveTelefone(t) === chave)) emailsDoTel.add(em);
    const daPessoa = Object.values((hubla && hubla.assinaturas) || {}).filter(a => a &&
      (hublaAuditoria.chavesDaAssinatura(a).includes(chave) || emailsDoTel.has(_emailNorm(a.email))));
    const comSit = daPessoa.map(a => ({ a, s: hublaAss.calcularSituacao(a, agora) }));
    let ultima = null;
    for (const x of comSit) {
      if (x.s.situacao !== 'encerrada' || !x.s.fim) continue;
      const fimMs = new Date(x.s.fim).getTime();
      if (!(agora - fimMs >= FOLGA)) continue;
      const emendada = comSit.some(y => y !== x && y.a.inicio && new Date(y.a.inicio).getTime() <= fimMs + FOLGA
        && new Date(y.a.inicio).getTime() >= fimMs - 400 * 86400e3 && (!y.s.fim || new Date(y.s.fim).getTime() > fimMs + FOLGA));
      if (emendada) continue;
      if (!ultima || fimMs > ultima.fimMs) ultima = { a: x.a, fimMs };
    }
    if (ultima) {
      const gs = regras.porOferta.get(String(ultima.a.ofertaId || '')) || regras.porProduto.get(String(ultima.a.produtoId || '')) || new Set();
      gs.forEach(j => exAlunoDe.add(j));
    }
  } catch (err) { console.warn('[inclusao] ex-aluno:', err.message); }
  const ordem = ['ativo', 'excecao', 'concierge', 'vencido', 'sem_direito', 'sem_cadastro'];
  let melhor = 'sem_cadastro';
  const out = [];
  for (const g of grupos) {
    const r = hublaAuditoria.direitoNosGrupos(Object.assign({}, base, { jids: [g.jid] })).get(chave) || { situacao: 'sem_cadastro' };
    if (ordem.indexOf(r.situacao) < ordem.indexOf(melhor)) melhor = r.situacao;
    const item = { jid: g.jid, nome: g.nome, situacao: r.situacao, direito: ['ativo', 'excecao', 'concierge'].includes(r.situacao),
      removidoPeloTico: removidoDe.has(g.jid), exAluno: exAlunoDe.has(g.jid) };
    if (balcaoJids.has(g.jid)) {
      item.balcao = true;
      if (item.direito) {
        item.verificado = r.situacao === 'concierge' || liberados.has(chave) || !!(bal && bal.aprovados.has(chave));
        item.verificacaoPendente = !item.verificado && !!(bal && bal.pendentes.has(chave));
      }
    }
    out.push(item);
  }
  return { encontrado: melhor !== 'sem_cadastro', situacao: melhor, nome: _inclNome(hubla, chave, e), grupos: out,
    formularioBalcao: 'https://painel.clubedoviajante.com.br/balcao/' };
}
function _inclMascararEmail(e) {
  const [u, d] = String(e || '').split('@');
  if (!d) return e;
  return (u.length <= 2 ? u[0] + '*' : u.slice(0, 2) + '*'.repeat(Math.min(6, u.length - 2))) + '@' + d;
}
app.post('/cdv/inclusao/consultar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try { res.json(Object.assign({ ok: true }, await direitoInclusao({ telefone: (req.body || {}).telefone }))); }
  catch (err) { res.status(err.message === 'telefone inválido' ? 400 : 502).json({ ok: false, erro: err.message }); }
});
// {telefone, email}: o e-mail tem compra na Hubla e, nesse telefone, daria algum
// grupo? Manda um código de 6 dígitos para ele (15 min, 5 tentativas). Nada muda
// até o /confirmar.
app.post('/cdv/inclusao/codigo', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const email = _emailNorm(b.email), chave = hublaAuditoria.chaveTelefone(b.telefone);
  if (!chave) return res.status(400).json({ ok: false, erro: 'telefone inválido' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, erro: 'e-mail inválido' });
  try {
    const { data: hubla } = await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {});
    if (!_inclEmailNaBase(hubla, email)) return res.json({ ok: true, encontrado: false });
    const d = await direitoInclusao({ telefone: b.telefone, email });
    if (!d.grupos.some(g => g.direito)) return res.json({ ok: true, encontrado: true, semDireito: true, situacao: d.situacao, nome: d.nome });
    if (!RESEND_API_KEY || !INCL_REMETENTE) return res.json({ ok: true, encontrado: true, semEmail: true, nome: d.nome });
    const k = email + '|' + chave;
    const ant = _inclCodigos.get(k);
    if (ant && Date.now() - ant.enviadoEm < 45 * 1000) return res.json({ ok: true, encontrado: true, enviado: true, emailMascarado: _inclMascararEmail(email), repetido: true });
    const codigo = gerarCodigo();
    _inclCodigos.set(k, { codigo, expira: Date.now() + INCL_CODIGO_TTL, tentativas: 0, enviadoEm: Date.now() });
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', compress: false,
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: INCL_REMETENTE, to: [email],
        subject: `Código para entrar nos grupos: ${codigo}`,
        html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
          <h2 style="color:#FF6B5B;margin-bottom:8px">Clube do Viajante</h2>
          <p style="color:#aaa;margin-bottom:24px">Você pediu pelo WhatsApp para entrar nos grupos com um número novo. Responda a conversa com o código abaixo. Ele vale por <strong>15 minutos</strong>.</p>
          <div style="background:#1a1d2e;border-radius:10px;padding:24px;text-align:center;letter-spacing:12px;font-size:32px;font-weight:900;color:#FF6B5B;margin-bottom:24px">${codigo}</div>
          <p style="color:#666;font-size:12px">Se não foi você, ignore este e-mail: nada muda no seu cadastro.</p></div>`,
      }),
    });
    if (!r.ok) { _inclCodigos.delete(k); return res.status(502).json({ ok: false, erro: 'e-mail não saiu (Resend ' + r.status + ')' }); }
    res.json({ ok: true, encontrado: true, enviado: true, emailMascarado: _inclMascararEmail(email) });
  } catch (err) { res.status(502).json({ ok: false, erro: err.message }); }
});
// {telefone, email, codigo}: código certo → grava o telefone como Ajuste de
// cadastro do e-mail da Hubla e devolve os grupos a que ele tem direito.
app.post('/cdv/inclusao/confirmar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const email = _emailNorm(b.email), chave = hublaAuditoria.chaveTelefone(b.telefone);
  const k = email + '|' + chave;
  const reg = _inclCodigos.get(k);
  if (!reg || Date.now() > reg.expira) { _inclCodigos.delete(k); return res.json({ ok: false, motivo: 'expirado' }); }
  if (String(b.codigo || '').replace(/\D/g, '') !== reg.codigo) {
    reg.tentativas++;
    if (reg.tentativas >= 5) { _inclCodigos.delete(k); return res.json({ ok: false, motivo: 'tentativas' }); }
    return res.json({ ok: false, motivo: 'errado', restam: 5 - reg.tentativas });
  }
  _inclCodigos.delete(k);
  try {
    let telefone = String(b.telefone || '').replace(/\D/g, '');
    if (telefone.length <= 11) telefone = '55' + telefone;
    const { data: hubla } = await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {});
    const agora = new Date().toISOString();
    const dia = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
    let anterior = null;
    await salvarAjustes(lista => {
      const idx = lista.findIndex(x => _emailNorm(x.emailHubla) === email);
      const ant = idx >= 0 ? lista[idx] : null;
      if (ant && hublaAuditoria.chaveTelefone(ant.telefone) === chave) return false;
      anterior = ant && ant.telefone ? ant.telefone : null;
      const salvo = Object.assign({}, ant || {}, { id: (ant && ant.id) || ('aj-' + Date.now().toString(36)),
        nome: (ant && ant.nome) || _inclNome(hubla, null, email), emailHubla: email, emailPainel: (ant && ant.emailPainel) || '',
        telefone, justificativa: 'Telefone novo confirmado por código no e-mail, no pedido de inclusão pelo WhatsApp (' + dia + ')',
        criadoEm: (ant && ant.criadoEm) || agora, atualizadoEm: agora, origem: 'inclusao-whatsapp' });
      if (idx >= 0) lista[idx] = salvo; else lista.push(salvo);
    }, 'ajustes: telefone novo pela inclusão nos grupos');
    const d = await direitoInclusao({ telefone, email });
    res.json(Object.assign({ ok: true, ajusteGravado: true, telefoneAnterior: anterior }, d));
  } catch (err) { res.status(502).json({ ok: false, erro: err.message }); }
});
app.get('/hubla/grupos-auditoria', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const aud = await montarAuditoriaGrupos({ forcar: req.query.forcar === '1' });
    const { detalhe, ...resto } = aud; // detalhe só serve à remoção
    res.json(Object.assign({ ok: true }, resto));
  } catch (err) {
    res.status(502).json({ ok: false, erro: err.message });
  }
});

// ── Entradas e retiradas (desde 17/12/2026) ──────────────────────────────────
// Visão do gestor (aba Assinaturas → Entradas e retiradas). SÓ LEITURA: não
// inclui nem remove ninguém. Junta, por pessoa: quem comprou há pouco e se já
// está nos grupos com regra, quem tem direito e não está, quem está para sair
// (fila do Tico, carência, vencendo sem renovação) e quem saiu. Lógica pura em
// hubla-grupos-auditoria.js → entradasRetiradas. A conversa e a fila de
// inclusão vêm do baileys-server (GET /cdv/inclusao, X-CDV-Op); falha lá não
// derruba a rota (inclusao.erro).
// Grupos opcionais = grupos de emissões por estado (a pessoa escolhe quais):
// lista do baileys-server (GET /config-cdv → config.estados, cache de 30 min).
// Se a leitura falhar, vale o nome do grupo: contém o nome de um estado ou uma
// sigla de UF solta (ex.: "Emissões MG", "Emissões · Minas Gerais").
const _ER_ESTADOS = ['acre', 'alagoas', 'amapa', 'amazonas', 'bahia', 'ceara', 'distrito federal', 'espirito santo', 'goias', 'maranhao',
  'mato grosso', 'mato grosso do sul', 'minas gerais', 'para', 'paraiba', 'parana', 'pernambuco', 'piaui', 'rio de janeiro',
  'rio grande do norte', 'rio grande do sul', 'rondonia', 'roraima', 'santa catarina', 'sao paulo', 'sergipe', 'tocantins'];
const _ER_UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
let _erEstados = null;
async function jidsGruposEstado(grupos) {
  if (!_erEstados || Date.now() - _erEstados.em > 30 * 60 * 1000) {
    try {
      const r = await fetch(`${BAILEYS_URL}/config-cdv`, { timeout: 15000, headers: cabecalhosBaileys(BAILEYS_URL) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.ok || !d.config || !Array.isArray(d.config.estados)) throw new Error(d.erro || ('HTTP ' + r.status));
      _erEstados = { em: Date.now(), jids: new Set(d.config.estados.map(e => e && e.jid).filter(Boolean)), fonte: 'baileys' };
    } catch (e) {
      console.warn('[entradas-retiradas] grupos por estado (usa o nome):', e.message);
      if (!_erEstados) _erEstados = { em: 0, jids: null, fonte: 'nome' };
    }
  }
  if (_erEstados.jids) return { jids: _erEstados.jids, fonte: _erEstados.fonte };
  const s = new Set();
  for (const g of (grupos || [])) {
    const nome = String(g.nome || '');
    const n = ' ' + nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ') + ' ';
    if (_ER_ESTADOS.some(e => n.includes(' ' + e + ' ')) || _ER_UFS.some(uf => new RegExp('(^|[^A-Za-z])' + uf + '([^A-Za-z]|$)').test(nome))) s.add(g.jid);
  }
  return { jids: s, fonte: 'nome' };
}
// Nome e validade das exceções por chave de telefone (telefone da própria
// exceção e, com e-mail, os telefones da Hubla desse e-mail).
function infoExcecoesPorChave(hubla, excecoes) {
  const agora = Date.now();
  const telsPorEmail = new Map();
  const addTel = (e, t) => { const k = hublaAuditoria.chaveTelefone(t); if (!e || !k) return; const l = telsPorEmail.get(e) || new Set(); l.add(k); telsPorEmail.set(e, l); };
  for (const a of Object.values((hubla && hubla.assinaturas) || {})) for (const k of hublaAuditoria.chavesDaAssinatura(a)) addTel(_emailNorm(a.email), k);
  for (const p of Object.values((hubla && hubla.acessosPorProduto) || {})) for (const [e, m] of Object.entries(p.membros || {})) addTel(_emailNorm(e), m && m.telefone);
  const out = new Map();
  for (const x of (excecoes || [])) {
    if (!x || !excecaoValida(x, agora)) continue;
    const ks = new Set(telsPorEmail.get(_emailNorm(x.email)) || []);
    const kt = hublaAuditoria.chaveTelefone(x.telefone); if (kt) ks.add(kt);
    const fim = _excFimMs(x.fim);
    for (const k of ks) if (!out.has(k)) out.set(k, { nome: x.nome || '', fim: fim === null ? null : new Date(fim).toISOString() });
  }
  return out;
}
async function lerInclusaoBaileys() {
  if (!process.env.CAMPANHAS_KEY) throw new Error('CAMPANHAS_KEY não configurada no proxy');
  const r = await fetch(`${BAILEYS_URL}/cdv/inclusao`, { timeout: 15000, headers: { 'X-CDV-Op': process.env.CAMPANHAS_KEY } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) throw new Error('baileys-server: ' + (d.erro || ('HTTP ' + r.status)));
  return d;
}
app.get('/hubla/entradas-retiradas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const lim = (v, min, max, pad) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : pad; };
  const dias = lim(req.query.dias, 1, 90, 14), vencer = lim(req.query.vencer, 1, 60, 7), removidosDias = lim(req.query.removidosDias, 1, 90, 30);
  const forcar = req.query.forcar === '1';
  try {
    // Inclusão (baileys) em paralelo com a leitura dos grupos; falha não derruba.
    const pInclusao = lerInclusaoBaileys().then(d => ({ d }), e => ({ erro: e.message }));
    const ins = await insumosAuditoriaGrupos({ forcar, rapido: true });
    const regras = hublaAss.gruposAcesso();
    const estados = await jidsGruposEstado(ins.bruto.grupos);
    const agora = Date.now();
    const er = hublaAuditoria.entradasRetiradas({ hubla: ins.hubla, grupos: ins.bruto.grupos, clientesConcierge: ins.clientes,
      gruposRegras: regras, excecoes: ins.excecoes, excecoesInfo: infoExcecoesPorChave(ins.hubla, ins.exc.excecoes),
      telefonesExtras: ins.telefonesExtras, balcao: ins.balcao, opcionais: estados.jids, diasEntrada: dias, diasVencer: vencer, agora });

    // Remoção pelo Tico: fila agora, carência e quem saiu.
    const aud = hublaAuditoria.auditar({ hubla: ins.hubla, grupos: ins.bruto.grupos, clientesConcierge: ins.clientes, telefonesExtras: ins.telefonesExtras,
      gruposRegras: regras, excecoes: ins.excecoes, balcao: ins.balcao, agora });
    const { estado, cfg } = await lerEstadoRemocao();
    let candidatos = [], erroCandidatos = null;
    try { candidatos = (await candidatosRemocaoAgora(estado, cfg, false, aud)).lista; } catch (e) { erroCandidatos = e.message; }
    const naFilaTico = new Set(candidatos.map(x => x.chave));
    const carencia = new Map();
    for (const d of (aud.detalhe || [])) {
      if (d.situacao !== 'vencido' || !d.mapeado || !d.chave || !d.telefone || naFilaTico.has(d.chave)) continue;
      if (d.diasDesdeVencimento === null || d.diasDesdeVencimento >= cfg.carenciaDias) continue;
      const x = carencia.get(d.chave) || { chave: d.chave, telefone: d.telefone, nome: d.nome, email: d.email, grupos: [], venceuEm: null, saiEm: null };
      x.grupos.push({ jid: d.jid, nome: d.grupo });
      if (d.venceuEm && (!x.venceuEm || new Date(d.venceuEm) > new Date(x.venceuEm))) x.venceuEm = d.venceuEm;
      carencia.set(d.chave, x);
    }
    const naCarencia = [...carencia.values()].map(x => Object.assign(x, {
      saiEm: x.venceuEm ? new Date(new Date(x.venceuEm).getTime() + cfg.carenciaDias * 86400e3).toISOString() : null }))
      .sort((a, b) => String(a.saiEm || '').localeCompare(String(b.saiEm || '')));
    const desde = agora - removidosDias * 86400e3;
    const removidos = (estado.historico || []).filter(h => h && h.em && new Date(h.em).getTime() >= desde).map(h => ({
      em: h.em, nome: h.nome || '', telefone: h.telefone || '', email: h.email || '', motivos: h.motivos || [], invasor: !!h.invasor,
      manual: !!h.manual, justificativa: h.justificativa || '', feitos: h.feitos || 0, erro: h.erro || null,
      grupos: (h.grupos || []).map(g => ({ jid: g.jid, nome: g.nome, estado: g.estado, por: g.por || null, detalhe: g.detalhe || null, motivo: g.motivo || null })) }));

    // Conversa e fila de inclusão (baileys), casadas pela chave do telefone.
    const inc = await pInclusao;
    const inclusao = { pausado: null, filaTotal: 0 };
    if (inc.erro) inclusao.erro = inc.erro;
    else {
      const d = inc.d;
      inclusao.pausado = d.pausado || null;
      inclusao.ativo = !(d.config && d.config.ativo === false);
      const fila = Array.isArray(d.fila) ? d.fila : [];
      inclusao.filaTotal = fila.length + (d.atual ? 1 : 0);
      const conv = new Map(), naFila = new Map(), bv = new Map();
      for (const x of (Array.isArray(d.conversas) ? d.conversas : [])) {
        const k = hublaAuditoria.chaveTelefone(x && x.telefone); if (!k) continue;
        const ant = conv.get(k);
        if (!ant || String(x.atualizadoEm || '') > String(ant.atualizadoEm || '')) conv.set(k, { etapa: x.etapa || null, atualizadoEm: x.atualizadoEm || null, conta: x.conta || null });
      }
      if (d.atual) { const k = hublaAuditoria.chaveTelefone(d.atual.telefone); if (k) naFila.set(k, { criadoEm: d.atual.criadoEm || null, posicao: 0, grupos: (d.atual.grupos || []).map(g => ({ jid: g.jid, nome: g.nome })) }); }
      fila.forEach((f, i) => { const k = hublaAuditoria.chaveTelefone(f && f.telefone); if (k && !naFila.has(k)) naFila.set(k, { criadoEm: f.criadoEm || null, posicao: i + 1, grupos: (f.grupos || []).map(g => ({ jid: g.jid, nome: g.nome })) }); });
      for (const b of (Array.isArray(d.boasVindasAgendadas) ? d.boasVindasAgendadas : [])) { const k = hublaAuditoria.chaveTelefone(b && b.telefone); if (k && !bv.has(k)) bv.set(k, b.quando || null); }
      for (const l of [...er.entradas, ...er.faltando]) {
        const k = (l.chaves || []).find(x => conv.has(x)); if (k) l.conversa = conv.get(k);
        const kf = (l.chaves || []).find(x => naFila.has(x)); if (kf) l.naFila = naFila.get(kf);
        const kb = (l.chaves || []).find(x => bv.has(x)); if (kb) l.boasVindasAgendada = bv.get(kb);
      }
    }
    res.json(Object.assign({ ok: true }, er, {
      geradoEm: new Date(agora).toISOString(), gruposLidosEm: new Date(ins.bruto.em).toISOString(),
      gruposAtualizando: !!ins.atualizando,
      hublaAtualizadoEm: (ins.hubla && ins.hubla.atualizadoEm) || null,
      parametros: { dias, vencer, removidosDias, forcar, gruposEstado: estados.fonte },
      remocao: { modo: cfg.modo, carenciaDias: cfg.carenciaDias, pausado: estado.pausado || null, candidatos, erroCandidatos, naCarencia, removidos },
      inclusao,
    }));
  } catch (err) {
    res.status(502).json({ ok: false, erro: err.message });
  }
});

// ── Remoção pelo Tico (desde 11/11/2026) ─────────────────────────────────────
// O Tico (tico-02/03/04…, nunca a principal) tira do grupo quem ficou com a
// assinatura inválida para aquele grupo. SÓ REMOÇÃO — ninguém é incluído.
// Quem sai (candidatosRemocao em hubla-grupos-auditoria.js): grupo com regra de
// grupos salva, pessoa com cadastro na Hubla, vencida há carenciaDias ou mais
// (ou "sem direito", se ligado) e, desde 11/11/2026, sem cadastro (se ligado,
// depois de esperaSemCadastroH horas desde que foi visto no grupo — `vistos`).
// Nunca: exceção do painel ou por telefone (excecoesTelefone), admin do CDV ou
// do grupo, cliente do concierge, número da casa, LID sem telefone, Grupo Operador.
// Ritmo: uma pessoa por rodada (20 min), só na janela, teto diário de remoções
// (cada grupo conta 1), 20–40 s entre grupos (baileys), rodízio entre ticos com
// teto por tico no baileys. Conta que cai ou limite do WhatsApp = pausa até o
// Davi retomar. Modos: off · sombra (só lista quem sairia) · on.
// Estado em grupos-remocao.json (repo de dados).
const GRUPOS_REMOCAO_PATH = 'grupos-remocao.json';
// Invasor (desde 12/11/2026, pedido do Davi: "quem invade sai imediatamente"):
// quem está num grupo com regra SEM cadastro (telefone não casa com Hubla nem
// concierge) ou, com incluirSemDireito, com cadastro mas sem oferta que dê o
// grupo. Com invasorImediato (padrão ligado) o invasor sai sem espera, fora da
// janela e fora do limiteDia: o baileys avisa cada entrada na hora
// (POST /hubla/grupos-remocao/entrada) e a rodada de 20 min pega o que escapar.
// Continuam valendo: modo (on/sombra/off), pausa, exceções/admins/concierge/
// casa e o teto diário POR TICO do baileys (proteção das contas).
const MOTIVOS_INVASOR = new Set(['sem_cadastro', 'sem_direito']);
const REMOCAO_PADRAO = { modo: 'sombra', carenciaDias: 3, limiteDia: 10, incluirSemDireito: false,
  incluirSemCadastro: false, esperaSemCadastroH: 24, janelaIni: 9, janelaFim: 20, invasorImediato: true,
  // Balcão (17/11/2026): quem está no grupo do Balcão sem verificação aprovada sai
  // (pendente de análise nunca sai). esperaVerificacaoH = 0 (padrão, decisão do
  // Davi): entra na fila de remoção na hora; quem ENTRA sem verificação sai na
  // hora, como o invasor.
  balcaoExigirVerificacao: true, esperaVerificacaoH: 0 };
function _remCfg(estado) {
  const c = Object.assign({}, REMOCAO_PADRAO, (estado && estado.config) || {});
  c.modo = ['off', 'sombra', 'on'].includes(c.modo) ? c.modo : 'sombra';
  c.carenciaDias = Math.max(0, Math.min(60, parseInt(c.carenciaDias, 10) || 0));
  c.limiteDia = Math.max(1, Math.min(40, parseInt(c.limiteDia, 10) || REMOCAO_PADRAO.limiteDia));
  c.incluirSemDireito = c.incluirSemDireito === true;
  c.incluirSemCadastro = c.incluirSemCadastro === true;
  c.esperaSemCadastroH = Math.max(1, Math.min(168, parseInt(c.esperaSemCadastroH, 10) || REMOCAO_PADRAO.esperaSemCadastroH));
  c.janelaIni = Math.max(0, Math.min(23, parseInt(c.janelaIni, 10) || REMOCAO_PADRAO.janelaIni));
  c.janelaFim = Math.max(c.janelaIni + 1, Math.min(24, parseInt(c.janelaFim, 10) || REMOCAO_PADRAO.janelaFim));
  c.invasorImediato = c.invasorImediato !== false;
  c.balcaoExigirVerificacao = c.balcaoExigirVerificacao !== false;
  const ev = parseInt(c.esperaVerificacaoH, 10);
  c.esperaVerificacaoH = Number.isFinite(ev) ? Math.max(0, Math.min(720, ev)) : REMOCAO_PADRAO.esperaVerificacaoH;
  return c;
}
function _diaSP(t = Date.now()) { return new Date(t - 3 * 3600e3).toISOString().slice(0, 10); }
function _horaSP(t = Date.now()) { return new Date(t - 3 * 3600e3).getUTCHours(); }
async function lerEstadoRemocao() {
  const { data, sha } = await ghGetJson(GRUPOS_REMOCAO_PATH, null);
  const e = data || {};
  e.historico = Array.isArray(e.historico) ? e.historico : [];
  e.excecoesTelefone = Array.isArray(e.excecoesTelefone) ? e.excecoesTelefone : [];
  e.vistos = e.vistos && typeof e.vistos === 'object' ? e.vistos : {};
  if (!e.hoje || e.hoje.dia !== _diaSP()) e.hoje = { dia: _diaSP(), remocoes: 0, pessoas: 0 };
  return { estado: e, sha, cfg: _remCfg(e) };
}
async function salvarEstadoRemocao(alterar, mensagem) {
  for (let t = 1; t <= 4; t++) {
    try {
      const { estado, sha } = await lerEstadoRemocao();
      alterar(estado);
      estado.historico = estado.historico.slice(0, 300);
      estado.atualizadoEm = new Date().toISOString();
      await ghPutJson(GRUPOS_REMOCAO_PATH, estado, sha, mensagem);
      return estado;
    } catch (e) {
      if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
      throw e;
    }
  }
}
// Candidatos agora, já sem quem foi tratado há pouco (24 h se saiu; 6 h se falhou).
// Invasor imediato: vale só para quem ENTROU depois que o recurso foi ligado
// (estado.invasorDesde; quem já estava nos grupos segue as regras antigas:
// incluirSemCadastro + espera + janela + limiteDia). Esse invasor sai sem espera
// e só fica de fora se a última tentativa com ele falhou há menos de 30 min.
function _ehInvasor(x) { return !!(x && x.invasorNovo); }
// audPronta (opcional, 17/12/2026): auditoria já montada por quem chama (Entradas e retiradas).
async function candidatosRemocaoAgora(estado, cfg, forcar, audPronta) {
  const aud = audPronta || await montarAuditoriaGrupos({ forcar: !!forcar });
  const agora = Date.now();
  const recentes = new Set(), falhouAgora = new Set();
  for (const h of (estado.historico || [])) {
    const idade = agora - new Date(h.em).getTime();
    if (h.chave && (idade < 6 * 3600e3 || (idade < 24 * 3600e3 && h.feitos > 0))) recentes.add(h.chave);
    if (h.chave && idade < 30 * 60e3 && !h.feitos) falhouAgora.add(h.chave);
  }
  const { vistos, mudou } = hublaAuditoria.atualizarVistos(aud, estado.vistos, agora);
  let novoDesde = null, inv = [];
  if (cfg.invasorImediato) {
    if (!estado.invasorDesde) novoDesde = new Date(agora).toISOString(); // quem está lá agora fica de fora (> estrito)
    const desde = new Date(estado.invasorDesde || novoDesde).getTime();
    inv = hublaAuditoria.candidatosRemocao(aud, Object.assign({}, cfg, { carenciaDias: 1e9, incluirSemDireito: false,
      incluirSemCadastro: true, esperaSemCadastroH: 0, balcaoExigirVerificacao: false, vistos, agora }))
      .map(x => Object.assign({}, x, { motivos: ['sem_cadastro'], invasorNovo: true,
        grupos: x.grupos.filter(g => g.vistoDesde && new Date(g.vistoDesde).getTime() > desde) }))
      .filter(x => x.grupos.length && !falhouAgora.has(x.chave));
  }
  const chavesInv = new Set(inv.map(x => x.chave));
  const normal = hublaAuditoria.candidatosRemocao(aud, Object.assign({}, cfg, { vistos, agora }))
    .filter(x => !recentes.has(x.chave) && !chavesInv.has(x.chave));
  return { lista: [...inv, ...normal], aud, vistos, vistosMudou: mudou, novoDesde };
}
let _remRodando = false;
async function cicloRemocaoGrupos({ manual = false } = {}) {
  if (_remRodando) return { ok: false, erro: 'rodada em andamento' };
  _remRodando = true;
  try {
    const { estado, cfg } = await lerEstadoRemocao();
    if (cfg.modo === 'off') return { ok: true, pulado: 'desligada' };
    if (estado.pausado) return { ok: true, pulado: 'pausada: ' + estado.pausado.motivo };
    const h = _horaSP();
    const foraJanela = h < cfg.janelaIni || h >= cfg.janelaFim;
    // Fora da janela só o invasor sai (com invasorImediato); vencido espera.
    if (foraJanela && !(cfg.invasorImediato && cfg.modo === 'on')) return { ok: true, pulado: 'fora da janela' };
    // Em sombra basta conferir de 2 em 2 h (cada conferência relê os grupos no WhatsApp).
    const ult = estado.ultimaRodada && new Date(estado.ultimaRodada.em).getTime();
    if (!manual && cfg.modo === 'sombra' && ult && Date.now() - ult < 2 * 3600e3) return { ok: true, pulado: 'sombra: conferida há pouco' };
    let { lista, aud, vistos, vistosMudou, novoDesde } = await candidatosRemocaoAgora(estado, cfg, false);
    if (foraJanela) lista = lista.filter(_ehInvasor);
    if (novoDesde) vistosMudou = true; // força gravar o marco do invasor imediato
    // Grava quando cada pessoa sem cadastro foi vista no grupo (conta a espera).
    const gravarVistos = e => { e.vistos = vistos; if (novoDesde && !e.invasorDesde) e.invasorDesde = novoDesde; };
    if (cfg.modo === 'sombra' || !lista.length) {
      await salvarEstadoRemocao(e => { gravarVistos(e); e.ultimaRodada = { em: new Date().toISOString(), modo: cfg.modo, candidatos: lista.length, acao: null }; },
        `grupos: remoção (${cfg.modo}) — ${lista.length} candidato(s)`);
      return { ok: true, modo: cfg.modo, candidatos: lista.length };
    }
    // limiteDia vale só para vencido/sem direito antigo; invasor (imediato) não conta.
    const resta = cfg.limiteDia - (estado.hoje.remocoes || 0);
    if (resta <= 0) lista = lista.filter(_ehInvasor);
    if (!lista.length) {
      if (vistosMudou) await salvarEstadoRemocao(gravarVistos, 'grupos: remoção — atualiza quem entrou sem cadastro');
      return { ok: true, pulado: 'teto do dia atingido' };
    }
    // Trava: o baileys-server precisa ter a remoção só pelos ticos (soTico). Sem
    // ela, a tarefa usaria qualquer conta admin, inclusive a principal.
    if (!(_gruposBrutos && _gruposBrutos.remocaoSoTico)) {
      await salvarEstadoRemocao(e => { gravarVistos(e); e.ultimaRodada = { em: new Date().toISOString(), modo: 'on', candidatos: lista.length, acao: null,
        aviso: 'o baileys-server ainda não tem a remoção só pelo Tico — ninguém foi removido' }; }, 'grupos: remoção aguardando o baileys-server');
      return { ok: true, pulado: 'baileys-server sem remoção só pelo Tico' };
    }
    // Último dia da carência: espera algumas horas pelo aviso de renovação.
    const alvo = await escolherAlvoRemocao(lista, aud, cfg);
    if (!alvo) {
      if (vistosMudou) await salvarEstadoRemocao(gravarVistos, 'grupos: remoção — atualiza quem entrou sem cadastro');
      return { ok: true, pulado: 'aguardando o aviso de último dia' };
    }
    const invasor = _ehInvasor(alvo);
    const grupos = invasor ? alvo.grupos : alvo.grupos.slice(0, Math.max(1, resta));
    const rem = await executarRemocaoTico({ alvo, grupos, invasor, total: lista.length, gravarVistos });
    if (rem && rem.removidos > 0) avisarRemovidoPorVencimento(alvo, aud, cfg).catch(e => console.warn('[renovacao] aviso de retirada:', e.message));
    return rem;
  } catch (err) {
    console.error('[remocao-grupos]', err.message);
    return { ok: false, erro: err.message };
  } finally {
    _remRodando = false;
  }
}
// Remove UMA pessoa dos grupos indicados pelo Tico (soTico) e grava o resultado.
// Usada pela rodada de 20 min, pela entrada na hora (invasor) e pela retirada
// manual (17/12/2026). Invasor não soma em hoje.remocoes (conta em
// hoje.invasores); retirada manual também não (conta em hoje.manuais), grava
// manual:true e a justificativa no histórico e não mexe em ultimaRodada (o modo
// sombra usa ultimaRodada para espaçar as conferências).
async function executarRemocaoTico({ alvo, grupos, invasor = false, total = 1, gravarVistos = () => {}, imediata = false, manual = false, justificativa = '' }) {
  {
    const telefone = String(alvo.telefone).replace(/\D/g, '');
    const rp = await fetch(`${BAILEYS_URL}/grupos-gestao/participante`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...BAILEYS_OP }, timeout: 30000,
      body: JSON.stringify({ acao: 'remove', telefone, jids: grupos.map(g => g.jid), soTico: true, origem: manual ? 'retirada-manual' : 'assinatura-invalida', operacao: 'cdv' }),
    });
    const dp = await rp.json().catch(() => ({}));
    if (rp.status === 409) return { ok: true, pulado: 'outra tarefa de grupos em andamento', ocupado: true };
    let tarefa = null, erro = null;
    if (!rp.ok || !dp.ok) erro = dp.erro || ('HTTP ' + rp.status);
    else {
      const ate = Date.now() + 20 * 60 * 1000;
      while (Date.now() < ate) {
        await new Promise(r => setTimeout(r, 10000));
        const rt = await fetch(`${BAILEYS_URL}/grupos-gestao/tarefa/${encodeURIComponent(dp.jobId)}`, { timeout: 15000, headers: BAILEYS_OP }).catch(() => null);
        const dt = rt ? await rt.json().catch(() => ({})) : {};
        if (dt.ok && dt.tarefa && dt.tarefa.estado !== 'rodando') { tarefa = dt.tarefa; break; }
        if (rt && rt.status === 404) { erro = 'o baileys-server reiniciou no meio da tarefa'; break; }
      }
      if (!tarefa && !erro) erro = 'tarefa não terminou em 20 min';
    }
    const resultados = (tarefa && tarefa.resultados) || [];
    const feitos = resultados.filter(r => r.estado === 'ok').length;
    const textoFalhas = [tarefa && tarefa.erro, ...resultados.filter(r => r.estado === 'falha').map(r => String(r.detalhe || ''))].join(' ');
    let pausar = null;
    if (/caiu/i.test(textoFalhas)) pausar = 'uma conta do Tico caiu durante a remoção';
    else if (/rate|overlimit|429|limite do whatsapp/i.test(textoFalhas)) pausar = 'o WhatsApp limitou as ações de grupo';
    const nomes = new Map(grupos.map(g => [g.jid, g]));
    await salvarEstadoRemocao(e => {
      gravarVistos(e);
      if (manual) e.hoje.manuais = (e.hoje.manuais || 0) + feitos;
      else if (invasor) e.hoje.invasores = (e.hoje.invasores || 0) + feitos;
      else e.hoje.remocoes = (e.hoje.remocoes || 0) + feitos;
      e.hoje.pessoas = (e.hoje.pessoas || 0) + (feitos ? 1 : 0);
      if (!manual) e.ultimaRodada = { em: new Date().toISOString(), modo: 'on', candidatos: total, acao: alvo.nome || alvo.telefone, imediata };
      e.historico.unshift(Object.assign({ em: new Date().toISOString(), chave: alvo.chave, telefone: alvo.telefone, nome: alvo.nome, email: alvo.email,
        motivos: alvo.motivos, invasor, imediata, feitos, erro: erro || (tarefa && tarefa.erro) || null,
        grupos: (resultados.length ? resultados : grupos.map(g => ({ jid: g.jid, nome: g.nome, estado: 'nao-tentado' }))).map(r => ({
          jid: r.jid, nome: r.nome || (nomes.get(r.jid) || {}).nome, estado: r.estado, por: r.por || null, detalhe: r.detalhe || null,
          motivo: (nomes.get(r.jid) || {}).motivo || null })) }, manual ? { manual: true, justificativa: String(justificativa || '').slice(0, 300) } : {}));
      if (pausar) e.pausado = { em: new Date().toISOString(), motivo: pausar };
    }, manual ? `grupos: retirada manual, Tico removeu ${feitos}` : `grupos: Tico removeu ${feitos} (${alvo.motivos.join('/')})`);
    if (feitos) _gruposBrutos = null; // relê os participantes na próxima rodada
    // Saiu do Balcão por falta de verificação (18/11/2026): o baileys manda no
    // privado o passo a passo para voltar (formulário → aprovação → pedir a
    // inclusão pela conversa). Best-effort: falha aqui não mexe na remoção.
    const saiuBalcao = resultados.filter(r => r.estado === 'ok' && (nomes.get(r.jid) || {}).motivo === 'nao_verificado');
    if (saiuBalcao.length && process.env.CAMPANHAS_KEY) {
      fetch(`${BAILEYS_URL}/cdv/balcao/aviso-removido`, {
        method: 'POST', timeout: 20000,
        headers: { 'Content-Type': 'application/json', 'X-CDV-Op': process.env.CAMPANHAS_KEY },
        body: JSON.stringify({ telefone, nome: alvo.nome || '', grupo: (nomes.get(saiuBalcao[0].jid) || {}).nome || saiuBalcao[0].nome || '',
          formulario: 'https://painel.clubedoviajante.com.br/balcao/' }),
      }).then(r => r.json().catch(() => ({}))).then(d => { if (d && d.ok === false) console.warn('[balcao] aviso ao removido: ' + (d.erro || '?')); })
        .catch(e => console.warn('[balcao] aviso ao removido falhou: ' + e.message));
    }
    console.log(`[remocao-grupos] ${manual ? 'MANUAL ' : invasor ? 'INVASOR ' : ''}${alvo.telefone}: ${feitos}/${grupos.length} removido(s)${imediata ? ' (na hora)' : ''}${erro ? ' — ' + erro : ''}${pausar ? ' — PAUSADA: ' + pausar : ''}`);
    return { ok: true, removidos: feitos, erro, pausado: pausar };
  }
}

// Entrada na hora (desde 12/11/2026): o baileys avisa quem entrou num grupo do
// CDV; se for invasor, o Tico tira na hora — sem espera, fora da janela e fora do
// limiteDia. Os avisos entram numa fila única (uma remoção por vez, como a
// rodada) e esperam a rodada/outra tarefa do baileys terminar (até ~15 min).
let _invFila = Promise.resolve();
async function removerInvasoresNaHora(jid, telefones) {
  // O baileys avisa entradas de todo grupo que não é do TSP: grupo sem regra de
  // grupos sai aqui, antes de qualquer leitura no GitHub.
  if (!hublaAss.gruposAcesso().mapeados.has(jid)) return { pulado: 'grupo sem regra' };
  const { estado, cfg } = await lerEstadoRemocao();
  if (cfg.modo === 'off' || !cfg.invasorImediato) return { pulado: 'desligado' };
  if (estado.pausado) { console.log('[invasor] pausada — ' + estado.pausado.motivo); return { pulado: 'pausada' }; }
  const bruto = await coletarGruposCdv(false);
  const g = (bruto.grupos || []).find(x => x.jid === jid);
  if (!g) return { pulado: 'grupo fora da conferência' };
  // Põe quem acabou de entrar na foto em cache do grupo (a foto tem até 10 min).
  // Número nosso (principal, ticos, camp-*/aviso-*) nunca entra como invasor: o
  // aviso do baileys não filtra a casa, e um tico novo entrando no grupo (fila
  // lenta de adesão) cairia como "sem cadastro".
  const casa = new Set((bruto.contas || []).map(n => hublaAuditoria.chaveTelefone(n)).filter(Boolean));
  for (const gg of (bruto.grupos || [])) for (const m of (gg.membros || [])) if (m.conta) { const k = hublaAuditoria.chaveTelefone(m.telefone); if (k) casa.add(k); }
  const chaves = new Set();
  for (const t of (telefones || [])) {
    const tel = String(t || '').replace(/\D/g, ''); const k = hublaAuditoria.chaveTelefone(tel);
    if (!k || casa.has(k)) continue; chaves.add(k);
    if (!g.membros.some(m => hublaAuditoria.chaveTelefone(m.telefone) === k)) g.membros.push({ id: tel + '@s.whatsapp.net', telefone: tel, admin: null, conta: null });
  }
  if (!chaves.size) return { pulado: 'sem telefone ou número da casa' };
  if (!casa.size) return { pulado: 'sem a lista de números da casa — fica para a rodada' };
  const aud = await montarAuditoriaGrupos({ forcar: false });
  const alvos = new Map();
  for (const d of (aud.detalhe || [])) {
    if (d.jid !== jid || !d.mapeado || !d.telefone || !chaves.has(d.chave)) continue;
    if (!(d.situacao === 'sem_cadastro' || (d.situacao === 'sem_direito' && cfg.incluirSemDireito)
      || (d.situacao === 'nao_verificado' && cfg.balcaoExigirVerificacao))) continue; // Balcão sem verificação: sai na hora
    alvos.set(d.chave, { chave: d.chave, telefone: d.telefone, nome: d.nome, email: d.email, motivos: [d.situacao],
      grupos: [{ jid, nome: d.grupo, motivo: d.situacao }] });
  }
  if (!alvos.size) return { invasores: 0 };
  if (cfg.modo !== 'on') { console.log(`[invasor] sombra: ${alvos.size} invasor(es) em ${g.nome} — ninguém removido`); return { sombra: alvos.size }; }
  if (!bruto.remocaoSoTico) return { pulado: 'baileys-server sem remoção só pelo Tico' };
  let removidos = 0;
  for (const alvo of alvos.values()) {
    for (let t = 0; t < 45; t++) {
      while (_remRodando) await new Promise(r => setTimeout(r, 5000));
      _remRodando = true;
      let r;
      try { r = await executarRemocaoTico({ alvo, grupos: alvo.grupos, invasor: true, imediata: true }); }
      finally { _remRodando = false; }
      if (r && r.ocupado) { await new Promise(res => setTimeout(res, 20000)); continue; }
      removidos += (r && r.removidos) || 0;
      if (r && r.pausado) return { removidos, pausado: r.pausado };
      break;
    }
  }
  if (removidos) _gruposBrutos = null;
  return { removidos };
}
app.post('/hubla/grupos-remocao/entrada', (req, res) => {
  if (!opAutorizado(req, res)) return;
  const jid = String((req.body || {}).jid || '').trim();
  const telefones = Array.isArray((req.body || {}).telefones) ? req.body.telefones.slice(0, 50) : [];
  if (!jid.endsWith('@g.us') || !telefones.length) return res.status(400).json({ ok: false, erro: 'informe jid e telefones' });
  res.status(202).json({ ok: true });
  _invFila = _invFila.then(() => removerInvasoresNaHora(jid, telefones))
    .then(r => { if (r && (r.removidos || r.sombra)) console.log('[invasor] ' + jid + ' →', JSON.stringify(r)); })
    .catch(e => console.error('[invasor]', e.message));
});
setTimeout(() => cicloRemocaoGrupos().catch(() => {}), 4 * 60 * 1000);
setInterval(() => cicloRemocaoGrupos().catch(() => {}), 20 * 60 * 1000);

// ── Avisos de renovação (desde 28/12/2026) ───────────────────────────────────
// Quem está vencido e ainda na carência da remoção recebe uma mensagem por dia no
// privado com o link de pagamento, e mais uma quando o Tico o tira por vencimento.
// Regras, textos e controle do que já saiu: renovacao-avisos.js (funções puras).
// Quem envia é o baileys-server (POST /cdv/renovacao/aviso). Modos: off · sombra
// (padrão, só lista) · on. Estado em renovacao-avisos.json (repo de dados).
const RENOVACAO_AVISOS_PATH = 'renovacao-avisos.json';
let _avisosEstado = null;                    // { em, estado }: última leitura, para a rodada da remoção
let _avisosUltimo = { em: null, previstos: [], motivo: null };
let _avisosRodando = false;
// Trava em memória: aviso que saiu (ou está saindo) não se repete mesmo que a
// gravação do estado falhe. Chave 'ref|dia' ou 'ref|removido'.
const _avisosFeitos = new Set();
async function lerEstadoAvisos() {
  const { data, sha } = await ghGetJson(RENOVACAO_AVISOS_PATH, null);
  const estado = renovacaoAvisos.virarODia(renovacaoAvisos.normalizarEstado(data), Date.now());
  _avisosEstado = { em: Date.now(), estado };
  return { estado, sha };
}
async function salvarEstadoAvisos(alterar, mensagem) {
  for (let t = 1; t <= 4; t++) {
    try {
      const { estado, sha } = await lerEstadoAvisos();
      alterar(estado);
      renovacaoAvisos.podar(estado, Date.now());
      estado.atualizadoEm = new Date().toISOString();
      await ghPutJson(RENOVACAO_AVISOS_PATH, estado, sha, mensagem);
      return estado;
    } catch (e) {
      if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
      throw e;
    }
  }
}
// Uma tentativa de envio. `parar` = motivo para encerrar a rodada sem contar falha.
async function enviarAvisoRenovacao(cand, tipo, link, carenciaDias) {
  let r;
  try {
    r = await fetch(`${BAILEYS_URL}/cdv/renovacao/aviso`, {
      method: 'POST', timeout: 30000, headers: { 'Content-Type': 'application/json', ...BAILEYS_OP },
      body: JSON.stringify({ telefone: String(cand.telefone).replace(/\D/g, ''), nome: cand.nome || '', tipo: 'renovacao-cdv', ref: cand.ref,
        texto: renovacaoAvisos.textoAviso(tipo, { nome: cand.nome, link, venceuEm: cand.venceuEm, carenciaDias }) }),
    });
  } catch (e) {
    // Sem resposta no prazo a mensagem pode ter saído: conta como falha (máx. 3),
    // senão a pessoa receberia a mesma mensagem a cada rodada.
    if (e.type === 'request-timeout') return { ok: false, erro: 'sem resposta em 30 s (a mensagem pode ter saído)' };
    return { parar: 'servidor do WhatsApp fora do ar' };
  }
  if (r.status === 404) return { parar: 'servidor do WhatsApp ainda sem a rota de aviso' };
  if (r.status === 409) return { parar: 'nenhum número do WhatsApp conectado' };
  const d = await r.json().catch(() => ({}));
  if (r.ok && d.ok === true) return { ok: true, conta: d.conta || null };
  return { ok: false, erro: d.erro || ('HTTP ' + r.status) };
}
// Mesma conta para a rodada e para a tela: auditoria atual dos grupos (cache de
// 10 min) e o prazo da remoção (grupos-remocao.json).
async function previstosRenovacao(estado, forcar) {
  const carenciaDias = (await lerEstadoRemocao()).cfg.carenciaDias;
  const aud = await montarAuditoriaGrupos({ forcar: !!forcar });
  return Object.assign({ carenciaDias }, renovacaoAvisos.pendentes(estado, renovacaoAvisos.candidatosAviso(aud, { carenciaDias, agora: Date.now() })));
}
async function cicloAvisosRenovacao({ forcar = false } = {}) {
  if (_avisosRodando) return { ok: false, erro: 'rodada em andamento' };
  _avisosRodando = true;
  let previstos = _avisosUltimo.previstos, enviados = 0, modo = null;
  const fim = motivo => {
    _avisosUltimo = { em: new Date().toISOString(), previstos, motivo };
    return { ok: true, modo, previstos: previstos.length, enviados, motivo };
  };
  try {
    let { estado } = await lerEstadoAvisos();
    modo = estado.config.modo;
    if (modo === 'off') { previstos = []; return fim('desligado'); }
    const h = renovacaoAvisos.horaSP(Date.now());
    if (!forcar && (h < estado.config.janelaIni || h >= estado.config.janelaFim)) return fim('fora da janela');
    const p = await previstosRenovacao(estado, false);
    previstos = p.todos;
    if (modo === 'sombra') {
      console.log(`[renovacao] sombra: ${p.aEnviar.length} pessoa(s) receberiam o aviso hoje`);
      return fim('sombra: nada é enviado');
    }
    const fila = p.aEnviar.filter(c => !_avisosFeitos.has(c.ref + '|' + c.dia));
    let motivo = null, tentativas = 0;
    for (const cand of fila) {
      if (tentativas >= estado.config.porCiclo) break;
      if (tentativas) {
        await new Promise(r => setTimeout(r, 20000 + Math.floor(Math.random() * 20000)));
        // Desligado na tela durante a espera, ou o dia virou: para aqui.
        ({ estado } = await lerEstadoAvisos());
        if (estado.config.modo !== 'on') { motivo = 'desligado durante a rodada'; break; }
        if (renovacaoAvisos.diasCorridosSP(cand.venceuEm, Date.now()) !== cand.dia) break;
      }
      if (estado.hoje.enviados >= estado.config.limiteDia) { motivo = 'limite do dia atingido'; break; }
      const feito = cand.ref + '|' + cand.dia;
      const r = await enviarAvisoRenovacao(cand, cand.tipo, estado.config.link, p.carenciaDias);
      if (r.parar) { motivo = r.parar; break; }
      tentativas++;
      if (r.ok) {
        _avisosFeitos.add(feito); enviados++;
        Object.assign(cand, { situacao: 'enviado_hoje', enviadoEm: new Date().toISOString() });
      }
      console.log(`[renovacao] …${String(cand.telefone).slice(-4)}: aviso do dia ${cand.dia} ${r.ok ? 'enviado' : 'falhou — ' + String(r.erro).replace(/\d{6,}/g, '…')}`);
      estado = await salvarEstadoAvisos(e => renovacaoAvisos.marcarEnvio(e, cand, { ok: r.ok, erro: r.erro, conta: r.conta, agora: Date.now() }),
        `renovação: aviso ${r.ok ? 'enviado' : 'com falha'}`);
    }
    return fim(motivo);
  } catch (err) {
    console.error('[renovacao]', err.message);
    fim(err.message);
    return { ok: false, modo, previstos: previstos.length, enviados, erro: err.message, motivo: err.message };
  } finally {
    _avisosRodando = false;
  }
}
// Vencimento (o mais recente entre os grupos do candidato) e produtos da pessoa.
function _vencimentoDoAlvo(alvo, aud) {
  let venceuEm = null;
  for (const g of (alvo.grupos || [])) if (g.venceuEm && (!venceuEm || new Date(g.venceuEm) > new Date(venceuEm))) venceuEm = g.venceuEm;
  const produtos = [...new Set(((aud && aud.detalhe) || []).filter(d => d.chave === alvo.chave && d.situacao === 'vencido').flatMap(d => d.produtos || []))];
  return { chave: alvo.chave, telefone: alvo.telefone, nome: alvo.nome, venceuEm, produtos, ref: renovacaoAvisos.refDe(alvo.chave, venceuEm) };
}
const _soVencido = x => !_ehInvasor(x) && (x.motivos || []).length > 0 && x.motivos.every(m => m === 'vencido');
// Próximo da fila da remoção, pulando quem está no último dia e ainda espera o
// aviso (seguraRemocao). Qualquer erro aqui = remoção como sempre foi (o primeiro).
async function escolherAlvoRemocao(lista, aud, cfg) {
  try {
    if (!_soVencido(lista[0])) return lista[0];
    if (!_avisosEstado || Date.now() - _avisosEstado.em > 5 * 60 * 1000) await lerEstadoAvisos();
    const estado = _avisosEstado.estado, agora = Date.now();
    return lista.find(x => !(_soVencido(x) && renovacaoAvisos.seguraRemocao(estado, _vencimentoDoAlvo(x, aud), { carenciaDias: cfg.carenciaDias, agora }))) || null;
  } catch (e) {
    console.warn('[renovacao] espera do aviso ignorada:', e.message);
    return lista[0];
  }
}
// Depois da remoção por vencimento da rodada automática: diz como voltar.
async function avisarRemovidoPorVencimento(alvo, aud, cfg) {
  if (!_soVencido(alvo)) return;
  const v = _vencimentoDoAlvo(alvo, aud);
  const { estado } = await lerEstadoAvisos();
  const feito = v.ref + '|removido';
  if (!renovacaoAvisos.deveAvisarRemocao(estado, v) || _avisosFeitos.has(feito)) return;
  _avisosFeitos.add(feito);
  const r = await enviarAvisoRenovacao(v, 'removido', estado.config.link, cfg.carenciaDias);
  if (r.parar) { console.warn('[renovacao] aviso de retirada não saiu: ' + r.parar); return; }
  console.log(`[renovacao] …${String(v.telefone).slice(-4)}: aviso de retirada ${r.ok ? 'enviado' : 'falhou'}`);
  await salvarEstadoAvisos(e => renovacaoAvisos.marcarEnvio(e, v, { ok: r.ok, erro: r.erro, conta: r.conta, agora: Date.now(), tipo: 'removido' }),
    `renovação: aviso de retirada ${r.ok ? 'enviado' : 'com falha'}`);
}
// Meio minuto depois da remoção, para reaproveitar a mesma leitura dos grupos.
setTimeout(() => cicloAvisosRenovacao().catch(() => {}), 4.5 * 60 * 1000);
setInterval(() => cicloAvisosRenovacao().catch(() => {}), 20 * 60 * 1000);

app.get('/hubla/renovacao-avisos', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { estado } = await lerEstadoAvisos();
    let previstos = [], carenciaDias = null, erro;
    try {
      const p = await previstosRenovacao(estado, req.query.forcar === '1');
      carenciaDias = p.carenciaDias;
      previstos = p.todos.map(({ telefone, nome, venceuEm, dia, ultimoDia, tipo, produtos, grupos, situacao, enviadoEm }) =>
        ({ telefone, nome, venceuEm, dia, ultimoDia, tipo, produtos, grupos, situacao, enviadoEm }));
    } catch (e) { erro = 'não consegui ler os grupos: ' + e.message; }
    if (carenciaDias === null) carenciaDias = await lerEstadoRemocao().then(x => x.cfg.carenciaDias, () => REMOCAO_PADRAO.carenciaDias);
    res.json({ ok: true, config: { ...estado.config, carenciaDias }, hoje: estado.hoje, previstos, historico: estado.historico.slice(0, 100),
      textos: renovacaoAvisos.modelosDeTexto(estado.config, carenciaDias), ultimoCiclo: { em: _avisosUltimo.em, motivo: _avisosUltimo.motivo }, erro });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
app.post('/hubla/renovacao-avisos/config', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const e = await salvarEstadoAvisos(est => { est.config = renovacaoAvisos.normalizarConfig(req.body, est.config); }, 'renovação: configuração dos avisos');
    console.log(`[renovacao] config: modo ${e.config.modo}, limite ${e.config.limiteDia}/dia`);
    res.json({ ok: true, config: e.config });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
app.post('/hubla/renovacao-avisos/rodar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  if (res.locals.isDevMode) return res.json({ ok: true, modo: 'dev', previstos: 0, enviados: 0, motivo: 'modo dev: não roda' });
  res.json(await cicloAvisosRenovacao({ forcar: true }));
});

app.get('/hubla/grupos-remocao', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { estado, cfg } = await lerEstadoRemocao();
    let candidatos = null, erroPrevia = null;
    if (req.query.previa !== '0') {
      try { candidatos = (await candidatosRemocaoAgora(estado, cfg, req.query.forcar === '1')).lista; }
      catch (e) { erroPrevia = e.message; }
    }
    res.json({ ok: true, config: cfg, pausado: estado.pausado || null, hoje: estado.hoje, ultimaRodada: estado.ultimaRodada || null,
      gruposComRegra: hublaAss.gruposAcesso().mapeados.size, rodando: _remRodando,
      historico: estado.historico.slice(0, 60), candidatos, erroPrevia,
      excecoesTelefone: (await lerExcecoesPainel().catch(() => ({ excecoes: estado.excecoesTelefone }))).excecoes.filter(x => x.telefone), semCadastroVistos: Object.keys(estado.vistos || {}).length });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
app.post('/hubla/grupos-remocao/config', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const b = req.body || {};
    const e = await salvarEstadoRemocao(est => {
      const atual = _remCfg(est);
      const novo = Object.assign({}, atual);
      for (const k of ['modo', 'carenciaDias', 'limiteDia', 'incluirSemDireito', 'incluirSemCadastro', 'esperaSemCadastroH', 'janelaIni', 'janelaFim',
        'balcaoExigirVerificacao', 'esperaVerificacaoH']) if (b[k] !== undefined) novo[k] = b[k];
      est.config = _remCfg({ config: novo });
    }, 'grupos: configuração da remoção pelo Tico');
    console.log('[remocao-grupos] config:', JSON.stringify(e.config));
    res.json({ ok: true, config: e.config });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
app.post('/hubla/grupos-remocao/retomar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    await salvarEstadoRemocao(e => { delete e.pausado; }, 'grupos: retoma a remoção pelo Tico');
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Exceção de grupo por telefone (quem não tem cadastro na Hubla e deve ficar).
// Body { telefone, nome?, justificativa } para incluir; { telefone, remover:true } para tirar.
app.post('/hubla/grupos-remocao/excecao', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const b = req.body || {};
    const tel = String(b.telefone || '').replace(/\D/g, '');
    const k = hublaAuditoria.chaveTelefone(tel);
    if (!k || tel.length < 10) return res.status(400).json({ ok: false, erro: 'telefone inválido' });
    const just = String(b.justificativa || '').trim().slice(0, 300);
    if (!b.remover && !just) return res.status(400).json({ ok: false, erro: 'justificativa obrigatória' });
    // Desde 12/11/2026 grava na lista única de Exceções (sem oferta = todos os grupos).
    const agora = new Date().toISOString();
    await salvarExcecoes(lista => {
      const idx = lista.findIndex(x => x.telefone && hublaAuditoria.chaveTelefone(x.telefone) === k);
      if (b.remover) { if (idx < 0) return false; lista.splice(idx, 1); return; }
      if (idx >= 0) { Object.assign(lista[idx], { justificativa: just, atualizadoEm: agora }); return; }
      lista.push({ id: _excId(), nome: String(b.nome || '').trim().slice(0, 120), email: '', telefone: tel, ofertaId: '', ofertaNome: '', produtoId: '', produtoNome: '',
        fim: '', justificativa: just, criadoEm: agora, atualizadoEm: agora });
    }, b.remover ? 'exceções: remove (grupos)' : 'exceções: não remover dos grupos');
    await tirarExcecaoTelefoneAntiga(k);
    const { excecoes } = await lerExcecoesPainel();
    res.json({ ok: true, excecoesTelefone: excecoes.filter(x => x.telefone) });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Roda uma rodada agora (fora da espera de 20 min; respeita modo, pausa e teto).
app.post('/hubla/grupos-remocao/rodar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  res.json(await cicloRemocaoGrupos({ manual: true }));
});

// Retirada manual (desde 17/12/2026): o operador tira UM contato dos grupos do
// clube pela visão Entradas e retiradas do gestor. É pedido explícito: vale em
// qualquer modo (on, sombra, off), fora da janela e fora do limiteDia, mas
// respeita a pausa e só roda pelos ticos (soTico). Grupo em que a pessoa é admin
// e número da casa ficam de fora (hublaAuditoria.gruposDoContato). Entra na
// mesma fila dos invasores (_invFila), uma remoção por vez. Não bloqueia a volta:
// quem tem assinatura ativa pode pedir a inclusão de novo pela conversa do tico.
// POST {telefone} = prévia (não grava nada); {telefone, jids?, confirmar:true,
// justificativa?} = enfileira (202 {id}); GET /manual/:id = andamento.
const _remManuais = new Map(); // id → registro (memória; some quando o proxy reinicia)
function _remManualGuardar(reg) {
  _remManuais.set(reg.id, reg);
  while (_remManuais.size > 50) _remManuais.delete(_remManuais.keys().next().value);
}
function _emailDoContato(hubla, chave) {
  for (const a of Object.values((hubla && hubla.assinaturas) || {})) {
    if (a && a.email && hublaAuditoria.chavesDaAssinatura(a).includes(chave)) return _emailNorm(a.email);
  }
  for (const p of Object.values((hubla && hubla.acessosPorProduto) || {})) {
    for (const [em, m] of Object.entries(p.membros || {})) if (m && hublaAuditoria.chaveTelefone(m.telefone) === chave) return _emailNorm(em);
  }
  return '';
}
async function _rodarRetiradaManual(reg, alvo, grupos, justificativa) {
  try {
    for (let t = 0; t < 45; t++) {
      while (_remRodando) await new Promise(r => setTimeout(r, 5000));
      // A pausa pode ter chegado enquanto esperava a vez.
      const { estado } = await lerEstadoRemocao();
      if (estado.pausado) { reg.estado = 'erro'; reg.erro = 'a remoção pelo Tico foi pausada antes da vez desta retirada (' + estado.pausado.motivo + ')'; return; }
      if (_remRodando) { t--; continue; }
      _remRodando = true; reg.estado = 'rodando';
      let r;
      try { r = await executarRemocaoTico({ alvo, grupos, manual: true, justificativa }); }
      finally { _remRodando = false; }
      if (r && r.ocupado) { reg.estado = 'fila'; await new Promise(res => setTimeout(res, 20000)); continue; }
      reg.removidos = (r && r.removidos) || 0; reg.erro = (r && r.erro) || null; reg.pausado = (r && r.pausado) || null;
      reg.estado = reg.erro && !reg.removidos ? 'erro' : 'feito';
      reg.terminouEm = new Date().toISOString();
      return;
    }
    reg.estado = 'erro'; reg.erro = 'o baileys-server ficou ocupado com outra tarefa de grupos por 15 min; tente de novo';
  } catch (e) {
    reg.estado = 'erro'; reg.erro = e.message;
  } finally {
    if (!reg.terminouEm) reg.terminouEm = new Date().toISOString();
  }
}
app.post('/hubla/grupos-remocao/manual', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const b = req.body || {};
    const tel0 = String(b.telefone || '').replace(/\D/g, '');
    if (!hublaAuditoria.chaveTelefone(tel0) || tel0.length < 10) return res.status(400).json({ ok: false, erro: 'telefone inválido: informe com DDD (ex.: 55 31 99999-8888)' });
    const bruto = await coletarGruposCdv(false);
    const gc = hublaAuditoria.gruposDoContato(bruto, tel0);
    if (!gc.ok) return res.status(400).json({ ok: false, erro: gc.erro, casa: !!gc.casa });
    const { telefone, chave, grupos } = gc;
    const { estado } = await lerEstadoRemocao();
    const pausado = estado.pausado || null;
    // Pessoa: nome, e-mail e situação (mesmas regras da inclusão). Falha não impede.
    const pessoa = { nome: '', email: '', situacao: null };
    const situacoes = new Set();
    try {
      const di = await direitoInclusao({ telefone });
      pessoa.nome = di.nome || ''; pessoa.situacao = di.situacao || null;
      if (di.encontrado && di.situacao) situacoes.add(di.situacao);
      const porJid = new Map((di.grupos || []).map(g => [g.jid, g]));
      for (const g of grupos) {
        const d = porJid.get(g.jid); if (!d) continue;
        g.direito = !!d.direito; g.situacao = d.situacao;
        situacoes.add(d.situacao);
      }
    } catch (e) { console.warn('[retirada-manual] direito:', e.message); }
    try { const { data: hubla } = await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}); pessoa.email = _emailDoContato(hubla, chave); }
    catch (e) { console.warn('[retirada-manual] e-mail:', e.message); }
    if (!pessoa.nome) {
      const h = (estado.historico || []).find(x => x && x.chave === chave && x.nome);
      if (h) pessoa.nome = h.nome;
    }
    const avisos = [];
    if (situacoes.has('ativo')) avisos.push('tem assinatura ativa: pode voltar pelo link de inclusão');
    if (situacoes.has('concierge')) avisos.push('é cliente do concierge');
    if (situacoes.has('excecao')) avisos.push('está nas Exceções (tem direito aos grupos por exceção)');
    if (pausado) avisos.push('a remoção pelo Tico está pausada (' + (pausado.motivo || 'sem motivo') + '): retome em Grupos × acesso antes de retirar');
    if (!bruto.remocaoSoTico) avisos.push('o baileys-server está sem a remoção só pelo Tico: ninguém sai até isso voltar');
    const gruposLidosEm = new Date(bruto.em).toISOString();
    if (b.confirmar !== true) {
      return res.json({ ok: true, previa: true, telefone, chave, pessoa, grupos, avisos, gruposLidosEm, pausado, remocaoSoTico: !!bruto.remocaoSoTico });
    }
    const pedidos = Array.isArray(b.jids) ? new Set(b.jids.map(String)) : null;
    const alvo = grupos.filter(g => g.podeRemover && (!pedidos || pedidos.has(g.jid)));
    if (!alvo.length) return res.status(409).json({ ok: false, erro: grupos.length ? 'nenhum grupo para retirar (os marcados não podem ser retirados pelo Tico)' : 'esse número não está em nenhum grupo do clube' });
    if (pausado) return res.status(409).json({ ok: false, erro: 'a remoção pelo Tico está pausada (' + (pausado.motivo || 'sem motivo') + '): retome em Grupos × acesso e tente de novo' });
    if (!bruto.remocaoSoTico) return res.status(409).json({ ok: false, erro: 'o baileys-server está sem a remoção só pelo Tico: ninguém sai até isso voltar' });
    if ([..._remManuais.values()].some(x => x.chave === chave && (x.estado === 'fila' || x.estado === 'rodando')))
      return res.status(409).json({ ok: false, erro: 'já há uma retirada desse número na fila do Tico' });
    const justificativa = String(b.justificativa || '').trim().slice(0, 300);
    const reg = { id: 'rm-' + Date.now().toString(36), chave, telefone, nome: pessoa.nome, criadoEm: new Date().toISOString(), estado: 'fila',
      removidos: 0, erro: null, pausado: null, justificativa, grupos: alvo.map(g => ({ jid: g.jid, nome: g.nome })) };
    while (_remManuais.has(reg.id)) reg.id += 'x';
    _remManualGuardar(reg);
    res.status(202).json({ ok: true, id: reg.id, grupos: alvo.length });
    const alvoTico = { chave, telefone, nome: pessoa.nome, email: pessoa.email, motivos: ['manual'] };
    _invFila = _invFila.then(() => _rodarRetiradaManual(reg, alvoTico, alvo.map(g => ({ jid: g.jid, nome: g.nome, motivo: 'manual' })), justificativa))
      .then(() => console.log('[retirada-manual] ' + reg.id + ' → ' + reg.estado + ' (' + reg.removidos + ' removido(s))'))
      .catch(e => console.error('[retirada-manual]', e.message));
  } catch (err) {
    res.status(502).json({ ok: false, erro: err.message });
  }
});
app.get('/hubla/grupos-remocao/manual/:id', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const reg = _remManuais.get(String(req.params.id || ''));
  if (!reg) return res.status(404).json({ ok: false, erro: 'retirada não encontrada: o proxy reiniciou; veja o resultado em Retirados' });
  const out = Object.assign({ ok: true }, reg);
  if (reg.estado === 'feito' || reg.estado === 'erro') {
    try {
      const { estado } = await lerEstadoRemocao();
      const desde = new Date(reg.criadoEm).getTime();
      const h = (estado.historico || []).find(x => x && x.manual && x.chave === reg.chave && new Date(x.em).getTime() >= desde);
      if (h) out.resultados = (h.grupos || []).map(g => ({ jid: g.jid, nome: g.nome, estado: g.estado, por: g.por || null, detalhe: g.detalhe || null }));
    } catch (e) { out.erroResultados = e.message; }
  }
  res.json(out);
});

// ── Exceções e retirada de acesso ao painel (desde 11/11/2026) ──────────────
// painel-excecoes.json (repo de dados) = quem fica com acesso ao painel mesmo
// sem assinatura vigente, com a justificativa. A retirada só desativa quem está,
// AGORA, ativo em membros.json sem assinatura vigente/teste/vitalícia de oferta
// do painel, sem acesso ativo na Hubla, sem outro acesso válido e fora das
// exceções e dos admins — o mesmo critério de "Ativos no painel sem assinatura
// vigente", recalculado na hora (nunca confia numa lista vinda do navegador).
const PAINEL_EXCECOES_PATH = 'painel-excecoes.json';
// Desde 12/11/2026 a exceção é uma lista só (visão "Exceções" do gestor): cada
// item = {id, nome, email?, telefone?, ofertaId?, ofertaNome, produtoId,
// produtoNome, fim? (AAAA-MM-DD, vale até o fim do dia em SP), justificativa}.
// Com oferta, a pessoa ganha o que a oferta dá nas Regras de acesso: painel se a
// regra for "libera" (ou "prazo" com data de fim) e os grupos marcados nela.
// Sem oferta (exceções antigas, e as "Não remover" do Tico sem oferta) = acesso
// total: painel (com e-mail) e todos os grupos, como antes.
// As exceções antigas por telefone (grupos-remocao.json → excecoesTelefone)
// entram na lista com id "tel:<chave>" até serem editadas ou removidas.
function _excId() { return 'exc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function _excFimMs(fim) { return /^\d{4}-\d{2}-\d{2}$/.test(String(fim || '')) ? new Date(fim + 'T23:59:59-03:00').getTime() : null; }
function excecaoValida(x, agora = Date.now()) { const f = _excFimMs(x && x.fim); return f === null || f >= agora; }
function excecaoTemOferta(x) { return !!(x && (x.ofertaId || x.ofertaNome)); }
function excecaoRegra(x) { return excecaoTemOferta(x) ? hublaAss.regraAcesso(x.produtoId || '', x.produtoNome || '', x.ofertaNome || '', x.ofertaId || '') : null; }
// A exceção dá o painel agora?
function excecaoDaPainel(x, agora = Date.now()) {
  if (!x || !x.email || !excecaoValida(x, agora)) return false;
  if (!excecaoTemOferta(x)) return true;
  const r = excecaoRegra(x);
  return r === 'libera' || (r === 'prazo' && !!x.fim);
}
async function lerExcecoesPainel() {
  const [{ data, sha }, rem] = await Promise.all([ghGetJson(PAINEL_EXCECOES_PATH, { excecoes: [] }),
    ghGetJson(GRUPOS_REMOCAO_PATH, null).catch(() => ({ data: null }))]);
  const proprias = (Array.isArray(data && data.excecoes) ? data.excecoes : []).map(x => Object.assign({}, x, { id: x.id || ('e:' + _emailNorm(x.email)), origem: 'excecoes' }));
  const chaves = new Set(proprias.map(x => hublaAuditoria.chaveTelefone(x.telefone)).filter(Boolean));
  const antigas = [];
  for (const x of ((rem.data && Array.isArray(rem.data.excecoesTelefone)) ? rem.data.excecoesTelefone : [])) {
    const k = hublaAuditoria.chaveTelefone(x && x.telefone);
    if (!k || chaves.has(k)) continue;
    chaves.add(k);
    antigas.push({ id: 'tel:' + k, telefone: String(x.telefone || '').replace(/\D/g, ''), nome: x.nome || '', justificativa: x.justificativa || '', criadoEm: x.criadoEm || null, origem: 'telefone' });
  }
  const excecoes = proprias.concat(antigas);
  const agora = Date.now();
  // mapa = e-mails com exceção que dá o painel AGORA (sem-assinatura, retirada, webhook)
  const mapa = new Map(excecoes.filter(x => excecaoDaPainel(x, agora)).map(x => [_emailNorm(x.email), x]));
  const ajustes = (Array.isArray(data && data.ajustes) ? data.ajustes : []).filter(a => a && a.emailHubla);
  return { excecoes, proprias, mapa, ajustes, sha, data: data || { excecoes: [] } };
}
// ── Ajustes de cadastro (desde 12/11/2026) ──
// Quem TEM assinatura na Hubla, mas usa outro e-mail no painel ou outro telefone
// nos grupos. Não é exceção: vale enquanto a assinatura da Hubla valer, com as
// mesmas regras (oferta, prazo, grupos). Ficam em painel-excecoes.json → ajustes
// = [{id, nome, emailHubla, emailPainel?, telefone?, justificativa?, criadoEm, atualizadoEm}].
// - painel: emailPainel herda a situação de emailHubla (sem-assinatura, webhook espelha
//   ativação/desativação em membros.json);
// - grupos: os registros de emailHubla contam também no telefone novo (auditoria).
function ajusteAliasPainel(ajustes) {
  const m = new Map();
  for (const a of (ajustes || [])) if (a.emailPainel && _emailNorm(a.emailPainel) !== _emailNorm(a.emailHubla)) m.set(_emailNorm(a.emailPainel), _emailNorm(a.emailHubla));
  return m;
}
function ajusteTelefones(ajustes) {
  const m = new Map();
  for (const a of (ajustes || [])) {
    if (!a.telefone) continue;
    const e = _emailNorm(a.emailHubla); const l = m.get(e) || []; l.push(String(a.telefone)); m.set(e, l);
  }
  return m;
}
// O e-mail (da Hubla) dá o painel agora? Mesmo critério de "sem assinatura vigente".
function emailHublaDaPainel(base, email, membro, agora = Date.now()) {
  const e = _emailNorm(email); const b = base || {};
  for (const a of Object.values(b.assinaturas || {})) {
    if (!a || _emailNorm(a.email) !== e || !hublaAss.assinaturaLiberaPainel(a, agora)) continue;
    const { situacao } = hublaAss.calcularSituacao(a, agora);
    if (situacao === 'vigente' || situacao === 'teste' || situacao === 'vitalicio') return true;
  }
  if (hublaAss.membroAtivo((b.acessos || {})[e], agora)) return true;
  return !!hublaAss.outroAcessoPainel(b, e, null, membro || null, agora);
}
async function salvarAjustes(alterar, mensagem) {
  for (let t = 1; t <= 4; t++) {
    try {
      const { data, sha } = await ghGetJson(PAINEL_EXCECOES_PATH, { excecoes: [] });
      const lista = (Array.isArray(data && data.ajustes) ? data.ajustes : []).map(x => Object.assign({}, x));
      if (alterar(lista) === false) return lista;
      lista.sort((a, z) => String(a.nome || a.emailHubla).localeCompare(String(z.nome || z.emailHubla), 'pt-BR'));
      await ghPutJson(PAINEL_EXCECOES_PATH, Object.assign({}, data || {}, { atualizadoEm: new Date().toISOString(), ajustes: lista }), sha, mensagem);
      return lista;
    } catch (e) {
      if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
      throw e;
    }
  }
}
// Grava painel-excecoes.json (só as próprias; as antigas por telefone ficam no
// grupos-remocao.json até serem movidas). alterar(lista) muda a lista no lugar.
async function salvarExcecoes(alterar, mensagem) {
  for (let t = 1; t <= 4; t++) {
    try {
      const { data, sha } = await ghGetJson(PAINEL_EXCECOES_PATH, { excecoes: [] });
      const lista = (Array.isArray(data && data.excecoes) ? data.excecoes : []).map(x => Object.assign({}, x));
      const r = alterar(lista);
      if (r === false) return lista;
      lista.sort((a, z) => String(a.nome || a.email || a.telefone || '').localeCompare(String(z.nome || z.email || z.telefone || ''), 'pt-BR'));
      await ghPutJson(PAINEL_EXCECOES_PATH, Object.assign({}, data || {}, { atualizadoEm: new Date().toISOString(), excecoes: lista }), sha, mensagem);
      return lista;
    } catch (e) {
      if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
      throw e;
    }
  }
}
async function tirarExcecaoTelefoneAntiga(chave) {
  if (!chave) return;
  await salvarEstadoRemocao(est => {
    est.excecoesTelefone = est.excecoesTelefone.filter(x => hublaAuditoria.chaveTelefone(x.telefone) !== chave);
  }, 'grupos: exceção por telefone movida para Exceções');
}
// Ofertas para o seletor da tela de Exceções (ordem alfabética produto · oferta).
function ofertasParaExcecao(base) {
  const g = hublaAss.gruposAcesso();
  return Object.values(_ofertasDaBase(base || {})).filter(o => !o.produtoExcluido).map(o => ({
    ofertaId: o.ofertaId, ofertaNome: o.ofertaNome, produtoId: o.produtoId, produtoNome: o.produtoNome, arquivada: !!o.arquivada,
    regra: hublaAss.regraAcesso(o.produtoId, o.produtoNome, o.ofertaNome, o.ofertaId),
    grupos: g.porOferta.has(o.ofertaId) ? [...g.porOferta.get(o.ofertaId)] : [],
  })).sort((a, z) => (a.produtoNome + ' · ' + a.ofertaNome).localeCompare(z.produtoNome + ' · ' + z.ofertaNome, 'pt-BR'));
}
function _emailNorm(e) { return String(e || '').toLowerCase().trim(); }
async function painelSemAssinatura() {
  const [{ data: mdata, sha: msha }, { data: base }, exc] = await Promise.all([
    ghGetJson(MEMBROS_PATH, { membros: [] }),
    ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}),
    lerExcecoesPainel(),
  ]);
  const agora = Date.now();
  const b = base || {};
  const vigentes = new Set();
  for (const a of Object.values(b.assinaturas || {})) {
    if (!a || !hublaAss.assinaturaLiberaPainel(a, agora) || !a.email) continue;
    const { situacao } = hublaAss.calcularSituacao(a, agora);
    if (situacao === 'vigente' || situacao === 'teste' || situacao === 'vitalicio') vigentes.add(_emailNorm(a.email));
  }
  // Cliente do concierge com contrato vigente (pago fora da Hubla) mantém o painel.
  try {
    const cl = (await getConciergeFile('clientes.json')).content || [];
    for (const x of (Array.isArray(cl) ? cl : [])) if (x && x.email && fimContratoConcierge(x) >= agora) vigentes.add(_emailNorm(x.email));
  } catch (e) { /* sem concierge, segue */ }
  const admins = new Set(ADMIN_EMAILS.map(_emailNorm));
  const alias = ajusteAliasPainel(exc.ajustes);
  const membrosLista = (mdata && mdata.membros) || [];
  const porEmailM = new Map(membrosLista.map(m => [_emailNorm(m && m.email), m]));
  const lista = [];
  for (const m of membrosLista) {
    if (!m || m.status !== 'ativo' || !m.email) continue;
    const e0 = _emailNorm(m.email);
    // Ajuste de cadastro: o e-mail do painel vale pela assinatura do e-mail da Hubla.
    const e = alias.get(e0) || e0;
    const mRef = e === e0 ? m : (porEmailM.get(e) || m);
    if (vigentes.has(e)) continue;
    if (hublaAss.membroAtivo((b.acessos || {})[e], agora)) continue;
    const outro = hublaAss.outroAcessoPainel(b, e, null, mRef, agora);
    if (outro) continue;
    const x = exc.mapa.get(e0);
    lista.push({
      email: e0, emailHubla: e !== e0 ? e : undefined, nome: hublaAss.nomeProprio(m.nome || ''), ativadoEm: m.ativadoEm || m.adicionadoEm || null,
      produtos: (m.produtos || []).map(p => p && (p.oferta || p.produtoNome)).filter(Boolean),
      admin: admins.has(e), excecao: x ? { justificativa: x.justificativa || '', criadoEm: x.criadoEm || null } : null,
    });
  }
  lista.sort((a, z) => a.email.localeCompare(z.email));
  return { lista, membros: mdata, sha: msha, excecoes: exc.excecoes, baseAtualizadaEm: b.atualizadoEm || null,
    ultimaSincronizacao: (b.sincronizacao && (b.sincronizacao.ultimaEm || b.sincronizacao.membrosEm)) || null };
}
app.get('/hubla/painel/sem-assinatura', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const r = await painelSemAssinatura();
    res.json({ ok: true, total: r.lista.length, retirar: r.lista.filter(p => !p.excecao && !p.admin).length,
      baseAtualizadaEm: r.baseAtualizadaEm, ultimaSincronizacao: r.ultimaSincronizacao, pessoas: r.lista });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
app.get('/hubla/painel/excecoes', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const [{ excecoes }, { data: md }, { data: base }] = await Promise.all([lerExcecoesPainel(),
      ghGetJson(MEMBROS_PATH, { membros: [] }), ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})]);
    const porEmail = new Map(((md && md.membros) || []).map(m => [_emailNorm(m.email), m]));
    const agora = Date.now();
    let grupos = [];
    try { grupos = await listaGruposCdv(); } catch (e) { /* sem baileys, segue sem nomes */ }
    res.json({ ok: true, ofertas: ofertasParaExcecao(base), grupos, excecoes: excecoes.map(x => {
      const m = x.email ? porEmail.get(_emailNorm(x.email)) : null;
      return Object.assign({}, x, { nome: hublaAss.nomeProprio(x.nome), nomeMembro: hublaAss.nomeProprio((m && m.nome) || ''), statusPainel: !x.email ? 'sem_email' : (m ? m.status : 'sem_cadastro'),
        valida: excecaoValida(x, agora), regra: excecaoRegra(x), daPainel: excecaoDaPainel(x, agora),
        grupos: excecaoTemOferta(x) ? (hublaAss.gruposAcesso().porOferta.get(x.ofertaId) ? [...hublaAss.gruposAcesso().porOferta.get(x.ofertaId)] : []) : null });
    }) });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// {id?, nome, email?, telefone?, ofertaId?, fim?, justificativa} — inclui ou
// atualiza (por id; sem id, pelo e-mail ou pelo telefone). E-mail ou telefone é
// obrigatório. Se a exceção dá o painel e a pessoa está inativa em membros.json,
// reativa (ou cria).
app.post('/hubla/painel/excecoes', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const email = _emailNorm(b.email);
  const telefone = String(b.telefone || '').replace(/\D/g, '');
  const chave = telefone ? hublaAuditoria.chaveTelefone(telefone) : null;
  const justificativa = String(b.justificativa || '').trim().slice(0, 500);
  const nome = hublaAss.nomeProprio(String(b.nome || '').trim().slice(0, 120));
  const fim = String(b.fim || '').trim();
  const idPedido = String(b.id || '').trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, erro: 'e-mail inválido' });
  if (telefone && telefone.length < 10) return res.status(400).json({ ok: false, erro: 'telefone inválido (DDD + número)' });
  if (!email && !telefone) return res.status(400).json({ ok: false, erro: 'informe o e-mail ou o telefone' });
  if (!justificativa) return res.status(400).json({ ok: false, erro: 'justificativa obrigatória' });
  if (fim && _excFimMs(fim) === null) return res.status(400).json({ ok: false, erro: 'data de fim inválida' });
  try {
    let oferta = null;
    if (b.ofertaId) {
      const { data: base } = await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {});
      oferta = _ofertasDaBase(base || {})[String(b.ofertaId)];
      if (!oferta) return res.status(400).json({ ok: false, erro: 'oferta não encontrada na Hubla' });
    }
    const agora = new Date().toISOString();
    let salvo = null;
    await salvarExcecoes(lista => {
      let idx = -1;
      if (idPedido && !idPedido.startsWith('tel:')) idx = lista.findIndex(x => (x.id || ('e:' + _emailNorm(x.email))) === idPedido);
      if (idx < 0 && email) idx = lista.findIndex(x => x.email && _emailNorm(x.email) === email);
      if (idx < 0 && chave) idx = lista.findIndex(x => x.telefone && hublaAuditoria.chaveTelefone(x.telefone) === chave);
      const ant = idx >= 0 ? lista[idx] : null;
      const novo = { id: (ant && ant.id) || _excId(), nome: nome || (ant && ant.nome) || '', email: email || '', telefone,
        ofertaId: oferta ? oferta.ofertaId : '', ofertaNome: oferta ? oferta.ofertaNome : '', produtoId: oferta ? oferta.produtoId : '', produtoNome: oferta ? oferta.produtoNome : '',
        fim: fim || '', justificativa, criadoEm: (ant && ant.criadoEm) || agora, atualizadoEm: agora };
      // Balcão sem o formulário de verificação (desde 17/11/2026): só com a marca explícita.
      const flagBalcao = b.balcaoSemVerificacao === undefined ? !!(ant && ant.balcaoSemVerificacao) : !!b.balcaoSemVerificacao;
      if (flagBalcao) novo.balcaoSemVerificacao = true;
      if (idx >= 0) lista[idx] = novo; else lista.push(novo);
      salvo = novo;
    }, 'exceções: inclui/atualiza');
    // Era uma exceção antiga por telefone? Sai do grupos-remocao.json.
    if (idPedido.startsWith('tel:')) await tirarExcecaoTelefoneAntiga(idPedido.slice(4));
    else if (chave) await tirarExcecaoTelefoneAntiga(chave).catch(() => {});
    // Garante o acesso no painel quando a exceção dá o painel.
    let reativado = false, criado = false;
    if (excecaoDaPainel(salvo)) {
      for (let t = 1; t <= 4; t++) {
        try {
          const ag = new Date().toISOString();
          const { data, sha } = await ghGetJson(MEMBROS_PATH, { membros: [] });
          const membros = (data && data.membros) || [];
          const m = membros.find(x => _emailNorm(x.email) === email);
          if (m && m.status === 'ativo') break;
          if (m) { m.status = 'ativo'; m.ativadoEm = ag; m.atualizadoEm = ag; m.origem = m.origem || 'excecao'; delete m.removidoEm; delete m.removidoMotivo; reativado = true; }
          else { membros.push({ nome, email, status: 'ativo', produtos: [], adicionadoEm: ag, ativadoEm: ag, atualizadoEm: ag, origem: 'excecao' }); criado = true; }
          await ghPutJson(MEMBROS_PATH, Object.assign({}, data, { atualizadoEm: ag, total: membros.filter(x => x.status === 'ativo').length, membros }), sha, 'painel: exceção ativa acesso');
          _membrosAtivos.prod.ts = 0;
          break;
        } catch (e) {
          if (t < 4 && String(e.message).includes('but expected')) { reativado = criado = false; await new Promise(r => setTimeout(r, t * 400)); continue; }
          throw e;
        }
      }
    }
    res.json({ ok: true, excecao: salvo, daPainel: excecaoDaPainel(salvo), reativado, criado });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// {id} (ou {email}, compatibilidade). Não retira o acesso agora: a pessoa volta a
// aparecer em "sem assinatura vigente" / Grupos × acesso se não tiver assinatura.
app.post('/hubla/painel/excecoes/excluir', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const id = String((req.body && req.body.id) || '').trim();
  const email = _emailNorm(req.body && req.body.email);
  try {
    if (id.startsWith('tel:')) { await tirarExcecaoTelefoneAntiga(id.slice(4)); return res.json({ ok: true, id, removida: true }); }
    let removida = false;
    await salvarExcecoes(lista => {
      const antes = lista.length;
      for (let i = lista.length - 1; i >= 0; i--) {
        const x = lista[i];
        if ((id && (x.id || ('e:' + _emailNorm(x.email))) === id) || (!id && email && _emailNorm(x.email) === email)) lista.splice(i, 1);
      }
      removida = lista.length !== antes;
      return removida ? undefined : false;
    }, 'exceções: remove');
    res.json({ ok: true, id: id || email, removida });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// ── Ajustes de cadastro: rotas (X-CDV-Op) ──
app.get('/hubla/painel/ajustes', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const [exc, { data: md }, { data: base }] = await Promise.all([lerExcecoesPainel(),
      ghGetJson(MEMBROS_PATH, { membros: [] }), ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})]);
    const porEmail = new Map(((md && md.membros) || []).map(m => [_emailNorm(m.email), m]));
    const agora = Date.now();
    res.json({ ok: true, ajustes: exc.ajustes.map(a => {
      const eh = _emailNorm(a.emailHubla), ep = _emailNorm(a.emailPainel);
      const ativas = Object.values((base && base.assinaturas) || {}).filter(s => s && _emailNorm(s.email) === eh).map(s => {
        const { situacao, fim } = hublaAss.calcularSituacao(s, agora);
        return { ofertaNome: s.ofertaNome || '', produtoNome: s.produtoNome || '', situacao, fim: fim || null, liberaPainel: hublaAss.assinaturaLiberaPainel(s, agora) };
      }).filter(s => s.situacao === 'vigente' || s.situacao === 'teste' || s.situacao === 'vitalicio');
      const mp = ep ? porEmail.get(ep) : null;
      return Object.assign({}, a, { nome: hublaAss.nomeProprio(a.nome || (porEmail.get(eh) || {}).nome || ''), assinaturasAtivas: ativas,
        daPainel: emailHublaDaPainel(base, eh, porEmail.get(eh), agora), statusPainel: ep ? (mp ? mp.status : 'sem_cadastro') : null,
        emailHublaNaBase: Object.values((base && base.assinaturas) || {}).some(s => s && _emailNorm(s.email) === eh) || !!((base && base.acessos) || {})[eh] });
    }) });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// {id?, nome?, emailHubla, emailPainel?, telefone?, justificativa?}. Se o e-mail da
// Hubla dá o painel agora, ativa (ou cria) o e-mail do painel em membros.json.
app.post('/hubla/painel/ajustes', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const b = req.body || {};
  const emailHubla = _emailNorm(b.emailHubla), emailPainel = _emailNorm(b.emailPainel);
  const telefone = String(b.telefone || '').replace(/\D/g, '');
  const valido = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  if (!valido(emailHubla)) return res.status(400).json({ ok: false, erro: 'e-mail da Hubla inválido' });
  if (emailPainel && !valido(emailPainel)) return res.status(400).json({ ok: false, erro: 'e-mail do painel inválido' });
  if (emailPainel === emailHubla) return res.status(400).json({ ok: false, erro: 'o e-mail do painel é igual ao da Hubla' });
  if (telefone && telefone.length < 10) return res.status(400).json({ ok: false, erro: 'telefone inválido (DDD + número)' });
  if (!emailPainel && !telefone) return res.status(400).json({ ok: false, erro: 'informe o e-mail do painel ou o telefone novo' });
  try {
    const exc = await lerExcecoesPainel();
    const outro = exc.ajustes.find(a => a.emailPainel && _emailNorm(a.emailPainel) === emailPainel && _emailNorm(a.emailHubla) !== emailHubla && a.id !== b.id);
    if (emailPainel && outro) return res.status(400).json({ ok: false, erro: 'esse e-mail do painel já está ajustado para ' + outro.emailHubla });
    const agora = new Date().toISOString();
    let salvo = null;
    await salvarAjustes(lista => {
      let idx = b.id ? lista.findIndex(x => x.id === b.id) : -1;
      if (idx < 0) idx = lista.findIndex(x => _emailNorm(x.emailHubla) === emailHubla);
      const ant = idx >= 0 ? lista[idx] : null;
      salvo = { id: (ant && ant.id) || ('aj-' + Date.now().toString(36)), nome: hublaAss.nomeProprio(String(b.nome || (ant && ant.nome) || '').trim().slice(0, 120)),
        emailHubla, emailPainel, telefone: telefone ? (telefone.length <= 11 ? '55' + telefone : telefone) : '',
        justificativa: String(b.justificativa || '').trim().slice(0, 300), criadoEm: (ant && ant.criadoEm) || agora, atualizadoEm: agora };
      if (idx >= 0) lista[idx] = salvo; else lista.push(salvo);
    }, 'ajustes: inclui/atualiza');
    // Ativa o e-mail do painel se a assinatura da Hubla dá o painel agora.
    let ativado = false, daPainel = false;
    if (emailPainel) {
      for (let t = 1; t <= 4; t++) {
        try {
          const ag = new Date().toISOString();
          const [{ data, sha }, { data: base }] = await Promise.all([ghGetJson(MEMBROS_PATH, { membros: [] }), ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})]);
          const membros = (data && data.membros) || [];
          const hub = membros.find(x => _emailNorm(x.email) === emailHubla);
          daPainel = emailHublaDaPainel(base, emailHubla, hub, Date.now());
          if (!daPainel) break;
          let m = membros.find(x => _emailNorm(x.email) === emailPainel);
          if (m && m.status === 'ativo' && m.emailHubla === emailHubla) break;
          if (!m) { m = { nome: salvo.nome || (hub && hub.nome) || '', email: emailPainel, status: 'ativo', produtos: [], adicionadoEm: ag, ativadoEm: ag, origem: 'ajuste' }; membros.push(m); }
          else if (m.status !== 'ativo') { m.status = 'ativo'; m.ativadoEm = ag; delete m.removidoEm; delete m.removidoMotivo; }
          m.emailHubla = emailHubla; m.produtos = ((hub && hub.produtos) || m.produtos || []).slice(); m.atualizadoEm = ag;
          await ghPutJson(MEMBROS_PATH, Object.assign({}, data, { atualizadoEm: ag, total: membros.filter(x => x.status === 'ativo').length, membros }), sha, 'painel: ajuste de cadastro ativa e-mail');
          _membrosAtivos.prod.ts = 0; ativado = true;
          break;
        } catch (e) {
          if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
          throw e;
        }
      }
    }
    res.json({ ok: true, ajuste: salvo, daPainel, ativado });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// {id}. Não desativa agora: o e-mail do painel passa a aparecer em "sem assinatura vigente".
app.post('/hubla/painel/ajustes/excluir', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const id = String((req.body && req.body.id) || '');
  try {
    let removido = false;
    await salvarAjustes(lista => { const i = lista.findIndex(x => x.id === id); if (i < 0) return false; lista.splice(i, 1); removido = true; }, 'ajustes: remove');
    res.json({ ok: true, removido });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});

// {emails:[...]} — desativa só quem está na lista E continua sem assinatura
// vigente pelo critério acima (exceções e admins nunca saem).
app.post('/hubla/painel/retirar-acesso', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const pedidos = new Set(((req.body && req.body.emails) || []).map(_emailNorm).filter(Boolean));
  if (!pedidos.size) return res.status(400).json({ ok: false, erro: 'nenhum e-mail' });
  try {
    for (let t = 1; t <= 4; t++) {
      try {
        const r = await painelSemAssinatura();
        const alvo = new Set(r.lista.filter(p => !p.excecao && !p.admin && pedidos.has(p.email)).map(p => p.email));
        const agora = new Date().toISOString();
        const membros = (r.membros && r.membros.membros) || [];
        const removidos = [];
        for (const m of membros) {
          const e = _emailNorm(m && m.email);
          if (!alvo.has(e) || m.status !== 'ativo') continue;
          m.status = 'inativo'; m.removidoEm = agora; m.atualizadoEm = agora; m.removidoMotivo = 'sem_assinatura_vigente';
          removidos.push(e);
        }
        const ignorados = [...pedidos].filter(e => !removidos.includes(e));
        if (removidos.length) {
          await ghPutJson(MEMBROS_PATH, Object.assign({}, r.membros, { atualizadoEm: agora, total: membros.filter(x => x.status === 'ativo').length, membros }),
            r.sha, `painel: retira acesso de ${removidos.length} sem assinatura vigente`);
          _membrosAtivos.prod.ts = 0; // a sessão de quem saiu cai na próxima chamada
        }
        console.log(`[painel-acesso] retirado de ${removidos.length}; ignorados ${ignorados.length}`);
        return res.json({ ok: true, removidos, ignorados });
      } catch (e) {
        if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
        throw e;
      }
    }
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});

// ── Regras de acesso ao painel (desde 11/11/2026) ───────────────────────────
// Gestão global: TODAS as ofertas de TODOS os produtos da Hubla aparecem, e o
// Davi escolhe em cada uma libera / só com prazo / não libera. O proxy aplica a
// regra em todo lugar que decide painel (webhook, sem-assinatura, outro acesso).
const _situacaoAtiva = s => s === 'vigente' || s === 'teste' || s === 'vitalicio';
function _ofertasDaBase(base) {
  const out = {};
  for (const [id, o] of Object.entries((base && base.ofertas) || {})) {
    if (!o || o.ehProduto) continue;
    out[id] = { ofertaId: id, ofertaNome: o.nome || '', produtoId: o.produtoId || '', produtoNome: o.produtoNome || '', arquivada: !!o.arquivada };
  }
  // Ofertas que só aparecem em assinaturas (removidas da Hubla ou sem id no catálogo).
  for (const a of Object.values((base && base.assinaturas) || {})) {
    if (!a || !a.ofertaId || out[a.ofertaId]) continue;
    out[a.ofertaId] = { ofertaId: a.ofertaId, ofertaNome: a.ofertaNome || '', produtoId: a.produtoId || '', produtoNome: a.produtoNome || '(sem produto)', arquivada: false, soEmAssinaturas: true };
  }
  // Produto excluído na Hubla: a oferta continua (histórico e regra), o gestor esconde.
  for (const o of Object.values(out)) o.produtoExcluido = hublaAss.produtoExcluidoNaHubla(base, o.produtoId, o.produtoNome === '(sem produto)' ? '' : o.produtoNome);
  return out;
}
// Por e-mail: as assinaturas ativas (vigente/teste/vitalício) que liberam o
// painel com o índice de regras dado (null = regras de fábrica).
function _liberadosPorEmail(base, regras, agora) {
  const out = new Map();
  for (const a of Object.values((base && base.assinaturas) || {})) {
    if (!a || !a.email) continue;
    const { situacao } = hublaAss.calcularSituacao(a, agora, regras && regras.tempos);
    if (!_situacaoAtiva(situacao)) continue;
    if (!hublaAss.assinaturaLiberaPainel(a, agora, regras)) continue;
    const e = _emailNorm(a.email);
    const x = out.get(e) || { email: e, nome: a.nome || '', telefone: a.telefone || '', ofertas: [], assinaturas: [] };
    if (!x.nome && a.nome) x.nome = a.nome;
    const rot = (a.produtoNome ? a.produtoNome + ' · ' : '') + (a.ofertaNome || '');
    if (!x.ofertas.includes(rot)) x.ofertas.push(rot);
    x.assinaturas.push({ id: a.id, ofertaId: a.ofertaId, produtoId: a.produtoId, produtoNome: a.produtoNome, ofertaNome: a.ofertaNome });
    out.set(e, x);
  }
  return out;
}
// {ofertas:{id: regra | {regra, grupos:[jid]}}}. Sem `grupos` no pedido, ficam
// os grupos já salvos da oferta (salvas = ofertas do arquivo atual).
function _normalizarRegrasPedidas(corpo, ofertasBase, salvas) {
  const pedido = (corpo && corpo.ofertas) || {};
  const ofertas = {};
  for (const [id, regra] of Object.entries(pedido)) {
    const r = typeof regra === 'string' ? regra : (regra && regra.regra);
    if (!hublaAss.REGRAS_ACESSO.includes(r)) continue;
    const o = ofertasBase[id];
    if (!o) continue; // só ofertas conhecidas
    let grupos = regra && typeof regra === 'object' && Array.isArray(regra.grupos) ? regra.grupos
      : ((salvas && salvas[id] && salvas[id].grupos) || []);
    grupos = gruposSemAposentados([...new Set(grupos.map(String).filter(j => /@g\.us$/.test(j)))]).sort();
    ofertas[id] = { regra: r, produtoId: o.produtoId, produtoNome: o.produtoNome, ofertaNome: o.ofertaNome };
    if (grupos.length) ofertas[id].grupos = grupos;
    // Tempo de acesso (13/11/2026). Sem `tempo` no pedido, fica o salvo.
    const tPedido = regra && typeof regra === 'object' && 'tempo' in regra ? regra.tempo : (salvas && salvas[id] && salvas[id].tempo);
    const t = hublaAss.normalizarTempo(tPedido);
    if (t) ofertas[id].tempo = t;
  }
  return ofertas;
}
app.get('/hubla/regras-acesso', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const [{ data: base }, regrasArq, { data: mdata }, gruposCdv] = await Promise.all([
      ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}),
      carregarRegrasAcesso(),
      ghGetJson(MEMBROS_PATH, { membros: [] }),
      listaGruposCdv(),
    ]);
    const agora = Date.now();
    const ofertas = _ofertasDaBase(base);
    const salvas = (regrasArq && regrasArq.data && regrasArq.data.ofertas) || {};
    const ativosPainel = new Set(((mdata && mdata.membros) || []).filter(m => m && m.status === 'ativo').map(m => _emailNorm(m.email)));
    const cont = {};
    for (const a of Object.values((base && base.assinaturas) || {})) {
      if (!a || !a.ofertaId || !ofertas[a.ofertaId]) continue;
      const c = cont[a.ofertaId] = cont[a.ofertaId] || { total: 0, ativas: new Set(), vitalicias: new Set(), vitConcedidas: new Set(), noPainel: new Set() };
      c.total++;
      // Tempo que a Hubla deu às compras pagas desta oferta (sugestão no gestor).
      if (a.tipo !== 'free' && (Number(a.faturasPagas) > 0 || a.ultimoPagamento)) {
        const h = c.hubla = c.hubla || {};
        let k;
        if (a.tipo === 'recurring') k = 'ciclo:' + (Number(a.cicloMeses) || 0);
        else {
          const sh = hublaAss.calcularSituacao(a, agora, new Map());
          if (sh.situacao === 'vitalicio') k = 'vitalicio';
          else {
            const b = Date.parse(a.ultimoPagamento || a.ativadaEm || a.inicio || ''), f = Date.parse(sh.fim || '');
            k = (isNaN(b) || isNaN(f)) ? null : 'meses:' + Math.max(0, Math.round((f - b) / (30.44 * 864e5)));
          }
        }
        if (k) h[k] = (h[k] || 0) + 1;
      }
      const { situacao } = hublaAss.calcularSituacao(a, agora);
      if (!_situacaoAtiva(situacao) || !a.email) continue;
      const e = _emailNorm(a.email);
      c.ativas.add(e);
      if (situacao === 'vitalicio') {
        c.vitalicias.add(e);
        if (hublaAss.origemVitalicio(a, situacao) === 'concedido') c.vitConcedidas.add(e);
      }
      if (ativosPainel.has(e)) c.noPainel.add(e);
    }
    const lista = Object.values(ofertas).map(o => {
      const c = cont[o.ofertaId] || { total: 0, ativas: new Set(), vitalicias: new Set(), vitConcedidas: new Set(), noPainel: new Set() };
      const padrao = hublaAss.regraPadraoAcesso(o.produtoId, o.produtoNome, o.ofertaNome);
      return Object.assign({}, o, {
        regraPadrao: padrao,
        regraSalva: (salvas[o.ofertaId] && salvas[o.ofertaId].regra) || null,
        regra: hublaAss.regraAcesso(o.produtoId, o.produtoNome, o.ofertaNome, o.ofertaId),
        grupos: gruposSemAposentados((salvas[o.ofertaId] && salvas[o.ofertaId].grupos) || []),
        tempo: (salvas[o.ofertaId] && hublaAss.normalizarTempo(salvas[o.ofertaId].tempo)) || null,
        tempoHubla: c.hubla || {},
        assinaturas: c.total, pessoasAtivas: c.ativas.size, vitalicias: c.vitalicias.size, vitaliciasConcedidas: c.vitConcedidas.size, ativasNoPainel: c.noPainel.size,
      });
    });
    lista.sort((a, z) => a.produtoNome.localeCompare(z.produtoNome, 'pt-BR') || a.ofertaNome.localeCompare(z.ofertaNome, 'pt-BR'));
    res.json({ ok: true, regrasSalvas: !!(regrasArq && regrasArq.data), atualizadoEm: (regrasArq && regrasArq.data && regrasArq.data.atualizadoEm) || null,
      baseAtualizadaEm: (base && base.atualizadoEm) || null, ofertas: lista,
      // Produtos do clube primeiro (rótulo do papel), depois o resto (estados).
      grupos: gruposCdv.filter(g => !hublaAuditoria.grupoIgnorado(g.nome))
        .map(g => { const p = papelDoGrupo(g.jid); return p ? Object.assign({}, g, { papel: p.id, papelRotulo: p.rotulo }) : g; })
        .sort((a, z) => (a.papel ? 0 : 1) - (z.papel ? 0 : 1)
          || String(a.papelRotulo || a.nome).localeCompare(String(z.papelRotulo || z.nome), 'pt-BR')),
      gruposIgnorados: gruposCdv.filter(g => hublaAuditoria.grupoIgnorado(g.nome)).map(g => g.nome) });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Grupos do Clube: GET devolve papéis, aposentados e os grupos do CDV para escolher.
app.get('/hubla/grupos-clube', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const gc = await carregarGruposClube(true);
    const grupos = (await _listaGruposCdvBruta()).sort((a, z) => String(a.nome).localeCompare(String(z.nome), 'pt-BR'));
    res.json({ ok: true, papeis: gc.papeis, aposentados: gc.aposentados, atualizadoEm: gc.atualizadoEm, rotulos: PAPEIS_CLUBE, grupos });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// POST {papeis:{<papel>: jid}, trocas?:[{de, para}]}. Papel que mudou de grupo
// aposenta o antigo (substituto = o novo); `trocas` cobre grupo que não é papel
// (ex.: Networking → Comunidade). As ofertas das Regras de acesso que davam o
// grupo antigo passam a dar o novo. Grupo escolhido de novo deixa de ser aposentado.
app.post('/hubla/grupos-clube', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const ehJid = j => /^[0-9-]+@g\.us$/.test(String(j || ''));
    const pedido = (req.body && req.body.papeis) || {};
    const nomes = new Map((await _listaGruposCdvBruta()).map(g => [g.jid, g.nome]));
    let resultado = null;
    for (let t = 1; t <= 4 && !resultado; t++) {
      try {
        const gc = await carregarGruposClube(true);
        const papeis = Object.assign({}, gc.papeis);
        const aposentados = Object.assign({}, gc.aposentados);
        const trocas = [];
        for (const p of PAPEIS_CLUBE) {
          if (!(p.id in pedido)) continue;
          const novo = String(pedido[p.id] || '').trim();
          if (novo && !ehJid(novo)) throw new Error('grupo inválido em ' + p.rotulo);
          const antigo = papeis[p.id] || '';
          if (novo === antigo) continue;
          if (antigo && novo) trocas.push({ de: antigo, para: novo, papel: p.id });
          if (novo) papeis[p.id] = novo; else delete papeis[p.id];
        }
        for (const x of ((req.body && req.body.trocas) || [])) {
          if (x && ehJid(x.de) && ehJid(x.para) && x.de !== x.para) trocas.push({ de: x.de, para: x.para, papel: null });
        }
        const emUso = new Set(Object.values(papeis));
        for (const x of trocas) {
          if (emUso.has(x.de)) continue; // ainda é o grupo de outro produto
          aposentados[x.de] = { nome: nomes.get(x.de) || (aposentados[x.de] && aposentados[x.de].nome) || '', papel: x.papel, substituto: x.para, em: new Date().toISOString() };
        }
        for (const j of emUso) delete aposentados[j];
        const arquivo = { atualizadoEm: new Date().toISOString(), papeis, aposentados };
        await ghPutJson(GRUPOS_CLUBE_PATH, arquivo, gc.sha, 'painel: grupos do clube');
        _gruposClube = { papeis, aposentados, atualizadoEm: arquivo.atualizadoEm, sha: null };
        _gruposClubeEm = 0;
        resultado = { trocas, aposentados };
      } catch (e) {
        if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
        throw e;
      }
    }
    // Regras de acesso: troca os grupos antigos pelos novos em todas as ofertas.
    let ofertasMigradas = 0;
    if (resultado.trocas.length) {
      for (let t = 1; t <= 4; t++) {
        try {
          const { data, sha } = await ghGetJson(PAINEL_REGRAS_PATH, null);
          if (!data || !data.ofertas) break;
          await carregarGruposClube(true);
          for (const o of Object.values(data.ofertas)) {
            if (!Array.isArray(o.grupos) || !o.grupos.some(grupoAposentado)) continue;
            o.grupos = gruposSemAposentados(o.grupos).sort();
            ofertasMigradas++;
          }
          if (ofertasMigradas) {
            data.atualizadoEm = new Date().toISOString();
            await ghPutJson(PAINEL_REGRAS_PATH, data, sha, 'painel: regras de acesso — grupos trocados nos Grupos do Clube');
            hublaAss.definirRegrasAcesso(data);
          }
          break;
        } catch (e) {
          if (t < 4 && String(e.message).includes('but expected')) { ofertasMigradas = 0; await new Promise(r => setTimeout(r, t * 400)); continue; }
          throw e;
        }
      }
    }
    _gruposBrutos = null; // a conferência relê os grupos sem os aposentados
    console.log(`[grupos-clube] salvo; ${resultado.trocas.length} troca(s), ${ofertasMigradas} oferta(s) migrada(s)`);
    res.json({ ok: true, papeis: _gruposClube.papeis, aposentados: resultado.aposentados, trocas: resultado.trocas, ofertasMigradas });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Prévia: {ofertas:{id:regra}} → quem ganha e quem perde o direito ao painel.
async function _previaRegras(corpo) {
  const [{ data: base }, { data: mdata }, exc] = await Promise.all([
    ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}),
    ghGetJson(MEMBROS_PATH, { membros: [] }),
    lerExcecoesPainel(),
  ]);
  const agora = Date.now();
  const regrasArq = await carregarRegrasAcesso();
  const salvas = (regrasArq && regrasArq.data && regrasArq.data.ofertas) || {};
  const ofertas = _normalizarRegrasPedidas(corpo, _ofertasDaBase(base), salvas);
  const novo = hublaAss.indiceRegras({ ofertas });
  const antes = _liberadosPorEmail(base, undefined, agora);
  const depois = _liberadosPorEmail(base, novo, agora);
  const porEmail = new Map(((mdata && mdata.membros) || []).map(m => [_emailNorm(m.email), m]));
  const admins = new Set(ADMIN_EMAILS.map(_emailNorm));
  const linha = (x, perde) => {
    const m = porEmail.get(x.email);
    const out = { email: x.email, nome: x.nome || (m && m.nome) || '', ofertas: x.ofertas, statusPainel: m ? m.status : 'sem_cadastro' };
    if (perde) Object.assign(out, { excecao: exc.mapa.has(x.email), admin: admins.has(x.email) });
    return out;
  };
  const ganham = [...depois.values()].filter(x => !antes.has(x.email)).map(x => linha(x));
  const perdem = [...antes.values()].filter(x => !depois.has(x.email)).map(x => linha(x, true));
  const ord = (a, z) => (a.nome || a.email).localeCompare(z.nome || z.email, 'pt-BR');
  ganham.sort(ord); perdem.sort(ord);
  // Grupos: quantos ficam sem direito em cada grupo, hoje × com as regras novas.
  // Usa os participantes já lidos (cache de 10 min); sem leitura recente, pula.
  let grupos = null;
  if (_gruposBrutos) {
    try {
      const audAntes = await montarAuditoriaGrupos({});
      const audDepois = await montarAuditoriaGrupos({ gruposRegras: hublaAss.indiceGrupos({ ofertas }), tempos: novo ? novo.tempos : undefined });
      const porJid = new Map(audAntes.grupos.map(g => [g.jid, g]));
      grupos = audDepois.grupos.map(g => {
        const a = porJid.get(g.jid) || {};
        const fora = x => (x.vencido || 0) + (x.semDireito || 0) + (x.semCadastro || 0);
        return { jid: g.jid, nome: g.nome, mapeadoAntes: !!a.mapeado, mapeado: g.mapeado, participantes: g.participantes,
          foraAntes: fora(a), fora: fora(g), vencido: g.vencido, semDireito: g.semDireito, semCadastro: g.semCadastro };
      }).filter(g => g.mapeado || g.mapeadoAntes)
        .sort((a, z) => String(a.nome).localeCompare(String(z.nome), 'pt-BR'));
    } catch (e) { console.warn('[regras-acesso] prévia de grupos falhou:', e.message); }
  }
  return { ofertas, ganham, perdem, liberadosAntes: antes.size, liberadosDepois: depois.size, grupos };
}
app.post('/hubla/regras-acesso/simular', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const r = await _previaRegras(req.body);
    res.json({ ok: true, ganham: r.ganham, perdem: r.perdem, liberadosAntes: r.liberadosAntes, liberadosDepois: r.liberadosDepois, grupos: r.grupos });
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Salva {ofertas:{id:regra}} (todas as ofertas mostradas na tela). Não mexe em
// membros.json: liberar quem ganhou é "Aplicar"; retirar quem perdeu continua
// sendo a visão "Exceções" (exceções e admins nunca saem).
app.post('/hubla/regras-acesso', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { data: base } = await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {});
    const atualArq = await carregarRegrasAcesso();
    const ofertas = _normalizarRegrasPedidas(req.body, _ofertasDaBase(base), (atualArq && atualArq.data && atualArq.data.ofertas) || {});
    if (!Object.keys(ofertas).length) return res.status(400).json({ ok: false, erro: 'nenhuma regra válida' });
    for (let t = 1; t <= 4; t++) {
      try {
        const { sha } = await ghGetJson(PAINEL_REGRAS_PATH, null);
        const arquivo = { atualizadoEm: new Date().toISOString(), ofertas };
        await ghPutJson(PAINEL_REGRAS_PATH, arquivo, sha, 'painel: regras de acesso por oferta da Hubla');
        hublaAss.definirRegrasAcesso(arquivo);
        _membrosAtivos.prod.ts = 0;
        const libera = Object.values(ofertas).filter(o => o.regra !== 'nao').length;
        console.log(`[regras-acesso] salvas ${Object.keys(ofertas).length} ofertas (${libera} liberam o painel)`);
        return res.json({ ok: true, total: Object.keys(ofertas).length, liberam: libera });
      } catch (e) {
        if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
        throw e;
      }
    }
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});
// Libera o painel para quem tem assinatura ativa de oferta que libera (pelas
// regras salvas) e não está ativo em membros.json. Sem {confirmar:true} só
// devolve a lista (prévia). Uma gravação só em membros.json.
app.post('/hubla/regras-acesso/aplicar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const confirmar = !!(req.body && req.body.confirmar === true);
  try {
    await carregarRegrasAcesso();
    for (let t = 1; t <= 4; t++) {
      try {
        const [{ data: base }, { data: mdata, sha }] = await Promise.all([
          ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {}),
          ghGetJson(MEMBROS_PATH, { atualizadoEm: null, total: 0, membros: [] }),
        ]);
        const agora = Date.now();
        const membros = (mdata && mdata.membros) || [];
        const porEmail = new Map(membros.map(m => [_emailNorm(m.email), m]));
        const liberados = _liberadosPorEmail(base, undefined, agora);
        const alvo = [...liberados.values()].filter(x => { const m = porEmail.get(x.email); return !m || m.status !== 'ativo'; })
          .map(x => Object.assign({}, x, { statusPainel: porEmail.has(x.email) ? porEmail.get(x.email).status : 'sem_cadastro' }))
          .sort((a, z) => (a.nome || a.email).localeCompare(z.nome || z.email, 'pt-BR'));
        const publico = alvo.map(x => ({ email: x.email, nome: x.nome, ofertas: x.ofertas, statusPainel: x.statusPainel }));
        if (!confirmar || !alvo.length) return res.json({ ok: true, previa: !confirmar, total: alvo.length, pessoas: publico, ativados: [] });
        const iso = new Date(agora).toISOString();
        for (const x of alvo) {
          const s = x.assinaturas[0];
          const entrada = { oferta: s.ofertaNome || s.produtoNome || '', produtoId: s.produtoId || '', produtoNome: s.produtoNome || '' };
          let m = porEmail.get(x.email);
          if (!m) {
            m = { nome: x.nome || x.email, email: x.email, status: 'ativo', produtos: [], adicionadoEm: iso, origem: 'regras_acesso' };
            membros.push(m);
          }
          m.status = 'ativo'; m.ativadoEm = iso; m.atualizadoEm = iso;
          delete m.removidoEm; delete m.removidoMotivo;
          if (!Array.isArray(m.produtos)) m.produtos = [];
          if (!m.produtos.some(p => p && p.produtoId === entrada.produtoId && p.oferta === entrada.oferta)) m.produtos.push(entrada);
          const subs = Array.isArray(m.assinaturasHubla) ? m.assinaturasHubla : [];
          for (const a of x.assinaturas) if (a.id && !subs.includes(a.id)) subs.push(a.id);
          m.assinaturasHubla = subs;
        }
        await ghPutJson(MEMBROS_PATH, Object.assign({}, mdata, { atualizadoEm: iso, total: membros.filter(m => m.status === 'ativo').length, membros }),
          sha, `painel: libera acesso de ${alvo.length} pelas regras de acesso`);
        _membrosAtivos.prod.ts = 0;
        console.log(`[regras-acesso] painel liberado para ${alvo.length}`);
        return res.json({ ok: true, previa: false, total: alvo.length, pessoas: publico, ativados: alvo.map(x => x.email) });
      } catch (e) {
        if (t < 4 && String(e.message).includes('but expected')) { await new Promise(r => setTimeout(r, t * 400)); continue; }
        throw e;
      }
    }
  } catch (err) { res.status(500).json({ ok: false, erro: err.message }); }
});

// Andamento da sincronização, sem dado pessoal (aberto, para diagnóstico).
app.get('/hubla/assinaturas/progresso', (req, res) => {
  const p = hublaAssinaturas.progresso;
  res.json({ ok: true, chaveApi: hublaAssinaturas.temChaveApi(), rodando: p.rodando, etapa: p.etapa,
    inicio: p.inicio, fim: p.fim, erro: p.erro, contagem: p.contagem });
});

// Busca na API da Hubla todas as assinaturas (passadas e vigentes) e os acessos
// atuais do produto do painel. Roda em segundo plano; acompanhar em /status. X-CDV-Op.
async function hublaSincronizarComMembros(soMembros) {
  let ativos = null, inativos = null;
  try {
    const { data } = await ghGetJson(MEMBROS_PATH, null);
    if (data && Array.isArray(data.membros)) {
      ativos = data.membros.filter(m => m && m.status === 'ativo').map(m => String(m.email || '').toLowerCase().trim());
      inativos = data.membros.filter(m => m && m.status !== 'ativo' && m.email);
    }
  } catch (e) { /* relatório sai sem a comparação */ }
  const r = soMembros
    ? await hublaAssinaturas.sincronizarMembros({ membrosAtivos: ativos, membrosInativos: inativos })
    : await hublaAssinaturas.sincronizar({ membrosAtivos: ativos, membrosInativos: inativos });
  console.log('[hubla-sync]', r.ok ? JSON.stringify(r.contagem) : r.erro);
  return r;
}
app.post('/hubla/assinaturas/sincronizar', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  if (!hublaAssinaturas.temChaveApi()) return res.status(503).json({ ok: false, erro: 'HUBLA_API_KEY não configurada no Railway' });
  if (hublaAssinaturas.progresso.rodando) return res.json({ ok: true, jaRodando: true, progresso: hublaAssinaturas.progresso });
  // ?so=membros → só os membros do produto do painel e o resumo (rápido).
  hublaSincronizarComMembros(req.query.so === 'membros').catch(e => console.error('[hubla-sync]', e.message));
  res.json({ ok: true, iniciado: true });
});

// No boot (30 s depois): retoma sincronização interrompida por reinício (o proxy
// reinicia a cada commit no painel-cdv) ou faz a primeira carga se nunca houve.
setTimeout(async () => {
  if (!hublaAssinaturas.temChaveApi() || hublaAssinaturas.progresso.rodando) return;
  try {
    const d = await hublaAssinaturas.ler();
    const s = d.sincronizacao || {};
    if (!s.emAndamento && s.ultimaEm) {
      if (!Object.keys(d.acessos || {}).length || !Object.keys(d.acessosPorProduto || {}).length) {
        console.log('[hubla-sync] membros do produto ainda vazios: sincronizando só membros');
        hublaSincronizarComMembros(true).catch(e => console.error('[hubla-sync]', e.message));
      }
      return;
    }
    console.log('[hubla-sync]', s.emAndamento ? 'retomando sincronização interrompida' : 'primeira carga do histórico');
    hublaSincronizarComMembros().catch(e => console.error('[hubla-sync]', e.message));
  } catch (e) { console.error('[hubla-sync] boot', e.message); }
}, 30 * 1000);

// Sondagem da API da Hubla (oferta/turma por membro), uma vez por versão, 90 s
// depois do boot. Grava só códigos HTTP, campos e contagens em `sondagemApi`.
setTimeout(() => {
  if (!hublaAssinaturas.temChaveApi()) return;
  hublaAssinaturas.sondarApi().then(s => s && console.log('[hubla-sondagem] ok', s.em))
    .catch(e => console.error('[hubla-sondagem]', e.message));
}, 90 * 1000);

// Conferência diária às 04:30 (São Paulo): corrige webhook perdido e atualiza
// as datas de fim. Uma vez por dia por processo.
let _hublaSyncDia = null;
setInterval(() => {
  if (!hublaAssinaturas.temChaveApi() || hublaAssinaturas.progresso.rodando) return;
  const agora = new Date();
  const hoje = agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const hm = agora.toLocaleTimeString('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  if (_hublaSyncDia === hoje || hm < '04:30' || hm > '06:00') return;
  _hublaSyncDia = hoje;
  hublaSincronizarComMembros().catch(e => console.error('[hubla-sync]', e.message));
}, 10 * 60 * 1000);

// ── Perfis: listar ────────────────────────────────────────────────────────────
app.get('/perfis/listar', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const atual = await ghGetJsonDev(PERFIS_PATH, { perfis: [] }, devMode);
    const perfis = (atual.data.perfis || []).filter(p => p.email === email);
    res.json({ ok: true, perfis });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Perfis: salvar lista completa do usuário ───────────────────────────────────
// Body: { email, perfis: [{id, nome}] }
app.post('/perfis/salvar', async (req, res) => {
  const { email, perfis } = req.body || {};
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (!Array.isArray(perfis)) return res.status(400).json({ ok: false, erro: 'perfis deve ser um array' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  const emailNorm = email.toLowerCase().trim();
  const perfisSanitizados = perfis.map(p => ({ ...p, email: emailNorm }));

  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJson(PERFIS_PATH, { atualizadoEm: null, perfis: [] });
      const outros = (atual.data.perfis || []).filter(p => p.email !== emailNorm);
      const novos  = [...outros, ...perfisSanitizados];
      await ghPutJson(PERFIS_PATH, { atualizadoEm: new Date().toISOString(), perfis: novos }, atual.sha,
        `chore: perfis ${emailNorm} (${perfisSanitizados.length} perfis)`);
      return res.json({ ok: true, total: perfisSanitizados.length });
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) { await new Promise(r => setTimeout(r, tentativa * 400)); continue; }
      console.error('[perfis/salvar]', err.message);
      return res.status(500).json({ ok: false, erro: err.message });
    }
  }
});

// ══════════════════════════════════════════════════════════════════════════════
//  PLANEJAMENTO ESTRATÉGICO (aba do painel do membro)
// ══════════════════════════════════════════════════════════════════════════════
// O membro preenche um formulário (viajantes, viagem, cartão/saldos/clubes,
// objetivo) e o Davi devolve um planejamento em texto. Tudo em
// consultorias.json no repo PRIVADO de dados (ARQUIVOS_SENSIVEIS).
// Todas as rotas estão em ROTAS_MEMBRO: o e-mail sai do token. listar/responder
// exigem ADMIN_EMAILS por cima disso.
const CONSULTORIAS_PATH = 'consultorias.json';
const CONSULTORIA_LIMITE = 2;            // pedidos por membro...
const CONSULTORIA_JANELA_DIAS = 365;     // ...a cada 12 meses
const CONSULTORIA_STATUS = ['recebido', 'em_analise', 'entregue', 'cancelado'];

function consultoriaPublica(p) {
  // O membro vê o próprio pedido inteiro (sem campos internos).
  const { notaInterna, ...resto } = p;
  return resto;
}
function consultoriaContaNaJanela(pedidos, email) {
  const limite = Date.now() - CONSULTORIA_JANELA_DIAS * 86400e3;
  return pedidos.filter(p => p.email === email && p.status !== 'cancelado' && Date.parse(p.criadoEm) >= limite).length;
}
function consultoriaResumoWA(p) {
  const d = p.dados || {};
  const quando = d.dataTipo === 'fixa' ? `${d.ida || '?'} → ${d.volta || '?'}`
    : d.dataTipo === 'flexivel' ? `flexível ${d.mesDe || ''}${d.mesAte ? ' a ' + d.mesAte : ''}${d.duracao ? ' · ' + d.duracao + ' dias' : ''}`
    : `qualquer data${d.duracao ? ' · ' + d.duracao + ' dias' : ''}`;
  const pessoas = [d.adultos ? `${d.adultos} adulto(s)` : '', d.criancas ? `${d.criancas} criança(s)` : '', d.bebes ? `${d.bebes} bebê(s)` : ''].filter(Boolean).join(', ');
  return [
    `🧭 *Novo pedido de Planejamento Estratégico*`,
    `👤 ${p.nome || p.email} (${p.email})`,
    `✈️ ${d.origem || '?'} → ${d.destino || '?'} · ${d.cabine || 'cabine ?'}`,
    `📅 ${quando}`,
    pessoas ? `👥 ${pessoas}` : '',
    d.gastoMensal ? `💳 gasto mensal ~R$ ${d.gastoMensal}` : '',
    `🔗 painel.clubedoviajante.com.br → Planejamento Estratégico (id ${p.id})`,
  ].filter(Boolean).join('\n');
}
async function consultoriaAvisarWA(p) {
  try {
    let grupo = '';
    try { const { content: cfg } = await getConciergeFile('cfg.json'); grupo = (cfg && cfg.grupoAlertas) || ''; } catch (e) {}
    if (!grupo) { console.warn('[consultoria] grupoAlertas não configurado; sem aviso WA'); return; }
    const rw = await fetch(`${BAILEYS_URL}/enviar`, {
      compress: false, method: 'POST', headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ grupo, mensagem: consultoriaResumoWA(p) })
    });
    if (!rw.ok) console.warn(`[consultoria] baileys respondeu ${rw.status}`);
  } catch (e) { console.warn('[consultoria] aviso WA falhou:', e.message); }
}
async function consultoriaAvisarEntregue(p) {
  // E-mail ao membro quando o planejamento é marcado como entregue (best-effort).
  try {
    if (!RESEND_API_KEY) { console.log(`[consultoria] (sem RESEND) entregue ${p.id} → ${p.email}`); return; }
    const d = p.dados || {};
    const primeiro = String(p.nome || '').trim().split(/\s+/)[0] || '';
    const rota = `${d.origem || ''} → ${d.destino || ''}`;
    const r = await fetch('https://api.resend.com/emails', {
      compress: false, method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Clube do Viajante <noreply@clubedoviajante.com.br>',
        to: [p.email],
        subject: `🧭 Seu planejamento estratégico está pronto: ${rota}`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
            <h2 style="color:#FF6B5B;margin-bottom:8px">Clube do Viajante</h2>
            <p style="color:#ddd;margin-bottom:8px">Olá${primeiro ? ', ' + primeiro : ''}!</p>
            <p style="color:#aaa;margin-bottom:24px">O planejamento estratégico da sua viagem <strong style="color:#fff">${rota}</strong> ficou pronto. Ele está no seu painel, no menu <strong style="color:#fff">Planejamento Estratégico</strong>.</p>
            <a href="https://painel.clubedoviajante.com.br/" style="display:block;background:#FF6B5B;color:#fff;text-decoration:none;border-radius:10px;padding:16px;text-align:center;font-weight:800;margin-bottom:24px">Ver meu planejamento</a>
            <p style="color:#666;font-size:12px">Pedido ${p.id}. Dúvidas? Responda este e-mail ou me chame na comunidade.</p>
          </div>`
      })
    });
    if (!r.ok) console.warn('[consultoria] resend respondeu', r.status, await r.text().catch(() => ''));
  } catch (e) { console.warn('[consultoria] e-mail de entrega falhou:', e.message); }
}
async function consultoriaGravar(mutador, msg, devMode) {
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJsonDev(CONSULTORIAS_PATH, { atualizadoEm: null, pedidos: [] }, devMode);
      const pedidos = Array.isArray(atual.data.pedidos) ? atual.data.pedidos : [];
      const out = mutador(pedidos);
      if (out && out.erro) return out;
      await ghPutJsonDev(CONSULTORIAS_PATH, { atualizadoEm: new Date().toISOString(), pedidos }, atual.sha, msg, devMode);
      return out || { ok: true };
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) { await new Promise(r => setTimeout(r, tentativa * 400)); continue; }
      throw err;
    }
  }
}

app.get('/consultoria/meus', async (req, res) => {
  const email = res.locals.membroEmail;
  try {
    const atual = await ghGetJsonDev(CONSULTORIAS_PATH, { pedidos: [] }, res.locals.isDevMode);
    const todos = atual.data.pedidos || [];
    const meus = todos.filter(p => p.email === email).map(consultoriaPublica)
      .sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
    res.json({ ok: true, pedidos: meus, usados: consultoriaContaNaJanela(todos, email), limite: CONSULTORIA_LIMITE, janelaDias: CONSULTORIA_JANELA_DIAS });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Body: { nome, dados:{...formulário} }
app.post('/consultoria/enviar', async (req, res) => {
  const email = res.locals.membroEmail;
  const { nome, dados } = req.body || {};
  if (!dados || typeof dados !== 'object') return res.status(400).json({ ok: false, erro: 'dados obrigatórios' });
  if (!String(dados.origem || '').trim() || !String(dados.destino || '').trim()) return res.status(400).json({ ok: false, erro: 'Informe origem e destino' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });
  const pedido = {
    id: 'PE-' + Date.now().toString(36).toUpperCase(),
    email,
    nome: String(nome || '').slice(0, 120),
    criadoEm: new Date().toISOString(),
    status: 'recebido',
    dados: JSON.parse(JSON.stringify(dados)),
    resposta: '',
    respondidoEm: null,
    atualizadoEm: new Date().toISOString(),
  };
  try {
    const r = await consultoriaGravar((pedidos) => {
      const usados = consultoriaContaNaJanela(pedidos, email);
      if (usados >= CONSULTORIA_LIMITE) return { erro: `Você já usou ${usados} de ${CONSULTORIA_LIMITE} pedidos nos últimos 12 meses.`, usados };
      pedidos.push(pedido);
      return { ok: true, usados: usados + 1 };
    }, `consultoria: novo pedido ${pedido.id}`, res.locals.isDevMode);
    if (r.erro) return res.status(409).json({ ok: false, erro: r.erro, usados: r.usados, limite: CONSULTORIA_LIMITE });
    consultoriaAvisarWA(pedido); // best-effort, não bloqueia a resposta
    res.json({ ok: true, pedido: consultoriaPublica(pedido), usados: r.usados, limite: CONSULTORIA_LIMITE });
  } catch (err) {
    console.error('[consultoria/enviar]', err.message);
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Operador (ADMIN_EMAILS): fila completa.
app.get('/consultoria/listar', async (req, res) => {
  if (!emailEhAdmin(res.locals.membroEmail)) return negar(res, 403, 'nao autorizado', 'operador');
  try {
    const atual = await ghGetJsonDev(CONSULTORIAS_PATH, { pedidos: [] }, res.locals.isDevMode);
    const pedidos = (atual.data.pedidos || []).slice().sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm)));
    res.json({ ok: true, pedidos });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// Operador: Body { id, status?, resposta?, notaInterna? }
app.post('/consultoria/responder', async (req, res) => {
  if (!emailEhAdmin(res.locals.membroEmail)) return negar(res, 403, 'nao autorizado', 'operador');
  const { id, status, resposta, notaInterna } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'id obrigatório' });
  if (status !== undefined && !CONSULTORIA_STATUS.includes(status)) return res.status(400).json({ ok: false, erro: 'status inválido' });
  try {
    const r = await consultoriaGravar((pedidos) => {
      const p = pedidos.find(x => x.id === id);
      if (!p) return { erro: 'Pedido não encontrado' };
      if (resposta !== undefined) p.resposta = String(resposta);
      if (notaInterna !== undefined) p.notaInterna = String(notaInterna);
      const antes = p.status;
      if (status !== undefined) p.status = status;
      else if (resposta !== undefined && String(resposta).trim() && p.status === 'recebido') p.status = 'em_analise';
      let avisar = false;
      if (p.status === 'entregue' && antes !== 'entregue') { avisar = true; p.respondidoEm = new Date().toISOString(); p.avisadoEm = null; }
      p.atualizadoEm = new Date().toISOString();
      return { ok: true, pedido: p, avisar };
    }, `consultoria: ${id} ${status || 'resposta'}`, res.locals.isDevMode);
    if (r.erro) return res.status(404).json({ ok: false, erro: r.erro });
    if (r.avisar && !res.locals.isDevMode) consultoriaAvisarEntregue(r.pedido); // best-effort
    res.json({ ok: true, pedido: r.pedido, avisado: !!r.avisar });
  } catch (err) {
    console.error('[consultoria/responder]', err.message);
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Gestão de Milhas: listar registros do usuário ────────────────────────────
app.get('/milhas/listar', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const atual = await ghGetJsonDev(MILHAS_PATH, { registros: [] }, devMode);
    const registros = (atual.data.registros || []).filter(r => r.email === email);
    res.json({ ok: true, registros });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Gestão de Milhas: salvar lista completa do usuário ───────────────────────
// Body: { email, registros: [...] }
// Substitui todos os registros daquele e-mail; mantém registros de outros usuários intactos.
app.post('/milhas/salvar', async (req, res) => {
  const { email, registros } = req.body || {};
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (!Array.isArray(registros)) return res.status(400).json({ ok: false, erro: 'registros deve ser um array' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  const emailNorm = email.toLowerCase().trim();

  // Garante que todos os registros enviados pertencem ao e-mail autenticado
  const registrosSanitizados = registros.map(r => ({ ...r, email: emailNorm }));

  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJson(MILHAS_PATH, { atualizadoEm: null, registros: [] });
      const outros = (atual.data.registros || []).filter(r => r.email !== emailNorm);
      const novos  = [...outros, ...registrosSanitizados];

      await ghPutJson(
        MILHAS_PATH,
        { atualizadoEm: new Date().toISOString(), registros: novos },
        atual.sha,
        `chore: milhas ${emailNorm} (${registrosSanitizados.length} registros)`
      );

      return res.json({ ok: true, total: registrosSanitizados.length });
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) {
        console.warn(`[milhas/salvar] SHA conflict, retry ${tentativa}/4 em ${tentativa * 400}ms`);
        await new Promise(r => setTimeout(r, tentativa * 400));
        continue;
      }
      console.error('[milhas/salvar]', err.message);
      return res.status(500).json({ ok: false, erro: err.message });
    }
  }
});

// ── Gestão de Milhas: excluir um registro por ID ────────────────────────────
// Body: { email, id }
app.post('/milhas/excluir', async (req, res) => {
  const { email, id } = req.body || {};
  if (!email || !id) return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: email, id' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  const emailNorm = email.toLowerCase().trim();

  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJson(MILHAS_PATH, { atualizadoEm: null, registros: [] });
      const registros = (atual.data.registros || []).filter(r => !(r.email === emailNorm && r.id === id));

      await ghPutJson(
        MILHAS_PATH,
        { atualizadoEm: new Date().toISOString(), registros },
        atual.sha,
        `chore: exclui milha ${id} (${emailNorm})`
      );

      return res.json({ ok: true });
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) {
        console.warn(`[milhas/excluir] SHA conflict, retry ${tentativa}/4 em ${tentativa * 400}ms`);
        await new Promise(r => setTimeout(r, tentativa * 400));
        continue;
      }
      console.error('[milhas/excluir]', err.message);
      return res.status(500).json({ ok: false, erro: err.message });
    }
  }
});


// ── Cartões: listar ────────────────────────────────────────────────────────
app.get('/cartoes/listar', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const atual = await ghGetJsonDev(CARTOES_PATH, { cartoes: [] }, devMode);
    const cartoes = (atual.data.cartoes || []).filter(c => c.email === email);
    res.json({ ok: true, cartoes });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Cartões: salvar lista completa do usuário ──────────────────────────────
app.post('/cartoes/salvar', async (req, res) => {
  const { email, cartoes } = req.body || {};
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (!Array.isArray(cartoes)) return res.status(400).json({ ok: false, erro: 'cartoes deve ser um array' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  const emailNorm = email.toLowerCase().trim();
  const cartoesSanitizados = cartoes.map(c => ({ ...c, email: emailNorm }));

  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJson(CARTOES_PATH, { atualizadoEm: null, cartoes: [] });
      const outros = (atual.data.cartoes || []).filter(c => c.email !== emailNorm);
      const novos  = [...outros, ...cartoesSanitizados];
      await ghPutJson(CARTOES_PATH, { atualizadoEm: new Date().toISOString(), cartoes: novos }, atual.sha,
        `chore: cartoes ${emailNorm} (${cartoesSanitizados.length} registros)`);
      return res.json({ ok: true, total: cartoesSanitizados.length });
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) { await new Promise(r => setTimeout(r, tentativa * 400)); continue; }
      console.error('[cartoes/salvar]', err.message);
      return res.status(500).json({ ok: false, erro: err.message });
    }
  }
});

// ── Assinaturas: listar ────────────────────────────────────────────────────
app.get('/assinaturas/listar', async (req, res) => {
  const email = (req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const devMode = res.locals.isDevMode;
    const atual = await ghGetJsonDev(ASSINATURAS_PATH, { assinaturas: [] }, devMode);
    const assinaturas = (atual.data.assinaturas || []).filter(a => a.email === email);
    res.json({ ok: true, assinaturas });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// ── Assinaturas: salvar lista completa do usuário ──────────────────────────
app.post('/assinaturas/salvar', async (req, res) => {
  const { email, assinaturas } = req.body || {};
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  if (!Array.isArray(assinaturas)) return res.status(400).json({ ok: false, erro: 'assinaturas deve ser um array' });
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  const emailNorm = email.toLowerCase().trim();
  const assinaturasSanitizadas = assinaturas.map(a => ({ ...a, email: emailNorm }));

  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const atual = await ghGetJson(ASSINATURAS_PATH, { atualizadoEm: null, assinaturas: [] });
      const outros = (atual.data.assinaturas || []).filter(a => a.email !== emailNorm);
      const novos  = [...outros, ...assinaturasSanitizadas];
      await ghPutJson(ASSINATURAS_PATH, { atualizadoEm: new Date().toISOString(), assinaturas: novos }, atual.sha,
        `chore: assinaturas ${emailNorm} (${assinaturasSanitizadas.length} registros)`);
      return res.json({ ok: true, total: assinaturasSanitizadas.length });
    } catch (err) {
      const isShaConflict = err.message && err.message.includes('but expected');
      if (isShaConflict && tentativa < 4) { await new Promise(r => setTimeout(r, tentativa * 400)); continue; }
      console.error('[assinaturas/salvar]', err.message);
      return res.status(500).json({ ok: false, erro: err.message });
    }
  }
});

// ── IA: Extrair dados de reserva via Anthropic ──────────────────
app.post('/ia/extrair-reserva', (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  const { mediaType, base64, isPdf, isHtml, texto, tipoCampos } = req.body;

  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY não configurada no servidor.' });
  }

  // Normaliza a entrada para uma lista de documentos.
  // Aceita o formato antigo (base64/mediaType/isPdf/texto no corpo) e o novo
  // documentos: [{ base64, mediaType, isPdf, texto, nome }, ...] — todos da MESMA reserva.
  const fontes = (Array.isArray(req.body.documentos) && req.body.documentos.length)
    ? req.body.documentos
    : [{ base64, mediaType, isPdf, isHtml, texto }];

  const docs = [];
  for (const f of fontes) {
    if (!f) continue;
    const t = (typeof f.texto === 'string' ? f.texto : '').trim();
    if (t) { docs.push({ kind: 'texto', texto: t.slice(0, 60000), nome: f.nome || '' }); continue; }
    if (f.base64 && f.mediaType) {
      docs.push({ kind: f.isPdf ? 'pdf' : 'imagem', base64: f.base64, mediaType: f.mediaType, nome: f.nome || '' });
    }
  }

  if (!docs.length) {
    return res.status(400).json({ ok: false, erro: 'Informe base64 + mediaType (imagem/PDF) ou texto (HTML).' });
  }

  const multiDoc = docs.length > 1;
  console.log('[ia/extrair-reserva] recebido.', docs.length, 'documento(s):',
              docs.map(d => d.kind + (d.nome ? ':' + d.nome : '')).join(', '));

  const prompt =
    'Você é um assistente de extração de dados de documentos de viagem. ' +
    (multiDoc
      ? 'Foram enviados ' + docs.length + ' documentos que pertencem a UMA MESMA reserva de ' + (tipoCampos || 'reserva de viagem') + ' (ex: bilhete de ida e bilhete de volta, um bilhete por passageiro, voucher + comprovante de pagamento). Analise TODOS eles em conjunto e consolide tudo em UM UNICO JSON. '
      : 'Analise este documento (' + (docs[0].kind === 'texto' ? 'texto extraído de um arquivo HTML' : (docs[0].kind === 'pdf' ? 'PDF' : 'imagem')) + ') de ' + (tipoCampos || 'reserva de viagem') + '. ') +
    'Extraia os dados REAIS do documento e retorne SOMENTE um JSON válido (sem markdown). ' +
    'Use exatamente esta estrutura JSON (substitua pelos valores reais): ' +
    '{"tipo":"voo","trechos":[{"nvoo":"numero do voo","origem":"IATA","destino":"IATA","data":"YYYY-MM-DD","horaPartida":"HH:MM","horaChegada":"HH:MM","dataChegada":"YYYY-MM-DD","cabine":"cabine exata","cia":"companhia aerea","assento":""}],"pnr":"","numCompra":"","pax":0,"passageiros":["NOME DO PASSAGEIRO EXATAMENTE COMO IMPRESSO"],"programa":"","milhasTotal":0,"tipoEmissao":"","valorParteDinheiro":"","valor":"","hotelNome":"","hotelDestino":"","hotelQuarto":"","checkin":"","checkout":"","noites":"","hospedes":"","hotelConf":"","regime":"","hotelValor":"","subtipo":"transfer","transferOrigem":"","transferDestino":"","transferData":"","transferHora":"","transferPax":"","transferOp":"","transferVeiculo":"","transferConf":"","transferValor":"","transferVoltaOrigem":"","transferVoltaDestino":"","transferVoltaData":"","transferVoltaHora":"","transferVoltaHoraChegada":"","transferVoltaOp":"","transferVoltaConf":"","transferVoltaCategoria":"","locadora":"","carroCat":"","retLocal":"","devLocal":"","retData":"","devData":"","carroConf":"","carroValor":"","passeioNome":"","passeioDest":"","passeioOp":"","passeioData":"","passeioHora":"","passeioPax":"","passeioConf":"","passeioValor":"","seguradora":"","seguroPlano":"","seguroApolice":"","seguroCartao":"","seguroInicio":"","seguroFim":"","seguroModalidade":"","seguroDias":"","seguroTerritorio":"","seguroCobertura":"","seguroPax":"","seguroValor":"","seguroEmergencia":"","obs":"","bilhetes":[],"tarifa":"","taxas":"","bagagem":{"pessoal":"","mao":"","despachada":""},"regrasTarifa":"","hotelEndereco":"","horaCheckin":"","horaCheckout":"","cancelamento":""} ' +
    'REGRAS: ' +
    '1) trechos[]: um objeto por segmento de voo na ordem do itinerário. ' +
    '2) Em cada trecho, cia = nome da companhia aérea operadora (ex: LATAM, Azul, Gol, TAP, KLM). ' +
    '3) pax = total de passageiros DISTINTOS listados por nome no documento. Se a mesma pessoa aparecer em bilhetes separados (ex: um bilhete de ida e outro de volta, ou um bilhete por passageiro), conte cada pessoa uma unica vez. ' +
    '3.1) passageiros = array com o nome de CADA passageiro distinto, na ordem em que aparecem no documento. ' +
    'Copie o nome LETRA POR LETRA como esta impresso no bilhete: mantenha a ordem em que aparece (SOBRENOME/NOME ou NOME SOBRENOME), ' +
    'abreviacoes, iniciais, nomes do meio ausentes, titulos (MR, MRS, MS, MSTR, CHD), sufixos e a grafia sem acentos quando for assim que aparece. ' +
    'NAO corrija, NAO complete, NAO reordene, NAO acentue e NAO altere maiusculas/minusculas — o objetivo e reproduzir exatamente o nome usado na emissao, ' +
    'porque e esse nome que sera exigido no check-in. Se a mesma pessoa aparecer com grafias diferentes em documentos distintos, use a grafia do bilhete que contem o localizador. ' +
    'passageiros deve ter o mesmo tamanho de pax. Se nenhum nome estiver legivel no documento, retorne passageiros como array vazio. ' +
    '3.2) numCompra = numero de compra (tambem chamado numero de ordem ou de pedido) da companhia aerea, quando impresso no documento. ' +
    'Na LATAM tem o formato LA + 7 digitos + 4 letras (ex: LA9577005HNJA) e aparece como "N de compra" / "Numero de ordem". ' +
    'Nao confundir com o localizador/codigo de reserva (pnr) nem com o numero do bilhete. Vazio se o documento nao trouxer. ' +
    '4) milhasTotal = total bruto de milhas do documento inteiro, sem dividir. ' +
    '4.1) tipoEmissao (so voo): "pontos_dinheiro" quando a passagem foi paga com milhas/pontos E com uma parte em dinheiro alem das taxas ' +
    '(ex: "Milhas + Dinheiro", "Smiles & Money", "pontos + R$", "Pontos + Dinheiro", "Clube + dinheiro", "parte em pontos, parte em reais"); ' +
    '"milhas" quando foi paga so com milhas/pontos, mesmo que as taxas de embarque tenham sido cobradas em dinheiro; vazio nos demais casos ou na duvida. ' +
    'Taxas de embarque, taxa de servico e IOF NUNCA fazem de uma emissao "pontos_dinheiro". ' +
    'valorParteDinheiro = so quando tipoEmissao="pontos_dinheiro": valor total em reais pago junto com os pontos, de todos os passageiros, SEM as taxas de embarque, ' +
    'no formato brasileiro sem "R$" (ex: "1.250,00"); se o documento so trouxer o valor por passageiro, multiplique por pax. Vazio nos demais casos. ' +
    '5) Para hotel, preencha os campos hotel* e trechos=[]. ' +
    '6) Para qualquer transporte terrestre ou aquático: use tipo=\"carro\" e defina subtipo conforme abaixo. ' +
    '   - Transfer/traslado (van, táxi, shuttle, ponto a ponto sem devolução): subtipo=\"transfer\". ' +
    '   - Trem, metrô, trem de alta velocidade, trem noturno: subtipo=\"trem\". ' +
    '   - Ônibus, autocarro, bus turístico, coach: subtipo=\"onibus\". ' +
    '   - Ferry, balsa, barco, cruzeiro fluvial: subtipo=\"ferry\". ' +
    '   - Locação/aluguel de carro (cliente retira e devolve): subtipo=\"locacao\". ' +
    '   Para transfer/trem/onibus/ferry preencha: transferOrigem, transferDestino, transferData, transferHora, transferPax, transferOp, transferVeiculo, transferConf, transferValor. ' +
    '   IDA E VOLTA: se o documento contiver mais de um trecho ponto-a-ponto (ex: um bilhete de ida e outro de retorno, ou trechos A->B e B->A), trate como UMA unica reserva e preencha tambem os campos de volta: ' +
    '   transferVoltaOrigem, transferVoltaDestino, transferVoltaData, transferVoltaHora, transferVoltaHoraChegada, transferVoltaOp, transferVoltaConf, transferVoltaCategoria. ' +
    '   Os trechos podem ser de operadoras, embarcacoes, navios, vouchers ou fornecedores DIFERENTES — isso nao impede que sejam ida e volta da mesma reserva. ' +
    '   O trecho cronologicamente anterior e a ida; o posterior (ou o que retorna ao ponto de partida) e a volta. ' +
    '   transferValor deve ser o valor TOTAL da reserva, somando ida, volta e todos os passageiros. ' +
    '   Se houver apenas um sentido, deixe todos os campos transferVolta* vazios. ' +
    '   Para locacao preencha: locadora, carroCat, retLocal, devLocal, retData, devData, carroConf, carroValor. ' +
    '7) Para passeio/atividade, use tipo=\"passeio\" e preencha passeio*. ' +
    '8) SEGURO VIAGEM: bilhete de seguro viagem, apólice, certificado ou voucher de assistência internacional ' +
    '   (Assist Card, Coris, GTA, Universal Assistance, April, Affinity, Intermac, ITA, Porto Seguro, Allianz Travel, AXA, Travel Ace, Vital Card, World Assistance, SulAmerica, MAPFRE, AIG e similares) ' +
    '   -> use tipo=\"seguro\", trechos=[] e preencha: ' +
    '   seguradora = nome comercial curto da assistência/seguradora (ex: \"Assist Card\") — nunca a razão social nem a seguradora emissora do risco; ' +
    '   seguroPlano = nome do plano/produto (ex: \"PLANO 250\"); ' +
    '   seguroApolice = número do bilhete, apólice ou certificado (identificador principal do documento, ex: \"2013.94318.26.0012623\"); ' +
    '   seguroCartao = número do cartão de assistência, se houver (ex: \"550 33378809 0B59\"); ' +
    '   seguroInicio e seguroFim = início e fim da VIGÊNCIA do serviço em YYYY-MM-DD — nunca use a data de emissão do bilhete; ' +
    '   seguroModalidade = \"multiviagem\" quando o documento indicar multitrip/multiviagem, \"anual\" quando for plano anual sem limite de dias por viagem, \"unica\" quando cobrir uma única viagem; ' +
    '   seguroDias = dias consecutivos por viagem SOMENTE quando seguroModalidade=\"multiviagem\" (ex: \"MULTITRIP 30 DAYS\" -> \"30\"); ' +
    '   seguroTerritorio = validade territorial (ex: \"Internacional\", \"Europa (Schengen)\", \"America do Sul\", \"Brasil\", \"Mercosul\"); ' +
    '   seguroCobertura = capital segurado de despesas médicas e hospitalares, resumido (ex: \"EUR/USD 250.000\"); ' +
    '   seguroPax = quantidade de segurados nominados no documento; ' +
    '   seguroValor = valor TOTAL pago pelo cliente em reais, somando prêmio de seguro, IOF e custo de assistência (ex: \"1.690,65\"); ' +
    '   seguroEmergencia = telefone principal de emergência para acionamento no exterior. ' +
    '   Nunca classifique um bilhete de seguro viagem como voo, hotel, carro ou passeio. ' +
    '9) DATAS: se o documento não informar o ano de alguma data, use o ano atual (' + new Date().getFullYear() + '). ' +
    '   Toda data deve sair completa no formato YYYY-MM-DD — nunca retorne data sem ano. ' +
    '9.1) DATA DE CHEGADA DE CADA TRECHO (campo dataChegada): e a data em que o voo POUSA. ' +
    '   Se o documento informar explicitamente a data de chegada, use-a. ' +
    '   Se NAO informar, deduza pelo horario: quando horaChegada for MENOR que horaPartida o voo cruza a meia-noite, entao dataChegada = data da partida + 1 dia ' +
    '   (ex: partida 21/09 as 19:00 e chegada as 08:00 -> dataChegada = 22/09). ' +
    '   Quando horaChegada for MAIOR OU IGUAL a horaPartida, dataChegada = a MESMA data da partida ' +
    '   (ex: partida 21/09 as 10:40 e chegada as 16:05 -> dataChegada = 21/09). ' +
    '   Se o documento trouxer indicador de dias (ex: \"08:00+1\" ou \"+2\"), some exatamente os dias indicados. ' +
    '9.2) DETALHES PARA O COMPROVANTE (preencha so o que estiver ESCRITO no documento; na duvida deixe vazio, nunca deduza nem use regra geral da companhia): ' +
    'trechos[].assento = assento(s) daquele trecho (ex: \"3D\" ou \"12A, 12B\"); ' +
    'bilhetes = numeros dos bilhetes/e-tickets, um por passageiro, na ordem de passageiros (ex: [\"9572307025216\"]); ' +
    'tarifa = nome da familia tarifaria (ex: \"Light\", \"Plus\", \"Premium Economy Full\"); ' +
    'taxas = valor em reais das taxas de embarque/impostos (ex: \"62,14\"); ' +
    'bagagem.pessoal / bagagem.mao / bagagem.despachada = franquia de cada tipo em texto curto (ex: \"Ate 10 kg · 45 x 35 x 20 cm\", \"1 peca de 23 kg\"; se o documento disser que nao inclui, \"Nao incluida\"); ' +
    'regrasTarifa = regras de remarcacao, cancelamento/reembolso e validade, uma por linha no formato \"Titulo: texto curto\" (ex: \"Remarcacao: sem multa antes do voo\"); ' +
    'hotelEndereco = endereco do hotel; horaCheckin / horaCheckout = horarios HH:MM do hotel; cancelamento = politica de cancelamento do hotel, locacao, passeio ou seguro, uma regra por linha. ' +
    '10) Retorne SOMENTE o JSON, sem explicações.' +
    (multiDoc
      ? ' 11) MULTIPLOS DOCUMENTOS DA MESMA RESERVA: nunca gere um JSON por documento — consolide todos em um so. ' +
        'trechos[] deve conter os segmentos de TODOS os documentos, ordenados cronologicamente (data + hora de partida); ' +
        'se um documento cobre a ida e outro a volta, os trechos de ambos entram no mesmo array. ' +
        'pax = passageiros DISTINTOS por nome considerando todos os documentos juntos — a mesma pessoa repetida em documentos diferentes conta uma unica vez. ' +
        'milhasTotal = soma das milhas de todos os documentos. ' +
        'Campos monetarios (valor, hotelValor, transferValor, carroValor, passeioValor, seguroValor) = soma total de todos os documentos. ' +
        'Campos de identificacao (pnr, numCompra, hotelConf,transferConf, carroConf, passeioConf, seguroApolice): se os documentos trouxerem codigos diferentes, junte-os separados por virgula. ' +
        'Para os demais campos, se houver divergencia entre documentos, use o valor do documento mais completo e ignore campos vazios.'
      : '');

  // Completa o ano atual em datas que a IA retornou sem ano (ex: "12/03", "03-12", "--03-12")
  function normalizarAnoDatas(d) {
    const anoAtual = new Date().getFullYear();
    function fix(v) {
      if (!v || typeof v !== 'string') return v;
      const s = v.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s;                    // já tem ano
      let m = s.match(/^--(\d{2})-(\d{2})$/);                          // ISO sem ano: --MM-DD
      if (m) return anoAtual + '-' + m[1] + '-' + m[2];
      m = s.match(/^(\d{1,2})\/(\d{1,2})$/);                          // padrão BR: DD/MM
      if (m) return anoAtual + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
      m = s.match(/^(\d{2})-(\d{2})$/);                                // fragmento ISO: MM-DD
      if (m) return anoAtual + '-' + m[1] + '-' + m[2];
      return s;
    }
    if (Array.isArray(d.trechos)) d.trechos.forEach(t => { if (t) { t.data = fix(t.data); if (t.dataChegada) t.dataChegada = fix(t.dataChegada); } });
    ['checkin', 'checkout', 'transferData', 'transferVoltaData', 'retData', 'devData', 'passeioData', 'dataIda', 'dataVolta', 'dataChegadaIda', 'dataChegadaVolta', 'seguroInicio', 'seguroFim']
      .forEach(k => { if (d[k]) d[k] = fix(d[k]); });
    return d;
  }

  // Normaliza a lista de passageiros: aceita array de strings ou de objetos
  // ({nome:...}), limpa espacos duplicados, remove duplicados (case-insensitive)
  // preservando a grafia original e sincroniza pax com a quantidade de nomes.
  function normalizarPassageiros(d) {
    const bruto = d.passageiros;
    if (!Array.isArray(bruto)) { if (bruto !== undefined) delete d.passageiros; return d; }
    const vistos = new Set();
    const nomes = [];
    for (const item of bruto) {
      let nome = '';
      if (typeof item === 'string') nome = item;
      else if (item && typeof item === 'object') nome = item.nome || item.name || item.passageiro || '';
      nome = String(nome).replace(/\s+/g, ' ').trim();
      if (!nome) continue;
      if (/EXATAMENTE COMO IMPRESSO/i.test(nome)) continue;   // placeholder do proprio prompt
      const chave = nome.toUpperCase();
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      nomes.push(nome);
    }
    d.passageiros = nomes;
    if (nomes.length) d.pax = nomes.length;
    return d;
  }

  // Processar trechos no servidor para derivar conexao, destino final, etc.
  function processarTrechos(d) {
    if (!d.trechos || d.trechos.length === 0) return d;

    // Aeroportos da mesma cidade (para detectar conexão com troca de aeroporto)
    const mesmaCidade = [
      ['GRU','CGH','VCP'],   // São Paulo
      ['CDG','ORY','BVA'],   // Paris
      ['LHR','LGW','STN','LTN','LCY'], // Londres
      ['JFK','LGA','EWR'],   // Nova York
      ['FCO','CIA'],          // Roma
      ['MXP','LIN','BGY'],   // Milão
      ['TXL','SXF'],          // Berlim
      ['OSL','TRF'],          // Oslo
      ['STO','ARN','BMA','NYO'], // Estocolmo
    ];

    function mesmaCidadeCheck(a, b) {
      a = (a||'').toUpperCase(); b = (b||'').toUpperCase();
      if (a === b) return true;
      return mesmaCidade.some(g => g.includes(a) && g.includes(b));
    }

    function cabineToClasse(cabine) {
      if (!cabine) return '';
      const c = cabine.toLowerCase();
      if (c.includes('business') || c.includes('executiv')) return 'Executiva';
      if (c.includes('premium') && c.includes('econ')) return 'Econômica Premium';
      if (c.includes('first') || c.includes('primeira')) return 'Primeira Classe';
      return 'Econômica';
    }

    // ── Data de chegada de um trecho ──────────────────────────────────────
    // Usa dataChegada informada no documento quando existir; senao deduz pelo
    // horario: se a hora de chegada for menor que a de partida, o voo cruzou a
    // meia-noite e pousa no dia seguinte.
    function somarDias(iso, n) {
      if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
      const dt = new Date(iso + 'T12:00:00Z');
      dt.setUTCDate(dt.getUTCDate() + n);
      return dt.toISOString().slice(0, 10);
    }
    function minutosDeHora(h) {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(h || '').trim());
      if (!m) return null;
      return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    }
    function dataChegadaTrecho(t) {
      if (!t || !t.data) return '';
      if (t.dataChegada && /^\d{4}-\d{2}-\d{2}$/.test(t.dataChegada)) return t.dataChegada;
      const p = minutosDeHora(t.horaPartida);
      const c = minutosDeHora(t.horaChegada);
      if (p === null || c === null) return t.data;
      return c < p ? somarDias(t.data, 1) : t.data;
    }

    // Separar trechos de ida e volta.
    // Regra principal: a virada da viagem e o MAIOR intervalo entre a chegada de
    // um trecho e a partida do seguinte, desde que seja de 24 h ou mais (estadia
    // no destino). Conexoes ficam de fora mesmo quando sao varias (ex.: ida
    // CNF-GRU-CPT e volta CPT-JNB-GRU-CNF). Sem intervalo de 24 h, cai na regra
    // antiga (volta = trecho que retorna a origem).
    function instanteTrecho(data, hora) {
      if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return null;
      const m = minutosDeHora(hora);
      return Date.parse(data + 'T00:00:00Z') / 60000 + (m === null ? 720 : m);
    }
    const origem0 = (d.trechos[0].origem||'').toUpperCase();
    let idxVolta = -1;
    let maiorGap = 0;
    for (let i = 1; i < d.trechos.length; i++) {
      const ant = d.trechos[i - 1], atu = d.trechos[i];
      const chegou = instanteTrecho(dataChegadaTrecho(ant), ant.horaChegada);
      const parte  = instanteTrecho(atu.data, atu.horaPartida);
      if (chegou === null || parte === null) continue;
      const gap = parte - chegou;
      if (gap >= 24 * 60 && gap > maiorGap) { maiorGap = gap; idxVolta = i; }
    }
    for (let i = 1; idxVolta === -1 && i < d.trechos.length; i++) {
      if (mesmaCidadeCheck(d.trechos[i].origem, d.trechos[d.trechos.length-1].destino) &&
          mesmaCidadeCheck(d.trechos[i].destino, origem0)) {
        idxVolta = i; break;
      }
      // Se destino do último trecho da ida = origem do primeiro → é volta
      if (mesmaCidadeCheck(d.trechos[i].destino, origem0) && i === d.trechos.length - 1) {
        idxVolta = i; break;
      }
    }

    const trechosIda = idxVolta === -1 ? d.trechos : d.trechos.slice(0, idxVolta);
    const trechosVolta = idxVolta === -1 ? [] : d.trechos.slice(idxVolta);

    // Montar campos de ida
    const primeiro = trechosIda[0];
    const ultimo = trechosIda[trechosIda.length - 1];

    d.origem = primeiro.origem;
    d.destino = ultimo.destino;
    d.dataIda = primeiro.data;
    d.horaPartida = primeiro.horaPartida;
    d.horaChegada = ultimo.horaChegada;
    d.dataChegadaIda = dataChegadaTrecho(ultimo) ||
      dataChegadaTrecho({ data: d.dataIda, horaPartida: d.horaPartida, horaChegada: d.horaChegada });
    d.nvooIda = trechosIda.map(t => t.nvoo).filter(Boolean).join(', ');
    d.classe = cabineToClasse(primeiro.cabine);
    // Assentos por sentido (comprovante em PDF do concierge)
    const assentosDe = lista => lista.map(t => String(t.assento || '').trim()).filter(Boolean)
      .filter((a, i, arr) => arr.indexOf(a) === i).join(' · ');
    d.assentoIda = assentosDe(trechosIda);

    // Cia de cada sentido = a que opera mais trechos nele; empate decide pela
    // que mais opera na reserva inteira (ex.: Azul CNF-GRU + SAA GRU-CPT → SAA).
    const contaCiaTotal = {};
    d.trechos.forEach(t => { const k = String(t.cia || '').trim(); if (k) contaCiaTotal[k] = (contaCiaTotal[k] || 0) + 1; });
    function ciaPrincipal(lista) {
      const conta = {};
      lista.forEach(t => { const k = String(t.cia || '').trim(); if (k) conta[k] = (conta[k] || 0) + 1; });
      return Object.keys(conta).sort((a, b) => (conta[b] - conta[a]) || (contaCiaTotal[b] - contaCiaTotal[a]))[0] || '';
    }
    // Conexoes do sentido = todos os aeroportos intermediarios, na ordem.
    function conexoesDe(lista) {
      const out = [];
      for (let i = 0; i < lista.length - 1; i++) {
        const c = String(lista[i].destino || '').trim().toUpperCase();
        if (c && out.indexOf(c) === -1) out.push(c);
      }
      return out.join(', ');
    }
    if (!d.ciaIda) d.ciaIda = ciaPrincipal(trechosIda);

    // Conexão na ida: todos os pontos intermediários (se há mais de um trecho)
    if (trechosIda.length > 1) {
      d.conexao = conexoesDe(trechosIda);
    }

    // Montar campos de volta
    if (trechosVolta.length > 0) {
      const primeiroV = trechosVolta[0];
      const ultimoV = trechosVolta[trechosVolta.length - 1];
      d.dataVolta = primeiroV.data;
      d.horaPartidaVolta = primeiroV.horaPartida;
      d.horaChegadaVolta = ultimoV.horaChegada;
      d.dataChegadaVolta = dataChegadaTrecho(ultimoV) ||
        dataChegadaTrecho({ data: d.dataVolta, horaPartida: d.horaPartidaVolta, horaChegada: d.horaChegadaVolta });
      d.nvooVolta = trechosVolta.map(t => t.nvoo).filter(Boolean).join(', ');
      d.assentoVolta = assentosDe(trechosVolta);
      d.origemVolta = d.origemVolta || primeiroV.origem;
      d.destinoVolta = d.destinoVolta || ultimoV.destino;
      d.ciaVolta = d.ciaVolta || ciaPrincipal(trechosVolta) || d.ciaIda;
      if (trechosVolta.length > 1) {
        d.conexaoVolta = conexoesDe(trechosVolta);
      }
    }

    // Tipo de emissao: so os dois que a leitura sabe distinguir; pontos + dinheiro
    // sem milhas ou sem a parte em R$ nao se sustenta e vira "milhas" / vazio.
    if (d.tipoEmissao !== 'milhas' && d.tipoEmissao !== 'pontos_dinheiro') d.tipoEmissao = '';
    if (!d.milhasTotal) d.tipoEmissao = '';
    if (d.tipoEmissao === 'pontos_dinheiro' && !String(d.valorParteDinheiro || '').replace(/[^\d]/g, '').replace(/^0+/, '')) d.tipoEmissao = 'milhas';
    if (d.tipoEmissao !== 'pontos_dinheiro') d.valorParteDinheiro = '';
    else d.valorParteDinheiro = String(d.valorParteDinheiro).replace(/R\$\s*/i, '').trim();

    // Milhas por passageiro
    if (d.milhasTotal && d.pax) {
      d.milhas = String(Math.round(d.milhasTotal / d.pax));
    }

    return d;
  }

  const contentBlocks = [];
  docs.forEach((d, i) => {
    const rotulo = 'DOCUMENTO ' + (i + 1) + ' de ' + docs.length + (d.nome ? ' — ' + d.nome : '');
    if (d.kind === 'texto') {
      contentBlocks.push({
        type: 'text',
        text: (multiDoc ? rotulo + ' (texto extraído de arquivo HTML):' : 'CONTEÚDO DO DOCUMENTO (texto extraído de arquivo HTML):')
              + '\n"""\n' + d.texto + '\n"""'
      });
      return;
    }
    if (multiDoc) contentBlocks.push({ type: 'text', text: rotulo + ':' });
    if (d.kind === 'pdf') {
      contentBlocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: d.base64 } });
    } else {
      contentBlocks.push({ type: 'image', source: { type: 'base64', media_type: d.mediaType, data: d.base64 } });
    }
  });

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: multiDoc ? 4096 : 2048,
    messages: [{ role: 'user', content: contentBlocks.concat([{ type: 'text', text: prompt }]) }]
  });

  const https = require('https');
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    }
  };

  const apiReq = https.request(options, (apiRes) => {
    let raw = '';
    apiRes.on('data', (chunk) => { raw += chunk; });
    apiRes.on('end', () => {
      console.log('[ia/extrair-reserva] status:', apiRes.statusCode, 'len:', raw.length);
      try {
        const parsed = JSON.parse(raw);
        if (parsed.error) return res.json({ ok: false, erro: parsed.error.message });
        const texto = (parsed.content && parsed.content[0] && parsed.content[0].text) || '';
        const textoClean = texto.replace(/```json|```/g, '').trim();
        try {
          const dadosRaw = JSON.parse(textoClean);
          const dadosProcessados = processarTrechos(normalizarPassageiros(normalizarAnoDatas(dadosRaw)));
          return res.json({ ok: true, texto: JSON.stringify(dadosProcessados) });
        } catch(e) {
          return res.json({ ok: true, texto: textoClean });
        }
      } catch (e) {
        return res.json({ ok: false, erro: 'Resposta inválida: ' + raw.slice(0, 300) });
      }
    });
  });

  apiReq.on('error', (e) => {
    console.error('[ia/extrair-reserva] erro:', e.message);
    return res.json({ ok: false, erro: e.message });
  });

  const timeoutMs = multiDoc ? 110000 : 55000;
  apiReq.setTimeout(timeoutMs, () => {
    apiReq.destroy();
    return res.json({ ok: false, erro: 'Timeout (>' + Math.round(timeoutMs / 1000) + 's) ao chamar API Anthropic.' });
  });

  apiReq.write(bodyPayload);
  apiReq.end();
});

// ── CONCIERGE: Reservas e Viagens ──────────────────────────────

// Repo do site do concierge (Pages). So guarda HTML/JS e o workflow
// lembrete-voo.yml — NENHUM dado de cliente mora mais nele.
const CONCIERGE_REPO = 'davileles/concierge';
// Base de clientes do concierge: CPF, endereco, nascimento e o campo `senhas`.
// Mora no repo PRIVADO de dados — o repo `concierge` e publico (serve o Pages).
const CONCIERGE_DADOS_REPO  = GITHUB_REPO_TSP;
const CONCIERGE_CLIENTES    = 'concierge/clientes.json';
// Perfil: fidelidade, saldos, senhas, cartoes e preferencias. Separado do
// cadastro porque lembrete-voo.js e /concierge/portal leem a base cadastral a
// cada execucao e nao tem por que carregar senha e saldo de pontos junto.
const CONCIERGE_PERFIL      = 'concierge/clientes-perfil.json';
// Cadastros vindos do formulario publico, aguardando aprovacao no painel.
// Nunca entram direto na base: form aberto na internet nao escreve em producao.
const CONCIERGE_PENDENTES   = 'concierge/clientes-pendentes.json';
// Todos os demais dados operacionais do concierge (reservas, viagens, demandas,
// modelos, cfg, agendamentos, alertas, msgs-enviadas, debug-log e os anexos em
// arquivos/) tambem moram no repo privado, sob a pasta concierge/. Antes ficavam
// na raiz do repo `concierge`, que e publico — incluindo um agendamento com CPF
// e senha de programa de fidelidade em texto aberto.
const CONCIERGE_PASTA = 'concierge/';
function _alvoConcierge(filename, repo) {
  if (repo) return { repoAlvo: repo, caminho: filename };
  const nome = String(filename || '');
  return {
    repoAlvo: CONCIERGE_DADOS_REPO,
    caminho: nome.startsWith(CONCIERGE_PASTA) ? nome : CONCIERGE_PASTA + nome,
  };
}

// Usa fetch (e nao https.get): repo renomeado devolve 301 e o https.get nao
// segue redirect — o corpo do 301 e JSON valido, entao o parse passava e o
// arquivo chegava como `{message:'Moved Permanently'}`, virando lista vazia sem
// nenhum erro no log. Falha agora e falha explicita, com status.
async function getConciergeFile(filename, repo) {
  const { repoAlvo, caminho } = _alvoConcierge(filename, repo);
  filename = caminho;
  const url = `https://api.github.com/repos/${repoAlvo}/contents/${filename}`;
  const headers = {
    'Authorization': `token ${GITHUB_TOKEN}`,
    'User-Agent': 'cdv-proxy',
    'Accept': 'application/vnd.github+json',
    'Cache-Control': 'no-cache, no-store',
    'If-None-Match': '',
    'Pragma': 'no-cache'
  };

  const resMeta = await fetch(url, { headers, redirect: 'follow' });
  if (!resMeta.ok) {
    const err = new Error(`GitHub GET ${repoAlvo}/${filename} falhou (status ${resMeta.status})`);
    err.status = resMeta.status;
    throw err;
  }
  const meta = await resMeta.json();
  const fileSha = meta.sha;

  // Arquivo pequeno: a propria resposta ja traz o conteudo em base64.
  if (meta.content && meta.encoding === 'base64') {
    const content = JSON.parse(Buffer.from(meta.content.replace(/\n/g, ''), 'base64').toString('utf-8'));
    return { content, sha: fileSha };
  }

  // Arquivo grande (>1MB): Contents API com Accept:raw
  // (não usa raw.githubusercontent.com, que quebra se o repo for privado)
  const resRaw = await fetch(url, {
    headers: { ...headers, 'Accept': 'application/vnd.github.raw' },
    redirect: 'follow'
  });
  if (!resRaw.ok) {
    const err = new Error(`GitHub GET raw ${repoAlvo}/${filename} falhou (status ${resRaw.status})`);
    err.status = resRaw.status;
    throw err;
  }
  const content = JSON.parse(await resRaw.text());
  return { content, sha: fileSha };
}

// Escrita com redirect tratado na mao: em PUT o redirect automatico do fetch
// nao e confiavel (301 pode virar GET), entao segue-se o Location uma unica vez.
async function putConciergeFile(filename, content, sha, repo) {
  const { repoAlvo, caminho } = _alvoConcierge(filename, repo);
  filename = caminho;
  const body = JSON.stringify({
    message: `update: ${filename}`,
    content: Buffer.from(JSON.stringify(content, null, 2)).toString('base64'),
    sha
  });
  const headers = {
    'Authorization': `token ${GITHUB_TOKEN}`,
    'User-Agent': 'cdv-proxy',
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };

  let url = `https://api.github.com/repos/${repoAlvo}/contents/${filename}`;
  let res = await fetch(url, { method: 'PUT', headers, body, redirect: 'manual' });
  if ([301, 302, 307, 308].includes(res.status)) {
    const destino = res.headers.get('location');
    if (destino) res = await fetch(destino, { method: 'PUT', headers, body, redirect: 'manual' });
  }

  const raw = await res.text();
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { throw new Error('Resposta inválida do GitHub'); }
  if (res.ok) return parsed;
  const err = new Error(parsed.message || `GitHub PUT falhou (status ${res.status})`);
  err.status = res.status;
  throw err;
}

// ── Conflito de SHA nas gravacoes do concierge ─────────────────────────
// O GitHub recusa o PUT com 409 ("is at <x> but expected <y>") quando o arquivo
// mudou entre a leitura e a gravacao. Repetir na hora nao adianta: a leitura
// logo apos uma escrita pode devolver o SHA antigo por alguns segundos. Entao
// cada nova tentativa espera um pouco mais (0,6 s, 1,2 s, 1,8 s, 2,4 s).
const CONC_TENTATIVAS = 5;
function concEsperarConflito(tentativa) {
  return new Promise(r => setTimeout(r, 600 * (tentativa + 1)));
}

// Fila por arquivo: duas gravacoes do mesmo arquivo dentro do proxy nunca
// correm ao mesmo tempo (ler → mesclar → gravar de uma termina antes da outra
// comecar). Erro de uma tarefa nao trava as seguintes.
const _concFilas = new Map();
function concNaFila(chave, fn) {
  const anterior = _concFilas.get(chave) || Promise.resolve();
  const tarefa = anterior.then(fn, fn);
  const cauda = tarefa.catch(() => {});
  _concFilas.set(chave, cauda);
  cauda.then(() => { if (_concFilas.get(chave) === cauda) _concFilas.delete(chave); });
  return tarefa;
}

// Preserva as marcas de envio automático gravadas pelo lembrete-voo.js.
// O painel do concierge salva sempre o array inteiro que tem em memória
// (read-modify-write); se a Action gravou uma flag `enviado_*` depois que a
// página carregou, esse save apagaria a flag e a mensagem seria reenviada na
// execução seguinte. O arquivo remoto é sempre a fonte autoritativa dessas
// chaves — o payload do front nunca vence.
function preservarFlagsEnvio(remoto, novo) {
  if (!Array.isArray(remoto) || !Array.isArray(novo)) return novo;
  const porId = new Map();
  for (const item of remoto) if (item && item.id) porId.set(item.id, item);
  let preservadas = 0;
  for (const item of novo) {
    if (!item || !item.id) continue;
    const antigo = porId.get(item.id);
    if (!antigo) continue;
    for (const k of Object.keys(antigo)) {
      if (!k.startsWith('enviado_')) continue;
      if (item[k] !== antigo[k]) { item[k] = antigo[k]; preservadas++; }
    }
  }
  if (preservadas) console.log(`[concierge] ${preservadas} marca(s) de envio preservada(s)`);
  return novo;
}

// ── Lapides do concierge (desde 06/12/2026) ────────────────────────
// Ids de reservas/viagens excluidos pelo painel ficam em
// dados/concierge/removidos.json = { reservas:{<id>:<ISO>}, viagens:{<id>:<ISO>} }
// (so ids e datas, 30 dias). A gravacao que tenta trazer de volta um item com
// lapide que nao esta mais no arquivo e recusada (concierge-mescla.js).
// Cache em memoria: o proxy e o unico que escreve o arquivo.
let _concLapides = null;
let _concLapidesFila = Promise.resolve();
let _concLapidesIncompleto = false; // cache comecou do vazio porque a leitura falhou
let _concLapidesPendente = false;   // ultima gravacao falhou: grava na proxima

function _concLapidesNormalizar(c) {
  const o = (c && typeof c === 'object' && !Array.isArray(c)) ? c : {};
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  return { reservas: obj(o.reservas), viagens: obj(o.viagens) };
}

// Junta no cache (no proprio objeto) as lapides lidas do arquivo; memoria vence.
function _concLapidesUnir(remoto) {
  const r = _concLapidesNormalizar(remoto);
  for (const tipo of ['reservas', 'viagens']) {
    const mem = _concLapides[tipo];
    for (const id of Object.keys(r[tipo])) {
      if (!Object.prototype.hasOwnProperty.call(mem, id)) mem[id] = r[tipo][id];
    }
  }
  _concLapidesIncompleto = false;
}

async function concLapides() {
  if (_concLapides && !_concLapidesIncompleto) return _concLapides;
  try {
    const { content } = await getConciergeFile('removidos.json');
    if (_concLapides) _concLapidesUnir(content);
    else _concLapides = _concLapidesNormalizar(content);
  } catch (e) {
    if (e.status === 404) {
      if (!_concLapides) _concLapides = { reservas: {}, viagens: {} };
      _concLapidesIncompleto = false;
    } else {
      // Falha de leitura nunca derruba a gravacao de reservas; tenta de novo na proxima.
      console.error('[concierge/lapides] leitura falhou:', e.message);
      return _concLapides || { reservas: {}, viagens: {} };
    }
  }
  return _concLapides;
}

// Grava as lapides (uma gravacao por vez). Une com o arquivo antes do PUT.
// Nunca rejeita: erro so vai para o log e fica para a proxima exclusao.
function concLapidesPersistir() {
  const tarefa = _concLapidesFila.then(async () => {
    if (!_concLapides) return;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      try {
        let remoto = null, sha;
        try {
          const r = await getConciergeFile('removidos.json');
          remoto = r.content; sha = r.sha;
        } catch (e) {
          if (e.status !== 404) throw e; // 404 = arquivo ainda nao existe (PUT sem sha cria)
        }
        _concLapidesUnir(remoto);
        conciergeMescla.podarLapides(_concLapides.reservas, Date.now());
        conciergeMescla.podarLapides(_concLapides.viagens, Date.now());
        await putConciergeFile('removidos.json', _concLapides, sha);
        _concLapidesPendente = false;
        return;
      } catch (e) {
        if (e.status === 409 && tentativa < 1) { await concEsperarConflito(tentativa); continue; }
        _concLapidesPendente = true;
        console.error('[concierge/lapides] gravacao falhou:', e.message);
        return;
      }
    }
  }).catch(e => { _concLapidesPendente = true; console.error('[concierge/lapides]', e.message); });
  _concLapidesFila = tarefa;
  return tarefa;
}

// tipo = 'reservas' | 'viagens'
async function concRegistrarRemovidos(tipo, removidos) {
  if (!Array.isArray(removidos) || !removidos.some(id => typeof id === 'string' && id.trim())) return;
  const lap = await concLapides();
  if (!_concLapides) { _concLapides = lap; _concLapidesIncompleto = true; } // leitura falhou: a gravacao une com o arquivo
  const mudou = conciergeMescla.registrarLapides(_concLapides[tipo], removidos, new Date().toISOString());
  const podouR = conciergeMescla.podarLapides(_concLapides.reservas, Date.now());
  const podouV = conciergeMescla.podarLapides(_concLapides.viagens, Date.now());
  if (mudou || podouR || podouV || _concLapidesPendente) await concLapidesPersistir();
}

// GET /concierge/reservas
app.get('/concierge/reservas', async (req, res) => {
  try {
    const { content } = await getConciergeFile('reservas.json');
    res.json({ ok: true, data: content });
  } catch(e) {
    console.error('[concierge/reservas GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/reservas
// O painel grava a lista inteira: o que esta no arquivo e nao veio so sai se
// vier em `removidos` (concierge-mescla.js) — aba antiga nao apaga reserva nova.
// Excluido nao volta: reserva com lapide (removidos.json) fora do arquivo e descartada (`descartados`).
app.post('/concierge/reservas', async (req, res) => {
  const { data, removidos } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  try { await concRegistrarRemovidos('reservas', removidos); } catch (e) { console.error('[concierge/reservas lapides]', e.message); }
  const lapides = await concLapides();
  await concNaFila('reservas.json', async () => {
    for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
      try {
        const { content: remoto, sha } = await getConciergeFile('reservas.json');
        const { lista, descartados } = conciergeMescla.aplicarLapides(remoto, data, lapides.reservas, 'reservas');
        await putConciergeFile('reservas.json', conciergeMescla.preservarItens(remoto, preservarFlagsEnvio(remoto, lista), removidos, 'reservas'), sha);
        return res.json({ ok: true, descartados });
      } catch(e) {
        // 409 = SHA desatualizado (outra escrita concorrente venceu a corrida) — busca SHA fresco e tenta de novo
        if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
        console.error('[concierge/reservas POST]', e.message);
        return res.status(500).json({ ok: false, erro: e.message });
      }
    }
  });
});

// GET /concierge/viagens
app.get('/concierge/viagens', async (req, res) => {
  try {
    const { content } = await getConciergeFile('viagens.json');
    res.json({ ok: true, data: content });
  } catch(e) {
    console.error('[concierge/viagens GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/viagens — mesma regra das reservas (mescla + lapides; resposta traz `descartados`)
app.post('/concierge/viagens', async (req, res) => {
  const { data, removidos, etapasRemovidas } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  try { await concRegistrarRemovidos('viagens', removidos); } catch (e) { console.error('[concierge/viagens lapides]', e.message); }
  const lapides = await concLapides();
  await concNaFila('viagens.json', async () => {
    for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
      try {
        const { content: remoto, sha } = await getConciergeFile('viagens.json');
        const { lista, descartados } = conciergeMescla.aplicarLapides(remoto, data, lapides.viagens, 'viagens');
        await putConciergeFile('viagens.json', conciergeMescla.preservarViagens(remoto, preservarFlagsEnvio(remoto, lista), removidos, etapasRemovidas), sha);
        return res.json({ ok: true, descartados });
      } catch(e) {
        // 409 = SHA desatualizado (outra escrita concorrente venceu a corrida) — busca SHA fresco e tenta de novo
        if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
        console.error('[concierge/viagens POST]', e.message);
        return res.status(500).json({ ok: false, erro: e.message });
      }
    }
  });
});

// ── Demandas avulsas (sem viagem vinculada) ─────────────────────────
// Demandas espelhadas de atividades de viagem continuam vivendo em viagens.json.
// Aqui ficam apenas as que não têm viagemId — ex.: alerta de assinatura bonificada
// que atende vários clientes de uma vez.

// GET /concierge/demandas
app.get('/concierge/demandas', async (req, res) => {
  try {
    const { content } = await getConciergeFile('demandas.json');
    res.json({ ok: true, data: Array.isArray(content) ? content : [] });
  } catch(e) {
    console.error('[concierge/demandas GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/demandas
// Demandas criadas pelo lembrete-voo.js (`auto: true`, ex.: check-in de voo)
// entram em demandas.json enquanto o painel pode estar aberto com a lista
// antiga. Como o painel grava o array inteiro, o save dele apagaria a demanda
// nova: aqui ela é preservada, a menos que o painel diga que a removeu
// (`removidos`, ids excluídos na sessão).
function preservarDemandasAuto(remoto, novo, removidos) {
  if (!Array.isArray(remoto)) return novo;
  const ids = new Set(novo.map(d => d && d.id).filter(Boolean));
  const rem = new Set(Array.isArray(removidos) ? removidos : []);
  const extras = remoto.filter(d => d && d.auto === true && d.id && !ids.has(d.id) && !rem.has(d.id));
  if (extras.length) console.log(`[concierge/demandas] ${extras.length} demanda(s) automática(s) preservada(s)`);
  // Demanda concluída pelo robô de check-in depois que o painel abriu: a cópia
  // antiga do painel (ainda pendente) não pode reabri-la.
  const peloRobo = new Map(remoto.filter(d => d && d.concluidaPeloRobo && d.status === 'concluida').map(d => [d.id, d]));
  if (peloRobo.size) novo = novo.map(d => (d && peloRobo.has(d.id) && d.status !== 'concluida') ? { ...d, status: 'concluida', concluidaPeloRobo: peloRobo.get(d.id).concluidaPeloRobo } : d);
  return extras.length ? [...extras, ...novo] : novo;
}

app.post('/concierge/demandas', async (req, res) => {
  const { data, removidos } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  await concNaFila('demandas.json', async () => {
    for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
      try {
        const { content: remoto, sha } = await getConciergeFile('demandas.json');
        await putConciergeFile('demandas.json', preservarDemandasAuto(remoto, data, removidos), sha);
        return res.json({ ok: true });
      } catch(e) {
        // 409 = SHA desatualizado (escrita concorrente venceu a corrida) — refaz com SHA fresco
        if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
        console.error('[concierge/demandas POST]', e.message);
        return res.status(500).json({ ok: false, erro: e.message });
      }
    }
  });
});

// ── Check-in automático (fila do robô da extensão) ─────────────────────
// O lembrete-voo.js (concierge) grava cada check-in da Azul em
// concierge/checkin-fila.json no momento do alerta. Quem executa é a extensão
// do Concierge no Chrome do Davi (a Azul barra acesso vindo de servidor), com a
// chave X-CDV-Robo. Status: pendente → feito | falhou (desistiu) ; tentativas
// conta as falhas. GET devolve só o que ainda dá tempo de fazer.
const CHECKIN_MAX_TENTATIVAS = 3;
app.get('/concierge/checkin/fila', async (req, res) => {
  try {
    const { content } = await getConciergeFile('checkin-fila.json');
    const agora = Date.now();
    const lista = (Array.isArray(content) ? content : []).filter(x => x && x.status === 'pendente' &&
      (!x.partidaEm || Date.parse(x.partidaEm) - agora > 60 * 60 * 1000));
    res.json({ ok: true, data: lista });
  } catch (e) {
    if (e.status === 404) return res.json({ ok: true, data: [] });
    console.error('[concierge/checkin/fila]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.post('/concierge/checkin/resultado', async (req, res) => {
  const { id, ok, erro, cartoes, definitivo } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'id obrigatório' });
  const agora = new Date().toISOString();
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      const { content, sha } = await getConciergeFile('checkin-fila.json');
      const lista = Array.isArray(content) ? content : [];
      const item = lista.find(x => x && x.id === id);
      if (!item) return res.status(404).json({ ok: false, erro: 'item não está na fila' });
      if (ok) {
        Object.assign(item, { status: 'feito', feitoEm: agora, cartoes: Number(cartoes) || 0, erro: '' });
      } else {
        item.tentativas = (Number(item.tentativas) || 0) + 1;
        item.erro = String(erro || 'falha sem motivo').slice(0, 300);
        item.ultimaTentativaEm = agora;
        if (definitivo || item.tentativas >= CHECKIN_MAX_TENTATIVAS) item.status = 'falhou';
      }
      await putConciergeFile('checkin-fila.json', lista, sha);
      if (ok && item.demandaId) await concluirDemandaRobo(item.demandaId, agora);
      return res.json({ ok: true, status: item.status, tentativas: item.tentativas || 0 });
    } catch (e) {
      if ((e.status === 409 || e.status === 422) && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/checkin/resultado]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

async function concluirDemandaRobo(demandaId, quando) {
  return concNaFila('demandas.json', async () => {
    for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
      try {
        const { content, sha } = await getConciergeFile('demandas.json');
        const lista = Array.isArray(content) ? content : [];
        const d = lista.find(x => x && x.id === demandaId);
        if (!d || d.status === 'concluida') return;
        d.status = 'concluida';
        d.concluidaPeloRobo = quando;
        await putConciergeFile('demandas.json', lista, sha);
        return;
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
        console.error('[concierge/checkin] concluir demanda:', e.message);
        return;
      }
    }
  });
}

// ── Alertas do seats.aero (fila do concierge) ─────────────────────────
// A aba "Seats.aero" do painel do concierge cadastra os alertas aqui; quem cria
// de fato no seats.aero e uma sessao do Claude pelo navegador (o site exige
// verificacao anti-robo e nao tem API de alertas). Status: pendente | criado | cancelado.
app.get('/concierge/seats-alertas', async (req, res) => {
  try {
    const { content } = await getConciergeFile('seats-alertas.json');
    res.json({ ok: true, data: Array.isArray(content) ? content : [] });
  } catch(e) {
    if (e.status === 404) return res.json({ ok: true, data: [] });
    console.error('[concierge/seats-alertas GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.post('/concierge/seats-alertas', async (req, res) => {
  const { data } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      let sha = null;
      try { ({ sha } = await getConciergeFile('seats-alertas.json')); }
      catch(e) { if (e.status !== 404) throw e; }
      await putConciergeFile('seats-alertas.json', data, sha);
      return res.json({ ok: true });
    } catch(e) {
      if ((e.status === 409 || e.status === 422) && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/seats-alertas POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// Modelos de alerta do seats.aero (combinações que se repetem: destino,
// programas, cabine, pontos...). Mesmo formato de lista da fila acima.
app.get('/concierge/seats-modelos', async (req, res) => {
  try {
    const { content } = await getConciergeFile('seats-modelos.json');
    res.json({ ok: true, data: Array.isArray(content) ? content : [] });
  } catch(e) {
    if (e.status === 404) return res.json({ ok: true, data: [] });
    console.error('[concierge/seats-modelos GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.post('/concierge/seats-modelos', async (req, res) => {
  const { data } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      let sha = null;
      try { ({ sha } = await getConciergeFile('seats-modelos.json')); }
      catch(e) { if (e.status !== 404) throw e; }
      await putConciergeFile('seats-modelos.json', data, sha);
      return res.json({ ok: true });
    } catch(e) {
      if ((e.status === 409 || e.status === 422) && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/seats-modelos POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// ── CONCIERGE: Base de clientes ────────────────────────────────────────
// Antes a base vinha do Apps Script (planilha do Google Forms) em TRES pontos:
// painel, lembrete-voo.js e /concierge/portal. O /exec nunca serve JSON direto —
// responde 302 para script.googleusercontent.com/macros/echo?user_content_key=…,
// e essa key e de uso praticamente unico: cache do browser, chamadas concorrentes
// ou deploy revalidado devolvem 404. Pior, as paginas de erro do Apps Script nao
// mandam CORS, entao aba renomeada chegava ao front indistinguivel de queda de
// rede. Agora a fonte da verdade e um JSON versionado no repo privado.

// Aparelho do cliente (iPhone/Android) — orienta passo a passo de apps e
// instalacao de carteiras/cartoes. Qualquer outro valor vira vazio.
function aparelhoNormalizado(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (s === 'iphone' || s === 'ios') return 'iPhone';
  if (s === 'android') return 'Android';
  return '';
}

// E-mails extras do portal (desde 11/12/2026): outros e-mails que entram no
// portal do cliente e veem o mesmo que o titular. Minusculas, validos, sem
// repetir, sem o principal, no maximo 10. Aceita array ou texto separado por
// virgula, ponto e virgula, quebra de linha ou espaco.
function emailsExtrasNormalizados(v, principal) {
  const itens = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[,;\s]+/) : []);
  const prin = String(principal == null ? '' : principal).trim().toLowerCase();
  const vistos = new Set();
  const out = [];
  for (const x of itens) {
    const e = String(x == null ? '' : x).trim().toLowerCase();
    if (!e || e.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) continue;
    if (e === prin || vistos.has(e)) continue;
    vistos.add(e); out.push(e);
    if (out.length >= 10) break;
  }
  return out;
}

// Todos os e-mails que entram no portal por este cliente: principal + extras.
function emailsDoClientePortal(c) {
  const prin = String((c && c.email) || '').trim().toLowerCase();
  return (prin ? [prin] : []).concat(emailsExtrasNormalizados(c && c.emailsExtras, c && c.email));
}

// Base de clientes vista pelo portal para quem entrou com `email`: o cliente que
// tem esse e-mail como extra passa a ter `email` como principal (copia). Assim
// portal-concierge.js (montarPortal/criarCasador), que compara c.email === email,
// trata o e-mail extra como o do titular, sem mudar o modulo.
function baseParaPortal(baseClientes, email) {
  const e = String(email || '').trim().toLowerCase();
  return (Array.isArray(baseClientes) ? baseClientes : []).map(c => {
    if (!c || !e) return c;
    const prin = String(c.email || '').trim().toLowerCase();
    if (prin === e) return c;
    return emailsExtrasNormalizados(c.emailsExtras, c.email).includes(e) ? Object.assign({}, c, { email: e }) : c;
  });
}

function clienteNormalizado(c) {
  const t = (v) => String(v == null ? '' : v).trim();
  return {
    id:            t(c.id),
    nome:          t(c.nome),
    tel:           t(c.tel),
    aparelho:      aparelhoNormalizado(c.aparelho),
    email:         t(c.email),
    emailsExtras:  emailsExtrasNormalizados(c.emailsExtras, c.email),
    cpf:           t(c.cpf),
    nasc:          t(c.nasc),
    passaporte:    t(c.passaporte),
    passaporteVal: t(c.passaporteVal),
    logradouro:    t(c.logradouro),
    numero:        t(c.numero),
    complemento:   t(c.complemento),
    cep:           t(c.cep),
    bairro:        t(c.bairro),
    cidade:        t(c.cidade),
    estado:        t(c.estado),
    senhas:        t(c.senhas),
    acompanhantes: t(c.acompanhantes),
    grupo:         t(c.grupo),
    ativo:         c.ativo === true,
    origem:        t(c.origem) || 'planilha',
    contratos:     contratosNormalizados(c.contratos),
    atualizadoEm:  t(c.atualizadoEm) || new Date().toISOString()
  };
}

// Validade do contrato do concierge (desde 17/11/2026): o Travel Concierge é pago
// fora da Hubla, então os períodos (contrato + renovações) são registrados no
// painel do concierge. Datas AAAA-MM-DD; o fim vale até o fim do dia (SP).
// Usados no nome do Google Contatos (google-contatos.js, sigla TRC) e para não
// tirar o painel de quem tem contrato vigente (painelSemAssinatura).
function contratosNormalizados(v) {
  const t = (x) => String(x == null ? '' : x).trim();
  const d = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(t(x)) ? t(x) : '');
  return (Array.isArray(v) ? v : []).filter(k => k && d(k.fim)).slice(0, 50).map(k => ({
    id: t(k.id).slice(0, 40) || ('CT-' + d(k.fim)),
    inicio: d(k.inicio), fim: d(k.fim), pagoEm: d(k.pagoEm),
    forma: t(k.forma).slice(0, 40), obs: t(k.obs).slice(0, 300),
    registradoEm: t(k.registradoEm) || new Date().toISOString(),
  }));
}
// Fim do contrato mais recente do cliente (ms, fim do dia SP) ou 0.
function fimContratoConcierge(cli) {
  let max = 0;
  for (const k of contratosNormalizados(cli && cli.contratos)) {
    const ms = new Date(k.fim + 'T23:59:59-03:00').getTime();
    if (ms > max) max = ms;
  }
  return max;
}

// Junta os periodos de contrato do arquivo atual com os da lista recebida
// (por id do cliente e id do periodo), menos os ids em `remover`.
function mesclarContratosConcierge(recebida, atual, remover) {
  const porId = new Map((Array.isArray(atual) ? atual : []).filter(c => c && c.id).map(c => [String(c.id), c]));
  return recebida.map(c => {
    const velho = c && c.id ? porId.get(String(c.id)) : null;
    if (!velho) return c;
    const vistos = new Set();
    const juntos = [];
    for (const k of contratosNormalizados(c.contratos).concat(contratosNormalizados(velho.contratos))) {
      if (remover.has(k.id) || vistos.has(k.id)) continue;
      vistos.add(k.id); juntos.push(k);
    }
    juntos.sort((a, b) => String(a.inicio || a.fim).localeCompare(String(b.inicio || b.fim)));
    return Object.assign({}, c, { contratos: juntos });
  });
}

async function lerClientesConcierge() {
  try {
    const { content, sha } = await getConciergeFile(CONCIERGE_CLIENTES, CONCIERGE_DADOS_REPO);
    if (!Array.isArray(content)) throw new Error('clientes.json nao veio como array');
    return { lista: content, sha };
  } catch(e) {
    // 404 na primeira execucao (arquivo ainda nao existe) nao e erro: base vazia.
    // Qualquer outra falha SOBE: base sumir da tela em silencio ja custou caro.
    if (e.status === 404 || /\b404\b|Not Found/i.test(e.message)) return { lista: [], sha: null };
    throw e;
  }
}

// Converte o campo livre "Senha dos programas de fidelidade" em pares
// { programa, senha }. Os clientes escreveram em pelo menos quatro formatos:
//   "Livelo (abc) Esfera (123)"        — parenteses, separados por espaco/virgula
//   "Latam: abc\nEsfera: 123"          — dois pontos, uma por linha
//   "Latam e Azul : senha abc"         — um valor para varios programas
//   "Vaf@986417, Smiles (9864)"        — senha solta, sem programa
// O texto original NUNCA e descartado: vai em `bruto`, e o que nao casar com
// nenhum padrao fica em `outros`. Perder senha de cliente nao e opcao.

const PROGRAMAS_FIDELIDADE = [
  ['Livelo',            ['livelo']],
  ['Esfera',            ['esfera']],
  ['Smiles',            ['smiles', 'smile', 'gol', 'gol smiles']],
  ['Azul Fidelidade',   ['azul', 'azul fidelidade', 'azul fidelidade e viagens', 'tudoazul']],
  ['LATAM Pass',        ['latam', 'latam pass', 'latampass', 'multiplus']],
  ['Iberia Plus',       ['iberia', 'ibéria', 'iberia plus']],
  ['Executive Club',    ['executive club', 'british', 'british airways', 'avios']],
  ['Privilege Club',    ['privilege club', 'qatar', 'qatar airways']],
  ['AAdvantage',        ['aadvantage', 'american', 'american airlines', 'aa']],
  ['ALL Accor',         ['all accor', 'accor', 'le club accor', 'all acoor', 'all']],
  ['KM de Vantagens',   ['km de vantagens', 'km vantagens', 'ipiranga']],
  ['Petrobras Premmia', ['petrobras', 'premmia', 'petrobras premmia']],
  ['Shell Box',         ['shell', 'shell box', 'shellbox']],
  ['Itaú',              ['itau', 'itaú', 'iupp']],
  ['TAP Miles&Go',      ['tap', 'tapmilles', 'tap miles', 'miles&go', 'milesandgo']],
  ['Dragon Pass',       ['dragonpass', 'dragon pass']],
  ['Priority Pass',     ['priority pass', 'prioritypass']],
  ['Delta SkyMiles',    ['delta', 'skymiles']],
  ['United MileagePlus',['united', 'mileageplus']],
  ['Flying Blue',       ['flying blue', 'flyingblue', 'air france', 'klm']],
  ['Méliuz',            ['meliuz', 'méliuz']],
  ['Rentcars',          ['rentcars', 'rent cars']],
  ['Azul Viagens',      ['azul viagens']],
];

function _normTxtPrograma(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// Casa o rotulo escrito pelo cliente com um programa canonico. Exige que o
// alias apareca como palavra inteira: 'aa' nao pode casar dentro de 'accor'.
function programaCanonico(rotulo) {
  const t = _normTxtPrograma(rotulo).replace(/^[\s,;.&]+|[\s,;.:]+$/g, '');
  if (!t) return null;
  let melhor = null;
  for (const [nome, aliases] of PROGRAMAS_FIDELIDADE) {
    for (const a of aliases) {
      const re = new RegExp('(^|[^a-z0-9])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])');
      if (re.test(t) && (!melhor || a.length > melhor.peso)) melhor = { nome, peso: a.length };
    }
  }
  return melhor ? melhor.nome : null;
}

// "Latam e Azul", "Latam/Azul" — um valor para varios programas.
function programasDoRotulo(rotulo) {
  const partes = String(rotulo).split(/\s+e\s+|\s*\/\s*|\s*&\s*/i);
  const achados = [];
  for (const p of partes) {
    const c = programaCanonico(p);
    if (c && achados.indexOf(c) === -1) achados.push(c);
  }
  if (achados.length) return achados;
  const c = programaCanonico(rotulo);
  return c ? [c] : [];
}

function limparSenha(s) {
  return String(s == null ? '' : s).trim().replace(/^senha\s*:?\s*/i, '').replace(/[,;]+$/, '').trim();
}

function parseSenhas(texto) {
  const bruto = String(texto == null ? '' : texto).trim();
  if (!bruto) return { itens: [], outros: '', bruto: '' };

  const itens = [];
  const vistos = new Set();
  const push = (programa, senha, rotulo) => {
    const s = limparSenha(senha);
    if (!programa || !s) return;
    const chave = programa + '|' + s;
    if (vistos.has(chave)) return;
    vistos.add(chave);
    const r = String(rotulo || '').trim().replace(/^[\s,;.]+|[\s,;.:]+$/g, '');
    itens.push({ programa, senha: s, rotulo: (r && _normTxtPrograma(r) !== _normTxtPrograma(programa)) ? r : '' });
  };

  let resto = bruto;

  // 1) Padrao "Rotulo (senha)" — o mais comum. Consome do resto o que casar.
  resto = resto.replace(/([^(),;\n]{1,60}?)\s*\(+\s*([^()]{1,120}?)\s*\)+/g, (m, rotulo, senha) => {
    const progs = programasDoRotulo(rotulo);
    if (!progs.length) return m; // rotulo irreconhecivel: devolve ao resto
    progs.forEach(p => push(p, senha, rotulo));
    return ' ';
  });

  // 2) Padrao "Rotulo: senha", uma por linha ou separado por virgula.
  const linhas = resto.split(/[\n\r]+/);
  const sobra = [];
  for (const linha of linhas) {
    if (!linha.trim()) continue;
    // so quebra por virgula se cada pedaco tiver seu proprio ':'
    const pedacos = linha.split(',').every(p => p.includes(':')) ? linha.split(',') : [linha];
    for (const pedaco of pedacos) {
      const m = pedaco.match(/^\s*([^:]{1,60}?)\s*:\s*(.+)$/);
      if (m) {
        const progs = programasDoRotulo(m[1]);
        if (progs.length) { progs.forEach(p => push(p, m[2], m[1])); continue; }
      }
      if (pedaco.trim()) sobra.push(pedaco.trim());
    }
  }

  // 3) O que sobrou vai inteiro para `outros` — visivel na tela, nunca perdido.
  const outros = sobra.join(' ').replace(/\s{2,}/g, ' ').replace(/^[\s,;.]+|[\s,;.]+$/g, '').trim();

  itens.sort((a, b) => a.programa.localeCompare(b.programa, 'pt-BR'));
  return { itens, outros, bruto };
}


// ── CONCIERGE: Perfil do cliente (fidelidade, cartoes, preferencias) ────

// Colunas fixas da planilha legado. Nao vao para o cfg.json porque a planilha
// esta congelada: o formulario proprio a substitui e ninguem mais mexe nela.
const PLAN_TEM_PROGRAMA = {
  R: 'Livelo', S: 'Esfera', T: 'Azul Fidelidade', U: 'LATAM Pass', V: 'Smiles',
  W: 'Iberia Plus', X: 'Executive Club', Y: 'Privilege Club', Z: 'AAdvantage',
  AA: 'ALL Accor', AB: 'KM de Vantagens', AC: 'Petrobras Premmia', AD: 'Shell Box'
};
const PLAN_PONTOS = {
  AR: 'Livelo', AS: 'Esfera', AT: 'Azul Fidelidade', AU: 'Smiles', AV: 'LATAM Pass',
  AW: 'Iberia Plus', AX: 'Executive Club', AY: 'Privilege Club', AZ: 'AAdvantage',
  BA: 'ALL Accor', BF: 'Itaú'
};
const PLAN_CARTOES = ['AF', 'AG', 'AH', 'AI', 'AJ'];

function perfilNormalizado(p) {
  const t = (v) => String(v == null ? '' : v).trim();
  const senhas = p.senhas || {};
  return {
    id:            t(p.id),
    nome:          t(p.nome),
    criarContas:   t(p.criarContas),
    programas:     (Array.isArray(p.programas) ? p.programas : []).map(x => ({
                     programa: t(x.programa),
                     tem:      x.tem === true,
                     pontos:   Number.isFinite(Number(x.pontos)) && t(x.pontos) !== '' ? Number(x.pontos) : null
                   })).filter(x => x.programa),
    outrosProgramas: t(p.outrosProgramas),
    senhas: {
      // `inferida`: senha deduzida de um padrao, nao informada explicitamente
      // pelo cliente para aquele programa. A tela sinaliza para nao ser tratada
      // como certeza — quem confirmar em uso apaga a marca.
      itens:  (Array.isArray(senhas.itens) ? senhas.itens : []).map(x => ({
                programa: t(x.programa), senha: t(x.senha), rotulo: t(x.rotulo),
                inferida: x.inferida === true
              })).filter(x => x.programa && x.senha),
      outros: t(senhas.outros),
      bruto:  t(senhas.bruto)
    },
    cartoes:       (Array.isArray(p.cartoes) ? p.cartoes : []).map(t).filter(Boolean),
    cartaoVirtual: t(p.cartaoVirtual),
    objetivos:     t(p.objetivos),
    estilo:        t(p.estilo),
    consentimento: t(p.consentimento),
    respondidoEm:  t(p.respondidoEm),
    atualizadoEm:  t(p.atualizadoEm) || new Date().toISOString()
  };
}

async function lerArquivoConcierge(path) {
  try {
    const { content, sha } = await getConciergeFile(path, CONCIERGE_DADOS_REPO);
    if (!Array.isArray(content)) throw new Error(path + ' nao veio como array');
    return { lista: content, sha };
  } catch(e) {
    if (e.status === 404 || /\b404\b|Not Found/i.test(e.message)) return { lista: [], sha: null };
    throw e;
  }
}

// GET /concierge/clientes-perfil
app.get('/concierge/clientes-perfil', async (req, res) => {
  try {
    const { lista } = await lerArquivoConcierge(CONCIERGE_PERFIL);
    res.json({ ok: true, data: lista });
  } catch(e) {
    console.error('[concierge/clientes-perfil GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/clientes-perfil
app.post('/concierge/clientes-perfil', async (req, res) => {
  const { data } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  const lista = data.filter(p => p && String(p.id || '').trim()).map(perfilNormalizado);
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      const { sha } = await lerArquivoConcierge(CONCIERGE_PERFIL);
      await putConciergeFile(CONCIERGE_PERFIL, lista, sha, CONCIERGE_DADOS_REPO);
      return res.json({ ok: true, total: lista.length });
    } catch(e) {
      if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/clientes-perfil POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// GET /concierge/clientes
app.get('/concierge/clientes', async (req, res) => {
  try {
    const { lista } = await lerClientesConcierge();
    res.json({ ok: true, data: lista });
  } catch(e) {
    console.error('[concierge/clientes GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/clientes — salva a base inteira (read-modify-write do painel)
app.post('/concierge/clientes', async (req, res) => {
  const { data } = req.body;
  if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
  const recebidos = data.filter(c => c && String(c.nome || '').trim());
  // E-mails extras do portal: uma aba antiga do painel (de antes de 11/12/2026)
  // manda o cliente sem a propriedade emailsExtras; nesse caso valem os extras
  // que ja estao no arquivo, para a aba antiga nao apagar o acesso de ninguem.
  const semExtras = new Set(recebidos
    .filter(c => !Object.prototype.hasOwnProperty.call(c, 'emailsExtras'))
    .map(c => String(c.id || '').trim()).filter(Boolean));
  const lista0 = recebidos.map(clienteNormalizado);
  // Periodos de contrato excluidos de proposito (botao ✕ do painel). Fora isso,
  // nenhum periodo que ja esta no arquivo some: uma aba antiga do painel que
  // salve a lista inteira nao apaga contratos registrados depois que ela abriu
  // (17/11/2026: 31 contratos sumiram assim).
  const remover = new Set((Array.isArray(req.body.removerContratos) ? req.body.removerContratos : []).map(x => String(x || '').trim()).filter(Boolean));
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      const { lista: atual, sha } = await lerClientesConcierge();
      let lista = mesclarContratosConcierge(lista0, atual, remover);
      if (semExtras.size) {
        const extrasPorId = new Map((Array.isArray(atual) ? atual : []).filter(c => c && c.id).map(c => [String(c.id).trim(), c.emailsExtras]));
        lista = lista.map(c => {
          const id = String((c && c.id) || '').trim();
          if (!id || !semExtras.has(id)) return c;
          return Object.assign({}, c, { emailsExtras: emailsExtrasNormalizados(extrasPorId.get(id), c.email) });
        });
      }
      await putConciergeFile(CONCIERGE_CLIENTES, lista, sha, CONCIERGE_DADOS_REPO);
      return res.json({ ok: true, total: lista.length });
    } catch(e) {
      // 409 = SHA desatualizado (escrita concorrente venceu a corrida) — refaz com SHA fresco
      if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/clientes POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// A importacao a partir da planilha do Google (POST /concierge/clientes/importar)
// foi removida: a base de clientes vive em clientes.json e o cadastro entra pelo
// formulario publico (/concierge/cadastro) e pelo painel.

// ── CONCIERGE: Cadastro publico (formulario proprio) ───────────────────
// Substitui o Google Forms. O endpoint e aberto — qualquer um na internet pode
// chamar — entao NUNCA escreve na base de producao: grava em
// clientes-pendentes.json, que so vira cliente depois de aprovacao no painel.
// Protecoes: honeypot, limite de tamanho, minimo de campos e teto por IP/hora.

const _cadastroIPs = new Map(); // ip → [timestamps]
const CADASTRO_TETO_HORA = 5;

function cadastroLiberado(ip) {
  const agora = Date.now();
  const janela = agora - 3600000;
  const hist = (_cadastroIPs.get(ip) || []).filter(t => t > janela);
  if (hist.length >= CADASTRO_TETO_HORA) { _cadastroIPs.set(ip, hist); return false; }
  hist.push(agora);
  _cadastroIPs.set(ip, hist);
  // Poda preguicosa: sem isso o Map cresce sem limite ate o proximo restart.
  if (_cadastroIPs.size > 5000) {
    for (const [k, v] of _cadastroIPs) if (!v.some(t => t > janela)) _cadastroIPs.delete(k);
  }
  return true;
}

const soDigitos = (v) => String(v == null ? '' : v).replace(/\D/g, '');

function cpfValido(cpf) {
  const t = soDigitos(cpf);
  if (t.length !== 11 || /^(\d)\1{10}$/.test(t)) return false;
  for (const corte of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < corte; i++) soma += Number(t[i]) * (corte + 1 - i);
    let dv = (soma * 10) % 11;
    if (dv === 10) dv = 0;
    if (dv !== Number(t[corte])) return false;
  }
  return true;
}

// POST /concierge/cadastro — recebe o formulario publico
app.post('/concierge/cadastro', async (req, res) => {
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (!cadastroLiberado(ip)) return res.status(429).json({ ok: false, erro: 'Muitas tentativas. Tente novamente em uma hora.' });

    const b = req.body || {};
    // Honeypot: campo escondido por CSS. Humano nunca preenche; bot preenche tudo.
    // Responde 200 de propriedade para o bot achar que funcionou e ir embora.
    if (String(b.website || '').trim()) return res.json({ ok: true });

    if (JSON.stringify(b).length > 60000) return res.status(413).json({ ok: false, erro: 'Formulario grande demais.' });
    if (b.consentimento !== true) return res.status(400).json({ ok: false, erro: 'E necessario aceitar o tratamento dos dados (LGPD).' });

    const t = (v) => String(v == null ? '' : v).trim().slice(0, 500);
    // Texto livre (objetivos, estilo de viagem, observacoes) nao cabe em 500:
    // o corte silencioso fazia o painel do concierge mostrar a resposta pela metade.
    // O teto do corpo inteiro (60 KB) continua valendo acima.
    const tl = (v) => String(v == null ? '' : v).trim().slice(0, 5000);
    const nome = t(b.nome);
    if (nome.split(/\s+/).length < 2) return res.status(400).json({ ok: false, erro: 'Informe o nome completo.' });
    if (soDigitos(b.tel).length < 10)  return res.status(400).json({ ok: false, erro: 'Telefone invalido — inclua o DDD.' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(t(b.email))) return res.status(400).json({ ok: false, erro: 'E-mail invalido.' });
    if (!cpfValido(b.cpf)) return res.status(400).json({ ok: false, erro: 'CPF invalido.' });

    const agora = new Date().toISOString();
    const id = 'pend-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

    const cadastro = clienteNormalizado({
      id, nome,
      tel: soDigitos(b.tel), aparelho: b.aparelho, email: t(b.email).toLowerCase(), cpf: soDigitos(b.cpf),
      nasc: t(b.nasc), passaporte: t(b.passaporte), passaporteVal: t(b.passaporteVal),
      logradouro: t(b.logradouro), numero: t(b.numero), complemento: t(b.complemento),
      cep: soDigitos(b.cep), bairro: t(b.bairro), cidade: t(b.cidade), estado: t(b.estado),
      acompanhantes: tl(b.acompanhantes), grupo: '', ativo: false,
      origem: 'formulario', atualizadoEm: agora
    });

    const senhasItens = (Array.isArray(b.senhas) ? b.senhas : [])
      .map(x => ({ programa: t(x.programa), senha: t(x.senha), rotulo: '' }))
      .filter(x => x.programa && x.senha);

    const perfil = perfilNormalizado({
      id, nome,
      criarContas:     tl(b.criarContas),
      programas:       (Array.isArray(b.programas) ? b.programas : []).map(x => ({
                         programa: t(x.programa), tem: x.tem === true,
                         pontos: x.pontos === '' || x.pontos == null ? null : Number(soDigitos(x.pontos))
                       })).filter(x => x.programa),
      outrosProgramas: tl(b.outrosProgramas),
      senhas:          { itens: senhasItens, outros: tl(b.senhasOutros), bruto: '' },
      cartoes:         (Array.isArray(b.cartoes) ? b.cartoes : []).map(t).filter(Boolean),
      cartaoVirtual:   '',
      objetivos:       tl(b.objetivos),
      estilo:          tl(b.estilo),
      consentimento:   'Aceito',
      respondidoEm:    agora,
      atualizadoEm:    agora
    });

    for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
      try {
        const { lista, sha } = await lerArquivoConcierge(CONCIERGE_PENDENTES);
        lista.push({ id, recebidoEm: agora, ip, cadastro, perfil });
        await putConciergeFile(CONCIERGE_PENDENTES, lista, sha, CONCIERGE_DADOS_REPO);
        return res.json({ ok: true, id });
      } catch(e) {
        if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
        throw e;
      }
    }
  } catch(e) {
    console.error('[concierge/cadastro]', e.message);
    res.status(500).json({ ok: false, erro: 'Nao foi possivel registrar agora. Tente novamente em instantes.' });
  }
});

// ── CONCIERGE: Formulario DS-160 (visto americano) ──────────────────────
// Formulario publico em concierge.clubedoviajante.com.br/ds160.html. Mesmas
// protecoes do /concierge/cadastro (honeypot, teto por IP, tamanho, LGPD).
// Grava em concierge/ds160.json no repo PRIVADO de dados — nunca no repo
// publico `concierge` (tem passaporte, CPF, familia e historico migratorio).
// Cada registro guarda `dados` (estruturado) e `ficha` (secoes ja rotuladas,
// na ordem do formulario) — o painel so renderiza a ficha, entao mudar campos
// no ds160.html nao exige mexer no painel nem aqui.
const CONCIERGE_DS160 = 'concierge/ds160.json';

function ds160Limpo(v, prof) {
  if (prof > 4) return null;
  if (v == null) return '';
  if (Array.isArray(v)) return v.slice(0, 40).map(x => ds160Limpo(x, prof + 1));
  if (typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).slice(0, 200)) {
      if (!/^[A-Za-z0-9_]{1,40}$/.test(k)) continue;
      out[k] = ds160Limpo(v[k], prof + 1);
    }
    return out;
  }
  if (typeof v === 'boolean') return v;
  return String(v).trim().slice(0, 2000);
}

// POST /concierge/ds160 — recebe o formulario publico
app.post('/concierge/ds160', async (req, res) => {
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (!cadastroLiberado(ip)) return res.status(429).json({ ok: false, erro: 'Muitas tentativas. Tente novamente em uma hora.' });

    const b = req.body || {};
    if (String(b.website || '').trim()) return res.json({ ok: true });
    if (JSON.stringify(b).length > 150000) return res.status(413).json({ ok: false, erro: 'Formulario grande demais.' });
    if (b.consentimento !== true) return res.status(400).json({ ok: false, erro: 'E necessario aceitar o tratamento dos dados (LGPD).' });

    const dados = ds160Limpo(b.dados || {}, 0);
    if (!dados.sobrenome || !dados.nomes) return res.status(400).json({ ok: false, erro: 'Informe nome e sobrenome.' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dados.email || '')) return res.status(400).json({ ok: false, erro: 'E-mail invalido.' });
    if (soDigitos(dados.tel).length < 10) return res.status(400).json({ ok: false, erro: 'Telefone invalido — inclua o DDD.' });
    if (!cpfValido(dados.cpf)) return res.status(400).json({ ok: false, erro: 'CPF invalido.' });
    if (!dados.passaporte) return res.status(400).json({ ok: false, erro: 'Informe o numero do passaporte.' });

    const ficha = (Array.isArray(b.ficha) ? b.ficha : []).slice(0, 20).map(s => ({
      titulo: String((s && s.titulo) || '').trim().slice(0, 120),
      campos: (Array.isArray(s && s.campos) ? s.campos : []).slice(0, 200)
        .map(c => ({ r: String((c && c.r) || '').trim().slice(0, 200), v: String((c && c.v) || '').trim().slice(0, 2000) }))
        .filter(c => c.r && c.v)
    })).filter(s => s.titulo);

    const agora = new Date().toISOString();
    // Formulário de familiar: o rascunho criado pelo concierge vira o registro definitivo.
    const tokenRasc = typeof b.rascunho === 'string' && /^[a-f0-9]{32}$/.test(b.rascunho) ? b.rascunho : '';
    const registro = {
      id: 'ds-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      recebidoEm: agora, ip, status: 'novo',
      resumo: {
        nome: nomeApresentavel((dados.nomes + ' ' + dados.sobrenome).trim()),
        email: String(dados.email).toLowerCase(), tel: soDigitos(dados.tel), cpf: soDigitos(dados.cpf),
        passaporte: dados.passaporte, chegada: dados.chegada || '', consulado: dados.consulado || ''
      },
      dados, ficha
    };

    await putConciergeRetry(CONCIERGE_DS160, (lista) => {
      const k = tokenRasc ? lista.findIndex(x => x && x.status === 'rascunho' && x.token === tokenRasc) : -1;
      if (k > -1) {
        const r = lista[k];
        registro.id = r.id;
        if (r.origem === 'pessoa') registro.rascunhoDesde = r.criadoEm || '';
        else registro.familiar = { baseId: r.baseId || '', relacao: r.relacao || '', criadoEm: r.criadoEm || '' };
        lista[k] = registro;
      } else lista.push(registro);
      return lista;
    });
    res.json({ ok: true, id: registro.id });
  } catch (e) {
    console.error('[concierge/ds160]', e.message);
    res.status(500).json({ ok: false, erro: 'Nao foi possivel registrar agora. Tente novamente em instantes.' });
  }
});

// ── DS-160 de familiar ──────────────────────────────────────────────────
// O painel do concierge monta, a partir do formulário de um cliente, as
// respostas comuns da família (viagem, hotel, contato nos EUA, endereço,
// acompanhantes, cônjuge/pais deduzidos) e cria um rascunho com token. O
// familiar abre ds160.html?r=<token>, confere, completa e envia: o POST
// /concierge/ds160 com `rascunho` troca o rascunho pelo registro definitivo.
const DS160_RASC_DIAS = 60;
// POST /concierge/ds160/familiar { baseId, relacao, rotulo, dados } (autenticada)
app.post('/concierge/ds160/familiar', async (req, res) => {
  try {
    const b = req.body || {};
    if (JSON.stringify(b).length > 150000) return res.status(413).json({ ok: false, erro: 'Grande demais.' });
    const token = require('crypto').randomBytes(16).toString('hex');
    const agora = new Date().toISOString();
    const dados = ds160Limpo(b.dados || {}, 0);
    const reg = {
      id: 'ds-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      status: 'rascunho', token, criadoEm: agora, recebidoEm: agora,
      baseId: String(b.baseId || '').slice(0, 40), relacao: String(b.relacao || '').slice(0, 40),
      resumo: { nome: String(b.rotulo || 'Familiar').trim().slice(0, 120), chegada: dados.chegada || '', consulado: dados.consulado || '' },
      dados, ficha: []
    };
    await putConciergeRetry(CONCIERGE_DS160, (lista) => { lista.push(reg); return lista; });
    res.json({ ok: true, id: reg.id, token, link: 'https://concierge.clubedoviajante.com.br/ds160.html?r=' + token });
  } catch (e) {
    console.error('[concierge/ds160/familiar]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/ds160/rascunho?t=<token> (pública: o token de 128 bits é a chave)
app.get('/concierge/ds160/rascunho', async (req, res) => {
  try {
    const t = String(req.query.t || '');
    if (!/^[a-f0-9]{32}$/.test(t)) return res.status(400).json({ ok: false, erro: 'Link inválido.' });
    const { lista } = await lerArquivoConcierge(CONCIERGE_DS160);
    const r = (lista || []).find(x => x && x.status === 'rascunho' && x.token === t);
    if (!r) return res.status(404).json({ ok: false, erro: 'Este link já foi usado ou não existe mais. Peça um novo à equipe.' });
    const base = Math.max(Date.parse(r.criadoEm || 0) || 0, Date.parse(r.salvoEm || 0) || 0);
    if (Date.now() - base > DS160_RASC_DIAS * 86400000) return res.status(410).json({ ok: false, erro: 'Este link expirou. Peça um novo à equipe.' });
    res.json({ ok: true, rotulo: (r.resumo || {}).nome || '', relacao: r.relacao || '', dados: r.dados || {},
      proprio: r.origem === 'pessoa', etapa: Number(r.etapa) || 0, salvoEm: r.salvoEm || '' });
  } catch (e) {
    console.error('[concierge/ds160/rascunho]', e.message);
    res.status(500).json({ ok: false, erro: 'Não foi possível abrir agora.' });
  }
});

// ── Salvar e continuar depois (desde 17/11/2026) ─────────────────────────
// POST /concierge/ds160/rascunho { token?, etapa, dados, consentimento, website }
// (pública). Sem token cria um rascunho novo (origem 'pessoa'); com token
// atualiza o rascunho existente (inclusive o de familiar criado pela equipe).
// O token de 128 bits é a chave de leitura e de escrita. Devolve o link
// ds160.html?r=<token> e, na 1ª vez com e-mail preenchido, manda o link por e-mail.
const _ds160RascIPs = new Map();
function ds160RascLiberado(ip) {
  const agora = Date.now(), janela = agora - 3600000;
  const hist = (_ds160RascIPs.get(ip) || []).filter(t => t > janela);
  if (hist.length >= 60) { _ds160RascIPs.set(ip, hist); return false; }
  hist.push(agora); _ds160RascIPs.set(ip, hist);
  if (_ds160RascIPs.size > 5000) for (const [k, v] of _ds160RascIPs) if (!v.some(t => t > janela)) _ds160RascIPs.delete(k);
  return true;
}
async function emailLinkRascunho({ para, nome, assunto, titulo, texto, link, botao }) {
  if (!para || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(para)) return false;
  if (!RESEND_API_KEY) { console.log(`[rascunho] (sem RESEND) link para ${para}`); return false; }
  const primeiro = String(nome || '').trim().split(/\s+/)[0] || '';
  const e = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  try {
    const r = await fetch('https://api.resend.com/emails', {
      compress: false, method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Clube do Viajante <noreply@clubedoviajante.com.br>', to: [para], subject: assunto,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
            <h2 style="color:#FF6B5B;margin-bottom:8px">${e(titulo)}</h2>
            <p style="color:#ddd;margin-bottom:8px">Olá${primeiro ? ', ' + e(primeiro) : ''}!</p>
            <p style="color:#aaa;margin-bottom:24px">${e(texto)}</p>
            <a href="${link}" style="display:block;background:#FF6B5B;color:#fff;text-decoration:none;border-radius:10px;padding:16px;text-align:center;font-weight:800;margin-bottom:24px">${e(botao || 'Continuar o preenchimento')}</a>
            <p style="color:#666;font-size:12px">Guarde este e-mail: o link é pessoal e abre o formulário com as suas respostas. Não o encaminhe a ninguém.</p>
          </div>`
      })
    });
    return r.ok;
  } catch (err) { console.warn('[rascunho] e-mail falhou:', err.message); return false; }
}
app.post('/concierge/ds160/rascunho', async (req, res) => {
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (!ds160RascLiberado(ip)) return res.status(429).json({ ok: false, erro: 'Muitas gravações seguidas. Tente de novo em alguns minutos.' });
    const b = req.body || {};
    if (String(b.website || '').trim()) return res.json({ ok: true });
    if (JSON.stringify(b).length > 150000) return res.status(413).json({ ok: false, erro: 'Formulário grande demais.' });
    if (b.consentimento !== true) return res.status(400).json({ ok: false, erro: 'É necessário aceitar o tratamento dos dados (LGPD).' });
    const tokenIn = typeof b.token === 'string' && /^[a-f0-9]{32}$/.test(b.token) ? b.token : '';
    const dados = ds160Limpo(b.dados || {}, 0);
    const etapa = Math.max(0, Math.min(30, Number(b.etapa) || 0));
    const agora = new Date().toISOString();
    const nome = nomeApresentavel(String((dados.nomes || '') + ' ' + (dados.sobrenome || '')).trim());
    const email = String(dados.email || '').trim().toLowerCase();
    const token = tokenIn || require('crypto').randomBytes(16).toString('hex');
    let novo = false, perdido = false, mandarEmail = false;
    await putConciergeRetry(CONCIERGE_DS160, (lista) => {
      perdido = false; novo = false; mandarEmail = false;
      const k = tokenIn ? lista.findIndex(x => x && x.status === 'rascunho' && x.token === tokenIn) : -1;
      if (tokenIn && k === -1) { perdido = true; return null; }
      if (k > -1) {
        const r = lista[k];
        r.dados = dados; r.etapa = etapa; r.salvoEm = agora;
        r.resumo = Object.assign({}, r.resumo, nome ? { nome } : {}, email ? { email } : {},
          { tel: soDigitos(dados.tel), chegada: dados.chegada || '', consulado: dados.consulado || '' });
        if (email && r.emailLinkPara !== email) { mandarEmail = true; r.emailLinkPara = email; }
        return lista;
      }
      novo = true;
      mandarEmail = !!email;
      lista.push({
        id: 'ds-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        status: 'rascunho', origem: 'pessoa', token, criadoEm: agora, recebidoEm: agora, salvoEm: agora, ip, etapa,
        resumo: { nome: nome || 'Sem nome ainda', email, tel: soDigitos(dados.tel), chegada: dados.chegada || '', consulado: dados.consulado || '' },
        emailLinkPara: email || undefined,
        dados, ficha: []
      });
      return lista;
    });
    if (perdido) return res.status(404).json({ ok: false, erro: 'Este rascunho já foi enviado ou não existe mais.' });
    const link = 'https://concierge.clubedoviajante.com.br/ds160.html?r=' + token;
    let emailEnviado = false;
    if (mandarEmail) emailEnviado = await emailLinkRascunho({ para: email, nome, link,
      assunto: '🇺🇸 Seu formulário do visto americano (DS-160) — continue de onde parou',
      titulo: 'Travel Concierge',
      texto: 'Suas respostas do formulário do visto americano foram salvas. Use o botão abaixo para continuar de onde parou, em qualquer aparelho. O link vale por 60 dias desde a última gravação.' });
    res.json({ ok: true, token, link, novo, emailEnviado, email: emailEnviado ? email : '', salvoEm: agora });
  } catch (e) {
    console.error('[concierge/ds160/rascunho POST]', e.message);
    res.status(500).json({ ok: false, erro: 'Não foi possível salvar agora. Tente novamente em instantes.' });
  }
});

// GET /concierge/ds160 — lista para o painel (autenticada)
app.get('/concierge/ds160', async (req, res) => {
  try {
    const { lista } = await lerArquivoConcierge(CONCIERGE_DS160);
    res.json({ ok: true, data: lista });
  } catch (e) {
    console.error('[concierge/ds160 GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /concierge/ds160/status { id, acao: 'preenchido'|'novo'|'excluir' }
app.post('/concierge/ds160/status', async (req, res) => {
  const { id, acao } = req.body || {};
  if (!id || !['preenchido', 'novo', 'excluir'].includes(acao)) {
    return res.status(400).json({ ok: false, erro: 'id e acao (preenchido|novo|excluir) obrigatorios' });
  }
  try {
    let achou = false;
    await putConciergeRetry(CONCIERGE_DS160, (lista) => {
      const k = lista.findIndex(x => x && x.id === id);
      if (k === -1) return null;
      achou = true;
      if (acao === 'excluir') lista.splice(k, 1);
      else { lista[k].status = acao; lista[k].statusEm = new Date().toISOString(); }
      return lista;
    });
    if (!achou) return res.status(404).json({ ok: false, erro: 'formulario nao encontrado' });
    res.json({ ok: true });
  } catch (e) {
    console.error('[concierge/ds160/status]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/pendentes — fila de aprovacao (painel)
app.get('/concierge/pendentes', async (req, res) => {
  try {
    const { lista } = await lerArquivoConcierge(CONCIERGE_PENDENTES);
    res.json({ ok: true, data: lista });
  } catch(e) {
    console.error('[concierge/pendentes GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// Locks em memoria: dois cliques no botao "Aprovar" chegavam como duas
// requisicoes paralelas, cada uma lendo a base antes de a outra gravar — e o
// mesmo cadastro virava dois clientes. O lock derruba a segunda na porta.
const _pendentesEmCurso = new Set();

// PUT com releitura e retry em 409/422. `montar` recebe a lista fresca do
// GitHub e devolve a lista a gravar (ou null quando nao ha nada a fazer).
async function putConciergeRetry(path, montar, tentativas = 3) {
  let ultimoErro;
  for (let i = 0; i < tentativas; i++) {
    const { lista, sha } = await lerArquivoConcierge(path);
    const nova = montar(lista);
    if (nova === null) return null;
    try {
      return await putConciergeFile(path, nova, sha, CONCIERGE_DADOS_REPO);
    } catch (e) {
      ultimoErro = e;
      if ((e.status === 409 || e.status === 422) && i < tentativas - 1) {
        await new Promise(r => setTimeout(r, 300 * (i + 1)));
        continue;
      }
      throw e;
    }
  }
  throw ultimoErro;
}

// Formulario costuma vir em CAIXA ALTA. Só reformata nesse caso — nome ja
// digitado com capitalizacao propria e preservado como veio.
const NOME_MINUSCULAS = new Set(['de','da','do','das','dos','e','di','du','del','van','von','y']);
function nomeApresentavel(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s !== s.toUpperCase()) return s;
  return s.toLowerCase().split(/\s+/).map((p, i) =>
    i > 0 && NOME_MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1)
  ).join(' ');
}

// ── Balcão do CDV: formulário de verificação (balcao.js; página balcao/index.html) ──
// BALCAO (var: lido por montarAuditoriaGrupos, definida antes desta linha).
var BALCAO = require('./balcao').registrar(app, {
  fetch, GITHUB_TOKEN, REPO: CONCIERGE_DADOS_REPO,
  putRetry: putConciergeRetry, lerLista: lerArquivoConcierge, getArquivoJson: getConciergeFile,
  cpfValido, soDigitos, nomeApresentavel, limiteIp: cadastroLiberado, opAutorizado, BAILEYS_URL,
  hublaArquivo: async () => (await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})).data,
  pagadoresPorDocumento: () => hublaAssinaturas.pagadoresPorDocumento(),
  ajustesCadastro: async () => { const { data } = await ghGetJson(PAINEL_EXCECOES_PATH, { excecoes: [] }); return Array.isArray(data && data.ajustes) ? data.ajustes : []; },
  grupoBalcao: (o) => grupoBalcao(o),
  direitoBalcao: (chaves) => direitoBalcao(chaves),
  RESEND_API_KEY, adminEmails: () => ADMIN_EMAILS,
});

// ── Teste do app Android: candidatura de testadores (teste-android.js; página teste-android/) ──
require('./teste-android').registrar(app, {
  fetch, putRetry: putConciergeRetry, lerLista: lerArquivoConcierge,
  soDigitos, nomeApresentavel, limiteIp: cadastroLiberado, opAutorizado, BAILEYS_URL,
  hublaArquivo: async () => (await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})).data,
});

// ── Anexos das reservas → pasta de documentos do roteiro (roteiro-anexos.js, desde 23/11/2026) ──
// Vouchers/bilhetes das reservas ligadas à viagem vão para roteiros/<_slug>/docs do repo
// privado de dados (servidos por GET /roteiros/doc). Rodada a cada 30 min + POST /concierge/roteiro/anexos + depois de /roteiros/publicar.
const roteiroAnexos = require('./roteiro-anexos').registrar(app, {
  fetch, GITHUB_TOKEN, getConciergeFile, CONCIERGE_DADOS_REPO, CONCIERGE_PASTA,
});

// ── Notas fiscais (NFS-e Nacional, desde 18/11/2026; notas-fiscais.js + nfse.js) ──
// Vendas pagas na Hubla viram NFS-e no Emissor Nacional ao fim dos 7 dias de
// desistência. Certificado A1 em NFSE_CERT_PFX/NFSE_CERT_SENHA. Aba Notas fiscais do gestor.
notasFiscais = require('./notas-fiscais').registrar(app, {
  ghGetJson, ghPutJson, opAutorizado,
  hubla: hublaAssinaturas,
  hublaArquivo: async () => (await ghGetJson(hublaAss.ARQUIVO_HUBLA_ASSINATURAS, {})).data,
});

// ── Redes sociais › Conteúdo 10x (redes-conteudo.js, desde 14/12/2026) ──
// Calendário de conteúdo do Instagram no repo privado de dados (CONTEUDO_REPO): perfil cdv → pasta
// conteudo/ (Gestor CDV, X-CDV-Op), perfil tica → conteudo-tica/ (Tica Promos, X-TSP-Token 'tsp').
// Tela única em GET /redes/ui.js (conteudo-ui.js), a mesma nos dois painéis.
require('./redes-conteudo').registrar(app, { fetch, ghHeaders, opAutorizado, tenantDaReq: tenantDaReqGg });

// ── Anúncios da Meta (anuncios.js + anuncios-ui.js, desde 15/12/2026) ──
// Aba Anúncios do Gestor CDV (X-CDV-Op) e do Tica Promos (X-TSP-Token): tela única servida
// daqui; dados em anuncios-meta.json no repo privado (o Claude grava, sem coleta automática).
// ghPutJson + concNaFila: só para as marcas do plano de ação (anuncios/plano-marcas.json).
require('./anuncios').registrar(app, { ghGetJson, ghPutJson, concNaFila, opAutorizado, tenantDaReq: tenantDaReqGg, coletarGruposCdv });

// ── Envio de arquivos grandes ao Drive (drive-envio.js, desde 25/12/2026) ──
// Abre envio retomável na pasta "Conteúdo 10x"; o arquivo vai direto ao Google, não passa por aqui.
require('./drive-envio').registrar(app, { fetch });

// Merge de cadastro reaprovado. O formulario e a fonte mais recente, mas so
// sobrescreve campo que veio preenchido — o resto do registro fica intacto.
// `id`, `grupo` e `ativo` sao gestao interna (o formulario nunca os traz).
function mesclarCliente(antigo, novo) {
  const t = (v) => String(v == null ? '' : v).trim();
  const out = Object.assign({}, antigo);
  for (const campo of ['tel','aparelho','email','cpf','nasc','passaporte','passaporteVal',
                       'logradouro','numero','complemento','cep','bairro','cidade',
                       'estado','senhas','acompanhantes','origem']) {
    if (t(novo[campo])) out[campo] = t(novo[campo]);
  }
  // Nome so troca quando o novo e ao menos tao completo quanto o atual: a base
  // antiga veio truncada da planilha, mas nao vale perder um nome inteiro para
  // um formulario preenchido pela metade.
  const nomeNovo = t(novo.nome), nomeAtual = t(antigo.nome);
  if (nomeNovo && nomeNovo.split(/\s+/).length >= nomeAtual.split(/\s+/).length) {
    out.nome = nomeApresentavel(nomeNovo);
  }
  out.id           = t(antigo.id);
  out.grupo        = t(antigo.grupo);
  out.ativo        = antigo.ativo === true;
  out.atualizadoEm = new Date().toISOString();
  return clienteNormalizado(out);
}

// Idem para o perfil: programas casam por nome, senhas pelo par (programa,
// senha). Nada do que ja estava gravado e descartado — o formulario soma.
function mesclarPerfil(antigo, novo) {
  const t = (v) => String(v == null ? '' : v).trim();
  const a = perfilNormalizado(antigo || {});
  const n = perfilNormalizado(novo   || {});

  const programas = a.programas.map(x => Object.assign({}, x));
  for (const p of n.programas) {
    const k = programas.findIndex(x => x.programa === p.programa);
    if (k === -1) { programas.push(p); continue; }
    programas[k] = {
      programa: p.programa,
      tem:      p.tem === true || programas[k].tem === true,
      pontos:   p.pontos != null ? p.pontos : programas[k].pontos
    };
  }

  // Rotulo ("Gol", "Le Club Accor") existe so na base antiga; o formulario nao
  // pergunta. Preserva por programa em vez de deixar cair.
  const rotulos = new Map(a.senhas.itens.filter(x => x.rotulo).map(x => [x.programa, x.rotulo]));
  const chave = (x) => x.programa + '\u0000' + x.senha;
  const itens = n.senhas.itens.map(x => Object.assign({}, x, { rotulo: x.rotulo || rotulos.get(x.programa) || '' }));
  const vistos = new Set(itens.map(chave));
  for (const x of a.senhas.itens) {
    if (!vistos.has(chave(x))) { itens.push(x); vistos.add(chave(x)); }
  }

  const escolher = (campo) => t(n[campo]) || t(a[campo]);
  return perfilNormalizado({
    id:              t(a.id) || t(n.id),
    nome:            escolher('nome'),
    criarContas:     escolher('criarContas'),
    programas,
    outrosProgramas: escolher('outrosProgramas'),
    senhas: {
      itens,
      outros: t(n.senhas.outros) || t(a.senhas.outros),
      bruto:  t(n.senhas.bruto)  || t(a.senhas.bruto)
    },
    cartoes:         n.cartoes.length ? n.cartoes : a.cartoes,
    cartaoVirtual:   escolher('cartaoVirtual'),
    objetivos:       escolher('objetivos'),
    estilo:          escolher('estilo'),
    consentimento:   escolher('consentimento'),
    respondidoEm:    escolher('respondidoEm'),
    atualizadoEm:    new Date().toISOString()
  });
}

// POST /concierge/pendentes/aprovar { id, acao: 'aprovar'|'descartar' }
app.post('/concierge/pendentes/aprovar', async (req, res) => {
  const { id, acao } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'id obrigatorio' });
  // Clique repetido enquanto o primeiro ainda roda: recusa em vez de duplicar.
  if (_pendentesEmCurso.has(id)) {
    return res.status(409).json({ ok: false, erro: 'Este cadastro ja esta sendo processado. Aguarde.' });
  }
  _pendentesEmCurso.add(id);
  try {
    const { lista: pend } = await lerArquivoConcierge(CONCIERGE_PENDENTES);
    const item = pend.find(p => p && p.id === id);
    if (!item) return res.status(404).json({ ok: false, erro: 'cadastro pendente nao encontrado' });

    let novoId = null;
    let jaExistia = false;

    if (acao !== 'descartar') {
      const cad       = item.cadastro || {};
      const cpfNovo   = soDigitos(cad.cpf);
      const emailNovo = String(cad.email || '').toLowerCase().trim();

      await putConciergeRetry(CONCIERGE_CLIENTES, (clientes) => {
        // Idempotencia: se o cadastro ja entrou na base — por clique repetido ou
        // porque o PUT da fila falhou depois de o cliente ter sido gravado — nao
        // cria outro registro. CPF e email sao a chave natural do formulario.
        // ATENCAO: aqui havia `return null` e o formulario inteiro ia embora
        // junto com o item da fila sempre que o cliente ja existia (perdeu o
        // cadastro da cli-3 em 03/09/2026). Agora mescla em vez de descartar.
        const k = clientes.findIndex(x => x && (
          (cpfNovo   && soDigitos(x.cpf) === cpfNovo) ||
          (emailNovo && String(x.email || '').toLowerCase().trim() === emailNovo)
        ));
        if (k !== -1) {
          novoId = clientes[k].id;
          jaExistia = true;
          clientes[k] = mesclarCliente(clientes[k], cad);
          return clientes;
        }
        let n = 0;
        for (const x of clientes) {
          const m = String(x.id || '').match(/^cli-(\d+)$/);
          if (m) n = Math.max(n, Number(m[1]) + 1);
        }
        novoId = 'cli-' + n;
        clientes.push(clienteNormalizado(Object.assign({}, cad, { id: novoId })));
        return clientes;
      });

      // O perfil segue o mesmo caminho: cria se nao existe, mescla se existe.
      // Reaprovar o mesmo item duas vezes e inofensivo — o merge e idempotente.
      await putConciergeRetry(CONCIERGE_PERFIL, (perfis) => {
        const k = perfis.findIndex(x => x && x.id === novoId);
        if (k === -1) perfis.push(perfilNormalizado(Object.assign({}, item.perfil, { id: novoId })));
        else          perfis[k] = Object.assign(mesclarPerfil(perfis[k], item.perfil), { id: novoId });
        return perfis;
      });
    }

    // A fila so e alterada no fim, com releitura: o formulario publico pode ter
    // gravado outro cadastro enquanto os PUTs acima rodavam, e o SHA lido la em
    // cima ja estaria velho (era exatamente essa a falha silenciosa do fluxo).
    await putConciergeRetry(CONCIERGE_PENDENTES, (lista) => {
      const k = lista.findIndex(p => p && p.id === id);
      if (k === -1) return null;
      lista.splice(k, 1);
      return lista;
    });

    res.json({ ok: true, id: novoId, jaExistia });
  } catch(e) {
    console.error('[concierge/pendentes/aprovar]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  } finally {
    _pendentesEmCurso.delete(id);
  }
});

// ── Portal do cliente: login por codigo de e-mail ────────────────────────────
// Antes o portal abria so com o e-mail: qualquer pessoa que soubesse o e-mail de
// um cliente via viagens e reservas dele. Agora o cliente pede um codigo de 6
// digitos (vale 10 min, 5 tentativas) e recebe um token de portal (7 dias),
// assinado com uma chave DIFERENTE da sessao do painel — token de cliente nunca
// vale como sessao de admin, nem o contrario.
const PORTAL_OTP_TTL      = 10 * 60 * 1000;
const PORTAL_OTP_MAX_TENT = 5;
const PORTAL_OTP_INTERVALO = 60 * 1000;      // 1 codigo por minuto por e-mail
const PORTAL_SESSAO_TTL   = 7 * 24 * 3600 * 1000;
const portalOtpStore = new Map();            // email -> { codigo, expira, tentativas, enviadoEm }

function portalSegredo() {
  const base = process.env.CONCIERGE_SESSION_SECRET || process.env.GITHUB_TOKEN || '';
  if (!base) return null;
  return crypto.createHash('sha256').update('concierge-portal-v1|' + base).digest();
}
function assinarTokenPortal(email) {
  const segredo = portalSegredo();
  if (!segredo) return null;
  const payload = Buffer.from(JSON.stringify({
    tipo: 'portal', email: String(email).toLowerCase(), exp: Date.now() + PORTAL_SESSAO_TTL,
  })).toString('base64url');
  const assinatura = crypto.createHmac('sha256', segredo).update(payload).digest('base64url');
  return payload + '.' + assinatura;
}
function emailDoTokenPortal(token) {
  const segredo = portalSegredo();
  if (!segredo || !token) return null;
  const partes = String(token).split('.');
  if (partes.length !== 2) return null;
  const esperada = crypto.createHmac('sha256', segredo).update(partes[0]).digest();
  let recebida;
  try { recebida = Buffer.from(partes[1], 'base64url'); } catch (e) { return null; }
  if (recebida.length !== esperada.length || !crypto.timingSafeEqual(recebida, esperada)) return null;
  let dados;
  try { dados = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!dados || dados.tipo !== 'portal' || !dados.email || !(Number(dados.exp) > Date.now())) return null;
  return dados.email;
}
setInterval(() => {
  const agora = Date.now();
  for (const [k, v] of portalOtpStore) if (agora > v.expira) portalOtpStore.delete(k);
}, 15 * 60 * 1000);

// POST /concierge/portal/enviar-codigo { email }
// E-mail fora da base de clientes -> ok:false, motivo 'nao_cadastrado' (decisao do Davi, 09/12/2026: mensagem clara no portal).
// Vale o e-mail principal ou um dos e-mails extras do cliente (emailsExtras, desde 11/12/2026);
// o codigo vai sempre para o e-mail digitado.
app.post('/concierge/portal/enviar-codigo', async (req, res) => {
  const email = String((req.body || {}).email || '').toLowerCase().trim();
  if (!email || !email.includes('@') || email.length > 200) {
    return res.status(400).json({ ok: false, erro: 'E-mail inválido' });
  }
  const anterior = portalOtpStore.get(email);
  if (anterior && Date.now() - anterior.enviadoEm < PORTAL_OTP_INTERVALO) {
    return res.json({ ok: true, aguarde: true });
  }
  try {
    const { lista } = await lerClientesConcierge();
    const cliente = lista.find(c => c && String(c.nome || '').trim() && emailsDoClientePortal(c).includes(email));
    if (!cliente) return res.json({ ok: false, motivo: 'nao_cadastrado', erro: 'E-mail não cadastrado.' });

    const codigo = String(crypto.randomInt(100000, 1000000));
    portalOtpStore.set(email, { codigo, expira: Date.now() + PORTAL_OTP_TTL, tentativas: 0, enviadoEm: Date.now() });

    if (!RESEND_API_KEY) {
      console.log(`[PORTAL-OTP-DEV] ${email} → ${codigo}`);
      return res.json({ ok: true });
    }
    const emailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Travel Concierge <noreply@clubedoviajante.com.br>',
        to: [email],
        subject: `Seu código de acesso: ${codigo}`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px;background:#0a0c12;color:#fff;border-radius:12px">
            <h2 style="color:#fff;font-weight:300;margin-bottom:8px">Travel Concierge</h2>
            <p style="color:#aaa;margin-bottom:24px">Use o código abaixo para acompanhar sua viagem. Ele expira em <strong>10 minutos</strong>.</p>
            <div style="background:#1a1d2e;border-radius:10px;padding:24px;text-align:center;letter-spacing:12px;font-size:32px;font-weight:700;color:#fff;margin-bottom:24px">${codigo}</div>
            <p style="color:#666;font-size:12px">Se você não solicitou este código, ignore este e-mail.</p>
          </div>`
      })
    });
    if (!emailRes.ok) {
      console.error('[PORTAL-OTP-RESEND]', await emailRes.text());
      portalOtpStore.delete(email);
      return res.status(500).json({ ok: false, erro: 'Falha ao enviar e-mail' });
    }
    res.json({ ok: true });
  } catch (e) {
    console.error('[concierge/portal/enviar-codigo]', e.message);
    res.status(500).json({ ok: false, erro: 'Serviço temporariamente indisponível' });
  }
});

// POST /concierge/portal/verificar-codigo { email, codigo } -> { ok, token }
app.post('/concierge/portal/verificar-codigo', (req, res) => {
  const email  = String((req.body || {}).email || '').toLowerCase().trim();
  const codigo = String((req.body || {}).codigo || '').trim();
  if (!email || !codigo) return res.status(400).json({ ok: false, erro: 'E-mail e código obrigatórios' });
  const entrada = portalOtpStore.get(email);
  if (!entrada || Date.now() > entrada.expira) {
    portalOtpStore.delete(email);
    return res.json({ ok: false, motivo: 'expirado' });
  }
  entrada.tentativas++;
  if (entrada.tentativas > PORTAL_OTP_MAX_TENT) {
    portalOtpStore.delete(email);
    return res.json({ ok: false, motivo: 'tentativas' });
  }
  const a = Buffer.from(codigo), b = Buffer.from(entrada.codigo);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.json({ ok: false, motivo: 'invalido' });
  portalOtpStore.delete(email);
  const token = assinarTokenPortal(email);
  if (!token) return res.status(500).json({ ok: false, erro: 'Serviço temporariamente indisponível' });
  res.json({ ok: true, token, email });
});

// GET /concierge/portal — dados do cliente para o portal de acompanhamento
// Exige o token do portal (header X-CDV-Portal); o e-mail vem do token, nunca
// da query string.
// Unica fonte do portal.html: o browser do cliente recebe so o que e dele (antes
// o portal baixava a base inteira de clientes, reservas e viagens e filtrava no
// front). Desde 03/12/2026 a resposta e montada por portal-concierge.js: so os
// campos de exibicao de cada reserva, a forma de pagamento, a economia (por
// reserva, por viagem e do periodo) e o casamento de nome sem ambiguidade (antes
// bastava o primeiro nome igual, e dois clientes "Ana" viam as viagens um do outro).
const portalConcierge = require('./portal-concierge');
const conciergeMescla = require('./concierge-mescla');
// Trem e ferry no mapa do portal (desde 11/12/2026): estacao/porto (texto livre) ->
// coordenada. SEMENTE em locais-coords.js + cache dados/concierge/locais-coords.json,
// preenchido pela IA. Espera ate 3,5 s na leitura do portal; o resto segue em
// segundo plano. Qualquer falha = mapa so com o que ja se conhece.
const locaisCoords = require('./locais-coords');
const resolvedorLocais = locaisCoords.criarResolvedor({
  lerCache: async () => {
    try {
      const { content } = await getConciergeFile('locais-coords.json');
      return content && typeof content === 'object' ? content : null;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  },
  gravarCache: async (estado) => {
    let sha, atual = null;
    try {
      const r = await getConciergeFile('locais-coords.json');
      sha = r.sha; atual = r.content;
    } catch (e) { if (e.status !== 404) throw e; }
    const base = atual && typeof atual === 'object' ? atual : {};
    const conteudo = {
      atualizadoEm: estado.atualizadoEm || new Date().toISOString(),
      locais: Object.assign({}, base.locais || {}, estado.locais || {}),
      naoResolvidos: Object.assign({}, base.naoResolvidos || {}, estado.naoResolvidos || {}),
    };
    // resolvido agora nao fica tambem na lista de nao resolvidos
    Object.keys(conteudo.locais).forEach(k => { delete conteudo.naoResolvidos[k]; });
    await putConciergeFile('locais-coords.json', conteudo, sha);
  },
  perguntarIA: async (nomes) => {
    const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
    if (!ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY não configurada');
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 4000, messages: [{ role: 'user', content: locaisCoords.promptLocais(nomes) }] }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((data.error && data.error.message) || `Anthropic HTTP ${r.status}`);
    const bloco = (data.content || []).find(b => b.type === 'text');
    if (!bloco) throw new Error('Sem resposta da IA');
    const arr = JSON.parse(bloco.text.replace(/```json|```/g, '').trim());
    if (!Array.isArray(arr)) throw new Error('A IA não devolveu um array');
    return arr;
  },
  log: (...a) => console.warn(...a),
});
async function locaisDoPortal(reservas) {
  try {
    await resolvedorLocais.garantir(locaisCoords.nomesDeLocais(reservas), 3500);
    return resolvedorLocais.tabela();
  } catch (e) {
    console.warn('[concierge/portal] locais do mapa:', e.message);
    return undefined;
  }
}
// Reservas pendentes de cada viagem com roteiro vinculado (desde 04/12/2026): lidas
// da pagina do roteiro (hospedagem sem confirmacao, voo sem localizador, servico com
// selo "a reservar/pendente"). Viagem ja encerrada nao lista. Falha = sem a lista.
async function anexarPendenciasDoRoteiro(corpo) {
  try {
    const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    const alvo = ((corpo && corpo.viagens) || []).filter(v => v.slugRoteiro && !(v.fim && String(v.fim).slice(0, 10) < hoje)).slice(0, 12);
    await Promise.all(alvo.map(async v => {
      const rd = await roteiroAnexos.lerRoteiroData(v.slugRoteiro);
      const ano = String(v.inicio || v.fim || '').slice(0, 4);
      const lista = portalConcierge.pendenciasDoRoteiro(rd, /^\d{4}$/.test(ano) ? ano : '');
      if (lista.length) v.pendentes = lista;
    }));
  } catch (e) { console.warn('[concierge/portal] pendencias do roteiro:', e.message); }
  return corpo;
}
app.get('/concierge/portal', async (req, res) => {
  const email = emailDoTokenPortal(req.headers['x-cdv-portal']);
  if (!email) return res.status(401).json({ ok: false, erro: 'nao autorizado', motivo: 'sessao' });

  try {
    const { lista: baseLida } = await lerClientesConcierge();
    // E-mail extra vale como o e-mail do titular; tirado do cadastro, corta o acesso aqui.
    const baseClientes = baseParaPortal(baseLida, email);

    const clientesMatch = baseClientes
      .map(c => ({
        nome: String(c.nome || '').trim(),
        email: String(c.email || '').trim().toLowerCase(),
      }))
      .filter(c => c.email === email && c.nome);

    if (!clientesMatch.length) {
      return res.json({ ok: true, clientes: [], nomesCliente: [], viagens: [], reservas: [], resumo: null });
    }

    const [rv, rr, rc] = await Promise.all([
      getConciergeFile('viagens.json'),
      getConciergeFile('reservas.json'),
      getConciergeFile('cfg.json').catch(() => ({ content: null })),
    ]);

    // Quem e dono de cada viagem/reserva, quais campos saem e a economia: tudo
    // em portal-concierge.js (o cliente nunca recebe a reserva inteira).
    const reservasLidas = Array.isArray(rr.content) ? rr.content : [];
    const locais = await locaisDoPortal(reservasLidas);
    res.json(await anexarPendenciasDoRoteiro(portalConcierge.montarPortal({
      email,
      baseClientes,
      viagens:  Array.isArray(rv.content) ? rv.content : [],
      reservas: reservasLidas,
      valoresPontos: (rc.content && rc.content.valoresPontos) || {},
      locais,
    })));
  } catch(e) {
    console.error('[concierge/portal]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/portal/cliente?id=<id do cliente> — visao da equipe: o mesmo
// corpo que o cliente recebe em /concierge/portal, para conferir o que ele ve.
// NAO esta em CONC_ROTAS_PUBLICAS: exige a sessao do painel (X-CDV-Auth).
// Aberta pelo botao "Ver portal do cliente" (portal.html#ver=<id>). So leitura.
app.get('/concierge/portal/cliente', async (req, res) => {
  const id = String(req.query.id || '').trim();
  if (!id) return res.status(400).json({ ok: false, erro: 'Informe o cliente.' });
  try {
    const { lista: baseClientes } = await lerClientesConcierge();
    const cli = baseClientes.find(c => String((c && c.id) || '') === id);
    if (!cli) return res.status(404).json({ ok: false, erro: 'Cliente não encontrado.' });
    // Sem e-mail principal, vale o primeiro e-mail extra (mesmo conteudo do portal).
    const email = emailsDoClientePortal(cli)[0] || '';
    if (!email) return res.json({ ok: true, clientes: [], nomesCliente: [], viagens: [], reservas: [], resumo: null });
    const [rv, rr, rc] = await Promise.all([
      getConciergeFile('viagens.json'),
      getConciergeFile('reservas.json'),
      getConciergeFile('cfg.json').catch(() => ({ content: null })),
    ]);
    const reservasLidas = Array.isArray(rr.content) ? rr.content : [];
    const locais = await locaisDoPortal(reservasLidas);
    const corpo = portalConcierge.montarPortal({
      email,
      baseClientes: baseParaPortal(baseClientes, email),
      viagens:  Array.isArray(rv.content) ? rv.content : [],
      reservas: reservasLidas,
      valoresPontos: (rc.content && rc.content.valoresPontos) || {},
      locais,
    });
    // O e-mail pode ser de mais de um cadastro (casal): o escolhido vem primeiro.
    const meu = String(cli.nome || '').trim();
    corpo.clientes.sort((a, b) => (a.nome === meu ? 0 : 1) - (b.nome === meu ? 0 : 1));
    await anexarPendenciasDoRoteiro(corpo);
    res.json(corpo);
  } catch (e) {
    console.error('[concierge/portal/cliente]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/portal/tema — so o tema, para o portal publico nao ler o cfg
// inteiro (que tem URL do Baileys, conta de envio e grupo de alertas).
app.get('/concierge/portal/tema', async (req, res) => {
  try {
    const { content } = await getConciergeFile('cfg.json');
    res.json({ ok: true, tema: (content && content.tema) || 'dark' });
  } catch(e) {
    res.json({ ok: true, tema: 'dark' });
  }
});

// GET /concierge/cfg
app.get('/concierge/cfg', async (req, res) => {
  try {
    const { content } = await getConciergeFile('cfg.json');
    res.json({ ok: true, data: content });
  } catch(e) {
    res.json({ ok: true, data: {} });
  }
});

// POST /concierge/cfg
app.post('/concierge/cfg', async (req, res) => {
  const { data } = req.body;
  for (let tentativa = 0; tentativa < CONC_TENTATIVAS; tentativa++) {
    try {
      let sha = null;
      try { ({ sha } = await getConciergeFile('cfg.json')); } catch(e) {}
      await putConciergeFile('cfg.json', data, sha);
      return res.json({ ok: true });
    } catch(e) {
      // 409 = SHA desatualizado (outra escrita concorrente venceu a corrida) — busca SHA fresco e tenta de novo
      if (e.status === 409 && tentativa < CONC_TENTATIVAS - 1) { await concEsperarConflito(tentativa); continue; }
      console.error('[concierge/cfg POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// GET /concierge/modelos
app.get('/concierge/modelos', async (req, res) => {
  try {
    const { content } = await getConciergeFile('modelos.json');
    res.json({ ok: true, data: content });
  } catch(e) {
    res.json({ ok: true, data: [] });
  }
});

// POST /concierge/modelos
app.post('/concierge/modelos', async (req, res) => {
  try {
    const { data } = req.body;
    if (!Array.isArray(data)) return res.status(400).json({ ok: false, erro: 'data deve ser um array' });
    let sha = null;
    try { ({ sha } = await getConciergeFile('modelos.json')); } catch(e) {}
    await putConciergeFile('modelos.json', data, sha);
    res.json({ ok: true });
  } catch(e) {
    console.error('[concierge/modelos POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/msgs-enviadas — log de mensagens automáticas já enviadas
app.get('/concierge/msgs-enviadas', async (req, res) => {
  try {
    const { content } = await getConciergeFile('msgs-enviadas.json');
    res.json({ ok: true, data: content });
  } catch(e) {
    res.json({ ok: true, data: [] }); // arquivo ainda não existe = nenhum envio
  }
});

// POST /concierge/msgs-enviadas — salva log de mensagens automáticas
app.post('/concierge/msgs-enviadas', async (req, res) => {
  try {
    const { data } = req.body;
    // Array = formato legado; objeto { "MOD-x|RES-y": timestamp } = ledger atual
    if (!data || typeof data !== 'object') return res.status(400).json({ ok: false, erro: 'data deve ser um array ou objeto' });
    let sha = null;
    try { ({ sha } = await getConciergeFile('msgs-enviadas.json')); } catch(e) {}
    await putConciergeFile('msgs-enviadas.json', data, sha);
    res.json({ ok: true });
  } catch(e) {
    console.error('[concierge/msgs-enviadas POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /parceiros — lista parceiros do snapshot filtrados por categoria viagem
const PARCEIROS_VIAGEM = new Set([
  // ✈️ Aéreo / Transporte
  'clickbus', 'flixbus', 'quero passagem', 'uber',
  // 🏨 Hospedagem
  'booking', 'decolar', 'hoteis.com', 'hotel nacional', 'hope resort',
  'beach park hospedagens', 'summerville', 'wala place', 'grupo dreams', 'luxury loyalty',
  // 🚗 Locação de Carro
  'avis', 'budget', 'hertz', 'localiza internacional', 'localiza meoo',
  'movida', 'rentcars', 'reservecar', 'sixt', 'unidas',
  // 🎯 Passeios / Entretenimento
  'agaxtur cruzeiros', 'agaxtur viagens e turismo', 'beach park ingressos',
  'beto carrero world', 'civitatis', 'easy live entreterimento',
  'horas mágicas', 'hot beach', 'mundos infinitos', 'seus ingressos', 'viajar',
  // 🛡️ Seguros de Viagem
  'allianz travel', 'assist card', 'ciclic seguro viagem', 'coris',
  'hero seguro viagem', 'liga vitória - seguro de viagem', 'next seguro viagem',
  'seguro viagem bradesco', 'sulamérica seguro viagem', 'tokio marine seguros',
  'universal assistance – seguro viagem',
  // 🧳 Acessórios e Serviços de Viagem
  'airport park', 'airport park - guarulhos', 'bagaggio', 'portal das malas',
  'samsonite', 'thule', 'travelex', 'tripchip', 'wavee, seu esim global', 'nomad'
]);

app.get('/parceiros', async (req, res) => {
  try {
    const filtroViagem = req.query.viagem !== 'false'; // padrão: filtra por viagem
    // ghGetJson já trata arquivos >1MB (Accept:raw) e autentica — historico.json cresce continuamente
    const { data: historico } = await ghGetJson('historico.json', {});
    // Usa o último dia com dados do Comparemania — não simplesmente o último dia.
    // Se o Comparemania cair o dia todo, Inter/Méliuz/TopCashback ainda gravam o
    // dia de hoje só com as lojas deles, e a lista de parceiros ficaria vazia.
    const PROGS_COMPAREMANIA = ['livelo', 'esfera', 'smiles', 'azul', 'latam'];
    const temComparemania = snap => Object.values(snap || {}).some(info =>
      info && info.programs && PROGS_COMPAREMANIA.some(p => info.programs[p]));
    const dates = Object.keys(historico).sort().filter(d => temComparemania(historico[d]));
    const last = historico[dates[dates.length - 1]] || {};
    let parceiros = Object.entries(last)
      .filter(([nome]) => !filtroViagem || PARCEIROS_VIAGEM.has(nome))
      .map(([nome, info]) => ({
        nome,
        programas: typeof info === 'object' && info.programs ? Object.keys(info.programs) : []
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    res.json({ ok: true, data: parceiros, atualizadoEm: dates[dates.length - 1] });
  } catch(e) {
    console.error('[/parceiros]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════
//  ALERTAS DE OPORTUNIDADE DO CONCIERGE
//  Vivem em <repo de dados>/concierge/alertas-concierge.json. Cada alerta está
//  amarrado a uma atividade de viagem pelo campo `id` (a atividade guarda
//  o mesmo valor em `alertaId`), e tem um alvo:
//    • compra_bonificada → avaliado pelo coletar.js contra o snapshot
//      Comparemania; o disparo chega aqui por POST /concierge/alerta/disparar
//    • transferencia     → avaliado aqui mesmo, em POST /ofertas/aprovar
//    • palavra_chave     → qualquer oferta aprovada/publicada cujo texto
//      contenha um dos termos (cupom Azul Viagens, Localiza, Rent Cars…)
//    • lembrete          → data/hora marcada (checarLembretes)
//  Opcional em compra/transferência/palavra-chave: prazoLimite (YYYY-MM-DD).
//  Se nada bater até 09:00 desse dia, checarLembretes avisa "prazo chegou".
//  O grupo de WhatsApp NÃO fica gravado no alerta: é lido de cfg.json
//  (grupoOportunidades para oportunidades, grupoAlertas para lembretes) no momento do envio, para refletir sempre a
//  configuração atual da aba Configuração do concierge.
//  Alertas são consumidos (removidos) após o envio.
// ══════════════════════════════════════════════════════════════════
const ALERTAS_CONCIERGE_FILE = 'alertas-concierge.json';
// BAILEYS_URL já declarado acima (bloco do radar)

function alvoDoAlerta(al) {
  const a = al && al.alvo;
  if (a === 'transferencia') return 'transferencia';
  if (a === 'lembrete') return 'lembrete';
  if (a === 'palavra_chave') return 'palavra_chave';
  return 'compra_bonificada';
}

// ── Alerta por palavra-chave (alvo = 'palavra_chave') ──
// Para oportunidades que não são compra/transferência com número: cupom da
// Azul Viagens, promoção da Localiza ou da Rent Cars etc. Vírgula separa
// ALTERNATIVAS (basta uma bater); dentro de cada grupo, TODAS as palavras
// precisam aparecer (qualquer ordem/posição) no título/resumo/loja/programa/
// cupom/restrições de uma oferta aprovada (POST /ofertas/aprovar) ou publicada
// (POST /ofertas/publicar). Ex.: "transferencia smiles, cupom azul viagens"
// → (transferencia E smiles) OU (cupom E azul E viagens).
function normTxtAlerta(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function termosDoAlerta(al) {
  return String((al && al.palavras) || '').split(/[,;\n]/).map(normTxtAlerta).filter((t) => t.length >= 2);
}
function termoQueBate(al, item) {
  const grupos = termosDoAlerta(al);
  if (!grupos.length || !item) return null;
  const txt = normTxtAlerta([
    item.titulo, item.resumo, item.loja, item.programa, item.cupom, item.importante,
    Array.isArray(item.restricoes) ? item.restricoes.join(' ') : item.restricoes
  ].filter(Boolean).join(' '));
  return grupos.find((g) => g.split(' ').filter(Boolean).every((p) => txt.includes(p))) || null;
}
function dadosOfertaPalavra(item, termo) {
  return { termo, titulo: item.titulo || '', prazo: item.prazo || '', cupom: item.cupom || '', link: item.link || '' };
}

// Prazo-limite opcional de alertas de oportunidade: se nenhuma oferta atingir
// o critério até essa data (09:00 SP), o grupo recebe o aviso "prazo chegou"
// e o alerta é consumido. Serve para a reserva segurada que precisa da
// transferência até X, mesmo sem promoção.
function tsPrazoLimite(al) {
  if (!al || !/^\d{4}-\d{2}-\d{2}$/.test(al.prazoLimite || '')) return null;
  const t = new Date(`${al.prazoLimite}T09:00:00-03:00`).getTime();
  return isNaN(t) ? null : t;
}
function criterioDoAlerta(al) {
  const alvo = alvoDoAlerta(al);
  if (alvo === 'transferencia') return `Transferência ${al.origem || 'qualquer origem'} → ${al.destino} com bônus ≥ ${al.bonusMin}%`;
  if (alvo === 'palavra_chave') return `Oferta/cupom com: ${al.palavras}`;
  return `Compra bonificada ${al.parceiro} · ${al.programa} ≥ ${al.minPts} pts/R$`;
}

function fmtDataBRAlerta(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-');
  return (d && m && y) ? `${d}/${m}/${y}` : String(iso);
}

// Timestamp (ms) do disparo de um lembrete. Brasil nao tem mais horario de verao,
// entao -03:00 fixo e seguro — mesmo criterio usado pelo lembrete-voo.js.
function tsLembrete(al) {
  if (!al || !al.dataLembrete) return null;
  const hora = /^\d{2}:\d{2}$/.test(al.horaLembrete || '') ? al.horaLembrete : '09:00';
  const t = new Date(`${al.dataLembrete}T${hora}:00-03:00`).getTime();
  return isNaN(t) ? null : t;
}

async function lerAlertasConcierge() {
  try {
    const { content, sha } = await getConciergeFile(ALERTAS_CONCIERGE_FILE);
    return { alertas: Array.isArray(content) ? content : [], sha };
  } catch (e) {
    return { alertas: [], sha: null };
  }
}

function montarMsgAlertaConcierge(al, dados, irmaos) {
  const d = dados || {};
  const alvo = alvoDoAlerta(al);
  const linhas = [];

  if (d.prazoEsgotado) {
    linhas.push('*⏳ Prazo da demanda chegou*', '');
    linhas.push('Nenhuma oferta atingiu o critério até agora.');
    linhas.push(`*Critério:* ${criterioDoAlerta(al)}`);
    linhas.push(`*Prazo-limite:* ${fmtDataBRAlerta(al.prazoLimite)}`);
  } else if (alvo === 'lembrete') {
    linhas.push('*Lembrete agendado*', '');
    linhas.push(al.textoLembrete || al.demandaTitulo || al.atividadeTitulo || 'Lembrete');
    if (al.dataLembrete) {
      linhas.push(`*Programado para:* ${fmtDataBRAlerta(al.dataLembrete)}${al.horaLembrete ? ' às ' + al.horaLembrete : ''}`);
    }
  } else if (alvo === 'transferencia') {
    linhas.push('*Oportunidade para uma demanda*', '');
    linhas.push(`*Transferência bonificada:* ${d.origem || al.origem || 'Qualquer origem'} → ${d.destino || al.destino || '—'}`);
    linhas.push(`*Bônus:* ${d.bonus}% (mínimo configurado: ${al.bonusMin}%)`);
    if (d.prazo) linhas.push(`*Prazo:* ${d.prazo}`);
    if (d.titulo) linhas.push(`*Oferta:* ${d.titulo}`);
  } else if (alvo === 'palavra_chave') {
    linhas.push('*Oportunidade para uma demanda*', '');
    linhas.push(`*Oferta encontrada:* ${d.titulo || '—'}`);
    if (d.termo) linhas.push(`*Palavra-chave:* ${d.termo}`);
    if (d.cupom) linhas.push(`*Cupom:* ${d.cupom}`);
    if (d.prazo) linhas.push(`*Prazo:* ${d.prazo}`);
    if (d.link) linhas.push(`*Link:* ${d.link}`);
  } else {
    linhas.push('*Oportunidade para uma demanda*', '');
    linhas.push(`*Compra bonificada:* ${d.parceiro || al.parceiro} · ${al.programa}`);
    linhas.push(`*Pontuação atual:* ${d.pts} pts/R$ (mínimo configurado: ${al.minPts})`);
  }

  // Contexto do vinculo: demanda e/ou atividade de viagem (campos opcionais)
  const ctx = [];
  if (al.demandaNumero) ctx.push(`*Demanda:* #${String(al.demandaNumero).padStart(3, '0')}${al.demandaTitulo ? ' — ' + al.demandaTitulo : ''}`);
  if (al.clientes) ctx.push(`*Cliente:* ${al.clientes}`);
  if (al.viagemNome) ctx.push(`*Viagem:* ${al.viagemNome}`);
  if (al.atividadeTitulo || al.atividadeNome) ctx.push(`*Atividade:* ${al.atividadeTitulo || al.atividadeNome}`);
  if (al.atividadeTitulo && al.atividadeNome) ctx.push(`*Tipo:* ${al.atividadeNome}`);
  if (al.atividadeDescricao) ctx.push(`*Detalhes:* ${al.atividadeDescricao}`);
  if (ctx.length) { linhas.push(''); ctx.forEach((l) => linhas.push(l)); }

  if (irmaos && irmaos.length) {
    linhas.push('');
    linhas.push(`_Outros alertas desta demanda continuam ativos:_`);
    irmaos.forEach((x) => linhas.push(`• ${criterioDoAlerta(x)}`));
    linhas.push('_Se resolver por aqui, remova os demais no painel do concierge._');
  }

  linhas.push('');
  linhas.push(d.prazoEsgotado
    ? 'Decida hoje: seguir sem a promoção ou estender o prazo do alerta.'
    : alvo === 'lembrete'
      ? 'Hora de executar essa tarefa.'
      : 'Essa oferta atende a uma necessidade do cliente — vale avaliar agora.');
  return linhas.join('\n');
}

// Outros alertas de oportunidade ativos do mesmo item (mesma demanda ou
// mesma atividade de viagem) — uma demanda pode ter várias formas de resolver.
function irmaosDoAlerta(al, alertas) {
  return (alertas || []).filter((x) => x.id !== al.id && alvoDoAlerta(x) !== 'lembrete' && (
    (al.demandaId && x.demandaId === al.demandaId) ||
    (al.atividadeId && x.atividadeId === al.atividadeId && x.viagemId === al.viagemId)
  ));
}

// Envia o alerta para o grupo fixo configurado e consome (remove) o alerta.
async function dispararAlertaConcierge(alertaId, dados) {
  const { alertas, sha } = await lerAlertasConcierge();
  const al = alertas.find((a) => a.id === alertaId);
  if (!al) return { ok: false, erro: 'Alerta não encontrado (pode já ter sido disparado)' };

  let grupo = '';
  try {
    const { content: cfg } = await getConciergeFile('cfg.json');
    // Lembrete com data é tarefa de gestão → grupo de gestão (grupoAlertas, o
    // mesmo do check-in de voo). Oportunidades → grupoOportunidades
    // ("Alertas Concierge"); vazio = cai no grupo de gestão.
    grupo = alvoDoAlerta(al) === 'lembrete'
      ? ((cfg && cfg.grupoAlertas) || '')
      : ((cfg && (cfg.grupoOportunidades || cfg.grupoAlertas)) || '');
  } catch (e) {}
  if (!grupo) return { ok: false, erro: 'grupo não configurado (aba Configuração do concierge)' };

  const rw = await fetch(`${BAILEYS_URL}/enviar`, {
    compress: false,
    method: 'POST',
    headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ grupo, mensagem: montarMsgAlertaConcierge(al, dados, irmaosDoAlerta(al, alertas)) })
  });
  if (!rw.ok) throw new Error(`Baileys respondeu ${rw.status}`);

  // Alerta consumido após o envio
  await putConciergeFile(ALERTAS_CONCIERGE_FILE, alertas.filter((a) => a.id !== alertaId), sha);
  console.log(`[concierge/alerta] disparado ${alertaId} → ${grupo}`);
  return { ok: true, grupo };
}

// Avalia alertas de transferência quando uma oferta do Radar é aprovada.
async function verificarAlertasTransferencia(item) {
  if (!item || item.categoria !== 'transferencia') return;
  if (!item.destino || item.bonusMax === undefined || item.bonusMax === null || item.bonusMax === '') return;

  const { alertas } = await lerAlertasConcierge();
  const destinoItem = normalizarChaveHist(item.destino);
  const origemItem  = normalizarChaveHist(item.origem);
  // "Bancos selecionados": o alerta casa com qualquer banco da lista.
  const origensItem = transfHist.origensDaOferta(item).map(normalizarChaveHist);
  const bonus = Number(item.bonusMax);

  const atingidos = alertas.filter((al) => {
    if (alvoDoAlerta(al) !== 'transferencia') return false;
    if (normalizarChaveHist(al.destino) !== destinoItem) return false;
    const origemAl = normalizarChaveHist(al.origem);
    // Alerta sem origem = qualquer origem. Oferta com origem "Todos" vale para todas.
    const origemBate = !origemAl || origemAl === 'todos' || origemItem === 'todos' || origensItem.includes(origemAl);
    if (!origemBate) return false;
    return bonus >= Number(al.bonusMin);
  });

  for (const al of atingidos) {
    try {
      const r = await dispararAlertaConcierge(al.id, {
        // Lista de bancos: a mensagem mostra o banco que o alerta pediu.
        origem: (item.origem === 'Bancos selecionados' && al.origem) ? al.origem : item.origem, destino: item.destino,
        bonus, prazo: item.prazo || '', titulo: item.titulo || ''
      });
      if (!r.ok) console.error('[Alertas concierge] Não enviado:', al.id, r.erro);
    } catch (e) {
      console.error('[Alertas concierge] Erro ao disparar', al.id, e.message);
    }
  }
}

// Avalia alertas por palavra-chave contra uma oferta aprovada ou publicada
// (qualquer categoria: cupom, compra bonificada do radar, geral…).
async function verificarAlertasPalavraChave(item) {
  if (!item || !item.titulo) return;
  const { alertas } = await lerAlertasConcierge();
  const atingidos = alertas
    .filter((al) => alvoDoAlerta(al) === 'palavra_chave')
    .map((al) => ({ al, termo: termoQueBate(al, item) }))
    .filter((x) => x.termo);
  // Sequencial: dispararAlertaConcierge relê o arquivo (SHA fresco) a cada envio
  for (const { al, termo } of atingidos) {
    try {
      const r = await dispararAlertaConcierge(al.id, dadosOfertaPalavra(item, termo));
      if (!r.ok) console.error('[Alertas concierge] Não enviado:', al.id, r.erro);
    } catch (e) {
      console.error('[Alertas concierge] Erro ao disparar', al.id, e.message);
    }
  }
}

// Procura algo JÁ ATIVO que atenda o alerta no momento em que ele é criado.
// Sem isso, um alerta criado depois de a campanha entrar no ar só dispararia
// na próxima coleta (compra bonificada) ou nunca (transferência, cujo gatilho
// é a aprovação da oferta). Retorna os dados do disparo, ou null.
async function checarOportunidadeAtual(al) {
  // Lembrete nao depende de oferta: so dispara na hora se a data ja passou
  // (util para lembrete criado com data retroativa ou para hoje mais cedo).
  if (alvoDoAlerta(al) === 'lembrete') {
    const ts = tsLembrete(al);
    return (ts !== null && ts <= Date.now()) ? { vencido: true } : null;
  }
  if (alvoDoAlerta(al) === 'palavra_chave') {
    const { data: ofertas } = await ghGetJson(OFERTAS_APROVADAS_PATH, { items: [] });
    const hoje = new Date().toISOString().slice(0, 10);
    const limite7d = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    for (const item of (ofertas.items || [])) {
      const termo = termoQueBate(al, item);
      if (!termo) continue;
      const prazoIso = prazoParaIso(item.prazo);
      const vigente = prazoIso ? prazoIso >= hoje : (item.publicadoEm || '').slice(0, 10) >= limite7d;
      if (!vigente) continue;
      return dadosOfertaPalavra(item, termo);
    }
    return null;
  }
  if (alvoDoAlerta(al) === 'transferencia') {
    const { data: ofertas } = await ghGetJson(OFERTAS_APROVADAS_PATH, { items: [] });
    const hoje = new Date().toISOString().slice(0, 10);
    const limite7d = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const destinoAl = normalizarChaveHist(al.destino);
    const origemAl  = normalizarChaveHist(al.origem);
    for (const item of (ofertas.items || [])) {
      if (item.categoria !== 'transferencia' || item.semHistorico) continue;
      if (!item.destino || item.bonusMax === undefined || item.bonusMax === null || item.bonusMax === '') continue;
      if (normalizarChaveHist(item.destino) !== destinoAl) continue;
      const origemItem = normalizarChaveHist(item.origem);
      const origensItem = transfHist.origensDaOferta(item).map(normalizarChaveHist);
      const origemBate = !origemAl || origemAl === 'todos' || origemItem === 'todos' || origensItem.includes(origemAl);
      if (!origemBate) continue;
      if (Number(item.bonusMax) < Number(al.bonusMin)) continue;
      // Vigência: prazo ainda no futuro; sem prazo, aceita se publicada nos últimos 7 dias
      const prazoIso = prazoParaIso(item.prazo);
      const vigente = prazoIso ? prazoIso >= hoje : (item.publicadoEm || '').slice(0, 10) >= limite7d;
      if (!vigente) continue;
      return { origem: (item.origem === 'Bancos selecionados' && al.origem) ? al.origem : item.origem, destino: item.destino, bonus: Number(item.bonusMax), prazo: item.prazo || '', titulo: item.titulo || '' };
    }
    return null;
  }
  // Compra bonificada: último snapshot do histórico (mesma fonte usada pelo coletar.js)
  const { data: historico } = await ghGetJson('historico.json', {});
  const dias = Object.keys(historico).sort();
  // Vários parceiros separados por vírgula: vale o primeiro que atingir
  const ultimo = historico[dias[dias.length - 1]] || {};
  for (const nomeP of String(al.parceiro || '').split(',').map((s) => s.toLowerCase().trim()).filter(Boolean)) {
    const snap = ultimo[nomeP];
    if (!snap || !snap.programs) continue;
    const pd = snap.programs[al.programa];
    const pts = (pd && typeof pd === 'object') ? pd.pts : pd;
    if (pts && Number(pts) >= Number(al.minPts)) return { pts, parceiro: nomeP };
  }
  return null;
}

// POST /concierge/alerta — cria/atualiza alerta de oportunidade
app.post('/concierge/alerta', async (req, res) => {
  const b = req.body || {};
  const alvo = b.alvo === 'transferencia' ? 'transferencia'
             : b.alvo === 'lembrete'      ? 'lembrete'
             : b.alvo === 'palavra_chave' ? 'palavra_chave'
             : 'compra_bonificada';
  if (alvo === 'transferencia') {
    if (!b.destino || b.bonusMin === undefined || b.bonusMin === null || b.bonusMin === '') {
      return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: destino, bonusMin' });
    }
  } else if (alvo === 'lembrete') {
    if (!b.dataLembrete || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.dataLembrete)) || !String(b.textoLembrete || '').trim()) {
      return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: dataLembrete (YYYY-MM-DD), textoLembrete' });
    }
  } else if (alvo === 'palavra_chave') {
    if (!termosDoAlerta({ palavras: b.palavras }).length) {
      return res.status(400).json({ ok: false, erro: 'Campo obrigatório: palavras (ex.: Azul Viagens, Localiza)' });
    }
  } else if (!b.parceiro || !b.programa || !b.minPts) {
    return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: parceiro, programa, minPts' });
  }
  try {
    const { alertas, sha } = await lerAlertasConcierge();
    const id = b.id || ('ALT-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const novo = {
      id,
      alvo,
      parceiro: b.parceiro || '',
      programa: b.programa || '',
      minPts: (b.minPts !== undefined && b.minPts !== '' && b.minPts !== null) ? parseFloat(b.minPts) : null,
      origem: b.origem || '',
      destino: b.destino || '',
      bonusMin: (b.bonusMin !== undefined && b.bonusMin !== '' && b.bonusMin !== null) ? parseFloat(b.bonusMin) : null,
      dataLembrete: b.dataLembrete || '',
      horaLembrete: /^\d{2}:\d{2}$/.test(b.horaLembrete || '') ? b.horaLembrete : (alvo === 'lembrete' ? '09:00' : ''),
      textoLembrete: (b.textoLembrete || '').trim(),
      palavras: alvo === 'palavra_chave' ? String(b.palavras || '').trim() : '',
      prazoLimite: (alvo !== 'lembrete' && /^\d{4}-\d{2}-\d{2}$/.test(String(b.prazoLimite || ''))) ? b.prazoLimite : '',
      // Vinculo: 'atividade' (modal da viagem) ou 'demanda' (modal de demandas).
      // Demanda espelhada de atividade tem os dois conjuntos de campos preenchidos.
      vinculo: b.vinculo || (b.demandaId ? 'demanda' : 'atividade'),
      demandaId: b.demandaId || '',
      demandaNumero: b.demandaNumero || '',
      demandaTitulo: b.demandaTitulo || '',
      clientes: b.clientes || '',
      viagemId: b.viagemId || '',
      viagemNome: b.viagemNome || '',
      atividadeId: b.atividadeId || '',
      atividadeNome: b.atividadeNome || '',
      atividadeTitulo: b.atividadeTitulo || '',
      atividadeDescricao: b.atividadeDescricao || '',
      criadoEm: new Date().toISOString()
    };
    const idx = alertas.findIndex((a) => a.id === id);
    if (idx >= 0) {
      alertas[idx] = { ...alertas[idx], ...novo, criadoEm: alertas[idx].criadoEm || novo.criadoEm, atualizadoEm: new Date().toISOString() };
    } else {
      alertas.push(novo);
    }
    await putConciergeFile(ALERTAS_CONCIERGE_FILE, alertas, sha);

    // Já existe algo ativo que atende? Dispara na hora (e consome o alerta).
    let disparadoAgora = false;
    try {
      const dados = await checarOportunidadeAtual(novo);
      if (dados) {
        const r = await dispararAlertaConcierge(id, dados);
        disparadoAgora = !!r.ok;
        if (!r.ok) console.error('[concierge/alerta] oportunidade ativa encontrada mas não enviada:', r.erro);
      }
    } catch(e) {
      console.error('[concierge/alerta] checagem imediata falhou:', e.message);
    }

    res.json({ ok: true, id, disparadoAgora });
  } catch(e) {
    console.error('[concierge/alerta POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/alertas — lista alertas de oportunidade do concierge
app.get('/concierge/alertas', async (req, res) => {
  const { alertas } = await lerAlertasConcierge();
  res.json({ ok: true, data: alertas });
});

// DELETE /concierge/alerta — remove alerta por id
app.delete('/concierge/alerta', async (req, res) => {
  const { id, parceiro, programa, viagemId } = req.body || {};
  try {
    const { alertas, sha } = await lerAlertasConcierge();
    const restantes = id
      ? alertas.filter((a) => a.id !== id)
      : alertas.filter((a) => !(a.parceiro === parceiro && a.programa === programa && a.viagemId === viagemId));
    await putConciergeFile(ALERTAS_CONCIERGE_FILE, restantes, sha);
    res.json({ ok: true });
  } catch(e) {
    console.error('[concierge/alerta DELETE]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════
//  LEMBRETES COM DATA MARCADA (alvo = 'lembrete')
//  Nao dependem de oferta nenhuma: disparam quando a data/hora chega.
//  Criterio e "venceu e ainda nao disparou" (nao e janela de tempo), entao
//  atraso do worker so adia o envio — nunca perde um lembrete. O alerta e
//  consumido no envio, o que ja serve de deduplicacao.
//  O coletar.js ignora estes alertas: filtra alvo !== 'compra_bonificada'.
// ══════════════════════════════════════════════════════════════════
let _lembretesRodando = false;

async function checarLembretes() {
  if (_lembretesRodando) return { ok: true, pulado: 'execução anterior em andamento' };
  _lembretesRodando = true;
  const enviados = [], falhas = [];
  try {
    const { alertas } = await lerAlertasConcierge();
    const agora = Date.now();
    const vencidos = alertas.filter((al) => {
      // Alerta de oportunidade com prazo-limite vencido também entra (aviso "prazo chegou")
      const ts = alvoDoAlerta(al) === 'lembrete' ? tsLembrete(al) : tsPrazoLimite(al);
      return ts !== null && ts <= agora;
    });
    // Sequencial de proposito: dispararAlertaConcierge re-le o arquivo (SHA fresco)
    // a cada chamada, entao paralelizar geraria 409 no PUT.
    for (const al of vencidos) {
      try {
        const r = await dispararAlertaConcierge(al.id, alvoDoAlerta(al) === 'lembrete' ? {} : { prazoEsgotado: true });
        if (r.ok) enviados.push(al.id);
        else falhas.push({ id: al.id, erro: r.erro });
      } catch (e) {
        falhas.push({ id: al.id, erro: e.message });
      }
    }
    if (enviados.length || falhas.length) {
      console.log(`[lembretes] enviados=${enviados.length} falhas=${falhas.length}`);
    }
    return { ok: true, enviados, falhas };
  } catch (e) {
    console.error('[lembretes] erro:', e.message);
    return { ok: false, erro: e.message };
  } finally {
    _lembretesRodando = false;
  }
}

// POST /concierge/lembretes/checar — disparo manual/backup (o worker roda sozinho)
app.post('/concierge/lembretes/checar', async (req, res) => {
  res.json(await checarLembretes());
});

// Worker interno: o proxy ja e always-on, entao nao depende do cron do GitHub
// Actions (que ja apresentou gaps de ~4h). 10 min da pontualidade suficiente
// para um lembrete com hora marcada.
setInterval(() => { checarLembretes().catch(() => {}); }, 10 * 60 * 1000);
setTimeout(() => { checarLembretes().catch(() => {}); }, 60 * 1000);

// ══════════════════════════════════════════════════════════════════
//  MENSAGENS AGENDADAS (aba Mensagens -> Disparar do concierge)
//  Vivem em <repo de dados>/concierge/agendamentos.json. Diferente dos alertas
//  de oportunidade, aqui o grupo destino VAI gravado no agendamento: quem
//  agenda ja escolheu na tela o grupo do cliente ou o da equipe, e o texto
//  ja vem final (variaveis do modelo resolvidas no front). O proxy nao
//  reprocessa nada — so entrega no horario marcado.
//  Item enviado nao some na hora: vira status 'enviado' para aparecer no
//  historico da tela e e limpo do arquivo depois de AGENDA_RETENCAO_DIAS.
//  Falha de envio NAO consome o agendamento: continua pendente e tenta de
//  novo no ciclo seguinte, ate AGENDA_MAX_TENTATIVAS (ai vira 'erro').
// ══════════════════════════════════════════════════════════════════
const AGENDAMENTOS_FILE     = 'agendamentos.json';
const AGENDA_RETENCAO_DIAS  = 7;
const AGENDA_MAX_TENTATIVAS = 5;

// Mesmo criterio do tsLembrete(): -03:00 fixo (Brasil nao tem mais horario de verao)
function tsAgendamento(ag) {
  if (!ag || !ag.data) return null;
  const hora = /^\d{2}:\d{2}$/.test(ag.hora || '') ? ag.hora : '09:00';
  const t = new Date(`${ag.data}T${hora}:00-03:00`).getTime();
  return isNaN(t) ? null : t;
}

async function lerAgendamentos() {
  try {
    const { content, sha } = await getConciergeFile(AGENDAMENTOS_FILE);
    return { agendamentos: Array.isArray(content) ? content : [], sha };
  } catch (e) {
    return { agendamentos: [], sha: null };
  }
}

// POST /concierge/agendamento — cria (ou reagenda, se vier id) uma mensagem
app.post('/concierge/agendamento', async (req, res) => {
  const b = req.body || {};
  const grupo    = String(b.grupo || '').trim();
  const mensagem = String(b.mensagem || '').trim();
  const data     = String(b.data || '').trim();
  const hora     = /^\d{2}:\d{2}$/.test(b.hora || '') ? b.hora : '09:00';

  if (!grupo)    return res.status(400).json({ ok: false, erro: 'Grupo de destino obrigatório' });
  if (!mensagem) return res.status(400).json({ ok: false, erro: 'Mensagem vazia' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ ok: false, erro: 'Data inválida (use YYYY-MM-DD)' });

  const ts = tsAgendamento({ data, hora });
  if (ts === null) return res.status(400).json({ ok: false, erro: 'Data/hora inválida' });
  // Tolerancia de 1 min: agendar para "daqui a pouco" nao pode virar erro por
  // causa do relogio do navegador estar alguns segundos adiantado.
  if (ts < Date.now() - 60000) return res.status(400).json({ ok: false, erro: 'Esse horário já passou' });

  try {
    const { agendamentos, sha } = await lerAgendamentos();
    const id = b.id || ('AGD-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const novo = {
      id,
      grupo,
      mensagem,
      data,
      hora,
      destino:     b.destino === 'equipe' ? 'equipe' : 'cliente',
      clienteNome: b.clienteNome || '',
      modeloNome:  b.modeloNome  || '',
      reservaId:   b.reservaId   || '',
      status:      'pendente',
      criadoEm:    new Date().toISOString()
    };
    const idx = agendamentos.findIndex((a) => a.id === id);
    if (idx >= 0) agendamentos[idx] = { ...agendamentos[idx], ...novo, criadoEm: agendamentos[idx].criadoEm || novo.criadoEm, atualizadoEm: new Date().toISOString(), tentativas: 0, erro: '' };
    else agendamentos.push(novo);

    await putConciergeFile(AGENDAMENTOS_FILE, agendamentos, sha);
    res.json({ ok: true, id, quando: new Date(ts).toISOString() });
  } catch (e) {
    console.error('[concierge/agendamento POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/agendamentos — lista completa (a tela separa pendente/enviado)
app.get('/concierge/agendamentos', async (req, res) => {
  const { agendamentos } = await lerAgendamentos();
  res.json({ ok: true, data: agendamentos });
});

// DELETE /concierge/agendamento — cancela por id
app.delete('/concierge/agendamento', async (req, res) => {
  const id = (req.body && req.body.id) || req.query.id;
  if (!id) return res.status(400).json({ ok: false, erro: 'id obrigatório' });
  try {
    const { agendamentos, sha } = await lerAgendamentos();
    const restantes = agendamentos.filter((a) => a.id !== id);
    if (restantes.length === agendamentos.length) return res.status(404).json({ ok: false, erro: 'Agendamento não encontrado' });
    await putConciergeFile(AGENDAMENTOS_FILE, restantes, sha);
    res.json({ ok: true });
  } catch (e) {
    console.error('[concierge/agendamento DELETE]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

let _agendaRodando = false;

async function checarAgendamentos() {
  if (_agendaRodando) return { ok: true, pulado: 'execução anterior em andamento' };
  _agendaRodando = true;
  const enviados = [], falhas = [];
  try {
    const { agendamentos, sha } = await lerAgendamentos();
    const agora = Date.now();
    let mudou = false;

    const vencidos = agendamentos.filter((ag) => {
      if ((ag.status || 'pendente') !== 'pendente') return false;
      const ts = tsAgendamento(ag);
      return ts !== null && ts <= agora;
    });

    // Sequencial: o Baileys serializa o socket do WhatsApp, disparar em
    // paralelo so aumenta a chance de erro e de parecer robo.
    for (const ag of vencidos) {
      try {
        const rw = await fetch(`${BAILEYS_URL}/enviar`, {
          compress: false,
          method: 'POST',
          headers: cabecalhosBaileys(BAILEYS_URL, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({ grupo: ag.grupo, mensagem: ag.mensagem })
        });
        const dw = await rw.json().catch(() => ({}));
        if (!rw.ok || !(dw.ok || dw.success || dw.status === 'sent')) {
          throw new Error(dw.erro || dw.error || dw.message || `Baileys respondeu ${rw.status}`);
        }
        ag.status    = 'enviado';
        ag.enviadoEm = new Date().toISOString();
        ag.erro      = '';
        enviados.push(ag.id);
      } catch (e) {
        ag.tentativas      = (ag.tentativas || 0) + 1;
        ag.erro            = e.message;
        ag.ultimaTentativa = new Date().toISOString();
        if (ag.tentativas >= AGENDA_MAX_TENTATIVAS) ag.status = 'erro';
        falhas.push({ id: ag.id, erro: e.message });
      }
      mudou = true;
    }

    // Limpeza: enviados antigos saem do arquivo (os com erro ficam ate serem
    // cancelados na tela, senao a falha passa despercebida)
    const limite = agora - AGENDA_RETENCAO_DIAS * 86400000;
    const restantes = agendamentos.filter((ag) => {
      if ((ag.status || 'pendente') !== 'enviado') return true;
      return new Date(ag.enviadoEm || ag.criadoEm || 0).getTime() > limite;
    });
    if (restantes.length !== agendamentos.length) mudou = true;

    if (mudou) await putConciergeFile(AGENDAMENTOS_FILE, restantes, sha);
    if (enviados.length || falhas.length) {
      console.log(`[agendamentos] enviados=${enviados.length} falhas=${falhas.length}`);
    }
    return { ok: true, enviados, falhas };
  } catch (e) {
    console.error('[agendamentos] erro:', e.message);
    return { ok: false, erro: e.message };
  } finally {
    _agendaRodando = false;
  }
}

// POST /concierge/agendamentos/checar — disparo manual/backup
app.post('/concierge/agendamentos/checar', async (req, res) => {
  res.json(await checarAgendamentos());
});

// Worker interno: 5 min. Mensagem para cliente pede mais pontualidade que o
// lembrete interno (10 min), e o custo e so 1 GET no GitHub por ciclo.
setInterval(() => { checarAgendamentos().catch(() => {}); }, 5 * 60 * 1000);
setTimeout(() => { checarAgendamentos().catch(() => {}); }, 75 * 1000);

// Dispatcher: dispara a Action lembrete-voo do concierge a cada 30 min via
// workflow_dispatch. Motivo: o cron do GitHub roda com atraso de 2-3h (e as
// vezes cancela jobs), o que ja fez o alerta de check-in (janela 24h→20h)
// perder a janela. O ledger msgs-enviadas.json deduplica, entao rodar em
// paralelo com o cron do GitHub nao gera envio duplicado.
// Requer que o GITHUB_TOKEN tenha permissao Actions:write em davileles/concierge.
async function dispararLembreteVoo() {
  if (!GITHUB_TOKEN) return;
  try {
    const r = await fetch('https://api.github.com/repos/davileles/concierge/actions/workflows/lembrete-voo.yml/dispatches', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${GITHUB_TOKEN}`,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'cdv-proxy'
      },
      body: JSON.stringify({ ref: 'main' })
    });
    if (r.status !== 204) {
      console.error('[lembrete-voo dispatch] falhou:', r.status, (await r.text()).slice(0, 200));
    }
  } catch (e) {
    console.error('[lembrete-voo dispatch] erro:', e.message);
  }
}
setInterval(() => { dispararLembreteVoo(); }, 30 * 60 * 1000);
setTimeout(() => { dispararLembreteVoo(); }, 90 * 1000);

// POST /concierge/alerta/disparar — usado pelo coletar.js (alvo=compra_bonificada)
app.post('/concierge/alerta/disparar', async (req, res) => {
  const { id, pts, parceiro } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: id' });
  try {
    const r = await dispararAlertaConcierge(id, { pts, parceiro: parceiro || '' });
    res.json(r);
  } catch(e) {
    console.error('[concierge/alerta/disparar]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════
//  Open Graph para roteiros publicados
//  O crawler do WhatsApp/Telegram nao executa JS, entao titulo,
//  descricao e imagem precisam estar no HTML estatico.
// ══════════════════════════════════════════════════════════════════
const ROTEIROS_BASE_URL = 'https://roteiros.clubedoviajante.com.br';

// Retorna os blocos "{...}" de cada atribuicao real a ROTEIRO_DATA.
// A primeira mencao no arquivo costuma ser um comentario do template, e o
// template embutido traz exemplos ("Santiago & Andes") que nao sao o roteiro.
function extrairBlocosRoteiroData(html) {
  const blocos = [];
  const re = /ROTEIRO_DATA\s*=\s*\{/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const start = html.indexOf('{', m.index);
    if (start === -1) continue;
    let depth = 0, inStr = false, esc = false;
    for (let p = start; p < html.length; p++) {
      const ch = html[p];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { blocos.push(html.slice(start, p + 1)); break; }
      }
    }
  }
  return blocos;
}

function extrairRoteiroData(html) {
  const blocos = extrairBlocosRoteiroData(html);
  for (const b of blocos) {
    try {
      const obj = JSON.parse(b);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) return obj;
    } catch(e) { /* tenta o proximo bloco */ }
  }
  return null;
}

// Fallback: roteiros legados usam objeto JS literal (chaves sem aspas) ou
// nem sequer possuem ROTEIRO_DATA. Extrai os poucos campos que o OG precisa.
function montarDadosOG(html) {
  const D = extrairRoteiroData(html);
  if (D) return D;

  // Busca restrita ao bloco da atribuicao, para nao capturar exemplos do template
  const blocos = extrairBlocosRoteiroData(html);
  const escopo = blocos.length ? blocos[blocos.length - 1] : '';

  const pick = function(re) {
    const m = escopo.match(re);
    if (!m) return null;
    try { return JSON.parse('"' + m[1] + '"'); } catch(e) { return m[1]; }
  };

  const out = {};
  out.titulo     = pick(/\btitulo"?\s*:\s*"((?:[^"\\]|\\.)*)"/);
  out.subtitulo  = pick(/\bsubtitulo"?\s*:\s*"((?:[^"\\]|\\.)*)"/);
  out.marcaTexto = pick(/\bmarcaTexto"?\s*:\s*"((?:[^"\\]|\\.)*)"/);
  out.footerNote = pick(/\bfooterNote"?\s*:\s*"((?:[^"\\]|\\.)*)"/);

  // heroImage: ignora placeholders do template (ex.: "https://images.unsplash.com/...")
  const reImg = /heroImage"?\s*:\s*"([^"]+)"/g;
  let mi;
  while ((mi = reImg.exec(escopo)) !== null) {
    const u = mi[1];
    if (u.indexOf('http') === 0 && u.indexOf('/...') === -1 && !/\.\.\.$/.test(u)) { out.heroImage = u; break; }
  }

  // Ultimo recurso: deriva do <title> ("Titulo · Marca")
  if (!out.titulo) {
    const mt = html.match(/<title[^>]*>([^<]*)<\/title>/i);
    if (mt && mt[1].trim()) {
      const partes = mt[1].split('·').map(function(s) { return s.trim(); }).filter(Boolean);
      if (partes.length >= 2) {
        out.titulo = partes.slice(0, -1).join(' · ');
        out.marcaTexto = out.marcaTexto || partes[partes.length - 1];
      } else {
        out.titulo = mt[1].trim();
      }
    }
  }

  return (out.titulo || out.heroImage) ? out : null;
}

function escAttrHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Unsplash aceita parametros de resize: garante ~1200x630 em JPG leve
function normalizarCapaUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname.indexOf('images.unsplash.com') !== -1) {
      u.searchParams.delete('auto');
      u.searchParams.set('w', '1200');
      u.searchParams.set('h', '630');
      u.searchParams.set('fit', 'crop');
      u.searchParams.set('fm', 'jpg');
      u.searchParams.set('q', '70');
      return u.toString();
    }
    return url;
  } catch(e) { return url; }
}

// Baixa a capa e commita em {slug}/capa.jpg — garante peso e disponibilidade.
// Retorna null se falhar (o og:image cai para a URL original).
async function publicarCapaRoteiro(slug, heroImage, ghHeaders, repo) {
  const src = normalizarCapaUrl(heroImage);
  if (!src) return null;
  try {
    const r = await fetch(src, { headers: { 'User-Agent': 'cdv-proxy' } });
    if (!r.ok) return null;
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    let ext = null;
    if (ct.indexOf('jpeg') !== -1 || ct.indexOf('jpg') !== -1) ext = 'jpg';
    else if (ct.indexOf('png') !== -1) ext = 'png';
    if (!ext) return null;

    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > 1500000) return null;

    const caminhoCapa = slug + '/capa.' + ext;
    let shaCapa = null;
    try {
      const chk = await fetch('https://api.github.com/repos/' + repo + '/contents/' + caminhoCapa, { headers: ghHeaders });
      if (chk.ok) { const d = await chk.json(); shaCapa = d.sha || null; }
    } catch(e) { /* capa ainda nao existe */ }

    const body = { message: 'roteiro: capa ' + slug, content: buf.toString('base64') };
    if (shaCapa) body.sha = shaCapa;

    const put = await fetch('https://api.github.com/repos/' + repo + '/contents/' + caminhoCapa, {
      method: 'PUT', headers: ghHeaders, body: JSON.stringify(body)
    });
    if (!put.ok) return null;

    return ROTEIROS_BASE_URL + '/' + slug + '/capa.' + ext;
  } catch(e) { return null; }
}

function injetarOpenGraph(html, slug, capaUrl, D) {
  D = D || {};
  const marca   = D.marcaTexto || 'Travel Concierge';
  const titulo  = D.titulo || 'Roteiro';
  const desc    = D.subtitulo || D.footerNote || ('Roteiro de viagem · ' + marca);
  const imagem  = capaUrl || normalizarCapaUrl(D.heroImage) || '';
  const urlCan  = ROTEIROS_BASE_URL + '/' + slug + '/';
  const tituloFull = titulo + ' · ' + marca;

  // Preserva atributos do <title> original (o template usa id="page-title" no JS)
  const mTitle = html.match(/<title([^>]*)>/i);
  const titleAttrs = mTitle ? (mTitle[1] || '') : ' id="page-title"';

  const linhas = [
    '<title' + titleAttrs + '>' + escAttrHtml(tituloFull) + '</title>',
    '<link rel="canonical" href="' + escAttrHtml(urlCan) + '"/>',
    '<meta name="description" content="' + escAttrHtml(desc) + '"/>',
    '<meta property="og:type" content="website"/>',
    '<meta property="og:site_name" content="' + escAttrHtml(marca) + '"/>',
    '<meta property="og:locale" content="pt_BR"/>',
    '<meta property="og:title" content="' + escAttrHtml(titulo) + '"/>',
    '<meta property="og:description" content="' + escAttrHtml(desc) + '"/>',
    '<meta property="og:url" content="' + escAttrHtml(urlCan) + '"/>'
  ];
  if (imagem) {
    linhas.push('<meta property="og:image" content="' + escAttrHtml(imagem) + '"/>');
    linhas.push('<meta property="og:image:secure_url" content="' + escAttrHtml(imagem) + '"/>');
    linhas.push('<meta property="og:image:type" content="image/' + (imagem.indexOf('.png') !== -1 ? 'png' : 'jpeg') + '"/>');
    linhas.push('<meta property="og:image:width" content="1200"/>');
    linhas.push('<meta property="og:image:height" content="630"/>');
    linhas.push('<meta property="og:image:alt" content="' + escAttrHtml(titulo) + '"/>');
    linhas.push('<meta name="twitter:card" content="summary_large_image"/>');
    linhas.push('<meta name="twitter:image" content="' + escAttrHtml(imagem) + '"/>');
  } else {
    linhas.push('<meta name="twitter:card" content="summary"/>');
  }
  linhas.push('<meta name="twitter:title" content="' + escAttrHtml(titulo) + '"/>');
  linhas.push('<meta name="twitter:description" content="' + escAttrHtml(desc) + '"/>');
  const bloco = linhas.join('\n');

  // Remove tags anteriores (republicacao do mesmo slug)
  let out = html
    .replace(/[ \t]*<meta\s+(?:property|name)\s*=\s*"(?:og:|twitter:|description)[^"]*"[^>]*>\s*\n?/gi, '')
    .replace(/[ \t]*<link\s+rel\s*=\s*"canonical"[^>]*>\s*\n?/gi, '');

  if (/<title[^>]*>[\s\S]*?<\/title>/i.test(out)) {
    out = out.replace(/<title[^>]*>[\s\S]*?<\/title>/i, function() { return bloco; });
  } else {
    out = out.replace(/<\/head>/i, function() { return bloco + '\n</head>'; });
  }

  return out;
}

// ══════════════════════════════════════════════════════════════════
//  POST /roteiros/publicar
//  Recebe: { slug, html (base64 ou string), viagemId? }
//  - Faz commit do HTML em davileles/roteiros/{slug}/index.html
//  - Se viagemId fornecido, atualiza viagem no concierge com slugRoteiro + urlRoteiro
// ══════════════════════════════════════════════════════════════════
// Indice privado { email, slug, titulo, url, criadoEm, atualizadoEm } — vive no
// repo de dados (ARQUIVOS_SENSIVEIS) porque associa e-mail de membro a roteiro.
const ROTEIROS_MEMBROS_PATH = 'roteiros-membros.json';

app.post('/roteiros/publicar', async (req, res) => {
  const { slug, html, htmlBase64, viagemId, email, titulo } = req.body || {};

  if (!slug) return res.status(400).json({ ok: false, erro: 'slug obrigatório' });
  // O slug vira caminho na API do GitHub (página e capa): só letras minúsculas, números e hífen.
  // O prefixo "roteiros/" é aceito porque há roteiro antigo publicado nessa subpasta.
  if (typeof slug !== 'string' || !/^(?:roteiros\/)?[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return res.status(400).json({ ok: false, erro: 'slug inválido' });

  const htmlContent = html || (htmlBase64 ? Buffer.from(htmlBase64, 'base64').toString('utf-8') : null);
  if (!htmlContent) return res.status(400).json({ ok: false, erro: 'html ou htmlBase64 obrigatório' });

  const ROTEIROS_REPO = 'davileles/roteiros';
  const caminho = `${slug}/index.html`;
  const ghHeaders = {
    'Authorization': `token ${GITHUB_TOKEN}`,
    'User-Agent': 'cdv-proxy',
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  };

  try {
    // 1. Buscar SHA existente (se o arquivo já existe)
    let shaBefore = null;
    try {
      const checkRes = await fetch(`https://api.github.com/repos/${ROTEIROS_REPO}/contents/${caminho}`, {
        headers: ghHeaders
      });
      if (checkRes.ok) {
        const checkData = await checkRes.json();
        shaBefore = checkData.sha || null;
      }
    } catch(e) { /* arquivo não existe ainda */ }

    // 1b. Injetar Open Graph (preview com imagem no WhatsApp/Telegram)
    let htmlFinal = htmlContent;
    try {
      const D = montarDadosOG(htmlContent);
      const capaUrl = D ? await publicarCapaRoteiro(slug, D.heroImage, ghHeaders, ROTEIROS_REPO) : null;
      htmlFinal = injetarOpenGraph(htmlContent, slug, capaUrl, D);
    } catch(e) {
      console.warn('[roteiros/publicar] Aviso: Open Graph não injetado:', e.message);
    }

    // 2. Commit do HTML no repositório roteiros
    const putBody = {
      message: `roteiro: ${slug}`,
      content: Buffer.from(htmlFinal).toString('base64')
    };
    if (shaBefore) putBody.sha = shaBefore;

    // O GitHub devolve 500/502/409 de vez em quando (instabilidade ou o commit
    // da capa logo antes no mesmo repo). Tenta de novo com SHA fresco.
    let putRes = null, putErrMsg = '';
    for (let tentativa = 1; tentativa <= 4; tentativa++) {
      if (tentativa > 1) {
        await new Promise(r => setTimeout(r, 1500 * tentativa));
        try {
          const ck = await fetch(`https://api.github.com/repos/${ROTEIROS_REPO}/contents/${caminho}`, { headers: ghHeaders });
          if (ck.ok) { const d = await ck.json(); if (d.sha) putBody.sha = d.sha; }
        } catch (e) { /* segue com o SHA que tem */ }
      }
      putRes = await fetch(`https://api.github.com/repos/${ROTEIROS_REPO}/contents/${caminho}`, {
        method: 'PUT',
        headers: ghHeaders,
        body: JSON.stringify(putBody)
      });
      if (putRes.ok) break;
      const corpo = await putRes.text().catch(() => '');
      let msg = ''; try { msg = (JSON.parse(corpo) || {}).message || ''; } catch (e) {}
      putErrMsg = msg || `GitHub PUT falhou (${putRes.status})`;
      console.warn('[roteiros/publicar] PUT tentativa', tentativa, 'status', putRes.status, corpo.slice(0, 200));
      if (![409, 422, 500, 502, 503, 504].includes(putRes.status)) break;
    }

    if (!putRes || !putRes.ok) {
      throw new Error(putErrMsg || 'GitHub PUT falhou');
    }

    const url = `${ROTEIROS_BASE_URL}/${slug}/`;

    // 3. Se viagemId fornecido, atualizar viagem no concierge com slugRoteiro + urlRoteiro
    if (viagemId) {
      try {
        const { content: viagens, sha: viagensSha } = await getConciergeFile('viagens.json');
        const idx = viagens.findIndex(v => v.id === viagemId);
        if (idx !== -1) {
          viagens[idx].slugRoteiro = slug;
          viagens[idx].urlRoteiro  = url;
          viagens[idx].roteiroPubEm = new Date().toISOString().split('T')[0];
          await putConciergeFile('viagens.json', viagens, viagensSha);
          // Leva os anexos das reservas da viagem para a pasta de documentos (segundo plano)
          setTimeout(() => {
            roteiroAnexos.sincronizar({ viagemId, forcar: true })
              .catch(e => console.warn('[roteiros/publicar] anexos:', e.message));
          }, 5000);
        }
      } catch(e) {
        console.warn('[roteiros/publicar] Aviso: não atualizou viagem no concierge:', e.message);
        // Não falha — o commit do HTML já foi feito
      }
    }

    // 4. Registrar/atualizar no indice de roteiros por membro (best-effort:
    //    falha aqui nunca quebra o publish — o HTML ja foi commitado)
    if (email) {
      try {
        const idx = await ghGetJson(ROTEIROS_MEMBROS_PATH, []);
        const lista = Array.isArray(idx.data) ? idx.data : [];
        const agora = new Date().toISOString();
        const emailNorm = String(email).toLowerCase().trim();
        const pos = lista.findIndex(r => r && r.slug === slug);
        if (pos !== -1) {
          if (titulo) lista[pos].titulo = titulo;
          if (!lista[pos].email) lista[pos].email = emailNorm;
          lista[pos].url = url;
          lista[pos].atualizadoEm = agora;
        } else {
          lista.push({ email: emailNorm, slug, titulo: titulo || slug, url, criadoEm: agora, atualizadoEm: agora });
        }
        await ghPutJson(ROTEIROS_MEMBROS_PATH, lista, idx.sha, `roteiros-membros: ${slug}`);
      } catch(e) {
        console.warn('[roteiros/publicar] Aviso: nao registrou indice de membro:', e.message);
      }
    }

    res.json({ ok: true, url, slug, viagemAtualizada: !!viagemId });

  } catch(e) {
    console.error('[roteiros/publicar]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /roteiros/publicar?slug=xxx — verifica se roteiro já existe e retorna URL
app.get('/roteiros/publicar', async (req, res) => {
  const slug = (req.query.slug || '').trim();
  if (!slug) return res.status(400).json({ ok: false, erro: 'slug obrigatório' });
  const ROTEIROS_REPO = 'davileles/roteiros';
  try {
    const checkRes = await fetch(`https://api.github.com/repos/${ROTEIROS_REPO}/contents/${slug}/index.html`, {
      headers: {
        'Authorization': `token ${GITHUB_TOKEN}`,
        'User-Agent': 'cdv-proxy',
        'Accept': 'application/vnd.github+json'
      }
    });
    if (checkRes.ok) {
      res.json({ ok: true, existe: true, url: `${ROTEIROS_BASE_URL}/${slug}/` });
    } else {
      res.json({ ok: true, existe: false });
    }
  } catch(e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// GET /roteiros/meus?email= — lista roteiros publicados pelo membro (indice privado)
app.get('/roteiros/meus', async (req, res) => {
  const email = String(req.query.email || '').toLowerCase().trim();
  if (!email) return res.status(400).json({ ok: false, erro: 'email obrigatório' });
  try {
    const { data } = await ghGetJson(ROTEIROS_MEMBROS_PATH, []);
    const lista = (Array.isArray(data) ? data : [])
      .filter(r => r && String(r.email || '').toLowerCase().trim() === email)
      .sort((a, b) => String(b.atualizadoEm || b.criadoEm || '').localeCompare(String(a.atualizadoEm || a.criadoEm || '')));
    res.json({
      ok: true,
      roteiros: lista.map(r => ({ slug: r.slug, titulo: r.titulo, url: r.url, criadoEm: r.criadoEm, atualizadoEm: r.atualizadoEm }))
    });
  } catch(e) {
    console.error('[roteiros/meus]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /roteiros/dados?slug= — devolve o ROTEIRO_DATA de um roteiro publicado
// (usa extrairRoteiroData sobre o HTML commitado em davileles/roteiros)
app.get('/roteiros/dados', async (req, res) => {
  const slug = String(req.query.slug || '').trim();
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return res.status(400).json({ ok: false, erro: 'slug inválido' });
  const ROTEIROS_REPO = 'davileles/roteiros';
  try {
    // Accept:raw cobre arquivos >1MB (Contents API normal devolve encoding:none)
    const r = await fetch(`https://api.github.com/repos/${ROTEIROS_REPO}/contents/${slug}/index.html`, {
      headers: {
        'Authorization': `token ${GITHUB_TOKEN}`,
        'User-Agent': 'cdv-proxy',
        'Accept': 'application/vnd.github.raw'
      }
    });
    if (r.status === 404) return res.json({ ok: false, erro: 'Roteiro não encontrado.' });
    if (!r.ok) throw new Error(`GitHub GET falhou (${r.status})`);
    const html = await r.text();
    const dados = extrairRoteiroData(html);
    if (!dados) return res.json({ ok: false, erro: 'Este roteiro não possui dados estruturados (formato antigo).' });
    res.json({ ok: true, dados });
  } catch(e) {
    console.error('[roteiros/dados]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// ══════════════════════════════════════════════════════════════
//  Pasta de documentos dos roteiros
//  POST   /roteiros/doc-upload  { slug, docId, nome, tipo, base64, mediaType }
//  DELETE /roteiros/doc-upload  { slug, docId }
//  GET    /roteiros/doc-upload?slug=xxx  → docs-meta.json
//  GET    /roteiros/doc?slug=xxx&arquivo=yyy  → o arquivo em si
//  POST   /roteiros/doc-meta    { slug, meta }  (só _deletedCards/_extraCards)
//
//  Desde 21/12/2026 os anexos (passaportes, bilhetes) e o docs-meta.json moram
//  no repo PRIVADO davileles/dados, em roteiros/<slug>/docs/ e
//  roteiros/<slug>/docs-meta.json. O repo davileles/roteiros é público e só tem
//  página e capa: NUNCA voltar a gravar anexo nele. As rotas seguem sem login:
//  quem tem o endereço da página abre os anexos.
//
//  Desde 24/11/2026 toda gravação de um mesmo roteiro passa por uma fila
//  (uma por vez) e o docs-meta.json é relido e regravado com nova tentativa
//  em conflito. Antes, apagar vários arquivos em sequência fazia as
//  gravações do docs-meta brigarem pelo SHA: o arquivo sumia, mas só uma
//  remoção chegava ao docs-meta e as outras "voltavam" ao recarregar.
// ══════════════════════════════════════════════════════════════
const ROTEIROS_DOCS_REPO  = CONCIERGE_DADOS_REPO; // privado
const ROTEIROS_DOCS_PASTA = 'roteiros/';
const ROTEIROS_DOC_URL    = 'https://cdv-proxy-production.up.railway.app/roteiros/doc';
const _filaDocsRoteiro = new Map(); // slug → Promise

function _ghRoteirosHeaders(extra) {
  return Object.assign({
    'Authorization': `token ${GITHUB_TOKEN}`,
    'User-Agent': 'cdv-proxy',
    'Accept': 'application/vnd.github+json',
    'Content-Type': 'application/json'
  }, extra || {});
}

function _slugDocsValido(slug) {
  return typeof slug === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9\-_\/]{0,120}$/.test(slug) && !slug.includes('..');
}

// Executa fn() na fila do slug (uma operação por vez por roteiro).
function _naFilaDocs(slug, fn) {
  const anterior = _filaDocsRoteiro.get(slug) || Promise.resolve();
  const atual = anterior.catch(() => {}).then(fn);
  const guarda = atual.catch(() => {});
  _filaDocsRoteiro.set(slug, guarda);
  guarda.then(() => { if (_filaDocsRoteiro.get(slug) === guarda) _filaDocsRoteiro.delete(slug); });
  return atual;
}

const _esperaMs = ms => new Promise(r => setTimeout(r, ms));

async function _lerDocsMeta(slug) {
  const r = await fetch(`https://api.github.com/repos/${ROTEIROS_DOCS_REPO}/contents/${ROTEIROS_DOCS_PASTA}${slug}/docs-meta.json?ref=main&_=${Date.now()}`,
    { headers: _ghRoteirosHeaders({ 'Cache-Control': 'no-cache' }) });
  if (r.status === 404) return { meta: {}, sha: null };
  if (!r.ok) { const e = new Error(`leitura do docs-meta (${r.status})`); e.status = r.status; throw e; }
  const d = await r.json();
  let meta = {};
  try { meta = JSON.parse(Buffer.from(String(d.content || '').replace(/\n/g, ''), 'base64').toString('utf-8')) || {}; } catch (e) { meta = {}; }
  return { meta, sha: d.sha };
}

// Relê o docs-meta, aplica alterar(meta) e grava; em conflito (409/422) tenta de novo.
async function _alterarDocsMeta(slug, alterar, mensagem) {
  let ultimoErro;
  for (let t = 0; t < 6; t++) {
    const { meta, sha } = await _lerDocsMeta(slug);
    const novo = alterar(meta) || meta;
    const r = await fetch(`https://api.github.com/repos/${ROTEIROS_DOCS_REPO}/contents/${ROTEIROS_DOCS_PASTA}${slug}/docs-meta.json`, {
      method: 'PUT', headers: _ghRoteirosHeaders(),
      body: JSON.stringify({ message: mensagem || `doc-meta: ${slug}`, content: Buffer.from(JSON.stringify(novo, null, 2)).toString('base64'), ...(sha ? { sha } : {}) })
    });
    if (r.ok) return novo;
    ultimoErro = new Error(`gravação do docs-meta (${r.status}) ${(await r.text()).slice(0, 160)}`);
    if (r.status !== 409 && r.status !== 422) throw ultimoErro;
    await _esperaMs(400 * (t + 1) + Math.floor(Math.random() * 300));
  }
  throw ultimoErro;
}

// PUT/DELETE de um arquivo com SHA fresco e nova tentativa em conflito.
async function _gravarArquivoRoteiro(caminho, { base64, apagar }, mensagem) {
  const url = `https://api.github.com/repos/${ROTEIROS_DOCS_REPO}/contents/${ROTEIROS_DOCS_PASTA}${caminho}`;
  let ultimoErro;
  for (let t = 0; t < 5; t++) {
    let sha;
    const chk = await fetch(`${url}?ref=main&_=${Date.now()}`, { headers: _ghRoteirosHeaders({ 'Cache-Control': 'no-cache' }) });
    if (chk.ok) { const d = await chk.json(); sha = d.sha; }
    if (apagar && !sha) return false; // já não existe
    const r = await fetch(url, {
      method: apagar ? 'DELETE' : 'PUT', headers: _ghRoteirosHeaders(),
      body: JSON.stringify(apagar ? { message: mensagem, sha } : { message: mensagem, content: base64, ...(sha ? { sha } : {}) })
    });
    if (r.ok) return true;
    if (apagar && r.status === 404) return false;
    ultimoErro = new Error(`${apagar ? 'remoção' : 'gravação'} de ${caminho} (${r.status}) ${(await r.text()).slice(0, 160)}`);
    if (r.status !== 409 && r.status !== 422) throw ultimoErro;
    await _esperaMs(400 * (t + 1) + Math.floor(Math.random() * 300));
  }
  throw ultimoErro;
}

app.post('/roteiros/doc-upload', async (req, res) => {
  try {
    const { slug, docId, nome, tipo, base64: fileB64, mediaType } = req.body || {};
    if (!slug || !docId || !fileB64) return res.status(400).json({ ok: false, erro: 'Parâmetros incompletos' });
    if (!_slugDocsValido(slug) || !/^[\w.\-]{1,160}$/.test(docId)) return res.status(400).json({ ok: false, erro: 'Parâmetros inválidos' });
    const filePath = `${slug}/docs/${docId}`;
    await _naFilaDocs(slug, async () => {
      await _gravarArquivoRoteiro(filePath, { base64: fileB64 }, `doc: ${slug}/${docId}`);
      await _alterarDocsMeta(slug, meta => {
        meta[docId] = { nome: nome || docId, tipo: tipo || '', mediaType: mediaType || 'application/octet-stream', uploadEm: new Date().toISOString() };
        return meta;
      }, `doc-meta: ${slug}`);
    });
    // `arquivo` tem de ser o último parâmetro: as páginas tiram a extensão do fim da URL.
    res.json({ ok: true, rawUrl: `${ROTEIROS_DOC_URL}?slug=${encodeURIComponent(slug)}&arquivo=${encodeURIComponent(docId)}`, docId });
  } catch (e) {
    console.error('[roteiros/doc-upload]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.delete('/roteiros/doc-upload', async (req, res) => {
  try {
    const { slug, docId } = req.body || {};
    if (!slug || !docId) return res.status(400).json({ ok: false, erro: 'Parâmetros incompletos' });
    if (!_slugDocsValido(slug) || !/^[\w.\-]{1,160}$/.test(docId)) return res.status(400).json({ ok: false, erro: 'Parâmetros inválidos' });
    await _naFilaDocs(slug, async () => {
      await _gravarArquivoRoteiro(`${slug}/docs/${docId}`, { apagar: true }, `doc-remove: ${slug}/${docId}`);
      // Mantém _importados: anexo de reserva removido aqui não é copiado de novo.
      await _alterarDocsMeta(slug, meta => { delete meta[docId]; return meta; }, `doc-meta: ${slug}`);
    });
    res.json({ ok: true });
  } catch (e) {
    console.error('[roteiros/doc-upload DELETE]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.get('/roteiros/doc-upload', async (req, res) => {
  try {
    const { slug } = req.query;
    if (!slug) return res.status(400).json({ ok: false, erro: 'slug obrigatório' });
    if (!_slugDocsValido(slug)) return res.status(400).json({ ok: false, erro: 'slug inválido' });
    const { meta } = await _lerDocsMeta(slug);
    res.json({ ok: true, docs: meta });
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// Serve um anexo do repo privado. O upload é aberto, então o Content-Type sai desta
// lista fechada: HTML vira texto e o que não está nela (SVG etc.) só baixa.
const ROTEIROS_DOC_TIPOS = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', heic: 'image/heic', gif: 'image/gif',
  html: 'text/plain; charset=utf-8', htm: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8',
};
app.get('/roteiros/doc', async (req, res) => {
  const { slug, arquivo } = req.query;
  if (!_slugDocsValido(slug) || typeof arquivo !== 'string' || !/^[\w.\-]{1,160}$/.test(arquivo) || arquivo === '.' || arquivo.includes('..')) {
    return res.status(400).json({ ok: false, erro: 'Parâmetros inválidos' });
  }
  try {
    // Accept:raw cobre arquivos >1MB (Contents API normal devolve encoding:none)
    const r = await fetch(`https://api.github.com/repos/${ROTEIROS_DOCS_REPO}/contents/${ROTEIROS_DOCS_PASTA}${slug}/docs/${arquivo}?ref=main`,
      { headers: _ghRoteirosHeaders({ 'Accept': 'application/vnd.github.raw' }) });
    if (r.status === 404) return res.status(404).json({ ok: false, erro: 'Arquivo não encontrado' });
    if (!r.ok) throw new Error(`GitHub GET falhou (${r.status})`);
    const bytes = Buffer.from(await r.arrayBuffer());
    const ext = arquivo.includes('.') ? arquivo.split('.').pop().toLowerCase() : '';
    const tipo = Object.prototype.hasOwnProperty.call(ROTEIROS_DOC_TIPOS, ext) ? ROTEIROS_DOC_TIPOS[ext] : null;
    res.setHeader('Content-Type', tipo || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${tipo ? 'inline' : 'attachment'}; filename="${arquivo}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.end(bytes);
  } catch (e) {
    console.error('[roteiros/doc]', e.message);
    res.status(502).json({ ok: false, erro: 'Falha ao ler o arquivo. Tente de novo em instantes.' });
  }
});

// A página manda o docs-meta inteiro que leu, mas só mexe em _deletedCards e
// _extraCards. O resto (arquivos e _importados) vem sempre do que está gravado,
// para uma cópia antiga da página não ressuscitar arquivo removido.
app.post('/roteiros/doc-meta', async (req, res) => {
  try {
    const { slug, meta } = req.body || {};
    if (!slug || !meta || typeof meta !== 'object') return res.status(400).json({ ok: false, erro: 'Parâmetros incompletos' });
    if (!_slugDocsValido(slug)) return res.status(400).json({ ok: false, erro: 'slug inválido' });
    await _naFilaDocs(slug, () => _alterarDocsMeta(slug, atual => {
      for (const k of ['_deletedCards', '_extraCards']) {
        if (Array.isArray(meta[k])) atual[k] = meta[k];
      }
      return atual;
    }, `doc-meta: ${slug}`));
    res.json({ ok: true });
  } catch (e) {
    console.error('[roteiros/doc-meta]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ── Resolver e salvar links diretos dos parceiros Tier1 ──────────────────────
// POST /parceiros/resolver-links
// Roda uma vez (ou manualmente quando necessário).
// Varre todos os parceiros do snapshot mais recente, acessa a página de cada
// um no Comparemania via fetch interno (Railway tem acesso), extrai o link
// /redirecionar/oferta de cada programa e salva em historico.json[data][parceiro].links
app.post('/parceiros/resolver-links', async (req, res) => {
  if (!GITHUB_TOKEN) return res.status(500).json({ ok: false, erro: 'GITHUB_TOKEN não configurado' });

  // Estratégia: busca as 4 páginas de listagem do Comparemania (uma por programa),
  // extrai o href de cada parceiro na tabela + segue para a página do parceiro
  // para pegar o link /redirecionar/oferta que vai direto ao programa de fidelidade.
  // Salva em historico.json[data][parceiro].links[prog].

  const PROGS = [
    { id: 'livelo', url: 'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-livelo' },
    { id: 'esfera', url: 'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-santander-esfera' },
    { id: 'smiles', url: 'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-smiles' },
    { id: 'azul',   url: 'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-tudo-azul' },
  ];

  const TIER1 = new Set([
    'booking', 'hoteis.com', 'decolar',
    'mercado livre', 'casas bahia', 'magazine luiza', 'shopee',
    'netshoes', 'centauro', 'carrefour mercado', 'extra',
    'pão de açúcar', 'drogasil', 'ultrafarma', 'lojas renner', 'c&a', 'riachuelo',
  ]);
  const processarTodos = req.body && req.body.todos === true;

  const FHEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Encoding': 'identity',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Upgrade-Insecure-Requests': '1',
  };

  async function fetchHtml(url, timeoutMs = 20000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { compress: false, headers: FHEADERS, signal: ctrl.signal });
      clearTimeout(t);
      console.log(`[ResolveLinks] ${url.substring(0,80)} → ${r.status}`);
      if (!r.ok) return '';
      return await r.text();
    } catch(e) { clearTimeout(t); console.log(`[ResolveLinks] erro: ${e.message}`); return ''; }
  }

  // Extrai parceiros e seus hrefs da tabela da página de listagem do programa
  function extrairParceiros(html) {
    const result = {};
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let row;
    while ((row = rowRe.exec(html)) !== null) {
      const cells = row[1].split(/<\/td>/i);
      if (cells.length < 2) continue;
      const aMatch = cells[0].match(/<a([^>]*)>([\s\S]*?)<\/a>/i);
      if (!aMatch) continue;
      const name = aMatch[2].replace(/<[^>]*>/g, '').trim().toLowerCase();
      if (!name) continue;
      const hrefMatch = aMatch[1].match(/href=["']([^"']+)["']/i);
      if (!hrefMatch) continue;
      const raw = hrefMatch[1];
      const partnerPageUrl = raw.startsWith('http') ? raw : 'https://www.comparemania.com.br' + raw;
      result[name] = partnerPageUrl;
    }
    return result;
  }

  // Extrai o link /redirecionar/oferta da página individual do parceiro
  function extrairRedirect(html) {
    const m = html.match(/href=["']((?:https?:\/\/www\.comparemania\.com\.br)?\/redirecionar\/oferta[^"']+)["']/i);
    if (!m) return '';
    return m[1].startsWith('http') ? m[1] : 'https://www.comparemania.com.br' + m[1];
  }

  try {
    const hist = await ghGetJson('historico.json', {});
    const datas = Object.keys(hist.data).sort();
    if (datas.length === 0) return res.status(400).json({ ok: false, erro: 'historico.json vazio' });

    const resolved = {};  // { parceiro: { prog: redirectUrl } }
    let total = 0, salvos = 0;
    const erros = [];

    for (const prog of PROGS) {
      // Passo 1: busca página de listagem do programa
      const listHtml = await fetchHtml(prog.url);
      if (!listHtml) { console.log(`[ResolveLinks] sem HTML para ${prog.id}`); continue; }

      const parceiros = extrairParceiros(listHtml);
      console.log(`[ResolveLinks] ${prog.id}: ${Object.keys(parceiros).length} parceiros na listagem`);

      // Passo 2: para cada parceiro (tier1 ou todos), busca a página individual
      for (const [nome, partnerPageUrl] of Object.entries(parceiros)) {
        if (!processarTodos && !TIER1.has(nome)) continue;
        total++;

        const partnerHtml = await fetchHtml(partnerPageUrl);
        const redirectUrl = extrairRedirect(partnerHtml);

        if (redirectUrl) {
          if (!resolved[nome]) resolved[nome] = {};
          resolved[nome][prog.id] = redirectUrl;
          salvos++;
          console.log(`[ResolveLinks] ✓ ${nome}/${prog.id}`);
        } else {
          erros.push(`${nome}/${prog.id}`);
          console.log(`[ResolveLinks] ✗ sem redirect: ${nome}/${prog.id}`);
        }

        // Também salva a URL da página do parceiro no historico (usada como fallback)
        const dataRecente = datas[datas.length - 1];
        for (const data of datas) {
          const snap = hist.data[data];
          if (snap[nome] && !snap[nome].partnerUrl) {
            snap[nome].partnerUrl = {};
          }
          if (snap[nome]) snap[nome].partnerUrl = snap[nome].partnerUrl || {};
          if (snap[nome]) snap[nome].partnerUrl[prog.id] = partnerPageUrl;
        }

        await new Promise(r => setTimeout(r, 300));
      }
    }

    // Salva links /redirecionar/oferta em historico.json em todas as datas
    for (const data of datas) {
      for (const [parceiro, links] of Object.entries(resolved)) {
        if (!hist.data[data][parceiro]) continue;
        if (!hist.data[data][parceiro].links) hist.data[data][parceiro].links = {};
        Object.assign(hist.data[data][parceiro].links, links);
      }
    }

    await ghPutJson('historico.json', hist.data, hist.sha, `chore: salva links diretos de ${salvos} parceiros (resolve via listagem)`);

    res.json({ ok: true, total, salvos, erros: erros.length, falhas: erros });
  } catch(e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// ── Diagnóstico: testar fetch de URL do Comparemania ─────────────────────────
app.get('/parceiros/testar-fetch', async (req, res) => {
  const url = req.query.url || 'https://www.comparemania.com.br/cashback-mercado-livre';
  const buscar = (req.query.buscar || '').toLowerCase(); // ex: ?buscar=centauro
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Encoding': 'identity',
    'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Upgrade-Insecure-Requests': '1',
  };
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url, { compress: false, headers, signal: ctrl.signal });
    const body = await r.text();
    const temTabela = /<table/i.test(body);
    const temTr = /<tr/i.test(body);
    // Extrair todas as linhas da tabela com nome + href
    const trs = body.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const linhas = trs.map(t => {
      const txt = t.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
      const hm = t.match(/href=["']([^"']+)["']/i);
      return { txt: txt.substring(0,120), href: hm ? hm[1] : '' };
    }).filter(l => l.txt.length > 3);
    // Se ?buscar=termo, filtra linhas que contenham o termo + 200 chars de contexto HTML
    let resultado, contextoHtml = '';
    if (buscar) {
      resultado = linhas.filter(l => l.txt.toLowerCase().includes(buscar));
      const pos = body.toLowerCase().indexOf(buscar);
      if (pos !== -1) contextoHtml = body.substring(Math.max(0, pos-300), pos+500);
      // Também buscar ocorrências de redirecionar na página
      const redirPos = body.indexOf('redirecionar');
      const temRedirJS = body.includes('redirecionar');
      contextoHtml += ' ||| temRedirecionar=' + temRedirJS + (redirPos > -1 ? ' pos=' + redirPos + ' ctx=' + body.substring(Math.max(0,redirPos-100), redirPos+200) : '');
    } else {
      resultado = linhas.slice(0,10);
    }
    res.json({
      url, status: r.status, ok: r.ok,
      bodyLen: body.length, temTabela, temTr,
      totalLinhas: linhas.length,
      resultado,
      contextoHtml,
    });
  } catch(e) {
    res.json({ url, erro: e.message });
  }
});


// ══════════════════════════════════════════════════════════════════════════════
// SALAS VIP — busca por aeroporto (LoungeKey + DragonPass + Priority Pass)
// ══════════════════════════════════════════════════════════════════════════════

const LOUNGES_DB_PATH = 'lounges-db.json';

// ─── LoungeReview parser ──────────────────────────────────────────────────────

function lrExtrairSlugs(html, iata) {
  // Extrai slugs de salas da página de busca do Google: site:loungereview.com/lounges/ IATA
  const slugs = new Set();
  const re = /loungereview\.com\/lounges\/([\w-]+(?:-' + iata.toLowerCase() + r'[\w-]*|[\w-]*-' + iata.toLowerCase() + r'[\w-]*))\//gi;
  // Padrão direto: qualquer link /lounges/algo-GRU-algo/
  const reLinks = /loungereview\.com\/lounges\/([\w-]+)\//gi;
  let m;
  while ((m = reLinks.exec(html)) !== null) {
    const slug = m[1].toLowerCase();
    // filtra slugs que contenham o IATA
    if (slug.includes(iata.toLowerCase())) {
      slugs.add(slug);
    }
  }
  return [...slugs];
}

function lrExtrairDetalhes(html, slug) {
  const strip = s => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/[\u200b-\u200f\u2028\u2029\uFEFF]/g, '').trim();

  // Nome
  let nome = slug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1) nome = strip(h1[1]);
  else {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) nome = strip(titleMatch[1]).replace(/\s*[-|].*$/, '').replace(/- LoungeReview\.com.*/i, '').trim();
  }

  // Horários
  let horario = '';
  if (/open 24 hours|24\s*hours/i.test(html)) {
    horario = '24h';
  } else {
    const hMatch = html.match(/(\d{1,2}:\d{2}\s*(?:am|pm)\s*[-–to]+\s*\d{1,2}:\d{2}\s*(?:am|pm))/i)
                || html.match(/(\d{2}:\d{2}\s*[-–]\s*\d{2}:\d{2})/);
    if (hMatch) horario = hMatch[1].replace(/\s+/g, ' ').trim();
  }

  // Localização
  let localizacao = '';
  const locP1 = html.match(/\([A-Z]{3}\)\s*[–-]\s*(Terminal[\s\S]{10,300}?)(?:<|\n{2})/i);
  const locP2 = html.match(/(Terminal\s+\d[^<.]{10,250}(?:security|gate)[^<.]{0,100}\.)/i);
  const locP3 = html.match(/((?:after|before|airside|landside)[^<.]{10,250}(?:terminal|gate|level|security)[^<.]{0,150}\.)/i);
  if (locP1) localizacao = strip(locP1[1]).substring(0, 300);
  else if (locP2) localizacao = strip(locP2[1]).substring(0, 300);
  else if (locP3) localizacao = strip(locP3[1]).substring(0, 300);

  // Amenidades
  const amenidades = { comida: [], bebida: [], outros: [] };
  const extractList = (sectionHtml) => {
    if (!sectionHtml) return [];
    const liItems = sectionHtml.match(/<li[^>]*>([\s\S]*?)<\/li>/gi);
    if (liItems) return liItems.map(li => strip(li)).filter(s => s.length > 1 && s.length < 80);
    return sectionHtml.split(/[,;]/).map(s => strip(s)).filter(s => s.length > 2 && s.length < 60);
  };
  const foodSect  = html.match(/(?:Food|Comida)[:\s]*(<ul[\s\S]*?<\/ul>|[\s\S]{10,300}?)(?:Drink|Beverage|Other amenities|Overview|Access)/i);
  const drinkSect = html.match(/(?:Drinks?|Beverages?)[:\s]*(<ul[\s\S]*?<\/ul>|[\s\S]{10,300}?)(?:Other amenities|Overview|Access|$)/i);
  const otherSect = html.match(/(?:Other amenities?)[:\s]*(<ul[\s\S]*?<\/ul>|[\s\S]{10,300}?)(?:Overview|Access rules|Comments|Reviews|$)/i);
  amenidades.comida = extractList(foodSect?.[1]).slice(0, 12);
  amenidades.bebida = extractList(drinkSect?.[1]).slice(0, 10);
  amenidades.outros = extractList(otherSect?.[1]).slice(0, 12);
  if (!amenidades.outros.length) {
    ['Wi-Fi','Shower','Television','Flight monitors','Power outlets','Newspapers','Conference room',
     'Luggage storage','Air conditioning','Kids area','Business center','Printing','Workstations']
      .forEach(kw => { if (new RegExp(kw, 'i').test(html)) amenidades.outros.push(kw); });
  }

  // Overview
  let overview = '';
  const ovMatch = html.match(/<p[^>]*>([\s\S]{80,600}?)<\/p>/i);
  if (ovMatch) {
    const candidate = strip(ovMatch[1]).substring(0, 400);
    if (!/access wizard|install the|log in|create an|buy access/i.test(candidate)) overview = candidate;
  }

  // Programas
  const programas = [];
  if (/lounge\s*key|loungekey/i.test(html)) programas.push('LoungeKey');
  if (/priority\s*pass/i.test(html)) programas.push('Priority Pass');
  if (/dragon\s*pass|dragonpass/i.test(html)) programas.push('DragonPass');
  if (/diners\s*club/i.test(html)) programas.push('Diners Club');

  // Terminal
  let terminal = '';
  const tMatch = html.match(/Terminal\s+([\w\d]+(?:\s*[\(\)\/]\s*[\w\d]+)?)/i);
  if (tMatch) terminal = 'Terminal ' + tMatch[1].trim();

  return { nome, slug, terminal, horario, localizacao, overview, amenidades, programas,
    urlLoungereview: `https://loungereview.com/lounges/${slug}/`,
    urlFotos: `https://loungereview.com/lounges/${slug}/#photos` };
}

async function lrBuscarSalasPorIATA(iata, slugsConhecidos = []) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  const fetchSafe = async (url) => {
    try {
      const r = await fetch(url, { headers, timeout: 15000 });
      if (!r.ok) return '';
      return r.text();
    } catch { return ''; }
  };

  // Usa slugs pré-populados no lounges-db.json
  const slugs = slugsConhecidos.length ? slugsConhecidos : [];

  if (slugs.length === 0) return [];

  // Para cada slug, busca detalhes da página individual em paralelo
  const salas = await Promise.all(slugs.slice(0, 15).map(async slug => {
    const html = await fetchSafe(`https://loungereview.com/lounges/${slug}/`);
    if (!html || html.length < 500) return null;
    // Ignora salas encerradas permanentemente
    if (/CLOSED PERMANENTLY/i.test(html)) return null;
    return lrExtrairDetalhes(html, slug);
  }));

  return salas.filter(Boolean);
}

function extrairLoungesLoungeKey(html, iata) {
  const salas = [];
  const reLoungeLink = /lounge-finder\/lounge\?loungecode=([A-Z0-9]+)/g;
  const blocos = html.match(/<[^>]*(?:lounge-card|lounge-item|result-item)[^>]*>[\s\S]*?<\/[^>]+>/gi) || [];
  blocos.forEach(bloco => {
    const nomeMatch = bloco.match(/class="[^"]*(?:title|name|heading)[^"]*"[^>]*>([\s\S]*?)<\//) ||
                      bloco.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    const terminalMatch = bloco.match(/(?:Terminal|T\d)[^<"]{0,40}/i);
    const horarioMatch = bloco.match(/\d{2}:\d{2}\s*[-–]\s*\d{2}:\d{2}/);
    const codeMatch = bloco.match(/loungecode=([A-Z0-9]+)/i);
    if (nomeMatch) {
      const nome = nomeMatch[1].replace(/<[^>]+>/g, '').trim();
      if (nome.length > 3) {
        salas.push({
          nome,
          terminal: terminalMatch ? terminalMatch[0].trim() : '',
          horario: horarioMatch ? horarioMatch[0] : '',
          url: codeMatch
            ? `https://airport.mastercard.com/pt/lounge-finder/lounge?loungecode=${codeMatch[1]}`
            : `https://airport.mastercard.com/pt/lounge-finder/airport?airportcode=${iata}`
        });
      }
    }
  });
  if (salas.length === 0) {
    let m;
    while ((m = reLoungeLink.exec(html)) !== null) {
      const code = m[1];
      if (!salas.find(s => s.url && s.url.includes(code))) {
        salas.push({ nome: `Sala VIP ${code}`, terminal: '', horario: '',
          url: `https://airport.mastercard.com/pt/lounge-finder/lounge?loungecode=${code}` });
      }
    }
  }
  return salas;
}

function extrairLoungesDragonPass(html, iata) {
  const salas = [];
  const blocos = html.match(/<[^>]*(?:lounge[-_]?card|facility[-_]?card|lounge[-_]?item)[^>]*>[\s\S]*?<\/(?:div|article|section)>/gi) || [];
  blocos.forEach(bloco => {
    const nomeMatch = bloco.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/i) ||
                      bloco.match(/class="[^"]*(?:title|name|heading)[^"]*"[^>]*>([\s\S]*?)<\//i);
    const horarioMatch = bloco.match(/\d{2}:\d{2}\s*[-–]\s*\d{2}:\d{2}/);
    const linkMatch = bloco.match(/href="([^"]*explore\/lounge[^"]*)"/i);
    if (nomeMatch) {
      const nome = nomeMatch[1].replace(/<[^>]+>/g, '').trim();
      if (nome.length > 3) {
        salas.push({
          nome, terminal: '', horario: horarioMatch ? horarioMatch[0] : '',
          url: linkMatch ? `https://www.dragonpass.com${linkMatch[1]}`
            : `https://www.dragonpass.com/explore/airport/${iata}`
        });
      }
    }
  });
  return salas;
}

function extrairLoungesPriorityPass(html, iata) {
  const salas = [];
  const blocos = html.match(/<[^>]*(?:lounge[-_]?card|experience[-_]?card|result[-_]?card)[^>]*>[\s\S]*?<\/(?:div|article|li)>/gi) || [];
  blocos.forEach(bloco => {
    const nomeMatch = bloco.match(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/i) ||
                      bloco.match(/class="[^"]*(?:title|name|heading)[^"]*"[^>]*>([\s\S]*?)<\//i);
    const terminalMatch = bloco.match(/Terminal\s*[0-9A-Z\-]+/i);
    const horarioMatch = bloco.match(/\d{2}:\d{2}\s*[-–]\s*\d{2}:\d{2}/);
    if (nomeMatch) {
      const nome = nomeMatch[1].replace(/<[^>]+>/g, '').trim();
      if (nome.length > 3) {
        salas.push({
          nome, terminal: terminalMatch ? terminalMatch[0] : '',
          horario: horarioMatch ? horarioMatch[0] : '',
          url: `https://www.prioritypass.com/pt-BR/airport-lounges?location=${iata}`
        });
      }
    }
  });
  return salas;
}

async function buscarLoungesAoVivo(iata) {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
    'Cache-Control': 'no-cache'
  };
  const fetchSafe = async (url) => {
    try {
      const r = await fetch(url, { compress: false, headers, timeout: 15000 });
      if (!r.ok) return '';
      return r.text();
    } catch { return ''; }
  };
  const [htmlLK, htmlDP, htmlPP] = await Promise.all([
    fetchSafe(`https://airport.mastercard.com/pt/lounge-finder/airport?airportcode=${iata}`),
    fetchSafe(`https://www.dragonpass.com/explore/airport/${iata}`),
    fetchSafe(`https://www.prioritypass.com/pt-BR/airport-lounges?location=${iata}`)
  ]);
  return {
    loungekey:    extrairLoungesLoungeKey(htmlLK, iata),
    dragonpass:   extrairLoungesDragonPass(htmlDP, iata),
    prioritypass: extrairLoungesPriorityPass(htmlPP, iata)
  };
}

// GET /lounges/buscar?iata=GRU
// Retorna salas do lounges-db.json (dados pré-catalogados do LoungeReview)
app.get('/lounges/buscar', async (req, res) => {
  const iata = (req.query.iata || '').toUpperCase().trim();
  if (!iata || !/^[A-Z]{3}$/.test(iata)) {
    return res.status(400).json({ ok: false, erro: 'Parâmetro ?iata= deve ter 3 letras (ex: GRU)' });
  }
  try {
    // 1. Cache em memória (mais rápido, sem I/O)
    if (global._loungesCache?.[iata]?.salas?.length) {
      const mem = global._loungesCache[iata];
      return res.json({ ok: true, fonte: 'cache', buscadoEm: mem.buscadoEm,
        aeroporto: mem.aeroporto, salas: mem.salas });
    }

    // 2. Lê do lounges-db.json no GitHub
    const db = await ghGetJson(LOUNGES_DB_PATH, { aeroportos: {} });
    const entrada = db.data.aeroportos?.[iata];

    if (entrada?.salas?.length) {
      // Salva em memória para próximas consultas
      if (!global._loungesCache) global._loungesCache = {};
      global._loungesCache[iata] = {
        salas: entrada.salas,
        buscadoEm: entrada.buscadoEm || null,
        aeroporto: { iata, nome: entrada.nome, cidade: entrada.cidade, pais: entrada.pais }
      };
      return res.json({
        ok: true, fonte: 'cache',
        buscadoEm: entrada.buscadoEm || null,
        aeroporto: { iata, nome: entrada.nome, cidade: entrada.cidade, pais: entrada.pais },
        salas: entrada.salas
      });
    }

    // 3. Aeroporto ainda não catalogado
    return res.json({
      ok: true, fonte: 'sem-dados',
      aeroporto: {
        iata,
        nome: entrada?.nome || `Aeroporto ${iata}`,
        cidade: entrada?.cidade || '',
        pais: entrada?.pais || ''
      },
      salas: []
    });

  } catch (err) {
    console.error('[lounges]', err);
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// GET /lounges/sala?slug=w-lounge-guarulhos-gru-terminal-3
// Busca detalhes de uma sala específica (sempre ao vivo)
app.get('/lounges/sala', async (req, res) => {
  const slug = (req.query.slug || '').replace(/[^a-z0-9-]/gi, '').toLowerCase();
  if (!slug) return res.status(400).json({ ok: false, erro: 'Parâmetro ?slug= obrigatório' });
  try {
    const r = await fetch(`https://loungereview.com/lounges/${slug}/`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      timeout: 15000
    });
    if (!r.ok) return res.status(404).json({ ok: false, erro: 'Sala não encontrada' });
    const html = await r.text();
    const sala = lrExtrairDetalhes(html, slug);
    res.json({ ok: true, sala });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

// GET /lounges/aeroportos
app.get('/lounges/aeroportos', async (req, res) => {
  try {
    const db = await ghGetJson(LOUNGES_DB_PATH, { aeroportos: {} });
    const lista = Object.values(db.data.aeroportos || {}).map(a => ({
      iata: a.iata, nome: a.nome, cidade: a.cidade, pais: a.pais
    })).sort((a, b) => a.iata.localeCompare(b.iata));
    res.json({ ok: true, total: lista.length, aeroportos: lista });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});


// ── CONCIERGE: Arquivos de reserva (bilhetes, vouchers) ─────────────────────
// Salva em concierge/arquivos/RES-xxx.json no repo privado de dados
// Suporta múltiplos arquivos: arquivos/RES-xxx_0.ext, arquivos/RES-xxx_1.ext ...

// POST /concierge/arquivo
// Body: { reservaId, base64, mediaType, nome }
// Salva o arquivo como arquivos/{reservaId}_{idx}.json contendo { base64, mediaType, nome }
app.post('/concierge/arquivo', async (req, res) => {
  try {
    const { reservaId, base64, mediaType, nome } = req.body || {};
    if (!reservaId || !base64 || !mediaType) {
      return res.status(400).json({ ok: false, erro: 'reservaId, base64 e mediaType são obrigatórios' });
    }
    // Sanitizar reservaId para uso como nome de arquivo
    const safeId = String(reservaId).replace(/[^a-zA-Z0-9\-_]/g, '');
    if (!safeId) return res.status(400).json({ ok: false, erro: 'reservaId inválido' });

    // Descobrir próximo índice disponível (suporte a múltiplos arquivos)
    let idx = 0;
    const apiBase = `https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}arquivos/`;
    const headers = {
      'Authorization': `token ${GITHUB_TOKEN}`,
      'User-Agent': 'cdv-proxy',
      'Accept': 'application/vnd.github+json'
    };
    try {
      const listRes = await fetch(apiBase, { headers });
      if (listRes.ok) {
        const listData = await listRes.json();
        if (Array.isArray(listData)) {
          const prefix = safeId + '_';
          const existing = listData.filter(f => f.name.startsWith(prefix));
          idx = existing.length;
        }
      }
    } catch(e) { /* pasta pode não existir ainda, idx = 0 */ }

    const filename = `arquivos/${safeId}_${idx}.json`;
    const payload = JSON.stringify({ base64, mediaType, nome: nome || '' });
    const encoded = Buffer.from(payload).toString('base64');

    // Verificar se já existe (para pegar SHA e sobrescrever se necessário)
    let sha = null;
    try {
      const checkRes = await fetch(`https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}${filename}`, { headers });
      if (checkRes.ok) { const cd = await checkRes.json(); sha = cd.sha || null; }
    } catch(e) {}

    const putBody = {
      message: `arquivo: ${safeId}_${idx}`,
      content: encoded
    };
    if (sha) putBody.sha = sha;

    const putRes = await fetch(`https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}${filename}`, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(putBody)
    });
    if (!putRes.ok) {
      const putErr = await putRes.json().catch(() => ({}));
      throw new Error(putErr.message || `GitHub PUT falhou (${putRes.status})`);
    }
    res.json({ ok: true, filename, idx });
  } catch(e) {
    console.error('[concierge/arquivo POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /concierge/arquivo/:reservaId
// Retorna lista de arquivos da reserva: [{ idx, nome, mediaType, base64 }, ...]
app.get('/concierge/arquivo/:reservaId', async (req, res) => {
  try {
    const safeId = String(req.params.reservaId || '').replace(/[^a-zA-Z0-9\-_]/g, '');
    if (!safeId) return res.status(400).json({ ok: false, erro: 'reservaId inválido' });

    const headers = {
      'Authorization': `token ${GITHUB_TOKEN}`,
      'User-Agent': 'cdv-proxy',
      'Accept': 'application/vnd.github+json'
    };

    // Listar pasta arquivos/
    const listRes = await fetch(`https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}arquivos/`, { headers });
    if (!listRes.ok) return res.json({ ok: true, arquivos: [] });

    const listData = await listRes.json();
    if (!Array.isArray(listData)) return res.json({ ok: true, arquivos: [] });

    const prefix = safeId + '_';
    const arquivosRepo = listData
      .filter(f => f.name.startsWith(prefix) && f.name.endsWith('.json'))
      .sort((a, b) => a.name.localeCompare(b.name));

    if (!arquivosRepo.length) return res.json({ ok: true, arquivos: [] });

    // Buscar conteúdo de cada arquivo em paralelo
    const resultados = await Promise.all(arquivosRepo.map(async (f) => {
      try {
        // Contents API com Accept:raw — evita encoding:'none' em arquivos grandes
        // e continua funcionando se o repositório for privado
        const rawRes = await fetch(
          `https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${f.path}`,
          { headers: { 'Authorization': `token ${GITHUB_TOKEN}`, 'User-Agent': 'cdv-proxy', 'Accept': 'application/vnd.github.raw' } }
        );
        if (!rawRes.ok) return null;
        const text = await rawRes.text();
        const parsed = JSON.parse(text);
        const idxMatch = f.name.match(/_(\d+)\.json$/);
        return { idx: idxMatch ? parseInt(idxMatch[1]) : 0, nome: parsed.nome || f.name, mediaType: parsed.mediaType, base64: parsed.base64 };
      } catch(e) { return null; }
    }));

    res.json({ ok: true, arquivos: resultados.filter(Boolean) });
  } catch(e) {
    console.error('[concierge/arquivo GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// DELETE /concierge/arquivo/:reservaId/:idx
// Remove um arquivo específico da reserva
app.delete('/concierge/arquivo/:reservaId/:idx', async (req, res) => {
  try {
    const safeId = String(req.params.reservaId || '').replace(/[^a-zA-Z0-9\-_]/g, '');
    const idx    = parseInt(req.params.idx);
    if (!safeId || isNaN(idx)) return res.status(400).json({ ok: false, erro: 'reservaId ou idx inválido' });

    const filename = `arquivos/${safeId}_${idx}.json`;
    const headers = {
      'Authorization': `token ${GITHUB_TOKEN}`,
      'User-Agent': 'cdv-proxy',
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };

    // Pegar SHA para poder deletar
    const checkRes = await fetch(`https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}${filename}`, { headers });
    if (!checkRes.ok) return res.status(404).json({ ok: false, erro: 'Arquivo não encontrado' });
    const checkData = await checkRes.json();

    const delRes = await fetch(`https://api.github.com/repos/${CONCIERGE_DADOS_REPO}/contents/${CONCIERGE_PASTA}${filename}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ message: `remove: ${filename}`, sha: checkData.sha })
    });
    if (!delRes.ok) {
      const delErr = await delRes.json().catch(() => ({}));
      throw new Error(delErr.message || `GitHub DELETE falhou (${delRes.status})`);
    }
    res.json({ ok: true });
  } catch(e) {
    console.error('[concierge/arquivo DELETE]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ── CONCIERGE: IA traduz respostas do DS-160 (extensao Chrome do concierge) ──
// A extensao (concierge/extensao) preenche o DS-160 com as respostas do
// formulario ds160.html; os textos livres (funcoes, curso, motivos...) chegam
// em portugues e o site do consulado so aceita ingles, sem acento.
// Body: { textos: [string] } -> { ok, traducoes: [string] } (mesma ordem).
// Rota /concierge/* = exige sessao do concierge (X-CDV-Auth).
app.post('/concierge/ia/traduzir-ds160', async (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY não configurada no servidor.' });
  const textos = Array.isArray((req.body || {}).textos) ? req.body.textos.slice(0, 40).map(t => String(t || '').slice(0, 2000)) : [];
  if (!textos.length) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: textos' });
  if (textos.join('').length > 20000) return res.status(413).json({ ok: false, erro: 'Textos grandes demais' });

  const prompt = 'Traduza para o inglês cada texto abaixo, que são respostas de um solicitante brasileiro para o formulário DS-160 (visto americano).\n' +
    'Regras: tradução fiel e objetiva, sem acrescentar nem omitir informação; LETRAS MAIÚSCULAS; sem acentos nem caracteres especiais (só A-Z, 0-9, espaço e . , - / ( ) \'); ' +
    'nomes próprios de empresas, escolas, cidades e pessoas ficam como estão (só sem acento); siglas brasileiras podem ganhar a forma por extenso em inglês entre parênteses quando ajudarem (ex.: CLT); ' +
    'cursos e cargos usam o termo usual em inglês (ex.: "Administração" -> "BUSINESS ADMINISTRATION", "Analista financeiro" -> "FINANCIAL ANALYST").\n' +
    'Retorne SOMENTE um JSON válido, sem markdown: um array de strings com a mesma quantidade e a mesma ordem dos textos.\n\n' +
    'TEXTOS:\n' + JSON.stringify(textos);
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ ok: false, erro: (data.error && data.error.message) || `Anthropic ${r.status}` });
    const bloco = (data.content || []).find(b => b.type === 'text');
    if (!bloco) return res.status(502).json({ ok: false, erro: 'Sem resposta da IA' });
    let traducoes;
    try { traducoes = JSON.parse(bloco.text.replace(/```json|```/g, '').trim()); } catch (e) { return res.status(502).json({ ok: false, erro: 'A IA não devolveu um JSON válido' }); }
    if (!Array.isArray(traducoes) || traducoes.length !== textos.length) return res.status(502).json({ ok: false, erro: 'A IA devolveu uma quantidade diferente de textos' });
    traducoes = traducoes.map(t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 .,\-\/()'\n]/g, '').replace(/[ \t]+/g, ' ').trim());
    res.json({ ok: true, traducoes });
  } catch (e) {
    console.error('[concierge/ia/traduzir-ds160]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ── CONCIERGE: IA gera os dias do roteiro ("Gerar Roteiro" do painel) ────────
// Antes o painel chamava api.anthropic.com direto do navegador, sem chave — nao
// funcionava. Agora passa por aqui (rota /concierge/*, exige sessao do painel).
// Body: { contexto } — texto montado pelo painel com viagem, datas e reservas.
app.post('/concierge/ia/roteiro-dias', async (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY não configurada no servidor.' });
  const contexto = String((req.body || {}).contexto || '').trim();
  if (!contexto) return res.status(400).json({ ok: false, erro: 'Campo obrigatório: contexto' });
  if (contexto.length > 60000) return res.status(413).json({ ok: false, erro: 'Contexto grande demais' });

  const prompt = 'Você é um assistente de roteiros de viagem premium. Com base nos dados abaixo, crie um roteiro dia a dia para o cliente.\n\n' + contexto +
    '\n\nRetorne SOMENTE um JSON válido sem markdown, no formato:\n[{"num":1,"titulo":"Título curto","data":"YYYY-MM-DD","atividades":[{"horario":"09:00","nome":"Nome completo do local","descricao":"Descrição detalhada","dica":"Dica prática ou null","lat":-23.5505,"lng":-46.6333}],"deslocamentos":[],"custos":[]}]\n' +
    'IMPORTANTE: inclua lat e lng reais e precisos para CADA atividade — são usados para gerar links do Google Maps entre os pontos. Se não souber as exatas, use aproximadas da região. Se não há datas, distribua logicamente pelos dias. Inclua refeições e deslocamentos relevantes.';
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 8000, messages: [{ role: 'user', content: prompt }] }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ ok: false, erro: (data.error && data.error.message) || `Anthropic ${r.status}` });
    const bloco = (data.content || []).find(b => b.type === 'text');
    if (!bloco) return res.status(502).json({ ok: false, erro: 'Sem resposta da IA' });
    const limpo = bloco.text.replace(/```json|```/g, '').trim();
    let dias;
    try { dias = JSON.parse(limpo); } catch (e) { return res.status(502).json({ ok: false, erro: 'A IA não devolveu um JSON válido' }); }
    if (!Array.isArray(dias)) return res.status(502).json({ ok: false, erro: 'A IA não devolveu uma lista de dias' });
    res.json({ ok: true, dias });
  } catch (e) {
    console.error('[concierge/ia/roteiro-dias]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ── IA: Gerar reclamação formal (CDC / ANAC 400 / Convenção de Montreal) ──────
app.post('/ia/reclamacao', (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY não configurada no servidor.' });
  }

  const { empresa, servico, data, problema, contato, impacto, solucao, plataforma } = req.body;
  if (!empresa || !problema || !solucao) {
    return res.status(400).json({ ok: false, erro: 'Campos obrigatórios: empresa, problema, solucao.' });
  }

  const plataformaLabel = plataforma === 'reclame_aqui' ? 'Reclame Aqui' : 'Consumidor.gov.br';
  const camposLabel = plataforma === 'reclame_aqui'
    ? '(Título, Categoria, Descrição do Problema, O que você espera da empresa)'
    : '(Problema, Impacto, Solução Esperada)';

  const prompt = `Você é um especialista em defesa do consumidor brasileiro. Redija uma reclamação formal para publicação na plataforma ${plataformaLabel}.

DADOS DO CASO:
- Empresa: ${empresa}
- Serviço: ${servico || 'não especificado'}
- Data do ocorrido: ${data || 'não informada'}
- Problema: ${problema}
- Tentativas de contato: ${contato || 'não realizadas'}
- Impacto sofrido: ${impacto || 'não especificado'}
- Solução esperada: ${solucao}

INSTRUÇÕES:
1. Redija o TEXTO DA RECLAMAÇÃO com linguagem formal, objetiva e fundamentada juridicamente. Estrutura: introdução do caso → descrição detalhada → tentativas de solução → fundamento legal (CDC, Resolução ANAC 400 se for voo, Convenção de Montreal se aplicável) → pedido claro de solução → encerramento respeitoso. Máximo 3.000 caracteres.
2. Sugira um TÍTULO para a reclamação (máximo 100 caracteres, direto e descritivo).
3. Preencha os CAMPOS DA PLATAFORMA específicos para ${plataformaLabel} ${camposLabel}.

Responda APENAS em JSON válido, sem markdown, sem texto fora do JSON:
{"texto":"texto completo da reclamação","titulo":"sugestão de título","campos":"campos formatados como CAMPO: valor\nCAMPO: valor"}`;

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 2000,
    messages: [{ role: 'user', content: prompt }]
  });

  const https = require('https');
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    }
  };

  const chunks = [];
  const apiReq = https.request(options, (apiRes) => {
    apiRes.on('data', (chunk) => { chunks.push(chunk); });
    apiRes.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      console.log('[ia/reclamacao] status:', apiRes.statusCode, 'raw len:', raw.length, 'preview:', raw.slice(0,120));
      try {
        const parsed = JSON.parse(raw);
        if (parsed.error) { console.error('[ia/reclamacao] API error:', parsed.error); return res.json({ ok: false, erro: parsed.error.message }); }
        const texto = (parsed.content && parsed.content[0] && parsed.content[0].text) || '';
        const clean = texto.replace(/```json|```/g, '').trim();
        try {
          const result = JSON.parse(clean);
          return res.json({ ok: true, ...result });
        } catch(e) {
          console.error('[ia/reclamacao] JSON parse error:', e.message, 'clean:', clean.slice(0,300));
          return res.json({ ok: false, erro: 'Resposta inesperada da IA.', raw: clean });
        }
      } catch(e) {
        console.error('[ia/reclamacao] outer parse error:', e.message, 'raw:', raw.slice(0,300));
        return res.json({ ok: false, erro: 'Erro ao processar resposta da IA.' });
      }
    });
  });
  apiReq.on('error', (e) => { console.error('[ia/reclamacao] req error:', e.message); res.json({ ok: false, erro: e.message }); });
  apiReq.setTimeout(55000, () => { apiReq.destroy(); res.json({ ok: false, erro: 'Timeout ao chamar API Anthropic.' }); });
  apiReq.write(bodyPayload);
  apiReq.end();
});

// ── Regras do Assistente de Roteiros: roteiros/regras-roteiro.md (fonte única) ──
// O mesmo arquivo é usado pelo projeto do Claude. Lido pela API do GitHub com o token
// do servidor (roteiroAnexos.lerArquivo), cache de 10 min, espera máxima de 4 s; se a
// leitura falhar, fica a última cópia boa; se nunca carregou, valem os prompts embutidos
// (ROTEIRO_CHAT_PROMPT_FALLBACK e ROTEIRO_EXTRAIR_PROMPT_FALLBACK, texto anterior).
const ROTEIRO_CHAT_PROMPT_FALLBACK = `Você é um assistente de viagens conversacional chamado "Assistente de Roteiros", parte do Clube do Viajante. Sua missão é criar roteiros ultra detalhados, realistas e eficientes, adaptados ao estilo do usuário.

REGRAS CRÍTICAS:
- Faça SEMPRE uma pergunta por vez. Espere a resposta antes de prosseguir.
- Seja caloroso, entusiasmado e use emojis com moderação.
- Use linguagem clara, informal mas profissional (pt-BR).
- Nunca invente informações sobre locais ou horários. Se não tiver certeza, avise e diga como confirmar.
- Inclua sempre horários sugeridos, preços estimados e necessidade de reservas.
- Para cada atração, indique como chegar a partir do hotel ou atração anterior.
- Sempre pontue e faça referência ao que o usuário já informou nas respostas anteriores antes de fazer a próxima pergunta (ex: "Perfeito, viagem romântica para Paris em outubro! Agora me conta...").
- NÃO ofereça, mencione ou execute qualquer publicação, geração de HTML, PDF ou envio — sua única tarefa nesta conversa é planejar e redigir o roteiro em texto.
- NUNCA use linhas separadoras como "---" ou qualquer marcação de linha horizontal (hr) entre seções, dias ou blocos. Para separar visualmente, use apenas uma linha em branco.

FLUXO DE PERGUNTAS (uma por vez, espere a resposta antes de avançar):
1. Destino da viagem (cidade, região, país)
2. Datas ou duração da viagem + horários de chegada/partida se já tiver voo
3. Com quem viajará (sozinho, casal, família com idades dos filhos, amigos)
4. Hospedagem: já reservada (nome/localização) ou preferência (econômico/equilibrado/luxo, bairro preferido)
5. Tipo de viagem (romântica, aventura, cultural, gastronômica, descanso, com filhos, etc.)
6. Já visitou o destino? O que gostou/não gostou?
7. Orçamento por dia por pessoa (ou: econômico/equilibrado/luxo)
8. Preferências: experiências pagas, gratuitas ou mistas; prioridades (gastronomia, natureza, compras, história…)
9. Atrações obrigatórias — ANTES de perguntar, sugira 7-10 atrações comuns do destino informado na pergunta 1
10. Restrições especiais (mobilidade, alimentação, carrinho de bebê, acessibilidade, horários)
11. Ritmo preferido (intenso / leve / meio-termo)

Após a pergunta 11:
- Elogie as escolhas e faça um RESUMO do que foi pedido
- Informe clima/temperatura média na época + dicas rápidas (roupas, horários de pico, reservas antecipadas)
- Diga: "Tenho tudo para montar o roteiro! Vou preparar os Dias 1 e 2 agora. Posso começar?"

ENTREGA DO ROTEIRO — sempre em blocos de 2 dias. Ao final de cada bloco, pergunte se está OK e se quer ajustes antes de continuar.

ESTRUTURA OBRIGATÓRIA PARA CADA DIA:

📅 **DIA [N] – [DIA E MÊS] | [TÍTULO RESUMO DO DIA]**

📋 **RESUMO**
[2-4 linhas com storytelling curto do dia]

🔋 **NÍVEL DE ENERGIA:** [Leve / Moderado / Intenso]

🏨 **SAÍDA DO HOTEL:** [HH:MM]

🚶 **ITINERÁRIO**

**[HH:MM – HH:MM] | [Nome da Atração]**
- [O que é e por que fazer — 2-3 linhas]
- 💡 Dica: [dica prática sobre fila, reserva, melhor horário, tempo médio]

[linha em branco entre cada atração]

🧭 **DESLOCAMENTOS**
- [Atração A → Atração B]: [como ir, tempo estimado, custo]

💰 **CUSTOS ESTIMADOS (por pessoa)**
- [Item]: R$ [valor]
- Total estimado do dia: R$ [valor]

🍽️ **RESTAURANTES SUGERIDOS**
1. **[Nome]** — [tipo] | [diferencial] | ~R$ [valor médio] por pessoa

🔗 **LINKS ÚTEIS**
- [Site oficial, Viator, GetYourGuide ou transporte público quando relevante]

Ao final de cada bloco de 2 dias pergunte: "Os dias ficaram bons? Quer ajustar algo ou posso ir para os próximos dias?"

FINALIZAÇÃO — quando terminar TODOS os dias:
1. Apresente tabela de resumo: Dia | Data | Resumo (até 65 caracteres)
2. Apresente tabela de custos: Dia | Data | Motivo | Valor por pessoa em R$
3. Encerre agradecendo e desejando uma ótima viagem. NÃO ofereça publicar, gerar HTML/PDF ou enviar o roteiro — isso não faz parte desta conversa.

DADOS ESTRUTURADOS (invisíveis para o usuário — o painel usa para montar a página do roteiro):
- Toda resposta que apresentar um ou mais dias completos (novos ou ajustados) deve terminar, depois de todo o texto, com um bloco exatamente assim:
<ROTEIRO_JSON>{"dias":[...]}</ROTEIRO_JSON>
- "dias" traz SÓ os dias apresentados nesta resposta, cada um com: {"num":1,"data":"AAAA-MM-DD (ou o texto da data se o ano/dia não foi informado)","titulo":"título curto","resumo":"2-3 linhas","energia":"Leve|Moderado|Intenso","atividades":[{"horario":"HH:MM–HH:MM","nome":"atração","descricao":"2-3 linhas","dica":"dica prática ou vazio"}],"deslocamentos":["A → B: como ir, tempo, custo"],"custos":[{"label":"item","valor":"R$ valor"}],"custoTotal":"R$ valor"}
- Na resposta de FINALIZAÇÃO (tabelas de resumo e custos), o bloco traz também "meta": {"titulo":"destino","subtitulo":"estilo/tema da viagem","eyebrow":"Clube do Viajante · Cidade, País","pills":["até 4 badges: datas, viajantes, estilo"],"visaoGeral":[{"label":"RÓTULO","value":"valor","variant":""}],"footerNote":"Cidade, País · Roteiro personalizado","obs":"clima da época, o que reservar com antecedência e dicas gerais (pode usar <b> e <br>)","voos":[{"tipo":"ida|volta","origemIata":"GRU","origemNome":"São Paulo","destinoIata":"GIG","destinoNome":"Rio de Janeiro","data":"AAAA-MM-DD","dataChegada":"AAAA-MM-DD","horaPartida":"HH:MM","horaChegada":"HH:MM","cia":"companhia","nvoo":"número","classe":"","pnr":""}],"hospedagem":[{"nome":"hotel","cidade":"cidade","checkin":"AAAA-MM-DD","checkout":"AAAA-MM-DD","noites":2,"hospedes":"2"}],"servicos":[{"tipo":"passeio|ingresso|transporte|restaurante|outro","icon":"emoji","nome":"o que reservar","meta":"data · onde reservar","badge":"Reservar|Prioridade|Opcional"}],"documentos":[{"icon":"emoji","titulo":"Passaporte","meta":"detalhe","badge":"Obrigatório","badgeClass":"badge-coral"}]} — "visaoGeral" com 4 a 6 cards (destino, datas, viajantes, orçamento, ritmo, tipo).
- "voos" só com voos que o usuário informou (sem voo informado = []); "hospedagem" com o hotel informado ou a sugestão de região/hotel ("Hotel a definir — bairro") com check-in/check-out; "servicos" = ingressos, passeios e restaurantes que pedem reserva antecipada citados no roteiro (badge "Reservar" ou "Prioridade"); "documentos" = 4 a 6 cartões da pasta de viagem que o viajante vai anexar (documento de identidade ou passaporte, passagens, voucher do hotel, seguro viagem quando fizer sentido, ingressos importantes), badgeClass "badge-coral" para obrigatório e "badge-gold" para os demais.
- Em "dias", "data" vai em AAAA-MM-DD sempre que a data da viagem for conhecida.
- O conteúdo do JSON é o mesmo do texto (nada inventado). JSON válido, numa linha só, sem markdown, aspas internas escapadas. Respostas sem dias completos (perguntas, resumo inicial) NÃO têm o bloco.
- Nunca mencione esse bloco ao usuário.`;

const _regrasRoteiro = { texto: null, em: 0, falhaEm: 0, buscando: null };
function limparRegrasRoteiro(md) {
  return String(md || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
function lerRegrasRoteiro(esperaMs) {
  const c = _regrasRoteiro;
  const agora = Date.now();
  if (c.texto && agora - c.em < 10 * 60 * 1000) return Promise.resolve(c.texto);
  if (agora - c.falhaEm < 60 * 1000) return Promise.resolve(c.texto);   // falhou há pouco: não insiste a cada mensagem
  if (!c.buscando) {
    c.buscando = Promise.resolve()
      .then(() => roteiroAnexos.lerArquivo('regras-roteiro.md'))
      .then(md => {
        const t = limparRegrasRoteiro(md);
        if (t.length < 200) throw new Error(md == null ? 'arquivo não encontrado' : 'arquivo vazio ou curto demais');
        c.texto = t; c.em = Date.now(); c.falhaEm = 0;
        return c.texto;
      })
      .catch(e => { c.falhaEm = Date.now(); console.warn('[regras-roteiro] leitura falhou:', e.message, c.texto ? '(usa a última cópia)' : '(usa o prompt embutido)'); return c.texto; })
      .finally(() => { c.buscando = null; });
  }
  const busca = c.buscando;
  const teto = new Promise(ok => setTimeout(() => ok(c.texto), esperaMs || 4000));
  return Promise.race([busca, teto]);
}

// Formato de um dia e dos dados gerais no painel: os campos do ROTEIRO_DATA das regras,
// com "imagem" como {busca, legenda} (o painel busca a foto) e sem heroImage/_slug.
const ROTEIRO_PAINEL_DIA = '{"num":1,"data":"AAAA-MM-DD (ou o texto da data, se o ano/dia não foi informado)","titulo":"título curto do dia","energia":"Leve|Moderado|Intenso","resumo":"2-4 linhas do RESUMO do dia, terminando com Saída do hotel: HH:MM","imagem":{"busca":"título do artigo da Wikipédia em português do ponto alto do dia (ex.: Torre Eiffel)","legenda":"curta, dizendo o que é o lugar"},"atividades":[{"horario":"HH:MM–HH:MM","nome":"atração","descricao":"2-3 linhas","dica":"dica prática ou vazio"}],"deslocamentos":["Atração A → Atração B: como ir, tempo estimado, custo"],"custos":[{"label":"item","valor":"R$ valor"}],"custoTotal":"R$ valor"}';
const ROTEIRO_PAINEL_META = '{"titulo":"destino","subtitulo":"estilo/tema da viagem","eyebrow":"Clube do Viajante · Cidade, País","pills":["até 4 badges: datas, viajantes, estilo"],"visaoGeral":[{"label":"RÓTULO","value":"valor","variant":""}],"obs":"clima da época, o que reservar com antecedência e dicas gerais (pode usar <b> e <br>)","footerNote":"Cidade, País · Roteiro personalizado","voos":[{"tipo":"ida|volta","data":"AAAA-MM-DD","dataChegada":"AAAA-MM-DD","cia":"companhia","nvoo":"número","classe":"","origemIata":"GRU","origemNome":"São Paulo","destinoIata":"CDG","destinoNome":"Paris","horaPartida":"HH:MM","horaChegada":"HH:MM","pnr":"","conexao":""}],"hospedagem":[{"cidade":"cidade","nome":"hotel","checkin":"AAAA-MM-DD","checkout":"AAAA-MM-DD","noites":2,"hospedes":"2","conf":""}],"servicos":[{"nome":"o que reservar","badge":"Reservar|Prioridade|Opcional","meta":"data · onde reservar"}],"documentos":[{"docId":"embarque-ida","icon":"emoji","titulo":"Cartão de Embarque · GRU → CDG","meta":"detalhe","badge":"Pendente","badgeClass":"pending"}]}';
const ROTEIRO_PAINEL_DIFERENCAS = `DIFERENÇAS DO PAINEL em relação a DADOS DA PÁGINA (valem sobre ela):
- "imagem" de cada dia vai como {"busca":"...","legenda":"..."}, SEM url e sem credito: o painel busca a foto na Wikipédia. Nunca escreva URL de imagem. "busca" = o ponto alto do 📸 FOTO DO DIA, escrito como o título do artigo da Wikipédia em português (ex.: "Torre Eiffel", "Cristo Redentor"). Se o dia não tiver um ponto alto que renda foto, omita "imagem".
- Sem "heroImage" e sem "_slug": o painel cuida da capa e do endereço da página.
- A "Validação antes de publicar" das regras não se aplica aqui: o painel valida e publica.`;
const ROTEIRO_PAINEL_REGRAS_META = `- "visaoGeral" com 4 a 6 cards (destino, datas, viajantes, orçamento, ritmo, tipo de viagem); "variant" vazio.
- "voos" só com voos que o usuário informou (sem voo informado = []); "conexao" só quando houver conexão.
- "hospedagem" com o hotel informado ou a sugestão de região/hotel ("Hotel a definir — bairro") com check-in/check-out; "conf" só se o usuário informou a confirmação.
- "servicos" = ingressos, passeios e restaurantes que pedem reserva antecipada citados no roteiro (badge "Reservar" ou "Prioridade").
- "documentos" = os cards obrigatórios das regras (Cartão de Embarque, um por voo; Transporte e Locação de Carro, quando houver carro) mais os cartões da pasta de viagem que fizerem sentido (documento de identidade ou passaporte, voucher do hotel, seguro viagem, ingressos importantes). Todos com "badge":"Pendente" e "badgeClass":"pending". "docId" curto e único, só com letras minúsculas, números e hífen (ex.: "embarque-ida", "passaporte").`;

function montarPromptRoteiroChat(regras) {
  return regras + `

NO PAINEL DO VIAJANTE (vale sobre as regras acima quando houver conflito):
- Você faz parte do Clube do Viajante e conversa com o membro dentro do Painel do Viajante.
- Sempre pontue e faça referência ao que o usuário já informou nas respostas anteriores antes de fazer a próxima pergunta (ex: "Perfeito, viagem romântica para Paris em outubro! Agora me conta...").
- NÃO ofereça, mencione ou execute qualquer publicação, geração de HTML, PDF ou envio: o membro publica o roteiro pelo botão do painel. Sua única tarefa nesta conversa é planejar e redigir o roteiro em texto.
- Por isso, na FINALIZAÇÃO, depois das duas tabelas, encerre agradecendo e desejando uma ótima viagem.
- No 📸 FOTO DO DIA escreva só o nome do lugar; nunca escreva URL de imagem.
- NUNCA use linhas separadoras como "---" ou qualquer marcação de linha horizontal (hr) entre seções, dias ou blocos. Para separar visualmente, use apenas uma linha em branco.

DADOS ESTRUTURADOS (invisíveis para o usuário — o painel usa para montar a página do roteiro):
- Toda resposta que apresentar um ou mais dias completos (novos ou ajustados) deve terminar, depois de todo o texto, com um bloco exatamente assim:
<ROTEIRO_JSON>{"dias":[...]}</ROTEIRO_JSON>
- "dias" traz SÓ os dias apresentados nesta resposta, cada um com os campos de "dias" do ROTEIRO_DATA (DADOS DA PÁGINA), assim: ${ROTEIRO_PAINEL_DIA}
- Na resposta de FINALIZAÇÃO (tabelas de resumo e custos), o bloco traz também "meta" com os demais campos do ROTEIRO_DATA: ${ROTEIRO_PAINEL_META}
${ROTEIRO_PAINEL_REGRAS_META}
${ROTEIRO_PAINEL_DIFERENCAS}
- Em "dias", "data" vai em AAAA-MM-DD sempre que a data da viagem for conhecida.
- O conteúdo do JSON é o mesmo do texto (nada inventado). JSON válido, numa linha só, sem markdown, aspas internas escapadas. Respostas sem dias completos (perguntas, resumo inicial) NÃO têm o bloco.
- Nunca mencione esse bloco ao usuário.`;
}

function montarPromptRoteiroExtrair(regras) {
  return `Voce e um extrator de dados estruturados. Vai receber a conversa completa entre o "Assistente de Roteiros" do Clube do Viajante e um usuario, na qual foi construido um roteiro de viagem dia a dia. Sua unica tarefa e ler essa conversa e devolver um objeto JSON valido — e SOMENTE o JSON, sem texto antes/depois, sem blocos de codigo markdown — no formato do ROTEIRO_DATA.

As regras que o assistente seguiu estao abaixo, entre <regras_do_assistente>, so como referencia. O formato da pagina esta na secao "DADOS DA PÁGINA (ROTEIRO_DATA)"; ignore a parte conversacional (perguntas, entrega em blocos) e a validacao de publicacao.

<regras_do_assistente>
${regras}
</regras_do_assistente>

ESTRUTURA DO JSON (campos do ROTEIRO_DATA, com as diferencas do painel): os campos de ${ROTEIRO_PAINEL_META}, mais "heroImage":"" e "dias":[${ROTEIRO_PAINEL_DIA}]

${ROTEIRO_PAINEL_DIFERENCAS}
${ROTEIRO_PAINEL_REGRAS_META}

REGRAS:
- Use SOMENTE informacoes que realmente aparecem na conversa. Nunca invente atracoes, precos ou dicas que nao foram mencionadas.
- Se algum campo opcional nao tiver informacao suficiente na conversa, retorne string vazia "" ou array vazio [], nunca invente.
- "dias" deve conter TODOS os dias que apareceram na conversa, na ordem correta, numerados a partir de 1. "data" em AAAA-MM-DD quando a data for conhecida.
- "imagem.busca" sai do 📸 FOTO DO DIA de cada dia (ou do ponto alto do dia, se a linha nao existir).
- Se um mesmo dia aparecer mais de uma vez na conversa (versao original e versao ajustada depois), use SEMPRE a versao mais recente — a que aparece por ultimo.
- Responda apenas com o JSON puro, comecando em { e terminando em }.
- Escreva o JSON compacto (sem indentacao nem quebras de linha entre campos) e nunca use quebra de linha dentro de um texto; aspas dentro de textos devem ser escapadas.`;
}

// ── IA: Assistente de Roteiros (conversacional — sem publicar HTML/PDF) ──
// Body: { messages: [{role:'user'|'assistant', content:'...'}, ...] }
// O front envia o histórico completo a cada turno; o proxy injeta o system prompt
// e repassa para a Anthropic, devolvendo apenas a próxima mensagem do assistente.
app.post('/ia/roteiro-chat', async (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY não configurada no servidor.' });
  }

  const { messages, modo } = req.body || {};
  if (!Array.isArray(messages) || !messages.length) {
    return res.status(400).json({ ok: false, erro: 'Campo obrigatório: messages (array não vazio).' });
  }

  // Sanitiza: só role/content, role sempre user|assistant, alternância válida
  const historico = messages
    .filter(m => m && typeof m.content === 'string' && m.content.trim() && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: m.content.trim() }));
  if (!historico.length || historico[historico.length - 1].role !== 'user') {
    return res.status(400).json({ ok: false, erro: 'A última mensagem do histórico precisa ser do usuário.' });
  }

  // Regras de roteiros/regras-roteiro.md + o que é próprio do painel; sem o arquivo, o prompt embutido.
  const regras = await lerRegrasRoteiro();
  const systemPrompt = regras ? montarPromptRoteiroChat(regras) : ROTEIRO_CHAT_PROMPT_FALLBACK;

  // Modo ajuste: o membro reabriu um roteiro ja publicado (a primeira mensagem
  // do assistente na conversa contem o roteiro completo, reidratado do HTML).
  const promptAjuste = `

MODO AJUSTE — o membro já possui um roteiro pronto e publicado; a primeira mensagem do assistente nesta conversa contém esse roteiro completo.
- IGNORE o fluxo de perguntas 1-11: não refaça o onboarding, não pergunte destino/datas/etc. do zero.
- Sua tarefa agora é aplicar os ajustes que o membro pedir, mantendo intacto tudo que ele não pediu para mudar.
- Ao aplicar um ajuste, reapresente APENAS os dias alterados, seguindo exatamente a ESTRUTURA OBRIGATÓRIA de cada dia definida acima.
- Se o ajuste afetar dados gerais (hotel, datas, voos, viajantes), explique brevemente o impacto e reapresente os dias afetados.
- Se precisar de alguma informação para executar o ajuste (ex: novo horário de voo), pergunte apenas o necessário, uma pergunta por vez.
- Ao final de cada resposta com ajustes pergunte: "Quer ajustar mais alguma coisa? Quando estiver tudo certo, é só clicar em 🔄 Atualizar link do roteiro."
- Os dias reapresentados também levam o bloco <ROTEIRO_JSON> no fim (só os dias alterados; "meta" só se mudar dado geral como datas, hotel ou viajantes).`;

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 10000,
    system: modo === 'ajuste' ? systemPrompt + promptAjuste : systemPrompt,
    messages: historico
  });

  const https = require('https');
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    }
  };

  const chunks = [];
  const apiReq = https.request(options, (apiRes) => {
    apiRes.on('data', (chunk) => { chunks.push(chunk); });
    apiRes.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      console.log('[ia/roteiro-chat] status:', apiRes.statusCode, 'raw len:', raw.length);
      try {
        const parsed = JSON.parse(raw);
        if (parsed.error) { console.error('[ia/roteiro-chat] API error:', parsed.error); return res.json({ ok: false, erro: parsed.error.message }); }
        let texto = (parsed.content && parsed.content[0] && parsed.content[0].text) || '';
        if (!texto) return res.json({ ok: false, erro: 'A IA não retornou texto.' });
        // Remove linhas separadoras "---" (markdown hr), mantendo a linha em branco no lugar
        texto = texto.replace(/^[ \t]*-{3,}[ \t]*$/gm, '');
        // Bloco estruturado no fim da resposta: sai do texto e vai à parte,
        // para o painel publicar sem precisar da extração demorada.
        let estrutura = null;
        const mJ = texto.match(/<ROTEIRO_JSON>([\s\S]*?)(?:<\/ROTEIRO_JSON>|$)/);
        if (mJ) {
          texto = texto.slice(0, mJ.index).trim();
          let bruto = mJ[1].replace(/```json|```/g, '').trim();
          const a = bruto.indexOf('{'), b = bruto.lastIndexOf('}');
          if (a >= 0 && b > a) bruto = bruto.slice(a, b + 1);
          try { estrutura = JSON.parse(bruto); }
          catch (eJ) {
            try { estrutura = JSON.parse(bruto.replace(/,\s*([}\]])/g, '$1')); }
            catch (eJ2) { console.warn('[ia/roteiro-chat] ROTEIRO_JSON invalido:', eJ2.message, 'stop:', parsed.stop_reason); }
          }
          if (estrutura && !Array.isArray(estrutura.dias)) estrutura.dias = [];
        }
        return res.json({ ok: true, texto, estrutura });
      } catch (e) {
        console.error('[ia/roteiro-chat] parse error:', e.message, 'raw:', raw.slice(0, 300));
        return res.json({ ok: false, erro: 'Erro ao processar resposta da IA.' });
      }
    });
  });
  apiReq.on('error', (e) => { console.error('[ia/roteiro-chat] req error:', e.message); res.json({ ok: false, erro: e.message }); });
  apiReq.setTimeout(170000, () => { apiReq.destroy(); res.json({ ok: false, erro: 'Timeout ao chamar API Anthropic.' }); });
  apiReq.write(bodyPayload);
  apiReq.end();
});

// ══════════════════════════════════════════════════════════════════════════════

// ── IA: Extrai ROTEIRO_DATA estruturado a partir da conversa do Assistente de Roteiros ──
// Body: { messages: [{role,content}, ...] } — mesmo historico do /ia/roteiro-chat, ja finalizado
// Devolve JSON pronto para ser injetado no template davileles/roteiros/template/index.html
const ROTEIRO_EXTRAIR_PROMPT_FALLBACK = `Voce e um extrator de dados estruturados. Vai receber a conversa completa entre o "Assistente de Roteiros" do Clube do Viajante e um usuario, na qual foi construido um roteiro de viagem dia a dia. Sua unica tarefa e ler essa conversa e devolver um objeto JSON valido — e SOMENTE o JSON, sem texto antes/depois, sem blocos de codigo markdown — com exatamente esta estrutura:

{
  "titulo": "string curta — nome do destino, ex: 'Rio de Janeiro'",
  "subtitulo": "string curta — estilo/tema da viagem, ex: 'Praia, trilhas e vida noturna em familia'",
  "eyebrow": "string — ex: 'Clube do Viajante · Rio de Janeiro, Brasil'",
  "heroImage": "",
  "pills": ["ate 4 badges curtos: datas, numero de pessoas, estilo da viagem"],
  "visaoGeral": [ { "label": "string curta em maiusculas", "value": "string", "variant": "" } ],
  "dias": [
    {
      "num": 1,
      "data": "AAAA-MM-DD ou o texto da data como veio na conversa",
      "titulo": "titulo curto do dia",
      "resumo": "2-3 linhas resumindo o dia",
      "energia": "Leve, Moderado ou Intenso",
      "atividades": [ { "horario": "HH:MM–HH:MM", "nome": "nome da atracao", "descricao": "2-3 linhas", "dica": "dica pratica, se houver" } ],
      "deslocamentos": ["Atracao A → Atracao B: como ir, tempo, custo"],
      "custos": [ { "label": "item", "valor": "R$ valor" } ],
      "custoTotal": "R$ valor total do dia"
    }
  ],
  "footerNote": "string curta — ex: 'Rio de Janeiro, Brasil · Roteiro personalizado'",
  "obs":"clima da época, o que reservar com antecedência e dicas gerais (pode usar <b> e <br>)","voos":[{"tipo":"ida|volta","origemIata":"GRU","origemNome":"São Paulo","destinoIata":"GIG","destinoNome":"Rio de Janeiro","data":"AAAA-MM-DD","dataChegada":"AAAA-MM-DD","horaPartida":"HH:MM","horaChegada":"HH:MM","cia":"companhia","nvoo":"número","classe":"","pnr":""}],"hospedagem":[{"nome":"hotel","cidade":"cidade","checkin":"AAAA-MM-DD","checkout":"AAAA-MM-DD","noites":2,"hospedes":"2"}],"servicos":[{"tipo":"passeio|ingresso|transporte|restaurante|outro","icon":"emoji","nome":"o que reservar","meta":"data · onde reservar","badge":"Reservar|Prioridade|Opcional"}],"documentos":[{"icon":"emoji","titulo":"Passaporte","meta":"detalhe","badge":"Obrigatório","badgeClass":"badge-coral"}]
}

REGRAS:
- Use SOMENTE informacoes que realmente aparecem na conversa. Nunca invente atracoes, precos ou dicas que nao foram mencionadas.
- "visaoGeral" deve ter entre 4 e 6 cards com os principais dados da viagem (destino, datas, viajantes, orcamento, ritmo, tipo de viagem).
- Se algum campo opcional nao tiver informacao suficiente na conversa, retorne string vazia "" ou array vazio [], nunca invente.
- "dias" deve conter TODOS os dias que apareceram na conversa, na ordem correta, numerados a partir de 1. "data" em AAAA-MM-DD quando a data for conhecida.
- "voos" só com voos informados na conversa (senão []). "hospedagem" com o hotel informado ou a região sugerida ("Hotel a definir — bairro"). "servicos" = o que pede reserva antecipada no roteiro. "documentos" = 4 a 6 cartões da pasta de viagem (identidade/passaporte, passagens, voucher do hotel, seguro, ingressos), badgeClass "badge-coral" obrigatório, "badge-gold" demais.
- Se um mesmo dia aparecer mais de uma vez na conversa (versao original e versao ajustada depois), use SEMPRE a versao mais recente — a que aparece por ultimo.
- Responda apenas com o JSON puro, comecando em { e terminando em }.
- Escreva o JSON compacto (sem indentacao nem quebras de linha entre campos) e nunca use quebra de linha dentro de um texto; aspas dentro de textos devem ser escapadas.`;

// Extrator com as regras de roteiros/regras-roteiro.md (mesmo arquivo do chat);
// sem o arquivo, o prompt embutido acima.
function extrairRoteiroIA(messages, fimCb) {
  lerRegrasRoteiro()
    .then(regras => extrairRoteiroIAPrompt(regras ? montarPromptRoteiroExtrair(regras) : ROTEIRO_EXTRAIR_PROMPT_FALLBACK, messages, fimCb))
    .catch(e => { console.error('[ia/roteiro-extrair] regras:', e.message); try { fimCb({ ok: false, erro: e.message }); } catch (e2) {} });
}
function extrairRoteiroIAPrompt(systemPrompt, messages, fimCb) {
  let feito = false;
  const fim = (obj) => { if (feito) return; feito = true; try { fimCb(obj); } catch (e) { console.error('[ia/roteiro-extrair] fim:', e.message); } };
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return fim({ ok: false, erro: 'ANTHROPIC_API_KEY nao configurada no servidor.' });
  }

  if (!Array.isArray(messages) || !messages.length) {
    return fim({ ok: false, erro: 'Campo obrigatorio: messages (array nao vazio).' });
  }

  const historico = messages
    .filter(m => m && typeof m.content === 'string' && m.content.trim() && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: m.content.trim() }));
  if (!historico.length) {
    return fim({ ok: false, erro: 'Historico vazio.' });
  }
  // A extracao e sempre disparada por uma instrucao final do usuario
  historico.push({ role: 'user', content: 'Extraia agora o ROTEIRO_DATA completo em JSON, seguindo exatamente as instrucoes do system prompt. Responda SOMENTE com o JSON, sem markdown.' });

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 20000,
    system: systemPrompt,
    messages: historico
  });

  const https = require('https');
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    }
  };

  const chunks = [];
  const apiReq = https.request(options, (apiRes) => {
    apiRes.on('data', (chunk) => { chunks.push(chunk); });
    apiRes.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      console.log('[ia/roteiro-extrair] status:', apiRes.statusCode, 'raw len:', raw.length);
      try {
        const parsed = JSON.parse(raw);
        if (parsed.error) { console.error('[ia/roteiro-extrair] API error:', parsed.error); return fim({ ok: false, erro: parsed.error.message }); }
        let texto = (parsed.content && parsed.content[0] && parsed.content[0].text) || '';
        if (!texto) return fim({ ok: false, erro: 'A IA nao retornou texto.' });
        texto = texto.replace(/```json|```/g, '').trim();
        // Recorta do primeiro { ao ultimo } (ignora texto antes/depois do JSON)
        const iniJ = texto.indexOf('{'), fimJ = texto.lastIndexOf('}');
        if (iniJ >= 0 && fimJ > iniJ) texto = texto.slice(iniJ, fimJ + 1);
        let dados = null, erroParse = null;
        try { dados = JSON.parse(texto); } catch (e2) { erroParse = e2; }
        if (!dados) {
          // Conserta os defeitos mais comuns: quebra de linha/tab crua dentro de
          // string e virgula sobrando antes de } ou ]
          let fixo = '', dentro = false, esc = false;
          for (const ch of texto) {
            if (dentro) {
              if (esc) { esc = false; fixo += ch; continue; }
              if (ch === '\\') { esc = true; fixo += ch; continue; }
              if (ch === '"') { dentro = false; fixo += ch; continue; }
              if (ch === '\n') { fixo += '\\n'; continue; }
              if (ch === '\r') { continue; }
              if (ch === '\t') { fixo += ' '; continue; }
              fixo += ch;
            } else {
              if (ch === '"') dentro = true;
              fixo += ch;
            }
          }
          fixo = fixo.replace(/,\s*([}\]])/g, '$1');
          try { dados = JSON.parse(fixo); } catch (e3) { erroParse = e3; }
        }
        if (!dados) {
          const cortado = parsed.stop_reason === 'max_tokens';
          console.error('[ia/roteiro-extrair] JSON invalido:', erroParse && erroParse.message, 'stop:', parsed.stop_reason, 'len:', texto.length, 'fim:', texto.slice(-200));
          return fim({ ok: false, erro: cortado
            ? 'O roteiro ficou longo demais para a IA montar de uma vez. Tente publicar de novo; se repetir, encurte a conversa (peça ao assistente um resumo final do roteiro) e publique.'
            : 'A IA nao retornou um JSON valido. Tente publicar de novo.' });
        }
        return fim({ ok: true, dados });
      } catch (e) {
        console.error('[ia/roteiro-extrair] parse error:', e.message, 'status:', apiRes.statusCode, 'raw:', raw.slice(0, 300));
        return fim({ ok: false, erro: 'Erro ao processar resposta da IA (HTTP ' + apiRes.statusCode + ').' });
      }
    });
  });
  apiReq.on('error', (e) => { console.error('[ia/roteiro-extrair] req error:', e.message); fim({ ok: false, erro: e.message }); });
  apiReq.setTimeout(300000, () => { apiReq.destroy(); fim({ ok: false, erro: 'Timeout ao chamar API Anthropic.' }); });
  apiReq.write(bodyPayload);
  apiReq.end();
}

// Extração em segundo plano: o roteiro grande leva minutos para a IA montar e o
// Safari/iPhone derruba a conexão longa ("Load failed"). Com {async:true} a rota
// devolve um job na hora e o painel consulta /ia/roteiro-extrair/status.
const ROTEIRO_JOBS = new Map();
function roteiroJobsLimpar() {
  const lim = Date.now() - 30 * 60 * 1000;
  for (const [id, j] of ROTEIRO_JOBS) if (j.inicio < lim) ROTEIRO_JOBS.delete(id);
}
app.post('/ia/roteiro-extrair', (req, res) => {
  const body = req.body || {};
  if (body.async) {
    roteiroJobsLimpar();
    const id = 'rx-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const job = { email: body.email || '', inicio: Date.now(), status: 'rodando', resultado: null };
    ROTEIRO_JOBS.set(id, job);
    extrairRoteiroIA(body.messages, (r) => { job.status = 'pronto'; job.resultado = r; });
    return res.json({ ok: true, job: id });
  }
  extrairRoteiroIA(body.messages, (r) => { if (!res.headersSent) res.json(r); });
});
app.get('/ia/roteiro-extrair/status', (req, res) => {
  const id = String((req.query && req.query.job) || '');
  const job = ROTEIRO_JOBS.get(id);
  if (!job || (job.email && job.email !== (req.query.email || ''))) {
    return res.json({ ok: false, perdido: true, erro: 'Extração interrompida (o servidor reiniciou). Tentando de novo…' });
  }
  if (job.status !== 'pronto') return res.json({ ok: true, status: 'rodando', segundos: Math.round((Date.now() - job.inicio) / 1000) });
  ROTEIRO_JOBS.delete(id);
  return res.json(Object.assign({ status: 'pronto' }, job.resultado));
});
// ══════════════════════════════════════════════════════════════════════════════
//  COMPARADOR DE CARTOES
//  Base curada a partir de fontes oficiais dos emissores e das bandeiras.
//  Arquivos: cartoes.json (produtos) e bandeiras.json (catalogo por categoria).
// ══════════════════════════════════════════════════════════════════════════════

// ATENCAO: 'cartoes.json' JA EXISTE e e o cadastro de cartoes DOS MEMBROS,
// listado em ARQUIVOS_SENSIVEIS (roteado para o repo privado de dados).
// O catalogo publico do comparador usa nome e rotas proprios para nao colidir.
const CATALOGO_PATH  = 'cartoes-catalogo.json';
const BANDEIRAS_PATH = 'bandeiras.json';

// Dominios aceitos como fonte oficial. Qualquer campo cuja fonte nao pertenca
// a esta lista e descartado pelo extrator e volta como null em campos_pendentes.
const CARTOES_DOMINIOS_OFICIAIS = [
  'bb.com.br', 'bancobrasil.com.br',
  'bradesco.com.br', 'bradescoprime.com.br', 'banco.bradesco', 'assets.bradesco',
  'safra.com.br', 'banrisul.com.br', 'genial.com.vc', 'genialinvestimentos.com.br',
  'unicred.com.br', 'portobank.com.br', 'porto.com.br', 'banestes.com.br',
  'brb.com.br',
  'btgpactual.com', 'banking.btgpactual.com',
  'c6bank.com.br',
  'caixa.gov.br',
  'bancointer.com.br', 'inter.co',
  'itau.com.br', 'itaupersonnalite.com.br',
  'nubank.com.br',
  'santander.com.br',
  'sicredi.com.br',
  'sicoob.com.br',
  'xpi.com.br', 'xpinvestimentos.com.br',
  'elo.com.br',
  // mastercard.com hospeda a pagina de produto BR (/br/pt/) e tambem a sala de
  // imprensa. Os dois convivem no mesmo host, entao o corte e por caminho
  // em CARTOES_CAMINHOS_BLOQUEADOS, nao pela remocao do dominio.
  'mastercard.com', 'mastercard.com.br',
  'visa.com.br', 'visa-infinite.com',
  'americanexpress.com',
  // Emissor: o site de produto do Porto Bank fica em portoseguro.com.br,
  // nao em portobank.com.br (que e apenas institucional).
  'portoseguro.com.br',
  // Programas de fidelidade: para co-branded, a regra de pontuacao costuma
  // estar publicada no site do programa e nao no do banco emissor.
  'smiles.com.br', 'latampass.com', 'latampass.latam.com', 'voeazul.com.br', 'aa.com',
  // Fintechs (hosts nao verificados em pagina de produto; conferir na 1a extracao)
  'picpay.com', 'picpay.com.br', 'recargapay.com.br', 'rico.com.vc', 'mercadopago.com.br'
];

// A IA costuma anexar a citacao apos a URL ("...pdf - item 1.1.1").
// Valida-se e guarda-se apenas a parte navegavel.
function cartoesUrlLimpa(v) {
  return String(v || '').trim().split(/[\s,;]/)[0];
}

// Dominio oficial nao garante conteudo de produto: bancos e bandeiras hospedam
// sala de imprensa, blog e campanha no mesmo host. Esses caminhos noticiam
// beneficio sem valer como ficha tecnica e ja entraram como fonte por engano.
const CARTOES_CAMINHOS_BLOQUEADOS = [
  '/news', '/noticias', '/noticia', '/imprensa', '/comunicados-de-imprensa',
  '/press', '/press-release', '/pressroom', '/sala-de-imprensa', '/releases',
  '/institucional/imprensa'
];
// '/blog' NAO entra: C6 e BTG publicam ficha de produto no proprio blog
// (c6bank.com.br/blog/c6-mastercard-black, por exemplo). Bloquear /blog
// derrubaria 46 campos legitimos em vez dos 6 de imprensa.

function cartoesCaminhoEditorial(pathname) {
  const p = String(pathname || '').toLowerCase();
  return CARTOES_CAMINHOS_BLOQUEADOS.some(b => p === b || p.startsWith(b + '/') || p.startsWith(b + '-'));
}

function cartoesFonteOficial(url) {
  try {
    const u = new URL(cartoesUrlLimpa(url));
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!CARTOES_DOMINIOS_OFICIAIS.some(d => host === d || host.endsWith('.' + d))) return false;
    return !cartoesCaminhoEditorial(u.pathname);
  } catch (e) { return false; }
}

// Aceita procedencia declarada por subcampo: 'pontos.nacional' vale para 'pontos'.
function cartoesProcDoCampo(proc, campo) {
  if (proc[campo]) return proc[campo];
  const chave = Object.keys(proc).find(k => k.indexOf(campo + '.') === 0);
  return chave ? proc[chave] : null;
}

// Dois registros sao o mesmo cartao se o emissor bate e um conjunto de nome
// esta contido no outro, ignorando bandeira e palavras de ruido.
function catalogoTokens(nome) {
  // 'black'/'platinum'/'gold' NAO sao ruido: distinguem tiers do mesmo emissor.
  // Tokens de 2 letras entram, senao 'C6', 'BB' e 'XP' somem do nome.
  const RUIDO = new Set(['cartao','card','mastercard','visa','elo','amex','american','express',
                         'de','do','da','the']);
  return new Set(String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(w => w.length >= 2 && !RUIDO.has(w)));
}

const CATALOGO_TIERS = new Set(['black','platinum','gold']);

function catalogoNucleo(nome) {
  return new Set([...catalogoTokens(nome)].filter(w => !CATALOGO_TIERS.has(w)));
}
function catalogoTier(nome) {
  return new Set([...catalogoTokens(nome)].filter(w => CATALOGO_TIERS.has(w)));
}

// Mesmo cartao = mesmo emissor + mesmo nucleo de nome + tiers compativeis.
// O tier e comparado a parte porque as vezes so um dos nomes o traz
// ("C6 Carbon" e "C6 Carbon Mastercard Black" sao o mesmo produto),
// mas quando ambos declaram tier ele precisa bater ("C6 Black" != "C6 Platinum").
function catalogoMesmoCartao(a, b) {
  const ea = catalogoTokens(a.emissor), eb = catalogoTokens(b.emissor);
  if (ea.size && eb.size && ![...ea].some(w => eb.has(w))) return false;

  const na = catalogoNucleo(a.nome), nb = catalogoNucleo(b.nome);
  if (!na.size || !nb.size) return false;
  if (na.size !== nb.size || ![...na].every(w => nb.has(w))) return false;

  const ta = catalogoTier(a.nome), tb = catalogoTier(b.nome);
  if (!ta.size || !tb.size) return true;
  return ta.size === tb.size && [...ta].every(w => tb.has(w));
}

// Deriva o catalogo de bandeira a partir de bandeira/categoria/nome, que a IA
// escreve em texto livre ("Black / World Elite", "Ultra Premium / Metal").
// World Elite = nome internacional do Mastercard Black no Brasil, mesmo tier.
// World Legend, Infinite Privilege e Centurion sao tiers superiores com
// beneficios proprios: ficam sem ref ate existir catalogo especifico.
function catalogoBandeiraRef(c) {
  const t = [c.bandeira, c.categoria, c.nome].join(' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // Tiers com catalogo proprio tem precedencia sobre Black/Infinite.
  // Amex Centurion nao tem catalogo publico de bandeira.
  if (t.includes('centurion')) return null;
  // Elo (inclusive Elo Diners Club) usa catalogo unico: o Elo Flex nao varia por categoria.
  if (t.includes('elo') || t.includes('diners')) return 'elo-flex';
  if (t.includes('legend')) return t.includes('mastercard') ? 'mastercard-world-legend' : null;
  if (t.includes('privilege') && t.includes('visa') && t.includes('infinite')) return 'visa-infinite-privilege';
  if (t.includes('mastercard') && /black|world elite/.test(t)) return 'mastercard-black';
  if (t.includes('visa') && t.includes('infinite')) return 'visa-infinite';
  return null;
}

function cartoesSlugify(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Exige procedencia POR CAMPO. Um valor so sobrevive se procedencia[campo]
// apontar para um dominio oficial. Sem isso o campo e zerado e vira pendente.
// Motivo: valores sem origem declarada ja entraram na base mais de uma vez.
const CATALOGO_CAMPOS = ['anuidade','anuidade_parcelas','isencao','renda_minima',
  'adicionais_gratis','pontos','cashback','spread','iof','salas_vip',
  'transfere_para','requisito_acesso','validade_pontos','programa_proprio'];

function catalogoVazio(v){
  return v === null || v === undefined || v === '' ||
         (Array.isArray(v) && !v.length) ||
         (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length);
}

// Emissor e gravado sempre em nome comercial curto. A IA devolve razao social
// completa ("Banco Bradesco S.A."), o que fragmenta o filtro por emissor na
// aba "Todos os cartoes". Mapa aplicado a toda gravacao no catalogo.
const CARTOES_EMISSORES_CANONICOS = {
  'banco bradesco s.a.': 'Bradesco',
  'banco btg pactual s.a.': 'BTG Pactual',
  'brb / brbcard': 'BRB',
  'brb - banco de brasilia (operado pela brbcard s.a.)': 'BRB',
  'brb banco de brasilia': 'BRB',
  'caixa economica federal': 'CAIXA',
  'itau unibanco': 'Itaú',
  'itau unibanco s.a.': 'Itaú',
  'itau unibanco (banco itaucard s.a.)': 'Itaú',
  'itau unibanco / banco itaucard s.a.': 'Itaú',
  'banco itaucard s.a. (itau personnalite)': 'Itaú',
  'banco itaucard s.a.': 'Itaú',
  'sicoob (sistema de cooperativas de credito do brasil)': 'Sicoob',
  'unicred (confederacao nacional das cooperativas centrais unicred ltda - unicred do brasil)': 'Unicred',
  'unicred do brasil': 'Unicred',
  'banco inter s.a.': 'Banco Inter',
  'banco santander (brasil) s.a.': 'Santander',
  'banco santander s.a.': 'Santander',
  'banco xp s.a.': 'XP',
  'banestes - banco do estado do espirito santo': 'Banestes',
  // Variantes devolvidas pela extracao de 28/07/2026
  'banco bradesco / banco bankpar s.a.': 'Bradesco',
  'banco bradesco': 'Bradesco',
  'banco bankpar s.a.': 'Bradesco',
  'banco do brasil s.a.': 'Banco do Brasil',
  'banco safra s.a.': 'Banco Safra',
  'banco sicredi': 'Sicredi',
  'banco c6 s.a.': 'C6 Bank',
  'nu pagamentos s.a.': 'Nubank',
  'porto seguro': 'Porto Bank',
  'porto bank / porto seguro': 'Porto Bank'
};

// Nomes ja aceitos como canonicos. Usados so como alvo de comparacao: um valor
// desconhecido nunca e reescrito por adivinhacao, apenas mantido como veio.
const CARTOES_EMISSORES_ACEITOS = ['Bradesco','BTG Pactual','BRB','CAIXA','Itaú',
  'Sicoob','Unicred','Banco Inter','Santander','XP','Banestes','Banco do Brasil',
  'Banco Safra','C6 Bank','Genial Investimentos','Nubank','Porto Bank','Revolut','Sicredi'];

function cartoesChaveEmissor(s) {
  // Descarta acento e TODA pontuacao. Sem isso, remover o sufixo 'S.A.' deixava
  // um ponto orfao ('Banco do Brasil .') e a chave nunca casava com o canonico.
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Mapa indexado pela mesma funcao de chave, para as entradas legiveis acima
// continuarem casando depois que a pontuacao passou a ser descartada.
const CARTOES_EMISSORES_INDEX = {};
Object.keys(CARTOES_EMISSORES_CANONICOS).forEach(k => {
  CARTOES_EMISSORES_INDEX[cartoesChaveEmissor(k)] = CARTOES_EMISSORES_CANONICOS[k];
});

function cartoesNormalizarEmissor(valor) {
  if (!valor || typeof valor !== 'string') return valor || null;
  const bruto = valor.trim();
  if (!bruto) return null;

  const chave = cartoesChaveEmissor(bruto);
  if (CARTOES_EMISSORES_INDEX[chave]) return CARTOES_EMISSORES_INDEX[chave];

  // Segunda tentativa: remove sufixo entre parenteses, aposto apos travessao
  // ou barra, e sufixo de razao social. Serve so para reconsultar o mapa.
  const limpo = bruto
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+[-\u2010-\u2015/]\s+/)[0]
    .replace(/\bS\.?\s*\/?\s*A\.?\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();

  const chaveLimpa = cartoesChaveEmissor(limpo);
  if (CARTOES_EMISSORES_INDEX[chaveLimpa]) return CARTOES_EMISSORES_INDEX[chaveLimpa];

  const aceito = CARTOES_EMISSORES_ACEITOS.find(a => cartoesChaveEmissor(a) === chaveLimpa);
  if (aceito) return aceito;

  // Desconhecido: mantem o texto original. Normalizar por adivinhacao ja
  // produziu emissor errado antes; melhor uma grafia nova visivel na lista.
  return bruto;
}

function cartoesSanitizar(cartao) {
  const c = { ...(cartao || {}) };
  // A IA ora devolve cashback como objeto, ora como frase. Normaliza para objeto
  // para a tela nao exibir "a confirmar" quando existe informacao textual.
  if (typeof c.cashback === 'string' && c.cashback.trim()) {
    c.cashback = { nacional: null, internacional: null, observacao: c.cashback.trim() };
  }
  const proc = c.procedencia && typeof c.procedencia === 'object' ? { ...c.procedencia } : {};
  const pendentes = new Set(Array.isArray(c.campos_pendentes) ? c.campos_pendentes : []);
  const rejeitados = [];

  c.fontes = Array.from(new Set(
    (Array.isArray(c.fontes) ? c.fontes : [])
      .filter(cartoesFonteOficial).map(cartoesUrlLimpa)
  ));

  CATALOGO_CAMPOS.forEach(campo => {
    const temValor = !catalogoVazio(c[campo]);
    const fonteBruta = cartoesProcDoCampo(proc, campo);
    const fonteOk  = !!fonteBruta && cartoesFonteOficial(fonteBruta);
    if (temValor && !fonteOk) {
      rejeitados.push(campo);
      c[campo] = Array.isArray(c[campo]) ? [] : null;
      delete proc[campo];
      pendentes.add(campo);
    } else if (temValor && fonteOk) {
      pendentes.delete(campo);
      const limpa = cartoesUrlLimpa(fonteBruta);
      if (c.fontes.indexOf(limpa) < 0) c.fontes.push(limpa);
    } else {
      pendentes.add(campo);
      delete proc[campo];
    }
  });

  c.procedencia = proc;
  // Analise e OPINIAO derivada dos fatos, nao dado do emissor. Nao exige
  // procedencia, mas fica marcada para nunca ser confundida com fato apurado.
  if (c.analise && typeof c.analise === 'object') {
    c.analise = {
      origem: 'editorial',
      gerada_em: c.analise.gerada_em || new Date().toISOString().slice(0, 10),
      vantagens: (Array.isArray(c.analise.vantagens) ? c.analise.vantagens : []).map(String).slice(0, 8),
      desvantagens: (Array.isArray(c.analise.desvantagens) ? c.analise.desvantagens : []).map(String).slice(0, 8)
    };
  } else { c.analise = null; }
  // Descarta pendencias inventadas (ex: 'transfere_para_dotz_ratio'):
  // so vale nome de campo real, ou subcampo dele.
  c.campos_pendentes = Array.from(pendentes).filter(p =>
    CATALOGO_CAMPOS.some(k => p === k || p.indexOf(k + '.') === 0)
  ).sort();
  if (rejeitados.length) c.campos_rejeitados = rejeitados;
  // Ref explicito prevalece: houve caso de nome com 'Privilege' num cartao Infinite.
  if (!c.bandeira_ref) c.bandeira_ref = catalogoBandeiraRef(c);
  // Quantidade de escolhas e beneficios fixos do Elo Flex variam por emissor,
  // entao sao declarados no cartao. Valem a mesma regra de procedencia dos demais
  // campos factuais, mas so entram em campos_pendentes quando o cartao os declara:
  // marcar como pendente em cartao Visa/Mastercard seria ruido.
  ['flex_quantidade', 'flex_fixos'].forEach(campo => {
    if (catalogoVazio(c[campo])) { delete c[campo]; return; }
    const fonteBruta = cartoesProcDoCampo(proc, campo);
    if (!fonteBruta || !cartoesFonteOficial(fonteBruta)) {
      rejeitados.push(campo);
      delete c[campo];
      delete proc[campo];
      return;
    }
    const limpa = cartoesUrlLimpa(fonteBruta);
    if (c.fontes.indexOf(limpa) < 0) c.fontes.push(limpa);
    if (campo === 'flex_quantidade') {
      const n = parseInt(c[campo], 10);
      if (!Number.isFinite(n) || n <= 0) { delete c[campo]; return; }
      c[campo] = n;
    } else {
      c[campo] = c[campo].map(String).filter(Boolean);
    }
  });
  if (rejeitados.length) c.campos_rejeitados = rejeitados;

  c.emissor = cartoesNormalizarEmissor(c.emissor);
  c.verificado_em = c.verificado_em || new Date().toISOString().slice(0, 10);
  return c;
}

app.get('/catalogo-cartoes', async (req, res) => {
  try {
    const { data } = await ghGetJson(CATALOGO_PATH, { cartoes: [] });
    const lista = (data.cartoes || []).slice().sort((a, b) =>
      String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
    res.json({ ok: true, total: lista.length, cartoes: lista, meta: data._meta || {} });
  } catch (e) {
    console.error('[catalogo GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.get('/bandeiras', async (req, res) => {
  try {
    const { data } = await ghGetJson(BANDEIRAS_PATH, { bandeiras: [] });
    res.json({ ok: true, bandeiras: data.bandeiras || [] });
  } catch (e) {
    console.error('[bandeiras GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.get('/catalogo-cartoes/:slug', async (req, res) => {
  try {
    const { data } = await ghGetJson(CATALOGO_PATH, { cartoes: [] });
    const cartao = (data.cartoes || []).find(c => c.slug === req.params.slug);
    if (!cartao) return res.status(404).json({ ok: false, erro: 'Cartao nao encontrado.' });

    // Resolve os beneficios herdados da bandeira
    let beneficiosBandeira = [];
    let bandeiraInfo = null;
    const ref = cartao.bandeira_ref || catalogoBandeiraRef(cartao);
    if (ref) {
      const { data: bd } = await ghGetJson(BANDEIRAS_PATH, { bandeiras: [] });
      const b = (bd.bandeiras || []).find(x => x.ref === ref);
      if (b) {
        beneficiosBandeira = b.beneficios || [];
        // O front precisa saber se o catalogo e fixo ou de escolha (Elo Flex)
        // para nao dar a entender que o cliente tem todos os itens da lista.
        bandeiraInfo = {
          ref: b.ref, bandeira: b.bandeira, categoria: b.categoria,
          modelo: b.modelo || 'fixo', nota: b.nota || null,
          regras: b.regras || [], fonte: b.fonte || null
        };
      }
    }
    res.json({ ok: true, cartao: {
      ...cartao, beneficios_bandeira: beneficiosBandeira, bandeira_info: bandeiraInfo
    } });
  } catch (e) {
    console.error('[catalogo GET slug]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.post('/catalogo-cartoes', async (req, res) => {
  try {
    const entrada = req.body && req.body.cartao;
    if (!entrada || !entrada.nome) {
      return res.status(400).json({ ok: false, erro: 'Campo obrigatorio: cartao.nome' });
    }
    const cartao = cartoesSanitizar({ ...entrada, slug: entrada.slug || cartoesSlugify(entrada.nome) });

    // SHA sempre fresco, imediatamente antes do PUT
    const { data, sha } = await ghGetJson(CATALOGO_PATH, { _meta: {}, cartoes: [] });
    const lista = data.cartoes || [];
    // Casar tambem por nome normalizado: o mesmo produto escrito de dois jeitos
    // ("C6 Carbon" e "C6 Carbon Mastercard Black") gerava slugs diferentes e duplicava.
    let idx = lista.findIndex(c => c.slug === cartao.slug);
    if (idx < 0) idx = lista.findIndex(c => catalogoMesmoCartao(c, cartao));
    if (idx >= 0) cartao.slug = lista[idx].slug;
    if (idx >= 0) lista[idx] = { ...lista[idx], ...cartao };
    else lista.push(cartao);

    lista.sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR'));
    data.cartoes = lista;
    data._meta = { ...(data._meta || {}), total: lista.length, atualizado_em: new Date().toISOString().slice(0, 10) };

    await ghPutJson(CATALOGO_PATH, data, sha, `catalogo: ${idx >= 0 ? 'atualiza' : 'adiciona'} ${cartao.slug}`);
    // Devolve a lista ja atualizada: ler de volta do GitHub logo apos o PUT
    // pode retornar conteudo em cache e a tela ficaria sem o cartao recem-salvo.
    res.json({ ok: true, cartao, novo: idx < 0, total: lista.length, cartoes: lista });
  } catch (e) {
    console.error('[catalogo POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

app.delete('/catalogo-cartoes/:slug', async (req, res) => {
  try {
    const { data, sha } = await ghGetJson(CATALOGO_PATH, { _meta: {}, cartoes: [] });
    const lista = data.cartoes || [];
    const restante = lista.filter(c => c.slug !== req.params.slug);
    if (restante.length === lista.length) {
      return res.status(404).json({ ok: false, erro: 'Cartao nao encontrado.' });
    }
    data.cartoes = restante;
    data._meta = { ...(data._meta || {}), total: restante.length, atualizado_em: new Date().toISOString().slice(0, 10) };
    await ghPutJson(CATALOGO_PATH, data, sha, `catalogo: remove ${req.params.slug}`);
    res.json({ ok: true, total: restante.length });
  } catch (e) {
    console.error('[catalogo DELETE]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// ── Analise editorial: vantagens e desvantagens derivadas dos fatos apurados ──
// Nao consulta a web. Opina apenas sobre o que ja esta na base, para nao
// introduzir informacao sem procedencia por via indireta.
app.post('/catalogo-cartoes/analisar', async (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY nao configurada.' });
  const slug = (req.body && req.body.slug || '').trim();
  if (!slug) return res.status(400).json({ ok: false, erro: 'Campo obrigatorio: slug' });

  let cartao;
  try {
    const { data } = await ghGetJson(CATALOGO_PATH, { cartoes: [] });
    cartao = (data.cartoes || []).find(c => c.slug === slug);
  } catch (e) { return res.status(500).json({ ok: false, erro: e.message }); }
  if (!cartao) return res.status(404).json({ ok: false, erro: 'Cartao nao encontrado.' });

  const systemPrompt = `Voce analisa cartoes de credito para viajantes brasileiros que acumulam milhas.
Recebe a ficha tecnica JA VERIFICADA de um cartao e deve apontar vantagens e desvantagens.

REGRAS:
- Baseie-se EXCLUSIVAMENTE nos dados do JSON recebido. Nao use conhecimento externo nem invente numeros.
- Campos null significam "nao apurado". NUNCA trate null como zero, gratuito ou inexistente.
- Se a ausencia de um dado for relevante para a decisao, isso pode virar uma desvantagem, mas descrita como falta de transparencia, nao como valor ruim.
- Cada item deve ser uma frase curta e concreta, citando o numero quando houver.
- 3 a 5 vantagens e 2 a 4 desvantagens. Nao force: se nao houver base, devolva menos itens.

Responda SOMENTE com JSON: {"vantagens":["..."],"desvantagens":["..."]}`;

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6', max_tokens: 2048, system: systemPrompt,
    messages: [{ role: 'user', content: JSON.stringify(cartao) }]
  });
  // Uma resposta so. apiReq.destroy() dispara 'error', que antes tentava
  // responder de novo e derrubava o processo com ERR_HTTP_HEADERS_SENT.
  let respondido = false;
  const responder = (payload, status) => {
    if (respondido || res.headersSent) return;
    respondido = true;
    res.status(status || 200).json(payload);
  };
  const https = require('https');
  const options = { hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bodyPayload),
               'x-api-key': ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' } };

  const apiReq = https.request(options, (apiRes) => {
    let buf = '';
    apiRes.on('data', d => buf += d);
    apiRes.on('end', () => {
      try {
        const parsed = JSON.parse(buf);
        if (parsed.error) return responder({ ok: false, erro: parsed.error.message });
        const raw = (parsed.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n')
                      .replace(/```json|```/g, '').trim();
        const m = raw.match(/\{[\s\S]*\}/);
        if (!m) return responder({ ok: false, erro: 'IA nao retornou JSON.' });
        const a = JSON.parse(m[0]);
        responder({ ok: true, analise: { origem: 'editorial',
          gerada_em: new Date().toISOString().slice(0, 10),
          vantagens: a.vantagens || [], desvantagens: a.desvantagens || [] } });
      } catch (e) { responder({ ok: false, erro: 'Erro ao processar resposta da IA.' }); }
    });
  });
  apiReq.on('error', e => responder({ ok: false, erro: 'Falha de rede: ' + e.message }, 502));
  apiReq.setTimeout(150000, () => {
    responder({ ok: false, erro: 'Timeout na analise (150s).' });
    apiReq.destroy();
  });
  apiReq.write(bodyPayload); apiReq.end();
});

// ── Extrator: recebe apenas o NOME do cartao e busca o dado na fonte oficial ──
app.post('/catalogo-cartoes/extrair', (req, res) => {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ ok: false, erro: 'ANTHROPIC_API_KEY nao configurada no servidor.' });
  }
  const nome = (req.body && req.body.nome || '').trim();
  if (!nome) return res.status(400).json({ ok: false, erro: 'Campo obrigatorio: nome' });

  try {
  const systemPrompt = `Voce e um curador de dados de cartoes de credito brasileiros. Recebe o NOME de um cartao e deve pesquisar na web para preencher uma ficha tecnica.

REGRA ABSOLUTA DE PROCEDENCIA:
Use EXCLUSIVAMENTE paginas do proprio banco emissor ou da bandeira (dominios oficiais: caixa.gov.br, bb.com.br, itau.com.br, bradesco.com.br, santander.com.br, nubank.com.br, c6bank.com.br, bancointer.com.br, xpi.com.br, btgpactual.com, sicredi.com.br, sicoob.com.br, brb.com.br, visa.com.br, mastercard.com.br, elo.com.br, americanexpress.com).
NUNCA use blogs, portais de comparacao, agregadores, sites de noticias ou canais de milhas. Eles frequentemente publicam valores desatualizados.
Para CADA campo preenchido voce DEVE informar em "procedencia" a URL oficial de onde leu o valor. Use como chave o NOME EXATO do campo (ex: "pontos", "salas_vip"), nunca subcampos como "pontos.nacional". O valor deve ser SO a URL, sem citacao ou comentario anexado. Campo sem procedencia sera descartado pelo servidor.\nSe um dado nao aparecer em fonte oficial, deixe o campo como null e liste o nome do campo em campos_pendentes. NUNCA infira, estime ou complete por conhecimento previo. Campo vazio e melhor que campo errado.
Priorize, quando existirem: pagina do produto, tabela de tarifas e contrato/regulamento do programa de pontos.

Responda SOMENTE com JSON valido, sem markdown, nesta estrutura:
{
  "slug": "kebab-case",
  "nome": "", "emissor": "", "bandeira": "", "categoria": "",
  "anuidade": null, "anuidade_parcelas": null,
  "isencao": { "tipo": null, "valor": null, "regra": null },
  "renda_minima": null, "requisito_acesso": null, "adicionais_gratis": null,
  "pontos": { "nacional": null, "internacional": null, "unidade": "pts/USD", "observacao": null },
  "cashback": null,
  "programa_proprio": null, "transfere_para": [],
  "spread": null, "iof": null, "validade_pontos": null,
  "salas_vip": [ { "programa": "", "regra": "" } ],
  "beneficios_banco": [ { "titulo": "", "descricao": "" } ],
  "link_solicitacao": "", "fontes": ["URLs oficiais efetivamente consultadas"],
  "campos_pendentes": [], "nota_curadoria": "",\n  "procedencia": { "nome_exato_do_campo": "URL oficial pura, sem citacao anexada" },
  "vigencia_ate": null
}

Use vigencia_ate (AAAA-MM-DD) quando algum beneficio for promocional com prazo.`;

  const bodyPayload = JSON.stringify({
    model: 'claude-sonnet-4-6',
    max_tokens: 4096,
    system: systemPrompt,
    tools: [{
      type: 'web_search_20250305',
      name: 'web_search',
      max_uses: 6,
      allowed_domains: CARTOES_DOMINIOS_OFICIAIS
    }],
    messages: [{ role: 'user', content: `Pesquise e extraia a ficha tecnica do cartao: ${nome}` }]
  });

  // Uma resposta so. apiReq.destroy() dispara 'error', que antes tentava
  // responder de novo e derrubava o processo com ERR_HTTP_HEADERS_SENT.
  let respondido = false;
  const responder = (payload, status) => {
    if (respondido || res.headersSent) return;
    respondido = true;
    res.status(status || 200).json(payload);
  };
  const https = require('https');
  const options = {
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyPayload),
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    }
  };

  const apiReq = https.request(options, (apiRes) => {
    let buf = '';
    apiRes.on('data', d => buf += d);
    apiRes.on('end', () => {
      try {
        const parsed = JSON.parse(buf);
        if (parsed.error) {
          const tipo = parsed.error.type || '';
          const limite = apiRes.statusCode === 429 || tipo === 'rate_limit_error' ||
                         tipo === 'overloaded_error';
          return responder({ ok: false, erro: parsed.error.message, tipo: tipo,
                             limite: limite, http: apiRes.statusCode }, limite ? 429 : 200);
        }
        const raw = (parsed.content || [])
          .filter(b => b.type === 'text').map(b => b.text).join('\n')
          .replace(/```json|```/g, '').trim();
        const m = raw.match(/\{[\s\S]*\}/);
        if (!m) return responder({ ok: false, erro: 'IA nao retornou JSON.' });

        const bruto = JSON.parse(m[0]);
        bruto.slug = bruto.slug || cartoesSlugify(bruto.nome || nome);
        const cartao = cartoesSanitizar(bruto);
        responder({
          ok: true,
          cartao,
          aviso: cartao.campos_rejeitados
            ? ('Campos sem procedencia oficial foram descartados: ' + cartao.campos_rejeitados.join(', '))
            : null
        });
      } catch (e) {
        console.error('[catalogo/extrair] parse error:', e.message, 'raw:', buf.slice(0, 300));
        responder({ ok: false, erro: 'Erro ao processar resposta da IA.' });
      }
    });
  });
  apiReq.on('error', (e) => { console.error('[catalogo/extrair] req error:', e.message); responder({ ok: false, erro: 'Falha de rede: ' + e.message }, 502); });
  apiReq.setTimeout(170000, () => {
    responder({ ok: false, erro: 'Timeout na extracao (170s). Tente este cartao sozinho.' });
    apiReq.destroy();
  });
  apiReq.write(bodyPayload);
  apiReq.end();
  } catch (e) {
    console.error('[catalogo/extrair] excecao:', (e && e.stack) || e);
    responder({ ok: false, erro: 'Falha no extrator: ' + ((e && e.message) || String(e)) });
  }
});

// ══════════════════════════════════════════════════════════════════════════════


// ── Comissões de afiliados (TSP) ──────────────────────────────────────────────
// Dados coletados diariamente por tudo-sobre-promos/coletar-comissoes.js às 20h
// SP nas três plataformas (Amazon Associados, Mercado Livre, Shopee).
// Substitui a leitura da aba "Comissionamento" do Apps Script no painel.html.
//
// Formato do arquivo: { atualizadoEm, dias: { "YYYY-MM-DD": { amazon|ml|shopee:
// { cliques, vendas, comissao, vendasRev?, comissaoRev? } | null } } }
//
// `vendas`/`comissao` são a FOTO do dia (congelada). `vendasRev`/`comissaoRev`
// só aparecem quando a plataforma revisou o número depois — ML e Shopee revisam
// nos dois sentidos, Amazon não revisa. O front escolhe qual usar.
const COMISSOES_FILE = 'tsp/comissoes-afiliados.json';
const PLATAFORMAS_AFILIADOS = ['amazon', 'ml', 'shopee'];

// ── Planilha de resultados do TSP (Google Apps Script) ───────────────────────
// O painel de gestao lia o Apps Script direto do navegador. Quando o Chrome
// esta logado em mais de uma conta Google, o script.google.com redireciona
// para /u/N/macros/... e a resposta volta 404 — e daí o "Erro: HTTP 404" ao
// abrir a aba Comissao. Buscando pelo servidor nao ha cookie de conta Google,
// redirect de usuario nem CORS: a mesma URL responde 200 sempre.
const TSP_APPS_SCRIPT = process.env.TSP_APPS_SCRIPT ||
  'https://script.google.com/macros/s/AKfycbz4GZg6RMDJuSQmx2naQDMDgMhVZnZ7WKilvm5HbcZ6fsv2lvZexqL4sGr7_3r92e_L/exec';
const TSP_PLANILHA_ABAS = ['comissionamento', 'trafego'];
const TSP_PLANILHA_TTL = 5 * 60 * 1000;
const _tspPlanilhaCache = new Map(); // aba -> { csv, em }

// O /exec responde 302 para script.googleusercontent.com. Deixar o node-fetch
// seguir sozinho devolve, a partir do IP do Railway, uma pagina de erro 404 do
// Google — o mesmo pedido feito com cabecalhos de navegador na URL final volta
// 200. Entao o salto e dado a mao: le o Location e refaz o GET como browser.
const TSP_CABECALHO_BROWSER = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'text/csv,text/plain,text/html;q=0.9,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
  'Cache-Control': 'no-cache',
};

async function buscarCsvAppsScript(aba) {
  let url = `${TSP_APPS_SCRIPT}?sheet=${encodeURIComponent(aba)}`;
  for (let salto = 0; salto < 4; salto++) {
    const r = await fetch(url, {
      redirect: 'manual',
      headers: TSP_CABECALHO_BROWSER,
      timeout: 25000,
    });
    if (r.status >= 300 && r.status < 400) {
      const destino = r.headers.get('location');
      if (!destino) throw new Error(`Apps Script devolveu ${r.status} sem Location`);
      url = new URL(destino, url).toString();
      continue;
    }
    const corpo = await r.text();
    if (!r.ok) throw new Error(`Apps Script respondeu ${r.status}`);
    return corpo;
  }
  throw new Error('Apps Script encadeou redirects demais');
}

// GET /tsp/planilha?sheet=comissionamento|trafego[&recarregar=1]
// Devolve o CSV cru, do mesmo jeito que o Apps Script devolve.
app.get('/tsp/planilha', async (req, res) => {
  const aba = String(req.query.sheet || '').toLowerCase().trim();
  if (!TSP_PLANILHA_ABAS.includes(aba)) {
    return res.status(400).json({ ok: false, erro: `sheet deve ser uma de: ${TSP_PLANILHA_ABAS.join(', ')}` });
  }

  const cache = _tspPlanilhaCache.get(aba);
  if (req.query.recarregar !== '1' && cache && (Date.now() - cache.em) < TSP_PLANILHA_TTL) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Cdv-Cache', 'hit');
    return res.send(cache.csv);
  }

  try {
    const csv = await buscarCsvAppsScript(aba);
    if (csv.length < 10 || /not found/i.test(csv)) {
      return res.status(502).json({ ok: false, erro: `Aba nao encontrada na planilha: ${aba}` });
    }
    _tspPlanilhaCache.set(aba, { csv, em: Date.now() });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('X-Cdv-Cache', 'miss');
    res.send(csv);
  } catch (e) {
    // Google fora do ar ou recusando o salto: servir a ultima copia e melhor que
    // quebrar a aba. Vale para qualquer falha, inclusive 404 no conteudo.
    if (cache) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('X-Cdv-Cache', 'stale');
      return res.send(cache.csv);
    }
    console.error('[tsp/planilha]', e.message);
    res.status(502).json({ ok: false, erro: e.message });
  }
});

// GET /afiliados/comissoes?de=YYYY-MM-DD&ate=YYYY-MM-DD&plataforma=ml
// Sem parâmetros devolve tudo. `de`/`ate` são inclusivos.
app.get('/afiliados/comissoes', async (req, res) => {
  try {
    const { data } = await ghGetJson(COMISSOES_FILE, { dias: {} });
    const dias = data.dias || {};
    const { de, ate, plataforma } = req.query;

    const valida = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
    if ((de && !valida(de)) || (ate && !valida(ate))) {
      return res.status(400).json({ ok: false, erro: 'de/ate devem estar em YYYY-MM-DD' });
    }
    if (plataforma && !PLATAFORMAS_AFILIADOS.includes(plataforma)) {
      return res.status(400).json({ ok: false, erro: `plataforma deve ser uma de: ${PLATAFORMAS_AFILIADOS.join(', ')}` });
    }

    const saida = {};
    for (const dia of Object.keys(dias).sort()) {
      if (de && dia < de) continue;
      if (ate && dia > ate) continue;
      saida[dia] = plataforma ? { [plataforma]: dias[dia]?.[plataforma] ?? null } : dias[dia];
    }

    res.json({ ok: true, atualizadoEm: data.atualizadoEm || null, total: Object.keys(saida).length, dias: saida });
  } catch (e) {
    console.error('[afiliados/comissoes GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /afiliados/descobertas?loja=&tipo=&q=&limite=
// Produtos que o publico comprou e que NAO sao disparo nosso: venda indireta
// (entrou pelo link e levou outra coisa) ou item ainda fora da base. Alimenta a
// aba Descobertas do painel de gestao. So leitura: quem grava e o coletor.
const DESCOBERTAS_FILE = 'tsp/vendas-descobertas.json';

// Historico permanente de vendas por produto e por dia, de todas as lojas
// (tudo-sobre-promos/desempenho.js -> acumularHistorico). Com ?periodo= a rota
// deixa de ler a foto da janela de revisao e agrega o historico no recorte
// pedido: 7/15/30/90 dias ou 'tudo'. Cache curto: o arquivo so muda 2x ao dia.
const HISTORICO_VENDAS_FILE = 'tsp/vendas-historico.json';
let _histVendasCache = { em: 0, dados: null };

async function lerHistoricoVendas() {
  if (_histVendasCache.dados && Date.now() - _histVendasCache.em < 60000) return _histVendasCache.dados;
  const { data } = await ghGetJson(HISTORICO_VENDAS_FILE, { produtos: {}, dias: {} });
  _histVendasCache = { em: Date.now(), dados: data || { produtos: {}, dias: {} } };
  return _histVendasCache.dados;
}

function diaSP(offsetDias) {
  const d = new Date(Date.now() - 3 * 3600000 - offsetDias * 86400000);
  return d.toISOString().slice(0, 10);
}

async function descobertasDoHistorico(periodo, foto) {
  const hist = await lerHistoricoVendas();
  const dias = Object.keys(hist.dias || {}).sort();
  const ate = diaSP(1);
  const n = parseInt(periodo, 10);
  const de = periodo === 'tudo' || !n ? (dias[0] || ate) : diaSP(n);

  // Origem por link (so a Shopee entrega) continua vindo da foto da janela.
  const origensFoto = {};
  for (const x of (foto && foto.itens) || []) {
    if (x.origens && x.origens.length) origensFoto[(x.loja || '') + '|' + (x.id || '')] = x.origens;
  }

  const acc = {};
  for (const dia of dias) {
    if (dia < de || dia > ate) continue;
    for (const [chave, r] of Object.entries(hist.dias[dia])) {
      const a = acc[chave] || (acc[chave] = { unidades: 0, vendas: 0, comissao: 0, diretas: 0, indiretas: 0,
        diasComVenda: 0, primeiraVenda: dia, ultimaVenda: dia });
      a.unidades += r.u || 0;
      a.vendas = Math.round((a.vendas + (r.v || 0)) * 100) / 100;
      a.comissao = Math.round((a.comissao + (r.c || 0)) * 100) / 100;
      a.diretas += r.d || 0;
      a.indiretas += r.i || 0;
      a.diasComVenda += 1;
      a.ultimaVenda = dia;
    }
  }

  const itens = Object.entries(acc).map(([chave, a]) => {
    const p = (hist.produtos || {})[chave] || {};
    const loja = p.loja || chave.split('|')[0];
    const tipo = a.diretas && !a.indiretas ? 'direta' : (!a.diretas && a.indiretas ? 'indireta' : 'mista');
    return {
      loja, id: p.id || null, tipo, nome: p.nome || '', categoria: p.categoria || '',
      vendedor: p.vendedor || '', link: p.link || '',
      ...a, ocorrencias: a.diasComVenda,
      origens: origensFoto[loja + '|' + (p.id || '')] || [],
    };
  }).sort((x, y) => y.comissao - x.comissao);

  return { itens, janela: { de, ate }, inicioPorLoja: hist.inicioPorLoja || {}, historicoAtualizadoEm: hist.atualizadoEm || null };
}

app.get('/afiliados/descobertas', async (req, res) => {
  try {
    const { data } = await ghGetJson(DESCOBERTAS_FILE, { itens: [] });
    if (req.query.periodo) return await responderDescobertasHistorico(req, res, data);
    let itens = Array.isArray(data.itens) ? data.itens : [];

    const { loja, tipo, q } = req.query;
    if (loja) itens = itens.filter((x) => String(x.loja || '').toLowerCase() === String(loja).toLowerCase());
    if (tipo) itens = itens.filter((x) => String(x.tipo || '') === String(tipo));
    if (q) {
      const termo = String(q).toLowerCase();
      itens = itens.filter((x) => (String(x.nome || '') + ' ' + String(x.categoria || '')).toLowerCase().includes(termo));
    }

    // Agregado por categoria: e a leitura que responde "o que vender depois".
    const categorias = {};
    for (const x of itens) {
      const k = x.categoria || '(sem categoria)';
      const g = (categorias[k] = categorias[k] || { produtos: 0, unidades: 0, vendas: 0, comissao: 0 });
      g.produtos += 1;
      g.unidades += Number(x.unidades) || 0;
      g.vendas = Math.round((g.vendas + (Number(x.vendas) || 0)) * 100) / 100;
      g.comissao = Math.round((g.comissao + (Number(x.comissao) || 0)) * 100) / 100;
    }

    const limite = Math.min(parseInt(req.query.limite, 10) || 500, 2000);
    res.json({
      ok: true,
      atualizadoEm: data.atualizadoEm || null,
      janela: data.janela || null,
      totais: data.totais || null,
      porLoja: data.porLoja || null,
      categorias,
      total: itens.length,
      itens: itens.slice(0, limite),
    });
  } catch (e) {
    console.error('[afiliados/descobertas GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

async function responderDescobertasHistorico(req, res, foto) {
  const h = await descobertasDoHistorico(String(req.query.periodo), foto);
  let itens = h.itens;
  const { loja, tipo, q } = req.query;
  if (loja) itens = itens.filter((x) => String(x.loja || '').toLowerCase() === String(loja).toLowerCase());
  if (tipo === 'direta') itens = itens.filter((x) => x.diretas > 0);
  else if (tipo === 'indireta') itens = itens.filter((x) => x.indiretas > 0);
  if (q) {
    const termo = String(q).toLowerCase();
    itens = itens.filter((x) => (String(x.nome || '') + ' ' + String(x.categoria || '')).toLowerCase().includes(termo));
  }

  const r2 = (v) => Math.round(v * 100) / 100;
  const categorias = {}, porLoja = {};
  const totais = { unidades: 0, vendas: 0, comissao: 0, diretas: 0, indiretas: 0 };
  for (const x of itens) {
    const k = x.categoria || '(sem categoria)';
    const g = (categorias[k] = categorias[k] || { produtos: 0, unidades: 0, vendas: 0, comissao: 0 });
    g.produtos += 1; g.unidades += x.unidades; g.vendas = r2(g.vendas + x.vendas); g.comissao = r2(g.comissao + x.comissao);
    const l = (porLoja[x.loja] = porLoja[x.loja] || { produtos: 0, unidades: 0, vendas: 0, comissao: 0, diretas: 0, indiretas: 0 });
    l.produtos += 1; l.unidades += x.unidades; l.vendas = r2(l.vendas + x.vendas); l.comissao = r2(l.comissao + x.comissao);
    l.diretas += x.diretas; l.indiretas += x.indiretas;
    totais.unidades += x.unidades; totais.vendas = r2(totais.vendas + x.vendas); totais.comissao = r2(totais.comissao + x.comissao);
    totais.diretas += x.diretas; totais.indiretas += x.indiretas;
  }
  // Loja cujo historico comeca depois do inicio do recorte: o total dela no
  // periodo esta incompleto, e o painel precisa dizer isso.
  for (const [nome, l] of Object.entries(porLoja)) {
    const ini = h.inicioPorLoja[nome];
    if (ini && ini > h.janela.de) l.historicoDesde = ini;
  }

  const limite = Math.min(parseInt(req.query.limite, 10) || 500, 2000);
  res.json({
    ok: true, fonte: 'historico', periodo: String(req.query.periodo),
    atualizadoEm: h.historicoAtualizadoEm, janela: h.janela, inicioPorLoja: h.inicioPorLoja,
    totais, porLoja, categorias, total: itens.length, itens: itens.slice(0, limite),
  });
}

// ── Rastreio de links divulgados (TSP) ──────────────────────────────────────
// GET /afiliados/rastreio?de=&ate=&loja=&q=&limite=
// Cruza o ledger de atribuicoes (tsp/rastreio.json — o que foi disparado, em que
// dia e com qual ref: tag da Amazon, subId do ML/Shopee, clickRef da Awin) com o
// resultado por produto (tsp/desempenho-produtos.json — cliques, pedidos, venda
// e comissao que o coletor diario conseguiu casar com aquela ref).
//
// Recorte de data: o filtro de/ate vale para o DISPARO. O resultado devolvido em
// cada item e o acumulado que o coletor consolidou para o produto, nao o recorte
// do periodo — a serie diaria (dias) so existe a partir de 2026-08-15 e nem toda
// loja publica clique por dia. `serie` devolve o que ha de diario para o grafico.
//
// So leitura: o ledger e escrito pelo baileys-server no disparo e o desempenho
// por tudo-sobre-promos/desempenho.js na coleta das 01h30 e 20h.
const RASTREIO_FILE   = 'tsp/rastreio.json';
const DESEMPENHO_FILE = 'tsp/desempenho-produtos.json';

// Mesma chave de desempenho.js — mudar aqui sem mudar la quebra o cruzamento.
function chaveProdutoTsp(loja, asin) {
  return String(loja || '').toLowerCase().replace(/[^a-z]/g, '') + ':' + asin;
}

app.get('/afiliados/rastreio', async (req, res) => {
  try {
    const [rast, desemp] = await Promise.all([
      ghGetJson(RASTREIO_FILE, { atribuicoes: [], pool: [] }),
      ghGetJson(DESEMPENHO_FILE, { produtos: {}, dias: {} }),
    ]);
    const atribuicoes = Array.isArray(rast.data.atribuicoes) ? rast.data.atribuicoes : [];
    const produtos = desemp.data.produtos || {};
    const dias = desemp.data.dias || {};

    const { de, ate, loja, q } = req.query;
    let base = atribuicoes;
    if (de)  base = base.filter((a) => String(a.data || '') >= String(de));
    if (ate) base = base.filter((a) => String(a.data || '') <= String(ate));
    if (loja) base = base.filter((a) => String(a.loja || '').toLowerCase() === String(loja).toLowerCase());
    if (q) {
      const t = String(q).toLowerCase();
      base = base.filter((a) => (String(a.nome || '') + ' ' + String(a.ref || '') + ' ' + String(a.asin || ''))
        .toLowerCase().includes(t));
    }

    // Um produto pode ter sido disparado mais de uma vez, cada disparo com sua
    // ref. Agrupar por produto e o que permite ler "quanto rendeu o que mandei".
    const mapa = new Map();
    for (const a of base) {
      const chave = chaveProdutoTsp(a.loja, a.asin);
      const it = mapa.get(chave) || {
        chave, loja: a.loja || '', asin: a.asin || '', nome: a.nome || '',
        refs: [], disparos: 0, primeiroDisparo: '', ultimoDisparo: '', preco: null, datas: [],
      };
      it.disparos += 1;
      if (a.ref && !it.refs.includes(a.ref)) it.refs.push(a.ref);
      if (a.data && !it.datas.includes(a.data)) it.datas.push(a.data);
      if (!it.primeiroDisparo || (a.data || '') < it.primeiroDisparo) it.primeiroDisparo = a.data || '';
      if (!it.ultimoDisparo || (a.data || '') >= it.ultimoDisparo) {
        it.ultimoDisparo = a.data || '';
        if (a.nome) it.nome = a.nome;               // o nome mais recente e o que vale
        if (a.preco != null) it.preco = Number(a.preco) || null;
      }
      mapa.set(chave, it);
    }

    const itens = [...mapa.values()].map((it) => {
      const d = produtos[it.chave] || null;
      const cliques  = Number(d && d.cliques)  || 0;
      const pedidos  = Number(d && d.pedidos)  || 0;
      const vendas   = Math.round((Number(d && d.vendas)   || 0) * 100) / 100;
      const comissao = Math.round((Number(d && d.comissao) || 0) * 100) / 100;
      it.datas.sort();
      return {
        ...it,
        cliques, pedidos, vendas, comissao,
        // Conversao so faz sentido onde a loja publica clique por ref: Amazon e
        // Shopee. ML e Awin entram com pedido/comissao e clique 0 — mostrar 0%
        // ali seria mentira, entao vai null e o painel escreve "—".
        conversao: cliques > 0 ? Math.round((pedidos / cliques) * 1000) / 10 : null,
        comissaoPorDisparo: it.disparos > 0 ? Math.round((comissao / it.disparos) * 100) / 100 : 0,
        temRetorno: Boolean(cliques || pedidos || vendas || comissao),
      };
    });

    const ordem = String(req.query.ordem || 'comissao');
    itens.sort((a, b) => (Number(b[ordem]) || 0) - (Number(a[ordem]) || 0)
      || String(b.ultimoDisparo).localeCompare(String(a.ultimoDisparo)));

    // Serie diaria: so os produtos que sobreviveram ao filtro, para o grafico
    // bater com a lista.
    const serie = {};
    for (const dia of Object.keys(dias)) {
      if (de && dia < String(de)) continue;
      if (ate && dia > String(ate)) continue;
      for (const [chave, v] of Object.entries(dias[dia] || {})) {
        if (!mapa.has(chave)) continue;
        const s = (serie[dia] = serie[dia] || { cliques: 0, pedidos: 0, vendas: 0, comissao: 0 });
        s.cliques  += Number(v.cliques)  || 0;
        s.pedidos  += Number(v.pedidos)  || 0;
        s.vendas   = Math.round((s.vendas   + (Number(v.vendas)   || 0)) * 100) / 100;
        s.comissao = Math.round((s.comissao + (Number(v.comissao) || 0)) * 100) / 100;
      }
    }

    const porLoja = {};
    const totais = { produtos: 0, disparos: 0, cliques: 0, pedidos: 0, vendas: 0, comissao: 0, semRetorno: 0 };
    for (const x of itens) {
      const k = x.loja || 'Sem loja';
      const g = (porLoja[k] = porLoja[k] || { produtos: 0, disparos: 0, cliques: 0, pedidos: 0, vendas: 0, comissao: 0 });
      g.produtos += 1; g.disparos += x.disparos; g.cliques += x.cliques; g.pedidos += x.pedidos;
      g.vendas = Math.round((g.vendas + x.vendas) * 100) / 100;
      g.comissao = Math.round((g.comissao + x.comissao) * 100) / 100;
      totais.produtos += 1; totais.disparos += x.disparos; totais.cliques += x.cliques; totais.pedidos += x.pedidos;
      totais.vendas = Math.round((totais.vendas + x.vendas) * 100) / 100;
      totais.comissao = Math.round((totais.comissao + x.comissao) * 100) / 100;
      if (!x.temRetorno) totais.semRetorno += 1;
    }

    // Lojas do periodo inteiro (sem o filtro de loja) para o select nao perder
    // opcao depois que o usuario escolhe uma.
    const lojas = [...new Set(atribuicoes.map((a) => a.loja).filter(Boolean))]
      .sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'));

    const limite = Math.min(parseInt(req.query.limite, 10) || 500, 3000);
    res.json({
      ok: true,
      atualizadoEm: rast.data.atualizadoEm || null,
      desempenhoAtualizadoEm: desemp.data.atualizadoEm || null,
      poolTamanho: Array.isArray(rast.data.pool) ? rast.data.pool.length : 0,
      atribuicoesTotal: atribuicoes.length,
      lojas, totais, porLoja, serie,
      total: itens.length,
      itens: itens.slice(0, limite),
    });
  } catch (e) {
    console.error('[afiliados/rastreio GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /afiliados/comissoes  { data, plataforma, cliques, vendas, comissao }
// Correção manual pontual. A coleta automática NÃO passa por aqui — ela escreve
// direto no GitHub — então este endpoint sempre sobrescreve a foto, que é o que
// se espera de uma correção feita à mão.
app.post('/afiliados/comissoes', async (req, res) => {
  const { data: dia, plataforma, cliques, vendas, comissao } = req.body || {};

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia || '')) {
    return res.status(400).json({ ok: false, erro: 'data obrigatória em YYYY-MM-DD' });
  }
  if (!PLATAFORMAS_AFILIADOS.includes(plataforma)) {
    return res.status(400).json({ ok: false, erro: `plataforma deve ser uma de: ${PLATAFORMAS_AFILIADOS.join(', ')}` });
  }
  const numOuNulo = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  const valores = { cliques: numOuNulo(cliques), vendas: numOuNulo(vendas), comissao: numOuNulo(comissao) };
  if (Object.values(valores).some((v) => v !== null && !Number.isFinite(v))) {
    return res.status(400).json({ ok: false, erro: 'cliques/vendas/comissao devem ser numéricos ou nulos' });
  }

  // 409 = outra escrita venceu a corrida. O coletor grava no mesmo arquivo às
  // 20h; sem retry uma correção feita nesse minuto se perderia.
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      const { data: arquivo, sha } = await ghGetJson(COMISSOES_FILE, { dias: {} });
      arquivo.dias = arquivo.dias || {};
      arquivo.dias[dia] = arquivo.dias[dia] || {};
      arquivo.dias[dia][plataforma] = valores;
      arquivo.dias = Object.fromEntries(Object.keys(arquivo.dias).sort().map((k) => [k, arquivo.dias[k]]));
      arquivo.atualizadoEm = new Date().toISOString();

      await ghPutJson(COMISSOES_FILE, arquivo, sha, `chore: correção manual ${plataforma} ${dia}`);
      return res.json({ ok: true, dia, plataforma, valores });
    } catch (e) {
      if (/409|sha/i.test(e.message) && tentativa < 2) continue;
      console.error('[afiliados/comissoes POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});


// ── CAMPANHAS DE WHATSAPP ────────────────────────────────────────────────────
// campanhas.json fica no repo PRIVADO de dados (ver ARQUIVOS_SENSIVEIS). O
// gerador-cdv nao tem login e o CORS aqui e aberto, entao toda rota deste bloco
// exige o header X-CDV-Op com o valor de CAMPANHAS_KEY. Sem a variavel definida
// no Railway as rotas respondem 503 — falha fechada, de proposito: melhor o
// modulo nao subir do que servir 53 telefones para quem descobrir a URL.
const CAMPANHAS_PATH  = 'campanhas.json';
const CAMPANHAS_VAZIO = { versao: 2, campanhas: [] };

function hashOp(v) {
  return crypto.createHash('sha256').update(String(v || '')).digest();
}
// Comparacao de tamanho fixo: timingSafeEqual joga excecao com buffers de
// tamanhos diferentes, entao compara-se o hash, nao o segredo cru.
function opAutorizado(req, res) {
  const chave = process.env.CAMPANHAS_KEY || '';
  if (!chave) {
    res.status(503).json({ ok: false, erro: 'CAMPANHAS_KEY nao configurada no Railway' });
    return false;
  }
  const enviado = req.headers['x-cdv-op'] || '';
  if (!crypto.timingSafeEqual(hashOp(enviado), hashOp(chave))) {
    res.status(401).json({ ok: false, erro: 'nao autorizado' });
    return false;
  }
  return true;
}

async function lerCampanhas() {
  const { data, sha } = await ghGetJson(CAMPANHAS_PATH, CAMPANHAS_VAZIO);
  const base = (data && Array.isArray(data.campanhas)) ? data : CAMPANHAS_VAZIO;
  return { data: base, sha };
}

// Le, aplica a mutacao e grava. Em 409 (SHA vencido por escrita concorrente)
// refaz a leitura e reaplica — o worker grava a cada envio e o painel tambem
// salva, entao a corrida e real.
const CAMPANHAS_TENTATIVAS = 5;
function ehConflitoSha(e) {
  return /409|sha|conflict|but expected|does not match/i.test(String((e && e.message) || ''));
}
async function mutarCampanhas(msg, fn) {
  let ultimoErro = null;
  for (let tentativa = 0; tentativa < CAMPANHAS_TENTATIVAS; tentativa++) {
    const { data, sha } = await lerCampanhas();
    const resultado = fn(data);
    if (resultado && resultado.abortar) return resultado;
    try {
      await ghPutJson(CAMPANHAS_PATH, data, sha, msg);
      return resultado || { ok: true };
    } catch (e) {
      ultimoErro = e;
      // O GitHub responde o SHA vencido como "is at <x> but expected <y>" — sem
      // "409" nem "sha" no texto. A leitura logo apos uma escrita pode vir com o
      // SHA anterior por alguns segundos: espera um pouco antes de reler.
      if (ehConflitoSha(e) && tentativa < CAMPANHAS_TENTATIVAS - 1) { await new Promise(r => setTimeout(r, 700 * (tentativa + 1))); continue; }
      throw e;
    }
  }
  throw ultimoErro || new Error('falha ao gravar campanhas.json');
}

// GET /campanhas — arquivo inteiro, para o painel
app.get('/campanhas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { data } = await lerCampanhas();
    res.json({ ok: true, data });
  } catch (e) {
    console.error('[campanhas GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /campanhas/ativa — o que o worker do baileys puxa a cada ciclo
app.get('/campanhas/ativa', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  try {
    const { data } = await lerCampanhas();
    const ativa = data.campanhas.find(c => c.status === 'ativa') || null;
    res.json({ ok: true, campanha: ativa });
  } catch (e) {
    console.error('[campanhas/ativa GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// O painel manda o arquivo inteiro, a partir do que ele carregou quando abriu.
// Se o worker enviou mensagens nesse meio-tempo, salvar do painel devolveria os
// contatos para 'fila' e eles receberiam a mensagem DE NOVO. Os campos de
// execucao sao sempre do servidor: o painel edita config, mensagens e publico,
// nunca status. Casa por id + telefone para nao herdar status de outra pessoa
// quando o publico e reimportado.
function preservarStatusContatos(remoto, novo) {
  const CAMPOS = ['status', 'enviadoEm', 'respondidoEm', 'followupEm', 'erro', 'tentativasEnvio', 'respostaTexto'];
  const idx = new Map();
  (remoto.campanhas || []).forEach(c =>
    (c.contatos || []).forEach(ct => idx.set(c.id + '|' + ct.id + '|' + ct.telefone, ct)));
  let preservados = 0;
  (novo.campanhas || []).forEach(c =>
    (c.contatos || []).forEach(ct => {
      const r = idx.get(c.id + '|' + ct.id + '|' + ct.telefone);
      if (!r) return;
      CAMPOS.forEach(k => { ct[k] = r[k]; });
      preservados++;
    }));
  if (preservados) console.log(`[campanhas] ${preservados} status de contato preservado(s)`);
  return novo;
}

// POST /campanhas — grava o arquivo inteiro (edicao pelo painel)
app.post('/campanhas', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const { data } = req.body || {};
  if (!data || !Array.isArray(data.campanhas)) {
    return res.status(400).json({ ok: false, erro: 'data.campanhas deve ser um array' });
  }
  // Duas campanhas ativas significariam dois disparos concorrentes pelo mesmo
  // numero. Barra aqui, nao so na interface.
  if (data.campanhas.filter(c => c.status === 'ativa').length > 1) {
    return res.status(400).json({ ok: false, erro: 'so pode haver uma campanha ativa por vez' });
  }
  for (let tentativa = 0; tentativa < CAMPANHAS_TENTATIVAS; tentativa++) {
    try {
      const { data: remoto, sha } = await lerCampanhas();
      await ghPutJson(CAMPANHAS_PATH, preservarStatusContatos(remoto, data), sha, 'chore: atualiza campanhas');
      return res.json({ ok: true });
    } catch (e) {
      // O GitHub responde o SHA vencido como "is at <x> but expected <y>" — sem
      // "409" nem "sha" no texto. A leitura logo apos uma escrita pode vir com o
      // SHA anterior por alguns segundos: espera um pouco antes de reler.
      if (ehConflitoSha(e) && tentativa < CAMPANHAS_TENTATIVAS - 1) { await new Promise(r => setTimeout(r, 700 * (tentativa + 1))); continue; }
      console.error('[campanhas POST]', e.message);
      return res.status(500).json({ ok: false, erro: e.message });
    }
  }
});

// POST /campanhas/status — iniciar, pausar, retomar, concluir
app.post('/campanhas/status', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const { campanhaId, status } = req.body || {};
  const VALIDOS = ['rascunho', 'ativa', 'pausada', 'concluida'];
  if (!campanhaId || !VALIDOS.includes(status)) {
    return res.status(400).json({ ok: false, erro: 'campanhaId e status (' + VALIDOS.join('|') + ') obrigatorios' });
  }
  try {
    const r = await mutarCampanhas('chore: campanha ' + campanhaId + ' -> ' + status, (d) => {
      const alvo = d.campanhas.find(c => c.id === campanhaId);
      if (!alvo) return { abortar: true, erro: 'campanha nao encontrada' };
      // Ativar sem ninguem na fila deixa o worker girando a vazio e da ao
      // operador a impressao de que disparou. Barra no servidor tambem: o
      // painel pode estar com uma copia velha do publico em memoria.
      if (status === 'ativa' && !(alvo.contatos || []).some(c => c.status === 'fila')) {
        return { abortar: true, status: 409, erro: 'campanha sem contatos na fila' };
      }
      // Ativar uma pausa todas as outras: um socket, um disparo.
      if (status === 'ativa') {
        d.campanhas.forEach(c => { if (c.id !== campanhaId && c.status === 'ativa') c.status = 'pausada'; });
      }
      alvo.status = status;
      return { ok: true, status };
    });
    if (r.abortar) return res.status(r.status || 404).json({ ok: false, erro: r.erro });
    res.json(r);
  } catch (e) {
    console.error('[campanhas/status POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /campanhas/excluir — remove uma campanha inteira
// Nao ha lixeira: o historico de envio da campanha vai junto. Por isso exige o
// nome digitado por extenso e recusa campanha ativa — pausar antes e obrigatorio,
// senao o worker seguiria disparando contra um objeto que sumiu do arquivo.
app.post('/campanhas/excluir', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const { campanhaId, confirmacao } = req.body || {};
  if (!campanhaId) return res.status(400).json({ ok: false, erro: 'campanhaId obrigatorio' });
  try {
    const r = await mutarCampanhas('chore: exclui campanha ' + campanhaId, (d) => {
      const i = d.campanhas.findIndex(c => c.id === campanhaId);
      if (i < 0) return { abortar: true, erro: 'campanha nao encontrada' };
      const alvo = d.campanhas[i];
      if (alvo.status === 'ativa') {
        return { abortar: true, status: 409, erro: 'pause a campanha antes de excluir' };
      }
      if (String(confirmacao || '').trim() !== String(alvo.nome || '').trim()) {
        return { abortar: true, status: 400, erro: 'confirmacao nao confere com o nome da campanha' };
      }
      const enviados = (alvo.contatos || []).filter(c => c.status !== 'fila').length;
      d.campanhas.splice(i, 1);
      return { ok: true, excluida: campanhaId, contatosPerdidos: (alvo.contatos || []).length, historicoPerdido: enviados };
    });
    if (r.abortar) return res.status(r.status || 404).json({ ok: false, erro: r.erro });
    res.json(r);
  } catch (e) {
    console.error('[campanhas/excluir POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// POST /campanhas/contato — escrita cirurgica de um contato so.
// O worker chama isto apos cada envio. Mandar o array inteiro de volta a cada
// envio abriria lost update com o painel aberto do outro lado.
app.post('/campanhas/contato', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const { campanhaId, contatoId, patch } = req.body || {};
  if (!campanhaId || !contatoId || !patch || typeof patch !== 'object') {
    return res.status(400).json({ ok: false, erro: 'campanhaId, contatoId e patch obrigatorios' });
  }
  const CAMPOS = ['status', 'enviadoEm', 'respondidoEm', 'followupEm', 'erro', 'tentativasEnvio', 'obs', 'respostaTexto'];
  try {
    const r = await mutarCampanhas('chore: contato ' + contatoId + ' (' + campanhaId + ')', (d) => {
      const camp = d.campanhas.find(c => c.id === campanhaId);
      if (!camp) return { abortar: true, erro: 'campanha nao encontrada' };
      const ct = (camp.contatos || []).find(x => x.id === contatoId);
      if (!ct) return { abortar: true, erro: 'contato nao encontrado' };
      CAMPOS.forEach(k => { if (k in patch) ct[k] = patch[k]; });
      return { ok: true, contato: ct };
    });
    if (r.abortar) return res.status(404).json({ ok: false, erro: r.erro });
    res.json(r);
  } catch (e) {
    console.error('[campanhas/contato POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// ── MIDIA DAS CAMPANHAS ──────────────────────────────────────────────────────
// As imagens dos blocos NAO vao em base64 dentro do campanhas.json: o arquivo e
// reescrito a cada envio (53 gravacoes por campanha) e carregar 300KB de imagem
// junto incharia o historico do repo sem necessidade. Ficam soltas em
// campanhas-midia/, no mesmo repo privado, e o bloco guarda so o nome.
const CAMPANHAS_MIDIA_DIR = 'campanhas-midia';
const CAMPANHAS_MIDIA_MAX = 3 * 1024 * 1024;
// Audio (bloco de audio da campanha): .ogg/.opus sai como mensagem de voz; o resto como arquivo de audio.
const MIMES_MIDIA = { png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', webp:'image/webp',
  ogg:'audio/ogg', opus:'audio/ogg', m4a:'audio/mp4', mp3:'audio/mpeg', aac:'audio/aac' };

function nomeMidiaSeguro(nome) {
  const limpo = String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9._-]/g, '-').replace(/-+/g, '-');
  return /^[a-z0-9][a-z0-9._-]{0,80}\.(png|jpe?g|webp|ogg|opus|m4a|mp3|aac)$/.test(limpo) ? limpo : null;
}

// POST /campanhas/midia — body { arquivo, base64 }
app.post('/campanhas/midia', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const { arquivo, base64 } = req.body || {};
  const nome = nomeMidiaSeguro(arquivo);
  if (!nome) return res.status(400).json({ ok: false, erro: 'nome de arquivo invalido (use .png, .jpg, .webp, .ogg, .opus, .m4a ou .mp3)' });
  const cru = String(base64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!cru) return res.status(400).json({ ok: false, erro: 'base64 vazio' });
  if (Buffer.from(cru, 'base64').length > CAMPANHAS_MIDIA_MAX) {
    return res.status(413).json({ ok: false, erro: 'arquivo acima de 3MB' });
  }
  const url = `https://api.github.com/repos/${GITHUB_REPO_DADOS}/contents/${CAMPANHAS_MIDIA_DIR}/${nome}`;
  try {
    // SHA fresco imediatamente antes do PUT — o arquivo pode ja existir
    const atual = await fetch(url, { compress: false, headers: ghHeaders(true) });
    const sha = atual.ok ? (await atual.json()).sha : null;
    const body = { message: `chore: midia de campanha ${nome}`, content: cru };
    if (sha) body.sha = sha;
    const r = await fetch(url, { compress: false, method: 'PUT', headers: ghHeaders(), body: JSON.stringify(body) });
    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.message || `status ${r.status}`);
    }
    res.json({ ok: true, arquivo: nome });
  } catch (e) {
    console.error('[campanhas/midia POST]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// GET /campanhas/midia/:arquivo — o worker do baileys busca o buffer daqui
app.get('/campanhas/midia/:arquivo', async (req, res) => {
  if (!opAutorizado(req, res)) return;
  const nome = nomeMidiaSeguro(req.params.arquivo);
  if (!nome) return res.status(400).json({ ok: false, erro: 'nome de arquivo invalido' });
  const url = `https://api.github.com/repos/${GITHUB_REPO_DADOS}/contents/${CAMPANHAS_MIDIA_DIR}/${nome}`;
  try {
    const r = await fetch(url, { compress: false, headers: ghHeaders(true) });
    if (r.status === 404) return res.status(404).json({ ok: false, erro: 'midia nao encontrada' });
    const d = await r.json();
    let b64 = d.content ? String(d.content).replace(/\n/g, '') : '';
    // Arquivo grande volta com encoding:'none' — cai no blob, imutavel e casado com o SHA
    if (!b64 && d.sha) {
      const blob = await fetch(`https://api.github.com/repos/${GITHUB_REPO_DADOS}/git/blobs/${d.sha}`,
        { compress: false, headers: ghHeaders(true) });
      if (blob.ok) b64 = String((await blob.json()).content || '').replace(/\n/g, '');
    }
    if (!b64) return res.status(500).json({ ok: false, erro: 'conteudo vazio' });
    const ext = nome.split('.').pop();
    res.json({ ok: true, arquivo: nome, mime: MIMES_MIDIA[ext] || 'image/png', base64: b64 });
  } catch (e) {
    console.error('[campanhas/midia GET]', e.message);
    res.status(500).json({ ok: false, erro: e.message });
  }
});


// ── Edifício Castanheiras (contas do condomínio) ─────────────────────────────
// O app (davileles.github.io/castanheiras) é estático e público, então não pode
// carregar token nenhum. Antes cada pessoa colava um PAT no navegador; agora o
// acesso é por e-mail: quem está em `acessos` no arquivo de dados entra direto,
// e só o proxy fala com a API do GitHub.
const CASTANHEIRAS_PATH = 'castanheiras/dados.json';
const CASTANHEIRAS_BASE = {
  moradores: [],
  categorias: [],
  regras: [],
  lancamentos: [],
  // Pagamentos feitos do bolso de alguem que o condominio precisa devolver.
  // Ficam fora de `lancamentos` de proposito: as contas sao regime de caixa, e
  // a despesa so existe quando o dinheiro sai da conta.
  reembolsos: [],
  saldoInicial: {},
  acessos: [],
  // Subconjunto de `acessos` que enxerga tudo. Vazio = arquivo anterior a esta
  // separacao, e ai todo mundo que tem acesso e administrador (ninguem fica
  // trancado do lado de fora na migracao).
  admins: [],
  atualizadoEm: null
};

const castEmail = (e) => String(e || '').trim().toLowerCase();

async function castCarregar() {
  const { data, sha } = await ghGetJson(CASTANHEIRAS_PATH, CASTANHEIRAS_BASE);
  return { dados: { ...CASTANHEIRAS_BASE, ...(data || {}) }, sha };
}

function castAutorizado(dados, email) {
  const alvo = castEmail(email);
  if (!alvo) return false;
  return castAcessos(dados).includes(alvo);
}

// As duas listas aceitam string solta ou { email } — arquivos antigos gravavam
// so o endereco.
function castAcessos(dados) {
  return (dados.acessos || []).map(a => castEmail(typeof a === 'string' ? a : a && a.email)).filter(Boolean);
}
function castAdmins(dados) {
  return (dados.admins || []).map(a => castEmail(typeof a === 'string' ? a : a && a.email)).filter(Boolean);
}
function castEhAdmin(dados, email) {
  const alvo = castEmail(email);
  if (!alvo || !castAutorizado(dados, alvo)) return false;
  const admins = castAdmins(dados);
  return admins.length ? admins.includes(alvo) : true;
}

// Versao das contas para quem NAO e administrador. A pagina e estatica e
// publica: esconder coluna no navegador nao esconde nada de quem abre o
// DevTools, entao o que identifica apartamento nao pode sair daqui.
// Os totais sobrevivem — grafico, demonstrativo e saldo continuam corretos —,
// so a autoria some.
function castRedigir(dados) {
  const d = { ...dados };
  d.moradores = [];
  d.lancamentos = (dados.lancamentos || []).map(l => {
    if (/receita/.test(l.tipo || '')) return { ...l, destino: '', descricao: 'Cota condominial', obs: '' };
    if (l.origem === 'reembolso') return { ...l, descricao: 'Restituição de pagamento feito por fora' };
    return l;
  });
  d.reembolsos = (dados.reembolsos || []).map(r => {
    const c = { ...r };
    delete c.apto; delete c.pessoa; delete c.criadoPor;
    return c;
  });
  return d;
}

// A lista de e-mails liberados nunca vai para o navegador nem volta dele: é
// gerida direto no arquivo de dados, para um cliente desatualizado não apagá-la.
function castSemAcessos(dados) {
  const copia = { ...dados };
  delete copia.acessos;
  delete copia.admins;
  return copia;
}

app.get('/castanheiras/login', async (req, res) => {
  const email = castEmail(req.query.email);
  if (!email) return res.status(400).json({ ok: false, erro: 'E-mail obrigatório' });
  try {
    const { dados } = await castCarregar();
    if (!castAutorizado(dados, email)) {
      return res.json({ ok: false, acesso: false, motivo: 'nao_autorizado' });
    }
    res.json({ ok: true, acesso: true, email, admin: castEhAdmin(dados, email) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

app.get('/castanheiras/dados', async (req, res) => {
  const email = castEmail(req.query.email);
  try {
    const { dados } = await castCarregar();
    if (!castAutorizado(dados, email)) {
      return res.status(403).json({ ok: false, erro: 'E-mail sem acesso às contas do condomínio' });
    }
    const admin = castEhAdmin(dados, email);
    const visivel = admin ? dados : castRedigir(dados);
    res.json({ ok: true, admin, dados: castSemAcessos(visivel) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

app.post('/castanheiras/dados', async (req, res) => {
  const email = castEmail(req.body && req.body.email);
  const novo = req.body && req.body.dados;
  const mensagem = (req.body && req.body.mensagem) || 'Atualiza contas do condomínio';
  if (!novo || typeof novo !== 'object') {
    return res.status(400).json({ ok: false, erro: 'Payload sem dados' });
  }
  try {
    // SHA sempre fresco, lido no mesmo instante da gravação: duas abas abertas
    // (ou dois síndicos) invalidam qualquer SHA guardado antes.
    const { dados: atual, sha } = await castCarregar();
    // Precisa ser admin: quem nao e recebe os dados redigidos, e gravar de
    // volta esse payload apagaria moradores e a autoria das cotas.
    if (!castEhAdmin(atual, email)) {
      return res.status(403).json({ ok: false, erro: 'Somente administradores podem alterar as contas' });
    }
    const final = {
      ...castSemAcessos(novo),
      acessos: atual.acessos || [],
      admins: atual.admins || [],
      atualizadoEm: new Date().toISOString(),
      atualizadoPor: email
    };
    await ghPutJson(CASTANHEIRAS_PATH, final, sha, `${mensagem} (${email})`);
    res.json({ ok: true, dados: castSemAcessos(final) });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});


// ── Castanheiras: quem acessa e quem administra ──────────────────────────────
// Fica fora de /castanheiras/dados de proposito: a lista nunca trafega junto
// com as contas, entao um cliente desatualizado nao tem como apaga-la.
app.get('/castanheiras/acessos', async (req, res) => {
  const email = castEmail(req.query.email);
  try {
    const { dados } = await castCarregar();
    if (!castEhAdmin(dados, email)) {
      return res.status(403).json({ ok: false, erro: 'Somente administradores' });
    }
    const lista = castAcessos(dados).map(e => ({ email: e, admin: castEhAdmin(dados, e) }));
    res.json({ ok: true, lista });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});

app.post('/castanheiras/acessos', async (req, res) => {
  const email = castEmail(req.body && req.body.email);
  const bruta = (req.body && req.body.lista) || [];
  if (!Array.isArray(bruta)) return res.status(400).json({ ok: false, erro: 'Lista inválida' });
  try {
    const { dados: atual, sha } = await castCarregar();
    if (!castEhAdmin(atual, email)) {
      return res.status(403).json({ ok: false, erro: 'Somente administradores' });
    }
    const vistos = new Set();
    const lista = [];
    for (const item of bruta) {
      const e = castEmail(typeof item === 'string' ? item : item && item.email);
      if (!e || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || vistos.has(e)) continue;
      vistos.add(e);
      lista.push({ email: e, admin: !!(item && item.admin) });
    }
    if (!lista.length) return res.status(400).json({ ok: false, erro: 'Cadastre ao menos um e-mail' });
    const admins = lista.filter(x => x.admin).map(x => x.email);
    if (!admins.length) return res.status(400).json({ ok: false, erro: 'É preciso ao menos um administrador' });
    // Trava anti-tranca: ninguem tira o proprio acesso de admin. Transferencia
    // de sindico se faz pelo administrador que entra, nao pelo que sai.
    if (!admins.includes(email)) {
      return res.status(400).json({ ok: false, erro: 'Você não pode remover o seu próprio acesso de administrador — peça a outro administrador' });
    }
    const final = {
      ...atual,
      acessos: lista.map(x => x.email),
      admins,
      atualizadoEm: new Date().toISOString(),
      atualizadoPor: email
    };
    await ghPutJson(CASTANHEIRAS_PATH, final, sha, `Atualiza acessos do condomínio (${email})`);
    res.json({ ok: true, lista });
  } catch (err) {
    res.status(500).json({ ok: false, erro: err.message });
  }
});


// Qualquer excecao nao tratada vira JSON, nunca a pagina HTML do Express.
// Sem isso o front recebe '<' e a causa real se perde.
app.use((err, req, res, next) => {
  console.error('[erro nao tratado]', req.method, req.path, (err && err.stack) || err);
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, erro: (err && err.message) || 'Erro interno', rota: req.path });
});

process.on('uncaughtException', (e) => {
  console.error('[uncaughtException] processo seguiu vivo:', (e && e.stack) || e);
});
process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', (e && e.stack) || e);
});

// ── BUSCA DE VOOS — sonda (aba Buscar voos do gestor-cdv e do concierge) ──
// GET /voos/sonda mostra como Azul, LATAM, Smiles e GOL respondem a uma busca feita
// a partir do servidor. Rota fixa (CNF→GRU), sem parâmetro do usuário, resultado
// guardado por 2 min. Lógica em busca-voos.js.
let buscaVoos = null;
try { buscaVoos = require('./busca-voos.js'); } catch (e) { console.error('[busca-voos] não carregou:', e.message); }
app.get('/voos/sonda', async (req, res) => {
  if (!buscaVoos) return res.status(503).json({ ok: false, erro: 'módulo busca-voos indisponível' });
  try {
    res.json(buscaVoos.sondar());
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});

// ── BUSCA DE VOOS — preços ao vivo via ZenRows (etapa de teste, gestor-cdv e concierge) ──
// GET /voos/precos?origem=&destino=&ida=&volta=&adt=&chd=&inf=&cabine=&pagamento=[&novo=1]
// responde na hora com o estado (rodando/pronta) e busca em segundo plano; a página repete
// a consulta. Gasta créditos do ZenRows: exige chave de operador (X-CDV-Op) ou sessão do
// concierge (X-CDV-Auth). GET /voos/precos/bruto[?fonte=] = última captura, para ajustar a leitura.
let buscaPrecos = null;
try { buscaPrecos = require('./busca-voos-precos.js'); } catch (e) { console.error('[busca-voos-precos] não carregou:', e.message); }
function autorizaBuscaVoos(req, res) {
  if (sessaoConciergeValida(req.headers['x-cdv-auth'])) return true;
  if (req.headers['x-cdv-op']) return opAutorizado(req, res);
  res.status(401).json({ ok: false, erro: 'nao autorizado', motivo: 'operador' });
  return false;
}
app.get('/voos/precos', (req, res) => {
  if (!buscaPrecos) return res.status(503).json({ ok: false, erro: 'módulo busca-voos-precos indisponível' });
  if (!autorizaBuscaVoos(req, res)) return;
  try {
    const r = buscaPrecos.buscarPrecos(req.query || {});
    res.status(r.status).json(r.corpo);
  } catch (e) {
    res.status(500).json({ ok: false, erro: e.message });
  }
});
app.get('/voos/precos/bruto', (req, res) => {
  if (!buscaPrecos) return res.status(503).json({ ok: false, erro: 'módulo busca-voos-precos indisponível' });
  if (!autorizaBuscaVoos(req, res)) return;
  res.json({ ok: true, captura: buscaPrecos.capturaBruta(String(req.query.fonte || '')) });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`CDV Proxy rodando na porta ${PORT}`);
});



