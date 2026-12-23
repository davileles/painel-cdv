/* ══ DIRECT BOT · tela compartilhada (painel-cdv/direct-ui.js) ═════════════════════════════════
   Servida pelo proxy em GET /redes/direct/ui.js (pública, só código, sem dados). É a aba Direct do
   Conteúdo 10x (conteudo-ui.js), a mesma nos dois painéis, mudou aqui, muda nos dois:
   - Gestor CDV, painel cdv: palavras do @davileles;
   - Tica Promos, painel tica: palavras do @ticapromos.
   DirectBot.abrir(container, opcoes):
     painel      "cdv" ou "tica"; vai em toda chamada /redes/direct/* e escolhe a conta no proxy
     proxy       URL base do proxy
     cabecalhos  objeto ou função com cabeçalhos extras, juntados a toda chamada
     pedirChave  função que pede a chave de operador quando o proxy responde 401 (só no gestor)
   Os dois painéis já autenticam pelo próprio fetch (X-CDV-Op no gestor, X-TSP-Token no Tica).
   Os ids internos (db-*) são únicos no documento: uma tela montada por vez. Chamar abrir de novo
   com o mesmo container e painel só atualiza os dados; com outro, desmonta e monta de novo.
   Todo texto vindo do servidor entra por textContent. */
(function(){
"use strict";
if (window.DirectBot) return;
var PROXY_PADRAO = "https://cdv-proxy-production.up.railway.app";
var BOT = "https://direct-bot-production-27538db6.up.railway.app";

var CSS = `/* Tudo escopado em #db-raiz para não vazar no painel. Cores e fontes vêm do tema de cada painel. */
#db-raiz{--ink:var(--text,#eeeeee);--line:var(--border,#3d4a66);--coral:var(--accent,#ff585e);--papel:var(--surface,#2a3246);--fundo:var(--bg,#1e2535);--foco:var(--blue,#7fb0ff);
  --cinza:color-mix(in srgb,var(--muted,#8a9bbf) 45%,var(--ink));--cheio:color-mix(in srgb,var(--coral) 74%,#000);--erro:color-mix(in srgb,var(--coral) 55%,var(--ink));--ok:#5fd0a0;--warn:#f0b35a;
  font:15px/1.5 var(--font,'Montserrat',sans-serif);color:var(--ink);max-width:980px;overflow-wrap:anywhere}
body[data-tema="light"] #db-raiz,[data-theme="light"] #db-raiz{--ok:#176b45;--warn:#8a5200;--cheio:color-mix(in srgb,var(--coral) 92%,#000);--erro:color-mix(in srgb,var(--coral) 80%,#000)}
#db-raiz *{box-sizing:border-box}
#db-raiz [hidden]{display:none!important}
#db-raiz h1,#db-raiz h2{font-family:inherit;font-weight:900;text-transform:uppercase;letter-spacing:-.01em;line-height:1.1;margin:0;color:var(--ink);text-wrap:balance}
#db-raiz h1{font-size:26px}
#db-raiz h1 span{color:var(--coral)}
#db-raiz h2{font-size:17px}
#db-raiz p{margin:0}
#db-raiz button,#db-raiz input,#db-raiz textarea{font-family:inherit;color:inherit}
#db-raiz :focus-visible{outline:3px solid var(--foco);outline-offset:2px}
#db-raiz .db-cinza{color:var(--cinza);font-size:14px}
#db-raiz .db-erro{color:var(--erro);font-weight:600;font-size:14px}
#db-raiz .db-ok{color:var(--ok);font-weight:600;font-size:14px}
#db-raiz .db-cab{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 14px;padding:0 0 12px;border-bottom:2px solid var(--line)}
#db-raiz .db-cab b{font-size:15px}
#db-raiz .db-cab p{flex:1 1 100%}
#db-aviso{margin:12px 0 0;padding:10px 14px;border-radius:8px;background:var(--papel);border-left:4px solid var(--coral);font-size:14px;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#db-raiz .db-bloco{background:var(--papel);border:1px solid var(--line);border-radius:10px;padding:16px;margin:16px 0 0;display:flex;flex-direction:column;gap:12px;min-width:0}
#db-raiz .db-linha{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#db-raiz .db-linha h2{margin-right:auto}
#db-raiz .db-btn{min-height:40px;border:1px solid var(--cinza);background:none;border-radius:8px;padding:8px 14px;font-weight:600;font-size:14px;line-height:1.2;color:var(--ink);cursor:pointer;text-transform:none;letter-spacing:0;width:auto}
#db-raiz .db-btn:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 9%,transparent)}
#db-raiz .db-btn.cheio,#db-raiz .db-btn.cheio:hover:not(:disabled){background:var(--cheio);border-color:var(--cheio);color:#fff}
#db-raiz .db-btn:disabled{opacity:.6;cursor:default}
#db-raiz .db-seg{display:flex;border:1px solid var(--cinza);border-radius:10px;overflow:hidden;max-width:440px}
#db-raiz .db-seg button{flex:1 1 0;min-width:0;min-height:44px;border:0;border-left:1px solid var(--cinza);background:none;font-weight:700;font-size:14px;padding:8px 6px;cursor:pointer;border-radius:0;color:var(--ink)}
#db-raiz .db-seg button:first-child{border-left:0}
#db-raiz .db-seg button:focus-visible{outline-offset:-4px}
#db-raiz .db-seg button[aria-pressed="true"]{background:var(--ink);color:var(--fundo)}
#db-raiz .db-seg button[aria-pressed="true"]:focus-visible{outline-color:var(--coral)}
#db-raiz .db-seg button:disabled{cursor:default}
#db-raiz .db-seg button:disabled:not([aria-pressed="true"]){color:var(--cinza);opacity:.6}
#db-raiz ul{list-style:none;margin:0;padding:0}
#db-raiz li{border-top:1px solid var(--line);padding:12px 0;margin:0;display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center}
#db-raiz li:last-child{padding-bottom:0}
#db-raiz li .db-info{flex:1 1 300px;min-width:0;display:flex;flex-direction:column;gap:3px}
#db-raiz li .db-info b{font-size:16px}
#db-raiz .db-selo{display:inline-block;font-size:12px;font-weight:700;padding:1px 9px;border-radius:99px;border:1px solid currentColor;color:var(--cinza);white-space:nowrap}
#db-raiz .db-selo.ok{color:var(--ok)}
#db-raiz .db-selo.warn{color:var(--warn)}
#db-raiz .db-selo.ruim{color:var(--erro)}
#db-raiz a{color:inherit;text-decoration:underline;text-underline-offset:2px}
#db-raiz label{display:flex;flex-direction:column;gap:4px;margin:0;font-size:13px;font-weight:600;color:var(--cinza);text-transform:none;letter-spacing:0;min-width:0}
#db-raiz input:not([type="checkbox"],[type="radio"]),#db-raiz textarea{display:block;width:100%;min-height:42px;margin:0;padding:9px 11px;border:1px solid var(--cinza);border-radius:8px;background:var(--fundo);color:var(--ink);font-size:16px;font-weight:500;line-height:1.4}
#db-raiz textarea{min-height:84px;resize:vertical}
#db-raiz ::placeholder{color:var(--cinza);opacity:.85}
#db-raiz label.db-chk{flex-direction:row;align-items:center;gap:10px;min-height:40px;font-size:14px;color:var(--ink);cursor:pointer}
#db-raiz label.db-chk input{width:20px;height:20px;margin:0;padding:0;border:0;background:none;appearance:auto;-webkit-appearance:auto;accent-color:var(--cheio);flex:none}
#db-raiz fieldset{border:0;margin:0;padding:0;min-width:0;display:flex;flex-direction:column}
#db-raiz legend{padding:0;margin:0;font-size:13px;font-weight:600;color:var(--cinza);text-transform:none;letter-spacing:0}
#db-posts,#db-stories{display:flex;flex-direction:column;gap:10px;padding-top:4px}
#db-raiz .db-grade{position:relative;display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px;max-height:min(440px,62vh);overflow-y:auto;padding:4px}
#db-raiz .db-grade:empty{display:none}
#db-raiz #db-stories-grade .db-foto{aspect-ratio:9/16}
#db-raiz label.db-post{position:relative;display:block;cursor:pointer}
#db-raiz label.db-post input{position:absolute;opacity:0;top:0;left:0;width:20px;height:20px;min-height:0;margin:0}
#db-raiz .db-post>span{display:flex;flex-direction:column;height:100%;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--papel);color:var(--ink)}
#db-raiz .db-post:hover>span{border-color:var(--cinza)}
#db-raiz .db-post input:checked+span{border-color:var(--coral);box-shadow:0 0 0 2px var(--coral)}
#db-raiz .db-post input:focus-visible+span{outline:3px solid var(--foco);outline-offset:3px}
#db-raiz .db-foto{position:relative;display:flex;align-items:center;justify-content:center;aspect-ratio:1;background:color-mix(in srgb,var(--ink) 10%,var(--fundo));color:var(--cinza);font-size:12px;font-weight:700;text-align:center}
#db-raiz .db-foto img{position:absolute;inset:0;width:100%;height:100%;max-width:none;object-fit:cover;display:block;margin:0}
#db-raiz .db-post input:checked+span .db-foto::after{content:"Marcado";position:absolute;left:6px;top:6px;background:var(--cheio);color:#fff;font-size:11px;font-weight:700;line-height:1.3;padding:2px 8px;border-radius:99px}
#db-raiz .db-leg{margin:7px 8px 0;font-size:12px;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
#db-raiz .db-dia{margin:auto 8px 7px;padding-top:2px;font-size:12px;font-weight:500;line-height:1.35;color:var(--cinza)}
#db-form{border:1px solid var(--line);border-top:3px solid var(--coral);border-radius:10px;padding:14px;background:color-mix(in srgb,var(--coral) 4%,var(--fundo));display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:18px;scroll-margin-top:calc(var(--topo-h,64px) + 12px)}
#db-form .db-campos{display:flex;flex-direction:column;gap:12px;min-width:0}
#db-form h3{font:800 16px/1.2 var(--font,'Montserrat',sans-serif);margin:0;color:var(--ink);text-transform:none;letter-spacing:0}
#db-form .db-previa{min-width:0;display:flex;flex-direction:column;gap:8px}
#db-pv-resto{display:flex;flex-direction:column;gap:8px}
#db-form .db-balao{align-self:flex-start;max-width:290px;border:1px solid var(--line);border-radius:18px 18px 18px 5px;background:var(--papel);overflow:hidden;font-size:14.5px;line-height:1.45}
#db-form .db-balao p{padding:11px 14px;white-space:pre-wrap}
#db-form .db-balao b{display:block;border-top:1px solid var(--line);padding:11px 14px;text-align:center;font-weight:700}
#db-raiz .db-pub{white-space:pre-wrap}
#db-raiz .db-uso{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin-top:-4px}
#db-raiz .db-lado{display:flex;flex-wrap:wrap;gap:0 20px}
#db-extras{display:flex;flex-direction:column;gap:12px}
#db-extras:empty{display:none}
#db-raiz .db-extra{display:flex;flex-direction:column;gap:6px}
#db-raiz .db-extra .db-btn,#db-raiz .db-num .db-btn{padding:8px 12px}
#db-raiz .db-num{font-size:14px;color:var(--cinza);display:flex;flex-wrap:wrap;gap:0 14px;align-items:baseline;font-variant-numeric:tabular-nums}
#db-raiz .db-num b{color:var(--ink);font-size:15px}
#db-raiz .db-num .db-ctr b{font-size:18px;font-weight:900}
#db-raiz .db-canais{display:flex;flex-direction:column;gap:4px}
#db-raiz .db-canais .db-linha{gap:0 8px}
#db-raiz .db-canais .db-linha>b{min-width:72px;font-size:14px}
#db-raiz .db-canais .db-num b{font-size:14px}
#db-raiz .db-filtro{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;justify-content:space-between}
#db-raiz .db-filtro .db-seg{flex:0 1 340px}
#db-res{grid-column:1/-1;display:flex;flex-direction:column;gap:10px;border-bottom:1px solid var(--line);padding-bottom:14px;min-width:0}
#db-res dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:12px;margin:0}
#db-res dl div{display:flex;flex-direction:column-reverse;justify-content:flex-end;min-width:0}
#db-res dt{font-size:13px;font-weight:500;line-height:1.3;color:var(--cinza)}
#db-res dd{margin:0;font-size:24px;font-weight:800;line-height:1.2;font-variant-numeric:tabular-nums}
#db-raiz form.db-simples{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end}
#db-raiz form.db-simples label{flex:1 1 240px}
#db-raiz form.db-simples .db-btn{min-height:42px}
#db-raiz #db-con{display:block}
#db-copias{display:flex;flex-direction:column;gap:12px}
#db-con summary{cursor:pointer;min-height:40px;display:flex;align-items:center;gap:10px;font-weight:900;font-size:17px;text-transform:uppercase;letter-spacing:-.01em;list-style:none}
#db-con summary::-webkit-details-marker{display:none}
#db-con summary::before{content:"";width:9px;height:9px;border-right:3px solid var(--coral);border-bottom:3px solid var(--coral);transform:rotate(-45deg);flex:none;transition:transform .15s}
#db-con[open] summary::before{transform:rotate(45deg)}
#db-con-corpo{display:flex;flex-direction:column;gap:16px;padding-top:8px}
#db-raiz .db-copia{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;border-top:1px solid var(--line);padding-top:12px}
#db-raiz .db-copia div{flex:1 1 280px;min-width:0}
#db-raiz .db-copia code{display:block;font:500 14px/1.4 ui-monospace,Menlo,Consolas,monospace;color:var(--ink);background:none;padding:0;overflow-wrap:anywhere}
@media (max-width:760px){#db-raiz .db-canais .db-linha>b{flex:1 1 100%}#db-form{grid-template-columns:minmax(0,1fr)}#db-raiz .db-bloco{padding:14px}}
@media (prefers-reduced-motion:reduce){#db-raiz *{animation:none!important;transition:none!important}}
`;

/* Só estrutura fixa: nenhum dado do servidor passa por innerHTML. */
var HTML = `<div class="db-cab"><h1>Direct <span>Bot</span></h1><b id="db-conta"></b><p id="db-situacao" class="db-cinza" role="status">Carregando…</p></div>
<div id="db-aviso" role="alert" hidden></div>
<div id="db-tudo" hidden>
<section class="db-bloco" aria-labelledby="db-t-modo"><h2 id="db-t-modo">Resposta automática</h2>
  <div class="db-seg" id="db-modos" role="group" aria-labelledby="db-t-modo"></div>
  <p id="db-modo-txt" class="db-cinza"></p><p id="db-modo-msg" role="status" hidden></p></section>
<section class="db-bloco" aria-labelledby="db-t-pal"><div class="db-linha"><h2 id="db-t-pal">Palavras</h2><button type="button" class="db-btn cheio" id="db-nova">Nova palavra</button></div>
  <div class="db-filtro" id="db-filtro"><div class="db-seg" id="db-periodos" role="group" aria-label="Período dos números"></div><div id="db-resumo" role="status"></div></div>
  <p id="db-pal-msg" role="status" hidden></p>
  <form id="db-form" hidden novalidate>
    <div id="db-res" hidden></div>
    <div class="db-campos"><h3 id="db-f-tit"></h3>
      <fieldset><legend>Onde responde</legend><div class="db-lado">
        <label class="db-chk"><input type="radio" name="onde" value="comentario" checked> Comentários</label>
        <label class="db-chk"><input type="radio" name="onde" value="story"> Stories</label>
        <label class="db-chk"><input type="radio" name="onde" value="ambos"> Os dois</label></div></fieldset>
      <fieldset id="db-c-post"><legend>Em quais posts</legend>
        <label class="db-chk"><input type="radio" name="alcance" value="proximo"> <span id="db-r-proximo"></span></label>
        <p class="db-cinza" id="db-prox" hidden></p>
        <label class="db-chk"><input type="radio" name="alcance" value="um"> Só em um post que já saiu</label>
        <div id="db-posts" hidden><div class="db-grade" id="db-posts-grade" role="radiogroup" aria-label="Posts publicados"></div>
          <div class="db-linha"><p id="db-posts-msg" class="db-cinza" role="status" hidden></p><button type="button" class="db-btn" id="db-posts-mais" hidden></button></div></div>
        <label class="db-chk"><input type="radio" name="alcance" value="todos"> Em todos os posts</label>
        <p class="db-cinza" id="db-nota-anuncio" hidden></p>
        <input type="hidden" name="media_id" hidden><input type="hidden" name="media_rotulo" hidden><input type="hidden" name="media_link" hidden></fieldset>
      <fieldset id="db-c-story" hidden><legend>Em quais stories</legend>
        <label class="db-chk"><input type="radio" name="alcance_story" value="todos" checked> Em todos os stories</label>
        <label class="db-chk"><input type="radio" name="alcance_story" value="um"> Só em um story</label>
        <div id="db-stories" hidden><p class="db-cinza">O story precisa estar no ar. Para um story agendado, use uma palavra que só ele peça e deixe em todos os stories.</p>
          <div class="db-grade" id="db-stories-grade" role="radiogroup" aria-label="Stories no ar"></div>
          <div class="db-linha"><p id="db-stories-msg" class="db-cinza" role="status" hidden></p><button type="button" class="db-btn" id="db-stories-mais" hidden></button></div>
          <label class="db-chk" id="db-c-qualquer"><input type="checkbox" name="qualquer"> Responder a qualquer mensagem neste story</label></div>
        <input type="hidden" name="story_id" hidden><input type="hidden" name="story_rotulo" hidden><input type="hidden" name="story_em" hidden></fieldset>
      <label><span id="db-r-palavra"></span><input name="palavra" maxlength="40" autocomplete="off"></label>
      <p id="db-uso-palavra" class="db-erro db-uso" role="status" hidden></p>
      <label id="db-c-variacoes">Também aceita (separadas por vírgula)<input name="variacoes" maxlength="200" autocomplete="off"></label>
      <p id="db-uso-variacoes" class="db-erro db-uso" role="status" hidden></p>
      <fieldset id="db-c-exata"><legend id="db-r-quando"></legend><div class="db-lado">
        <label class="db-chk"><input type="radio" name="exata" value="0" checked> <span id="db-r-frase"></span></label>
        <label class="db-chk"><input type="radio" name="exata" value="1"> <span id="db-r-exata"></span></label></div>
        <p class="db-cinza"><span id="db-exata-ajuda"></span><span id="db-exata-post" hidden></span></p></fieldset>
      <label><span id="db-r-mensagem"></span><textarea name="mensagem" rows="3" maxlength="900"></textarea></label>
      <label>Texto do botão (até 20 letras)<input name="botao" maxlength="20" autocomplete="off"></label>
      <label>Link<input name="url" type="url" inputmode="url" maxlength="500" placeholder="https://" autocomplete="off"></label>
      <div id="db-extras" role="group" aria-label="Outras mensagens"></div>
      <p class="db-cinza" id="db-nota-seq" hidden>No comentário, o Instagram só deixa mandar a primeira. As outras saem quando a pessoa responder, então termine a primeira com uma pergunta.</p>
      <div><button type="button" class="db-btn" id="db-mais-msg">Adicionar mensagem</button></div>
      <label id="db-c-respostas">Respostas públicas, uma por linha (o bot alterna entre elas)<textarea name="respostas" rows="3" maxlength="900"></textarea></label>
      <label class="db-chk"><input type="checkbox" name="ativa"> Palavra ativa</label>
      <p id="db-f-msg" class="db-erro" role="alert" hidden></p>
      <div class="db-linha"><button type="submit" class="db-btn cheio">Salvar</button><button type="button" class="db-btn" id="db-f-cancelar">Cancelar</button></div>
    </div>
    <div class="db-previa"><p class="db-cinza">Prévia do direct</p><div class="db-balao"><p id="db-pv-msg"></p><b id="db-pv-botao" hidden></b></div>
      <p class="db-cinza" id="db-pv-link"></p><div id="db-pv-resto"></div><p class="db-cinza" id="db-pv-pub-t" hidden>Resposta pública no comentário:</p><p id="db-pv-pub" class="db-pub" hidden></p></div>
  </form>
  <label id="db-busca-l" hidden>Buscar palavra<input type="search" id="db-busca" autocomplete="off"></label>
  <ul id="db-regras"></ul></section>
<section class="db-bloco" aria-labelledby="db-t-sim"><h2 id="db-t-sim">Simular</h2>
  <form id="db-sim" class="db-simples"><fieldset style="flex:1 1 100%"><legend>Onde a pessoa escreve</legend><div class="db-lado">
      <label class="db-chk" style="flex:none"><input type="radio" name="canal" value="comentario" checked> Comentário</label><label class="db-chk" style="flex:none"><input type="radio" name="canal" value="story"> Story</label></div></fieldset>
    <label>O que a pessoa escreveria<input id="db-sim-txt" maxlength="500" placeholder="Eu quero!" autocomplete="off"></label><button type="submit" class="db-btn">Ver o que acontece</button></form>
  <div id="db-sim-res" role="status" hidden></div></section>
<section class="db-bloco" aria-labelledby="db-t-env"><h2 id="db-t-env">Últimas respostas</h2><ul id="db-envios"></ul></section>
<details class="db-bloco" id="db-con"><summary>Conexão com a Meta</summary><div id="db-con-corpo">
  <div id="db-con-estado"></div>
  <div id="db-copias"></div>
  <form id="db-seg-form" class="db-simples"><label><span id="db-seg-rot"></span><input type="password" id="db-segredo" autocomplete="off"></label><button type="submit" class="db-btn">Salvar chave</button></form>
  <p id="db-seg-msg" role="status" hidden></p>
  <div><button type="button" class="db-btn" id="db-trocar" hidden>Trocar token</button></div>
  <form id="db-tok-form" class="db-simples"><label>Token de acesso gerado na Meta<input type="password" id="db-token" autocomplete="off"></label><button type="submit" class="db-btn cheio">Conectar</button></form>
  <p id="db-tok-msg" role="status" hidden></p></div></details>
</div>`;

var MODOS = [["desligado","Desligada"],["ensaio","Ensaio"],["ligado","Ligada"]];
var MODO_TXT = {
  desligado: "O bot não responde a ninguém nem registra mensagens.",
  ensaio: "O bot registra quem usou uma palavra ativa no comentário ou no story, mas não envia nada. Serve para conferir antes de ligar.",
  ligado: "Quem comenta ou responde um story com uma palavra ativa recebe o direct. No comentário, depois dele sai também a resposta pública."
};
/* situação do envio: [texto, cor do selo] */
var SITUACAO = {pendente:["Na fila","warn"],enviando:["Enviando","warn"],enviado:["Enviado","ok"],ensaio:["Ensaio, não enviado",""],
  ignorado:["Repetido, ignorado",""],cancelado:["Cancelado",""],falhou:["Falhou","ruim"]};
var TEXTOS = ["palavra","variacoes","mensagem","botao","url","respostas"], DO_POST = ["media_id","media_rotulo","media_link"], DO_STORY = ["story_id","story_rotulo","story_em"];
var CAMPOS = TEXTOS.concat(DO_POST, DO_STORY);
var CANAL = {comentario:"Comentários", story:"Stories", ambos:"Os dois"};
var PERIODOS = [["7","7 dias"],["30","30 dias"],["90","90 dias"],["","Tudo"]];
var MAX_EXTRAS = 6;
var TIPO = {IMAGE:"Foto",VIDEO:"Vídeo",CAROUSEL_ALBUM:"Carrossel"};
var RESPOSTAS_PADRAO = "Te mandei no direct!\nProntinho, o link está no seu direct!";

function h(tag, attrs){
  var e = document.createElement(tag), i, k;
  if (attrs) for (k in attrs){
    if (attrs[k] == null || attrs[k] === false) continue;
    if (k === "text") e.textContent = attrs[k];
    else if (k.slice(0,2) === "on") e.addEventListener(k.slice(2), attrs[k]);
    else e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
  }
  for (i = 2; i < arguments.length; i++) if (arguments[i] != null) e.append(arguments[i]);
  return e;
}
function quando(t){ return t ? new Date(t).toLocaleString("pt-BR", {timeZone:"America/Sao_Paulo", day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit"}) : "nunca"; }
function dia(t){ return t ? new Date(t).toLocaleDateString("pt-BR", {timeZone:"America/Sao_Paulo", day:"2-digit", month:"2-digit"}) : ""; }
function curto(t, n){ return t.length > n ? t.slice(0, n).replace(/[\ud800-\udbff]?\s*$/, "") + "…" : t; }
function conta1(n, um, varios){ return n + " " + (n === 1 ? um : varios); }
function hora(t){ return new Date(t).toLocaleTimeString("pt-BR", {timeZone:"America/Sao_Paulo", hour:"2-digit", minute:"2-digit"}); }
function num(n){ return (n || 0).toLocaleString("pt-BR"); }
function pct(x){ return x == null || !isFinite(x) ? "–" : (x * 100).toLocaleString("pt-BR", {maximumFractionDigits:1}) + "%"; }
function semAcento(s){ return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
/* Link só vira clicável se for https; o texto entra sempre por textContent. */
function linkSeguro(u){ return /^https:\/\//i.test(u || "") ? h("a",{href:u,target:"_blank",rel:"noopener noreferrer",text:u}) : h("span",{text:u || "Sem link"}); }

var atual = null; /* {container, painel, raiz, api} */
function abrir(container, opcoes){
  if (!container) throw new Error("DirectBot: container ausente");
  var cfg = Object.assign({}, opcoes);
  if (cfg.painel !== "cdv" && cfg.painel !== "tica") throw new Error("DirectBot: painel inválido (use cdv ou tica)");
  if (atual && atual.container === container && atual.painel === cfg.painel && container.contains(atual.raiz)){ atual.api.atualizar(); return atual.api; }
  if (atual){ atual.api.destruir(); atual.raiz.remove(); atual = null; }
  if (!document.getElementById("db-estilo")) document.head.appendChild(h("style",{id:"db-estilo",text:CSS}));
  var raiz = h("div",{id:"db-raiz","data-painel":cfg.painel});
  raiz.innerHTML = HTML;
  container.textContent = "";
  container.appendChild(raiz);
  var api = montar(raiz, cfg);
  atual = {container: container, painel: cfg.painel, raiz: raiz, api: api};
  api.atualizar();
  return api;
}
window.DirectBot = {abrir: abrir};

function montar(raiz, cfg){
var BASE = String(cfg.proxy || PROXY_PADRAO).replace(/\/+$/, "");
var E = null, C = null, morta = false, semSessao = false, pedido = 0, editando = null, ocupadoModo = false, assin = {}, periodo = "30";
function el(id){ return raiz.querySelector("#db-" + id); }
var F = el("form"), CAMPO = F.elements;

/* Cabeçalhos extras do painel, como no conteudo-ui.js. */
function cabecalhos(){ var x = {}; try { x = Object.assign({}, typeof cfg.cabecalhos === "function" ? cfg.cabecalhos() : (cfg.cabecalhos || {})); } catch(e){} return x; }
function chamar(acao, corpo, query){
  var op = {method: corpo === undefined ? "GET" : "POST", headers: cabecalhos()};
  if (corpo !== undefined){ op.headers["Content-Type"] = "application/json"; op.body = JSON.stringify(corpo); }
  return fetch(BASE + "/redes/direct/" + acao + "?painel=" + cfg.painel + (query ? "&" + new URLSearchParams(query) : ""), op).catch(function(){ throw new Error("Sem conexão. Confira a internet e tente de novo."); }).then(function(r){
    return r.json().catch(function(){ return null; }).then(function(j){
      if (r.status === 401){ perdeuSessao(); throw new Error(typeof cfg.pedirChave === "function" ? "Informe a chave de operador para continuar." : "Sua sessão venceu. Entre de novo no painel."); }
      if (!r.ok || !j || j.ok === false) throw Object.assign(new Error(j && j.erro || "Não deu certo (HTTP " + r.status + ")."), {sugestao: j && j.sugestao, palavra: j && j.palavra});
      return j;
    });
  });
}
function diz(id, texto, erro){ var m = el(id); m.hidden = !texto; m.textContent = texto || ""; m.className = erro ? "db-erro" : "db-ok"; }
function aviso(texto, rotulo, fn){
  var a = el("aviso"); a.hidden = !texto; a.textContent = "";
  if (texto) a.append(h("span",{text:texto}), rotulo ? h("button",{type:"button",class:"db-btn",text:rotulo,onclick:fn}) : "");
}
function perdeuSessao(){
  if (morta) return;
  semSessao = true;
  if (!E) el("situacao").textContent = "Sem acesso aos dados.";
  if (typeof cfg.pedirChave === "function") aviso("Informe a chave de operador. Sem ela o Direct Bot não carrega.", "Informar a chave", function(){
    Promise.resolve(cfg.pedirChave()).then(function(ok){ if (ok) atualizar(); });
  });
  else aviso("Sua sessão venceu. Entre de novo no painel para carregar o Direct Bot.", "Tentar de novo", atualizar);
}
/* Desabilita o botão enquanto a ação roda e o devolve no fim. */
function comBotao(b, fn){
  if (b.disabled) return Promise.resolve();
  b.disabled = true;
  return fn().then(function(j){ b.disabled = false; return j; }, function(e){ b.disabled = false; throw e; });
}

function atualizar(){
  if (morta) return Promise.resolve();
  var n = ++pedido, dias = periodo; semSessao = false;
  if (!E) el("situacao").textContent = "Carregando…";
  return chamar("estado", undefined, periodo ? {dias:periodo} : null).then(function(j){
    if (morta || n !== pedido) return;
    if (!Array.isArray(j.contas) || !j.contas.length) throw new Error("O Direct Bot não devolveu a conta deste painel.");
    var primeira = !E;
    E = j; E.periodo = dias; C = j.contas[0];
    aviso(""); el("tudo").hidden = false;
    if (primeira) el("con").open = !C.conectada;
    desenhar();
  }).catch(function(e){
    if (morta || n !== pedido || semSessao) return;
    if (!E) el("situacao").textContent = "Não consegui carregar.";
    else { periodo = E.periodo; marcarPeriodo(); } /* os números na tela continuam sendo os do período anterior */
    aviso(e.message, "Tentar de novo", atualizar);
  });
}
/* Só redesenha a lista que mudou: quem está com o foco num botão não o perde a cada 30 s. */
function seMudou(chave, valor, fn){ var s = JSON.stringify(valor); if (assin[chave] === s) return; assin[chave] = s; fn(); }
function desenhar(){
  el("conta").textContent = "@" + C.username;
  el("situacao").textContent = frase();
  el("situacao").className = C.erro ? "db-erro" : "db-cinza";
  desenharModo();
  seMudou("resumo", [E.resumo, periodo], desenharResumo);
  seMudou("regras", [E.regras, periodo], function(){ desenharRegras(); desenharResultados(); });
  seMudou("envios", E.envios, desenharEnvios);
  desenharConexao();
}
function ativas(){ return E.regras.filter(function(r){ return r.ativa; }).length; }
function frase(){
  if (!C.conectada) return "Ainda não conectada à Meta. Ninguém recebe direct por aqui.";
  if (C.erro) return "Atenção: " + C.erro;
  if (C.modo === "desligado") return "Conectada e desligada. Ninguém recebe direct por aqui.";
  if (!ativas()) return (C.modo === "ligado" ? "Ligada" : "Em ensaio") + ", mas nenhuma palavra está ativa.";
  var p = conta1(ativas(), "palavra ativa", "palavras ativas");
  return C.modo === "ligado" ? "Ligada, respondendo a " + p + "." : "Em ensaio com " + p + ". Nada é enviado.";
}

/* ---------- modo ---------- */
MODOS.forEach(function(m){ el("modos").append(h("button",{type:"button","data-modo":m[0],"aria-pressed":"false",text:m[1],onclick:function(){ trocarModo(m[0]); }})); });
function desenharModo(){
  el("modos").querySelectorAll("button").forEach(function(b){
    var m = b.getAttribute("data-modo");
    b.setAttribute("aria-pressed", String(C.modo === m));
    b.disabled = ocupadoModo || (!C.conectada && m !== "desligado");
  });
  el("modo-txt").textContent = MODO_TXT[C.modo] + (C.conectada ? "" : " Para usar Ensaio ou Ligada, conecte a conta em Conexão com a Meta, no fim desta tela.");
}
function trocarModo(m){
  if (ocupadoModo || C.modo === m) return;
  if (m === "ligado" && !window.confirm("Ligar a resposta automática de @" + C.username + "?\n\nAs palavras ativas aqui precisam estar desligadas no ManyChat. Se não estiverem, a pessoa recebe dois directs.\n\nPalavras ativas: " +
    (E.regras.filter(function(r){ return r.ativa; }).map(function(r){ return r.palavra; }).join(", ") || "nenhuma") + ".")) return;
  ocupadoModo = true; desenharModo(); diz("modo-msg", ""); el("sim-res").hidden = true;
  chamar("modo", {modo:m}).then(function(){ return atualizar(); }, function(e){ diz("modo-msg", e.message, true); })
    .then(function(){ ocupadoModo = false; if (!morta) desenharModo(); });
}

/* ---------- números ---------- */
PERIODOS.forEach(function(p){ el("periodos").append(h("button",{type:"button","data-dias":p[0],"aria-pressed":String(p[0] === periodo),text:p[1],onclick:function(){
  if (periodo === p[0]) return;
  periodo = p[0]; marcarPeriodo(); atualizar();
}})); });
function marcarPeriodo(){ el("periodos").querySelectorAll("button").forEach(function(b){ b.setAttribute("aria-pressed", String(b.getAttribute("data-dias") === periodo)); }); }
/* Linha "Enviados 128 · Clicaram 54 · CTR 42%". Sem envio medido, o CTR é um traço, nunca 0%. */
function numeros(m, temLink){
  function n(rot, valor, classe){ return h("span",{class:classe}, rot + " ", h("b",{text:valor})); }
  return h("div",{class:"db-num"}, n("Enviados", num(m.enviados)),
    temLink || m.rastreados ? n("Clicaram", m.rastreados ? num(m.clicaram) : "–") : h("span",{text:"Sem link para medir"}),
    temLink || m.rastreados ? n("CTR", pct(m.ctr), "db-ctr") : null,
    m.falhas ? h("span",{class:"db-erro",text:conta1(m.falhas, "falha", "falhas")}) : null);
}
function desenharResumo(){
  var m = E.resumo && E.resumo[C.id], box = el("resumo");
  el("filtro").hidden = !m; box.textContent = "";
  if (m) box.append(numeros(m, true));
}
/* Bloco Resultados, no topo do formulário ao editar. */
function desenharResultados(){
  var box = el("res"), r = editando && E.regras.filter(function(x){ return x.id === editando; })[0], m = r && r.metricas;
  box.hidden = !m; box.textContent = "";
  if (!m) return;
  function caixa(rot, valor){ return h("div",null, h("dt",{text:rot}), h("dd",{text:valor})); }
  var mede = r.url || m.rastreados, dl = h("dl",null, caixa("Enviados", num(m.enviados)));
  if (mede) dl.append(caixa("Pessoas que clicaram", m.rastreados ? num(m.clicaram) : "–"), caixa("Cliques no total", m.rastreados ? num(m.cliques) : "–"), caixa("CTR", pct(m.ctr)));
  dl.append(caixa("Falhas", num(m.falhas)));
  if (m.com_sequencia){
    if (r.onde !== "story") dl.append(caixa("Responderam ao direct", num(m.responderam)));
    dl.append(caixa("Receberam tudo", num(m.completaram)));
  }
  box.append(h("h3",{text:"Resultados: " + PERIODOS.filter(function(p){ return p[0] === periodo; })[0][1].toLowerCase()}), dl);
  if (!mede) box.append(h("p",{class:"db-cinza",text:"Sem link para medir."}));
  else if (m.rastreados < m.enviados) box.append(h("p",{class:"db-cinza",text:conta1(m.enviados - m.rastreados, "envio saiu", "envios saíram") + " sem link medido e não " + (m.enviados - m.rastreados === 1 ? "entra" : "entram") + " no CTR."}));
  porCanal(r).forEach(function(l){ box.append(l); });
}
/* Números por canal: post e anúncio só se separam quando houve resposta em anúncio. */
function temAnuncio(r){ var a = r.metricas && r.metricas.canais && r.metricas.canais.anuncio; return !!a && !!(a.enviados || a.falhas); }
function porCanal(r){
  var c = temAnuncio(r) ? [["Posts","post"],["Anúncios","anuncio"]] : r.onde === "ambos" ? [["Comentários","comentario"]] : [];
  if (r.onde === "ambos") c.push(["Stories","story"]);
  return c.map(function(k){ return h("div",{class:"db-linha"}, h("b",{text:k[0]}), numeros(r.metricas.canais[k[1]], !!r.url)); });
}

/* ---------- palavras ---------- */
function expirado(r){ return !!r.story_id && !!r.story_em && Date.now() - r.story_em > 864e5; }
function desenharRegras(){
  var lista = E.regras, ul = el("regras"), q = semAcento(el("busca").value).trim();
  el("busca-l").hidden = lista.length <= 8;
  if (lista.length <= 8) q = "";
  var ver = lista.filter(function(r){ return !q || semAcento([r.palavra, r.variacoes, r.url].join(" ")).indexOf(q) >= 0; });
  ul.textContent = "";
  if (!ver.length) ul.append(h("li",{class:"db-cinza",text:lista.length ? "Nenhuma palavra com essa busca." : "Nenhuma palavra ainda. Toque em Nova palavra para criar a primeira."}));
  ver.forEach(function(r){
    var t = r.totais || {}, info = h("div",{class:"db-info"},
      h("div",{class:"db-linha"}, h("b",{text:r.palavra}), h("span",{class:"db-selo" + (r.ativa ? " ok" : ""),text:r.ativa ? "Ativa" : "Desligada"}),
        r.onde ? h("span",{class:"db-selo",text:CANAL[r.onde]}) : null,
        r.vincular ? h("span",{class:"db-selo warn",text:"Esperando o post sair"}) : null,
        r.qualquer ? h("span",{class:"db-selo",text:"Qualquer mensagem"}) : r.exata ? h("span",{class:"db-selo",text:E.pedido ? "Só a quem pede" : "Só a palavra exata"}) : null,
        extras(r).length ? h("span",{class:"db-selo",text:(extras(r).length + 1) + " mensagens"}) : null,
        expirado(r) ? h("span",{class:"db-selo warn",text:"Story expirado"}) : null),
      r.variacoes ? h("span",{class:"db-cinza",text:"Também aceita: " + r.variacoes}) : null,
      r.vincular && r.exata ? h("span",{class:"db-cinza",text:AJUDA_POST()}) : null,
      h("span",{class:"db-cinza"}, linkSeguro(r.url)),
      r.media_id ? h("span",{class:"db-cinza"}, E.pedido && r.vinculada_em ? "Responde em qualquer post ou anúncio. Ligada ao post: " : E.anuncios ? "No post e nos anúncios que pedirem a palavra: " : "Só no post: ", nomeDoPost(r)) : null,
      r.vinculada_em ? h("span",{class:"db-cinza",text:(E.pedido ? "Ligada sozinha em " : "Vinculada sozinha em ") + quando(r.vinculada_em)}) : null,
      r.vinculo_erro ? h("span",{class:"db-erro",text:r.vinculo_erro}) : null,
      r.story_id ? h("span",{class:"db-cinza",text:"Só no story: " + (r.story_em ? (expirado(r) ? quando(r.story_em) : hora(r.story_em)) : "ID " + r.story_id)}) : null,
      r.metricas ? numeros(r.metricas, !!r.url) : h("span",{class:"db-cinza",text:conta1(t.enviado || 0, "enviado", "enviados") + ", " + conta1(t.falhou || 0, "falha", "falhas")}));
    if (temAnuncio(r)) info.append(h("div",{class:"db-canais"}, ...porCanal(r)));
    ul.append(h("li",{"data-id":r.id}, info, h("div",{class:"db-linha"},
      h("button",{type:"button",class:"db-btn",text:r.ativa ? "Desligar" : "Ativar","aria-label":(r.ativa ? "Desligar " : "Ativar ") + r.palavra,onclick:function(ev){ alternar(ev.currentTarget, r); }}),
      h("button",{type:"button",class:"db-btn",text:"Editar","aria-label":"Editar " + r.palavra,onclick:function(){ abrirForm(r); }}),
      h("button",{type:"button",class:"db-btn",text:"Excluir","aria-label":"Excluir " + r.palavra,onclick:function(ev){ excluir(ev.currentTarget, r); }}))));
  });
}
/* Rótulo salvo com a regra, com link para o post; regra antiga só tem o ID. */
function nomeDoPost(r){
  var t = curto(r.media_rotulo || "ID " + r.media_id, 80);
  return /^https:\/\/(www\.)?instagram\.com\//.test(r.media_link || "") ? h("a",{href:r.media_link,target:"_blank",rel:"noopener noreferrer",text:t}) : h("span",{text:t});
}
el("busca").addEventListener("input", function(){ if (E) desenharRegras(); });
function extras(r){ return Array.isArray(r.sequencia) ? r.sequencia : []; }
/* A regra inteira de volta. armada_em diz ao bot que esta tela ainda via a palavra esperando o post. */
function dados(r){
  var x = {ativa: !!r.ativa}; if (r.id) x.id = r.id;
  CAMPOS.forEach(function(c){ x[c] = r[c] || ""; });
  if (r.onde) Object.assign(x, {onde:r.onde, exata:!!r.exata, qualquer:!!r.qualquer, sequencia:extras(r), vincular:!!r.vincular}, r.vincular ? {armada_em:r.armada_em} : null);
  return x;
}
function alternar(b, r){
  if (!r.ativa && C.modo === "ligado" && !window.confirm("Ativar " + r.palavra + "? O bot começa a responder na hora. Confira se ela está desligada no ManyChat.")) return;
  diz("pal-msg", "");
  comBotao(b, function(){ return chamar("regras", Object.assign(dados(r), {ativa: !r.ativa})); })
    .then(function(){ diz("pal-msg", r.palavra + (r.ativa ? " desligada." : " ativada.")); return atualizar(); })
    .catch(function(e){ diz("pal-msg", e.message, true); });
}
function excluir(b, r){
  if (!window.confirm("Excluir a palavra " + r.palavra + "? Isso não tem volta. Quem estiver na fila por ela não recebe o direct.")) return;
  diz("pal-msg", "");
  comBotao(b, function(){ return chamar("regras/excluir", {id: r.id}); })
    .then(function(){ diz("pal-msg", r.palavra + " excluída."); if (editando === r.id) fecharForm(); return atualizar(); })
    .catch(function(e){ diz("pal-msg", e.message, true); });
}

/* ---------- formulário ---------- */
var original = "", armada = null;
function marcado(nome){ return F.querySelector('[name="' + nome + '"]:checked').value; }
function marca(nome, valor){ F.querySelector('[name="' + nome + '"][value="' + valor + '"]').checked = true; }
function noPost(){ return marcado("onde") !== "story"; }
function noStory(){ return marcado("onde") !== "comentario"; }
function aTudo(){ return marcado("onde") === "story" && marcado("alcance_story") === "um" && CAMPO.qualquer.checked; }
/* Só vai o que está valendo na tela: post de quem responde a comentário, story de quem responde a story. */
function lerForm(){
  var x = {ativa: CAMPO.ativa.checked, onde: marcado("onde"), qualquer: aTudo()};
  TEXTOS.forEach(function(c){ x[c] = CAMPO[c].value.trim(); });
  DO_POST.forEach(function(c){ x[c] = noPost() && marcado("alcance") === "um" ? CAMPO[c].value : ""; });
  DO_STORY.forEach(function(c){ x[c] = noStory() && marcado("alcance_story") === "um" ? CAMPO[c].value : ""; });
  x.exata = !x.qualquer && marcado("exata") === "1";
  x.vincular = noPost() && marcado("alcance") === "proximo";
  if (x.vincular && armada) x.armada_em = armada;
  if (!noPost()) x.respostas = "";
  if (x.qualquer) x.variacoes = "";
  x.sequencia = caixas().map(function(t){ return t.value.trim(); }).filter(Boolean);
  if (editando) x.id = editando;
  return x;
}
function abrirForm(r){
  if (!F.hidden && JSON.stringify(lerForm()) !== original && !window.confirm("Descartar o que você digitou nesta palavra?")) return;
  editando = r ? r.id : null; armada = r && r.vincular ? r.armada_em : null;
  el("f-tit").textContent = r ? "Editar " + r.palavra : "Nova palavra";
  CAMPOS.forEach(function(c){ CAMPO[c].value = r ? r[c] || "" : c === "respostas" ? RESPOSTAS_PADRAO : ""; });
  CAMPO.ativa.checked = r ? !!r.ativa : true;
  marca("onde", r && r.onde || "comentario");
  marca("alcance", !r || r.vincular ? "proximo" : r.media_id ? "um" : "todos");
  marca("alcance_story", r && r.story_id ? "um" : "todos");
  marca("exata", r && r.exata ? "1" : "0"); CAMPO.qualquer.checked = !!(r && r.qualquer);
  el("extras").textContent = ""; if (r) extras(r).forEach(function(t){ novaExtra(t); });
  numerar();
  gPosts.zerar(r); gStories.zerar(r);
  original = JSON.stringify(lerForm());
  diz("f-msg", ""); diz("pal-msg", ""); limparUso(); F.hidden = false; desenharResultados(); arrumar();
  F.scrollIntoView({block:"start"}); (r ? CAMPO.palavra : F.querySelector('[name="onde"]:checked')).focus({preventScroll:true});
}
function fecharForm(){ F.hidden = true; limparUso(); editando = armada = null; gPosts.zerar(null); gStories.zerar(null); }

/* ---- cada palavra é de um post só: avisa ao sair do campo se ela já foi usada ---- */
var usoPedido = {palavra:0, variacoes:0};
function limparUso(campo){ (campo ? [campo] : ["palavra","variacoes"]).forEach(function(c){ usoPedido[c]++; diz("uso-" + c, ""); }); }
function chavePalavra(s){ return semAcento(s).replace(/[^a-z0-9]+/g, " ").trim(); }
/* Botão que troca a palavra ocupada pela livre, no campo em que ela está. */
function botaoUsar(palavra, sugestao){
  return h("button",{type:"button",class:"db-btn",text:"Usar " + sugestao,onclick:function(){
    var ocupada = chavePalavra(palavra), campo = chavePalavra(CAMPO.palavra.value) === ocupada ? "palavra" : "variacoes";
    CAMPO[campo].value = campo === "palavra" ? sugestao : CAMPO.variacoes.value.split(",").map(function(v){ return chavePalavra(v) === ocupada ? sugestao : v.trim(); }).filter(Boolean).join(", ");
    diz("f-msg", ""); previa(); conferirUso(campo); CAMPO[campo].focus();
  }});
}
function conferirUso(campo){
  limparUso(campo);
  var n = usoPedido[campo], lista = aTudo() ? [] : (campo === "palavra" ? [CAMPO.palavra.value] : CAMPO.variacoes.value.split(",")).filter(chavePalavra).slice(0, 100);
  if (!lista.length) return;
  chamar("palavras/livre", Object.assign({palavras:lista}, editando ? {id:editando} : null)).then(function(j){
    var r = (j.resultado || []).filter(function(x){ return !x.livre; })[0];
    if (morta || n !== usoPedido[campo] || !r) return;
    diz("uso-" + campo, r.motivo, true); el("uso-" + campo).classList.add("db-uso");
    if (r.sugestao) el("uso-" + campo).append(botaoUsar(r.palavra, r.sugestao));
  }).catch(function(){}); /* sem resposta, quem decide é o Salvar */
}
["palavra","variacoes"].forEach(function(c){
  CAMPO[c].addEventListener("change", function(){ conferirUso(c); });
  CAMPO[c].addEventListener("input", function(){ limparUso(c); });
});

/* `E.pedido`: o bot decide pelo comentário, em qualquer post ou anúncio. Sem ele (versão anterior), valem os textos antigos. */
function AJUDA_POST(){ return E.pedido ? "No post dela, basta a palavra aparecer. Nos outros, só responde a quem pede." : "Vale até o post sair; depois, a palavra pode vir no meio da frase."; }
/* Mostra só os campos que valem para a escolha atual. */
function arrumar(){
  var onde = marcado("onde"), post = noPost(), story = noStory(), tudo = aTudo(), temExtras = caixas().length > 0;
  el("c-post").hidden = !post; el("c-story").hidden = !story; el("c-respostas").hidden = !post;
  el("c-qualquer").hidden = onde !== "story";
  el("c-variacoes").hidden = el("c-exata").hidden = tudo; if (tudo) limparUso();
  el("exata-post").hidden = !(post && marcado("alcance") === "proximo");
  el("r-palavra").textContent = tudo ? "Nome desta resposta (só para você)" : "Palavra que a pessoa " + ({comentario:"comenta", story:"manda no story", ambos:"escreve"})[onde];
  var novo = !!E.pedido;
  el("exata-post").textContent = " " + AJUDA_POST();
  el("r-proximo").textContent = novo ? "Em um post que ainda vai sair" : "Só no próximo post que pedir esta palavra";
  el("r-quando").textContent = novo ? "Quando responder" : "A palavra pode aparecer";
  el("r-frase").textContent = novo ? "Quando a palavra aparecer" : "No meio da frase";
  el("exata-ajuda").textContent = novo ? "Só a quem pede: “quero visto” recebe; “tirei meu visto” não." : "Só ela: evita responder quem só citou a palavra numa frase.";
  el("r-exata").textContent = novo ? "Só a quem pede a palavra" : "Só ela " + ({comentario:"no comentário", story:"na resposta", ambos:"no comentário ou na resposta"})[onde];
  el("nota-seq").hidden = !(post && temExtras);
  gPosts.mostrar(post && marcado("alcance") === "um"); gStories.mostrar(story && marcado("alcance_story") === "um");
  previa();
}

/* ---- mensagens depois da primeira ---- */
function caixas(){ return Array.from(el("extras").querySelectorAll("textarea")); }
function novaExtra(texto){
  function b(rot, fn){ return h("button",{type:"button",class:"db-btn",text:rot,onclick:fn}); }
  var div = h("div",{class:"db-extra"}, h("label",null, h("span"), h("textarea",{rows:"3",maxlength:"900"})),
    h("div",{class:"db-linha"}, b("Subir", function(){ mover(-1); }), b("Descer", function(){ mover(1); }), b("Remover", function(){ div.remove(); numerar(); arrumar(); el("mais-msg").focus(); })));
  function mover(d){
    var foco = document.activeElement, alvo = d < 0 ? div.previousElementSibling : div.nextElementSibling;
    if (d < 0) alvo.before(div); else alvo.after(div);
    numerar(); arrumar(); (foco.disabled ? div.querySelector("button:not(:disabled)") : foco).focus();
  }
  div.querySelector("textarea").value = texto || "";
  el("extras").append(div); numerar();
  return div;
}
function numerar(){
  var todas = Array.from(el("extras").children);
  todas.forEach(function(d, i){
    var n = "mensagem " + (i + 2), b = d.querySelectorAll("button");
    d.querySelector("span").textContent = "Mensagem " + (i + 2);
    ["Subir ", "Descer ", "Remover "].forEach(function(v, k){ b[k].setAttribute("aria-label", v + n); });
    b[0].disabled = i === 0; b[1].disabled = i === todas.length - 1;
  });
  el("r-mensagem").textContent = todas.length ? "Primeira mensagem (o link vai com ela)" : "Mensagem do direct";
  el("mais-msg").hidden = todas.length >= MAX_EXTRAS;
}
el("mais-msg").addEventListener("click", function(){ var d = novaExtra(""); arrumar(); d.querySelector("textarea").focus(); });

/* ---- grade para escolher um post publicado ou um story no ar ----
   o: id (dos elementos), radio, alcance (nome do rádio "um"), acao (no bot, e nome da lista na resposta), campos escondidos,
      valores(item) para eles, titulo(item), pe(item), salvo(regra) e textos */
function criarGrade(o){
  var P = null, g = el(o.id + "-grade"), msg = el(o.id + "-msg"), mais = el(o.id + "-mais");
  function dizer(texto, botao, erro){
    msg.hidden = !texto; msg.textContent = texto; msg.className = erro ? "db-erro" : "db-cinza";
    mais.hidden = !botao; mais.textContent = botao || "";
  }
  function preencher(v){ o.campos.forEach(function(c){ CAMPO[c].value = v[c] || ""; }); }
  function cartao(p, salvo){
    var tipo = TIPO[p.tipo] || o.nome, foto = h("span",{class:"db-foto",text:tipo}), v = salvo || o.valores(p);
    if (/^https:\/\//.test(p.imagem || "")){
      var img = h("img",{loading:"lazy",referrerpolicy:"no-referrer",alt:"",onerror:function(){ img.remove(); }});
      img.src = p.imagem; foto.append(img);
    }
    return h("label",{class:"db-post"},
      h("input",{type:"radio",name:o.radio,value:p.id,checked:CAMPO[o.campos[0]].value === p.id,onchange:function(){ preencher(v); diz("f-msg", ""); }}),
      h("span",null, foto, h("span",{class:"db-leg",text:o.titulo(p)}), h("span",{class:"db-dia",text:salvo ? o.atual(salvo) : o.pe(p, tipo)})));
  }
  function carregar(){
    var X = P, foco = document.activeElement === mais;
    if (X.carregando) return;
    X.carregando = X.comecou = true;
    dizer(X.after ? "Carregando mais " + o.varios + "…" : "Carregando os " + o.varios + "…");
    chamar(o.acao, undefined, X.after ? {after:X.after} : null).then(function(j){
      if (morta || X !== P) return;
      var limpo = JSON.stringify(lerForm()) === original, primeiro = null, achado = null;
      (Array.isArray(j[o.acao]) ? j[o.acao] : []).forEach(function(p){
        if (X.ids[p.id]) return;
        X.ids[p.id] = true;
        var k = cartao(p), i = k.firstChild;
        if (X.salvo && X.salvo[o.campos[0]] === p.id){ /* o que estava salvo apareceu na lista: sai o cartão "atual" */
          g.firstChild.remove(); X.salvo = null;
          if (i.checked){ preencher(o.valores(p)); achado = k; }
        }
        g.append(k); primeiro = primeiro || i;
      });
      if (limpo) original = JSON.stringify(lerForm()); /* completar o rótulo de uma regra antiga não é edição */
      if (achado) g.scrollTop = achado.offsetTop - 8;
      X.after = j.after || null; X.carregando = false;
      dizer(primeiro || X.after || g.firstChild && !X.salvo ? "" : o.vazio, X.after ? "Ver mais " + o.varios : !Object.keys(X.ids).length ? "Procurar de novo" : "");
      if (foco) (mais.hidden ? primeiro || F.querySelector('[name="' + o.alcance + '"][value="um"]') : mais).focus({preventScroll:true});
    }).catch(function(e){
      if (morta || X !== P) return;
      X.carregando = false;
      dizer(e.message, "Tentar de novo", true);
      if (foco) mais.focus({preventScroll:true});
    });
  }
  mais.addEventListener("click", carregar);
  return {
    zerar: function(r){
      P = {ids: {}, after: null, carregando: false, comecou: false, salvo: r && r[o.campos[0]] ? r : null};
      g.textContent = ""; dizer("");
      if (P.salvo) g.append(cartao(o.salvo(r), r));
    },
    mostrar: function(sim){ el(o.id).hidden = !sim; if (sim && !P.comecou) carregar(); }
  };
}
var gPosts = criarGrade({id:"posts", radio:"post", alcance:"alcance", acao:"midias", campos:DO_POST, nome:"Post", varios:"posts",
  vazio:"Nenhum post publicado nesta conta ainda.",
  valores: function(p){ return {media_id:p.id, media_rotulo:p.legenda || "Post sem legenda" + (p.em ? " de " + dia(p.em) : ""), media_link:p.link}; },
  titulo: function(p){ return p.legenda || "Sem legenda"; },
  pe: function(p, tipo){ return [dia(p.em), tipo].filter(Boolean).join(" · "); },
  salvo: function(r){ return {id:r.media_id, legenda:r.media_rotulo || "ID " + r.media_id}; },
  atual: function(){ return "Post atual"; }});
var gStories = criarGrade({id:"stories", radio:"story", alcance:"alcance_story", acao:"stories", campos:DO_STORY, nome:"Story", varios:"stories",
  vazio:"Nenhum story no ar agora. Publique o story e procure de novo, ou deixe em todos os stories.",
  valores: function(p){ return {story_id:p.id, story_rotulo:(TIPO[p.tipo] || "Story") + (p.em ? " de " + quando(p.em) : ""), story_em:p.em}; },
  titulo: function(p){ return p.em ? hora(p.em) : p.legenda || "Sem hora"; },
  pe: function(p, tipo){ return [dia(p.em), tipo].filter(Boolean).join(" · "); },
  salvo: function(r){ return {id:r.story_id, em:r.story_em, legenda:r.story_rotulo || "ID " + r.story_id}; },
  atual: function(r){ return (r.story_em ? dia(r.story_em) + " · " : "") + (expirado(r) ? "Expirado" : "Story atual"); }});
F.addEventListener("change", function(ev){ if (["onde","alcance","alcance_story","exata","qualquer"].indexOf(ev.target.name) >= 0){ diz("f-msg", ""); arrumar(); } });
/* Mesma regra do envio no bot: com link, botão e até 640 letras vai com botão; senão, o link vai no texto. */
function previa(){
  var x = lerForm(), comBotaoReal = x.url && x.botao && x.mensagem.length <= 640;
  el("pv-msg").textContent = (x.mensagem || "Escreva a mensagem do direct") + (x.url && !comBotaoReal ? "\n\n" + x.url : "");
  el("pv-botao").hidden = !comBotaoReal; el("pv-botao").textContent = x.botao;
  el("pv-link").textContent = comBotaoReal ? "O botão abre " + x.url : x.url ? "Sem texto de botão (ou com mensagem longa), o link vai no próprio texto." : "Sem link: vai só a mensagem.";
  el("pv-pub-t").hidden = el("pv-pub").hidden = !x.respostas; el("pv-pub").textContent = x.respostas.split("\n").map(function(s){ return s.trim(); }).filter(Boolean).join("\n");
  var resto = el("pv-resto"); resto.textContent = "";
  if (x.sequencia.length) resto.append(h("p",{class:"db-cinza",text:({comentario:"Quando a pessoa responder:", story:"Em seguida:", ambos:"Em seguida, no story. No comentário, quando a pessoa responder:"})[x.onde]}));
  x.sequencia.forEach(function(t){ resto.append(h("div",{class:"db-balao"}, h("p",{text:t}))); });
  el("prox").hidden = !x.vincular;
  var palavra = x.palavra || "PALAVRA", r = editando && E.regras.filter(function(k){ return k.id === editando; })[0];
  var ligada = !!(r && r.vinculada_em && x.media_id === r.media_id);
  el("prox").textContent = E.pedido ? "Responde a quem pedir a palavra, em qualquer post ou anúncio. Quando o post sair, ela fica ligada a ele para separar os resultados. Escreva " + palavra.toUpperCase() + " em maiúsculas na legenda." : "Fica ativa em todos os posts até o post sair. Quando ele for publicado com “comenta " + palavra + "” na legenda, os outros posts deixam de responder.";
  el("nota-anuncio").hidden = !(E.anuncios && noPost()) || !!(E.pedido && x.vincular);
  el("nota-anuncio").textContent = E.pedido && ligada ? "Já ligada ao post dela. Responde a quem pedir a palavra, em qualquer post ou anúncio."
    : E.pedido && marcado("alcance") === "todos" ? "Responde sempre que a palavra aparecer, em qualquer post ou anúncio, menos com “não” antes."
    : "Também responde nos anúncios que pedirem esta palavra, antes e depois do post. No texto do anúncio, escreva “comenta " + palavra + "”.";
}
F.addEventListener("input", previa);
el("nova").addEventListener("click", function(){ abrirForm(null); });
el("f-cancelar").addEventListener("click", function(){ fecharForm(); el("nova").focus(); });
F.addEventListener("submit", function(ev){
  ev.preventDefault();
  var x = lerForm(), falta = !x.palavra ? "palavra" : !x.mensagem ? "mensagem" : x.url && !/^https:\/\//.test(x.url) ? "url" : null;
  if (falta){ diz("f-msg", {palavra:x.qualquer ? "Dê um nome a esta resposta." : "Escreva a palavra.",mensagem:"Escreva a mensagem do direct.",url:"O link precisa começar com https://"}[falta], true); CAMPO[falta].focus(); return; }
  function falta1(nome, alcance, texto){ diz("f-msg", texto, true); (F.querySelector('[name="' + nome + '"]') || F.querySelector('[name="' + alcance + '"][value="um"]')).focus(); }
  if (noPost() && marcado("alcance") === "um" && !x.media_id) return falta1("post", "alcance", "Marque em qual post a palavra vale ou escolha outra opção.");
  if (noStory() && marcado("alcance_story") === "um" && !x.story_id) return falta1("story", "alcance_story", "Marque em qual story a palavra vale ou escolha Em todos os stories.");
  /* Bot na versão anterior ignoraria os campos novos e responderia onde não devia. */
  if (!E.stories && (x.onde !== "comentario" || x.vincular || x.exata || x.sequencia.length)){ diz("f-msg", "O Direct Bot ainda está sendo atualizado e não conhece estas opções. Tente de novo em alguns minutos.", true); return; }
  diz("f-msg", "");
  comBotao(F.querySelector('[type="submit"]'), function(){ return chamar("regras", x); })
    .then(function(){ fecharForm(); diz("pal-msg", x.palavra + " salva."); return atualizar(); })
    .catch(function(e){
      diz("f-msg", e.message, true);
      if (e.sugestao){ limparUso(); el("f-msg").classList.add("db-uso"); el("f-msg").append(botaoUsar(e.palavra, e.sugestao)); }
    });
});

/* ---------- simular ---------- */
var SIM_POR = {pedido:"é um pedido", contexto:"a legenda do post traz a palavra", digitacao:"é um pedido, com erro de digitação", geral:"a palavra aparece"};
var SIM_NAO = {citou:"só citou a palavra", negou:"a pessoa disse que não quer", "sem-palavra":"nenhuma palavra reconhecida"};
el("sim").addEventListener("submit", function(ev){
  ev.preventDefault();
  var texto = el("sim-txt").value.trim(), box = el("sim-res"), canal = ev.target.elements.canal.value;
  if (!texto){ el("sim-txt").focus(); return; }
  comBotao(ev.target.querySelector("button"), function(){ return chamar("simular", {texto:texto, canal:canal}); }).then(function(j){
    var r = j.regra; box.hidden = false; box.textContent = "";
    if (!r && j.motivo){
      box.append(h("p",{text:"Não responde: " + (SIM_NAO[j.motivo] || "a palavra vale só em um " + (canal === "story" ? "story" : "post")) + "."}));
      if (j.motivo === "citou" && canal === "comentario") box.append(h("p",{class:"db-cinza",text:"No post da palavra, só citar já pode bastar."}));
      return; }
    if (!r){ box.append(h("p",{text:"Nenhuma palavra reconhecida. O bot não responde."}));
      if (E.regras.some(function(x){ return canal === "story" ? x.story_id : x.media_id && x.onde !== "story"; })) box.append(h("p",{class:"db-cinza",text:"Aqui não entram as palavras presas a um " + (canal === "story" ? "story" : "post") + " só: elas respondem apenas nele."}));
      return; }
    var efeito = !r.ativa ? "Ela está desligada, então o bot não responde." : C.modo === "ligado" ? "O bot envia este direct:" : C.modo === "ensaio" ? "Em ensaio, o bot só registra. Ligado, enviaria:" : "A resposta automática está desligada. Ligada, enviaria:";
    box.append(SIM_POR[j.motivo] ? h("p",null, (r.ativa ? "Responderia: " : "Reconheceu: ") + SIM_POR[j.motivo] + ". Palavra ", h("b",{text:r.palavra}), ". " + efeito)
      : h("p",null, "Reconheceu a palavra ", h("b",{text:r.palavra}), ". " + efeito));
    if (r.ativa) box.append(h("p",{class:"db-cinza db-pub",text:r.mensagem}), h("p",{class:"db-cinza"}, linkSeguro(r.url)));
    if (r.ativa && extras(r).length) box.append(h("p",{text:canal === "story" ? "Em seguida:" : "Quando a pessoa responder:"}), h("p",{class:"db-cinza db-pub",text:extras(r).join("\n\n")}));
  }).catch(function(e){ box.hidden = false; box.textContent = ""; box.append(h("p",{class:"db-erro",text:e.message})); });
});

/* ---------- últimas respostas ---------- */
function andamento(e){
  return ({aguardando:"Esperando a pessoa responder", andando:(e.passo + 1) + " de " + (e.seq_total + 1) + " enviadas", completa:"Todas as mensagens enviadas",
    falhou:"Parou na mensagem " + (e.passo + 1), cancelada:"Restante cancelado", expirada:"O prazo do restante acabou"})[e.seq] || "";
}
function desenharEnvios(){
  var ul = el("envios"); ul.textContent = "";
  if (!E.envios.length) ul.append(h("li",{class:"db-cinza",text:"Nada ainda. Aparece aqui quem comentar ou responder um story com uma palavra ativa, com o bot em Ensaio ou Ligada."}));
  E.envios.forEach(function(e){
    var s = SITUACAO[e.situacao] || [e.situacao, ""];
    ul.append(h("li",null, h("div",{class:"db-info"},
      h("div",{class:"db-linha"}, h("b",{text:e.palavra}), h("span",{class:"db-selo " + s[1],text:s[0]}), e.canal ? h("span",{class:"db-selo",text:e.canal === "story" ? "Story" : e.anuncio ? "Anúncio" : "Comentário"}) : null, h("span",{class:"db-cinza",text:quando(e.criado_em)})),
      h("span",{text:(e.usuario ? "@" + e.usuario : "Pessoa não identificada") + (e.texto ? ": " + e.texto : "")}),
      andamento(e) ? h("span",{class:e.seq === "falhou" ? "db-erro" : "db-cinza",text:andamento(e)}) : null,
      e.erro ? h("span",{class:e.situacao === "falhou" || e.seq === "falhou" ? "db-erro" : "db-cinza",text:"Motivo: " + e.erro}) : null,
      e.publica && e.publica !== "ok" ? h("span",{class:"db-erro",text:"Resposta pública " + e.publica}) : null)));
  });
}

/* ---------- conexão ---------- */
function desenharConexao(){
  seMudou("conexao", [C.conectada, C.token_expira, C.ultima_leitura, C.ultimo_webhook, C.erro, E.segredo], function(){
    var box = el("con-estado"); box.textContent = "";
    [h("p",null, h("b",{text:C.conectada ? "@" + C.username + " conectada" : "@" + C.username + " ainda não conectada"})),
      C.conectada ? h("p",{class:"db-cinza",text:C.token_expira ? "O acesso vale até " + new Date(C.token_expira).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"}) + "." : "Acesso sem data de validade informada."}) : null,
      h("p",{class:"db-cinza",text:"Última leitura dos comentários: " + quando(C.ultima_leitura)}),
      h("p",{class:"db-cinza",text:"Último aviso da Meta: " + quando(C.ultimo_webhook)}),
      C.erro ? h("p",{class:"db-erro",text:C.erro}) : null,
      E.segredo ? null : h("p",{class:"db-cinza",text:"Falta a chave secreta do app. Sem ela, os avisos da Meta são recusados."})].forEach(function(p){ if (p) box.append(p); });
  });
  seMudou("copias", E.verificacao, function(){
    var box = el("copias"); box.textContent = "";
    [["Endereço do webhook", BOT + "/webhook"], ["Código de verificação", E.verificacao || ""], ["Política de privacidade", BOT + "/privacidade"]].forEach(function(x){
      box.append(h("div",{class:"db-copia"}, h("div",null, h("span",{class:"db-cinza",text:x[0]}), h("code",{text:x[1]})),
        h("button",{type:"button",class:"db-btn",text:"Copiar","aria-label":"Copiar " + x[0].toLowerCase(),onclick:function(ev){ copiar(ev.currentTarget, x[1]); }})));
    });
  });
  el("seg-rot").textContent = "Chave secreta do app" + (E.segredo ? " (já salva; preencha só para trocar)" : "");
  if (!C.conectada){ el("trocar").hidden = true; el("tok-form").hidden = false; }
  else if (el("tok-form").getAttribute("data-trocando") == null){ el("trocar").hidden = false; el("tok-form").hidden = true; }
}
function copiar(b, texto){
  function volta(t){ b.textContent = t; setTimeout(function(){ b.textContent = "Copiar"; }, 1800); }
  (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject()).catch(function(){
    var t = h("textarea",{style:"position:fixed;opacity:0"}); t.value = texto; raiz.append(t); t.select();
    var ok = document.execCommand("copy"); t.remove(); if (!ok) throw new Error();
  }).then(function(){ volta("Copiado"); }, function(){ volta("Não copiou"); });
}
el("trocar").addEventListener("click", function(){ el("tok-form").setAttribute("data-trocando", ""); el("trocar").hidden = true; el("tok-form").hidden = false; el("token").focus(); });
el("seg-form").addEventListener("submit", function(ev){
  ev.preventDefault();
  var v = el("segredo").value.trim(); if (!v){ el("segredo").focus(); return; }
  diz("seg-msg", "");
  comBotao(ev.target.querySelector("button"), function(){ return chamar("segredo", {valor:v}); })
    .then(function(){ el("segredo").value = ""; diz("seg-msg", "Chave salva."); return atualizar(); })
    .catch(function(e){ diz("seg-msg", e.message, true); });
});
el("tok-form").addEventListener("submit", function(ev){
  ev.preventDefault();
  var v = el("token").value.trim(); if (!v){ el("token").focus(); return; }
  diz("tok-msg", "");
  comBotao(ev.target.querySelector("button"), function(){ return chamar("conectar", {token:v}); })
    .then(function(j){
      var certo = j.webhook === "assinado";
      el("token").value = ""; el("tok-form").removeAttribute("data-trocando");
      diz("tok-msg", "@" + j.username + " conectada." + (certo ? " Avisos da Meta ativados." : " Os avisos da Meta não foram ativados: " + j.webhook), !certo);
      return atualizar();
    }).catch(function(e){ diz("tok-msg", e.message, true); });
});

function visivel(){ return raiz.isConnected && raiz.getClientRects().length > 0 && !document.hidden; }
var relogio = setInterval(function(){ if (!semSessao && !ocupadoModo && visivel()) atualizar(); }, 30000);
return {atualizar: atualizar, destruir: function(){ morta = true; clearInterval(relogio); }};
}
})();
