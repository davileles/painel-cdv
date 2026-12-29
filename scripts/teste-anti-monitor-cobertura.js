// Teste do anti-monitor (cobertura de grupo, lista manual, reidratacao e suspeitos).
// Sem rede e sem GitHub: node scripts/teste-anti-monitor-cobertura.js
const CAMINHO = require.resolve('../anti-monitor.js');
// Carrega o modulo do zero (as constantes vem da env): serve tambem de "reinicio"
function carregar(env, gh) {
  for (const k of Object.keys(process.env)) if (k.startsWith('ANTI_MONITOR_')) delete process.env[k];
  Object.assign(process.env, env || {});
  delete require.cache[CAMINHO];
  const am = require(CAMINHO);
  if (gh) am._teste.usarGh(gh);
  return am;
}
const OBSERVACAO = { ANTI_MONITOR_COBERTURA: 'observacao' };
const BLOQUEIO = { ANTI_MONITOR_COBERTURA: 'bloqueio' };

let falhas = 0;
function confere(nome, ok, extra) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || extra === undefined ? '' : ' -> ' + JSON.stringify(extra)));
}
const UA = 'aparelho A', UB = 'aparelho B';
const IP = '203.0.113.10';
// Um clique como no proxy: decide antes, observa depois
function clicar(am, h, base, grupo, extra) {
  const p = { ip: IP, ipHash: h, ua: UA, metodo: 'GET', classe: 'humano', codigo: base + '-' + grupo, grupo, ...extra };
  const r = am.decidir(p);
  am.observar({ ...p, bloqueado: r.bloquear === true, motivoBloqueio: r.motivo });
  return r;
}
function varios(am, h, n, grupo, extra, de = 1) {
  const out = [];
  for (let i = de; i < de + n; i++) out.push(clicar(am, h, 'c' + i, grupo, extra));
  return out;
}
const doIp = async (am, h) => (await am.relatorio(null, 500)).ips.find(x => x.ip === h);
const copia = x => JSON.parse(JSON.stringify(x));
// Repo de dados falso, em memoria
function repo(inicial) {
  const arq = { ...inicial };
  return { arq, get: async f => ({ data: arq[f] ? copia(arq[f]) : null, sha: arq[f] ? 's' : null }), put: async (f, d) => { arq[f] = copia(d); } };
}
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const ARQ_DIA = 'tsp/vigia-monitor_' + hoje + '.json', ARQ_MAN = 'tsp/anti-monitor-bloqueados.json';

(async () => {
  // (a) modo padrao (bloqueio); depois o limiar, em observacao
  let am = carregar(), T = am._teste;
  confere('padrao: bloqueio, 15 e 8', T.MODO_COBERTURA === 'bloqueio' && T.LIMIAR_COBERTURA === 15 && T.LIMIAR_SUSPEITO === 8);
  confere('env: valor desconhecido vira bloqueio, off continua valendo', carregar({ ANTI_MONITOR_COBERTURA: 'xyz' })._teste.MODO_COBERTURA === 'bloqueio' &&
    carregar({ ANTI_MONITOR_COBERTURA: 'off' })._teste.MODO_COBERTURA === 'off');
  am = carregar(OBSERVACAO); T = am._teste;
  confere('env: observacao, 15 e 8', T.MODO_COBERTURA === 'observacao' && T.LIMIAR_COBERTURA === 15 && T.LIMIAR_SUSPEITO === 8);
  varios(am, 'cob', 7, '15');
  confere('7 ofertas do grupo: sem entrada no registro', !(await doIp(am, 'cob')));
  varios(am, 'cob', 7, '15', {}, 8);
  let x = await doIp(am, 'cob');
  confere('14 ofertas: suspeito sem motivo', x && !x.motivos.cobertura && x.cob['15'] === 14 && x.links === 14 && x.cliques === 14 && x.grupos[0].cliques === 14 && x.seriaBarrado === 0, x);
  clicar(am, 'cob', 'c14', '15');
  x = await doIp(am, 'cob');
  confere('repetir oferta nao soma', x.cob['15'] === 14 && !x.motivos.cobertura && x.cliques === 15, x);
  clicar(am, 'cob', 'c15', '15');
  x = await doIp(am, 'cob');
  confere('15a oferta gera cobertura e seriaBarrado', x.motivos.cobertura === 1 && x.seriaBarrado === 1 && x.uaH === T.hashUa(UA) && x.ua === UA, x);
  confere('codigos nao vao no relatorio', x.cods === undefined);

  // (b) observacao nao barra; bloqueio barra so o aparelho
  confere('observacao: decidir nao barra', !clicar(am, 'cob', 'c16', '15').bloquear && T.cobertos().size === 0);
  clicar(am, 'cob', 'c1', '15', { ua: UB });
  confere('aparelho guardado continua o do suspeito', (await doIp(am, 'cob')).ua === UA);
  am = carregar(BLOQUEIO); T = am._teste;
  confere('bloqueio: 15 passam', varios(am, 'cob', 15, '15').every(r => !r.bloquear));
  let r = clicar(am, 'cob', 'c16', '15');
  confere('bloqueio: clique seguinte barrado', r.bloquear && r.motivo === 'cobertura', r);
  confere('bloqueio: outro aparelho no mesmo IP passa', !clicar(am, 'cob', 'c16', '15', { ua: UB }).bloquear);
  confere('bloqueio: sem ua a regra nao vale', !am.decidir({ ip: IP, ipHash: 'cob', metodo: 'GET', classe: 'humano', codigo: 'c1-15' }).bloquear);
  const conv = { ip: IP, ipHash: 'cob', metodo: 'GET', classe: 'humano', slug: 'geral' };
  r = am.decidirConvite({ ...conv, ua: UA });
  confere('convite: coberto recebe previa com saida', r.bloquear && r.motivo === 'cobertura' && r.duro === false, r);
  confere('convite: outro aparelho passa', !am.decidirConvite({ ...conv, ua: UB }).bloquear);
  T.liberados().set('amigo', { hash: 'amigo' });
  confere('liberado nao conta', varios(am, 'amigo', 30, '15').every(q => !q.bloquear) && !(await doIp(am, 'amigo')));
  T.redes['icloud-relay'] = { v4: [T.faixa('198.51.100.0/24')], v6: [], em: 'x' };
  varios(am, 'relay', 25, '15', { ip: '198.51.100.7' });
  x = await doIp(am, 'relay');
  confere('iCloud Relay: guarda os codigos, sem cobertura', x && !x.cob && !x.motivos.cobertura, x);
  am = carregar({ ANTI_MONITOR_COBERTURA: 'off' });
  varios(am, 'cob', 16, '15');
  confere('off: nada registrado', !(await doIp(am, 'cob')));

  // (c) espalhado em varios grupos
  am = carregar(BLOQUEIO);
  const esp = [];
  for (let g = 1; g <= 6; g++) esp.push(...varios(am, 'esp', 4, '0' + g));
  x = await doIp(am, 'esp');
  confere('6 grupos x 4: sem cobertura nem bloqueio', esp.every(q => !q.bloquear) && !x.cob && !x.motivos.cobertura, x);
  confere('24 links no dia: entrada com todos os cliques', x.links === 24 && x.cliques === 24, x);
  confere('24 links espalhados: fora dos suspeitos', !(await am.relatorio()).suspeitos.length);

  // (d) lista manual
  am = carregar(null, repo({ [ARQ_MAN]: { bloqueados: [{ ip: '203.0.113.50', obs: 't' }, { ip: '198.51.100.0/24' }, { ip: '2001:db8:1::/48' },
    { ip: 'lixo' }, { ip: '203.0.113.9/' }, { ip: '0.0.0.0/0' }, {}, null] } })); T = am._teste;
  await T.carregarBloqueados();
  confere('manual: entradas invalidas ignoradas', am.estado().bloqueadosManuais === 3, am.estado().bloqueadosManuais);
  const man = (ip, extra) => am.decidir({ ip, ipHash: 'm' + ip, metodo: 'GET', classe: 'humano', codigo: 'a-1', ua: UA, ...extra });
  confere('manual: IP exato, IPv4 mapeado, CIDR e IPv6 barram', ['203.0.113.50', '::ffff:203.0.113.50', '198.51.100.77', '2001:db8:1::5'].every(i => man(i).motivo === 'lista_manual'));
  confere('manual: vizinho passa', !man('203.0.113.51').bloquear && !man('2001:db8:2::5').bloquear);
  confere('manual: previa e Meta passam', !man('203.0.113.50', { classe: 'preview' }).bloquear && !man('203.0.113.50', { classe: 'meta' }).bloquear);
  r = am.decidirConvite({ ip: '203.0.113.50', ipHash: 'mc', metodo: 'GET', classe: 'humano', slug: 'geral', ua: UA });
  confere('manual: convite bloqueia duro', r.bloquear && r.duro === true && r.motivo === 'lista_manual', r);
  T.liberados().set('m203.0.113.50', {});
  confere('manual: liberado vence', !man('203.0.113.50').bloquear);
  T.usarGh({ get: async () => { throw new Error('falha de leitura simulada'); } }); await T.carregarBloqueados();
  T.usarGh(repo()); await T.carregarBloqueados();
  confere('manual: erro ou leitura vazia mantem a lista', am.estado().bloqueadosManuais === 3);
  T.usarGh(repo({ [ARQ_MAN]: { bloqueados: [] } })); await T.carregarBloqueados();
  confere('manual: bloqueados [] esvazia', am.estado().bloqueadosManuais === 0);

  // (d2) navegador bloqueado no convite (aparelhos)
  const ROBO = 'Mozilla/5.0 (Teste) Navegador/100.0.0.0 Robo/1.0', PARECIDO = ROBO.replace('100.', '101.'), GERAL = 'Mozilla/5.0 (Teste) Outro/5.0';
  const ghAp = repo({ [ARQ_MAN]: { bloqueados: [], aparelhos: [{ ua: ROBO, slug: 'Cafe' }, { ua: GERAL, slug: '*' },
    { ua: PARECIDO }, { ua: PARECIDO, slug: ' ' }, { ua: 'curto', slug: 'cafe' }, { slug: 'cafe' }, {}, null] } });
  am = carregar(null, ghAp); T = am._teste;
  await T.carregarBloqueados();
  confere('aparelho: itens invalidos ignorados', am.estado().aparelhosBloqueados === 2, am.estado().aparelhosBloqueados);
  const pedir = (h, extra) => {                    // decide e registra, como no proxy
    const p = { ip: IP, ipHash: h, ua: ROBO, metodo: 'GET', classe: 'humano', slug: 'cafe', ...extra };
    const d = am.decidirConvite(p);
    am.observarConvite({ ...p, bloqueado: d.bloquear, motivoBloqueio: d.motivo, duro: d.duro });
    return d;
  };
  const rob = []; for (let i = 0; i < 20; i++) rob.push(pedir('ap' + (i % 2), { ip: '198.51.100.' + (i % 2) }));
  confere('aparelho: barra em qualquer IP, sem saida', rob.every(d => d.bloquear && d.duro === true && d.motivo === 'aparelho'), rob[0]);
  confere('aparelho: outro slug, versao diferente, ua curto e sem ua passam', !pedir('p1', { slug: 'geral' }).bloquear && !pedir('p2', { ua: PARECIDO }).bloquear &&
    !pedir('p3', { ua: 'curto' }).bloquear && !pedir('p4', { ua: undefined }).bloquear);
  confere("aparelho: '*' vale em todos os links", ['cafe', 'geral', 'outro'].every((slug, i) => pedir('t' + i, { ua: GERAL, slug }).motivo === 'aparelho'));
  confere('aparelho: link de oferta nao muda', !am.decidir({ ip: IP, ipHash: 'of', metodo: 'GET', classe: 'humano', codigo: 'a-1', ua: ROBO }).bloquear);
  T.liberados().set('ap-ok', {});
  confere('aparelho: liberado passa', !pedir('ap-ok').bloquear);
  confere('aparelho: mesmo IP com outro navegador passa', !pedir('ap0', { ua: UB }).bloquear);
  await am.flush();
  const iAp = ghAp.arq[ARQ_DIA].ips.ap0;
  confere('aparelho: registro sem convite_duro', iAp.motivos['bloqueado:aparelho'] === 10 && !iAp.motivos.convite_duro && !iAp.uaCob, iAp);
  am = carregar(null, ghAp); T = am._teste;
  await T.carregarBloqueados(); await T.carregarReincidentes();
  confere('aparelho: apos reinicio o IP nao fica marcado', !T.ehReincidente('ap0') && !T.ehReincidenteConvite('ap0') && !pedir('ap0', { ua: UB }).bloquear &&
    !clicar(am, 'ap0', 'c1', '15').bloquear && pedir('ap0').motivo === 'aparelho');
  varios(am, 'apsus', 9, '15'); pedir('apsus');
  const sAp = (await am.relatorio()).suspeitos.find(z => z.ip === 'apsus');
  confere('aparelho: conta como bloqueio de convite nos suspeitos', !!sAp && sAp.convitesBarrados === 1, sAp);
  T.usarGh(repo()); await T.carregarBloqueados();
  confere('aparelho: leitura vazia mantem a lista', am.estado().aparelhosBloqueados === 2);
  T.usarGh(repo({ [ARQ_MAN]: { bloqueados: [] } })); await T.carregarBloqueados();
  confere('aparelho: campo ausente esvazia', am.estado().aparelhosBloqueados === 0 && !pedir('ap0').bloquear);

  // (e) reinicio: a conta continua de onde parou
  const gh = repo();
  am = carregar(null, gh);
  for (let g = 1; g <= 5; g++) varios(am, 'vol', 8, '0' + g);      // 40 links
  varios(am, 'quase', 14, '15');
  await am.flush();
  confere('arquivo do dia tem os codigos', gh.arq[ARQ_DIA].ips.vol.cods.length === 40 && gh.arq[ARQ_DIA].ips.quase.cob['15'] === 14);
  am = carregar(OBSERVACAO, gh);   // 20 ofertas do mesmo grupo: aqui so a regra de volume
  await am._teste.carregarReincidentes();
  const puro = varios(am, 'vol', 20, '09');
  confere('reinicio: 59 passam e o 60o e volume', puro.slice(0, 19).every(q => !q.bloquear) && puro[19].motivo === 'volume', puro[19]);
  am = carregar(BLOQUEIO, gh); T = am._teste;
  await T.carregarReincidentes(); await T.carregarReincidentes();   // de hora em hora: repetir nao infla
  confere('reinicio: cobertura continua em 14', T.cobertura.get(hoje + '|quase|' + T.hashUa(UA) + '|15').size === 14 && T.cobertos().size === 0);
  confere('reinicio: 15a oferta passa e a 16a e barrada', !clicar(am, 'quase', 'c15', '15').bloquear && clicar(am, 'quase', 'c16', '15').motivo === 'cobertura');
  await am.flush();
  am = carregar(BLOQUEIO, gh); T = am._teste;
  await T.carregarReincidentes();
  confere('reinicio: coberto volta barrado', clicar(am, 'quase', 'c17', '15').motivo === 'cobertura');
  T.liberados().set('quase', {});
  await T.carregarReincidentes();
  confere('reinicio: liberado sai dos cobertos', T.cobertos().size === 0);

  // Dois aparelhos na mesma rede: a volta nao soma um no outro
  const gh2 = repo();
  am = carregar(null, gh2);
  varios(am, 'casa', 9, '15'); varios(am, 'casa', 7, '15', { ua: UB }, 20);
  await am.flush();
  am = carregar(null, gh2); T = am._teste;
  await T.carregarReincidentes();
  confere('reinicio: aparelho volta com a propria conta (9, nao 16)', T.cobertura.get(hoje + '|casa|' + T.hashUa(UA) + '|15').size === 9 && T.humanosHoje.get(hoje + '|casa').cods.size === 16);

  // Dia inteiro so com bloqueios por cobertura: volta barrado no dia seguinte
  const ontem = new Date(new Date(hoje + 'T12:00:00Z').getTime() - 86400000).toISOString().slice(0, 10);
  const soBarrado = n => ({ cliques: n, seriaBarrado: 0, bloqueados: n, motivos: { 'bloqueado:cobertura': n }, grupos: { 15: n }, links: n, uaCob: { [T.hashUa(UA)]: n } });
  const ghOntem = () => repo({ ['tsp/vigia-monitor_' + ontem + '.json']: { dia: ontem, cliques: 18, motivos: {}, grupos: {},
    ips: { insiste: soBarrado(5), parou: soBarrado(4), solto: soBarrado(9),
      antigo: { ...soBarrado(3), motivos: { cobertura: 1, 'bloqueado:cobertura': 3 }, uaCob: undefined, uaH: T.hashUa(UA) },
      virada: { ...soBarrado(1), motivos: { cobertura: 1, 'bloqueado:cobertura': 1 }, uaH: T.hashUa(UA) } } } });
  am = carregar(null, ghOntem()); T = am._teste;
  T.liberados().set('solto', {});
  await T.carregarReincidentes();
  r = clicar(am, 'insiste', 'c1', '15');
  confere('ontem so barrado: 1o clique de hoje barrado', r.bloquear && r.motivo === 'cobertura', r);
  confere('ontem so barrado: outro aparelho no mesmo IP passa', !clicar(am, 'insiste', 'c1', '15', { ua: UB }).bloquear);
  confere('ontem abaixo do limiar (4): passa', !clicar(am, 'parou', 'c1', '15').bloquear);
  confere('ontem so barrado, mas liberado: passa', !clicar(am, 'solto', 'c1', '15').bloquear);
  confere('arquivo antigo sem uaCob: cobertura + uaH continuam valendo', clicar(am, 'antigo', 'c1', '15').motivo === 'cobertura' && !clicar(am, 'antigo', 'c1', '15', { ua: UB }).bloquear);
  confere('arquivo antigo que ganhou 1 bloqueio depois do deploy: segue barrado', clicar(am, 'virada', 'c1', '15').motivo === 'cobertura');
  am = carregar(OBSERVACAO, ghOntem());
  await am._teste.carregarReincidentes();
  confere('ontem so barrado, em observacao: passa', !clicar(am, 'insiste', 'c1', '15').bloquear);

  // Clique barrado por cobertura conta no aparelho, em uaCob (oferta e convite)
  const ghUa = repo();
  am = carregar(null, ghUa); T = am._teste;
  for (const h of ['of', 'cv']) T.cobertos().add(h + '|' + T.hashUa(UA));
  varios(am, 'of', 5, '15');
  const pc = { ip: IP, ipHash: 'cv', ua: UA, metodo: 'GET', classe: 'humano', slug: 'geral' };
  r = am.decidirConvite(pc);
  am.observarConvite({ ...pc, bloqueado: r.bloquear, motivoBloqueio: r.motivo, duro: r.duro });
  am.observarConvite({ ...pc, ipHash: 'cvraj', bloqueado: true, motivoBloqueio: 'convite_rajada', duro: false });
  await am.flush();
  const gi = ghUa.arq[ARQ_DIA].ips;
  confere('barrado em oferta: conta em uaCob, sem uaH, cob nem cods', gi.of.uaCob[T.hashUa(UA)] === 5 && !gi.of.uaH && gi.of.motivos['bloqueado:cobertura'] === 5 && !gi.of.cob && !gi.of.cods, gi.of);
  confere('barrado em convite: conta em uaCob, sem uaH, cob nem cods', gi.cv.uaCob[T.hashUa(UA)] === 1 && !gi.cv.uaH && gi.cv.motivos['bloqueado:cobertura'] === 1 && !gi.cv.cob && !gi.cv.cods, gi.cv);
  confere('outro motivo de convite: nao grava aparelho', gi.cvraj && !gi.cvraj.uaH && !gi.cvraj.uaCob, gi.cvraj);
  am = carregar(null, ghUa);
  await am._teste.carregarReincidentes();
  confere('reinicio no mesmo dia: 5 barrados voltam, 1 nao', clicar(am, 'of', 'c9', '15').motivo === 'cobertura' && !clicar(am, 'cv', 'c9', '15').bloquear);

  // Dois aparelhos no mesmo IP: o bloqueio de A nao passa para B
  for (const caso of ['A ja comeca o dia coberto', 'A atinge o limiar hoje']) {
    const ghAB = repo();
    am = carregar(null, ghAB); T = am._teste;
    const A = T.hashUa(UA), B = T.hashUa(UB);
    if (caso === 'A ja comeca o dia coberto') { T.cobertos().add('ab|' + A); varios(am, 'ab', 6, '15'); }
    else varios(am, 'ab', 15, '15');
    await am.flush();
    confere(caso + ': uaCob no limiar', ghAB.arq[ARQ_DIA].ips.ab.uaCob[A] >= 5, ghAB.arq[ARQ_DIA].ips.ab);
    confere(caso + ': uaCob fora do relatorio', (await doIp(am, 'ab')).uaCob === undefined);
    varios(am, 'ab', 8, '15', { ua: UB });
    await am.flush();
    ghAB.arq[ARQ_DIA].ips.ab.uaH = B;              // pior caso: uaH acabou no outro aparelho
    await T.carregarReincidentes();
    confere(caso + ': apos recarga B passa e A segue barrado', !clicar(am, 'ab', 'c9', '15', { ua: UB }).bloquear && clicar(am, 'ab', 'c9', '15').motivo === 'cobertura', [...T.cobertos()]);
    am = carregar(null, ghAB); T = am._teste;
    await T.carregarReincidentes();
    confere(caso + ': apos reinicio, so A coberto', T.cobertos().size === 1 && T.cobertos().has('ab|' + A), [...T.cobertos()]);
  }
  am = carregar(OBSERVACAO, repo());
  varios(am, 'obs', 16, '15'); await am.flush();
  confere('observacao: nao grava uaCob', !(await doIp(am, 'obs')).uaCob && !am._teste.cobertos().size);

  // (f) somarDia
  const e = (ofertas, ip) => ({ dia: 'x', motivos: {}, grupos: { 15: { cliques: 1, seriaBarrado: 0, ofertas } },
    ips: { h: { cliques: 1, seriaBarrado: 0, motivos: {}, grupos: {}, links: 1, ...ip } } });
  let s = T.somarDia(e(5, { cob: { 15: 9, 16: 8 }, uaH: 'a', cods: ['a-15', 'b-15'] }), e(3, { cob: { 15: 8, 17: 10 }, uaH: 'b', cods: ['b-15', 'c-15'] }));
  confere('somarDia: maximo por grupo e uniao dos codigos', s.ips.h.cob[15] === 9 && s.ips.h.cob[16] === 8 && s.ips.h.cob[17] === 10 && s.ips.h.uaH === 'b' && s.ips.h.cods.join() === 'a-15,b-15,c-15' && s.grupos[15].ofertas === 5, s.ips.h);
  s = T.somarDia(e(), e(2, { cob: { 15: 8 }, cods: Array.from({ length: 200 }, (_, i) => i + '-15') }));
  confere('somarDia: arquivo antigo e teto de codigos', s.ips.h.cob[15] === 8 && s.ips.h.cods.length === T.TETO_CODS && s.grupos[15].ofertas === 2);
  s = T.somarDia(e(1, { uaCob: { a: 2, b: 1 } }), e(1, { uaCob: { a: 3 } }));
  confere('somarDia: uaCob soma por aparelho', s.ips.h.uaCob.a === 5 && s.ips.h.uaCob.b === 1, s.ips.h);
  s = T.somarDia(e(), e());
  confere('somarDia: sem os campos dos dois lados', !('cob' in s.ips.h) && !('cods' in s.ips.h) && s.ips.h.cliques === 2);
  const cheio = T.diaVazio('x');
  for (let i = 0; i < 1000; i++) cheio.ips['n' + i] = { cliques: 50, seriaBarrado: 0, motivos: {}, grupos: {}, links: 1 };
  s = T.somarDia(cheio, e(1, { cob: { 15: 8 } }));
  confere('somarDia: suspeito fica no corte de IPs', !!s.ips.h && Object.keys(s.ips).length === 1000);

  // (g) suspeitos no relatorio
  am = carregar(BLOQUEIO);
  varios(am, 'sus', 10, '15'); varios(am, 'barrado', 17, '15');
  for (let i = 21; i <= 23; i++) clicar(am, 'gente' + i, 'c' + i, '15');
  const rel = await am.relatorio();
  const q = rel.suspeitos[0] || {};
  confere('suspeitos: lista quem cobre, sem o bloqueado', rel.suspeitos.length === 1 && q.ip === 'sus' && q.codigo === am.codigoDe('sus') && q.grupo === '15' && q.links === 10 && q.cliques === 10 && q.atingiuLimiar === false, rel.suspeitos);
  confere('suspeitos: ofertas do grupo e pct', q.ofertasDoGrupo === 20 && q.pct === 50, q);
  const cvb = (motivoBloqueio, duro) => am.observarConvite({ ip: IP, ipHash: 'sus', ua: UA, slug: 'geral', bloqueado: true, motivoBloqueio, duro });
  cvb('convite_rajada', false); cvb('convite_rajada', false); cvb('convite_repetido', true);
  const qc = (await am.relatorio()).suspeitos;
  confere('suspeitos: convite barrado nao tira da lista', q.convitesBarrados === 0 && qc.length === 1 && qc[0].ip === 'sus' && qc[0].links === 10 && qc[0].convitesBarrados === 3, qc);
  const rc = rel.resumo.cobertura;
  confere('resumo.cobertura', rc.modo === 'bloqueio' && rc.suspeitos === 1 && rc.atingiramLimiar === 0, rc);
  const est = am.estado();
  confere('estado: cobertura', est.cobertura.modo === 'bloqueio' && est.cobertura.limiar === 15 && est.cobertura.limiarSuspeito === 8 && est.cobertura.cobertos === 1 && est.bloqueadosManuais === 0, est.cobertura);
  varios(am, 'sus', 6, '15', {}, 11);
  confere('suspeitos: some depois de barrado em oferta', (await doIp(am, 'sus')).motivos['bloqueado:cobertura'] === 1 && !(await am.relatorio()).suspeitos.length);
  console.log('       custo medio de decidir (us):', est.custoDecisaoUs.media);

  console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
  process.exitCode = falhas ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
