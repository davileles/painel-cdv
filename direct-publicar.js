// ── Publicação do feed pelo Direct Bot (direct-publicar.js, desde 23/12/2026) ──
// O post do feed (Conteúdo 10x) leva o campo `publicar` e esta rotina manda a ordem ao Direct Bot a cada
// 5 minutos; quem publica no Instagram, na hora, é o bot (API oficial da Meta):
//   publicar: { via: "bot", tipo: "reels" | "carrossel" | "imagem", arquivos: [{ nome, sha256, bytes }],
//               capa: { nome, sha256, bytes }, ia: true }     (capa só em Reels; capa e ia são opcionais)
// Só vai post com via "bot" e status Agendado. Dia = id do post; hora = `horario`, de São Paulo (-03:00).
// Volta para o post, em `publicar`: hash, enviadaEm, situacao, faltam (arquivos que o bot não recebeu), erro,
// mediaId, link e publicadoEm. Publicou: status Postado e postadoEm.
// Definição inválida → publicar.erro (motivo em português) e publicar.erroHash. Bot fora do ar não mexe no post.
// O post saiu das condições, mudou de dia ou sumiu → a ordem é cancelada no bot, antes de qualquer envio.
//
// Reels de teste (desde 29/12/2026): 3 versões que saem antes, só para quem não segue. Em vez de `arquivos` e `capa`:
//   publicar: { via: "bot", tipo: "reels", ia, teste: { estrategia: "MANUAL", publicarEm: "AAAA-MM-DDTHH:MM:00-03:00",
//               intervaloMin: 10, versoes: [{ id: "A", gancho, video: {nome,sha256,bytes}, capa: {...} }, B, C] } }
// Cada versão é uma ordem própria no bot (ref "<id>.A", "<id>.B", "<id>.C"). Com `teste`, a ordem normal do post NUNCA é
// enviada, e o post não vira Postado sozinho: liberar a vencedora para os seguidores é à mão, no app do Instagram.
// Volta em cada versão: situacao, faltam, erro, mediaId, link, publicadoEm, hash e numeros. Em `publicar`: enviadaEm,
// faltam, erro e a situacao do conjunto (aguardando, na-fila, em-teste ou a da primeira que não saiu).
//
// Teste em duas rodadas: em vez de `publicarEm` e `versoes`, o teste leva
//   rodadas: [{ variavel: "titulo", publicarEm, versoes: [A, B, C?] },
//             { variavel: "fundo", publicarEm, aposHoras: 4, versoesPorVencedora: { A: [{ id: "A1", fundo, video, capa }, A2], B: [B1, B2], ... } }]
// Todas as ordens vão de uma vez (refs "<id>.A1" etc. na rodada 2). A rodada 2 fica em `reserva` no bot, que decide sozinho
// o título vencedor, solta as duas dele e dá as outras por `descartada`. Volta em rodadas[0]: vencedora e decisao.
// `aposHoras` é a idade da leitura que decide a rodada 1; `publicarEm` da rodada 2, a hora em que ela sai (se a decisão
// atrasar, sai depois). Sem ele, a hora prevista é a da rodada 1 mais aposHoras. O calendário usa 12:00 e 17:30.
//
// Rotas (X-CDV-Op): POST /redes/direct/publicar/sincronizar (roda agora) e
//                   GET  /redes/direct/publicar/situacao (última rodada).
// DIRECT_PUBLICAR_AUTO=false desliga só a rodada automática. Texto, token e chave nunca vão para o log.

const crypto = require('crypto');
const { chamarBot, botConfigurado, CONTAS } = require('./direct-bot');

const INTERVALO_MS = 5 * 60 * 1000;
const PRIMEIRA_MS = 90 * 1000;   // depois da primeira rodada das palavras (60 s)
const TENTATIVAS = 5;
const MB = 1024 * 1024;
const RE_REF = /^(\d{4}-\d{2}-\d{2})(-\d+)?$/;
const RE_NOME = /^\w[\w.-]{0,75}\.(jpe?g|mp4|mov)$/i;
const QUANTOS = { reels: [1, 1], imagem: [1, 1], carrossel: [2, 20] };
const EM_ANDAMENTO = ['aguardando', 'na-fila', 'preparando', 'pronta', 'reserva'];
const SAIU = ['publicando', 'publicado', 'incerto'];   // já saiu ou pode ter saído: nunca reenviar

const VERSOES = ['A', 'B', 'C'];
const INTERVALO_TESTE = 10;      // minutos entre uma versão e a seguinte
const DIA_MS = 24 * 3600 * 1000;
// Rodada 2: duas versões de cada título. No pior caso o bot decide em +8 h da última e leva 30 min para preparar.
const FUNDOS = VERSOES.flatMap((l) => [`${l}1`, `${l}2`]);
const TODAS = VERSOES.concat(FUNDOS);
const ESPERA_MAX_MS = 8.5 * 3600 * 1000;

const ehObjeto = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const texto = (v) => (typeof v === 'string' ? v : '');
const isoSP = (ms) => new Date(ms - 3 * 3600 * 1000).toISOString().slice(0, 19) + '-03:00';
const agoraSP = () => isoSP(Date.now());

// "2027-01-13-2" + "12:00" → milissegundos; null se o dia ou a hora não existe.
function quandoDe(id, horario) {
  const d = RE_REF.exec(String(id || ''));
  if (!d || typeof horario !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) return null;
  const ms = Date.parse(`${d[1]}T${horario}:00-03:00`);
  return Number.isFinite(ms) && isoSP(ms).slice(0, 10) === d[1] ? ms : null;
}

// O que vai para o bot (menos o hash). Aceita post incompleto: quem recusa é o validar.
function definicao(conta, id, post) {
  const p = ehObjeto(post.publicar) ? post.publicar : {};
  const arq = (a) => (ehObjeto(a) ? { nome: a.nome, sha256: a.sha256, bytes: a.bytes } : null);
  return {
    conta, ref: id, quando: quandoDe(id, post.horario), tipo: p.tipo, legenda: texto(post.legenda), comentario: texto(post.primeiroComentario).trim(),
    arquivos: Array.isArray(p.arquivos) ? p.arquivos.map(arq) : [], capa: p.capa ? arq(p.capa) || {} : null, ia: p.ia === true,
  };
}
const hashDe = (def) => crypto.createHash('sha256').update(JSON.stringify(def), 'utf8').digest('hex').slice(0, 32);

function validarArquivo(a, video) {
  if (!a || typeof a.nome !== 'string' || !RE_NOME.test(a.nome)) return 'Nome de arquivo inválido: só letras sem acento, números, ponto, hífen e _, terminando em .jpg, .jpeg, .mp4 ou .mov.';
  const ehVideo = /\.(mp4|mov)$/i.test(a.nome);
  if (video === true && !ehVideo) return `${a.nome}: aqui precisa ser vídeo (.mp4 ou .mov).`;
  if (video === false && ehVideo) return `${a.nome}: aqui precisa ser imagem JPEG (.jpg).`;
  if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) return `${a.nome}: falta o sha256 (64 letras e números minúsculos).`;
  const max = ehVideo ? 300 : 8;
  if (!Number.isSafeInteger(a.bytes) || a.bytes < 1 || a.bytes > max * MB) return `${a.nome}: tamanho inválido (até ${max} MB).`;
  return '';
}

// Motivo da recusa, ou '' quando o post pode ir para o bot.
function validar(post, def) {
  if (!RE_REF.test(def.ref)) return 'O id do post precisa ser a data (AAAA-MM-DD ou AAAA-MM-DD-N).';
  if (def.quando === null) return 'Falta um horário válido (HH:MM).';
  if (!Object.prototype.hasOwnProperty.call(QUANTOS, def.tipo)) return 'O tipo precisa ser reels, carrossel ou imagem.';
  const [min, max] = QUANTOS[def.tipo];
  if (def.arquivos.length < min || def.arquivos.length > max) return def.tipo === 'carrossel' ? 'O carrossel precisa de 2 a 20 arquivos.' : `O tipo ${def.tipo} leva exatamente 1 arquivo.`;
  if (def.capa && def.tipo !== 'reels') return 'Só Reels leva capa separada.';
  for (const a of def.arquivos) { const m = validarArquivo(a, { reels: true, imagem: false }[def.tipo]); if (m) return m; }
  if (def.capa) { const m = validarArquivo(def.capa, false); if (m) return m; }
  const nomes = def.arquivos.concat(def.capa || []).map((a) => a.nome);
  if (new Set(nomes).size !== nomes.length) return 'Dois arquivos com o mesmo nome.';
  return validarTexto(post, def);
}

// Legenda, primeiro comentário e palavra do direct: iguais no post normal e no de teste.
function validarTexto(post, def) {
  if (!def.legenda.trim()) return 'Falta a legenda.';
  if (def.legenda.length > 2200) return `A legenda passou do limite de 2200 letras (tem ${def.legenda.length}).`;
  if (def.comentario.length > 2200) return `O primeiro comentário passou do limite de 2200 letras (tem ${def.comentario.length}).`;
  if ((def.legenda.match(/#[\p{L}\d_]/gu) || []).length > 30) return 'A legenda pode ter até 30 hashtags.';
  if (/[[\]]/.test(def.legenda + def.comentario)) return 'Tem texto entre colchetes na legenda ou no primeiro comentário. Preencha antes de publicar.';
  const d = post.direct;
  if (ehObjeto(d) && texto(d.palavra).trim()) {
    if (d.erro) return `A palavra ${d.palavra} deu erro no bot do direct. Resolva antes de publicar.`;
    if (!d.gravadaEm) return `A palavra ${d.palavra} ainda não foi gravada no bot do direct.`;
  }
  return '';
}

// ── Reels de teste ──
const temTeste = (post) => {
  const t = ehObjeto(post) && ehObjeto(post.publicar) ? post.publicar.teste : null;
  return t !== undefined && t !== null && t !== false;
};
const temRodadas = (t) => ehObjeto(t) && t.rodadas !== undefined && t.rodadas !== null;
const rodadaDe = (t, i) => (temRodadas(t) && Array.isArray(t.rodadas) && ehObjeto(t.rodadas[i]) ? t.rodadas[i] : {});
const listaDe = (v) => (Array.isArray(v) ? v : []);
// As versões do post, das duas rodadas.
function versoesDe(post) {
  const t = post.publicar.teste;
  if (!temRodadas(t)) return ehObjeto(t) ? listaDe(t.versoes) : [];
  const por = rodadaDe(t, 1).versoesPorVencedora;
  return listaDe(rodadaDe(t, 0).versoes).concat(VERSOES.flatMap((l) => (ehObjeto(por) ? listaDe(por[l]) : [])));
}
const intervaloDe = (t) => (t.intervaloMin === undefined || t.intervaloMin === null ? INTERVALO_TESTE : t.intervaloMin);

// "2027-01-11T12:00:00-03:00" → milissegundos; null fora do formato ou se o dia não existe.
function msDoTeste(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d:00-03:00$/.test(v)) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && isoSP(ms) === v ? ms : null;
}

// O que vai para o bot de uma versão (menos o hash); null se ela não está no post.
function definicaoVersao(conta, id, post, letra) {
  const v = versoesDe(post).find((x) => ehObjeto(x) && x.id === letra);
  if (!v) return null;
  const t = post.publicar.teste, base = definicao(conta, id, post), inicio = msDoTeste(temRodadas(t) ? rodadaDe(t, 0).publicarEm : t.publicarEm);
  const um = (a) => (ehObjeto(a) ? { nome: a.nome, sha256: a.sha256, bytes: a.bytes } : null);
  return Object.assign(base, {
    ref: `${id}.${letra}`, quando: inicio === null ? null : inicio + VERSOES.indexOf(letra) * intervaloDe(t) * 60 * 1000,
    arquivos: [um(v.video)], capa: um(v.capa), teste: true,
  }, temRodadas(t) ? daRodada(t, letra, inicio, base.quando) : {});
}
// Hora prevista da primeira versão da rodada 2; null se alguma hora não serve.
function inicioDaRodada2(t, inicio) {
  const { publicarEm, aposHoras } = rodadaDe(t, 1);
  if (publicarEm !== undefined && publicarEm !== null) return msDoTeste(publicarEm);
  return inicio === null ? null : inicio + aposHoras * 3600 * 1000;
}
// O que só o teste em duas rodadas manda. Na rodada 2, `quando` é a hora prevista: a real quem define é o bot, na decisão.
function daRodada(t, letra, inicio, postEm) {
  if (letra.length === 1) return { rodadas: 2 };
  const { aposHoras } = rodadaDe(t, 1), intervaloMin = intervaloDe(t), inicio2 = inicioDaRodada2(t, inicio);
  return { quando: inicio2 === null ? null : inicio2 + (Number(letra[1]) - 1) * intervaloMin * 60 * 1000, rodada: 2, aposHoras, intervaloMin, postEm };
}

// Muda com qualquer coisa que a validação do teste olha, e nunca com as marcas gravadas aqui.
function hashDoTeste(conta, id, post) {
  const t = ehObjeto(post.publicar.teste) ? post.publicar.teste : {};
  if (temRodadas(t)) {
    const [a, b] = [rodadaDe(t, 0), rodadaDe(t, 1)], por = b.versoesPorVencedora;
    return hashDe(Object.assign(definicao(conta, id, post), {
      teste: { estrategia: t.estrategia, intervaloMin: t.intervaloMin, soltos: [t.publicarEm, Array.isArray(t.versoes)], rodadas: Array.isArray(t.rodadas) ? t.rodadas.length : null, variaveis: [a.variavel, b.variavel],
        publicarEm: a.publicarEm, publicarEm2: b.publicarEm, aposHoras: b.aposHoras, titulos: ehObjeto(por) ? Object.keys(por) : null, textos: versoesDe(post).map((v) => (ehObjeto(v) ? [v.id, v.gancho, v.fundo] : null)) },
      versoes: TODAS.map((l) => definicaoVersao(conta, id, post, l)),
    }));
  }
  return hashDe(Object.assign(definicao(conta, id, post), {
    teste: { estrategia: t.estrategia, publicarEm: t.publicarEm, intervaloMin: t.intervaloMin, ganchos: versoesDe(post).map((v) => (ehObjeto(v) ? [v.id, v.gancho] : null)) },
    versoes: VERSOES.map((l) => definicaoVersao(conta, id, post, l)),
  }));
}

function validarTeste(conta, id, post) {
  const p = post.publicar, t = p.teste, def = definicao(conta, id, post);
  if (!RE_REF.test(id)) return 'O id do post precisa ser a data (AAAA-MM-DD ou AAAA-MM-DD-N).';
  if (def.quando === null) return 'Falta um horário válido (HH:MM).';
  if (p.tipo !== 'reels') return 'Só Reels pode ter teste.';
  if (!ehObjeto(t)) return 'O campo teste está inválido.';
  if ((Array.isArray(p.arquivos) ? p.arquivos.length : p.arquivos) || p.capa) return 'Com teste, os arquivos e a capa ficam dentro de cada versão, não soltos em publicar.';
  if (t.estrategia !== 'MANUAL') return 'A estrategia do teste precisa ser MANUAL.';
  if (temRodadas(t)) return validarRodadas(id, post, def);
  const versoes = versoesDe(post);
  if (versoes.length !== VERSOES.length || !VERSOES.every((l, i) => ehObjeto(versoes[i]) && versoes[i].id === l)) return 'O teste precisa de exatamente 3 versões: A, B e C, nessa ordem.';
  for (const v of versoes) {
    if (!texto(v.gancho).trim()) return `Versão ${v.id}: falta o gancho.`;
    if (!ehObjeto(v.video)) return `Versão ${v.id}: falta o vídeo.`;
    if (!ehObjeto(v.capa)) return `Versão ${v.id}: falta a capa.`;
    const m = validarArquivo(v.video, true) || validarArquivo(v.capa, false);
    if (m) return `Versão ${v.id}: ${m}`;
  }
  if (new Set(versoes.map((v) => v.video.sha256)).size !== versoes.length) return 'Duas versões estão com o mesmo vídeo.';
  const nomes = versoes.flatMap((v) => [v.video.nome, v.capa.nome]);
  if (new Set(nomes).size !== nomes.length) return 'Dois arquivos com o mesmo nome.';
  const inicio = msDoTeste(t.publicarEm), intervalo = intervaloDe(t);
  if (inicio === null) return 'publicarEm inválido: use AAAA-MM-DDTHH:MM:00-03:00.';
  if (!Number.isSafeInteger(intervalo) || intervalo < 5 || intervalo > 180) return 'intervaloMin precisa ser um número inteiro de 5 a 180.';
  // O bot confere o dia de cada versão: a última também precisa sair antes do dia do post.
  const ultima = inicio + (versoes.length - 1) * intervalo * 60 * 1000;
  const antes = (ms) => (Date.parse(id.slice(0, 10)) - Date.parse(isoSP(ms).slice(0, 10))) / DIA_MS;
  if (antes(inicio) < 1 || antes(inicio) > 7 || antes(ultima) < 1 || ultima >= def.quando) return 'As 3 versões do teste precisam sair de 1 a 7 dias antes do dia do post.';
  return validarTexto(post, def);
}

function validarRodadas(id, post, def) {
  const t = post.publicar.teste, preenchido = (v) => v !== undefined && v !== null;
  if (preenchido(t.versoes) || preenchido(t.publicarEm)) return 'Com rodadas, versoes e publicarEm ficam dentro da rodada 1, não soltos no teste.';
  if (!Array.isArray(t.rodadas) || t.rodadas.length !== 2 || !t.rodadas.every(ehObjeto)) return 'O teste precisa de exatamente 2 rodadas.';
  const [r1, r2] = t.rodadas, versoes = listaDe(r1.versoes), por = r2.versoesPorVencedora;
  if (r1.variavel !== 'titulo') return 'A variavel da rodada 1 precisa ser titulo.';
  if (r2.variavel !== 'fundo') return 'A variavel da rodada 2 precisa ser fundo.';
  if (versoes.length < 2 || versoes.length > 3 || !versoes.every((v, i) => ehObjeto(v) && v.id === VERSOES[i])) return 'A rodada 1 precisa de 2 ou 3 versões: A, B e, se houver, C, nessa ordem.';
  const titulos = versoes.map((v) => v.id);
  if (!ehObjeto(por) || Object.keys(por).sort().join() !== titulos.join()) return `A rodada 2 precisa de versões para cada título da rodada 1, nem a mais nem a menos: ${titulos.join(', ')}.`;
  for (const l of titulos) if (!Array.isArray(por[l]) || por[l].length !== 2 || !por[l].every((v, i) => ehObjeto(v) && v.id === `${l}${i + 1}`)) return `A rodada 2 precisa de exatamente 2 versões do título ${l}: ${l}1 e ${l}2, nessa ordem.`;
  const nomes = new Map(), todas = versoesDe(post);
  for (const v of todas) {
    const campo = v.id.length === 1 ? 'gancho' : 'fundo';
    if (!texto(v[campo]).trim()) return `Versão ${v.id}: falta o ${campo}.`;
    if (!ehObjeto(v.video)) return `Versão ${v.id}: falta o vídeo.`;
    if (!ehObjeto(v.capa)) return `Versão ${v.id}: falta a capa.`;
    const m = validarArquivo(v.video, true) || validarArquivo(v.capa, false);
    if (m) return `Versão ${v.id}: ${m}`;
    // Mesmo nome só para o mesmo arquivo: a capa da rodada 2 pode ser a do título dela.
    for (const a of [v.video, v.capa]) {
      const um = `${a.sha256} ${a.bytes}`;
      if (nomes.has(a.nome) && nomes.get(a.nome) !== um) return `Dois arquivos diferentes com o mesmo nome: ${a.nome}.`;
      nomes.set(a.nome, um);
    }
  }
  if (new Set(todas.map((v) => v.video.sha256)).size !== todas.length) return 'Duas versões estão com o mesmo vídeo.';
  const inicio = msDoTeste(r1.publicarEm), intervalo = intervaloDe(t), apos = r2.aposHoras;
  if (inicio === null) return 'publicarEm inválido: use AAAA-MM-DDTHH:MM:00-03:00.';
  if (!Number.isSafeInteger(intervalo) || intervalo < 5 || intervalo > 180) return 'intervaloMin precisa ser um número inteiro de 5 a 180.';
  if (!Number.isSafeInteger(apos) || apos < 4 || apos > 6) return 'aposHoras precisa ser um número inteiro de 4 a 6.';
  const inicio2 = inicioDaRodada2(t, inicio);
  if (inicio2 === null) return 'publicarEm da rodada 2 inválido: use AAAA-MM-DDTHH:MM:00-03:00.';
  if (preenchido(r2.publicarEm) && isoSP(inicio2).slice(0, 10) !== isoSP(inicio).slice(0, 10)) return 'A rodada 2 precisa sair no mesmo dia da rodada 1.';
  if (inicio2 < inicio + apos * 3600 * 1000) return `A rodada 2 precisa sair pelo menos ${apos} horas depois do início da rodada 1 (aposHoras).`;
  // O bot confere o dia de cada versão pela hora prevista, nas duas rodadas.
  const passo = intervalo * 60 * 1000, ultima1 = inicio + (versoes.length - 1) * passo, ultima2 = inicio2 + passo;
  const antes = (ms) => (Date.parse(id.slice(0, 10)) - Date.parse(isoSP(ms).slice(0, 10))) / DIA_MS;
  if (antes(inicio) > 7 || antes(Math.max(ultima1, ultima2)) < 1) return 'As versões das duas rodadas precisam sair de 1 a 7 dias antes do dia do post.';
  if (Math.max(inicio2, ultima1 + ESPERA_MAX_MS) + passo >= def.quando) return 'A rodada 2 pode passar da hora do post: ela espera até 8 horas e meia depois da última versão da rodada 1. Comece o teste mais cedo.';
  return validarTexto(post, def);
}

const perdeuAHora = (def, agora) => def.quando + 45 * 60 * 1000 < agora;   // a mesma tolerância do bot

// O mesmo que `decidir`, para cada versão. `ordemDe(ref)` devolve a ordem que o bot tem, ou null.
// → { erro, hash, versoes: [{ id: ref, versao, saiu, acao, def, hash }] }
function decidirTeste(conta, id, post, ordemDe, agora = Date.now()) {
  const doBot = post.publicar.via === 'bot', marcado = doBot && post.status === 'Agendado';
  const duas = temRodadas(post.publicar.teste);
  const l = (duas ? TODAS : VERSOES).map((versao) => {
    const ref = `${id}.${versao}`, ordem = ordemDe(ref) || null, v = versoesDe(post).find((x) => ehObjeto(x) && x.id === versao);
    const def = doBot ? definicaoVersao(conta, id, post, versao) : null;
    const saiu = !!(v && v.situacao === 'publicado') || !!(ordem && SAIU.includes(ordem.situacao));
    return { id: ref, versao, ordem, saiu, def, hash: def && hashDe(def) };
  });
  let erro = '';
  if (marcado && !l.every((v) => v.saiu || (v.ordem && v.ordem.situacao === 'descartada'))) {   // depois que todas saíram, não há mais o que conferir
    const normal = ordemDe(id);
    erro = post.publicar.situacao === 'publicado' || (normal && SAIU.includes(normal.situacao))
      ? 'Este post já saiu, ou pode ter saído, como Reels normal. Não mandei o teste.' : validarTeste(conta, id, post);
  }
  const versoes = l.map(({ ordem, ...v }) => Object.assign(v, { acao: acaoPara(post, marcado, erro, v.saiu, ordem, v.hash) }));
  const comecou = versoes.some((v) => v.versao.length === 1 && v.saiu);
  if (duas) for (const v of versoes.filter((x) => x.acao === 'enviar')) {
    const o = ordemDe(v.id);
    if (!v.def) v.acao = o && EM_ANDAMENTO.includes(o.situacao) ? 'cancelar' : 'ignorar';   // versão que não está (mais) no post
    // Outra já saiu e esta perdeu a hora: fica como está. Insistir só trocaria o motivo e seguraria a rodada 2.
    else if (v.versao.length === 1 && o && comecou && perdeuAHora(v.def, agora)) v.acao = 'ignorar';
  }
  return { erro, hash: doBot ? hashDoTeste(conta, id, post) : null, versoes };
}

// O que fazer com um post, dada a ordem que o bot tem para ele (ou null).
// → { acao: 'enviar' | 'cancelar' | 'ignorar', erro, def, hash }
function decidir(conta, id, post, ordem) {
  const doBot = ehObjeto(post) && ehObjeto(post.publicar) && post.publicar.via === 'bot' && !temTeste(post);   // com teste, a ordem normal só pode ser cancelada
  const status = ehObjeto(post) ? post.status : null;
  const def = doBot ? definicao(conta, id, post) : null, hash = def && hashDe(def);
  const marcado = doBot && status === 'Agendado';
  const erro = marcado && !(ordem && SAIU.includes(ordem.situacao)) && post.publicar.situacao !== 'publicado' ? validar(post, def) : '';
  const saiu = doBot && (post.publicar.situacao === 'publicado' || !!(ordem && SAIU.includes(ordem.situacao)));
  return { acao: acaoPara(post, marcado, erro, saiu, ordem, hash), erro, def, hash };
}

// A regra comum: vale para a ordem normal e para cada versão do teste.
function acaoPara(post, marcado, erro, saiu, ordem, hash) {
  if (ordem && ordem.situacao === 'descartada') return 'ignorar';   // rodada 2 do título que perdeu: fim de linha no bot
  if (!marcado || erro) {
    if (!ordem || ordem.situacao === 'cancelada') return 'ignorar';
    // Postado à mão com a ordem ainda de pé também cancela: senão sairia em dobro.
    if (EM_ANDAMENTO.includes(ordem.situacao)) return 'cancelar';
    // Ordem que já terminou (ensaiado, atrasado, falhou, incerto): só tirar o post de Agendado a libera para um novo envio.
    const liberou = ehObjeto(post) && !['Agendado', 'Postado'].includes(post.status) && !['publicando', 'publicado'].includes(ordem.situacao);
    return liberou ? 'cancelar' : 'ignorar';
  }
  if (saiu) return 'ignorar';
  return !ordem || ordem.situacao === 'cancelada' || ordem.hash !== hash ? 'enviar' : 'ignorar';
}

// Post com as marcas novas, ou null se nada mudou (sem commit). Não altera o que recebeu.
function comMarcas(post, { ordem, erro, hash, enviadaEm }) {
  const p = Object.assign({}, post.publicar), novo = Object.assign({}, post, { publicar: p });
  if (ordem) {
    p.hash = ordem.hash;
    p.enviadaEm = enviadaEm || p.enviadaEm || isoSP(ordem.criada_em);
    p.situacao = ordem.situacao;
    if (Array.isArray(ordem.faltam) && ordem.faltam.length) p.faltam = ordem.faltam; else delete p.faltam;
    if (ordem.media_id) p.mediaId = ordem.media_id;
    if (ordem.link) p.link = ordem.link;
    if (ordem.publicado_em) p.publicadoEm = isoSP(ordem.publicado_em);
    if (ordem.situacao === 'publicado' && post.status !== 'Postado') { novo.status = 'Postado'; novo.postadoEm = p.publicadoEm || agoraSP(); }
  }
  if (erro) { p.erro = erro; p.erroHash = hash; }
  else if (ordem) { delete p.erroHash; if (ordem.erro) p.erro = ordem.erro; else delete p.erro; }
  return JSON.stringify(novo) === JSON.stringify(post) ? null : novo;
}

const numeroDe = (n) => {
  const v = (k) => (n[k] === undefined ? null : n[k]), s = ehObjeto(n.sinais) ? n.sinais : {};
  const sinal = (x) => (typeof x === 'boolean' ? x : null);
  return {
    h: n.h, em: isoSP(n.em), views: v('views'), alcance: v('reach'), curtidas: v('likes'), comentarios: v('comments'), compartilhamentos: v('shares'), salvamentos: v('saved'),
    interacoes: v('total_interactions'), abandono3s: v('skip_rate'), tempoMedioMs: v('avg_watch_ms'), sinais: { naLista: sinal(s.na_lista), compartilhado: sinal(s.compartilhado) },
  };
};

// Post de teste com as marcas novas, ou null se nada mudou. `versoes` = { A: { ordem, erro, enviadaEm }, ... }; versão de fora
// fica como está. `decisao`: a da rodada 1, como o bot devolve em `testes`.
// Não mexe em status, postadoEm, gancho, fundo nem na vencedora e liberadaEm do teste (a versão que o Davi liberou no app).
function comMarcasTeste(post, { versoes, erro, hash, decisao }) {
  const p = Object.assign({}, post.publicar), t = Object.assign({}, p.teste), novo = Object.assign({}, post, { publicar: p });
  if (ehObjeto(p.teste)) p.teste = t;
  const marcar = (v) => {
    const m = ehObjeto(v) && Object.prototype.hasOwnProperty.call(versoes, v.id) ? versoes[v.id] : null;
    if (!m || (!m.ordem && !m.erro)) return v;
    const n = Object.assign({}, v), o = m.ordem;
    if (o) {
      n.hash = o.hash; n.situacao = o.situacao;
      if (Array.isArray(o.faltam) && o.faltam.length) n.faltam = o.faltam; else delete n.faltam;
      if (o.media_id) n.mediaId = o.media_id;
      if (o.link) n.link = o.link;
      if (o.publicado_em) n.publicadoEm = isoSP(o.publicado_em);
      if (Array.isArray(o.numeros) && o.numeros.length) n.numeros = o.numeros.map(numeroDe);
    }
    const motivo = m.erro || o.erro;
    if (motivo) n.erro = motivo; else delete n.erro;
    return n;
  };
  if (!temRodadas(t)) { if (Array.isArray(t.versoes)) t.versoes = t.versoes.map(marcar); }
  else if (Array.isArray(t.rodadas)) t.rodadas = t.rodadas.map((r, i) => {
    if (!ehObjeto(r)) return r;
    const n = Object.assign({}, r);
    if (i === 0 && Array.isArray(r.versoes)) n.versoes = r.versoes.map(marcar);
    if (i === 0 && decisao) {
      if (decisao.vencedora) n.vencedora = decisao.vencedora; else delete n.vencedora;
      n.decisao = { em: isoSP(decisao.decidida_em), h: decisao.h, motivo: decisao.motivo, views: decisao.views };
    }
    if (i === 1 && ehObjeto(r.versoesPorVencedora)) n.versoesPorVencedora = Object.fromEntries(Object.entries(r.versoesPorVencedora).map(([l, vs]) => [l, Array.isArray(vs) ? vs.map(marcar) : vs]));
    return n;
  });
  const lista = versoesDe(novo);

  const marcas = Object.values(versoes), ordens = marcas.map((m) => m.ordem).filter(Boolean), v = lista.filter(ehObjeto), sits = v.map((x) => x.situacao).filter(Boolean);
  if (ordens.length) p.enviadaEm = marcas.map((m) => m.enviadaEm).filter(Boolean).pop() || p.enviadaEm || isoSP(Math.min(...ordens.map((o) => o.criada_em)));
  const faltam = [...new Set(v.flatMap((x) => (Array.isArray(x.faltam) ? x.faltam : [])))];
  if (faltam.length) p.faltam = faltam; else delete p.faltam;
  if (p.situacao === 'publicado') { /* já saiu como Reels normal: a marca fica */ }
  else if (sits.includes('aguardando')) p.situacao = 'aguardando';
  else if (sits.some((x) => ['na-fila', 'preparando', 'pronta', 'publicando'].includes(x))) p.situacao = 'na-fila';
  else if (sits.includes('publicado')) p.situacao = 'em-teste';
  else if (sits.length) p.situacao = sits[0];   // a primeira é sempre da rodada 1: reserva e descartada não falam pelo conjunto
  else delete p.situacao;   // sobra de quando o post não era de teste
  const falhas = v.filter((x) => x.erro).map((x) => `Versão ${x.id}: ${x.erro}`);
  if (erro) { p.erro = erro; p.erroHash = hash; }
  else {
    if (falhas.length) p.erro = falhas.join(' '); else delete p.erro;
    if (marcas.some((m) => m.erro)) p.erroHash = hash; else delete p.erroHash;
  }
  return JSON.stringify(novo) === JSON.stringify(post) ? null : novo;
}

function registrar(app, { fetch, lojas, opAutorizado, agora = Date.now }) {
  let emCurso = false, avisouSemBot = false;
  let ultima = { em: null, contas: {}, resultado: [] };

  // Grava as marcas com SHA fresco. Devolve false se o post deixou de ser do bot ou mudou no meio do caminho.
  async function marcar(L, conta, id, marcas) {
    for (let t = 0; t < TENTATIVAS; t++) {
      const atual = await L.lerDoc('feed', id);
      if (!atual || !ehObjeto(atual.data) || !ehObjeto(atual.data.publicar) || atual.data.publicar.via !== 'bot') return false;
      if (temTeste(atual.data) !== !!marcas.versoes) return false;   // virou teste, ou deixou de ser
      const recusou = marcas.erro || (marcas.versoes && Object.values(marcas.versoes).some((m) => m.erro));
      if (recusou && (marcas.versoes ? hashDoTeste(conta, id, atual.data) : hashDe(definicao(conta, id, atual.data))) !== marcas.hash) return false;   // o erro é de outra versão do post
      const novo = (marcas.versoes ? comMarcasTeste : comMarcas)(atual.data, marcas);
      if (!novo) return true;
      const r = await L.gravarDoc('feed', id, novo, atual.sha, 'publicação');
      if (r.ok) return true;
      if (r.status !== 409 && r.status !== 422) throw new Error(`GitHub HTTP ${r.status} ao gravar o post`);
    }
    throw new Error('conflito persistente ao gravar o post');
  }

  async function sincronizarPerfil(perfil, resultado, contas) {
    const L = lojas[perfil], conta = CONTAS[perfil];
    const log = (id, t) => console.log(`[direct-publicar] ${perfil} ${id}: ${t}`);
    const anotar = (id, situacao, erro) => resultado.push(Object.assign({ perfil, id, situacao }, erro ? { erro } : {}));

    L.invalidar('feed');   // pega o post recém-escrito por fora (git, outra sessão)
    const docs = await L.lerColecao('feed');
    if (!docs.length) return;   // o GitHub responde vazio quando o acesso cai: não é motivo para cancelar tudo
    const estado = await chamarBot(fetch, conta, 'GET', `publicacoes?conta=${conta}`);
    if (!estado.ok || !estado.corpo || !Array.isArray(estado.corpo.publicacoes)) {
      const motivo = estado.status === 401 ? 'A chave do Direct Bot no proxy está errada.' : 'O Direct Bot não respondeu. Tento de novo na próxima rodada.';
      contas[perfil] = { conta, erro: motivo };
      console.log(`[direct-publicar] ${perfil}: ${estado.status ? `HTTP ${estado.status}` : 'sem resposta'} do bot`);
      return;
    }
    contas[perfil] = { conta, modo: estado.corpo.modo, permissao: estado.corpo.permissao };
    const ordens = new Map(estado.corpo.publicacoes.map((o) => [o.ref, o]));
    const decisoes = new Map(listaDe(estado.corpo.testes).map((d) => [d.post, d]));   // bot antigo não manda `testes`

    const itens = docs.filter((d) => ehObjeto(d.data) && !d.data._erro).map(({ id, data }) => ({ id, post: data }));
    const testes = itens.filter((it) => temTeste(it.post)), comErro = docs.filter((d) => !ehObjeto(d.data) || d.data._erro);
    // Versões que o bot pode ter de pé: as dos posts de teste e as dos que não deu para ler agora.
    const versoesDoPost = (d) => (ehObjeto(d.post) && !temRodadas(d.post.publicar.teste) ? VERSOES : TODAS);
    const conhecidos = new Set(docs.map((d) => d.id).concat(testes.concat(comErro).flatMap((d) => versoesDoPost(d).map((l) => `${d.id}.${l}`))));
    for (const ref of ordens.keys()) if (!conhecidos.has(ref)) itens.push({ id: ref, post: null });   // o post sumiu ou mudou de dia
    for (const it of itens) Object.assign(it, decidir(conta, it.id, it.post, ordens.get(it.id) || null));
    for (const g of testes) {
      g.teste = decidirTeste(conta, g.id, g.post, (ref) => ordens.get(ref), agora());
      for (const v of g.teste.versoes) itens.push(Object.assign(v, { post: g.post, grupo: g }));
    }

    // Primeiro os cancelamentos: um post que mudou de dia não pode ficar com duas ordens de pé.
    let parou = false;
    for (const it of itens.filter((x) => x.acao === 'cancelar')) {
      const r = await chamarBot(fetch, conta, 'DELETE', `publicacoes/${conta}/${it.id}`);
      if (r.ok && r.corpo) { ordens.set(it.id, r.corpo); log(it.id, 'cancelada no bot'); if (!it.post) anotar(it.id, 'cancelada'); }
      else { it.presa = true; log(it.id, `não cancelada: ${r.status ? `HTTP ${r.status}` : 'sem resposta'}`); if (![404, 409].includes(r.status)) parou = true; }
    }

    // A rodada 2 só vai com a rodada 1 aceita pelo bot. Versão que perdeu a hora depois que outra saiu não segura as demais.
    const aceita = (v, l) => {
      const o = ordens.get(v.id);
      return !v.def || v.saiu || (!v.erro && !!o && o.situacao !== 'cancelada') || (l.some((x) => x.saiu) && perdeuAHora(v.def, agora()));
    };
    for (const it of itens.filter((x) => x.acao === 'enviar')) {
      if (parou || (it.grupo && it.grupo.presa)) { it.adiado = true; continue; }   // presa: a ordem normal pode ter saído agora há pouco
      if (it.grupo && it.versao.length === 2) {
        const r1 = it.grupo.teste.versoes.filter((v) => v.versao.length === 1);
        if (r1.some((v) => v.adiado)) { it.adiado = true; continue; }
        if (!r1.every((v) => aceita(v, r1))) {   // recusada: a reserva com a definição antiga não pode ficar de pé
          const antes = ordens.get(it.id);
          if (antes && EM_ANDAMENTO.includes(antes.situacao)) { const c = await chamarBot(fetch, conta, 'DELETE', `publicacoes/${conta}/${it.id}`); if (c.ok && c.corpo) ordens.set(it.id, c.corpo); }
          continue;
        }
      }
      const r = await chamarBot(fetch, conta, 'PUT', 'publicacoes', Object.assign({ hash: it.hash }, it.def));
      if (r.ok && r.corpo && r.corpo.situacao) { ordens.set(it.id, r.corpo); it.enviadaEm = agoraSP(); log(it.id, `enviada ao bot (${r.corpo.situacao})`); continue; }
      if (r.status === 400 || r.status === 409) {
        it.erro = String((r.corpo && r.corpo.erro) || 'O Direct Bot recusou a publicação.'); log(it.id, `recusada HTTP ${r.status}`);
        // A versão antiga não pode sair no lugar da que foi recusada.
        const antes = ordens.get(it.id);
        if (antes && EM_ANDAMENTO.includes(antes.situacao)) {
          const c = await chamarBot(fetch, conta, 'DELETE', `publicacoes/${conta}/${it.id}`);
          if (c.ok && c.corpo) ordens.set(it.id, c.corpo);
        }
        continue;
      }
      it.adiado = true;
      if (!r.status || r.status === 401) parou = true;   // bot fora do ar ou chave errada: não insiste nesta rodada
      log(it.id, `aguardando ${r.status ? `HTTP ${r.status}` : 'sem resposta'}`);
    }

    async function marcarTeste({ id, post, teste }) {
      if (post.publicar.via !== 'bot') return;
      const adiado = teste.versoes.some((v) => v.adiado), versoes = {};
      for (const v of teste.versoes) {
        const ordem = ordens.get(v.id) || null;
        if (!v.adiado && (ordem || v.erro)) versoes[v.versao] = { ordem, erro: v.erro, enviadaEm: v.enviadaEm };
      }
      const espera = 'O Direct Bot não respondeu. Tento de novo na próxima rodada.';
      if (!teste.erro && !Object.keys(versoes).length) { if (adiado) anotar(id, 'aguardando', espera); return; }
      const marcas = { versoes, erro: teste.erro, hash: teste.hash, decisao: decisoes.get(id) };
      try {
        const novo = comMarcasTeste(post, marcas), p = (novo || post).publicar;
        if (novo) {
          if (!await marcar(L, conta, id, marcas)) { anotar(id, 'aguardando', 'O post mudou durante a gravação.'); return; }
          log(id, teste.erro ? 'erro na definição do teste' : `teste ${p.situacao || 'recusado'}`);
        }
        if (adiado) anotar(id, 'aguardando', espera);
        else anotar(id, teste.erro ? 'erro' : p.situacao || 'erro', p.erro);
      } catch (e) {
        console.error(`[direct-publicar] ${perfil} ${id}: post não marcado:`, e.message);
        anotar(id, 'aguardando', 'Não consegui gravar a marca no post. Tento de novo na próxima rodada.');
      }
    }

    for (const it of itens) {
      if (it.teste) { await marcarTeste(it); continue; }
      if (!it.def || it.grupo) continue;   // não é do bot, ou é versão de teste (marcada junto com as outras)
      if (it.adiado) { anotar(it.id, 'aguardando', 'O Direct Bot não respondeu. Tento de novo na próxima rodada.'); continue; }
      const ordem = ordens.get(it.id) || null;
      if (!ordem && !it.erro) continue;
      const marcas = { ordem, erro: it.erro, hash: it.hash, enviadaEm: it.enviadaEm };
      try {
        if (comMarcas(it.post, marcas)) {
          if (!await marcar(L, conta, it.id, marcas)) { anotar(it.id, 'aguardando', 'O post mudou durante a gravação.'); continue; }
          log(it.id, it.erro ? 'erro na definição' : ordem.situacao);
        }
        anotar(it.id, it.erro ? 'erro' : ordem.situacao, it.erro || ordem.erro);
      } catch (e) {
        console.error(`[direct-publicar] ${perfil} ${it.id}: post não marcado:`, e.message);
        anotar(it.id, 'aguardando', 'Não consegui gravar a marca no post. Tento de novo na próxima rodada.');
      }
    }
  }

  // Uma rodada nos dois perfis. Nunca lança; com outra em curso, devolve { emCurso: true }.
  async function sincronizarPublicacoes() {
    if (emCurso) return { emCurso: true, resultado: [] };
    emCurso = true;
    try {
      if (!botConfigurado()) {
        if (!avisouSemBot) console.log('[direct-publicar] Direct Bot não configurado no proxy: nada a fazer.');
        avisouSemBot = true;
        return { configurado: false, resultado: [] };
      }
      const resultado = [], contas = {};
      for (const perfil of Object.keys(CONTAS)) {
        if (!lojas[perfil]) continue;
        try { await sincronizarPerfil(perfil, resultado, contas); }
        catch (e) { console.error(`[direct-publicar] ${perfil}:`, e.message); }
      }
      ultima = { em: agoraSP(), contas, resultado };
      return { configurado: true, contas, resultado };
    } finally { emCurso = false; }
  }

  app.post('/redes/direct/publicar/sincronizar', async (req, res) => {
    if (!opAutorizado(req, res)) return;
    const r = await sincronizarPublicacoes();
    if (r.emCurso) return res.status(409).json({ ok: false, erro: 'Já tem uma sincronização em curso. Tente de novo em instantes.' });
    res.json(Object.assign({ ok: true }, r));
  });

  app.get('/redes/direct/publicar/situacao', (req, res) => {
    if (!opAutorizado(req, res)) return;
    res.set('Cache-Control', 'no-store');
    res.json(Object.assign({ ok: true }, ultima));
  });

  if (process.env.DIRECT_PUBLICAR_AUTO !== 'false') {
    const rodar = () => { sincronizarPublicacoes().catch((e) => console.error('[direct-publicar]', e.message)); };
    setTimeout(rodar, PRIMEIRA_MS).unref();
    setInterval(rodar, INTERVALO_MS).unref();
  }

  return { sincronizarPublicacoes };
}

module.exports = { registrar, quandoDe, definicao, hashDe, validar, decidir, comMarcas, temTeste, definicaoVersao, hashDoTeste, validarTeste, decidirTeste, comMarcasTeste };
