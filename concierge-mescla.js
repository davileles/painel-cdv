// Mescla das gravacoes do painel do concierge (reservas.json e viagens.json).
//
// O painel grava a lista INTEIRA. Uma aba aberta com a lista antiga apagava o
// que outra aba (ou outra pessoa) tinha salvo no intervalo: em 01/12/2026 uma
// reserva nova e a etapa dela na viagem sumiram 2 minutos depois de salvas.
//
// Regra: o que esta no arquivo e NAO veio na gravacao so sai se o painel disser
// que removeu (`removidos`, calculado pelo painel a partir do que ele ja tinha
// visto). O que o painel nunca viu fica. Aba antiga, que nao manda `removidos`,
// nao apaga nada que nao conheca.
//
// Lapides (desde 06/12/2026): o inverso tambem acontecia. Uma reserva excluida
// as 09:24 voltou as 09:28, mandada por outra tela que ainda a tinha na memoria,
// e o lembrete de voo saiu para o cliente. O proxy guarda os ids excluidos
// (`removidos`) e recusa a gravacao que tenta traze-los de volta.

function conjunto(lista) {
  return new Set((Array.isArray(lista) ? lista : []).map(x => String(x || '')).filter(Boolean));
}

// Itens com id (reservas, viagens): devolve [...preservados, ...novo].
function preservarItens(remoto, novo, removidos, rotulo) {
  if (!Array.isArray(remoto) || !Array.isArray(novo)) return novo;
  const ids = new Set(novo.map(x => x && x.id).filter(Boolean).map(String));
  const rem = conjunto(removidos);
  const extras = remoto.filter(x => x && x.id && !ids.has(String(x.id)) && !rem.has(String(x.id)));
  if (extras.length) console.log(`[concierge/${rotulo || 'mescla'}] ${extras.length} item(ns) preservado(s): ${extras.map(x => x.id).join(', ')}`);
  return extras.length ? [...extras, ...novo] : novo;
}

function mesmaEtapa(a, b) {
  if (a.id && b.id) return String(a.id) === String(b.id);
  const t = x => [x.nome, x.titulo, x.descricao].map(s => String(s || '').trim()).join('|');
  return t(a) === t(b);
}

// Viagens: preserva viagens que o painel nao conhecia e, nas que vieram, as
// etapas ligadas a reserva que estao no arquivo e nao vieram (par viagem|reserva
// fora de `etapasRemovidas`).
function preservarViagens(remoto, novo, removidos, etapasRemovidas) {
  if (!Array.isArray(remoto) || !Array.isArray(novo)) return novo;
  const remEtapas = conjunto(etapasRemovidas);
  const porId = new Map(remoto.filter(v => v && v.id).map(v => [String(v.id), v]));
  let etapas = 0;
  const mesclado = novo.map(v => {
    const r = v && v.id && porId.get(String(v.id));
    if (!r || !Array.isArray(r.atividades)) return v;
    const atual = Array.isArray(v.atividades) ? v.atividades : [];
    const tem = new Set(atual.map(a => a && a.reservaId).filter(Boolean).map(String));
    const faltam = r.atividades.filter(a => a && a.reservaId && !tem.has(String(a.reservaId)) && !remEtapas.has(`${v.id}|${a.reservaId}`));
    if (!faltam.length) return v;
    const lista = atual.slice();
    faltam.forEach(a => {
      // A etapa ja existia sem reserva na copia do painel: so recebe o vinculo.
      const i = lista.findIndex(x => x && !x.reservaId && mesmaEtapa(x, a));
      if (i >= 0) lista[i] = { ...lista[i], reservaId: a.reservaId, status: a.status || lista[i].status };
      else lista.push(a);
      etapas++;
    });
    return { ...v, atividades: lista };
  });
  if (etapas) console.log(`[concierge/viagens] ${etapas} etapa(s) com reserva preservada(s)`);
  return preservarItens(remoto, mesclado, removidos, 'viagens');
}

const LAPIDE_DIAS = 30;

// Lapides = ids excluidos pelo painel: { <id>: <ISO de quando foi excluido> }.
// Registra os ids de `removidos`. Devolve true se mudou algo.
function registrarLapides(lapides, removidos, agoraIso) {
  if (!lapides || typeof lapides !== 'object' || !Array.isArray(removidos)) return false;
  const quando = agoraIso || new Date().toISOString();
  let mudou = false;
  for (const id of removidos) {
    if (typeof id !== 'string' || !id.trim()) continue;
    if (Object.prototype.hasOwnProperty.call(lapides, id)) continue;
    lapides[id] = quando;
    mudou = true;
  }
  return mudou;
}

// Tira lapides com mais de `dias` dias (padrao LAPIDE_DIAS). Devolve true se mudou.
function podarLapides(lapides, agoraMs, dias) {
  if (!lapides || typeof lapides !== 'object') return false;
  const agora = typeof agoraMs === 'number' ? agoraMs : Date.now();
  const limite = agora - (typeof dias === 'number' ? dias : LAPIDE_DIAS) * 86400000;
  let mudou = false;
  for (const id of Object.keys(lapides)) {
    const t = Date.parse(lapides[id]);
    if (!Number.isFinite(t) || t < limite) { delete lapides[id]; mudou = true; }
  }
  return mudou;
}

// Gravacao que tenta trazer de volta item excluido: o item que veio em `novo`,
// tem lapide e NAO esta no arquivo (`remoto`) e descartado. Item com lapide que
// esta no arquivo (restaurado a mao) passa.
// Devolve { lista, descartados: [ids] }.
function aplicarLapides(remoto, novo, lapides, rotulo) {
  if (!Array.isArray(novo)) return { lista: novo, descartados: [] };
  if (!lapides || typeof lapides !== 'object') return { lista: novo, descartados: [] };
  const noArquivo = new Set((Array.isArray(remoto) ? remoto : []).map(x => x && x.id).filter(Boolean).map(String));
  const descartados = [];
  const lista = novo.filter(x => {
    if (!x || !x.id) return true;
    const id = String(x.id);
    if (!Object.prototype.hasOwnProperty.call(lapides, id) || noArquivo.has(id)) return true;
    descartados.push(id);
    return false;
  });
  if (!descartados.length) return { lista: novo, descartados };
  console.log(`[concierge/${rotulo || 'mescla'}] ${descartados.length} item(ns) excluido(s) recusado(s): ${descartados.join(', ')}`);
  return { lista, descartados };
}

module.exports = { preservarItens, preservarViagens, registrarLapides, podarLapides, aplicarLapides, LAPIDE_DIAS };
