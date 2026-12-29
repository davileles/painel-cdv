// Teste da revisao de convites do distribuidor (gg-convites.js).
// Sem rede e sem GitHub: node scripts/teste-gg-convites.js
const { montarFila, temPendentes, adotarConvite, erroTemporario, validar } = require('../gg-convites.js');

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
  m.vivo = async u => { m.consultas.push(u); return typeof vivos === 'function' ? vivos(u) : vivos instanceof Set ? vivos.has(u) : vivos; };
  m.buscar = async jid => { const id = jid.split('@')[0]; m.buscas.push(id); if (!novos[id]) throw new Error('sem admin'); return novos[id]; };
  m.codigo = u => (typeof u === 'string' && u ? u.split('?')[0] : null);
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
  confere('pagina inconclusiva e baileys fora: nao mexe em nada', r.inconclusivos === 2 && !links.x.grupos.some(z => z.conviteMorto !== undefined), r);

  // Pagina inconclusiva: vale o convite do baileys
  const um = extra => ({ x: link([g('a', extra)], 1000), y: link([g('a', { convite: 'outro-a' })], null, { ativo: false }) });
  const so = r1 => u => (u.startsWith('novo') ? r1 : null);
  for (const [nome, v] of [['abre', true], ['tambem inconclusiva', null]]) {
    links = um({ conviteMorto: true, conviteErro: 'x' });
    r = await validar(links, op(), mundo(so(v), novosDe(['a'])));
    confere('null, convite diferente, pagina dele ' + nome + ': adota em todos os links', r.renovados === 1 && ['x', 'y'].every(k => links[k].grupos[0].convite === 'novo-a' && links[k].grupos[0].conviteMorto === false && links[k].grupos[0].conviteErro === null), links);
  }
  links = um(); let oo = op();
  r = await validar(links, oo, mundo(so(false), novosDe(['a'])));
  confere('null, pagina do novo nega: nao adota, adia', links.x.grupos[0].convite === 'velho-a' && r.inconclusivos === 1 && oo.adiados.size === 1, r);
  for (const morto of [true, undefined]) {
    links = um({ conviteMorto: morto, conviteErro: morto ? 'x' : undefined }); oo = op();
    r = await validar(links, oo, mundo(null, { a: 'velho-a?mode=1' }));
    const z = links.x.grupos[0];
    confere('null, convite igual (morto=' + morto + '): so marca a checagem', r.checados === 1 && z.convite === 'velho-a' && z.conviteMorto === morto && z.conviteErro === (morto ? 'x' : undefined) && Date.parse(z.conviteChecadoEm) >= AGORA && !oo.adiados.size, z);
  }

  // Pagina diz morto
  links = um();
  r = await validar(links, op(), mundo(u => (u.startsWith('velho') ? false : null), novosDe(['a'])));
  confere('morto, novo com pagina inconclusiva: adota', r.renovados === 1 && links.x.grupos[0].convite === 'novo-a', r);
  links = um();
  r = await validar(links, op(), mundo(false, { a: 'velho-a' }));
  confere('morto e convite igual: marca morto', r.mortos === 1 && links.x.grupos[0].conviteMorto === true, r);
  links = um();
  r = await validar(links, op(), mundo(false, novosDe(['a'])));
  confere('morto e pagina do novo nega: marca morto', r.mortos === 1 && links.x.grupos[0].convite === 'velho-a', r);
  for (const morto of [true, undefined]) {
    links = um({ conviteMorto: morto }); m = mundo(false, {}); oo = op();
    m.buscar = async () => { throw Object.assign(new Error('fora'), { temporario: true }); };
    r = await validar(links, oo, m);
    confere('morto com baileys fora do ar (morto=' + morto + '): adia sem mudar', r.inconclusivos === 1 && links.x.grupos[0].conviteMorto === morto && oo.adiados.size === 1, r);
  }
  confere('erroTemporario: rede e servidor sim, permissao nao', erroTemporario(0, 'fetch failed') && erroTemporario(503, '') && erroTemporario(500, 'Connection Closed') && erroTemporario(500, 'rate-overlimit') &&
    !erroTemporario(503, 'nenhuma conta admin') && !erroTemporario(403, 'not-authorized') && !erroTemporario(404, 'grupo nao encontrado'));

  // Contraprova com a pagina do novo inconclusiva ou negada
  links = { x: link(cinco().map(i => g(i)), 1000) };
  r = await validar(links, op(), mundo(u => (u.startsWith('velho') ? false : null), novosDe(cinco())));
  confere('contraprova: novo com pagina inconclusiva vale', !r.abortado && r.renovados === 5, r);
  links = { x: link(cinco().map(i => g(i)), 1000) };
  r = await validar(links, op(), mundo(false, novosDe(cinco())));
  confere('contraprova: novo negado nao vale', r.abortado && !r.renovados && links.x.grupos.every(z => z.conviteMorto === undefined), r);
  links = { x: link(cinco().map(i => g(i)), 1000) };
  r = await validar(links, op(), mundo(u => (u === 'velho-e' ? null : false), { ...Object.fromEntries(cinco().map(i => [i, 'velho-' + i])), e: 'velho-e' }));
  confere('lote abortado: o inconclusivo ainda e resolvido pelo baileys', r.abortado && r.checados === 1 && r.inconclusivos === 4, r);

  // Descanso da pagina
  const descanso = { ativo: false, ate: 0 };
  links = { x: link(sete.map(i => g(i)), 1000) };
  m = mundo(null, novosDe(sete));
  r = await validar(links, op({ descanso }), m);
  confere('3 inconclusivas seguidas: para de abrir a pagina e resolve pelo baileys', m.consultas.length === 3 && r.renovados === 5 && descanso.ativo && descanso.ate > Date.now() + 14 * 60000, m.consultas);
  const m2 = mundo(true, novosDe(sete));
  r = await validar(links, op({ descanso }), m2);
  confere('ciclo seguinte no descanso: so baileys', m2.consultas.length === 0 && r.renovados === 2 && !m2.logs.some(t => /pagina/.test(t)), m2);
  descanso.ate = Date.now() - 1;
  links = { x: link(sete.map(i => g(i)), 1000) };
  const m3 = mundo(null, novosDe(sete));
  await validar(links, op({ descanso }), m3);
  confere('fim do descanso e pagina ainda fora: descansa de novo sem repetir o log', m3.consultas.length === 3 && descanso.ate > Date.now() && !m3.logs.some(t => /pagina/.test(t)), m3.logs);
  descanso.ate = Date.now() - 1;
  links = { x: link(sete.map(i => g(i)), 1000) };
  const m4 = mundo(true, {});
  await validar(links, op({ descanso }), m4);
  confere('pagina voltou: sai do descanso, um log na entrada e um na saida', !descanso.ativo && !descanso.ate && [m, m4].every(k => k.logs.filter(t => /pagina/.test(t)).length === 1), m4.logs);

  // Convite novo entregue pelo baileys-server
  links = um();
  confere('adotarConvite: todos os links do grupo, inclusive inativo', adotarConvite(links, 'a@g.us', 'novo-a', iso(AGORA)).join() === 'x,y' && ['x', 'y'].every(k => links[k].grupos[0].convite === 'novo-a' && links[k].grupos[0].conviteMorto === false));
  confere('adotarConvite: grupo fora dos links', adotarConvite(links, 'zz@g.us', 'novo', iso(AGORA)).length === 0);
  links = um(); m = mundo(null, { a: 'meio-a' });
  m.buscar = async () => { adotarConvite(links, 'a@g.us', 'novissimo-a', iso(AGORA)); return 'meio-a'; };
  await validar(links, op(), m);
  confere('convite trocado durante o ciclo: a leitura velha nao sobrescreve', links.x.grupos[0].convite === 'novissimo-a', links.x);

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
