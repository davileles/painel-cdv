// gg-convites.js — revisao dos convites do distribuidor (fila, contraprova e
// propagacao entre links). Sem rede propria: o index.js passa em deps quem
// consulta o WhatsApp e o baileys. Teste: node scripts/teste-gg-convites.js
const CLIQUE_RECENTE_MS = 24 * 60 * 60 * 1000;
const MIN_LOTE_MORTO = 3;      // conclusivos para desconfiar de bloqueio nosso
const MAX_CONTRAPROVAS = 2;    // grupos consultados antes de desistir do lote

const chaveDe = (jid, convite) => jid + '|' + convite;
const ms = iso => Date.parse(iso || '') || 0;

// Clique que nao achou grupo (ultimoDesvio) tambem e clique: e o link que mais
// precisa de convite novo.
function cliqueRecente(link, agora) {
  return agora - Math.max(ms(link.ultimoClique), ms(link.ultimoDesvio)) < CLIQUE_RECENTE_MS;
}

// Convites vencidos, um por jid + convite, na ordem de checagem: links com clique
// nas ultimas 24 h, depois a checagem mais antiga. Quem foi adiado (lote abortado
// ou resposta inconclusiva; so em memoria) vai para o fim da fila.
// o = { agora, boot, ttl, forcar, slugFiltro, adiados: Map(chave -> ms) }
function montarFila(links, o) {
  const porChave = new Map();
  for (const [slug, link] of Object.entries(links || {})) {
    if (o.slugFiltro && slug !== o.slugFiltro) continue;
    if (link.ativo === false) continue;
    const quente = cliqueRecente(link, o.agora);
    for (const g of (link.grupos || [])) {
      if (!g.convite || g.ativo === false) continue;
      const ultimo = ms(g.conviteChecadoEm);
      const antesDoBoot = quente && ultimo < o.boot;
      if (!o.forcar && !antesDoBoot && o.agora - ultimo < o.ttl) continue;
      const chave = chaveDe(g.jid, g.convite);
      const it = porChave.get(chave);
      if (!it) {
        porChave.set(chave, { chave, jid: g.jid, convite: g.convite, nome: g.nome || g.jid, jaMorto: g.conviteMorto === true,
          ultimo, quente, antesDoBoot, adiado: o.adiados.get(chave) || 0 });
      } else {
        it.ultimo = Math.min(it.ultimo, ultimo);
        it.quente = it.quente || quente;
        it.antesDoBoot = it.antesDoBoot || antesDoBoot;
      }
    }
  }
  return [...porChave.values()].sort((a, b) =>
    (a.adiado - b.adiado) || (Number(b.quente) - Number(a.quente)) || (a.ultimo - b.ultimo));
}

// Ha convite de link com clique recente ainda nao tentado desde o boot? Os adiados
// nao contam: ficam para o ciclo normal, senao um bloqueio do WhatsApp manteria o
// ciclo extra rodando sem parar.
function temPendentes(links, o) {
  return montarFila(links, o).some(it => it.antesDoBoot && !it.adiado);
}

// Grava o resultado em todos os links (ativos ou nao) que tem o grupo com o mesmo
// convite. Convite renovado vale para todos os links do grupo, qualquer que fosse o antigo.
function aplicarResultado(links, it, r, agoraIso) {
  for (const link of Object.values(links || {})) {
    for (const g of (link.grupos || [])) {
      if (g.jid !== it.jid || (!r.novo && g.convite !== it.convite)) continue;
      if (r.novo) g.convite = r.novo;
      g.conviteMorto = r.morto;
      g.conviteErro = r.erro || null;
      g.conviteChecadoEm = agoraIso;
    }
  }
}

// deps = { vivo(url) -> true|false|null, buscar(jid) -> url, pausa(), avisar(texto), erro(texto) }
async function validar(links, o, deps) {
  const lote = montarFila(links, o).slice(0, o.teto);
  if (!lote.length) return { checados: 0, mortos: 0, renovados: 0, inconclusivos: 0 };

  for (let i = 0; i < lote.length; i++) {
    if (i) await deps.pausa();
    lote[i].vivo = await deps.vivo(lote[i].convite);
  }

  // Pede o convite atual ao baileys e confere se ele abre (uma vez por grupo).
  const renovar = async it => {
    if (it.renovacao) return it.renovacao;
    const r = { url: null, vivo: null, erro: null };
    try { r.url = await deps.buscar(it.jid); } catch (e) { r.erro = e.message; }
    if (r.url) { await deps.pausa(); r.vivo = await deps.vivo(r.url); }
    return (it.renovacao = r);
  };

  // Um lote inteiro "morto" pode ser bloqueio nosso, e nao convite redefinido.
  // Contraprova: se o convite novo de um dos grupos e outro e abre, o WhatsApp
  // esta respondendo a verdade e o lote segue. Sem prova, nao marca nada.
  const conclusivos = lote.filter(it => it.vivo !== null);
  const mortos = conclusivos.filter(it => it.vivo === false);
  if (conclusivos.length >= MIN_LOTE_MORTO && mortos.length === conclusivos.length) {
    let provado = false;
    const candidatos = [...mortos].sort((a, b) => Number(a.jaMorto) - Number(b.jaMorto)).slice(0, MAX_CONTRAPROVAS);
    for (const it of candidatos) {
      const r = await renovar(it);
      if (r.url && r.url !== it.convite && r.vivo === true) { provado = true; break; }
    }
    if (!provado) {
      for (const it of lote) o.adiados.set(it.chave, Date.now());
      deps.erro('[gg] validacao ABORTADA: ' + conclusivos.length + ' de ' + conclusivos.length +
        ' convites deram morto e a contraprova falhou — provavel bloqueio do WhatsApp.');
      return { checados: 0, mortos: 0, renovados: 0, inconclusivos: lote.length - conclusivos.length, abortado: true };
    }
  }

  const agoraIso = new Date().toISOString();
  const total = { checados: 0, mortos: 0, renovados: 0, inconclusivos: 0 };
  for (const it of lote) {
    if (it.vivo === null) { o.adiados.set(it.chave, Date.now()); total.inconclusivos++; continue; }   // duvida: nao mexe em nada
    o.adiados.delete(it.chave);
    total.checados++;
    if (it.vivo === true) { aplicarResultado(links, it, { morto: false }, agoraIso); continue; }
    const r = await renovar(it);
    if (r.url && r.vivo === true) {
      aplicarResultado(links, it, { morto: false, novo: r.url }, agoraIso);
      total.renovados++;
      deps.avisar('[gg] convite renovado automaticamente: ' + it.nome);
    } else {
      aplicarResultado(links, it, { morto: true,
        erro: r.erro || 'convite nao resolve e a renovacao nao produziu um link valido' }, agoraIso);
      total.mortos++;
      deps.erro('[gg] convite MORTO, grupo fora do rodizio: ' + it.nome);
    }
  }
  return total;
}

module.exports = { montarFila, temPendentes, aplicarResultado, validar };
