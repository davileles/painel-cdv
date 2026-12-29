// Teste da revisao de convites do distribuidor (gg-convites.js).
// Sem rede e sem GitHub: node scripts/teste-gg-convites.js
const { montarFila, temPendentes, validar } = require('../gg-convites.js');

let falhas = 0;
function confere(nome, ok, extra) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || extra === undefined ? '' : ' -> ' + JSON.stringify(extra)));
}
const H = 3600000, AGORA = Date.now(), BOOT = AGORA - 60000;
const iso = t => new Date(t).toISOString();
const g = (id, extra) => ({ jid: id + '@g.us', nome: 'Grupo ' + id, convite: 'velho-' + id, conviteChecadoEm: iso(AGORA - 2 * H), ...extra });
const link = (grupos, clique, extra) => ({ ultimoClique: clique == null ? null : iso(AGORA - clique), grupos, ...extra });
const op = extra => ({ agora: AGORA, boot: BOOT, ttl: H, teto: 5, adiados: new Map(), ...extra });
const ids = fila => fila.map(i => i.jid.split('@')[0]).join();
// WhatsApp e baileys falsos: vivos = convites que abrem; novos = { id: convite atual }
function mundo(vivos, novos) {
  const m = { buscas: [], consultas: [], logs: [], pausas: 0 };
  m.vivo = async u => { m.consultas.push(u); return vivos instanceof Set ? vivos.has(u) : vivos; };
  m.buscar = async jid => { const id = jid.split('@')[0]; m.buscas.push(id); if (!novos[id]) throw new Error('sem admin'); return novos[id]; };
  m.pausa = async () => { m.pausas++; };
  m.avisar = m.erro = t => m.logs.push(t);
  return m;
}
const cinco = () => ['a', 'b', 'c', 'd', 'e'];
const novosDe = l => Object.fromEntries(l.map(i => [i, 'novo-' + i]));

(async () => {
  // Lote inteiro morto, contraprova boa
  let links = { x: link(cinco().map(i => g(i)), 1000) };
  let m = mundo(new Set(cinco().map(i => 'novo-' + i)), novosDe(cinco()));
  let r = await validar(links, op(), m);
  confere('lote morto com contraprova: renova todos', r.renovados === 5 && !r.abortado && links.x.grupos.every(z => z.convite.startsWith('novo-') && z.conviteMorto === false), r);
  confere('contraprova reaproveitada: 1 busca por grupo', m.buscas.join() === 'a,b,c,d,e', m.buscas);
  confere('log sem o link de convite', m.logs.length === 5 && !m.logs.some(t => /novo-|velho-/.test(t)), m.logs);

  // Primeira contraprova falha, a segunda vale
  links = { x: link(cinco().map(i => g(i)), 1000) };
  m = mundo(new Set(['novo-b', 'novo-c', 'novo-d', 'novo-e']), novosDe(['b', 'c', 'd', 'e']));
  r = await validar(links, op(), m);
  confere('segunda contraprova: segue e marca o que falhou', r.renovados === 4 && r.mortos === 1 && links.x.grupos[0].conviteErro === 'sem admin' && m.buscas.filter(i => i === 'a').length === 1, r);
  links = { x: link([g('a', { conviteMorto: true }), g('b', { conviteMorto: true }), g('c')], 1000) };
  m = mundo(new Set(['novo-c']), novosDe(['c']));
  r = await validar(links, op(), m);
  confere('contraprova comeca por quem ainda nao estava morto', m.buscas[0] === 'c' && r.renovados === 1, m.buscas);

  // Sem contraprova: aborta, nao grava nada e a fila anda
  const sete = ['a', 'b', 'c', 'd', 'e', 'f', 'h'];
  links = { x: link(sete.map(i => g(i)), 1000) };
  const antes = JSON.stringify(links);
  const o = op();
  m = mundo(new Set(), novosDe(sete));
  r = await validar(links, o, m);
  confere('sem contraprova: aborta sem gravar, com 2 buscas', r.abortado && m.buscas.length === 2 && JSON.stringify(links) === antes, r);
  confere('sem contraprova: lote vai para o fim da fila', ids(montarFila(links, o)).startsWith('f,h') && montarFila(links, o).length === 7, ids(montarFila(links, o)));
  confere('ainda ha pendentes (f, h)', temPendentes(links, o));
  await validar(links, o, mundo(null, {}));
  confere('todos tentados: ciclo extra para', !temPendentes(links, o));
  links = { x: link(cinco().map(i => g(i)), 1000) };
  r = await validar(links, op(), mundo(new Set(), Object.fromEntries(cinco().map(i => [i, 'velho-' + i]))));
  confere('convite igual ao guardado nao serve de prova', r.abortado === true, r);
  links = { x: link([g('a'), g('b')], 1000) };
  r = await validar(links, op(), mundo(null, {}));
  confere('inconclusivo: nao mexe em nada', r.inconclusivos === 2 && !links.x.grupos.some(z => z.conviteMorto !== undefined), r);

  // Mesmo grupo em varios links
  const varios = () => ({ x: link([g('a')], 1000), y: link([g('a', { conviteMorto: true })], null, { ativo: false }), z: link([g('a', { convite: 'outro-a', ativo: false })], null) });
  links = varios();
  confere('fila: um por jid + convite', montarFila({ x: links.x, w: link([g('a')], null), z: link([g('a', { convite: 'outro-a' })], null) }, op()).length === 2);
  await validar(links, op(), mundo(new Set(['velho-a']), {}));
  confere('vivo: vale onde o convite e o mesmo, inclusive link inativo', links.y.grupos[0].conviteMorto === false && links.y.grupos[0].conviteChecadoEm === links.x.grupos[0].conviteChecadoEm && links.z.grupos[0].conviteMorto === undefined, links);
  links = varios();
  await validar(links, op(), mundo(new Set(), {}));
  confere('morto sem renovar: outro convite fica como estava', links.x.grupos[0].conviteMorto && links.y.grupos[0].conviteMorto && links.z.grupos[0].conviteMorto === undefined, links);
  links = varios();
  await validar(links, op(), mundo(new Set(['novo-a']), novosDe(['a'])));
  confere('renovado: vale em todos os links', ['x', 'y', 'z'].every(k => links[k].grupos[0].convite === 'novo-a' && links[k].grupos[0].conviteMorto === false), links);

  // Prioridade e reinicio
  links = {
    frio: link([g('f1', { conviteChecadoEm: null }), g('f2', { conviteChecadoEm: iso(AGORA - 0.5 * H) })], 48 * H),
    quente: link([g('q1', { conviteChecadoEm: iso(AGORA - 0.2 * H) }), g('q2', { conviteChecadoEm: iso(AGORA - 0.5 * H) }), g('q3', { conviteChecadoEm: iso(AGORA) })], H),
  };
  confere('prioridade: quentes primeiro, mais antigo antes; dentro do TTL so se for de antes do boot', ids(montarFila(links, op())) === 'q2,q1,f1', ids(montarFila(links, op())));
  confere('pendentes: so link com clique recente', temPendentes(links, op()) && !temPendentes({ frio: links.frio }, op()));
  links.quente.ultimoClique = null; links.quente.ultimoDesvio = iso(AGORA - H);
  confere('clique desviado tambem conta como recente', temPendentes(links, op()));
  await validar(links, op(), mundo(new Set(['velho-q1', 'velho-q2', 'velho-f1']), {}));
  confere('depois de checar: sem pendentes', !temPendentes(links, op()) && !montarFila(links, op()).length);
  confere('forcar: ignora o TTL; slugFiltro: so aquele link', montarFila(links, op({ forcar: true })).length === 5 && montarFila(links, op({ forcar: true, slugFiltro: 'frio' })).length === 2);
  links = { x: link(sete.map(i => g(i)), 1000) };
  m = mundo(new Set(sete.map(i => 'velho-' + i)), {});
  await validar(links, op(), m);
  confere('teto por ciclo e pausa entre consultas', m.consultas.length === 5 && m.pausas === 4, m);

  console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
  process.exitCode = falhas ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
