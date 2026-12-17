// Teste de gruposDoContato (hubla-grupos-auditoria.js), usado pela retirada
// manual (POST /hubla/grupos-remocao/manual). Dados SINTÉTICOS.
// Rodar: node scripts/teste-retirada-manual.js  (sai com código 1 se falhar)
const assert = require('assert');
const { gruposDoContato } = require('../hubla-grupos-auditoria');

const P = '5531999990001'; // pessoa (com 9º dígito)
const bruto = {
  em: Date.now(),
  remocaoSoTico: true,
  contas: ['5531999990900'], // principal
  grupos: [
    { jid: 'g-emi@g.us', nome: 'Emissões', membros: [
      { telefone: P, admin: null }, { telefone: '5531999990900', admin: 'superadmin', conta: 'principal' },
      { telefone: '5531999990901', admin: 'admin', conta: 'tico-02' }] },
    { jid: 'g-com@g.us', nome: 'Comunidade', membros: [{ telefone: '553199990001', admin: null }] }, // sem o 9º dígito
    { jid: 'g-mg@g.us', nome: 'Belo Horizonte', membros: [{ telefone: P, admin: 'admin' }] }, // admin
    { jid: 'g-op@g.us', nome: 'Grupo Operador', membros: [{ telefone: P, admin: null }] }, // ignorado
    { jid: 'g-out@g.us', nome: 'Outro', membros: [{ telefone: '5531999990002', admin: null }, { id: 'x@lid', telefone: null }] },
  ],
};

let falhas = 0;
function caso(nome, fn) {
  try { fn(); console.log('ok   ' + nome); }
  catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); }
}

caso('está em 3 grupos (1 como admin), Grupo Operador fora', () => {
  const r = gruposDoContato(bruto, P);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.telefone, P);
  assert.deepStrictEqual(r.grupos.map(g => g.jid), ['g-mg@g.us', 'g-com@g.us', 'g-emi@g.us']); // ordem alfabética
  const mg = r.grupos.find(g => g.jid === 'g-mg@g.us');
  assert.strictEqual(mg.admin, true);
  assert.strictEqual(mg.podeRemover, false);
  assert.ok(/admin/.test(mg.motivo));
  assert.strictEqual(r.grupos.filter(g => g.podeRemover).length, 2);
  assert.ok(!r.grupos.some(g => g.jid === 'g-op@g.us'));
});
caso('sem o 9º dígito casa pela chave', () => {
  const r = gruposDoContato(bruto, '553199990001');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.grupos.length, 3);
});
caso('sem DDI (11 dígitos, formatado) ganha 55 e casa', () => {
  const r = gruposDoContato(bruto, '(31) 99999-0001');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.telefone, P);
  assert.strictEqual(r.grupos.length, 3);
});
caso('sem DDI e sem 9º dígito (10 dígitos) casa', () => {
  const r = gruposDoContato(bruto, '3199990001');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.grupos.length, 3);
});
caso('número da casa (lista de contas) é recusado', () => {
  const r = gruposDoContato(bruto, '5531999990900');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.casa, true);
});
caso('número da casa (membro com conta) é recusado', () => {
  const r = gruposDoContato(bruto, '31999990901');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.casa, true);
});
caso('não está em nenhum grupo', () => {
  const r = gruposDoContato(bruto, '5531999990077');
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.grupos, []);
});
caso('só no Grupo Operador conta como nenhum grupo', () => {
  const b2 = { contas: [], grupos: [{ jid: 'g-op@g.us', nome: 'Grupo Operador', membros: [{ telefone: '5531999990003' }] }] };
  assert.deepStrictEqual(gruposDoContato(b2, '5531999990003').grupos, []);
});
caso('telefone inválido', () => {
  assert.strictEqual(gruposDoContato(bruto, '12345').ok, false);
  assert.strictEqual(gruposDoContato(bruto, '').ok, false);
  assert.strictEqual(gruposDoContato(null, 'abc').ok, false);
});

if (falhas) { console.log(falhas + ' falha(s)'); process.exit(1); }
console.log('tudo certo');
