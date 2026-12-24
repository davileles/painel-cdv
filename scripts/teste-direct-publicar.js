// Teste da publicação do feed pelo Direct Bot (direct-publicar.js), com bot e calendário simulados. Dados SINTÉTICOS.
// Rodar: node scripts/teste-direct-publicar.js  (sai com código 1 se falhar)
process.env.DIRECT_PUBLICAR_AUTO = 'false';
process.env.DIRECT_BOT_URL = 'http://bot.teste';
process.env.DIRECT_BOT_KEY = 'chave-de-teste';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registrar, quandoDe, definicao, hashDe, validar, decidir, comMarcas } = require('../direct-publicar');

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

function monta(feed) {
  const ordens = new Map(), pedidos = [], commits = [], rotas = {}; let fora = 0, sha = 1; const shas = {};
  const L = { invalidar() {}, lerColecao: async () => Object.entries(feed).map(([id, data]) => ({ id, data })), lerDoc: async (_, id) => (feed[id] ? { data: feed[id], sha: (shas[id] ||= sha++) } : null),
    gravarDoc: async (_, id, data, s) => { if (s !== shas[id]) return { ok: false, status: 409 }; commits.push(id); feed[id] = clone(data); shas[id] = sha++; return { ok: true }; } };
  const fetch = async (url, o) => {
    if (fora) { if (fora === 401) return { ok: false, status: 401, json: async () => ({ erro: 'Senha errada.' }) }; throw new Error('caiu'); }
    const rota = url.replace('http://bot.teste/api/', ''), b = o.body && JSON.parse(o.body); pedidos.push(`${o.method} ${rota}${b ? ' ' + b.ref : ''}`);
    const sai = (c, status = 200) => ({ ok: status < 400, status, json: async () => clone(c) });
    assert.equal(o.headers['x-direct-conta'], 'davi');
    if (o.method === 'GET') return sai({ modo: 'ensaio', permissao: { ok: true }, publicacoes: [...ordens.values()] });
    if (o.method === 'DELETE') { const x = ordens.get(rota.split('/')[2]); x.situacao = 'cancelada'; return sai(x); }
    if (/recusa/.test(b.legenda)) return sai({ erro: 'Motivo do bot.' }, 400);
    ordens.set(b.ref, { ref: b.ref, hash: b.hash, situacao: 'aguardando', faltam: b.arquivos.map((a) => a.nome), erro: null, criada_em: 0 }); return sai(ordens.get(b.ref));
  };
  const app = { post: (c, f) => { rotas[c] = f; }, get: (c, f) => { rotas[c] = f; } };
  const { sincronizarPublicacoes } = registrar(app, { fetch, lojas: { cdv: L }, opAutorizado: () => true });
  return { feed, ordens, pedidos, commits, rotas, rodada: sincronizarPublicacoes, cai: (v) => { fora = v; } };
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
