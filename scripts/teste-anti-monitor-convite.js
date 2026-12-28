// Teste do anti-monitor (volume nos links de oferta e convites de grupo).
// Sem rede e sem GitHub: node scripts/teste-anti-monitor-convite.js
for (const k of ['ANTI_MONITOR_MODO', 'ANTI_MONITOR_LIMIAR', 'ANTI_MONITOR_LIMIAR_LINKS', 'ANTI_MONITOR_LIMIAR_CONVITE']) delete process.env[k];
const am = require('../anti-monitor.js');
const T = am._teste;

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

  // IP humano comum
  const seq = []; for (let i = 1; i <= 70; i++) seq.push(convite('gente'));
  confere('convite: 1 a 19 passam', seq.slice(0, 19).every(x => !x.bloquear));
  confere('convite: 20 a 59 bloqueio com saida', seq.slice(19, 59).every(x => x.bloquear && x.duro === false && x.motivo === 'convite_repetido'));
  confere('convite: 60 em diante duro', seq.slice(59).every(x => x.bloquear && x.duro === true && x.motivo === 'convite_repetido'));
  confere('convite: IP novo continua passando', !convite('outro').bloquear);

  // Previa e Meta
  let algum = false;
  for (const classe of ['preview', 'meta']) for (let i = 0; i < 200; i++) if (convite('bot-' + classe, { classe }).bloquear) algum = true;
  confere('convite: preview e meta nunca bloqueiam', !algum);

  // Servidor: convite e oferta somam na mesma conta
  T.redes.aws = { v4: [T.faixa('3.0.0.0/8')], v6: [], em: 'x' };
  const srv = [];
  for (let i = 0; i < 5; i++) srv.push(i % 2 ? oferta('srv', 'AAAAA-01', { ip: '3.1.1.1' }) : convite('srv', { ip: '3.1.1.1' }));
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
  const rel = await am.relatorio();
  const x = rel.ips.find(i => i.ip === 'duro');
  confere('relatorio: convites contados', rel.resumo.convites.cliques === 3 && rel.resumo.convites.bloqueados === 2, rel.resumo);
  confere('relatorio: contas dos links de oferta intactas', rel.resumo.cliques === 0 && rel.resumo.bloqueados === 0 && rel.resumo.seriaBarrado === 0 && rel.grupos.length === 0, rel.resumo);
  confere('relatorio: IP bloqueado na lista', !!x && x.bloqueados === 1 && x.motivos['bloqueado:convite_repetido'] === 1 && x.grupos[0].grupo === 'g:geral' && x.ua.length === 140, x);
  confere('relatorio: clique normal fora da lista de IPs', !rel.ips.some(i => i.ip === 'normal'));
  const antigo = T.somarDia({ dia: 'x', cliques: 1, motivos: {}, grupos: {}, ips: {} }, { cliques: 2 });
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
  confere('reincidentes: liberado fica fora dos dois', !T.ehReincidente('solto') && !T.ehReincidenteConvite('solto') && !convite('solto').bloquear);

  const e = am.estado();
  confere('estado: limiares', e.limiarLinks === 60 && e.limiarConvite === 20 && e.reincidentesConvite >= 1, e);
  console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
  process.exitCode = falhas ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
