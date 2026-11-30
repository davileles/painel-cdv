// coletar.js
// Executado pelo GitHub Action diariamente (coletar-historico.yml).
// 1. Acessa as páginas de cada programa de fidelidade no Comparemania
// 2. Extrai a pontuação de cada parceiro (pts/R$)
// 3. Salva/atualiza o historico.json com o snapshot do dia
//
// Variáveis de ambiente necessárias:
//   RESEND_API_KEY     → chave Resend para disparar alertas por e-mail
//   ANTHROPIC_API_KEY  → não utilizado por este script (mantido no env por compatibilidade)
//
// Uso: node coletar.js

const fs   = require('fs');
const path = require('path');

const HISTORICO_FILE  = path.join(__dirname, 'historico.json');
const OFERTAS_FILE    = path.join(__dirname, 'ofertas.json');
// Estado de saúde por programa entre rodadas: quais estão degradados e desde
// quando. Sem ele não dá para saber, numa rodada boa, que a anterior era ruim —
// o snapshot do dia é sobrescrito e a queda some do historico.json.
const SAUDE_FILE      = path.join(__dirname, 'saude-coleta.json');
const RESEND_API_KEY  = process.env.RESEND_API_KEY || '';

// ── Publicacao automatica das ofertas de variacao ────────────────────────────
// Montagem da mensagem, enfileiramento no Baileys e kill switch vivem em
// mensagem-radar.js, compartilhado com coletar-inter.js.
const { publicarOfertas, MAX_OFERTAS_APROVADAS } = require('./mensagem-radar');
const { alertarOperador, detectarQuedas } = require('./alerta-operador');
const { textoDescontoCurto, linhaDesconto } = require('./valor-pontos');

// ── Saúde da coleta entre rodadas ─────────────────────────────────────────────
function lerSaude() {
  try {
    if (!fs.existsSync(SAUDE_FILE)) return { degradados: {} };
    const s = JSON.parse(fs.readFileSync(SAUDE_FILE, 'utf8'));
    return (s && typeof s.degradados === 'object' && s.degradados) ? s : { degradados: {} };
  } catch (e) {
    console.warn('[Saúde] saude-coleta.json ilegível — considerando tudo normal.');
    return { degradados: {} };
  }
}

function fmtDataHoraSP(iso) {
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function fmtDuracao(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

// Política de aviso (desde 07/10/2026). Antes, toda rodada horária com queda
// reenviava "Coleta degradada" e toda volta mandava "✅ normalizada" — com o
// Comparemania tirando e repondo Smiles/LATAM do ar várias vezes por semana,
// isso virava uma dezena de mensagens por dia sem nada a fazer do nosso lado.
//   • Avisa na transição (programa entra em queda), não a cada rodada.
//   • Lembrete do mesmo programa no máximo 1x a cada LEMBRETE_MS.
//   • Programa marcado `instavel` em PROGRAMS só é avisado depois de ficar
//     fora por GRACA_INSTAVEL_MS seguidos (piscadas curtas passam em silêncio).
//   • "✅ normalizada" só sai se o aviso de queda daquele programa foi enviado.
const LEMBRETE_MS       = 24 * 3600 * 1000;
const GRACA_INSTAVEL_MS = 6 * 3600 * 1000;

async function processarSaude(quedas, contagem, nomes, instaveis) {
  const antes = lerSaude().degradados;
  const agoraMs = Date.now();
  const agora = new Date(agoraMs).toISOString();
  const emQueda = new Set(quedas.map(q => q.progId));

  // Novo estado: mantém "desde" e "ultimoAlerta" de quem já estava degradado.
  const degradados = {};
  for (const q of quedas) {
    degradados[q.progId] = antes[q.progId]
      ? { ...antes[q.progId], gravidade: q.gravidade }
      : { nome: q.nome, desde: agora, anterior: q.anterior, gravidade: q.gravidade };
  }

  // Quais quedas merecem mensagem nesta rodada.
  const avisar = quedas.filter(q => {
    const r = degradados[q.progId];
    const foraHa = agoraMs - new Date(r.desde).getTime();
    if (instaveis.has(q.progId) && foraHa < GRACA_INSTAVEL_MS) {
      console.log(`[Saúde] ${q.nome}: fora há ${fmtDuracao(foraHa)} (programa instável) — aviso segurado até ${fmtDuracao(GRACA_INSTAVEL_MS)}.`);
      return false;
    }
    if (r.ultimoAlerta && agoraMs - new Date(r.ultimoAlerta).getTime() < LEMBRETE_MS) {
      console.log(`[Saúde] ${q.nome}: já avisado em ${fmtDataHoraSP(r.ultimoAlerta)} — sem novo aviso.`);
      return false;
    }
    return true;
  });

  if (avisar.length) {
    const linhas = avisar.map(q => {
      const r = degradados[q.progId];
      const ha = ` — fora desde ${fmtDataHoraSP(r.desde)}`;
      return q.gravidade === 'zerado'
        ? `❌ ${q.nome}: 0 parceiros hoje (tinha ${q.anterior} em ${q.dataRef})${ha}`
        : `⚠️ ${q.nome}: ${q.atual} parceiros hoje (tinha ${q.anterior} em ${q.dataRef})${ha}`;
    });
    linhas.push('', 'Verifique se a URL do programa no Comparemania mudou ou se o parser quebrou.');
    linhas.push('Próximo lembrete deste problema só em 24h, se continuar.');
    const res = await alertarOperador('Coleta degradada no Comparemania', linhas);
    if (res && res.ok) for (const q of avisar) degradados[q.progId].ultimoAlerta = agora;
  }

  const recuperados = Object.keys(antes)
    .filter(id => !emQueda.has(id) && (contagem[id] || 0) > 0);

  // Só anuncia a volta de quem teve a queda anunciada — piscada silenciosa
  // na ida continua silenciosa na volta.
  const recuperadosAvisados = recuperados.filter(id => antes[id].ultimoAlerta);
  if (recuperadosAvisados.length) {
    const linhas = recuperadosAvisados.map(id => {
      const r = antes[id];
      const nome = nomes[id] || r.nome || id;
      const desde = r.desde ? ` — degradado desde ${fmtDataHoraSP(r.desde)} (${fmtDuracao(agoraMs - new Date(r.desde).getTime())})` : '';
      return `✅ ${nome}: ${contagem[id]} parceiros${desde}`;
    });
    await alertarOperador('Coleta normalizada no Comparemania', linhas, { icone: '✅' });
  }
  if (recuperados.length) console.log(`[Saúde] Normalizado: ${recuperados.join(', ')}`);

  // Programa que estava degradado mas hoje não foi coletado nem entrou em queda
  // (ex.: erro de rede pontual) continua marcado até voltar com dados.
  for (const id of Object.keys(antes)) {
    if (!emQueda.has(id) && !recuperados.includes(id)) degradados[id] = antes[id];
  }

  // Só grava quando o estado muda: arquivo reescrito a cada rodada viraria
  // commit (e pages-build) de hora em hora sem necessidade.
  const ordenar = o => JSON.stringify(Object.keys(o).sort().map(k => [k, o[k]]));
  if (ordenar(degradados) !== ordenar(antes)) {
    fs.writeFileSync(SAUDE_FILE, JSON.stringify({ degradados }, null, 2));
    console.log(`[Saúde] Estado atualizado: ${Object.keys(degradados).join(', ') || 'nenhum programa degradado'}`);
  }
}

// ── Programas monitorados ─────────────────────────────────────────────────────
const PROGRAMS = [
  {
    id:   'livelo',
    name: 'Livelo',
    url:  'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-livelo',
  },
  {
    id:   'esfera',
    name: 'Esfera',
    url:  'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-santander-esfera',
  },
  {
    id:   'smiles',
    name: 'Smiles',
    url:  'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-smiles',
    // O Comparemania tira esta página do ar (cai em /erro) e repõe com
    // frequência: 30/09–02/10, 07/10… Aviso só após GRACA_INSTAVEL_MS fora.
    instavel: true,
  },
  {
    id:   'azul',
    name: 'Azul',
    url:  'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-tudo-azul',
  },
  {
    id:   'latam',
    name: 'LATAM Pass',
    // Em 30/09/2026 o Comparemania tirou do ar a página "Shopping LATAM"
    // (programa-fidelidade-shopping-latam passou a redirecionar para /erro) e
    // publicou esta, com os parceiros diretos do LATAM Pass em outro formato
    // ("6 milhas a cada US$ 1"). É outra lista: o histórico anterior a
    // `baseDesde` não serve de base para o alerta de queda, e como a lista é
    // pequena o piso do alerta (`minBase`) é menor que o padrão.
    url:  'https://www.comparemania.com.br/lojas/pontos-milhas/programa-fidelidade-latam-pass',
    baseDesde: '2026-10-02',
    minBase:   5,
    // Mesma intermitência do Smiles (22 → 0 → 9 → 4 → 9 → 0 entre 29/09 e 07/10).
    instavel: true,
  },
];

// ── HTTP helper — acesso direto (GitHub Actions não tem CORS) ─────────────────
async function fetchDirect(url, timeoutMs = 25000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent':      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
        'Cache-Control':   'no-cache',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} para ${url}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

// ── Resolve o link final do parceiro a partir do link do Comparemania ──────────
// Reaplica a mesma lógica do index.html (fetchRedirectLinks):
//   1. Faz fetch da página do parceiro no Comparemania
//   2. Extrai o href /redirecionar/oferta/...
//   3. Faz fetch desse URL → captura o Location ou primeiro link externo (esfera.com, livelo.com etc.)
// Chamado apenas para parceiros Tier 1 que tiveram variação positiva.
async function resolveRedirectLink(comparemaniaParceirUrl) {
  // Retorna a URL /redirecionar/oferta do Comparemania (sem seguir até o destino final).
  // Esse link já é suficiente para o usuário ser redirecionado ao programa de fidelidade.
  if (!comparemaniaParceirUrl) return '';
  try {
    const html = await fetchDirect(comparemaniaParceirUrl, 12000);
    const redirectMatch = html.match(/href=["']((?:https?:\/\/www\.comparemania\.com\.br)?\/redirecionar\/oferta[^"']+)["']/i);
    if (!redirectMatch) return '';
    const redirectUrl = redirectMatch[1].startsWith('http')
      ? redirectMatch[1]
      : 'https://www.comparemania.com.br' + redirectMatch[1];
    console.log('[resolveRedirectLink] URL redirect: ' + redirectUrl);
    return redirectUrl;
  } catch (e) {
    console.log('[resolveRedirectLink] Erro: ' + e.message);
    return '';
  }
}

async function resolvePartnerLink(comparemaniaParceirUrl) {
  if (!comparemaniaParceirUrl) return '';
  try {
    // Passo 1: página do parceiro no Comparemania — extrair link /redirecionar/oferta
    const html = await fetchDirect(comparemaniaParceirUrl, 12000);
    const redirectMatch = html.match(/href=["']((?:https?:\/\/www\.comparemania\.com\.br)?\/redirecionar\/oferta[^"']+)["']/i);
    if (!redirectMatch) return '';
    const redirectUrl = redirectMatch[1].startsWith('http')
      ? redirectMatch[1]
      : 'https://www.comparemania.com.br' + redirectMatch[1];

    // Passo 2: seguir o redirect — Node fetch segue automaticamente; pegar a URL final
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 10000);
    const rres = await fetch(redirectUrl, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    // URL final após redirects
    const finalUrl = rres.url || '';
    if (finalUrl && !finalUrl.includes('comparemania')) return finalUrl;

    // Fallback: extrair primeiro link externo não-comparemania do HTML de resposta
    const rhtml = await rres.text().catch(() => '');
    const extMatch = rhtml.match(/https?:\/\/[^"'\s<>]*(?:esfera\.com|livelo\.com|smiles\.com\.br|viajemais\.voeazul|latamairlines)[^"'\s<>]*/i);
    if (extMatch) return extMatch[0].replace(/\u0026/g, '&').replace(/\u002B/g, '+').replace(/\u002F/g, '/');

    return redirectUrl; // fallback: link do redirect do comparemania
  } catch (e) {
    console.warn('[resolvePartnerLink] Erro ao resolver link para', comparemaniaParceirUrl, '—', e.message);
    return '';
  }
}

// ── Parser de pontuação ───────────────────────────────────────────────────────
// Suporta os formatos que a Comparemania usa por programa:
//   Livelo/Esfera : "= 5 ponto(s) por 1 real"  |  "até 84 ponto(s) por 1 real"
//   Azul          : "5 pt/R$"  |  "4,5 pt/R$"
//   LATAM         : "Cada 1 real gastos = 3 ponto(s) Latam Pass"
//   Smiles        : "você ganha até 26 Smiles"
//   LATAM (nova)  : "6 milhas a cada US$ 1,00"  |  "1 milha a cada R$ 2,00"  → extractACada
function extractPts(g) {
  const ate    = g.match(/até\s+(\d+)/i);
  const eq     = g.match(/=\s+(\d+)/i);
  const azul   = g.match(/(\d+[,.]?\d*)\s*pt\//i);
  const latam  = g.match(/=\s*(\d+)\s*ponto/i);
  const smiles = g.match(/ganha\s+(?:você\s+)?(?:até\s+)?(\d+)\s+smiles/i) || g.match(/ganha\s+até\s+(\d+)\s+smiles/i) || g.match(/(\d+)\s+smiles/i);
  const raw    = ate || eq || latam || smiles || azul;
  if (!raw) return null;
  const pts = parseFloat((raw[1] || '').replace(',', '.'));
  return isNaN(pts) ? null : Math.round(pts) || pts;
}


// Formato "N milhas a cada <moeda> X" (página do LATAM Pass desde 30/09/2026):
//   "6 milhas a cada US$ 1,00"            → 6 por dólar
//   "2 milhas por cada USD 1 gasto"       → 2 por dólar
//   "Até 3 milhas a cada R$ 1 gasto"      → 3 por real
//   "1 milha a cada R$ 2,00 em compras…"  → 0,5 por real
// Devolve { pts, dollar } já normalizado para "por 1 unidade da moeda", ou null.
// A moeda vem do próprio texto, então não depende da lista DOLLAR_EXCEPTIONS.
function extractACada(g) {
  const m = g.match(/(\d+(?:[.,]\d+)?)\s*milhas?\s+(?:a|por)\s+cada\s+(R\$|US\$|U\$|USD)\s*(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const qtd  = parseFloat(m[1].replace(',', '.'));
  const base = parseFloat(m[3].replace(',', '.'));
  if (!(qtd > 0) || !(base > 0)) return null;
  const pts = Math.round((qtd / base) * 100) / 100;
  if (!pts) return null;
  return { pts, dollar: !/^R\$$/i.test(m[2]) };
}

// Normaliza nome de parceiro para exibição (corrige abreviações e capitalização)
function normalizarNomeParceiro(nome) {
  const OVERRIDES = {
    'cea': 'C&A',
  };
  const lower = nome.toLowerCase().trim();
  if (OVERRIDES[lower]) return OVERRIDES[lower];
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}
// O heading do programa na página difere do ID interno
const HEADING_MAP = {
  livelo: 'livelo',
  esfera: 'esfera',
  smiles: 'smiles',
  azul:   'tudo azul',
  latam:  'latam pass',
};

function normalizeHeading(txt) {
  return txt.toLowerCase().trim();
}

// Extrai { parceiro → pts } de uma página HTML do Comparemania
// Nome de parceiro que é só texto de pontuação (sem marca): "De 3 a 11 pts", "até 8 pontos",
// "5 pts/R$", "3 pontos por real", "cashback de 3 a 11 pts".
function pareceRotuloDePontuacao(nome) {
  const s = String(nome || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  return /^(cashback\s+)?((de|ate)\s+)?\d+([.,]\d+)?(\s*a\s*\d+([.,]\d+)?)?\s*(pts?|pontos?)(\s*(\/|por)\s*(r\$|real|reais|us\$|dolar))?\.?$/.test(s);
}

function parseComparemaniaPts(html, progId) {
  const result = {};

  // Remove scripts/styles para evitar falsos positivos
  const clean = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  // Extrai blocos <tr>...</tr> completos com regex não-greedy.
  // Isso evita o problema do split(/<\/tr>/) que falhava quando tags <tr>/<td>
  // tinham atributos, quebras de linha ou entidades HTML nos atributos —
  // resultando em ~54 parceiros perdidos (CEA, Shopee, Boticário, Decolar, etc.)
  const trPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let trMatch;
  while ((trMatch = trPattern.exec(clean)) !== null) {
    const trContent = trMatch[1];

    // Extrai células <td>...</td> completas
    const tdPattern = /<td[^>]*>([\s\S]*?)<\/td>/gi;
    const tds = [];
    let tdMatch;
    while ((tdMatch = tdPattern.exec(trContent)) !== null) {
      tds.push(tdMatch[1]);
    }
    if (tds.length < 2) continue;

    // Primeiro <td>: extrai nome e href via <a>
    const aMatch = tds[0].match(/<a([^>]*)>([\s\S]*?)<\/a>/i);
    if (!aMatch) continue;
    let name = aMatch[2].replace(/<[^>]*>/g, '').trim();
    // Decode entidades HTML (o DOMParser faz isso automaticamente; aqui fazemos manual)
    name = name
      .replace(/&#x([0-9a-fA-F]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
      .replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&shy;/g, '')
      .trim();
    if (!name) continue;
    // Descarta "lojas" que na verdade são rótulos de pontuação cadastrados por engano
    // no Comparemania (ex.: "De 3 a 11 pts", "5 pontos por real") — viravam falso "Novo parceiro".
    if (pareceRotuloDePontuacao(name)) {
      console.warn(`[Parser] ${progId}: ignorado nome que parece pontuação, não loja: "${name}"`);
      continue;
    }

    const hrefMatch = aMatch[1].match(/href=["']([^"']+)["']/i);
    const rawHref = hrefMatch ? hrefMatch[1] : '';
    const partnerLink = rawHref
      ? (rawHref.startsWith('http') ? rawHref : 'https://www.comparemania.com.br' + rawHref)
      : '';

    // Segundo <td>: texto de pontuação (remove tags + decode entidades HTML)
    // Necessário porque o HTML cru pode ter "at&#xE9;" em vez de "até", quebrando o extractPts
    const ptsTxtRaw = tds[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    const ptsTxt = ptsTxtRaw
      .replace(/&#x([0-9a-fA-F]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
      .replace(/&amp;/g, '&').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
      .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&shy;/g, '');
    const aCada = extractACada(ptsTxt);
    const pts = aCada ? aCada.pts : extractPts(ptsTxt);
    if (!pts) continue;

    const DOLLAR_EXCEPTIONS = {
      'hertz':                 ['livelo'],
      'localiza internacional':['livelo'],
      'rentcars':              ['livelo'],
      'travelex':              ['livelo'],
      'booking':               ['livelo'],
      'kaligo':                ['livelo', 'esfera', 'smiles', 'azul', 'latam'],
      'aliexpress':            ['livelo', 'esfera', 'smiles', 'azul', 'latam'],
    };
    const dollar = aCada
      ? aCada.dollar
      : (DOLLAR_EXCEPTIONS[name.toLowerCase().trim()] || []).includes(progId);

    const key = name.toLowerCase().trim();
    if (!result[key] || pts > result[key].pts) {
      result[key] = { pts, dollar, link: partnerLink };
    }
  }

  return result;
}

function decodeEntities(s) {
  return (s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&#0?39;/g, "'");
}

// ── Alerta por e-mail via Resend ──────────────────────────────────────────────
// Push no celular do membro (best-effort). Sem CDV_OP_KEY ou sem celular com
// notificação, não faz nada — o e-mail de dispararAlerta já saiu.
async function pushAlertaCompra(alerta, parceiro, pts) {
  const chave = process.env.CDV_OP_KEY;
  if (!chave || !alerta || !alerta.email) return;
  try {
    const PROXY = process.env.CDV_PROXY_URL || 'https://cdv-proxy-production.up.railway.app';
    const r = await fetch(`${PROXY}/push/notificar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CDV-Op': chave },
      body: JSON.stringify({
        email: alerta.email,
        titulo: `${parceiro}: ${pts} pts/R$ no ${alerta.programa}`,
        corpo: `Sua meta de ${alerta.minPts} pts/R$ foi atingida. Toque para ver no Comparador.`,
        dados: { aba: 'comparador' },
        grupo: 'compras',
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (j && j.entregues) console.log(`[Histórico] Push enviado (${j.entregues}) para ${alerta.email}`);
  } catch (e) {
    console.warn('[Histórico] Push do alerta falhou:', e.message);
  }
}

async function dispararAlerta(alerta, parceiro, pts) {
  if (!RESEND_API_KEY) return;
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from:    'Clube do Viajante <alertas@clubedoviajante.com.br>',
        to:      [alerta.email],
        subject: `🔔 ${parceiro} atingiu ${pts} pts/R$ no ${alerta.programa}`,
        html: `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700;800;900&display=swap');</style>
</head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:'Montserrat',Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:32px 0">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.08);max-width:560px;width:100%">

        <!-- Header -->
        <tr>
          <td style="background:#2a3246;padding:28px 32px;text-align:center">
            <p style="margin:0;font-size:22px;font-weight:800;color:#ffffff;letter-spacing:-0.3px">Clube do Viajante</p>
            <p style="margin:6px 0 0;font-size:11px;font-weight:600;color:#ff585e;letter-spacing:2px;text-transform:uppercase">Alerta de Pontuação</p>
          </td>
        </tr>

        <!-- Ícone -->
        <tr>
          <td style="padding:32px 32px 0;text-align:center">
            <div style="display:inline-block;background:#fff3f3;border-radius:50%;width:64px;height:64px;line-height:64px;font-size:30px;text-align:center">🔔</div>
          </td>
        </tr>

        <!-- Título -->
        <tr>
          <td style="padding:16px 32px 8px;text-align:center">
            <p style="margin:0;font-size:20px;font-weight:800;color:#1a1a2e">Sua meta foi atingida!</p>
            <p style="margin:8px 0 0;font-size:14px;color:#666;line-height:1.5">O parceiro que você monitora atingiu a pontuação configurada.</p>
          </td>
        </tr>

        <!-- Card de destaque -->
        <tr>
          <td style="padding:24px 32px">
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9ff;border:1px solid #e0e4f0;border-radius:10px;overflow:hidden">
              <tr>
                <td style="padding:20px 24px">
                  <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#8a9bbf;text-transform:uppercase;letter-spacing:1px">Parceiro</p>
                  <p style="margin:0;font-size:20px;font-weight:800;color:#2a3246">${parceiro}</p>
                </td>
                <td style="padding:20px 24px;text-align:right;border-left:1px solid #e0e4f0">
                  <p style="margin:0 0 4px;font-size:11px;font-weight:700;color:#8a9bbf;text-transform:uppercase;letter-spacing:1px">Pontuação atual</p>
                  <p style="margin:0;font-size:28px;font-weight:900;color:#ff585e">${pts} <span style="font-size:14px;font-weight:600;color:#8a9bbf">pts/R$</span></p>
                </td>
              </tr>
              <tr>
                <td colspan="2" style="padding:0 24px 20px">
                  <p style="margin:0;font-size:11px;font-weight:700;color:#8a9bbf;text-transform:uppercase;letter-spacing:1px">Programa</p>
                  <p style="margin:4px 0 0;font-size:14px;font-weight:700;color:#2a3246">${alerta.programa.charAt(0).toUpperCase()+alerta.programa.slice(1)}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Info alerta -->
        <tr>
          <td style="padding:0 32px 24px;text-align:center">
            <p style="margin:0;font-size:13px;color:#999">Você configurou um alerta para <strong style="color:#2a3246">${alerta.minPts} pts/R$</strong> neste parceiro.</p>
          </td>
        </tr>

        <!-- CTA -->
        <tr>
          <td style="padding:0 32px 32px;text-align:center">
            <a href="https://davileles.github.io/painel-cdv/" style="display:inline-block;background:#ff585e;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:14px 32px;border-radius:8px;letter-spacing:0.3px">Acessar o Painel →</a>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background:#f8f9ff;padding:20px 32px;text-align:center;border-top:1px solid #e0e4f0">
            <p style="margin:0;font-size:12px;color:#aaa">Este alerta foi enviado automaticamente pelo Clube do Viajante.<br>Após o envio, o alerta é removido automaticamente.</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`,
      }),
    });
    if (res.ok) {
      console.log(`[Histórico] Alerta enviado para ${alerta.email} (${parceiro} ${pts} pts)`);
    } else {
      const err = await res.text();
      console.error(`[Histórico] Falha ao enviar alerta: ${err.slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`[Histórico] Erro ao disparar alerta:`, e.message);
  }
}


// ── Nomes dos programas para exibição ────────────────────────────────────────
const PROG_NAMES = {
  livelo: 'Livelo',
  esfera: 'Esfera',
  smiles: 'Smiles',
  azul:   'Azul Fidelidade',
  latam:  'LATAM Pass',
};

// ── Parceiros com mensagem individual detalhada (Tier 1) ─────────────────────
// Lista definida por pesquisa com membros: parceiros com >= 40% de mencoes.
// Chave = nome lowercase exato como aparece no historico.json
const PARCEIROS_TIER1 = new Set([
  // Viagem (≥40% survey)
  'booking', 'hoteis.com', 'decolar',
  // Marketplace
  'mercado livre', 'casas bahia', 'magazine luiza', 'shopee', 'ponto', 'extra',
  // Esportes
  'netshoes', 'centauro', 'decathlon', 'asics', 'nike', 'adidas',
  // Moda
  'lojas renner', 'riachuelo', 'cea', 'sephora', 'shein',
  // Beleza
  'beleza na web', 'natura', 'insider store',
  // Saúde/Farmácia
  'pague menos', 'drogarias pacheco', 'drogaria são paulo',
  // Alimentação
  'outback',
  // Casa/Eletro
  'electrolux', 'camicado', 'consul',
  // Pet
  'petlove',
  // Joias
  'vivara',
  // Seguros
  'porto seguro',
]);



// Calcula, para um parceiro+programa, a frequência média (em dias) com que a
// pontuação costuma subir e estima a data da próxima alta — usando os últimos
// 12 meses de historico.json. Mesmo critério usado no modal do Comparador
// (painel-cdv/index.html → calcularPadraoAltas), pra manter os números consistentes
// entre o painel e as mensagens do gerador de ofertas.
function calcularFrequenciaAltas(historico, parceiroKey, progId, hoje, pontosHoje) {
  const corteDate = new Date();
  corteDate.setMonth(corteDate.getMonth() - 12);
  const corte = corteDate.toISOString().split('T')[0];
  const datas = Object.keys(historico).filter(d => d >= corte && d <= hoje && d !== hoje).sort();

  const serie = [];
  for (const d of datas) {
    const snap = historico[d] || {};
    const dadosParceiro = snap[parceiroKey] || {};
    const prog = (dadosParceiro.programs || {})[progId];
    const pts = prog != null ? (typeof prog === 'object' ? prog.pts : prog) : null;
    if (pts != null) serie.push({ data: d, pts });
  }
  // Inclui a leitura de hoje quando informada — historico[hoje] só é gravado
  // depois que gerarOfertasVariacao termina, então sem isso a alta detectada
  // agora ficava de fora do cálculo e a "próxima alta" saía defasada.
  if (pontosHoje != null) serie.push({ data: hoje, pts: pontosHoje });

  const altas = [];
  for (let i = 1; i < serie.length; i++) {
    if (serie[i].pts > serie[i - 1].pts) altas.push(serie[i].data);
  }
  if (altas.length < 2) return null;

  const datasAltas = altas.map(d => new Date(d + 'T00:00:00'));
  const gaps = [];
  for (let i = 1; i < datasAltas.length; i++) gaps.push((datasAltas[i] - datasAltas[i - 1]) / 86400000);
  const mediaGap = Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length);
  const ultimaAlta = datasAltas[datasAltas.length - 1];
  const proximaEstimada = new Date(ultimaAlta.getTime() + mediaGap * 86400000);

  return {
    frequenciaDias: mediaGap,
    qtdAltas: altas.length,
    ultimaAltaData: altas[altas.length - 1],
    proximaEstimadaData: proximaEstimada.toISOString().split('T')[0],
  };
}

// (montagem de mensagem e enfileiramento: ver mensagem-radar.js)

// ── Gera ofertas pendentes para variações positivas de pontuação ──────────────
// ── Validade de campanha (Livelo) ────────────────────────────────────────────
// A Livelo publica, em HTML estático e sem login, um JSON embutido com todos os
// parceiros e, para os que estão em campanha promocional, as datas de início e
// fim (`dateStart` / `dateEnd`). É a única das cinco fontes que expõe isso:
// Esfera não publica vigência em lugar nenhum, e Azul/Smiles/LATAM bloqueiam
// acesso automatizado (WAF/403) ou exigem sessão autenticada. Por isso o campo
// de prazo só é preenchido em ofertas Livelo — nos demais programas continua
// vazio, como antes.
const LIVELO_PARCEIROS_URL = 'https://www.livelo.com.br/juntar-pontos/todos-os-parceiros';
const VALIDADES_FILE = path.join(__dirname, 'validades-livelo.json');

// Chave de casamento entre o nome do parceiro no Comparemania e o nome na Livelo.
// Remove acentos, pontuação e espaços; "C&A" e "CEA" convergem para "cea".
function chaveParceiroValidade(nome) {
  return String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' e ')
    .replace(/[^a-z0-9]+/g, '');
}

// Parceiros cujo nome difere entre as duas fontes (chave Livelo → chave Comparemania).
const LIVELO_ALIAS_CHAVE = {
  bibi:               'bibicalcados',
  pontofrio:          'ponto',
  hertzinternacional: 'hertz',
  magalu:             'magazineluiza',
  oboticario:         'boticario',
};

function parseDataLivelo(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// "2026-08-09" → "09/08/2026" (formato que o gerador espera no campo `prazo`)
function isoParaPrazoBr(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// O legalTerms vem com HTML escapado (\u003cp\u003e...) e as vezes com BOM/nbsp.
// Devolve texto corrido pronto para virar item de "Condicoes" na mensagem.
function limparLegalTerms(raw) {
  if (!raw) return '';
  const txt = String(raw)
    .replace(/\\\\u003c/gi, '<').replace(/\\\\u003e/gi, '>')
    .replace(/\\u003c/gi, '<').replace(/\\u003e/gi, '>')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\\"/g, '"')
    .replace(/\\[nrt]/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/[\u200b\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Descarta boilerplate sem informacao ("Consulte o regulamento. Imagens
  // ilustrativas."): so aproveita textos longos e que citam algum numero —
  // data, pontuacao, valor minimo. Sem isso a mensagem ganharia ruido.
  if (txt.length < 60 || !/\d/.test(txt)) return '';
  return txt.length > 400 ? txt.slice(0, 397).trimEnd() + '...' : txt;
}

// "ELETRODOMÉSTICOS" → "Eletrodomésticos"
function titulizarCategoria(nome) {
  return String(nome || '').trim().toLocaleLowerCase('pt-BR')
    .replace(/(^|[\s\-/])([\p{L}])/gu, (_, sep, letra) => sep + letra.toLocaleUpperCase('pt-BR'));
}

function parseValidadesLivelo(html) {
  const out = {};
  // O `categoryParities` delimita o ESCOPO da campanha (ex: Casas Bahia — 4
  // pts/R$ so em eletrodomesticos, moveis e eletroportateis). Diferente do
  // Meliuz, todas as categorias vem com o MESMO valor: nao e segmentacao de
  // taxa, e a lista do que participa. A quebra completa ("3 pts nos demais, 1
  // pt no marketplace") so existe no `legalTerms`, em texto livre — por isso os
  // dois campos sao capturados juntos.
  const re = /"id":"([A-Z0-9]{2,5})","image":"[^"]*","name":"([^"]+)"[\s\S]{0,600}?"parity":\{([\s\S]{0,3500}?)"categoryParities":(\[[\s\S]{0,2000}?\])/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const id = m[1], nome = m[2], bloco = m[3], catsRaw = m[4];
    const campo = (k) => {
      const mm = bloco.match(new RegExp('"' + k + '":"?([^",]*)"?'));
      return mm ? mm[1] : null;
    };
    // Só interessam campanhas promocionais: no estado normal (BAU/CLUB) não há
    // data. Além de PROMOTION (campanha aberta a todos), a Livelo usa
    // PROMOTION_CLUB (pontuação maior para assinantes do Clube Livelo) e
    // PROMOTION_ONLY_CLUB (campanha exclusiva do Clube). As três trazem
    // dateStart/dateEnd e, somadas, representam quase metade das campanhas
    // datadas publicadas no site — considerar só PROMOTION deixava de fora
    // parceiros Tier 1 como Beleza na Web, Hoteis.com, Insider Store e Petlove.
    const campanha = campo('activeCampaign') || '';
    if (!campanha.startsWith('PROMOTION')) continue;
    const dateEnd = parseDataLivelo(campo('dateEnd'));
    if (!dateEnd) continue;

    // Categorias participantes. Parse tolerante: se o JSON vier fora do formato
    // esperado, segue sem categorias em vez de derrubar a coleta inteira.
    let categorias = [];
    try {
      const arr = JSON.parse(catsRaw);
      if (Array.isArray(arr)) {
        categorias = arr
          .map(c => ({ nome: titulizarCategoria(c && c.name), pts: Number(c && c.parity) || null }))
          .filter(c => c.nome);
      }
    } catch (e) { /* formato inesperado — segue sem categorias */ }

    const mLegal = bloco.match(/"legalTerms":"([\s\S]*?)","separator"/);
    const legalTerms = limparLegalTerms(mLegal ? mLegal[1] : '');

    const chaveBase = chaveParceiroValidade(nome);
    const chave = LIVELO_ALIAS_CHAVE[chaveBase] || chaveBase;
    out[chave] = {
      id,
      nome,
      categorias: categorias.length ? categorias : null,
      legalTerms: legalTerms || null,
      dateStart: parseDataLivelo(campo('dateStart')),
      dateEnd,
      parity:     parseFloat(campo('parity')) || null,
      parityClub: parseFloat(campo('parityClub')) || null,
      parityBau:  parseFloat(campo('parityBau')) || null,
      campanha,
    };
  }
  return out;
}

// Link oficial da página de cada parceiro na Livelo (juntar-pontos/parceiros/<slug>/<ID>).
// O redirect do Comparemania às vezes cai numa BUSCA da Livelo (ex.: Magalu →
// livelo.com.br/busca?query=magalu&sellers=...), que não é a página do parceiro
// nem ativa a pontuação. Este mapa (todos os parceiros, com ou sem campanha) vai
// em validades-livelo.json → `links`, e o comparador do painel e as ofertas Tier 1
// usam ele quando o link salvo não é uma página de parceiro.
let linksLiveloOficiais = {};

function parseLinksLivelo(html) {
  const out = {};
  const re = /"id":"([A-Z0-9]{2,5})","image":"[^"]*","name":"([^"]+)"[^{}]{0,400}?"link":"(https?:\/\/[^"]*livelo\.com\.br\/juntar-pontos\/parceiros\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const chaveBase = chaveParceiroValidade(m[2]);
    const chave = LIVELO_ALIAS_CHAVE[chaveBase] || chaveBase;
    if (chave && !out[chave]) out[chave] = m[3].replace(/^https:\/\/livelo\.com\.br/, 'https://www.livelo.com.br');
  }
  return out;
}

// Link salvo é página de parceiro da Livelo? (busca, home e afins não contam)
function ehPaginaParceiroLivelo(url) {
  return /livelo\.com\.br\/juntar-pontos\/parceiros\//i.test(String(url || ''));
}

async function coletarValidadesLivelo() {
  try {
    const html = await fetchDirect(LIVELO_PARCEIROS_URL, 30000);
    const validades = parseValidadesLivelo(html);
    linksLiveloOficiais = parseLinksLivelo(html);
    const total = Object.keys(validades).length;
    console.log(`[Validade] ${Object.keys(linksLiveloOficiais).length} link(s) oficiais de parceiros Livelo.`);
    if (total === 0) {
      console.warn('[Validade] Nenhuma campanha encontrada na Livelo — layout pode ter mudado.');
      return {};
    }
    fs.writeFileSync(VALIDADES_FILE, JSON.stringify(
      { coletadoEm: new Date().toISOString(), items: validades, links: linksLiveloOficiais }, null, 2
    ));
    const porTipo = {};
    for (const v of Object.values(validades)) porTipo[v.campanha] = (porTipo[v.campanha] || 0) + 1;
    const resumoTipos = Object.entries(porTipo).map(([k, n]) => `${k}: ${n}`).join(', ');
    console.log(`[Validade] ${total} campanha(s) Livelo com data de encerramento (${resumoTipos}).`);
    return validades;
  } catch (e) {
    // Falha aqui nunca derruba a coleta: sem validade, a oferta sai como antes.
    console.warn('[Validade] Falha ao coletar validades da Livelo:', e.message);
    return {};
  }
}

// Retorna a data de encerramento (ISO) da campanha de um parceiro, ou null.
// Só devolve algo quando a pontuação da Livelo confere com a que o Comparemania
// reportou — se divergirem, é sinal de que a leitura se refere a outra campanha
// e nesse caso é melhor não exibir prazo nenhum do que exibir um prazo errado.
function campanhaDoParceiro(validadesLivelo, progId, nomeParceiro, ptsNow) {
  if (progId !== 'livelo' || !validadesLivelo) return null;
  const chave = chaveParceiroValidade(nomeParceiro);
  const v = validadesLivelo[chave];
  if (!v || !v.dateEnd) return null;
  // O Comparemania publica sempre a MAIOR pontuação da campanha ("até X pontos
  // por real"), que em campanha de clube é a parityClub e não a parity geral.
  // Por isso qualquer uma das duas confirma que as duas fontes estão olhando
  // para a mesma campanha. Compara arredondado porque extractPts() arredonda
  // (4,5 pts/R$ vira 5).
  const paridades = [v.parity, v.parityClub].filter(p => p != null);
  const confere = ptsNow == null || paridades.length === 0 ||
    paridades.some(p => Math.round(Number(p)) === Math.round(Number(ptsNow)));
  if (!confere) {
    console.log(`[Validade] ${nomeParceiro}: pontuação divergente (Livelo ${paridades.join('/')} x Comparemania ${ptsNow}) — prazo omitido.`);
    return null;
  }
  return v;
}

// Compatibilidade: a oferta agrupada só precisa da data de encerramento.
function validadeDoParceiro(validadesLivelo, progId, nomeParceiro, ptsNow) {
  const v = campanhaDoParceiro(validadesLivelo, progId, nomeParceiro, ptsNow);
  return v ? v.dateEnd : null;
}

async function gerarOfertasVariacao(snapshotAtual, historico, hoje, validadesLivelo) {
  // Compara sempre com o snapshot do dia ANTERIOR (não com coleta anterior do mesmo dia)
  const datasOrdenadas = Object.keys(historico)
    .filter(d => d !== hoje)
    .sort()
    .reverse();

  if (datasOrdenadas.length === 0) {
    console.log('[Variação] Sem coleta anterior — pulando comparação.');
    return;
  }

  const dataAnterior = datasOrdenadas[0];
  const snapshotAnterior = historico[dataAnterior];
  console.log(`[Variação] Comparando com snapshot de ${dataAnterior}`);

  // Carrega controle de notificações do dia (evita mensagens repetidas)
  const notifFile = 'variacoes-notificadas.json';
  let notifRaw = {};
  if (fs.existsSync(notifFile)) {
    try { notifRaw = JSON.parse(fs.readFileSync(notifFile, 'utf8')); } catch (e) {}
  }
  // Limpa entradas com mais de 2 dias
  const notifAtual = {};
  for (const [data, entries] of Object.entries(notifRaw)) {
    if (data >= hoje) notifAtual[data] = entries; // mantém hoje e futuro
  }
  const notifHoje = notifAtual[hoje] || {};

  // Agrupa variações positivas por programa — filtrando as já notificadas hoje
  const variacoesPorProg = {};

  // ── Parceiros novos ─────────────────────────────────────────────────────────
  // Política: parceiro que aparece pela primeira vez num programa dispara uma
  // oferta "Novo parceiro" mesmo sem comparativo. "Primeira vez" = sem registro
  // desse parceiro+programa em NENHUM snapshot anterior do historico.json (não
  // só no de ontem) — assim um programa que ficou zerado por falha de coleta
  // (Smiles/LATAM no Comparemania) não faz todos os parceiros parecerem novos
  // quando volta. Acima de LIMITE_NOVOS_POR_PROG no mesmo programa é tratado
  // como mudança de catálogo/renomeação em massa e não gera mensagem.
  const LIMITE_NOVOS_POR_PROG = 5;
  const jaVistos = new Set();
  for (const d of Object.keys(historico)) {
    if (d === hoje) continue;
    for (const [parc, dados] of Object.entries(historico[d] || {})) {
      for (const [pid, pv] of Object.entries((dados && dados.programs) || {})) {
        const ptsH = typeof pv === 'object' && pv ? pv.pts : pv;
        if (ptsH != null) jaVistos.add(`${parc}__${pid}`);
      }
    }
  }
  const novosPorProg = {};

  for (const [parceiro, dadosAtual] of Object.entries(snapshotAtual)) {
    const dadosAnt = snapshotAnterior[parceiro];

    for (const [progId, progAtual] of Object.entries(dadosAtual.programs || {})) {
      const ptsNow = typeof progAtual === 'object' ? progAtual.pts : progAtual;

      // Parceiro novo neste programa — sem comparativo, vai para a mensagem de novos
      if (!jaVistos.has(`${parceiro}__${progId}`)) {
        const chaveNovo = `${parceiro}__${progId}`;
        if (ptsNow > 0 && notifHoje[chaveNovo] !== ptsNow) {
          if (!novosPorProg[progId]) novosPorProg[progId] = [];
          novosPorProg[progId].push({
            parceiro: normalizarNomeParceiro(parceiro),
            parceiroKey: parceiro,
            chave: chaveNovo,
            ptsNow,
            dollar: typeof progAtual === 'object' ? (progAtual.dollar || false) : false,
          });
        }
        continue;
      }

      if (!dadosAnt) continue; // ausente ontem (mas já visto antes) — não compara
      const progBefore = (dadosAnt.programs || {})[progId];
      const ptsBefore = typeof progBefore === 'object' ? progBefore.pts : progBefore;
      if (!ptsBefore || ptsNow <= ptsBefore) continue; // sem variação positiva

      // Chave única por parceiro+programa
      const chave = `${parceiro}__${progId}`;
      // Já notificado hoje com esse mesmo valor? Pula
      if (notifHoje[chave] === ptsNow) continue;

      if (!variacoesPorProg[progId]) variacoesPorProg[progId] = [];
      variacoesPorProg[progId].push({
        parceiro: normalizarNomeParceiro(parceiro),
        chave,
        ptsBefore,
        ptsNow,
        delta: ptsNow - ptsBefore,
        dollar: typeof progAtual === 'object' ? (progAtual.dollar || false) : false,
      });
    }
  }

  for (const [progId, novos] of Object.entries(novosPorProg)) {
    if (novos.length > LIMITE_NOVOS_POR_PROG) {
      console.log(`[Novo parceiro] ${novos.length} parceiros "novos" em ${progId} de uma vez — provável mudança de catálogo; nenhuma mensagem gerada.`);
      delete novosPorProg[progId];
    }
  }

  const programasComVariacao = Object.keys(variacoesPorProg);
  const programasComNovos = Object.keys(novosPorProg);
  if (programasComVariacao.length === 0 && programasComNovos.length === 0) {
    console.log('[Variação] Nenhuma variação nova para notificar.');
    return;
  }

  if (programasComVariacao.length > 0) console.log(`[Variação] Novas variações em ${programasComVariacao.length} programa(s): ${programasComVariacao.join(', ')}`);
  if (programasComNovos.length > 0) console.log(`[Novo parceiro] Parceiros novos em ${programasComNovos.length} programa(s): ${programasComNovos.join(', ')}`);

  // Lê ofertas-pendentes.json atual
  const pendentesFile = 'ofertas-pendentes.json';
  let pendentesDados = { geradoEm: null, items: [] };
  if (fs.existsSync(pendentesFile)) {
    try { pendentesDados = JSON.parse(fs.readFileSync(pendentesFile, 'utf8')); } catch (e) {}
  }
  const itensPendentes = Array.isArray(pendentesDados.items) ? pendentesDados.items : [];

  const novasOfertas = [];

  for (const progId of programasComVariacao) {
    const progName = PROG_NAMES[progId] || progId;
    const variacoes = variacoesPorProg[progId].sort((a, b) => a.parceiro.localeCompare(b.parceiro, 'pt-BR'));
    const count = variacoes.length;

    // Se TODOS os parceiros que variaram neste programa forem Tier 1, cada um
    // já gera uma mensagem exclusiva e detalhada — a mensagem agrupada seria
    // pura duplicação e por isso não é criada.
    const todosTier1 = variacoes.every(v => PARCEIROS_TIER1.has(v.parceiro.toLowerCase().trim()));

    // Gera descrição linha a linha
    const linhas = variacoes.map(v => {
      const moeda = v.dollar ? 'US$' : 'R$';
      const fim = validadeDoParceiro(validadesLivelo, progId, v.parceiro, v.ptsNow);
      const ateTxt = fim ? ` (até ${isoParaPrazoBr(fim).slice(0, 5)})` : '';
      const descTxt = textoDescontoCurto(v.ptsNow, progId, v.dollar);
      return `🛍️ ${v.parceiro} — ${v.ptsBefore} → ${v.ptsNow} pts/${moeda} (+${v.delta})${descTxt ? ' · ' + descTxt : ''}${ateTxt}`;
    }).join('\n');

    const titulo = `${count} parceiro${count > 1 ? 's tiveram' : ' teve'} aumento de pontuação com ${progName}`;

    const raw = `variacao-${progId}-${new Date().toISOString()}`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;
    const id = 'var_' + hash.toString(36);

    const oferta = {
      id,
      titulo,
      emoji:       '📈',
      resumo:      `${count} parceiro${count > 1 ? 's' : ''} do programa ${progName} ${count > 1 ? 'tiveram' : 'teve'} aumento de pontuação na última atualização do Painel do Clube do Viajante.\n\n${linhas}`,
      descricao:   '',
      programa:    progName,
      bonus:       '',
      prazo:       '',
      categoria:   'compra_bonificada',
      loja:        progName,
      cupom:       '',
      link:        'https://painel.clubedoviajante.com.br',
      importante:  '',
      milheiro:    '',
      tetoTransferencia: '',
      restricoes:  [],
      publicadoEm: new Date().toISOString(),
      tipoVariacao: true,
    };

    if (todosTier1) {
      console.log(`[Variação] Oferta agrupada suprimida (${progName}) — ${count} parceiro(s) com variação, todos Tier 1 (já têm mensagem exclusiva).`);
    } else {
      novasOfertas.push(oferta);
      console.log(`[Variação] Oferta gerada: "${titulo}"`);
    }


    // -- Ofertas individuais para parceiros Tier 1 ----------------------------
    for (const v of variacoes) {
      const parceiroKey = v.parceiro.toLowerCase().trim();
      if (!PARCEIROS_TIER1.has(parceiroKey)) continue;

      // Calcula estatisticas dos ultimos 6 meses para este parceiro+programa
      const datasHistorico = Object.keys(historico).sort();
      const hoje6m = new Date();
      hoje6m.setMonth(hoje6m.getMonth() - 6);
      const corte6m = hoje6m.toISOString().split('T')[0];
      const datas6m = datasHistorico.filter(d => d >= corte6m && d !== hoje);

      const pts6m = [];
      for (const d of datas6m) {
        const snap = historico[d] || {};
        const dadosParceiro = snap[parceiroKey] || {};
        const prog = (dadosParceiro.programs || {})[progId];
        const pts = prog ? (typeof prog === 'object' ? prog.pts : prog) : null;
        if (pts != null) pts6m.push(pts);
      }

      const maxPts6m = Math.max(v.ptsNow, ...(pts6m.length > 0 ? pts6m : [v.ptsBefore]));

      // Recorde histórico: compara a pontuação atual com o MAIOR valor já
      // registrado em todo o historico.json (excluindo o snapshot de hoje).
      // Usa a série completa, e não a janela de 6 meses, para que "recorde"
      // signifique de fato recorde e não apenas máximo do semestre.
      const ptsHistTotal = [];
      for (const d of datasHistorico) {
        if (d === hoje) continue;
        const snapH = historico[d] || {};
        const dadosH = snapH[parceiroKey] || {};
        const progH = (dadosH.programs || {})[progId];
        const ptsH = progH ? (typeof progH === 'object' ? progH.pts : progH) : null;
        if (ptsH != null) ptsHistTotal.push(ptsH);
      }
      const maxHistAnterior = ptsHistTotal.length > 0 ? Math.max(...ptsHistTotal) : v.ptsBefore;
      const isRecorde = v.ptsNow > maxHistAnterior;
      const mediaPts6m = pts6m.length > 0
        ? Math.round(pts6m.reduce((a, b) => a + b, 0) / pts6m.length * 10) / 10
        : v.ptsBefore;

      // Classificação vs. média histórica de 6 meses (mesmo critério de ±20%
      // usado pelo isAboveAverage() do Comparador, pra manter consistência)
      let classificacaoT1 = 'dentro_padrao';
      if (mediaPts6m > 0) {
        if (v.ptsNow >= mediaPts6m * 1.2) classificacaoT1 = 'acima_padrao';
        else if (v.ptsNow <= mediaPts6m * 0.8) classificacaoT1 = 'abaixo_padrao';
      }

      // Padrão de altas (frequência média + próxima alta estimada) — mesmo
      // cálculo do modal do Comparador, usando 12 meses de historico.json.
      const padraoAltasT1 = calcularFrequenciaAltas(historico, parceiroKey, progId, hoje, v.ptsNow);

      const rawT1 = 'variacao-tier1-' + parceiroKey + '-' + progId + '-' + new Date().toISOString();
      let hashT1 = 0;
      for (let i = 0; i < rawT1.length; i++) hashT1 = (hashT1 * 31 + rawT1.charCodeAt(i)) >>> 0;
      const idT1 = 'var_t1_' + hashT1.toString(36);

      // Titulo no formato padrao do gerador CDV
      const moedaT1 = v.dollar ? 'US$' : 'R$';
      const moedaLabelT1 = v.dollar ? 'dólar' : 'real';
      const tituloBaseT1 = v.ptsNow + ' pontos por ' + moedaLabelT1 + ' entre ' + v.parceiro + ' e ' + progName;
      const tituloT1 = isRecorde
        ? '\u{1F525} ' + tituloBaseT1 + ' - RECORDE DE PONTUA\u00c7\u00c3O'
        : tituloBaseT1;

      // Resumo: chamada + dados de pontuação logo abaixo
      const linhasResumoT1 = [
        v.parceiro + ' aumentou sua pontuação de compra bonificada no ' + progName + '.',
        '',
        '* Pontuação anterior: ' + v.ptsBefore + ' pts/' + moedaT1,
        '* Pontuação atual: ' + v.ptsNow + ' pts/' + moedaT1 + ' (+' + v.delta + ')',
        (isRecorde
          ? '* Recorde anterior: ' + maxHistAnterior + ' pts/' + moedaT1
          : '* Maior pontuação (últimos 6 meses): ' + maxPts6m + ' pts/' + moedaT1),
        '* Média (últimos 6 meses): ' + mediaPts6m + ' pts/' + moedaT1,
      ];
      // Logo abaixo da pontuação atual: quanto ela vale em desconto (valor-pontos.js).
      const descT1 = linhaDesconto(v.ptsNow, progId, v.dollar, progName);
      if (descT1) linhasResumoT1.splice(4, 0, descT1);
      if (padraoAltasT1 && padraoAltasT1.frequenciaDias && padraoAltasT1.proximaEstimadaData) {
        const [, mmProxT1, ddProxT1] = padraoAltasT1.proximaEstimadaData.split('-');
        linhasResumoT1.push('* Sobe a cada ~' + padraoAltasT1.frequenciaDias + ' dias. Possível próxima alta: ' + ddProxT1 + '/' + mmProxT1);
      }

      // Validade oficial da campanha — só existe para Livelo (ver comentário em
      // coletarValidadesLivelo). Vira o campo `prazo` da oferta, que o gerador
      // já renderiza como "📆 PRAZO DD/MM/AAAA" na mensagem do WhatsApp.
      const campanhaT1 = campanhaDoParceiro(validadesLivelo, progId, v.parceiro, v.ptsNow);
      const fimCampanhaT1 = campanhaT1 ? campanhaT1.dateEnd : null;
      const prazoT1 = fimCampanhaT1 ? isoParaPrazoBr(fimCampanhaT1) : '';
      // Escopo da campanha: quando a Livelo publica categoryParities, a
      // pontuação do título vale só nessas categorias — sem esta linha a
      // mensagem dá a entender que vale na loja inteira.
      const categoriasT1 = campanhaT1 && campanhaT1.categorias ? campanhaT1.categorias : null;
      if (categoriasT1) {
        linhasResumoT1.push('* Vale para: ' + categoriasT1.map(c => c.nome).join(', '));
      }
      if (prazoT1) {
        linhasResumoT1.push(fimCampanhaT1 === hoje
          ? '* Campanha encerra hoje (' + prazoT1.slice(0, 5) + ')'
          : '* Campanha válida até ' + prazoT1.slice(0, 5));
      }
      const resumoT1 = linhasResumoT1.join('\n');

      // Link direto: busca no historico consolidado (campo links salvo via /parceiros/resolver-links).
      // snapshotAtual é só o snapshot do dia e não carrega links — precisamos buscar no historico.
      const datasComLink = Object.keys(historico).sort().reverse();
      let linkSalvo = '';
      for (const d of datasComLink) {
        const snapD = historico[d] || {};
        const dadosD = snapD[parceiroKey] || {};
        if (dadosD.links && dadosD.links[progId]) {
          linkSalvo = dadosD.links[progId];
          break;
        }
      }
      // Livelo: se o link salvo não for a página do parceiro (ex.: busca da
      // Livelo), usa o link oficial publicado pela própria Livelo.
      if (progId === 'livelo' && !ehPaginaParceiroLivelo(linkSalvo)) {
        const oficial = linksLiveloOficiais[chaveParceiroValidade(parceiroKey)];
        if (oficial) linkSalvo = oficial;
      }
      const linkT1 = linkSalvo || 'https://painel.clubedoviajante.com.br';
      if (!linkSalvo) console.log('[LinkT1] Link não encontrado para ' + parceiroKey + '/' + progId + ' — usando painel.');

      const ofertaT1 = {
        id:        idT1,
        titulo:    tituloT1,
        emoji:     '\u2b50',
        resumo:    resumoT1,
        descricao: '',
        programa:  progName,
        bonus:     '',
        categoria: 'compra_bonificada',
        loja:      v.parceiro,
        prazo:     prazoT1,
        cupom:     '',
        link:      linkT1,
        importante: '',
        milheiro:  '',
        tetoTransferencia: '',
        // Texto oficial da campanha (legalTerms da Livelo). É onde vive a quebra
        // completa que o categoryParities não traz — "3 pts nos demais produtos,
        // 1 pt no marketplace". Vira o bloco *Condições* da mensagem.
        restricoes: campanhaT1 && campanhaT1.legalTerms ? [campanhaT1.legalTerms] : [],
        publicadoEm: new Date().toISOString(),
        tipoVariacao: true,
        tier1: true,
        // Comparação com o histórico já pré-calculada aqui (fonte de verdade = historico.json),
        // pra não precisar reanalisar nada na hora da aprovação — só exibir.
        historicoComparacao: {
          parceiro: v.parceiro,
          programa: progName,
          pontuacaoAtual: v.ptsNow,
          pontuacaoAnterior: v.ptsBefore,
          mediaHistorica6m: mediaPts6m,
          maximoHistorico6m: maxPts6m,
          maximoHistoricoAnterior: maxHistAnterior,
          recorde: isRecorde,
          amostras6m: pts6m.length,
          classificacao: classificacaoT1,
          moeda: moedaT1,
          dataDeteccao: new Date().toISOString().slice(0, 10),
          frequenciaDias: padraoAltasT1 ? padraoAltasT1.frequenciaDias : null,
          proximaEstimadaData: padraoAltasT1 ? padraoAltasT1.proximaEstimadaData : null,
          fimCampanha: fimCampanhaT1 || null,
          categorias: categoriasT1,
        },
      };

      novasOfertas.push(ofertaT1);
      console.log('[Variacao Tier 1] Oferta individual: "' + tituloT1 + '"');
    }

    // Registra parceiros notificados
    for (const v of variacoes) {
      notifHoje[v.chave] = v.ptsNow;
    }
  }

  // ── Ofertas de parceiro novo (uma por programa) ────────────────────────────
  for (const progId of programasComNovos) {
    const progName = PROG_NAMES[progId] || progId;
    const novos = novosPorProg[progId].sort((a, b) => a.parceiro.localeCompare(b.parceiro, 'pt-BR'));
    const count = novos.length;

    const linkDe = (parceiroKey) => {
      for (const d of Object.keys(historico).sort().reverse()) {
        const dd = (historico[d] || {})[parceiroKey] || {};
        if (dd.links && dd.links[progId]) return dd.links[progId];
      }
      return '';
    };

    let titulo, resumo, prazo = '', link = 'https://painel.clubedoviajante.com.br', restricoes = [];
    if (count === 1) {
      const n = novos[0];
      const moeda = n.dollar ? 'US$' : 'R$';
      const moedaLabel = n.dollar ? 'dólar' : 'real';
      const camp = campanhaDoParceiro(validadesLivelo, progId, n.parceiro, n.ptsNow);
      // Nome oficial da Livelo quando casou ("OuroCap" em vez de "Ourocap")
      if (camp && camp.nome) n.parceiro = camp.nome;
      titulo = `🆕 Novo parceiro disponível: ${n.parceiro} com ${n.ptsNow} ponto${n.ptsNow > 1 ? 's' : ''} por ${moedaLabel} na ${progName}`;
      const linhas = [
        `${n.parceiro} passou a ser parceiro da ${progName} e já está pontuando.`,
        '',
        `* Pontuação atual: ${n.ptsNow} pts/${moeda}`,
      ];
      const descN = linhaDesconto(n.ptsNow, progId, n.dollar, progName);
      if (descN) linhas.push(descN);
      if (camp && camp.categorias) linhas.push('* Vale para: ' + camp.categorias.map(x => x.nome).join(', '));
      if (camp && camp.dateEnd) {
        prazo = isoParaPrazoBr(camp.dateEnd);
        linhas.push(camp.dateEnd === hoje ? `* Campanha encerra hoje (${prazo.slice(0, 5)})` : `* Campanha válida até ${prazo.slice(0, 5)}`);
      }
      if (camp && camp.legalTerms) restricoes = [camp.legalTerms];
      resumo = linhas.join('\n');
      link = linkDe(n.parceiroKey) || link;
    } else {
      titulo = `🆕 ${count} novos parceiros disponíveis na ${progName}`;
      const linhas = novos.map(n => {
        const moeda = n.dollar ? 'US$' : 'R$';
        const fim = validadeDoParceiro(validadesLivelo, progId, n.parceiro, n.ptsNow);
        const ateTxt = fim ? ` (até ${isoParaPrazoBr(fim).slice(0, 5)})` : '';
        const descTxt = textoDescontoCurto(n.ptsNow, progId, n.dollar);
        return `🛍️ ${n.parceiro} — ${n.ptsNow} pts/${moeda}${descTxt ? ' · ' + descTxt : ''}${ateTxt}`;
      }).join('\n');
      resumo = `${count} novos parceiros passaram a pontuar na ${progName}, segundo a última atualização do Painel do Clube do Viajante.\n\n${linhas}`;
    }

    const raw = `novo-parceiro-${progId}-${new Date().toISOString()}`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) hash = (hash * 31 + raw.charCodeAt(i)) >>> 0;

    novasOfertas.push({
      id:          'var_novo_' + hash.toString(36),
      titulo,
      emoji:       '🆕',
      resumo,
      descricao:   '',
      programa:    progName,
      bonus:       '',
      prazo,
      categoria:   'compra_bonificada',
      loja:        count === 1 ? novos[0].parceiro : progName,
      cupom:       '',
      link,
      importante:  '',
      milheiro:    '',
      tetoTransferencia: '',
      restricoes,
      publicadoEm: new Date().toISOString(),
      tipoVariacao: true,
      parceiroNovo: true,
    });
    console.log(`[Novo parceiro] Oferta gerada: "${titulo}"`);

    for (const n of novos) notifHoje[n.chave] = n.ptsNow;
  }

  // Salva controle de notificações atualizado
  notifAtual[hoje] = notifHoje;
  fs.writeFileSync(notifFile, JSON.stringify(notifAtual, null, 2));

  // ── Publicação automática ───────────────────────────────────────────────────
  // Estas ofertas vêm de dado próprio e determinístico (o histórico coletado
  // aqui mesmo), então não passam pela aba "Aprovar Ofertas": a mensagem é
  // montada, enviada no grupo do WhatsApp e a oferta entra em ofertas.json —
  // que é o arquivo lido pela aba Radar de Ofertas do painel.
  // Se o enfileiramento falhar (proxy ou Baileys fora do ar), a oferta cai em
  // ofertas-pendentes.json e continua disponível para aprovação manual.
  const { publicadas, naoPublicadas } = await publicarOfertas(novasOfertas, 'Variação');

  // Publicadas entram direto em ofertas.json (fonte da aba Radar do painel)
  if (publicadas.length > 0) {
    let aprovadas = { geradoEm: null, items: [] };
    if (fs.existsSync(OFERTAS_FILE)) {
      try { aprovadas = JSON.parse(fs.readFileSync(OFERTAS_FILE, 'utf8')); } catch (e) {}
    }
    const itensAprovados = Array.isArray(aprovadas.items) ? aprovadas.items : [];
    const idsPublicados = new Set(publicadas.map(o => o.id));
    const itensRadar = [
      ...publicadas,
      ...itensAprovados.filter(o => !idsPublicados.has(o.id)),
    ].slice(0, MAX_OFERTAS_APROVADAS);

    fs.writeFileSync(OFERTAS_FILE, JSON.stringify(
      { geradoEm: new Date().toISOString(), items: itensRadar }, null, 2
    ));
    console.log(`[Variação] ${publicadas.length} oferta(s) publicada(s) no Radar (ofertas.json: ${itensRadar.length} itens).`);
  }

  // O que não foi enviado continua na fila de aprovação manual
  if (naoPublicadas.length > 0) {
    const itensMerged = [...naoPublicadas, ...itensPendentes];
    fs.writeFileSync(pendentesFile, JSON.stringify(
      { geradoEm: new Date().toISOString(), items: itensMerged }, null, 2
    ));
    console.log(`[Variação] ${naoPublicadas.length} oferta(s) adicionada(s) às pendentes.`);
  }
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  // Data no fuso de Brasília — usar UTC fazia a run das 00:0x UTC (21h BRT do dia
  // anterior) gravar a leitura da noite anterior sob a chave do dia seguinte.
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }); // "YYYY-MM-DD"
  console.log(`[Histórico] Iniciando coleta para ${hoje}`);

  // 1. Carrega histórico existente
  let historico = {};
  if (fs.existsSync(HISTORICO_FILE)) {
    try {
      historico = JSON.parse(fs.readFileSync(HISTORICO_FILE, 'utf8'));
    } catch (e) {
      console.warn('[Histórico] historico.json corrompido — iniciando vazio.');
    }
  }

  // 2. Carrega alertas de compra dos membros. Desde 14/11/2026 vivem no repo
  //    PRIVADO de dados (tinham e-mail no repo público): lidos e consumidos pelo
  //    proxy (/alertas-compra, X-CDV-Op). Sem chave ou proxy fora: pula a rodada.
  let alertas = [];
  const PROXY_ALERTAS = process.env.CDV_PROXY_URL || 'https://cdv-proxy-production.up.railway.app';
  const CHAVE_OP = process.env.CDV_OP_KEY || '';
  if (CHAVE_OP) {
    try {
      const rA = await fetch(`${PROXY_ALERTAS}/alertas-compra`, { headers: { 'X-CDV-Op': CHAVE_OP } });
      const jA = await rA.json().catch(() => ({}));
      if (jA && jA.ok && Array.isArray(jA.alertas)) alertas = jA.alertas;
      else console.warn('[Histórico] Alertas de compra não lidos:', rA.status, jA && jA.erro);
    } catch (e) {
      console.warn('[Histórico] Alertas de compra não lidos:', e.message);
    }
  } else {
    console.warn('[Histórico] CDV_OP_KEY ausente — alertas de compra dos membros não avaliados nesta rodada.');
  }

  // 3. Snapshot do dia: { "shopee": { programs: { livelo: 8, esfera: 5 } } }
  const snapshot = {};
  // Contagem por programa — usada na checagem de saúde da coleta logo abaixo.
  const contagemPorPrograma = {};
  const nomesPorPrograma = Object.fromEntries(PROGRAMS.map(p => [p.id, p.name]));
  // Erro final de cada programa — entra no alerta de falha total para dizer a
  // causa real (ex.: HTTP 500 em todos = site do Comparemania fora do ar).
  const errosPorPrograma = {};

  for (const prog of PROGRAMS) {
    contagemPorPrograma[prog.id] = 0;
    console.log(`[Histórico] Coletando ${prog.name}…`);
    try {
      // 503/429/timeout do Comparemania costumam ser passageiros (rajada de
      // requisições seguidas): tenta até 3 vezes com espera crescente.
      // Página que chega incompleta (0 parceiros) também é tratada como falha
      // passageira e tenta de novo — evita alarme falso de "coleta degradada".
      let html;
      for (let tent = 1; ; tent++) {
        try {
          html = await fetchDirect(prog.url);
          if (Object.keys(parseComparemaniaPts(html, prog.id)).length > 0 || tent >= 3) break;
          console.warn(`[Histórico] ${prog.name}: 0 parceiros (página incompleta?) — nova tentativa em ${tent * 10}s`);
          await new Promise(r => setTimeout(r, tent * 10000));
        }
        catch (e) {
          if (tent >= 3) throw e;
          console.warn(`[Histórico] ${prog.name}: ${e.message} — nova tentativa em ${tent * 10}s`);
          await new Promise(r => setTimeout(r, tent * 10000));
        }
      }

      // Sanidade mínima
      const hasContent =
        html.includes('ponto') || html.includes('PONTOS') ||
        html.includes('pt/R$') || /<table[\s\S]*?<tr/i.test(html);
      if (!hasContent) {
        console.warn(`[Histórico] ${prog.name}: resposta inesperada (${html.length} chars), pulando.`);
        errosPorPrograma[prog.id] = `resposta sem pontuação (${html.length} chars)`;
        continue;
      }

      const parceiros = parseComparemaniaPts(html, prog.id);
      const count = Object.keys(parceiros).length;
      contagemPorPrograma[prog.id] = count;
      console.log(`[Histórico] ${prog.name}: ${count} parceiros encontrados`);

      // Popula snapshot
      for (const [key, dados] of Object.entries(parceiros)) {
        const cleanKey = decodeEntities(key).toLowerCase().trim();
        if (!snapshot[cleanKey]) snapshot[cleanKey] = { programs: {} };
        snapshot[cleanKey].programs[prog.id] = { pts: dados.pts, dollar: dados.dollar };
        // Persiste link do programa (um link por programa, ex: links.esfera, links.livelo)
        if (dados.link) {
          if (!snapshot[cleanKey].links) snapshot[cleanKey].links = {};
          snapshot[cleanKey].links[prog.id] = dados.link;
        }
      }
    } catch (e) {
      console.error(`[Histórico] Erro ao coletar ${prog.name}:`, e.message);
      errosPorPrograma[prog.id] = e.name === 'AbortError' ? 'timeout' : e.message.replace(/ para https?:\/\/\S+/, '');
    }
  }

  const totalParceiros = Object.keys(snapshot).length;
  console.log(`[Histórico] Snapshot do dia: ${totalParceiros} parceiros únicos`);

  if (totalParceiros === 0) {
    const erros = Object.values(errosPorPrograma);
    const todos5xx = erros.length === PROGRAMS.length && erros.every(m => /HTTP 5\d\d/.test(m));
    const todos4xx = erros.length === PROGRAMS.length && erros.every(m => /HTTP 4(03|29)/.test(m));
    const causa = todos5xx
      ? 'Causa: o próprio site do Comparemania está fora do ar (erro 5xx em todos os programas). Não há o que corrigir do nosso lado — a próxima rodada tenta de novo.'
      : todos4xx
        ? 'Causa provável: bloqueio de IP/anti-bot do Comparemania (403/429 em todos os programas).'
        : 'Causa provável: mudança estrutural no Comparemania (páginas respondem, mas o parser não extraiu nada) ou falha de rede.';
    await alertarOperador('Coleta Comparemania falhou por completo', [
      'Nenhum parceiro foi coletado em nenhum programa — nada foi salvo.',
      causa,
      '',
      ...PROGRAMS.map(p => `• ${p.name}: ${errosPorPrograma[p.id] || '0 parceiros'}`),
    ]);
    console.error('[Histórico] Nenhum dado coletado — abortando sem salvar.');
    process.exit(1);
  }

  // 3b. Saúde da coleta por programa.
  // O LATAM Pass ficou meses retornando 0 sem ninguém notar: a URL passou a
  // redirecionar para /erro, que responde 200 e contém "ponto", então a checagem
  // hasContent acima passava e o parser simplesmente extraía zero linhas.
  // Comparar a contagem de hoje com a última contagem conhecida pega isso.
  const ajustesQueda = Object.fromEntries(PROGRAMS
    .filter(p => p.baseDesde || p.minBase)
    .map(p => [p.id, { desde: p.baseDesde, minBase: p.minBase }]));
  const quedas = detectarQuedas(contagemPorPrograma, historico, hoje, nomesPorPrograma, 10, ajustesQueda);
  for (const q of quedas) console.warn(`[Histórico] Queda — ${q.nome}: ${q.atual} vs ${q.anterior} (${q.dataRef})`);
  if (!quedas.length) console.log('[Histórico] Saúde da coleta: OK em todos os programas.');

  // 3c. Aviso ao operador (transição + lembrete diário + carência dos
  // programas instáveis) e "✅ normalizada" na volta — ver processarSaude.
  const instaveis = new Set(PROGRAMS.filter(p => p.instavel).map(p => p.id));
  await processarSaude(quedas, contagemPorPrograma, nomesPorPrograma, instaveis);

  // 4. Verifica alertas e dispara os atingidos (consumidos no proxy após enviar)
  const alertasRestantes = [];
  const alertasDisparados = [];
  for (const alerta of alertas) {
    const key = (alerta.parceiro || '').toLowerCase().trim();
    const snap = snapshot[key];
    if (!snap) { alertasRestantes.push(alerta); continue; }
    const progData = snap.programs[alerta.programa];
    const pts = typeof progData === 'object' ? progData.pts : progData;
    if (pts && pts >= alerta.minPts) {
      // Alertas do painel de membros → e-mail via Resend + push no app (se o
      // membro tiver o app com notificações; ver membro-app.js no proxy)
      await dispararAlerta(alerta, alerta.parceiro, pts);
      await pushAlertaCompra(alerta, alerta.parceiro, pts);
      alertasDisparados.push({ email: alerta.email, parceiro: alerta.parceiro, programa: alerta.programa });
      // Não adiciona de volta — alerta consumido após envio
      console.log(`[Histórico] Alerta removido após envio: ${alerta.email} / ${alerta.parceiro} / ${alerta.programa}`);
    } else {
      alertasRestantes.push(alerta);
    }
  }
  // Consome no proxy os que dispararam (os demais seguem no repo de dados)
  if (alertasDisparados.length && CHAVE_OP) {
    try {
      const rC = await fetch(`${PROXY_ALERTAS}/alertas-compra/consumir`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CDV-Op': CHAVE_OP },
        body: JSON.stringify({ itens: alertasDisparados }),
      });
      const jC = await rC.json().catch(() => ({}));
      console.log(`[Histórico] Alertas de compra consumidos: ${jC && jC.removidos}`);
    } catch (e) {
      console.warn('[Histórico] Falha ao consumir alertas de compra:', e.message);
    }
  }

  // 4b. Alertas de oportunidade do concierge (alvo = compra_bonificada)
  //     Vivem em davileles/concierge/alertas-concierge.json e são lidos via proxy.
  //     O envio e o consumo do alerta ficam no proxy (POST /concierge/alerta/disparar),
  //     que resolve o grupo de WhatsApp a partir do cfg.json do concierge (grupoAlertas).
  //     Alertas de transferência bonificada NÃO são avaliados aqui — eles disparam
  //     no proxy, no momento da aprovação da oferta do Radar.
  try {
    const PROXY = process.env.CDV_PROXY_URL || 'https://cdv-proxy-production.up.railway.app';
    // Desde 29/11/2026 as duas rotas exigem a chave de operador (CDV_OP_KEY).
    const hOp = process.env.CDV_OP_KEY ? { 'X-CDV-Op': process.env.CDV_OP_KEY } : {};
    if (!process.env.CDV_OP_KEY) console.warn('[Concierge] CDV_OP_KEY ausente — alertas do concierge não avaliados nesta rodada.');
    const rAl = await fetch(`${PROXY}/concierge/alertas`, { headers: hOp });
    const dAl = await rAl.json();
    const alertasConcierge = (dAl && dAl.data) || [];
    for (const al of alertasConcierge) {
      if ((al.alvo || 'compra_bonificada') !== 'compra_bonificada') continue;
      // Vários parceiros separados por vírgula: dispara pelo primeiro que atingir
      let ptsC = 0, parceiroC = '';
      for (const nomeP of String(al.parceiro || '').split(',').map((s) => s.toLowerCase().trim()).filter(Boolean)) {
        const snapC = snapshot[nomeP];
        if (!snapC || !snapC.programs) continue;
        const pd = snapC.programs[al.programa];
        const p = typeof pd === 'object' && pd ? pd.pts : pd;
        if (p && p >= Number(al.minPts)) { ptsC = p; parceiroC = nomeP; break; }
      }
      if (!ptsC) continue;
      const rD = await fetch(`${PROXY}/concierge/alerta/disparar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...hOp },
        body: JSON.stringify({ id: al.id, pts: ptsC, parceiro: parceiroC })
      });
      const dD = await rD.json().catch(() => ({}));
      console.log(`[Concierge] ${al.parceiro}/${al.programa} = ${ptsC} pts (min ${al.minPts}) → ${dD.ok ? 'enviado' : 'FALHOU: ' + (dD.erro || rD.status)}`);
    }
  } catch (e) {
    console.error('[Concierge] Erro ao processar alertas do concierge:', e.message);
  }


  // 5. Detecta variações positivas e gera ofertas pendentes por programa
  // Validades de campanha da Livelo — coletadas antes das ofertas de variação
  // para que as mensagens já saiam com o prazo de encerramento preenchido.
  const validadesLivelo = await coletarValidadesLivelo();

  await gerarOfertasVariacao(snapshot, historico, hoje, validadesLivelo);

  // 6. Salva snapshot no histórico.
  // Merge com o snapshot já existente do dia: o Comparemania é fonte de verdade
  // apenas para os programas em PROGRAMS (livelo/esfera/azul). Programas gravados
  // por outros coletores (inter, meliuz, tcbuk, tcbus) são preservados — sem isso,
  // a run horária apagava os dados do Méliuz/TopCashback coletados às 09h/18h.
  // Programa que falhou nesta rodada (0 parceiros) NÃO é fonte de verdade:
  // preserva o que as rodadas anteriores do dia gravaram, senão um 503
  // passageiro apaga o dia inteiro de Azul/LATAM do histórico.
  const progsComparemania = new Set(
    PROGRAMS.map(p => p.id).filter(id => contagemPorPrograma[id] > 0)
  );
  const snapExistente = historico[hoje] || {};
  for (const [chave, dados] of Object.entries(snapExistente)) {
    for (const [pid, val] of Object.entries(dados.programs || {})) {
      if (progsComparemania.has(pid)) continue;
      if (!snapshot[chave]) snapshot[chave] = { programs: {} };
      if (!snapshot[chave].programs) snapshot[chave].programs = {};
      snapshot[chave].programs[pid] = val;
    }
    for (const [pid, link] of Object.entries(dados.links || {})) {
      if (progsComparemania.has(pid)) continue;
      if (!snapshot[chave]) continue;
      if (!snapshot[chave].links) snapshot[chave].links = {};
      snapshot[chave].links[pid] = link;
    }
  }
  historico[hoje] = snapshot;

  // Remove dias com mais de 365 dias (mantém ~1 ano rolante)
  const corte = new Date();
  corte.setDate(corte.getDate() - 365);
  const corteStr = corte.toISOString().split('T')[0];
  for (const data of Object.keys(historico)) {
    if (data < corteStr) delete historico[data];
  }

  fs.writeFileSync(HISTORICO_FILE, JSON.stringify(historico, null, 2));
  console.log(`[Histórico] historico.json salvo com ${Object.keys(historico).length} dias.`);
}

main().catch((e) => {
  console.error('[Histórico] Erro fatal:', e);
  process.exit(1);
});
