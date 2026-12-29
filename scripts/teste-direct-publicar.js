// Teste da publicação do feed pelo Direct Bot (direct-publicar.js), com bot e calendário simulados. Dados SINTÉTICOS.
// Rodar: node scripts/teste-direct-publicar.js  (sai com código 1 se falhar)
process.env.DIRECT_PUBLICAR_AUTO = 'false';
process.env.DIRECT_BOT_URL = 'http://bot.teste';
process.env.DIRECT_BOT_KEY = 'chave-de-teste';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registrar, quandoDe, definicao, hashDe, validar, decidir, comMarcas, validarTeste, decidirTeste, hashDoTeste, definicaoVersao, comMarcasTeste } = require('../direct-publicar');

const ID = '2027-01-13-2', clone = (v) => JSON.parse(JSON.stringify(v));
const arq = (nome, l = 'a') => ({ nome, sha256: l.repeat(64), bytes: 1000 });
const post = (o = {}, p = {}) => ({ formato: 'Reels', status: 'Agendado', horario: '12:00', legenda: 'Uma legenda', publicar: { via: 'bot', tipo: 'reels', arquivos: [arq('video.mp4')], ...p }, ...o });
const recusa = (o, p, id = ID) => { const x = post(o, p); return validar(x, definicao('davi', id, x)); };
const hash = (x, id = ID) => hashDe(definicao('davi', id, x));
const ordem = (x, situacao, o = {}) => ({ ref: ID, hash: hash(x), situacao, faltam: [], erro: null, media_id: null, link: null, publicado_em: null, criada_em: Date.parse('2027-01-10T09:00:00-03:00'), ...o });

test('data e hora em -03:00, sem o sufixo', () => {
  assert.equal(quandoDe(ID, '12:00'), Date.parse('2027-01-13T15:00:00Z'));
  assert.equal(quandoDe('2027-01-13', '23:30'), Date.parse('2027-01-14T02:30:00Z'));
  for (const [i, h] of [[ID, '25:00'], [ID, '9:00'], [ID, undefined], ['2027-02-30', '12:00'], ['g123', '12:00']]) assert.equal(quandoDe(i, h), null);
});

test('validação', () => {
  assert.equal(recusa(), '');
  assert.equal(recusa({}, { capa: arq('capa.jpg', 'b'), ia: true }), '');
  assert.equal(recusa({}, { tipo: 'carrossel', arquivos: [arq('1.jpg'), arq('2.mp4', 'b')] }), '');
  assert.equal(recusa({}, { tipo: 'imagem', arquivos: [arq('1.jpeg')] }), '');
  for (const [o, p, re] of [[{ horario: '' }, {}, /horário/], [{ legenda: '' }, {}, /legenda/], [{ legenda: 'x'.repeat(2201) }, {}, /2200/], [{ legenda: '#a '.repeat(31) }, {}, /30 hashtags/],
    [{ legenda: 'veja [link]' }, {}, /colchetes/], [{ primeiroComentario: '[fonte]' }, {}, /colchetes/], [{}, { tipo: 'story' }, /tipo/], [{}, { arquivos: [] }, /1 arquivo/], [{}, { arquivos: null }, /1 arquivo/],
    [{}, { arquivos: [arq('foto.jpg')] }, /vídeo/], [{}, { tipo: 'imagem', arquivos: [arq('foto.png')] }, /Nome/], [{}, { tipo: 'carrossel', arquivos: [arq('1.jpg')] }, /2 a 20/], [{}, { tipo: 'carrossel', arquivos: [arq('1.jpg'), arq('1.jpg')] }, /mesmo nome/],
    [{}, { capa: arq('capa.mp4') }, /JPEG/], [{}, { capa: 'capa.jpg' }, /Nome/], [{}, { tipo: 'imagem', arquivos: [arq('1.jpg')], capa: arq('2.jpg') }, /Só Reels/], [{}, { arquivos: [{ ...arq('v.mp4'), sha256: 'X' }] }, /sha256/], [{}, { arquivos: [{ ...arq('v.mp4'), bytes: 4e8 }] }, /300 MB/],
    [{ direct: { palavra: 'ROMA' } }, {}, /ainda não foi gravada/], [{ direct: { palavra: 'ROMA', gravadaEm: 'x', erro: 'y' } }, {}, /deu erro/]]) assert.match(recusa(o, p), re);
  assert.equal(recusa({ direct: { palavra: 'ROMA', gravadaEm: 'x' } }), ''); assert.equal(recusa({ direct: {} }), ''); assert.match(recusa({}, {}, 'g123'), /id do post/);
});

test('hash muda só com o que vai para o bot', () => {
  const a = hash(post()); assert.equal(hash(post({ titulo: 'x', direct: {} }, { situacao: 'na-fila', erro: 'x' })), a);
  for (const x of [post({ legenda: 'Outra' }), post({ horario: '12:01' }), post({ primeiroComentario: '#a' }), post({}, { ia: true }), post({}, { capa: arq('capa.jpg') }), post({}, { arquivos: [arq('video.mp4', 'b')] })]) assert.notEqual(hash(x), a);
  assert.notEqual(hash(post(), '2027-01-13'), a);
});

test('decisão: enviar, cancelar ou ignorar', () => {
  const x = post(), d = (p, o) => decidir('davi', ID, p, o).acao;
  assert.equal(d(x, null), 'enviar'); assert.equal(d(x, ordem(x, 'na-fila')), 'ignorar'); assert.equal(d(x, ordem(x, 'cancelada')), 'enviar');
  assert.equal(d(x, ordem(x, 'pronta', { hash: 'velho' })), 'enviar');
  for (const s of ['publicando', 'publicado', 'incerto']) assert.equal(d(x, ordem(x, s, { hash: 'velho' })), 'ignorar');
  assert.equal(d(post({}, { situacao: 'publicado' }), null), 'ignorar');
  assert.equal(d(post({ publicar: undefined }), null), 'ignorar'); assert.equal(d(post({}, { via: 'meta' }), null), 'ignorar');
  for (const status of ['Pronto', 'Roteirizado', 'Editado', 'Postado', 'Pulado', undefined]) assert.equal(d(post({ status }), null), 'ignorar');
  // Deixou de cumprir as condições com a ordem de pé.
  for (const p of [post({ status: 'Pronto' }), post({ status: 'Postado' }), post({ publicar: undefined }), post({}, { via: 'meta' }), post({ legenda: '[x]' }), null]) assert.equal(d(p, ordem(x, 'pronta')), 'cancelar');
  assert.equal(d(post({ status: 'Postado' }), ordem(x, 'publicado')), 'ignorar');
  // Incerto só é liberado quando alguém tira o post de Agendado.
  assert.equal(d(post({ legenda: '[x]' }), ordem(x, 'incerto')), 'ignorar'); assert.equal(d(post({ status: 'Postado' }), ordem(x, 'incerto')), 'ignorar'); assert.equal(d(post({ status: 'Pronto' }), ordem(x, 'incerto')), 'cancelar');
});

test('marcas: só muda quando algo mudou; publicado vira Postado', () => {
  const x = post(), n = comMarcas(x, { ordem: ordem(x, 'aguardando', { faltam: ['video.mp4'] }), erro: '', enviadaEm: 'agora' });
  assert.deepEqual([n.publicar.situacao, n.publicar.faltam, n.publicar.enviadaEm, n.status], ['aguardando', ['video.mp4'], 'agora', 'Agendado']); assert.equal(x.publicar.situacao, undefined);
  assert.equal(comMarcas(n, { ordem: ordem(x, 'aguardando', { faltam: ['video.mp4'] }), erro: '' }), null);
  const p = comMarcas(n, { ordem: ordem(x, 'publicado', { media_id: '1', link: 'https://www.instagram.com/p/a/', publicado_em: Date.parse('2027-01-13T12:00:05-03:00') }), erro: '' });
  assert.deepEqual([p.status, p.postadoEm, p.publicar.publicadoEm, p.publicar.mediaId, 'faltam' in p.publicar], ['Postado', '2027-01-13T12:00:05-03:00', '2027-01-13T12:00:05-03:00', '1', false]);
  const e = comMarcas(x, { ordem: null, erro: 'motivo', hash: 'h' }); assert.equal(e.publicar.erroHash, 'h'); assert.equal(comMarcas(e, { ordem: null, erro: 'motivo', hash: 'h' }), null);
  assert.ok(!('erro' in comMarcas(e, { ordem: ordem(x, 'na-fila'), erro: '' }).publicar));
});

function monta(feed, { agora } = {}) {
  const ordens = new Map(), testes = [], bot = { antigo: false }, pedidos = [], commits = [], rotas = {}; let fora = 0, sha = 1; const shas = {}, corpos = [], falhaDelete = {};
  const L = { invalidar() {}, lerColecao: async () => Object.entries(feed).map(([id, data]) => ({ id, data })), lerDoc: async (_, id) => (feed[id] ? { data: feed[id], sha: (shas[id] ||= sha++) } : null),
    gravarDoc: async (_, id, data, s) => { if (s !== shas[id]) return { ok: false, status: 409 }; commits.push(id); feed[id] = clone(data); shas[id] = sha++; return { ok: true }; } };
  const fetch = async (url, o) => {
    if (fora) { if (fora === 401) return { ok: false, status: 401, json: async () => ({ erro: 'Senha errada.' }) }; throw new Error('caiu'); }
    const rota = url.replace('http://bot.teste/api/', ''), b = o.body && JSON.parse(o.body); pedidos.push(`${o.method} ${rota}${b ? ' ' + b.ref : ''}`); if (b) corpos.push(b);
    const sai = (c, status = 200) => ({ ok: status < 400, status, json: async () => clone(c) });
    assert.equal(o.headers['x-direct-conta'], 'davi');
    if (o.method === 'GET') return sai({ modo: 'ensaio', permissao: { ok: true }, publicacoes: [...ordens.values()], ...(bot.antigo ? {} : { testes }) });
    if (o.method === 'DELETE') { const st = falhaDelete[rota.split('/')[2]]; if (st) return sai({ erro: 'não deu' }, st); const x = ordens.get(rota.split('/')[2]); x.situacao = 'cancelada'; return sai(x); }
    if (b.arquivos[0].nome === 'recusa.mp4') return sai({ erro: 'Motivo do bot.' }, 400);
    if (b.arquivos[0].nome === 'cai.mp4') return sai({ erro: 'x' }, 500);
    if (/recusa/.test(b.legenda)) return sai({ erro: 'Motivo do bot.' }, 400);
    if (bot.antigo && /\.[ABC][12]$/.test(b.ref)) return sai({ erro: 'ref inválida: o teste usa a do post com .A, .B ou .C no fim.' }, 400);
    ordens.set(b.ref, { ref: b.ref, hash: b.hash, situacao: b.rodada === 2 ? 'reserva' : 'aguardando', faltam: b.arquivos.map((a) => a.nome), erro: null, criada_em: 0 }); return sai(ordens.get(b.ref));
  };
  const app = { post: (c, f) => { rotas[c] = f; }, get: (c, f) => { rotas[c] = f; } };
  const { sincronizarPublicacoes } = registrar(app, { fetch, lojas: { cdv: L }, opAutorizado: () => true, agora });
  return { feed, ordens, testes, bot, pedidos, commits, corpos, falhaDelete, L, rotas, rodada: sincronizarPublicacoes, cai: (v) => { fora = v; } };
}

test('rodada: envia uma vez, acompanha, marca Postado e não insiste', async () => {
  const x = monta({ [ID]: post(), '2027-01-14': post({ publicar: undefined }), '2027-01-15': post({ status: 'Pronto' }) });
  await x.rodada(); assert.deepEqual(x.pedidos, ['GET publicacoes?conta=davi', `PUT publicacoes ${ID}`]); assert.equal(x.feed[ID].publicar.situacao, 'aguardando');
  await x.rodada(); assert.equal(x.pedidos.length, 3); assert.equal(x.commits.length, 1);
  Object.assign(x.ordens.get(ID), { situacao: 'publicado', faltam: [], media_id: '1', link: 'https://www.instagram.com/p/a/', publicado_em: 1 });
  await x.rodada(); assert.equal(x.feed[ID].status, 'Postado'); x.ordens.clear(); await x.rodada(); x.feed[ID].status = 'Agendado'; await x.rodada();
  assert.equal(x.pedidos.filter((p) => p.startsWith('PUT')).length, 1); assert.equal(x.commits.length, 2);
});

test('post que mudou de dia: cancela a ordem antiga antes de mandar a nova', async () => {
  const x = monta({ [ID]: post() }); await x.rodada(); x.pedidos.length = 0;
  x.feed['2027-01-20'] = post(); delete x.feed[ID]; await x.rodada();
  assert.deepEqual(x.pedidos, ['GET publicacoes?conta=davi', `DELETE publicacoes/davi/${ID}`, 'PUT publicacoes 2027-01-20']);
});

test('erro fica no post sem commit repetido; edição recusada derruba a versão antiga; bot fora do ar não mexe em nada', async () => {
  const x = monta({ [ID]: post({ legenda: 'veja [link]' }), '2027-01-14': post({ legenda: 'recusa' }) });
  await x.rodada(); await x.rodada(); assert.match(x.feed[ID].publicar.erro, /colchetes/); assert.equal(x.feed['2027-01-14'].publicar.erro, 'Motivo do bot.'); assert.equal(x.commits.length, 2);
  x.feed[ID] = { ...x.feed[ID], legenda: 'Certa agora' }; await x.rodada(); assert.ok(!('erro' in x.feed[ID].publicar)); assert.ok(!('erroHash' in x.feed[ID].publicar));
  x.feed[ID] = { ...x.feed[ID], legenda: 'recusa isto' }; await x.rodada(); assert.equal(x.ordens.get(ID).situacao, 'cancelada'); assert.equal(x.feed[ID].publicar.erro, 'Motivo do bot.');
  const y = monta({ [ID]: post() }); for (const v of [401, 'rede']) { y.cai(v); await y.rodada(); } assert.equal(y.commits.length, 0); assert.ok(!('situacao' in y.feed[ID].publicar));
  let r; y.rotas['/redes/direct/publicar/situacao']({}, { set() {}, json: (o) => { r = o; } }); assert.equal(r.ok, true); assert.match(r.contas.cdv.erro, /não respondeu/); assert.ok(!JSON.stringify(r).includes('chave-de-teste'));
});

// ── Reels de teste ──
const LETRAS = ['A', 'B', 'C'], sha = (n) => String(n).repeat(64);
const versoes = () => LETRAS.map((id, i) => ({ id, gancho: `Gancho ${id}`, video: { nome: `video-${id}.mp4`, sha256: sha(i + 1), bytes: 1000 }, capa: { nome: `capa-${id}.jpg`, sha256: sha(i + 4), bytes: 500 } }));
const deTeste = (o = {}, t = {}, p = {}) => ({ formato: 'Reels', status: 'Agendado', horario: '12:00', legenda: 'Uma legenda', publicar: { via: 'bot', tipo: 'reels', teste: { estrategia: 'MANUAL', publicarEm: '2027-01-11T12:00:00-03:00', versoes: versoes(), ...t }, ...p }, ...o });
const PUTS = LETRAS.map((l) => `PUT publicacoes ${ID}.${l}`), GET = 'GET publicacoes?conta=davi';
const poe = (x, l, o) => Object.assign(x.ordens.get(`${ID}.${l}`), { faltam: [], ...o });
const saiu = (x, l, o = {}) => poe(x, l, { situacao: 'publicado', media_id: `m${l}`, link: `https://www.instagram.com/p/${l}/`, publicado_em: Date.parse('2027-01-11T12:00:05-03:00'), ...o });
const daVersao = (x, l) => x.feed[ID].publicar.teste.versoes.find((v) => v.id === l);

test('o hash do post sem teste é o mesmo de antes do Reels de teste', () => {   // valores calculados com o código de 28/12/2026
  assert.equal(hash(post()), 'e02eb273dfe4058036ce5b8287d30c10');
  assert.equal(hash(post({ primeiroComentario: '#a' }, { capa: arq('capa.jpg', 'b'), ia: true })), '5f966165121df9cbc0572bdc78f291fc');
});

test('teste: validação', () => {
  const v = (o, t, p, id = ID) => validarTeste('davi', id, deTeste(o, t, p)), troca = (i, c) => ({ versoes: versoes().map((x, k) => (k === i ? { ...x, ...c } : x)) });
  assert.equal(v(), ''); assert.equal(v({}, { intervaloMin: 180 }), ''); assert.equal(v({}, { publicarEm: '2027-01-06T12:00:00-03:00' }), ''); assert.equal(v({}, { publicarEm: '2027-01-12T23:39:00-03:00' }), ''); assert.equal(v({}, {}, { arquivos: [], capa: null }), '');
  for (const [t, re] of [[{ estrategia: 'SS_PERFORMANCE' }, /MANUAL/], [{ versoes: versoes().slice(0, 2) }, /3 versões/], [{ versoes: versoes().reverse() }, /3 versões/], [{ versoes: null }, /3 versões/], [{ versoes: [null, null, null] }, /3 versões/],
    [troca(1, { gancho: ' ' }), /Versão B: falta o gancho/], [troca(2, { video: null }), /Versão C: falta o vídeo/], [troca(0, { capa: undefined }), /Versão A: falta a capa/], [troca(0, { capa: { nome: 'c.mp4', sha256: sha(9), bytes: 1 } }), /Versão A: c.mp4.*JPEG/], [troca(0, { video: { nome: 'v.mp4', sha256: 'x', bytes: 1 } }), /Versão A: .*sha256/],
    [troca(1, { video: { nome: 'outro.mp4', sha256: sha(1), bytes: 1000 } }), /mesmo vídeo/], [troca(1, { video: { nome: 'video-A.mp4', sha256: sha(8), bytes: 1000 } }), /mesmo nome/],
    ...['2027-01-11T12:00:00Z', '2027-01-11T12:00-03:00', '2027-01-11T12:00:30-03:00', '2027-02-30T12:00:00-03:00', undefined].map((publicarEm) => [{ publicarEm }, /publicarEm/]), ...[4, 181, 7.5, '10'].map((intervaloMin) => [{ intervaloMin }, /intervaloMin/]),
    ...['2027-01-13T08:00:00-03:00', '2027-01-05T12:00:00-03:00', '2027-01-14T12:00:00-03:00', '2027-01-12T23:50:00-03:00'].map((publicarEm) => [{ publicarEm }, /1 a 7 dias/])]) assert.match(v({}, t), re);
  for (const teste of ['sim', [], 5]) assert.match(v({}, {}, { teste }), /inválido/);
  assert.match(v({}, {}, { tipo: 'imagem' }), /Só Reels/); assert.match(v({}, {}, { arquivos: [arq('v.mp4')] }), /não soltos/); assert.match(v({}, {}, { capa: arq('c.jpg') }), /não soltos/);
  assert.match(v({ horario: '' }), /horário/); assert.match(v({ legenda: 'veja [link]' }), /colchetes/); assert.match(v({ primeiroComentario: 'x'.repeat(2201) }), /2200/); assert.match(v({ direct: { palavra: 'ROMA' } }), /ainda não foi gravada/); assert.match(v({}, {}, {}, 'g123'), /id do post/);
});

test('teste: hash muda com a definição e não com as marcas; decisão por versão', () => {
  const x = deTeste(), h = (p) => hashDoTeste('davi', ID, p), marcado = deTeste({ status: 'Postado' }, { vencedora: 'B', versoes: versoes().map((v) => ({ ...v, situacao: 'publicado', erro: 'x', numeros: [1] })) }, { situacao: 'em-teste' });
  assert.equal(h(marcado), h(x)); for (const y of [deTeste({ legenda: 'Outra' }), deTeste({}, { intervaloMin: 20 }), deTeste({}, { estrategia: 'X' }), deTeste({}, { versoes: versoes().slice(1) })]) assert.notEqual(h(y), h(x));
  const d = (p, o = {}) => decidirTeste('davi', ID, p, (ref) => (o[ref.slice(ID.length + 1) || 'normal'] || null)), acoes = (p, o) => d(p, o).versoes.map((v) => v.acao).join();
  const ok = Object.fromEntries(LETRAS.map((l) => [l, hashDe(definicaoVersao('davi', ID, x, l))])), o = (l, situacao, hash = ok[l]) => ({ situacao, hash });
  assert.equal(acoes(x), 'enviar,enviar,enviar'); assert.equal(acoes(x, { A: o('A', 'na-fila'), B: o('B', 'pronta', 'velho'), C: o('C', 'cancelada') }), 'ignorar,enviar,enviar');
  assert.equal(acoes(x, { A: o('A', 'publicando', 'velho'), B: o('B', 'publicado', 'velho'), C: o('C', 'incerto', 'velho') }), 'ignorar,ignorar,ignorar');
  assert.equal(acoes(deTeste({}, { versoes: versoes().map((v, i) => (i ? v : { ...v, situacao: 'publicado' })) })), 'ignorar,enviar,enviar'); // o bot perdeu a ordem
  const pe = { A: o('A', 'publicado'), B: o('B', 'pronta'), C: o('C', 'incerto') };
  for (const p of [deTeste({ status: 'Postado' }), deTeste({ legenda: '[x]' })]) assert.equal(acoes(p, pe), 'ignorar,cancelar,ignorar');
  assert.equal(acoes(deTeste({ status: 'Pronto' }), pe), 'ignorar,cancelar,cancelar'); assert.equal(acoes(deTeste({}, {}, { via: 'meta' }), pe), 'ignorar,cancelar,ignorar');
  for (const s of ['publicando', 'publicado', 'incerto']) assert.match(d(x, { normal: { situacao: s } }).erro, /já saiu/);
  assert.equal(d(deTeste({ legenda: '' }), { A: o('A', 'publicado'), B: o('B', 'publicado'), C: o('C', 'publicado') }).erro, '');
  assert.equal(decidir('davi', ID, x, null).acao, 'ignorar'); assert.equal(decidir('davi', ID, x, ordem(post(), 'pronta')).acao, 'cancelar'); // a ordem normal nunca vai
});

test('teste: rodada manda as três versões, nunca a normal, e nunca marca Postado', async () => {
  const x = monta({ [ID]: deTeste({ primeiroComentario: '#milhas' }, { vencedora: 'B', liberadaEm: 'x' }, { ia: true }) });
  await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...PUTS]); assert.equal(x.commits.length, 1);
  const b = x.corpos[1]; assert.deepEqual([b.ref, b.quando, b.tipo, b.legenda, b.comentario, b.arquivos, b.capa, b.ia, b.teste, b.conta], [`${ID}.B`, Date.parse('2027-01-11T12:10:00-03:00'), 'reels', 'Uma legenda', '#milhas', [versoes()[1].video], versoes()[1].capa, true, true, 'davi']);
  let p = x.feed[ID].publicar; assert.deepEqual([p.situacao, p.faltam, 'hash' in p], ['aguardando', ['video-A.mp4', 'video-B.mp4', 'video-C.mp4'], false]); assert.equal(daVersao(x, 'A').hash, x.corpos[0].hash); assert.ok(p.enviadaEm);
  await x.rodada(); assert.equal(x.pedidos.length, 5); assert.equal(x.commits.length, 1);
  poe(x, 'A', { situacao: 'na-fila' }); await x.rodada(); assert.equal(x.feed[ID].publicar.situacao, 'aguardando'); assert.equal(x.feed[ID].publicar.faltam.length, 2);
  saiu(x, 'A'); poe(x, 'B', { situacao: 'pronta' }); poe(x, 'C', { situacao: 'publicando' }); await x.rodada(); assert.equal(x.feed[ID].publicar.situacao, 'na-fila'); assert.ok(!('faltam' in x.feed[ID].publicar));
  saiu(x, 'B'); poe(x, 'C', { situacao: 'falhou', erro: 'a Meta recusou' }); await x.rodada(); p = x.feed[ID].publicar;
  assert.deepEqual([p.situacao, p.erro, x.feed[ID].status, 'postadoEm' in x.feed[ID]], ['em-teste', 'Versão C: a Meta recusou', 'Agendado', false]);
  const a = daVersao(x, 'A'); assert.deepEqual([a.situacao, a.mediaId, a.link, a.publicadoEm, a.gancho], ['publicado', 'mA', 'https://www.instagram.com/p/A/', '2027-01-11T12:00:05-03:00', 'Gancho A']); assert.deepEqual([p.teste.vencedora, p.teste.liberadaEm], ['B', 'x']);
  const n = x.commits.length; await x.rodada(); assert.equal(x.commits.length, n); assert.equal(x.pedidos.filter((q) => q.startsWith('PUT')).length, 3);
  let r; x.rotas['/redes/direct/publicar/situacao']({}, { set() {}, json: (o) => { r = o; } }); assert.deepEqual(r.resultado, [{ perfil: 'cdv', id: ID, situacao: 'em-teste', erro: 'Versão C: a Meta recusou' }]);
});

test('teste: números entram no post, inclusive depois de Postado, e sem reenviar nada', async () => {
  const x = monta({ [ID]: deTeste() }); await x.rodada(); for (const l of LETRAS) saiu(x, l); await x.rodada(); const n = x.commits.length;
  const l1 = { h: 6, em: Date.parse('2027-01-11T18:00:00-03:00'), views: 100, reach: 80, likes: 5, comments: 2, shares: 1, saved: 0, total_interactions: 8, skip_rate: 42.5, avg_watch_ms: null, sinais: { na_lista: false, compartilhado: null } };
  poe(x, 'A', { numeros: [l1] }); await x.rodada(); await x.rodada(); assert.equal(x.commits.length, n + 1);
  assert.deepEqual(daVersao(x, 'A').numeros, [{ h: 6, em: '2027-01-11T18:00:00-03:00', views: 100, alcance: 80, curtidas: 5, comentarios: 2, compartilhamentos: 1, salvamentos: 0, interacoes: 8, abandono3s: 42.5, tempoMedioMs: null, sinais: { naLista: false, compartilhado: null } }]);
  Object.assign(x.feed[ID], { status: 'Postado', postadoEm: 'à mão' }); poe(x, 'A', { numeros: [l1, { ...l1, h: 54 }] }); await x.rodada();
  assert.deepEqual(daVersao(x, 'A').numeros.map((y) => y.h), [6, 54]); assert.deepEqual([x.feed[ID].status, x.feed[ID].postadoEm, x.feed[ID].publicar.situacao], ['Postado', 'à mão', 'em-teste']);
  x.ordens.clear(); x.feed[ID].status = 'Agendado'; await x.rodada(); assert.equal(x.pedidos.filter((q) => q.startsWith('PUT')).length, 3); assert.equal(daVersao(x, 'A').situacao, 'publicado');
});

test('teste: virou teste, deixou de ser, mudou de dia, sumiu: sobra é cancelada antes dos envios', async () => {
  const x = monta({ [ID]: post() }); await x.rodada(); x.pedidos.length = 0;
  x.feed[ID] = deTeste(); await x.rodada(); assert.deepEqual(x.pedidos, [GET, `DELETE publicacoes/davi/${ID}`, ...PUTS]); x.pedidos.length = 0;
  saiu(x, 'A'); x.feed[ID] = post(); await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...['B', 'C'].map((l) => `DELETE publicacoes/davi/${ID}.${l}`), `PUT publicacoes ${ID}`]);
  const y = monta({ [ID]: deTeste() }); await y.rodada(); y.pedidos.length = 0; y.feed['2027-01-14'] = deTeste(); delete y.feed[ID]; await y.rodada();
  assert.deepEqual(y.pedidos, [GET, ...LETRAS.map((l) => `DELETE publicacoes/davi/${ID}.${l}`), ...LETRAS.map((l) => `PUT publicacoes 2027-01-14.${l}`)]);
  const z = monta({ [ID]: deTeste(), '2027-01-20': post() }); await z.rodada(); z.pedidos.length = 0; z.feed[ID] = { _erro: 'json quebrado' }; await z.rodada(); assert.deepEqual(z.pedidos, [GET]); // não deu para ler: não cancela
});

test('teste: se a ordem normal não pôde ser cancelada, o teste espera; se ela saiu, vira erro', async () => {
  const x = monta({ [ID]: post() }); await x.rodada(); x.pedidos.length = 0; x.feed[ID] = deTeste(); x.falhaDelete[ID] = 409; await x.rodada();
  assert.deepEqual(x.pedidos, [GET, `DELETE publicacoes/davi/${ID}`]); x.ordens.get(ID).situacao = 'publicado'; await x.rodada(); await x.rodada();
  assert.ok(!x.pedidos.some((p) => p.startsWith('PUT'))); assert.match(x.feed[ID].publicar.erro, /já saiu/); assert.equal(x.feed[ID].status, 'Agendado');
});

test('teste: erro na definição cancela o que estava de pé; recusa ou queda numa versão não segura as outras', async () => {
  const x = monta({ [ID]: deTeste() }); await x.rodada(); x.pedidos.length = 0; x.feed[ID].legenda = 'veja [link]'; await x.rodada();
  assert.deepEqual(x.pedidos, [GET, ...LETRAS.map((l) => `DELETE publicacoes/davi/${ID}.${l}`)]); let p = x.feed[ID].publicar; assert.match(p.erro, /colchetes/); assert.ok(p.erroHash); assert.equal(p.situacao, 'cancelada');
  const n = x.commits.length; await x.rodada(); assert.equal(x.commits.length, n); x.feed[ID].legenda = 'Certa'; await x.rodada(); p = x.feed[ID].publicar; assert.deepEqual([p.situacao, 'erro' in p, 'erroHash' in p], ['aguardando', false, false]);
  const l = versoes(); l[1].video.nome = 'recusa.mp4'; const y = monta({ [ID]: deTeste({}, { versoes: l }) }); await y.rodada(); assert.equal(y.feed[ID].publicar.erro, 'Versão B: Motivo do bot.'); assert.equal(daVersao(y, 'B').erro, 'Motivo do bot.'); assert.equal(daVersao(y, 'C').situacao, 'aguardando');
  const m = y.commits.length; await y.rodada(); assert.equal(y.commits.length, m); y.feed[ID].publicar.teste.versoes[1].video.nome = 'video-B.mp4'; await y.rodada(); assert.ok(!('erro' in y.feed[ID].publicar) && !('erro' in daVersao(y, 'B')));
  const k = versoes(); k[1].video.nome = 'cai.mp4'; const z = monta({ [ID]: deTeste({}, { versoes: k }) }); await z.rodada(); assert.equal(daVersao(z, 'C').situacao, 'aguardando'); assert.ok(!('situacao' in daVersao(z, 'B')));
});

test('teste: incerto só volta quando o post sai de Agendado, e a que saiu fica', async () => {
  const x = monta({ [ID]: deTeste() }); await x.rodada(); saiu(x, 'A'); saiu(x, 'C'); poe(x, 'B', { situacao: 'incerto', erro: 'confira' }); x.pedidos.length = 0; await x.rodada(); assert.deepEqual(x.pedidos, [GET]);
  x.feed[ID].status = 'Pronto'; await x.rodada(); x.feed[ID].status = 'Agendado'; await x.rodada(); assert.deepEqual(x.pedidos, [GET, GET, `DELETE publicacoes/davi/${ID}.B`, GET, `PUT publicacoes ${ID}.B`]);
});

test('teste: a gravação parte do post fresco e casa a versão pelo id', async () => {
  const x = monta({ [ID]: deTeste() }), ler = x.L.lerDoc; x.L.lerDoc = async (c, id) => { const d = await ler(c, id); d.data = clone(d.data); d.data.titulo = 'editado agora'; d.data.publicar.teste.versoes.reverse(); return d; };
  await x.rodada(); assert.equal(x.feed[ID].titulo, 'editado agora'); for (const l of LETRAS) assert.equal(daVersao(x, l).hash, x.corpos.find((b) => b.ref === `${ID}.${l}`).hash);
  const y = monta({ [ID]: deTeste() }); y.L.lerDoc = async () => ({ data: post(), sha: 1 }); await y.rodada(); assert.equal(y.commits.length, 0); // deixou de ser teste no meio
  assert.equal(comMarcasTeste(x.feed[ID], { versoes: {}, erro: '' }), null);
});

// ── Duas rodadas ──
test('o formato de uma rodada continua igual: hashes calculados com o código anterior à rodada 2', () => {
  const x = deTeste(), y = deTeste({ primeiroComentario: '#a' }, { intervaloMin: 20 }, { ia: true }), v = (p, l) => hashDe(definicaoVersao('davi', ID, p, l));
  assert.deepEqual([hashDoTeste('davi', ID, x), v(x, 'A'), v(x, 'C')], ['548c266790da881adb0ab0db5f5d3cef', '79abc500ae529882962c4025a2256619', '25e59e11465c4549ec5bdfc0065879ed']);
  assert.deepEqual([hashDoTeste('davi', ID, y), v(y, 'B')], ['c92966a8cc4e8154aac0a57baf3b733c', '9b5494bbea2384d4de8894be21a0c713']);
  assert.deepEqual(Object.keys(definicaoVersao('davi', ID, x, 'A')), ['conta', 'ref', 'quando', 'tipo', 'legenda', 'comentario', 'arquivos', 'capa', 'ia', 'teste']);
});

const FUNDOS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], INICIO = Date.parse('2027-01-11T12:00:00-03:00'), HORA = 3600 * 1000;
const fundo = (id) => ({ id, fundo: `Fundo ${id}`, video: { nome: `video-${id}.mp4`, sha256: String(FUNDOS.indexOf(id) + 1).repeat(32) + 'e'.repeat(32), bytes: 1000 }, capa: versoes().find((v) => v.id === id[0]).capa });
const porTitulo = (l) => Object.fromEntries(l.map((t) => [t, [fundo(`${t}1`), fundo(`${t}2`)]]));
const duas = (o = {}, { t = {}, r1 = {}, r2 = {}, titulos = LETRAS } = {}) => ({ ...deTeste(), ...o, publicar: { via: 'bot', tipo: 'reels', teste: { estrategia: 'MANUAL', rodadas: [{ variavel: 'titulo', publicarEm: '2027-01-11T12:00:00-03:00', versoes: versoes().slice(0, titulos.length), ...r1 }, { variavel: 'fundo', aposHoras: 5, versoesPorVencedora: porTitulo(titulos), ...r2 }], ...t } } });
const r1De = (x) => x.feed[ID].publicar.teste.rodadas[0], da = (x, v) => (v.length === 1 ? r1De(x).versoes : x.feed[ID].publicar.teste.rodadas[1].versoesPorVencedora[v[0]]).find((y) => y.id === v);
const refs = (l) => l.map((v) => `PUT publicacoes ${ID}.${v}`), apaga = (l) => l.map((v) => `DELETE publicacoes/davi/${ID}.${v}`), dec = (o) => ({ post: ID, vencedora: 'B', h: 5, motivo: 'B com 300 views.', views: { A: 100, B: 300 }, decidida_em: INICIO + 5.4 * HORA, ...o });
const relogio = (ms) => { const f = () => f.em; f.em = ms; return f; };
const decide = (x, l) => { for (const v of LETRAS) saiu(x, v); for (const v of FUNDOS) poe(x, v, { situacao: v[0] === l ? 'na-fila' : 'descartada' }); x.testes.push(dec({ vencedora: l })); };

test('rodadas: validação', () => {
  const v = (c, o = {}) => validarTeste('davi', ID, duas(o, c)), por = (f) => { const p = porTitulo(LETRAS); f(p); return { r2: { versoesPorVencedora: p } }; };
  assert.equal(v(), ''); assert.equal(v({ titulos: ['A', 'B'] }), ''); assert.equal(v({ t: { intervaloMin: 180 } }), ''); assert.equal(v({ r1: { publicarEm: '2027-01-06T12:00:00-03:00' } }), ''); assert.equal(v({ r1: { publicarEm: '2027-01-12T18:29:00-03:00' } }), '');
  assert.equal(v(por((p) => { p.A[0].capa = { nome: 'outra.jpg', sha256: sha(9), bytes: 3 }; })), '');
  for (const [c, re] of [[{ t: { versoes: versoes() } }, /não soltos/], [{ t: { publicarEm: '2027-01-11T12:00:00-03:00' } }, /não soltos/], [{ t: { rodadas: [] } }, /2 rodadas/], [{ t: { rodadas: 'x' } }, /2 rodadas/], [{ t: { rodadas: [null, null] } }, /2 rodadas/], [{ t: { estrategia: 'X' } }, /MANUAL/],
    [{ r1: { variavel: 'fundo' } }, /rodada 1 precisa ser titulo/], [{ r2: { variavel: 'x' } }, /rodada 2 precisa ser fundo/], [{ r1: { versoes: versoes().slice(0, 1) } }, /2 ou 3/], [{ r1: { versoes: versoes().reverse() } }, /nessa ordem/], [{ r1: { versoes: null } }, /2 ou 3/],
    [{ r1: { versoes: versoes().slice(0, 2) } }, /nem a mais nem a menos: A, B/], [por((p) => { delete p.C; }), /nem a menos/], [{ r2: { versoesPorVencedora: null } }, /nem a menos/], [por((p) => { p.B.pop(); }), /título B/], [por((p) => { p.B.reverse(); }), /título B/], [por((p) => { p.B.push(p.B[0]); }), /exatamente 2/],
    [por((p) => { p.A[1].fundo = ' '; }), /Versão A2: falta o fundo/], [por((p) => { p.C[0].video = null; }), /Versão C1: falta o vídeo/], [por((p) => { delete p.C[0].capa; }), /Versão C1: falta a capa/], [por((p) => { p.A[0].video.sha256 = 'x'; }), /Versão A1: .*sha256/],
    [por((p) => { p.A[0].video = { ...versoes()[1].video, nome: 'novo.mp4' }; }), /mesmo vídeo/], [por((p) => { p.A[0].video = { ...p.A[0].video, nome: 'video-B.mp4' }; }), /mesmo nome: video-B/], [por((p) => { p.A[0].capa = { ...p.A[0].capa, bytes: 7 }; }), /mesmo nome: capa-A/],
    ...[3, 7, 5.5, '5', undefined].map((aposHoras) => [{ r2: { aposHoras } }, /aposHoras/]), [{ t: { intervaloMin: 4 } }, /intervaloMin/], [{ r1: { publicarEm: '2027-01-11T12:00:00Z' } }, /publicarEm/],
    ...['2027-01-05T12:00:00-03:00', '2027-01-12T19:00:00-03:00', '2027-01-13T01:00:00-03:00'].map((publicarEm) => [{ r1: { publicarEm } }, /1 a 7 dias/])]) assert.match(v(c), re);
  assert.match(v({ r1: { publicarEm: '2027-01-12T18:00:00-03:00' } }, { horario: '02:59' }), /pode passar da hora do post/); assert.equal(v({ r1: { publicarEm: '2027-01-12T18:00:00-03:00' } }, { horario: '03:01' }), '');
  assert.match(v({}, { legenda: '[x]' }), /colchetes/);
});

test('rodadas: hora marcada da rodada 2', () => {
  const r2 = (publicarEm, o = {}) => ({ r2: { aposHoras: 4, publicarEm, ...o } }), v = (c, o = {}) => validarTeste('davi', ID, duas(o, c)), as1730 = '2027-01-11T17:30:00-03:00';
  assert.equal(v(r2(as1730)), ''); assert.equal(v(r2('2027-01-11T16:00:00-03:00')), ''); assert.equal(v(r2(null)), ''); assert.equal(v(r2('2027-01-11T23:55:00-03:00')), '');
  for (const x of ['2027-01-11T17:30:00Z', '2027-01-11T17:30-03:00', '17:30', '', 5]) assert.match(v(r2(x)), /rodada 2 inválido/);
  for (const x of ['2027-01-12T10:00:00-03:00', '2027-01-10T17:30:00-03:00']) assert.match(v(r2(x)), /mesmo dia/);
  for (const x of ['2027-01-11T15:59:00-03:00', '2027-01-11T11:00:00-03:00']) assert.match(v(r2(x)), /pelo menos 4 horas/); assert.match(v(r2(as1730, { aposHoras: 6 })), /pelo menos 6 horas/);
  const r1 = { publicarEm: '2027-01-12T10:00:00-03:00' }; assert.match(v({ r1, ...r2('2027-01-12T23:55:00-03:00') }), /1 a 7 dias/); // a segunda versão passaria da meia-noite
  assert.equal(v({ r1, ...r2('2027-01-12T23:30:00-03:00') }, { horario: '00:01' }), '');
  const quando = (c) => ['A', 'A1', 'A2', 'C2'].map((l) => definicaoVersao('davi', ID, duas({}, c), l).quando), em = Date.parse(as1730);
  assert.deepEqual(quando(r2(as1730)), [INICIO, em, em + 600000, em + 600000]); assert.deepEqual(quando(), [INICIO, INICIO + 5 * HORA, INICIO + 5 * HORA + 600000, INICIO + 5 * HORA + 600000]); // sem o campo: como antes
  const h = (c) => hashDoTeste('davi', ID, duas({}, c)); assert.notEqual(h(r2(as1730)), h(r2('2027-01-11T17:40:00-03:00'))); assert.notEqual(h(r2(as1730)), h(r2(undefined))); assert.equal(h(r2(undefined)), h({ r2: { aposHoras: 4 } }));
});

test('rodadas: hash muda com a definição e não com as marcas', () => {
  const h = (p) => hashDoTeste('davi', ID, p), x = h(duas()), m = duas(); m.publicar.teste.vencedora = 'A1'; m.publicar.teste.rodadas[0].decisao = {}; m.publicar.teste.rodadas[0].vencedora = 'A'; m.publicar.teste.rodadas[1].versoesPorVencedora.A[0].situacao = 'reserva'; assert.equal(h(m), x);
  const p = porTitulo(LETRAS); p.C[1].fundo = 'outro'; for (const c of [{ r2: { versoesPorVencedora: p } }, { r2: { aposHoras: 6 } }, { r2: { variavel: 'x' } }, { titulos: ['A', 'B'] }, { t: { versoes: [] } }]) assert.notEqual(h(duas({}, c)), x);
});

test('rodadas: manda as nove de uma vez, com a hora prevista e a do post, e resume o conjunto', async () => {
  const x = monta({ [ID]: duas() }, { agora: relogio(INICIO - 24 * HORA) }); await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...refs([...LETRAS, ...FUNDOS])]);
  const [a, , , , a2] = x.corpos; assert.deepEqual([a.rodadas, 'rodada' in a, 'postEm' in a, a.quando], [2, false, false, INICIO]);
  assert.deepEqual([a2.ref, a2.teste, a2.rodada, a2.aposHoras, a2.intervaloMin, a2.postEm, a2.quando, 'rodadas' in a2, a2.capa.nome], [`${ID}.A2`, true, 2, 5, 10, Date.parse('2027-01-13T12:00:00-03:00'), INICIO + 5 * HORA + 10 * 60000, false, 'capa-A.jpg']);
  assert.equal(da(x, 'C2').situacao, 'reserva'); assert.equal(x.feed[ID].publicar.situacao, 'aguardando'); const n = x.commits.length; await x.rodada(); assert.equal(x.commits.length, n); assert.equal(x.pedidos.length, 11);
  for (const v of LETRAS) saiu(x, v); for (const v of FUNDOS.slice(1)) poe(x, v, {}); await x.rodada(); let p = x.feed[ID].publicar; assert.deepEqual([p.situacao, p.faltam], ['em-teste', ['video-A1.mp4']]);
  Object.assign(p.teste, { vencedora: 'A', liberadaEm: 'x' }); decide(x, 'B'); poe(x, 'B1', { situacao: 'aguardando', faltam: ['video-B1.mp4'] }); await x.rodada(); p = x.feed[ID].publicar;
  assert.deepEqual([r1De(x).vencedora, r1De(x).decisao], ['B', { em: '2027-01-11T17:24:00-03:00', h: 5, motivo: 'B com 300 views.', views: { A: 100, B: 300 } }]); assert.deepEqual([p.situacao, p.teste.vencedora, p.teste.liberadaEm, da(x, 'A1').situacao, 'faltam' in da(x, 'A1'), da(x, 'A1').fundo], ['aguardando', 'A', 'x', 'descartada', false, 'Fundo A1']);
  for (const v of ['B1', 'B2']) saiu(x, v); await x.rodada(); p = x.feed[ID].publicar; assert.deepEqual([p.situacao, 'erro' in p, 'faltam' in p, x.feed[ID].status, 'postadoEm' in x.feed[ID]], ['em-teste', false, false, 'Agendado', false]);
  const m = x.commits.length, q = x.pedidos.length; await x.rodada(); assert.equal(x.commits.length, m); assert.equal(x.pedidos.length, q + 1);
});

test('rodadas: descartada não é reenviada nem cancelada; a escolhida aceita correção', async () => {
  const em = relogio(INICIO - HORA), x = monta({ [ID]: duas() }, { agora: em }); await x.rodada(); decide(x, 'A'); em.em = INICIO + 5.5 * HORA; x.feed[ID] = { ...x.feed[ID], legenda: 'Corrigida' }; x.pedidos.length = 0; await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...refs(['A1', 'A2'])]);
  poe(x, 'C', { situacao: 'falhou', erro: 'a Meta recusou' }); x.feed[ID] = { ...x.feed[ID], legenda: 'Outra' }; x.pedidos.length = 0; await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...refs(['A1', 'A2'])]); assert.equal(da(x, 'C').erro, 'a Meta recusou'); // perdeu a hora: não insiste nem segura a rodada 2
  for (const v of ['A1', 'A2']) saiu(x, v); x.feed[ID] = { ...x.feed[ID], status: 'Pronto' }; x.pedidos.length = 0; await x.rodada(); assert.deepEqual(x.pedidos, [GET, `DELETE publicacoes/davi/${ID}.C`]);
  const y = monta({ [ID]: duas() }, { agora: relogio(INICIO) }); await y.rodada(); for (const v of LETRAS) poe(y, v, { situacao: 'falhou', erro: 'e' }); for (const v of FUNDOS) poe(y, v, { situacao: 'descartada' }); y.testes.push(dec({ vencedora: null, h: null, motivo: 'A rodada 2 não saiu.', views: {} })); await y.rodada();
  assert.deepEqual([y.feed[ID].publicar.situacao, y.feed[ID].publicar.erro, 'vencedora' in r1De(y), r1De(y).decisao.h], ['falhou', 'Versão A: e Versão B: e Versão C: e', false, null]); const n = y.commits.length; await y.rodada(); assert.equal(y.commits.length, n);
});

test('rodadas: a rodada 2 espera a rodada 1 ser aceita, e recusa dela derruba a reserva antiga', async () => {
  const p = duas(); p.publicar.teste.rodadas[0].versoes[1].video.nome = 'recusa.mp4'; const x = monta({ [ID]: p }, { agora: relogio(INICIO - HORA) }); await x.rodada(); assert.deepEqual(x.pedidos, [GET, ...refs(LETRAS)]); assert.equal(x.feed[ID].publicar.erro, 'Versão B: Motivo do bot.');
  const q = duas(); q.publicar.teste.rodadas[0].versoes[2].video.nome = 'cai.mp4'; const y = monta({ [ID]: q }, { agora: relogio(INICIO - HORA) }); await y.rodada(); assert.deepEqual(y.pedidos, [GET, ...refs(LETRAS)]); assert.ok(!('erro' in y.feed[ID].publicar));
  const z = monta({ [ID]: duas() }, { agora: relogio(INICIO - HORA) }); await z.rodada(); z.pedidos.length = 0; z.feed[ID] = { ...z.feed[ID], legenda: 'recusa' }; await z.rodada(); assert.ok([...z.ordens.values()].every((o) => o.situacao === 'cancelada'));
  z.feed[ID] = { ...z.feed[ID], legenda: 'Certa' }; await z.rodada(); assert.deepEqual([z.ordens.get(`${ID}.A`).situacao, da(z, 'C2').situacao, 'erro' in z.feed[ID].publicar], ['aguardando', 'reserva', false]);
});

test('rodadas: versão que saiu do post, troca de formato, post sumido, ilegível ou fora de Agendado', async () => {
  const novo = async () => { const x = monta({ [ID]: duas() }, { agora: relogio(INICIO - HORA) }); await x.rodada(); x.pedidos.length = 0; return x; }, TODAS = [...LETRAS, ...FUNDOS];
  const a = await novo(); a.feed[ID] = duas({}, { titulos: ['A', 'B'] }); await a.rodada(); assert.deepEqual(a.pedidos, [GET, ...apaga(['C', 'C1', 'C2'])]); a.pedidos.length = 0; await a.rodada(); assert.deepEqual(a.pedidos, [GET]);
  const b = await novo(); b.feed[ID] = deTeste(); await b.rodada(); assert.deepEqual(b.pedidos, [GET, ...apaga(FUNDOS), ...refs(LETRAS)]);
  const c = await novo(); delete c.feed[ID]; c.feed['2027-01-20'] = post(); await c.rodada(); assert.deepEqual(c.pedidos, [GET, ...apaga(TODAS), 'PUT publicacoes 2027-01-20']);
  const d = await novo(); d.feed[ID] = { _erro: 'x' }; d.feed['2027-01-20'] = post(); await d.rodada(); assert.deepEqual(d.pedidos, [GET, 'PUT publicacoes 2027-01-20']);
  for (const o of [{ status: 'Pronto' }, { status: 'Postado' }, { legenda: '[x]' }]) { const e = await novo(); e.feed[ID] = { ...e.feed[ID], ...o }; await e.rodada(); assert.deepEqual(e.pedidos, [GET, ...apaga(TODAS)]); }
  const f = await novo(); f.feed[ID].publicar.teste.rodadas = 'quebrado'; await f.rodada(); assert.deepEqual(f.pedidos, [GET, ...apaga(TODAS)]); assert.match(f.feed[ID].publicar.erro, /2 rodadas/);
});

test('rodadas: bot antigo recusa a rodada 2, o post mostra o erro e o bot novo resolve sozinho', async () => {
  const x = monta({ [ID]: duas() }, { agora: relogio(INICIO - HORA) }); x.bot.antigo = true; await x.rodada(); assert.equal(da(x, 'A').situacao, 'aguardando'); assert.match(da(x, 'A1').erro, /ref inválida/); assert.match(x.feed[ID].publicar.erro, /Versão A1: ref inválida/); assert.equal(x.ordens.size, 3);
  const n = x.commits.length; await x.rodada(); assert.equal(x.commits.length, n); x.bot.antigo = false; await x.rodada(); assert.equal(x.ordens.size, 9); assert.ok(!('erro' in x.feed[ID].publicar) && !('erro' in da(x, 'A1')));
});
