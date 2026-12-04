'use strict';
// ══════════════════════════════════════════════════════════════════════════
//  Reservas do concierge → dados da página do roteiro (desde 04/12/2026,
//  decisão do Davi: "adicionei uma reserva na viagem, o roteiro precisa ser
//  atualizado sozinho").
//
//  O roteiro publicado (davileles/roteiros/<slug>/index.html) guarda tudo num
//  literal `const ROTEIRO_DATA = {...}`. Este módulo lê as reservas ligadas à
//  viagem (viagens[].atividades[].reservaId) e ajusta SÓ três listas desse
//  literal — o resto da página (dias, atividades, textos) nunca é tocado:
//    voo / pacote  → voos[]        (preenche o voo de mesma rota e data, ou cria)
//    hotel / pacote → hospedagem[] (preenche a estadia da mesma cidade/período,
//                                   inclusive "Hotel a definir", ou cria)
//    trem, transfer, ônibus, ferry, carro, passeio, seguro → servicos[]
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

const limpo = o => { const c = Object.assign({}, o); delete c._res; delete c._criado; delete c._antes; return c; };
const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Núcleo: aplica as reservas de UMA viagem ao ROTEIRO_DATA (sem rede) ─────
function aplicarReservas(Dorig, viagem, reservas) {
  const D = JSON.parse(JSON.stringify(Dorig || {}));
  const mudancas = [];
  const voos = Array.isArray(D.voos) ? D.voos : [];
  const hospedagem = Array.isArray(D.hospedagem) ? D.hospedagem : [];
  const servicos = Array.isArray(D.servicos) ? D.servicos : [];
  const conhecidos = viajantesDaPagina(D);
  const emGrupo = txt(viagem.clientes).split(',').filter(s => txt(s)).length > 1;
  const noPeriodo = iso => {
    if (!isoOk(iso)) return false;
    if (isoOk(viagem.inicio) && diasEntre(iso, viagem.inicio) > FOLGA_DIAS) return false;
    if (isoOk(viagem.fim) && diasEntre(viagem.fim, iso) > FOLGA_DIAS) return false;
    return true;
  };
  const usados = new Set();   // marcadores que continuam valendo nesta rodada

  // Cada item de reserva fica com o item da lista que já leva o marcador dele; os
  // demais disputam os itens sem marcador pela maior nota (assim a executiva pega
  // o cartão "Executiva" mesmo que a econômica do mesmo voo venha antes); quem
  // sobra vira item novo.
  function resolver(lista, itens, nomeLista) {
    const livre = new Set(), destino = new Map();
    lista.forEach((e, k) => { if (e && !e._res) livre.add(k); });
    const semMarca = [];
    for (const it of itens) {
      const i = lista.findIndex(e => e && e._res === it.chave);
      if (i >= 0) destino.set(it, i); else semMarca.push(it);
    }
    const pares = [];
    for (const it of semMarca) for (const k of livre) { const n = it.pontuar(lista[k]); if (n > 0) pares.push({ it, k, n }); }
    pares.sort((a, b) => b.n - a.n);
    for (const p of pares) {
      if (destino.has(p.it) || !livre.has(p.k)) continue;
      destino.set(p.it, p.k); livre.delete(p.k);
    }
    for (const it of itens) {
      usados.add(it.chave);
      const i = destino.has(it) ? destino.get(it) : -1;
      const atual = i >= 0 ? lista[i] : null;
      const novo = it.montar(atual);
      if (!atual) { lista.push(Object.assign({}, novo, { _res: it.chave, _criado: true })); mudancas.push(it.rotulo + ' (novo)'); continue; }
      const ja = atual._res === it.chave;
      const final = Object.assign({}, novo, { _res: it.chave }, atual._criado ? { _criado: true } : {}, ja ? (atual._antes ? { _antes: atual._antes } : {}) : { _antes: limpo(atual) });
      if (!igual(atual, final)) { lista[i] = final; mudancas.push(it.rotulo + (ja ? ' (atualizado)' : ' (preenchido)')); }
    }
  }
  const itensVoo = [], itensHotel = [], itensServ = [];
  const rotas = new Map();      // rota|data → quantos bilhetes da viagem

  for (const r of reservas) {
    if (!r || !r.id) continue;
    const cat = categoria(r);
    if (!cat) continue;

    if (cat === 'voo' || cat === 'pacote') {
      const nomes = emGrupo ? listaNomes(nomesDaReserva(r, conhecidos)) : '';
      const classeRes = [txt(r.classe), nomes].filter(Boolean).join(' · ');
      const nomesNorm = emGrupo ? nomesDaReserva(r, conhecidos).map(norm) : [];
      for (const t of trechosDaReserva(r)) {
        if (!noPeriodo(t.data)) continue;
        const pnr = txt(r.pnr) || txt(r.pacoteLocalizador);
        const pontuar = e => {
          if (txt(e.origemIata).toUpperCase() !== t.origemIata || txt(e.destinoIata).toUpperCase() !== t.destinoIata) return 0;
          const d = Math.abs(diasEntre(txt(e.data), t.data));
          if (!(d <= 1)) return 0;
          if (pnrReal(e.pnr) && txt(e.pnr) !== pnr) return 0;       // é o bilhete de outra pessoa
          const rot = norm(txt(e.classe) + ' ' + txt(e.conexao));
          let n = 1 + (d === 0 ? 1 : 0);
          if (txt(r.classe) && rot.includes(norm(r.classe))) n += 2;
          if (nomesNorm.length && nomesNorm.every(x => rot.includes(x))) n += 4;
          return n;
        };
        const fimViagem = isoOk(viagem.fim) && diasEntre(t.data, viagem.fim) <= 2 && (!isoOk(viagem.inicio) || diasEntre(viagem.inicio, t.data) > 2);
        const rota = t.origemIata + '|' + t.destinoIata + '|' + t.data;
        rotas.set(rota, (rotas.get(rota) || 0) + 1);
        const montar = ex => {
          const nosso = !ex || ex._criado;              // item criado aqui: refeito inteiro
          const novo = Object.assign({}, nosso ? {} : limpo(ex));
          novo.tipo = ex && ex.tipo ? ex.tipo : (t.volta || fimViagem ? 'volta' : 'ida');
          novo.data = t.data;
          if (t.dataChegada) novo.dataChegada = t.dataChegada; else delete novo.dataChegada;
          novo.cia = t.cia || (ex && !vago(ex.cia) ? txt(ex.cia) : '');
          novo.nvoo = t.nvoo || (ex && !nosso ? txt(ex.nvoo) : '');
          // vários bilhetes do mesmo voo na viagem em grupo: a classe leva os nomes
          const soClasse = ex && (!txt(ex.classe) || norm(ex.classe) === norm(r.classe));
          novo.classe = nosso || vago(ex.classe) || (soClasse && emGrupo && rotas.get(rota) > 1) ? classeRes : ex.classe;
          novo.origemIata = t.origemIata;
          novo.origemNome = ex && txt(ex.origemNome) ? ex.origemNome : nomeAeroporto(t.origemIata);
          novo.destinoIata = t.destinoIata;
          novo.destinoNome = ex && txt(ex.destinoNome) ? ex.destinoNome : nomeAeroporto(t.destinoIata);
          novo.horaPartida = t.horaPartida || (ex && !nosso && !/^~/.test(txt(ex.horaPartida)) ? txt(ex.horaPartida) : '');
          novo.horaChegada = t.horaChegada || (ex && !nosso && !/^~/.test(txt(ex.horaChegada)) ? txt(ex.horaChegada) : '');
          novo.pnr = pnr;
          novo.conexao = nosso || vago(ex.conexao) ? t.conexao : ex.conexao;
          return novo;
        };
        itensVoo.push({ chave: t.chave, pontuar, montar, rotulo: 'voo ' + t.origemIata + '→' + t.destinoIata + ' ' + ddmm(t.data) });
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
      itensHotel.push({ chave, pontuar, montar, rotulo: 'hotel ' + (txt(r.hotelNome) || cidade) + ' ' + ddmm(r.checkin) });
    }

    if (['passeio', 'seguro', 'locacao', 'trem', 'transfer', 'onibus', 'ferry'].includes(cat)) {
      const s = servicoDaReserva(r, cat);
      if (isoOk(s.data) && !noPeriodo(s.data)) continue;
      const chave = r.id + ':serv';
      const conf = norm(r.conf);
      const pontuar = e => {
        const alvoTxt = norm(txt(e.nome) + ' ' + txt(e.meta));
        if (conf.length >= 5 && alvoTxt.includes(conf)) return 5;
        const ch = s.chaves.map(norm).filter(c => c.length >= 4);
        return ch.length && ch.every(c => alvoTxt.includes(c)) && (!isoOk(s.data) || alvoTxt.includes(ddmm(s.data))) ? 3 : 0;
      };
      const montar = ex => {
        if (!ex || ex._criado) return { nome: s.nome, badge: 'Confirmado', meta: s.meta };
        const novo = limpo(ex);                                   // texto escrito à mão fica; só o selo de pendente vira confirmado
        if (vago(novo.badge) || /reservar/i.test(txt(novo.badge))) novo.badge = 'Confirmado';
        return novo;
      };
      itensServ.push({ chave, pontuar, montar, rotulo: s.nome });
    }
  }

  resolver(voos, itensVoo);
  resolver(hospedagem, itensHotel);
  resolver(servicos, itensServ);

  // Reserva excluída ou desligada da viagem: o item criado sai; o que já existia volta ao que era.
  for (const [nomeLista, lista] of [['voo', voos], ['hotel', hospedagem], ['serviço', servicos]]) {
    for (let k = lista.length - 1; k >= 0; k--) {
      const e = lista[k];
      if (!e || !e._res || usados.has(e._res)) continue;
      if (e._criado) lista.splice(k, 1);
      else lista[k] = e._antes ? e._antes : limpo(e);
      mudancas.push(nomeLista + ' de ' + String(e._res).split(':')[0] + ' (reserva saiu da viagem)');
    }
  }

  if (voos.length || Array.isArray(D.voos)) D.voos = voos;
  if (hospedagem.length || Array.isArray(D.hospedagem)) D.hospedagem = hospedagem;
  if (servicos.length || Array.isArray(D.servicos)) D.servicos = servicos;
  return { dados: D, mudancas };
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
      const { dados, mudancas } = aplicarReservas(loc.dados, v, lista);
      if (!mudancas.length) { ultimaAssinatura.set(v.id, assinatura); return { viagemId: v.id, slug, mudancas: [] }; }
      if (ensaio || modo() === 'sombra') {
        if (!ensaio) { console.log(`[roteiro-reservas] (sombra) ${slug}: ${mudancas.join('; ')}`); ultimaAssinatura.set(v.id, assinatura); }
        return { viagemId: v.id, slug, mudancas, ensaio: true };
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
