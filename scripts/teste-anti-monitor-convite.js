// Teste do anti-monitor (volume nos links de oferta e convites de grupo).
// Sem rede e sem GitHub: node scripts/teste-anti-monitor-convite.js
for (const k of ['ANTI_MONITOR_MODO', 'ANTI_MONITOR_LIMIAR', 'ANTI_MONITOR_LIMIAR_LINKS', 'ANTI_MONITOR_LIMIAR_CONVITE',
  'ANTI_MONITOR_CONVITE_RAJADA_N', 'ANTI_MONITOR_CONVITE_RAJADA_MIN']) delete process.env[k];
const am = require('../anti-monitor.js');
const T = am._teste;
const LIM = T.LIMIAR_CONVITE;
const T0 = Date.now();
const espacado = i => T0 + i * (T.RAJADA_CONVITE_MS + 60000);   // 1 min alem do intervalo da rajada

let falhas = 0;
function confere(nome, ok, extra) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || extra === undefined ? '' : ' -> ' + JSON.stringify(extra)));
}
const convite = (h, extra) => am.decidirConvite({ ip: '200.1.2.3', ipHash: h, metodo: 'GET', classe: 'humano', slug: 'geral', ...extra });
const oferta = (h, codigo, extra) => am.decidir({ ip: '200.1.2.3', ipHash: h, metodo: 'GET', classe: 'humano', codigo, ...extra });

(async () => {
  // HEAD
  let r = convite('head', { metodo: 'HEAD' });
  confere('convite: HEAD bloqueia duro', r.bloquear && r.duro && r.motivo === 'head', r);

  // IP humano comum, com pedidos espacados (so o limiar do dia conta)
  const seq = []; for (let i = 1; i <= 3 * LIM + 10; i++) seq.push(convite('gente', { agora: espacado(i) }));
  confere('convite: 1 a ' + (LIM - 1) + ' passam', seq.slice(0, LIM - 1).every(x => !x.bloquear));
  confere('convite: ' + LIM + ' a ' + (3 * LIM - 1) + ' bloqueio com saida', seq.slice(LIM - 1, 3 * LIM - 1).every(x => x.bloquear && x.duro === false && x.motivo === 'convite_repetido'));
  confere('convite: ' + 3 * LIM + ' em diante duro', seq.slice(3 * LIM - 1).every(x => x.bloquear && x.duro === true && x.motivo === 'convite_repetido'));
  confere('convite: IP novo continua passando', !convite('outro').bloquear);

  // Rajada: N pedidos do mesmo IP dentro do intervalo
  const raj = []; for (let i = 0; i < T.RAJADA_CONVITE_N; i++) raj.push(convite('rajada', { agora: T0 + i * 60000 }));
  r = raj[raj.length - 1];
  confere('rajada: ' + T.RAJADA_CONVITE_N + 'o pedido seguido bloqueia com saida', raj.slice(0, -1).every(x => !x.bloquear) && r.bloquear && r.duro === false && r.motivo === 'convite_rajada', raj);
  const cal = []; for (let i = 0; i < T.RAJADA_CONVITE_N; i++) cal.push(convite('calmo', { agora: espacado(i) }));
  confere('rajada: os mesmos pedidos espacados passam', cal.every(x => !x.bloquear), cal);
  confere('rajada: guarda no maximo N horarios por IP', T.convitesRecentes.get('gente').length === T.RAJADA_CONVITE_N);
  T.liberados().set('amigo', { hash: 'amigo' });
  const ami = []; for (let i = 0; i < 3 * LIM; i++) ami.push(convite('amigo', { agora: T0 + i }));
  confere('rajada: IP liberado nao cai', ami.every(x => !x.bloquear) && !T.convitesRecentes.has('amigo'));

  // Previa e Meta
  let algum = false;
  for (const classe of ['preview', 'meta']) for (let i = 0; i < 200; i++) if (convite('bot-' + classe, { classe }).bloquear) algum = true;
  confere('convite: preview e meta nunca bloqueiam', !algum);

  // Servidor: convite e oferta somam na mesma conta
  T.redes.aws = { v4: [T.faixa('3.0.0.0/8')], v6: [], em: 'x' };
  const srv = [];
  for (let i = 0; i < 5; i++) srv.push(i % 2 ? oferta('srv', 'AAAAA-01', { ip: '3.1.1.1' }) : convite('srv', { ip: '3.1.1.1', agora: espacado(i) }));
  confere('servidor: 5o clique (oferta + convite) bloqueia duro', srv.slice(0, 4).every(x => !x.bloquear) && srv[4].duro === true && srv[4].motivo === 'servidor_repetido', srv);
  delete T.redes.aws;

  // Volume nos links de oferta
  const vol = []; for (let i = 1; i <= 60; i++) vol.push(oferta('vol', 'c' + i + '-15'));
  confere('oferta: 59 links distintos passam', vol.slice(0, 59).every(x => !x.bloquear));
  confere('oferta: 60o distinto bloqueia por volume', vol[59].bloquear && vol[59].motivo === 'volume', vol[59]);
  r = oferta('vol', 'c1-15');
  confere('oferta: depois do volume vira reincidente', r.bloquear && r.motivo === 'servidor_repetido', r);
  r = convite('vol');
  confere('convite: reincidente de volume bloqueia duro', r.bloquear && r.duro && r.motivo === 'servidor_repetido', r);
  algum = false; for (let i = 0; i < 59; i++) if (oferta('mesmo', 'zzzzz-15').bloquear) algum = true;
  confere('oferta: 59 pedidos do mesmo codigo nao bloqueiam', !algum);

  // Registro e relatorio
  const base = { ip: '200.1.2.3', slug: 'geral' };
  am.observarConvite({ ...base, ipHash: 'normal', ua: 'x', bloqueado: false });
  am.observarConvite({ ...base, ipHash: 'suave', ua: 'x', bloqueado: true, motivoBloqueio: 'convite_repetido', duro: false });
  am.observarConvite({ ...base, ipHash: 'duro', ua: 'u'.repeat(300), bloqueado: true, motivoBloqueio: 'convite_repetido', duro: true });
  am.observarConvite({ ...base, ipHash: 'rajada', ua: 'x', bloqueado: true, motivoBloqueio: 'convite_rajada', duro: false });
  const rel = await am.relatorio();
  const x = rel.ips.find(i => i.ip === 'duro');
  confere('relatorio: convites contados', rel.resumo.convites.cliques === 4 && rel.resumo.convites.bloqueados === 3, rel.resumo);
  confere('relatorio: contas dos links de oferta intactas', rel.resumo.cliques === 0 && rel.resumo.bloqueados === 0 && rel.resumo.seriaBarrado === 0 && rel.grupos.length === 0, rel.resumo);
  confere('relatorio: IP bloqueado na lista', !!x && x.bloqueados === 1 && x.motivos['bloqueado:convite_repetido'] === 1 && x.grupos[0].grupo === 'g:geral' && x.ua.length === 140, x);
  confere('relatorio: clique normal fora da lista de IPs', !rel.ips.some(i => i.ip === 'normal'));
  const xr = rel.ips.find(i => i.ip === 'rajada');
  confere('relatorio: rajada aparece sem a marca de duro', !!xr && xr.motivos['bloqueado:convite_rajada'] === 1 && !xr.motivos.convite_duro && rel.resumo.motivos['bloqueado:convite_rajada'] === 1, xr);
  const antigo =T.somarDia({ dia: 'x', cliques: 1, motivos: {}, grupos: {}, ips: {} }, { cliques: 2 });
  confere('somarDia: arquivo antigo sem convites', antigo.cliques === 3 && antigo.convites.cliques === 0, antigo);

  // Reincidentes lidos do arquivo do dia (leitura falsa, em memoria)
  const ip = motivos => ({ cliques: 1, seriaBarrado: 1, motivos, grupos: {}, links: 0 });
  T.liberados().set('solto', { hash: 'solto' });
  T.usarGh({ get: async () => ({ data: { dia: 'x', motivos: {}, grupos: {}, ips: {
    volArq: ip({ 'bloqueado:volume': 1 }), solto: ip({ 'bloqueado:volume': 1, convite_duro: 1 }) } } }) });
  await T.carregarReincidentes();
  T.usarGh(null);
  confere('reincidentes: volume do arquivo entra', T.ehReincidente('volArq'));
  confere('reincidentes: convite duro entra', T.ehReincidenteConvite('duro'));
  confere('reincidentes: convite com saida nao vira duro', !T.ehReincidenteConvite('suave') && !convite('suave').bloquear);
  confere('reincidentes: rajada nao vira reincidente', !T.ehReincidenteConvite('rajada') && !T.ehReincidente('rajada') && !convite('rajada', { agora: espacado(9) }).bloquear);
  confere('reincidentes: liberado fica fora dos dois', !T.ehReincidente('solto') && !T.ehReincidenteConvite('solto') && !convite('solto').bloquear);

  const e = am.estado();
  confere('estado: limiares', e.limiarLinks === 60 && e.limiarConvite === 5 && e.rajadaConvite.n === 3 && e.rajadaConvite.minutos === 10 && e.reincidentesConvite >= 1, e);
  console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
  process.exitCode = falhas ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
