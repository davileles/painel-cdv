// hubla-grupos-auditoria.js — quem está nos grupos de WhatsApp do CDV sem acesso
// ativo na Hubla e, desde 11/11/2026, quem o Tico deve tirar do grupo.
// O relatório (auditar) não remove ninguém; a remoção é feita pelo proxy
// (index.js, bloco "Remoção pelo Tico") com a lista de candidatosRemocao().
//
// Entrada (montada em index.js):
//   - hubla: conteúdo de hubla-assinaturas.json (assinaturas + acessosPorProduto)
//   - grupos: [{ jid, nome, membros: [{ telefone, admin, conta }] }] do baileys-server
//   - clientesConcierge: dados/concierge/clientes.json (concierge não passa pela Hubla)
//   - gruposRegras (opcional): { porOferta: Map ofertaId→Set(jid), porProduto:
//     Map produtoId→Set(jid), mapeados: Set(jid) } — quais grupos cada oferta dá
//     (painel-regras-acesso.json). Grupo que nenhuma oferta marca segue a regra
//     antiga: qualquer assinatura ativa vale.
//   - balcao (opcional, desde 17/11/2026): { jids: Set(jid dos grupos do Balcão),
//     aprovados: Set(chave), pendentes: Set(chave) } — no grupo do Balcão só fica
//     quem tem a verificação APROVADA (balcao.js). Cliente do concierge e exceção
//     ficam sem o formulário. Quem teria direito pela assinatura (ativo) mas não foi aprovado vira
//     `verificacao_pendente` (formulário enviado, aguardando análise — nunca sai)
//     ou `nao_verificado` (não enviou ou foi reprovado — sai pelo Tico, se ligado).
//   - excecoes (opcional): Map chave de telefone → null (fica em todos os grupos:
//     admins e exceção sem oferta) ou [{ofertaId, produtoId}] (fica só nos grupos
//     que essas ofertas dão; grupo sem regra aceita). Set ainda vale (= todos).
// Cruzamento pelo telefone: DDI 55 + DDD + últimos 8 dígitos (o 9º dígito do
// celular às vezes falta no WhatsApp ou no cadastro).
//
// Situações por grupo: ativo · excecao · concierge · vencido (teve oferta que
// dava este grupo e acabou) · sem_direito (tem cadastro, mas nenhuma oferta
// dele dá este grupo) · sem_cadastro.
//
// CommonJS. Usa as regras de situação de hubla-assinaturas.js.
const { calcularSituacao, membroAtivo, nomeProprio } = require('./hubla-assinaturas');

// Grupos fora da conferência (nome, sem acento/caixa): só o Grupo Operador.
// Desde 11/11/2026 os grupos de executiva entram na conferência e na regra de
// grupos por oferta (decisão do Davi); os clientes do concierge que estão lá
// sem Hubla ficam como "concierge" e nunca são removidos.
const GRUPOS_IGNORADOS = [/grupo operador/];
const DIA = 86400000;

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
function chaveTelefone(t) {
  const d = String(t || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return d.slice(0, 4) + d.slice(-8);
  if (d.length === 10 || d.length === 11) return '55' + d.slice(0, 2) + d.slice(-8); // sem DDI
  return d;
}
// Chaves de telefone de uma assinatura: `telefone` + `telefones` (todos os que
// já chegaram da Hubla), sem repetir.
function chavesDaAssinatura(a) {
  const out = [];
  for (const t of [a && a.telefone, ...((a && Array.isArray(a.telefones)) ? a.telefones : [])]) {
    const k = chaveTelefone(t);
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}
function maisRecente(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return new Date(a) >= new Date(b) ? a : b;
}
function grupoIgnorado(nome) { const n = norm(nome); return GRUPOS_IGNORADOS.some(re => re.test(n)); }

// Clientes do concierge nos grupos (desde 17/11/2026, decisão do Davi): quem tem
// contrato registrado (clientes[].contratos) vale até o fim do período mais
// recente; quem ainda não tem nenhum período segue a regra antiga (ativo !== false).
// A lista pode trazer acompanhantes (index.js → acompanhantesConcierge: números do
// grupo do concierge que não são admins), com os contratos do titular.
// Devolve { vale: Map chave → nome, vencido: Map chave → { nome, venceuEm } }.
function fimContratoMs(c) {
  let max = null;
  for (const k of ((c && Array.isArray(c.contratos)) ? c.contratos : [])) {
    if (!k || !/^\d{4}-\d{2}-\d{2}$/.test(String(k.fim || ''))) continue;
    const ms = new Date(k.fim + 'T23:59:59-03:00').getTime();
    if (Number.isFinite(ms) && (max === null || ms > max)) max = ms;
  }
  return max;
}
function conciergePorChave(clientesConcierge, agora) {
  const vale = new Map(), vencido = new Map();
  for (const c of (Array.isArray(clientesConcierge) ? clientesConcierge : [])) {
    const k = chaveTelefone(c && c.tel);
    if (!k) continue;
    const fim = fimContratoMs(c);
    if (fim === null ? c.ativo !== false : fim >= agora) { if (!vale.has(k)) vale.set(k, c.nome || ''); continue; }
    if (fim === null) continue;
    const iso = new Date(fim).toISOString();
    const ant = vencido.get(k);
    vencido.set(k, { nome: (ant && ant.nome) || c.nome || '', venceuEm: maisRecente(ant && ant.venceuEm, iso) });
  }
  for (const k of vale.keys()) vencido.delete(k);
  return { vale, vencido };
}

// Registros por telefone: cada assinatura/acesso com produto, oferta, se está
// ativo e quando acabou (só datas passadas).
// telefonesExtras (opcional): Map e-mail da Hubla → [telefones] dos Ajustes de
// cadastro (gestor → Exceções): os registros desse e-mail contam também nesses
// telefones (a pessoa trocou de número e a Hubla não sabe).
function indicePorTelefone(hubla, agora, telefonesExtras, tempos) {
  const porChave = new Map();
  const extras = telefonesExtras instanceof Map ? telefonesExtras : new Map();
  const add0 = (k, r) => { if (!k) return; const l = porChave.get(k) || []; if (!l.includes(r)) l.push(r); porChave.set(k, l); };
  const add = (k, r) => {
    add0(k, r);
    const e = String(r.email || '').toLowerCase().trim();
    for (const t of (extras.get(e) || [])) { const k2 = chaveTelefone(t); if (k2 && k2 !== k) add0(k2, r); }
  };
  // Produto|e-mail de quem tem assinatura PAGA com tempo de acesso do sistema:
  // o acesso de comprador (buyer) da lista de membros repete essa compra com o
  // prazo da Hubla, então não conta (vale o prazo do sistema — 13/11/2026).
  const comTempo = new Set();
  for (const a of Object.values((hubla && hubla.assinaturas) || {})) {
    const cs = calcularSituacao(a, agora, tempos);
    const sit = cs.situacao;
    const ativo = sit === 'vigente' || sit === 'teste' || sit === 'vitalicio';
    if (cs.prazoDoSistema && a.email) comTempo.add(String(a.produtoId || '') + '|' + String(a.email).toLowerCase().trim());
    // Como antes: só conta como "já teve" a assinatura cancelada/inativa (pendente
    // e desconhecida não dizem nada).
    const conta = ativo || !!cs.prazoDoSistema || a.status === 'inactive' || a.status === 'canceled';
    let fim = null;
    if (cs.prazoDoSistema && !ativo) fim = cs.fim;
    else if (!ativo) {
      const f = a.inativadaEm || a.canceladaEm || a.modificadaEm;
      if (f && new Date(f).getTime() <= agora) fim = f;
    }
    // Todos os telefones da assinatura valem (a Hubla manda números diferentes
    // na fatura e nos eventos da assinatura — 02/12/2026).
    const reg = { tipo: 'assinatura', produtoId: a.produtoId || '', ofertaId: a.ofertaId || '', produto: a.produtoNome,
      oferta: a.ofertaNome, nome: a.nome, email: a.email, ativo, fim, conta };
    for (const k of chavesDaAssinatura(a)) add(k, reg);
  }
  // Oferta do acesso, quando conhecida (ofertasAcesso, lida do painel da Hubla):
  // o acesso vale só nos grupos dessa oferta. Sem ela, vale o produto inteiro
  // (12/11/2026 — ex.: "Escola do Viajante (acesso vitalício ao conteúdo
  // gravado)", gratuito no produto do Clube, liberava os grupos do Premium).
  const ofAcesso = (hubla && hubla.ofertasAcesso) || {};
  for (const [pid, p] of Object.entries((hubla && hubla.acessosPorProduto) || {})) {
    for (const [email, m] of Object.entries(p.membros || {})) {
      if (m.tipo === 'buyer' && comTempo.has(pid + '|' + String(email).toLowerCase().trim())) continue;
      const ativo = membroAtivo(m, agora);
      const fim = !ativo && m.removidoEm && new Date(m.removidoEm).getTime() <= agora ? m.removidoEm : null;
      const oa = ofAcesso[pid + '|' + email] || null;
      add(chaveTelefone(m.telefone), { tipo: 'acesso', produtoId: pid, ofertaId: (oa && oa.ofertaId) || null, produto: p.nome,
        oferta: (oa && oa.ofertaNome) || undefined, nome: m.nome, email, ativo, fim, conta: true });
    }
  }
  return porChave;
}

// Esse registro dá acesso ao grupo jid?
function registroDaGrupo(r, jid, regras) {
  if (!regras || !regras.mapeados || !regras.mapeados.has(jid)) return true; // grupo sem regra: qualquer cadastro vale
  if (r.ofertaId && regras.porOferta.has(r.ofertaId)) return regras.porOferta.get(r.ofertaId).has(jid);
  if (!r.ofertaId) { const s = regras.porProduto.get(r.produtoId); return !!(s && s.has(jid)); }
  return false;
}

function situacaoNoGrupo(regs, jid, regras) {
  const validos = (regs || []).filter(r => r.conta);
  const dao = validos.filter(r => registroDaGrupo(r, jid, regras));
  if (dao.some(r => r.ativo)) return { situacao: 'ativo' };
  // Tem assinatura/acesso ativo em outra oferta, que não dá este grupo: é
  // "sem direito", não "vencido" (12/11/2026 — ex.: ex-aluno com renovação em
  // dia aparecia vencido por causa de uma oferta antiga do Clube encerrada em
  // 2024; vencido entra na remoção pelo Tico, sem direito só se ligado).
  if (validos.some(r => r.ativo)) return { situacao: 'sem_direito', registros: validos.filter(r => r.ativo) };
  const vencidos = dao.filter(r => !r.ativo);
  if (vencidos.length) {
    let venceuEm = null;
    for (const r of vencidos) if (r.fim) venceuEm = maisRecente(venceuEm, r.fim);
    return { situacao: 'vencido', venceuEm, registros: vencidos };
  }
  if (validos.length) return { situacao: 'sem_direito', registros: validos };
  return { situacao: 'sem_cadastro' };
}

function auditar({ hubla, grupos, clientesConcierge, gruposRegras, excecoes, telefonesExtras, tempos, balcao, agora = Date.now() }) {
  const bal = balcao && balcao.jids instanceof Set ? balcao : null;
  const porChave = indicePorTelefone(hubla, agora, telefonesExtras, tempos);
  const regras = gruposRegras || null;
  const exc = excecoes instanceof Map ? excecoes
    : new Map([...(excecoes instanceof Set ? excecoes : [])].map(k => [k, null]));
  const excVale = (k, jid) => {
    if (!k || !exc.has(k)) return false;
    const v = exc.get(k);
    if (v === null) return true;
    return v.some(o => registroDaGrupo({ tipo: 'assinatura', ofertaId: o.ofertaId, produtoId: o.produtoId }, jid, regras));
  };
  const { vale: concierge, vencido: conciergeVencido } = conciergePorChave(clientesConcierge, agora);

  const resumoGrupos = [];
  const ignorados = [];
  const pessoas = new Map();   // chave|situacao → linha do relatório
  const detalhe = [];          // por grupo × pessoa fora do "ativo" (para a remoção)
  for (const g of (grupos || [])) {
    if (grupoIgnorado(g.nome)) { ignorados.push(g.nome); continue; }
    const mapeado = !!(regras && regras.mapeados && regras.mapeados.has(g.jid));
    const ehBalcao = !!(bal && bal.jids.has(g.jid));
    const r = { jid: g.jid, nome: g.nome, mapeado, balcao: ehBalcao || undefined, participantes: 0, ativo: 0, excecao: 0, concierge: 0, vencido: 0, semDireito: 0, semCadastro: 0, admins: 0 };
    if (ehBalcao) { r.verificacaoPendente = 0; r.naoVerificado = 0; }
    for (const m of (g.membros || [])) {
      if (m.conta) continue;                 // números da casa
      r.participantes++;
      if (m.admin) { r.admins++; continue; } // admins ficam fora da conferência
      const k = chaveTelefone(m.telefone);
      const regs = k ? porChave.get(k) : null;
      let s = situacaoNoGrupo(regs, g.jid, regras);
      if (s.situacao !== 'ativo') {
        if (excVale(k, g.jid)) s = { situacao: 'excecao' };
        else if (k && concierge.has(k)) s = { situacao: 'concierge' };
        // Contrato do concierge vencido (titular ou acompanhante) e nada na Hubla:
        // entra como vencido (carência + aviso de renovação), não como sem cadastro.
        else if (k && s.situacao === 'sem_cadastro' && conciergeVencido.has(k)) {
          s = { situacao: 'vencido', venceuEm: conciergeVencido.get(k).venceuEm, registros: [{ produto: 'Travel Concierge' }] };
        }
      }
      // Balcão: o direito pelo cadastro não basta, precisa da verificação aprovada.
      // Fica sem o formulário só cliente do concierge e quem tem, na tela Exceções,
      // a marca "Liberado no Balcão sem verificação" (bal.liberados; inclui ADMIN_EMAILS).
      // Exceção sem a marca (ex.: vitalício concedido) também precisa da verificação
      // (decisão do Davi, 17/11/2026).
      if (ehBalcao && (s.situacao === 'ativo' || s.situacao === 'excecao') && !(k && bal.aprovados.has(k))) {
        if (k && bal.liberados && bal.liberados.has(k)) s = { situacao: 'excecao' };
        else if (k && concierge.has(k)) s = { situacao: 'concierge' };
        else s = Object.assign({}, s,{ situacao: k && bal.pendentes.has(k) ? 'verificacao_pendente' : 'nao_verificado', direito: s.situacao });
      }
      const situacao = s.situacao;
      const campo = { sem_cadastro: 'semCadastro', sem_direito: 'semDireito', verificacao_pendente: 'verificacaoPendente', nao_verificado: 'naoVerificado' }[situacao] || situacao;
      r[campo]++;
      if (situacao === 'ativo') continue;
      const qualquer = (regs || [])[0] || {};
      const nome = nomeProprio(situacao === 'concierge' || s.direito === 'concierge' ? concierge.get(k)
        : (qualquer.nome || (conciergeVencido.get(k) || {}).nome || ''));
      const email = qualquer.email || '';
      const produtos = [...new Set((s.registros || []).map(x => x.produto).filter(Boolean))].sort();
      const diasDesde = s.venceuEm ? Math.floor((agora - new Date(s.venceuEm).getTime()) / DIA) : null;
      detalhe.push({ jid: g.jid, grupo: g.nome, mapeado, telefone: String(m.telefone || ''), chave: k, situacao,
        nome, email, produtos, venceuEm: s.venceuEm || null, diasDesdeVencimento: diasDesde });
      const id = (k || m.telefone) + '|' + situacao;
      const linha = pessoas.get(id) || {
        telefone: String(m.telefone || ''), situacao, grupos: [], nome, email, produtos, venceuEm: s.venceuEm || null, diasDesdeVencimento: diasDesde,
      };
      linha.grupos.push(g.nome);
      if (s.venceuEm && (!linha.venceuEm || new Date(s.venceuEm) > new Date(linha.venceuEm))) {
        linha.venceuEm = s.venceuEm; linha.diasDesdeVencimento = diasDesde;
      }
      for (const p of produtos) if (!linha.produtos.includes(p)) linha.produtos.push(p);
      pessoas.set(id, linha);
    }
    resumoGrupos.push(r);
  }
  resumoGrupos.sort((a, b) => b.participantes - a.participantes);
  const lista = [...pessoas.values()];
  const ordem = { sem_cadastro: 0, vencido: 1, sem_direito: 2, nao_verificado: 3, verificacao_pendente: 4, concierge: 5, excecao: 6 };
  lista.sort((a, b) => (ordem[a.situacao] - ordem[b.situacao]) || (b.grupos.length - a.grupos.length)
    || String(a.nome || a.telefone).localeCompare(String(b.nome || b.telefone), 'pt-BR'));
  for (const l of lista) { l.grupos.sort((a, b) => a.localeCompare(b, 'pt-BR')); l.produtos.sort(); }

  const unicos = { vencido: 0, sem_direito: 0, sem_cadastro: 0, concierge: 0, excecao: 0, nao_verificado: 0, verificacao_pendente: 0 };
  for (const l of lista) unicos[l.situacao]++;
  return {
    geradoEm: new Date(agora).toISOString(),
    hublaAtualizadoEm: (hubla && hubla.atualizadoEm) || null,
    ignorados,
    totais: unicos,
    grupos: resumoGrupos,
    pessoas: lista,
    detalhe,
  };
}

// Direito de cada telefone (chave 55+DDD+8) a um conjunto de grupos, sem
// precisar que a pessoa esteja no grupo (desde 17/11/2026: lista de aprovados do
// Balcão). Mesmas regras do auditar(): oferta ativa que dá o grupo → 'ativo';
// senão exceção que vale no grupo → 'excecao'; senão cliente do concierge →
// 'concierge'; senão a situação de situacaoNoGrupo (vencido, sem_direito,
// sem_cadastro). Basta um dos grupos dar direito. Devolve Map chave →
// { situacao, emails:[e-mails da Hubla com registro ativo nesse telefone] }.
function direitoNosGrupos({ hubla, jids, chaves, clientesConcierge, gruposRegras, excecoes, telefonesExtras, tempos, agora = Date.now() }) {
  const porChave = indicePorTelefone(hubla, agora, telefonesExtras, tempos);
  const regras = gruposRegras || null;
  const exc = excecoes instanceof Map ? excecoes : new Map();
  const excVale = (k, jid) => {
    if (!k || !exc.has(k)) return false;
    const v = exc.get(k);
    if (v === null) return true;
    return v.some(o => registroDaGrupo({ tipo: 'assinatura', ofertaId: o.ofertaId, produtoId: o.produtoId }, jid, regras));
  };
  const concierge = conciergePorChave(clientesConcierge, agora).vale;
  const ordem = ['ativo', 'excecao', 'concierge', 'vencido', 'sem_direito', 'sem_cadastro'];
  const out = new Map();
  for (const k of (chaves || [])) {
    if (!k || out.has(k)) continue;
    const regs = porChave.get(k) || [];
    let melhor = 'sem_cadastro';
    for (const jid of (jids || [])) {
      let s = situacaoNoGrupo(regs, jid, regras).situacao;
      if (s !== 'ativo') { if (excVale(k, jid)) s = 'excecao'; else if (concierge.has(k)) s = 'concierge'; }
      if (ordem.indexOf(s) < ordem.indexOf(melhor)) melhor = s;
      if (melhor === 'ativo') break;
    }
    const emails = [...new Set(regs.filter(r => r.ativo && r.email).map(r => String(r.email).toLowerCase().trim()))];
    out.set(k, { situacao: melhor, emails });
  }
  return out;
}

// Quem o Tico tira, a partir do detalhe da auditoria. Só em grupo com regra de
// grupos (mapeado), só com telefone conhecido (LID sem telefone nunca sai) e:
//   - vencido há pelo menos carenciaDias; ou
//   - sem_direito, se incluirSemDireito (tem assinatura, mas nenhuma oferta dá o grupo); ou
//   - sem_cadastro, se incluirSemCadastro (desde 11/11/2026: o telefone não casa
//     com a Hubla nem com o concierge — quem entrou pelo link sem ser aluno),
//     só depois de esperaSemCadastroH horas desde que o sistema o viu no grupo
//     (vistos = { 'jid|chave': ISO }, ver atualizarVistos).
// Exceção (do painel, dos admins ou por telefone), concierge, admin e número da
// casa nunca saem. Devolve uma linha por pessoa com os grupos de onde sai.
//   - nao_verificado (grupo do Balcão), se balcaoExigirVerificacao, depois de
//     esperaVerificacaoH horas (padrão 0 = na hora) desde que o sistema o viu assim (vistos 'nv|jid|chave').
//     verificacao_pendente nunca sai (a análise é nossa).
function candidatosRemocao(aud, { carenciaDias = 3, incluirSemDireito = false, incluirSemCadastro = false,
  esperaSemCadastroH = 24, balcaoExigirVerificacao = false, esperaVerificacaoH = 0, vistos = null, agora = Date.now() } = {}) {
  const porPessoa = new Map();
  for (const d of ((aud && aud.detalhe) || [])) {
    if (!d.mapeado || !d.chave || !d.telefone) continue;
    let motivo = null, desde = null;
    if (d.situacao === 'vencido') {
      if (d.diasDesdeVencimento === null || d.diasDesdeVencimento < carenciaDias) continue;
      motivo = 'vencido';
    } else if (d.situacao === 'sem_direito' && incluirSemDireito) {
      motivo = 'sem_direito';
    } else if (d.situacao === 'sem_cadastro' && incluirSemCadastro) {
      desde = (vistos && vistos[d.jid + '|' + d.chave]) || null;
      if (!desde || agora - new Date(desde).getTime() < esperaSemCadastroH * 3600e3) continue;
      motivo = 'sem_cadastro';
    } else if (d.situacao === 'nao_verificado' && balcaoExigirVerificacao) {
      desde = (vistos && vistos['nv|' + d.jid + '|' + d.chave]) || null;
      if (!desde || agora - new Date(desde).getTime() < esperaVerificacaoH * 3600e3) continue;
      motivo = 'nao_verificado';
    } else continue;
    const x = porPessoa.get(d.chave) || { chave: d.chave, telefone: d.telefone, nome: d.nome, email: d.email, grupos: [], motivos: [] };
    x.grupos.push({ jid: d.jid, nome: d.grupo, motivo, venceuEm: d.venceuEm, dias: d.diasDesdeVencimento, vistoDesde: desde });
    if (!x.motivos.includes(motivo)) x.motivos.push(motivo);
    porPessoa.set(d.chave, x);
  }
  return [...porPessoa.values()].sort((a, b) => String(a.nome || a.telefone).localeCompare(String(b.nome || b.telefone), 'pt-BR'));
}

// Quando o sistema viu cada pessoa sem cadastro em cada grupo com regra pela
// primeira vez. Mantém a data de quem continua lá; quem saiu some (se voltar,
// a contagem recomeça). Devolve { vistos, mudou }.
function atualizarVistos(aud, antigos, agora = Date.now()) {
  const ant = antigos && typeof antigos === 'object' ? antigos : {};
  const vistos = {};
  for (const d of ((aud && aud.detalhe) || [])) {
    if (!d.mapeado || !d.chave) continue;
    let k;
    if (d.situacao === 'sem_cadastro') k = d.jid + '|' + d.chave;
    else if (d.situacao === 'nao_verificado') k = 'nv|' + d.jid + '|' + d.chave;
    else continue;
    vistos[k] = ant[k] || new Date(agora).toISOString();
  }
  const ka = Object.keys(ant), kn = Object.keys(vistos);
  const mudou = ka.length !== kn.length || kn.some(k => ant[k] !== vistos[k]);
  return { vistos, mudou };
}

module.exports = { auditar, direitoNosGrupos, conciergePorChave, candidatosRemocao, atualizarVistos, chaveTelefone, chavesDaAssinatura, grupoIgnorado, GRUPOS_IGNORADOS };
