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

// Desconto de uma reserva em dinheiro: valor normal (sem o beneficio) − valor pago. Vazio = nao informado;
// valor pago 0 informado conta (ex.: reserva paga com voucher).
function descontoDinheiro(r) {
  const normal = parseValorBR(r.valorNormal);
  const bruto = r.tipoEmissao === 'dinheiro_acumulo' ? r.valorAcumulo : r.valorDinheiro;
  const informado = String(bruto == null ? '' : bruto).trim() !== '';
  const pago = parseValorBR(bruto) || 0;
  return (normal && informado && normal > pago) ? normal - pago : 0;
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
    return ((ptsA && vmA) ? ptsA / 1000 * vmA : 0) + descontoDinheiro(r);
  }
  if (te === 'dinheiro') return descontoDinheiro(r);
  return 0;
}

// Estrategia usada na reserva (chave estavel + rotulo para o cliente).
const ESTRATEGIAS = {
  resgate:         'Resgate com pontos',
  pontos_dinheiro: 'Pontos + dinheiro',
  balcao:          'Emissão com milhas de terceiros',
  acumulo:         'Compra com acúmulo de pontos',
  pacote:          'Pacote aéreo + hospedagem',
  desconto:        'Compra com desconto',
};
function estrategiaDe(r) {
  const te = r.tipoEmissao || '';
  if (r.tipo === 'pacote') return 'pacote';
  if (te === 'pontos_dinheiro') return 'pontos_dinheiro';
  if (te === 'milhas') return 'resgate';
  if (te === 'balcao') return 'balcao';
  if (te === 'dinheiro_acumulo') return 'acumulo';
  if (te === 'dinheiro' && descontoDinheiro(r) > 0) return 'desconto';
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
  'horaPartidaVolta', 'horaChegadaVolta', 'classe', 'pnr', 'numCompra', 'pax', 'passageiros',
  'hotelNome', 'hotelDestino', 'checkin', 'checkout', 'noites', 'conf', 'hospedes',
  'pacoteOperadora', 'pacoteLocalizador',
  'locadora', 'retLocal', 'devLocal', 'retData', 'devData', 'categoria', 'horaRetirada', 'horaDevolucao',
  'horaTransfer', 'horaChegadaTransp', 'dataTransfer', 'operadora', 'veiculo',
  'voltaOrigem', 'voltaDestino', 'voltaData', 'voltaHora', 'voltaHoraChegada', 'voltaOperadora', 'voltaConf',
  'passeioNome', 'dataPasseio', 'hora',
  'seguradora', 'seguroPlano', 'seguroInicio', 'seguroFim', 'seguroDias', 'seguroTerritorio', 'seguroCobertura', 'seguroEmergencia',
];

// Quando a reserva ACONTECE na viagem (nao quando foi cadastrada): 'AAAA-MM-DD HH:MM'.
// E por ela que o portal ordena as reservas dentro da viagem.
function quandoDaReserva(r) {
  const pares = [['dataIda', 'horaPartida'], ['checkin', ''], ['retData', 'horaRetirada'], ['dataTransfer', 'horaTransfer'],
    ['dataPasseio', 'hora'], ['seguroInicio', ''], ['voltaData', 'voltaHora'], ['dataVolta', 'horaPartidaVolta'], ['checkout', ''], ['devData', '']];
  for (const [d, h] of pares) {
    const data = String(r[d] || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
    const hora = String((h && (r[h] || r.horaTransfer || r.horaRetirada)) || '');
    // sem hora: hospedagem e seguro ficam depois do voo do mesmo dia
    return data + ' ' + (/^\d{2}:\d{2}/.test(hora) ? hora.slice(0, 5) : '23:59');
  }
  return '';
}
function porQuando(a, b) {
  const qa = a.quando || '9999', qb = b.quando || '9999';
  return qa < qb ? -1 : qa > qb ? 1 : 0;
}

// Mapa de rotas do portal: trechos voados (ou a voar) e os aeroportos deles com
// coordenadas. Conexao vira dois trechos. Aeroporto fora da tabela = trecho fora do mapa.
// Trem e ferry (reserva 'carro' com subtipo trem|ferry) tambem viram trechos, entre a
// estacao/porto de embarque e de desembarque (texto livre). A coordenada vem de `locais`
// (chave de locais-coords.js -> [lat, lng, cidade, pais]; sem ele, so a SEMENTE). O ponto
// entra em `aeroportos` com codigo L_<chave>, `nome` e `local: true`. Cada trecho leva
// `modo`: 'voo' | 'trem' | 'ferry'. Local sem coordenada = trecho fora do mapa.
function iatas(v) { return String(v || '').toUpperCase().match(/\b[A-Z]{3}\b/g) || []; }
function kmEntre(a, b) {
  const R = 6371, rad = x => x * Math.PI / 180;
  const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function mapaDoCliente(reservas, viagens, locais) {
  let coords;
  try { coords = require('./aeroportos-coords'); } catch (e) { return null; }
  const viagemDe = new Map();
  (viagens || []).forEach(v => (v.atividades || []).forEach(a => { if (a.reservaId && !viagemDe.has(a.reservaId)) viagemDe.set(a.reservaId, v); }));
  const aeroportos = {}, trechos = [];
  let km = 0;
  const perna = (r, pontos, data, hora, cia, voo, sentido) => {
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(data || ''))) return;
    for (let i = 0; i + 1 < pontos.length; i++) {
      const de = pontos[i], para = pontos[i + 1];
      const a = coords[de], b = coords[para];
      if (!a || !b || de === para) continue;
      aeroportos[de]   = { lat: a[0], lng: a[1], cidade: a[2], pais: a[3] };
      aeroportos[para] = { lat: b[0], lng: b[1], cidade: b[2], pais: b[3] };
      const d = kmEntre(a, b);
      km += d;
      const v = viagemDe.get(r.id);
      trechos.push({
        de, para, data: String(data).slice(0, 10), hora: i === 0 ? String(hora || '').slice(0, 5) : '',
        cia: String(cia || ''), voo: pontos.length === 2 ? String(voo || '') : '', sentido, modo: 'voo',
        _k: String(data).slice(0, 10) + ' ' + (String(hora || '').slice(0, 5) || '99:99') + ' ' + String(100 + trechos.length),
        km: Math.round(d), reservaId: r.id, viagemId: v ? v.id : '', viagem: v ? String(v.nome || '') : '',
      });
    }
  };
  (reservas || []).forEach(r => {
    if (r.tipo !== 'voo' && r.tipo !== 'pacote') return;
    const o = iatas(r.origem)[0], d = iatas(r.destino).pop();
    if (!o || !d) return;
    perna(r, [o, ...iatas(r.conexao), d], r.dataIda, r.horaPartida, r.ciaIda || r.cia, r.nvooIda, 'ida');
    if (r.dataVolta) {
      const ov = iatas(r.origemVolta)[0] || d, dv = iatas(r.destinoVolta).pop() || o;
      perna(r, [ov, ...iatas(r.conexaoVolta), dv], r.dataVolta, r.horaPartidaVolta, r.ciaVolta || r.ciaIda || r.cia, r.nvooVolta, 'volta');
    }
  });
  // Trem e ferry: depois dos voos; a ordenacao por data/hora junta tudo.
  let tabLocais = locais && typeof locais === 'object' ? locais : null, chaveLocal = null;
  try {
    const lc = require('./locais-coords');
    chaveLocal = lc.chaveLocal;
    if (!tabLocais) tabLocais = lc.SEMENTE;
  } catch (e) { chaveLocal = null; }
  const pontoLocal = (nome) => {
    const k = chaveLocal(nome);
    const c = k && tabLocais[k];
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
    const cod = 'L_' + k.replace(/ /g, '_');
    if (!/^L_[a-z0-9_]+$/.test(cod)) return null;
    return { k, cod, c, nome: String(nome).trim().slice(0, 60) };
  };
  const pernaLocal = (r, modo, deNome, paraNome, data, hora, cia, sentido) => {
    const dia = String(data || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return;
    const a = pontoLocal(deNome), b = pontoLocal(paraNome);
    if (!a || !b || a.k === b.k) return;
    const d = kmEntre(a.c, b.c);
    if (!(d >= 1)) return;
    [a, b].forEach(p => {
      if (!aeroportos[p.cod]) aeroportos[p.cod] = { lat: p.c[0], lng: p.c[1], cidade: String(p.c[2] || ''), pais: String(p.c[3] || ''), nome: p.nome, local: true };
    });
    km += d;
    const v = viagemDe.get(r.id);
    const h = String(hora || '').slice(0, 5);
    trechos.push({
      de: a.cod, para: b.cod, data: dia, hora: h, cia: String(cia || ''), voo: '', sentido, modo,
      _k: dia + ' ' + (h || '99:99') + ' ' + String(100 + trechos.length),
      km: Math.round(d), reservaId: r.id, viagemId: v ? v.id : '', viagem: v ? String(v.nome || '') : '',
    });
  };
  if (chaveLocal && tabLocais) {
    (reservas || []).forEach(r => {
      if (!r || r.tipo !== 'carro' || (r.subtipo !== 'trem' && r.subtipo !== 'ferry')) return;
      pernaLocal(r, r.subtipo, r.retLocal, r.devLocal, r.retData, r.horaTransfer, r.locadora, 'ida');
      if (/^\d{4}-\d{2}-\d{2}/.test(String(r.voltaData || ''))) {
        pernaLocal(r, r.subtipo, r.voltaOrigem || r.devLocal, r.voltaDestino || r.retLocal, r.voltaData, r.voltaHora, r.voltaOperadora || r.locadora, 'volta');
      }
    });
  }
  if (!trechos.length) return null;
  trechos.sort((a, b) => (a._k < b._k ? -1 : a._k > b._k ? 1 : 0));
  trechos.forEach(t => { delete t._k; });
  const paises = new Set(Object.values(aeroportos).map(a => a.pais).filter(Boolean));
  return { aeroportos, trechos, km: Math.round(km), paises: paises.size };
}

// O que ainda falta reservar na viagem, lido do roteiro vinculado (ROTEIRO_DATA da
// pagina). As reservas feitas entram no roteiro sozinhas (roteiro-reservas.js marca
// o item com _res), entao pendente = item do roteiro sem reserva: hospedagem sem
// confirmacao, voo sem localizador e servico com selo de "a reservar/pendente".
// So lista (tipo, titulo, detalhe, datas): nada de valores nem de dados de terceiros.
const ROT_VAGO = /a definir|a reservar|a confirmar|a escolher|a emitir|em aberto|sugest|pendente/i;
const ROT_PENDENTE = /reservar|pendente|emitir|providenciar|comprar|prioridade|obrigat|incluir/i;
const ROT_FEITO = /confirmad|reservad|emitid|pago|conf\.|ap[oó]lice/i;
function tipoDoServico(nome) {
  const n = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/\b(ingresso|ingressos|jantar|passeio|tour)\b/.test(n)) return 'passeio';
  if (/\b(trem|trens|train|tgv|eurostar)\b/.test(n)) return 'trem';
  if (/\b(carro|locacao|aluguel de carro|locadora)\b/.test(n)) return 'carro';
  if (/\b(transfer|onibus|ferry|balsa|traslado)\b/.test(n)) return 'transporte';
  if (/\bseguro\b/.test(n)) return 'seguro';
  if (/\b(hotel|hospedagem|pousada)\b/.test(n)) return 'hospedagem';
  return 'passeio';
}
function pendenciasDoRoteiro(rd, ano) {
  if (!rd || typeof rd !== 'object') return [];
  const txt = v => String(v == null ? '' : v).trim();
  const iso = v => (/^\d{4}-\d{2}-\d{2}/.test(txt(v)) ? txt(v).slice(0, 10) : '');
  const out = [];
  (Array.isArray(rd.hospedagem) ? rd.hospedagem : []).forEach(h => {
    if (!h || h._res || txt(h.conf)) return;
    const nome = txt(h.nome);
    out.push({
      tipo: 'hospedagem', titulo: 'Hospedagem' + (txt(h.cidade) ? ' em ' + txt(h.cidade) : ''),
      detalhe: nome && !/^(hotel|hospedagem|pousada)?\s*(a definir|a reservar|a escolher|a confirmar|em aberto)/i.test(nome) ? nome.slice(0, 90) : '',
      data: iso(h.checkin), ate: iso(h.checkout), noites: parseInt(h.noites, 10) || 0,
    });
  });
  const voos = Array.isArray(rd.voos) ? rd.voos : [];
  voos.forEach(v => {
    if (!v || v._res || txt(v.pnr)) return;
    const cia = txt(v.cia);
    if (cia && !ROT_VAGO.test(cia)) return;
    const o = txt(v.origemIata).replace(/[^A-Za-z]/g, ''), d = txt(v.destinoIata).replace(/[^A-Za-z]/g, '');
    if (!o && !d) return;
    out.push({ tipo: 'voo', titulo: 'Voo ' + (o && d ? o + ' → ' + d : o ? 'saindo de ' + o : 'para ' + d), detalhe: '', data: iso(v.data), ate: '', noites: 0 });
  });
  (Array.isArray(rd.servicos) ? rd.servicos : []).forEach(s => {
    if (!s || s._res) return;
    const nome = txt(s.nome), selo = txt(s.badge);
    if (!nome || !ROT_PENDENTE.test(selo) || ROT_FEITO.test(selo)) return;
    if (/^voos?\b/i.test(nome)) return;   // voo pendente vem da lista de voos do roteiro
    const m = /\b(\d{1,2})\/(\d{1,2})\b/.exec(nome);
    const data = m && ano ? ano + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0') : '';
    out.push({ tipo: tipoDoServico(nome), titulo: nome.slice(0, 120), detalhe: '', data, ate: '', noites: 0 });
  });
  return out.sort((a, b) => ((a.data || '9999') < (b.data || '9999') ? -1 : (a.data || '9999') > (b.data || '9999') ? 1 : 0)).slice(0, 40);
}

function reservaDoCliente(r, valoresPontos) {
  const out = {};
  CAMPOS_CLIENTE.forEach(k => {
    const v = r[k];
    if (v !== undefined && v !== null && v !== '') out[k] = v;
  });
  // Reserva LATAM antiga sem numCompra: tira o nº de compra do nome do anexo do
  // comprovante (ex. Comprovante-LATAM-LA9570318GJRO.pdf). So o numero sai; os anexos nao.
  if (!out.numCompra) {
    const nomes = (Array.isArray(r.arquivosAnexos) ? r.arquivosAnexos : []).map(a => a && a.nome)
      .concat([r.arquivoAnexo && r.arquivoAnexo.nome]);
    for (const nm of nomes) {
      const m = /(?<![A-Z0-9])LA\d{6,8}[A-Z]{3,5}(?![A-Z0-9])/i.exec(String(nm || ''));
      if (m) { out.numCompra = m[0].toUpperCase(); break; }
    }
  }
  let eco = parseValorBR(r.economiaGerada);
  if (!(eco > 0)) eco = calcularEconomia(r, valoresPontos);
  out.economia   = eco > 0 ? arred(eco) : 0;
  out.estrategia = estrategiaDe(r);
  // Beneficio usado na compra em dinheiro (texto curto digitado pela equipe); o valor normal nao sai.
  if (/^dinheiro/.test(r.tipoEmissao || '') && r.beneficio && descontoDinheiro(r) > 0) out.beneficio = String(r.beneficio).slice(0, 80);
  out.pagamento  = pagamentoDe(r);
  out.grupoTipo  = grupoTipo(r);
  out.quando     = quandoDaReserva(r);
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
function montarPortal({ email, baseClientes, viagens, reservas, valoresPontos, locais }) {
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
  // Reserva com mais de um cliente (09/12/2026): r.coClientes (array de nomes)
  // tambem torna a reserva "minha"; os nomes nao vao para o cliente.
  const coDe = r => (Array.isArray(r.coClientes) ? r.coClientes : []).filter(n => String(n || '').trim());
  const brutas = todas.filter(r => ehMeu(r.cliente) || ehMeu(coDe(r)) || idsExclusivos.has(r.id)
    || (idsDivididos.has(r.id) && !String(r.cliente || '').trim() && !coDe(r).length));
  const porIdBruta = new Map(brutas.map(r => [r.id, r]));
  const minhasReservas = brutas.map(r => reservaDoCliente(r, valoresPontos)).sort(porQuando);
  const porId = new Map(minhasReservas.map(r => [r.id, r]));

  const outViagens = minhasViagens.map(v => {
    const o = viagemDoCliente(v);
    // O cliente so recebe as etapas que tem reserva dele: demanda/etapa sem reserva e interna.
    o.atividades = o.atividades.filter(a => a.reservaId && porId.has(a.reservaId))
      .sort((a, b) => porQuando(porId.get(a.reservaId), porId.get(b.reservaId)));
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
    mapa: mapaDoCliente(minhasReservas, outViagens, locais),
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

module.exports = { montarPortal, mapaDoCliente, pendenciasDoRoteiro, calcularEconomia, pagamentoDe, estrategiaDe, criarCasador, parseValorBR, VALORES_PONTOS_PADRAO };
