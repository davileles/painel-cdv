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
#db-raiz input:not([type="checkbox"]),#db-raiz textarea{display:block;width:100%;min-height:42px;margin:0;padding:9px 11px;border:1px solid var(--cinza);border-radius:8px;background:var(--fundo);color:var(--ink);font-size:16px;font-weight:500;line-height:1.4}
#db-raiz textarea{min-height:84px;resize:vertical}
#db-raiz ::placeholder{color:var(--cinza);opacity:.85}
#db-raiz label.db-chk{flex-direction:row;align-items:center;gap:10px;min-height:40px;font-size:14px;color:var(--ink);cursor:pointer}
#db-raiz label.db-chk input{width:20px;height:20px;margin:0;accent-color:var(--cheio);flex:none}
#db-form{border:1px solid var(--line);border-top:3px solid var(--coral);border-radius:10px;padding:14px;background:color-mix(in srgb,var(--coral) 4%,var(--fundo));display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:18px;scroll-margin-top:calc(var(--topo-h,64px) + 12px)}
#db-form .db-campos{display:flex;flex-direction:column;gap:12px;min-width:0}
#db-form h3{font:800 16px/1.2 var(--font,'Montserrat',sans-serif);margin:0;color:var(--ink);text-transform:none;letter-spacing:0}
#db-form .db-previa{min-width:0;display:flex;flex-direction:column;gap:8px}
#db-form .db-balao{align-self:flex-start;max-width:290px;border:1px solid var(--line);border-radius:18px 18px 18px 5px;background:var(--papel);overflow:hidden;font-size:14.5px;line-height:1.45}
#db-form .db-balao p{padding:11px 14px;white-space:pre-wrap}
#db-form .db-balao b{display:block;border-top:1px solid var(--line);padding:11px 14px;text-align:center;font-weight:700}
#db-raiz .db-pub{white-space:pre-wrap}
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
@media (max-width:760px){#db-form{grid-template-columns:minmax(0,1fr)}#db-raiz .db-bloco{padding:14px}}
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
  <p id="db-pal-msg" role="status" hidden></p>
  <form id="db-form" hidden novalidate>
    <div class="db-campos"><h3 id="db-f-tit"></h3>
      <label>Palavra<input name="palavra" maxlength="40" autocomplete="off"></label>
      <label>Variações aceitas, separadas por vírgula<input name="variacoes" maxlength="200" autocomplete="off"></label>
      <label>Mensagem do direct<textarea name="mensagem" rows="3" maxlength="900"></textarea></label>
      <label>Texto do botão (até 20 letras)<input name="botao" maxlength="20" autocomplete="off"></label>
      <label>Link<input name="url" type="url" inputmode="url" maxlength="500" placeholder="https://" autocomplete="off"></label>
      <label>Respostas públicas, uma por linha (o bot alterna entre elas)<textarea name="respostas" rows="3" maxlength="900"></textarea></label>
      <label>Só em um post (ID da publicação; vazio vale para todos)<input name="media_id" maxlength="40" inputmode="numeric" autocomplete="off"></label>
      <label class="db-chk"><input type="checkbox" name="ativa"> Palavra ativa</label>
      <p id="db-f-msg" class="db-erro" role="alert" hidden></p>
      <div class="db-linha"><button type="submit" class="db-btn cheio">Salvar</button><button type="button" class="db-btn" id="db-f-cancelar">Cancelar</button></div>
    </div>
    <div class="db-previa"><p class="db-cinza">Prévia do direct</p><div class="db-balao"><p id="db-pv-msg"></p><b id="db-pv-botao" hidden></b></div>
      <p class="db-cinza" id="db-pv-link"></p><p class="db-cinza" id="db-pv-pub-t" hidden>Depois, no comentário:</p><p id="db-pv-pub" class="db-pub" hidden></p></div>
  </form>
  <label id="db-busca-l" hidden>Buscar palavra<input type="search" id="db-busca" autocomplete="off"></label>
  <ul id="db-regras"></ul></section>
<section class="db-bloco" aria-labelledby="db-t-sim"><h2 id="db-t-sim">Simular um comentário</h2>
  <form id="db-sim" class="db-simples"><label>O que a pessoa comentaria<input id="db-sim-txt" maxlength="500" placeholder="Eu quero!" autocomplete="off"></label><button type="submit" class="db-btn">Ver o que acontece</button></form>
  <div id="db-sim-res" role="status" hidden></div></section>
<section class="db-bloco" aria-labelledby="db-t-env"><h2 id="db-t-env">Últimos comentários com palavra</h2><ul id="db-envios"></ul></section>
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
  desligado: "O bot não responde a ninguém nem registra comentários.",
  ensaio: "O bot registra quem comentou uma palavra ativa, mas não envia nada. Serve para conferir antes de ligar.",
  ligado: "Quem comenta uma palavra ativa recebe o direct e, depois dele, a resposta pública no comentário."
};
/* situação do envio: [texto, cor do selo] */
var SITUACAO = {pendente:["Na fila","warn"],enviando:["Enviando","warn"],enviado:["Enviado","ok"],ensaio:["Ensaio, não enviado",""],
  ignorado:["Repetido, ignorado",""],cancelado:["Cancelado",""],falhou:["Falhou","ruim"]};
var CAMPOS = ["palavra","variacoes","mensagem","botao","url","respostas","media_id"];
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
function conta1(n, um, varios){ return n + " " + (n === 1 ? um : varios); }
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
var E = null, C = null, morta = false, semSessao = false, pedido = 0, editando = null, ocupadoModo = false, assin = {};
function el(id){ return raiz.querySelector("#db-" + id); }
var F = el("form"), CAMPO = F.elements;

/* Cabeçalhos extras do painel, como no conteudo-ui.js. */
function cabecalhos(){ var x = {}; try { x = Object.assign({}, typeof cfg.cabecalhos === "function" ? cfg.cabecalhos() : (cfg.cabecalhos || {})); } catch(e){} return x; }
function chamar(acao, corpo){
  var op = {method: corpo === undefined ? "GET" : "POST", headers: cabecalhos()};
  if (corpo !== undefined){ op.headers["Content-Type"] = "application/json"; op.body = JSON.stringify(corpo); }
  return fetch(BASE + "/redes/direct/" + acao + "?painel=" + cfg.painel, op).catch(function(){ throw new Error("Sem conexão. Confira a internet e tente de novo."); }).then(function(r){
    return r.json().catch(function(){ return null; }).then(function(j){
      if (r.status === 401){ perdeuSessao(); throw new Error(typeof cfg.pedirChave === "function" ? "Informe a chave de operador para continuar." : "Sua sessão venceu. Entre de novo no painel."); }
      if (!r.ok || !j || j.ok === false) throw new Error(j && j.erro || "Não deu certo (HTTP " + r.status + ").");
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
  var n = ++pedido; semSessao = false;
  if (!E) el("situacao").textContent = "Carregando…";
  return chamar("estado").then(function(j){
    if (morta || n !== pedido) return;
    if (!Array.isArray(j.contas) || !j.contas.length) throw new Error("O Direct Bot não devolveu a conta deste painel.");
    var primeira = !E;
    E = j; C = j.contas[0];
    aviso(""); el("tudo").hidden = false;
    if (primeira) el("con").open = !C.conectada;
    desenhar();
  }).catch(function(e){
    if (morta || n !== pedido || semSessao) return;
    if (!E) el("situacao").textContent = "Não consegui carregar.";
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
  seMudou("regras", E.regras, desenharRegras);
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

/* ---------- palavras ---------- */
function desenharRegras(){
  var lista = E.regras, ul = el("regras"), q = semAcento(el("busca").value).trim();
  el("busca-l").hidden = lista.length <= 8;
  if (lista.length <= 8) q = "";
  var ver = lista.filter(function(r){ return !q || semAcento([r.palavra, r.variacoes, r.url].join(" ")).indexOf(q) >= 0; });
  ul.textContent = "";
  if (!ver.length) ul.append(h("li",{class:"db-cinza",text:lista.length ? "Nenhuma palavra com essa busca." : "Nenhuma palavra ainda. Toque em Nova palavra para criar a primeira."}));
  ver.forEach(function(r){
    var t = r.totais || {}, info = h("div",{class:"db-info"},
      h("div",{class:"db-linha"}, h("b",{text:r.palavra}), h("span",{class:"db-selo" + (r.ativa ? " ok" : ""),text:r.ativa ? "Ativa" : "Desligada"})),
      r.variacoes ? h("span",{class:"db-cinza",text:"Também aceita: " + r.variacoes}) : null,
      h("span",{class:"db-cinza"}, linkSeguro(r.url)),
      r.media_id ? h("span",{class:"db-cinza",text:"Só no post " + r.media_id}) : null,
      h("span",{class:"db-cinza",text:conta1(t.enviado || 0, "enviado", "enviados") + ", " + conta1(t.falhou || 0, "falha", "falhas")}));
    ul.append(h("li",{"data-id":r.id}, info, h("div",{class:"db-linha"},
      h("button",{type:"button",class:"db-btn",text:r.ativa ? "Desligar" : "Ativar","aria-label":(r.ativa ? "Desligar " : "Ativar ") + r.palavra,onclick:function(ev){ alternar(ev.currentTarget, r); }}),
      h("button",{type:"button",class:"db-btn",text:"Editar","aria-label":"Editar " + r.palavra,onclick:function(){ abrirForm(r); }}),
      h("button",{type:"button",class:"db-btn",text:"Excluir","aria-label":"Excluir " + r.palavra,onclick:function(ev){ excluir(ev.currentTarget, r); }}))));
  });
}
el("busca").addEventListener("input", function(){ if (E) desenharRegras(); });
function dados(r){ var x = {ativa: !!r.ativa}; if (r.id) x.id = r.id; CAMPOS.forEach(function(c){ x[c] = r[c] || ""; }); return x; }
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
var original = "";
function lerForm(){ var x = {ativa: CAMPO.ativa.checked}; CAMPOS.forEach(function(c){ x[c] = CAMPO[c].value.trim(); }); if (editando) x.id = editando; return x; }
function abrirForm(r){
  if (!F.hidden && JSON.stringify(lerForm()) !== original && !window.confirm("Descartar o que você digitou nesta palavra?")) return;
  editando = r ? r.id : null;
  el("f-tit").textContent = r ? "Editar " + r.palavra : "Nova palavra";
  CAMPOS.forEach(function(c){ CAMPO[c].value = r ? r[c] || "" : c === "respostas" ? RESPOSTAS_PADRAO : ""; });
  CAMPO.ativa.checked = !!(r && r.ativa);
  original = JSON.stringify(lerForm());
  diz("f-msg", ""); diz("pal-msg", ""); F.hidden = false; previa();
  F.scrollIntoView({block:"start"}); CAMPO.palavra.focus({preventScroll:true});
}
function fecharForm(){ F.hidden = true; editando = null; }
/* Mesma regra do envio no bot: com link, botão e até 640 letras vai com botão; senão, o link vai no texto. */
function previa(){
  var x = lerForm(), comBotaoReal = x.url && x.botao && x.mensagem.length <= 640;
  el("pv-msg").textContent = (x.mensagem || "Escreva a mensagem do direct") + (x.url && !comBotaoReal ? "\n\n" + x.url : "");
  el("pv-botao").hidden = !comBotaoReal; el("pv-botao").textContent = x.botao;
  el("pv-link").textContent = comBotaoReal ? "O botão abre " + x.url : x.url ? "Sem texto de botão (ou com mensagem longa), o link vai no próprio texto." : "Sem link: vai só a mensagem.";
  el("pv-pub-t").hidden = el("pv-pub").hidden = !x.respostas; el("pv-pub").textContent = x.respostas.split("\n").map(function(s){ return s.trim(); }).filter(Boolean).join("\n");
}
F.addEventListener("input", previa);
el("nova").addEventListener("click", function(){ abrirForm(null); });
el("f-cancelar").addEventListener("click", function(){ fecharForm(); el("nova").focus(); });
F.addEventListener("submit", function(ev){
  ev.preventDefault();
  var x = lerForm(), falta = !x.palavra ? "palavra" : !x.mensagem ? "mensagem" : x.url && !/^https:\/\//.test(x.url) ? "url" : null;
  if (falta){ diz("f-msg", {palavra:"Escreva a palavra.",mensagem:"Escreva a mensagem do direct.",url:"O link precisa começar com https://"}[falta], true); CAMPO[falta].focus(); return; }
  diz("f-msg", "");
  comBotao(F.querySelector('[type="submit"]'), function(){ return chamar("regras", x); })
    .then(function(){ fecharForm(); diz("pal-msg", x.palavra + " salva."); return atualizar(); })
    .catch(function(e){ diz("f-msg", e.message, true); });
});

/* ---------- simular ---------- */
el("sim").addEventListener("submit", function(ev){
  ev.preventDefault();
  var texto = el("sim-txt").value.trim(), box = el("sim-res");
  if (!texto){ el("sim-txt").focus(); return; }
  comBotao(ev.target.querySelector("button"), function(){ return chamar("simular", {texto:texto}); }).then(function(j){
    var r = j.regra; box.hidden = false; box.textContent = "";
    if (!r){ box.append(h("p",{text:"Nenhuma palavra reconhecida. O bot não responde."})); return; }
    var efeito = !r.ativa ? "Ela está desligada, então o bot não responde." : C.modo === "ligado" ? "O bot envia este direct:" : C.modo === "ensaio" ? "Em ensaio, o bot só registra. Ligado, enviaria:" : "A resposta automática está desligada. Ligada, enviaria:";
    box.append(h("p",null, "Reconheceu a palavra ", h("b",{text:r.palavra}), ". " + efeito));
    if (r.ativa) box.append(h("p",{class:"db-cinza db-pub",text:r.mensagem}), h("p",{class:"db-cinza"}, linkSeguro(r.url)));
  }).catch(function(e){ box.hidden = false; box.textContent = ""; box.append(h("p",{class:"db-erro",text:e.message})); });
});

/* ---------- últimos comentários ---------- */
function desenharEnvios(){
  var ul = el("envios"); ul.textContent = "";
  if (!E.envios.length) ul.append(h("li",{class:"db-cinza",text:"Nada ainda. Aparece aqui quem comentar uma palavra ativa com o bot em Ensaio ou Ligada."}));
  E.envios.forEach(function(e){
    var s = SITUACAO[e.situacao] || [e.situacao, ""];
    ul.append(h("li",null, h("div",{class:"db-info"},
      h("div",{class:"db-linha"}, h("b",{text:e.palavra}), h("span",{class:"db-selo " + s[1],text:s[0]}), h("span",{class:"db-cinza",text:quando(e.criado_em)})),
      h("span",{text:(e.usuario ? "@" + e.usuario : "Pessoa não identificada") + (e.texto ? ": " + e.texto : "")}),
      e.erro ? h("span",{class:e.situacao === "falhou" ? "db-erro" : "db-cinza",text:"Motivo: " + e.erro}) : null,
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
