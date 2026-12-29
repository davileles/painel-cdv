// gg-pausa.js — pausa temporaria de um grupo no rodizio do distribuidor.
// Funcoes puras, usadas pelo index.js (ggPodeReceber, POST /gg/pausar, /gg/vagas).
// O grupo pausado guarda pausadoAte (ISO) e pausaMotivo; a volta e sozinha,
// quando o prazo vence. Teste: node scripts/teste-gg-pausa.js
const MAX_MINUTOS = 1440;

// Prazo ausente, invalido ou vencido = nao pausado.
function pausado(g, agora = Date.now()) {
  return !!(g && g.pausadoAte) && Date.parse(g.pausadoAte) > agora;
}

function minutosValidos(m) {
  return Number.isInteger(m) && m >= 0 && m <= MAX_MINUTOS;
}

// Pausa (ou libera, com minutos 0) o grupo em todos os links em que ele esta
// ativo. links = { slug: { grupos } }; elegiveis(link) = quem pode receber agora.
// Onde ele seria o ultimo grupo elegivel nao pausa, e a pausa que ele ja tivesse
// ali cai: a porta nunca fecha por causa deste pedido.
// Altera os grupos e devolve { achou, pausadoAte, pausado: [slugs], semPausa: [slugs] }.
function aplicarPausa(links, jid, minutos, motivo, elegiveis, agora = Date.now()) {
  const ate = minutos > 0 ? new Date(agora + minutos * 60000).toISOString() : null;
  const r = { achou: false, pausadoAte: null, pausado: [], semPausa: [] };
  for (const [slug, link] of Object.entries(links || {})) {
    const g = ((link && link.grupos) || []).find(x => x.jid === jid && x.ativo !== false);
    if (!g) continue;
    r.achou = true;
    g.pausadoAte = null; g.pausaMotivo = null;
    if (!ate) continue;
    const antes = elegiveis(link).length;          // sem a pausa deste grupo
    g.pausadoAte = ate;
    if (antes && !elegiveis(link).length) { g.pausadoAte = null; r.semPausa.push(slug); continue; }
    g.pausaMotivo = motivo || null;
    r.pausado.push(slug);
  }
  if (r.pausado.length) r.pausadoAte = ate;
  return r;
}

module.exports = { MAX_MINUTOS, pausado, minutosValidos, aplicarPausa };
