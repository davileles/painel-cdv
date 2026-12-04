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

module.exports = { preservarItens, preservarViagens };
