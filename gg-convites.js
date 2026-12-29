// gg-convites.js — revisao dos convites do distribuidor (fila, contraprova e
// propagacao entre links). Sem rede propria: o index.js passa em deps quem
// consulta o WhatsApp e o baileys. Teste: node scripts/teste-gg-convites.js
const CLIQUE_RECENTE_MS = 24 * 60 * 60 * 1000;
const MIN_LOTE_MORTO = 3;      // conclusivos para desconfiar de bloqueio nosso
const MAX_CONTRAPROVAS = 2;    // grupos consultados antes de desistir do lote
const NULOS_PARA_DESCANSO = 3; // paginas inconclusivas seguidas no ciclo
const DESCANSO_MS = 15 * 60 * 1000;

const chaveDe = (jid, convite) => jid + '|' + convite;
const ms = iso => Date.parse(iso || '') || 0;

// Clique que nao achou grupo (ultimoDesvio) tambem e clique: e o link que mais
// precisa de convite novo.
function cliqueRecente(link, agora) {
  return agora - Math.max(ms(link.ultimoClique), ms(link.ultimoDesvio)) < CLIQUE_RECENTE_MS;
}

// Convites vencidos, um por jid + convite, na ordem de checagem: links com clique
// nas ultimas 24 h, depois a checagem mais antiga. Quem foi adiado (lote abortado
// ou sem resposta da pagina e do baileys; so em memoria) vai para o fim da fila.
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

// Poe o convite novo em todos os links do grupo, ativos ou nao, qualquer que
// fosse o antigo. Devolve os slugs alterados.
function adotarConvite(links, jid, url, agoraIso) {
  const slugs = [];
  for (const [slug, link] of Object.entries(links || {})) {
    const gs = (link.grupos || []).filter(g => g.jid === jid);
    for (const g of gs) { g.convite = url; g.conviteMorto = false; g.conviteErro = null; g.conviteChecadoEm = agoraIso; }
    if (gs.length) slugs.push(slug);
  }
  return slugs;
}

// Grava o resultado onde o grupo ainda tem o convite conferido. Se ninguem mais o
// tem, ele foi trocado durante o ciclo (POST /gg/convite-novo) e nada muda.
// r = { novo } | { morto, erro } | { manter: true } (so marca a checagem)
function aplicarResultado(links, it, r, agoraIso) {
  const iguais = Object.values(links || {}).flatMap(l => (l.grupos || []).filter(g => g.jid === it.jid && g.convite === it.convite));
  if (!iguais.length) return;
  if (r.novo) { adotarConvite(links, it.jid, r.novo, agoraIso); return; }
  for (const g of iguais) {
    if (!r.manter) { g.conviteMorto = r.morto; g.conviteErro = r.erro || null; }
    g.conviteChecadoEm = agoraIso;
  }
}

// Falha do baileys que passa sozinha (rede, servidor fora, conta caida)? Falta de
// permissao nao passa. status 0 = sem resposta.
function erroTemporario(status, texto) {
  const t = String(texto || '');
  if (/admin|permiss|autoriz|not-authorized|forbidden/i.test(t)) return false;
  return !status || [408, 429, 502, 503, 504].includes(status) ||
    /timed? ?out|timeout|connection|rate-overlimit|desconectad|sem conex|indispon/i.test(t);
}

// deps = { vivo(url) -> true|false|null, buscar(jid) -> url (erro com .temporario),
//   codigo(url) -> codigo do convite ou null, pausa(), avisar(texto), erro(texto) }
// o.descanso = { ativo, ate }: em memoria, entre ciclos. A pagina do WhatsApp que
// so da resposta inconclusiva descansa e o ciclo pergunta so ao baileys.
async function validar(links, o, deps) {
  const lote = montarFila(links, o).slice(0, o.teto);
  if (!lote.length) return { checados: 0, mortos: 0, renovados: 0, inconclusivos: 0 };

  const descanso = o.descanso || { ativo: false, ate: 0 };
  const descansando = () => Date.now() < descanso.ate;
  let nulos = 0;
  const abrir = async url => {
    if (descansando()) return null;
    const v = await deps.vivo(url);
    if (v !== null) {
      nulos = 0;
      if (descanso.ativo) { descanso.ativo = false; descanso.ate = 0; deps.avisar('[gg] pagina de convite do WhatsApp voltou a responder'); }
    } else if (++nulos >= NULOS_PARA_DESCANSO) {
      nulos = 0;
      descanso.ate = Date.now() + DESCANSO_MS;
      if (!descanso.ativo) { descanso.ativo = true; deps.erro('[gg] pagina de convite do WhatsApp sem resposta conclusiva — conferindo so pelo baileys'); }
    }
    return v;
  };

  for (let i = 0; i < lote.length; i++) {
    if (i && !descansando()) await deps.pausa();
    lote[i].vivo = await abrir(lote[i].convite);
  }

  // Convite atual do grupo segundo o baileys (uma consulta por grupo no ciclo).
  // situacao: 'novo' (outro convite, e a pagina dele nao o nega), 'igual',
  // 'negado' (outro, mas a pagina diz que nao vale) ou 'falha'.
  const consultar = async it => {
    if (it.consulta) return it.consulta;
    const r = { situacao: 'falha', url: null, erro: null, temporario: false };
    it.consulta = r;
    try {
      r.url = await deps.buscar(it.jid);
      if (!deps.codigo(r.url)) throw Object.assign(new Error('baileys devolveu convite invalido'), { temporario: true });
    } catch (e) {
      r.erro = e.message; r.temporario = e.temporario === true;
      return r;
    }
    await deps.pausa();
    if (deps.codigo(r.url) === deps.codigo(it.convite)) r.situacao = 'igual';
    else r.situacao = (await abrir(r.url)) === false ? 'negado' : 'novo';
    return r;
  };

  // Um lote inteiro "morto" pode ser bloqueio nosso, e nao convite redefinido.
  // Contraprova: se o baileys tem outro convite para um dos grupos (e a pagina dele
  // nao o nega), o WhatsApp esta respondendo a verdade e o lote segue. Sem prova,
  // os "mortos" ficam como estavam.
  const conclusivos = lote.filter(it => it.vivo !== null);
  const mortos = conclusivos.filter(it => it.vivo === false);
  let abortado = false;
  if (conclusivos.length >= MIN_LOTE_MORTO && mortos.length === conclusivos.length) {
    abortado = true;
    const candidatos = [...mortos].sort((a, b) => Number(a.jaMorto) - Number(b.jaMorto)).slice(0, MAX_CONTRAPROVAS);
    for (const it of candidatos) {
      if ((await consultar(it)).situacao === 'novo') { abortado = false; break; }
    }
    if (abortado) {
      deps.erro('[gg] validacao ABORTADA: ' + conclusivos.length + ' de ' + conclusivos.length +
        ' convites deram morto e a contraprova falhou — provavel bloqueio do WhatsApp.');
    }
  }

  const agoraIso = new Date().toISOString();
  const total = { checados: 0, mortos: 0, renovados: 0, inconclusivos: 0 };
  if (abortado) total.abortado = true;
  const adiar = it => { o.adiados.set(it.chave, Date.now()); total.inconclusivos++; };
  const gravar = (it, r) => { o.adiados.delete(it.chave); total.checados++; aplicarResultado(links, it, r, agoraIso); };
  for (const it of lote) {
    if (it.vivo === true) { gravar(it, { morto: false }); continue; }
    if (it.vivo === false && abortado) { adiar(it); continue; }
    const r = await consultar(it);
    if (r.situacao === 'novo') {
      gravar(it, { novo: r.url });
      total.renovados++;
      deps.avisar('[gg] convite renovado automaticamente: ' + it.nome);
    } else if (it.vivo === null) {
      if (r.situacao === 'igual') gravar(it, { manter: true });
      else adiar(it);                              // duvida: nao mexe em nada
    } else if (r.situacao === 'falha' && r.temporario) {
      adiar(it);
    } else {
      gravar(it, { morto: true, erro: r.erro || 'convite nao resolve e a renovacao nao produziu um link valido' });
      total.mortos++;
      deps.erro('[gg] convite MORTO, grupo fora do rodizio: ' + it.nome);
    }
  }
  return total;
}

module.exports = { montarFila, temPendentes, adotarConvite, aplicarResultado, erroTemporario, validar };
