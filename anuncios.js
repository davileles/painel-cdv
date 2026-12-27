// ── Anúncios da Meta (anuncios.js, desde 15/12/2026) ─────────────────────────
// Aba "Anúncios" do Gestor CDV (só os anúncios do @davileles) e do painel Tica
// Promos (só os do Tica Promos). A tela é uma só, `anuncios-ui.js`, servida
// daqui para os dois painéis: mudou aqui, muda nos dois.
//
// Dados: `anuncios-meta.json` no repo PRIVADO de dados (ARQUIVOS_SENSIVEIS).
// Não há coleta automática: o Claude lê o Gerenciador de Anúncios e grava o
// arquivo. Este módulo nunca grava `anuncios-meta.json`: as escritas dele são
// só as decisões do Davi na tela (marcas do plano, regras e fila), sempre no
// repo privado. Nada aqui fala com a Meta.
//
//   GET /anuncios/ui.js            código da tela (público, sem nenhum dado)
//   GET /anuncios?painel=cdv       X-CDV-Op (chave de operador)
//   GET /anuncios?painel=tica      X-TSP-Token da operação principal ('tsp')
//                                  Os dois devolvem também `marcas` (id -> marca
//                                  do plano de ação, só do painel pedido) e
//                                  `operacao` {regras, rodada, fila, execucao,
//                                  fichas} (decisões de verba, ver abaixo) e
//                                  `operacao.gestor` (blocos do gestor de tráfego).
//   POST /anuncios/plano           mesma autenticação do GET por painel. JSON
//                                  {painel, id, status, nota}: status a-fazer,
//                                  enviado, aplicado ou descartado; nota até 280
//                                  caracteres. a-fazer sem nota remove a marca.
//                                  Responde {ok, marcas} do painel.
//   POST /anuncios/regras          mesma autenticação. JSON {painel, regras}:
//                                  cortes e passos das sugestões de verba.
//                                  Responde {ok, regras}.
//   POST /anuncios/fila            mesma autenticação. JSON {painel, id,
//                                  decisao: aprovar|recusar|desfazer, nota,
//                                  revisao}. `revisao` = a versão da ficha que
//                                  a tela mostrou (só ids "ficha:"; diferente
//                                  da gravada = 409; desfazer não exige). A
//                                  sugestão é lida no servidor: nenhum valor do
//                                  cliente é usado. Responde {ok, fila}.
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
// Plano de ação (desde 16/12/2026): dois donos, sem escrita concorrente no
// mesmo arquivo. A rotina (dados/anuncios/atualizar.py) grava o catálogo em
// paineis.<painel>.plano de anuncios-meta.json e só LÊ as marcas; este módulo
// grava só as marcas em anuncios/plano-marcas.json =
// {paineis: {tica: {<id>: {status, em, nota}}, cdv: {}}}.
//
// Decisões de verba (desde 22/12/2026): arquivos em `tsp/anuncios/` do
// repo privado, um dono para cada. O prefixo é de propósito: o proxy manda tudo
// o que começa com `tsp/` para o repo privado de dados, sem depender de lista de
// arquivos sensíveis. Fora dele, um arquivo novo cairia no repo PÚBLICO; por isso
// as rotas de regras e fila recusam gravar em qualquer outro caminho.
//   regras.json, fila.json    só este módulo grava
//   rodadas.json              dados/anuncios/rodada.py (Action, após cada leitura)
//   execucao.json             dados/anuncios/executar.py (simulação)
//   fichas.json               dados/anuncios/ficha.py (anúncio novo)
//   gestor.json               dados/anuncios/gestor_painel.py (desde 27/12/2026: o
//                             que o gestor fez, avaliação, públicos), só leitura
// Aprovar só registra a decisão: não existe código que envie algo à Meta.
//
// Cada painel recebe só a parte dele: o outro nunca vai na resposta.

const path = require('path');

const ARQUIVO = 'anuncios-meta.json';
const ARQUIVO_DIARIO = 'anuncios/historico-diario.json';
const ARQUIVO_MAPA = 'anuncios/mapa.json';
const ARQUIVO_MARCAS = 'anuncios/plano-marcas.json';
const STATUS_PLANO = ['a-fazer', 'aplicado', 'descartado', 'enviado'];
const RE_ID_PLANO = /^[a-z0-9:_-]{1,90}$/;
const MAX_NOTA = 280;
const TENTATIVAS_MARCAS = 4;

// Decisões de verba: tudo em tsp/anuncios/ (repo privado), ver o cabeçalho.
const PREFIXO_OPERACAO = 'tsp/anuncios/';
const ARQUIVO_REGRAS = PREFIXO_OPERACAO + 'regras.json';
const ARQUIVO_FILA = PREFIXO_OPERACAO + 'fila.json';
const ARQUIVO_RODADAS = PREFIXO_OPERACAO + 'rodadas.json';
const ARQUIVO_EXECUCAO = PREFIXO_OPERACAO + 'execucao.json';
const ARQUIVO_FICHAS = PREFIXO_OPERACAO + 'fichas.json';
const ARQUIVO_GESTOR = PREFIXO_OPERACAO + 'gestor.json';
const DECISOES = ['aprovar', 'desfazer', 'recusar'];
const RE_ID_FILA = /^(verba|ficha):[a-z0-9:_-]{1,90}$/;
const MAX_FILA = 500;

// ESPELHO de dados/anuncios/regras.py (PADROES, LIMITES, ANULAVEIS e a ordem dos
// cortes): mudou um, muda o outro. tica = custo por entrada; cdv = custo por
// seguidor líquido.
const REGRAS_PADRAO = {
  tica: { meta: 0.70, escalarAte: 0.70, reduzirAcima: 0.80, pausarAcima: 1.00, tetoDiario: null,
    passoPct: 20, diasEntreMudancas: 3, minGasto: 30, minResultados: 100 },
  cdv: { meta: null, escalarAte: null, reduzirAcima: null, pausarAcima: null, tetoDiario: null,
    passoPct: 20, diasEntreMudancas: 3, minGasto: 100, minResultados: 20 },
};
const REGRAS_ANULAVEIS = {
  tica: ['tetoDiario'],
  cdv: ['meta', 'escalarAte', 'reduzirAcima', 'pausarAcima', 'tetoDiario'],
};
const LIMITES_REGRAS = {
  meta: [0.01, 1000, 'Meta de custo'], escalarAte: [0.01, 1000, 'Aumentar até'],
  reduzirAcima: [0.01, 1000, 'Reduzir acima de'], pausarAcima: [0.01, 1000, 'Pausar acima de'],
  tetoDiario: [1, 100000, 'Teto diário'], passoPct: [5, 50, 'Passo de cada mudança'],
  diasEntreMudancas: [1, 14, 'Dias entre mudanças'], minGasto: [0, 10000, 'Gasto mínimo'],
  minResultados: [0, 100000, 'Resultados mínimos'],
};
const REGRAS_INTEIRAS = ['diasEntreMudancas', 'minResultados'];

function ehObjeto(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

// Texto do problema de um conjunto completo de regras, ou ''.
function erroRegras(painel, r) {
  for (const campo of Object.keys(r)) {
    if (!Object.prototype.hasOwnProperty.call(LIMITES_REGRAS, campo)) return 'Campo desconhecido nas regras.';
  }
  for (const [campo, [min, max, rotulo]] of Object.entries(LIMITES_REGRAS)) {
    const v = r[campo];
    if (v === null || v === undefined) {
      if (!REGRAS_ANULAVEIS[painel].includes(campo)) return `Preencha: ${rotulo}.`;
    } else if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      return `${rotulo}: use um valor de ${String(min).replace('.', ',')} a ${max}.`;
    } else if (REGRAS_INTEIRAS.includes(campo) && !Number.isInteger(v)) {
      return `${rotulo}: use um número inteiro.`;
    }
  }
  const ordem = [r.escalarAte, r.reduzirAcima, r.pausarAcima].filter(v => v !== null && v !== undefined);
  if (ordem.some((v, i) => i > 0 && v < ordem[i - 1])) {
    return 'A ordem precisa ser: aumentar até, reduzir acima de, pausar acima de, do menor para o maior.';
  }
  return '';
}
// Regras que valem para o painel: as salvas sobre as padrão; inválidas = padrão.
function regrasEfetivas(painel, data) {
  const salvas = ehObjeto(data) && ehObjeto(data.paineis) ? data.paineis[painel] : null;
  const r = { ...REGRAS_PADRAO[painel], ...(ehObjeto(salvas) ? salvas : {}) };
  return erroRegras(painel, r) ? { ...REGRAS_PADRAO[painel] } : r;
}

const ARQUIVO_UI = path.join(__dirname, 'anuncios-ui.js');
const PAINEIS = ['cdv', 'tica'];
const LISTAS_CDV = ['ex-membros', 'grupos', 'membros'];
const FUSO_MS = -3 * 3600 * 1000;   // America/Sao_Paulo, -03:00 fixo
const TTL_MS = 60 * 1000;

// ISO com o fuso fixo de São Paulo: 2026-12-16T10:00:00-03:00.
function agoraSP() {
  return new Date(Date.now() + FUSO_MS).toISOString().slice(0, 19) + '-03:00';
}

function registrar(app, { ghGetJson, ghPutJson, concNaFila, opAutorizado, tenantDaReq, coletarGruposCdv }) {
  let cache = null;   // { em, data }

  // ── Marcas do plano de ação (anuncios/plano-marcas.json) ───────────────────
  let cacheMarcas = null;   // { em, data }
  function marcasValidas(data) {
    const paineis = data && typeof data === 'object' && data.paineis && typeof data.paineis === 'object' ? data.paineis : {};
    const out = { paineis: {} };
    for (const p of PAINEIS) out.paineis[p] = (paineis[p] && typeof paineis[p] === 'object' && !Array.isArray(paineis[p])) ? paineis[p] : {};
    return out;
  }
  async function lerMarcas() {
    if (cacheMarcas && Date.now() - cacheMarcas.em < TTL_MS) return cacheMarcas.data;
    const { data } = await ghGetJson(ARQUIVO_MARCAS, null);
    const marcas = marcasValidas(data);
    cacheMarcas = { em: Date.now(), data: marcas };
    return marcas;
  }
  function conflito(e) {
    return e && (e.status === 409 || e.status === 422 || /409|422|sha|conflict|expected|does not match/i.test(String(e.message || '')));
  }
  // Relê o arquivo a cada tentativa (SHA fresco) e aplica só a mudança pedida:
  // o que outra aba gravou no meio do caminho não se perde. `mudar(data)` recebe
  // o conteúdo atual (null = arquivo ausente) e devolve o novo.
  // `estrito`: leitura com sha e sem conteúdo é falha, nunca arquivo vazio.
  function gravarJson(arquivo, mudar, mensagem, estrito) {
    const tarefa = async () => {
      let ultimo;
      for (let t = 0; t < TENTATIVAS_MARCAS; t++) {
        const { data, sha } = await ghGetJson(arquivo, null);
        if (estrito) conferirLeitura(arquivo, data, sha);
        const atual = mudar(data);
        try {
          await ghPutJson(arquivo, atual, sha, mensagem);
          return atual;
        } catch (e) {
          ultimo = e;
          if (conflito(e) && t < TENTATIVAS_MARCAS - 1) {
            await new Promise(r => setTimeout(r, 500 * (t + 1)));
            continue;
          }
          throw e;
        }
      }
      throw ultimo;
    };
    return typeof concNaFila === 'function' ? concNaFila(arquivo, tarefa) : tarefa();
  }
  async function gravarMarca(painel, id, marca) {
    cacheMarcas = null;
    const atual = await gravarJson(ARQUIVO_MARCAS, data => {
      const m = marcasValidas(data);
      if (marca) m.paineis[painel][id] = marca;
      else delete m.paineis[painel][id];
      return m;
    }, `chore: plano de ação dos anúncios (${painel}) [skip ci]`);
    cacheMarcas = { em: Date.now(), data: atual };
    return atual;
  }

  // ── Decisões de verba (tsp/anuncios/) ──────────────────────────────────────
  // Arquivo ausente (sem sha) = começa vazio. Com sha e sem conteúdo, ou um
  // arquivo que este processo já viu e agora "sumiu", é falha de leitura: gravar
  // em cima apagaria tudo. E, sem sha, o GitHub recusa trocar arquivo que existe.
  const jaVistos = new Set();
  function conferirLeitura(arquivo, data, sha) {
    if (data) { jaVistos.add(arquivo); return; }
    if (sha || jaVistos.has(arquivo)) throw new Error(`leitura de ${arquivo} falhou`);
  }
  async function lerOperacao(arquivo) {
    const { data, sha } = await ghGetJson(arquivo, null);
    conferirLeitura(arquivo, data, sha);
    return data || null;
  }
  async function gravarOperacao(arquivo, mudar, mensagem) {
    if (!arquivo.startsWith(PREFIXO_OPERACAO) || arquivo.includes('..')) throw new Error('caminho recusado: fora de ' + PREFIXO_OPERACAO);
    delete cacheOperacao[arquivo];
    const atual = await gravarJson(arquivo, mudar, mensagem, true);
    jaVistos.add(arquivo);
    cacheOperacao[arquivo] = { em: Date.now(), data: atual };
    return atual;
  }
  const cacheOperacao = {};   // arquivo -> { em, data }
  async function lerOperacaoCache(arquivo) {
    const c = cacheOperacao[arquivo];
    if (c && Date.now() - c.em < TTL_MS) return c.data;
    const data = await lerOperacao(arquivo);
    cacheOperacao[arquivo] = { em: Date.now(), data };
    return data;
  }
  function itensDe(data, painel) {
    const itens = ehObjeto(data) && Array.isArray(data.itens) ? data.itens : [];
    return itens.filter(x => ehObjeto(x) && x.painel === painel);
  }
  function doPainel(data, painel) {
    return ehObjeto(data) && ehObjeto(data.paineis) ? data.paineis[painel] : null;
  }
  // Extra da tela: a leitura que falhar vira null e o resto segue.
  async function operacaoDoPainel(painel) {
    const [regras, rodadas, fila, execucao, fichas, gestor] = await Promise.all(
      [ARQUIVO_REGRAS, ARQUIVO_RODADAS, ARQUIVO_FILA, ARQUIVO_EXECUCAO, ARQUIVO_FICHAS, ARQUIVO_GESTOR].map(a =>
        lerOperacaoCache(a).then(data => ({ data }), e => { console.error('[anuncios] operação:', e.message); return null; })));
    const rodada = rodadas && doPainel(rodadas.data, painel);
    const exec = execucao && doPainel(execucao.data, painel);
    const gest = gestor && doPainel(gestor.data, painel);
    return {
      regras: regras && regrasEfetivas(painel, regras.data),
      rodada: ehObjeto(rodada) ? { atualizadoEm: rodadas.data.atualizadoEm || null, ...rodada } : null,
      fila: fila && itensDe(fila.data, painel),
      execucao: Array.isArray(exec) ? { modo: execucao.data.modo || null, em: execucao.data.em || null, itens: exec } : null,
      fichas: fichas && itensDe(fichas.data, painel),
      gestor: ehObjeto(gest) ? {
        atualizadoEm: gestor.data.atualizadoEm || null,
        avisos: Array.isArray(gestor.data.avisos) ? gestor.data.avisos : [],
        acoes: gest.acoes || null, avaliacao: gest.avaliacao || null, publicos: gest.publicos || null,
      } : null,
    };
  }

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
      // Marcas são extra: falha na leitura delas não derruba a tela.
      let marcas = {};
      try { marcas = (await lerMarcas()).paineis[painel]; }
      catch (e) { console.error('[anuncios] marcas:', e.message); }
      const operacao = await operacaoDoPainel(painel);
      res.json({ ok: true, atualizadoEm: arq.atualizadoEm || null, fonte: arq.fonte || null, dados, marcas, operacao });
    } catch (e) {
      console.error('[anuncios]', e.message);
      res.status(503).json({ ok: false, erro: 'Os dados dos anúncios não estão disponíveis agora. Tente de novo em instantes.' });
    }
  });

  app.post('/anuncios/plano', async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const painel = String(b.painel || '');
    if (!PAINEIS.includes(painel)) return res.status(400).json({ ok: false, erro: 'Painel inválido. Use cdv ou tica.' });
    try {
      if (painel === 'cdv') { if (!opAutorizado(req, res)) return; }
      else if (!(await ticaAutorizado(req, res))) return;
    } catch (e) {
      console.error('[anuncios/plano] autenticação:', e.message);
      return res.status(503).json({ ok: false, erro: 'Não consegui conferir a sessão agora. Tente de novo em instantes.' });
    }
    const id = typeof b.id === 'string' ? b.id : '';
    if (!RE_ID_PLANO.test(id)) return res.status(400).json({ ok: false, erro: 'Item do plano inválido.' });
    const status = typeof b.status === 'string' ? b.status : '';
    if (!STATUS_PLANO.includes(status)) return res.status(400).json({ ok: false, erro: 'Status inválido. Use a-fazer, enviado, aplicado ou descartado.' });
    if (b.nota != null && typeof b.nota !== 'string') return res.status(400).json({ ok: false, erro: 'A nota precisa ser um texto.' });
    const nota = String(b.nota || '').trim();
    if (nota.length > MAX_NOTA) return res.status(400).json({ ok: false, erro: `A nota pode ter no máximo ${MAX_NOTA} caracteres.` });
    const marca = (status === 'a-fazer' && !nota) ? null : { status, em: agoraSP(), nota };
    try {
      const atual = await gravarMarca(painel, id, marca);
      console.log(`[anuncios/plano] ${painel} ${id} -> ${marca ? status : 'sem marca'}`);
      res.json({ ok: true, marcas: atual.paineis[painel] });
    } catch (e) {
      console.error('[anuncios/plano]', e.message);
      res.status(503).json({ ok: false, erro: 'Não consegui gravar a marcação agora. Tente de novo em instantes.' });
    }
  });

  // Corpo, painel e sessão das rotas de decisão. Já respondeu = null.
  async function entradaDecisao(req, res, rota) {
    res.set('Cache-Control', 'private, no-store');
    const b = ehObjeto(req.body) ? req.body : {};
    const painel = typeof b.painel === 'string' ? b.painel : '';
    if (!PAINEIS.includes(painel)) { res.status(400).json({ ok: false, erro: 'Painel inválido. Use cdv ou tica.' }); return null; }
    try {
      if (painel === 'cdv') { if (!opAutorizado(req, res)) return null; }
      else if (!(await ticaAutorizado(req, res))) return null;
    } catch (e) {
      console.error(`[${rota}] autenticação:`, e.message);
      res.status(503).json({ ok: false, erro: 'Não consegui conferir a sessão agora. Tente de novo em instantes.' });
      return null;
    }
    return { b, painel };
  }
  // Erro com resposta própria (status e texto para a tela).
  function recusa(status, erro) { return Object.assign(new Error(erro), { resposta: { status, erro } }); }
  function responderFalha(res, rota, e, texto) {
    if (e.resposta) return res.status(e.resposta.status).json({ ok: false, erro: e.resposta.erro });
    console.error(`[${rota}]`, e.message);
    res.status(503).json({ ok: false, erro: texto });
  }

  app.post('/anuncios/regras', async (req, res) => {
    const ent = await entradaDecisao(req, res, 'anuncios/regras');
    if (!ent) return;
    const { b, painel } = ent;
    if (!ehObjeto(b.regras) || !Object.keys(b.regras).length) return res.status(400).json({ ok: false, erro: 'Envie as regras.' });
    try {
      const atual = await gravarOperacao(ARQUIVO_REGRAS, data => {
        const novas = { ...regrasEfetivas(painel, data), ...b.regras };
        const erro = erroRegras(painel, novas);
        if (erro) throw recusa(400, erro);
        const base = ehObjeto(data) ? data : {};
        return { ...base, paineis: { ...(ehObjeto(base.paineis) ? base.paineis : {}), [painel]: novas } };
      }, `chore: regras dos anúncios (${painel}) [skip ci]`);
      console.log(`[anuncios/regras] ${painel} gravadas`);
      res.json({ ok: true, regras: regrasEfetivas(painel, atual) });
    } catch (e) {
      responderFalha(res, 'anuncios/regras', e, 'Não consegui gravar as regras agora. Tente de novo em instantes.');
    }
  });

  // Sugestão ou ficha como está gravada no repo (sem cache). null = não existe mais.
  async function lerProposta(painel, id) {
    if (id.startsWith('ficha:')) {
      const f = itensDe(await lerOperacao(ARQUIVO_FICHAS), painel).find(x => x.id === id);
      return f ? { tipo: 'ficha', dados: f } : null;
    }
    const rodada = doPainel(await lerOperacao(ARQUIVO_RODADAS), painel);
    const s = ehObjeto(rodada) && Array.isArray(rodada.sugestoes) ? rodada.sugestoes.find(x => ehObjeto(x) && x.id === id) : null;
    return s ? { tipo: s.acao === 'Pausar' ? 'pausar' : 'verba', dados: s } : null;
  }

  app.post('/anuncios/fila', async (req, res) => {
    const ent = await entradaDecisao(req, res, 'anuncios/fila');
    if (!ent) return;
    const { b, painel } = ent;
    const id = typeof b.id === 'string' ? b.id : '';
    if (!RE_ID_FILA.test(id)) return res.status(400).json({ ok: false, erro: 'Sugestão inválida.' });
    const decisao = typeof b.decisao === 'string' ? b.decisao : '';
    if (!DECISOES.includes(decisao)) return res.status(400).json({ ok: false, erro: 'Decisão inválida. Use aprovar, recusar ou desfazer.' });
    if (b.nota != null && typeof b.nota !== 'string') return res.status(400).json({ ok: false, erro: 'A nota precisa ser um texto.' });
    const nota = String(b.nota || '').trim();
    if (nota.length > MAX_NOTA) return res.status(400).json({ ok: false, erro: `A nota pode ter no máximo ${MAX_NOTA} caracteres.` });
    try {
      let novo = null;
      if (decisao !== 'desfazer') {
        const p = await lerProposta(painel, id);
        if (!p) throw recusa(409, 'Esta sugestão mudou. Atualize a tela.');
        // A decisão vale para a versão que ele viu.
        if (p.tipo === 'ficha' && (!Number.isInteger(b.revisao) || b.revisao !== p.dados.revisao)) {
          throw recusa(409, 'Esta ficha mudou. Atualize a tela.');
        }
        // Sem a lista de pendências conferida, a ficha também não passa.
        if (p.tipo === 'ficha' && decisao === 'aprovar' && !(Array.isArray(p.dados.pendencias) && !p.dados.pendencias.length)) {
          throw recusa(409, 'Esta ficha tem pendências. Resolva antes de aprovar.');
        }
        novo = { id, painel, tipo: p.tipo, status: decisao === 'aprovar' ? 'aprovado' : 'recusado', em: agoraSP(), nota, dados: p.dados };
      }
      const conj = novo && novo.tipo !== 'ficha' ? String(novo.dados.conjuntoId || '') : '';
      const atual = await gravarOperacao(ARQUIVO_FILA, data => {
        const itens = (ehObjeto(data) && Array.isArray(data.itens) ? data.itens : []).filter(x => {
          if (!ehObjeto(x)) return false;
          if (x.painel !== painel) return true;
          if (x.id === id) return false;
          // Um só aprovado por conjunto: a decisão nova troca a anterior.
          return !(novo && novo.status === 'aprovado' && conj && x.status === 'aprovado' && x.tipo !== 'ficha' &&
            ehObjeto(x.dados) && String(x.dados.conjuntoId) === conj);
        });
        if (novo) itens.push(novo);
        while (itens.length > MAX_FILA) {
          let velho = -1;
          itens.forEach((x, i) => {
            if (x.status === 'recusado' && x !== novo && (velho < 0 || String(x.em) < String(itens[velho].em))) velho = i;
          });
          if (velho < 0) throw recusa(409, 'A fila está cheia. Desfaça decisões antigas antes de aprovar outra.');
          itens.splice(velho, 1);
        }
        return { ...(ehObjeto(data) ? data : {}), itens };
      }, `chore: decisão de anúncio (${painel}) [skip ci]`);
      console.log(`[anuncios/fila] ${painel} ${id} -> ${decisao}`);
      res.json({ ok: true, fila: itensDe(atual, painel) });
    } catch (e) {
      responderFalha(res, 'anuncios/fila', e, 'Não consegui gravar a decisão agora. Tente de novo em instantes.');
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
