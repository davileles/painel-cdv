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

// Retirada manual (17/12/2026, POST /hubla/grupos-remocao/manual): em que grupos
// do clube o contato está e de quais o Tico pode tirá-lo. `bruto` = leitura dos
// grupos (coletarGruposCdv). Considera todos os grupos fora dos ignorados, com ou
// sem regra de grupos. Número da casa (principal, ticos, campanhas) é recusado;
// grupo em que a pessoa é admin aparece com podeRemover:false.
function gruposDoContato(bruto, telefone) {
  let tel = String(telefone || '').replace(/\D/g, '');
  if (tel.length === 10 || tel.length === 11) tel = '55' + tel;
  const chave = chaveTelefone(tel);
  if (!chave || tel.length < 12 || tel.length > 15) return { ok: false, erro: 'telefone inválido: informe com DDD (ex.: 55 31 99999-8888)' };
  const b = bruto || {};
  const casa = new Set((b.contas || []).map(chaveTelefone).filter(Boolean));
  for (const g of (b.grupos || [])) for (const m of (g.membros || [])) if (m && m.conta) { const k = chaveTelefone(m.telefone); if (k) casa.add(k); }
  if (casa.has(chave)) return { ok: false, casa: true, telefone: tel, chave, erro: 'esse número é da casa (principal, tico ou conta de campanha) e não sai dos grupos' };
  const grupos = [];
  for (const g of (b.grupos || [])) {
    if (!g || grupoIgnorado(g.nome)) continue;
    const m = (g.membros || []).find(x => x && chaveTelefone(x.telefone) === chave);
    if (!m) continue;
    const it = { jid: g.jid, nome: g.nome || g.jid, admin: !!m.admin, telefone: m.telefone, podeRemover: !m.admin };
    if (m.admin) it.motivo = 'é admin do grupo, tire o admin antes na aba Grupos';
    grupos.push(it);
  }
  grupos.sort((x, y) => String(x.nome).localeCompare(String(y.nome), 'pt-BR'));
  return { ok: true, telefone: tel, chave, grupos };
}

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
  for (const { reg, chaves } of registrosHubla(hubla, agora, tempos)) for (const k of chaves) add(k, reg);
  return porChave;
}
// Registros da Hubla (assinaturas e acessos), cada um com as chaves de telefone
// do próprio cadastro (sem os Ajustes; acesso sem telefone vem com [null]). Base de indicePorTelefone e, desde
// 17/12/2026, de entradasRetiradas (que precisa também de quem não tem telefone).
// Campos extras (inicio, fimAtivo, renova, vitalicio, telefone) não mudam a
// conta dos grupos; servem à visão "Entradas e retiradas".
function registrosHubla(hubla, agora, tempos) {
  const out = [];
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
      oferta: a.ofertaNome, nome: a.nome, email: a.email, ativo, fim, conta,
      inicio: a.inicio || a.primeiraAtivacao || a.ativadaEm || a.criadaEm || null,
      fimAtivo: ativo && sit !== 'vitalicio' ? (cs.fim || null) : null,
      vitalicio: sit === 'vitalicio',
      // Renovação automática ligada (mesma leitura de calcularSituacao: "canceled" = desligada).
      renova: ativo && a.renovacaoAutomatica === true && String(a.status || '').toLowerCase() !== 'canceled',
      telefone: a.telefone || (Array.isArray(a.telefones) ? a.telefones[0] : '') || '' };
    out.push({ reg, chaves: chavesDaAssinatura(a) });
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
      const k = chaveTelefone(m.telefone);
      // Acesso sem fatura: início = entrouEm (data de entrada no produto, lida da
      // lista de membros); fim = removidoEm futuro (sem ele, sem prazo).
      const fimAtivo = ativo && !m.vitalicio && m.removidoEm && new Date(m.removidoEm).getTime() > agora ? m.removidoEm : null;
      out.push({ reg: { tipo: 'acesso', produtoId: pid, ofertaId: (oa && oa.ofertaId) || null, produto: p.nome,
        oferta: (oa && oa.ofertaNome) || undefined, nome: m.nome, email, ativo, fim, conta: true,
        inicio: m.entrouEm || null, fimAtivo, vitalicio: ativo && (!!m.vitalicio || !fimAtivo), renova: false,
        telefone: m.telefone || '' },
        // [null] quando o acesso não tem telefone: como antes, os telefones dos
        // Ajustes do e-mail ainda valem para ele (indicePorTelefone → add).
        chaves: [k] });
    }
  }
  return out;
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

// ── Entradas e retiradas (desde 17/12/2026) ─────────────────────────────────
// Visão "Entradas e retiradas" da aba Assinaturas do gestor. SÓ LEITURA: não
// inclui nem remove ninguém. Olha o lado contrário de auditar(): quem TEM
// direito aos grupos com regra (mapeados) e se está neles.
// Entrada: mesmos insumos de auditar() e mais
//   - opcionais: Set(jid) dos grupos que a pessoa escolhe (grupos de emissões por
//     estado: o Premium dá todos, mas cada um entra só nos estados que quiser).
//     Faltar só nesses não é "faltando".
//   - excecoesInfo (opcional): Map chave → { nome, fim } das exceções, para dar
//     nome e validade a quem só existe como exceção.
//   - diasEntrada (janela das compras recentes), diasVencer (aviso de vencimento).
// Regras de direito por grupo: as de direitoNosGrupos (oferta ativa que dá o
// grupo → 'ativo'; senão exceção que vale no grupo → 'excecao'; senão cliente do
// concierge → 'concierge'). Balcão: com direito, só conta se a verificação está
// aprovada (ou liberado na exceção, ou concierge); senão o grupo vem marcado
// balcao:'pendente'|'nao_enviada' e não conta como faltando.
// Pessoa = registros que dividem e-mail ou chave de telefone (uma linha por
// pessoa; está no grupo se qualquer chave dela está). Presença conta todos os
// membros do grupo (admins e números da casa também "estão").
function entradasRetiradas({ hubla, grupos, clientesConcierge, gruposRegras, excecoes, excecoesInfo, telefonesExtras, tempos, balcao,
  opcionais, diasEntrada = 14, diasVencer = 7, agora = Date.now() } = {}) {
  const regras = gruposRegras || { mapeados: new Set(), porOferta: new Map(), porProduto: new Map() };
  const opc = opcionais instanceof Set ? opcionais : new Set();
  const bal = balcao && balcao.jids instanceof Set ? balcao : null;
  const extras = telefonesExtras instanceof Map ? telefonesExtras : new Map();
  const exc = excecoes instanceof Map ? excecoes
    : new Map([...(excecoes instanceof Set ? excecoes : [])].map(k => [k, null]));
  const excInfo = excecoesInfo instanceof Map ? excecoesInfo : new Map();
  const excVale = (k, jid) => {
    if (!k || !exc.has(k)) return false;
    const v = exc.get(k);
    if (v === null) return true;
    return v.some(o => registroDaGrupo({ tipo: 'assinatura', ofertaId: o.ofertaId, produtoId: o.produtoId }, jid, regras));
  };
  const { vale: concierge } = conciergePorChave(clientesConcierge, agora);
  // Fim do contrato do concierge por chave (o mais longo) e telefone/nome para exibir.
  const conciergeInfo = new Map();
  for (const cl of (Array.isArray(clientesConcierge) ? clientesConcierge : [])) {
    const k = chaveTelefone(cl && cl.tel);
    if (!k || !concierge.has(k)) continue;
    const f = fimContratoMs(cl);
    const ant = conciergeInfo.get(k);
    const fimIso = f === null ? null : new Date(f).toISOString();
    if (!ant) conciergeInfo.set(k, { nome: cl.nome || '', telefone: String(cl.tel || ''), fim: fimIso });
    else if (ant.fim && (fimIso === null || new Date(fimIso) > new Date(ant.fim))) ant.fim = fimIso;
  }

  // Grupos conferidos: com regra salva, fora dos ignorados. Presença por chave.
  const alvo = (grupos || []).filter(g => g && !grupoIgnorado(g.nome) && regras.mapeados && regras.mapeados.has(g.jid));
  const presenca = new Map();
  for (const g of alvo) {
    const s = new Set();
    for (const m of (g.membros || [])) { const k = chaveTelefone(m && m.telefone); if (k) s.add(k); }
    presenca.set(g.jid, s);
  }

  // Pessoas: união por e-mail e por chave de telefone.
  const pai = new Map();
  const raiz = x => { let r = x; while (pai.get(r) !== r) r = pai.get(r); let y = x; while (pai.get(y) !== r) { const n = pai.get(y); pai.set(y, r); y = n; } return r; };
  const no = x => { if (!pai.has(x)) pai.set(x, x); return x; };
  const unir = (a, b) => { const ra = raiz(no(a)), rb = raiz(no(b)); if (ra !== rb) pai.set(rb, ra); };
  const itens = []; // { reg, nos:[ids], chaves:[...] }
  const emailN = e => String(e || '').toLowerCase().trim();
  for (const { reg, chaves } of registrosHubla(hubla, agora, tempos)) {
    if (!reg.conta) continue;
    const ks = chaves.filter(Boolean);
    const e = emailN(reg.email);
    for (const t of (e ? (extras.get(e) || []) : [])) { const k2 = chaveTelefone(t); if (k2 && !ks.includes(k2)) ks.push(k2); }
    const nos = [...(e ? ['e:' + e] : []), ...ks.map(k => 'k:' + k)];
    if (!nos.length) continue;
    nos.forEach(no);
    for (let i = 1; i < nos.length; i++) unir(nos[0], nos[i]);
    itens.push({ reg, nos, chaves: ks });
  }
  // Quem só existe como exceção ou concierge também é pessoa (pela chave).
  for (const k of exc.keys()) if (k) no('k:' + k);
  for (const k of concierge.keys()) no('k:' + k);
  const porRaiz = new Map();
  const pessoa = r => {
    let p = porRaiz.get(r);
    if (!p) { p = { regs: [], chaves: new Set(), emails: new Set() }; porRaiz.set(r, p); }
    return p;
  };
  for (const it of itens) {
    const p = pessoa(raiz(it.nos[0]));
    p.regs.push(it.reg);
    it.chaves.forEach(k => p.chaves.add(k));
    const e = emailN(it.reg.email); if (e) p.emails.add(e);
  }
  for (const id of pai.keys()) if (id.startsWith('k:')) pessoa(raiz(id)).chaves.add(id.slice(2));

  const t = v => (v ? new Date(v).getTime() : NaN);
  const iniJanela = agora - diasEntrada * DIA;
  const ordemDir = ['ativo', 'excecao', 'concierge'];
  const entradas = [], faltando = [], aVencer = [];
  let faltandoSoOpcionais = 0, semTelefone = 0, balcaoSemVerificacao = 0;

  for (const p of porRaiz.values()) {
    const chaves = [...p.chaves];
    const ehConcierge = chaves.find(k => concierge.has(k)) || null;
    const ehExcecao = chaves.find(k => exc.has(k)) || null;
    const ativos = p.regs.filter(r => r.ativo);
    // Direito em cada grupo com regra.
    const linhasGrupos = [];
    let melhorDir = null;
    for (const g of alvo) {
      let s = situacaoNoGrupo(p.regs, g.jid, regras).situacao;
      if (s !== 'ativo') {
        if (chaves.some(k => excVale(k, g.jid))) s = 'excecao';
        else if (ehConcierge) s = 'concierge';
      }
      if (!ordemDir.includes(s)) continue;
      const esta = chaves.length ? chaves.some(k => presenca.get(g.jid).has(k)) : null;
      const item = { jid: g.jid, nome: g.nome, esta, opcional: opc.has(g.jid), direito: s };
      if (bal && bal.jids.has(g.jid) && s !== 'concierge') {
        const ok = chaves.some(k => bal.aprovados.has(k) || (bal.liberados && bal.liberados.has(k)));
        if (!ok) item.balcao = chaves.some(k => bal.pendentes.has(k)) ? 'pendente' : 'nao_enviada';
      }
      if (!melhorDir || ordemDir.indexOf(s) < ordemDir.indexOf(melhorDir)) melhorDir = s;
      linhasGrupos.push(item);
    }
    if (!linhasGrupos.length) continue; // sem direito a nenhum grupo com regra
    linhasGrupos.sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
    const temTel = chaves.length > 0;
    const faltamG = temTel ? linhasGrupos.filter(g => !g.esta && !g.opcional && !g.balcao) : [];
    const faltam = faltamG.map(g => g.nome);
    const faltamOpcionais = temTel ? linhasGrupos.filter(g => !g.esta && g.opcional && !g.balcao).map(g => g.nome) : [];
    if (temTel && linhasGrupos.some(g => g.balcao && !g.esta)) balcaoSemVerificacao++;

    // Identificação para a tela.
    const comNome = p.regs.find(r => r.nome);
    const ci = ehConcierge ? conciergeInfo.get(ehConcierge) : null;
    const ei = ehExcecao ? excInfo.get(ehExcecao) : null;
    const nome = nomeProprio((comNome && comNome.nome) || (ei && ei.nome) || (ci && ci.nome) || '');
    const email = [...p.emails][0] || '';
    const regTel = p.regs.find(r => r.telefone && chaveTelefone(r.telefone));
    let telefone = String((regTel && regTel.telefone) || (ci && ci.telefone) || '').replace(/\D/g, '');
    if (!telefone && chaves.length) telefone = chaves[0];
    if (telefone.length === 10 || telefone.length === 11) telefone = '55' + telefone;
    const base = { nome, email, telefone, chaves, semTelefone: !temTel || undefined, grupos: linhasGrupos, faltam, faltamOpcionais,
      emTodos: temTel && faltam.length === 0 };

    // Entrada: assinatura/acesso ATIVO que dá algum grupo com regra e começou na
    // janela. Renovação de quem já tinha o mesmo produto ativo antes (ou que
    // venceu há até 3 dias) não conta; compra depois de um intervalo = retorno.
    const daGrupo = r => alvo.some(g => registroDaGrupo(r, g.jid, regras));
    let entrada = null;
    for (const r of ativos) {
      const ini = t(r.inicio);
      if (!Number.isFinite(ini) || ini < iniJanela || ini > agora + DIA || !daGrupo(r)) continue;
      const antes = p.regs.filter(o => o !== r && String(o.produtoId || '') === String(r.produtoId || '') && Number.isFinite(t(o.inicio)) && t(o.inicio) < ini);
      const renovacao = antes.some(o => t(o.inicio) < iniJanela && (o.ativo || (o.fim && t(o.fim) >= ini - 3 * DIA)));
      if (renovacao) continue;
      if (!entrada || ini > t(entrada.r.inicio)) entrada = { r, retorno: antes.length > 0 };
    }
    if (entrada) {
      const r = entrada.r;
      entradas.push(Object.assign({}, base, { oferta: r.oferta || r.produto || '', produto: r.produto || '', inicio: r.inicio,
        dias: Math.max(0, Math.floor((agora - t(r.inicio)) / DIA)), retorno: entrada.retorno || undefined }));
    } else if (!temTel) {
      semTelefone++;
    } else if (faltam.length) {
      // Por que tem direito (o melhor entre os grupos que faltam) e até quando.
      const dir = faltamG.map(g => g.direito)
        .sort((a, b) => ordemDir.indexOf(a) - ordemDir.indexOf(b))[0];
      let fim = null, oferta = '';
      if (dir === 'ativo') {
        const dao = ativos.filter(r => faltamG.some(g => registroDaGrupo(r, g.jid, regras)));
        const semFim = dao.find(r => !r.fimAtivo);
        const maisLongo = dao.filter(r => r.fimAtivo).sort((a, b) => t(b.fimAtivo) - t(a.fimAtivo))[0];
        const ref = semFim || maisLongo || dao[0];
        fim = semFim ? null : (maisLongo ? maisLongo.fimAtivo : null);
        oferta = ref ? (ref.oferta || ref.produto || '') : '';
      } else if (dir === 'excecao') fim = (ei && ei.fim) || null;
      else if (dir === 'concierge') fim = (ci && ci.fim) || null;
      faltando.push(Object.assign({}, base, { direitoPor: dir, oferta, fim }));
    } else if (faltamOpcionais.length) faltandoSoOpcionais++;

    // A vencer: está em algum grupo com regra pelo direito ativo, que acaba em até
    // diasVencer dias, sem renovação automática e sem exceção/concierge que segure.
    const dentro = linhasGrupos.filter(g => g.esta && g.direito === 'ativo');
    if (dentro.length && !ehConcierge && !chaves.some(k => dentro.some(g => excVale(k, g.jid)))) {
      const dao = ativos.filter(r => dentro.some(g => registroDaGrupo(r, g.jid, regras)));
      if (dao.length && !dao.some(r => r.renova || !r.fimAtivo)) {
        const ult = dao.slice().sort((a, b) => t(b.fimAtivo) - t(a.fimAtivo))[0];
        const fimMs = t(ult.fimAtivo);
        if (fimMs >= agora - DIA && fimMs <= agora + diasVencer * DIA) {
          aVencer.push({ nome, email, telefone, oferta: ult.oferta || ult.produto || '', fim: ult.fimAtivo,
            diasRestantes: Math.max(0, Math.ceil((fimMs - agora) / DIA)), grupos: dentro.map(g => g.nome) });
        }
      }
    }
  }

  const porNome = (a, b) => String(a.nome || a.telefone).localeCompare(String(b.nome || b.telefone), 'pt-BR');
  entradas.sort((a, b) => (t(b.inicio) - t(a.inicio)) || porNome(a, b));
  faltando.sort((a, b) => (b.faltam.length - a.faltam.length) || porNome(a, b));
  aVencer.sort((a, b) => (t(a.fim) - t(b.fim)) || porNome(a, b));
  return {
    geradoEm: new Date(agora).toISOString(),
    hublaAtualizadoEm: (hubla && hubla.atualizadoEm) || null,
    diasEntrada, diasVencer,
    grupos: alvo.map(g => ({ jid: g.jid, nome: g.nome, opcional: opc.has(g.jid) || undefined, balcao: (bal && bal.jids.has(g.jid)) || undefined })),
    entradas, faltando, aVencer,
    totais: {
      entradas: entradas.length,
      entradasIncompletas: entradas.filter(e => !e.emTodos).length,
      faltando: faltando.length,
      faltandoSoOpcionais,
      aVencer: aVencer.length,
      semTelefone,
      balcaoSemVerificacao,
    },
  };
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

module.exports = { auditar, direitoNosGrupos, entradasRetiradas, conciergePorChave, candidatosRemocao, atualizarVistos, chaveTelefone, chavesDaAssinatura, grupoIgnorado, gruposDoContato, GRUPOS_IGNORADOS };
