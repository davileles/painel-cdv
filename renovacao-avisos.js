// renovacao-avisos.js — avisos de renovação no privado do WhatsApp (desde 28/12/2026).
// Quem está com a assinatura vencida e ainda na carência da remoção pelo Tico
// (grupos-remocao.json → carenciaDias) recebe UMA mensagem por dia com o link de
// pagamento e, quando sai dos grupos por vencimento, mais uma dizendo como voltar.
//
// Só funções PURAS: sem rede e sem GitHub. Quem lê os grupos, grava o estado
// (renovacao-avisos.json, repo PRIVADO de dados: tem telefone e nome) e chama o
// baileys-server é o index.js (bloco "Avisos de renovação").
// Teste: node scripts/teste-renovacao-avisos.js
//
// Entrada principal: o `detalhe` de auditar() (hubla-grupos-auditoria.js), uma
// linha por grupo × pessoa, com situacao, mapeado, chave, telefone, venceuEm.
// Dias contados pelo CALENDÁRIO de São Paulo (-03:00 fixo): venceu em 25/12 a
// qualquer hora → 26/12 é o dia 1, 28/12 é o dia 3.
//
// CommonJS.
const LINK_PADRAO = 'https://pay.hubla.com.br/d5XDuFTjQtmrWJlN5CP1';
const DIA = 86400000;
const HORA = 3600000;
const FUSO = 3 * HORA;          // São Paulo = UTC-3, sem horário de verão
const MODOS = ['off', 'sombra', 'on'];
const MAX_FALHAS = 3;           // por aviso (dia) de cada pessoa
const MAX_HISTORICO = 200;
const GUARDA_DIAS = 60;         // enviados: vencimentos mais antigos que isso saem

// ── Configuração ─────────────────────────────────────────────────────────────
function configPadrao() {
  return { modo: 'sombra', link: LINK_PADRAO, limiteDia: 10, janelaIni: 9, janelaFim: 20,
    avisarRemocao: true, seguraRemocaoH: 3, horaLimiteSegura: 14, porCiclo: 2 };
}
// Aplica sobre `c` só os campos editáveis e válidos de `p` (o resto fica como estava).
function aplicarConfig(c, p) {
  if (!p || typeof p !== 'object') return c;
  if (MODOS.includes(p.modo)) c.modo = p.modo;
  if (typeof p.link === 'string') {
    const l = p.link.trim();
    if (/^https:\/\/\S+$/.test(l) && l.length <= 300) c.link = l;
  }
  if (typeof p.limiteDia === 'number' || (typeof p.limiteDia === 'string' && p.limiteDia.trim())) {
    const n = Number(p.limiteDia);
    if (Number.isInteger(n) && n >= 1 && n <= 50) c.limiteDia = n;
  }
  if (typeof p.avisarRemocao === 'boolean') c.avisarRemocao = p.avisarRemocao;
  return c;
}
function normalizarConfig(parcial, atual) {
  return aplicarConfig(aplicarConfig(configPadrao(), atual), parcial);
}

// ── Datas em São Paulo ───────────────────────────────────────────────────────
function ms(v) {
  if (v === null || v === undefined || v === '') return NaN;
  return new Date(v).getTime();
}
function diaSP(t) { return new Date(t - FUSO).toISOString().slice(0, 10); }
function horaSP(t) { return new Date(t - FUSO).getUTCHours(); }
function diaMesSP(t) { const d = diaSP(t); return d.slice(8, 10) + '/' + d.slice(5, 7); }
function diasCorridosSP(deIso, agoraMs) {
  const de = ms(deIso);
  if (!Number.isFinite(de)) return null;
  return Math.floor((agoraMs - FUSO) / DIA) - Math.floor((de - FUSO) / DIA);
}

// ── Quem recebe ──────────────────────────────────────────────────────────────
// Contrato do concierge vencido e mais nada: o link é o do Clube, então não serve.
function ehSoConcierge(produtos) {
  const l = (Array.isArray(produtos) ? produtos : []).filter(Boolean);
  return l.length > 0 && l.every(p => String(p).trim() === 'Travel Concierge');
}
// Identifica a pessoa NESTE vencimento (renovou e venceu de novo = outro ref).
function refDe(chave, venceuEm) {
  const t = ms(venceuEm);
  return chave && Number.isFinite(t) ? chave + '|' + diaSP(t) : null;
}
function candidatosAviso(aud, { carenciaDias = 3, agora = Date.now() } = {}) {
  const porPessoa = new Map();
  for (const d of ((aud && aud.detalhe) || [])) {
    if (!d || d.situacao !== 'vencido' || !d.mapeado || !d.chave || !d.telefone) continue;
    if (!Number.isFinite(ms(d.venceuEm)) || ehSoConcierge(d.produtos)) continue;
    const x = porPessoa.get(d.chave) || { chave: d.chave, telefone: String(d.telefone), nome: d.nome || '', venceuEm: d.venceuEm, produtos: [], grupos: 0 };
    x.grupos++;
    if (!x.nome && d.nome) x.nome = d.nome;
    if (ms(d.venceuEm) > ms(x.venceuEm)) x.venceuEm = d.venceuEm;
    for (const p of (d.produtos || [])) if (p && !x.produtos.includes(p)) x.produtos.push(p);
    porPessoa.set(d.chave, x);
  }
  const out = [];
  for (const x of porPessoa.values()) {
    const dia = diasCorridosSP(x.venceuEm, agora);
    if (!(dia >= 1 && dia <= carenciaDias)) continue;
    const ultimoDia = dia === carenciaDias;
    out.push({ chave: x.chave, telefone: x.telefone, nome: x.nome, venceuEm: x.venceuEm, dia, ultimoDia,
      tipo: ultimoDia ? 'ultimoDia' : dia === 1 ? 'dia1' : 'meio',
      produtos: x.produtos.sort(), grupos: x.grupos, ref: refDe(x.chave, x.venceuEm) });
  }
  return out.sort((a, b) => (Number(b.ultimoDia) - Number(a.ultimoDia)) || (b.dia - a.dia)
    || String(a.nome || a.telefone).localeCompare(String(b.nome || b.telefone), 'pt-BR'));
}

// ── Textos (corridos, sem emoji e sem negrito) ───────────────────────────────
function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  if (!/^\p{L}[\p{L}'’-]*$/u.test(p)) return ''; // telefone, e-mail ou símbolo não é nome
  return p.charAt(0).toLocaleUpperCase('pt-BR') + p.slice(1).toLocaleLowerCase('pt-BR');
}
function textoAviso(tipo, { nome, link, venceuEm, carenciaDias = 3 } = {}) {
  const pn = primeiroNome(nome);
  const url = link || LINK_PADRAO;
  const t = ms(venceuEm);
  const data = Number.isFinite(t) ? diaMesSP(t) : '';
  const dataFim = Number.isFinite(t) ? diaMesSP(t + carenciaDias * DIA) : '';
  // Com nome: "Fulano, passando…"; sem nome a frase começa direto: "Passando…".
  const abre = frase => (pn ? pn + ', ' + frase : frase.charAt(0).toUpperCase() + frase.slice(1));
  if (tipo === 'dia1') {
    return `Oi, ${pn ? pn + ', ' : ''}tudo bem? Aqui é o Tico, do Clube do Viajante. Sua assinatura venceu no dia ${data} e a renovação ainda não apareceu aqui. Para não perder o acesso aos grupos, é só renovar por este link: ${url}`
      + '\n\nSe você já renovou, pode desconsiderar esta mensagem.';
  }
  if (tipo === 'meio') {
    return abre(`passando para lembrar que sua assinatura do Clube do Viajante segue vencida. Seu acesso aos grupos fica garantido até o dia ${dataFim}. O link para renovar é este: ${url}`);
  }
  if (tipo === 'ultimoDia') {
    return abre(`hoje é o último dia do seu acesso aos grupos do Clube do Viajante. Renovando hoje você continua em todos eles, sem precisar entrar de novo: ${url}`)
      + '\n\nQualquer dúvida é só responder aqui.';
  }
  if (tipo === 'removido') {
    return abre(`sua assinatura do Clube do Viajante venceu no dia ${data} e hoje seu acesso aos grupos foi encerrado. Para voltar, é só fazer um novo pagamento por este link: ${url}`)
      + '\n\nAssim que o pagamento for confirmado, eu te mando aqui o caminho para entrar nos grupos de novo.';
  }
  throw new Error('tipo de aviso desconhecido: ' + tipo);
}
// Exemplos para a tela do gestor (nome e datas fictícios).
function modelosDeTexto(config, carenciaDias = 3, agora = Date.now()) {
  const link = (config && config.link) || LINK_PADRAO;
  const base = { nome: 'Fulano', link, carenciaDias };
  const venceu = dias => new Date(agora - dias * DIA).toISOString();
  return {
    dia1: textoAviso('dia1', { ...base, venceuEm: venceu(1) }),
    meio: textoAviso('meio', { ...base, venceuEm: venceu(2) }),
    ultimoDia: textoAviso('ultimoDia', { ...base, venceuEm: venceu(carenciaDias) }),
    removido: textoAviso('removido', { ...base, venceuEm: venceu(carenciaDias) }),
  };
}

// ── Estado (renovacao-avisos.json) ───────────────────────────────────────────
function estadoVazio() {
  return { config: configPadrao(), enviados: {}, hoje: { dia: '', enviados: 0, falhas: 0 }, historico: [], atualizadoEm: null };
}
const objeto = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const inteiro = v => (Number.isInteger(v) && v > 0 ? v : 0);
function normalizarRegistro(r) {
  const x = objeto(r);
  return { nome: x.nome || '', telefone: String(x.telefone || ''), venceuEm: x.venceuEm || null, dias: objeto(x.dias),
    ultimoDiaEm: x.ultimoDiaEm || null, removidoEm: x.removidoEm || null, falhas: objeto(x.falhas), ultimaFalha: x.ultimaFalha || null };
}
function normalizarEstado(bruto) {
  const b = objeto(bruto), e = estadoVazio();
  e.config = normalizarConfig(null, b.config);
  for (const [ref, r] of Object.entries(objeto(b.enviados))) e.enviados[ref] = normalizarRegistro(r);
  const h = objeto(b.hoje);
  e.hoje = { dia: typeof h.dia === 'string' ? h.dia : '', enviados: inteiro(h.enviados), falhas: inteiro(h.falhas) };
  e.historico = (Array.isArray(b.historico) ? b.historico : []).filter(x => x && typeof x === 'object');
  e.atualizadoEm = b.atualizadoEm || null;
  return e;
}
function virarODia(estado, agora = Date.now()) {
  const dia = diaSP(agora);
  if (estado.hoje.dia !== dia) estado.hoje = { dia, enviados: 0, falhas: 0 };
  return estado;
}
function podar(estado, agora = Date.now()) {
  for (const [ref, r] of Object.entries(estado.enviados)) {
    const t = ms(r.venceuEm);
    if (!Number.isFinite(t) || agora - t > GUARDA_DIAS * DIA) delete estado.enviados[ref];
  }
  estado.historico = estado.historico.slice().sort((a, b) => String(b.em || '').localeCompare(String(a.em || ''))).slice(0, MAX_HISTORICO);
  return estado;
}
// Marca em cada candidato se o aviso de HOJE já saiu, falhou de vez ou falta enviar.
function pendentes(estado, candidatos) {
  const todos = (candidatos || []).map(c => {
    const r = estado.enviados[c.ref], k = String(c.dia);
    const enviadoEm = (r && r.dias[k]) || null;
    const falhas = (r && r.falhas[k]) || 0;
    return Object.assign({}, c, { situacao: enviadoEm ? 'enviado_hoje' : falhas >= MAX_FALHAS ? 'falhou' : 'a_enviar', enviadoEm });
  });
  return { todos, aEnviar: todos.filter(c => c.situacao === 'a_enviar') };
}
// Registra uma tentativa. A mensagem de remoção (tipo 'removido') entra no
// histórico, mas não mexe em `hoje` (não conta no limiteDia).
function marcarEnvio(estado, cand, { ok, erro = null, conta = null, agora = Date.now(), tipo } = {}) {
  const em = new Date(agora).toISOString();
  const t = tipo || cand.tipo;
  const removido = t === 'removido';
  const ref = cand.ref || refDe(cand.chave, cand.venceuEm);
  const r = estado.enviados[ref] = normalizarRegistro(estado.enviados[ref]);
  if (cand.nome) r.nome = cand.nome;
  if (cand.telefone) r.telefone = String(cand.telefone);
  r.venceuEm = cand.venceuEm || r.venceuEm;
  const k = removido ? 'removido' : String(cand.dia);
  if (ok) {
    if (removido) r.removidoEm = em;
    else { r.dias[k] = em; if (cand.ultimoDia) r.ultimoDiaEm = em; }
  } else {
    r.falhas[k] = (r.falhas[k] || 0) + 1;
    r.ultimaFalha = { em, erro: String(erro || 'falha').slice(0, 300) };
  }
  if (!removido) { virarODia(estado, agora); if (ok) estado.hoje.enviados++; else estado.hoje.falhas++; }
  estado.historico.unshift({ em, telefone: String(cand.telefone || ''), nome: cand.nome || '', tipo: t, dia: removido ? null : cand.dia,
    ok: !!ok, erro: ok ? null : String(erro || 'falha').slice(0, 300), conta: conta || null });
  estado.historico = estado.historico.slice(0, MAX_HISTORICO);
  return estado;
}

// ── Remoção pelo Tico ────────────────────────────────────────────────────────
// Segura a remoção por algumas horas, só no último dia de calendário da carência,
// para a pessoa receber antes o aviso "hoje é o último dia". Se o aviso não sair
// até horaLimiteSegura (ou falhar 3 vezes), a remoção segue como sempre.
function seguraRemocao(estado, { chave, venceuEm, produtos } = {}, { carenciaDias = 3, agora = Date.now() } = {}) {
  const c = estado.config;
  if (c.modo !== 'on' || !(carenciaDias >= 1) || ehSoConcierge(produtos)) return false;
  const ref = refDe(chave, venceuEm);
  if (!ref || diasCorridosSP(venceuEm, agora) !== carenciaDias) return false;
  const r = estado.enviados[ref];
  if (r && r.ultimoDiaEm) return agora - ms(r.ultimoDiaEm) < c.seguraRemocaoH * HORA;
  if (((r && r.falhas[String(carenciaDias)]) || 0) >= MAX_FALHAS) return false;
  return horaSP(agora) < c.horaLimiteSegura;
}
function deveAvisarRemocao(estado, { chave, venceuEm, produtos } = {}) {
  const c = estado.config, ref = refDe(chave, venceuEm);
  if (c.modo !== 'on' || !c.avisarRemocao || !ref || ehSoConcierge(produtos)) return false;
  return !(estado.enviados[ref] && estado.enviados[ref].removidoEm);
}

module.exports = {
  LINK_PADRAO, configPadrao, normalizarConfig, diaSP, horaSP, diasCorridosSP, ehSoConcierge, refDe, candidatosAviso,
  textoAviso, modelosDeTexto, estadoVazio, normalizarEstado, virarODia, podar, pendentes, marcarEnvio, seguraRemocao, deveAvisarRemocao,
};
