// anti-monitor.js — quem esta "quebrando" os links rastreados do Tica Promos
//
// MODO OBSERVACAO (desde 21/11/2026): nada e bloqueado e ninguem espera nada.
// O redirecionamento de ir.ticapromos.com.br/<loja>/<codigo>-<grupo> continua
// o mesmo 302 de sempre; esta conta e feita DEPOIS da resposta sair
// (setImmediate no index.js), so para registrar quem SERIA barrado se um dia o
// bloqueio for ligado. Decisao do Davi: cliente normal com acesso rapido vale
// mais que impedir o monitor — por isso o bloqueio so liga depois de conferir
// esta lista e ver que nao tem gente de verdade nela.
//
// "Seria barrado" (motivos):
//   programa       — user-agent de biblioteca/robo (curl, python, Go, headless…)
//   head           — pedido HEAD (resolve o destino sem abrir a pagina)
//   servidor:<id>  — IP de servidor/nuvem (AWS, Google Cloud, Oracle,
//                    DigitalOcean, Linode, lista geral de datacenters)
// So registrado (nunca seria barrado):
//   previa_de_servidor — robo de previa (WhatsApp/Telegram…) vindo de servidor:
//                        e como um bot (Baileys) de concorrente repassa a oferta
//   rajada             — mesmo IP abrindo 4+ links distintos em 1 minuto
// Fora da conta: robo de anuncio da Meta e previa vinda de celular.
// IP do iCloud Private Relay (Safari no iPhone) NUNCA conta como servidor:
// ele sai por Akamai/Cloudflare/Fastly, que estao na lista de datacenters.
//
// Listas de rede: baixadas das fontes oficiais 45 s depois do boot e de 24 em
// 24 h (uma por vez, leitura em pedacos para nao travar o servidor). Falha de
// uma lista mantem a anterior. Sem lista carregada, IP fica "desconhecido"
// e nao conta como servidor (na duvida, libera).
//
// Registro do dia: memoria + tsp/vigia-monitor_<dia>.json (repo de dados) a
// cada 5 min e no SIGTERM. IP so em hash. Leitura: GET /links/monitor.
//
// BLOQUEIO (desde 27/11/2026, aprovado depois de 6 dias de observacao):
// decidir() roda ANTES do 302 e custa microssegundos (lista em memoria).
// Recebe a pagina generica (200, sem o destino) so quem tem sinal forte:
//   programa          - user-agent de biblioteca/robo
//   head              - pedido HEAD
//   servidor_repetido - IP de servidor com LIMIAR+ cliques no dia (padrao 5),
//                       ou que ja bateu o limiar hoje/ontem (reincidente,
//                       lido do arquivo do dia no boot e de hora em hora)
// Clique isolado de servidor (VPN, rede de empresa) continua liberado.
// Previa (WhatsApp etc.) e robo da Meta nunca sao barrados. Erro = libera.
// Kill switch: ANTI_MONITOR_MODO=observacao volta ao modo so de registro;
// ANTI_MONITOR_LIMIAR muda o limiar de cliques de servidor.
//
// SUPORTE NA PAGINA DE BLOQUEIO (ideia de um conhecido, 27/11/2026): a pagina
// mostra um codigo (6 letras, tirado do hash do IP) e um botao que abre o
// WhatsApp do suporte (env ANTI_MONITOR_SUPORTE_WA, so numeros) com a mensagem
// pronta. Quem mandar: o operador consulta o codigo (GET /links/monitor/codigo)
// e ve motivo, grupos e cliques. Gente de verdade -> POST /links/monitor/liberar
// (o IP nunca mais cai em servidor_repetido); monitor -> tirar do grupo.
// Sem a env, a pagina mostra so o codigo.
//
// DESDE 28/12/2026: (1) user-agent Dalvik/ (app Android sem navegador) conta
// como programa (ROBO_UA_RE no index.js); (2) regra "volume": IP de qualquer
// rede que abre ANTI_MONITOR_LIMIAR_LINKS (60) links de oferta distintos no dia
// vira reincidente; (3) o distribuidor de convites (ggHandle) consulta
// decidirConvite(): HEAD, reincidente e IP com 3x ANTI_MONITOR_LIMIAR_CONVITE
// (5, ou seja 15) convites no dia recebem so a pagina de previa (duro); entre
// 1x e 3x recebem a previa e passam por ela com ?e=1; (4) intervalo entre
// pedidos: ANTI_MONITOR_CONVITE_RAJADA_N (3) convites do mesmo IP em
// ANTI_MONITOR_CONVITE_RAJADA_MIN (10) minutos tambem recebem a previa com
// saida (convite_rajada), que nunca vira reincidente.
//
// DESDE 28/12/2026 (tarde): (1) regra "cobertura": mesmo IP + mesmo aparelho
// (hash do user-agent) abrindo ANTI_MONITOR_LIMIAR_COBERTURA (15) ofertas
// distintas do MESMO grupo no dia. Pega o servidor que esta fora das listas e
// abre o grupo quase inteiro, uma vez cada oferta. Entrou so registrando e
// bloqueia desde 29/12/2026 (ver abaixo): ANTI_MONITOR_COBERTURA=bloqueio
// (padrao) | observacao | off. iCloud Relay e IP liberado nunca contam.
// (2) A conta de ofertas sobrevive a deploy: quem
// chega a ANTI_MONITOR_LIMIAR_SUSPEITO (8) ofertas num grupo, ou a 20 no dia,
// tem os codigos gravados no arquivo do dia e a conta volta deles no boot.
// (3) Lista de bloqueio manual (IP ou CIDR) em tsp/anti-monitor-bloqueados.json,
// lida no boot e de hora em hora: motivo lista_manual; liberado pelo suporte
// vence a lista. Para esvaziar, gravar "bloqueados": [] (leitura sem conteudo
// mantem a lista em memoria, porque pode ser falha do GitHub). (4) O relatorio
// traz "suspeitos": quem cobre um grupo e ainda nao foi bloqueado no dia.
//
// DESDE 29/12/2026: (1) a cobertura bloqueia por padrao; para desligar,
// ANTI_MONITOR_COBERTURA=observacao (so registra) ou off. (2) Quem esta coberto
// segue barrado enquanto insistir: ANTI_MONITOR_LIMIAR (5) ou mais bloqueios por
// cobertura no dia fazem o mesmo IP + aparelho voltar barrado no dia seguinte. A
// conta e por aparelho (uaCob = { hash do user-agent: n }), para outro aparelho do
// mesmo IP nao herdar o bloqueio. (3) "suspeitos" so deixa de fora quem ja
// foi barrado em oferta; bloqueio por repeticao ou rajada de convite nao tira da
// lista e aparece em convitesBarrados.
// (4) Bloqueio de convite por navegador: "aparelhos" na lista de bloqueio manual
// = [{ ua, slug, obs, em }]. O robo que troca de IP a cada pedido e barrado pelo
// user-agent inteiro (comparacao exata, 20+ caracteres) naquele link (slug '*' =
// todos): motivo aparelho, sem saida por ?e=1. O IP nao fica marcado e os links
// de oferta nao mudam. Navegador comum tambem cai: usar so com evidencia.

const crypto = require('crypto');

const FONTES = [
  { id: 'aws', url: 'https://ip-ranges.amazonaws.com/ip-ranges.json',
    ler: t => { const d = JSON.parse(t); return [...(d.prefixes || []).map(p => p.ip_prefix), ...(d.ipv6_prefixes || []).map(p => p.ipv6_prefix)]; } },
  { id: 'google-cloud', url: 'https://www.gstatic.com/ipranges/cloud.json',
    ler: t => (JSON.parse(t).prefixes || []).map(p => p.ipv4Prefix || p.ipv6Prefix) },
  { id: 'oracle', url: 'https://docs.oracle.com/en-us/iaas/tools/public_ip_ranges.json',
    ler: t => { const out = []; for (const r of (JSON.parse(t).regions || [])) for (const c of (r.cidrs || [])) out.push(c.cidr); return out; } },
  { id: 'digitalocean', url: 'https://digitalocean.com/geo/google.csv', ler: linhasCsv },
  { id: 'linode', url: 'https://geoip.linode.com/', ler: linhasCsv },
  { id: 'datacenter', url: 'https://raw.githubusercontent.com/X4BNet/lists_vpn/main/output/datacenter/ipv4.txt', ler: linhasCsv },
  // Excecao: so IPv4 (o IPv6 do Relay e de CDN, que nao esta nas listas acima)
  { id: 'icloud-relay', url: 'https://mask-api.icloud.com/egress-ip-ranges.csv', excecao: true, soV4: true, ler: linhasCsv },
];
// Na consulta, a excecao (Relay) vem antes: o mesmo IP esta na lista geral.
const FONTES_EXCECAO_PRIMEIRO = [...FONTES.filter(f => f.excecao), ...FONTES.filter(f => !f.excecao)];
const ATUALIZAR_MS = 24 * 60 * 60 * 1000;
const PRIMEIRA_MS  = 45 * 1000;
const FLUSH_MS     = 5 * 60 * 1000;
const MODO = String(process.env.ANTI_MONITOR_MODO || 'bloqueio').toLowerCase() === 'observacao' ? 'observacao' : 'bloqueio';
const LIMIAR_SERVIDOR = Math.max(2, parseInt(process.env.ANTI_MONITOR_LIMIAR, 10) || 5);
const LIMIAR_LINKS = Math.max(10, parseInt(process.env.ANTI_MONITOR_LIMIAR_LINKS, 10) || 60);       // links de oferta distintos por IP no dia
const LIMIAR_CONVITE = Math.max(2, parseInt(process.env.ANTI_MONITOR_LIMIAR_CONVITE, 10) || 5);     // convites de grupo por IP no dia
const RAJADA_CONVITE_N = Math.max(2, parseInt(process.env.ANTI_MONITOR_CONVITE_RAJADA_N, 10) || 3);  // convites seguidos do mesmo IP...
const RAJADA_CONVITE_MS = Math.max(1, parseInt(process.env.ANTI_MONITOR_CONVITE_RAJADA_MIN, 10) || 10) * 60 * 1000;   // ...dentro deste intervalo
const MODO_COBERTURA = (v => (v === 'observacao' || v === 'off' ? v : 'bloqueio'))(String(process.env.ANTI_MONITOR_COBERTURA || '').trim().toLowerCase());
const LIMIAR_COBERTURA = Math.max(5, parseInt(process.env.ANTI_MONITOR_LIMIAR_COBERTURA, 10) || 15);  // ofertas distintas do mesmo grupo, por IP e aparelho, no dia
const LIMIAR_SUSPEITO = Math.min(LIMIAR_COBERTURA, Math.max(3, parseInt(process.env.ANTI_MONITOR_LIMIAR_SUSPEITO, 10) || 8));   // a partir daqui o IP e gravado
const PERSISTIR_LINKS = 20;    // ofertas distintas no dia (todos os grupos) para gravar os codigos do IP
const TETO_CODS = 150;         // codigos guardados por IP no arquivo do dia
const RECARREGAR_MS =60 * 60 * 1000;
const MAX_IPS      = 1000;   // IPs distintos guardados por dia
const LAT_AMOSTRAS = 2000;

function linhasCsv(t) {
  const out = [];
  for (const l of String(t).split('\n')) {
    const s = l.trim();
    if (!s || s[0] === '#') continue;
    const c = s.split(',')[0].trim();
    if (c) out.push(c);
  }
  return out;
}

// ── IPs ──────────────────────────────────────────────────────────────────────
function v4Int(ip) {
  const p = String(ip).split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x)) return null;
    const v = Number(x); if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}
function v6Big(ip) {
  let s = String(ip).toLowerCase().split('%')[0];
  if (!s.includes(':')) return null;
  // IPv6 com IPv4 no fim (::ffff:1.2.3.4)
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (m) { const v = v4Int(m[2]); if (v == null) return null; s = m[1] + (v >>> 16).toString(16) + ':' + (v & 0xffff).toString(16); }
  const partes = s.split('::');
  if (partes.length > 2) return null;
  const a = partes[0] ? partes[0].split(':') : [];
  const b = partes.length === 2 && partes[1] ? partes[1].split(':') : [];
  const falta = 8 - a.length - b.length;
  if (partes.length === 1 ? a.length !== 8 : falta < 0) return null;
  const grupos = [...a, ...Array(partes.length === 2 ? falta : 0).fill('0'), ...b];
  let n = 0n;
  for (const g of grupos) { if (!/^[0-9a-f]{1,4}$/.test(g)) return null; n = (n << 16n) | BigInt(parseInt(g, 16)); }
  return n;
}
function faixa(cidr) {
  const [base, bitsTxt] = String(cidr || '').trim().split('/');
  if (!base) return null;
  if (base.includes(':')) {
    const n = v6Big(base); const bits = bitsTxt == null ? 128 : Number(bitsTxt);
    if (n == null || !(bits >= 0 && bits <= 128)) return null;
    const host = (1n << BigInt(128 - bits)) - 1n;
    return { v6: true, s: n & ~host & ((1n << 128n) - 1n), e: (n & ~host) | host };
  }
  const n = v4Int(base); const bits = bitsTxt == null ? 32 : Number(bitsTxt);
  if (n == null || !(bits >= 0 && bits <= 32)) return null;
  const tam = 2 ** (32 - bits);
  const s = Math.floor(n / tam) * tam;
  return { v6: false, s, e: s + tam - 1 };
}
function juntar(lista) {
  lista.sort((x, y) => (x.s < y.s ? -1 : x.s > y.s ? 1 : 0));
  const out = [];
  for (const r of lista) {
    const u = out[out.length - 1];
    if (u && r.s <= u.e + (typeof u.e === 'bigint' ? 1n : 1)) { if (r.e > u.e) u.e = r.e; }
    else out.push({ s: r.s, e: r.e });
  }
  return out;
}
function contem(arr, n) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (arr[m].s > n) hi = m - 1;
    else if (arr[m].e < n) lo = m + 1;
    else return true;
  }
  return false;
}
const pausa = () => new Promise(r => setImmediate(r));

// ── Estado das listas ────────────────────────────────────────────────────────
// redes[id] = { v4: Float64Array-like [{s,e}], v6: [{s,e}], faixas, em, erro }
const redes = {};

async function carregarFonte(fetch, f) {
  const t0 = Date.now();
  try {
    const r = await fetch(f.url, { signal: AbortSignal.timeout(90 * 1000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const texto = await r.text();
    await pausa();
    const cidrs = f.ler(texto);
    const v4 = [], v6 = [];
    for (let i = 0; i < cidrs.length; i++) {
      const c = cidrs[i];
      if (f.soV4 && String(c).includes(':')) continue;
      const x = faixa(c);
      if (x) (x.v6 ? v6 : v4).push(x);
      if (i % 5000 === 4999) await pausa();   // nao travar o servidor
    }
    await pausa();
    const j4 = juntar(v4); await pausa();
    const j6 = juntar(v6);
    redes[f.id] = { v4: j4, v6: j6, faixas: cidrs.length, em: new Date().toISOString(), ms: Date.now() - t0, erro: null };
  } catch (e) {
    const ant = redes[f.id];
    redes[f.id] = ant ? { ...ant, erro: e.message, tentouEm: new Date().toISOString() }
                      : { v4: [], v6: [], faixas: 0, em: null, erro: e.message, tentouEm: new Date().toISOString() };
    console.error('[anti-monitor] lista', f.id, e.message);
  }
}
async function carregarTudo(fetch) {
  for (const f of FONTES) { await carregarFonte(fetch, f); await pausa(); }
  console.log('[anti-monitor] listas:', FONTES.map(f => f.id + '=' + ((redes[f.id] && redes[f.id].faixas) || 0)).join(' '));
}

// { rede: 'relay'|'servidor'|'comum'|'desconhecido', provedor? }
function classificarIp(ipBruto) {
  let ip = String(ipBruto || '').trim();
  if (ip.startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7);
  const v6 = ip.includes(':');
  const n = v6 ? v6Big(ip) : v4Int(ip);
  if (n == null) return { rede: 'desconhecido' };
  let algumaLista = false;
  for (const f of FONTES_EXCECAO_PRIMEIRO) {
    const r = redes[f.id];
    if (!r || !r.em) continue;
    algumaLista = true;
    if (contem(v6 ? r.v6 : r.v4, n)) return f.excecao ? { rede: 'relay', provedor: f.id } : { rede: 'servidor', provedor: f.id };
  }
  return { rede: algumaLista ? 'comum' : 'desconhecido' };
}

// ── Latencia do redirecionamento ─────────────────────────────────────────────
const latencias = [];   // { ms, origem }
function registrarLatencia(ms, origem) {
  latencias.push({ ms, origem: origem || '?' });
  if (latencias.length > LAT_AMOSTRAS) latencias.shift();
}
function percentis(lista) {
  if (!lista.length) return null;
  const v = lista.map(x => x.ms).sort((a, b) => a - b);
  const p = q => Math.round(v[Math.min(v.length - 1, Math.floor(q * v.length))] * 10) / 10;
  return { amostras: v.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: Math.round(v[v.length - 1] * 10) / 10 };
}
const custoClassificacao = { n: 0, totalUs: 0, maxUs: 0 };

// ── Registro do dia ──────────────────────────────────────────────────────────
function hojeSP() { return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); }
function diaVazio(dia) {
  return { dia, cliques: 0, seriaBarrado: 0, bloqueados: 0, relayLiberado: 0, desconhecido: 0, motivos: {}, grupos: {}, ips: {},
    convites: { cliques: 0, bloqueados: 0 } };
}
let buffer = {};        // dia -> parcial ainda nao gravado
let sujo = false;

function somarDia(acc, d) {
  for (const k of ['cliques', 'seriaBarrado', 'bloqueados', 'relayLiberado', 'desconhecido']) acc[k] = (acc[k] || 0) + (d[k] || 0);
  const cv = d.convites || {};                      // arquivo antigo nao tem o campo
  acc.convites = acc.convites || { cliques: 0, bloqueados: 0 };
  for (const k of ['cliques', 'bloqueados']) acc.convites[k] = (acc.convites[k] || 0) + (cv[k] || 0);
  for (const [k, n] of Object.entries(d.motivos || {})) acc.motivos[k] = (acc.motivos[k] || 0) + n;
  for (const [g, x] of Object.entries(d.grupos || {})) {
    const a = acc.grupos[g] || (acc.grupos[g] = { cliques: 0, seriaBarrado: 0 });
    a.cliques += x.cliques || 0; a.seriaBarrado += x.seriaBarrado || 0;
    if (x.bloqueados) a.bloqueados = (a.bloqueados || 0) + x.bloqueados;
    if (x.ofertas) a.ofertas = Math.max(a.ofertas || 0, x.ofertas);
  }
  for (const [h, x] of Object.entries(d.ips || {})) {
    let a = acc.ips[h];
    if (!a) {
      if (Object.keys(acc.ips).length >= MAX_IPS && !(x.seriaBarrado > 0) && !x.cob) continue;
      a = acc.ips[h] = { cliques: 0, seriaBarrado: 0, motivos: {}, grupos: {}, links: 0 };
    }
    a.cliques += x.cliques || 0; a.seriaBarrado += x.seriaBarrado || 0;
    if (x.bloqueados) a.bloqueados = (a.bloqueados || 0) + x.bloqueados;
    for (const [k, n] of Object.entries(x.motivos || {})) a.motivos[k] = (a.motivos[k] || 0) + n;
    for (const [g, n] of Object.entries(x.grupos || {})) a.grupos[g] = (a.grupos[g] || 0) + n;
    a.links = Math.max(a.links || 0, x.links || 0);
    if (x.cob) { a.cob = a.cob || {}; for (const [g, n] of Object.entries(x.cob)) a.cob[g] = Math.max(a.cob[g] || 0, n); }
    if (x.uaH) a.uaH = x.uaH;
    if (x.uaCob) { a.uaCob = a.uaCob || {}; for (const [u, n] of Object.entries(x.uaCob)) a.uaCob[u] = (a.uaCob[u] || 0) + n; }
    if (x.cods) a.cods = [...new Set([...(a.cods || []), ...x.cods])].slice(0, TETO_CODS);
    if (x.provedor) a.provedor = x.provedor;
    if (x.ua) a.ua = x.ua;
    if (x.primeiro && (!a.primeiro || x.primeiro < a.primeiro)) a.primeiro = x.primeiro;
    if (x.ultimo && (!a.ultimo || x.ultimo > a.ultimo)) a.ultimo = x.ultimo;
  }
  // Teto de IPs: fica quem seria barrado, quem cobre um grupo e quem mais clicou
  const ks = Object.keys(acc.ips);
  if (ks.length > MAX_IPS) {
    ks.sort((x, y) => (acc.ips[y].seriaBarrado - acc.ips[x].seriaBarrado) || ((acc.ips[y].cob ? 1 : 0) - (acc.ips[x].cob ? 1 : 0)) || (acc.ips[y].cliques - acc.ips[x].cliques));
    for (const k of ks.slice(MAX_IPS)) delete acc.ips[k];
  }
  return acc;
}

// Links distintos por IP no dia (so em memoria, para "abriu N ofertas")
const linksPorIp = new Map();   // dia|hash -> Set(codigo)

// ── Bloqueio ─────────────────────────────────────────────────────────────────
const servidorHoje = new Map();   // dia|hash -> cliques de servidor no dia
let reincidentes = new Set();     // hashes que bateram o limiar hoje ou ontem
let reincidentesConvite = new Set();   // hashes barrados de vez so no distribuidor de convites
let reincidentesDia = null;
// Marca no registro do dia o bloqueio de convite sem saida por ?e=1. So ela faz o
// IP voltar como reincidente de convite: quem ficou entre 1x e 3x o limiar tambem
// tem 'bloqueado:convite_repetido', mas continua podendo passar pela previa.
const MOTIVO_CONVITE_DURO = 'convite_duro';
const linksDecisao = new Map();   // dia|hash -> Set(codigo) de ofertas abertas no dia
const convitesHoje = new Map();   // dia|hash -> convites de grupo pedidos no dia
const convitesRecentes = new Map();   // hash -> horarios (ms) dos ultimos RAJADA_CONVITE_N pedidos de convite
const TETO_CHAVES = 20000;
function podar(mapa) { if (mapa.size > TETO_CHAVES) mapa.delete(mapa.keys().next().value); }
// Cobertura: quantas ofertas distintas do mesmo grupo cada IP + aparelho abriu
const cobertura = new Map();         // dia|hash|uaHash|grupo -> Set(codigo)
const ofertasPorGrupo = new Map();   // dia|grupo -> Set(codigo) vistos em clique humano
const humanosHoje = new Map();       // dia|hash -> { cods, uaH, n (maior cobertura), soltos (cliques ainda sem entrada no registro) }
let cobertos = new Set();            // hash|uaHash barrados por cobertura (so no modo bloqueio)
function conjunto(mapa, chave) {
  let s = mapa.get(chave);
  if (!s) { s = new Set(); mapa.set(chave, s); podar(mapa); }
  return s;
}
function humanoDoDia(chave) {
  let m = humanosHoje.get(chave);
  if (!m) { m = { cods: new Set(), uaH: null, n: 0, soltos: null }; humanosHoje.set(chave, m); podar(humanosHoje); }
  return m;
}
function hashUa(ua) { return crypto.createHash('sha1').update(String(ua)).digest('hex').slice(0, 8); }
function grupoDoCodigo(cod) { const i = String(cod).lastIndexOf('-'); return i < 0 ? '?' : String(cod).slice(i + 1); }
function estaCoberto(p) {
  return MODO_COBERTURA === 'bloqueio' && cobertos.size > 0 && !!p.ua && cobertos.has(p.ipHash + '|' + hashUa(p.ua));
}
// uaCob: bloqueios por cobertura de cada aparelho no dia, para ele voltar barrado
// amanha. Quem acabou de atingir o limiar de cobertura (atingiu) ja vale LIMIAR.
function contarAparelhoCoberto(x, p, atingiu) {
  if (MODO_COBERTURA !== 'bloqueio' || !p.ua) return;
  const barrado = p.bloqueado && p.motivoBloqueio === 'cobertura';
  if (!barrado && !atingiu) return;
  const uaH = hashUa(p.ua);
  x.uaCob = x.uaCob || {};
  const n = (x.uaCob[uaH] || 0) + (barrado ? 1 : 0);
  x.uaCob[uaH] = atingiu ? Math.max(n, LIMIAR_SERVIDOR) : n;
}
const custoDecisao = { n: 0, totalUs: 0, maxUs: 0 };
// Dia de SP com cache de 1 s (toLocaleDateString custa ~30 us por chamada)
let diaCache = { em: 0, dia: null };
function hojeRapido() {
  const agora = Date.now();
  if (agora - diaCache.em > 1000) diaCache = { em: agora, dia: hojeSP() };
  return diaCache.dia;
}

function diaAnterior(dia) {
  return new Date(new Date(dia + 'T12:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);
}
function cliquesDeServidor(x) {
  let n = 0;
  for (const [k, v] of Object.entries((x && x.motivos) || {})) if (k.startsWith('servidor:')) n = Math.max(n, v);
  return n;
}
// Devolve a memoria do dia a partir do que foi gravado (a conta nao zera no deploy).
function reidratar(hoje, h, x) {
  if (!Array.isArray(x.cods) || !x.cods.length) return;
  const chave = hoje + '|' + h;
  const decisao = conjunto(linksDecisao, chave), m = humanoDoDia(chave), vistos = linksPorIp.get(chave);
  for (const cod of x.cods) {
    decisao.add(cod); m.cods.add(cod); if (vistos) vistos.add(cod);
    conjunto(ofertasPorGrupo, hoje + '|' + grupoDoCodigo(cod)).add(cod);
  }
  if (MODO_COBERTURA === 'off' || !x.uaH) return;
  // Os codigos sao do IP inteiro; a conta do aparelho para no total gravado para
  // ele, senao outro aparelho da mesma rede entraria na soma.
  for (const [g, n] of Object.entries(x.cob || {})) {
    const set = conjunto(cobertura, chave + '|' + x.uaH + '|' + g);
    for (const cod of x.cods) { if (set.size >= n) break; if (grupoDoCodigo(cod) === g) set.add(cod); }
    if (n > m.n) { m.n = n; m.uaH = x.uaH; }
  }
}
// Le hoje e ontem do repo de dados: quem bateu o limiar vira reincidente
// (vale mesmo antes das listas de rede carregarem, depois de um reinicio).
async function carregarReincidentes() {
  if (!gh) return;
  const hoje = hojeSP();
  const novo = new Set(), novoConvite = new Set(), novoCobertos = new Set();
  for (const dia of [hoje, diaAnterior(hoje)]) {
    try {
      const { data } = await gh.get(arquivoDoDia(dia), null);
      const base = data && data.dia ? JSON.parse(JSON.stringify(data)) : diaVazio(dia);
      const d = somarDia(base, dia === hoje ? (buffer[dia] || diaVazio(dia)) : diaVazio(dia));
      for (const [h, x] of Object.entries(d.ips || {})) {
        const n = cliquesDeServidor(x);
        const m = x.motivos || {};
        // Quem foi barrado por volume, ou continuou insistindo depois de barrado
        // (LIMIAR+ bloqueios no dia), segue reincidente enquanto nao parar.
        if (n >= LIMIAR_SERVIDOR || m['bloqueado:volume'] > 0 || m['bloqueado:servidor_repetido'] >= LIMIAR_SERVIDOR) novo.add(h);
        if (m[MOTIVO_CONVITE_DURO] > 0) novoConvite.add(h);
        if (MODO_COBERTURA === 'bloqueio') {
          const doIp = Object.entries(x.uaCob || {}).filter(([, v]) => v >= LIMIAR_SERVIDOR);
          for (const [uaH] of doIp) novoCobertos.add(h + '|' + uaH);
          // 'cobertura' sem aparelho no limiar: gravado antes de existir uaCob, ou em observacao
          if (!doIp.length && m.cobertura > 0 && x.uaH) novoCobertos.add(h + '|' + x.uaH);
        }
        if (dia === hoje) reidratar(hoje, h, x);
        if (dia === hoje && n) { const k = hoje + '|' + h; servidorHoje.set(k, Math.max(servidorHoje.get(k) || 0, n)); }
      }
    } catch (e) { console.error('[anti-monitor] reincidentes', dia, e.message); }
  }
  if (reincidentesDia === hoje) {                  // nao perde os de hoje
    for (const h of reincidentes) novo.add(h);
    for (const h of reincidentesConvite) novoConvite.add(h);
    for (const k of cobertos) novoCobertos.add(k);
  }
  for (const h of liberados.keys()) { novo.delete(h); novoConvite.delete(h); }
  for (const k of novoCobertos) if (liberados.has(k.slice(0, k.lastIndexOf('|')))) novoCobertos.delete(k);
  reincidentes = novo; reincidentesConvite = novoConvite; cobertos = novoCobertos; reincidentesDia = hoje;
  console.log('[anti-monitor] modo', MODO, '- reincidentes', reincidentes.size, '- convite', reincidentesConvite.size);
}

// ── Suporte: codigo na pagina de bloqueio e IPs liberados ────────────────────
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sem 0/O/1/I
function codigoDe(ipHash) {
  const b = crypto.createHash('sha1').update('suporte|' + String(ipHash || '')).digest();
  let s = '';
  for (let i = 0; i < 6; i++) s += ALFABETO[b[i] % ALFABETO.length];
  return s;
}
const ARQ_LIBERADOS = 'tsp/anti-monitor-liberados.json';
let liberados = new Map();   // hash -> { codigo, em, obs }

async function carregarLiberados() {
  if (!gh) return;
  try {
    const { data } = await gh.get(ARQ_LIBERADOS, null);
    const novo = new Map();
    for (const x of ((data && data.liberados) || [])) if (x && x.hash) novo.set(x.hash, x);
    liberados = novo;
  } catch (e) { console.error('[anti-monitor] liberados', e.message); }   // mantem os de memoria
}

// Lista de bloqueio manual: { atualizadoEm, bloqueados: [ { ip: IP ou CIDR, obs, em } ],
//   aparelhos: [ { ua: user-agent inteiro, slug ('*' = todos), obs, em } ] }
const UA_MINIMO = 20;
const ARQ_BLOQUEADOS = 'tsp/anti-monitor-bloqueados.json';
let bloqueadosManuais = { v4: [], v6: [], n: 0 };
let aparelhosBloqueados = new Set();   // 'slug|user-agent'

async function carregarBloqueados() {
  if (!gh) return;
  try {
    const { data } = await gh.get(ARQ_BLOQUEADOS, null);
    // Sem conteudo = arquivo ausente OU erro HTTP do GitHub (o leitor nao separa
    // os dois): fica o que esta em memoria, que no boot e a lista vazia.
    if (!data) return;
    const v4 = [], v6 = [];
    for (const x of (Array.isArray(data.bloqueados) ? data.bloqueados : [])) {
      const txt = semPrefixoV4(x && x.ip);
      // Formato estrito: "a.b.c.d/" ou "/0" virariam a internet inteira
      if (!/^[0-9a-f:.]+(\/[1-9]\d{0,2})?$/i.test(txt)) continue;
      const fx = faixa(txt);
      if (fx) (fx.v6 ? v6 : v4).push(fx);
    }
    const n = v4.length + v6.length;
    const aparelhos = new Set();
    for (const x of (Array.isArray(data.aparelhos) ? data.aparelhos : [])) {
      if (!x || typeof x.ua !== 'string' || x.ua.length < UA_MINIMO || typeof x.slug !== 'string') continue;
      const slug = x.slug.trim().toLowerCase();
      if (slug) aparelhos.add(slug + '|' + x.ua);
    }
    bloqueadosManuais = { v4: juntar(v4), v6: juntar(v6), n };
    aparelhosBloqueados = aparelhos;
  } catch (e) { console.error('[anti-monitor] bloqueados', e.message); }   // mantem os de memoria
}
function semPrefixoV4(ipBruto) {
  const ip = String(ipBruto || '').trim();
  return ip.startsWith('::ffff:') && ip.includes('.') ? ip.slice(7) : ip;
}
function naListaManual(ipBruto) {
  if (!bloqueadosManuais.n) return false;
  const ip = semPrefixoV4(ipBruto);
  const v6 = ip.includes(':');
  const n = v6 ? v6Big(ip) : v4Int(ip);
  return n != null && contem(v6 ? bloqueadosManuais.v6 : bloqueadosManuais.v4, n);
}

// Navegador bloqueado neste link de convite (ou em todos, com '*')
function aparelhoBloqueado(p) {
  if (!aparelhosBloqueados.size || !p.ua) return false;
  return aparelhosBloqueados.has(String(p.slug || '').toLowerCase() + '|' + p.ua) || aparelhosBloqueados.has('*|' + p.ua);
}

// Procura o codigo nos ultimos `dias` arquivos do dia (so IPs com motivo).
async function buscarCodigo(codigo, dias = 7) {
  const cod = String(codigo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (cod.length !== 6) return null;
  let dia = hojeSP();
  const achados = [];
  for (let i = 0; i < Math.min(14, Math.max(1, dias)); i++) {
    let d = diaVazio(dia);
    if (gh) { try { const { data } = await gh.get(arquivoDoDia(dia), null); if (data && data.dia) d = JSON.parse(JSON.stringify(data)); } catch (e) { /* segue */ } }
    if (i === 0) d = somarDia(d, buffer[dia] || diaVazio(dia));
    for (const [h, x] of Object.entries(d.ips || {})) {
      if (codigoDe(h) !== cod) continue;
      achados.push({ dia, cliques: x.cliques, seriaBarrado: x.seriaBarrado, bloqueados: x.bloqueados || 0,
        motivos: x.motivos, grupos: x.grupos, links: x.links, provedor: x.provedor || null, ua: x.ua || null,
        primeiro: x.primeiro || null, ultimo: x.ultimo || null, _hash: h });
    }
    dia = diaAnterior(dia);
  }
  if (!achados.length) return null;
  const hash = achados[0]._hash;
  for (const a of achados) delete a._hash;
  return { codigo: cod, ipHash: hash, liberado: liberados.has(hash), reincidente: reincidentes.has(hash), dias: achados };
}

// Libera (ou volta a bloquear, com desfazer) o IP de um codigo.
async function liberar(codigo, obs, desfazer) {
  const achado = await buscarCodigo(codigo, 14);
  if (!achado) return { ok: false, erro: 'codigo nao encontrado nos ultimos 14 dias' };
  const hash = achado.ipHash;
  const { data, sha } = await gh.get(ARQ_LIBERADOS, null);   // SHA fresco
  const lista = ((data && data.liberados) || []).filter(x => x && x.hash !== hash);
  if (!desfazer) lista.push({ hash, codigo: achado.codigo, em: new Date().toISOString(), obs: String(obs || '').slice(0, 200) });
  await gh.put(ARQ_LIBERADOS, { atualizadoEm: new Date().toISOString(), liberados: lista }, sha,
    'vigia: anti-monitor ' + (desfazer ? 'bloqueia de novo ' : 'libera ') + achado.codigo);
  liberados = new Map(lista.map(x => [x.hash, x]));
  if (!desfazer) {
    reincidentes.delete(hash); reincidentesConvite.delete(hash);
    for (const k of cobertos) if (k.startsWith(hash + '|')) cobertos.delete(k);
  }
  return { ok: true, codigo: achado.codigo, liberado: !desfazer, totalLiberados: lista.length };
}

function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// Pagina que quem foi bloqueado recebe no lugar do redirecionamento (sem o destino).
function paginaBloqueio(ipHash) {
  const cod = codigoDe(ipHash);
  const num = String(process.env.ANTI_MONITOR_SUPORTE_WA || '').replace(/\D/g, '');
  const texto = 'Oi! Tentei abrir uma oferta do Tica Promos e não consegui. Código: ' + cod;
  const botao = num.length >= 10
    ? '<p><a href="https://wa.me/' + num + '?text=' + encodeURIComponent(texto) + '" style="display:inline-block;background:#FA5150;color:#fff;' +
      'text-decoration:none;font-weight:700;padding:14px 22px;border-radius:12px">Falar com o suporte no WhatsApp</a></p>'
    : '';
  return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">' +
    '<title>Tica Promos</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 16px;color:#2E3348;max-width:420px;margin:auto">' +
    '<h1 style="font-size:22px">Não foi possível abrir esta oferta</h1>' +
    '<p>Sua conexão foi identificada como acesso automático. Se foi engano, fale com a gente e informe o código abaixo.</p>' +
    '<p style="font-size:28px;font-weight:700;letter-spacing:4px;margin:24px 0">' + esc(cod) + '</p>' + botao +
    '</body></html>';
}

// Chamado pelo index.js ANTES do redirecionamento. Sincrono e barato.
// p = { ip, ipHash, metodo, classe, codigo ('<base>-<sufixo>'), ua? } -> { bloquear, motivo }
function decidir(p) {
  if (MODO !== 'bloqueio') return { bloquear: false };
  const t0 = process.hrtime.bigint();
  try {
    if (p.classe === 'preview' || p.classe === 'meta') return { bloquear: false };
    if (p.classe === 'robo') return { bloquear: true, motivo: 'programa' };
    if (p.metodo === 'HEAD') return { bloquear: true, motivo: 'head' };
    if (p.ipHash && liberados.has(p.ipHash)) return { bloquear: false };   // gente de verdade liberada pelo suporte
    if (naListaManual(p.ip)) return { bloquear: true, motivo: 'lista_manual' };
    if (p.ipHash && reincidentes.has(p.ipHash)) return { bloquear: true, motivo: 'servidor_repetido' };
    if (estaCoberto(p)) return { bloquear: true, motivo: 'cobertura' };
    if (p.codigo && p.ipHash) {                    // volume: vale para qualquer rede
      const kl = hojeRapido() + '|' + p.ipHash;
      let set = linksDecisao.get(kl);
      if (!set) { set = new Set(); linksDecisao.set(kl, set); podar(linksDecisao); }
      set.add(p.codigo);
      if (set.size >= LIMIAR_LINKS) { reincidentes.add(p.ipHash); return { bloquear: true, motivo: 'volume' }; }
    }
    if (servidorRepetiu(p)) return { bloquear: true, motivo: 'servidor_repetido' };
    return { bloquear: false };
  } catch (e) {
    return { bloquear: false };                    // na duvida, libera
  } finally {
    medirDecisao(t0);
  }
}

// Soma o clique de IP de servidor (oferta e convite na mesma conta do dia);
// true quando bate o limiar, e o IP vira reincidente.
function servidorRepetiu(p) {
  if (classificarIp(p.ip).rede !== 'servidor') return false;
  const k = hojeRapido() + '|' + p.ipHash;
  const n = (servidorHoje.get(k) || 0) + 1;
  servidorHoje.set(k, n);
  podar(servidorHoje);
  if (n < LIMIAR_SERVIDOR) return false;
  reincidentes.add(p.ipHash);
  return true;
}
function medirDecisao(t0) {
  const us = Number(process.hrtime.bigint() - t0) / 1000;
  custoDecisao.n++; custoDecisao.totalUs += us; if (us > custoDecisao.maxUs) custoDecisao.maxUs = us;
}

// Anota o horario do pedido de convite; true quando os ultimos RAJADA_CONVITE_N
// pedidos do IP cabem em RAJADA_CONVITE_MS.
function rajadaDeConvite(ipHash, agora) {
  let lista = convitesRecentes.get(ipHash);
  if (!lista) { lista = []; convitesRecentes.set(ipHash, lista); podar(convitesRecentes); }
  lista.push(agora);
  if (lista.length > RAJADA_CONVITE_N) lista.shift();
  return lista.length === RAJADA_CONVITE_N && agora - lista[0] <= RAJADA_CONVITE_MS;
}

// Distribuidor de convites (ggHandle no index.js), ANTES do 302 com o convite.
// p = { ip, ipHash, metodo, classe, slug, ua?, agora? (ms, so no teste) } -> { bloquear, motivo, duro }
// duro = so a pagina de previa, mesmo com ?e=1. Previa, Meta e robo ja sao
// tratados pelo proprio ggHandle.
function decidirConvite(p) {
  if (MODO !== 'bloqueio') return { bloquear: false };
  const t0 = process.hrtime.bigint();
  try {
    if (p.metodo === 'HEAD') return { bloquear: true, motivo: 'head', duro: true };
    if (p.classe !== 'humano') return { bloquear: false };
    if (liberados.has(p.ipHash)) return { bloquear: false };
    if (naListaManual(p.ip)) return { bloquear: true, motivo: 'lista_manual', duro: true };
    // Antes das contas por IP: o robo usa IP de gente comum, que nao pode ficar marcado.
    if (aparelhoBloqueado(p)) return { bloquear: true, motivo: 'aparelho', duro: true };
    if (reincidentes.has(p.ipHash)) return { bloquear: true, motivo: 'servidor_repetido', duro: true };
    if (reincidentesConvite.has(p.ipHash)) return { bloquear: true, motivo: 'convite_repetido', duro: true };
    const k = hojeRapido() + '|' + p.ipHash;
    const n = (convitesHoje.get(k) || 0) + 1;
    convitesHoje.set(k, n);
    podar(convitesHoje);
    const rajada = rajadaDeConvite(p.ipHash, Number.isFinite(p.agora) ? p.agora : Date.now());
    if (n >= 3 * LIMIAR_CONVITE) { reincidentesConvite.add(p.ipHash); return { bloquear: true, motivo: 'convite_repetido', duro: true }; }
    // Servidor antes das regras com saida: IP de nuvem insistente nao ganha o botao.
    if (servidorRepetiu(p)) return { bloquear: true, motivo: 'servidor_repetido', duro: true };
    if (n >= LIMIAR_CONVITE) return { bloquear: true, motivo: 'convite_repetido', duro: false };
    if (rajada) return { bloquear: true, motivo: 'convite_rajada', duro: false };
    // Por ultimo: tem saida, entao nao pode passar na frente das regras duras.
    if (estaCoberto(p)) return { bloquear: true, motivo: 'cobertura', duro: false };
    return { bloquear: false };
  } catch (e) {
    return { bloquear: false };                    // na duvida, libera
  } finally {
    medirDecisao(t0);
  }
}

// Registro do distribuidor de convites, DEPOIS da resposta. Conta em
// d.convites (nunca em d.cliques/d.grupos, que sao so dos links de oferta).
// p = { ip, ipHash, ua, slug, bloqueado, motivoBloqueio, duro }
function observarConvite(p) {
  const dia = hojeSP();
  const d = buffer[dia] || (buffer[dia] = diaVazio(dia));
  d.convites = d.convites || { cliques: 0, bloqueados: 0 };
  d.convites.cliques++;
  sujo = true;
  if (!p.bloqueado) return;
  d.convites.bloqueados++;
  const motivo = p.motivoBloqueio || '?';
  const motivos = ['bloqueado:' + motivo];
  if (motivo === 'convite_repetido' && p.duro) motivos.push(MOTIVO_CONVITE_DURO);
  const agora = new Date().toISOString();
  const x = d.ips[p.ipHash] || (d.ips[p.ipHash] = { cliques: 0, seriaBarrado: 0, motivos: {}, grupos: {}, links: 0, primeiro: agora });
  x.cliques++; x.seriaBarrado++; x.bloqueados = (x.bloqueados || 0) + 1;
  for (const m of motivos) {
    d.motivos[m] = (d.motivos[m] || 0) + 1;
    x.motivos[m] = (x.motivos[m] || 0) + 1;
  }
  const g = 'g:' + p.slug;
  x.grupos[g] = (x.grupos[g] || 0) + 1;
  const rede = classificarIp(p.ip);
  if (rede.provedor) x.provedor = rede.provedor;
  contarAparelhoCoberto(x, p, false);
  x.ua = String(p.ua || '').slice(0, 140);
  x.ultimo = agora;
}

// Conta o clique de gente nas ofertas do dia. Fora: HEAD, bloqueado e IP liberado.
// Devolve null ou { m, n, seguir }: n = ofertas distintas deste grupo abertas pelo
// mesmo IP + aparelho; seguir = o IP passa a ter entrada no registro do dia.
function contarHumano(p, dia, g, rede) {
  if (p.classe !== 'humano' || !p.codigo || !p.ipHash) return null;
  conjunto(ofertasPorGrupo, dia + '|' + g).add(p.codigo);
  if (p.metodo === 'HEAD' || p.bloqueado || liberados.has(p.ipHash)) return null;
  const m = humanoDoDia(dia + '|' + p.ipHash);
  m.cods.add(p.codigo);
  let n = 0;
  if (MODO_COBERTURA !== 'off' && p.ua && rede !== 'relay') {   // iCloud Relay: muita gente no mesmo IP
    const uaH = hashUa(p.ua);
    const set = conjunto(cobertura, dia + '|' + p.ipHash + '|' + uaH + '|' + g);
    set.add(p.codigo);
    n = set.size;
    if (n >= LIMIAR_SUSPEITO && n >= m.n) { m.n = n; m.uaH = uaH; }
    if (n >= LIMIAR_COBERTURA && MODO_COBERTURA === 'bloqueio') cobertos.add(p.ipHash + '|' + uaH);
  }
  return { m, n, seguir: m.n > 0 || m.cods.size >= PERSISTIR_LINKS };
}

// Chamado pelo index.js DEPOIS de o redirecionamento sair.
// p = { ip, ipHash, ua, metodo, classe ('humano'|'preview'|'meta'|'robo'), rajada, codigo, grupo, bloqueado, motivoBloqueio }
function observar(p) {
  if (p.classe === 'meta') return;
  const t0 = process.hrtime.bigint();
  const rede = classificarIp(p.ip);
  const us = Number(process.hrtime.bigint() - t0) / 1000;
  custoClassificacao.n++; custoClassificacao.totalUs += us; if (us > custoClassificacao.maxUs) custoClassificacao.maxUs = us;

  const motivos = [];
  let barrado = false;
  if (p.classe === 'preview') {
    if (rede.rede !== 'servidor') return;          // previa de celular: normal
    motivos.push('previa_de_servidor');
  } else {
    if (p.classe === 'robo') { motivos.push('programa'); barrado = true; }
    if (p.metodo === 'HEAD') { motivos.push('head'); barrado = true; }
    if (rede.rede === 'servidor') { motivos.push('servidor:' + rede.provedor); barrado = true; }
    if (p.rajada) motivos.push('rajada');
  }
  const dia = hojeSP();
  const d = buffer[dia] || (buffer[dia] = diaVazio(dia));
  const g = String(p.grupo || '?');
  const h = contarHumano(p, dia, g, rede.rede);
  if (h && h.n >= LIMIAR_COBERTURA) { motivos.push('cobertura'); barrado = true; }
  if (p.classe !== 'preview') {
    d.cliques++;
    const gg = d.grupos[g] || (d.grupos[g] = { cliques: 0, seriaBarrado: 0 });
    gg.cliques++;
    if (barrado) { d.seriaBarrado++; gg.seriaBarrado++; }
    if (p.bloqueado) { d.bloqueados++; gg.bloqueados = (gg.bloqueados || 0) + 1; }
    if (p.classe === 'humano') gg.ofertas = Math.max(gg.ofertas || 0, (ofertasPorGrupo.get(dia + '|' + g) || { size: 0 }).size);
    if (rede.rede === 'relay') d.relayLiberado++;
    if (rede.rede === 'desconhecido') d.desconhecido++;
  }
  if (p.bloqueado) motivos.push('bloqueado:' + (p.motivoBloqueio || '?'));
  for (const m of motivos) d.motivos[m] = (d.motivos[m] || 0) + 1;
  sujo = true;
  const chave = dia + '|' + p.ipHash;
  const agora = new Date().toISOString();
  let set = linksPorIp.get(chave);
  if (set) set.add(p.codigo);
  if (!motivos.length && !(h && h.seguir)) {       // gente comum: so a contagem
    if (h) {
      const s = h.m.soltos || (h.m.soltos = { cliques: 0, grupos: {}, primeiro: agora });
      s.cliques++; s.grupos[g] = (s.grupos[g] || 0) + 1;
    }
    return;
  }
  if (!set) {
    const m = humanosHoje.get(chave);              // o que ele ja abriu antes de entrar no registro
    set = new Set(m ? m.cods : []); set.add(p.codigo);
    linksPorIp.set(chave, set); podar(linksPorIp);
  }
  const x = d.ips[p.ipHash] || (d.ips[p.ipHash] = { cliques: 0, seriaBarrado: 0, motivos: {}, grupos: {}, links: 0, primeiro: agora });
  x.cliques++; if (barrado) x.seriaBarrado++; if (p.bloqueado) x.bloqueados = (x.bloqueados || 0) + 1;
  for (const m of motivos) x.motivos[m] = (x.motivos[m] || 0) + 1;
  x.grupos[g] = (x.grupos[g] || 0) + 1;
  x.links = set.size;
  if (h && h.seguir) {
    const { m, n } = h;
    if (m.soltos) {                                // cliques de antes de virar suspeito
      x.cliques += m.soltos.cliques;
      for (const [k, v] of Object.entries(m.soltos.grupos)) x.grupos[k] = (x.grupos[k] || 0) + v;
      if (m.soltos.primeiro < x.primeiro) x.primeiro = m.soltos.primeiro;
      m.soltos = null;
    }
    if (n >= LIMIAR_SUSPEITO) { x.cob = x.cob || {}; x.cob[g] = Math.max(x.cob[g] || 0, n); }
    if (m.uaH) x.uaH = m.uaH;
    x.cods = [...m.cods].slice(0, TETO_CODS);
  }
  if (rede.provedor) x.provedor = rede.provedor;
  contarAparelhoCoberto(x, p, !!h && h.n >= LIMIAR_COBERTURA);
  // Suspeito: o user-agent guardado e o do aparelho que cobre o grupo
  if (!(h && h.m.uaH) || h.m.uaH === hashUa(p.ua)) x.ua = String(p.ua || '').slice(0, 140);
  x.ultimo = agora;
}

function arquivoDoDia(dia) { return 'tsp/vigia-monitor_' + dia + '.json'; }

let gh = null;
async function flush() {
  if (!sujo || !gh) return;
  const pend = buffer; buffer = {}; sujo = false;
  for (const dia of Object.keys(pend)) {
    try {
      const { data, sha } = await gh.get(arquivoDoDia(dia), null);   // SHA fresco
      const acc = somarDia(data && data.dia ? data : diaVazio(dia), pend[dia]);
      acc.atualizadoEm = new Date().toISOString();
      await gh.put(arquivoDoDia(dia), acc, sha, 'vigia: anti-monitor (' + MODO + ') ' + dia);
    } catch (e) {
      console.error('[anti-monitor] flush', dia, e.message);
      buffer[dia] = somarDia(buffer[dia] || diaVazio(dia), pend[dia]);   // devolve
      sujo = true;
    }
  }
}

// Bloqueios do IP no dia: so do convite (repeticao, rajada, aparelho), e o resto (oferta).
const MOTIVOS_SO_CONVITE = ['bloqueado:convite_repetido', 'bloqueado:convite_rajada', 'bloqueado:aparelho'];
function bloqueiosPorTipo(x) {
  const r = { oferta: 0, convite: 0 };
  for (const [k, n] of Object.entries(x.motivos || {})) {
    if (k.startsWith('bloqueado:')) r[MOTIVOS_SO_CONVITE.includes(k) ? 'convite' : 'oferta'] += n;
  }
  return r;
}

async function relatorio(diaPedido, top) {
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(diaPedido || '')) ? diaPedido : hojeSP();
  let base = diaVazio(dia);
  if (gh) { try { const { data } = await gh.get(arquivoDoDia(dia), null); if (data && data.dia) base = data; } catch (e) { /* so memoria */ } }
  const d = somarDia(JSON.parse(JSON.stringify(base)), buffer[dia] || diaVazio(dia));
  const ips = Object.entries(d.ips)
    .map(([h, { cods, uaCob, ...x }]) => ({ ip: h, ...x, grupos: Object.entries(x.grupos).sort((a, b) => b[1] - a[1]).map(([g, n]) => ({ grupo: g, cliques: n })) }))
    .sort((a, b) => (b.seriaBarrado - a.seriaBarrado) || (b.links - a.links) || (b.cliques - a.cliques))
    .slice(0, Math.min(500, Math.max(1, top || 50)));
  const grupos = Object.entries(d.grupos)
    .map(([g, x]) => ({ grupo: g, ...x, pct: x.cliques ? Math.round(1000 * x.seriaBarrado / x.cliques) / 10 : 0 }))
    .sort((a, b) => b.seriaBarrado - a.seriaBarrado);
  // Quem abre boa parte de um grupo e ainda nao foi barrado em oferta hoje
  const suspeitos = Object.entries(d.ips).filter(([, x]) => x.cob && !(bloqueiosPorTipo(x).oferta > 0)).map(([h, x]) => {
    const [grupo, n] = Object.entries(x.cob).sort((a, b) => b[1] - a[1])[0] || ['?', 0];
    const ofertasDoGrupo = Math.max(n, (d.grupos[grupo] && d.grupos[grupo].ofertas) || 0);
    return { ip: h, codigo: codigoDe(h), grupo, links: n, ofertasDoGrupo, pct: ofertasDoGrupo ? Math.round(100 * n / ofertasDoGrupo) : 0,
      cliques: x.cliques, ua: x.ua || null, provedor: x.provedor || null, primeiro: x.primeiro || null, ultimo: x.ultimo || null,
      convitesBarrados: bloqueiosPorTipo(x).convite, atingiuLimiar: n >= LIMIAR_COBERTURA };
  }).filter(x => x.links >= LIMIAR_SUSPEITO).sort((a, b) => b.links - a.links);
  return {
    dia,
    modo: MODO,
    resumo: { cliques: d.cliques, seriaBarrado: d.seriaBarrado, pctSeriaBarrado: d.cliques ? Math.round(1000 * d.seriaBarrado / d.cliques) / 10 : 0,
      bloqueados: d.bloqueados || 0,
      relayLiberado: d.relayLiberado, ipDesconhecido: d.desconhecido, motivos: d.motivos, convites: d.convites,
      cobertura: { modo: MODO_COBERTURA, suspeitos: suspeitos.length, atingiramLimiar: suspeitos.filter(x => x.atingiuLimiar).length } },
    grupos, ips, suspeitos: suspeitos.slice(0, 30),
    atualizadoEm: d.atualizadoEm || null,
  };
}

function estado() {
  const porOrigem = {};
  for (const x of latencias) (porOrigem[x.origem] = porOrigem[x.origem] || []).push(x);
  return {
    modo: MODO,
    limiarServidor: LIMIAR_SERVIDOR,
    limiarLinks: LIMIAR_LINKS,
    limiarConvite: LIMIAR_CONVITE,
    rajadaConvite: { n: RAJADA_CONVITE_N, minutos: RAJADA_CONVITE_MS / 60000 },
    reincidentes: reincidentes.size,
    reincidentesConvite: reincidentesConvite.size,
    liberados: liberados.size,
    bloqueadosManuais: bloqueadosManuais.n,
    aparelhosBloqueados: aparelhosBloqueados.size,
    cobertura: { modo: MODO_COBERTURA, limiar: LIMIAR_COBERTURA, limiarSuspeito: LIMIAR_SUSPEITO, cobertos: cobertos.size },
    suporteWhatsapp: String(process.env.ANTI_MONITOR_SUPORTE_WA || '').replace(/\D/g, '').length >= 10,
    custoDecisaoUs: { n: custoDecisao.n, media: custoDecisao.n ? Math.round(100 * custoDecisao.totalUs / custoDecisao.n) / 100 : 0,
      max: Math.round(custoDecisao.maxUs * 100) / 100 },
    listas: FONTES.map(f => { const r = redes[f.id] || {}; return { id: f.id, excecao: !!f.excecao, faixas: r.faixas || 0,
      v4: (r.v4 || []).length, v6: (r.v6 || []).length, em: r.em || null, erro: r.erro || null }; }),
    latenciaRedirecionamentoMs: { geral: percentis(latencias),
      porOrigem: Object.fromEntries(Object.entries(porOrigem).map(([k, v]) => [k, percentis(v)])) },
    custoClassificacaoUs: { n: custoClassificacao.n, media: custoClassificacao.n ? Math.round(100 * custoClassificacao.totalUs / custoClassificacao.n) / 100 : 0,
      max: Math.round(custoClassificacao.maxUs * 100) / 100 },
  };
}

function iniciar({ fetch, ghGetJson, ghPutJson }) {
  gh = { get: ghGetJson, put: ghPutJson };
  const t1 = setTimeout(() => carregarTudo(fetch), PRIMEIRA_MS); if (t1.unref) t1.unref();
  const t2 = setInterval(() => carregarTudo(fetch), ATUALIZAR_MS); if (t2.unref) t2.unref();
  const t3 = setInterval(() => { flush().catch(() => {}); }, FLUSH_MS); if (t3.unref) t3.unref();
  if (MODO === 'bloqueio') {
    const t4 = setTimeout(() => { carregarLiberados().then(carregarBloqueados).then(carregarReincidentes).catch(() => {}); }, 5 * 1000); if (t4.unref) t4.unref();
    const t5 = setInterval(() => { carregarLiberados().then(carregarBloqueados).then(carregarReincidentes).catch(() => {}); }, RECARREGAR_MS); if (t5.unref) t5.unref();
  }
}

module.exports = { iniciar, decidir, decidirConvite, observarConvite,paginaBloqueio, buscarCodigo, liberar, codigoDe, observar, registrarLatencia, flush, relatorio, estado, classificarIp,
  _teste: { servidorHoje, carregarReincidentes, faixa, juntar, contem, v6Big, v4Int, carregarFonte, redes, FONTES, somarDia, diaVazio,
    linksDecisao, convitesHoje, convitesRecentes, LIMIAR_LINKS, LIMIAR_CONVITE, RAJADA_CONVITE_N, RAJADA_CONVITE_MS,
    ehReincidente: h => reincidentes.has(h), ehReincidenteConvite: h => reincidentesConvite.has(h),
    cobertura, humanosHoje, hashUa, carregarBloqueados, MODO_COBERTURA, LIMIAR_COBERTURA, LIMIAR_SUSPEITO, TETO_CODS,
    cobertos: () => cobertos, liberados: () => liberados, usarGh: x => { gh = x; } } };
