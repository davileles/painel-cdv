// seguranca-http.js: funções puras de segurança usadas pelo proxy (index.js).
//   caminhoAuth       normaliza req.path para as decisões de acesso
//   criarLimitador    contador em memória por chave (tentativas por janela)
//   enderecoInterno   IP de rede interna, loopback ou metadados
//   urlExternaSegura  URL http(s) cujo host não aponta para a rede interna
//   fetchExterno      fetch que valida a URL e cada redirecionamento
// Teste sem rede: node scripts/teste-seguranca-http.js
const dns = require('dns');
const net = require('net');

// O Express casa a rota sem diferenciar maiúsculas e aceita barra no fim. Quem
// decide acesso pelo caminho precisa comparar do mesmo jeito. Não decodifica %
// (o Express também casa o caminho sem decodificar).
function caminhoAuth(caminho) {
  return String(caminho || '').toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '/';
}

// Janela deslizante: até `max` tentativas por chave a cada `janelaMs`.
// `agora` é injetável para o teste.
function criarLimitador({ janelaMs, max, agora = Date.now }) {
  const porChave = new Map(); // chave -> [instantes]
  let ultimaLimpeza = agora();
  function limpar(t) {
    if (t - ultimaLimpeza < Math.min(janelaMs, 60 * 1000)) return;
    ultimaLimpeza = t;
    for (const [k, l] of porChave) if (t - l[l.length - 1] >= janelaMs) porChave.delete(k);
  }
  return {
    permitir(chave) {
      const t = agora();
      limpar(t);
      const k = String(chave);
      const l = (porChave.get(k) || []).filter(x => t - x < janelaMs);
      if (l.length >= max) { porChave.set(k, l); return false; }
      l.push(t);
      porChave.set(k, l);
      return true;
    },
    zerar(chave) { porChave.delete(String(chave)); },
  };
}

function ipv4Interno(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)   // CGNAT
    || (a === 169 && b === 254)             // link-local e metadados
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}
// IPv6 válido -> 8 números de 16 bits.
function gruposIpv6(ip) {
  let s = ip;
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const p = m[2].split('.').map(Number);
    s = m[1] + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const [ini, fim] = s.split('::');
  const a = ini ? ini.split(':') : [];
  const b = fim ? fim.split(':') : [];
  const meio = s.includes('::') ? new Array(8 - a.length - b.length).fill('0') : [];
  return [...a, ...meio, ...b].map(x => parseInt(x, 16));
}
// Texto que não é IP conta como interno (na dúvida, recusa).
function enderecoInterno(ip) {
  const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const tipo = net.isIP(s);
  if (tipo === 4) return ipv4Interno(s);
  if (tipo !== 6) return true;
  const g = gruposIpv6(s);
  const v4 = () => [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
  const zeros = n => g.slice(0, n).every(x => x === 0);
  if (zeros(6)) return g[6] === 0 ? true : ipv4Interno(v4());            // ::, ::1 e ::a.b.c.d
  if (zeros(5) && g[5] === 0xffff) return ipv4Interno(v4());             // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return ipv4Interno(v4());        // NAT64
  return (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xfe00) === 0xfc00;       // link-local e ULA
}

async function urlExternaSegura(url, { lookup } = {}) {
  let u;
  try { u = new URL(String(url)); } catch (e) { return { ok: false, motivo: 'url inválida' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, motivo: 'protocolo não permitido' };
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return { ok: false, motivo: 'url inválida' };
  if (net.isIP(host)) return enderecoInterno(host) ? { ok: false, motivo: 'endereço interno' } : { ok: true, url: u };
  if (host === 'localhost' || /\.(internal|local|localhost)$/.test(host)) return { ok: false, motivo: 'endereço interno' };
  let enderecos;
  try { enderecos = await (lookup || dns.promises.lookup)(host, { all: true }); }
  catch (e) { return { ok: false, motivo: 'host não encontrado' }; }
  const lista = (Array.isArray(enderecos) ? enderecos : [enderecos]).map(x => (x && x.address) || x).filter(Boolean);
  if (!lista.length) return { ok: false, motivo: 'host não encontrado' };
  if (lista.some(enderecoInterno)) return { ok: false, motivo: 'endereço interno' };
  return { ok: true, url: u };
}

const REDIRECIONA = new Set([301, 302, 303, 307, 308]);
async function fetchExterno(fetchFn, url, opcoes, { maxSaltos = 5, lookup } = {}) {
  let atual = String(url);
  let op = { ...(opcoes || {}), redirect: 'manual' };
  for (let salto = 0; ; salto++) {
    const v = await urlExternaSegura(atual, { lookup });
    if (!v.ok) throw Object.assign(new Error('endereço não permitido: ' + v.motivo), { code: 'URL_RECUSADA' });
    atual = v.url.toString();
    const resp = await fetchFn(atual, op);
    const destino = REDIRECIONA.has(resp.status) && resp.headers.get('location');
    if (!destino) return resp;
    if (resp.body && typeof resp.body.destroy === 'function') resp.body.destroy(); // solta a conexão
    if (salto >= maxSaltos) throw Object.assign(new Error('redirecionamentos demais'), { code: 'REDIRECIONAMENTOS' });
    try { atual = new URL(destino, atual).toString(); }
    catch (e) { throw Object.assign(new Error('endereço não permitido: redirecionamento inválido'), { code: 'URL_RECUSADA' }); }
    const metodo = String(op.method || 'GET').toUpperCase();
    if ((resp.status === 303 && metodo !== 'HEAD') || ((resp.status === 301 || resp.status === 302) && metodo === 'POST')) {
      const { body, ...resto } = op;
      const headers = Object.fromEntries(Object.entries(resto.headers || {}).filter(([k]) => !/^content-(length|type)$/i.test(k)));
      op = { ...resto, method: 'GET', headers };
    }
  }
}

module.exports = { caminhoAuth, criarLimitador, enderecoInterno, urlExternaSegura, fetchExterno };
