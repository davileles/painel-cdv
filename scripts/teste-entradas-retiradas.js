// Teste de entradasRetiradas (hubla-grupos-auditoria.js) com dados SINTÉTICOS.
// Rodar: node scripts/teste-entradas-retiradas.js  (sai com código 1 se falhar)
// Nomes, e-mails (@exemplo.com) e telefones (553199999xxxx) são fictícios.
const assert = require('assert');
const { entradasRetiradas } = require('../hubla-grupos-auditoria');

const agora = Date.parse('2026-12-17T12:00:00-03:00');
const DIA = 86400000;
const iso = ms => new Date(ms).toISOString();
const tel = n => '55319999900' + String(n).padStart(2, '0');

// Grupos com regra: Emissões, Comunidade, Balcão e um grupo por estado (opcional).
const G = { emi: 'g-emi@g.us', com: 'g-com@g.us', bal: 'g-bal@g.us', mg: 'g-mg@g.us', fora: 'g-fora@g.us' };
const gruposRegras = {
  mapeados: new Set([G.emi, G.com, G.bal, G.mg]),
  porOferta: new Map([['O1', new Set([G.emi, G.com, G.bal, G.mg])]]),
  porProduto: new Map([['P1', new Set([G.emi, G.com, G.bal, G.mg])]]),
};
const ass = (id, nome, telefone, extra) => Object.assign({ id, nome, email: id + '@exemplo.com', telefone, produtoId: 'P1', produtoNome: 'Clube',
  ofertaId: 'O1', ofertaNome: 'Premium', tipo: 'recurring', status: 'active', renovacaoAutomatica: true,
  proximaCobranca: iso(agora + 200 * DIA), inicio: iso(agora - 200 * DIA) }, extra || {});

const assinaturas = {
  // 1. comprou há 3 dias e não está em nenhum grupo
  ana: ass('ana', 'Ana Teste', tel(1), { inicio: iso(agora - 3 * DIA) }),
  // 2. comprou há 5 dias e já está em todos (Balcão verificado)
  bruno: ass('bruno', 'Bruno Teste', tel(2), { inicio: iso(agora - 5 * DIA) }),
  // 3. ativo antigo, fora da Comunidade (obrigatório) e do grupo MG (opcional)
  carla: ass('carla', 'Carla Teste', tel(3)),
  // 4. ativo antigo, fora só do grupo MG (opcional): não lista
  diego: ass('diego', 'Diego Teste', tel(4)),
  // 5. ativo antigo, fora do Balcão sem verificação (pendente): não conta como faltando
  elisa: ass('elisa', 'Elisa Teste', tel(5)),
  // 6. vence em 5 dias, renovação desligada, está nos grupos
  fabio: ass('fabio', 'Fabio Teste', tel(6), { renovacaoAutomatica: false, proximaCobranca: iso(agora + 5 * DIA) }),
  // 7. vence em 5 dias com renovação ligada: não lista
  gabi: ass('gabi', 'Gabi Teste', tel(7), { proximaCobranca: iso(agora + 5 * DIA) }),
  // 8. dois telefones, presente nos grupos só pelo segundo
  heitor: ass('heitor', 'Heitor Teste', tel(8), { telefones: [tel(8), tel(18)] }),
  // 9. sem telefone no cadastro
  iris: ass('iris', 'Iris Teste', ''),
  // 10. renovação: assinatura antiga encerrou ontem, nova começou há 2 dias (não é entrada)
  joao1: ass('joao1', 'Joao Teste', tel(10), { email: 'joao@exemplo.com', status: 'inactive', renovacaoAutomatica: false,
    proximaCobranca: undefined, inicio: iso(agora - 380 * DIA), inativadaEm: iso(agora - 1 * DIA) }),
  joao2: ass('joao2', 'Joao Teste', tel(10), { email: 'joao@exemplo.com', inicio: iso(agora - 2 * DIA) }),
  // 11. retorno: assinatura antiga encerrou há 60 dias, nova há 4 dias (é entrada, retorno)
  karina1: ass('karina1', 'Karina Teste', tel(11), { email: 'karina@exemplo.com', status: 'inactive', renovacaoAutomatica: false,
    proximaCobranca: undefined, inicio: iso(agora - 425 * DIA), inativadaEm: iso(agora - 60 * DIA) }),
  karina2: ass('karina2', 'Karina Teste', tel(11), { email: 'karina@exemplo.com', inicio: iso(agora - 4 * DIA) }),
};
const hubla = { atualizadoEm: iso(agora - 3600e3), assinaturas, acessosPorProduto: {} };

const m = (...ns) => ns.map(n => ({ telefone: tel(n), admin: false, conta: false }));
const grupos = [
  { jid: G.emi, nome: 'Emissões', membros: [...m(2, 3, 4, 5, 6, 7, 18, 10)] },
  { jid: G.com, nome: 'Comunidade', membros: [...m(2, 4, 5, 6, 7, 18, 10)] },
  { jid: G.bal, nome: 'Balcão', membros: [...m(2, 3, 4, 6, 7, 18, 10)] },
  { jid: G.mg, nome: 'Emissões MG', membros: [...m(2, 5, 6, 7, 18, 10)] },
  { jid: G.fora, nome: 'Grupo sem regra', membros: [...m(1)] },
];
const chave = n => '5531' + tel(n).slice(-8);
const balcao = { jids: new Set([G.bal]), aprovados: new Set([2, 3, 4, 6, 7, 18, 10].map(chave)), pendentes: new Set([chave(5)]), liberados: new Set() };

const r = entradasRetiradas({ hubla, grupos, clientesConcierge: [], gruposRegras, excecoes: new Map(), balcao,
  opcionais: new Set([G.mg]), diasEntrada: 14, diasVencer: 7, agora });

const nomes = l => l.map(x => x.nome);
console.log('Entradas:', r.entradas.map(e => `${e.nome} (há ${e.dias}d${e.retorno ? ', retorno' : ''}) faltam=[${e.faltam}] opc=[${e.faltamOpcionais}] emTodos=${e.emTodos}`));
console.log('Faltando:', r.faltando.map(f => `${f.nome} por ${f.direitoPor} faltam=[${f.faltam}] opc=[${f.faltamOpcionais}] até ${f.fim && f.fim.slice(0, 10)}`));
console.log('A vencer:', r.aVencer.map(v => `${v.nome} em ${v.diasRestantes}d grupos=[${v.grupos}]`));
console.log('Totais:', JSON.stringify(r.totais));

// 1 e 11 entram; 2 entra completo; 10 (renovação) não entra; ordem por início desc.
assert.deepStrictEqual(nomes(r.entradas), ['Ana Teste', 'Karina Teste', 'Bruno Teste']);
const ana = r.entradas[0];
assert.deepStrictEqual(ana.faltam, ['Comunidade', 'Emissões']);
assert.deepStrictEqual(ana.faltamOpcionais, ['Emissões MG']);
assert.strictEqual(ana.emTodos, false);
assert.strictEqual(ana.grupos.find(g => g.jid === G.bal).balcao, 'nao_enviada');
assert.strictEqual(r.entradas[1].retorno, true);
assert.strictEqual(r.entradas[2].emTodos, true);
// Só Carla falta em grupo obrigatório (Elisa: só Balcão sem verificação; Diego: só opcional; Heitor: presente pelo 2º telefone).
assert.deepStrictEqual(nomes(r.faltando), ['Carla Teste']);
assert.deepStrictEqual(r.faltando[0].faltam, ['Comunidade']);
assert.deepStrictEqual(r.faltando[0].faltamOpcionais, ['Emissões MG']);
assert.strictEqual(r.faltando[0].direitoPor, 'ativo');
assert.strictEqual(r.totais.faltandoSoOpcionais, 1); // Diego
assert.strictEqual(r.totais.semTelefone, 1);         // Iris
assert.strictEqual(r.totais.balcaoSemVerificacao, 3); // Ana, Karina (não enviaram) e Elisa (pendente)
// Fabio vence em 5 dias sem renovação; Gabi renova, não entra.
assert.deepStrictEqual(nomes(r.aVencer), ['Fabio Teste']);
assert.strictEqual(r.aVencer[0].diasRestantes, 5);
assert.ok(!r.grupos.some(g => g.jid === G.fora), 'grupo sem regra fica fora');
console.log('OK: todos os casos passaram.');
