'use strict';
// Portal do cliente do Travel Concierge (concierge/portal.html) — monta, no
// servidor, o que o cliente pode ver: viagens, reservas (so campos de exibicao),
// forma de pagamento e economia de cada reserva, de cada viagem e do periodo.
//
// Regras:
//  - Economia: vale a congelada na reserva (economiaGerada, gravada pelo painel
//    com as premissas do dia do cadastro). Reserva antiga sem esse campo e
//    calculada aqui com a MESMA regra de calcularEconomia do concierge/index.html
//    e do concierge/lembrete-voo.js — mudou la, mude aqui.
//  - O cliente ve a economia em R$ e como pagou (pontos, programa, parte em
//    dinheiro). Nunca vai o valor do milheiro nem a tarifa de referencia.
//  - Campos internos (obs, grupo, pdf, anexos, cartao do seguro) nao saem.

const VALORES_PONTOS_PADRAO = {
  'AAdvantage': 100, 'ALL Accor': 80, 'Azul Fidelidade': 13, 'Esfera': 30,
  'Executive Club': 60.90, 'Finnair Plus': 60.90, 'Iberia Plus': 60.90,
  'LATAM Pass': 26, 'Livelo': 30, 'Privilege Club': 60.90, 'Smiles': 16, 'SUMA': 80,
};

function parseValorBR(v) {
  let s = String(v == null ? '' : v).replace(/[^\d,.]/g, '');
  if (!s) return 0;
  if (s.indexOf(',') >= 0) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    const partes = s.split('.');
    if (partes.length > 2) s = partes.join('');
    else if (partes.length === 2 && partes[1].length === 3) s = partes.join('');
  }
  return parseFloat(s) || 0;
}
const fmtBRL    = n => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPontos = n => Math.round(Number(n) || 0).toLocaleString('pt-BR');
const arred     = n => Math.round((Number(n) || 0) * 100) / 100;

function valorMilheiro(programa, valoresPontos) {
  if (!programa) return 0;
  let v = (valoresPontos || {})[programa];
  if (v === undefined || v === null || v === '') v = VALORES_PONTOS_PADRAO[programa];
  if (v === undefined || v === null || v === '') return 0;
  return parseValorBR(v) || 0;
}

const ehLocacao = r => r.tipo === 'carro' && r.subtipo === 'locacao';

// Pontos usados e programa de uma reserva paga (no todo ou em parte) com pontos.
function pontosUsados(r) {
  const te = r.tipoEmissao || '';
  if (te !== 'milhas' && te !== 'pontos_dinheiro') return { pontos: 0, programa: '' };
  if (r.tipo === 'voo') {
    return { pontos: parseValorBR(r.milhasTotal) || (parseValorBR(r.milhas) * (parseInt(r.pax, 10) || 1)), programa: r.programa || '' };
  }
  if (r.tipo === 'pacote') return { pontos: parseValorBR(r.milhasTotal), programa: r.programa || '' };
  return { pontos: parseValorBR(r.valorMilhas), programa: r.programaMilhas || '' };
}

// Mesma conta do painel; devolve so o valor (0 = sem economia calculavel).
function calcularEconomia(r, valoresPontos) {
  if (!r) return 0;
  const te = r.tipoEmissao || '';
  if (r.tipo === 'pacote') {
    const ref = parseValorBR(r.valorAereoAvulso) + parseValorBR(r.valorHotelAvulso);
    if (!ref) return 0;
    let custo = 0;
    if (te === 'dinheiro') {
      custo = parseValorBR(r.valorPacote);
      if (!custo) return 0;
    } else if (te === 'milhas' || te === 'pontos_dinheiro') {
      const pts = parseValorBR(r.milhasTotal), vm = valorMilheiro(r.programa, valoresPontos);
      if (!pts || !vm) return 0;
      custo = pts / 1000 * vm + (te === 'pontos_dinheiro' ? (parseValorBR(r.valorParteDinheiro) || 0) : 0);
    } else return 0;
    return ref - custo;
  }
  if (r.tipo !== 'voo' && r.tipo !== 'hotel' && r.tipo !== 'seguro' && !ehLocacao(r)) return 0;

  if (te === 'milhas' || te === 'pontos_dinheiro') {
    const { pontos, programa } = pontosUsados(r);
    let ref;
    if (r.tipo === 'voo') {
      const tar = parseValorBR(r.valor);
      ref = (r.tarifaBase === 'total') ? tar : tar * (parseInt(r.pax, 10) || 1);
    } else {
      ref = parseValorBR(r.valorTarifaPagante);
    }
    const vm = valorMilheiro(programa, valoresPontos);
    if (!ref || !pontos || !vm) return 0;
    const din = (te === 'pontos_dinheiro') ? (parseValorBR(r.valorParteDinheiro) || 0) : 0;
    return ref - pontos / 1000 * vm - din;
  }
  if (te === 'balcao' && r.tipo === 'voo') {
    const tarB = parseValorBR(r.valor);
    const refB = (r.tarifaBase === 'total') ? tarB : tarB * (parseInt(r.paxBalcao, 10) || 1);
    const custoB = parseValorBR(r.valorTotalBalcao);
    if (!refB || !custoB) return 0;
    return refB - custoB;
  }
  if (te === 'dinheiro_acumulo') {
    const progA = (r.tipo === 'voo') ? (r.programaAcumuloVoo || '') : (r.programaAcumulo || '');
    const ptsA = parseValorBR(r.milhasAcumulo), vmA = valorMilheiro(progA, valoresPontos);
    if (!ptsA || !vmA) return 0;
    return ptsA / 1000 * vmA;
  }
  return 0;
}

// Estrategia usada na reserva (chave estavel + rotulo para o cliente).
const ESTRATEGIAS = {
  resgate:         'Resgate com pontos',
  pontos_dinheiro: 'Pontos + dinheiro',
  balcao:          'Emissão com milhas de terceiros',
  acumulo:         'Compra com acúmulo de pontos',
  pacote:          'Pacote aéreo + hospedagem',
};
function estrategiaDe(r) {
  const te = r.tipoEmissao || '';
  if (r.tipo === 'pacote') return 'pacote';
  if (te === 'pontos_dinheiro') return 'pontos_dinheiro';
  if (te === 'milhas') return 'resgate';
  if (te === 'balcao') return 'balcao';
  if (te === 'dinheiro_acumulo') return 'acumulo';
  return '';
}

// Como a reserva foi paga, em texto para o cliente.
function pagamentoDe(r) {
  const te = r.tipoEmissao || '';
  const rs = v => { const n = parseValorBR(v); return n ? 'R$ ' + fmtBRL(n) : ''; };
  if (te === 'milhas' || te === 'pontos_dinheiro') {
    const { pontos, programa } = pontosUsados(r);
    if (!pontos) return '';
    const unidade = (r.tipo === 'voo' || r.tipo === 'pacote') ? 'milhas' : 'pontos';
    let txt = fmtPontos(pontos) + ' ' + unidade + (programa ? ' ' + programa : '');
    const din = te === 'pontos_dinheiro' ? rs(r.valorParteDinheiro) : '';
    return din ? txt + ' + ' + din : txt;
  }
  if (r.tipo === 'pacote') return te === 'dinheiro' ? rs(r.valorPacote) : '';
  if (te === 'balcao') return rs(r.valorTotalBalcao);
  if (te === 'dinheiro_acumulo') {
    const prog = (r.tipo === 'voo') ? (r.programaAcumuloVoo || '') : (r.programaAcumulo || '');
    const pts = parseValorBR(r.milhasAcumulo);
    const base = rs(r.valorAcumulo);
    const acum = pts ? 'acumulou ' + fmtPontos(pts) + ' pontos' + (prog ? ' ' + prog : '') : '';
    return [base, acum].filter(Boolean).join(' · ');
  }
  if (te === 'dinheiro') return rs(r.valorDinheiro);
  return '';
}

const TIPOS = {
  voo: 'Passagens aéreas', hotel: 'Hospedagem', pacote: 'Pacotes', locacao: 'Aluguel de carro',
  transporte: 'Transporte', passeio: 'Passeios', seguro: 'Seguro viagem',
};
function grupoTipo(r) {
  if (r.tipo === 'carro') return ehLocacao(r) ? 'locacao' : 'transporte';
  if (r.tipo === 'transfer') return 'transporte';
  return TIPOS[r.tipo] ? r.tipo : 'transporte';
}

// So o que o cliente precisa para reconhecer e usar a reserva.
const CAMPOS_CLIENTE = [
  'id', 'tipo', 'subtipo', 'cliente', 'cadastro',
  'origem', 'destino', 'conexao', 'dataIda', 'dataChegadaIda', 'cia', 'ciaIda', 'nvooIda', 'horaPartida', 'horaChegada',
  'dataVolta', 'dataChegadaVolta', 'ciaVolta', 'nvooVolta', 'origemVolta', 'destinoVolta', 'conexaoVolta',
  'horaPartidaVolta', 'horaChegadaVolta', 'classe', 'pnr', 'pax', 'passageiros',
  'hotelNome', 'hotelDestino', 'checkin', 'checkout', 'noites', 'conf', 'hospedes',
  'pacoteOperadora', 'pacoteLocalizador',
  'locadora', 'retLocal', 'devLocal', 'retData', 'devData', 'categoria', 'horaRetirada', 'horaDevolucao',
  'horaTransfer', 'horaChegadaTransp', 'dataTransfer', 'operadora', 'veiculo',
  'voltaOrigem', 'voltaDestino', 'voltaData', 'voltaHora', 'voltaHoraChegada', 'voltaOperadora', 'voltaConf',
  'passeioNome', 'dataPasseio', 'hora',
  'seguradora', 'seguroPlano', 'seguroInicio', 'seguroFim', 'seguroDias', 'seguroTerritorio', 'seguroCobertura', 'seguroEmergencia',
];

function reservaDoCliente(r, valoresPontos) {
  const out = {};
  CAMPOS_CLIENTE.forEach(k => {
    const v = r[k];
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  });
  let eco = parseValorBR(r.economiaGerada);
  if (!(eco > 0)) eco = calcularEconomia(r, valoresPontos);
  out.economia   = eco > 0 ? arred(eco) : 0;
  out.estrategia = estrategiaDe(r);
  out.pagamento  = pagamentoDe(r);
  out.grupoTipo  = grupoTipo(r);
  return out;
}

// ── De quem e a viagem/reserva ───────────────────────────────────────────────
// O nome no cadastro e o nome escrito na viagem/reserva nem sempre sao iguais
// ("Ana" x "Ana Souza Lima"). Casa quando um e o comeco do outro; se o mesmo
// nome servir tambem para OUTRO cliente (outro e-mail), so vale nome identico.
function tokensNome(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}
function comecaIgual(a, b) {
  const n = Math.min(a.length, b.length);
  if (!n) return false;
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}
function criarCasador(baseClientes, email) {
  const meus = [], outros = [];
  (baseClientes || []).forEach(c => {
    const t = tokensNome(c && c.nome);
    if (!t.length) return;
    const e = String((c && c.email) || '').trim().toLowerCase();
    (e === email ? meus : outros).push(t);
  });
  function nomeEhMeu(nome) {
    const t = tokensNome(nome);
    if (!t.length) return false;
    const m = meus.filter(x => comecaIgual(x, t));
    if (!m.length) return false;
    if (!outros.some(x => comecaIgual(x, t))) return true;
    return m.some(x => x.join(' ') === t.join(' '));
  }
  return function campoEhMeu(campo) {
    if (!campo) return false;
    const lista = Array.isArray(campo) ? campo : String(campo).split(',');
    return lista.some(nomeEhMeu);
  };
}

function viagemDoCliente(v) {
  const out = {};
  ['id', 'nome', 'clientes', 'inicio', 'fim', 'destino', 'urlRoteiro', 'slugRoteiro', 'roteiroPubEm'].forEach(k => {
    if (v[k] !== undefined && v[k] !== null && v[k] !== '') out[k] = v[k];
  });
  out.atividades = (Array.isArray(v.atividades) ? v.atividades : []).map(a => ({
    nome: a.nome || '', titulo: a.titulo || '', descricao: a.descricao || '',
    icon: a.icon || '', status: a.status || 'pendente', reservaId: a.reservaId || '',
  }));
  return out;
}

function somarEm(mapa, chave, rotulo, valor) {
  if (!mapa[chave]) mapa[chave] = { chave, rotulo, economia: 0, reservas: 0 };
  mapa[chave].economia = arred(mapa[chave].economia + valor);
  mapa[chave].reservas++;
}

// Corpo da resposta de GET /concierge/portal.
function montarPortal({ email, baseClientes, viagens, reservas, valoresPontos }) {
  email = String(email || '').trim().toLowerCase();
  const clientes = (baseClientes || [])
    .map(c => ({ nome: String((c && c.nome) || '').trim(), email: String((c && c.email) || '').trim().toLowerCase() }))
    .filter(c => c.email === email && c.nome);
  const vazio = { ok: true, clientes: [], nomesCliente: [], viagens: [], reservas: [], resumo: null };
  if (!email || !clientes.length) return vazio;

  const ehMeu = criarCasador(baseClientes, email);
  const minhasViagens = (Array.isArray(viagens) ? viagens : []).filter(v => v && ehMeu(v.clientes));
  // Reserva entra por estar no nome do cliente. Reserva no nome de outra pessoa
  // so entra pela viagem quando a viagem e SO dele (ex.: passagem do conjuge na
  // viagem da familia). Em viagem dividida com outro cliente, cada um ve so as
  // suas; reserva sem nome dentro da viagem aparece para todos.
  const idsExclusivos = new Set(), idsDivididos = new Set();
  minhasViagens.forEach(v => {
    const nomes = String(v.clientes || '').split(',').map(s => s.trim()).filter(Boolean);
    const soMinha = nomes.every(n => ehMeu([n]));
    (v.atividades || []).forEach(a => { if (a && a.reservaId) (soMinha ? idsExclusivos : idsDivididos).add(a.reservaId); });
  });
  const todas = (Array.isArray(reservas) ? reservas : []).filter(Boolean);
  const brutas = todas.filter(r => ehMeu(r.cliente) || idsExclusivos.has(r.id)
    || (idsDivididos.has(r.id) && !String(r.cliente || '').trim()));
  const idsDeOutros = new Set(todas.filter(r => idsDivididos.has(r.id)).map(r => r.id));
  brutas.forEach(r => idsDeOutros.delete(r.id));
  const porIdBruta = new Map(brutas.map(r => [r.id, r]));
  const minhasReservas = brutas.map(r => reservaDoCliente(r, valoresPontos));
  const porId = new Map(minhasReservas.map(r => [r.id, r]));

  const outViagens = minhasViagens.map(v => {
    const o = viagemDoCliente(v);
    o.atividades = o.atividades.filter(a => !(a.reservaId && idsDeOutros.has(a.reservaId)));
    const vistos = new Set();
    let eco = 0, n = 0;
    o.atividades.forEach(a => {
      const r = a.reservaId && porId.get(a.reservaId);
      if (!r || vistos.has(r.id)) return;
      vistos.add(r.id); n++; eco += r.economia || 0;
    });
    o.economia = arred(eco);
    o.reservas = n;
    return o;
  });

  const porTipo = {}, porEstrategia = {}, pontos = {};
  let total = 0, comEconomia = 0;
  minhasReservas.forEach(r => {
    const b = porIdBruta.get(r.id);
    const pu = pontosUsados(b);
    if (pu.pontos > 0 && pu.programa) pontos[pu.programa] = Math.round((pontos[pu.programa] || 0) + pu.pontos);
    if (!(r.economia > 0)) return;
    total += r.economia; comEconomia++;
    somarEm(porTipo, r.grupoTipo, TIPOS[r.grupoTipo] || 'Outros', r.economia);
    if (r.estrategia) somarEm(porEstrategia, r.estrategia, ESTRATEGIAS[r.estrategia], r.economia);
  });
  const ordenar = m => Object.values(m).sort((a, b) => b.economia - a.economia);
  const datas = brutas.map(r => String(r.cadastro || '')).filter(d => /^\d{4}-\d{2}-\d{2}/.test(d)).sort();

  return {
    ok: true,
    clientes,
    nomesCliente: clientes.map(c => c.nome),
    viagens: outViagens,
    reservas: minhasReservas,
    resumo: {
      economiaTotal: arred(total),
      reservas: minhasReservas.length,
      reservasComEconomia: comEconomia,
      viagens: outViagens.length,
      roteiros: outViagens.filter(v => v.urlRoteiro || v.slugRoteiro).length,
      desde: datas[0] || '',
      porTipo: ordenar(porTipo),
      porEstrategia: ordenar(porEstrategia),
      pontosUsados: Object.keys(pontos).map(p => ({ programa: p, pontos: pontos[p] })).sort((a, b) => b.pontos - a.pontos),
    },
  };
}

module.exports = { montarPortal, calcularEconomia, pagamentoDe, estrategiaDe, criarCasador, parseValorBR, VALORES_PONTOS_PADRAO };
