// valor-pontos.js — valor médio do milheiro por programa e "desconto
// equivalente" de uma compra bonificada.
//
// Usado pelas ofertas automáticas de compra bonificada (coletar.js): cada
// pontuação ganha a linha "Equivale a ~X% de desconto". Conta:
//   % = pontos por real × (valor do milheiro em R$ ÷ 1.000) × 100
//   ex.: 8 pts/R$ na Livelo (milheiro R$ 30) → 8 × 0,03 = R$ 0,24 por real = 24%
//
// Os valores são os mesmos da Calculadora de Compra Bonificada do painel do
// membro (CALC_CB_PROGS no index.html). Mudou um, muda o outro.
// Pontuação em dólar (US$) não ganha a linha: dependeria da cotação do dia.

const VALOR_MILHEIRO = {
  azul:   15,
  esfera: 30,
  latam:  26,
  livelo: 30,
  smiles: 16,
};

// Devolve o percentual (número) ou null quando não dá para calcular.
function percentualDesconto(pts, progId, dollar) {
  const valor = VALOR_MILHEIRO[String(progId || '').toLowerCase()];
  const p = Number(pts);
  if (!valor || dollar || !isFinite(p) || p <= 0) return null;
  return p * valor / 10;
}

function formatarPct(pct) {
  // ≥ 10%: inteiro (24%); abaixo: uma casa (4,5%), sem ",0".
  const n = pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10;
  return String(n).replace('.', ',') + '%';
}

// "~24% de desconto" — curto, para as linhas de lista.
function textoDescontoCurto(pts, progId, dollar) {
  const pct = percentualDesconto(pts, progId, dollar);
  return pct == null ? '' : '~' + formatarPct(pct) + ' de desconto';
}

// "* Equivale a ~24% de desconto (1.000 pontos Livelo ≈ R$ 30)" — linha do resumo.
function linhaDesconto(pts, progId, dollar, progName) {
  const pct = percentualDesconto(pts, progId, dollar);
  if (pct == null) return '';
  const valor = VALOR_MILHEIRO[String(progId).toLowerCase()];
  return '* Equivale a ~' + formatarPct(pct) + ' de desconto (1.000 pontos ' +
    (progName || progId) + ' ≈ R$ ' + valor + ')';
}

module.exports = { VALOR_MILHEIRO, percentualDesconto, formatarPct, textoDescontoCurto, linhaDesconto };
