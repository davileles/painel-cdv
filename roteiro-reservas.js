'use strict';
// ══════════════════════════════════════════════════════════════════════════
//  Reservas do concierge → dados da página do roteiro (desde 04/12/2026,
//  decisão do Davi: "adicionei uma reserva na viagem, o roteiro precisa ser
//  atualizado sozinho").
//
//  O roteiro publicado (davileles/roteiros/<slug>/index.html) guarda tudo num
//  literal `const ROTEIRO_DATA = {...}`. Este módulo lê as reservas ligadas à
//  viagem (viagens[].atividades[].reservaId) e ajusta três listas desse literal
//  e, nos dias, só as atividades de transporte (ver abaixo); textos, resto dos
//  dias e demais campos nunca são tocados:
//    voo / pacote  → voos[]        (preenche o voo de mesma rota e data, ou cria)
//    hotel / pacote → hospedagem[] (preenche a estadia da mesma cidade/período,
//                                   inclusive "Hotel a definir", ou cria)
//    trem, transfer, ônibus, ferry, carro, passeio, seguro → servicos[]
//  Bilhetes do mesmo trecho viram UM cartão (desde 14/12/2026): voo com mesma
//  origem, destino, data, classe e nº do voo ("KL-705" = "0705" = "KL 705"; sem
//  nº, mesmo horário) junta passageiros na classe e localizadores no pnr (" · ");
//  classes diferentes ficam em cartões separados. Trem/ônibus/ferry/transfer com
//  mesma saída, chegada, data e hora juntam as reservas na meta. O `_res` do
//  cartão leva todas as chaves, separadas por vírgula; na rodada seguinte o
//  primeiro item com alguma dessas chaves vira o cartão do grupo e os outros
//  saem (criado aqui) ou voltam ao `_antes` (já existia).
//  Regras derivadas, todas reversíveis (recalculadas do zero a cada rodada):
//    · voo "a reservar" escrito à mão (sem `_res`, cia vaga, sem localizador)
//      coberto por reserva — mesmo destino, ±1 dia, origem vaga ou igual, ao
//      menos metade dos nomes citados entre os passageiros — sai de voos[] e vai
//      para `_ocultosPorReserva` (com `_cobertoPor` e `_posOriginal`); volta à
//      lista quando nenhuma reserva cobre mais. A página ignora esse campo.
//    · serviço com selo de pendência cujo nome cita trechos ("Trens: Estocolmo–
//      Copenhague, Amsterdã–Bruxelas–Bruges", "Voos: PRG–ARN") — todos cobertos
//      por reserva: selo "Confirmado"; só parte: a meta ganha " · reservado: …".
//      Original em `_antes`, chaves em `_cobertoPor`. Cidades/estações/aeroportos
//      reconhecidos pela tabela LUGARES (fácil de ampliar) + iata.js.
//    · atividade do dia do trecho que cita o transporte (voo/trem/ônibus/ferry/
//      transfer) e as duas pontas, se for exatamente uma: horário passa a ser o
//      da reserva (sem chegada, mantém a duração) e a descrição ganha no começo a
//      linha "Cia nº · localizador(es)". Nome, dica e o resto do texto ficam;
//      nada é criado. Original em `_antes` da atividade, chaves em `_res`. Sem
//      atividade (ou mais de uma): só um aviso no modo ensaio.
//  Preenche, não reescreve: num item que já estava na página, a reserva manda nos
//  FATOS (data, horários, companhia, nº do voo, localizador, check-in/out, noites,
//  confirmação); o texto escrito à mão (classe com nomes, conexão, nome do
//  aeroporto, nome do hotel com observações, hóspedes, nome/descrição do serviço)
//  fica como está, a menos que esteja vazio ou seja um "a definir / a reservar".
//  Item criado aqui é refeito inteiro a cada mudança da reserva.
//  Cada item que veio de reserva leva `_res` (id da reserva + trecho). É por
//  ele que a edição da reserva atualiza o item e que a reserva excluída (ou
//  desligada da viagem) sai: item criado aqui (`_criado`) é removido; item que
//  já existia volta ao que era antes (`_antes`).
//
//  Quando roda: a cada minuto confere se a pasta concierge/ do repo de dados
//  ganhou commit (requisição condicional: sem mudança não gasta nada); mudou,
//  recalcula as viagens com roteiro que ainda não terminaram e, na sequência,
//  manda os anexos (roteiro-anexos.js) sem esperar os 30 min. Rede de
//  segurança a cada 30 min. Viagem encerrada não é mexida.
//  Manual: POST /concierge/roteiro/reservas {viagemId?, ensaio?} (sessão do
//  concierge; `ensaio` só devolve o que mudaria).
//  Chave: env ROTEIRO_RESERVAS = on (padrão) | sombra (só registra no log) | off.
// ══════════════════════════════════════════════════════════════════════════

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROTEIROS_REPO = 'davileles/roteiros';
const GH = 'https://api.github.com';
const FOLGA_DIAS = 3;           // reserva até 3 dias antes/depois da viagem entra
const INTERVALO_VIGIA_MS = 60 * 1000;
const INTERVALO_REDE_MIN = 30;

// ── Utilidades puras ───────────────────────────────────────────────────────
const txt = v => String(v == null ? '' : v).trim();
const norm = s => txt(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const isoOk = s => /^\d{4}-\d{2}-\d{2}$/.test(txt(s));
const ddmm = iso => (isoOk(iso) ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : txt(iso));
function diasEntre(a, b) {
  if (!isoOk(a) || !isoOk(b)) return NaN;
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
}
function hojeSP() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // America/Sao_Paulo (-03:00 fixo)
}

// Nome da cidade em português para os aeroportos mais usados; o resto sai do iata.js.
const CIDADE_PT = {
  LIS: 'Lisboa', OPO: 'Porto', LHR: 'Londres', LGW: 'Londres', LCY: 'Londres', STN: 'Londres', CDG: 'Paris', ORY: 'Paris',
  ARN: 'Estocolmo', CPH: 'Copenhague', AMS: 'Amsterdã', BRU: 'Bruxelas', PRG: 'Praga', VIE: 'Viena', BUD: 'Budapeste',
  ZAG: 'Zagreb', FCO: 'Roma', CIA: 'Roma', MXP: 'Milão', LIN: 'Milão', BGY: 'Milão', VCE: 'Veneza', FLR: 'Florença',
  NAP: 'Nápoles', MAD: 'Madri', BCN: 'Barcelona', FRA: 'Frankfurt', MUC: 'Munique', BER: 'Berlim', ZRH: 'Zurique',
  GVA: 'Genebra', ATH: 'Atenas', DUB: 'Dublin', EDI: 'Edimburgo', IST: 'Istambul', OSL: 'Oslo', HEL: 'Helsinque',
  NCE: 'Nice', LYS: 'Lyon', JFK: 'Nova York', EWR: 'Nova York', LGA: 'Nova York', MIA: 'Miami', MCO: 'Orlando',
  LAX: 'Los Angeles', SFO: 'São Francisco', BOS: 'Boston', ORD: 'Chicago', IAD: 'Washington', DCA: 'Washington',
  YYZ: 'Toronto', MEX: 'Cidade do México', CUN: 'Cancún', EZE: 'Buenos Aires', AEP: 'Buenos Aires', SCL: 'Santiago',
  LIM: 'Lima', BOG: 'Bogotá', MVD: 'Montevidéu', BRC: 'Bariloche', JNB: 'Joanesburgo', CPT: 'Cidade do Cabo',
  NBO: 'Nairóbi', DXB: 'Dubai', DOH: 'Doha', NRT: 'Tóquio', HND: 'Tóquio',
};
let _iata = null;
function cidadeIata(cod) {
  if (!_iata) {
    _iata = new Map();
    try {
      const bruto = fs.readFileSync(path.join(__dirname, 'iata.js'), 'utf-8');
      const re = /"([A-Z]{3})\|([^"]*)"/g;
      let m;
      while ((m = re.exec(bruto))) {
        const rotulo = m[2].replace(/\s*\([^()]*\)\s*$/, '');
        const [cidade, aeroporto] = rotulo.split(' – ');
        _iata.set(m[1], txt(cidade) || txt(aeroporto));
      }
    } catch (e) { /* sem a base, o nome fica só com o código */ }
  }
  return _iata.get(cod) || '';
}
// Todos os nomes pelos quais um aeroporto pode aparecer num título (código, cidade em PT e na base).
function nomesAeroporto(cod) {
  const c = txt(cod).toUpperCase();
  return [...new Set([c, CIDADE_PT[c] || '', cidadeIata(c)].map(norm).filter(Boolean))];
}
function nomeAeroporto(cod) {
  const c = txt(cod).toUpperCase();
  return CIDADE_PT[c] || cidadeIata(c).replace(/ (De|Do|Da|Dos|Das|E) /g, m => m.toLowerCase()) || '';
}

const pnrReal = p => !!txt(p) && !/emitir|pendente|confirmar|reservar/i.test(txt(p));
const VAGO = /a definir|a reservar|a confirmar|a escolher|a emitir|em aberto|sugest|pendente/i;
const vago = v => !txt(v) || VAGO.test(txt(v));
const alfa = s => norm(s).replace(/<[^>]+>/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

function mesmoHotel(a, b) {
  const x = alfa(a), y = alfa(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}
function listaNomes(nomes) {
  const u = [...new Set(nomes.filter(Boolean))];
  if (u.length <= 1) return u.join('');
  return u.slice(0, -1).join(', ') + ' e ' + u[u.length - 1];
}
// Primeiro nome de cada passageiro, do jeito que a página já escreve os viajantes.
function nomesDaReserva(r, conhecidos) {
  const cli1 = txt(r.cliente).split(/\s+/)[0] || '';
  const fonte = Array.isArray(r.passageiros) && r.passageiros.length ? r.passageiros : [r.cliente];
  return fonte.map(p => {
    const tok = txt(p).replace(/^(mr|mrs|ms|miss|mstr|sr|sra|srta)\.?\s+/i, '').split(/\s+/)[0] || '';
    const n = norm(tok);
    if (!n) return '';
    const c = conhecidos.find(k => norm(k) === n);
    if (c) return c;
    // companhia que cola os nomes ("Carloseduardo"): usa o primeiro nome do cadastro
    if (cli1 && n !== norm(cli1) && n.startsWith(norm(cli1)) && n.length > 11) return cli1;
    return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
  });
}
function viajantesDaPagina(D) {
  const item = (Array.isArray(D.visaoGeral) ? D.visaoGeral : []).find(x => x && /viajante/i.test(txt(x.label)));
  if (!item) return [];
  return txt(item.value).replace(/<[^>]+>/g, ' ').split(/,|\s+e\s+|;/).map(txt).filter(s => s && s.split(/\s+/).length <= 2);
}

function categoria(r) {
  const t = norm(r && r.tipo);
  if (t === 'voo' || t === 'hotel' || t === 'pacote' || t === 'passeio' || t === 'seguro') return t;
  if (t === 'carro' || t === 'locacao') {
    const s = norm(r.subtipo);
    return ['trem', 'transfer', 'onibus', 'ferry'].includes(s) ? s : 'locacao';
  }
  if (['transfer', 'trem', 'onibus', 'ferry'].includes(t)) return t;
  return '';
}

function trechosDaReserva(r) {
  const up = s => txt(s).toUpperCase();
  const t = [];
  if (txt(r.origem) && txt(r.destino) && isoOk(r.dataIda)) {
    t.push({
      chave: r.id + ':ida', volta: false, data: r.dataIda, dataChegada: txt(r.dataChegadaIda), cia: txt(r.ciaIda), nvoo: txt(r.nvooIda),
      origemIata: up(r.origem), destinoIata: up(r.destino), horaPartida: txt(r.horaPartida), horaChegada: txt(r.horaChegada), conexao: txt(r.conexao),
    });
  }
  if (isoOk(r.dataVolta)) {
    t.push({
      chave: r.id + ':volta', volta: true, data: r.dataVolta, dataChegada: txt(r.dataChegadaVolta), cia: txt(r.ciaVolta) || txt(r.ciaIda), nvoo: txt(r.nvooVolta),
      origemIata: up(r.origemVolta || r.destino), destinoIata: up(r.destinoVolta || r.origem),
      horaPartida: txt(r.horaPartidaVolta), horaChegada: txt(r.horaChegadaVolta), conexao: txt(r.conexaoVolta),
    });
  }
  return t;
}

function servicoDaReserva(r, cat) {
  const partes = a => a.map(txt).filter(Boolean).join(' · ');
  const conf = txt(r.conf) ? 'Reserva ' + txt(r.conf) : '';
  if (cat === 'passeio') {
    return { nome: txt(r.passeioNome) || 'Passeio', meta: partes([ddmm(r.dataPasseio), r.hora, r.operadora, conf]), data: txt(r.dataPasseio), chaves: [r.passeioNome] };
  }
  if (cat === 'seguro') {
    return {
      nome: 'Seguro-viagem: ' + partes([r.seguradora, r.seguroPlano]).replace(' · ', ' '),
      meta: partes([isoOk(r.seguroInicio) ? ddmm(r.seguroInicio) + (isoOk(r.seguroFim) ? ' a ' + ddmm(r.seguroFim) : '') : '', txt(r.conf) ? 'Apólice ' + txt(r.conf) : '']),
      data: txt(r.seguroInicio), chaves: [r.seguradora],
    };
  }
  if (cat === 'locacao') {
    return {
      nome: 'Carro: ' + (txt(r.locadora) || 'locação'),
      meta: partes([
        'Retirada ' + partes([ddmm(r.retData), r.horaRetirada]).replace(' · ', ' ') + (txt(r.retLocal) ? ' (' + txt(r.retLocal) + ')' : ''),
        isoOk(r.devData) ? 'devolução ' + partes([ddmm(r.devData), r.horaDevolucao]).replace(' · ', ' ') + (txt(r.devLocal) && txt(r.devLocal) !== txt(r.retLocal) ? ' (' + txt(r.devLocal) + ')' : '') : '',
        r.categoria, conf,
      ]),
      data: txt(r.retData), chaves: [r.locadora],
    };
  }
  const rotulo = { trem: 'Trem', transfer: 'Transfer', onibus: 'Ônibus', ferry: 'Ferry' }[cat] || 'Transporte';
  const volta = isoOk(r.voltaData) ? 'volta ' + partes([ddmm(r.voltaData), r.voltaHora]).replace(' · ', ' ') : '';
  return {
    nome: rotulo + ': ' + [txt(r.retLocal), txt(r.devLocal)].filter(Boolean).join(' → '),
    meta: partes([partes([ddmm(r.retData), r.horaTransfer]).replace(' · ', ' '), volta, r.locadora, cat === 'ferry' ? '' : r.categoria, conf]),
    data: txt(r.retData), chaves: [r.retLocal, r.devLocal],
  };
}

const MARCAS = ['_res', '_criado', '_antes', '_cobertoPor', '_posOriginal'];
const limpo = o => { const c = Object.assign({}, o); MARCAS.forEach(k => delete c[k]); return c; };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// `_res` guarda uma chave ("RES-1:ida") ou várias separadas por vírgula (bilhetes agrupados num cartão só).
const chavesDe = e => txt(e && e._res).split(',').map(txt).filter(Boolean);
const unicos = a => [...new Set(a.filter(Boolean))];

// Lugares (cidade, estação ou aeroporto) e os nomes pelos quais aparecem nos textos da página.
// Para ampliar, acrescente uma linha: chave = código IATA (ou um nome, se não houver aeroporto).
// Os nomes do iata.js (nomesAeroporto) entram sozinhos para as chaves que são código IATA.
const LUGARES = {
  ARN: ['estocolmo', 'stockholm', 'arlanda'],
  CPH: ['copenhague', 'copenhagen', 'kobenhavn', 'københavn', 'kastrup'],
  AMS: ['amsterda', 'amsterdam', 'schiphol'],
  BRU: ['bruxelas', 'bruxelles', 'brussels', 'brussel'],
  BRUGES: ['bruges', 'brugge'],
  PRG: ['praga', 'prague', 'praha'],
  LIS: ['lisboa', 'lisbon'],
  CDG: ['paris', 'ory'],
  GIG: ['rio de janeiro', 'rio', 'galeao'],
  CNF: ['belo horizonte', 'confins'],
  GRU: ['sao paulo', 'guarulhos', 'cgh'],
};
// Companhia pelo prefixo do nº do voo, para a linha da reserva na atividade do dia quando a reserva não traz a cia.
const CIA_PREFIXO = {
  AD: 'Azul', AF: 'Air France', AZ: 'ITA Airways', BA: 'British Airways', D8: 'Norwegian', DY: 'Norwegian', G3: 'Gol',
  IB: 'Iberia', KL: 'KLM', LA: 'LATAM', LH: 'Lufthansa', LX: 'Swiss', SK: 'SAS', TP: 'TAP', U2: 'easyJet', UX: 'Air Europa',
};
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const temPalavra = (textoNorm, nome) => !!nome && new RegExp('(^|[^a-z0-9])' + escRe(nome) + '($|[^a-z0-9])').test(textoNorm);
function criarLugares(codigos) {
  const grupos = Object.entries(LUGARES).map(([id, nomes]) => ({
    id, nomes: unicos([id.toLowerCase(), ...nomes.map(norm), ...(/^[A-Z]{3}$/.test(id) ? nomesAeroporto(id) : [])]),
  }));
  for (const c of codigos) {
    const C = txt(c).toUpperCase();
    if (/^[A-Z]{3}$/.test(C) && !grupos.some(g => g.id === C || g.nomes.includes(C.toLowerCase()))) grupos.push({ id: C, nomes: nomesAeroporto(C) });
  }
  // Lugar citado num pedaço de texto (código IATA sozinho, cidade ou estação); '' se não reconhece.
  const lugar = texto => {
    const t = txt(texto).replace(/<[^>]+>/g, ' ');
    if (/^[A-Z]{3}$/.test(t)) { const g = grupos.find(x => x.id === t || x.nomes.includes(t.toLowerCase())); return g ? g.id : t; }
    const n = norm(t);
    const g = grupos.find(x => x.nomes.some(nm => nm.length >= 3 && temPalavra(n, nm)));
    return g ? g.id : '';
  };
  // Nomes pelos quais uma ponta (aeroporto ou estação) pode aparecer no nome de uma atividade.
  const nomesDaPonta = valor => {
    const id = lugar(valor);
    const g = id && grupos.find(x => x.id === id);
    if (g) return g.nomes.filter(nm => nm.length >= 3);
    const n = norm(valor).replace(/[^a-z0-9 ]+/g, ' ').trim();
    return n.length >= 4 ? [n] : [];
  };
  return { lugar, nomesDaPonta };
}
// Nº do voo comparável: "KL-705", "KL 705", "0705" → {pre:'KL'|'' , num:'705'}.
function numVoo(nv) {
  const s = txt(nv).toUpperCase().replace(/[\s-]+/g, '');
  if (!s) return null;
  const m = /^([A-Z]{2}|[A-Z]\d|\d[A-Z])?(\d{1,5})$/.exec(s);
  return m ? { pre: m[1] || '', num: String(parseInt(m[2], 10)) } : { pre: '', num: s };
}
function mesmoVoo(a, b) {
  const x = numVoo(a.nvoo), y = numVoo(b.nvoo);
  if (x && y) return x.num === y.num && (!x.pre || !y.pre || x.pre === y.pre) && (!txt(a.cia) || !txt(b.cia) || norm(a.cia) === norm(b.cia));
  return !!txt(a.horaPartida) && txt(a.horaPartida) === txt(b.horaPartida);
}
const horaOk = h => /^\d{1,2}:\d{2}$/.test(txt(h));
const minutos = h => { const [a, b] = txt(h).split(':').map(Number); return a * 60 + b; };
const hhmm = m => { const x = ((m % 1440) + 1440) % 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
// Selo de pendência escrito à mão (mesma regra de pendenciasDoRoteiro, portal-concierge.js).
const SELO_PENDENTE = /reservar|pendente|emitir|providenciar|comprar|prioridade|obrigat|incluir/i;
const SELO_FEITO = /confirmad|reservad|emitid|pago|conf\.|ap[oó]lice/i;
const PALAVRA_TRANSPORTE = {
  voo: /(^|[^a-z])(voo|voos|flight|aviao)([^a-z]|$)/, trem: /(^|[^a-z])(trem|trens|train)([^a-z]|$)/,
  onibus: /(^|[^a-z])(onibus|bus)([^a-z]|$)/, ferry: /(^|[^a-z])(ferry|balsa)([^a-z]|$)/, transfer: /(^|[^a-z])(transfer|traslado)([^a-z]|$)/,
};

// ── Núcleo: aplica as reservas de UMA viagem ao ROTEIRO_DATA (sem rede) ─────
// Devolve {dados, mudancas, avisos}: `mudancas` vazio = nada a gravar; `avisos` só informa (modo ensaio).
function aplicarReservas(Dorig, viagem, reservas) {
  const D = JSON.parse(JSON.stringify(Dorig || {}));
  const mudancas = [], avisos = [];
  const voos = Array.isArray(D.voos) ? D.voos : [];
  const hospedagem = Array.isArray(D.hospedagem) ? D.hospedagem : [];
  const servicos = Array.isArray(D.servicos) ? D.servicos : [];
  const dias = Array.isArray(D.dias) ? D.dias : [];
  const conhecidos = viajantesDaPagina(D);
  const emGrupo = txt(viagem.clientes).split(',').filter(s => txt(s)).length > 1;
  const noPeriodo = iso => {
    if (!isoOk(iso)) return false;
    if (isoOk(viagem.inicio) && diasEntre(iso, viagem.inicio) > FOLGA_DIAS) return false;
    if (isoOk(viagem.fim) && diasEntre(viagem.fim, iso) > FOLGA_DIAS) return false;
    return true;
  };

  // Desfaz, para recalcular do zero, o que as regras derivadas fizeram na rodada anterior
  // (selo de pendência baixado, atividade do dia ajustada, voo "a reservar" oculto). O estado
  // anterior fica guardado para só contar como mudança o que de fato muda.
  const servAnterior = new Map();
  servicos.forEach((e, k) => {
    if (!e || e._res || !e._cobertoPor) return;
    const o = Object.assign({}, e._antes || limpo(e));
    servicos[k] = o; servAnterior.set(o, e);
  });
  const ativAnterior = new Map();
  dias.forEach(d => (Array.isArray(d && d.atividades) ? d.atividades : []).forEach((a, k) => {
    if (!a || !a._res) return;
    const o = Object.assign({}, a);
    const antes = a._antes && typeof a._antes === 'object' ? a._antes : {};
    ['nome', 'horario', 'descricao'].forEach(c => { if (c in antes) o[c] = antes[c]; else delete o[c]; });
    delete o._res; delete o._antes;
    d.atividades[k] = o; ativAnterior.set(o, a);
  }));
  const ocultosAntes = Array.isArray(D._ocultosPorReserva) ? D._ocultosPorReserva.filter(Boolean) : [];
  delete D._ocultosPorReserva;

  const mantidos = new Set();   // itens das listas que continuam ligados a reserva nesta rodada
  const chavesVivas = new Set();

  // Cada item de reserva fica com o primeiro item da lista que já leva alguma das chaves dele; os
  // demais disputam os itens sem marcador pela maior nota (assim a executiva pega o cartão
  // "Executiva" mesmo que a econômica do mesmo voo venha antes); quem sobra vira item novo.
  function resolver(lista, itens) {
    const livre = new Set(), destino = new Map(), tomados = new Set();
    lista.forEach((e, k) => { if (e && !e._res) livre.add(k); });
    const semMarca = [];
    for (const it of itens) {
      const i = lista.findIndex((e, k) => e && e._res && !tomados.has(k) && chavesDe(e).some(c => it.chaves.includes(c)));
      if (i >= 0) { destino.set(it, i); tomados.add(i); } else semMarca.push(it);
    }
    const pares = [];
    for (const it of semMarca) for (const k of livre) { const n = it.pontuar(lista[k]); if (n > 0) pares.push({ it, k, n }); }
    pares.sort((a, b) => b.n - a.n);
    for (const p of pares) {
      if (destino.has(p.it) || !livre.has(p.k)) continue;
      destino.set(p.it, p.k); livre.delete(p.k);
    }
    for (const it of itens) {
      it.chaves.forEach(c => chavesVivas.add(c));
      const i = destino.has(it) ? destino.get(it) : -1;
      const atual = i >= 0 ? lista[i] : null;
      const novo = it.montar(atual);
      if (!atual) {
        const obj = Object.assign({}, novo, { _res: it.chave, _criado: true });
        lista.push(obj); mantidos.add(obj); mudancas.push(it.rotulo + ' (novo)'); continue;
      }
      const ja = !!atual._res;
      const original = atual._cobertoPor && atual._antes ? atual._antes : limpo(atual);
      const final = Object.assign({}, novo, { _res: it.chave }, atual._criado ? { _criado: true } : {}, ja ? (atual._antes ? { _antes: atual._antes } : {}) : { _antes: original });
      if (!igual(atual, final)) {
        lista[i] = final;
        mudancas.push(it.rotulo + (!ja ? ' (preenchido)' : it.chaves.length > chavesDe(atual).length ? ' (bilhetes juntados num cartão)' : ' (atualizado)'));
      }
      mantidos.add(lista[i]);
    }
  }
  const itensVoo = [], itensHotel = [], itensServ = [];
  const bilhetes = [];          // trechos de voo de todas as reservas (agrupados depois)
  const transportes = [];       // trem/ônibus/ferry/transfer (agrupados depois)

  for (const r of reservas) {
    if (!r || !r.id) continue;
    const cat = categoria(r);
    if (!cat) continue;

    if (cat === 'voo' || cat === 'pacote') {
      const nomes = nomesDaReserva(r, conhecidos);
      const pnr = txt(r.pnr) || txt(r.pacoteLocalizador);
      for (const t of trechosDaReserva(r)) {
        if (!noPeriodo(t.data)) continue;
        bilhetes.push({ r, t, pnr, nomes, classe: txt(r.classe) });
      }
    }

    if (cat === 'hotel' || cat === 'pacote') {
      if (!isoOk(r.checkin) || !noPeriodo(r.checkin)) continue;
      const chave = r.id + ':hotel';
      const local = txt(cat === 'pacote' ? (r.hotelDestino || r.destino) : r.destino);
      let cidade = txt(local.split(',')[0]);
      if (/^[A-Z]{3}$/.test(cidade)) cidade = nomeAeroporto(cidade) || cidade;
      const noitesRes = isoOk(r.checkout) ? Math.max(diasEntre(r.checkin, r.checkout), 0) : 0;
      const pontuar = e => {
        if (txt(e.conf) && txt(e.conf) !== txt(r.conf)) return 0;   // outra reserva já confirmada
        const ini = isoOk(e.checkin) ? e.checkin : '', fim = isoOk(e.checkout) ? e.checkout : '';
        let sobra = 0;
        if (ini && fim && isoOk(r.checkout)) {
          const a = ini > r.checkin ? ini : r.checkin, b = fim < r.checkout ? fim : r.checkout;
          sobra = Math.max(diasEntre(a, b), 0);
        } else if (ini && Math.abs(diasEntre(ini, r.checkin)) <= 1) sobra = 1;
        if (!sobra) return 0;
        const menor = Math.max(Math.min(noitesRes || 1, Math.max(diasEntre(ini, fim) || 1, 1)), 1);
        const nomeIgual = mesmoHotel(e.nome, r.hotelNome);
        const cidadeIgual = txt(e.cidade) && cidade && (norm(e.cidade).includes(norm(cidade)) || norm(cidade).includes(norm(e.cidade)));
        const mesmaEstadia = ini === r.checkin && fim === txt(r.checkout);
        if (!nomeIgual && !vago(e.nome) && !mesmaEstadia) return 0;   // hotel escolhido à mão, outro nome e outro período: não mexe
        if (!nomeIgual && !cidadeIgual && sobra / menor < 0.5) return 0;
        return (nomeIgual ? 4 : 0) + (cidadeIgual ? 3 : 0) + (mesmaEstadia ? 1 : 0) + sobra / menor;
      };
      const montar = ex => {
        const nosso = !ex || ex._criado;
        const novo = Object.assign({}, nosso ? {} : limpo(ex));
        novo.cidade = ex && txt(ex.cidade) ? ex.cidade : cidade;
        if (nosso || !txt(r.hotelNome)) novo.nome = txt(r.hotelNome) || (ex ? txt(ex.nome) : 'Hotel');
        else if (!mesmoHotel(ex.nome, r.hotelNome)) {
          // "a definir", sugestão ou outro nome: entra o hotel reservado; a observação em letra pequena fica
          const obs = /<br\s*\/?>\s*<small>[\s\S]*$/i.exec(txt(ex.nome));
          novo.nome = txt(r.hotelNome) + (obs ? obs[0] : '');
        }
        novo.checkin = r.checkin;
        novo.checkout = txt(r.checkout);
        const n = txt(r.noites) || noitesRes || '';
        novo.noites = ex && !nosso && String(ex.noites) === String(n) ? ex.noites : String(n);
        novo.hospedes = ex && !nosso && txt(ex.hospedes) ? ex.hospedes : txt(r.hospedes);
        novo.conf = txt(r.conf);
        return novo;
      };
      itensHotel.push({ chave, chaves: [chave], pontuar, montar, rotulo: 'hotel ' + (txt(r.hotelNome) || cidade) + ' ' + ddmm(r.checkin) });
    }

    if (['passeio', 'seguro', 'locacao', 'trem', 'transfer', 'onibus', 'ferry'].includes(cat)) {
      const s = servicoDaReserva(r, cat);
      if (isoOk(s.data) && !noPeriodo(s.data)) continue;
      if (['trem', 'transfer', 'onibus', 'ferry'].includes(cat)) { transportes.push({ r, cat }); continue; }
      const chave = r.id + ':serv';
      const conf = norm(r.conf);
      const pontuar = e => {
        const alvoTxt = norm(txt(e.nome) + ' ' + txt(e.meta));
        if (conf.length >= 5 && alvoTxt.includes(conf)) return 5;
        const ch = s.chaves.map(norm).filter(c => c.length >= 4);
        return ch.length && ch.every(c => alvoTxt.includes(c)) && (!isoOk(s.data) || alvoTxt.includes(ddmm(s.data))) ? 3 : 0;
      };
      const montar = ex => montarServico(ex, s);
      itensServ.push({ chave, chaves: [chave], pontuar, montar, rotulo: s.nome });
    }
  }
  function montarServico(ex, s) {
    if (!ex || ex._criado) return { nome: s.nome, badge: 'Confirmado', meta: s.meta };
    const novo = limpo(ex);                                   // texto escrito à mão fica; só o selo de pendente vira confirmado
    if (vago(novo.badge) || /reservar/i.test(txt(novo.badge))) novo.badge = 'Confirmado';
    return novo;
  }

  // Bilhetes do mesmo voo (mesma rota, data, classe e nº do voo — ou mesmo horário, sem nº) = um cartão.
  const gruposVoo = [];
  for (const b of bilhetes) {
    const g = gruposVoo.find(x => x[0].t.origemIata === b.t.origemIata && x[0].t.destinoIata === b.t.destinoIata && x[0].t.data === b.t.data &&
      norm(x[0].classe) === norm(b.classe) && x.some(y => mesmoVoo(y.t, b.t)));
    if (g) g.push(b); else gruposVoo.push([b]);
  }
  const rotas = new Map();      // rota|data → quantos cartões de voo da viagem
  gruposVoo.forEach(g => { const rota = g[0].t.origemIata + '|' + g[0].t.destinoIata + '|' + g[0].t.data; rotas.set(rota, (rotas.get(rota) || 0) + 1); });
  const trechosReservados = [];  // para as regras derivadas (voo oculto, pendência, atividade do dia)
  for (const g of gruposVoo) {
    const t = g[0].t;
    const pega = k => { const x = g.find(y => txt(y.t[k])); return x ? txt(x.t[k]) : ''; };
    const chaves = unicos(g.map(x => x.t.chave)).sort();
    const pnrs = unicos(g.map(x => x.pnr));
    const pnr = pnrs.join(' · ');
    const nomesG = unicos(g.flatMap(x => x.nomes));
    const classe = g[0].classe;
    const classeRes = [classe, emGrupo ? listaNomes(nomesG) : ''].filter(Boolean).join(' · ');
    const nomesNorm = emGrupo ? nomesG.map(norm) : [];
    const comPrefixo = g.find(y => /^[A-Za-z]/.test(txt(y.t.nvoo)));
    const nvoo = comPrefixo ? txt(comPrefixo.t.nvoo) : pega('nvoo');
    const cia = pega('cia');
    const volta = g.some(y => y.t.volta);
    const rota = t.origemIata + '|' + t.destinoIata + '|' + t.data;
    const pontuar = e => {
      if (txt(e.origemIata).toUpperCase() !== t.origemIata || txt(e.destinoIata).toUpperCase() !== t.destinoIata) return 0;
      const d = Math.abs(diasEntre(txt(e.data), t.data));
      if (!(d <= 1)) return 0;
      if (pnrReal(e.pnr) && !pnrs.includes(txt(e.pnr)) && txt(e.pnr) !== pnr) return 0;   // é o bilhete de outra pessoa
      const rot = norm(txt(e.classe) + ' ' + txt(e.conexao));
      let n = 1 + (d === 0 ? 1 : 0);
      if (classe && rot.includes(norm(classe))) n += 2;
      if (nomesNorm.length && nomesNorm.every(x => rot.includes(x))) n += 4;
      return n;
    };
    const fimViagem = isoOk(viagem.fim) && diasEntre(t.data, viagem.fim) <= 2 && (!isoOk(viagem.inicio) || diasEntre(viagem.inicio, t.data) > 2);
    const montar = ex => {
      const nosso = !ex || ex._criado;              // item criado aqui: refeito inteiro
      const novo = Object.assign({}, nosso ? {} : limpo(ex));
      novo.tipo = ex && ex.tipo ? ex.tipo : (volta || fimViagem ? 'volta' : 'ida');
      novo.data = t.data;
      const chegada = pega('dataChegada');
      if (chegada) novo.dataChegada = chegada; else delete novo.dataChegada;
      novo.cia = cia || (ex && !vago(ex.cia) ? txt(ex.cia) : '');
      novo.nvoo = nvoo || (ex && !nosso ? txt(ex.nvoo) : '');
      // vários cartões do mesmo voo na viagem em grupo: a classe leva os nomes
      const soClasse = ex && (!txt(ex.classe) || norm(ex.classe) === norm(classe));
      novo.classe = nosso || vago(ex.classe) || (soClasse && emGrupo && rotas.get(rota) > 1) ? classeRes : ex.classe;
      novo.origemIata = t.origemIata;
      novo.origemNome = ex && txt(ex.origemNome) ? ex.origemNome : nomeAeroporto(t.origemIata);
      novo.destinoIata = t.destinoIata;
      novo.destinoNome = ex && txt(ex.destinoNome) ? ex.destinoNome : nomeAeroporto(t.destinoIata);
      novo.horaPartida = pega('horaPartida') || (ex && !nosso && !/^~/.test(txt(ex.horaPartida)) ? txt(ex.horaPartida) : '');
      novo.horaChegada = pega('horaChegada') || (ex && !nosso && !/^~/.test(txt(ex.horaChegada)) ? txt(ex.horaChegada) : '');
      novo.pnr = pnr;
      novo.conexao = nosso || vago(ex.conexao) ? pega('conexao') : ex.conexao;
      return novo;
    };
    itensVoo.push({ chave: chaves.join(','), chaves, pontuar, montar, rotulo: 'voo ' + t.origemIata + '→' + t.destinoIata + ' ' + ddmm(t.data) + (g.length > 1 ? ' (' + g.length + ' reservas)' : '') });
    const pv = numVoo(nvoo);
    trechosReservados.push({
      tipo: 'voo', o: t.origemIata, d: t.destinoIata, data: t.data, hp: pega('horaPartida'), hc: pega('horaChegada'), chaves, pnrs, prefixo: !!comPrefixo,
      nomes: unicos(g.flatMap(x => x.nomes.map(norm))), linha: unicos([cia || (pv && CIA_PREFIXO[pv.pre]) || '', nvoo]).join(' '),
    });
  }

  // Trem/ônibus/ferry/transfer com mesma saída, chegada, data e hora = um cartão.
  const gruposTransp = [];
  const chaveTransp = x => [x.cat, norm(x.r.retLocal), norm(x.r.devLocal), txt(x.r.retData), txt(x.r.horaTransfer), txt(x.r.voltaData), txt(x.r.voltaHora)].join('|');
  for (const x of transportes) {
    const g = gruposTransp.find(y => chaveTransp(y[0]) === chaveTransp(x));
    if (g) g.push(x); else gruposTransp.push([x]);
  }
  for (const g of gruposTransp) {
    const r0 = g[0].r, cat = g[0].cat;
    const pega = k => { const y = g.find(z => txt(z.r[k])); return y ? txt(y.r[k]) : ''; };
    const confs = unicos(g.map(y => txt(y.r.conf)));
    const s = servicoDaReserva(Object.assign({}, r0, { locadora: pega('locadora'), categoria: pega('categoria'), conf: confs.join(' · ') }), cat);
    const chaves = unicos(g.map(y => y.r.id + ':serv')).sort();
    const confsNorm = confs.map(norm).filter(c => c.length >= 5);
    const pontuar = e => {
      const alvoTxt = norm(txt(e.nome) + ' ' + txt(e.meta));
      if (confsNorm.some(c => alvoTxt.includes(c))) return 5;
      const ch = s.chaves.map(norm).filter(c => c.length >= 4);
      return ch.length && ch.every(c => alvoTxt.includes(c)) && (!isoOk(s.data) || alvoTxt.includes(ddmm(s.data))) ? 3 : 0;
    };
    itensServ.push({ chave: chaves.join(','), chaves, pontuar, montar: ex => montarServico(ex, s), rotulo: s.nome + (g.length > 1 ? ' (' + g.length + ' reservas)' : '') });
    trechosReservados.push({
      tipo: cat, o: txt(r0.retLocal), d: txt(r0.devLocal), data: txt(r0.retData), hp: txt(r0.horaTransfer), hc: '', chaves, pnrs: confs, nomes: [],
      linha: unicos([pega('locadora'), cat === 'ferry' ? '' : pega('categoria')]).join(' '),
    });
  }

  resolver(voos, itensVoo);
  resolver(hospedagem, itensHotel);
  resolver(servicos, itensServ);

  // Reserva excluída ou desligada da viagem: o item criado sai; o que já existia volta ao que era.
  // Bilhete que passou a ser cartão de grupo: os outros cartões das mesmas chaves saem do mesmo jeito.
  for (const [nomeLista, lista] of [['voo', voos], ['hotel', hospedagem], ['serviço', servicos]]) {
    for (let k = lista.length - 1; k >= 0; k--) {
      const e = lista[k];
      if (!e || !e._res || mantidos.has(e)) continue;
      if (e._criado) lista.splice(k, 1);
      else lista[k] = e._antes ? e._antes : limpo(e);
      const ch = chavesDe(e);
      mudancas.push(nomeLista + ' de ' + unicos(ch.map(c => c.split(':')[0])).join(', ') +
        (ch.some(c => chavesVivas.has(c)) ? ' (juntado ao cartão do grupo)' : ' (reserva saiu da viagem)'));
    }
  }

  const L = criarLugares(trechosReservados.filter(t => t.tipo === 'voo').flatMap(t => [t.o, t.d]));
  trechosReservados.forEach(t => { t.lo = L.lugar(t.o); t.ld = L.lugar(t.d); });
  const trechosVoo = trechosReservados.filter(t => t.tipo === 'voo');

  // Voo "a reservar" escrito à mão que já está coberto por reserva (mesmo destino, ±1 dia, origem
  // vaga ou igual, e ao menos metade dos nomes citados entre os passageiros): sai da lista de voos e
  // fica em D._ocultosPorReserva (com _cobertoPor); volta sozinho quando a reserva some.
  const cobertura = e => {
    if (!e || e._res || !vago(e.cia) || pnrReal(e.pnr)) return null;
    const dest = txt(e.destinoIata).toUpperCase(), orig = txt(e.origemIata).toUpperCase();
    if (!/^[A-Z]{3}$/.test(dest)) return null;
    const origVaga = !/^[A-Z]{3}$/.test(orig);
    const cand = trechosVoo.filter(t => t.d === dest && Math.abs(diasEntre(txt(e.data), t.data)) <= 1 && (origVaga || t.o === orig));
    if (!cand.length) return null;
    const rot = norm(txt(e.classe) + ' ' + txt(e.conexao));
    const citados = unicos(conhecidos.map(norm)).filter(n => temPalavra(rot, n));
    if (citados.length) {
      const pax = new Set(cand.flatMap(t => t.nomes));
      if (citados.filter(n => pax.has(n)).length * 2 < citados.length) return null;
    }
    return unicos(cand.flatMap(t => t.chaves)).sort();
  };
  const rotVoo = e => 'voo ' + (txt(e.origemIata) || '?') + '→' + (txt(e.destinoIata) || '?') + ' ' + ddmm(e.data);
  const ocultos = [];
  for (let k = voos.length - 1; k >= 0; k--) {
    const cob = cobertura(voos[k]);
    if (!cob) continue;
    const e = voos.splice(k, 1)[0];
    ocultos.push(Object.assign({}, e, { _cobertoPor: cob, _posOriginal: k }));
    mudancas.push(rotVoo(e) + ' (a reservar, coberto por reserva: oculto)');
  }
  const devolver = [];
  for (const h of ocultosAntes) {
    const base = limpo(h);
    const cob = cobertura(base);
    if (cob) {
      const novo = Object.assign({}, base, { _cobertoPor: cob, _posOriginal: h._posOriginal });
      if (!igual(novo, h)) mudancas.push(rotVoo(base) + ' (oculto, coberto por outra reserva)');
      ocultos.push(novo);
    } else { devolver.push(h); mudancas.push(rotVoo(base) + ' (reserva saiu: voo a reservar volta)'); }
  }
  devolver.sort((a, b) => (Number(a._posOriginal) || 0) - (Number(b._posOriginal) || 0))
    .forEach(h => voos.splice(Math.min(Math.max(Number(h._posOriginal) || 0, 0), voos.length), 0, limpo(h)));
  ocultos.sort((a, b) => (Number(a._posOriginal) || 0) - (Number(b._posOriginal) || 0));
  if (ocultos.length) D._ocultosPorReserva = ocultos;

  // Pendência escrita à mão nos serviços ("Trens: Estocolmo–Copenhague, Amsterdã–Bruxelas–Bruges"):
  // cada trecho citado coberto por reserva conta; todos cobertos → selo "Confirmado"; parte → a meta
  // ganha " · reservado: …". Original em _antes, chaves em _cobertoPor (volta quando a reserva some).
  const cobreTrecho = (a, b) => trechosReservados.filter(t => a && b && t.lo === a && t.ld === b);
  servicos.forEach((e, k) => {
    if (!e || e._res) return;
    const nome = txt(e.nome), selo = txt(e.badge);
    let novo = e;
    if (nome && SELO_PENDENTE.test(selo) && !SELO_FEITO.test(selo)) {
      const corpo = nome.replace(/<[^>]+>/g, ' ').replace(/^[^:]*:/, '');
      const pares = [];
      for (const seg of corpo.split(/[,;]/)) {
        const forte = /[–—→]|->/.test(seg);
        const partes = seg.split(/\s*(?:->|[–—→-])\s*/).map(txt).filter(Boolean);
        for (let i = 0; i + 1 < partes.length; i++) {
          const a = L.lugar(partes[i]), b = L.lugar(partes[i + 1]);
          if (!a && !b && !forte) continue;
          const rot = p => txt(p.replace(/\(.*$/, ''));
          pares.push({ a, b, rotulo: rot(partes[i]) + '–' + rot(partes[i + 1]), por: cobreTrecho(a, b) });
        }
      }
      const cobertos = pares.filter(p => p.por.length);
      if (cobertos.length) {
        novo = Object.assign({}, e);
        if (cobertos.length === pares.length) novo.badge = 'Confirmado';
        else novo.meta = [txt(e.meta), 'reservado: ' + cobertos.map(p => p.rotulo).join(', ')].filter(Boolean).join(' · ');
        novo._antes = e;
        novo._cobertoPor = unicos(cobertos.flatMap(p => p.por.flatMap(t => t.chaves))).sort();
        servicos[k] = novo;
      }
    }
    const anterior = servAnterior.has(e) ? servAnterior.get(e) : e;
    if (!igual(anterior, novo)) {
      mudancas.push('serviço ' + nome.slice(0, 60) + (novo === e ? ' (reserva saiu: pendência volta)' : novo.badge === 'Confirmado' ? ' (pendência coberta por reserva)' : ' (pendência em parte reservada)'));
    }
  });

  // Atividade de transporte do dia (ex.: "Voo Copenhague → Amsterdã"): com exatamente uma atividade
  // no dia do trecho citando o transporte e as duas pontas, o horário passa a ser o da reserva e a
  // descrição ganha no começo a linha "Cia nº · localizador(es)". Original em _antes; nada é criado.
  const alvos = new Map();      // atividade → trechos reservados que caem nela
  for (const t of trechosReservados) {
    const doDia = dias.filter(d => d && txt(d.data) === t.data && Array.isArray(d.atividades));
    if (!doDia.length) continue;
    const palavra = PALAVRA_TRANSPORTE[t.tipo];
    const no = L.nomesDaPonta(t.o), nd = L.nomesDaPonta(t.d);
    const achadas = [];
    doDia.forEach(d => d.atividades.forEach(a => {
      const n = norm(txt(a && a.nome).replace(/<[^>]+>/g, ' '));
      if (a && palavra && palavra.test(n) && no.some(x => temPalavra(n, x)) && nd.some(x => temPalavra(n, x))) achadas.push(a);
    }));
    const rot = t.tipo + ' ' + t.o + '→' + t.d + ' ' + ddmm(t.data);
    if (achadas.length !== 1) { avisos.push(rot + (achadas.length ? ': mais de uma atividade no dia' : ': sem atividade no dia')); continue; }
    if (!alvos.has(achadas[0])) alvos.set(achadas[0], []);
    alvos.get(achadas[0]).push(t);
  }
  const ajustadas = new Map();
  for (const [a, ts] of alvos) {
    // executiva e econômica do mesmo voo caem na mesma atividade: juntam; horários diferentes: não mexe
    if (unicos(ts.map(t => t.hp)).length > 1) { avisos.push('atividade "' + txt(a.nome).slice(0, 60) + '": reservas com horários diferentes'); continue; }
    const t = ts.find(x => x.prefixo) || ts[0];   // a linha mostra o nº com o prefixo da cia, se algum bilhete tiver
    const antes = {};
    ['nome', 'horario', 'descricao'].forEach(c => { if (c in a) antes[c] = a[c]; });
    const novo = Object.assign({}, a);
    if (horaOk(t.hp)) {
      const [ini, fim] = txt(a.horario).split(/\s*[–—-]\s*/);
      const dur = horaOk(ini) && horaOk(fim) ? minutos(fim) - minutos(ini) : NaN;
      novo.horario = hhmm(minutos(t.hp)) + (horaOk(t.hc) ? '–' + hhmm(minutos(t.hc)) : Number.isFinite(dur) ? '–' + hhmm(minutos(t.hp) + dur) : '');
    }
    const linha = [t.linha, ...unicos(ts.flatMap(x => x.pnrs))].filter(Boolean).join(' · ');
    if (linha) novo.descricao = linha + (txt(a.descricao) ? '<br>' + a.descricao : '');
    novo._res = unicos(ts.flatMap(x => x.chaves)).sort().join(',');
    novo._antes = antes;
    ajustadas.set(a, novo);
  }
  dias.forEach(d => (Array.isArray(d && d.atividades) ? d.atividades : []).forEach((a, k) => {
    const novo = ajustadas.has(a) ? ajustadas.get(a) : a;
    d.atividades[k] = novo;
    const anterior = ativAnterior.has(a) ? ativAnterior.get(a) : a;
    if (!igual(anterior, novo)) {
      mudancas.push('dia ' + (d.num || ddmm(d.data)) + ' "' + txt(a.nome).slice(0, 50) + '"' + (novo === a ? ' (reserva saiu: atividade volta ao original)' : ' (horário/linha da reserva)'));
    }
  }));

  if (voos.length || Array.isArray(D.voos)) D.voos = voos;
  if (hospedagem.length || Array.isArray(D.hospedagem)) D.hospedagem = hospedagem;
  if (servicos.length || Array.isArray(D.servicos)) D.servicos = servicos;
  return { dados: D, mudancas, avisos };
}

// Posição do literal de ROTEIRO_DATA na página (nunca executa a página).
function localizarRoteiroData(html) {
  const m = /ROTEIRO_DATA\s*=\s*\{/.exec(String(html || ''));
  if (!m) return null;
  const ini = m.index + m[0].length - 1;
  let prof = 0, emStr = false, esc = false;
  for (let i = ini; i < html.length; i++) {
    const c = html[i];
    if (emStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') emStr = false;
      continue;
    }
    if (c === '"') emStr = true;
    else if (c === '{') prof++;
    else if (c === '}') {
      prof--;
      if (prof === 0) {
        try { return { ini, fim: i + 1, dados: JSON.parse(html.slice(ini, i + 1)) }; } catch (e) { return null; }
      }
    }
  }
  return null;
}
// Página nova = a mesma página com o literal trocado. Devolve null se algo não fechar.
function trocarRoteiroData(html, loc, dados) {
  const literal = JSON.stringify(dados).replace(/<\//g, '<\\/').replace(/[\u2028\u2029]/g, ch => '\\u' + ch.charCodeAt(0).toString(16));
  const novo = html.slice(0, loc.ini) + literal + html.slice(loc.fim);
  const conf = localizarRoteiroData(novo);
  if (!conf || !igual(conf.dados, dados)) return null;
  if (novo.slice(0, loc.ini) !== html.slice(0, loc.ini) || novo.slice(conf.fim) !== html.slice(loc.fim)) return null;
  return novo;
}

function reservasDaViagem(v, reservasPorId) {
  const ids = [...new Set((v.atividades || []).map(a => a && a.reservaId).filter(Boolean))];
  return ids.map(id => reservasPorId.get(id)).filter(Boolean);
}

// ── Rede, vigia e rota ─────────────────────────────────────────────────────
function registrar(app, { fetch, GITHUB_TOKEN, getConciergeFile, CONCIERGE_DADOS_REPO, CONCIERGE_PASTA, sincronizarAnexos }) {
  const modo = () => {
    const m = String(process.env.ROTEIRO_RESERVAS || 'on').toLowerCase();
    return ['off', 'sombra'].includes(m) ? m : 'on';
  };
  const H = () => ({ 'Authorization': `token ${GITHUB_TOKEN}`, 'User-Agent': 'cdv-proxy', 'Accept': 'application/vnd.github+json' });

  async function lerPagina(slug) {
    const r = await fetch(`${GH}/repos/${ROTEIROS_REPO}/contents/${encodeURI(slug)}/index.html`, {
      headers: { ...H(), 'Accept': 'application/vnd.github.raw', 'Cache-Control': 'no-cache' },
    });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`página ${slug} (${r.status})`);
    const buf = await r.buffer();
    // sha do blob calculado aqui: garante que o PUT vale exatamente para o conteúdo lido
    const sha = crypto.createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${buf.length}\0`), buf])).digest('hex');
    return { html: buf.toString('utf-8'), sha };
  }
  async function gravarPagina(slug, html, sha, mensagem) {
    const r = await fetch(`${GH}/repos/${ROTEIROS_REPO}/contents/${encodeURI(slug)}/index.html`, {
      method: 'PUT',
      headers: { ...H(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: mensagem, content: Buffer.from(html, 'utf-8').toString('base64'), sha }),
    });
    if (!r.ok) { const e = new Error(`gravar ${slug} (${r.status}) ${(await r.text()).slice(0, 160)}`); e.status = r.status; throw e; }
  }

  const ultimaAssinatura = new Map(); // viagemId → reservas+viagem da última rodada sem pendência

  async function sincronizarViagem(v, reservasPorId, { ensaio, forcar }) {
    const slug = String(v.slugRoteiro || '').replace(/^\/+|\/+$/g, '');
    const lista = reservasDaViagem(v, reservasPorId);
    const assinatura = crypto.createHash('sha1')
      .update(JSON.stringify([slug, v.inicio, v.fim, v.clientes, lista.map(r => { const c = Object.assign({}, r); delete c.pdf; delete c.arquivosAnexos; delete c.arquivoAnexo; return c; })]))
      .digest('hex');
    if (!forcar && !ensaio && ultimaAssinatura.get(v.id) === assinatura) return { viagemId: v.id, slug, semMudanca: true };
    for (let t = 0; t < 3; t++) {
      const pag = await lerPagina(slug);
      if (!pag) return { viagemId: v.id, slug, erro: 'página do roteiro não encontrada' };
      const loc = localizarRoteiroData(pag.html);
      if (!loc) return { viagemId: v.id, slug, pulado: 'página sem ROTEIRO_DATA' };
      const { dados, mudancas, avisos } = aplicarReservas(loc.dados, v, lista);
      // avisos (ex.: trecho reservado sem atividade no dia) só aparecem no ensaio; nunca disparam gravação
      const comAvisos = ensaio && avisos.length ? mudancas.concat(avisos.map(a => 'aviso: ' + a)) : mudancas;
      if (!mudancas.length) { ultimaAssinatura.set(v.id, assinatura); return { viagemId: v.id, slug, mudancas: comAvisos }; }
      if (ensaio || modo() === 'sombra') {
        if (!ensaio) { console.log(`[roteiro-reservas] (sombra) ${slug}: ${mudancas.join('; ')}`); ultimaAssinatura.set(v.id, assinatura); }
        return { viagemId: v.id, slug, mudancas: comAvisos, ensaio: true };
      }
      const novo = trocarRoteiroData(pag.html, loc, dados);
      if (!novo) return { viagemId: v.id, slug, erro: 'conferência da página nova falhou; nada foi gravado' };
      try {
        await gravarPagina(slug, novo, pag.sha, `roteiro (reservas): ${slug} · ${mudancas.length} ajuste(s)`);
      } catch (e) {
        if ((e.status === 409 || e.status === 422) && t < 2) { await new Promise(r => setTimeout(r, 900 * (t + 1))); continue; }
        throw e;
      }
      ultimaAssinatura.set(v.id, assinatura);
      console.log(`[roteiro-reservas] ${v.id} → ${slug}: ${mudancas.join('; ')}`);
      return { viagemId: v.id, slug, mudancas, gravado: true };
    }
    return { viagemId: v.id, slug, erro: 'página mudou durante a gravação; fica para a próxima rodada' };
  }

  let fila = Promise.resolve();
  function sincronizar(opcoes = {}) {
    const rodada = fila.then(async () => {
      if (modo() === 'off' && !opcoes.ensaio) return { viagens: 0, desligado: true, resultados: [] };
      const [{ content: viagens }, { content: reservas }] = await Promise.all([getConciergeFile('viagens.json'), getConciergeFile('reservas.json')]);
      const reservasPorId = new Map((Array.isArray(reservas) ? reservas : []).filter(r => r && r.id).map(r => [r.id, r]));
      const hoje = hojeSP();
      const alvo = (Array.isArray(viagens) ? viagens : []).filter(v => v && v.slugRoteiro &&
        (opcoes.viagemId ? v.id === opcoes.viagemId : (!isoOk(v.fim) || diasEntre(v.fim, hoje) <= 1)));   // viagem encerrada não é mexida
      const resultados = [];
      for (const v of alvo) {
        try { resultados.push(await sincronizarViagem(v, reservasPorId, { ensaio: !!opcoes.ensaio, forcar: !!opcoes.forcar })); }
        catch (e) { console.error('[roteiro-reservas]', v.id, e.message); resultados.push({ viagemId: v.id, slug: v.slugRoteiro, erro: e.message }); }
      }
      return { viagens: alvo.length, gravados: resultados.filter(r => r.gravado).length, resultados };
    });
    fila = rodada.catch(() => {});
    return rodada;
  }

  app.post('/concierge/roteiro/reservas', async (req, res) => {
    try {
      const { viagemId, ensaio } = req.body || {};
      const r = await sincronizar({ viagemId: viagemId ? String(viagemId) : '', ensaio: !!ensaio, forcar: true });
      if (viagemId && !r.viagens && !r.desligado) return res.status(404).json({ ok: false, erro: 'Viagem sem roteiro publicado' });
      res.json({ ok: true, modo: modo(), ...r });
    } catch (e) {
      console.error('[concierge/roteiro/reservas]', e.message);
      res.status(500).json({ ok: false, erro: e.message });
    }
  });

  // Vigia: último commit da pasta concierge/ no repo de dados (condicional: 304 não gasta cota).
  const pasta = String(CONCIERGE_PASTA || '').replace(/\/+$/, '');
  let etag = '', ultimoCommit = null, rodando = false;
  async function vigiar() {
    if (rodando || modo() === 'off') return;
    rodando = true;
    try {
      const r = await fetch(`${GH}/repos/${CONCIERGE_DADOS_REPO}/commits?per_page=1${pasta ? '&path=' + encodeURIComponent(pasta) : ''}`, {
        headers: { ...H(), ...(etag ? { 'If-None-Match': etag } : {}) },
      });
      if (r.status === 304 || !r.ok) return;
      etag = r.headers.get('etag') || '';
      const d = await r.json();
      const sha = Array.isArray(d) && d[0] ? d[0].sha : '';
      if (!sha || sha === ultimoCommit) return;
      const primeira = ultimoCommit === null;
      ultimoCommit = sha;
      const rs = await sincronizar();
      if (rs.gravados) console.log(`[roteiro-reservas] ${rs.gravados} roteiro(s) atualizado(s)`);
      if (!primeira && typeof sincronizarAnexos === 'function') await sincronizarAnexos().catch(e => console.error('[roteiro-reservas] anexos', e.message));
    } catch (e) {
      console.error('[roteiro-reservas] vigia', e.message);
    } finally { rodando = false; }
  }
  setTimeout(() => { vigiar(); setInterval(vigiar, INTERVALO_VIGIA_MS); }, 2 * 60 * 1000);
  setInterval(() => sincronizar().catch(e => console.error('[roteiro-reservas] rodada', e.message)), INTERVALO_REDE_MIN * 60 * 1000);

  return { sincronizar };
}

module.exports = { registrar, aplicarReservas, localizarRoteiroData, trocarRoteiroData, reservasDaViagem, nomesAeroporto, categoria };
