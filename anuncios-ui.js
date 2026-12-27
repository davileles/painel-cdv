// ── Tela "Anúncios" (compartilhada) — desde 15/12/2026 ───────────────────────
// Servida por GET /anuncios/ui.js (anuncios.js) e usada pelo Gestor CDV e pelo
// painel Tica Promos. Um código só: a diferença entre as duas telas vem dos
// dados (meta, orçamento, seguidores, páginas...), nunca de regra fixa aqui.
//
//   AnunciosMeta.abrir(elemento, { painel: 'cdv' | 'tica', proxy: 'https://...',
//                                  servidor: 'https://...' })
//
// `servidor` (opcional, só Tica) é a base do baileys-server: de lá vêm as
// listas da seção "Sugestões da semana" (GET /grupos/membros/publicos). No CDV
// as listas vêm do proxy (GET /anuncios/publico).
//
// Organização (desde 27/12/2026): a tela é um raciocínio em cinco blocos
// numerados, do mais importante ao mais técnico. Ver "Blocos da tela".
//   1. Está dando certo?                      veredito, 3 cartões, "Mais números"
//                                             (com o gráfico de seguidores) e termos
//   2. O que precisa de decisão agora?        prioridades, verba, plano de ação
//   3. Onde o dinheiro rende e onde não rende? nichos, mais baratos e mais caros,
//                                             anúncio por anúncio (recolhido)
//   4. O que o gestor fez e deu certo?        mudanças e avaliação
//   5. Para onde ir depois?                   temperatura do público e sugestões
//   Detalhe técnico (sem número, tudo recolhido): configuração, públicos, páginas,
//   posições, desligados e sem entrega.
// Bloco sem conteúdo some e a numeração segue sem buraco.
// Limite de itens à vista (desde 27/12/2026): cada lista mostra só os primeiros e
// guarda o resto em "Ver mais" (limitar()), por exemplo 2 ações em aberto; parte
// secundária fica em gaveta(), por exemplo a verba sugerida por nicho.
//
// Parte "Verba" do bloco 2 (desde 22/12/2026, nos dois painéis): sugestões da
// rodada, fila de aprovados e recusados, simulação, regras e fichas de anúncio
// novo, tudo de `operacao` do GET /anuncios. Grava por POST /anuncios/fila e
// /anuncios/regras. Aprovar só registra a decisão: nada vai para a Meta.
//
// "O que o gestor fez", "Avaliação do gestor", "Temperatura do público" e
// "Públicos e configuração" (desde 27/12/2026, nos dois painéis): só leitura, de
// `operacao.gestor`.
//
// Arquivo público: só código, nenhum número nem nome de anúncio. Todo texto que
// vem dos dados entra por textContent. A chave/token é posta pelo wrapper de
// window.fetch de cada painel; nos POSTs do Gestor CDV, cujo wrapper não conhece
// estas rotas, a tela põe X-CDV-Op com window.cdvOpChave (ver enviar()).
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var FUSO = 'America/Sao_Paulo';
  var VELHO_MS = 48 * 3600 * 1000;

  var TOM_ACAO = {
    'Aumentar': 'verde',
    'Conferir preços': 'ambar',
    'Não julgar': 'ambar',
    'Não religar': 'vermelho',
    'Observar': 'ambar',
    'Pausar': 'vermelho',
    'Reduzir': 'vermelho',
    'Refazer': 'ambar',
    'Testar separado': 'ambar'
  };

  // Situação de cada premissa da análise de verba (semana.verba.premissas).
  var TOM_PREMISSA = { 'em observação': 'ambar', 'não vale': 'vermelho', 'vale': 'verde' };

  // Em ordem alfabética (convenção de seletores).
  var ORDENS = [
    { id: 'custo', rotulo: 'Custo (menor primeiro)' },
    { id: 'gasto', rotulo: 'Gasto (maior primeiro)' },
    { id: 'plano', rotulo: 'Plano' }
  ];

  var CSS = [
    '.anm{--anm-card:var(--card,var(--surface));--anm-verde:var(--green,#34d399);--anm-vermelho:var(--red,#f87171);--anm-ambar:var(--amber,#fbbf24);color:var(--text);font-family:inherit;font-size:14px;line-height:1.5;min-width:0;overflow-wrap:anywhere}',
    'body[data-tema="light"] .anm,[data-theme="light"] .anm{--anm-verde:#16a34a;--anm-vermelho:#dc2626;--anm-ambar:#b45309}',
    '.anm *{box-sizing:border-box}',
    '.anm-verde{color:var(--anm-verde)}.anm-vermelho{color:var(--anm-vermelho)}.anm-ambar{color:var(--anm-ambar)}',
    '.anm-topo{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin:0 0 16px}',
    '.anm-titulo{font-size:22px;font-weight:800;line-height:1.2;margin:0 0 4px;letter-spacing:-.3px}',
    '.anm-sub{font-size:12.5px;color:var(--muted);margin:0}',
    '.anm-velho{font-size:12.5px;font-weight:600;color:var(--anm-ambar);margin:4px 0 0}',
    '.anm-btn{flex:none;background:transparent;border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit;font-size:13px;font-weight:700;padding:9px 14px;cursor:pointer;width:auto;text-transform:none;letter-spacing:0}',
    '.anm-btn:hover{border-color:var(--accent);color:var(--accent)}.anm-btn:disabled{opacity:.55;cursor:default}',
    '.anm-btn:focus-visible,.anm-chip:focus-visible,.anm-sel:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-aviso{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:18px;margin:0 0 16px;display:flex;flex-wrap:wrap;align-items:center;gap:12px}',
    '.anm-aviso p{margin:0;flex:1 1 200px}',
    '.anm-resumo{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}',
    '.anm-kpi{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:14px;min-width:0}',
    '.anm-kpi-rot{font-size:12px;font-weight:600;color:var(--muted);margin:0 0 6px;line-height:1.35}',
    '.anm-kpi-val{font-size:22px;font-weight:800;line-height:1.2;margin:0 0 6px;letter-spacing:-.3px}',
    '.anm-kpi-det{font-size:12px;color:var(--muted);margin:0;line-height:1.45}',
    '.anm-explica{font-size:12.5px;color:var(--muted);margin:12px 0 0;max-width:80ch}',
    '.anm-prios{list-style:none;counter-reset:anm;margin:0;padding:0;background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-prios li{counter-increment:anm;position:relative;padding:14px 16px 14px 50px}',
    '.anm-prios li+li{border-top:1px solid var(--border)}',
    '.anm-prios li::before{content:counter(anm);position:absolute;left:16px;top:14px;width:22px;height:22px;border-radius:50%;background:var(--accent);color:#fff;font-size:12px;font-weight:800;line-height:22px;text-align:center}',
    '.anm-prios b{display:block;font-weight:700;margin-bottom:2px}.anm-prios span{color:var(--muted);font-size:13px}',
    '.anm-filtros{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px;margin:0 0 14px}',
    '.anm-chips{display:flex;flex-wrap:wrap;gap:8px;flex:1 1 300px;min-width:0}',
    '.anm-chip{background:transparent;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:inherit;font-size:12.5px;font-weight:600;padding:7px 12px;cursor:pointer;width:auto;text-transform:none;letter-spacing:0}',
    '.anm-chip:hover{color:var(--text)}.anm-chip[aria-pressed="true"]{border-color:var(--accent);color:var(--accent);font-weight:700}',
    '.anm-ordem{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:var(--muted);text-transform:none;letter-spacing:0;margin:0}',
    '.anm-sel{width:auto;max-width:100%;background:var(--surface);border:1px solid var(--border);border-radius:10px;color:var(--text);font:inherit;font-size:13px;font-weight:600;padding:8px 10px;appearance:auto;-webkit-appearance:auto}',
    '.anm-ordem-nota{font-size:12px;color:var(--muted);margin:0 0 12px}',
    '.anm-item{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:16px;margin:0 0 12px;display:grid;grid-template-columns:64px minmax(0,1fr);column-gap:16px;align-items:start}',
    '.anm-mini{width:64px;height:104px;border-radius:8px;object-fit:cover;display:block;background:var(--border)}',
    '.anm-item>.anm-mini{grid-row:1/span 2}',
    '.anm-mini-vazia{opacity:.5}',
    'img.anm-mini{cursor:zoom-in}img.anm-mini:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-zoom{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.9);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;font-family:inherit;color:var(--text,#f5f6fa)}',
    '.anm-zoom *{box-sizing:border-box}',
    '.anm-zoom-caixa{display:flex;flex-direction:column;align-items:center;gap:10px;max-width:92vw;max-height:100%;text-align:center}',
    '.anm-zoom-img{display:block;max-width:92vw;max-height:80vh;height:min(80vh,640px);width:auto;object-fit:contain;border-radius:12px;image-rendering:auto;background:var(--card,var(--surface,#232838))}',
    '.anm-zoom-leg{font-size:14px;font-weight:700;line-height:1.35;margin:0;max-width:60ch;overflow-wrap:anywhere}',
    '.anm-zoom-aviso{font-size:12px;color:var(--muted,#8b92a8);line-height:1.45;margin:0;max-width:60ch}',
    '.anm-zoom .anm-btn{background:var(--surface,#1a1d28)}',
    '.anm-previa{display:inline-block;font-size:12.5px;font-weight:600;color:var(--accent);text-decoration:underline;text-underline-offset:2px;margin:4px 0 0;overflow-wrap:anywhere}',
    '.anm-previa:hover{text-decoration-thickness:2px}.anm-previa:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:4px}',
    '.anm-zoom .anm-zoom-previa{color:var(--accent,#fa5150);text-decoration:none;margin:0;max-width:60ch}',
    '.anm-acao{font-size:13px;font-weight:800;margin:0 0 2px}',
    '.anm-nome{font-size:15.5px;font-weight:700;line-height:1.3;margin:0}',
    '.anm-publico,.anm-verba{font-size:12.5px;color:var(--muted);margin:2px 0 0}.anm-verba b{color:var(--text);font-weight:700}',
    '.anm-corpo{grid-column:2;margin-top:12px;min-width:0}',
    '.anm-pers{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 12px;padding:12px 0;border-top:1px solid var(--border);border-bottom:1px solid var(--border)}',
    '.anm-per-rot{font-size:12px;color:var(--muted);margin:0}',
    '.anm-per-val{font-size:17px;font-weight:800;line-height:1.3;margin:0}',
    '.anm-per-val.anm-vazio{font-size:14px;font-weight:600;color:var(--muted)}',
    '.anm-per-det{font-size:12px;color:var(--muted);margin:2px 0 0;line-height:1.45}',
    '.anm-sug{margin:0;max-width:80ch}.anm-sug b{font-weight:700}',
    '.anm-h3{font-size:13px;font-weight:800;margin:18px 0 8px}',
    '.anm-cri{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--border)}',
    '.anm-cri .anm-mini{flex:none;width:40px;height:64px;border-radius:6px}',
    '.anm-cri>div{min-width:0;flex:1}',
    '.anm-cri-tit{margin:0;font-size:13.5px;font-weight:700}.anm-cri-num{margin:2px 0;font-size:12px;color:var(--muted)}.anm-cri-sug{margin:0;font-size:13px}',
    '.anm-vies{margin:0;padding:0 0 0 18px;list-style:disc}.anm-vies li{margin:0 0 5px;font-size:13px}.anm-vies b{font-weight:700}',
    '.anm-caixa{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:16px;min-width:0}',
    '.anm-graf{position:relative;width:100%;min-height:240px}.anm-graf svg{display:block;touch-action:pan-y}',
    '.anm-graf text{font-family:inherit;font-size:12px;fill:var(--muted)}',
    '.anm-dica{position:absolute;top:0;left:0;pointer-events:none;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:6px 10px;font-size:12px;line-height:1.35;white-space:nowrap;box-shadow:0 4px 14px rgba(0,0,0,.18);visibility:hidden}',
    '.anm-dica b{display:block;font-size:14px;font-weight:800}',
    '.anm-rola{overflow-x:auto;-webkit-overflow-scrolling:touch}.anm-graf+.anm-rola{margin-top:16px}',
    '.anm-tab{border-collapse:collapse;width:100%;font-size:13px}',
    '.anm-tab th{font-size:12px;font-weight:600;color:var(--muted);text-align:right;vertical-align:bottom;padding:8px 10px;border-bottom:1px solid var(--border);white-space:nowrap;text-transform:none;letter-spacing:0}',
    '.anm-tab td{text-align:right;vertical-align:top;padding:9px 10px;border-top:1px solid var(--border);white-space:nowrap;font-variant-numeric:tabular-nums}',
    '.anm-tab th:first-child,.anm-tab td:first-child{text-align:left;padding-left:0}.anm-tab td:first-child{font-weight:600;white-space:normal;min-width:130px}',
    '.anm-tab .anm-txt{text-align:left;white-space:normal;min-width:230px}',
    '.anm-barra+.anm-barra{margin-top:14px}',
    '.anm-barra-cab{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 12px;font-size:13px;margin:0 0 5px}',
    '.anm-barra-num{color:var(--muted);font-size:12.5px;font-variant-numeric:tabular-nums}.anm-barra-num b{font-size:13.5px;font-weight:800}.anm-barra-num b:not([class]){color:var(--text)}',
    '.anm-trilho{position:relative;height:12px}',
    '.anm-trilho::before{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--border)}',
    '.anm-cheio{position:absolute;left:0;top:0;bottom:0;min-width:2px;border-radius:0 4px 4px 0;background:var(--muted)}',
    '.anm-cheio.anm-verde{background:var(--anm-verde)}.anm-cheio.anm-vermelho{background:var(--anm-vermelho)}',
    '.anm-meta{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--text)}',
    '.anm-meta-leg{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--muted);margin:0 0 14px}',
    '.anm-meta-leg i{display:block;height:14px;width:2px;background:var(--text)}',
    '.anm-h3s{font-size:14.5px;font-weight:800;line-height:1.3;margin:20px 0 10px}',
    '.anm-planos{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}',
    '.anm-plano{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:16px;min-width:0}',
    '.anm-plano-tit{font-size:15px;font-weight:800;line-height:1.3;margin:0 0 10px}',
    '.anm-plano-lin{font-size:13px;margin:0 0 6px}.anm-plano-lin b{display:block;font-size:12px;font-weight:600;color:var(--muted)}',
    '.anm-plano-mot{font-size:12.5px;color:var(--muted);margin:10px 0 0;padding-top:10px;border-top:1px solid var(--border)}',
    '.anm-pubs{background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-pub{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px;padding:14px 16px}',
    '.anm-pub+.anm-pub{border-top:1px solid var(--border)}',
    '.anm-pub-txt{flex:1 1 260px;min-width:0}',
    '.anm-pub-nome{font-size:14px;font-weight:700;margin:0}.anm-pub-tipo{font-size:12px;font-weight:600;color:var(--muted);margin-left:6px}',
    '.anm-pub-uso{font-size:12.5px;color:var(--muted);margin:2px 0 0}',
    '.anm-pub-acao{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;flex:0 1 auto;min-width:0}',
    '.anm-pub-st{font-size:12.5px;font-weight:600}.anm-pub-st:empty{display:none}',
    '.anm-pub-sem{font-size:12.5px;color:var(--muted);margin:0}',
    '.anm-sub3{font-size:13.5px;font-weight:800;line-height:1.3;margin:18px 0 6px}',
    '.anm-pot th{white-space:normal;min-width:84px}',
    '.anm-pot-nota{font-size:12.5px;color:var(--muted);margin:8px 0 0;max-width:80ch}',
    '.anm-prem{list-style:none;margin:0;padding:0;background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-prem li{padding:12px 16px}.anm-prem li+li{border-top:1px solid var(--border)}',
    '.anm-prem-tit{margin:0;font-size:14px}.anm-prem-tit b{font-weight:700}',
    '.anm-etq{display:inline-block;margin-left:8px;padding:0 8px;border:1px solid currentColor;border-radius:999px;font-size:11.5px;font-weight:700;line-height:18px;vertical-align:1px;white-space:nowrap}',
    '.anm-etq:not(.anm-verde):not(.anm-ambar):not(.anm-vermelho){color:var(--muted)}',
    '.anm-prem-regra{margin:3px 0 0;font-size:13px}.anm-prem-med{margin:2px 0 0;font-size:12.5px;color:var(--muted)}',
    '.anm-qual{margin:0 0 10px;max-width:80ch}.anm-qual-base{font-size:12.5px;color:var(--muted);margin:0 0 12px;max-width:80ch}',
    '.anm-pa-topo{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;margin:0 0 12px;display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px}',
    '.anm-pa-prog{flex:1 1 260px;min-width:0}',
    '.anm-pa-cont{font-size:12.5px;color:var(--muted);margin:6px 0 0}',
    '.anm-pa{list-style:none;margin:0;padding:0;background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-pa>li{padding:14px 16px}.anm-pa>li+li{border-top:1px solid var(--border)}',
    '.anm-pa-tipo{display:inline-block;font-size:11.5px;font-weight:700;color:var(--muted);margin:0 0 2px}',
    '.anm-pa-tit{margin:0;font-size:14px}.anm-pa-tit b{font-weight:700}',
    '.anm-pa-det{margin:3px 0 0;font-size:13px;max-width:80ch}',
    '.anm-pa-lin{margin:3px 0 0;font-size:12.5px;color:var(--muted);max-width:80ch}',
    '.anm-pa-acoes{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:10px 0 0}',
    '.anm-pa-b{background:transparent;border:1px solid var(--border);border-radius:999px;color:var(--muted);font:inherit;font-size:12px;font-weight:600;padding:5px 10px;cursor:pointer;width:auto;text-transform:none;letter-spacing:0}',
    '.anm-pa-b:hover{color:var(--text)}.anm-pa-b[aria-pressed="true"]{border-color:var(--accent);color:var(--accent);font-weight:700}.anm-pa-b:disabled{opacity:.55;cursor:default}',
    '.anm-pa-b:focus-visible,.anm-pa-nota:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-pa-nota{flex:1 1 180px;min-width:0;width:auto;background:var(--surface);border:1px solid var(--border);border-radius:8px;color:var(--text);font:inherit;font-size:12.5px;padding:5px 8px;margin:0}',
    '.anm-pa-erro{flex-basis:100%;font-size:12.5px;font-weight:600;color:var(--anm-vermelho);margin:0}.anm-pa-erro:empty{display:none}',
    '.anm-pa-vazio{font-size:13px;color:var(--muted);margin:0;padding:14px 16px;background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-conc-sum{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:14px 16px;font-size:14px;font-weight:700;color:var(--text);cursor:pointer}',
    '.anm-conc-sum:hover{border-color:var(--accent)}.anm-conc-sum:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-conc-num{font-size:12.5px;font-weight:400;color:var(--muted);margin-left:8px}',
    '.anm-conc-filtro{display:flex;justify-content:flex-end;margin:12px 0}',
    '.anm-dv-fixo{font-size:13.5px;font-weight:700;margin:0 0 12px;padding:12px 16px;background:var(--anm-card);border:1px solid var(--border);border-radius:12px}',
    '.anm-dv-bloco{margin:12px 0 0}.anm-dv-bloco>.anm-pa,.anm-dv-bloco>.anm-pa-vazio,.anm-dv-bloco>.anm-dv-form{margin-top:10px}',
    '.anm-dv-muda{margin:3px 0 0;font-size:13.5px;font-weight:700}',
    '.anm-dv-peca{margin:8px 0;font-size:13.5px;max-width:80ch;white-space:pre-line}.anm-dv-peca b{display:block;font-size:12px;font-weight:600;color:var(--muted)}',
    '.anm-dv-lista{margin:10px 0 0;padding:0 0 0 18px;font-size:13px;list-style:disc}.anm-dv-lista li{margin:0 0 5px}',
    '.anm-dv-form{background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:16px}',
    '.anm-dv-campos{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,210px),1fr));gap:14px;align-items:start}',
    '.anm-dv-campo{display:block;margin:0;font-size:12.5px;font-weight:600;color:var(--text);text-transform:none;letter-spacing:0}',
    '.anm-dv-campo input{display:block;width:100%;margin:5px 0 4px;background:var(--surface);border:1px solid var(--border);border-radius:8px;color:var(--text);font:inherit;font-size:14px;padding:8px 10px}',
    '.anm-dv-campo input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-dv-campo span{display:block;font-size:12px;font-weight:400;color:var(--muted);line-height:1.4}',
    '.anm-dv-salvar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:16px 0 0}.anm-dv-msg{margin:0;font-size:12.5px;font-weight:600}',
    '.anm-bloco{margin:40px 0 0}.anm-topo+.anm-bloco{margin-top:24px}',
    '.anm-bloco-cab{display:flex;align-items:flex-start;gap:12px;margin:0 0 16px}.anm-bloco-cab>div{min-width:0}',
    '.anm-num{flex:none;width:32px;height:32px;border-radius:9px;background:var(--accent);color:#fff;font-size:16px;font-weight:800;line-height:32px;text-align:center}',
    '.anm-bloco-tit{font-size:19px;font-weight:800;line-height:1.3;margin:3px 0 2px;letter-spacing:-.2px}',
    '.anm-bloco-exp{font-size:13px;color:var(--muted);margin:0;max-width:80ch}',
    '.anm-parte+.anm-parte{margin-top:28px}',
    '.anm-parte-tit{font-size:15.5px;font-weight:800;line-height:1.3;margin:0 0 10px}',
    '.anm-parte-tit+.anm-explica{margin:-4px 0 12px}.anm-parte-tit+.anm-explica+.anm-h3s{margin-top:0}',
    '.anm-veredito{font-size:16px;font-weight:700;line-height:1.45;margin:0 0 14px;padding:14px 16px;background:var(--anm-card);border:1px solid var(--border);border-left:4px solid currentColor;border-radius:12px}',
    '.anm-tres{grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr))}',
    '.anm-dobra{margin:12px 0 0}.anm-dobra-corpo{padding:14px 0 6px}.anm-dobra-corpo>.anm-explica:first-child{margin:0 0 12px}',
    '.anm-dobra-corpo>.anm-resumo+.anm-parte{margin-top:20px}',
    '.anm-pa>li>.anm-dobra{margin:0}.anm-ficha-sum{font-size:14px;cursor:pointer}.anm-ficha-sum:hover{color:var(--accent)}.anm-ficha-sum:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
    '.anm-fim{margin:24px 0 0}.anm-fim .anm-conc{margin:12px 0 0}',
    '.anm-extremos{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px}',
    '.anm-extremos h4{font-size:13px;font-weight:800;margin:0 0 6px}',
    '.anm-ext{list-style:none;margin:0;padding:0}.anm-ext li{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:8px 0;font-size:13.5px}',
    '.anm-ext li+li{border-top:1px solid var(--border)}.anm-ext span{min-width:0}.anm-ext b{flex:none;font-weight:800;font-variant-numeric:tabular-nums}',
    '.anm-termos{margin:0;background:var(--anm-card);border:1px solid var(--border);border-radius:12px;padding:4px 16px}',
    '.anm-termos div{padding:10px 0;font-size:13px}.anm-termos div+div{border-top:1px solid var(--border)}',
    '.anm-termos dt{font-weight:700;margin:0}.anm-termos dd{margin:0;color:var(--muted)}',
    '.anm-tecnico{border-top:1px solid var(--border);padding-top:24px}.anm-tecnico .anm-bloco-tit{font-size:15px;color:var(--muted)}',
    '.anm-tecnico>.anm-dobra>.anm-conc-sum{background:transparent;font-size:13px;font-weight:600;color:var(--muted);padding:11px 14px}',
    '.anm-tecnico>.anm-dobra[open]>.anm-conc-sum{color:var(--text)}',
    '@media(max-width:900px){.anm-resumo:not(.anm-tres){grid-template-columns:repeat(2,minmax(0,1fr))}}',
    '@media(max-width:600px){.anm-bloco-tit{font-size:17px}.anm-veredito{font-size:15px}.anm-item{padding:14px;column-gap:12px}.anm-item>.anm-mini{grid-row:auto}.anm-corpo{grid-column:1/-1}.anm-pers{grid-template-columns:repeat(auto-fit,minmax(120px,1fr))}.anm-kpi{padding:12px}.anm-kpi-val{font-size:18px}.anm-titulo{font-size:19px}.anm-caixa{padding:14px}.anm-resumo{gap:10px}}'
  ].join('\n');

  // ── Utilidades ─────────────────────────────────────────────────────────────
  function el(tag, classe, texto) {
    var n = document.createElement(tag);
    if (classe) n.className = classe;
    if (texto !== undefined && texto !== null) n.textContent = String(texto);
    return n;
  }
  function por(pai) {
    for (var i = 1; i < arguments.length; i++) {
      var f = arguments[i];
      if (f !== null && f !== undefined) pai.appendChild(typeof f === 'string' ? document.createTextNode(f) : f);
    }
    return pai;
  }
  function svg(tag, attrs) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  }
  function lista(v) { return Array.isArray(v) ? v : []; }
  function ehNum(v) { return typeof v === 'number' && isFinite(v); }
  function centavos(v) { return Math.round(v * 100) / 100; }
  function dinheiro(v) {
    // Espaço não quebrável: o "R$" nunca fica sozinho no fim da linha.
    return 'R$\u00a0' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function inteiro(v) { return (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 }); }
  function pct(v) { return (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%'; }
  function decimal(casas) {
    return function (v) { return v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }); };
  }
  function comSinal(v) { return (v > 0 ? '+' : '') + inteiro(v); }
  function divide(a, b) { return ehNum(a) && ehNum(b) && b > 0 ? a / b : null; }
  function cap(s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); }
  function quantos(n, res) { return inteiro(n) + ' ' + (n === 1 ? res.um : res.varios); }

  // Compara o valor como ele aparece (em centavos), para R$ 0,70 bater com a meta de R$ 0,70.
  function tomMeta(custo, meta) {
    if (!ehNum(custo) || !ehNum(meta)) return '';
    return centavos(custo) <= centavos(meta) ? 'verde' : 'vermelho';
  }
  function classeTom(tom) { return tom ? 'anm-' + tom : ''; }
  function tomAcao(acao) { return Object.prototype.hasOwnProperty.call(TOM_ACAO, acao) ? TOM_ACAO[acao] : ''; }

  function dataHora(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    var dia = d.toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' });
    var hora = d.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
    return 'Dados de ' + dia + ' às ' + hora;
  }
  // Dia "AAAA-MM-DD" → número do dia (sem fuso: a data já é de São Paulo).
  function numDia(iso) {
    var p = String(iso).split('-');
    return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5);
  }
  function diaCurto(n) {
    var d = new Date(n * 864e5);
    return ('0' + d.getUTCDate()).slice(-2) + '/' + ('0' + (d.getUTCMonth() + 1)).slice(-2);
  }

  function somaPeriodo(itens, chave) {
    var s = { gasto: 0, resultados: 0, tem: false };
    itens.forEach(function (it) {
      var p = it.periodos && it.periodos[chave];
      if (!p) return;
      s.tem = true; s.gasto += p.gasto || 0; s.resultados += p.resultados || 0;
    });
    s.custo = divide(s.gasto, s.resultados);
    return s;
  }

  // Seguidores que a Meta atribui aos anúncios, no item ou no painel (só @davileles, desde 27/12/2026):
  // atribuidos.d7 e .d30 = {gasto, seguidores, custo}. Ausente ou fora do formato = null, e a tela não mostra nada.
  function atribuido(x, chave) {
    var a = x && x.atribuidos, p = a && typeof a === 'object' ? a[chave] : null;
    return p && typeof p === 'object' && ehNum(p.gasto) && ehNum(p.seguidores) ? p : null;
  }
  function custoAtribuido(p) { return ehNum(p.custo) ? p.custo : divide(p.gasto, p.seguidores); }

  function injetarCss() {
    if (document.getElementById('anm-css')) return;
    var s = document.createElement('style');
    s.id = 'anm-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  // Link "Prévia do anúncio" do Gerenciador (abre o anúncio no feed do Facebook). Só os formatos conhecidos.
  function linkPrevia(url) {
    if (typeof url !== 'string' || url.length > 300) return null;
    if (url.indexOf('https://www.facebook.com/?feed_demo_ad=') !== 0 && url.indexOf('https://fb.me/') !== 0) return null;
    var a = el('a', 'anm-previa', 'Ver o anúncio no Facebook');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function ampliar(src, legenda, origem, previa) {
    var velha = document.querySelector('.anm-zoom');
    if (velha && velha.parentNode) velha.parentNode.removeChild(velha);
    injetarCss();
    var fundo = el('div', 'anm-zoom'), caixa = el('div', 'anm-zoom-caixa'), img = el('img', 'anm-zoom-img');
    fundo.setAttribute('role', 'dialog');
    fundo.setAttribute('aria-modal', 'true');
    fundo.setAttribute('aria-label', legenda ? 'Imagem do anúncio: ' + legenda : 'Imagem do anúncio');
    img.alt = legenda || 'Imagem do anúncio';
    img.src = src;
    var fechar = el('button', 'anm-btn', 'Fechar');
    fechar.type = 'button';
    var abrir = linkPrevia(previa);
    if (abrir) {
      abrir.className = 'anm-btn anm-previa anm-zoom-previa';
      abrir.textContent = 'Abrir o anúncio no Facebook (imagem em tamanho real ou vídeo)';
    }
    caixa.appendChild(img);
    if (legenda) caixa.appendChild(el('p', 'anm-zoom-leg', legenda));
    if (abrir) caixa.appendChild(abrir);
    caixa.appendChild(el('p', 'anm-zoom-aviso', abrir
      ? 'A miniatura é pequena. Use o botão acima para ver a imagem em tamanho real ou assistir ao vídeo.'
      : 'Miniatura guardada na leitura diária. A imagem em tamanho real e o vídeo ficam no Gerenciador de Anúncios.'));
    caixa.appendChild(fechar);
    fundo.appendChild(caixa);
    var fechado = false;
    function sair() {
      if (fechado) return;
      fechado = true;
      document.removeEventListener('keydown', tecla, true);
      if (fundo.parentNode) fundo.parentNode.removeChild(fundo);
      if (origem && origem.focus && document.body.contains(origem)) origem.focus();
    }
    function tecla(e) {
      if (!document.body.contains(fundo)) { document.removeEventListener('keydown', tecla, true); return; }
      if (e.key === 'Escape' || e.key === 'Esc') { e.preventDefault(); e.stopPropagation(); sair(); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        // Foco preso na sobreposição: alterna entre o link do anúncio (quando há) e o Fechar.
        if (abrir && document.activeElement === fechar) abrir.focus();
        else fechar.focus();
      }
    }
    fundo.addEventListener('click', function (e) { if (e.target === fundo) sair(); });
    fechar.addEventListener('click', sair);
    document.addEventListener('keydown', tecla, true);
    document.body.appendChild(fundo);
    fechar.focus();
  }

  function miniatura(dados, chave, legenda, previa) {
    var src = chave && dados.imagens ? dados.imagens[chave] : null;
    if (typeof src === 'string' && src.indexOf('data:image/') === 0) {
      var i = el('img', 'anm-mini');
      i.alt = ''; i.src = src;
      i.tabIndex = 0;
      i.setAttribute('role', 'button');
      i.setAttribute('aria-label', 'Ampliar a imagem do anúncio');
      i.title = 'Clique para ampliar';
      var leg = legenda ? String(legenda) : '';
      i.addEventListener('click', function () { ampliar(src, leg, i, previa); });
      i.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); ampliar(src, leg, i, previa); }
      });
      return i;
    }
    return null;
  }
  // Conteúdo com título, sempre reaproveitado por parte() ou recolher(): nunca vai direto para a tela.
  function secao(titulo, explica) {
    var s = el('section', 'anm-sec');
    s.appendChild(el('h2', 'anm-h2', titulo));
    if (explica) s.appendChild(el('p', 'anm-explica', explica));
    return s;
  }
  // Tira o título (h2) de uma secao() e devolve {titulo, corpo}: o conteúdo é o mesmo, com os mesmos eventos.
  function desmontar(s) {
    var h = s.firstChild, corpo = el('div');
    s.removeChild(h);
    while (s.firstChild) corpo.appendChild(s.firstChild);
    return { titulo: h.textContent, corpo: corpo };
  }
  // secao() vira subparte de um bloco, com subtítulo h3 (o título dela, se não vier outro).
  function parte(s, titulo) {
    if (!s) return null;
    var x = desmontar(s), p = x.corpo;
    p.className = 'anm-parte';
    p.insertBefore(el('h3', 'anm-parte-tit', titulo || x.titulo), p.firstChild);
    return p;
  }
  // Lista fechada que lembra em `abertos` se estava aberta ao recarregar.
  function dobra(abertos, chave, titulo, classe) {
    var det = el('details', classe || 'anm-dobra');
    det.appendChild(el('summary', 'anm-conc-sum', titulo));
    det.open = abertos[chave] === true;
    det.addEventListener('toggle', function () { if (det.isConnected) abertos[chave] = det.open; });
    return det;
  }
  // secao() inteira dentro de uma lista fechada: o título dela vira o summary (se não vier outro).
  function recolher(estado, chave, s, titulo) {
    if (!s) return null;
    var x = desmontar(s);
    x.corpo.className = 'anm-dobra-corpo';
    return por(dobra(estado.abertos, chave, titulo || x.titulo), x.corpo);
  }

  // Lista fechada no fim de `alvo`; devolve o corpo dela, para receber o conteúdo.
  function gaveta(alvo, abertos, chave, titulo) {
    var corpo = el('div', 'anm-dobra-corpo');
    alvo.appendChild(por(dobra(abertos, chave, titulo), corpo));
    return corpo;
  }
  // Põe em `alvo` os `n` primeiros nós e guarda os demais em "Ver mais N ...", sem mudar a ordem.
  // rotulo: {um, varios}. caixa(inicio): cria o elemento que recebe os nós (ul, ol, grade). abrir: força a lista aberta.
  function limitar(alvo, abertos, chave, nos, n, rotulo, caixa, abrir) {
    function grupo(xs, inicio) {
      var g = caixa(inicio);
      xs.forEach(function (x) { g.appendChild(x); });
      return g;
    }
    alvo.appendChild(grupo(nos.slice(0, n), 0));
    if (nos.length <= n) return;
    if (abrir) abertos[chave] = true;
    gaveta(alvo, abertos, chave, 'Ver mais ' + quantos(nos.length - n, rotulo)).appendChild(grupo(nos.slice(n), n));
  }
  function ulPlano() { return el('ul', 'anm-pa'); }

  // ── 1. Cabeçalho ───────────────────────────────────────────────────────────
  function cabecalho(resp, recarregar) {
    var d = resp.dados, topo = el('div', 'anm-topo'), txt = el('div');
    txt.appendChild(el('h1', 'anm-titulo', d.titulo));
    txt.appendChild(el('p', 'anm-sub', [d.conta, dataHora(resp.atualizadoEm)].filter(Boolean).join(' · ')));
    var t = Date.parse(resp.atualizadoEm);
    if (t && Date.now() - t > VELHO_MS) txt.appendChild(el('p', 'anm-velho', 'Dados antigos: peça ao Claude uma nova leitura'));
    var b = el('button', 'anm-btn', 'Atualizar');
    b.type = 'button';
    b.addEventListener('click', recarregar);
    return por(topo, txt, b);
  }

  // POST de uma decisão ao proxy. Gestor CDV: o wrapper de fetch da página só põe a chave nas rotas POST que ele
  // conhece; aqui ela vai junto.
  function enviar(op, rota, corpo, oQue, aoOk, falha) {
    var cab = { 'Content-Type': 'application/json' };
    if (op.painel === 'cdv' && typeof window.cdvOpChave === 'function') {
      var k = window.cdvOpChave(false);
      if (k) cab['X-CDV-Op'] = k;
    }
    window.fetch(op.proxy + rota, { method: 'POST', cache: 'no-store', headers: cab, body: JSON.stringify(corpo) }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (r.status === 401) return falha('Sessão expirada. Entre de novo.');
        if (!r.ok || !j || !j.ok) return falha((j && j.erro) || oQue + ' (HTTP ' + r.status + ').');
        aoOk(j);
      });
    }, function () { falha('Não consegui falar com o servidor.'); });
  }

  // ── 2. Resumo ──────────────────────────────────────────────────────────────
  function cartao(rotulo, valor, detalhe, tom) {
    var c = el('div', 'anm-kpi');
    por(c, el('p', 'anm-kpi-rot', rotulo), el('p', ('anm-kpi-val ' + classeTom(tom)).trim(), valor));
    [].concat(detalhe || []).forEach(function (t) { c.appendChild(el('p', 'anm-kpi-det', t)); });
    return c;
  }
  // Todos os cartões que os dados permitem, na ordem de leitura: [{id, no}]. O bloco 1 escolhe os 3 que ficam à vista.
  function cartoesResumo(d) {
    var r = d.resultado || {}, itens = lista(d.itens), pers = d.periodos || {}, temMeta = ehNum(d.meta);
    var cartoes = [];
    function guardar(id, no) { cartoes.push({ id: id, no: no }); }
    var seg = d.seguidores ? lista(d.seguidores.periodos) : [];
    var atual = seg[seg.length - 1], antes = seg[seg.length - 2];
    var ant = somaPeriodo(itens, 'ant');

    function custoPeriodo(chave, comAnterior) {
      var s = somaPeriodo(itens, chave);
      if (!s.tem || !pers[chave]) return;
      var det = [], tom = temMeta ? tomMeta(s.custo, d.meta) : '';
      if (tom) det.push((tom === 'verde' ? 'Dentro' : 'Acima') + ' da meta de ' + dinheiro(d.meta));
      if (comAnterior && ant.custo !== null) det.push(pers.ant + ': ' + dinheiro(ant.custo));
      if (!comAnterior) det.push(dinheiro(s.gasto) + ', ' + quantos(s.resultados, r));
      guardar(chave, cartao(r.custo + ', ' + pers[chave].replace(/^(Hoje|Ontem)/, function (m) { return m.toLowerCase(); }), s.custo === null ? 'Sem ' + r.varios : dinheiro(s.custo), det, tom));
    }

    if (atual) {
      var cs = divide(atual.gasto, atual.saldo), csAntes = antes ? divide(antes.gasto, antes.saldo) : null;
      guardar('seguidor', cartao('Custo por seguidor, ' + atual.nome, cs === null ? 'Sem saldo' : dinheiro(cs),
        csAntes !== null ? cap(antes.nome) + ': ' + dinheiro(csAntes) : ''));
    }
    var at = atribuido(d, 'd30');
    if (at) {
      var ca = custoAtribuido(at), detAt = [dinheiro(at.gasto) + ', ' + quantos(at.seguidores, { um: 'seguidor', varios: 'seguidores' })];
      if (typeof d.atribuidos.nota === 'string' && d.atribuidos.nota) detAt.push(d.atribuidos.nota);
      guardar('atribuido', cartao('Custo por seguidor atribuído, 30 dias', ca === null ? 'Sem seguidores' : dinheiro(ca), detAt));
    }
    custoPeriodo('d7', true);
    if (temMeta) custoPeriodo('hoje', false);
    if (d.total30) {
      guardar('gasto30', cartao('Gasto, ' + d.total30.rotulo, dinheiro(d.total30.gasto), quantos(d.total30.resultados, r)));
    }
    if (temMeta && itens.length) {
      var hoje = 0, prop = 0;
      itens.forEach(function (it) {
        hoje += it.orcamento || 0;
        prop += ehNum(it.proposto) ? it.proposto : (it.orcamento || 0);
      });
      guardar('verba', cartao('Verba por dia, atual', dinheiro(hoje), 'Recomendada: ' + dinheiro(prop)));
    }
    if (atual) {
      guardar('saldo', cartao('Saldo de seguidores, ' + atual.nome, comSinal(atual.saldo), antes ? cap(antes.nome) + ': ' + comSinal(antes.saldo) : ''));
    }
    return cartoes;
  }

  // ── 2z. Decisões de verba (desde 22/12/2026) ───────────────────────────────
  // resp.operacao = {regras, rodada, fila, execucao, fichas} do painel (arquivos de tsp/anuncios/, repo privado; o
  // cabeçalho do anuncios.js do proxy diz quem grava cada um). Parte que não pôde ser lida vem null.
  var SITUACAO_EXEC = { bloqueado: { rot: 'Bloqueado', tom: 'vermelho' }, pronto: { rot: 'Pronto na simulação', tom: 'verde' }, vencido: { rot: 'Aprovação vencida', tom: 'ambar' } };
  var FORMATOS_FICHA = { carrossel: 'Carrossel', imagem: 'Imagem', video: 'Vídeo' };
  var DIAS_RECUSADAS = 7;
  var SUGESTOES_VISTA = 3, FICHAS_VISTA = 3;
  var APROVACAO_MS = 72 * 3600 * 1000;   // espelho de HORAS_APROVACAO (dados/anuncios/rodada.py)

  function camposRegras(painel) {
    var porQ = painel === 'cdv' ? 'custo por seguidor' : 'custo por entrada', res = painel === 'cdv' ? 'Seguidores' : 'Entradas';
    var per = painel === 'cdv' ? '14 dias' : '7 dias', nulo = painel === 'cdv';
    return [
      { id: 'meta', rot: 'Meta (R$)', dica: 'Quanto você quer pagar: ' + porQ + '.', nulo: nulo },
      { id: 'escalarAte', rot: 'Aumentar até (R$)', dica: 'Sugere aumentar com ' + porQ + ' até este valor.', nulo: nulo },
      { id: 'reduzirAcima', rot: 'Reduzir acima de (R$)', dica: 'Sugere reduzir com ' + porQ + ' acima deste valor e piorando.', nulo: nulo },
      { id: 'pausarAcima', rot: 'Pausar acima de (R$)', dica: 'Sugere pausar com ' + porQ + ' acima deste valor.', nulo: nulo },
      { id: 'tetoDiario', rot: 'Teto por dia (R$, opcional)', dica: 'Sem teto, o total não passa da verba atual.', nulo: true },
      { id: 'passoPct', rot: 'Passo de cada mudança (%)', dica: 'Quanto a verba sobe ou desce por vez. De 5 a 50.' },
      { id: 'diasEntreMudancas', rot: 'Dias entre mudanças', dica: 'Espera depois de mudar a verba ou recusar. De 1 a 14.' },
      { id: 'minGasto', rot: 'Gasto mínimo (R$)', dica: 'Gasto em ' + per + ' para a regra decidir.' },
      { id: 'minResultados', rot: res + ' no mínimo', dica: 'Em ' + per + ', para sugerir aumento.' }
    ];
  }
  // "1.234,56", "0,70" e "0.70" → número; vazio → null; o resto → NaN.
  function lerNumero(txt) {
    var s = String(txt == null ? '' : txt).replace(/R\$|%|\s/g, '');
    if (!s) return null;
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }
  function escreverNumero(v) {
    return ehNum(v) ? v.toLocaleString('pt-BR', { useGrouping: false, maximumFractionDigits: 2, minimumFractionDigits: v % 1 ? 2 : 0 }) : '';
  }
  function diaHora(iso) {
    var t = dataHora(iso);
    return t ? t.replace('Dados de ', '') : '';
  }

  // Devolve {parte, fim}: `fim` são as listas recolhidas (recusadas, avisos, regras), que fecham o bloco 2.
  function decisoesVerba(resp, estado, op) {
    if (!resp.operacao || typeof resp.operacao !== 'object') return null;
    var dv = estado.dv, painel = op.painel === 'cdv' ? 'cdv' : 'tica';
    var o = resp.operacao, rodada = o.rodada && typeof o.rodada === 'object' ? o.rodada : null;
    var s = secao('Decisões de verba', 'Sugestões calculadas depois de cada leitura da Meta, pelas suas regras.');
    var corpo = el('div'), fim = el('div');
    por(s, el('p', 'anm-dv-fixo', 'Aprovar só registra a sua decisão. Nada é enviado para a Meta.'), corpo);

    function decidir(id, decisao, nota, controles, erro, revisao) {
      controles.forEach(function (c) { c.disabled = true; });
      erro.textContent = '';
      var pedido = { painel: op.painel, id: id, decisao: decisao, nota: String(nota || '').trim().slice(0, 280) };
      if (revisao !== undefined) pedido.revisao = revisao;   // ficha: a versão que está na tela
      enviar(op, '/anuncios/fila', pedido,
        'Não consegui gravar a decisão', function (j) {
          o.fila = lista(j.fila);
          delete dv.notas[id];
          pintar(id);
        }, function (msg) {
          controles.forEach(function (c) { c.disabled = false; });
          erro.textContent = msg;
        });
    }
    // Botões de uma proposta (sugestão ou ficha), com nota opcional. travado: motivo para não aprovar.
    function botoes(id, nome, travado, revisao) {
      var caixa = el('div', 'anm-pa-acoes'), erro = el('p', 'anm-pa-erro'), nota = el('input', 'anm-pa-nota');
      var ap = el('button', 'anm-pa-b', 'Aprovar'), re = el('button', 'anm-pa-b', 'Recusar');
      erro.setAttribute('role', 'status');
      ap.type = re.type = 'button';
      ap.setAttribute('aria-label', 'Aprovar: ' + nome); re.setAttribute('aria-label', 'Recusar: ' + nome);
      nota.type = 'text'; nota.maxLength = 280; nota.placeholder = 'Nota (opcional)';
      nota.setAttribute('aria-label', 'Nota para ' + nome);
      nota.value = dv.notas[id] || '';
      nota.addEventListener('input', function () { dv.notas[id] = nota.value; });
      if (travado) { ap.disabled = true; ap.title = travado; }
      var ctl = travado ? [re, nota] : [ap, re, nota];
      ap.addEventListener('click', function () { decidir(id, 'aprovar', nota.value, ctl, erro, revisao); });
      re.addEventListener('click', function () { decidir(id, 'recusar', nota.value, ctl, erro, revisao); });
      return por(caixa, ap, re, nota, erro);
    }
    function mudanca(x) {
      return x.acao === 'Pausar' ? 'Pausar, hoje com ' + dinheiro(x.de) + ' por dia' : 'De ' + dinheiro(x.de) + ' para ' + dinheiro(x.para) + ' por dia';
    }
    function nomeDe(x) { return String((x && (x.nome || x.conjunto)) || 'Sem nome'); }
    // A decisão vale para a proposta atual: ficha com revisão nova e sugestão refeita depois da
    // recusa ou da aprovação vencida pedem outra.
    function decidida(id, dados, ficha) {
      return lista(o.fila).some(function (f) {
        if (f.id !== id) return false;
        if (ficha) return !!f.dados && f.dados.revisao === dados.revisao;
        var em = Date.parse(f.em) || 0;
        return (f.status === 'aprovado' && Date.now() - em <= APROVACAO_MS) || em >= (Date.parse(dados.criadoEm) || 0);
      });
    }

    function linhaFila(f) {
      var li = el('li'), x = f.dados && typeof f.dados === 'object' ? f.dados : {}, ficha = f.tipo === 'ficha', aprovado = f.status === 'aprovado';
      li.appendChild(el('span', 'anm-pa-tipo', ficha ? 'Anúncio novo' : 'Verba'));
      li.appendChild(por(el('p', 'anm-pa-tit'), el('b', '', nomeDe(x)),
        ficha ? null : el('span', ('anm-etq ' + classeTom(tomAcao(x.acao))).trim(), String(x.acao || ''))));
      if (!ficha) li.appendChild(el('p', 'anm-dv-muda', mudanca(x)));
      if (aprovado) {
        var ex = o.execucao, sim = ex && (Date.parse(ex.em) || 0) >= (Date.parse(f.em) || 0)
          ? lista(ex.itens).filter(function (e) { return e && e.id === f.id; })[0] : null;
        if (sim) {
          var st = SITUACAO_EXEC[sim.situacao] || { rot: String(sim.situacao || ''), tom: '' };
          li.appendChild(por(el('p', 'anm-pa-det'), 'Simulação: ' + String(sim.texto || ''), el('span', ('anm-etq ' + classeTom(st.tom)).trim(), st.rot)));
          if (sim.motivo) li.appendChild(el('p', 'anm-pa-lin', String(sim.motivo)));
        } else li.appendChild(el('p', 'anm-pa-det', 'Será conferido na próxima leitura.'));
      }
      var quando = diaHora(f.em);
      li.appendChild(el('p', 'anm-pa-lin', (aprovado ? 'Aprovado' : 'Recusado') + (quando ? ' em ' + quando : '') + '.' + (f.nota ? ' Nota: ' + String(f.nota) : '')));
      var acoes = el('div', 'anm-pa-acoes'), b = el('button', 'anm-pa-b', 'Desfazer'), erro = el('p', 'anm-pa-erro');
      b.type = 'button'; b.setAttribute('aria-label', 'Desfazer: ' + nomeDe(x));
      erro.setAttribute('role', 'status');
      b.addEventListener('click', function () { decidir(f.id, 'desfazer', '', [b], erro); });
      li.appendChild(por(acoes, b, erro));
      return li;
    }
    function ulDe(itens, linha) {
      var ul = el('ul', 'anm-pa');
      itens.forEach(function (x) { ul.appendChild(linha(x)); });
      return ul;
    }
    function porData(a, b) { return (Date.parse(b.em) || 0) - (Date.parse(a.em) || 0); }

    function numeros() {
      if (!rodada) { corpo.appendChild(el('p', 'anm-pa-vazio', 'Ainda sem análise. Ela sai depois da próxima leitura da Meta.')); return; }
      var ate = /^\d{4}-\d{2}-\d{2}$/.test(String(rodada.ate || '')) ? ', com dados até ' + diaCurto(numDia(rodada.ate)) : '';
      corpo.appendChild(el('p', 'anm-qual-base', 'Análise de ' + (diaHora(rodada.atualizadoEm) || 'data desconhecida') + ate + '.'));
      var h = rodada.hoje, caixa = el('div', 'anm-resumo');
      function v(x) { return ehNum(x) ? dinheiro(x) : '—'; }
      por(caixa, cartao('Verba atual por dia', v(rodada.verbaAtual)), cartao('Verba proposta por dia', v(rodada.verbaProposta)),
        cartao('Limite por dia', v(rodada.limite), rodada.regras && ehNum(rodada.regras.tetoDiario) ? 'Seu teto diário' : 'Igual à verba atual, sem teto'),
        cartao('Gasto de hoje', h ? v(h.gasto) : '—', h ? 'Até ' + (diaHora(h.em).split(' às ')[1] || 'agora') : 'Sem leitura parcial'));
      corpo.appendChild(caixa);
    }

    // Item recém-decidido ou com nota em andamento não some dentro de uma lista fechada: ela abre.
    function emUso(x, recem) { return x.id === recem || !!dv.notas[x.id]; }

    // recem: id do item que acabou de mudar de estado.
    function pintar(recem) {
      corpo.textContent = '';
      fim.textContent = '';
      numeros();
      var semFila = !Array.isArray(o.fila), fila = lista(o.fila).filter(Boolean);
      if (semFila) corpo.appendChild(el('p', 'anm-pa-vazio anm-ambar', 'Não consegui ler as suas decisões. Atualize a tela antes de decidir.'));

      var av = rodada ? lista(rodada.avisos) : [];
      var novas = rodada && !semFila ? lista(rodada.sugestoes).filter(function (x) { return x && x.id && !decidida(x.id, x, false); }) : [];
      corpo.appendChild(el('h4', 'anm-h3s', 'Sugestões' + (novas.length ? ' (' + novas.length + ')' : '')));
      if (novas.length) {
        limitar(corpo, dv.abertos, 'maisSugestoes', novas.map(function (x) {
          var li = el('li');
          por(li, por(el('p', 'anm-pa-tit'), el('b', '', nomeDe(x)), el('span', ('anm-etq ' + classeTom(tomAcao(x.acao))).trim(), String(x.acao || ''))),
            el('p', 'anm-dv-muda', mudanca(x)), x.motivo ? el('p', 'anm-pa-det', String(x.motivo)) : null, botoes(x.id, nomeDe(x), ''));
          return li;
        }), SUGESTOES_VISTA, { um: 'sugestão', varios: 'sugestões' }, ulPlano,
          novas.slice(SUGESTOES_VISTA).some(function (x) { return emUso(x, recem); }));
      } else if (rodada && !semFila) corpo.appendChild(el('p', 'anm-pa-vazio', lista(rodada.sugestoes).length ? 'Você já decidiu todas as sugestões desta análise.' : 'Nenhuma mudança de verba sugerida agora.'));

      var apr = fila.filter(function (f) { return f.status === 'aprovado'; }).sort(porData);
      if (apr.length) {
        if (recem && apr.some(function (f) { return f.id === recem; })) dv.abertos.aprovadas = true;
        gaveta(corpo, dv.abertos, 'aprovadas', 'Aprovadas (' + apr.length + ')').appendChild(ulDe(apr, linhaFila));
      }
      var corte = Date.now() - DIAS_RECUSADAS * 864e5;
      var rec = fila.filter(function (f) { return f.status === 'recusado' && (Date.parse(f.em) || 0) >= corte; }).sort(porData);
      if (rec.length) {
        fim.appendChild(por(dobra(dv.abertos, 'recusadas', 'Verbas e anúncios recusados nos últimos ' + DIAS_RECUSADAS + ' dias (' + rec.length + ')', 'anm-dv-bloco'), ulDe(rec, linhaFila)));
      }
      var parados = rodada ? lista(rodada.semMudanca).filter(Boolean) : [];
      if (av.length || parados.length) {
        var det = dobra(dv.abertos, 'avisos', 'Avisos (' + av.length + ') e sem mudança (' + parados.length + ')', 'anm-dv-bloco');
        if (av.length) {
          var ulA = el('ul', 'anm-dv-lista');
          av.forEach(function (t) { ulA.appendChild(el('li', '', t)); });
          det.appendChild(ulA);
        }
        if (parados.length) {
          det.appendChild(ulDe(parados, function (x) { return por(el('li'), por(el('p', 'anm-pa-tit'), el('b', '', nomeDe(x))), el('p', 'anm-pa-lin', String(x.motivo || ''))); }));
        }
        fim.appendChild(det);
      }
      fim.appendChild(formRegras());
      fichas(semFila, recem);
    }

    function formRegras() {
      var det = dobra(dv.abertos, 'regras', 'Regras da verba', 'anm-dv-bloco');
      if (!o.regras || typeof o.regras !== 'object') { det.appendChild(el('p', 'anm-pa-vazio', 'Não consegui ler as regras. Atualize a tela.')); return det; }
      var f = el('form', 'anm-dv-form'), grade = el('div', 'anm-dv-campos'), campos = camposRegras(painel), entradas = {};
      f.noValidate = true;
      f.appendChild(el('p', 'anm-qual-base', painel === 'cdv'
        ? 'Os custos são por seguidor a mais, em 14 dias. Preencha os quatro para receber sugestões.' : 'Os custos são por entrada nos grupos, em 7 dias.'));
      campos.forEach(function (c) {
        var rot = el('label', 'anm-dv-campo', c.rot), i = el('input');
        i.type = 'text'; i.inputMode = 'decimal'; i.autocomplete = 'off'; i.name = c.id;
        i.value = dv.rascunho && c.id in dv.rascunho ? dv.rascunho[c.id] : escreverNumero(o.regras[c.id]);
        i.addEventListener('input', function () { (dv.rascunho = dv.rascunho || {})[c.id] = i.value; msg.textContent = ''; dv.msgRegras = ''; });
        entradas[c.id] = i;
        grade.appendChild(por(rot, i, el('span', '', c.dica)));
      });
      var b = el('button', 'anm-btn', 'Salvar'), msg = el('p', 'anm-dv-msg anm-verde', dv.msgRegras || '');
      b.type = 'submit';
      msg.setAttribute('role', 'status');
      function falha(t, campo) {
        b.disabled = false; msg.className = 'anm-dv-msg anm-vermelho'; msg.textContent = t;
        if (campo) campo.focus();
      }
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var regras = {};
        for (var n = 0; n < campos.length; n++) {
          var c = campos[n], v = lerNumero(entradas[c.id].value);
          if (v === null && !c.nulo) return falha('Preencha: ' + c.rot + '.', entradas[c.id]);
          if (v !== null && !ehNum(v)) return falha('Número inválido em: ' + c.rot + '.', entradas[c.id]);
          regras[c.id] = v;
        }
        b.disabled = true; msg.textContent = '';
        enviar(op, '/anuncios/regras', { painel: op.painel, regras: regras }, 'Não consegui gravar as regras', function (j) {
          o.regras = j.regras; dv.rascunho = null; dv.msgRegras = 'Regras salvas. Vale a partir da próxima análise.';
          var novo = formRegras();
          det.parentNode.replaceChild(novo, det);
          dv.msgRegras = '';
        }, falha);
      });
      det.appendChild(por(f, grade, por(el('div', 'anm-dv-salvar'), b, msg)));
      return det;
    }

    // "a.mp4 (vídeo, 1080 x 1920, 15 s)"
    function descreverMidia(m) {
      var det = [m.tipo === 'video' ? 'vídeo' : m.tipo, ehNum(m.largura) && ehNum(m.altura) ? m.largura + ' x ' + m.altura : '',
        ehNum(m.duracao) ? m.duracao.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s' : ''].filter(Boolean).join(', ');
      return String(m.arquivo || 'Arquivo sem nome') + (det ? ' (' + det + ')' : '');
    }
    // Uma linha por ficha: nome e selo à vista, o conteúdo e os botões ao abrir.
    function fichas(semFila, recem) {
      corpo.appendChild(el('h4', 'anm-h3s', 'Anúncios novos'));
      if (!Array.isArray(o.fichas)) { corpo.appendChild(el('p', 'anm-pa-vazio', 'Não consegui ler as fichas. Atualize a tela.')); return; }
      var fs = o.fichas.filter(function (x) { return x && x.id && (semFila || !decidida(x.id, x, true)); });
      if (!fs.length) {
        corpo.appendChild(el('p', 'anm-pa-vazio', o.fichas.length ? 'Você já decidiu todas as fichas.'
          : 'Nenhuma ficha. Envie a peça pronta na conversa do Claude e a ficha aparece aqui.'));
        return;
      }
      limitar(corpo, dv.abertos, 'maisFichas', fs.map(function (x) {
        if (dv.notas[x.id]) dv.abertos['ficha:' + x.id] = true;
        var det = dobra(dv.abertos, 'ficha:' + x.id, ''), sum = det.firstChild, li = el('div', 'anm-dobra-corpo'), cj = x.conjuntoDestino || {}, pend = lista(x.pendencias), conferida = Array.isArray(x.pendencias);
        sum.className = 'anm-ficha-sum';
        por(sum, el('b', '', nomeDe(x)), el('span', ('anm-etq ' + (pend.length || !conferida ? 'anm-ambar' : 'anm-verde')),
          pend.length ? pend.length + (pend.length === 1 ? ' pendência' : ' pendências') : conferida ? 'Conferida' : 'Sem conferência'));
        [['Título', x.titulo], ['Texto principal', x.textoPrincipal], ['Descrição', x.descricao], ['Botão', x.botao],
          [lista(x.midia).length > 1 ? 'Arquivos' : 'Arquivo', lista(x.midia).filter(Boolean).map(descreverMidia).join('\n')]].forEach(function (p) {
          if (p[1]) li.appendChild(por(el('p', 'anm-dv-peca'), el('b', '', p[0]), String(p[1])));
        });
        [['Formato', FORMATOS_FICHA[x.formato] || x.formato], ['Público', x.publico], ['Destino', x.destino],
          ['Conjunto', cj.nome ? cj.nome + (cj.tipo === 'novo' ? ' (novo)' : '') : ''],
          ['Verba', ehNum(x.verbaDia) ? dinheiro(x.verbaDia) + ' por dia' : cj.tipo === 'existente' ? 'A do conjunto' : ''], ['Observação', x.observacao]].forEach(function (p) {
          if (p[1]) li.appendChild(el('p', 'anm-pa-det', p[0] + ': ' + String(p[1])));
        });
        if (pend.length) {
          var ul = el('ul', 'anm-dv-lista');
          pend.forEach(function (t) { ul.appendChild(el('li', '', t)); });
          li.appendChild(ul);
        }
        if (!semFila) li.appendChild(botoes(x.id, nomeDe(x), pend.length || !conferida ? 'Resolva as pendências antes de aprovar' : '', x.revisao));
        return por(el('li'), por(det, li));
      }), FICHAS_VISTA, { um: 'ficha', varios: 'fichas' }, ulPlano,
        fs.slice(FICHAS_VISTA).some(function (x) { return emUso(x, recem); }));
    }

    pintar();
    return { parte: s, fim: fim };
  }

  // ── 2a. Plano de ação (desde 16/12/2026) ───────────────────────────────────
  // Catálogo em dados.plano (gravado pela rotina, dados/anuncios/atualizar.py) e marcas do Davi em resp.marcas
  // (anuncios/plano-marcas.json, gravadas por POST /anuncios/plano). A conferência automática vem em item.aplicado.
  var STATUS_PLANO = {
    'a-fazer': { rot: 'A fazer', tom: 'ambar', botao: 'A fazer', varios: 'a fazer', um: 'a fazer' },
    'enviado': { rot: 'Enviado ao gestor', tom: '', botao: 'Enviado ao gestor', varios: 'enviados ao gestor', um: 'enviado ao gestor' },
    'aplicado': { rot: 'Aplicado na Meta', tom: 'verde', botao: 'Aplicado na Meta', varios: 'aplicados na Meta', um: 'aplicado na Meta' },
    'descartado': { rot: 'Descartado', tom: '', botao: 'Descartar', varios: 'descartados', um: 'descartado' }
  };
  var ACOES_VISTA = 2;
  var ORDEM_STATUS = ['a-fazer', 'enviado', 'aplicado', 'descartado'];
  // Em aberto fica no bloco 2; concluído vai para a lista recolhida "Ações concluídas" (desde 22/12/2026).
  var ABERTOS_PLANO = ['a-fazer', 'enviado'], CONCLUIDOS_PLANO = ['aplicado', 'descartado'];

  function statusEfetivo(x, marca) {
    var st = marca && marca.status;
    if (st === 'descartado') return 'descartado';
    if (x.aplicado || st === 'aplicado') return 'aplicado';
    if (st === 'enviado') return 'enviado';
    return 'a-fazer';
  }
  function seloStatus(st) {
    var s = STATUS_PLANO[st] || STATUS_PLANO['a-fazer'];
    return el('span', ('anm-etq ' + classeTom(s.tom)).trim(), s.rot);
  }
  function diaMes(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    return d.toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' });
  }
  function itensPlano(d) {
    return d.plano && typeof d.plano === 'object' ? lista(d.plano.itens).filter(function (x) { return x && typeof x.id === 'string'; }) : [];
  }
  // Mesma regra do id_seguro de atualizar.py: o id do item dentro de "item:<id>:<ação>".
  function idSeguro(v) {
    var s = String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return s.slice(0, 48) || 'x';
  }
  // Selo do plano para o cartão de um anúncio (item vigente "item:<id>:..."), ou null.
  function seloDoItem(it, d, estado) {
    var pref = 'item:' + idSeguro(it.id) + ':', marcas = (estado && estado.marcas) || {};
    var x = itensPlano(d).filter(function (p) { return p.vigente === true && p.id.indexOf(pref) === 0; })[0];
    return x ? seloStatus(statusEfetivo(x, marcas[x.id])) : null;
  }

  // Quando a ação foi concluída (ms): a marca do Davi ou, sem ela, a conferência na Meta.
  function concluidoEm(v, marca) {
    var em = marca && marca.status === v.st ? marca.em : (v.st === 'aplicado' && v.x.aplicado ? v.x.aplicado.em : '');
    return Date.parse(em) || 0;
  }
  // Seletor "Mostrar": "Todos" e depois os status em ordem alfabética (convenção de seletores).
  function filtroPlano(status, cont, atual, aoMudar) {
    var rot = el('label', 'anm-ordem', 'Mostrar'), sel = el('select', 'anm-sel'), total = 0;
    status.forEach(function (k) { total += cont[k]; });
    [{ id: '', rot: 'Todos', n: total }].concat(status.map(function (k) { return { id: k, rot: STATUS_PLANO[k].rot, n: cont[k] }; })
      .sort(function (a, b) { return a.rot.localeCompare(b.rot, 'pt-BR'); })).forEach(function (f) {
      var o = el('option', '', f.rot + ' (' + inteiro(f.n) + ')');
      o.value = f.id; sel.appendChild(o);
    });
    sel.value = atual;
    sel.addEventListener('change', function () { aoMudar(sel.value); });
    return por(rot, sel);
  }

  // Devolve {parte, fim}: as ações em aberto e, em `fim`, a lista recolhida "Ações concluídas", quando há alguma.
  function planoAcao(d, estado, op) {
    if (!d.plano || typeof d.plano !== 'object' || !Array.isArray(d.plano.itens)) return null;
    var s = secao('Plano de ação', 'As ações sugeridas que ainda estão em aberto. Marque cada ação conforme ela avança. ' +
      'Ao marcar como aplicada ou descartada, ela vai para Ações concluídas. ' +
      'Mudança de verba, conjunto desligado, configuração corrigida e listas de público são conferidos na Meta automaticamente.');
    var corpo = el('div'), fim = el('div');
    s.appendChild(corpo);

    // recem: id da ação que acabou de ser marcada (se cair em "Ver mais", a lista abre).
    function pintar(recem) {
      var marcas = estado.marcas || {};
      var vis = itensPlano(d).filter(function (x) { return x.vigente === true || marcas[x.id] || x.aplicado; })
        .map(function (x) { return { x: x, st: statusEfetivo(x, marcas[x.id]) }; });
      var cont = { 'a-fazer': 0, 'enviado': 0, 'aplicado': 0, 'descartado': 0 };
      vis.forEach(function (v) { cont[v.st]++; });
      if (ABERTOS_PLANO.indexOf(estado.planoFiltro) < 0) estado.planoFiltro = '';
      if (CONCLUIDOS_PLANO.indexOf(estado.concluidasFiltro) < 0) estado.concluidasFiltro = '';
      corpo.textContent = '';

      // Topo: progresso, contadores e filtro
      var resolvidos = cont.aplicado + cont.descartado, total = vis.length;
      var topo = el('div', 'anm-pa-topo'), prog = el('div', 'anm-pa-prog');
      prog.appendChild(barra('Progresso', por(el('span', 'anm-barra-num'), el('b', '', inteiro(resolvidos) + ' de ' + inteiro(total)),
        ' ' + (resolvidos === 1 ? 'resolvido' : 'resolvidos')), total ? resolvidos / total * 100 : 0, 'verde', null));
      prog.appendChild(el('p', 'anm-pa-cont', ORDEM_STATUS.map(function (k) {
        return inteiro(cont[k]) + ' ' + (cont[k] === 1 ? STATUS_PLANO[k].um : STATUS_PLANO[k].varios);
      }).join(', ') + '.'));
      corpo.appendChild(por(topo, prog,
        filtroPlano(ABERTOS_PLANO, cont, estado.planoFiltro, function (v) { estado.planoFiltro = v; pintar(); })));

      pintarConcluidas(vis.filter(function (v) { return CONCLUIDOS_PLANO.indexOf(v.st) >= 0; }), cont, marcas);

      var mostrar = vis.filter(function (v) {
        return estado.planoFiltro ? v.st === estado.planoFiltro : ABERTOS_PLANO.indexOf(v.st) >= 0;
      });
      mostrar.sort(function (a, b) {
        return ORDEM_STATUS.indexOf(a.st) - ORDEM_STATUS.indexOf(b.st) ||
          String(b.x.criadoEm || '').localeCompare(String(a.x.criadoEm || ''));
      });
      if (!mostrar.length) {
        corpo.appendChild(el('p', 'anm-pa-vazio', !total ? 'Nenhuma ação sugerida agora.'
          : estado.planoFiltro ? 'Nenhuma ação com este status.' : 'Nenhuma ação em aberto.'));
        return;
      }
      limitar(corpo, estado.abertos, 'maisAcoes', mostrar.map(function (v) { return linhaPlano(v.x, v.st, marcas[v.x.id]); }), ACOES_VISTA,
        { um: 'ação', varios: 'ações' }, ulPlano, mostrar.slice(ACOES_VISTA).some(function (v) { return v.x.id === recem; }));
    }

    function pintarConcluidas(conc, cont, marcas) {
      fim.textContent = '';
      if (!conc.length) return;
      var det = el('details', 'anm-conc'), sum = el('summary', 'anm-conc-sum');
      por(sum, 'Ações concluídas (' + inteiro(conc.length) + ')', ' ',
        el('span', 'anm-conc-num', inteiro(cont.aplicado) + (cont.aplicado === 1 ? ' aplicada' : ' aplicadas') + ' na Meta, ' +
          inteiro(cont.descartado) + (cont.descartado === 1 ? ' descartada' : ' descartadas')));
      det.open = estado.concluidasAberto === true;
      det.addEventListener('toggle', function () { if (det.isConnected) estado.concluidasAberto = det.open; });
      por(det, sum, por(el('div', 'anm-conc-filtro'),
        filtroPlano(CONCLUIDOS_PLANO, cont, estado.concluidasFiltro, function (v) { estado.concluidasFiltro = v; pintar(); })));

      var mostrar = conc.filter(function (v) { return !estado.concluidasFiltro || v.st === estado.concluidasFiltro; });
      mostrar.sort(function (a, b) { return concluidoEm(b, marcas[b.x.id]) - concluidoEm(a, marcas[a.x.id]); });
      det.appendChild(mostrar.length ? listaPlano(mostrar, marcas) : el('p', 'anm-pa-vazio', 'Nenhuma ação com este status.'));
      fim.appendChild(det);
    }

    function listaPlano(itens, marcas) {
      var ul = el('ul', 'anm-pa');
      itens.forEach(function (v) { ul.appendChild(linhaPlano(v.x, v.st, marcas[v.x.id])); });
      return ul;
    }

    function linhaPlano(x, st, marca) {
      var li = el('li');
      li.appendChild(el('span', 'anm-pa-tipo', x.tipo || 'Ação'));
      li.appendChild(por(el('p', 'anm-pa-tit'), el('b', '', String(x.titulo || '')), seloStatus(st),
        x.vigente === true ? null : el('span', 'anm-etq', 'Saiu das sugestões')));
      if (x.detalhe) li.appendChild(el('p', 'anm-pa-det', String(x.detalhe)));
      if (x.aplicado && typeof x.aplicado === 'object') {
        var dm = diaMes(x.aplicado.em);
        li.appendChild(el('p', 'anm-pa-lin', 'Conferido na Meta' + (dm ? ' em ' + dm : '') + ': ' + String(x.aplicado.texto || '')));
      } else if (ABERTOS_PLANO.indexOf(st) >= 0 && x.conferencia && typeof x.conferencia.texto === 'string' && x.conferencia.texto) {
        var dc = diaMes(x.conferencia.em);
        li.appendChild(el('p', 'anm-pa-lin', 'Última conferência na Meta' + (dc ? ' em ' + dc : '') + ': ' + x.conferencia.texto));
      }
      if (marca) {
        var dmm = diaMes(marca.em);
        li.appendChild(el('p', 'anm-pa-lin', (dmm ? 'Marcado em ' + dmm + '.' : 'Marcado.') + (marca.nota ? ' Nota: ' + String(marca.nota) : '')));
      }
      var acoes = el('div', 'anm-pa-acoes'), botoes = [], erro = el('p', 'anm-pa-erro');
      erro.setAttribute('role', 'status');
      var nota = el('input', 'anm-pa-nota');
      nota.type = 'text'; nota.maxLength = 280; nota.placeholder = 'Nota (opcional)';
      nota.setAttribute('aria-label', 'Nota');
      nota.value = marca && typeof marca.nota === 'string' ? marca.nota : '';
      ORDEM_STATUS.forEach(function (k) {
        var b = el('button', 'anm-pa-b', STATUS_PLANO[k].botao);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(k === st));
        b.addEventListener('click', function () { marcar(x.id, k, nota.value, botoes, nota, erro); });
        botoes.push(b);
        acoes.appendChild(b);
      });
      por(acoes, nota, erro);
      li.appendChild(acoes);
      return li;
    }

    function marcar(id, status, notaTxt, botoes, nota, erro) {
      botoes.forEach(function (b) { b.disabled = true; });
      nota.disabled = true;
      erro.textContent = '';
      function falha(msg) {
        botoes.forEach(function (b) { b.disabled = false; });
        nota.disabled = false;
        erro.textContent = msg;
      }
      enviar(op, '/anuncios/plano', { painel: op.painel, id: id, status: status, nota: String(notaTxt || '').trim().slice(0, 280) },
        'Não consegui gravar a marcação', function (j) {
          estado.marcas = j.marcas && typeof j.marcas === 'object' ? j.marcas : {};
          pintar(id);
        }, falha);
    }

    pintar();
    return { parte: s, fim: fim };
  }

  // ── 3. Prioridades ─────────────────────────────────────────────────────────
  function prioridades(d, estado) {
    var ps = lista(d.prioridades);
    if (!ps.length) return null;
    var s = secao('O que fazer agora');
    limitar(s, estado.abertos, 'maisPrioridades', ps.map(function (p) { return por(el('li'), el('b', '', p.titulo), el('span', '', p.texto)); }), 3,
      { um: 'prioridade', varios: 'prioridades' }, function (inicio) {
        var ol = el('ol', 'anm-prios');
        if (inicio) { ol.start = inicio + 1; ol.style.counterReset = 'anm ' + inicio; }   // segue a numeração
        return ol;
      });
    return s;
  }

  // ── 3a. Indicadores por nicho (Tica, todo dia) ─────────────────────────────
  // Gravado pela rotina diária em paineis.tica.nichos: anúncios dos 7 dias + permanência e cliques nos grupos.
  function indicadoresNichos(d, estado) {
    var b = d.nichos && typeof d.nichos === 'object' ? d.nichos : null;
    var linhas = b ? lista(b.linhas).filter(Boolean) : [];
    if (!linhas.length) return null;
    var s = secao('Indicadores por nicho', (b.periodo ? 'Anúncios de ' + b.periodo + '. ' : '') +
      'Permanência e cliques em links medidos nos grupos. Atualizado todo dia.');
    function comVariacao(v, ant, f) {
      if (!ehNum(v)) return '—';
      var txt = f(v);
      if (ehNum(ant) && ant > 0) {
        var x = Math.round((v / ant - 1) * 100);
        txt += ' (' + (x > 0 ? '+' : '') + x + '%)';
      }
      return txt;
    }
    function diasPagar(v) {
      if (!ehNum(v)) return '—';
      return v > 180 ? 'mais de 180' : inteiro(v) + (v === 1 ? ' dia' : ' dias');
    }
    function quadro(alvo, colunas, dados) {
      var t = tabela(colunas, dados);
      t.classList.add('anm-pot');
      alvo.appendChild(por(el('div', 'anm-caixa'), t));
    }
    // Só "No anúncio" fica à vista; as outras tabelas e as notas longas ficam em gavetas.
    var noGrupo = s, noRetorno = s;
    // "Vários nichos" (item que junta conjuntos de nichos diferentes) só tem sentido na parte do anúncio.
    var doNicho = linhas.filter(function (l) { return l.nome !== 'Vários nichos'; });
    s.appendChild(el('p', 'anm-sub3', 'No anúncio'));
    quadro(s,
      [{ rot: 'Nicho' }, { rot: 'Investido' }, { rot: 'CPM' }, { rot: 'Cliques no anúncio' }, { rot: 'Entradas' },
        { rot: 'Custo por entrada' }],
      linhas.map(function (l) {
        return [String(l.nome || ''), ouTraco(l.gasto, dinheiro), comVariacao(l.cpm, l.cpmAnt, dinheiro),
          ouTraco(l.cliquesAnuncio, inteiro), ouTraco(l.entradas, inteiro), comVariacao(l.custoEntrada, l.custoEntradaAnt, dinheiro)];
      }));
    if (doNicho.length) {
      noGrupo = gaveta(s, estado.abertos, 'nichosGrupo', 'No grupo');
      quadro(noGrupo,
        [{ rot: 'Nicho' }, { rot: 'Fica 7 dias' }, { rot: 'Fica 15 dias' }, { rot: 'Fica 30 dias' },
          { rot: 'Também está no Geral' }, { rot: 'Saídas por 100 membros por dia' }, { rot: 'Ofertas por grupo por dia' }, { rot: 'Cliques em links' },
          { rot: 'Cliques por 100 membros por dia' }],
        doNicho.map(function (l) {
          return [String(l.nome || ''), ouTraco(l.ficou7, pct), ouTraco(l.ficou15, pct), ouTraco(l.ficou30, pct),
            ouTraco(l.tambemNoGeral, pct), ouTraco(l.saidasPor100, decimal(2)), ouTraco(l.enviosPorGrupoDia, decimal(1)), ouTraco(l.cliquesLinks, inteiro),
            ouTraco(l.cliquesPor100, decimal(2))];
        }));
      // Sobreposição com o Geral (registro de membros): nota só quando alguma linha tem valor.
      if (doNicho.some(function (l) { return ehNum(l.tambemNoGeral); })) {
        var desde = '';
        var md = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(b.registroDesde || ''));
        if (md) {
          var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro',
            'novembro', 'dezembro'];
          var mi = parseInt(md[2], 10) - 1;
          if (mi >= 0 && mi < 12) desde = ', entre quem entrou desde ' + MESES[mi] + ' de ' + md[1];
        }
        noGrupo.appendChild(el('p', 'anm-pot-nota', 'Também está no Geral: parte dos membros do nicho que também está em algum ' +
          'grupo geral' + desde + '.'));
      }
      // Comissão medida pelo link (ID da Amazon por grupo, nicho no sub_id da Shopee, etiqueta do grupo no Mercado
      // Livre): cada coluna só aparece com algum valor.
      var temAmz = doNicho.some(function (l) { return ehNum(l.comissaoAmazon); });
      var temShp = doNicho.some(function (l) { return ehNum(l.comissaoShopeeNicho); });
      var temMl = doNicho.some(function (l) { return ehNum(l.comissaoMlNicho); });
      var colsRet = [{ rot: 'Nicho' }, { rot: 'Custo por clique em oferta' }, { rot: 'Comissão direta' }, { rot: 'Direta por mil membros' },
        { rot: 'Comissão indireta (pela categoria)' }];
      if (temAmz) colsRet.push({ rot: 'Amazon (pelo ID do grupo)' });
      if (temShp) colsRet.push({ rot: 'Shopee (pelo nicho no link)' });
      if (temMl) colsRet.push({ rot: 'Mercado Livre (pela etiqueta do grupo)' });
      colsRet.push({ rot: 'Receita estimada em 30 dias por entrada' }, { rot: 'Dias para o anúncio se pagar' });
      noRetorno = gaveta(s, estado.abertos, 'nichosRetorno', 'Retorno');
      quadro(noRetorno, colsRet,
        doNicho.map(function (l) {
          var lin = [String(l.nome || ''), ouTraco(l.custoPorClique, dinheiro), ouTraco(l.comissaoDireta, dinheiro),
            ouTraco(l.diretaPorMil, dinheiro), ouTraco(l.comissaoIndireta, dinheiro)];
          if (temAmz) lin.push(ouTraco(l.comissaoAmazon, dinheiro));
          if (temShp) lin.push(ouTraco(l.comissaoShopeeNicho, dinheiro));
          if (temMl) lin.push(ouTraco(l.comissaoMlNicho, dinheiro));
          lin.push(ouTraco(l.receita30, dinheiro), diasPagar(l.diasParaPagar));
          return lin;
        }));
      if (temMl) {
        noRetorno.appendChild(el('p', 'anm-pot-nota', 'Mercado Livre (pela etiqueta do grupo): comissão medida pela etiqueta de ' +
          'rastreamento do link de cada grupo, só informativa. Começa a contar nos envios feitos a partir de 16/12 à noite.'));
      }
    }
    noGrupo.appendChild(el('p', 'anm-pot-nota', 'Quebra é o que falta para 100% em cada prazo.'));
    noRetorno.appendChild(el('p', 'anm-pot-nota', 'Custo por clique em oferta: custo por ' +
      'entrada dividido pelos cliques em links esperados em 30 dias por entrada.'));
    var cm = b.comissao && typeof b.comissao === 'object' ? b.comissao : null;
    if (cm) {
      noRetorno.appendChild(el('p', 'anm-pot-nota', 'Comissão' + (b.janela ? ' de ' + b.janela : '') + ': ' + ouTraco(cm.total, dinheiro) +
        '. Venda direta ' + ouTraco(cm.direta, dinheiro) + ' (' + ouTraco(cm.diretaSemEnvio, dinheiro) +
        ' sem envio encontrado nos grupos), venda indireta ' + ouTraco(cm.indireta, dinheiro) + ' (' +
        ouTraco(cm.indiretaSemNicho, dinheiro) + ' sem nicho pela categoria), sem marca de direta ou indireta ' +
        ouTraco(cm.semMarca, dinheiro) + ' (Amazon).'));
      noRetorno.appendChild(el('p', 'anm-pot-nota', 'Direta é o produto do nosso link, pelo grupo onde a oferta saiu nos 7 dias ' +
        'anteriores. Receita e dias para se pagar são estimativas: somam a comissão atribuída ao nicho e a parte sem origem ' +
        'dividida pelos cliques em links.'));
    }
    return s;
  }

  // ── 3b. Sugestões da semana ────────────────────────────────────────────────
  // Nada é aplicado na Meta: são sugestões e listas para o dono subir à mão.
  // Catálogo fixo de listas por painel (mostrado em ordem alfabética pelo nome).
  var PUBLICOS = {
    cdv: [
      { id: 'ex-membros', nome: 'Ex-membros do Clube', tipo: 'e-mails' },
      { id: 'grupos', nome: 'Quem está nos grupos do Clube', tipo: 'telefones' },
      { id: 'membros', nome: 'Membros ativos do Clube', tipo: 'e-mails' }
    ],
    tica: [
      { id: 'atuais', nome: 'Quem está nos grupos hoje', tipo: 'telefones' },
      { id: 'fieis', nome: 'Quem está há 30 dias ou mais', tipo: 'telefones' },
      { id: 'sairam', nome: 'Quem saiu dos grupos', tipo: 'telefones' }
    ]
  };
  function hojeSP() { return new Date().toLocaleDateString('en-CA', { timeZone: FUSO }); }
  function ouTraco(v, f) { return ehNum(v) ? f(v) : '—'; }

  function botaoBaixar(url, arquivo) {
    var caixa = el('div', 'anm-pub-acao'), b = el('button', 'anm-btn', 'Baixar lista'), st = el('span', 'anm-pub-st');
    b.type = 'button';
    st.setAttribute('role', 'status');
    b.addEventListener('click', function () {
      b.disabled = true; b.textContent = 'Baixando…';
      st.textContent = ''; st.className = 'anm-pub-st';
      function fim(msg, tom) {
        b.disabled = false; b.textContent = 'Baixar lista';
        st.textContent = msg; st.className = ('anm-pub-st ' + classeTom(tom)).trim();
      }
      window.fetch(url, { cache: 'no-store' }).then(function (r) {
        if (!r.ok) {
          return r.json().catch(function () { return null; }).then(function (j) {
            fim((j && j.erro) || 'Não consegui baixar (HTTP ' + r.status + ').', 'vermelho');
          });
        }
        return r.text().then(function (t) {
          var n = t.split(/\r?\n/).filter(function (l) { return l.trim(); }).length - 1;
          if (n <= 0) return fim('Lista vazia.', '');
          var u = URL.createObjectURL(new Blob([t], { type: 'text/csv' })), a = el('a');
          a.href = u; a.download = arquivo + '-' + hojeSP() + '.csv'; a.style.display = 'none';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
          fim('Baixado: ' + inteiro(n) + ' ' + (n === 1 ? 'contato' : 'contatos') + '.', 'verde');
        });
      }).catch(function () { fim('Não consegui falar com o servidor.', 'vermelho'); });
    });
    return por(caixa, b, st);
  }

  function sugestoes(d, op, estado) {
    var painel = op.painel === 'tica' ? 'tica' : 'cdv';
    var sem = d.semana && typeof d.semana === 'object' ? d.semana : null;
    var quando = sem && /^\d{4}-\d{2}-\d{2}$/.test(String(sem.geradoEm || '')) ? 'Atualizadas em ' + diaCurto(numDia(sem.geradoEm)) + '. ' : '';
    var s = secao('Sugestões da semana', sem
      ? quando + 'Nada é aplicado na Meta: você decide e sobe à mão.'
      : 'Ainda sem sugestões escritas. As listas abaixo já podem ser baixadas.');

    // Onde investir a verba (só Tica): verba por nicho contra crescimento e retenção
    var vb = painel === 'tica' && sem && sem.verba && typeof sem.verba === 'object' ? sem.verba : null;
    if (vb) {
      s.appendChild(el('h4', 'anm-h3s', 'Onde investir a verba'));
      if (vb.leitura) s.appendChild(el('p', 'anm-qual', vb.leitura));
      if (vb.base) s.appendChild(el('p', 'anm-qual-base', vb.base));
      var nichos = lista(vb.linhas).filter(Boolean);
      if (nichos.length) {
        s.appendChild(por(el('div', 'anm-caixa'), tabela(
          [{ rot: 'Nicho' }, { rot: 'Verba' }, { rot: 'Fatia da verba' }, { rot: 'Entradas' }, { rot: 'Saídas' }, { rot: 'Saldo' },
            { rot: 'Crescimento' }, { rot: 'Ficou 7 dias' }, { rot: 'Custo por quem ficou' }],
          nichos.map(function (l) {
            return [String(l.nome || ''), ouTraco(l.gasto, dinheiro), ouTraco(l.pctVerba, pct), ouTraco(l.entradas, inteiro),
              ouTraco(l.saidas, inteiro), ouTraco(l.saldo, comSinal),
              ouTraco(l.crescimentoPct, function (v) { return (v > 0 ? '+' : '') + pct(v); }),
              ouTraco(l.ficou7, pct), ouTraco(l.custoSaldo, dinheiro)];
          }))));
      }
      var sugs = lista(vb.sugestoes).filter(Boolean);
      if (sugs.length) {
        var gradeV = el('div', 'anm-planos');
        sugs.forEach(function (x) {
          var c = el('article', 'anm-plano');
          if (x.nicho) c.appendChild(el('h5', 'anm-plano-tit', x.nicho));
          if (x.verba) c.appendChild(por(el('p', 'anm-plano-lin'), el('b', '', 'Verba sugerida'), String(x.verba)));
          if (x.motivo) c.appendChild(el('p', 'anm-plano-mot', x.motivo));
          gradeV.appendChild(c);
        });
        gaveta(s, estado.abertos, 'semanaVerba', 'Verba sugerida por nicho (' + sugs.length + ')').appendChild(gradeV);
      }
      // Quanto cada entrada rende: cliques em link de afiliado e permanência por nicho (verba.potencial)
      var pot = vb.potencial && typeof vb.potencial === 'object' ? vb.potencial : null;
      var potLin = pot ? lista(pot.linhas).filter(Boolean) : [];
      if (potLin.length) {
        var rende = gaveta(s, estado.abertos, 'semanaRende', 'Quanto cada entrada rende');
        if (pot.base) rende.appendChild(el('p', 'anm-qual-base', pot.base));
        var tabPot = tabela(
          [{ rot: 'Nicho' }, { rot: 'Membros' }, { rot: 'Cliques em links' }, { rot: 'Cliques únicos por 100 membros por dia' },
            { rot: 'Ficou 30 dias' }, { rot: 'Cliques em 30 dias por entrada' }],
          potLin.map(function (l) {
            return [String(l.nome || ''), ouTraco(l.membros, inteiro), ouTraco(l.cliques, inteiro), ouTraco(l.cliquesPor100, decimal(1)),
              ouTraco(l.ficou30, pct), ouTraco(l.cliquesPorEntrada30, decimal(2))];
          }));
        tabPot.classList.add('anm-pot');
        rende.appendChild(por(el('div', 'anm-caixa'), tabPot));
        rende.appendChild(el('p', 'anm-pot-nota', 'Clique em link de afiliado é sinal de venda, não venda.'));
      }
      // Premissas acompanhadas a cada rodada (verba.premissas)
      var prems = lista(vb.premissas).filter(Boolean);
      if (prems.length) {
        var ulP = el('ul', 'anm-prem');
        prems.forEach(function (x) {
          var sit = String(x.situacao || '');
          var tom = Object.prototype.hasOwnProperty.call(TOM_PREMISSA, sit) ? TOM_PREMISSA[sit] : '';
          var li = el('li');
          li.appendChild(por(el('p', 'anm-prem-tit'), el('b', '', String(x.nome || '')),
            sit ? el('span', ('anm-etq ' + classeTom(tom)).trim(), sit) : null));
          if (x.regra) li.appendChild(el('p', 'anm-prem-regra', String(x.regra)));
          if (x.medido) li.appendChild(el('p', 'anm-prem-med', String(x.medido)));
          ulP.appendChild(li);
        });
        gaveta(s, estado.abertos, 'semanaPremissas', 'Premissas acompanhadas').appendChild(ulP);
      }
    }

    // Novos anúncios para criar
    var planos = sem ? lista(sem.planos).filter(Boolean) : [];
    if (planos.length) {
      s.appendChild(el('h4', 'anm-h3s', 'Novos anúncios para criar'));
      limitar(s, estado.abertos, 'maisPlanos', planos.map(function (p) {
        var c = el('article', 'anm-plano');
        if (p.titulo) c.appendChild(el('h5', 'anm-plano-tit', p.titulo));
        [['Público', p.publico], ['Verba inicial', p.verba], ['Criativo', p.criativo], ['Gancho', p.gancho]].forEach(function (x) {
          if (x[1]) c.appendChild(por(el('p', 'anm-plano-lin'), el('b', '', x[0]), String(x[1])));
        });
        if (p.motivo) c.appendChild(el('p', 'anm-plano-mot', p.motivo));
        return c;
      }), 2, { um: 'plano', varios: 'planos' }, function () { return el('div', 'anm-planos'); });
    }

    // Públicos para subir
    s.appendChild(el('h4', 'anm-h3s', 'Públicos para subir'));
    var usos = {};
    (sem ? lista(sem.publicos) : []).forEach(function (u) { if (u && u.lista && u.uso) usos[u.lista] = String(u.uso); });
    var caixa = el('div', 'anm-pubs');
    PUBLICOS[painel].slice().sort(function (a, b) { return a.nome.localeCompare(b.nome, 'pt-BR'); }).forEach(function (pub) {
      var linha = el('div', 'anm-pub'), txt = el('div', 'anm-pub-txt');
      por(txt, por(el('p', 'anm-pub-nome', pub.nome), el('span', 'anm-pub-tipo', pub.tipo)),
        el('p', 'anm-pub-uso', usos[pub.id] || 'Sem orientação escrita para esta semana.'));
      linha.appendChild(txt);
      var url = null;
      if (painel === 'cdv') url = op.proxy + '/anuncios/publico?painel=cdv&lista=' + encodeURIComponent(pub.id);
      else if (op.servidor) url = op.servidor + '/grupos/membros/publicos?lista=' + encodeURIComponent(pub.id);
      linha.appendChild(url ? botaoBaixar(url, painel + '-' + pub.id) : el('p', 'anm-pub-sem', 'Lista indisponível nesta tela.'));
      caixa.appendChild(linha);
    });
    s.appendChild(caixa);
    s.appendChild(el('p', 'anm-explica', 'No Gerenciador: Públicos, Criar público, Público personalizado, Lista de clientes. A Meta embaralha os dados no envio.'));

    // Qualidade do resultado
    var q = sem && sem.qualidade && typeof sem.qualidade === 'object' ? sem.qualidade : null;
    var pers = painel === 'cdv' && d.seguidores ? lista(d.seguidores.periodos) : [];
    if (q || pers.length) {
      var qual = gaveta(s, estado.abertos, 'semanaQualidade', 'Qualidade do resultado');
      if (q && q.leitura) qual.appendChild(el('p', 'anm-qual', q.leitura));
      if (q && q.base) qual.appendChild(el('p', 'anm-qual-base', q.base));
      var linhas = q ? lista(q.linhas) : [];
      if (painel === 'tica' && linhas.length) {
        qual.appendChild(por(el('div', 'anm-caixa'), tabela(
          [{ rot: 'Conjunto' }, { rot: 'Entradas' }, { rot: 'Ficou 1 dia' }, { rot: 'Ficou 7 dias' }, { rot: 'Custo por entrada' }, { rot: 'Custo por quem ficou' }],
          linhas.filter(Boolean).map(function (l) {
            return [String(l.nome || '') + (l.parcial === true ? ' (parcial)' : ''), ouTraco(l.entradas, inteiro), ouTraco(l.ficou1, pct),
              ouTraco(l.ficou7, pct), ouTraco(l.custoEntrada, dinheiro), ouTraco(l.custoFicou, dinheiro)];
          }))));
      }
      if (painel === 'cdv' && pers.length) {
        qual.appendChild(por(el('div', 'anm-caixa'), tabela(
          [{ rot: 'Período' }, { rot: 'Gasto' }, { rot: 'Seguidores a mais' }, { rot: 'Custo por seguidor' }],
          pers.filter(Boolean).map(function (p) {
            var custo = divide(p.gasto, p.saldo);
            return [p.nome, ouTraco(p.gasto, dinheiro), ouTraco(p.saldo, comSinal), custo === null ? '—' : dinheiro(custo)];
          }))));
      }
    }
    return s;
  }

  // ── 3c. Configuração dos anúncios (todo dia) ───────────────────────────────
  // Gravada pela rotina diária em paineis.<painel>.configuracao: conjuntos ligados, 7 checagens e o histórico.
  function ouSemDado(v, f) { return ehNum(v) ? f(v) : 'sem dado'; }
  function textoOuSemDado(v) { return typeof v === 'string' && v.trim() ? v : 'sem dado'; }
  function configuracao(d) {
    var cfg = d.configuracao && typeof d.configuracao === 'object' ? d.configuracao : null;
    if (!cfg) return null;
    var s = secao('Configuração dos anúncios', 'Como os conjuntos estão montados na Meta, conferido todo dia. Nada é mudado na Meta: você decide.');

    // Checagens: primeiro as que pedem atenção (a ordem entre elas é a do arquivo).
    var chs = lista(cfg.checagens).filter(Boolean);
    var ordenadas = chs.filter(function (x) { return x.situacao === 'atencao'; })
      .concat(chs.filter(function (x) { return x.situacao !== 'atencao'; }));
    if (ordenadas.length) {
      var ul = el('ul', 'anm-prem');
      ordenadas.forEach(function (x) {
        var at = x.situacao === 'atencao', li = el('li');
        li.appendChild(por(el('p', 'anm-prem-tit'), el('b', '', String(x.titulo || '')),
          el('span', 'anm-etq ' + classeTom(at ? 'ambar' : 'verde'), at ? 'Atenção' : 'Certo')));
        if (x.texto) li.appendChild(el('p', 'anm-prem-regra', String(x.texto)));
        ul.appendChild(li);
      });
      s.appendChild(ul);
    }

    // Conjuntos ligados
    var cjs = lista(cfg.conjuntos).filter(Boolean);
    if (cjs.length) {
      s.appendChild(el('p', 'anm-sub3', 'Conjuntos ligados'));
      var t = tabela(
        [{ rot: 'Conjunto' }, { rot: 'Verba por dia' }, { rot: 'Otimiza para' }, { rot: 'Atribuição' }, { rot: 'Dias sem edição' },
          { rot: 'Dias no ar' }, { rot: 'Frequência (30 dias)' }, { rot: 'CPM (30 dias)' }, { rot: 'Custo (30 dias)' }],
        cjs.map(function (c) {
          return [textoOuSemDado(c.nome), ouSemDado(c.orcamento, dinheiro), textoOuSemDado(c.otimizacao), textoOuSemDado(c.atribuicao),
            ouSemDado(c.diasSemEdicao, inteiro), ouSemDado(c.diasNoAr, inteiro), ouSemDado(c.frequencia30, decimal(2)),
            ouSemDado(c.cpm30, dinheiro), ouSemDado(c.custo30, dinheiro)];
        }));
      t.classList.add('anm-pot');
      s.appendChild(por(el('div', 'anm-caixa'), t));
    }

    // O que o histórico mostrou (escrito à mão pela rotina, comando historico-config)
    var h = cfg.historico && typeof cfg.historico === 'object' ? cfg.historico : null;
    if (h) {
      s.appendChild(el('p', 'anm-sub3', 'O que o histórico mostrou'));
      if (h.periodo) s.appendChild(el('p', 'anm-qual-base', 'Período: ' + String(h.periodo)));
      if (h.base) s.appendChild(el('p', 'anm-qual-base', String(h.base)));
      var hl = lista(h.linhas).filter(Boolean);
      if (hl.length) {
        var th = tabela(
          [{ rot: 'Grupo' }, { rot: 'Configuração' }, { rot: 'Conjuntos' }, { rot: 'Investido' }, { rot: 'Resultados' }, { rot: 'Custo' }],
          hl.map(function (l) {
            return [textoOuSemDado(l.grupo), textoOuSemDado(l.config), ouSemDado(l.conjuntos, inteiro), ouSemDado(l.gasto, dinheiro),
              ouSemDado(l.resultados, inteiro), ouSemDado(l.custo, dinheiro)];
          }));
        th.classList.add('anm-pot');
        s.appendChild(por(el('div', 'anm-caixa'), th));
      }
      [['Achados', h.achados], ['Ressalvas', h.ressalvas]].forEach(function (x) {
        var itens = lista(x[1]).filter(function (v) { return typeof v === 'string' && v.trim(); });
        if (!itens.length) return;
        s.appendChild(el('h3', 'anm-h3', x[0]));
        var u = el('ul', 'anm-vies');
        itens.forEach(function (v) { u.appendChild(el('li', '', v)); });
        s.appendChild(u);
      });
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(cfg.lidoEm || ''))) {
      var pd = String(cfg.lidoEm).split('-');
      s.appendChild(el('p', 'anm-pot-nota', 'Lido em ' + pd[2] + '/' + pd[1] + '/' + pd[0] + '.'));
    }
    return s;
  }

  // ── 3d. Blocos do gestor (desde 27/12/2026) ────────────────────────────────
  // resp.operacao.gestor = {atualizadoEm, avisos, acoes, avaliacao, publicos} do painel (tsp/anuncios/gestor.json, repo
  // privado, feito por dados/anuncios/gestor_painel.py). Quem fez a mudança nunca vem: na tela é só "gestor". Bloco
  // ausente ou fora do formato = a seção não aparece e o resto da tela segue igual.
  var GESTOR_LINHAS = 5;
  var NOMES_NICHO = { babykids: 'Bebê e crianças', bebidas: 'Bebidas', cafe: 'Café', ferramentas: 'Ferramentas', geral: 'Geral' };

  function objeto(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
  function objetos(v) { return lista(v).filter(objeto); }
  function frases(v) { return lista(v).filter(function (t) { return typeof t === 'string' && t.trim(); }); }
  function txt(v) { return typeof v === 'string' ? v : ''; }
  function blocoGestor(resp, nome, montar) {
    try {
      var g = objeto(objeto(resp.operacao) && resp.operacao.gestor), b = g && objeto(g[nome]);
      return b ? montar(b) : null;
    } catch (e) {
      console.error('[anuncios] gestor:', e);
      return null;
    }
  }
  function diaDe(iso) {
    return /^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? diaCurto(numDia(iso)) : '—';
  }
  function custoJanela(j) {
    j = objeto(j);
    if (!j) return '—';
    return ehNum(j.custo) ? dinheiro(j.custo) : ehNum(j.gasto) ? 'sem resultado' : '—';
  }

  function gestorFez(a, estado) {
    var ultimas = objetos(a.ultimas);
    if (!ultimas.length) return null;
    var r = objeto(a.resumo) || {}, partes = [];
    function parte(chave, um, varios, genero) {
      var x = objeto(r[chave]);
      if (!x || !ehNum(x.n)) return;
      var t = x.n === 0 ? genero + ' ' + um : inteiro(x.n) + ' ' + (x.n === 1 ? um : varios);
      if (chave === 'aumentos' && ehNum(x.subiu) && ehNum(x.comDepois) && x.comDepois > 0) {
        t += ' (o custo subiu em ' + inteiro(x.subiu) + ' de ' + inteiro(x.comDepois) + ')';
      }
      partes.push(t);
    }
    parte('aumentos', 'aumento', 'aumentos', 'nenhum');
    parte('cortes', 'corte', 'cortes', 'nenhum');
    parte('pausas', 'pausa', 'pausas', 'nenhuma');
    parte('criacoes', 'conjunto criado', 'conjuntos criados', 'nenhum');
    var desde = diaDe(a.periodo && a.periodo.desde), ultima = partes.pop();
    var frase = ultima ? (partes.length ? partes.join(', ') + ' e ' + ultima : ultima) + '.' : '';
    if (frase) frase = desde === '—' ? cap(frase) : 'Desde ' + desde + ': ' + frase;
    var s = secao('O que o gestor fez', 'Últimas mudanças do gestor nos conjuntos. Custo antes e depois: os 7 dias de cada lado.');
    if (frase) s.appendChild(el('p', 'anm-qual', frase));
    var corpo = el('div', 'anm-caixa');
    s.appendChild(corpo);

    function pintar() {
      corpo.textContent = '';
      var mostrar = estado.gestorTodas ? ultimas : ultimas.slice(0, GESTOR_LINHAS);
      corpo.appendChild(tabela(
        [{ rot: 'Data' }, { rot: 'Conjunto', texto: true }, { rot: 'O que fez', texto: true }, { rot: 'Custo antes' }, { rot: 'Custo depois' },
          { rot: 'Sugestão da véspera' }],
        mostrar.map(function (x) {
          var dep = objeto(x.depois), custo = custoJanela(dep), sug = txt(x.sugestao);
          if (dep && custo !== '—') {
            if (ehNum(x.variacao)) custo += ' (' + comSinal(x.variacao) + '%)';
            if (dep.completo === false) custo += ' (parcial)';
          }
          if (sug && typeof x.bateu === 'boolean') sug += x.bateu ? ' (igual)' : ' (diferente)';
          return [diaDe(x.em) + (/^\d{2}:\d{2}$/.test(txt(x.hora)) ? ', ' + x.hora : ''), txt(x.conjunto), txt(x.texto), custoJanela(x.antes),
            custo, sug || '—'];
        })));
      if (ultimas.length > mostrar.length) {
        var b = el('button', 'anm-btn', 'Ver todas (' + inteiro(ultimas.length) + ')');
        b.type = 'button';
        b.addEventListener('click', function () { estado.gestorTodas = true; pintar(); });
        corpo.appendChild(por(el('div', 'anm-conc-filtro'), b));
      }
    }
    pintar();
    return s;
  }

  function gestorAvaliacao(a, estado) {
    var grupos = [['O que ele acerta', a.acertos, 'acerto', 'acertos'], ['O que ele erra', a.erros, 'erro', 'erros'],
      ['Ainda é hipótese', a.hipoteses, 'hipótese', 'hipóteses']].map(function (g) {
      return [g[0], objetos(g[1]).filter(function (x) { return txt(x.titulo); }), g[2], g[3]];
    }).filter(function (g) { return g[1].length; });
    var dv = objeto(a.divergencias) || {}, linhas = objetos(dv.lista);
    if (!txt(a.nota) && !grupos.length && !linhas.length) return null;
    var em = diaDe(a.atualizadaEm);
    var s = secao('Avaliação do gestor', em === '—' ? '' : 'Escrita em ' + em + '.');
    if (txt(a.nota)) s.appendChild(el('p', 'anm-qual', a.nota));
    grupos.forEach(function (g) {
      s.appendChild(el('p', 'anm-sub3', g[0]));
      limitar(s, estado.abertos, 'gestor:' + g[0], g[1].map(function (x) {
        return por(el('li'), por(el('p', 'anm-prem-tit'), el('b', '', x.titulo)), txt(x.prova) ? el('p', 'anm-prem-regra', x.prova) : null);
      }), 2, { um: g[2], varios: g[3] }, function () { return el('ul', 'anm-prem'); });
    });
    if (linhas.length) {
      var dif = gaveta(s, estado.abertos, 'gestorDiferente', 'Quando ele fez diferente da sugestão');
      if (ehNum(dv.n) && ehNum(dv.aguardando)) {
        dif.appendChild(el('p', 'anm-qual-base', inteiro(dv.n) + (dv.n === 1 ? ' vez; ' : ' vezes; ') + inteiro(dv.aguardando) + ' ainda sem conferência.'));
      }
      dif.appendChild(por(el('div', 'anm-caixa'), tabela(
        [{ rot: 'Data' }, { rot: 'Conjunto', texto: true }, { rot: 'O que ele fez', texto: true }, { rot: 'Sugestão' }, { rot: 'Custo antes' },
          { rot: 'Custo depois' }, { rot: 'Quem acertou', texto: true }],
        linhas.map(function (x) {
          return [diaDe(x.em), txt(x.conjunto), txt(x.gestor), txt(x.sugestao) || '—', ouTraco(x.antes, dinheiro), ouTraco(x.depois, dinheiro),
            txt(x.veredito) || 'Conferir depois de 7 dias'];
        }))));
    }
    return s;
  }

  // Resumo por temperatura do público (frio, morno, quente); null quando o dado ainda não traz o funil.
  function gestorFunil(funil) {
    var f = objeto(funil), linhas = f ? objetos(f.porTemperatura) : [];
    if (!linhas.length) return null;
    var ROTULOS = { frio: 'Frio (nunca viu a marca)', morno: 'Morno (já interagiu)', quente: 'Quente (visitou, segue ou está na lista)' };
    var caixa = secao('Temperatura do público', 'Quem vê os anúncios hoje, de quem nunca viu a marca até quem já é próximo.');
    caixa.appendChild(por(el('div', 'anm-caixa'), tabela(
      [{ rot: 'Público', texto: true }, { rot: 'Conjuntos ligados' }, { rot: 'Gasto em 30 dias' }, { rot: 'Parte' }, { rot: 'Custo' }],
      linhas.map(function (l) {
        var gastou = ehNum(l.gasto30) && l.gasto30 > 0;
        return [ROTULOS[l.temperatura] || cap(l.temperatura), ouTraco(l.conjuntos, inteiro), gastou ? dinheiro(l.gasto30) : '—',
          gastou ? ouTraco(l.parte, function (v) { return v < 1 ? 'menos de 1%' : inteiro(v) + '%'; }) : '—', ouTraco(l.custo30, dinheiro)];
      }))));
    caixa.appendChild(el('p', 'anm-pot-nota', 'O gasto inclui conjuntos já desligados.'));
    var se = objeto(f.semExclusao) || {};
    if (ehNum(se.semExcluir) && se.semExcluir > 0 && ehNum(se.frios)) {
      caixa.appendChild(el('p', 'anm-pot-nota', inteiro(se.semExcluir) + ' de ' + inteiro(se.frios) + (se.frios === 1 ? ' conjunto frio' : ' conjuntos frios') +
        (se.semExcluir === 1 ? ' não exclui' : ' não excluem') + ' quem já converteu.'));
    }
    var prontos = objetos(f.prontosSemUso).filter(function (g) { return txt(g.grupo); }).map(function (g) {
      var ex = frases(g.exemplos);
      return g.grupo + ' (' + inteiro(g.quantos) + (ex.length ? ', ex.: ' + ex.join(', ') : '') + ')';
    });
    if (prontos.length) caixa.appendChild(el('p', 'anm-pot-nota', 'Públicos prontos e sem uso: ' + prontos.join('; ') + '.'));
    return caixa;
  }

  function gestorPublicos(p, estado) {
    var cjs = objetos(p.conjuntos), cortes = objeto(p.cortes) || {}, minimo = ehNum(cortes.minimo) ? cortes.minimo : 0;
    var CORTES = [['Idade', 'idade'], ['Gênero', 'genero'], ['Posição', 'posicao']];
    function temCorte(c) { return !!objeto(c) && CORTES.some(function (k) { return objetos(c[k[1]]).length; }); }
    if (!cjs.length && !temCorte(cortes.geral)) return null;
    var lido = dataHora(p.lidoEm);
    var s = secao('Públicos e configuração', 'O público que está de fato em cada conjunto ligado, lido da Meta. ' + (lido ? lido + '.' : ''));

    if (cjs.length) {
      s.appendChild(el('p', 'anm-sub3', 'Conjuntos ligados'));
      s.appendChild(por(el('div', 'anm-caixa'), tabela(
        [{ rot: 'Conjunto', texto: true }, { rot: 'Verba' }, { rot: 'Custo em 30 dias' }, { rot: 'Idade' }, { rot: 'Gênero' }, { rot: 'Público', texto: true },
          { rot: 'Onde aparece', texto: true }],
        cjs.map(function (c) {
          var nome = por(el('div'), el('span', '', txt(c.nome)));
          frases(c.avisos).forEach(function (t) { nome.appendChild(el('p', 'anm-velho', t)); });
          var linhas = [], inter = frases(c.interesses), motivo = txt(c.temperaturaMotivo);
          if (inter.length) linhas.push('Interesses: ' + inter.join(', ') + (ehNum(c.maisInteresses) && c.maisInteresses > 0 ? ' e mais ' + inteiro(c.maisInteresses) : ''));
          [['Comportamentos: ', c.comportamentos], ['Inclui: ', c.incluidos], ['Exclui: ', c.excluidos]].forEach(function (x) {
            var itens = frases(x[1]);
            if (itens.length) linhas.push(x[0] + itens.join(', '));
          });
          if (c.automatico === true) linhas.push('Público automático da Meta ligado');
          if (!linhas.length && !motivo) linhas.push('Aberto, sem interesse nem lista');
          if (txt(c.objetivo)) linhas.unshift('Objetivo: ' + c.objetivo);
          if (txt(c.temperatura)) linhas.unshift('Temperatura: ' + cap(c.temperatura) + (motivo ? ' (' + motivo + ')' : ''));
          var pub = el('div');
          linhas.forEach(function (t) { pub.appendChild(el('div', '', t)); });
          return [nome, ouTraco(c.verba, dinheiro), ouTraco(c.custo30, dinheiro), txt(c.idade) || '—', txt(c.genero) || '—', pub, txt(c.onde) || '—'];
        }))));
    }

    var porNicho = objeto(cortes.porNicho) || {};
    var nichos = Object.keys(porNicho).filter(function (k) { return temCorte(porNicho[k]); }).map(function (k) {
      return { id: k, rot: Object.prototype.hasOwnProperty.call(NOMES_NICHO, k) ? NOMES_NICHO[k] : cap(k) };
    }).sort(function (a, b) { return a.rot.localeCompare(b.rot, 'pt-BR'); });
    if (temCorte(cortes.geral) || nichos.length) {
      s.appendChild(el('p', 'anm-sub3', 'Custo por fatia, 30 dias'));
      if (!nichos.some(function (n) { return n.id === estado.gestorNicho; })) estado.gestorNicho = '';
      var corpo = el('div');
      if (nichos.length) {
        var rot = el('label', 'anm-ordem', 'Nicho'), sel = el('select', 'anm-sel');
        [{ id: '', rot: 'Todos' }].concat(nichos).forEach(function (n) {
          var o = el('option', '', n.rot);
          o.value = n.id; sel.appendChild(o);
        });
        sel.value = estado.gestorNicho;
        sel.addEventListener('change', function () { estado.gestorNicho = sel.value; pintar(); });
        s.appendChild(por(el('div', 'anm-filtros'), por(rot, sel)));
      }
      s.appendChild(corpo);
      var pintar = function () {
        corpo.textContent = '';
        var c = objeto(estado.gestorNicho ? porNicho[estado.gestorNicho] : cortes.geral) || {};
        CORTES.forEach(function (k) {
          var linhas = objetos(c[k[1]]);
          if (!linhas.length) return;
          corpo.appendChild(el('h3', 'anm-h3', k[0]));
          corpo.appendChild(por(el('div', 'anm-caixa'), tabela(
            [{ rot: 'Fatia' }, { rot: 'Gasto' }, { rot: 'Parte do gasto' }, { rot: 'Resultados' }, { rot: 'Custo' }],
            linhas.map(function (l) {
              return [txt(l.rotulo) + (ehNum(l.gasto) && l.gasto < minimo ? ' (pouco dado)' : ''), ouTraco(l.gasto, dinheiro),
                ouTraco(l.parte, function (v) { return v < 1 ? 'menos de 1%' : inteiro(v) + '%'; }), ouTraco(l.res, inteiro), ouTraco(l.custo, dinheiro)];
            }))));
        });
      };
      pintar();
    }
    s.appendChild(el('p', 'anm-pot-nota', 'O mais barato por resultado pode não ser quem fica no grupo ou quem segue. ' +
      'Restringir posição costuma encarecer o alcance.'));
    return s;
  }

  // ── 4. Anúncio por anúncio ─────────────────────────────────────────────────
  function periodo(rotulo, p, d) {
    var r = d.resultado || {}, c = el('div'), custo = divide(p.gasto, p.resultados);
    c.appendChild(el('p', 'anm-per-rot', rotulo));
    if (custo === null) c.appendChild(el('p', 'anm-per-val anm-vazio', 'sem ' + r.varios));
    else c.appendChild(el('p', ('anm-per-val ' + classeTom(tomMeta(custo, d.meta))).trim(), dinheiro(custo)));
    var det = dinheiro(p.gasto) + ' gastos';
    if (p.resultados > 0) det += ', ' + quantos(p.resultados, r);
    c.appendChild(el('p', 'anm-per-det', det));
    if (p.cliques > 0) c.appendChild(el('p', 'anm-per-det', dinheiro(p.gasto / p.cliques) + ' por clique'));
    return c;
  }
  function verba(it) {
    var tem = ehNum(it.orcamento), muda = ehNum(it.proposto) && it.proposto !== it.orcamento;
    if (!tem && !muda) return null;
    var p = el('p', 'anm-verba');
    if (tem) por(p, 'Verba: ', el('b', '', dinheiro(it.orcamento)), ' por dia');
    if (muda) por(p, tem ? ', passa para ' : 'Passa para ', el('b', '', dinheiro(it.proposto)), tem ? '' : ' por dia');
    return p;
  }
  function criativo(c, d) {
    var r = d.resultado || {}, linha = el('div', 'anm-cri'), t = el('div'), tit = el('p', 'anm-cri-tit');
    var mini = miniatura(d, c.img, c.nome, c.previa);
    if (mini) linha.appendChild(mini);
    por(tit, el('span', classeTom(tomAcao(c.acao)), c.acao), ' · ' + c.nome);
    t.appendChild(tit);
    var quando = /^Ontem/.test((d.periodos || {}).hoje || '') ? 'Ontem' : 'Hoje';
    var num = 'sem entrega ' + quando.toLowerCase();
    if (c.hoje) {
      var custo = divide(c.hoje.gasto, c.hoje.resultados), taxa = divide(c.hoje.cliques, c.hoje.impressoes);
      num = quando + ': ' + (custo === null ? 'sem ' + r.varios : dinheiro(custo) + ' por ' + r.um) + ', ' + dinheiro(c.hoje.gasto) + ' gastos'
        + (taxa === null ? '' : ', ' + pct(taxa * 100) + ' de cliques');
    }
    por(t, el('p', 'anm-cri-num', num), c.sugestao ? el('p', 'anm-cri-sug', c.sugestao) : null, linkPrevia(c.previa));
    return por(linha, t);
  }
  // "Seguidores atribuídos: 513 em 30 dias, R$ 1,98 cada · nenhum em 7 dias (R$ 0,59 gastos)", ou null.
  function linhaAtribuidos(it) {
    var partes = [['d30', '30 dias'], ['d7', '7 dias']].map(function (k) {
      var p = atribuido(it, k[0]), c = p && custoAtribuido(p);
      if (!p) return '';
      return p.seguidores > 0 ? inteiro(p.seguidores) + ' em ' + k[1] + ', ' + dinheiro(c) + ' cada'
        : 'nenhum em ' + k[1] + ' (' + dinheiro(p.gasto) + ' gastos)';
    }).filter(Boolean);
    return partes.length ? el('p', 'anm-qual-base', 'Seguidores atribuídos: ' + partes.join(' · ')) : null;
  }
  function cartaoItem(it, d, estado) {
    var c = el('article', 'anm-item');
    c.appendChild(miniatura(d, it.img, it.nome, it.previa) || el('div', 'anm-mini anm-mini-vazia'));
    por(c, por(el('div'), por(el('p', ('anm-acao ' + classeTom(tomAcao(it.acao))).trim(), it.acao), seloDoItem(it, d, estado)),
      el('h3', 'anm-nome', it.nome), it.publico ? el('p', 'anm-publico', it.publico) : null, verba(it), linkPrevia(it.previa)));
    var corpo = el('div', 'anm-corpo'), pers = el('div', 'anm-pers');
    Object.keys(d.periodos || {}).forEach(function (k) {
      if (it.periodos && it.periodos[k]) pers.appendChild(periodo(d.periodos[k], it.periodos[k], d));
    });
    if (pers.childNodes.length) corpo.appendChild(pers);
    por(corpo, linhaAtribuidos(it));
    if (it.motivo) corpo.appendChild(por(el('p', 'anm-sug'), el('b', '', 'Sugestão: '), it.motivo));
    if (lista(it.criativos).length) {
      corpo.appendChild(el('h4', 'anm-h3', 'Criativos deste conjunto'));
      it.criativos.forEach(function (x) { corpo.appendChild(criativo(x, d)); });
    }
    if (lista(it.vieses).length) {
      corpo.appendChild(el('h4', 'anm-h3', 'Novos vieses para testar'));
      var ul = el('ul', 'anm-vies');
      it.vieses.forEach(function (v) { ul.appendChild(por(el('li'), el('b', '', v.nome + ': '), v.texto)); });
      corpo.appendChild(ul);
    }
    c.appendChild(corpo);
    return c;
  }
  // Régua da ordenação e dos mais baratos e mais caros: {periodo, porAtribuido, valor(item, 'custo' | 'gasto')}.
  function reguaCusto(d) {
    // 30 dias quando todos os itens têm; senão 7 dias.
    var regua = lista(d.itens).every(function (it) { return it.periodos && it.periodos.d30; }) ? 'd30' : 'd7';
    // Com seguidores atribuídos no painel, "Custo" é o custo atribuído de 30 dias.
    var porAtribuido = !!atribuido(d, 'd30');
    function valor(it, campo) {
      if (campo === 'custo' && porAtribuido) {
        var a = atribuido(it, 'd30');
        return a ? custoAtribuido(a) : null;
      }
      var p = it.periodos && it.periodos[regua];
      if (!p) return null;
      return campo === 'custo' ? divide(p.gasto, p.resultados) : p.gasto;
    }
    return { periodo: (d.periodos || {})[regua] || '', porAtribuido: porAtribuido, valor: valor };
  }
  // Os até 3 mais baratos e os até 3 mais caros; com menos de 4 itens com custo, uma lista só.
  function extremos(d) {
    var regua = reguaCusto(d), r = d.resultado || {}, itens = lista(d.itens);
    var com = itens.map(function (it) { return { nome: it.nome, custo: regua.valor(it, 'custo') }; })
      .filter(function (x) { return ehNum(x.custo); }).sort(function (a, b) { return a.custo - b.custo; });
    if (!com.length) return null;
    // A meta é do resultado do painel: não julga o custo por seguidor atribuído.
    var meta = regua.porAtribuido ? null : d.meta;
    function quadro(titulo, linhas) {
      var ul = el('ul', 'anm-ext');
      linhas.forEach(function (x) {
        ul.appendChild(por(el('li'), el('span', '', x.nome), el('b', classeTom(tomMeta(x.custo, meta)), dinheiro(x.custo))));
      });
      return por(el('div', 'anm-caixa'), el('h4', '', titulo), ul);
    }
    var s = secao('Mais baratos e mais caros', (regua.porAtribuido ? 'Custo por seguidor atribuído, 30 dias.'
      : [r.custo, regua.periodo.charAt(0).toLowerCase() + regua.periodo.slice(1)].filter(Boolean).join(', ') + '.') + (ehNum(meta) ? ' ' + (d.metaRotulo || 'Meta') + ': ' + dinheiro(meta) + '.' : ''));
    var grade = el('div', 'anm-extremos'), n = Math.min(3, Math.floor(com.length / 2));
    if (com.length < 4) grade.appendChild(quadro('Do mais barato ao mais caro', com));
    else por(grade, quadro('Mais baratos', com.slice(0, n)), quadro('Mais caros', com.slice(-n).reverse()));
    s.appendChild(grade);
    var fora = itens.length - com.length;
    if (fora) s.appendChild(el('p', 'anm-pot-nota', inteiro(fora) + (fora === 1 ? ' anúncio ficou' : ' anúncios ficaram') + ' de fora por não ter custo no período.'));
    return s;
  }
  function anuncios(d, estado) {
    var itens = lista(d.itens);
    if (!itens.length) return null;
    var s = secao('Anúncio por anúncio', d.orcamentoNota);
    var cont = {};
    itens.forEach(function (it) { cont[it.acao] = (cont[it.acao] || 0) + 1; });
    var acoes = Object.keys(cont).sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
    if (estado.filtro && !cont[estado.filtro]) estado.filtro = '';

    var regua = reguaCusto(d);

    var barra = el('div', 'anm-filtros'), chips = el('div', 'anm-chips'), caixa = el('div');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Filtrar por ação');
    var nota = el('p', 'anm-ordem-nota');
    [''].concat(acoes).forEach(function (a) {
      var b = el('button', 'anm-chip', (a || 'Todos') + ' (' + (a ? cont[a] : itens.length) + ')');
      b.type = 'button';
      b.addEventListener('click', function () { estado.filtro = a; pintar(); });
      b._acao = a;
      chips.appendChild(b);
    });
    var rot = el('label', 'anm-ordem', 'Ordenar por'), sel = el('select', 'anm-sel');
    ORDENS.forEach(function (o) { var op = el('option', '', o.rotulo); op.value = o.id; sel.appendChild(op); });
    sel.value = estado.ordem;
    sel.addEventListener('change', function () { estado.ordem = sel.value; pintar(); });
    rot.appendChild(sel);

    function pintar() {
      Array.prototype.forEach.call(chips.children, function (b) { b.setAttribute('aria-pressed', String(b._acao === estado.filtro)); });
      var vis = itens.filter(function (it) { return !estado.filtro || it.acao === estado.filtro; });
      if (estado.ordem !== 'plano') {
        var sinal = estado.ordem === 'custo' ? 1 : -1;
        vis = vis.map(function (it, i) { return { it: it, i: i, v: regua.valor(it, estado.ordem) }; }).sort(function (a, b) {
          if (a.v === null || b.v === null) return (a.v === null) - (b.v === null) || a.i - b.i;
          return sinal * (a.v - b.v) || a.i - b.i;
        }).map(function (x) { return x.it; });
      }
      nota.textContent = estado.ordem === 'custo' && regua.porAtribuido ? 'Ordem pelo custo por seguidor atribuído em 30 dias.'
        : 'Ordem pelos números de ' + regua.periodo + '.';
      nota.style.display = estado.ordem === 'plano' ? 'none' : '';
      caixa.textContent = '';
      vis.forEach(function (it) { caixa.appendChild(cartaoItem(it, d, estado)); });
    }
    pintar();
    return por(s, por(barra, chips, rot), nota, caixa);
  }

  // ── 5. Seguidores ──────────────────────────────────────────────────────────
  function passoBonito(faixa, n) {
    var bruto = faixa / Math.max(1, n), base = Math.pow(10, Math.floor(Math.log(bruto) / Math.LN10)), f = bruto / base;
    return Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * base);
  }
  // Desenha só com largura real: em aba oculta clientWidth é 0.
  function desenharLinha(caixa, seg) {
    var L = caixa.clientWidth;
    if (!L || caixa._largura === L) return;
    caixa._largura = L;
    caixa.textContent = '';
    var pts = lista(seg.serie).filter(function (p) { return ehNum(p[1]); })
      .map(function (p) { return { x: numDia(p[0]), y: p[1] }; });
    if (pts.length < 2) { caixa.appendChild(el('p', 'anm-sub', 'Ainda não há dias suficientes para o gráfico.')); return; }

    var A = 240, m = { t: 26, r: 14, b: 26, l: 54 };
    var x0 = pts[0].x, x1 = pts[pts.length - 1].x;
    var ys = pts.map(function (p) { return p.y; }), mi = Math.min.apply(null, ys), ma = Math.max.apply(null, ys);
    var passo = passoBonito(Math.max(1, ma - mi), 4), y0 = Math.floor(mi / passo) * passo, y1 = Math.ceil(ma / passo) * passo;
    if (y1 === y0) y1 = y0 + passo;
    function X(v) { return m.l + (v - x0) / (x1 - x0) * (L - m.l - m.r); }
    function Y(v) { return A - m.b - (v - y0) / (y1 - y0) * (A - m.t - m.b); }

    var s = svg('svg', { width: L, height: A, viewBox: '0 0 ' + L + ' ' + A, role: 'img' });
    s.setAttribute('aria-label', seg.titulo + ': de ' + inteiro(pts[0].y) + ' em ' + diaCurto(x0) + ' para ' + inteiro(pts[pts.length - 1].y) + ' em ' + diaCurto(x1)
      + (seg.marco ? '. ' + seg.marco.rotulo : ''));
    function texto(x, y, t, ancora) { var n = svg('text', { x: x, y: y, 'text-anchor': ancora }); n.textContent = t; s.appendChild(n); return n; }
    function traco(a, b, c, d, cor, extra) {
      var n = svg('line', { x1: a, y1: b, x2: c, y2: d }); n.style.stroke = cor; n.style.strokeWidth = '1';
      if (extra) n.style.strokeDasharray = extra;
      s.appendChild(n); return n;
    }
    for (var v = y0; v <= y1 + passo / 2; v += passo) {
      traco(m.l, Y(v), L - m.r, Y(v), 'var(--border)');
      texto(m.l - 8, Y(v) + 4, inteiro(v), 'end');
    }
    // Datas: de trás para a frente, para o dia mais recente sempre ter rótulo.
    var nx = Math.max(2, Math.min(7, Math.floor((L - m.l - m.r) / 80))), px = Math.max(1, Math.ceil((x1 - x0) / nx));
    for (var dx = x1; dx >= x0; dx -= px) texto(X(dx), A - 6, diaCurto(dx), dx === x1 ? 'end' : X(dx) - m.l < 18 ? 'start' : 'middle');

    if (seg.marco && numDia(seg.marco.dia) >= x0 && numDia(seg.marco.dia) <= x1) {
      var xm = X(numDia(seg.marco.dia)), dir = xm < L / 2;
      traco(xm, m.t - 8, xm, A - m.b, 'var(--muted)', '4 3');
      texto(xm, 12, seg.marco.rotulo, dir ? 'start' : 'end');
    }
    var linha = svg('path', { d: pts.map(function (p, i) { return (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1); }).join(''), fill: 'none' });
    linha.style.stroke = 'var(--accent)'; linha.style.strokeWidth = '2'; linha.style.strokeLinejoin = 'round'; linha.style.strokeLinecap = 'round';
    s.appendChild(linha);

    var guia = traco(0, m.t, 0, A - m.b, 'var(--muted)'), bola = svg('circle', { r: 5 });
    bola.style.fill = 'var(--accent)'; bola.style.stroke = 'var(--anm-card)'; bola.style.strokeWidth = '2';
    s.appendChild(bola);
    var dica = el('div', 'anm-dica'), dicaVal = el('b'), dicaDia = el('span');
    por(dica, dicaVal, dicaDia);
    function esconder() { guia.style.visibility = bola.style.visibility = dica.style.visibility = 'hidden'; }
    function mostrar(ev) {
      var px = ev.clientX - s.getBoundingClientRect().left, melhor = pts[0];
      pts.forEach(function (p) { if (Math.abs(X(p.x) - px) < Math.abs(X(melhor.x) - px)) melhor = p; });
      var cx = X(melhor.x), cy = Y(melhor.y);
      guia.setAttribute('x1', cx); guia.setAttribute('x2', cx);
      bola.setAttribute('cx', cx); bola.setAttribute('cy', cy);
      dicaVal.textContent = inteiro(melhor.y) + ' seguidores';
      dicaDia.textContent = diaCurto(melhor.x);
      var w = dica.offsetWidth, esq = cx + 12 + w > L ? cx - 12 - w : cx + 12;
      dica.style.left = Math.max(0, Math.min(L - w, esq)) + 'px';
      dica.style.top = Math.max(0, Math.min(A - 60, cy - 54)) + 'px';
      guia.style.visibility = bola.style.visibility = dica.style.visibility = 'visible';
    }
    s.addEventListener('pointermove', mostrar);
    s.addEventListener('pointerdown', mostrar);
    s.addEventListener('pointerleave', function (ev) { if (ev.pointerType !== 'touch') esconder(); });
    s.addEventListener('pointercancel', esconder);
    esconder();
    por(caixa, s, dica);
  }
  function tabela(colunas, linhas) {
    var t = el('table', 'anm-tab'), th = el('thead'), tb = el('tbody'), tr = el('tr');
    colunas.forEach(function (c) { var h = el('th', c.texto ? 'anm-txt' : '', c.rot); h.scope = 'col'; tr.appendChild(h); });
    th.appendChild(tr);
    linhas.forEach(function (l) {
      var r = el('tr');
      l.forEach(function (v, i) {
        var c = colunas[i].texto ? 'anm-txt' : '';
        r.appendChild(v && v.nodeType ? por(el('td', c), v) : el('td', c, v));   // célula: texto ou elemento pronto
      });
      tb.appendChild(r);
    });
    var rola = el('div', 'anm-rola');
    return por(rola, por(t, th, tb));
  }
  function seguidores(d, estado) {
    var seg = d.seguidores;
    if (!seg) return null;
    var s = secao(seg.titulo), caixa = el('div', 'anm-caixa');
    if (lista(seg.serie).length) {
      var graf = el('div', 'anm-graf');
      caixa.appendChild(graf);
      estado.desenhar = function () { desenharLinha(graf, seg); };
    }
    if (lista(seg.periodos).length) {
      caixa.appendChild(tabela(
        [{ rot: 'Período' }, { rot: 'Gasto' }, { rot: 'Visitas' }, { rot: 'Saldo' }, { rot: 'Custo por seguidor' }, { rot: 'Saldo por 100 visitas' }],
        seg.periodos.map(function (p) {
          var custo = divide(p.gasto, p.saldo), taxa = divide(p.saldo * 100, p.visitas);
          return [p.nome, dinheiro(p.gasto), inteiro(p.visitas), comSinal(p.saldo), custo === null ? '—' : dinheiro(custo),
            taxa === null ? '—' : taxa.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })];
        })));
    }
    return por(s, caixa);
  }

  // ── 6. Páginas e posições ──────────────────────────────────────────────────
  function barra(nome, numero, largura, tom, meta) {
    var b = el('div', 'anm-barra'), trilho = el('div', 'anm-trilho');
    por(b, por(el('div', 'anm-barra-cab'), el('span', '', nome), numero), trilho);
    if (largura !== null) {
      var c = el('div', ('anm-cheio ' + classeTom(tom)).trim());
      c.style.width = Math.max(0, Math.min(100, largura)) + '%';
      trilho.appendChild(c);
    }
    if (ehNum(meta)) { var l = el('div', 'anm-meta'); l.style.left = meta + '%'; trilho.appendChild(l); }
    return b;
  }
  function paginas(d) {
    var p = d.paginas;
    if (!p || !lista(p.linhas).length) return null;
    var caixa = el('div', 'anm-caixa');
    p.linhas.forEach(function (l) {
      caixa.appendChild(barra(l.nome, por(el('span', 'anm-barra-num'), el('b', '', pct(l.pct))), l.pct, '', null));
    });
    return por(secao(p.titulo, p.explica), caixa);
  }
  function posicoes(d) {
    var p = d.posicoes, r = d.resultado || {};
    if (!p || !lista(p.linhas).length) return null;
    var caixa = el('div', 'anm-caixa'), temMeta = ehNum(d.meta);
    var custos = p.linhas.map(function (l) { return divide(l.gasto, l.resultados); });
    var max = Math.max.apply(null, custos.map(function (c) { return c || 0; }).concat(temMeta ? d.meta : 0)) * 1.04 || 1;
    if (temMeta) caixa.appendChild(por(el('p', 'anm-meta-leg'), el('i'), (d.metaRotulo || 'Meta') + ': ' + dinheiro(d.meta)));
    p.linhas.forEach(function (l, i) {
      var c = custos[i], tom = tomMeta(c, d.meta), n = el('span', 'anm-barra-num');
      por(n, el('b', classeTom(tom), c === null ? 'sem ' + r.varios : dinheiro(c)),
        ' · ' + dinheiro(l.gasto) + ' gastos' + (c === null ? '' : ', ' + quantos(l.resultados, r)));
      caixa.appendChild(barra(l.nome, n, c === null ? null : c / max * 100, tom, temMeta ? d.meta / max * 100 : null));
    });
    return por(secao(p.titulo, p.explica), caixa);
  }

  // ── 7. Histórico ───────────────────────────────────────────────────────────
  function historico(d) {
    var h = lista(d.historico), r = d.resultado || {};
    if (!h.length) return null;
    var caixa = el('div', 'anm-caixa');
    caixa.appendChild(tabela(
      [{ rot: 'Anúncio' }, { rot: 'Gasto' }, { rot: cap(r.varios) }, { rot: r.custo }, { rot: 'Custo por clique' }, { rot: 'Lição', texto: true }],
      h.map(function (l) {
        var c = divide(l.gasto, l.resultados), k = divide(l.gasto, l.cliques);
        return [l.nome, dinheiro(l.gasto), inteiro(l.resultados), c === null ? '—' : dinheiro(c), k === null ? '—' : dinheiro(k), l.licao];
      })));
    return por(secao('Anúncios já desligados, e o que aprendemos'), caixa);
  }
  function semEntrega(d) {
    var s = lista(d.semEntrega);
    return s.length ? secao('Sem entrega no período', s.join(', ') + '.') : null;
  }

  // ── Blocos da tela (desde 27/12/2026) ──────────────────────────────────────
  // Cada função devolve a section do bloco ou null (sem conteúdo). O número entra em numerar(), só nos que existem.
  function bloco(titulo, explica, partes) {
    partes = partes.filter(Boolean);
    if (!partes.length) return null;
    var s = el('section', 'anm-bloco');
    s.appendChild(por(el('div', 'anm-bloco-cab'), por(el('div'), el('h2', 'anm-bloco-tit', titulo), el('p', 'anm-bloco-exp', explica))));
    partes.forEach(function (p) { s.appendChild(p); });
    return s;
  }
  function numerar(blocos) {
    return blocos.filter(Boolean).map(function (b, i) {
      b.firstChild.insertBefore(el('span', 'anm-num', i + 1), b.firstChild.firstChild);
      return b;
    });
  }

  // "Últimos 7 dias" ou "7 dias" → " nos últimos 7 dias"; datas ("20 a 26/12") → " de 20 a 26/12"; outro rótulo entra depois de vírgula.
  function noPeriodo(rotulo) {
    var t = String(rotulo || '').trim(), dias = /^(?:nos )?(?:[úu]ltimos )?(\d+ dias)$/i.exec(t);
    return !t ? '' : dias ? ' nos últimos ' + dias[1].toLowerCase() : /^\d/.test(t) ? ' de ' + t : ', ' + t.charAt(0).toLowerCase() + t.slice(1);
  }
  function veredito(d) {
    if (ehNum(d.meta)) {
      var r = d.resultado || {}, custo = somaPeriodo(lista(d.itens), 'd7').custo, tom = tomMeta(custo, d.meta);
      if (!tom) return null;
      return el('p', 'anm-veredito ' + classeTom(tom), (tom === 'verde' ? 'Dentro' : 'Acima') + ' da meta: cada ' + (r.um || 'resultado') + ' custou ' +
        dinheiro(custo) + noPeriodo((d.periodos || {}).d7 || '7 dias') + ' (meta ' + dinheiro(d.meta) + ').');
    }
    var at = atribuido(d, 'd30'), ca = at ? custoAtribuido(at) : null;
    return ca === null ? null : el('p', 'anm-veredito', 'Cada seguidor atribuído custou ' + dinheiro(ca) + ' nos últimos 30 dias.');
  }

  // Só os termos que a tela aberta usa.
  function termos(d, resp, estado) {
    var itens = lista(d.itens), r = d.resultado || {};
    var temFunil = !!blocoGestor(resp, 'publicos', function (p) { return gestorFunil(p.funil); });
    var usados = [
      [itens.length, 'Conjunto', 'Grupo de anúncios que divide a mesma verba e o mesmo público.'],
      [itens.length, 'Anúncio', 'A peça que a pessoa vê: imagem, vídeo ou carrossel.'],
      [itens.some(function (it) { return ehNum(it.orcamento); }), 'Verba por dia', 'Quanto a Meta pode gastar por dia.'],
      [itens.length, r.custo && r.um ? 'Custo por resultado (aqui, ' + String(r.custo).charAt(0).toLowerCase() + String(r.custo).slice(1) + ')' : 'Custo por resultado',
        'O gasto dividido pelo número de resultados. Quanto menor, melhor.'],
      [atribuido(d, 'd30') || atribuido(d, 'd7'), 'Seguidor atribuído', 'Quem a Meta diz que passou a seguir por causa do anúncio. Pode ser diferente do saldo do perfil.'],
      [temFunil, 'Público frio, morno e quente', 'Frio nunca viu a marca. Morno já interagiu. Quente visitou, segue ou está na lista.'],
      [ehNum(d.meta), 'Meta', 'O máximo que você quer pagar por ' + (r.um || 'resultado') + '.']
    ].filter(function (t) { return t[0]; });
    if (!usados.length) return null;
    var dl = el('dl', 'anm-termos');
    usados.forEach(function (t) { dl.appendChild(por(el('div'), el('dt', '', t[1]), el('dd', '', t[2]))); });
    return por(dobra(estado.abertos, 'termos', 'O que significam os termos'), por(el('div', 'anm-dobra-corpo'), dl));
  }

  function blocoResultado(d, resp, estado) {
    var r = d.resultado || {}, cartoes = cartoesResumo(d);
    var principais = ehNum(d.meta) ? ['d7', 'gasto30', 'verba'] : ['atribuido', 'gasto30', 'saldo'];
    var vista = principais.map(function (id) { return cartoes.filter(function (c) { return c.id === id; })[0]; }).filter(Boolean);
    cartoes.forEach(function (c) { if (vista.length < 3 && vista.indexOf(c) < 0) vista.push(c); });
    var resto = cartoes.filter(function (c) { return vista.indexOf(c) < 0; });
    function grade(cs, classe) {
      if (!cs.length) return null;
      var g = el('div', classe);
      cs.forEach(function (c) { g.appendChild(c.no); });
      return g;
    }

    var mais = null, graf = parte(seguidores(d, estado));
    if (resto.length || graf) {
      mais = por(dobra(estado.abertos, 'numeros', 'Mais números'), por(el('div', 'anm-dobra-corpo'), grade(resto, 'anm-resumo'), graf));
      // Fechada, a lista não tem largura para o gráfico: desenha ao abrir.
      mais.addEventListener('toggle', function () { if (mais.open && estado.desenhar) estado.desenhar(); });
    }
    var partes = [veredito(d), grade(vista, 'anm-resumo anm-tres'), r.explica ? el('p', 'anm-explica', r.explica) : null, mais].filter(Boolean);
    if (partes.length) partes.push(termos(d, resp, estado));
    return bloco('Está dando certo?', 'O resultado dos anúncios, em poucos números.', partes);
  }

  function blocoDecisao(d, resp, estado, op) {
    var dv = decisoesVerba(resp, estado, op), pl = planoAcao(d, estado, op), fim = null;
    if (dv || pl) fim = por(el('div', 'anm-fim'), dv && dv.fim, pl && pl.fim);
    return bloco('O que precisa de decisão agora?', 'Comece pelo resumo e depois decida item por item.', [
      parte(prioridades(d, estado), 'Em resumo'),
      parte(dv && dv.parte, 'Verba: aprovar ou recusar'),
      parte(pl && pl.parte, 'Outras ações em aberto'),
      fim]);
  }

  function blocoRendimento(d, estado) {
    return bloco('Onde o dinheiro rende e onde não rende?', 'Compare quanto custa cada um. Quanto menor o custo, mais o dinheiro rende.', [
      parte(indicadoresNichos(d, estado)), parte(extremos(d)), recolher(estado, 'anuncios', anuncios(d, estado), 'Ver anúncio por anúncio')]);
  }

  function blocoDoGestor(resp, estado) {
    return bloco('O que o gestor fez e deu certo?', 'As mudanças feitas nos anúncios e o que aconteceu com o custo depois.', [
      parte(blocoGestor(resp, 'acoes', function (b) { return gestorFez(b, estado); })), parte(blocoGestor(resp, 'avaliacao', function (b) { return gestorAvaliacao(b, estado); }))]);
  }

  function blocoProximo(d, resp, estado, op) {
    return bloco('Para onde ir depois?', 'Quem os anúncios já alcançam e o que testar em seguida.', [
      parte(blocoGestor(resp, 'publicos', function (p) { return gestorFunil(p.funil); })), parte(sugestoes(d, op, estado))]);
  }

  function blocoTecnico(d, resp, estado) {
    var s = bloco('Detalhe técnico', 'Para consultar quando precisar. Não é necessário para decidir.', [
      recolher(estado, 'configuracao', configuracao(d)),
      recolher(estado, 'publicos', blocoGestor(resp, 'publicos', function (p) { return gestorPublicos(p, estado); })),
      recolher(estado, 'paginas', paginas(d)),
      recolher(estado, 'posicoes', posicoes(d)),
      recolher(estado, 'historico', historico(d)),
      recolher(estado, 'semEntrega', semEntrega(d))]);
    if (s) s.classList.add('anm-tecnico');
    return s;
  }

  // ── Montagem, estados e carga ──────────────────────────────────────────────
  function novaRaiz(alvo) {
    var r = el('div', 'anm');
    alvo.textContent = '';
    alvo.appendChild(r);
    return r;
  }
  function soltar(estado) {
    if (estado.obs) { estado.obs.disconnect(); estado.obs = null; }
    if (estado.aoRedim) { window.removeEventListener('resize', estado.aoRedim); estado.aoRedim = null; }
    estado.desenhar = null;
  }
  function renderizar(alvo, resp, estado, recarregar, op) {
    soltar(estado);
    var d = resp.dados, raiz = novaRaiz(alvo);
    estado.marcas = resp.marcas && typeof resp.marcas === 'object' && !Array.isArray(resp.marcas) ? resp.marcas : {};
    op = op || {};
    raiz.appendChild(cabecalho(resp, recarregar));
    numerar([blocoResultado(d, resp, estado), blocoDecisao(d, resp, estado, op), blocoRendimento(d, estado), blocoDoGestor(resp, estado),
      blocoProximo(d, resp, estado, op)]).forEach(function (b) { raiz.appendChild(b); });
    por(raiz, blocoTecnico(d, resp, estado));
    if (estado.desenhar) {
      estado.desenhar();
      // O observador também dispara quando a aba escondida volta a aparecer.
      if (window.ResizeObserver) { estado.obs = new ResizeObserver(estado.desenhar); estado.obs.observe(raiz); }
      else { estado.aoRedim = estado.desenhar; window.addEventListener('resize', estado.aoRedim); }
    }
  }
  function aviso(alvo, estado, texto, botao, aoClicar) {
    soltar(estado);
    var c = el('div', 'anm-aviso');
    c.setAttribute('role', 'alert');
    c.appendChild(el('p', '', texto));
    if (botao) {
      var b = el('button', 'anm-btn', botao);
      b.type = 'button';
      b.addEventListener('click', aoClicar);
      c.appendChild(b);
    }
    novaRaiz(alvo).appendChild(c);
  }

  function abrir(alvo, opcoes) {
    if (!alvo) return;
    injetarCss();
    var op = opcoes || {}, estado = alvo._anm || (alvo._anm = { filtro: '', ordem: 'plano', planoFiltro: '', concluidasFiltro: '', concluidasAberto: false, abertos: {}, marcas: {}, dv: { abertos: {}, notas: {}, rascunho: null, msgRegras: '' }, vez: 0, pronto: false });
    var vez = ++estado.vez;
    function recarregar() { abrir(alvo, op); }

    // Com a tela já montada, mantém os dados enquanto relê; senão, mostra o aviso.
    if (estado.pronto) {
      var bt = alvo.querySelector('.anm-topo .anm-btn');
      if (bt) { bt.disabled = true; bt.textContent = 'Atualizando…'; }
    } else {
      novaRaiz(alvo).appendChild(por(el('div', 'anm-aviso'), el('p', '', 'Carregando os anúncios…')));
    }

    function falhou(status, msg) {
      if (vez !== estado.vez) return;
      estado.pronto = false;
      if (status === 401 && op.painel === 'tica') return aviso(alvo, estado, 'Sessão expirada. Entre de novo.');
      if (status === 401) {
        return aviso(alvo, estado, 'Informe a chave de operador.', 'Informar a chave', function () {
          // cdvOpChave(true) pergunta de novo mesmo depois de um "Cancelar".
          if (typeof window.cdvOpChave !== 'function' || window.cdvOpChave(true)) recarregar();
        });
      }
      aviso(alvo, estado, msg, 'Tentar de novo', recarregar);
    }

    window.fetch(op.proxy + '/anuncios?painel=' + encodeURIComponent(op.painel), { cache: 'no-store' }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (vez !== estado.vez) return;
        if (!r.ok || !j || !j.ok || !j.dados) {
          return falhou(r.status, (j && j.erro) || 'Não consegui carregar os anúncios (HTTP ' + r.status + ').');
        }
        try { renderizar(alvo, j, estado, recarregar, op); estado.pronto = true; }
        catch (e) {
          console.error('[anuncios]', e);
          falhou(0, 'Os dados dos anúncios vieram num formato que a tela não entende.');
        }
      });
    }, function () {
      falhou(0, 'Não consegui falar com o servidor.');
    });
  }

  window.AnunciosMeta = { abrir: abrir };
})();
