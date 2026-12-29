// Teste da pausa temporaria de grupo no rodizio (gg-pausa.js).
// Sem rede e sem GitHub: node scripts/teste-gg-pausa.js
const fs = require('fs');
const path = require('path');
const ggPausa = require('../gg-pausa.js');

// As regras de elegibilidade sao as do proprio index.js (nao uma copia daqui)
const fonte = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const trecho = nome => {
  const m = fonte.match(new RegExp('^function ' + nome + '\\([\\s\\S]*?^}', 'm'));
  if (!m) throw new Error('nao achei ' + nome + ' no index.js');
  return m[0];
};
const { ggElegiveis } = new Function('ggPausa', 'GG_LIMITE_PADRAO', 'GG_TETO_WA',
  ['ggOcupacao', 'ggLimite', 'ggPodeReceber', 'ggElegiveis'].map(trecho).join('\n') + '\nreturn { ggElegiveis };')(ggPausa, 1010, 1500);

let falhas = 0;
function confere(nome, ok, extra) {
  if (!ok) falhas++;
  console.log((ok ? 'ok    ' : 'FALHA ') + nome + (ok || extra === undefined ? '' : ' -> ' + JSON.stringify(extra)));
}
const grupo = (id, extra) => ({ jid: id + '@g.us', nome: 'Grupo ' + id, convite: 'https://exemplo.test/' + id, membros: 10, ...extra });
const pausar = (links, id, min, agora) => ggPausa.aplicarPausa(links, id + '@g.us', min, 'teste', ggElegiveis, agora);
const nomes = link => ggElegiveis(link).map(g => g.jid.split('@')[0]).join();

// Pausa e volta por prazo
let links = { a: { grupos: [grupo('g1'), grupo('g2')] } };
let r = pausar(links, 'g1', 60);
confere('pausa: sai do rodizio', r.achou && r.pausado.join() === 'a' && !r.semPausa.length && nomes(links.a) === 'g2', r);
const g1 = links.a.grupos[0];
confere('pausa: prazo e motivo gravados', g1.pausadoAte === r.pausadoAte && g1.pausaMotivo === 'teste');
const fim = Date.parse(g1.pausadoAte);
confere('pausa: vale ate o prazo', ggPausa.pausado(g1, fim - 1) && !ggPausa.pausado(g1, fim));
g1.pausadoAte = new Date(Date.now() - 1000).toISOString();
confere('pausa: prazo vencido volta sozinho', nomes(links.a) === 'g1,g2');
confere('pausa: ausente ou invalido = nao pausado', ![{}, null, { pausadoAte: 'lixo' }, { pausadoAte: null }].some(g => ggPausa.pausado(g)));

// Ultimo elegivel
pausar(links, 'g1', 60);
r = pausar(links, 'g2', 60);
confere('ultimo elegivel: nao pausa', r.achou && !r.pausado.length && r.semPausa.join() === 'a' && r.pausadoAte === null && nomes(links.a) === 'g2' && !links.a.grupos[1].pausadoAte, r);
r = pausar(links, 'g1', 120);
confere('renovar a pausa: continua pausado', r.pausado.join() === 'a' && nomes(links.a) === 'g2', r);
links.a.grupos[1].membros = 2000;
r = pausar(links, 'g1', 120);
confere('renovar quando o outro encheu: a pausa cai e a porta abre', r.semPausa.join() === 'a' && nomes(links.a) === 'g1', r);
links = { a: { grupos: [grupo('g1', { conviteMorto: true })] } };
r = pausar(links, 'g1', 60);
confere('porta que ja estava fechada: pausa', r.pausado.join() === 'a' && !r.semPausa.length, r);

// Reserva
links = { a: { grupos: [grupo('g1', { reserva: true })] } };
r = pausar(links, 'g1', 60);
confere('link so com reserva: nao pausa', r.semPausa.join() === 'a' && nomes(links.a) === 'g1', r);
links = { a: { grupos: [grupo('g1'), grupo('g2', { reserva: true })] } };
r = pausar(links, 'g1', 60);
confere('titular unico com reserva: pausa e a reserva entra', r.pausado.join() === 'a' && nomes(links.a) === 'g2', r);

// Grupo em dois links
links = { a: { grupos: [grupo('g1'), grupo('g2')] }, b: { grupos: [grupo('g1')] }, c: { grupos: [grupo('g1', { ativo: false }), grupo('g3')] } };
r = pausar(links, 'g1', 60);
confere('dois links: pausa num e nao no outro; inativo fica fora', r.pausado.join() === 'a' && r.semPausa.join() === 'b' && !links.c.grupos[0].pausadoAte, r);

// Minutos 0
r = pausar(links, 'g1', 0);
confere('minutos 0: libera', r.achou && r.pausadoAte === null && !r.pausado.length && !r.semPausa.length && nomes(links.a) === 'g1,g2' && links.a.grupos[0].pausaMotivo === null, r);
confere('grupo fora de todos os links: nao achou', !pausar(links, 'zz', 60).achou);
confere('minutos: inteiro de 0 a 1440', [0, 1, 1440].every(ggPausa.minutosValidos) && ![-1, 1441, 1.5, NaN, '60', '', null, undefined].some(ggPausa.minutosValidos));

console.log(falhas ? falhas + ' falha(s)' : 'tudo certo');
process.exitCode = falhas ? 1 : 0;
