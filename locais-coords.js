'use strict';
// Coordenadas de estacoes de trem e portos (texto livre das reservas de trem e
// ferry do concierge) para o mapa de rotas do portal do cliente.
// SEMENTE = locais ja conferidos. O resto vem do cache dados/concierge/locais-coords.json,
// preenchido sozinho pela IA do proxy (criarResolvedor). Formato de cada local:
// chave -> [lat, lng, cidade, pais]. A cidade segue a grafia da tabela de aeroportos
// (aeroportos-coords.js) para o contador de cidades do portal nao duplicar.

function chaveLocal(nome) {
  return String(nome == null ? '' : nome)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SEMENTE = {
  'madrid p atocha': [40.4066, -3.6892, 'Madri', 'ES'],
  'toledo': [39.8623, -4.0113, 'Toledo', 'ES'],
  'tirano': [46.2158, 10.1689, 'Tirano', 'IT'],
  'st moritz': [46.4983, 9.8460, 'St. Moritz', 'CH'],
  'milano centrale': [45.4861, 9.2044, 'Milão', 'IT'],
  'venezia s lucia': [45.4410, 12.3210, 'Veneza', 'IT'],
  'firenze s m novella': [43.7765, 11.2480, 'Firenze', 'IT'],
  'como lago': [45.8147, 9.0803, 'Como', 'IT'],
  'verona porta nuova': [45.4289, 10.9825, 'Verona', 'IT'],
  'bologna centrale': [44.5058, 11.3430, 'Bologna', 'IT'],
  'interlaken ost': [46.6905, 7.8690, 'Interlaken', 'CH'],
  'jungfraujoch': [46.5474, 7.9852, 'Jungfraujoch', 'CH'],
  'geneve cff': [46.2103, 6.1424, 'Genebra', 'CH'],
  'paris gare de lyon': [48.8443, 2.3743, 'Paris', 'FR'],
  'paris gare du nord': [48.8809, 2.3553, 'Paris', 'FR'],
  'brig': [46.3194, 7.9880, 'Brig', 'CH'],
  'amalfi': [40.6333, 14.6029, 'Amalfi', 'IT'],
  'capri': [40.5575, 14.2378, 'Capri', 'IT'],
  'napoli': [40.8376, 14.2545, 'Napoli', 'IT'],
  'salerno': [40.6750, 14.7730, 'Salerno', 'IT'],
  'salerno concordia': [40.6748, 14.7665, 'Salerno', 'IT'],
  'roma termini': [41.9010, 12.5010, 'Roma', 'IT'],
  'amsterdam centraal': [52.3791, 4.9003, 'Amsterdã', 'NL'],
  'dusseldorf hbf': [51.2200, 6.7940, 'Düsseldorf', 'DE'],
  'london st pancras int l': [51.5320, -0.1263, 'Londres', 'GB'],
};

function ehTremOuFerry(r) {
  return r && r.tipo === 'carro' && (r.subtipo === 'trem' || r.subtipo === 'ferry');
}

// Pares [embarque, desembarque] de ida e de volta de uma reserva de trem/ferry.
function paresDaReserva(r) {
  const t = v => String(v == null ? '' : v).trim();
  const pares = [[t(r.retLocal), t(r.devLocal)]];
  if (t(r.voltaData)) pares.push([t(r.voltaOrigem) || t(r.devLocal), t(r.voltaDestino) || t(r.retLocal)]);
  return pares;
}

// Nomes distintos (texto original) de estacoes/portos das reservas de trem e ferry.
// Trecho com a mesma chave nas duas pontas (ex.: so o pais) fica de fora.
function nomesDeLocais(reservas) {
  const vistos = new Set(), out = [];
  (Array.isArray(reservas) ? reservas : []).forEach(r => {
    if (!ehTremOuFerry(r)) return;
    paresDaReserva(r).forEach(([a, b]) => {
      const ka = chaveLocal(a), kb = chaveLocal(b);
      if (!ka || !kb || ka === kb) return;
      [[a, ka], [b, kb]].forEach(([nome, k]) => {
        if (vistos.has(k)) return;
        vistos.add(k); out.push(nome);
      });
    });
  });
  return out;
}

function promptLocais(nomes) {
  return 'Você recebe nomes de estações de trem, portos ou cidades digitados à mão em reservas de trem e ferry de uma agência de viagens brasileira. ' +
    'Os nomes podem estar em várias línguas e com abreviações (ex.: "P.ATOCHA", "S. M. Novella", "CFF", "Hbf", "Int\'l").\n' +
    'Para cada nome, devolva a coordenada da estação ou do porto; se o nome for só a cidade, a coordenada do centro da cidade.\n' +
    'Campo "cidade": o nome usual da cidade em português do Brasil. Campo "pais": código ISO de 2 letras do país.\n' +
    'Se o nome não for um lugar específico (ex.: só um país, "a definir"), devolva lat e lng null.\n' +
    'Retorne SOMENTE um JSON válido, sem markdown: um array na mesma ordem dos nomes, cada item ' +
    '{"nome": <nome recebido>, "lat": número, "lng": número, "cidade": string, "pais": string}.\n\n' +
    'NOMES:\n' + JSON.stringify(nomes);
}

function itemValido(it) {
  if (!it || typeof it !== 'object') return null;
  const lat = it.lat, lng = it.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const cidade = typeof it.cidade === 'string' ? it.cidade.trim() : '';
  if (!cidade || cidade.length > 60) return null;
  const pais = typeof it.pais === 'string' ? it.pais.trim() : '';
  if (!/^[A-Z]{2}$/.test(pais)) return null;
  return [Math.round(lat * 1e4) / 1e4, Math.round(lng * 1e4) / 1e4, cidade, pais];
}

const RECARREGAR_MS = 10 * 60 * 1000;
const NOVA_TENTATIVA_MS = 7 * 24 * 3600 * 1000;
const FALHA_LEITURA_MS = 60 * 1000;
const FALHA_IA_MS = 10 * 60 * 1000;
const LOTE = 40;

// deps: lerCache() -> {locais, naoResolvidos} | null (arquivo inexistente); lanca em erro de leitura.
//       gravarCache(estado) -> grava {atualizadoEm, locais, naoResolvidos}.
//       perguntarIA(nomes) -> array na mesma ordem (ver promptLocais).
function criarResolvedor({ lerCache, gravarCache, perguntarIA, log } = {}) {
  const avisar = (...a) => { try { (log || console.warn)(...a); } catch (e) { /* nada */ } };
  const estado = { locais: {}, naoResolvidos: {} };
  let carregadoEm = 0, falhouLeituraEm = 0, iaFalhouEm = 0, emAndamento = null, carregando = null;

  function tabela() {
    return Object.assign({}, estado.locais, SEMENTE);
  }

  function carregar() {
    if (!carregando) carregando = carregarAgora().finally(() => { carregando = null; });
    return carregando;
  }
  async function carregarAgora() {
    const agora = Date.now();
    if (carregadoEm && agora - carregadoEm < RECARREGAR_MS) return true;
    if (!carregadoEm && falhouLeituraEm && agora - falhouLeituraEm < FALHA_LEITURA_MS) return false;
    try {
      const lido = typeof lerCache === 'function' ? await lerCache() : null;
      if (lido && typeof lido === 'object') {
        if (lido.locais && typeof lido.locais === 'object') Object.assign(estado.locais, lido.locais);
        if (lido.naoResolvidos && typeof lido.naoResolvidos === 'object') Object.assign(estado.naoResolvidos, lido.naoResolvidos);
      }
      carregadoEm = agora;
      return true;
    } catch (e) {
      falhouLeituraEm = agora;
      avisar('[locais-coords] leitura do cache falhou:', e && e.message);
      return !!carregadoEm; // ja carregado antes: segue com a memoria
    }
  }

  function faltando(nomes) {
    const agora = Date.now(), vistos = new Set(), out = [];
    (nomes || []).forEach(n => {
      const nome = String(n == null ? '' : n).trim().slice(0, 120);
      const k = chaveLocal(nome);
      if (!k || vistos.has(k)) return;
      vistos.add(k);
      if (SEMENTE[k] || estado.locais[k]) return;
      const quando = Date.parse(estado.naoResolvidos[k] || '');
      if (Number.isFinite(quando) && agora - quando < NOVA_TENTATIVA_MS) return;
      out.push(nome);
    });
    return out;
  }

  async function resolver(nomes) {
    let mudou = false;
    for (let i = 0; i < nomes.length; i += LOTE) {
      const lote = nomes.slice(i, i + LOTE);
      let resp;
      try {
        resp = await perguntarIA(lote);
        if (!Array.isArray(resp)) throw new Error('resposta da IA nao e array');
      } catch (e) {
        avisar('[locais-coords] IA falhou:', e && e.message);
        iaFalhouEm = Date.now();
        continue; // nao marca como nao resolvido: tenta de novo na proxima leitura
      }
      const porChave = new Map();
      resp.forEach(it => { if (it && typeof it.nome === 'string') porChave.set(chaveLocal(it.nome), it); });
      const agoraIso = new Date().toISOString();
      lote.forEach((nome, j) => {
        const k = chaveLocal(nome);
        // casa pelo nome devolvido; sem ele, pela posicao (so se a IA devolveu a lista inteira)
        const it = porChave.get(k) || (resp.length === lote.length ? resp[j] : null);
        const v = itemValido(it);
        if (v) { estado.locais[k] = v; delete estado.naoResolvidos[k]; } else estado.naoResolvidos[k] = agoraIso;
        mudou = true;
      });
    }
    if (mudou && typeof gravarCache === 'function') {
      try {
        await gravarCache({ atualizadoEm: new Date().toISOString(), locais: Object.assign({}, estado.locais), naoResolvidos: Object.assign({}, estado.naoResolvidos) });
      } catch (e) { avisar('[locais-coords] gravacao do cache falhou:', e && e.message); }
    }
  }

  async function garantir(nomes, esperaMs) {
    const espera = Number.isFinite(esperaMs) && esperaMs >= 0 ? esperaMs : 3500;
    let timer;
    try {
      const trabalho = (async () => {
        if (!(await carregar())) return;
        if (emAndamento) { await emAndamento; return; }
        const lista = faltando(nomes);
        if (!lista.length || typeof perguntarIA !== 'function') return;
        // IA falhou ha pouco (sem chave, fora do ar): nao insiste a cada leitura do portal
        if (iaFalhouEm && Date.now() - iaFalhouEm < FALHA_IA_MS) return;
        emAndamento = resolver(lista)
          .catch(e => avisar('[locais-coords] resolucao falhou:', e && e.message))
          .finally(() => { emAndamento = null; });
        await emAndamento;
      })().catch(e => avisar('[locais-coords]', e && e.message));
      const prazo = new Promise(ok => { timer = setTimeout(ok, espera); if (timer && timer.unref) timer.unref(); });
      await Promise.race([trabalho, prazo]);
    } catch (e) {
      avisar('[locais-coords]', e && e.message);
    } finally {
      clearTimeout(timer);
    }
  }

  return { tabela, garantir };
}

module.exports = { chaveLocal, SEMENTE, nomesDeLocais, criarResolvedor, promptLocais };
