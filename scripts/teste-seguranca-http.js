// Teste de seguranca-http.js. Sem rede (lookup e fetch falsos).
// Rodar: node scripts/teste-seguranca-http.js  (sai com código 1 se falhar)
const assert = require('assert');
const S = require('../seguranca-http');

let falhas = 0;
async function caso(nome, fn) {
  try { await fn(); console.log('ok   ' + nome); }
  catch (e) { falhas++; console.log('FALHA ' + nome + ': ' + e.message); }
}
const HOSTS = { 'loja.com': ['93.184.216.34'], 'interno.com': ['93.184.216.34', '10.0.0.5'], 'outra.com': ['2606:4700::1111'] };
const lookup = async h => { if (!HOSTS[h]) throw new Error('ENOTFOUND'); return HOSTS[h].map(address => ({ address })); };
const resposta = (status, location) => ({ status, headers: { get: k => (k === 'location' ? location || null : null) } });

(async () => {
  await caso('caminhoAuth', () => {
    const c = { '/Concierge/Clientes': '/concierge/clientes', '/milhas/listar/': '/milhas/listar', '//concierge//cfg/': '/concierge/cfg',
      '/milhas/listar///': '/milhas/listar', '/': '/', '//': '/', '': '/', '/a%2Fb': '/a%2fb' };
    for (const [e, s] of Object.entries(c)) assert.strictEqual(S.caminhoAuth(e), s, e);
    assert.strictEqual(S.caminhoAuth(undefined), '/');
  });
  await caso('limitador: estoura, separa chaves, zera e a janela vence', () => {
    let t = 0;
    const l = S.criarLimitador({ janelaMs: 1000, max: 2, agora: () => t });
    assert.deepStrictEqual([l.permitir('a'), l.permitir('a'), l.permitir('a'), l.permitir('b')], [true, true, false, true]);
    l.zerar('a'); assert.strictEqual(l.permitir('a'), true);
    assert.strictEqual(l.permitir('a'), true); assert.strictEqual(l.permitir('a'), false);
    t = 999; assert.strictEqual(l.permitir('a'), false);
    t = 1000; assert.strictEqual(l.permitir('a'), true);
  });
  await caso('enderecoInterno', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.1', '169.254.169.254', '100.64.0.1', '100.127.1.1', '0.0.0.0',
      '::1', '::', 'fe80::1', 'febf::1', 'fc00::1', 'fd12:3456::1', '::ffff:10.0.0.1', '::ffff:a00:1', '::ffff:127.0.0.1', '64:ff9b::a00:1', 'nao-e-ip', '']) {
      assert.strictEqual(S.enderecoInterno(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '100.63.0.1', '100.128.0.1', '192.169.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '2001:db8:0:0:0:0:10.0.0.1']) {
      assert.strictEqual(S.enderecoInterno(ip), false, ip);
    }
  });
  await caso('urlExternaSegura', async () => {
    const r = await S.urlExternaSegura('https://loja.com/x?y=1', { lookup });
    assert.strictEqual(r.ok, true); assert.strictEqual(r.url.hostname, 'loja.com');
    assert.strictEqual((await S.urlExternaSegura('http://8.8.8.8/', { lookup })).ok, true);
    for (const u of ['https://interno.com/', 'http://169.254.169.254/', 'file:///etc/passwd', 'http://wa-envio.railway.internal:8080/', 'http://localhost:3000/',
      'http://LOCALHOST./', 'http://a.localhost/', 'http://impressora.local/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/',
      'https://nao-existe.com/', 'nada', '', 'ftp://loja.com/']) {
      assert.strictEqual((await S.urlExternaSegura(u, { lookup })).ok, false, u);
    }
  });
  await caso('fetchExterno: recusa salto para endereço interno', async () => {
    const vistos = [];
    const f = async u => { vistos.push(u); return resposta(302, 'http://169.254.169.254/latest'); };
    await assert.rejects(S.fetchExterno(f, 'https://loja.com/', {}, { lookup }), e => e.code === 'URL_RECUSADA');
    assert.deepStrictEqual(vistos, ['https://loja.com/']);
  });
  await caso('fetchExterno: segue salto público e relativo, mantendo as opções', async () => {
    const vistos = [];
    const f = async (u, o) => {
      vistos.push([u, o.redirect, o.timeout, o.headers.A]);
      return vistos.length === 1 ? resposta(301, '/b') : vistos.length === 2 ? resposta(307, 'https://outra.com/c') : resposta(200);
    };
    const r = await S.fetchExterno(f, 'https://loja.com/a', { timeout: 9, headers: { A: '1' } }, { lookup });
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(vistos, [['https://loja.com/a', 'manual', 9, '1'], ['https://loja.com/b', 'manual', 9, '1'], ['https://outra.com/c', 'manual', 9, '1']]);
  });
  await caso('fetchExterno: limite de saltos', async () => {
    let n = 0;
    const f = async () => { n++; return resposta(302, 'https://loja.com/' + n); };
    await assert.rejects(S.fetchExterno(f, 'https://loja.com/', {}, { lookup, maxSaltos: 3 }), e => e.code === 'REDIRECIONAMENTOS');
    assert.strictEqual(n, 4);
  });
  await caso('fetchExterno: POST vira GET em 303/302 e continua POST em 307', async () => {
    for (const [status, metodo] of [[303, 'GET'], [302, 'GET'], [307, 'POST']]) {
      const ops = [];
      const f = async (u, o) => { ops.push(o); return ops.length === 1 ? resposta(status, '/b') : resposta(200); };
      await S.fetchExterno(f, 'https://loja.com/', { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } }, { lookup });
      assert.strictEqual(ops[1].method, metodo);
      assert.strictEqual(ops[1].body, metodo === 'GET' ? undefined : 'x');
    }
  });
  if (falhas) { console.error(falhas + ' falha(s)'); process.exit(1); }
  console.log('tudo certo');
})();
