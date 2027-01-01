/* ══ CONTEÚDO 10x · tela compartilhada (painel-cdv/conteudo-ui.js) ══════════════════════════════
   Servida pelo proxy em GET /redes/ui.js (pública, só código, sem dados). É a mesma tela nos dois
   painéis — mudou aqui, muda nos dois:
   - Gestor CDV (aba Redes sociais › Conteúdo 10x), perfil cdv: stories e feed do @davileles;
   - Tica Promos (Publicar › Conteúdo 10x), perfil tica: feed do @ticapromos.
   Diferença entre os dois só pela configuração passada em Conteudo10x.abrir(container, opcoes):
     proxy       URL base do proxy
     perfil      "cdv" (pasta conteudo/) ou "tica" (pasta conteudo-tica/); vai em toda chamada /redes/*
     cabecalhos  objeto ou função com cabeçalhos extras (os dois painéis já autenticam pelo próprio
                 fetch: X-CDV-Op no gestor, X-TSP-Token no Tica)
     titulo      título da tela ("10x" vira destaque)
     frentes     lista das frentes (ordem alfabética); cores {frente: cor}; frentePadrao
     diasFeed    dias da semana do feed (0 = domingo)
     modos       visões do calendário (stories | feed | ambos); modoPadrao
     vistas      seções da tela (calendario | quadro | producao | anuncios | ideias | direct |
                 dispositivos); anuncios = peças só para anúncio, que não entram no feed
     direct      a aba Direct (respostas automáticas, direct-ui.js) aparece sempre, mesmo fora de
                 `vistas`; false esconde
     palavrasLivres  palavras do direct que podem se repetir em vários posts sem aviso (padrão ["CONCIERGE","PARIS"])
     importar    mostra o cartão "Importar da página antiga do Claude"
     pedirChave  função que pede a chave de operador quando o proxy responde 401 (só no gestor)
     libImagem   endereço da biblioteca modern-screenshot do editor de artes (cada painel hospeda
                 a sua em vendor/modern-screenshot.js)
   Os ids internos (c10-*) são únicos no documento: uma tela montada por vez. Chamar abrir de novo
   com o mesmo container e perfil só atualiza os dados; com outro, desmonta e monta de novo.
   Origem: port da página do Claude "Stories 10x / Conteúdo 10x" (15/12/2026), extraído do Gestor CDV
   em 19/12/2026. */
(function(){
"use strict";
if (window.Conteudo10x) return;
var PROXY_PADRAO = "https://cdv-proxy-production.up.railway.app";

/* Dispositivos de stories (antes no <script id="c10-disp-data"> do gestor): [nome, descrição, exemplo]. */
var DISP_DADOS = [["7 erros", "Pedir para encontrar um erro.\n\nTodo mundo quer mostrar que tem valor para o líder. Esse dispositivo incentiva isso te mandando mensagens com os erros.", "Mostrar print: qual o melhor cartão que tem no mercado hoje?\n\nPessoal, vamos brincar de jogo dos 7 erros. Me falem quais erros vocês encontram nessa frase."], ["Abertura de carrinho", "Gerar antecipação pela abertura de carrinho. Assim você aumenta a consciência do público sobre a data e horário e aumenta o interesse por ver a página de vendas.", "Amanhã às 20hs eu vou fazer uma abertura relâmpago do curso de emissões."], ["Alerta para voltar", "Fazer um convite para voltar os stories.\n\nEssa ação faz o algoritimo do Instagram entender que seu conteúdo é importante e entrega para mais pessoas.", "Volte 3 stories para descobrir de qual cia aérea é o amenity da enquete de hoje. A resposta está lá. Assim que descobrir me mande a resposta lá."], ["Ansiedade pela abertura", "Incentivar a audiência a mandar um comprovante que fez determinada ação.\n\nAssim, quem ainda não realizou a ação que você quer, percebe que está ficando de fora e tende a fazer também.", "Você que comprou o curso, me manda uma mensagem aqui."], ["Ative a notificação", "Gerar a expectativa por determinado conteúdo que você vai realizar.", "Amanhã eu vou falar sobre como eu consegui o upgrade para executiva do companion pass. Ative as notificações para não perder essa informação."], ["BI apurado", "Realizar uma pesquisa com a audiência.\n\nEssa é uma maneira de realizar uma pesquisa com sua audiência e obter dados valiosos que você pode utilizar para vender um produto ou melhorá-lo.", "Me conta se você tem filhos e quais as dificuldades você tem ou imagina ter em uma viagem em família."], ["Combustível extra", "A ideia desse dispositivo é trazer audiência de outro lugar para o stories: Evento, live, e-mail, Telegram, WhatsApp.", "Eu acabei de falar sobre uma emissão MUITO barata em executiva nos meus stories."], ["Conversa sem privacidade", "Responder uma conversa de inbox nos stories.\n\nMostrar um trecho de uma conversa é umas das melhores maneiras de incentivar alguém a conversar com você.", "Print de alguém perguntando qual o melhor cartão para acumular milhas."], ["Crítica", "Deixar uma deixa para uma crítica.\n\nAs pessoas adoram falar sua opinião. Geralmente a interação aumenta quando você pede para sua audiência fazer uma crítica.", "O que você diria para esse sujeito que acredita que aprender sobre como viajar barato, cartões e milhas é conto da carochinha."], ["Cultura de resultado", "Incentivar que a audiência mande os seus resultados.\n\nCriando essa cultura, as pessoas vão associar que seu produto é eficiente. além de conseguir novas provas para vender.", "Print de viagem, de executiva, de sala vip, de cartão novo."], ["Demonstração curta", "", ""], ["Desabafo", "Estimular seu público a desabafar.\n\nToda comunidade tem algo entalado na garganta. Ajude essas pessoas a desabafarem e se comunicarem.", "Hoje começam a valer as novas regras da Azul e o AA está fora da BG.\n\nPara você qual é a pior notícia e por que?"], ["Desafio curto com promessa de análise", "Propor um desafio para audiência prometendo uma promessa de análise.\n\nAssim você incentiva a interação por inbox, e cria uma necessidade das pessoas ficarem atentas ao seu perfil ao longo do dia.", "Me manda aqui todas as cias que tem voo com até 1 conexão para Orlando saindo do Brasil que você vai ganhar 7 dias de acesso ao meu grupo de emissões baratas."], ["Dia do hotseat", "Pedir para a audiência contribuir com o conteúdo.\n\nFazendo isso você terceira a geração de conteúdo para a audiência e ainda incentiva a interação e contribuição.", "Print de alguém falando que teve uma compra bonificada que não pontuou. Quais dicas vocês dariam para essa pessoa?"], ["Diário", "Fazer um diário de algum momento.\n\nExplicar seus sentimentos, observações e experiências de um dia te ajuda a criar conexão com sua audiência.", "Fazer um diário de um dia como natal, aniversário, uma conquista."], ["Elemento escondido", "Falar que tem uma resposta escondida na sua sequência.\n\nQuando você fala para alguém que acompanhou sua sequência que a resposta para determinada está em algum storie anterior, isso aumenta o engajamento percebido pelo Instagram.", "Sabe a enquete que eu abri lá trás sobre qual o programa de fidelidade?\n\nSe você voltar 3 stories, você vai achar a resposta escondida sobre qual é o programa fidelidade. Ache lá para mim e me responda qual é."], ["Enquete com curiosidade real", "Pense em perguntas que o público tem curiosidade em saber e que você possa atrelar com o que você deseja vender ou demosntrar.", "Qual você acha que é o meu kit de cartões do momento?\n\nQuer saber por qual razão tenho usado eles?"], ["Espetacularização", "Exaltar algum acontecimento do seu dia aumenta o interesse e retenção do público para algo que você está fazendo", "Vocês não acreditam onde eu fui hoje!"], ["História com gancho", "Contar uma história que gere contexto para uma ação que você quer que seru público realize.\n\nAssim o seu público fica mais interessado em consumir seu conteúdo e realizar a tarefa final.", "Hoje eu vou contar o maior perrengue que eu já tive em uma viagem..."], ["Identidade do comunicador", "Exagerar suas características naturais é uma das melhores maneiras de manter suas personalidade na mente das pessoas.", "Toda vez que vejo uma escada eu preciso contar os degraus. Sou doido ou normal?"], ["Identidade do consumidor", "Dar voz ao seu consumidor ideal.\n\nAssim você cria a percepção na sua audiência de cliente ideal e incentiva o comportamento nos seus seguidores.", "Print de ajuda entre os membros da comunidade."], ["Identidade do produto", "Demonstrar a identidade do seu produto. \n\nEssa é uma maneira de deixar a identidade do seu produto na mente das pessoas e assim aumentando as chances de conseguir vendas.", "Mostrar prints de colaborações da comunidade ou informações valiosas que existem lá."], ["Indicação pretensiosa", "Pedir para os seguidores enviarem indicações.\n\nAs pessoas amam dar indicações. Isso aumenta muito sua interação com a comunidade.", "Queria assistir um filme bom hoje. O que você me indica?"], ["Levante a mão", "", ""], ["Link oculto", "Colocar o link do produto ou serviço que deseja vender com um nome chamativo.", "Deixa de ser curioso: clique aqui"], ["Meta coletiva", "Estipular meta para entregar determinado conteúdo.\n\nEssa é uma maneira de estimular muito as interações e engajamento.", "Ao atingir 100 reações eu vou compartilhar com vocês uma ferramenta que eu uso para monitorar os meus voos."], ["Micro influência", "Recomendar algo para a audiência.\n\nRecomendar algo como livros, filmes, restaurantes e até hobbies é uma ótima maneira de gerar conexão com sua audiência e eles se lembrarem de você.\n\nNão dê indicações óbvias.", "Olha esse prato desse restaurante"], ["Nomes esquisitos", "Utilizar nomes próprios na sua comunicação.\n\nAjuda seu conteúdo a sair do mais do mesmo e cria uma identificação maior com você.", "Smiles = sorrisos\nCompra bonificada = Mc Fritas Grande\nExecutiva = voar de caminha"], ["Opinião de quem comprou", "Pedir a opinião de quem comprou é uma ótima oportunidade de conseguir depoimentos sobre seu produto.", "Se você faz parte da Comunidade, qual a sua impressão a respeito?"], ["Pânico pelo conteúdo", "Gerar uma forte antecipação pelo conteúdo através da curiosidade.\n\nFazendo isso você ganha o interesse da sua audiência que vai consumir seu material com muito mais interesse.", "Hoje eu vou revelar os 3 programas que você NÃO pode deixar de conhecer a fundo."], ["Peça compartilhamento", "Incentivar seu público a compartilhar um conteúdo aumenta o engajamento e a entrega e é uma ótima oportunidade de angariar novos seguidores.", "Criar storie após uma sequencia pedindo para compartilhar o storie seguinte. No storie seguinte você dá as boas vindas e pede para a pessoa voltar alguns stories."], ["Piada interna", "Criar uma piada interna através da repetição.\n\nAssim a comunidade se sente inteligente por reconhecer a piada e parte do grupo por reconhecer a piada.", "Hoje vou viajar. Como deve estar o tempo na cidade que estou indo?"], ["Presente difícil", "Oferecer um presente para quem engaja.\n\nEssa é uma maneira de incentivar qualquer ação que você queira que sua audiência faça.", "Quem me contar a melhor história com sua mãe ou filhos, vai ganhar um presente misterioso."], ["Print valioso", "Incentivar a sua audiência a tirar print. O Instagram acompanha essa meta e vai entregar mais seu conteúdo na medida que houverem prints.", "Tirem print para consultar depois as opções disponíveis dessa emissão."], ["Psicologia reversa", "Dar uma resposta contra intuitiva.\n\nFazer isso quebra completamente a expectativa da audiência e no fim você ainda tem a chance de fazer uma venda.", "Eu já sei tudo sobre esses programas, acho que não preciso de curso não.\n\nNão precisa mesmo não. Se você já sabe tudo, não compra mesmo não.\n\nAgora, se você aí não sabe tudo, acho que você deveria comprar sim."], ["Resumo", "Pedir um resumo sobre determinado conteúdo.\n\nEsse dispositivo incentiva sua audiência a participar de maneira mais ativa e ela ainda gera mais material e aprendizado para ela mesma.", "Quem fizer o melhor resumo dessa live vai ganhar 1 mês da minha comunidade."], ["Sem dispositivo", "", ""], ["Tarja da curiosidade", "Esconder parte importante de uma mensagem.\n\nEsse dispositivo vai deixar sua audiência curiosa, perguntando ou respondendo sobre e consequentemente aumentando seu engajamento.", "Qual será que é esse programa de fidelidade que fez essa lambança hein?!"], ["Você sabia", "Gerar curiosidade com um fato interessante.\n\nTrazer um fato interessante para a sua audiência é uma das melhores maneiras de gerar curiosidade e interesse pelo seu conteúdo.", "Em 2023 foram perdidas 5 bilhões de milhas."]];

var CSS = `/* Tudo escopado em #c10-raiz para não vazar no painel. Cores e fontes vêm do tema de cada painel
   (Gestor CDV: --text/--border/--accent/--font; Tica Promos: mesmas variáveis, sem --font). */
#c10-raiz{--ink:var(--text,#eeeeee);--line:var(--border,#3d4a66);--coral:var(--accent,#ff585e);--ok:#5fd0a0;--warn:#f0b35a;--display:var(--font,'Montserrat',sans-serif);--body:var(--font,'Montserrat',sans-serif);font:15px/1.5 var(--body);color:var(--ink)}
body[data-tema="light"] #c10-raiz,[data-theme="light"] #c10-raiz{--ok:#1f8a5b;--warn:#b26a00}
#c10-raiz h1,#c10-raiz h2,#c10-raiz h3{font-family:var(--display);font-weight:900;text-transform:uppercase;letter-spacing:-.01em;line-height:1.1;margin:0;text-wrap:balance}
#c10-raiz button,#c10-raiz select,#c10-raiz input,#c10-raiz textarea{font-family:inherit;color:inherit}
#c10-raiz button{cursor:pointer}
#c10-raiz label{text-transform:none;letter-spacing:0}
#c10-raiz :focus-visible{outline:2px solid var(--blue);outline-offset:2px}
#c10-raiz .pill{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;border-radius:99px;border:1px solid var(--line);max-width:100%;overflow-wrap:anywhere}
#c10-raiz .muted{color:var(--muted)}
#c10-raiz [hidden]{display:none!important}
@media (prefers-reduced-motion:reduce){#c10-raiz *{animation:none!important;transition:none!important}}
#c10-raiz .c10-cab{display:flex;flex-wrap:wrap;align-items:center;gap:10px 20px;padding:0 0 12px;border-bottom:2px solid var(--line)}
#c10-raiz .c10-cab h1{font-size:26px}
#c10-raiz .c10-cab h1 span{color:var(--coral)}
#c10-raiz .c10-cab .as-visoes{margin:0 0 0 auto}
#c10-aviso,#c10-chave{margin:12px 0 0;padding:10px 14px;border-radius:8px;background:var(--surface);border-left:4px solid var(--warn);font-size:14px}
#c10-chave{display:flex;flex-wrap:wrap;gap:10px;align-items:center;border-left-color:var(--coral)}
#c10-raiz section{padding-top:20px}
/* Calendário e detalhe do dia */
#c10-raiz .semana{margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
#c10-raiz .dias{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px;margin-bottom:16px}
#c10-raiz .dia{text-align:left;background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--fr,var(--line));border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:2px;min-width:0}
#c10-raiz .dia b{font-family:var(--display);font-size:16px;font-weight:900;line-height:1.1}
#c10-raiz .dia .c10-nm{font-size:12.5px;line-height:1.3;overflow-wrap:anywhere}
#c10-raiz .dia .st{font-size:11px;font-weight:700;color:var(--muted);margin-top:auto;padding-top:4px}
#c10-raiz .dia .st.c10-ok{color:var(--ok)}
#c10-raiz .dia[aria-pressed="true"]{background:var(--ink);color:var(--bg);border-color:var(--ink);border-top-color:var(--fr,var(--ink))}
#c10-raiz .dia[aria-pressed="true"] .st{color:inherit;opacity:.8}
#c10-raiz .dia.hoje b::after{content:" hoje";font:700 11px var(--body);color:var(--coral);text-transform:none}
@media (max-width:720px){#c10-raiz .dias{grid-auto-flow:column;grid-template-columns:none;grid-auto-columns:128px;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x proximity}#c10-raiz .dia{scroll-snap-align:start}}
/* Detalhe do dia: abre logo abaixo da semana clicada, como um painel expandido ligado a ela */
#c10-raiz .c10-sem{scroll-margin-top:calc(var(--topo-h,64px) + 12px)}
@media (max-width:900px){#c10-raiz .c10-sem{scroll-margin-top:calc(var(--topo-h,64px) + 58px)}}
#c10-raiz .c10-sem-aberta .dias{margin-bottom:8px}
#c10-raiz .c10-sem-aberta .dia[aria-expanded="true"]{box-shadow:0 0 0 2px var(--coral)}
#c10-detalhe:empty{display:none}
#c10-detalhe:not(:empty){margin:0 0 22px;padding:12px 16px 18px;background:color-mix(in srgb,var(--coral) 4%,var(--bg));border:1px solid var(--line);border-top:3px solid var(--coral);border-radius:12px}
#c10-raiz .c10-det-barra{display:flex;gap:10px;align-items:center;margin:0 0 12px;border-bottom:1px solid var(--line)}
#c10-raiz .c10-det-barra .abas-dia{margin:0;border-bottom:0;flex:1;min-width:0}
#c10-raiz .c10-det-barra .c10-btn{margin-bottom:4px;min-height:36px}
@media (max-width:560px){#c10-detalhe:not(:empty){padding:10px 10px 14px}}
#c10-raiz .c10-topo{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:baseline}
#c10-raiz .c10-topo h2{font-size:24px}
#c10-raiz .meta{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 14px}
#c10-raiz .meta .fr{background:var(--fr);border-color:var(--fr);color:#fff}
#c10-raiz .painel{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:flex-end;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-bottom:18px}
#c10-raiz .painel label{display:flex;flex-direction:column;gap:3px;font-size:12px;font-weight:600;color:var(--muted)}
#c10-raiz .painel input,#c10-raiz .painel select{width:140px;padding:6px 8px;border:1px solid var(--line);border-radius:6px;background-color:var(--bg);font-size:14px;font-variant-numeric:tabular-nums}
#c10-raiz .painel select{padding-right:28px}
#c10-raiz .painel .ret{font-family:var(--display);font-weight:900;font-size:26px;line-height:1;color:var(--ink)}
#c10-raiz .stories{display:flex;flex-direction:column;gap:12px;list-style:none;margin:0;padding:0;max-width:720px}
#c10-raiz .story{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:14px 16px;display:grid;grid-template-columns:44px 1fr;gap:4px 12px}
#c10-raiz .story.feito{opacity:.55}
#c10-raiz .story .c10-n{font-family:var(--display);font-weight:900;font-size:32px;line-height:.9;color:var(--coral)}
#c10-raiz .story .cab{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#c10-raiz .story .disp{background:none;border:0;padding:0;font-weight:700;text-decoration:underline dotted;text-underline-offset:3px}
#c10-raiz .story .cta{background:var(--ink);color:var(--bg);border-color:var(--ink)}
#c10-raiz .story .ap{border-color:var(--blue);color:var(--blue)}
#c10-raiz .story .expl{grid-column:2;font-size:13px;background:var(--bg);border-radius:8px;padding:8px 10px;white-space:pre-line}
#c10-raiz .story .txt{grid-column:2;white-space:pre-line;font-size:16px;line-height:1.5;margin:6px 0 0}
#c10-raiz .story .prod{grid-column:2;margin:6px 0 0;padding:8px 10px;border-left:3px solid var(--blue);background:var(--bg);border-radius:0 8px 8px 0;font-size:13.5px;white-space:pre-line}
#c10-raiz .story .prod strong{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--blue)}
#c10-raiz .story .acoes{grid-column:2;display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:8px}
#c10-raiz .c10-btn{border:1px solid var(--ink);background:none;border-radius:6px;padding:5px 12px;font-weight:600;font-size:13px;color:var(--ink)}
#c10-raiz .c10-btn.cheio{background:var(--coral);border-color:var(--coral);color:#fff}
#c10-raiz .c10-btn:disabled{opacity:.55;cursor:default}
#c10-raiz .chk{display:flex;gap:6px;align-items:center;font-size:13px;font-weight:600;color:var(--ink)}
#c10-raiz .chk input{width:18px!important;height:18px;accent-color:var(--ok)}
#c10-raiz .exportar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 16px;max-width:720px}
#c10-raiz .exportar .c10-btn{padding:8px 14px;font-size:14px}
#c10-raiz .c10-vazio{background:var(--surface);border:1px dashed var(--line);border-radius:10px;padding:20px;max-width:720px;margin:0}
#c10-raiz .filtro-cal,#c10-raiz .filtro-per{display:inline-flex;gap:0;margin:0 8px 14px 0;border:1px solid var(--ink);border-radius:8px;overflow:hidden}
#c10-raiz .filtro-cal button,#c10-raiz .filtro-per button{background:none;border:0;padding:6px 14px;font-weight:700;font-size:13px;color:var(--ink)}
#c10-raiz .filtro-cal button+button,#c10-raiz .filtro-per button+button{border-left:1px solid var(--ink)}
#c10-raiz .filtro-cal button[aria-pressed="true"],#c10-raiz .filtro-per button[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
#c10-raiz .dia .fd{display:block;font-size:11px;font-weight:700;line-height:1.25;margin-top:4px;padding:2px 6px;border-radius:5px;background:var(--bg);color:var(--ink);overflow-wrap:anywhere}
#c10-raiz .dia .fd.c10-ok{color:var(--ok)}
#c10-raiz .dia .fd.vago{background:none;border:1px dashed var(--line);color:var(--muted);font-weight:600}
#c10-raiz .dia[aria-pressed="true"] .fd{background:rgba(127,127,127,.22);color:inherit}
#c10-raiz .dia[aria-pressed="true"] .fd.vago{background:none;border-color:currentColor;opacity:.75}
#c10-raiz .abas-dia{display:flex;gap:4px;margin:0 0 12px;border-bottom:1px solid var(--line)}
#c10-raiz .abas-dia button{background:none;border:0;border-bottom:3px solid transparent;padding:6px 12px;font-weight:700;color:var(--muted);margin-bottom:-1px}
#c10-raiz .abas-dia button[aria-selected="true"]{color:var(--ink);border-bottom-color:var(--coral)}
/* Dia com mais de um post do feed: títulos no cartão do dia e o seletor de posts no detalhe */
#c10-raiz .dia .fd+.c10-nm{margin-top:8px}
/* Palavra do direct */
#c10-raiz .dia .fd.c10-rep{background:none;padding:0 6px;color:var(--warn);font-weight:600}
#c10-raiz .dia[aria-pressed="true"] .fd.c10-rep{color:inherit}
#c10-raiz .c10-pal{max-width:720px;margin:0 0 12px;font-size:14px;line-height:1.45}
#c10-raiz .c10-pal p{margin:0;display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}
#c10-raiz .c10-pal .pill{color:var(--warn);border-color:currentColor}
#c10-raiz .c10-pal .c10-pal-rep{margin-top:6px;padding:9px 12px;border:1px solid var(--line);border-left:4px solid var(--coral);border-radius:8px;background:var(--surface);font-weight:600}
#c10-raiz .c10-posts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;max-width:880px}
#c10-raiz .c10-posts button{flex:0 1 280px;min-width:0;min-height:48px;text-align:left;display:flex;flex-direction:column;justify-content:center;gap:1px;padding:7px 12px;background:var(--surface);border:1px solid var(--line);border-radius:10px;color:var(--ink)}
#c10-raiz .c10-posts button[aria-pressed="true"]{border-color:var(--coral);box-shadow:inset 0 0 0 1px var(--coral);background:color-mix(in srgb,var(--coral) 10%,var(--surface))}
#c10-raiz .c10-posts b{font-size:13px;line-height:1.3}
#c10-raiz .c10-posts span{font-size:12.5px;line-height:1.35;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media (max-width:560px){#c10-raiz .c10-posts button{flex:1 1 100%}}
#c10-raiz .post{display:flex;flex-direction:column;gap:12px;max-width:720px}
#c10-raiz .bloco{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px}
#c10-raiz .bloco>strong{display:block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin-bottom:4px}
#c10-raiz .bloco .txt{white-space:pre-line;margin:0}
#c10-raiz .bloco ul{margin:0;padding-left:20px}
#c10-raiz .prazo{font-weight:700;color:var(--ink);font-size:14px}
#c10-raiz .prazo.atraso{color:var(--coral)}
/* Detalhe do post do feed: resumo, cartões dos slides (capa primeiro) com as pendências de cada um */
#c10-raiz .c10-resumo{max-width:880px;margin:-4px 0 12px;font-size:15.5px;line-height:1.5;white-space:pre-line;overflow-wrap:anywhere}
#c10-raiz .c10-resumo>strong{font-weight:700;color:var(--muted)}
#c10-raiz .post.c10-post{max-width:880px}
#c10-raiz .c10-cards{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px}
#c10-raiz .c10-card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-width:0}
#c10-raiz .c10-card-cab{display:flex;align-items:baseline;gap:10px;margin:0 0 10px}
#c10-raiz .c10-card-n{font-family:var(--display);font-weight:900;font-size:28px;line-height:.9;color:var(--blue)}
#c10-raiz .c10-card-cab h3{margin:0;font:700 15px/1.3 var(--body);text-transform:none;letter-spacing:0}
#c10-raiz .c10-card-corpo{display:grid;grid-template-columns:220px minmax(0,1fr);gap:10px 16px;align-items:start;min-width:0}
#c10-raiz .c10-card-corpo.c10-so-txt{grid-template-columns:minmax(0,1fr)}
#c10-raiz .c10-card-img{display:block;width:220px;aspect-ratio:4/5;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg);cursor:zoom-in}
#c10-raiz .c10-card-dir{min-width:0;display:flex;flex-direction:column;gap:10px}
#c10-raiz .c10-card-dir>.txt{white-space:pre-line;margin:0;overflow-wrap:anywhere}
#c10-raiz .c10-card-dir>.acoes{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#c10-raiz .c10-card-capa{padding-top:10px;border-top:1px dashed var(--line)}
#c10-raiz .c10-card-capa .c10-gem{margin-top:8px;padding-top:0;border-top:0}
#c10-raiz .capa-cod{font-family:var(--display);font-weight:900;font-size:24px;line-height:1}
#c10-raiz .md{font-size:14px}
#c10-raiz .md h4{font:700 15px/1.3 var(--body);margin:10px 0 4px}
#c10-raiz .md p{margin:0 0 8px;white-space:pre-line}
#c10-raiz .md ul,#c10-raiz .md ol{margin:0 0 8px;padding-left:20px}
#c10-raiz .md code{font-size:12.5px;background:var(--bg);padding:1px 4px;border-radius:4px}
#c10-raiz .md blockquote{margin:0 0 8px;padding-left:10px;border-left:3px solid var(--line);color:var(--muted)}
#c10-raiz .md hr{border:0;border-top:1px solid var(--line);margin:8px 0}
#c10-raiz .md .tab{overflow-x:auto;margin:0 0 8px}
#c10-raiz .md table{border-collapse:collapse;font-size:13px;min-width:100%}
#c10-raiz .md th,#c10-raiz .md td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}
#c10-raiz .md th{background:var(--bg);font-weight:700}
/* Imagens: carregadas pelo proxy (com a chave), preguiçosas; placeholder discreto se falhar */
#c10-raiz [data-redes-img]{width:100%;height:100%;object-fit:cover;display:block}
#c10-raiz [data-redes-img]:not([src]){visibility:hidden}
#c10-raiz .c10-img-falhou{position:relative}
#c10-raiz .c10-img-falhou img{display:none!important}
#c10-raiz .c10-img-falhou::after{content:"Imagem indisponível";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:4px;font-size:11px;font-weight:600;color:var(--muted);background:repeating-linear-gradient(45deg,transparent 0 6px,rgba(127,127,127,.12) 6px 12px)}
/* Banco de ideias */
#c10-raiz form.nova{display:grid;grid-template-columns:1fr 1fr;gap:10px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:14px;max-width:860px}
#c10-raiz form.nova label{display:flex;flex-direction:column;gap:3px;font-size:12px;font-weight:600;color:var(--muted)}
#c10-raiz form.nova .larga{grid-column:1/-1}
#c10-raiz form.nova input,#c10-raiz form.nova textarea,#c10-raiz form.nova select,#c10-raiz .filtros select,#c10-raiz .busca{padding:8px 10px;border:1px solid var(--line);border-radius:6px;background-color:var(--bg);width:100%;font-size:14px}
#c10-raiz form.nova select,#c10-raiz .filtros select{padding-right:30px}
#c10-raiz form.nova textarea{min-height:64px;resize:vertical;line-height:1.5}
#c10-raiz .filtros{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:18px 0 10px;max-width:860px}
#c10-raiz .filtros label{font-size:13px;font-weight:600}
#c10-raiz .filtros select{width:auto}
#c10-raiz .ideias{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;max-width:860px}
#c10-raiz .ideia{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--fr,var(--line));border-radius:8px;padding:10px 14px;display:flex;flex-wrap:wrap;gap:6px 14px;align-items:flex-start}
#c10-raiz .ideia .c{flex:1 1 320px;min-width:0}
#c10-raiz .ideia h3{font:700 15.5px/1.3 var(--body);text-transform:none;letter-spacing:0}
#c10-raiz .ideia p{margin:2px 0 6px;font-size:13.5px}
#c10-raiz .ideia .tags{display:flex;flex-wrap:wrap;gap:5px}
#c10-raiz .ideia select{width:auto;padding:5px 28px 5px 8px;border:1px solid var(--line);border-radius:6px;background-color:var(--bg);font-size:13px}
#c10-raiz .ideia .tags .fmt{border-color:var(--blue);color:var(--blue)}
#c10-raiz .ideia .tags .pil{border-color:var(--ink);font-weight:700}
#c10-raiz .prints{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 8px}
#c10-raiz .print{width:64px;height:64px;padding:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--bg)}
#c10-raiz .prints.feed .print{height:80px}
#c10-raiz .c10-gem{margin-top:10px;padding-top:10px;border-top:1px dashed var(--line)}
#c10-raiz .c10-gem .c10-gem-tit{margin:0 0 2px;font-weight:700}
#c10-raiz .c10-gem .c10-gem-dica{margin:0 0 8px;font-size:13px}
#c10-raiz .c10-gem .c10-gem-completo{margin-top:10px;font-size:13px}
#c10-raiz .c10-gem .acoes{margin-top:6px}
#c10-raiz .story-img{grid-column:2;display:block;width:160px;aspect-ratio:9/16;padding:0;margin:6px 0 8px;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--bg)}
#c10-lb{position:fixed;inset:0;z-index:1000;background:rgba(20,24,34,.93);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:16px}
#c10-lb .c10-lb-palco{position:relative;flex:1 1 auto;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;touch-action:pan-y pinch-zoom}
#c10-lb img{max-width:100%;max-height:100%;object-fit:contain;border-radius:6px;user-select:none;-webkit-user-drag:none}
#c10-lb button{background:#fff;color:#2a3246;border:0;border-radius:99px;padding:8px 18px;font-weight:700}
#c10-lb .c10-lb-nav{position:absolute;top:50%;transform:translateY(-50%);width:48px;height:48px;padding:0;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.92);box-shadow:0 2px 10px rgba(0,0,0,.35)}
#c10-lb .c10-lb-nav svg{width:22px;height:22px}
#c10-lb .c10-lb-ant{left:4px}
#c10-lb .c10-lb-prox{right:4px}
#c10-lb .c10-lb-msg{color:#fff;font-size:14px}
#c10-lb .c10-lb-info{margin:0;color:#fff;font-size:14px;font-weight:600;display:flex;gap:14px;align-items:center;min-height:20px}
#c10-lb .c10-lb-info span:empty{display:none}
/* Editor "Adicionar print": compõe o print dentro da imagem pronta, no navegador */
#c10-ed{position:fixed;inset:0;z-index:1001;background:rgba(20,24,34,.78);display:flex;align-items:center;justify-content:center;padding:16px}
#c10-ed .c10-ed-caixa{background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:min(1120px,100%);max-height:100%;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.4)}
#c10-ed .c10-ed-cab{display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)}
#c10-ed .c10-ed-cab h2{font-size:18px;flex:1;min-width:0}
#c10-ed .c10-ed-corpo{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;padding:14px 16px;overflow:auto;min-height:0}
#c10-ed .c10-ed-palco{position:relative;display:flex;align-items:center;justify-content:center;border-radius:10px;height:min(72vh,820px);min-height:240px;background:repeating-conic-gradient(rgba(127,127,127,.14) 0 25%,transparent 0 50%) 0 0/20px 20px}
#c10-ed-cv{display:block;max-width:100%;max-height:100%;touch-action:none;box-shadow:0 2px 14px rgba(0,0,0,.3)}
#c10-ed .c10-ed-solta{position:absolute;inset:0;margin:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:12px;background:color-mix(in srgb,var(--blue) 22%,transparent);border:3px dashed var(--blue);border-radius:10px;font-weight:700;color:var(--ink)}
#c10-ed .c10-ed-lado{display:flex;flex-direction:column;gap:12px;font-size:14px;min-width:0}
#c10-ed .c10-ed-lado p{margin:0}
#c10-ed .c10-ed-lado label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:var(--muted)}
#c10-ed .c10-ed-lado input[type="range"]{width:100%;height:28px;padding:0;margin:0;border:0;border-radius:0;background:none;appearance:auto;-webkit-appearance:auto;accent-color:var(--coral);cursor:pointer}
#c10-ed .c10-ed-lado input[type="range"]:disabled{opacity:.45;cursor:default}
#c10-ed .c10-ed-aviso{padding:8px 10px;border-left:4px solid var(--warn);background:var(--surface);border-radius:6px;font-weight:600}
#c10-ed .c10-ed-entrada{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;font-size:13px}
#c10-ed .c10-ed-modos{display:flex;border:1px solid var(--ink);border-radius:8px;overflow:hidden}
#c10-ed .c10-ed-modos button{flex:1;background:none;border:0;padding:8px 4px;min-height:40px;font-weight:700;font-size:13px;color:var(--ink)}
#c10-ed .c10-ed-modos button+button{border-left:1px solid var(--ink)}
#c10-ed .c10-ed-modos button[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
#c10-ed .c10-ed-modos button:disabled{opacity:.45;cursor:default}
#c10-ed .c10-ed-msg{font-size:13px;color:var(--muted);min-height:1.5em}
#c10-ed .c10-ed-msg.c10-erro{color:var(--coral);font-weight:600}
#c10-ed .c10-ed-pe{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;padding:12px 16px;border-top:1px solid var(--line)}
#c10-ed .c10-btn{min-height:36px}
#c10-ed .c10-ed-pe .c10-btn{padding:9px 16px;font-size:14px;min-height:44px}
@media (max-width:760px){#c10-ed{padding:0}#c10-ed .c10-ed-caixa{border-radius:0;height:100%;border:0}#c10-ed .c10-ed-corpo{grid-template-columns:1fr;gap:12px;padding:10px 12px}#c10-ed .c10-ed-palco{height:46vh;min-height:200px}#c10-ed .c10-ed-pe{padding:10px 12px}}
/* Editor de artes (stories e slides editáveis: doc.artes) */
#c10-ae{position:fixed;inset:0;z-index:1002;background:rgba(20,24,34,.82);display:flex;align-items:center;justify-content:center;padding:16px}
#c10-ae .c10-ae-caixa{background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:14px;width:min(1180px,100%);height:100%;max-height:100%;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.4)}
#c10-ae .c10-ae-cab{display:flex;align-items:baseline;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line)}
#c10-ae .c10-ae-cab h2{font-size:18px;margin:0}
#c10-ae .c10-ae-corpo{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;padding:14px 16px;min-height:0}
#c10-ae .c10-ae-palco{position:relative;min-height:0;display:flex;align-items:center;justify-content:center;border-radius:10px;overflow:hidden;background:repeating-conic-gradient(rgba(127,127,127,.14) 0 25%,transparent 0 50%) 0 0/20px 20px}
#c10-ae-moldura{position:relative;flex:none;box-shadow:0 2px 14px rgba(0,0,0,.35);overflow:hidden}
#c10-ae-if{position:absolute;left:0;top:0;border:0;transform-origin:0 0;background:#fff}
#c10-ae-alca{position:absolute;z-index:3;width:36px;height:36px;padding:0;border:0;border-radius:8px;background:#126eff;color:#fff;font-size:20px;line-height:36px;text-align:center;cursor:grab;touch-action:none;box-shadow:0 2px 8px rgba(0,0,0,.35)}
#c10-ae-alca[hidden]{display:none}
#c10-ae .c10-ae-carregando{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-weight:600;color:var(--muted)}
#c10-ae .c10-ae-lado{display:flex;flex-direction:column;gap:12px;font-size:14px;min-width:0;overflow:auto}
#c10-ae .c10-ae-lado p{margin:0}
#c10-ae .c10-ae-grupo{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--line);border-radius:10px}
#c10-ae .c10-ae-grupo>b{font-size:13px}
#c10-ae .c10-ae-linha{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#c10-ae .c10-ae-lado label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;color:var(--muted)}
#c10-ae .c10-ae-lado label.c10-ae-cor{flex-direction:row;align-items:center;gap:8px}
#c10-ae .c10-ae-lado input[type="color"]{width:44px;height:32px;padding:0;border:1px solid var(--line);border-radius:6px;background:none;cursor:pointer}
#c10-ae .c10-ae-lado input[type="range"]{width:100%;height:28px;padding:0;margin:0;border:0;border-radius:0;background:none;appearance:auto;-webkit-appearance:auto;accent-color:var(--coral);cursor:pointer}
#c10-ae .c10-btn{min-height:36px}
#c10-ae .c10-btn[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
#c10-ae .c10-btn:disabled{opacity:.45;cursor:default}
#c10-ae .c10-ae-msg{font-size:13px;color:var(--muted);min-height:1.5em}
#c10-ae .c10-ae-msg.c10-erro{color:var(--coral);font-weight:600}
#c10-ae .c10-ae-pe{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;padding:12px 16px;border-top:1px solid var(--line)}
#c10-ae .c10-ae-pe .c10-btn{padding:9px 16px;font-size:14px;min-height:44px}
#c10-ae-video{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;background:#000;display:block}
#c10-ae-video[hidden]{display:none}
#c10-ae.c10-ae-modo-video #c10-ae-if{background:transparent;color-scheme:normal}
#c10-ae .c10-ae-tempo{display:flex;gap:8px;flex-wrap:wrap}
#c10-ae .c10-ae-tempo label{flex:1 1 110px}
#c10-ae .c10-ae-tempo input{width:100%;min-height:36px;padding:4px 8px;font-size:16px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--ink)}
#c10-ae progress{width:100%;height:12px;accent-color:var(--coral)}
#c10-ae a.c10-btn{display:inline-flex;align-items:center;justify-content:center;text-decoration:none}
#c10-ae a.c10-btn[hidden]{display:none}
@media (max-width:760px){
  #c10-ae{padding:0}
  #c10-ae .c10-ae-caixa{border-radius:0;border:0}
  #c10-ae .c10-ae-cab{padding:8px 12px}
  #c10-ae .c10-ae-cab h2{font-size:16px}
  #c10-ae .c10-ae-corpo{display:flex;flex-direction:column;gap:8px;padding:8px 10px}
  #c10-ae .c10-ae-palco{flex:1}
  #c10-ae .c10-ae-lado{flex:none;max-height:36vh;gap:8px}
  #c10-ae .c10-ae-dica{display:none}
  #c10-ae .c10-ae-grupo{padding:8px}
  #c10-ae .c10-ae-pe{padding:8px 10px;gap:8px}
  #c10-ae .c10-ae-pe .c10-btn{padding:8px 12px;min-height:44px}
}
@media (max-width:560px){#c10-raiz form.nova{grid-template-columns:1fr}}
/* Produção do feed */
#c10-raiz .capas{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px;max-width:860px;margin-bottom:18px}
#c10-raiz .capas h2{font-size:18px;margin-bottom:8px}
#c10-raiz .capas .lista{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:8px}
#c10-raiz .capas .cod{display:flex;flex-direction:column;align-items:center;min-width:58px;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);font-size:11px;color:var(--muted)}
#c10-raiz .capas .cod b{font-family:var(--display);font-weight:900;font-size:22px;line-height:1;color:var(--ink)}
#c10-raiz .capas .bloq{font-weight:700;margin:0}
#c10-raiz .grupo-st{max-width:860px;margin-bottom:16px}
#c10-raiz .grupo-st h2{font-size:18px;margin-bottom:6px}
#c10-raiz .prod-lista{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
#c10-raiz .prod-item{width:100%;text-align:left;background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--fr,var(--line));border-radius:8px;padding:8px 12px;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline;color:var(--ink)}
#c10-raiz .prod-item b{font-family:var(--display);font-weight:900;font-size:15px;line-height:1.1}
#c10-raiz .prod-item .tt{flex:1 1 200px;min-width:0;font-weight:600;overflow-wrap:anywhere}
#c10-raiz .prod-item.atraso{border-color:var(--coral);border-left-color:var(--coral);background:color-mix(in srgb,var(--coral) 10%,var(--surface))}
#c10-raiz .prod-item .c10-alerta{flex-basis:100%;font-size:12.5px;font-weight:700;color:var(--coral)}
#c10-raiz .prod-aviso{max-width:860px;margin:0 0 14px;padding:10px 14px;border-radius:8px;background:var(--surface);border-left:4px solid var(--coral);font-weight:600}
#c10-raiz .prod-item .c10-pend-n{font-size:12px;font-weight:700;color:var(--warn)}
/* Pendências do post (colchetes e artes a completar) */
#c10-raiz .c10-pend-sit{max-width:880px;margin:0 0 14px;background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:12px;padding:10px 16px}
#c10-raiz .c10-pend-sit-txt{margin:0;font-weight:600}
#c10-raiz .c10-pend-local{border-top:1px solid var(--line);padding-top:10px;min-width:0}
#c10-raiz .c10-pend-local h4{margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--warn)}
#c10-raiz .bloco .c10-pend-local{margin-top:10px}
#c10-raiz .c10-antes{background:var(--surface);border:1px solid var(--line);border-left:4px solid var(--warn);border-radius:12px;padding:12px 16px}
#c10-raiz .c10-antes h3{font-size:16px;margin:0 0 10px}
#c10-raiz .c10-pend-tb{margin:0;font-size:13px;color:var(--muted)}
#c10-raiz .c10-pend-lista{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
#c10-raiz .c10-pend-item{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:0}
#c10-raiz .c10-pend-item.c10-pend-ok{opacity:.55}
#c10-raiz .c10-pend-txt{margin:0;font-weight:600;white-space:pre-line;overflow-wrap:anywhere}
#c10-raiz .c10-pend-rot{font-size:12px;font-weight:600;color:var(--muted)}
#c10-raiz .c10-pend-item textarea{display:block;width:100%;box-sizing:border-box;min-height:72px;resize:vertical;padding:8px 10px;border:1px solid var(--line);border-radius:6px;background-color:var(--surface);font-size:14px;line-height:1.5}
#c10-raiz .c10-pend-item .acoes{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center}
#c10-raiz .c10-pend-item .c10-btn,#c10-raiz .c10-pend-sit .c10-btn{min-height:36px}
#c10-raiz .c10-pend-msg{font-size:12.5px;color:var(--muted)}
#c10-raiz .c10-pend-msg.c10-erro{color:var(--coral);font-weight:600}
#c10-raiz .c10-pend-anexos{list-style:none;margin:4px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
#c10-raiz .c10-pend-anexos li{position:relative}
#c10-raiz .c10-pend-mini{display:block;width:72px;height:72px;padding:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--surface)}
#c10-raiz .c10-pend-tira{position:absolute;top:-8px;right:-8px;width:28px;height:28px;padding:0;border-radius:50%;border:1px solid var(--line);background:var(--surface);color:var(--ink);font-size:18px;font-weight:700;line-height:1;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 4px rgba(0,0,0,.2)}
#c10-raiz .c10-pend-tira:disabled{opacity:.5;cursor:default}
#c10-raiz .c10-pend-regerar{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-top:10px}
#c10-raiz .c10-pend-regerar p{margin:0;font-size:13.5px}
#c10-raiz .c10-pend-pedido{font-weight:600;color:var(--ink)}
#c10-raiz .c10-pend-feito{flex-basis:100%}
#c10-raiz mark.c10-falta{background:color-mix(in srgb,var(--warn) 30%,transparent);color:var(--ink);font-weight:700;border-radius:3px;padding:0 3px;box-shadow:inset 0 -2px 0 var(--warn);-webkit-box-decoration-break:clone;box-decoration-break:clone}
#c10-raiz .c10-pend-ctx{display:flex;flex-direction:column;gap:12px;padding:10px 12px;border:1px dashed var(--line);border-radius:8px;background:var(--surface);min-width:0}
#c10-raiz .c10-pend-ptxt{min-width:0;display:flex;flex-direction:column;gap:4px}
#c10-raiz .c10-pend-prot{font-size:12px;font-weight:700;color:var(--muted)}
#c10-raiz .c10-pend-ptxt .txt{margin:0;white-space:pre-line;overflow-wrap:anywhere;font-size:14px;line-height:1.55}
#c10-raiz .c10-pend-ptxt .txt+.txt{padding-top:6px;border-top:1px solid var(--line)}
@media (max-width:560px){#c10-raiz .c10-pend-sit,#c10-raiz .c10-antes,#c10-raiz .c10-card{padding:10px 12px}#c10-raiz .c10-pend-item{padding:10px}#c10-raiz .c10-pend-ctx{padding:8px 10px}#c10-raiz .c10-card-corpo{grid-template-columns:minmax(0,1fr)}#c10-raiz .c10-card-img{width:min(240px,100%)}}
/* Dispositivos */
#c10-raiz .busca{max-width:420px;margin-bottom:14px}
#c10-raiz .cat{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px}
#c10-raiz .cat article{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
#c10-raiz .cat h3{font-size:18px;margin-bottom:6px}
#c10-raiz .cat p{margin:0 0 8px;font-size:13.5px;white-space:pre-line}
#c10-raiz .cat .ex{border-left:3px solid var(--coral);padding-left:10px;font-style:italic}
/* Importar da página antiga (uso único) */
#c10-importar{margin-top:32px;max-width:860px;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
#c10-importar summary{cursor:pointer;font-weight:700;font-size:14px}
#c10-importar .c10-imp-corpo{display:flex;flex-direction:column;gap:10px;margin-top:12px;font-size:13.5px}
#c10-importar input[type="file"]{padding:8px;background-color:var(--bg)}
#c10-importar progress{width:100%;height:10px}
#c10-importar .c10-imp-falhas{margin:0;padding-left:18px;color:var(--coral);font-size:13px}
/* Quadro: uma coluna por etapa, rolagem lateral, altura livre (sem rolagem interna vertical). */
#c10-raiz .c10-qd-topo{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:0 0 12px}
#c10-raiz .c10-qd-filtro{display:inline-flex;gap:0;border:1px solid var(--ink);border-radius:8px;overflow:hidden}
#c10-raiz .c10-qd-filtro button{background:none;border:0;padding:6px 14px;font-weight:700;font-size:13px;color:var(--ink)}
#c10-raiz .c10-qd-filtro button+button{border-left:1px solid var(--ink)}
#c10-raiz .c10-qd-filtro button[aria-pressed="true"]{background:var(--ink);color:var(--bg)}
#c10-raiz .c10-qd-leg{margin:0;font-size:13px;color:var(--muted)}
#c10-raiz .c10-qd{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(230px,1fr);gap:10px;align-items:start;overflow-x:auto;padding-bottom:8px;scroll-snap-type:x proximity}
#c10-raiz .c10-qd-col{scroll-snap-align:start;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px;min-width:0}
#c10-raiz .c10-qd-col h3{font-size:13px;display:flex;justify-content:space-between;gap:8px;align-items:baseline;margin:0 0 8px}
#c10-raiz .c10-qd-col h3 span{font-family:var(--body);font-weight:700;color:var(--muted)}
#c10-raiz .c10-qd-lista{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}
#c10-raiz .c10-qd-nada{margin:0;font-size:13px;color:var(--muted)}
#c10-raiz .c10-qd-card{width:100%;text-align:left;background:var(--bg);border:1px solid var(--line);border-left:4px solid var(--fr,var(--line));border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:3px;color:var(--ink)}
#c10-raiz .c10-qd-card.atraso{border-color:var(--coral);border-left-color:var(--coral);background:color-mix(in srgb,var(--coral) 10%,var(--bg))}
#c10-raiz .c10-qd-l1{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center}
#c10-raiz .c10-qd-l1 b{font-family:var(--display);font-weight:900;font-size:14px;line-height:1.1}
#c10-raiz .c10-qd-tt{font-size:13px;font-weight:600;line-height:1.3;overflow-wrap:anywhere}
#c10-raiz .c10-qd-info{font-size:12px;font-weight:700;color:var(--muted)}
#c10-raiz .c10-qd-info .c10-qd-alerta{color:var(--coral)}
@media (max-width:600px){#c10-raiz .c10-qd{grid-auto-columns:80%}}
/* Anúncios: peças só para anúncio. Grade por status; o detalhe abre dentro da grade, na linha
   seguinte à do cartão (o fluxo denso completa a linha com os cartões que vêm depois). */
#c10-raiz .c10-an-leg{margin:0 0 4px;color:var(--muted)}
#c10-raiz .c10-an-gr{margin:0 0 22px}
#c10-raiz .c10-an-gr h3{font-size:14px;margin:0 0 10px;display:flex;gap:8px;align-items:baseline}
#c10-raiz .c10-an-gr h3 span{font-family:var(--body);font-weight:700;color:var(--muted)}
#c10-raiz .c10-an-lista{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));grid-auto-flow:row dense;gap:10px}
#c10-raiz .c10-an-lista>li{min-width:0}
#c10-raiz .c10-an-card{width:100%;height:100%;text-align:left;background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--fr,var(--line));border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;color:var(--ink)}
#c10-raiz .c10-an-card[aria-expanded="true"]{box-shadow:0 0 0 2px var(--coral)}
#c10-raiz .c10-an-mini{display:flex;align-items:center;justify-content:center;width:100%;aspect-ratio:9/16;border-radius:6px;overflow:hidden;background:var(--bg);font-size:13px;font-weight:700;color:var(--muted)}
#c10-raiz .c10-an-mini [data-redes-img],#c10-raiz .c10-an-grande [data-redes-img]{object-fit:contain}
#c10-raiz .c10-an-nm{font-size:13.5px;font-weight:700;line-height:1.3;overflow-wrap:anywhere}
#c10-raiz .c10-an-tags{display:flex;flex-wrap:wrap;gap:5px;margin-top:auto}
#c10-raiz .c10-an-tags .pill{font-size:11px}
#c10-raiz .c10-an-tags .fr{border-color:var(--fr,var(--line))}
#c10-raiz .c10-an-lista>.c10-an-det{grid-column:1/-1;padding:14px 16px 16px;background:color-mix(in srgb,var(--coral) 4%,var(--bg));border:1px solid var(--line);border-top:3px solid var(--coral);border-radius:12px}
#c10-raiz .c10-an-det .c10-topo{justify-content:space-between}
#c10-raiz .c10-an-det h2{font-size:20px;min-width:0;overflow-wrap:anywhere}
#c10-raiz .c10-an-corpo{display:grid;grid-template-columns:260px minmax(0,1fr);gap:14px 18px;align-items:start}
#c10-raiz .c10-an-corpo.c10-so-txt{grid-template-columns:minmax(0,1fr)}
#c10-raiz .c10-an-grande{display:block;width:100%;max-width:320px;aspect-ratio:9/16;padding:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg);cursor:zoom-in}
#c10-raiz .c10-an-dir{min-width:0;display:flex;flex-direction:column;gap:10px}
#c10-raiz .c10-an-dir .txt{overflow-wrap:anywhere}
#c10-raiz .c10-an-dir a{color:inherit;text-decoration:underline;text-underline-offset:3px}
#c10-raiz .c10-an-acoes{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#c10-raiz .c10-an-acoes a.c10-btn{text-decoration:none}
#c10-raiz .c10-an-st{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;font-weight:600}
#c10-raiz .c10-an-st select{padding:6px 28px 6px 8px;border:1px solid var(--line);border-radius:6px;background-color:var(--bg);font-size:14px}
#c10-raiz .c10-an-st .c10-erro{color:var(--coral)}
@media (max-width:640px){#c10-raiz .c10-an-corpo{grid-template-columns:minmax(0,1fr)}#c10-raiz .c10-an-lista>.c10-an-det{padding:10px}}
/* Chips das seções: as mesmas regras do .dash-chip/.as-visoes do gestor, repetidas aqui para a tela
   ficar igual em qualquer painel. */
#c10-raiz .as-visoes{display:flex;gap:6px;flex-wrap:wrap}
#c10-raiz .dash-chip{font-family:var(--body);font-size:12px;font-weight:700;padding:6px 12px;border-radius:20px;border:1px solid var(--line);background:var(--surface);color:var(--muted);cursor:pointer}
#c10-raiz .dash-chip.on{background:var(--coral);border-color:var(--coral);color:#fff}
`;

var HTML = `  <div class="c10-cab">
    <h1 id="c10-titulo">Conteúdo <span>10x</span></h1>
    <div class="as-visoes" role="group" aria-label="Seções do Conteúdo 10x">
      <button type="button" class="dash-chip" data-c10-view="calendario">Calendário</button>
      <button type="button" class="dash-chip" data-c10-view="quadro">Quadro</button>
      <button type="button" class="dash-chip" data-c10-view="producao">Produção do feed</button>
      <button type="button" class="dash-chip" data-c10-view="anuncios">Anúncios</button>
      <button type="button" class="dash-chip" data-c10-view="ideias">Banco de ideias</button>
      <button type="button" class="dash-chip" data-c10-view="direct">Direct</button>
      <button type="button" class="dash-chip" data-c10-view="dispositivos">Dispositivos</button>
    </div>
  </div>
  <div id="c10-chave" hidden></div>
  <p id="c10-aviso" hidden></p>

  <section id="c10-v-calendario">
    <div class="filtro-cal" role="group" aria-label="Mostrar no calendário">
      <button type="button" data-modo="stories">Stories</button><button type="button" data-modo="feed">Feed</button><button type="button" data-modo="ambos">Ambos</button>
    </div>
    <div class="filtro-per" id="c10-periodo" role="group" aria-label="Período do calendário" hidden>
      <button type="button" data-per="proximas" aria-pressed="true">Próximas</button><button type="button" data-per="passadas" aria-pressed="false">Passadas</button>
    </div>
    <div id="c10-semanas"><p class="c10-vazio">Carregando o calendário…</p></div>
    <div id="c10-detalhe" role="region" aria-label="Detalhe do dia"></div>
  </section>

  <section id="c10-v-quadro" hidden>
    <div class="c10-qd-topo">
      <div class="c10-qd-filtro" id="c10-qd-filtro" role="group" aria-label="Mostrar no quadro">
        <button type="button" data-qd="tudo">Tudo</button><button type="button" data-qd="stories">Stories</button><button type="button" data-qd="feed">Feed</button>
      </div>
      <p class="c10-qd-leg">Cada conteúdo aparece na etapa em que está travado. A ordem é a data de postagem.<span id="c10-qd-conf" hidden></span></p>
    </div>
    <div id="c10-quadro"><p class="c10-vazio">Carregando o quadro…</p></div>
  </section>

  <section id="c10-v-ideias" hidden>
    <form class="nova" id="c10-f-ideia">
      <label class="larga">Nova ideia<input id="c10-i-ideia" required maxlength="200" placeholder="Ex.: Sommelier de sala VIP em Guarulhos"></label>
      <label class="larga">Detalhamento (opcional)<textarea id="c10-i-detalhe" maxlength="1500" placeholder="O que mostrar, o gancho, o print que você tem…"></textarea></label>
      <label>Frente<select id="c10-i-frente"></select></label>
      <label>Dispositivo (opcional)<select id="c10-i-disp"></select></label>
      <div class="larga"><button class="c10-btn cheio" type="submit">Guardar no banco</button> <span id="c10-i-msg" class="muted" role="status"></span></div>
    </form>
    <div class="filtros">
      <label class="muted" for="c10-fl-frente">Frente</label><select id="c10-fl-frente"></select>
      <label class="muted" for="c10-fl-status">Status</label><select id="c10-fl-status"></select>
      <label class="muted" for="c10-fl-formato">Formato</label><select id="c10-fl-formato"></select>
      <span id="c10-fl-n" class="muted"></span>
    </div>
    <ul class="ideias" id="c10-l-ideias"><li class="c10-vazio">Carregando as ideias…</li></ul>
  </section>

  <section id="c10-v-producao" hidden>
    <div class="capas" id="c10-capas"></div>
    <div id="c10-l-producao"><p class="c10-vazio">Carregando o feed…</p></div>
  </section>

  <section id="c10-v-anuncios" hidden>
    <p class="c10-an-leg">Peças só para anúncio. Não entram no feed.</p>
    <div class="filtros">
      <label class="muted" for="c10-an-frente">Frente</label><select id="c10-an-frente"></select>
      <label class="muted" for="c10-an-status">Status</label><select id="c10-an-status"></select>
      <span id="c10-an-n" class="muted"></span>
    </div>
    <div id="c10-l-anuncios"><p class="c10-vazio">Carregando os anúncios…</p></div>
  </section>

  <section id="c10-v-direct" hidden>
    <div id="c10-direct-msg" role="status" hidden></div>
    <div id="c10-direct"></div>
  </section>

  <section id="c10-v-dispositivos" hidden>
    <input class="busca" id="c10-b-disp" type="search" placeholder="Buscar dispositivo" aria-label="Buscar dispositivo">
    <div class="cat" id="c10-l-disp"></div>
  </section>

  <details id="c10-importar">
    <summary>Importar da página antiga do Claude</summary>
    <div class="c10-imp-corpo">
      <p class="muted" style="margin:0">Uso único. Escolha o arquivo .zip exportado pela página antiga (dados.json e a pasta img/). Primeiro sobem as imagens, depois os dias, as ideias e os posts do feed. Documento com o mesmo id é sobrescrito; nada é apagado.</p>
      <input type="file" id="c10-imp-arq" accept=".zip,application/zip">
      <div><button type="button" class="c10-btn cheio" id="c10-imp-btn" disabled>Importar</button></div>
      <progress id="c10-imp-prog" max="1" value="0" hidden></progress>
      <p id="c10-imp-msg" class="muted" role="status" style="margin:0"></p>
      <ul id="c10-imp-falhas" class="c10-imp-falhas" hidden></ul>
    </div>
  </details>

  <div id="c10-lb" hidden role="dialog" aria-modal="true" aria-label="Imagem">
    <div class="c10-lb-palco" id="c10-lb-palco">
      <button type="button" class="c10-lb-nav c10-lb-ant" id="c10-lb-ant" aria-label="Imagem anterior" hidden><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 5 8 12 15 19"/></svg></button>
      <img id="c10-lb-img" alt="Imagem ampliada"><span class="c10-lb-msg" id="c10-lb-msg" hidden></span>
      <button type="button" class="c10-lb-nav c10-lb-prox" id="c10-lb-prox" aria-label="Próxima imagem" hidden><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 5 16 12 9 19"/></svg></button>
    </div>
    <p class="c10-lb-info" id="c10-lb-info" aria-live="polite"><span id="c10-lb-rot"></span><span id="c10-lb-cont"></span></p>
    <button type="button" id="c10-lb-x">Fechar</button>
  </div>

  <div id="c10-ed" hidden role="dialog" aria-modal="true" aria-labelledby="c10-ed-tit">
    <div class="c10-ed-caixa">
      <div class="c10-ed-cab"><h2 id="c10-ed-tit">Adicionar print</h2></div>
      <div class="c10-ed-corpo">
        <div class="c10-ed-palco" id="c10-ed-palco"><canvas id="c10-ed-cv" width="1080" height="1920" aria-label="Prévia da imagem com o print"></canvas><p class="c10-ed-solta" id="c10-ed-solta" hidden>Solte a imagem para usar como print</p></div>
        <div class="c10-ed-lado">
          <p class="c10-ed-aviso">Cubra nome, localizador e outros dados pessoais antes de salvar.</p>
          <div class="c10-ed-entrada"><button type="button" class="c10-btn" id="c10-ed-escolher">Escolher print</button><input type="file" id="c10-ed-arq" accept="image/*" hidden><span class="muted">ou cole (Ctrl+V) ou arraste a imagem para cá</span></div>
          <p class="muted" id="c10-ed-det"></p>
          <div class="c10-ed-modos" role="group" aria-label="O que o arraste na prévia faz">
            <button type="button" data-ed-modo="print">Mover print</button><button type="button" data-ed-modo="quadro">Mover quadro</button><button type="button" data-ed-modo="tarja">Cobrir trecho</button>
          </div>
          <p class="muted" id="c10-ed-dica" style="font-size:13px"></p>
          <label>Zoom do print<input type="range" id="c10-ed-zoom" min="50" max="400" step="5" value="100"></label>
          <label>Altura do quadro<input type="range" id="c10-ed-alt" min="60" max="1920" step="1" value="640"></label>
          <div><button type="button" class="c10-btn" id="c10-ed-desf" disabled>Desfazer tarja</button></div>
          <p class="c10-ed-msg" id="c10-ed-msg" role="status"></p>
        </div>
      </div>
      <div class="c10-ed-pe"><button type="button" class="c10-btn" id="c10-ed-cancelar">Cancelar</button><button type="button" class="c10-btn cheio" id="c10-ed-salvar" disabled>Aplicar e salvar</button></div>
    </div>
  </div>
  <div id="c10-ae" hidden role="dialog" aria-modal="true" aria-labelledby="c10-ae-tit">
    <div class="c10-ae-caixa">
      <div class="c10-ae-cab"><h2 id="c10-ae-tit">Editar arte</h2><span class="muted" id="c10-ae-rot"></span></div>
      <div class="c10-ae-corpo">
        <div class="c10-ae-palco" id="c10-ae-palco"><div id="c10-ae-moldura"><video id="c10-ae-video" hidden playsinline webkit-playsinline preload="auto"></video><iframe id="c10-ae-if" title="Prévia da arte" sandbox="allow-same-origin"></iframe></div><p class="c10-ae-carregando" id="c10-ae-carregando">Carregando a arte…</p><button type="button" id="c10-ae-alca" hidden aria-label="Arrastar o texto" title="Arraste para mudar o texto de lugar">⠿</button></div>
        <div class="c10-ae-lado">
          <p class="muted c10-ae-dica" id="c10-ae-dica" style="font-size:13px">Toque num texto para reescrever. Toque numa foto ou print para trocar a imagem.</p>
          <div class="c10-ae-linha"><button type="button" class="c10-btn" id="c10-ae-novo" title="Pôr uma caixa de texto nova no centro da arte" disabled>+ Texto</button><button type="button" class="c10-btn" id="c10-ae-vid" title="Escolher um vídeo do aparelho e pôr texto por cima">🎬 Vídeo com texto</button><input type="file" id="c10-ae-vid-arq" accept="video/*" hidden></div>
          <div class="c10-ae-grupo" id="c10-ae-gvideo" hidden>
            <b>Vídeo</b>
            <div class="c10-ae-linha"><button type="button" class="c10-btn" id="c10-ae-play">▶ Tocar</button><span class="muted" id="c10-ae-vt-rot" style="font-size:12px"></span></div>
            <label>Ponto do vídeo<input type="range" id="c10-ae-vt" min="0" max="1" step="0.1" value="0"></label>
            <p class="muted" style="font-size:12px">O vídeo não fica guardado, só os textos. Para refazer depois, escolha o mesmo vídeo de novo.</p>
            <progress id="c10-ae-prog" max="1" value="0" hidden></progress>
            <a class="c10-btn" id="c10-ae-baixar" hidden>Baixar o vídeo</a>
          </div>
          <div class="c10-ae-grupo" id="c10-ae-gtexto" hidden>
            <b>Texto</b>
            <div class="c10-ae-linha">
              <button type="button" class="c10-btn" id="c10-ae-destaque" title="Marque um trecho e toque para pôr ou tirar o destaque">Destaque</button>
              <button type="button" class="c10-btn" id="c10-ae-menor" aria-label="Diminuir a letra">A−</button>
              <button type="button" class="c10-btn" id="c10-ae-maior" aria-label="Aumentar a letra">A+</button>
            </div>
            <div class="c10-ae-linha">
              <button type="button" class="c10-btn" id="c10-ae-sombra" aria-pressed="false">Sombra no texto</button>
              <button type="button" class="c10-btn" id="c10-ae-sombra-d" aria-pressed="false">Sombra no destaque</button>
            </div>
            <div class="c10-ae-linha">
              <label class="c10-ae-cor">Cor do texto<input type="color" id="c10-ae-cor"></label>
              <label class="c10-ae-cor">Cor do destaque<input type="color" id="c10-ae-cor-d"></label>
            </div>
            <div class="c10-ae-tempo" id="c10-ae-gtempo" hidden><label>Aparece aos (s)<input type="number" id="c10-ae-tde" min="0" step="0.1" inputmode="decimal" placeholder="início"></label><label>Some aos (s)<input type="number" id="c10-ae-tate" min="0" step="0.1" inputmode="decimal" placeholder="fim"></label></div>
            <div class="c10-ae-linha"><button type="button" class="c10-btn" id="c10-ae-cor-orig">Cores originais</button><button type="button" class="c10-btn" id="c10-ae-apagar" hidden>Apagar texto</button></div>
          </div>
          <div class="c10-ae-grupo" id="c10-ae-gimg" hidden>
            <b>Imagem</b>
            <div class="c10-ae-linha"><button type="button" class="c10-btn" id="c10-ae-trocar">Trocar imagem</button><input type="file" id="c10-ae-arq" accept="image/*" hidden></div>
            <label>Zoom<input type="range" id="c10-ae-zoom" min="100" max="300" step="2" value="100"></label>
            <label>Posição na horizontal<input type="range" id="c10-ae-px" min="0" max="100" step="1" value="50"></label>
            <label>Posição na vertical<input type="range" id="c10-ae-py" min="0" max="100" step="1" value="50"></label>
          </div>
          <div class="c10-ae-linha"><button type="button" class="c10-btn" id="c10-ae-desf" disabled>Desfazer</button><button type="button" class="c10-btn" id="c10-ae-ref" disabled>Refazer</button></div>
          <div id="c10-ae-gver" hidden><button type="button" class="c10-btn" id="c10-ae-voltar">Voltar à versão anterior</button><p class="muted" id="c10-ae-ver-info" style="font-size:12px;margin-top:4px"></p></div>
          <p class="c10-ae-msg" id="c10-ae-msg" role="status"></p>
        </div>
      </div>
      <div class="c10-ae-pe"><button type="button" class="c10-btn" id="c10-ae-cancelar">Cancelar</button><button type="button" class="c10-btn cheio" id="c10-ae-salvar" disabled>Salvar</button></div>
    </div>
  </div>
`;

/* Configuração padrão = a do Gestor CDV (perfil cdv). O Tica passa a dele por cima. */
var PADRAO = {
  proxy: PROXY_PADRAO,
  perfil: "cdv",
  titulo: "Conteúdo 10x",
  frentes: ["Bastidores com IA","Clube do Viajante","Concierge de Viagens","Pessoal","Tica Promos"],
  cores: {"Bastidores com IA":"#7c5cff","Clube do Viajante":"#ff585e","Concierge de Viagens":"#126eff","Tica Promos":"#d98a00","Pessoal":"#7b849b"},
  frentePadrao: "Clube do Viajante",
  diasFeed: [1,3,5],
  modos: ["stories","feed","ambos"],
  modoPadrao: "ambos",
  vistas: ["calendario","quadro","producao","anuncios","ideias","direct","dispositivos"],
  palavrasLivres: ["CONCIERGE","PARIS"],
  importar: true,
  pedirChave: null,
  cabecalhos: null,
  libImagem: "vendor/modern-screenshot.js"
};
var PERFIS = ["cdv","tica"];
function configura(o){
  var c = Object.assign({}, PADRAO, o || {});
  if (PERFIS.indexOf(c.perfil) < 0) throw new Error("Conteudo10x: perfil inválido (use cdv ou tica)");
  if (!Array.isArray(c.frentes) || !c.frentes.length) c.frentes = PADRAO.frentes;
  if (!c.cores || typeof c.cores !== "object") c.cores = {};
  if (c.frentes.indexOf(c.frentePadrao) < 0) c.frentePadrao = c.frentes[0];
  if (!Array.isArray(c.diasFeed)) c.diasFeed = PADRAO.diasFeed;
  if (!Array.isArray(c.palavrasLivres)) c.palavrasLivres = PADRAO.palavrasLivres;
  c.modos = (Array.isArray(c.modos) ? c.modos : PADRAO.modos).filter(function(m){ return ["stories","feed","ambos"].indexOf(m) >= 0; });
  if (!c.modos.length) c.modos = ["feed"];
  if (c.modos.indexOf(c.modoPadrao) < 0) c.modoPadrao = c.modos[c.modos.length - 1];
  c.vistas = (Array.isArray(c.vistas) ? c.vistas : PADRAO.vistas).filter(function(v){ return ["calendario","quadro","producao","anuncios","ideias","direct","dispositivos"].indexOf(v) >= 0; });
  if (c.vistas.indexOf("calendario") < 0) c.vistas.unshift("calendario");
  if (c.direct === false) c.vistas = c.vistas.filter(function(v){ return v !== "direct"; });
  else if (c.vistas.indexOf("direct") < 0) c.vistas.push("direct");
  return c;
}
function escHtml(s){ return String(s).replace(/[&<>"']/g, function(ch){ return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[ch]; }); }
/* A palavra que a legenda pede no comentário: a 1ª toda em maiúsculas, com 3+ letras ou números, perto de "comenta"
   no mesmo trecho. Mesma leitura do pedePalavra do direct-bot (src/regras.js), que prende a palavra ao post. */
function palavraDaLegenda(legenda){
  var trechos = String(legenda || "").normalize("NFC").replace(/#[\p{L}\p{N}\p{M}_]+/gu, " ")
    .replace(/\b(coment(?:a|e|ar|em))(["'“”‘’*_\s]*):/gi, "$1 ").split(/[\n\r.!?;:…]+/);
  for (var i = 0; i < trechos.length; i++){
    var t = trechos[i].match(/[\p{L}\p{N}]+/gu) || [];
    for (var v = 0; v < t.length; v++) if (/^coment(a|e|ar|em)$/i.test(t[v])){
      var p = t.slice(v + 1, v + 6).filter(function(x){ return x.length >= 3 && x === x.toUpperCase() && x !== x.toLowerCase(); })[0];
      if (p) return p;
    }
  }
  return "";
}
function chavePalavra(p){ return String(p || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase(); }
function poeEstilo(){
  if (document.getElementById("c10-estilo")) return;
  var st = document.createElement("style"); st.id = "c10-estilo"; st.textContent = CSS;
  document.head.appendChild(st);
}

var atual = null; /* {container, perfil, raiz, api} */
function abrir(container, opcoes){
  if (!container) throw new Error("Conteudo10x: container ausente");
  var cfg = configura(opcoes);
  if (atual && atual.container === container && atual.perfil === cfg.perfil && container.contains(atual.raiz)){ atual.api.atualizar(); return atual.api; }
  if (atual){ try { atual.api.destruir(); } catch(e){ console.error("[conteudo10x]", e); } if (atual.raiz.parentNode) atual.raiz.parentNode.removeChild(atual.raiz); atual = null; }
  poeEstilo();
  var raiz = document.createElement("div");
  raiz.id = "c10-raiz"; raiz.setAttribute("data-perfil", cfg.perfil);
  raiz.innerHTML = HTML;
  var tit = String(cfg.titulo || "Conteúdo 10x"), i10 = tit.indexOf("10x");
  raiz.querySelector("#c10-titulo").innerHTML = i10 < 0 ? escHtml(tit) : escHtml(tit.slice(0, i10)) + "<span>10x</span>" + escHtml(tit.slice(i10 + 3));
  container.textContent = "";
  container.appendChild(raiz);
  var api = montar(raiz, cfg);
  atual = {container: container, perfil: cfg.perfil, raiz: raiz, api: api};
  api.atualizar();
  return api;
}
window.Conteudo10x = {abrir: abrir};
window.Conteudo10x.palavraDaLegenda = palavraDaLegenda; /* para o teste */

/* Código da aba Direct (direct-ui.js), carregado uma vez por página, na 1ª abertura da aba. */
var DIRECT_LIB = null;
function carregaDirect(base){
  if (window.DirectBot) return Promise.resolve(window.DirectBot);
  if (!DIRECT_LIB) DIRECT_LIB = new Promise(function(ok, falha){
    var s = document.createElement("script"); s.src = base + "/redes/direct/ui.js";
    function falhou(){ DIRECT_LIB = null; s.remove(); falha(new Error("não consegui carregar o Direct")); }
    s.onload = function(){ if (window.DirectBot) ok(window.DirectBot); else falhou(); };
    s.onerror = falhou;
    document.head.appendChild(s);
  });
  return DIRECT_LIB;
}

/* ══ A tela (mesmo código para os dois perfis) ══ */
function montar(raiz, cfg){
var OUVINTES = [];
function ouvir(alvo, tipo, fn){ alvo.addEventListener(tipo, fn); OUVINTES.push([alvo, tipo, fn]); }
var BASE = String(cfg.proxy || PROXY_PADRAO).replace(/\/+$/, "");
var PERFIL = cfg.perfil;
var DISP = DISP_DADOS;
var DISP_MAP = {}; DISP.forEach(function(d){ DISP_MAP[d[0]] = d; });
var FRENTES = cfg.frentes;
var COR = cfg.cores;
/* Listas de status ficam na ordem do fluxo (agendado → postado), não em ordem alfabética:
   é a sequência de trabalho, e a página original já usava essa ordem. */
var ST_DIA = ["Agendado","Roteirizado","Gravado","Postado","Pulado"];
var ST_IDEIA = ["Banco","Agendada","Postada","Arquivada"];
var DOW = ["Dom","Seg","Ter","Qua","Qui","Sex","Sáb"];
var ST_FEED = ["Roteirizado","Gravado","Editado","Pronto","Agendado","Postado","Pulado"];
var FORMATOS_IDEIA = ["Carrossel","Reels","Story"];
var DIAS_FEED = cfg.diasFeed; /* dias da semana do feed (0 = domingo) */
var MODOS = cfg.modos, VISTAS = cfg.vistas;
/* O perfil cdv guarda a preferência na chave de sempre; outro perfil ganha a dele. */
var MODO_KEY = PERFIL === "cdv" ? "conteudo10x.modoCal" : "conteudo10x." + PERFIL + ".modoCal";
var VAZIO_TOTAL = cfg.importar ? "Ainda não há dados aqui. Use Importar da página antiga, no fim desta tela." : "Ainda não há dados aqui. Peça ao Claude para montar o calendário do feed.";
var ASSET_RE = /^[a-f0-9]{16,64}$/;
/* sel = dia escolhido (AAAA-MM-DD); postSel = id do post do feed mostrado no detalhe (pode ter sufixo). */
var db = null, dias = [], ideias = [], feed = [], anuncios = [], sel = null, postSel = null, pendente = false, abertos = {}, abaDia = null, vista = "calendario";
var modoCal = (function(){ try { var m = localStorage.getItem(MODO_KEY); return MODOS.indexOf(m) >= 0 ? m : cfg.modoPadrao; } catch(e){ return cfg.modoPadrao; } })();
/* proximas = da semana atual (inteira) em diante; passadas = semanas que já terminaram. Não fica salvo: a tela abre sempre em Próximas. */
var periodoCal = "proximas";

function el(id){ return document.getElementById("c10-" + id); }
/* O detalhe do dia é um nó só, que muda de lugar (fica logo abaixo da semana do dia escolhido) e
   nunca sai do DOM num re-render: ele tem campos com foco. fechado = o dia escolhido está recolhido. */
var DET = el("detalhe"), fechado = false;
function h(tag, attrs){
  var e = document.createElement(tag), i, k;
  if (attrs) for (k in attrs){
    if (attrs[k] == null || attrs[k] === false) continue;
    if (k === "text") e.textContent = attrs[k];
    else if (k.slice(0,2) === "on") e.addEventListener(k.slice(2), attrs[k]);
    else if (k === "style") e.style.cssText = attrs[k];
    else e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
  }
  for (i = 2; i < arguments.length; i++){ var c = arguments[i]; if (c == null) continue; e.append(c); }
  return e;
}
function dt(id){ var p = String(id).split("-"); return new Date(+p[0], +p[1]-1, +p[2]); }
function ddmm(id){ var p = String(id).split("-"); return p[2] + "/" + p[1]; }
/* Dia de hoje em America/Sao_Paulo (-03:00 fixo), regra dos projetos. */
function hojeId(){ var d = new Date(Date.now() - 3*3600*1000); return d.getUTCFullYear() + "-" + String(d.getUTCMonth()+1).padStart(2,"0") + "-" + String(d.getUTCDate()).padStart(2,"0"); }
function segunda(id){ var d = dt(id); d.setDate(d.getDate() - ((d.getDay()+6)%7)); return d.getTime(); }
function aviso(t){ var a = el("aviso"); a.hidden = !t; a.textContent = t || ""; }
function opts(selEl, lista, atual, primeiro){
  selEl.textContent = "";
  if (primeiro != null) selEl.append(h("option",{value:"",text:primeiro}));
  lista.forEach(function(v){ selEl.append(h("option",{value:v,text:v,selected:v===atual})); });
}
function gravar(p){ return p.catch(function(e){ aviso("Não consegui salvar essa alteração" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo em instantes."); }); }

/* ---------- camada de dados: mesma forma da API do banco do artifact, sobre /redes/* ---------- */
var COLS = {}, iniciado = false, semChaveAtiva = false, timerDemora = null;
function colEstado(c){ return COLS[c] || (COLS[c] = {fns:[], docs:[], assin:null, carregada:false}); }
function erroDe(msg, status){ var e = new Error(msg || "erro"); e.code = msg || "erro"; if (status) e.status = status; return e; }
/* Toda chamada a /redes/* leva o perfil (cdv | tica): é ele que escolhe a pasta dos dados no proxy. */
function comPerfil(caminho){ return caminho + (caminho.indexOf("?") >= 0 ? "&" : "?") + "perfil=" + encodeURIComponent(PERFIL); }
/* Cabeçalhos extras do painel (os dois painéis já mandam a autenticação pelo próprio fetch). */
function cabecalhos(){ var x = {}; try { x = Object.assign({}, typeof cfg.cabecalhos === "function" ? cfg.cabecalhos() : (cfg.cabecalhos || {})); } catch(e){} return x; }
function pedir(metodo, caminho, corpo){
  var op = {method: metodo, headers: cabecalhos()};
  if (corpo !== undefined){ op.headers["Content-Type"] = "application/json"; op.body = JSON.stringify(Object.assign({perfil: PERFIL}, corpo)); }
  return fetch(BASE + comPerfil(caminho), op).then(function(r){
    if (r.status === 401 || r.status === 403) throw erroDe("sem acesso", r.status);
    return r.json().catch(function(){ return null; }).then(function(j){
      if (!j) throw erroDe("HTTP " + r.status, r.status);
      if (j.ok === false || !r.ok) throw erroDe(j.erro || ("HTTP " + r.status), r.status);
      return j;
    });
  }, function(){ throw erroDe("sem conexão", 0); });
}
function carregar(col){
  var st = colEstado(col);
  return pedir("GET", "/redes/colecao/" + col).then(function(j){
    var docs = (Array.isArray(j.docs) ? j.docs : []).filter(function(d){ return d && d.id != null && d.data && typeof d.data === "object" && !Array.isArray(d.data); });
    var assin = JSON.stringify(docs.map(function(d){ return [d.id, d.sha || d.data]; }));
    st.docs = docs;
    if (st.carregada && assin === st.assin) return; /* nada mudou: não redesenha */
    st.carregada = true; st.assin = assin;
    var snap = {metadata:{fromCache:false}, docs: docs.map(function(d){ return {id: String(d.id), data: function(){ return d.data; }}; })};
    st.fns.forEach(function(f){ try { f[0](snap); } catch(e){ console.error("[conteudo10x]", e); } });
  }, function(e){
    if (e.status === 401 || e.status === 403){ semChave(); return; }
    st.fns.forEach(function(f){ if (f[1]) try { f[1](e); } catch(x){ console.error("[conteudo10x]", x); } });
  });
}
function recarregarTudo(){ return Promise.all(["dias","feed","ideias"].concat(VISTAS.indexOf("anuncios") >= 0 ? ["anuncios"] : []).map(carregar)); }
function recarregarLogo(col){ carregar(col); }
function docAtual(col, id){ var d = colEstado(col).docs.filter(function(x){ return String(x.id) === String(id); })[0]; return d ? d.data : null; }
function objPuro(v){ return v && typeof v === "object" && !Array.isArray(v); }
var dbApi = {
  collection: function(c){
    return {
      onSnapshot: function(fn, err){ colEstado(c).fns.push([fn, err]); return function(){}; },
      add: function(data){ return pedir("POST", "/redes/doc/novo", {col:c, data:data}).then(function(j){ recarregarLogo(c); return {id: j.id}; }); }
    };
  },
  doc: function(caminho){
    var i = String(caminho).indexOf("/"), c = caminho.slice(0, i), id = caminho.slice(i + 1);
    return {
      /* O proxy faz merge raso. Campo que é objeto (ex.: feito: {3: true}) é mesclado aqui com o
         valor atual, como o banco do artifact fazia; null remove o campo. */
      update: function(campos){
        var atual = docAtual(c, id) || {}, x = {};
        Object.keys(campos).forEach(function(k){ x[k] = (objPuro(campos[k]) && objPuro(atual[k])) ? Object.assign({}, atual[k], campos[k]) : campos[k]; });
        return pedir("POST", "/redes/doc/atualizar", {col:c, id:id, campos:x}).then(function(j){ recarregarLogo(c); return j; });
      },
      set: function(data){ return pedir("POST", "/redes/doc/salvar", {col:c, id:id, data:data}).then(function(j){ recarregarLogo(c); return j; }); },
      get: function(){ var d = docAtual(c, id); return Promise.resolve({id:id, exists: !!d, data: function(){ return d; }}); }
    };
  }
};

/* ---------- imagens pelo proxy (o <img> não manda a chave) ---------- */
var IMG_URL = new Map(), IMG_BLOB = new Map();
function blobConteudo(id){
  if (!IMG_BLOB.has(id)){
    var p = fetch(BASE + comPerfil("/redes/img/" + id), {headers: cabecalhos()}).then(function(r){ if (!r.ok) throw new Error("HTTP " + r.status); return r.blob(); });
    p.catch(function(){ IMG_BLOB.delete(id); IMG_URL.delete(id); });
    IMG_BLOB.set(id, p);
  }
  return IMG_BLOB.get(id);
}
function imgConteudo(id){
  if (!IMG_URL.has(id)) IMG_URL.set(id, blobConteudo(id).then(function(b){ return URL.createObjectURL(b); }));
  return IMG_URL.get(id);
}
function poeImg(img){
  var id = img.getAttribute("data-redes-img");
  imgConteudo(id).then(function(u){ img.src = u; }, function(){ if (img.parentNode) img.parentNode.classList.add("c10-img-falhou"); });
}
var imgObs = ("IntersectionObserver" in window) ? new IntersectionObserver(function(ents){
  ents.forEach(function(en){ if (en.isIntersecting){ imgObs.unobserve(en.target); poeImg(en.target); } });
}, {rootMargin: "300px"}) : null;
function imgEl(id){ return h("img",{"data-redes-img":id,alt:""}); }
function lazyImgs(){
  document.querySelectorAll("#c10-raiz img[data-redes-img]:not([data-obs])").forEach(function(img){
    img.setAttribute("data-obs", "1");
    if (imgObs) imgObs.observe(img); else poeImg(img);
  });
}

/* ---------- sub-abas (estado interno: o #aba do endereço é do gestor) ---------- */
function mostraVista(v){
  if (VISTAS.indexOf(v) < 0) v = "calendario";
  vista = v;
  ["calendario","quadro","producao","anuncios","ideias","direct","dispositivos"].forEach(function(n){ el("v-" + n).hidden = n !== v; });
  document.querySelectorAll("#c10-raiz [data-c10-view]").forEach(function(b){ var on = b.getAttribute("data-c10-view") === v; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current"); });
  if (v === "quadro") renderQuadro();
  if (v === "direct") abreDirect();
}
document.querySelectorAll("#c10-raiz [data-c10-view]").forEach(function(b){ if (VISTAS.indexOf(b.getAttribute("data-c10-view")) < 0) b.hidden = true; b.addEventListener("click", function(){ mostraVista(b.getAttribute("data-c10-view")); }); });
mostraVista("calendario");

/* ---------- calendário ---------- */
function feitos(d){ var f = d.feito || {}, n = 0; (d.stories||[]).forEach(function(_, i){ if (f[i+1]) n++; }); return n; }
var ID_RE = /^\d{4}-\d{2}-\d{2}$/;
function diaDe(id){ return dias.filter(function(x){ return x.id === id; })[0] || null; }
/* Posts do feed: o 1º do dia tem o id AAAA-MM-DD; os seguintes, AAAA-MM-DD-2 a AAAA-MM-DD-99. O id
   completo identifica o documento; para data (prazo, hoje, semana) usar sempre diaPost(id). */
var FEED_RE = /^(\d{4}-\d{2}-\d{2})(?:-([2-9]|[1-9]\d))?$/;
function diaPost(id){ var m = FEED_RE.exec(String(id)); return m ? m[1] : ""; }
function ordPost(id){ var m = FEED_RE.exec(String(id)); return m && m[2] ? +m[2] : 1; }
function horaPost(p){ var t = String(p.horario || ""); return /^\d{2}:\d{2}$/.test(t) ? t : ""; }
/* Data, depois horário (sem horário vai para o fim do dia), depois o número do post. */
function comparaPosts(a, b){
  var x = diaPost(a.id), y = diaPost(b.id), ha = horaPost(a) || "99:99", hb = horaPost(b) || "99:99";
  if (x !== y) return x < y ? -1 : 1;
  if (ha !== hb) return ha < hb ? -1 : 1;
  return ordPost(a.id) - ordPost(b.id);
}
function postsDe(dia){ return feed.filter(function(x){ return !!dia && diaPost(x.id) === dia; }).sort(comparaPosts); }
function maisDias(id, n){ var d = dt(id); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0"); }
function diaDeFeed(id){ return DIAS_FEED.indexOf(dt(id).getDay()) >= 0; }
function vago(id){ return diaDeFeed(id) && id >= hojeId() && !postsDe(id).length; }
function seloFeed(p){ var c = p.formato === "Carrossel" ? "▦ " : "▶ ", n = pendAbertas(p); return c + (p.formato || "Post") + " · " + (p.status || "Roteirizado") + (n ? " · " + n + " pend." : ""); }
/* ---- palavra do direct: cada post precisa de uma só dele ---- */
var PALAVRA = {}, LIVRES = cfg.palavrasLivres.map(chavePalavra), noBot = null; /* PALAVRA: id do post -> palavra; noBot: palavras com regra no Direct (null = não sei) */
function lerPalavras(){ PALAVRA = {}; feed.forEach(function(p){ var w = palavraDaLegenda(p.legenda); if (w && diaPost(p.id)) PALAVRA[p.id] = w; }); }
/* Dias dos outros posts que pedem a mesma palavra. Post pulado não vai ao ar, então não conta. */
function outrosComPalavra(p){
  var k = chavePalavra(PALAVRA[p.id]);
  if (!k || p.status === "Pulado" || LIVRES.indexOf(k) >= 0) return [];
  return feed.filter(function(x){ return x.id !== p.id && x.status !== "Pulado" && chavePalavra(PALAVRA[x.id]) === k; }).map(function(x){ return ddmm(diaPost(x.id)); });
}
function repetida(p){ return p.status !== "Postado" && outrosComPalavra(p).length > 0; }
function linhaPalavra(p){
  var w = PALAVRA[p.id]; if (!w) return null;
  var k = chavePalavra(w), outros = outrosComPalavra(p), falta = noBot && ["Postado","Pulado"].indexOf(p.status) < 0 && LIVRES.indexOf(k) < 0 && noBot.indexOf(k) < 0;
  return h("div",{class:"c10-pal"}, h("p",null, "Palavra do direct: ", h("b",{text:w}), falta ? h("span",{class:"pill",text:"Falta criar no Direct"}) : null),
    outros.length ? h("p",{class:"c10-pal-rep",text:"Também está " + (outros.length > 1 ? "nos posts de " + outros.slice(0, -1).join(", ") + " e " + outros[outros.length - 1] : "no post de " + outros[0]) + ". Cada post precisa de uma palavra só dele."}) : null);
}
/* Uma vez por abertura da tela. Se falhar (bot antigo, sem conexão), só não aparece o "Falta criar". */
function carregarPalavras(){
  if (VISTAS.indexOf("direct") < 0) return;
  pedir("GET", "/redes/direct/palavras?painel=" + PERFIL).then(function(j){
    if (destruida || !Array.isArray(j.palavras)) return;
    noBot = j.palavras.filter(function(x){ return x.regra_id != null; }).map(function(x){ return chavePalavra(x.palavra); });
    renderDetalhe();
  }).catch(function(){});
}
function vazioTotal(){ return ["dias","feed","ideias"].every(function(c){ var s = colEstado(c); return s.carregada && !s.docs.length; }); }
/* Dias com conteúdo de todas as semanas, conforme o filtro Stories / Feed / Ambos. */
function idsTodosDoCalendario(){
  var vistos = {}, ids = [];
  function poe(id){ if (ID_RE.test(id) && !vistos[id]){ vistos[id] = true; ids.push(id); } }
  if (modoCal !== "feed") dias.forEach(function(d){ poe(d.id); });
  if (modoCal !== "stories") feed.forEach(function(p){ poe(diaPost(p.id)); });
  if (modoCal === "feed"){
    var semanas = {}, hoje = hojeId();
    dias.map(function(d){ return d.id; }).concat(feed.map(function(p){ return diaPost(p.id); })).forEach(function(id){ if (ID_RE.test(id)) semanas[segunda(id)] = true; });
    Object.keys(semanas).forEach(function(k){
      var seg = new Date(+k), base = seg.getFullYear() + "-" + String(seg.getMonth()+1).padStart(2,"0") + "-" + String(seg.getDate()).padStart(2,"0");
      DIAS_FEED.forEach(function(dw){ var id = maisDias(base, dw - 1); if (id >= hoje) poe(id); });
    });
  }
  return ids.sort();
}
/* O corte é por semana inteira: a semana atual fica toda em Próximas, com os dias dela que já passaram. */
function periodoDe(id){ return segunda(id) < segunda(hojeId()) ? "passadas" : "proximas"; }
/* Dias que aparecem no calendário: os do filtro, só no período escolhido (Próximas / Passadas). */
function idsDoCalendario(){ return idsTodosDoCalendario().filter(function(id){ return periodoDe(id) === periodoCal; }); }
function contaPassadas(){
  var sem = {};
  idsTodosDoCalendario().forEach(function(id){ if (periodoDe(id) === "passadas") sem[segunda(id)] = true; });
  return Object.keys(sem).length;
}
/* Padrão: o próximo dia a partir de hoje; sem nenhum (sempre o caso em Passadas), o mais recente da lista. */
function escolheSel(){
  var ids = idsDoCalendario();
  if (sel && ids.indexOf(sel) >= 0) return;
  var hoje = hojeId(), prox = ids.filter(function(id){ return id >= hoje; })[0];
  sel = prox || (ids.length ? ids[ids.length-1] : null);
}
function poeModo(m){
  modoCal = m; try { localStorage.setItem(MODO_KEY, m); } catch(e){}
  abaDia = null; postSel = null; escolheSel(); renderSemanas(); renderDetalhe(true);
}
document.querySelectorAll("#c10-raiz .filtro-cal button").forEach(function(b){ if (MODOS.indexOf(b.dataset.modo) < 0) b.remove(); else { b.setAttribute("aria-pressed", String(b.dataset.modo === modoCal)); b.addEventListener("click", function(){ poeModo(b.dataset.modo); }); } });
if (MODOS.length < 2) raiz.querySelector(".filtro-cal").hidden = true;
/* Em Passadas o detalhe começa recolhido, para a lista de semanas aparecer inteira. */
function poePeriodo(p){
  periodoCal = p; abaDia = null; postSel = null; sel = null; abertos = {}; fechado = p === "passadas";
  escolheSel(); renderSemanas(); renderDetalhe(true);
}
document.querySelectorAll("#c10-periodo button").forEach(function(b){ b.addEventListener("click", function(){ poePeriodo(b.dataset.per); }); });
/* Esvazia o calendário sem destruir o detalhe do dia (DET fica dentro de #c10-semanas). */
function limpaSemanas(){
  var box = el("semanas");
  Array.prototype.slice.call(box.childNodes).forEach(function(n){ if (n !== DET) box.removeChild(n); });
  if (DET.parentNode !== box) box.append(DET);
  return box;
}
function botaoDia(id){ return id ? el("semanas").querySelector('.dia[data-id="' + id + '"]') : null; }
/* Rola para a semana do dia escolhido ficar no topo visível (só em clique, nunca em re-render). */
function rolaParaSemana(){
  var b = botaoDia(sel), sem = b && b.closest(".c10-sem");
  if (!sem) return;
  var reduz = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  sem.scrollIntoView({behavior: reduz ? "auto" : "smooth", block: "start"});
}
function escolheDia(id){
  postSel = null;
  if (id === sel && !fechado) fechado = true;
  else { sel = id; fechado = false; abertos = {}; abaDia = null; }
  renderSemanas(); renderDetalhe(true);
  var b = botaoDia(sel); if (b) b.focus({preventScroll: true});
  if (!fechado) rolaParaSemana();
}
function fechaDetalhe(){
  fechado = true; postSel = null; renderSemanas(); renderDetalhe(true);
  var b = botaoDia(sel); if (b) b.focus({preventScroll: true});
}
function renderSemanas(){
  document.querySelectorAll("#c10-raiz .filtro-cal button").forEach(function(b){ b.setAttribute("aria-pressed", String(b.dataset.modo === modoCal)); });
  var nPassadas = contaPassadas();
  el("periodo").hidden = !nPassadas && periodoCal === "proximas";
  document.querySelectorAll("#c10-periodo button").forEach(function(b){
    b.setAttribute("aria-pressed", String(b.dataset.per === periodoCal));
    if (b.dataset.per === "passadas") b.textContent = "Passadas (" + nPassadas + ")";
  });
  /* Guarda a rolagem lateral de cada semana (no celular a linha de dias rola de lado). */
  var rolagem = {};
  el("semanas").querySelectorAll(".dias[data-sem]").forEach(function(r){ rolagem[r.getAttribute("data-sem")] = r.scrollLeft; });
  var box = limpaSemanas();
  var ids = idsDoCalendario();
  if (!ids.length){
    var vazio = modoCal === "feed" ? "Ainda não há posts do feed no calendário. Peça ao Claude para encaixar uma ideia na grade." : "Ainda não há dias roteirizados. Peça ao Claude para montar a próxima semana.";
    if (periodoCal === "passadas") vazio = "Ainda não há semanas passadas.";
    else if (vazioTotal()) vazio = VAZIO_TOTAL;
    else if (nPassadas) vazio = "Não há nada programado daqui para a frente. As semanas anteriores estão em Passadas.";
    DET.textContent = ""; box.insertBefore(h("p",{class:"c10-vazio",text:vazio}), DET); return;
  }
  var hoje = hojeId(), grupos = {}, ordem = [], depois = false;
  ids.forEach(function(id){ var k = segunda(id); if (!grupos[k]){ grupos[k] = []; ordem.push(k); } grupos[k].push(id); });
  if (periodoCal === "passadas") ordem.reverse(); /* da semana mais recente para a mais antiga */
  ordem.forEach(function(k){
    var g = grupos[k], temSel = g.indexOf(sel) >= 0;
    var sem = h("div",{class:"c10-sem" + (temSel && !fechado ? " c10-sem-aberta" : "")}, h("p",{class:"semana",text:"Semana de " + ddmm(g[0]) + " a " + ddmm(g[g.length-1])}));
    var row = h("div",{class:"dias","data-sem":String(k)});
    g.forEach(function(id){
      var d = modoCal === "feed" ? null : diaDe(id), ps = modoCal === "stories" ? [] : postsDe(id), p = ps[0] || null;
      var cor = COR[(d || p || {}).frente] || "var(--line)", aberto = id === sel && !fechado;
      var b = h("button",{type:"button",class:"dia" + (id===hoje?" hoje":""),"data-id":id,"aria-pressed":String(aberto),"aria-expanded":String(aberto),"aria-controls":"c10-detalhe",style:"--fr:" + cor,onclick:function(){ escolheDia(id); }},
        h("b",{text:DOW[dt(id).getDay()] + " " + ddmm(id)}),
        h("span",{class:"c10-nm",text: d ? (d.nome||"") : (p ? (p.titulo || (ps.length > 1 ? "Post sem título" : "")) : "")}));
      if (d){
        var n = (d.stories||[]).length, f = feitos(d), postado = d.status === "Postado";
        b.append(h("span",{class:"st" + (postado?" c10-ok":""),text:postado ? "Postado" : (d.status||"Roteirizado") + (f ? " · " + f + "/" + n : "")}));
      }
      /* Um selo por post. Com 2 ou mais, o selo começa pelo horário e, sem stories no cartão, cada um vem abaixo do seu título. */
      ps.forEach(function(x, i){
        if (i && !d) b.append(h("span",{class:"c10-nm",text:x.titulo || "Post sem título"}));
        b.append(h("span",{class:"fd" + (x.status === "Postado" ? " c10-ok" : ""),text:(ps.length > 1 && horaPost(x) ? horaPost(x) + " · " : "") + seloFeed(x)}));
        if (repetida(x)) b.append(h("span",{class:"fd c10-rep",text:"Palavra repetida"}));
      });
      if (!ps.length && modoCal !== "stories" && vago(id)) b.append(h("span",{class:"fd vago",text:"Feed vago"}));
      row.append(b);
    });
    sem.append(row);
    if (depois) box.append(sem); else box.insertBefore(sem, DET);
    if (temSel) depois = true;
    if (rolagem[String(k)]) row.scrollLeft = rolagem[String(k)];
    else if (temSel && row.scrollWidth > row.clientWidth){ var bs = row.querySelector('.dia[data-id="' + sel + '"]'); if (bs) row.scrollLeft = Math.max(0, bs.offsetLeft - row.offsetLeft - 8); }
  });
}
function partes(t){
  var fala = [], prod = [], emProd = false;
  String(t||"").split("\n").forEach(function(l){
    var s = l.trim();
    if (s.indexOf("//") === 0){ emProd = true; prod.push(s.slice(2).trim()); }
    else if (!s){ emProd = false; fala.push(l); }
    else if (emProd && s.length < 40 && !/[.!…]$/.test(s)) prod.push("· " + s);
    else { emProd = false; fala.push(l); }
  });
  return {fala:fala.join("\n").trim(), prod:prod.join("\n").trim()};
}
function renderDetalhe(forcar){
  var box = DET;
  if (!forcar && box.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)){ pendente = true; return; }
  var foco = focoDetalhe(box);
  pendente = false; box.textContent = "";
  if (fechado || !sel || !ID_RE.test(sel)) return;
  var d = diaDe(sel), ps = postsDe(sel), p = ps.filter(function(x){ return x.id === postSel; })[0] || ps[0] || null;
  if (!abaDia) abaDia = modoCal === "feed" ? "feed" : (d || !p ? "stories" : "feed");
  var temStories = MODOS.indexOf("stories") >= 0 || MODOS.indexOf("ambos") >= 0;
  if (!temStories) abaDia = "feed";
  /* Fixa o post mostrado: se um refresh mudar a ordem do dia, a tela continua no mesmo post. */
  if (abaDia === "feed") postSel = p ? p.id : null;
  var abas = h("div",{class:"abas-dia",role:"tablist","aria-label":"Conteúdo do dia"});
  [["stories","Stories"],["feed","Feed"]].filter(function(a){ return temStories || a[0] === "feed"; }).forEach(function(a){
    abas.append(h("button",{type:"button",role:"tab",id:"c10-tab-" + a[0],"aria-selected":String(abaDia === a[0]),"aria-controls":"c10-d-" + a[0],onclick:function(){ abaDia = a[0]; renderDetalhe(true); }}, a[1] + (a[0] === "feed" && ps.length > 1 ? " (" + ps.length + ")" : "")));
  });
  var corpo = h("div",{id:"c10-d-" + abaDia,role:"tabpanel","aria-labelledby":"c10-tab-" + abaDia});
  var fechar = h("button",{type:"button",class:"c10-btn",text:"Fechar",title:"Fechar o detalhe do dia",onclick:fechaDetalhe});
  box.append(h("div",{class:"c10-det-barra"}, abas, fechar), corpo);
  if (abaDia === "feed"){ if (ps.length > 1) corpo.append(seletorPosts(ps, p)); detalheFeed(corpo, p, sel); }
  else if (d) detalheStories(corpo, d);
  else corpo.append(h("div",{class:"c10-vazio"}, h("b",{text:"Sem sequência de stories neste dia. "}), "Peça ao Claude para roteirizar este dia quando ele estiver chegando."));
  lazyImgs();
  restauraFoco(box, foco);
}
/* Seletor dos posts do dia (só com 2 ou mais). Os botões têm data-foco para não perder o foco num refresh. */
function seletorPosts(ps, atual){
  var box = h("div",{class:"c10-posts",role:"group","aria-label":"Posts do feed neste dia"});
  ps.forEach(function(p, i){
    box.append(h("button",{type:"button","aria-pressed":String(p === atual),"data-foco":"post:" + p.id,title:p.titulo || "Post sem título",onclick:function(){ escolhePost(p.id); }},
      h("b",{text:["Post " + (i+1), horaPost(p), p.formato || "Post"].filter(Boolean).join(" · ")}),
      h("span",{text:p.titulo || "Post sem título"})));
  });
  return box;
}
function escolhePost(id){
  postSel = id; renderDetalhe(true);
  restauraFoco(DET, {k: "post:" + id});
}
/* Campo com data-foco (pendências e seletor de posts) volta a ter o foco e o cursor depois de um redesenho
   forçado (ex.: atualizaDoc salvou outro item enquanto a pessoa digitava neste). */
function focoDetalhe(box){
  var a = document.activeElement;
  if (!a || !box.contains(a) || !a.hasAttribute("data-foco")) return null;
  var f = {k: a.getAttribute("data-foco")};
  if (a.tagName === "TEXTAREA"){ f.s = a.selectionStart; f.e = a.selectionEnd; f.top = a.scrollTop; }
  return f;
}
function restauraFoco(box, f){
  if (!f) return;
  var alvo = null;
  Array.prototype.some.call(box.querySelectorAll("[data-foco]"), function(x){ if (x.getAttribute("data-foco") === f.k){ alvo = x; return true; } return false; });
  if (!alvo || alvo.disabled) return;
  alvo.focus({preventScroll: true});
  if (alvo.tagName === "TEXTAREA" && f.s != null){ try { alvo.setSelectionRange(Math.min(f.s, alvo.value.length), Math.min(f.e, alvo.value.length)); } catch(e){} alvo.scrollTop = f.top || 0; }
}
function detalheStories(box, d){
  var ref = db.doc("dias/" + d.id), cor = COR[d.frente] || "var(--line)";
  box.append(h("div",{class:"c10-topo"}, h("h2",{text:d.nome||""}), h("span",{class:"muted",text:DOW[dt(d.id).getDay()] + ", " + ddmm(d.id)})));
  var meta = h("div",{class:"meta"}, h("span",{class:"pill fr",style:"--fr:"+cor,text:d.frente||""}));
  [d.tipoSeq, d.cadencia ? "Cadência " + String(d.cadencia).toLowerCase() : null, d.tipo, d.tema, d.aparece ? "Aparecer: " + d.aparece : null].forEach(function(v){ if (v) meta.append(h("span",{class:"pill",text:v})); });
  box.append(meta);
  var sts = d.stories || [], todasImg = sts.length > 0 && sts.every(function(s){ return s && ASSET_RE.test(String(s.img||"")); });
  var conv = convencaoPrints(d), lst = listaDia(d);
  var pr = todasImg ? null : prints(d, conv ? function(k){ return "Story " + (k+1); } : null); if (pr) box.append(h("p",{class:"semana",text:"Prints desta sequência"}), pr);

  var st = h("select",{id:"c10-d-status",onchange:function(){ gravar(ref.update({status:st.value})); }}); opts(st, ST_DIA, d.status||"Roteirizado");
  function num(id, campo, rot){
    var inp = h("input",{id:id,type:"number",min:"0",inputmode:"numeric",value:d[campo]==null?"":d[campo],onchange:function(){ var o = {}; o[campo] = inp.value === "" ? null : Math.max(0, Math.round(+inp.value)); gravar(ref.update(o)); }});
    return h("label",null, rot, inp);
  }
  var ret = (d.m1 > 0 && d.m2 != null) ? Math.round(d.m2 / d.m1 * 100) + "%" : "–";
  box.append(h("div",{class:"painel"}, h("label",null,"Status do dia",st), num("c10-d-m1","m1","Views do 1º story"), num("c10-d-m2","m2","Views do último"), num("c10-d-resp","resp","Respostas"),
    h("label",null,"Retenção",h("span",{class:"ret",text:ret}))));

  var ul = h("ol",{class:"stories"}), f = d.feito || {};
  (d.stories||[]).forEach(function(s, i){
    var n = i+1, p = partes(s.texto), info = DISP_MAP[s.disp];
    var li = h("li",{class:"story" + (f[n]?" feito":"")});
    li.append(h("div",{class:"c10-n",text:String(n)}));
    var cab = h("div",{class:"cab"});
    if (info && info[1]) cab.append(h("button",{type:"button",class:"disp","aria-expanded":String(!!abertos[n]),title:"Ver a lógica do dispositivo",text:s.disp,onclick:function(){ abertos[n] = !abertos[n]; renderDetalhe(true); }}));
    else cab.append(h("b",{text:s.disp||""}));
    if (s.cta && s.cta !== "Sem CTA") cab.append(h("span",{class:"pill cta",text:s.cta}));
    if (s.aparece && s.aparece !== "Não") cab.append(h("span",{class:"pill ap",text:s.aparece}));
    cab.append(aeBotaoVideo({col:"dias", id:d.id, n:n, rot:"Story " + n}));
    li.append(cab);
    if (abertos[n] && info) li.append(h("div",{class:"expl",text:info[1] + (info[2] ? "\n\nExemplo: " + info[2] : "")}));
    if (p.fala) li.append(h("p",{class:"txt",text:p.fala}));
    if (p.prod) li.append(h("div",{class:"prod"}, h("strong",{text:"Produção"}), p.prod));
    var imgId = imgDoStory(d, i);
    if (imgId) li.append(h("button",{type:"button",class:"story-img","aria-label":"Ver imagem do story " + n,onclick:function(){ abreLb(imgId, lst.ids, lst.rots); }}, imgEl(imgId)));
    var ac = h("div",{class:"acoes"});
    var ck = h("input",{type:"checkbox",id:"c10-ck-"+n,checked:!!f[n],onchange:function(){ var o = {feito:{}}; o.feito[n] = ck.checked; gravar(ref.update(o)); }});
    ac.append(h("label",{class:"chk",for:"c10-ck-"+n}, ck, "Postado"));
    if (p.fala){ var bt = h("button",{type:"button",class:"c10-btn",text:"Copiar texto",onclick:function(){
      navigator.clipboard.writeText(p.fala).then(function(){ bt.textContent = "Copiado"; setTimeout(function(){ bt.textContent = "Copiar texto"; }, 1500); }, function(){ bt.textContent = "Selecione e copie à mão"; }); }}); ac.append(bt); }
    if (imgId) acoesImagem(ac, {col:"dias", id:d.id, n:n, img:imgId, rot:"Story " + n}, d);
    li.append(ac); ul.append(li);
  });
  if ((d.stories||[]).length) box.append(acoesDia(d));
  if (!(d.stories||[]).length) box.append(h("div",{class:"c10-vazio"}, h("b",{text:"Na fila, ainda sem roteiro. "}), (d.detalhe ? d.detalhe + ". " : "") + "Peça ao Claude para roteirizar este dia quando ele estiver chegando."));
  else box.append(ul);
}
DET.addEventListener("focusout", function(){ setTimeout(function(){ if (pendente) renderDetalhe(); }, 0); });

/* ---------- feed: o post do dia ---------- */
function inline(t){
  var frag = document.createDocumentFragment();
  String(t).split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/).forEach(function(parte){
    if (!parte) return;
    if (/^\*\*[^*]+\*\*$/.test(parte)) frag.append(h("strong",{text:parte.slice(2,-2)}));
    else if (/^`[^`]+`$/.test(parte)) frag.append(h("code",{text:parte.slice(1,-1)}));
    else if (/^\*[^*\s][^*]*\*$/.test(parte)) frag.append(h("em",{text:parte.slice(1,-1)}));
    else frag.append(parte);
  });
  return frag;
}
function celulas(l){ var s = l.trim().replace(/^\|/, "").replace(/\|$/, ""); return s.split("|").map(function(c){ return c.trim(); }); }
/* Markdown simples: títulos, parágrafos, listas, citação, linha e tabela. Tudo montado com textContent. */
function md(texto){
  var box = h("div",{class:"md"}), L = String(texto||"").replace(/\r/g,"").split("\n"), i = 0, m;
  function especial(s){ return !s || /^#{1,6}\s/.test(s) || s.charAt(0) === "|" || /^[-*+]\s+/.test(s) || /^\d+[.)]\s+/.test(s) || /^>/.test(s) || /^(-{3,}|\*{3,})$/.test(s); }
  while (i < L.length){
    var s = L[i].trim();
    if (!s){ i++; continue; }
    if ((m = s.match(/^(#{1,6})\s+(.*)$/))){ box.append(h("h4",null, inline(m[2]))); i++; }
    else if (/^(-{3,}|\*{3,})$/.test(s)){ box.append(h("hr")); i++; }
    else if (s.charAt(0) === "|"){
      var linhas = [];
      while (i < L.length && L[i].trim().charAt(0) === "|"){ linhas.push(L[i].trim()); i++; }
      var sep = function(l){ return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l); };
      var tab = h("table"), cab = linhas.length > 1 && sep(linhas[1]);
      if (cab){ var tr = h("tr"); celulas(linhas[0]).forEach(function(c){ tr.append(h("th",null, inline(c))); }); tab.append(h("thead",null, tr)); linhas = linhas.slice(2); }
      var tb = h("tbody");
      linhas.forEach(function(l){ if (sep(l)) return; var tr = h("tr"); celulas(l).forEach(function(c){ tr.append(h("td",null, inline(c))); }); tb.append(tr); });
      tab.append(tb); box.append(h("div",{class:"tab"}, tab));
    }
    else if (/^[-*+]\s+/.test(s) || /^\d+[.)]\s+/.test(s)){
      var ord = /^\d/.test(s), lista = h(ord ? "ol" : "ul"), re = ord ? /^\d+[.)]\s+/ : /^[-*+]\s+/;
      while (i < L.length && re.test(L[i].trim())){ lista.append(h("li",null, inline(L[i].trim().replace(re, "")))); i++; }
      box.append(lista);
    }
    else if (/^>/.test(s)){
      var q = [];
      while (i < L.length && /^>/.test(L[i].trim())){ q.push(L[i].trim().replace(/^>\s?/, "")); i++; }
      box.append(h("blockquote",null, inline(q.join("\n"))));
    }
    else {
      var par = [];
      while (i < L.length && !especial(L[i].trim())){ par.push(L[i].trim()); i++; }
      box.append(h("p",null, inline(par.join("\n"))));
    }
  }
  return box;
}
function bloco(rot, conteudo, cls){ return h("div",{class:"bloco" + (cls ? " " + cls : "")}, rot ? h("strong",{text:rot}) : null, conteudo); }
function botaoCopiar(rotulo, texto){
  var bt = h("button",{type:"button",class:"c10-btn",text:rotulo,onclick:function(){
    navigator.clipboard.writeText(texto).then(function(){ bt.textContent = "Copiado"; setTimeout(function(){ bt.textContent = rotulo; }, 1500); }, function(){ bt.textContent = "Selecione e copie à mão"; }); }});
  return bt;
}
function imgAsset(id, cls, rotulo, lst){
  if (!ASSET_RE.test(String(id||""))) return null;
  var imgId = String(id);
  return h("button",{type:"button",class:cls,"aria-label":rotulo,onclick:function(){ abreLb(imgId, lst && lst.ids, lst && lst.rots); }}, imgEl(imgId));
}
/* Sequência de imagens do post para o lightbox: capa (se não for também um slide) e slides, sem repetir. */
function listaFeed(p){
  var ids = [], rots = [], sl = Array.isArray(p.slides) ? p.slides : [];
  function poe(id, rot){ id = String(id || ""); if (ASSET_RE.test(id) && ids.indexOf(id) < 0){ ids.push(id); rots.push(rot); } }
  var capa = p.capa && typeof p.capa === "object" ? String(p.capa.img || "") : "";
  if (capa && !sl.some(function(s){ return s && typeof s === "object" && String(s.img || "") === capa; })) poe(capa, "Capa");
  sl.forEach(function(s, i){ if (s && typeof s === "object") poe(s.img, "Slide " + (i+1)); });
  return {ids: ids, rots: rots};
}
function prazoDe(p){
  if (p.formato !== "Reels") return null;
  if (ID_RE.test(String(p.prazoGravacao||""))) return {id:String(p.prazoGravacao), derivado:false};
  var dia = diaPost(p.id);
  return dia ? {id:maisDias(dia, -3), derivado:true} : null;
}
function prazoVencido(p){ var pz = prazoDe(p); return !!(pz && (p.status || "Roteirizado") === "Roteirizado" && pz.id <= hojeId()); }
function lista(itens){ var ul = h("ul"); itens.forEach(function(t){ if (t != null && String(t).trim()) ul.append(h("li",{text:String(t)})); }); return ul; }
/* ---------- pendências do post: trechos entre colchetes e artes a completar ---------- */
/* p.pendencias = [{id, texto, resposta?, anexos?: [idImagem], ok?}]. Cada gravação parte do documento
   atual (docAtual), troca só o item pelo id e manda o array inteiro por atualizaDoc. O texto digitado
   fica em RASC_PEND até ser salvo, para não se perder num redesenho. */
var RASC_PEND = {}, EST_PEND = {}, VOO_PEND = {};
function pendValidas(p){ return p && Array.isArray(p.pendencias) ? p.pendencias.filter(function(x){ return objPuro(x) && x.id != null && String(x.id) !== ""; }) : []; }
function pendAbertas(p){ return pendValidas(p).filter(function(x){ return !x.ok; }).length; }
/* ISO → "DD/MM às HH:MM" no horário de São Paulo (-03:00 fixo). */
function dataHoraSP(iso){
  var t = Date.parse(String(iso || "")); if (isNaN(t)) return null;
  var d = new Date(t - 3*3600*1000), z = function(n){ return String(n).padStart(2,"0"); };
  return z(d.getUTCDate()) + "/" + z(d.getUTCMonth()+1) + " às " + z(d.getUTCHours()) + ":" + z(d.getUTCMinutes());
}
function chavePend(postId, itemId){ return postId + "|" + itemId; }
function noPend(attr, k){ var r = null; Array.prototype.some.call(DET.querySelectorAll("[" + attr + "]"), function(x){ if (x.getAttribute(attr) === k){ r = x; return true; } return false; }); return r; }
function estadoPend(k, t, erro, some){
  if (t) EST_PEND[k] = {t: t, erro: !!erro}; else delete EST_PEND[k];
  var s = noPend("data-pend-msg", k);
  if (s){ s.textContent = t || ""; s.classList.toggle("c10-erro", !!erro); }
  if (some) setTimeout(function(){ if (EST_PEND[k] && EST_PEND[k].t === t) estadoPend(k, ""); }, 2500);
}
/* Grava o item idItem do post, com mexe(cópia do item) aplicado. */
function gravaPend(postId, idItem, mexe){
  var atual = docAtual("feed", postId);
  if (!atual || !Array.isArray(atual.pendencias)) return Promise.reject(erroDe("documento não encontrado"));
  var achou = false;
  var nova = atual.pendencias.map(function(x){
    if (!objPuro(x) || String(x.id) !== String(idItem)) return x;
    achou = true; var c = Object.assign({}, x); mexe(c); return c;
  });
  if (!achou) return Promise.reject(erroDe("pendência não encontrada"));
  return atualizaDoc("feed", postId, {pendencias: nova});
}
function salvaResposta(postId, idItem, valor){
  var k = chavePend(postId, idItem), it = pendValidas(docAtual("feed", postId)).filter(function(x){ return String(x.id) === String(idItem); })[0];
  if (!it) return;
  if (String(it.resposta || "") === valor){ if (RASC_PEND[k] === valor) delete RASC_PEND[k]; return; }
  if (VOO_PEND[k] === valor) return;
  VOO_PEND[k] = valor; estadoPend(k, "Salvando…");
  gravaPend(postId, idItem, function(c){ if (valor) c.resposta = valor; else delete c.resposta; }).then(function(){
    if (VOO_PEND[k] === valor) delete VOO_PEND[k];
    if (RASC_PEND[k] === valor) delete RASC_PEND[k];
    estadoPend(k, "Salvo", false, true);
  }, function(e){
    if (VOO_PEND[k] === valor) delete VOO_PEND[k];
    estadoPend(k, "Não consegui salvar" + (e && e.code ? " (" + e.code + ")" : "") + ". O texto continua aqui: saia do campo para tentar de novo.", true);
  });
}
/* Print do iPhone (HEIC) e outros formatos viram PNG; PNG, JPG, WebP e GIF sobem como vieram. */
function imagemSubivel(f){
  if (/^image\/(png|jpeg|webp|gif)$/.test(f.type)) return Promise.resolve(f);
  return createImageBitmap(f).then(function(bmp){
    var cv = document.createElement("canvas"); cv.width = bmp.width; cv.height = bmp.height;
    cv.getContext("2d").drawImage(bmp, 0, 0); if (bmp.close) bmp.close();
    return canvasBlob(cv, "image/png");
  }, function(){ throw erroDe("formato de imagem não suportado"); });
}
function anexaPend(postId, idItem, arquivos){
  var k = chavePend(postId, idItem), kv = k + "|img";
  var imgs = Array.prototype.filter.call(arquivos || [], function(f){ return f && /^image\//.test(f.type || ""); });
  if (!imgs.length){ estadoPend(k, "Escolha um arquivo de imagem.", true); return; }
  if (VOO_PEND[kv]) return;
  VOO_PEND[kv] = true;
  var ba = noPend("data-pend-anexar", k); if (ba) ba.disabled = true;
  var ids = [], falhas = 0, seq = Promise.resolve();
  imgs.forEach(function(f, i){
    seq = seq.then(function(){
      estadoPend(k, imgs.length > 1 ? "Enviando a imagem " + (i+1) + " de " + imgs.length + "…" : "Enviando a imagem…");
      return imagemSubivel(f).then(function(b){ return sobeImagem(b).then(function(id){ if (ids.indexOf(id) < 0) ids.push(id); IMG_BLOB.set(id, Promise.resolve(b)); }); })
        .catch(function(){ falhas++; });
    });
  });
  seq.then(function(){
    if (!ids.length) throw erroDe(falhas > 1 ? "nenhuma imagem subiu" : "a imagem não subiu");
    estadoPend(k, "Guardando…");
    return gravaPend(postId, idItem, function(c){
      var a = Array.isArray(c.anexos) ? c.anexos.slice() : [];
      ids.forEach(function(id){ if (a.indexOf(id) < 0) a.push(id); });
      c.anexos = a;
    });
  }).then(function(){
    var t = (ids.length > 1 ? ids.length + " imagens anexadas" : "Imagem anexada") + (falhas ? ". " + falhas + (falhas > 1 ? " não subiram" : " não subiu") + ": tente de novo." : "");
    estadoPend(k, t, !!falhas, !falhas);
  }, function(e){
    estadoPend(k, "Não consegui anexar" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo.", true);
  }).then(function(){
    delete VOO_PEND[kv];
    var b2 = noPend("data-pend-anexar", k); if (b2) b2.disabled = false;
  });
}
function removeAnexo(postId, idItem, idImg, bt){
  var k = chavePend(postId, idItem);
  bt.disabled = true; estadoPend(k, "Removendo…");
  gravaPend(postId, idItem, function(c){
    var a = (Array.isArray(c.anexos) ? c.anexos : []).filter(function(x){ return String(x) !== idImg; });
    if (a.length) c.anexos = a; else delete c.anexos;
  }).then(function(){ estadoPend(k, "Anexo removido", false, true); }, function(e){
    bt.disabled = false; estadoPend(k, "Não consegui remover" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo.", true);
  });
}
function marcaResolvida(postId, idItem, ok, ck){
  var k = chavePend(postId, idItem);
  gravaPend(postId, idItem, function(c){ if (ok) c.ok = true; else delete c.ok; }).then(function(){ estadoPend(k, ok ? "Marcada como resolvida" : "Reaberta", false, true); }, function(e){
    ck.checked = !ok; estadoPend(k, "Não consegui salvar" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo.", true);
  });
}
function pedeRegerar(postId, bt, pedir){
  bt.disabled = true; bt.textContent = pedir ? "Pedindo…" : "Cancelando…";
  atualizaDoc("feed", postId, {regerar: pedir ? {pedidoEm: new Date().toISOString()} : null}).catch(function(e){
    bt.disabled = false; bt.textContent = pedir ? "Pedir para regerar as imagens" : "Cancelar pedido";
    aviso("Não consegui " + (pedir ? "registrar o pedido" : "cancelar o pedido") + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo em instantes.");
  });
}
/* Texto com os trechos entre colchetes (o que ainda falta preencher) destacados em <mark>. Só nós de texto. */
function comColchetes(texto){
  var t = String(texto == null ? "" : texto), fr = document.createDocumentFragment(), re = /\[[^\[\]]*\]/g, ult = 0, m;
  while ((m = re.exec(t))){
    if (m.index > ult) fr.append(document.createTextNode(t.slice(ult, m.index)));
    fr.append(h("mark",{class:"c10-falta",text:m[0]}));
    ult = m.index + m[0].length;
  }
  if (ult < t.length) fr.append(document.createTextNode(t.slice(ult)));
  return fr;
}
/* Partes do post a que a pendência se refere, pelo começo do texto (antes do primeiro ":").
   Ex.: "Slides 3 e 7, legenda e primeiro comentário", "Slides 4 a 8", "Slide 9 (nota)", "Foto da capa".
   Devolve [{tipo:"slide", n, capa?}, {tipo:"legenda"}, {tipo:"pc"}]; sem referência reconhecida, []. */
function refsPend(texto){
  var t = String(texto || ""), i = t.indexOf(":"), r = [], ns = [];
  if (i < 1 || i > 100) return r;
  var pre = t.slice(0, i).toLowerCase().replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  var capa = /^(foto d[ae] )?capa\b/.test(pre);
  var m = pre.match(/\bslides? (\d+(?: ?(?:,|e|a) ?\d+)*)/);
  if (m){
    var tk = m[1].match(/\d+|\ba\b/g) || [];
    tk.forEach(function(x, j){
      if (x === "a"){ var a = +tk[j-1], b = +tk[j+1]; if (a && b && b > a && b - a <= 30) for (var n = a + 1; n < b; n++) ns.push(n); }
      else if (+x > 0) ns.push(+x);
    });
  }
  if (capa) r.push({tipo:"slide", n:1, capa:true});
  ns.sort(function(a, b){ return a - b; }).forEach(function(n){ if (!r.some(function(x){ return x.tipo === "slide" && x.n === n; })) r.push({tipo:"slide", n:n}); });
  if (/\blegenda\b/.test(pre)) r.push({tipo:"legenda"});
  if (/\bprimeiro coment/.test(pre)) r.push({tipo:"pc"});
  return r;
}
/* Trecho de legenda/comentário para o contexto: inteiro se curto; se longo, só os parágrafos com colchetes;
   sem colchete nenhum, o começo com reticências. */
function trechoPend(v){
  if (v.length <= 500) return {ps:[v], parcial:""};
  var pars = v.split(/\n\s*\n/);
  if (pars.length < 2) pars = v.split("\n");
  var com = pars.filter(function(x){ return /\[[^\[\]]*\]/.test(x); });
  if (com.length) return {ps:com, parcial:"trechos com pendência"};
  var c = v.slice(0, 300), sp = c.lastIndexOf(" ");
  return {ps:[(sp > 200 ? c.slice(0, sp) : c).replace(/[\s,.;:]+$/, "") + "…"], parcial:"começo"};
}
/* Onde cada pendência aparece no detalhe do post: no cartão do primeiro slide que ela cita ("Capa" e
   "Foto da capa" = slide 1), senão na legenda, senão no primeiro comentário; sem referência reconhecida
   (ex.: "Antes de postar", "Conta"), em "Antes de publicar". nCards = slides do post (ou 1, se só há capa).
   Cada item leva as outras partes citadas em "outros", para a linha "Vale também para". */
function lugaresPend(p, nCards){
  var temLeg = !!String(p.legenda || "").trim(), temPc = !!String(p.primeiroComentario || "").trim();
  var res = {slide:{}, legenda:[], pc:[], antes:[]};
  pendValidas(p).forEach(function(it){
    var r = refsPend(it.texto).filter(function(x){ return x.tipo !== "slide" || x.n <= nCards; }), lugar = null;
    r.some(function(x){ if (x.tipo === "slide"){ lugar = x; return true; } return false; });
    if (!lugar && temLeg) r.some(function(x){ if (x.tipo === "legenda"){ lugar = x; return true; } return false; });
    if (!lugar && temPc) r.some(function(x){ if (x.tipo === "pc"){ lugar = x; return true; } return false; });
    var outros = r.filter(function(x){ return x !== lugar; }), ent = {it: it, outros: outros};
    if (!lugar) res.antes.push(ent);
    else if (lugar.tipo === "slide") (res.slide[lugar.n] = res.slide[lugar.n] || []).push(ent);
    else res[lugar.tipo].push(ent);
  });
  return res;
}
/* Trecho atual da legenda e/ou do primeiro comentário citados por uma pendência que mora em outro lugar. */
function trechosPend(p, outros){
  var box = null;
  outros.forEach(function(r){
    if (r.tipo !== "legenda" && r.tipo !== "pc") return;
    var v = String((r.tipo === "legenda" ? p.legenda : p.primeiroComentario) || "");
    if (!v.trim()) return;
    var tr = trechoPend(v), cx = h("div",{class:"c10-pend-ptxt"}, h("span",{class:"c10-pend-prot",text:(r.tipo === "legenda" ? "Legenda" : "Primeiro comentário") + (tr.parcial ? " (" + tr.parcial + ")" : "")}));
    tr.ps.forEach(function(x){ cx.append(h("p",{class:"txt"}, comColchetes(x))); });
    if (!box) box = h("div",{class:"c10-pend-ctx"});
    box.append(cx);
  });
  return box;
}
/* Id de DOM estável a partir do id da pendência (não do índice), único por post. */
function domPend(idItem){ return "c10-pend-" + String(idItem).replace(/[^A-Za-z0-9-]/g, function(c){ return "_" + c.charCodeAt(0).toString(16) + "_"; }); }
function itemPend(p, ent){
  var it = ent.it, k = chavePend(p.id, it.id), fid = domPend(it.id);
  var li = h("li",{class:"c10-pend-item" + (it.ok ? " c10-pend-ok" : "")});
  li.append(h("p",{class:"c10-pend-txt",id:fid + "-t",text:String(it.texto || "")}));
  var tb = ent.outros.map(function(r){ return r.tipo === "slide" ? "slide " + r.n : (r.tipo === "legenda" ? "legenda" : "primeiro comentário"); });
  if (tb.length) li.append(h("p",{class:"c10-pend-tb",text:"Vale também para: " + tb.join(", ")}));
  var ctx = trechosPend(p, ent.outros); if (ctx) li.append(ctx);
  var ta = h("textarea",{id:fid + "-r",rows:"3","data-foco":"pend-r:" + k,"aria-describedby":fid + "-t",placeholder:"Escreva a resposta. Para anexar um print, cole aqui com Ctrl+V."});
  ta.value = RASC_PEND[k] != null ? RASC_PEND[k] : String(it.resposta || "");
  ta.addEventListener("input", function(){ RASC_PEND[k] = ta.value; if (EST_PEND[k] && EST_PEND[k].t === "Salvo") estadoPend(k, ""); });
  function salva(){ salvaResposta(p.id, it.id, ta.value); }
  ta.addEventListener("change", salva); ta.addEventListener("blur", salva);
  ta.addEventListener("paste", function(e){
    var fs = e.clipboardData && e.clipboardData.files ? Array.prototype.filter.call(e.clipboardData.files, function(f){ return /^image\//.test(f.type || ""); }) : [];
    if (!fs.length) return;
    e.preventDefault(); anexaPend(p.id, it.id, fs);
  });
  li.append(h("label",{class:"c10-pend-rot",for:fid + "-r",text:"Sua resposta"}), ta);
  var anexos = Array.isArray(it.anexos) ? it.anexos.map(String).filter(function(x){ return ASSET_RE.test(x); }) : [];
  if (anexos.length){
    var rots = anexos.map(function(_, j){ return "Anexo " + (j+1); }), gal = h("ul",{class:"c10-pend-anexos"});
    anexos.forEach(function(aid, j){
      var bx = h("button",{type:"button",class:"c10-pend-tira","data-foco":"pend-x:" + k + ":" + aid,"aria-label":"Remover o anexo " + (j+1),title:"Remover o anexo",text:"×"});
      bx.addEventListener("click", function(){ removeAnexo(p.id, it.id, aid, bx); });
      gal.append(h("li",null, h("button",{type:"button",class:"c10-pend-mini","aria-label":"Ver o anexo " + (j+1),onclick:function(){ abreLb(aid, anexos, rots); }}, imgEl(aid)), bx));
    });
    li.append(gal);
  }
  var arq = h("input",{type:"file",accept:"image/*",multiple:true,hidden:true,"aria-hidden":"true",tabindex:"-1"});
  arq.addEventListener("change", function(){ var fs = Array.prototype.slice.call(arq.files || []); arq.value = ""; if (fs.length) anexaPend(p.id, it.id, fs); });
  var ba = h("button",{type:"button",class:"c10-btn","data-pend-anexar":k,"data-foco":"pend-a:" + k,disabled:!!VOO_PEND[k + "|img"],text:"Anexar print ou foto",onclick:function(){ arq.click(); }});
  var ck = h("input",{type:"checkbox",id:fid + "-ok","data-foco":"pend-ok:" + k,checked:!!it.ok});
  ck.addEventListener("change", function(){ marcaResolvida(p.id, it.id, ck.checked, ck); });
  var est = EST_PEND[k];
  li.append(h("div",{class:"acoes"}, ba, arq, h("label",{class:"chk",for:fid + "-ok"}, ck, "Resolvida"),
    h("span",{class:"c10-pend-msg" + (est && est.erro ? " c10-erro" : ""),role:"status","data-pend-msg":k,text:est ? est.t : ""})));
  return li;
}
/* Lista de pendências de um lugar (slide, legenda, primeiro comentário), com subtítulo; null se vazia. */
function listaPend(p, ents, titulo){
  if (!ents || !ents.length) return null;
  var ol = h("ol",{class:"c10-pend-lista"});
  ents.forEach(function(e){ ol.append(itemPend(p, e)); });
  return h("div",{class:"c10-pend-local"}, h("h4",{text:titulo + " (" + ents.length + ")"}), ol);
}
/* Linha de situação das pendências e o pedido de regeração das imagens. */
function situacaoPend(p){
  var itens = pendValidas(p);
  if (!itens.length) return null;
  var abertas = itens.filter(function(x){ return !x.ok; }).length;
  var box = h("div",{class:"c10-pend-sit"});
  box.append(h("p",{class:"c10-pend-sit-txt",text:"Pendências: " + abertas + (abertas === 1 ? " aberta" : " abertas") + " de " + itens.length + ". Cada uma aparece junto do slide a que pertence."}));
  var rg = h("div",{class:"c10-pend-regerar"});
  if (objPuro(p.regerar)){
    var quando = dataHoraSP(p.regerar.pedidoEm);
    rg.append(h("p",{class:"c10-pend-pedido",text:"Regeração pedida" + (quando ? " em " + quando : "") + ". Avise o Claude na conversa."}));
    var bc = h("button",{type:"button",class:"c10-btn","data-foco":"pend-regerar:" + p.id,text:"Cancelar pedido"});
    bc.addEventListener("click", function(){ pedeRegerar(p.id, bc, false); });
    rg.append(bc);
  } else {
    var bp = h("button",{type:"button",class:"c10-btn cheio","data-foco":"pend-regerar:" + p.id,text:"Pedir para regerar as imagens"});
    bp.addEventListener("click", function(){ pedeRegerar(p.id, bp, true); });
    rg.append(bp);
  }
  var feito = dataHoraSP(p.regeradoEm);
  if (feito) rg.append(h("p",{class:"muted c10-pend-feito",text:"Imagens regeradas em " + feito}));
  box.append(rg);
  return box;
}
/* Conteúdo da capa no cartão do slide 1 (ou no cartão "Capa" sozinho): código do modelo e pedido da Gem. */
function conteudoCapa(capa){
  if (!capa) return null;
  var gem = !capa.foto ? capa.pedidoGem : null, gemCurto = "", gemCompleto = "";
  if (typeof gem === "string") gemCurto = gem.trim();
  else if (gem && typeof gem === "object"){ gemCurto = String(gem.curto || "").trim(); gemCompleto = String(gem.completo || "").trim(); }
  var blocoGem = null;
  if (gemCurto || gemCompleto){
    blocoGem = h("div",{class:"c10-gem"},
      h("p",{class:"c10-gem-tit",text:"Foto da capa: pedido para a Gem"}),
      h("p",{class:"muted c10-gem-dica",text:"Abra a Gem \"Gerador de capas de IA\", cole o pedido curto e não anexe foto (as de referência já ficam na Gem). Se a Gem pedir mais detalhe, use o prompt completo."}),
      gemCurto ? h("p",{class:"txt",text:gemCurto}) : null,
      gemCurto ? h("div",{class:"acoes"}, botaoCopiar("Copiar pedido curto", gemCurto)) : null,
      gemCompleto ? h("p",{class:"txt muted c10-gem-completo",text:gemCompleto}) : null,
      gemCompleto ? h("div",{class:"acoes"}, botaoCopiar("Copiar prompt completo", gemCompleto)) : null);
  }
  if (!capa.codigo && !blocoGem) return null;
  return h("div",{class:"c10-card-capa"}, capa.codigo ? h("span",{class:"capa-cod",text:"Modelo " + capa.codigo}) : null, blocoGem);
}
/* Cartão de um slide (ou da capa sozinha): imagem à esquerda (acima no celular), texto, ações e pendências. */
function cartaoSlide(o){
  var bt = imgAsset(o.img, "c10-card-img", o.rotImg, o.lst);
  var dir = h("div",{class:"c10-card-dir"});
  if (o.texto != null) dir.append(String(o.texto).trim() ? h("p",{class:"txt"}, comColchetes(String(o.texto))) : h("p",{class:"txt muted",text:"Sem texto neste slide."}));
  if (o.acoes) dir.append(o.acoes);
  if (o.capa) dir.append(o.capa);
  if (o.pend) dir.append(o.pend);
  return h("li",{class:"c10-card","data-card":o.chave},
    h("div",{class:"c10-card-cab"}, o.n ? h("span",{class:"c10-card-n",text:String(o.n)}) : null, h("h3",{text:o.titulo})),
    h("div",{class:"c10-card-corpo" + (bt ? "" : " c10-so-txt")}, bt, dir));
}
function detalheFeed(box, p, id){
  if (!p){
    box.append(h("div",{class:"c10-vazio"}, h("b",{text:"Sem post do feed neste dia. "}),
      diaDeFeed(id) ? "É dia da grade do feed (segunda, quarta e sexta): o lugar está vago. Peça ao Claude para encaixar uma ideia." : "Este dia não está na grade do feed (segunda, quarta e sexta)."));
    return;
  }
  var ref = db.doc("feed/" + p.id), cor = COR[p.frente] || "var(--line)", st0 = p.status || "Roteirizado";
  box.append(h("div",{class:"c10-topo"}, h("h2",{text:p.titulo || "Post do feed"}), h("span",{class:"muted",text:DOW[dt(p.id).getDay()] + ", " + ddmm(p.id)})));
  if (p.gancho) box.append(h("p",{class:"c10-resumo"}, h("strong",{text:"Resumo do post: "}), comColchetes(String(p.gancho))));
  var meta = h("div",{class:"meta"});
  if (p.frente) meta.append(h("span",{class:"pill fr",style:"--fr:"+cor,text:p.frente}));
  [p.formato, p.pilar, st0].forEach(function(v){ if (v) meta.append(h("span",{class:"pill",text:v})); });
  box.append(meta);
  var st = h("select",{id:"c10-f-status",onchange:function(){ gravar(ref.update({status:st.value})); }}); opts(st, ST_FEED, st0);
  var painel = h("div",{class:"painel"}, h("label",null,"Status do post",st));
  var pz = prazoDe(p);
  if (pz){
    var venc = prazoVencido(p);
    painel.append(h("label",null,"Gravar até", h("span",{class:"prazo" + (venc ? " atraso" : ""),text:DOW[dt(pz.id).getDay()] + " " + ddmm(pz.id) + (pz.derivado ? " (D-3)" : "") + (venc ? (pz.id === hojeId() ? " · é hoje" : " · passou") : "")})));
  }
  box.append(painel);
  var pal = linhaPalavra(p); if (pal) box.append(pal);
  var post = h("div",{class:"post c10-post"});
  if (p.formato === "Reels"){
    var reels = h("div",{class:"post"});
    if (p.roteiro) reels.append(bloco("Roteiro (fala)", h("p",{class:"txt",text:String(p.roteiro)})));
    if (p.roteiroEdicao) reels.append(bloco("Roteiro de edição", md(p.roteiroEdicao)));
    if (Array.isArray(p.material) && p.material.length) reels.append(bloco("Material", lista(p.material)));
    if (p.video) reels.append(bloco("Vídeo editado (Mac)", h("p",{class:"txt",text:String(p.video)})));
    if (reels.childNodes.length) box.append(reels);
  }
  var lstF = listaFeed(p);
  if (lstF.ids.length) box.append(h("p",{class:"semana",text:"Imagens do post (" + lstF.ids.length + ")"}),
    faixaImgs(lstF.ids, lstF.rots, function(i){ return "Ver " + (lstF.rots[i] || "imagem " + (i+1)); }, "feed"));
  var sit = situacaoPend(p); if (sit) box.append(sit);
  var capa = p.capa && typeof p.capa === "object" ? p.capa : null, sl = Array.isArray(p.slides) ? p.slides : [];
  var capaImg = capa && ASSET_RE.test(String(capa.img || "")) ? String(capa.img) : "", cxCapa = conteudoCapa(capa);
  var lug = lugaresPend(p, sl.length || (capa ? 1 : 0));
  var cards = h("ol",{class:"c10-cards"});
  if (sl.length){
    sl.forEach(function(s, i){
      s = s && typeof s === "object" ? s : {texto:String(s||"")};
      var n = i + 1, img = ASSET_RE.test(String(s.img || "")) ? String(s.img) : (n === 1 ? capaImg : ""), ac = null;
      if (ASSET_RE.test(String(s.img || ""))){ ac = h("div",{class:"acoes"}); acoesImagem(ac, {col:"feed", id:p.id, n:n, img:String(s.img), rot:"Slide " + n}, p); }
      else if (img){ ac = h("div",{class:"acoes"}); aeBotao(ac, {col:"feed", id:p.id, n:n, img:img, rot:"Capa"}, p); }
      cards.append(cartaoSlide({chave:"slide-" + n, n:n, titulo:n === 1 ? "Slide 1 · Capa" : "Slide " + n, img:img, rotImg:n === 1 ? "Ver a capa (slide 1)" : "Ver o slide " + n, lst:lstF,
        texto:String(s.texto || ""), acoes:ac, capa:n === 1 ? cxCapa : null, pend:listaPend(p, lug.slide[n], "Pendências deste slide")}));
    });
  } else if (capa && (capaImg || cxCapa || lug.slide[1])){
    var acC = null;
    if (capaImg){ acC = h("div",{class:"acoes"}); aeBotao(acC, {col:"feed", id:p.id, n:1, img:capaImg, rot:"Capa"}, p); }
    cards.append(cartaoSlide({chave:"capa", titulo:"Capa", img:capaImg, rotImg:"Ver a capa", lst:lstF, capa:cxCapa, acoes:acC, pend:listaPend(p, lug.slide[1], "Pendências da capa")}));
  }
  if (cards.childNodes.length) post.append(h("div",null, h("p",{class:"semana",text:sl.length ? "Slides (" + sl.length + ")" : "Capa"}), cards));
  if (p.legenda){ var acL = h("div",{class:"acoes",style:"margin-top:8px"}, botaoCopiar("Copiar legenda", String(p.legenda))); post.append(bloco("Legenda", h("div",null, h("p",{class:"txt"}, comColchetes(String(p.legenda))), acL, listaPend(p, lug.legenda, "Pendências da legenda")))); }
  if (p.primeiroComentario) post.append(bloco("Primeiro comentário", h("div",null, h("p",{class:"txt"}, comColchetes(String(p.primeiroComentario))), listaPend(p, lug.pc, "Pendências do primeiro comentário"))));
  if (p.cta) post.append(bloco("Chamada", h("p",{class:"txt",text:String(p.cta)})));
  if (lug.antes.length){
    var olA = h("ol",{class:"c10-pend-lista"});
    lug.antes.forEach(function(e){ olA.append(itemPend(p, e)); });
    post.append(h("div",{class:"c10-antes",role:"group","aria-labelledby":"c10-antes-tit"}, h("h3",{id:"c10-antes-tit",text:"Antes de publicar (" + lug.antes.length + ")"}), olA));
  }
  var datas = [p.waEnviadoEm ? "Enviado ao grupo: " + String(p.waEnviadoEm).slice(0,10).split("-").reverse().join("/") : null, p.agendadoEm ? "Agendado em: " + String(p.agendadoEm).slice(0,10).split("-").reverse().join("/") : null, p.postadoEm ? "Postado em: " + String(p.postadoEm).slice(0,10).split("-").reverse().join("/") : null].filter(Boolean);
  if (p.detalhe || datas.length) post.append(bloco("Observações", h("p",{class:"txt muted",text:[p.detalhe].concat(datas).filter(Boolean).join("\n")})));
  box.append(post);
}

/* ---------- produção do feed e registro de capas ---------- */
function abreNoCalendario(id){ abreDiaNoCalendario(id, "feed"); }
/* Abre o dia no calendário já na aba pedida (stories | feed). id pode ser o de um post do feed (com
   sufixo): abre o dia dele com esse post escolhido. Se o filtro do calendário esconde esse
   tipo, passa para Ambos (ou para o tipo, sem Ambos); se o dia ainda assim não aparece (feed vago só
   aparece no filtro Feed), passa para o filtro do tipo. O período (Próximas / Passadas) segue o dia pedido. */
function abreDiaNoCalendario(id, aba){
  var quer = aba === "stories" ? "stories" : "feed", dia = quer === "feed" ? diaPost(id) : id;
  periodoCal = periodoDe(dia);
  if (modoCal !== "ambos" && modoCal !== quer){
    if (MODOS.indexOf("ambos") >= 0) poeModo("ambos"); else if (MODOS.indexOf(quer) >= 0) poeModo(quer);
  }
  if (idsDoCalendario().indexOf(dia) < 0 && modoCal !== quer && MODOS.indexOf(quer) >= 0) poeModo(quer);
  sel = dia; postSel = quer === "feed" ? id : null; abaDia = quer; abertos = {}; fechado = false;
  mostraVista("calendario"); renderSemanas(); renderDetalhe(true);
  rolaParaSemana();
}
function renderCapas(){
  var box = el("capas"); box.textContent = "";
  box.append(h("h2",{text:"Registro de capas"}));
  var lst = feed.filter(function(p){ return diaPost(p.id) && (p.status === "Agendado" || p.status === "Postado") && p.capa && p.capa.codigo; })
    .sort(function(a,b){ return comparaPosts(b, a); });
  if (!lst.length){ box.append(h("p",{class:"muted",style:"margin:0",text:"Nenhum post agendado ou postado com código de capa ainda."})); return; }
  var l = h("div",{class:"lista"});
  lst.slice(0,4).forEach(function(p){ l.append(h("div",{class:"cod",title:p.titulo||""}, h("b",{text:String(p.capa.codigo)}), ddmm(p.id))); });
  box.append(l);
  var bloq = [];
  lst.forEach(function(p){ var c = String(p.capa.codigo); if (bloq.length < 2 && c !== "X") bloq.push(c); });
  box.append(h("p",{class:"bloq",text: !bloq.length ? "Nenhum modelo bloqueado no próximo post." : (bloq.length === 1 ? "Bloqueada no próximo post: " + bloq[0] : "Bloqueadas no próximo post: " + bloq[0] + " e " + bloq[1])}));
}
function renderProducao(){
  renderCapas();
  var box = el("l-producao"); box.textContent = "";
  if (vazioTotal()){ box.append(h("p",{class:"c10-vazio",text:VAZIO_TOTAL})); return; }
  var hoje = hojeId(), fut = feed.filter(function(p){ return diaPost(p.id) >= hoje; }).sort(comparaPosts);
  if (!fut.length){ box.append(h("p",{class:"c10-vazio",text:"Nenhum post do feed daqui para a frente."})); return; }
  var atrasados = fut.filter(prazoVencido);
  if (atrasados.length) box.append(h("p",{class:"prod-aviso",text:(atrasados.length === 1 ? "1 Reels roteirizado" : atrasados.length + " Reels roteirizados") + " com o prazo de gravação vencido ou vencendo hoje."}));
  var ordem = ST_FEED.slice();
  fut.forEach(function(p){ var s = p.status || "Roteirizado"; if (ordem.indexOf(s) < 0) ordem.push(s); });
  ordem.forEach(function(s){
    var g = fut.filter(function(p){ return (p.status || "Roteirizado") === s; });
    if (!g.length) return;
    var ul = h("ul",{class:"prod-lista"});
    g.forEach(function(p){
      var venc = prazoVencido(p), pz = prazoDe(p);
      var bt = h("button",{type:"button",class:"prod-item" + (venc ? " atraso" : ""),style:"--fr:" + (COR[p.frente]||"var(--line)"),onclick:function(){ abreNoCalendario(p.id); }},
        h("b",{text:DOW[dt(p.id).getDay()] + " " + ddmm(p.id)}),
        h("span",{class:"tt",text:p.titulo || "Post sem título"}),
        h("span",{class:"pill",text:p.formato || "Post"}),
        p.pilar ? h("span",{class:"pill",text:p.pilar}) : null,
        pendAbertas(p) ? h("span",{class:"c10-pend-n",title:"Pendências abertas deste post",text:"· " + pendAbertas(p) + " pend."}) : null,
        venc ? h("span",{class:"c10-alerta",text:"Gravar até " + ddmm(pz.id) + (pz.derivado ? " (D-3)" : "") + (pz.id === hoje ? ": o prazo é hoje" : ": o prazo passou")}) : null);
      ul.append(h("li",null, bt));
    });
    box.append(h("div",{class:"grupo-st"}, h("h2",{text:s + " (" + g.length + ")"}), ul));
  });
}

/* ---------- quadro: em que etapa cada conteúdo está travado ---------- */
/* A etapa é calculada do que já está gravado (status, roteiro, pendências, prints), sem campo novo.
   item = {tipo: "stories" | "feed" | "vago", id, doc}, com id "AAAA-MM-DD"
   (o feed aceita o sufixo dos posts seguintes do dia). Devolve a chave da etapa ou null
   (fora do quadro). Itens de hoje em diante entram todos; os passados só se não foram postados nem
   pulados e são dos últimos 14 dias (o quadro marca Atrasado); Postado só dos últimos 7 dias. */
var ETAPAS = [["definir","Definir conteúdo"],["roteirizar","Roteirizar"],["imagens","Imagens e pendências"],["gravar","Gravar e editar"],["validar","Validar"],["agendar","Agendar"],["agendado","Agendado"],["postado","Postado"]];
var PEDE_IMG_RE = /print|foto|grava[çc][ãa]o|v[íi]deo/i;
/* Stories do dia com print faltando: (a) sem imagem pronta (imgDoStory nulo) e sem print recebido pelo
   "Adicionar print" (imgAnterior[n]), com linha de produção (//) que pede print, foto, gravação ou
   vídeo; ou (b) com imagem pronta que ainda traz o cartão tracejado "AQUI ENTRA". tc(id) diz se a
   imagem tem o cartão: true, false ou undefined (ainda não conferida; aí o story não conta). */
function storiesPedemImg(d, tc){
  tc = tc || temCartao;
  var ia = objPuro(d.imgAnterior) ? d.imgAnterior : {}, n = 0;
  (Array.isArray(d.stories) ? d.stories : []).forEach(function(s, i){
    var img = imgDoStory(d, i);
    if (img){ if (tc(img) === true) n++; return; }
    if (ia[i+1] || ia[String(i+1)]) return;
    var t = String(s && s.texto || "");
    if (t.split("\n").some(function(l){ l = l.trim(); return l.indexOf("//") === 0 && PEDE_IMG_RE.test(l); })) n++;
  });
  return n;
}
/* Cache "a imagem tem o cartão AQUI ENTRA?" por id (hash do conteúdo, imutável): Map + localStorage
   ({id: 0|1}, uma chave por perfil, no máximo CARTAO_MAX entradas, as mais antigas saem primeiro). */
var CARTAO_KEY = "conteudo10x.cartao." + PERFIL, CARTAO_MAX = 2000;
var CARTAO = (function(){
  var m = new Map();
  try { var o = JSON.parse(localStorage.getItem(CARTAO_KEY) || "{}"); if (objPuro(o)) Object.keys(o).forEach(function(k){ if (ASSET_RE.test(k) && (o[k] === 0 || o[k] === 1)) m.set(k, o[k]); }); } catch(e){}
  return m;
})();
function temCartao(id){ return CARTAO.has(id) ? CARTAO.get(id) === 1 : undefined; }
function gravaCartao(id, v){
  CARTAO.delete(id); CARTAO.set(id, v ? 1 : 0);
  while (CARTAO.size > CARTAO_MAX) CARTAO.delete(CARTAO.keys().next().value);
}
function salvaCartoes(){
  var o = {}; CARTAO.forEach(function(v, k){ o[k] = v; });
  try { localStorage.setItem(CARTAO_KEY, JSON.stringify(o)); } catch(e){}
}
function confereCartao(id){
  return blobConteudo(id).then(function(b){ return createImageBitmap(b); }).then(function(bmp){
    var W = bmp.width, H = bmp.height, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    var cx = cv.getContext("2d", {willReadFrequently: true}); cx.drawImage(bmp, 0, 0);
    var px = cx.getImageData(0, 0, W, H).data;
    if (bmp.close) bmp.close();
    return detectaCartao(px, W, H) ? 1 : 0;
  });
}
/* Fila em segundo plano: confere as imagens ainda desconhecidas dos dias de stories Roteirizados que
   estão no quadro, por data, 2 downloads por vez. Só anda com a vista Quadro visível; redesenha o
   quadro a cada 10 resultados e no fim. Erro de download: não grava e não tenta de novo nesta sessão. */
var FILA_C = {pend: [], naFila: new Set(), falhou: new Set(), rodando: 0, feitos: 0, total: 0, desde: 0, timer: null, parada: false};
function quadroVisivel(){ var v = el("v-quadro"); return !FILA_C.parada && vista === "quadro" && !!v && !v.hidden && v.getClientRects().length > 0; }
function avisoFila(){
  var s = el("qd-conf"), f = FILA_C; if (!s) return;
  var ativa = f.total > 0 && (f.pend.length > 0 || f.rodando > 0);
  s.hidden = !ativa;
  s.textContent = ativa ? " Conferindo as imagens dos stories (" + f.feitos + " de " + f.total + ")…" : "";
}
function filaCartoes(){
  var f = FILA_C;
  if (f.parada || !QD_STORIES) return;
  var hoje = hojeId();
  dias.filter(function(d){ return String(d.status || "Roteirizado") === "Roteirizado" && etapaDe({tipo:"stories", id:d.id, doc:d}, hoje, function(){ return undefined; }); })
    .sort(function(a, b){ return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; })
    .forEach(function(d){
      (Array.isArray(d.stories) ? d.stories : []).forEach(function(_, i){
        var id = imgDoStory(d, i);
        if (!id || CARTAO.has(id) || f.naFila.has(id) || f.falhou.has(id)) return;
        f.naFila.add(id); f.pend.push(id); f.total++;
      });
    });
  filaPuxa(); avisoFila();
}
function filaPuxa(){
  var f = FILA_C;
  while (f.rodando < 2 && f.pend.length && quadroVisivel()) filaConfere(f.pend.shift());
}
function filaConfere(id){
  var f = FILA_C; f.rodando++;
  confereCartao(id).then(function(v){ if (!f.parada) gravaCartao(id, v); }, function(){ f.falhou.add(id); }).then(function(){
    f.rodando--; f.naFila.delete(id);
    if (f.parada) return;
    f.feitos++; f.desde++;
    var fim = !f.pend.length && !f.rodando;
    if (fim || f.desde >= 10) filaRedesenha(fim);
    if (fim){ f.feitos = 0; f.total = 0; }
    avisoFila(); filaPuxa();
  });
}
function filaRedesenha(fim){
  var f = FILA_C;
  clearTimeout(f.timer);
  f.timer = setTimeout(function(){
    f.timer = null; f.desde = 0; salvaCartoes();
    if (!f.parada && quadroVisivel()) renderQuadro();
  }, fim ? 0 : 300);
}
function daviAparece(d){
  function sim(v){ v = String(v == null ? "" : v).trim(); return !!v && v !== "Não"; }
  return sim(d.aparece) || (Array.isArray(d.stories) ? d.stories : []).some(function(s){ return s && sim(s.aparece); });
}
function etapaDe(item, hoje, tc){
  hoje = hoje || hojeId();
  var id = String(item && item.id || ""); /* daqui em diante, só a data */
  if (item && item.tipo === "feed") id = diaPost(id);
  if (!ID_RE.test(id)) return null;
  if (item.tipo === "vago") return id >= hoje && id < maisDias(hoje, 21) ? "definir" : null;
  var x = objPuro(item.doc) ? item.doc : {}, st = String(x.status || "Roteirizado"), passado = id < hoje;
  if (st === "Pulado") return null;
  if (st === "Postado") return id >= maisDias(hoje, -7) ? "postado" : null;
  if (passado && id < maisDias(hoje, -14)) return null;
  if (item.tipo === "stories"){
    if (!Array.isArray(x.stories) || !x.stories.length || st === "Agendado") return "roteirizar";
    if (st === "Roteirizado"){
      if (storiesPedemImg(x, tc)) return "imagens";
      return daviAparece(x) ? "gravar" : "validar";
    }
    return "validar"; /* Gravado e status desconhecido */
  }
  if (item.tipo !== "feed") return null;
  var reels = x.formato === "Reels";
  if (st === "Roteirizado"){
    if (x.formato === "Carrossel" && !(Array.isArray(x.slides) && x.slides.length)) return "roteirizar";
    if (reels) return String(x.roteiro || "").trim() ? "gravar" : "roteirizar";
    return pendAbertas(x) > 0 ? "imagens" : "validar";
  }
  if (st === "Gravado") return "gravar";
  if (st === "Editado") return "validar";
  if (st === "Pronto") return "agendar";
  if (st === "Agendado") return "agendado";
  return passado ? null : "validar"; /* status desconhecido (ex.: Newsroom "Não publicado") */
}
var filtroQuadro = "tudo";
var QD_STORIES = MODOS.indexOf("stories") >= 0 || MODOS.indexOf("ambos") >= 0;
(function(){
  var f = el("qd-filtro");
  if (!QD_STORIES){ f.hidden = true; return; }
  f.querySelectorAll("button").forEach(function(b){
    b.setAttribute("aria-pressed", String(b.dataset.qd === filtroQuadro));
    b.addEventListener("click", function(){ filtroQuadro = b.dataset.qd; renderQuadro(); });
  });
})();
function itensDoQuadro(){
  var hoje = hojeId(), itens = [], i, id;
  if (QD_STORIES && filtroQuadro !== "feed") dias.forEach(function(d){ itens.push({tipo:"stories", id:d.id, doc:d}); });
  if (filtroQuadro !== "stories"){
    feed.forEach(function(p){ itens.push({tipo:"feed", id:p.id, doc:p}); });
    for (i = 0; i < 21; i++){ id = maisDias(hoje, i); if (vago(id)) itens.push({tipo:"vago", id:id, doc:null}); }
  }
  itens.forEach(function(it){ it.dia = it.tipo === "feed" ? diaPost(it.id) : it.id; it.etapa = etapaDe(it, hoje); it.atrasado = !!it.etapa && it.etapa !== "postado" && it.dia < hoje; });
  return itens.filter(function(it){ return it.etapa; }).sort(function(a, b){
    return (b.atrasado - a.atrasado) || (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0) || ((a.tipo === "stories" ? 0 : 1) - (b.tipo === "stories" ? 0 : 1)) || (a.tipo === "feed" && b.tipo === "feed" ? comparaPosts(a.doc, b.doc) : 0);
  });
}
function cartaoQuadro(it, nomeEtapa){
  var hoje = hojeId(), x = it.doc || {}, data = DOW[dt(it.dia).getDay()] + " " + ddmm(it.dia);
  var selo = it.tipo === "stories" ? "Stories" : (it.tipo === "vago" ? "Feed" : (x.formato || "Post"));
  var titulo = it.tipo === "vago" ? "Feed vago" : (it.tipo === "stories" ? (x.nome || "Sequência sem nome") : (x.titulo || "Post sem título"));
  var info = h("p",{class:"c10-qd-info"}), partesInfo = [];
  function poe(t, alerta){ partesInfo.push(h("span",{class:alerta ? "c10-qd-alerta" : null,text:t})); }
  if (it.atrasado) poe("Atrasado", true);
  else if (it.dia === hoje) poe("Hoje");
  else if (it.dia === maisDias(hoje, 1)) poe("Amanhã");
  if (it.tipo === "feed" && it.etapa !== "postado"){
    var np = pendAbertas(x);
    if (np) poe(np === 1 ? "1 pendência aberta" : np + " pendências abertas");
    if (repetida(x)) poe("Palavra repetida");
    var pz = prazoDe(x);
    if (pz && x.formato === "Reels" && (x.status || "Roteirizado") === "Roteirizado" && it.etapa === "gravar") poe("Gravar até " + DOW[dt(pz.id).getDay()] + " " + ddmm(pz.id), prazoVencido(x));
  }
  if (it.tipo === "stories" && it.etapa === "imagens"){ var ns = storiesPedemImg(x); poe(ns === 1 ? "1 story com print faltando" : ns + " stories com print faltando"); }
  partesInfo.forEach(function(s, i){ if (i) info.append(" · "); info.append(s); });
  return h("button",{type:"button",class:"c10-qd-card" + (it.atrasado ? " atraso" : ""),"data-id":it.id,"data-tipo":it.tipo,style:"--fr:" + (COR[x.frente] || "var(--line)"),
    "aria-label":data + ", " + titulo + ", " + selo + ", etapa " + nomeEtapa + (it.atrasado ? ", atrasado" : ""),
    onclick:function(){ abreDiaNoCalendario(it.id, it.tipo === "stories" ? "stories" : "feed"); }},
    h("span",{class:"c10-qd-l1"}, h("b",{text:data}), h("span",{class:"pill",text:selo})),
    h("span",{class:"c10-qd-tt",text:titulo}),
    partesInfo.length ? info : null);
}
function renderQuadro(){
  var box = el("quadro");
  el("qd-filtro").querySelectorAll("button").forEach(function(b){ b.setAttribute("aria-pressed", String(b.dataset.qd === filtroQuadro)); });
  if (!colEstado("dias").carregada && !colEstado("feed").carregada) return;
  var rolagem = 0, q = box.querySelector(".c10-qd"); if (q) rolagem = q.scrollLeft;
  box.textContent = "";
  if (vazioTotal()){ box.append(h("p",{class:"c10-vazio",text:VAZIO_TOTAL})); return; }
  var itens = itensDoQuadro(), grade = h("div",{class:"c10-qd"});
  ETAPAS.forEach(function(e){
    var g = itens.filter(function(it){ return it.etapa === e[0]; });
    var col = h("div",{class:"c10-qd-col",role:"group","aria-label":e[1] + " (" + g.length + ")"}, h("h3",null, e[1], h("span",{text:String(g.length)})));
    if (!g.length) col.append(h("p",{class:"c10-qd-nada",text:"Nada aqui."}));
    else { var ul = h("ul",{class:"c10-qd-lista"}); g.forEach(function(it){ ul.append(h("li",null, cartaoQuadro(it, e[1]))); }); col.append(ul); }
    grade.append(col);
  });
  box.append(grade);
  grade.scrollLeft = rolagem;
  filaCartoes();
}

/* ---------- pacote do dia: texto + imagens ---------- */
var CRC_T = (function(){ var t = [], n, c, k; for (n = 0; n < 256; n++){ c = n; for (k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; } return t; })();
function crc32(u8){ var c = 0xFFFFFFFF, i; for (i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function montarZip(arquivos){
  var enc = new TextEncoder(), partes = [], central = [], pos = 0;
  arquivos.forEach(function(a){
    var nome = enc.encode(a.nome), dados = a.dados, crc = crc32(dados);
    var lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, 0, true); lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, dados.length, true); lh.setUint32(22, dados.length, true);
    lh.setUint16(26, nome.length, true); lh.setUint16(28, 0, true);
    partes.push(new Uint8Array(lh.buffer), nome, dados);
    var ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, 0, true); ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, dados.length, true); ch.setUint32(24, dados.length, true);
    ch.setUint16(28, nome.length, true); ch.setUint32(42, pos, true);
    central.push(new Uint8Array(ch.buffer), nome);
    pos += 30 + nome.length + dados.length;
  });
  var tamC = central.reduce(function(s, p){ return s + p.length; }, 0);
  var fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, arquivos.length, true); fim.setUint16(10, arquivos.length, true); fim.setUint32(12, tamC, true); fim.setUint32(16, pos, true);
  return new Blob(partes.concat(central, [new Uint8Array(fim.buffer)]), {type: "application/zip"});
}
/* Download pelo navegador (no artifact era claude.use("downloads")). */
function baixarArquivo(nome, blob){
  var u = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = u; a.download = nome; a.style.display = "none";
  document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(u); a.remove(); }, 1000);
}

function textoSequencia(d){
  var L = [], ids = printIds(d);
  var n = (d.stories||[]).length;
  L.push("Monte uma sequência de " + n + " stories no meu Instagram, na ordem abaixo, e me mostre para eu aprovar antes de publicar. Não publique nada sem a minha confirmação.");
  L.push("");
  L.push("Regras:");
  L.push("- Use o texto de cada story exatamente como está em \"Texto na tela\", sem reescrever.");
  L.push("- Em \"Recurso\" está a figurinha de interação do story (enquete, caixinha de perguntas, reação ou link). Nas enquetes, as opções vêm listadas com um ponto na frente.");
  L.push("- \"Como montar\" são instruções de imagem e montagem. Elas não entram como texto no story.");
  L.push(ids.length ? "- As imagens vão em anexo, com os nomes print-1 a print-" + ids.length + ". Onde a instrução citar um print, use o arquivo de mesmo número." : "- Este dia não tem imagens prontas. Onde a instrução pedir foto ou print, me peça o arquivo.");
  L.push("- Onde aparecer algo entre colchetes, como [destino], me pergunte o que colocar antes de montar.");
  L.push("- Se você não conseguir aplicar algum recurso, me avise em vez de trocar por outro.");
  L.push("");
  L.push("Sequência: " + (d.nome||"") + " (" + DOW[dt(d.id).getDay()] + " " + ddmm(d.id) + "/" + String(d.id).slice(0,4) + ")");
  (d.stories||[]).forEach(function(s, i){
    var p = partes(s.texto);
    L.push(""); L.push("— STORY " + (i+1) + " —");
    L.push("Recurso: " + (s.cta && s.cta !== "Sem CTA" ? s.cta : "nenhum") + (s.aparece && s.aparece !== "Não" ? " · Davi aparece: " + s.aparece : ""));
    if (p.fala){ L.push("Texto na tela:"); L.push(p.fala); }
    if (p.prod){ L.push("Como montar:"); L.push(p.prod); }
  });
  return L.join("\n");
}
function printIds(d){ return Array.isArray(d.prints) ? d.prints.filter(function(p){ return /^[a-f0-9]{16,64}$/.test(String(p)); }) : []; }
function baixarPacote(d, bt, msg){
  var ids = printIds(d), arqs = [{nome: "roteiro.txt", dados: new TextEncoder().encode(textoSequencia(d))}];
  bt.disabled = true; msg.textContent = "Preparando o pacote…";
  var seq = Promise.resolve();
  ids.forEach(function(id, i){ seq = seq.then(function(){ return blobConteudo(id).then(function(b){ return b.arrayBuffer().then(function(ab){ var ext = /jpe?g/.test(b.type) ? "jpg" : (/webp/.test(b.type) ? "webp" : "png"); arqs.push({nome: "print-" + (i+1) + "." + ext, dados: new Uint8Array(ab)}); }); }); }); });
  seq.then(function(){ baixarArquivo("stories-" + d.id + ".zip", montarZip(arqs)); })
    .then(function(){ msg.textContent = "Pacote salvo."; }, function(){ msg.textContent = "Não consegui montar o pacote. Tente de novo."; })
    .then(function(){ bt.disabled = false; });
}
function acoesDia(d){
  var msg = h("span",{class:"muted",role:"status"}), box = h("div",{class:"exportar"});
  var bc = h("button",{type:"button",class:"c10-btn cheio",text:"Copiar para o Muse",onclick:function(){
    navigator.clipboard.writeText(textoSequencia(d)).then(function(){ msg.textContent = "Copiado. Cole na conversa com o Muse e anexe as imagens."; }, function(){ msg.textContent = "Não consegui copiar. Use o botão de baixar."; }); }});
  box.append(bc);
  var bz = h("button",{type:"button",class:"c10-btn",text: printIds(d).length ? "Baixar roteiro e imagens (.zip)" : "Baixar roteiro (.zip)"}); bz.addEventListener("click", function(){ baixarPacote(d, bz, msg); }); box.append(bz);
  box.append(msg); return box;
}

/* ---------- imagem de cada story e editor "Adicionar print" ---------- */
/* Convenção dos dias: os stories não têm img e as imagens prontas ficam em d.prints; quando há uma
   por story (e nenhum story tem img própria), a imagem N é o story N. */
function convencaoPrints(d){
  var sts = Array.isArray(d.stories) ? d.stories : [], pr = Array.isArray(d.prints) ? d.prints : [];
  return sts.length > 0 && pr.length === sts.length && pr.every(function(p){ return ASSET_RE.test(String(p)); }) && !sts.some(function(s){ return s && ASSET_RE.test(String(s.img||"")); });
}
function imgDoStory(d, i){
  var s = (Array.isArray(d.stories) ? d.stories : [])[i];
  if (!s) return null;
  if (ASSET_RE.test(String(s.img||""))) return String(s.img);
  return convencaoPrints(d) ? String(d.prints[i]) : null;
}
function listaDia(d){
  var ids = [], rots = [];
  (d.stories||[]).forEach(function(_, i){ var id = imgDoStory(d, i); if (id && ids.indexOf(id) < 0){ ids.push(id); rots.push("Story " + (i+1)); } });
  return {ids: ids, rots: rots};
}
/* Grava campos já completos (calculados a partir do documento atual), sem a mescla de objetos do
   adaptador: assim dá para tirar uma chave de imgAnterior. Depois aplica no cache local e redesenha. */
function atualizaDoc(col, id, campos){
  return pedir("POST", "/redes/doc/atualizar", {col: col, id: id, campos: campos}).then(function(j){
    var st = colEstado(col), alvo = st.docs.filter(function(x){ return String(x.id) === String(id); })[0];
    var lista = col === "dias" ? dias : feed, item = lista.filter(function(x){ return x.id === String(id); })[0];
    Object.keys(campos).forEach(function(k){
      [alvo && alvo.data, item].forEach(function(o){ if (!o) return; if (campos[k] === null) delete o[k]; else o[k] = campos[k]; });
    });
    renderDetalhe(true);
    recarregarLogo(col);
    return j;
  });
}
function erroMudou(){ var e = new Error("a imagem mudou enquanto você editava"); e.code = "mudou"; return e; }
/* Troca a imagem da posição n (1-based) no documento atual: story com img própria, convenção de
   prints ou slide do feed (e a capa, se era a mesma imagem). antigo confere que nada mudou. */
function camposTroca(atual, alvo, novo, antigo){
  var i = alvo.n - 1, campos = {};
  if (alvo.col === "dias"){
    var sts = Array.isArray(atual.stories) ? atual.stories : [], s = sts[i];
    if (s && ASSET_RE.test(String(s.img||""))){
      if (String(s.img) !== antigo) throw erroMudou();
      campos.stories = sts.map(function(x, k){ return k === i ? Object.assign({}, x, {img: novo}) : x; });
    } else {
      var pr = Array.isArray(atual.prints) ? atual.prints.slice() : [];
      if (String(pr[i]) !== antigo) throw erroMudou();
      pr[i] = novo; campos.prints = pr;
    }
  } else {
    var sl = Array.isArray(atual.slides) ? atual.slides : [], x = sl[i];
    if (!x || typeof x !== "object" || String(x.img||"") !== antigo) throw erroMudou();
    campos.slides = sl.map(function(y, k){ return k === i ? Object.assign({}, y, {img: novo}) : y; });
    if (atual.capa && typeof atual.capa === "object" && String(atual.capa.img||"") === antigo) campos.capa = Object.assign({}, atual.capa, {img: novo});
  }
  return campos;
}
/* Botões "Adicionar print" e "Desfazer troca" na linha de ações de um story/slide com imagem. */
function acoesImagem(ac, alvo, doc){
  var chave = alvo.col + ":" + alvo.id + ":" + alvo.n;
  aeBotao(ac, alvo, doc);
  ac.append(h("button",{type:"button",class:"c10-btn","data-ed":chave,text:"Adicionar print",onclick:function(){ abreEditor(alvo); }}));
  var ant = objPuro(doc.imgAnterior) ? String(doc.imgAnterior[alvo.n] || doc.imgAnterior[String(alvo.n)] || "") : "";
  if (!ASSET_RE.test(ant) || ant === alvo.img) return;
  var bd = h("button",{type:"button",class:"c10-btn",text:"Desfazer troca",title:"Volta a imagem que estava antes do print",onclick:function(){
    var atual = docAtual(alvo.col, alvo.id);
    if (!atual){ aviso("Não achei o documento para desfazer. Atualize a página."); return; }
    var campos;
    try { campos = camposTroca(atual, alvo, ant, alvo.img); } catch(e){ aviso("A imagem mudou desde que a tela foi desenhada. Tente de novo em instantes."); recarregarLogo(alvo.col); return; }
    var resto = Object.assign({}, atual.imgAnterior); delete resto[alvo.n]; delete resto[String(alvo.n)];
    campos.imgAnterior = Object.keys(resto).length ? resto : null;
    bd.disabled = true; bd.textContent = "Desfazendo…";
    atualizaDoc(alvo.col, alvo.id, campos).catch(function(e){ bd.disabled = false; bd.textContent = "Desfazer troca"; aviso("Não consegui desfazer a troca" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo."); });
  }});
  ac.append(bd);
}

/* Detecção do cartão "AQUI ENTRA" na imagem pronta. px = RGBA (getImageData), W×H = tamanho real.
   Devolve {x, y, w, h, raio, fundo:[r,g,b], tipo:"story"|"carrossel"} ou null. */
function medianaCanal(v){ v.sort(function(a,b){ return a - b; }); return v[v.length >> 1]; }
function corMediana(px, W, xs, y){
  var r = [], g = [], b = [], i, o;
  for (i = 0; i < xs.length; i++){ o = (y * W + xs[i]) * 4; r.push(px[o]); g.push(px[o+1]); b.push(px[o+2]); }
  return [medianaCanal(r), medianaCanal(g), medianaCanal(b)];
}
function corMediana2(cores){
  if (!cores.length) return null;
  return [0,1,2].map(function(k){ return medianaCanal(cores.map(function(c){ return c[k]; })); });
}
function distCor(a, b){ return Math.max(Math.abs(a[0]-b[0]), Math.abs(a[1]-b[1]), Math.abs(a[2]-b[2])); }
function pxCor(px, W, x, y){ var o = (y * W + x) * 4; return [px[o], px[o+1], px[o+2]]; }
/* Stories (1080×1920): .ph 860×640 centrado na horizontal (x 110 a 970), y variável, preenchimento
   = fundo com 6% da cor do texto e borda tracejada de 5px. Procura a faixa de linhas em que o miolo
   (x 130 a 950) tem cor uniforme levemente diferente das margens (fundo). */
function detectaStory(px, W, H){
  if (H / W < 1.6 || H / W > 1.9) return null;
  var s = W / 1080, xs = [], xf = [], x, y;
  for (x = Math.round(130*s); x <= Math.round(950*s); x += Math.max(1, Math.round(4*s))) xs.push(x);
  for (x = Math.round(15*s); x <= Math.round(95*s); x += Math.max(1, Math.round(3*s))){ xf.push(x); xf.push(W - 1 - x); }
  var P = [], Q = [], ok = [];
  for (y = 0; y < H; y++){
    P.push(corMediana(px, W, xs, y)); Q.push(corMediana(px, W, xf, y));
    var d = distCor(P[y], Q[y]);
    ok.push(d >= 3 && d <= 45);
  }
  var melhor = null, ini = -1, fimOk = -1;
  function fecha(a, b){
    var len = b - a + 1;
    if (len < 200*s) return;
    var ref = corMediana2(P.slice(a, b + 1));
    while (a < b && distCor(P[a], ref) > 8) a++;
    while (b > a && distCor(P[b], ref) > 8) b--;
    len = b - a + 1;
    if (len < 200*s || len > 1100*s) return;
    /* Borda tracejada à esquerda e à direita: alterna entre a cor da borda e a do miolo. */
    var xe = Math.round(112.5*s), xd = W - 1 - xe, tr = 0, dif = 0, n = 0, ant = null, yy;
    for (yy = a + Math.round(40*s); yy <= b - Math.round(40*s); yy++){
      var c1 = distCor(pxCor(px, W, xe, yy), ref) > 10, c2 = distCor(pxCor(px, W, xd, yy), ref) > 10;
      if (c1) dif++; if (c2) dif++; n += 2;
      if (ant !== null && c1 !== ant) tr++;
      ant = c1;
    }
    var f = n ? dif / n : 0;
    if (f < 0.2 || f > 0.9 || tr < 6) return;
    /* Miolo liso (só o texto do cartão destoa) e margens lisas: descarta foto e degradê. */
    var lisas = 0, linhas = 0, margem = 0, fundoRef = corMediana2(Q.slice(a, b + 1));
    for (yy = a + Math.round(20*s); yy <= b - Math.round(20*s); yy += Math.max(1, Math.round(4*s))){
      var iguais = 0, k, mIg = 0;
      for (k = 0; k < xs.length; k++) if (distCor(pxCor(px, W, xs[k], yy), ref) <= 6) iguais++;
      for (k = 0; k < xf.length; k++) if (distCor(pxCor(px, W, xf[k], yy), fundoRef) <= 6) mIg++;
      linhas++; if (iguais >= 0.5 * xs.length) lisas++; if (mIg >= 0.8 * xf.length) margem++;
    }
    if (!linhas || lisas < 0.7 * linhas || margem < 0.8 * linhas) return;
    if (!melhor || len > melhor.len) melhor = {a:a, b:b, len:len};
  }
  for (y = 0; y < H; y++){
    if (ok[y]){ if (ini < 0) ini = y; fimOk = y; }
    else if (ini >= 0 && y - fimOk > 4){ fecha(ini, fimOk); ini = -1; }
  }
  if (ini >= 0) fecha(ini, fimOk);
  if (!melhor) return null;
  /* Tamanho padrão do gerador: encaixa em 640 quando a faixa tem perto disso. */
  var h = Math.abs(melhor.len - 640*s) <= 40*s ? 640*s : melhor.len + 4*s, yC = (melhor.a + melhor.b) / 2;
  var m60 = Math.round(60*s), fundo = corMediana2(Q.slice(Math.max(0, melhor.a - m60), melhor.a).concat(Q.slice(melhor.b + 1, Math.min(H, melhor.b + 1 + m60)))) || Q[melhor.a];
  return {tipo:"story", x:Math.round(110*s), y:Math.round(yC - h/2), w:Math.round(860*s), h:Math.round(h), raio:Math.round(30*s), fundo:fundo};
}
/* Carrossel (1080×1350, ou 2160×2700 feito em 2x): .ph-print com fundo #e4e7ee e borda tracejada
   de 3px (px de CSS), tamanho e posição variáveis, normalmente numa moldura branca. */
function detectaCarrossel(px, W, H){
  var s = W / 1080, b = Math.max(2, Math.round(4*s)), gw = Math.floor(W / b), gh = Math.floor(H / b);
  var alvo = [228,231,238], tol = 6, grade = new Uint8Array(gw * gh), gx, gy, x, y;
  function casa(x, y){ var o = (y * W + x) * 4; return Math.abs(px[o]-alvo[0]) <= tol && Math.abs(px[o+1]-alvo[1]) <= tol && Math.abs(px[o+2]-alvo[2]) <= tol; }
  for (gy = 0; gy < gh; gy++) for (gx = 0; gx < gw; gx++){
    var c = 0, t = 0;
    for (y = gy*b; y < gy*b + b; y += Math.max(1, b >> 1)) for (x = gx*b; x < gx*b + b; x += Math.max(1, b >> 1)){ t++; if (casa(x, y)) c++; }
    if (c / t >= 0.75) grade[gy*gw + gx] = 1;
  }
  /* Componentes conexos dos blocos; fica com o de maior caixa que pareça um cartão. */
  var visto = new Uint8Array(gw * gh), melhor = null, pilha = [];
  for (var i0 = 0; i0 < gw*gh; i0++){
    if (!grade[i0] || visto[i0]) continue;
    var n = 0, x0 = gw, x1 = -1, y0 = gh, y1 = -1;
    pilha.length = 0; pilha.push(i0); visto[i0] = 1;
    while (pilha.length){
      var i = pilha.pop(), cx = i % gw, cy = (i / gw) | 0; n++;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      if (cx > 0 && grade[i-1] && !visto[i-1]){ visto[i-1] = 1; pilha.push(i-1); }
      if (cx < gw-1 && grade[i+1] && !visto[i+1]){ visto[i+1] = 1; pilha.push(i+1); }
      if (cy > 0 && grade[i-gw] && !visto[i-gw]){ visto[i-gw] = 1; pilha.push(i-gw); }
      if (cy < gh-1 && grade[i+gw] && !visto[i+gw]){ visto[i+gw] = 1; pilha.push(i+gw); }
    }
    var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw * b < 150*s || bh * b < 80*s || n < 0.6 * bw * bh) continue;
    if (!melhor || bw*bh > melhor.area) melhor = {area:bw*bh, x0:x0*b, y0:y0*b, x1:(x1+1)*b, y1:(y1+1)*b};
  }
  if (!melhor) return null;
  /* Refina cada lado no pixel: primeira coluna/linha em que a maioria é a cor do cartão. */
  function fracCol(x, ya, yb){ var c = 0, t = 0; for (var y = ya; y < yb; y += 2){ t++; if (casa(x, y)) c++; } return t ? c / t : 0; }
  function fracLin(y, xa, xb){ var c = 0, t = 0; for (var x = xa; x < xb; x += 2){ t++; if (casa(x, y)) c++; } return t ? c / t : 0; }
  var dy = Math.round((melhor.y1 - melhor.y0) * 0.1), dx = Math.round((melhor.x1 - melhor.x0) * 0.1);
  var L = melhor.x0, R = melhor.x1, T = melhor.y0, B = melhor.y1;
  for (x = Math.max(0, melhor.x0 - 2*b); x < melhor.x0 + 2*b; x++) if (fracCol(x, melhor.y0 + dy, melhor.y1 - dy) > 0.5){ L = x; break; }
  for (x = Math.min(W-1, melhor.x1 + 2*b); x > melhor.x1 - 2*b; x--) if (fracCol(x, melhor.y0 + dy, melhor.y1 - dy) > 0.5){ R = x + 1; break; }
  for (y = Math.max(0, melhor.y0 - 2*b); y < melhor.y0 + 2*b; y++) if (fracLin(y, melhor.x0 + dx, melhor.x1 - dx) > 0.5){ T = y; break; }
  for (y = Math.min(H-1, melhor.y1 + 2*b); y > melhor.y1 - 2*b; y--) if (fracLin(y, melhor.x0 + dx, melhor.x1 - dx) > 0.5){ B = y + 1; break; }
  /* Borda tracejada nos quatro lados, logo fora do preenchimento: cada lado alterna entre traço
     (escuro) e vão. Descarta numeral gigante e outras áreas da mesma cor. */
  var bd = Math.max(1, Math.round(1.5*s)), mg = 4*b;
  function lado(fixo, a, z, vertical){
    if (fixo < 0 || fixo >= (vertical ? W : H)) return false;
    var esc = 0, t = 0, tr = 0, ant = null;
    for (var v = a; v < z; v++){
      var o = vertical ? (v * W + fixo) * 4 : (fixo * W + v) * 4, e = (px[o] + px[o+1] + px[o+2]) / 3 < 212;
      t++; if (e) esc++; if (ant !== null && e !== ant) tr++; ant = e;
    }
    var f = t ? esc / t : 0;
    return f >= 0.15 && f <= 0.95 && tr >= 4;
  }
  if (!(lado(T - bd - 1, L + mg, R - mg, false) && lado(B + bd, L + mg, R - mg, false) && lado(L - bd - 1, T + mg, B - mg, true) && lado(R + bd, T + mg, B - mg, true))) return null;
  var bo = Math.round(3*s), cx0 = L - bo, cy0 = T - bo, cw = R - L + 2*bo, ch = B - T + 2*bo;
  /* Cor da moldura em volta: mediana de um anel logo fora da borda. */
  var amostra = [], m = Math.round(8*s);
  for (x = cx0; x < cx0 + cw; x += 3){ if (cy0 - m >= 0) amostra.push(pxCor(px, W, x, cy0 - m)); if (cy0 + ch + m < H) amostra.push(pxCor(px, W, x, cy0 + ch + m)); }
  for (y = cy0; y < cy0 + ch; y += 3){ if (cx0 - m >= 0) amostra.push(pxCor(px, W, cx0 - m, y)); if (cx0 + cw + m < W) amostra.push(pxCor(px, W, cx0 + cw + m, y)); }
  return {tipo:"carrossel", x:cx0, y:cy0, w:cw, h:ch, raio:Math.round(16*s), fundo:corMediana2(amostra) || [255,255,255]};
}
function detectaCartao(px, W, H){
  try { return detectaStory(px, W, H) || detectaCarrossel(px, W, H); } catch(e){ console.error("[conteudo10x] detecção", e); return null; }
}

/* Editor: estado em ED. Coordenadas sempre em pixels da imagem pronta (tamanho real). A tarja fica
   em pixels do print, para acompanhar quando o print é movido ou ampliado. */
var ED = {aberto: false}, edCv = el("ed-cv"), edMsgEl = el("ed-msg");
function edMsg(t, erro){ edMsgEl.textContent = t || ""; edMsgEl.classList.toggle("c10-erro", !!erro); }
function caminhoArred(ctx, x, y, w, hh, r){
  r = Math.max(0, Math.min(r, w / 2, hh / 2));
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + hh, r); ctx.arcTo(x + w, y + hh, x, y + hh, r);
  ctx.arcTo(x, y + hh, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function edEscala(){ return ED.frame.w / ED.print.width * ED.zoom; }
function edLimita(){
  var f = ED.frame, sc = edEscala(), pw = ED.print.width * sc, ph = ED.print.height * sc;
  ED.off.x = pw >= f.w ? Math.min(0, Math.max(f.w - pw, ED.off.x)) : (f.w - pw) / 2;
  ED.off.y = ph >= f.h ? Math.min(0, Math.max(f.h - ph, ED.off.y)) : (f.h - ph) / 2;
}
function edDesenha(ctx, guia){
  var c = ED.card, f = ED.frame, s = ED.s;
  ctx.clearRect(0, 0, ED.W, ED.H);
  ctx.drawImage(ED.base, 0, 0, ED.W, ED.H);
  if (ED.print){
    if (c){ var e = Math.round(3*s); ctx.fillStyle = "rgb(" + c.fundo.join(",") + ")"; ctx.fillRect(c.x - e, c.y - e, c.w + 2*e, c.h + 2*e); }
    /* Quadro com sombra suave como no gerador (box-shadow: 0 24px 60px rgba(0,0,0,.25)). */
    ctx.save(); ctx.shadowColor = "rgba(0,0,0,.25)"; ctx.shadowBlur = 60*s; ctx.shadowOffsetY = 24*s;
    caminhoArred(ctx, f.x, f.y, f.w, f.h, ED.raio); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
    ctx.save(); caminhoArred(ctx, f.x, f.y, f.w, f.h, ED.raio); ctx.clip();
    edLimita();
    var sc = edEscala(), ox = f.x + ED.off.x, oy = f.y + ED.off.y;
    ctx.drawImage(ED.print, ox, oy, ED.print.width * sc, ED.print.height * sc);
    ctx.fillStyle = "#0a0a0a";
    ED.tarjas.concat(ED.tarjaNova ? [ED.tarjaNova] : []).forEach(function(t){
      var x0 = Math.min(t.x0, t.x1), y0 = Math.min(t.y0, t.y1), w = Math.abs(t.x1 - t.x0), hh = Math.abs(t.y1 - t.y0);
      caminhoArred(ctx, ox + x0 * sc, oy + y0 * sc, w * sc, hh * sc, 10*s); ctx.fill();
    });
    ctx.restore();
  }
  if (guia){
    var u = ED.W / Math.max(1, edCv.getBoundingClientRect().width || ED.W);
    ctx.save(); ctx.lineWidth = Math.max(2, 2*u); ctx.setLineDash([10*u, 7*u]); ctx.strokeStyle = "#126eff";
    caminhoArred(ctx, f.x, f.y, f.w, f.h, ED.raio); ctx.stroke(); ctx.setLineDash([]);
    if (ED.modo === "quadro"){ var hs = 14*u; ctx.fillStyle = "#126eff"; ctx.fillRect(f.x + f.w - hs, f.y + f.h - hs, hs*2, hs*2); ctx.strokeStyle = "#fff"; ctx.strokeRect(f.x + f.w - hs, f.y + f.h - hs, hs*2, hs*2); }
    ctx.restore();
  }
}
var edRaf = 0;
function edRender(){ if (edRaf) return; edRaf = requestAnimationFrame(function(){ edRaf = 0; if (ED.aberto && ED.base) edDesenha(edCv.getContext("2d"), true); }); }
function edSincroniza(){
  var alt = el("ed-alt"), z = el("ed-zoom"), tem = !!ED.print;
  alt.min = String(Math.round(60*ED.s)); alt.max = String(Math.max(Math.round(60*ED.s), Math.round(ED.H - ED.frame.y - 40*ED.s)));
  alt.value = String(Math.round(ED.frame.h)); z.value = String(Math.round(ED.zoom * 100));
  alt.disabled = !tem || ED.salvando; z.disabled = !tem || ED.salvando;
  el("ed-desf").disabled = !ED.tarjas.length || ED.salvando;
  el("ed-salvar").disabled = !tem || ED.salvando;
  el("ed-escolher").disabled = !!ED.salvando || !ED.base;
  document.querySelectorAll("#c10-ed [data-ed-modo]").forEach(function(b){
    var m = b.getAttribute("data-ed-modo"); b.setAttribute("aria-pressed", String(m === ED.modo));
    b.disabled = !!ED.salvando || !ED.base || (m !== "quadro" && !tem);
  });
  edCv.style.cursor = ED.modo === "tarja" ? "crosshair" : (ED.modo === "quadro" ? "move" : (tem ? "grab" : "default"));
  el("ed-dica").textContent = !tem ? "Escolha o print para começar." : (ED.modo === "print" ? "Arraste na prévia para reposicionar o print dentro do quadro." : (ED.modo === "quadro" ? "Arraste o quadro para mudar de lugar; o quadrado azul no canto muda o tamanho." : "Arraste sobre o print para cobrir um trecho com tarja preta."));
}
function edModo(m){ ED.modo = m; edSincroniza(); edRender(); }
function abreEditor(alvo){
  if (ED.aberto) return;
  ED = {aberto: true, alvo: alvo, volta: "[data-ed=\"" + alvo.col + ":" + alvo.id + ":" + alvo.n + "\"]", base: null, print: null, printBlob: null, card: null, frame: {x:0,y:0,w:100,h:100}, zoom: 1, off: {x:0,y:0}, tarjas: [], tarjaNova: null, modo: "print", salvando: false, s: 1, W: 1080, H: 1920, raio: 30};
  el("ed-tit").textContent = "Adicionar print · " + alvo.rot;
  el("ed-det").textContent = ""; el("ed-arq").value = "";
  el("ed").hidden = false; edMsg("Carregando a imagem pronta…");
  edSincroniza(); el("ed-cancelar").focus();
  var meu = ED;
  blobConteudo(alvo.img).then(function(b){ return createImageBitmap(b); }).then(function(bmp){
    if (ED !== meu || !ED.aberto) return;
    var W = bmp.width, H = bmp.height, s = W / 1080;
    ED.base = bmp; ED.W = W; ED.H = H; ED.s = s; edCv.width = W; edCv.height = H;
    var tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H;
    var tc = tmp.getContext("2d", {willReadFrequently: true}); tc.drawImage(bmp, 0, 0);
    ED.card = detectaCartao(tc.getImageData(0, 0, W, H).data, W, H);
    if (ED.card){
      ED.frame = {x: ED.card.x, y: ED.card.y, w: ED.card.w, h: ED.card.h}; ED.raio = ED.card.raio;
      el("ed-det").textContent = "Achei o cartão “Aqui entra”: o print vai no lugar dele, com a mesma largura.";
    } else {
      var w = Math.round(W * 0.8), hh = Math.round(H * 0.33);
      ED.frame = {x: Math.round((W - w) / 2), y: Math.round((H - hh) / 2), w: w, h: hh}; ED.raio = Math.round(30 * s);
      el("ed-det").textContent = "Não achei o cartão “Aqui entra” nesta imagem. O quadro começa no centro: use Mover quadro para posicionar e redimensionar.";
    }
    edMsg(""); edSincroniza(); edRender();
  }).catch(function(){ if (ED === meu) edMsg("Não consegui carregar a imagem pronta. Feche e tente de novo.", true); });
}
function fechaEditor(){
  if (!ED.aberto || ED.salvando) return;
  var volta = ED.volta;
  ED.aberto = false; el("ed").hidden = true; el("ed-solta").hidden = true;
  if (ED.base && ED.base.close) try { ED.base.close(); } catch(e){}
  if (ED.print && ED.print.close) try { ED.print.close(); } catch(e){}
  var b = DET.querySelector(volta); if (b) b.focus({preventScroll: true});
}
function edUsaPrint(blob){
  if (!ED.aberto || !ED.base || ED.salvando || !blob) return;
  if (!/^image\//.test(blob.type || "")){ edMsg("Esse arquivo não é uma imagem.", true); return; }
  edMsg("Lendo o print…");
  createImageBitmap(blob).then(function(bmp){
    if (!ED.aberto) return;
    if (ED.print && ED.print.close) try { ED.print.close(); } catch(e){}
    ED.print = bmp; ED.printBlob = blob; ED.zoom = 1; ED.off = {x:0, y:0}; ED.tarjas = []; ED.tarjaNova = null;
    var f = ED.frame, alturaPrint = bmp.height * (f.w / bmp.width);
    if (ED.card){ f.h = Math.min(alturaPrint, ED.card.h); f.y = ED.card.y + (ED.card.h - f.h) / 2; }
    else { var cy = f.y + f.h / 2; f.h = Math.min(alturaPrint, ED.H * 0.6); f.y = Math.max(0, cy - f.h / 2); }
    f.y = Math.round(f.y); f.h = Math.round(f.h);
    ED.modo = "print"; edMsg("Print carregado. Ajuste e cubra os dados pessoais antes de salvar."); edSincroniza(); edRender();
  }, function(){ edMsg("Não consegui ler essa imagem. Tente outro arquivo (PNG ou JPG).", true); });
}
function edPonto(e){ var r = edCv.getBoundingClientRect(); return {x: (e.clientX - r.left) * ED.W / r.width, y: (e.clientY - r.top) * ED.H / r.height, u: ED.W / r.width}; }
function edParaPrint(p){ var sc = edEscala(); return {x: Math.max(0, Math.min(ED.print.width, (p.x - ED.frame.x - ED.off.x) / sc)), y: Math.max(0, Math.min(ED.print.height, (p.y - ED.frame.y - ED.off.y) / sc))}; }
(function(){
  var arr = null;
  edCv.addEventListener("pointerdown", function(e){
    if (!ED.aberto || !ED.base || ED.salvando) return;
    var p = edPonto(e), f = ED.frame, dentro = p.x >= f.x && p.x <= f.x + f.w && p.y >= f.y && p.y <= f.y + f.h;
    if (ED.modo === "quadro"){
      var hs = 22 * p.u;
      if (Math.abs(p.x - (f.x + f.w)) <= hs && Math.abs(p.y - (f.y + f.h)) <= hs) arr = {t: "redim", p: p, f: Object.assign({}, f)};
      else if (dentro) arr = {t: "quadro", p: p, f: Object.assign({}, f)};
    } else if (ED.print && ED.modo === "print") arr = {t: "print", p: p, o: Object.assign({}, ED.off)};
    else if (ED.print && ED.modo === "tarja" && dentro){ var q = edParaPrint(p); ED.tarjaNova = {x0: q.x, y0: q.y, x1: q.x, y1: q.y}; arr = {t: "tarja"}; }
    if (arr){ e.preventDefault(); edCv.setPointerCapture(e.pointerId); if (arr.t === "print") edCv.style.cursor = "grabbing"; }
  });
  edCv.addEventListener("pointermove", function(e){
    if (!arr) return;
    var p = edPonto(e), f = ED.frame, mn = 60 * ED.s;
    if (arr.t === "print"){ ED.off.x = arr.o.x + (p.x - arr.p.x); ED.off.y = arr.o.y + (p.y - arr.p.y); }
    else if (arr.t === "quadro"){
      f.x = Math.round(Math.max(0, Math.min(ED.W - f.w, arr.f.x + p.x - arr.p.x)));
      f.y = Math.round(Math.max(0, Math.min(ED.H - f.h, arr.f.y + p.y - arr.p.y)));
    } else if (arr.t === "redim"){
      f.w = Math.round(Math.max(mn, Math.min(ED.W - f.x, arr.f.w + p.x - arr.p.x)));
      f.h = Math.round(Math.max(mn, Math.min(ED.H - f.y, arr.f.h + p.y - arr.p.y)));
    } else if (arr.t === "tarja"){ var q = edParaPrint(p); ED.tarjaNova.x1 = q.x; ED.tarjaNova.y1 = q.y; }
    edRender();
  });
  function solta(){
    if (!arr) return;
    if (arr.t === "tarja" && ED.tarjaNova){
      var t = ED.tarjaNova, sc = edEscala();
      if (Math.abs(t.x1 - t.x0) * sc >= 6 * ED.s && Math.abs(t.y1 - t.y0) * sc >= 6 * ED.s) ED.tarjas.push(t);
      ED.tarjaNova = null;
    }
    arr = null; edSincroniza(); edRender();
  }
  edCv.addEventListener("pointerup", solta);
  edCv.addEventListener("pointercancel", solta);
})();
el("ed-zoom").addEventListener("input", function(){
  if (!ED.print) return;
  var f = ED.frame, sc0 = edEscala(), cx = (f.w / 2 - ED.off.x) / sc0, cy = (f.h / 2 - ED.off.y) / sc0;
  ED.zoom = Math.max(0.5, Math.min(4, (+this.value || 100) / 100));
  var sc1 = edEscala(); ED.off.x = f.w / 2 - cx * sc1; ED.off.y = f.h / 2 - cy * sc1;
  edRender();
});
el("ed-alt").addEventListener("input", function(){ if (!ED.print) return; ED.frame.h = Math.max(+this.min, Math.min(+this.max, +this.value || ED.frame.h)); edRender(); });
el("ed-desf").addEventListener("click", function(){ ED.tarjas.pop(); edSincroniza(); edRender(); });
document.querySelectorAll("#c10-ed [data-ed-modo]").forEach(function(b){ b.addEventListener("click", function(){ edModo(b.getAttribute("data-ed-modo")); }); });
el("ed-escolher").addEventListener("click", function(){ el("ed-arq").click(); });
el("ed-arq").addEventListener("change", function(){ var f = this.files && this.files[0]; if (f) edUsaPrint(f); });
el("ed-cancelar").addEventListener("click", fechaEditor);
el("ed-salvar").addEventListener("click", edSalvar);
ouvir(document, "paste", function(e){
  if (!ED.aberto) return;
  var itens = (e.clipboardData && e.clipboardData.items) || [], i;
  for (i = 0; i < itens.length; i++) if (itens[i].kind === "file" && /^image\//.test(itens[i].type)){ e.preventDefault(); edUsaPrint(itens[i].getAsFile()); return; }
});
(function(){
  var caixa = el("ed"), solta = el("ed-solta");
  function temArquivo(e){ return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; }
  caixa.addEventListener("dragover", function(e){ if (!temArquivo(e)) return; e.preventDefault(); solta.hidden = false; });
  caixa.addEventListener("dragleave", function(e){ if (e.target === solta || !caixa.contains(e.relatedTarget)) solta.hidden = true; });
  caixa.addEventListener("drop", function(e){ if (!temArquivo(e)) return; e.preventDefault(); solta.hidden = true; var f = e.dataTransfer.files && e.dataTransfer.files[0]; if (f) edUsaPrint(f); });
})();
ouvir(document, "keydown", function(e){
  if (!ED.aberto) return;
  if (e.key === "Escape"){ e.preventDefault(); fechaEditor(); }
  else prendeFoco(el("ed"), e);
});
ouvir(window, "resize", function(){ if (ED.aberto) edRender(); });
function canvasBlob(cv, tipo, q){ return new Promise(function(ok, falha){ cv.toBlob(function(b){ if (b) ok(b); else falha(new Error("não consegui gerar a imagem")); }, tipo, q); }); }
function blobBase64(b){ return b.arrayBuffer().then(function(ab){ return paraBase64(new Uint8Array(ab), b.type); }); }
function sobeImagem(b){
  return blobBase64(b).then(function(b64){ return comTentativas(function(){ return pedir("POST", "/redes/img", {tipo: b.type, base64: b64}); }); })
    .then(function(j){ var id = String(j && j.id || ""); if (!ASSET_RE.test(id)) throw new Error("o servidor não devolveu o id da imagem"); return id; });
}
/* Print original: sobe como veio (PNG, JPG, WebP ou GIF); outro formato vira PNG. */
function blobDoPrint(){
  var b = ED.printBlob;
  if (/^image\/(png|jpeg|webp|gif)$/.test(b.type)) return Promise.resolve(b);
  var cv = document.createElement("canvas"); cv.width = ED.print.width; cv.height = ED.print.height;
  cv.getContext("2d").drawImage(ED.print, 0, 0); return canvasBlob(cv, "image/png");
}
function edSalvar(){
  if (!ED.aberto || !ED.print || ED.salvando) return;
  var alvo = ED.alvo, antigo = alvo.img, novo = null, cru = null, meu = ED;
  if (!docAtual(alvo.col, alvo.id)){ edMsg("Não achei o documento deste dia. Feche e atualize a página.", true); return; }
  ED.salvando = true; edSincroniza(); edMsg("Gerando a imagem…");
  var cv = document.createElement("canvas"); cv.width = ED.W; cv.height = ED.H;
  edDesenha(cv.getContext("2d"), false);
  canvasBlob(cv, "image/png").then(function(b){ return b.size > 10.5 * 1024 * 1024 ? canvasBlob(cv, "image/jpeg", 0.92) : b; })
    .then(function(b){ edMsg("Enviando a imagem nova…"); return sobeImagem(b).then(function(id){ novo = id; IMG_BLOB.set(id, Promise.resolve(b)); }); })
    .then(function(){ edMsg("Guardando o print original…"); return blobDoPrint().then(sobeImagem).then(function(id){ cru = id; }); })
    .then(function(){
      edMsg("Atualizando o documento…");
      var atual = docAtual(alvo.col, alvo.id);
      if (!atual) throw new Error("documento não encontrado");
      var campos = camposTroca(atual, alvo, novo, antigo);
      var ia = objPuro(atual.imgAnterior) ? Object.assign({}, atual.imgAnterior) : {};
      if (!ASSET_RE.test(String(ia[alvo.n] || ""))) ia[alvo.n] = antigo;
      campos.imgAnterior = ia;
      var crus = Array.isArray(atual.printsCrus) ? atual.printsCrus.slice() : [];
      if (crus.indexOf(cru) < 0) crus.push(cru);
      campos.printsCrus = crus;
      return atualizaDoc(alvo.col, alvo.id, campos);
    })
    .then(function(){ if (ED !== meu) return; ED.salvando = false; fechaEditor(); },
      function(e){
        if (ED !== meu) return;
        ED.salvando = false; edSincroniza();
        edMsg(e && e.code === "mudou" ? "A imagem deste " + (alvo.col === "dias" ? "story" : "slide") + " mudou enquanto você editava. Cancele e abra o editor de novo." : "Não consegui salvar (" + (e && (e.code || e.message) || "erro") + "). Nada foi trocado; tente de novo.", true);
      });
}

/* ---------- editor de artes (todo story, slide e capa com imagem; arte editável em doc.artes[img] = arteId) ----------
   Imagem sem arte (foto, print cru, capa antiga): o editor monta uma arte na hora com a imagem cobrindo
   tudo (story 1080x1920 ou slide 1080x1350 pela proporção) e o css de outra arte (as fontes dos
   stories); ao salvar, a arte da imagem original também sobe e vira a versão anterior.
   Vídeo com texto: o vídeo escolhido no aparelho toca no palco; as caixas de texto ficam na arte por
   cima e a exportação grava, no navegador, um vídeo 1080x1920 com os textos (MediaRecorder). O vídeo
   não sobe; só os textos ficam no documento (videoTextos[n]).
   A arte (conteudo/arte/<id>.json no repo de dados) guarda o html e o css com que o gerador fez a
   imagem. O editor monta a arte num iframe, deixa mexer em texto, destaque, cor, sombra, tamanho e
   imagem, e ao salvar gera o PNG no navegador (vendor/modern-screenshot.js, carregado só ao salvar),
   sobe a imagem e a arte nova e troca a imagem no documento por /redes/arte/aplicar. */
var AE = {aberto: false}, AE_ARTES = new Map(), AE_LIB = null;
var AE_IMG_MAX = 2160, AE_PASSOS_MAX = 60;
var aeIf = el("ae-if"), aeMsgEl = el("ae-msg"), aeAlca = el("ae-alca");
function aeMsg(t, erro){ aeMsgEl.textContent = t || ""; aeMsgEl.classList.toggle("c10-erro", !!erro); }
function aeArteId(doc, img){ var a = objPuro(doc && doc.artes) ? String(doc.artes[img] || "") : ""; return /^[a-f0-9]{32}$/.test(a) ? a : ""; }
function aeBotao(ac, alvo, doc){
  var arte = aeArteId(doc, alvo.img);
  ac.append(h("button",{type:"button",class:"c10-btn","data-ae":alvo.col + ":" + alvo.id + ":" + alvo.img,title:arte ? "Editar texto, cores e imagem desta arte" : "Pôr texto nesta imagem",text:"✎ Editar",onclick:function(){ abreArte(alvo, arte); }}));
}
function aeBotaoVideo(alvo){
  return h("button",{type:"button",class:"c10-btn","data-ae-video":alvo.col + ":" + alvo.id + ":" + alvo.n,title:"Escolher um vídeo do aparelho e pôr texto por cima",text:"🎬 Vídeo com texto",onclick:function(){ aeEscolheVideo(alvo); }});
}
/* Css para arte montada na hora: o de uma arte do próprio documento ou, se não houver, de outra arte
   do calendário (é o css do gerador, com Courier New Bold e Instagram Sans Condensed embutidas). Sem
   nenhuma arte: css mínimo sem fontes (a letra cai na Courier New do aparelho), enviado junto. */
var AE_CSS_MIN = "*{box-sizing:border-box;margin:0;padding:0}body{overflow:hidden}";
function aeCssBase(alvo){
  var ids = [];
  function junta(dd){ if (objPuro(dd && dd.artes)) Object.keys(dd.artes).forEach(function(k){ var a = String(dd.artes[k] || ""); if (/^[a-f0-9]{32}$/.test(a) && ids.indexOf(a) < 0) ids.push(a); }); }
  junta(docAtual(alvo.col, alvo.id));
  ["dias","feed"].forEach(function(c){ colEstado(c).docs.forEach(function(x){ junta(x && x.data); }); });
  ids = ids.slice(0, 3);
  function tenta(i){
    if (i >= ids.length) return Promise.resolve({cssId: "", css: AE_CSS_MIN});
    return aeBusca(ids[i]).then(function(j){
      var cid = String(j && j.arte && j.arte.css || "");
      if (!/^[a-f0-9]{32}$/.test(cid) || typeof j.css !== "string") throw new Error("css");
      return {cssId: cid, css: j.css};
    }).catch(function(){ return tenta(i + 1); });
  }
  return tenta(0);
}
function aeDataUrl(b){ return new Promise(function(ok, falha){ var fr = new FileReader(); fr.onload = function(){ ok(String(fr.result)); }; fr.onerror = function(){ falha(new Error("leitura")); }; fr.readAsDataURL(b); }); }
function aeArteDaImagem(alvo){
  return Promise.all([blobConteudo(alvo.img).then(aeDataUrl), aeCssBase(alvo)]).then(function(r){
    var url = r[0], base = r[1];
    return new Promise(function(ok, falha){ var im = new Image(); im.onload = function(){ ok(im); }; im.onerror = function(){ falha(new Error("não consegui ler a imagem")); }; im.src = url; }).then(function(im){
      var story = im.naturalHeight >= im.naturalWidth * 1.5, b = story ? {w: 1080, h: 1920} : {w: 1080, h: 1350};
      var html = '<div data-ae-foto="1" style="position:relative;width:' + b.w + 'px;height:' + b.h + 'px;overflow:hidden;background:#000"><img alt="" src="' + url + '" style="position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;display:block"></div>';
      return {arte: {v: 1, formato: story ? "story" : "slide", px: story ? {w: 1080, h: 1920} : {w: 2160, h: 2700}, base: b, doctype: true, css: base.cssId, html: html, realce: {tag: "b"}, origem: "editor: imagem sem arte"},
        css: base.css, cssNovo: base.cssId ? "" : base.css};
    });
  });
}
function aeArteVideo(alvo, arquivo){
  return Promise.all([aeVideoCarrega(arquivo), aeCssBase(alvo)]).then(function(r){
    var base = r[1];
    return {arte: {v: 1, formato: "story", px: {w: 1080, h: 1920}, base: {w: 1080, h: 1920}, doctype: true, css: base.cssId,
      html: '<div data-ae-video="1" style="position:relative;width:1080px;height:1920px;overflow:hidden"></div>', realce: {tag: "b"}, origem: "editor: vídeo com texto"},
      css: base.css, cssNovo: base.cssId ? "" : base.css};
  });
}
function aeCarregaLib(){
  if (window.modernScreenshot) return Promise.resolve(window.modernScreenshot);
  if (!AE_LIB) AE_LIB = new Promise(function(ok, falha){
    var s = document.createElement("script"); s.src = cfg.libImagem;
    s.onload = function(){ window.modernScreenshot ? ok(window.modernScreenshot) : falha(new Error("biblioteca de imagem não carregou")); };
    s.onerror = function(){ AE_LIB = null; falha(new Error("não consegui carregar a biblioteca de imagem")); };
    document.head.appendChild(s);
  });
  return AE_LIB;
}
function aeBusca(id){
  if (!AE_ARTES.has(id)){
    var p = comTentativas(function(){ return pedir("GET", "/redes/arte/" + id); });
    p.catch(function(){ AE_ARTES.delete(id); });
    AE_ARTES.set(id, p);
  }
  return AE_ARTES.get(id);
}
function aeSrcdoc(arte, css){
  /* Igual ao gerador: story sem doctype (set_content do Playwright), slide com o documento completo. */
  if (arte.doctype || arte.formato === "slide") return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>' + css + '</style></head><body>' + arte.html + '</body></html>';
  return '<style>' + css + '</style>' + arte.html;
}
function aeDoc(){ return aeIf.contentDocument; }
function aeRaiz(){ var d = aeDoc(); return d && d.body ? d.body.firstElementChild : null; }
function aeTamanho(){
  if (!AE.aberto || !AE.arte) return;
  var palco = el("ae-palco"), b = AE.arte.base, r = palco.getBoundingClientRect();
  var s = Math.max(0.05, Math.min((r.width - 16) / b.w, (r.height - 16) / b.h));
  aeIf.style.width = b.w + "px"; aeIf.style.height = b.h + "px"; aeIf.style.transform = "scale(" + s + ")";
  var m = el("ae-moldura"); m.style.width = Math.round(b.w * s) + "px"; m.style.height = Math.round(b.h * s) + "px";
  aePoeAlca();
}
/* Histórico: snapshots do html da raiz, com as imagens em data URI trocadas por fichas (memória). */
var AE_RE_DATA = /data:[a-z]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+\/=]+/g;
function aeFicha(html){
  return html.replace(AE_RE_DATA, function(u){
    var k = AE.fichas.get(u); if (k == null){ k = AE.dados.length; AE.dados.push(u); AE.fichas.set(u, k); }
    return "\u0000" + k + "\u0000";
  });
}
function aeDesficha(s){ return s.replace(/\u0000(\d+)\u0000/g, function(_, k){ return AE.dados[+k]; }); }
function aeLimpo(raiz){
  var c = raiz.cloneNode(true);
  [c].concat(Array.prototype.slice.call(c.querySelectorAll("[contenteditable],[data-ae-ed],[data-ae-img-sel],[spellcheck],[data-ae-oculto]"))).forEach(function(x){
    x.removeAttribute("contenteditable"); x.removeAttribute("data-ae-ed"); x.removeAttribute("data-ae-img-sel"); x.removeAttribute("spellcheck"); x.removeAttribute("data-ae-oculto");
  });
  return c.outerHTML;
}
function aeGuarda(){
  var r = aeRaiz(); if (!r) return;
  var s = aeFicha(aeLimpo(r));
  if (AE.passos[AE.i] === s) return;
  AE.passos = AE.passos.slice(0, AE.i + 1); AE.passos.push(s);
  if (AE.passos.length > AE_PASSOS_MAX) AE.passos.shift();
  AE.i = AE.passos.length - 1;
  aeSincroniza();
}
var aeTimerTexto = 0;
function aeGuardaDepois(){ clearTimeout(aeTimerTexto); aeTimerTexto = setTimeout(aeGuarda, 500); aeSincroniza(true); }
function aeVolta(d){
  clearTimeout(aeTimerTexto); aeGuarda();
  var j = AE.i + d; if (j < 0 || j >= AE.passos.length) return;
  AE.i = j;
  var r = aeRaiz(); if (!r) return;
  r.outerHTML = aeDesficha(AE.passos[j]);
  AE.texto = null; AE.img = null; aeFerramentas(); aeSincroniza();
  if (AE.video) aeVideoVis();
}
function aeMudou(){ return AE.passos.length > 0 && AE.passos[AE.i] !== (AE.salvo != null ? AE.salvo : AE.passos[0]); }
function aeSincroniza(digitando){
  el("ae-desf").disabled = AE.salvando || (AE.i <= 0 && !digitando);
  el("ae-ref").disabled = AE.salvando || AE.i >= AE.passos.length - 1;
  el("ae-salvar").disabled = AE.salvando || !AE.pronto || (!AE.video && !aeMudou() && !digitando);
  el("ae-cancelar").disabled = AE.salvando && !AE.exportando;
  el("ae-voltar").disabled = AE.salvando;
  el("ae-novo").disabled = AE.salvando || !AE.pronto;
  el("ae-vid").disabled = AE.salvando || !AE.pronto;
  el("ae-play").disabled = AE.salvando || !AE.pronto;
  el("ae-vt").disabled = AE.salvando || !AE.pronto;
}
/* Bloco de texto: p, título, item de lista, célula; senão o elemento folha (só filhos em linha). */
var AE_BLOCO = "p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,figcaption";
function aeBlocoDe(alvo, raiz){
  var w = aeDoc().defaultView, novo = alvo.closest ? alvo.closest("[data-ae-novo]") : null;
  if (novo && raiz.contains(novo)) return novo;
  for (var x = alvo; x && x !== raiz && x.nodeType === 1; x = x.parentElement){ if (x.matches(AE_BLOCO)) return x; }
  for (x = alvo; x && x !== raiz && x.nodeType === 1; x = x.parentElement){
    if (!(x.textContent || "").trim()) continue;
    var folha = Array.prototype.every.call(x.children, function(k){ return /^inline/.test(w.getComputedStyle(k).display) || k.tagName === "BR"; });
    if (folha) return x;
  }
  return null;
}
function aeTemImagem(x, w){ return x.tagName === "IMG" || /url\(/.test(w.getComputedStyle(x).backgroundImage || ""); }
function aeImagemEm(d, cx, cy, raiz){
  var w = d.defaultView, lst = d.elementsFromPoint(cx, cy);
  for (var i = 0; i < lst.length; i++){ if (raiz.contains(lst[i]) && aeTemImagem(lst[i], w)) return lst[i]; }
  return null;
}
function aeRealceSel(){ var r = AE.arte.realce || {}; return String(r.tag || "b") + (r.classe ? "." + String(r.classe).split(/\s+/).filter(Boolean).join(".") : ""); }
/* Destaque do bloco: os elementos com fundo (caixa de realce) e as marcas de realce da arte. */
function aeDestaques(bloco){
  var w = aeDoc().defaultView, out = [];
  [bloco].concat(Array.prototype.slice.call(bloco.querySelectorAll("*"))).forEach(function(x){
    var bg = w.getComputedStyle(x).backgroundColor;
    var temFundo = bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg);
    if ((x !== bloco && x.matches(aeRealceSel())) || (x !== bloco && temFundo)) out.push(x);
  });
  return out;
}
function aeHex(cor){
  var m = String(cor || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/); if (!m) return "#000000";
  return "#" + [m[1], m[2], m[3]].map(function(v){ return (+v).toString(16).padStart(2, "0"); }).join("");
}
function aeFerramentas(){
  var d = aeDoc(), w = d && d.defaultView;
  el("ae-gtexto").hidden = !AE.texto; el("ae-gimg").hidden = !AE.img;
  if (AE.texto && w){
    var cs = w.getComputedStyle(AE.texto), des = aeDestaques(AE.texto);
    el("ae-cor").value = aeHex(cs.color);
    var d0 = des[0] ? w.getComputedStyle(des[0]) : null;
    el("ae-cor-d").value = d0 ? aeHex(d0.backgroundColor !== "rgba(0, 0, 0, 0)" ? d0.backgroundColor : d0.color) : "#ff585e";
    el("ae-cor-d").disabled = !des.length; el("ae-sombra-d").disabled = !des.length;
    el("ae-sombra").setAttribute("aria-pressed", String(cs.textShadow !== "none"));
    el("ae-sombra-d").setAttribute("aria-pressed", String(!!d0 && d0.boxShadow !== "none"));
  }
  if (AE.img){ var v = aeImgVals(AE.img); el("ae-zoom").value = Math.round(v.z * 100); el("ae-px").value = v.x; el("ae-py").value = v.y; }
  el("ae-apagar").hidden = !(AE.texto && AE.texto.hasAttribute("data-ae-novo"));
  var tempo = !!(AE.video && AE.texto && AE.texto.hasAttribute("data-ae-novo"));
  el("ae-gtempo").hidden = !tempo;
  if (tempo){ el("ae-tde").value = AE.texto.getAttribute("data-ae-de") || ""; el("ae-tate").value = AE.texto.getAttribute("data-ae-ate") || ""; }
  if (AE.video) aeVideoVis();
  aePoeAlca();
}
function aeSoltaTexto(){
  var t = AE.texto; if (!t) return;
  t.removeAttribute("contenteditable"); t.removeAttribute("data-ae-ed"); t.removeAttribute("spellcheck");
  AE.texto = null;
}
function aeSoltaImg(){ if (AE.img) AE.img.removeAttribute("data-ae-img-sel"); AE.img = null; }
function aeEscolhe(e){
  var d = aeDoc(), raiz = aeRaiz(); if (!raiz || AE.salvando) return;
  var bloco = e.target && e.target.nodeType === 1 ? aeBlocoDe(e.target, raiz) : null;
  if (bloco){
    if (AE.texto !== bloco){
      aeSoltaTexto(); aeSoltaImg();
      AE.texto = bloco; bloco.setAttribute("contenteditable", "true"); bloco.setAttribute("data-ae-ed", ""); bloco.setAttribute("spellcheck", "false");
      bloco.focus();
    }
  } else {
    var img = aeImagemEm(d, e.clientX, e.clientY, raiz);
    aeSoltaTexto(); aeSoltaImg();
    if (img){ AE.img = img; img.setAttribute("data-ae-img-sel", ""); }
  }
  aeFerramentas();
}
/* Imagem: <img> (zoom e posição por transform) ou fundo (background-size/position, como o cover). */
function aeImgVals(x){
  var v = String(x.getAttribute("data-ae-img") || "").split(",").map(Number);
  return v.length === 3 && v.every(isFinite) ? {z: v[0], x: v[1], y: v[2]} : {z: 1, x: 50, y: 50};
}
function aeAplicaImg(x, v, novaUrl){
  var w = aeDoc().defaultView;
  x.setAttribute("data-ae-img", [v.z, v.x, v.y].join(","));
  if (x.tagName === "IMG"){
    if (novaUrl) x.src = novaUrl;
    x.style.setProperty("transform-origin", v.x + "% " + v.y + "%", "important");
    x.style.setProperty("transform", "scale(" + v.z + ")", "important");
    return Promise.resolve();
  }
  if (novaUrl) x.style.setProperty("background-image", 'url("' + novaUrl + '")', "important");
  var m = /url\(["']?(.*?)["']?\)/.exec(w.getComputedStyle(x).backgroundImage || ""); if (!m) return Promise.resolve();
  return new Promise(function(ok){ var im = new Image(); im.onload = function(){ ok(im); }; im.onerror = function(){ ok(null); }; im.src = m[1]; }).then(function(im){
    if (!im) return;
    var bw = x.clientWidth, bh = x.clientHeight, k = Math.max(bw / im.naturalWidth, bh / im.naturalHeight) * v.z;
    x.style.setProperty("background-size", Math.ceil(im.naturalWidth * k) + "px " + Math.ceil(im.naturalHeight * k) + "px", "important");
    x.style.setProperty("background-position", v.x + "% " + v.y + "%", "important");
  });
}
function aeImgDosControles(){
  if (!AE.img) return;
  aeAplicaImg(AE.img, {z: +el("ae-zoom").value / 100, x: +el("ae-px").value, y: +el("ae-py").value}).then(aeGuardaDepois);
}
["ae-zoom","ae-px","ae-py"].forEach(function(k){ el(k).addEventListener("input", aeImgDosControles); });
el("ae-trocar").addEventListener("click", function(){ el("ae-arq").click(); });
el("ae-arq").addEventListener("change", function(){
  var f = el("ae-arq").files[0], alvoImg = AE.img; el("ae-arq").value = "";
  if (!f || !alvoImg) return;
  aeMsg("Preparando a imagem…");
  aeReduz(f).then(function(url){
    if (!AE.aberto) return;
    /* print em cartão: o corte do gerador (topo negativo) era do print antigo */
    var pai = alvoImg.parentElement; if (alvoImg.tagName === "IMG" && pai && pai.style && pai.style.top) pai.style.top = "0px";
    return aeAplicaImg(alvoImg, {z: 1, x: 50, y: 50}, url).then(function(){
      return alvoImg.tagName === "IMG" && alvoImg.decode ? alvoImg.decode().catch(function(){}) : null;
    }).then(function(){
      /* cartão com altura fixa pelo print antigo (flex: 0 1 Npx): passa a ter a altura do print novo */
      var avo = pai && pai.parentElement;
      if (alvoImg.tagName === "IMG" && avo && /px/.test(avo.style.flex || "")) avo.style.flex = "0 1 " + Math.round(alvoImg.offsetHeight) + "px";
      aeFerramentas(); aeGuarda(); aeMsg("");
    });
  }).catch(function(){ aeMsg("Não consegui ler essa imagem. Tente um PNG ou JPG.", true); });
});
/* Lê a imagem escolhida e reduz para no máximo 2160 px no lado maior (PNG continua PNG; o resto vira JPEG). */
function aeReduz(f){
  return new Promise(function(ok, falha){
    var fr = new FileReader(); fr.onerror = function(){ falha(new Error("leitura")); };
    fr.onload = function(){
      var im = new Image(); im.onerror = function(){ falha(new Error("imagem")); };
      im.onload = function(){
        var k = Math.min(1, AE_IMG_MAX / Math.max(im.naturalWidth, im.naturalHeight));
        if (k === 1 && /^image\/(png|jpeg)$/.test(f.type)) return ok(String(fr.result));
        var cv = document.createElement("canvas"); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
        cv.getContext("2d").drawImage(im, 0, 0, cv.width, cv.height);
        ok(f.type === "image/png" ? cv.toDataURL("image/png") : cv.toDataURL("image/jpeg", 0.9));
      };
      im.src = String(fr.result);
    };
    fr.readAsDataURL(f);
  });
}
/* Texto: destaque, cor, sombra e tamanho. As cores do gerador usam !important: o editor também. */
function aeRange(){
  var d = aeDoc(), s = d.getSelection(); if (!s || !s.rangeCount || !AE.texto) return null;
  var r = s.getRangeAt(0); return AE.texto.contains(r.commonAncestorContainer) ? r : null;
}
function aeDesembrulha(x){ var p = x.parentNode; while (x.firstChild) p.insertBefore(x.firstChild, x); p.removeChild(x); p.normalize(); }
function aeDestaque(){
  var t = AE.texto; if (!t) return;
  var r = aeRange(), sel = aeRealceSel(), a = r ? r.commonAncestorContainer : null;
  var marca = a && (a.nodeType === 1 ? a : a.parentElement).closest(sel);
  if (marca && t.contains(marca) && marca !== t){ aeDesembrulha(marca); aeGuarda(); aeFerramentas(); return; }
  if (!r || r.collapsed){ aeMsg("Marque o trecho que vai ficar em destaque (ou toque dentro de um destaque para tirar)."); return; }
  var d = aeDoc(), re = AE.arte.realce || {}, novo = d.createElement(String(re.tag || "b"));
  if (re.classe) novo.className = String(re.classe);
  novo.appendChild(r.extractContents());
  Array.prototype.slice.call(novo.querySelectorAll(sel)).forEach(aeDesembrulha);
  r.insertNode(novo);
  if (t.hasAttribute("data-ae-novo")){ var rr = aeRealceRef(aeRaiz()); if (rr) aeCopiaEstilo(novo, rr, AE_EST_REALCE); else aePoeEstilos(novo, AE_REALCE_PADRAO); }
  d.getSelection().removeAllRanges();
  aeMsg(""); aeGuarda(); aeFerramentas();
}
function aeCor(){ if (!AE.texto) return; AE.texto.style.setProperty("color", el("ae-cor").value, "important"); aeGuardaDepois(); }
function aeCorD(){
  if (!AE.texto) return; var w = aeDoc().defaultView, v = el("ae-cor-d").value;
  aeDestaques(AE.texto).forEach(function(x){
    var bg = w.getComputedStyle(x).backgroundColor;
    if (bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg)) x.style.setProperty("background-color", v, "important");
    else x.style.setProperty("color", v, "important");
  });
  aeGuardaDepois();
}
function aeCorOrig(){
  if (!AE.texto) return;
  var t = AE.texto, des = aeDestaques(t);
  [t].concat(des).forEach(function(x){ x.style.removeProperty("color"); x.style.removeProperty("background-color"); if (!x.getAttribute("style")) x.removeAttribute("style"); });
  if (t.hasAttribute("data-ae-novo")){
    var raiz = aeRaiz(), rr = aeRealceRef(raiz), pr = aeBlocoPrincipal(raiz);
    if (pr) aeCopiaEstilo(t, pr, ["color"]); else t.style.setProperty("color", AE_TEXTO_PADRAO.color);
    des.forEach(function(x){
      if (rr) aeCopiaEstilo(x, rr, ["color","background-color"]);
      else { x.style.setProperty("color", AE_REALCE_PADRAO.color); x.style.setProperty("background-color", AE_REALCE_PADRAO["background-color"]); }
    });
  }
  aeGuarda(); aeFerramentas();
}
function aeSombra(){
  if (!AE.texto) return; var w = aeDoc().defaultView, tem = w.getComputedStyle(AE.texto).textShadow !== "none";
  AE.texto.style.setProperty("text-shadow", tem ? "none" : "0 2px 14px rgba(0,0,0,.55)", "important");
  aeGuarda(); aeFerramentas();
}
function aeSombraD(){
  if (!AE.texto) return; var w = aeDoc().defaultView, des = aeDestaques(AE.texto); if (!des.length) return;
  var tem = w.getComputedStyle(des[0]).boxShadow !== "none";
  des.forEach(function(x){ x.style.setProperty("box-shadow", tem ? "none" : "0 6px 18px rgba(0,0,0,.35)", "important"); });
  aeGuarda(); aeFerramentas();
}
function aeTam(f){
  var t = AE.texto; if (!t) return; var cs = aeDoc().defaultView.getComputedStyle(t);
  var fs = parseFloat(cs.fontSize), lh = parseFloat(cs.lineHeight);
  t.style.setProperty("font-size", Math.max(8, Math.round(fs * f * 10) / 10) + "px", "important");
  if (isFinite(lh)) t.style.setProperty("line-height", Math.round(lh * f * 10) / 10 + "px", "important");
  aeGuarda();
}
/* Texto novo: caixa absoluta na raiz da arte (data-ae-novo), com a letra do bloco de texto principal.
   Muda de lugar pela alça ⠿, que fica fora da arte (no palco) e não entra no html salvo. */
function aeBlocoPrincipal(raiz){
  var melhor = null, n = 0;
  Array.prototype.forEach.call(raiz.querySelectorAll(AE_BLOCO), function(x){
    if (x.closest("[data-ae-novo]")) return; var k = (x.textContent || "").trim().length; if (k > n){ n = k; melhor = x; }
  });
  if (melhor) return melhor;
  var tw = aeDoc().createTreeWalker(raiz, 4), t;
  while ((t = tw.nextNode())){
    if (!t.data.trim() || !t.parentElement || t.parentElement.closest("[data-ae-novo]")) continue;
    var b = aeBlocoDe(t.parentElement, raiz), k = b ? (b.textContent || "").trim().length : 0;
    if (k > n){ n = k; melhor = b; }
  }
  return melhor;
}
/* A caixa nova fica fora dos seletores da arte (ex.: .t p b): a letra e o realce vêm copiados do estilo calculado. */
var AE_EST_NOVO = ["font-family","font-weight","font-style","font-size","line-height","letter-spacing","text-transform","color"];
var AE_EST_REALCE = ["color","background-color","padding-top","padding-right","padding-bottom","padding-left","margin-left","margin-right","border-radius","font-weight","font-style","text-decoration-line","box-shadow","box-decoration-break","-webkit-box-decoration-break"];
/* Arte sem bloco de texto (foto, print, vídeo): a caixa nova nasce no Typewriter dos stories v3
   (Courier New Bold branca com sombra) e o destaque no realce coral arredondado do gerador. */
var AE_TEXTO_PADRAO = {"font-family":"CN, 'Courier New', Courier, monospace","font-weight":"700","font-style":"normal","font-size":"44px","line-height":"90px","letter-spacing":"0px","color":"#ffffff","text-shadow":"0 2px 14px rgba(0,0,0,.55)"};
var AE_REALCE_PADRAO = {"background-color":"#ff585e","color":"#ffffff","padding":"13px 16px","margin":"0 -4px","border-radius":"14px","font-weight":"inherit","text-shadow":"none","-webkit-box-decoration-break":"clone","box-decoration-break":"clone"};
function aePoeEstilos(x, est){ Object.keys(est).forEach(function(k){ x.style.setProperty(k, est[k]); }); }
function aeCopiaEstilo(x, ref, props){ var cs = aeDoc().defaultView.getComputedStyle(ref); props.forEach(function(k){ var v = cs.getPropertyValue(k); if (v) x.style.setProperty(k, v); }); }
function aeRealceRef(raiz){
  var lst = raiz.querySelectorAll(aeRealceSel());
  for (var i = 0; i < lst.length; i++){ if (!lst[i].closest("[data-ae-novo]")) return lst[i]; }
  return null;
}
function aeNovoTexto(){
  var raiz = aeRaiz(); if (!raiz || !AE.aberto || !AE.pronto || AE.salvando) return;
  clearTimeout(aeTimerTexto); aeGuarda();
  var d = aeDoc(), w = d.defaultView, b = AE.arte.base;
  if (w.getComputedStyle(raiz).position === "static") raiz.style.position = "relative";
  var cx = d.createElement("div"), s = cx.style;
  cx.setAttribute("data-ae-novo", "1"); cx.textContent = "Novo texto";
  s.position = "absolute"; s.zIndex = "50"; s.margin = "0"; s.padding = "0"; s.boxSizing = "border-box";
  s.width = "max-content"; s.maxWidth = "85%"; s.textAlign = "center"; s.overflowWrap = "break-word";
  var principal = aeBlocoPrincipal(raiz);
  if (principal) aeCopiaEstilo(cx, principal, AE_EST_NOVO); else aePoeEstilos(cx, AE_TEXTO_PADRAO);
  raiz.appendChild(cx);
  var rw = Math.min(raiz.clientWidth || b.w, b.w), rh = Math.min(raiz.clientHeight || b.h, b.h);
  s.left = Math.max(0, Math.round((rw - cx.offsetWidth) / 2)) + "px"; s.top = Math.max(0, Math.round((rh - cx.offsetHeight) / 2)) + "px";
  aeSoltaTexto(); aeSoltaImg();
  AE.texto = cx; cx.setAttribute("contenteditable", "true"); cx.setAttribute("data-ae-ed", ""); cx.setAttribute("spellcheck", "false");
  cx.focus();
  var r = d.createRange(); r.selectNodeContents(cx); var sel = d.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  aeMsg(""); aeGuarda(); aeFerramentas();
}
function aeApagaTexto(){
  var t = AE.texto; if (!t || !t.hasAttribute("data-ae-novo") || AE.salvando) return;
  AE.texto = null; if (t.parentNode) t.parentNode.removeChild(t);
  aeGuarda(); aeFerramentas();
}
function aePoeAlca(){
  var t = AE.aberto && !AE.salvando && AE.texto && AE.texto.hasAttribute("data-ae-novo") && AE.texto.isConnected ? AE.texto : null;
  aeAlca.hidden = !t; if (!t) return;
  var pr = el("ae-palco").getBoundingClientRect(), ir = aeIf.getBoundingClientRect(), k = ir.width / AE.arte.base.w, br = t.getBoundingClientRect();
  var x = ir.left - pr.left + br.left * k - 42, y = ir.top - pr.top + br.top * k;
  aeAlca.style.left = Math.max(2, Math.min(pr.width - 38, x)) + "px"; aeAlca.style.top = Math.max(2, Math.min(pr.height - 38, y)) + "px";
}
var aeArr = null;
aeAlca.addEventListener("pointerdown", function(e){
  var t = AE.texto; if (!AE.aberto || AE.salvando || !t || !t.hasAttribute("data-ae-novo")) return;
  e.preventDefault(); try { aeAlca.setPointerCapture(e.pointerId); } catch (_){}
  aeArr = {id: e.pointerId, x: e.clientX, y: e.clientY, l: parseFloat(t.style.left) || t.offsetLeft, t: parseFloat(t.style.top) || t.offsetTop, k: aeIf.getBoundingClientRect().width / AE.arte.base.w, el: t, moveu: false};
});
aeAlca.addEventListener("pointermove", function(e){
  if (!aeArr || e.pointerId !== aeArr.id || !AE.aberto) return;
  var t = aeArr.el, raiz = t.parentElement, b = AE.arte.base; if (!raiz) return;
  var l = aeArr.l + (e.clientX - aeArr.x) / aeArr.k, tp = aeArr.t + (e.clientY - aeArr.y) / aeArr.k;
  l = Math.max(0, Math.min(Math.min(raiz.clientWidth || b.w, b.w) - t.offsetWidth, l));
  tp = Math.max(0, Math.min(Math.min(raiz.clientHeight || b.h, b.h) - t.offsetHeight, tp));
  t.style.left = Math.round(l) + "px"; t.style.top = Math.round(tp) + "px"; aeArr.moveu = true; aePoeAlca();
});
function aeSoltaAlca(e){ if (!aeArr || e.pointerId !== aeArr.id) return; var m = aeArr.moveu; aeArr = null; if (m && AE.aberto) aeGuarda(); }
aeAlca.addEventListener("pointerup", aeSoltaAlca);
aeAlca.addEventListener("pointercancel", aeSoltaAlca);
/* Os botões não tiram o foco (e a seleção) do texto da arte. */
["ae-destaque","ae-menor","ae-maior","ae-sombra","ae-sombra-d","ae-cor-orig","ae-desf","ae-ref","ae-novo","ae-apagar","ae-alca"].forEach(function(k){ el(k).addEventListener("mousedown", function(e){ e.preventDefault(); }); });
el("ae-novo").addEventListener("click", aeNovoTexto);
el("ae-apagar").addEventListener("click", aeApagaTexto);
el("ae-destaque").addEventListener("click", aeDestaque);
el("ae-menor").addEventListener("click", function(){ aeTam(1 / 1.08); });
el("ae-maior").addEventListener("click", function(){ aeTam(1.08); });
el("ae-sombra").addEventListener("click", aeSombra);
el("ae-sombra-d").addEventListener("click", aeSombraD);
el("ae-cor").addEventListener("input", aeCor);
el("ae-cor-d").addEventListener("input", aeCorD);
el("ae-cor-orig").addEventListener("click", aeCorOrig);
el("ae-desf").addEventListener("click", function(){ aeVolta(-1); });
el("ae-ref").addEventListener("click", function(){ aeVolta(1); });
function aeLiga(d){
  var st = d.createElement("style"); st.id = "c10-ae-estilo";
  st.textContent = "[data-ae-ed]{outline:4px dashed #126eff!important;outline-offset:8px;cursor:text}[data-ae-img-sel]{outline:6px solid #126eff!important;outline-offset:-6px}body{cursor:pointer}[data-ae-oculto]{visibility:hidden!important}" + (AE.video ? "html,body{background:transparent!important}" : "");
  d.head.appendChild(st);
  d.addEventListener("click", aeEscolhe);
  d.addEventListener("input", aeGuardaDepois);
  d.addEventListener("keydown", function(e){
    var k = e.key.toLowerCase();
    if (e.key === "Enter"){ e.preventDefault(); d.execCommand("insertLineBreak"); return; }
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y")){ e.preventDefault(); aeVolta(k === "y" || e.shiftKey ? 1 : -1); return; }
    if (e.key === "Escape"){ e.preventDefault(); fechaArte(); }
  });
  d.addEventListener("paste", function(e){ e.preventDefault(); var t = (e.clipboardData || window.clipboardData).getData("text/plain"); d.execCommand("insertText", false, t); });
  d.addEventListener("drop", function(e){ e.preventDefault(); });
}
function abreArte(alvo, arteId, video){
  if (AE.aberto) return;
  AE = {aberto: true, alvo: alvo, arteId: arteId || "", arte: null, css: "", cssNovo: "", passos: [], i: 0, salvo: null, fichas: new Map(), dados: [], texto: null, img: null, pronto: false, salvando: false,
    video: video || null, videoUrl: "", baixarUrl: "", exportando: false, exp: null, volta: document.activeElement};
  var meu = AE;
  el("ae-tit").textContent = video ? "Vídeo com texto" : alvo.col === "dias" ? "Editar story" : "Editar slide";
  el("ae-rot").textContent = alvo.rot || "";
  el("ae").classList.toggle("c10-ae-modo-video", !!video);
  el("ae-dica").textContent = video ? "Toque em + Texto para escrever por cima do vídeo. Arraste pela alça ⠿." : "Toque num texto para reescrever. Toque numa foto ou print para trocar a imagem.";
  el("ae-gvideo").hidden = !video; el("ae-video").hidden = true; el("ae-prog").hidden = true; el("ae-baixar").hidden = true; el("ae-gtempo").hidden = true;
  el("ae-salvar").textContent = video ? "Exportar vídeo" : "Salvar";
  el("ae-vid").textContent = video ? "🎬 Trocar vídeo" : "🎬 Vídeo com texto";
  el("ae-gtexto").hidden = true; el("ae-gimg").hidden = true; aeAlca.hidden = true;
  el("ae-carregando").hidden = false; el("ae-carregando").textContent = video ? "Abrindo o vídeo…" : "Carregando a arte…";
  aeIf.style.visibility = "hidden"; aeIf.removeAttribute("srcdoc");
  aeMsg(""); aeVersoes(); aeSincroniza();
  el("ae").hidden = false; document.body.style.overflow = "hidden"; el("ae-cancelar").focus();
  (video ? aeArteVideo(alvo, video) : arteId ? aeBusca(arteId) : aeArteDaImagem(alvo)).then(function(j){
    if (AE !== meu) return;
    AE.arte = j.arte; AE.css = j.css; AE.cssNovo = j.cssNovo || "";
    aeTamanho();
    return new Promise(function(ok){
      aeIf.onload = function(){ aeIf.onload = null; ok(); };
      aeIf.srcdoc = aeSrcdoc(j.arte, j.css);
    }).then(function(){
      var d = aeDoc();
      return (d.fonts ? d.fonts.ready : Promise.resolve()).then(function(){
        return Promise.all(Array.prototype.map.call(d.images, function(i){ return i.decode ? i.decode().catch(function(){}) : null; }));
      });
    }).then(function(){
      if (AE !== meu) return;
      aeLiga(aeDoc());
      if (AE.video) aeVideoRestaura();
      AE.passos = [aeFicha(aeLimpo(aeRaiz()))]; AE.i = 0; AE.pronto = true;
      el("ae-carregando").hidden = true; aeIf.style.visibility = ""; aeTamanho(); aeSincroniza();
      if (AE.video) aeVideoPronto();
    });
  }).catch(function(e){
    if (AE !== meu) return;
    el("ae-carregando").textContent = "Não consegui abrir " + (video ? "o vídeo" : "a arte") + " (" + (e && (e.code || e.message) || "erro") + ").";
  });
}
function fechaArte(forcar){
  if (!AE.aberto) return;
  if (AE.exportando && !forcar){ if (!window.confirm("Parar a gravação do vídeo?")) return; aeParaExport(); forcar = true; }
  if (AE.salvando && !forcar) return;
  clearTimeout(aeTimerTexto);
  if (!forcar && AE.pronto){ aeGuarda(); if (aeMudou() && !window.confirm(AE.video ? "Descartar os textos deste vídeo?" : "Descartar as alterações desta arte?")) return; }
  var v = AE.volta;
  if (AE.exp) aeParaExport();
  var ve = el("ae-video"); ve.pause(); ve.removeAttribute("src"); try { ve.load(); } catch(e){} ve.hidden = true;
  if (AE.videoUrl) URL.revokeObjectURL(AE.videoUrl);
  if (AE.baixarUrl) URL.revokeObjectURL(AE.baixarUrl);
  el("ae").classList.remove("c10-ae-modo-video"); el("ae-gvideo").hidden = true; el("ae-baixar").removeAttribute("href");
  AE = {aberto: false}; aeArr = null; aeAlca.hidden = true;
  el("ae").hidden = true; document.body.style.overflow = ""; aeIf.removeAttribute("srcdoc"); aeIf.onload = null;
  if (v && document.contains(v) && v.focus) v.focus({preventScroll: true});
}
el("ae-cancelar").addEventListener("click", function(){ fechaArte(); });
ouvir(document, "keydown", function(e){
  if (!AE.aberto) return;
  if (e.key === "Escape"){ e.preventDefault(); fechaArte(); }
  else prendeFoco(el("ae"), e);
});
ouvir(window, "resize", aeTamanho);
/* Versões: a imagem atual veio de uma edição? Então dá para voltar à anterior. */
function aeVersaoAtual(){
  var doc = docAtual(AE.alvo.col, AE.alvo.id), vs = doc && Array.isArray(doc.versoes) ? doc.versoes : [];
  for (var i = vs.length - 1; i >= 0; i--){ var v = vs[i]; if (v && v.para === AE.alvo.img && ASSET_RE.test(String(v.de || "")) && /^[a-f0-9]{32}$/.test(String(v.arteDe || ""))) return v; }
  return null;
}
function aeVersoes(){
  var v = AE.video ? null : aeVersaoAtual();
  el("ae-gver").hidden = !v;
  var m = v && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(String(v.em || ""));
  if (v) el("ae-ver-info").textContent = m ? "Esta versão é de " + m[3] + "/" + m[2] + "/" + m[1] + " às " + m[4] + "." : "";
}
function aeAplica(de, para, arteId, arteDe){
  var alvo = AE.alvo, corpo = {col: alvo.col, id: alvo.id, de: de, para: para, arte: arteId};
  if (arteDe) corpo.arteDe = arteDe; /* imagem que não tinha arte: a arte da original vira a versão anterior */
  return comTentativas(function(){ return pedir("POST", "/redes/arte/aplicar", corpo); }).then(function(j){
    var data = j && objPuro(j.data) ? j.data : null;
    if (data){
      var st = colEstado(alvo.col), dd = st.docs.filter(function(x){ return String(x.id) === String(alvo.id); })[0];
      if (dd) dd.data = data;
      var lista = alvo.col === "dias" ? dias : feed, item = lista.filter(function(x){ return x.id === String(alvo.id); })[0];
      if (item){ Object.keys(item).forEach(function(k){ if (k !== "id") delete item[k]; }); Object.assign(item, data); item.id = String(alvo.id); }
    }
    renderDetalhe(true); recarregarLogo(alvo.col);
    return j;
  });
}
el("ae-voltar").addEventListener("click", function(){
  var v = aeVersaoAtual(); if (!v || AE.salvando) return;
  if (!window.confirm("Voltar à versão anterior desta arte? A versão atual fica guardada no histórico.")) return;
  var meu = AE; AE.salvando = true; aeSincroniza(); aeMsg("Voltando à versão anterior…");
  aeAplica(AE.alvo.img, String(v.de), String(v.arteDe)).then(function(){ if (AE === meu){ AE.salvando = false; fechaArte(true); } },
    function(e){ if (AE !== meu) return; AE.salvando = false; aeSincroniza(); aeMsg("Não consegui voltar (" + (e && (e.code || e.message) || "erro") + "). Nada foi trocado.", true); });
});
function aeSalvar(){
  if (!AE.aberto || !AE.pronto || AE.salvando) return;
  clearTimeout(aeTimerTexto); aeGuarda();
  if (!aeMudou()){ aeMsg("Nada mudou nesta arte."); return; }
  var meu = AE, alvo = AE.alvo, raiz = aeRaiz(), d = aeDoc(), arte = AE.arte, novo = null, blob = null, arteDe = "";
  if (!docAtual(alvo.col, alvo.id)){ aeMsg("Não achei o documento deste dia. Feche e atualize a página.", true); return; }
  aeSoltaTexto(); aeSoltaImg(); aeFerramentas();
  AE.salvando = true; aeSincroniza(); aeMsg("Gerando a imagem…");
  var html = aeLimpo(raiz), estilo = d.getElementById("c10-ae-estilo");
  aeCarregaLib().then(function(ms){
    if (estilo) estilo.disabled = true;
    return (d.fonts ? d.fonts.ready : Promise.resolve()).then(function(){
      return ms.domToBlob(raiz, {width: arte.base.w, height: arte.base.h, scale: arte.px.w / arte.base.w, type: "image/png"});
    });
  }).then(function(b){
    if (estilo) estilo.disabled = false;
    if (!b || !b.size) throw new Error("a imagem saiu vazia");
    blob = b; aeMsg("Enviando a imagem nova…");
    return sobeImagem(b);
  }).then(function(id){
    novo = id; IMG_BLOB.set(id, Promise.resolve(blob));
    if (novo === alvo.img) throw new Error("a imagem nova saiu igual à atual");
    if (meu.arteId) return null;
    aeMsg("Guardando a imagem original como versão anterior…");
    return aeGravaArte(meu, arte).then(function(j){ arteDe = j.id; AE_ARTES.set(arteDe, Promise.resolve({arte: Object.assign({}, arte, {css: j.cssId || arte.css}), css: meu.css})); });
  }).then(function(){
    aeMsg("Guardando a arte editável…");
    return aeGravaArte(meu, Object.assign({}, arte, {html: html}));
  }).then(function(j){
    var arteId = j.id;
    AE_ARTES.set(arteId, Promise.resolve({arte: Object.assign({}, arte, {html: html, css: j.cssId || arte.css}), css: meu.css}));
    aeMsg("Trocando a imagem no " + (alvo.col === "dias" ? "dia" : "post") + "…");
    return aeAplica(alvo.img, novo, arteId, arteDe);
  }).then(function(){ if (AE === meu){ AE.salvando = false; fechaArte(true); } },
    function(e){
      if (estilo) estilo.disabled = false;
      if (AE !== meu) return;
      AE.salvando = false; aeSincroniza();
      aeMsg((e && e.status === 409 ? "A imagem mudou enquanto você editava. Cancele e abra de novo." : "Não consegui salvar (" + (e && (e.code || e.message) || "erro") + "). A imagem do " + (alvo.col === "dias" ? "story" : "slide") + " não foi trocada."), true);
    });
}
el("ae-salvar").addEventListener("click", function(){ if (AE.video) aeExportaVideo(); else aeSalvar(); });
/* Grava a arte; na primeira vez de uma arte sem css gravado, manda o css junto (depois vale o id). */
function aeGravaArte(meu, a){
  var corpo = {arte: a}; if (meu.cssNovo) corpo.css = meu.cssNovo;
  return comTentativas(function(){ return pedir("POST", "/redes/arte", corpo); }).then(function(j){
    var id = String(j && j.id || ""); if (!/^[a-f0-9]{32}$/.test(id)) throw new Error("o servidor não devolveu o id da arte");
    if (meu.cssNovo && /^[a-f0-9]{32}$/.test(String(j.cssId || ""))){ meu.arte.css = String(j.cssId); meu.cssNovo = ""; }
    return {id: id, cssId: String(j.cssId || "")};
  });
}

/* ---------- vídeo com texto ---------- */
var aeVidAlvo = null, aeVe = el("ae-video");
function aeEscolheVideo(alvo){
  if (AE.aberto && AE.salvando) return;
  aeVidAlvo = {col: alvo.col, id: alvo.id, n: alvo.n, rot: alvo.rot};
  var inp = el("ae-vid-arq"); inp.value = ""; inp.click();
}
el("ae-vid").addEventListener("click", function(){ if (AE.aberto && AE.pronto) aeEscolheVideo(AE.alvo); });
el("ae-vid-arq").addEventListener("change", function(){
  var inp = el("ae-vid-arq"), f = inp.files && inp.files[0], alvo = aeVidAlvo;
  aeVidAlvo = null; inp.value = "";
  if (!f || !alvo) return;
  if (!/^video\//.test(f.type || "") && !/\.(mp4|mov|m4v|webm)$/i.test(f.name || "")){ if (AE.aberto) aeMsg("Escolha um arquivo de vídeo.", true); else aviso("Escolha um arquivo de vídeo."); return; }
  if (AE.aberto && AE.video && AE.alvo.col === alvo.col && AE.alvo.id === alvo.id && AE.alvo.n === alvo.n){
    /* trocar o vídeo: os textos ficam */
    var meu = AE; aeMsg("Abrindo o vídeo…");
    aeVideoCarrega(f).then(function(){ if (AE === meu){ aeVideoPronto(); aeMsg(""); } }, function(e){ if (AE === meu) aeMsg("Não consegui abrir esse vídeo (" + (e && e.message || "erro") + ").", true); });
    return;
  }
  if (AE.aberto){ fechaArte(); if (AE.aberto) return; }
  abreArte(alvo, "", f);
});
function aeVideoCarrega(arquivo){
  var meu = AE;
  if (meu.videoUrl) URL.revokeObjectURL(meu.videoUrl);
  meu.videoUrl = URL.createObjectURL(arquivo); meu.video = arquivo;
  return new Promise(function(ok, falha){
    var tm = setTimeout(function(){ fim(); falha(new Error("o vídeo não carregou")); }, 30000);
    function fim(){ clearTimeout(tm); aeVe.removeEventListener("loadedmetadata", bom); aeVe.removeEventListener("error", ruim); }
    function bom(){ fim(); ok(aeVe); }
    function ruim(){ fim(); falha(new Error("formato que o navegador não abre")); }
    aeVe.addEventListener("loadedmetadata", bom); aeVe.addEventListener("error", ruim);
    aeVe.src = meu.videoUrl; aeVe.load();
  });
}
function aeVideoPronto(){
  var d = isFinite(aeVe.duration) ? aeVe.duration : 0;
  aeVe.hidden = false; el("ae-vt").max = String(Math.max(0.1, Math.round(d * 10) / 10)); el("ae-vt").value = "0";
  try { aeVe.currentTime = 0.01; } catch(e){}
  aeVideoRot(); aeVideoVis();
}
function aeSeg(t){ return (Math.round(t * 10) / 10).toFixed(1).replace(".", ",") + " s"; }
function aeVideoRot(){
  var d = isFinite(aeVe.duration) ? aeVe.duration : 0;
  el("ae-vt-rot").textContent = aeSeg(aeVe.currentTime || 0) + " de " + aeSeg(d);
  el("ae-play").textContent = aeVe.paused ? "▶ Tocar" : "❚❚ Pausar";
}
/* Janela de tempo da caixa: aparece aos de, some aos ate (sem valor = início / fim do vídeo). */
function aeJanela(x){
  var de = parseFloat(x.getAttribute("data-ae-de")), ate = parseFloat(x.getAttribute("data-ae-ate"));
  return {de: isFinite(de) && de > 0 ? de : 0, ate: isFinite(ate) && ate > 0 ? ate : Infinity};
}
/* Prévia: esconde a caixa fora da janela de tempo (menos a que está sendo editada). */
function aeVideoVis(){
  var raiz = AE.aberto && AE.video ? aeRaiz() : null; if (!raiz) return;
  var t = aeVe.currentTime || 0;
  Array.prototype.forEach.call(raiz.querySelectorAll("[data-ae-novo]"), function(x){
    var j = aeJanela(x);
    if (x === AE.texto || (t >= j.de && t < j.ate)) x.removeAttribute("data-ae-oculto"); else x.setAttribute("data-ae-oculto", "");
  });
}
function aeVideoRestaura(){
  var doc = docAtual(AE.alvo.col, AE.alvo.id), vt = doc && objPuro(doc.videoTextos) ? doc.videoTextos[String(AE.alvo.n)] : null, raiz = aeRaiz();
  if (!raiz || !vt || !Array.isArray(vt.textos)) return;
  var n = 0;
  vt.textos.forEach(function(t){ if (t && typeof t.html === "string" && /^<div\b[^>]*\bdata-ae-novo=/.test(t.html)){ raiz.insertAdjacentHTML("beforeend", t.html); n++; } });
  var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/.exec(String(vt.em || ""));
  if (n) aeMsg("Os textos da última exportação voltaram" + (m ? " (" + m[3] + "/" + m[2] + " às " + m[4] + ")" : "") + ".");
}
aeVe.addEventListener("timeupdate", function(){ if (!AE.video) return; if (document.activeElement !== el("ae-vt")) el("ae-vt").value = String(aeVe.currentTime || 0); aeVideoRot(); aeVideoVis(); });
aeVe.addEventListener("play", aeVideoRot);
aeVe.addEventListener("pause", aeVideoRot);
el("ae-vt").addEventListener("input", function(){ if (!AE.video) return; try { aeVe.currentTime = +el("ae-vt").value; } catch(e){} aeVideoRot(); aeVideoVis(); });
el("ae-play").addEventListener("click", function(){
  if (!AE.video || AE.salvando) return;
  if (aeVe.paused){ var p = aeVe.play(); if (p && p.catch) p.catch(function(){ aeMsg("O navegador não deixou tocar o vídeo.", true); }); }
  else aeVe.pause();
});
function aeTempo(){
  var t = AE.texto; if (!t || !AE.video || !t.hasAttribute("data-ae-novo")) return;
  [["ae-tde","data-ae-de"],["ae-tate","data-ae-ate"]].forEach(function(p){
    var v = parseFloat(String(el(p[0]).value).replace(",", "."));
    if (isFinite(v) && v > 0) t.setAttribute(p[1], String(Math.round(v * 10) / 10)); else t.removeAttribute(p[1]);
  });
  aeGuarda(); aeVideoVis();
}
el("ae-tde").addEventListener("change", aeTempo);
el("ae-tate").addEventListener("change", aeTempo);
/* Exportação: quadros num canvas 1080x1920 (vídeo em cover + cada caixa de texto renderizada uma vez
   como PNG transparente pelo modern-screenshot), gravados com MediaRecorder em tempo real; o áudio
   do vídeo entra pelo WebAudio (ou captureStream do vídeo). MP4 onde o navegador grava MP4
   (Safari, Chrome recente); senão WebM com aviso. */
var AE_TIPOS_VIDEO = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2","video/mp4;codecs=avc1,mp4a","video/mp4","video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"];
function aeTipoVideo(){
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  for (var i = 0; i < AE_TIPOS_VIDEO.length; i++){ try { if (MediaRecorder.isTypeSupported(AE_TIPOS_VIDEO[i])) return AE_TIPOS_VIDEO[i]; } catch(e){} }
  return "";
}
function aeAgoraSP(){ return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 19) + "-03:00"; }
function aeParaExport(){
  var x = AE.exp; if (!x) return;
  x.parado = true;
  try { x.ve.pause(); } catch(e){}
  try { if (x.rec && x.rec.state !== "inactive") x.rec.stop(); } catch(e){}
}
function aeFimExport(meu){
  var x = meu.exp; meu.exp = null; meu.salvando = false; meu.exportando = false;
  if (x){
    try { x.ve.pause(); x.ve.removeAttribute("src"); x.ve.load(); } catch(e){}
    if (x.ve.parentNode) x.ve.parentNode.removeChild(x.ve);
    try { if (x.actx && x.actx.close) x.actx.close(); } catch(e){}
  }
  if (AE === meu) el("ae-prog").hidden = true;
}
function aeExportaVideo(){
  if (!AE.aberto || !AE.pronto || AE.salvando || !AE.video || !AE.videoUrl) return;
  var tipo = aeTipoVideo();
  if (!tipo || !document.createElement("canvas").captureStream){ aeMsg("Este navegador não grava vídeo. Use o Chrome no Mac ou o Safari do iPhone (iOS 14.5 ou mais novo).", true); return; }
  clearTimeout(aeTimerTexto); aeGuarda();
  var meu = AE, alvo = AE.alvo, raiz = aeRaiz(), d = aeDoc(), estilo = d.getElementById("c10-ae-estilo");
  aeSoltaTexto(); aeSoltaImg(); aeFerramentas();
  aeVe.pause();
  /* Dentro do toque (o Safari só deixa aqui): o áudio e o play do vídeo que vai ser gravado. */
  var ve = document.createElement("video"), AC = window.AudioContext || window.webkitAudioContext, actx = null, faixa = null;
  ve.playsInline = true; ve.setAttribute("playsinline", ""); ve.setAttribute("webkit-playsinline", ""); ve.preload = "auto"; ve.src = meu.videoUrl;
  ve.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1";
  document.body.appendChild(ve);
  try {
    if (AC){ actx = new AC(); var fonte = actx.createMediaElementSource(ve), destino = actx.createMediaStreamDestination(); fonte.connect(destino); faixa = destino.stream.getAudioTracks()[0] || null; if (actx.resume) actx.resume(); }
  } catch(e){ actx = null; faixa = null; }
  meu.exp = {ve: ve, actx: actx, rec: null, parado: false, fim: false, gravando: false};
  var destrava = ve.play(); if (destrava && destrava.then) destrava.then(function(){ if (meu.exp && !meu.exp.gravando) ve.pause(); }, function(){});
  meu.salvando = true; meu.exportando = true; aeSincroniza();
  var prog = el("ae-prog"); prog.hidden = false; prog.value = 0; el("ae-baixar").hidden = true;
  aeMsg("Preparando os textos…");
  var caixas = Array.prototype.filter.call(raiz.querySelectorAll("[data-ae-novo]"), function(x){ return (x.textContent || "").trim(); });
  var camadas = [];
  aeCarregaLib().then(function(ms){
    if (estilo) estilo.disabled = true;
    var todos = Array.prototype.slice.call(raiz.querySelectorAll("[data-ae-novo]"));
    function repoe(){ todos.forEach(function(x){ x.style.removeProperty("visibility"); }); if (estilo) estilo.disabled = false; }
    return (d.fonts ? d.fonts.ready : Promise.resolve()).then(function(){
      var seq = Promise.resolve();
      caixas.forEach(function(cx){
        seq = seq.then(function(){
          if (!meu.exp || meu.exp.parado) return;
          todos.forEach(function(x){ x.style.setProperty("visibility", x === cx ? "visible" : "hidden"); });
          return ms.domToCanvas(raiz, {width: 1080, height: 1920, scale: 1}).then(function(c){ var j = aeJanela(cx); camadas.push({cv: c, de: j.de, ate: j.ate}); });
        });
      });
      return seq;
    }).then(repoe, function(e){ repoe(); throw e; });
  }).then(function(){
    if (AE !== meu || !meu.exp || meu.exp.parado){ var c = new Error("parado"); c.parado = true; throw c; }
    aeMsg("Gravando o vídeo… (leva o tempo do vídeo; deixe esta tela aberta)");
    return new Promise(function(ok, falha){
      if (ve.readyState >= 1) return ok();
      ve.addEventListener("loadedmetadata", function(){ ok(); }, {once: true});
      ve.addEventListener("error", function(){ falha(new Error("não consegui ler o vídeo")); }, {once: true});
    }).then(function(){ return aeGrava(meu, ve, camadas, tipo, faixa); });
  }).then(function(blob){
    if (AE !== meu) return null;
    var webm = /webm/i.test(blob.type), nome = (alvo.col === "dias" ? "story-" : "feed-") + alvo.id + "-" + alvo.n + (webm ? ".webm" : ".mp4");
    if (meu.baixarUrl) URL.revokeObjectURL(meu.baixarUrl);
    meu.baixarUrl = URL.createObjectURL(blob);
    var a = el("ae-baixar"); a.href = meu.baixarUrl; a.download = nome; a.textContent = "Baixar " + nome; a.hidden = false;
    try { a.click(); } catch(e){}
    aeMsg("Guardando os textos…");
    return aeGuardaTextos(meu, caixas).then(function(){ return {nome: nome, webm: webm}; }, function(e){ return {nome: nome, webm: webm, erro: e}; });
  }).then(function(r){
    aeFimExport(meu);
    if (!r || AE !== meu) return;
    meu.salvo = meu.passos[meu.i]; aeSincroniza();
    aeMsg("Vídeo pronto: " + r.nome + "." + (r.webm ? " Saiu em WebM porque este navegador não grava MP4 (o Instagram pode recusar; no Safari do iPhone e no Chrome recente sai MP4)." : "") +
      (r.erro ? " Não consegui guardar os textos no " + (alvo.col === "dias" ? "dia" : "post") + " (" + (r.erro.code || r.erro.message || "erro") + ")." : " Os textos ficaram guardados; o vídeo não fica guardado."), !!r.erro);
  }, function(e){
    var estiloAgora = AE === meu ? aeDoc() && aeDoc().getElementById("c10-ae-estilo") : null; if (estiloAgora) estiloAgora.disabled = false;
    aeFimExport(meu);
    if (AE !== meu) return;
    aeSincroniza();
    aeMsg(e && e.parado ? "Gravação parada." : "Não consegui exportar o vídeo (" + (e && (e.code || e.message) || "erro") + ").", !(e && e.parado));
  });
}
function aeGrava(meu, ve, camadas, tipo, faixa){
  return new Promise(function(ok, falha){
    var W = 1080, H = 1920, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    var cx = cv.getContext("2d"), stream = cv.captureStream(30), rec, partes = [], rodando = true;
    var vw = ve.videoWidth || W, vh = ve.videoHeight || H, k = Math.max(W / vw, H / vh), dw = vw * k, dh = vh * k, dx = (W - dw) / 2, dy = (H - dh) / 2;
    function quadro(){
      var t = ve.currentTime || 0;
      cx.fillStyle = "#000"; cx.fillRect(0, 0, W, H);
      try { cx.drawImage(ve, dx, dy, dw, dh); } catch(e){}
      camadas.forEach(function(c){ if (t >= c.de && t < c.ate) cx.drawImage(c.cv, 0, 0, W, H); });
      var dur = ve.duration;
      if (isFinite(dur) && dur > 0 && AE === meu){ var p = Math.min(1, t / dur); el("ae-prog").value = p; aeMsg("Gravando o vídeo… " + Math.round(p * 100) + "% (leva o tempo do vídeo; deixe esta tela aberta)"); }
    }
    function laco(){ if (!rodando) return; quadro(); requestAnimationFrame(laco); }
    function comeca(){
      if (faixa) stream.addTrack(faixa);
      try { rec = new MediaRecorder(stream, {mimeType: tipo, videoBitsPerSecond: 8000000, audioBitsPerSecond: 128000}); }
      catch(e){ try { rec = new MediaRecorder(stream); } catch(e2){ rodando = false; falha(e2); return; } }
      meu.exp.rec = rec;
      rec.ondataavailable = function(e){ if (e.data && e.data.size) partes.push(e.data); };
      rec.onerror = function(){ rodando = false; falha(new Error("a gravação falhou")); };
      rec.onstop = function(){
        rodando = false;
        if (!meu.exp || (meu.exp.parado && !meu.exp.fim)){ var c = new Error("parado"); c.parado = true; falha(c); return; }
        if (!partes.length){ falha(new Error("a gravação saiu vazia")); return; }
        ok(new Blob(partes, {type: String(rec.mimeType || tipo).split(";")[0]}));
      };
      ve.onended = function(){ quadro(); if (meu.exp) meu.exp.fim = true; setTimeout(function(){ try { if (rec.state !== "inactive") rec.stop(); } catch(e){} }, 150); };
      quadro();
      rec.start(1000);
      laco();
    }
    meu.exp.gravando = true;
    ve.pause();
    try { ve.currentTime = 0; } catch(e){}
    var pl = ve.play();
    (pl && pl.then ? pl : Promise.resolve()).then(function(){
      if (!faixa){
        /* sem WebAudio: o áudio vem do próprio vídeo, quando o navegador tem captureStream */
        try { var s = ve.captureStream ? ve.captureStream() : ve.mozCaptureStream ? ve.mozCaptureStream() : null; faixa = s ? s.getAudioTracks()[0] || null : null; } catch(e){ faixa = null; }
      }
      if (!meu.exp || meu.exp.parado){ var c = new Error("parado"); c.parado = true; falha(c); return; }
      comeca();
    }, function(){ rodando = false; falha(new Error("o navegador não deixou tocar o vídeo")); });
  });
}
/* Guarda as caixas no documento: videoTextos[n] = {textos: [{html, left, top, de, ate}], em}. */
function aeGuardaTextos(meu, caixas){
  var alvo = meu.alvo, atual = docAtual(alvo.col, alvo.id);
  if (!atual) return Promise.reject(new Error("documento não encontrado"));
  var vt = objPuro(atual.videoTextos) ? Object.assign({}, atual.videoTextos) : {}, k = String(alvo.n);
  if (!caixas.length && !vt[k]) return Promise.resolve();
  vt[k] = {textos: caixas.map(function(x){
    var j = aeJanela(x);
    return {html: aeLimpo(x), left: parseFloat(x.style.left) || 0, top: parseFloat(x.style.top) || 0, de: j.de > 0 ? j.de : null, ate: isFinite(j.ate) ? j.ate : null};
  }), em: aeAgoraSP()};
  return comTentativas(function(){ return atualizaDoc(alvo.col, alvo.id, {videoTextos: vt}); });
}

/* ---------- anúncios: peças só para anúncio (coleção anuncios), fora do feed ---------- */
/* Grupos na ordem do fluxo; nos seletores, ordem alfabética. Nada daqui entra no calendário, no
   quadro, na produção nem no banco de ideias. Falha ao carregar a coleção fica só nesta vista. */
var ST_AN = ["Em preparação","Pronto","No ar","Pausado"], anSel = null, pendAn = false;
function alfabetica(l){ return l.slice().sort(function(a,b){ return a.localeCompare(b,"pt-BR"); }); }
var anF = el("an-frente"), anS = el("an-status");
opts(anF, alfabetica(FRENTES), null, "Todas"); opts(anS, alfabetica(ST_AN), null, "Todos");
[anF, anS].forEach(function(s){ s.addEventListener("change", function(){ renderAnuncios(true); }); });
function txtAn(v){ return typeof v === "string" || typeof v === "number" ? String(v).trim() : ""; }
function statusAn(x){ return txtAn(x.status) || ST_AN[0]; }
function nomeAn(x){ return txtAn(x.nome) || "Anúncio sem nome"; }
function capaAn(x){ var id = objPuro(x.capa) ? String(x.capa.img || "") : ""; return ASSET_RE.test(id) ? id : ""; }
function corAn(x){ var c = COR[txtAn(x.frente)]; return typeof c === "string" ? "--fr:" + c : null; }
function linkAn(url, rotulo, cls){ return h("a",{href:url,target:"_blank",rel:"noopener",class:cls,text:rotulo}); }
function focaCartaoAn(id){ Array.prototype.some.call(el("l-anuncios").querySelectorAll(".c10-an-card"), function(b){ if (b.getAttribute("data-id") !== id) return false; b.focus({preventScroll:true}); return true; }); }
function escolheAn(id){ anSel = anSel === id ? null : id; renderAnuncios(true); focaCartaoAn(id); }
function cartaoAn(x){
  var img = capaAn(x), fmt = txtAn(x.formato) || "Anúncio", fr = txtAn(x.frente);
  return h("button",{type:"button",class:"c10-an-card","data-id":x.id,"aria-expanded":String(anSel === x.id),style:corAn(x),onclick:function(){ escolheAn(x.id); }},
    h("span",{class:"c10-an-mini"}, img ? imgEl(img) : fmt),
    h("span",{class:"c10-an-nm",text:nomeAn(x)}),
    h("span",{class:"c10-an-tags"}, h("span",{class:"pill",text:fmt}), fr ? h("span",{class:"pill fr",text:fr}) : null, h("span",{class:"pill",text:statusAn(x)})));
}
function mudaStatusAn(x, s, msg){
  var antes = statusAn(x), novo = s.value;
  s.disabled = true; msg.className = "muted"; msg.textContent = "Salvando…";
  gravar(db.doc("anuncios/" + x.id).update({status:novo})).then(function(j){
    if (!j){ /* gravar() já mostrou o aviso no topo */
      s.value = antes; s.disabled = false; msg.className = "c10-erro"; msg.textContent = "Não consegui salvar. O status voltou para " + antes + ".";
      return;
    }
    aviso("");
    [docAtual("anuncios", x.id)].concat(anuncios.filter(function(a){ return a.id === x.id; })).forEach(function(o){ if (o) o.status = novo; });
    renderAnuncios(true);
  });
}
function detalheAn(x){
  var img = capaAn(x), dir = h("div",{class:"c10-an-dir"}), tp = txtAn(x.textoPrincipal), tt = txtAn(x.titulo), drive = txtAn(x.drive), fr = txtAn(x.frente);
  var lista = ST_AN.indexOf(statusAn(x)) < 0 ? ST_AN.concat(statusAn(x)) : ST_AN;
  var s = h("select",{"aria-label":"Status do anúncio"}), msg = h("span",{class:"muted",role:"status"});
  opts(s, alfabetica(lista), statusAn(x));
  s.addEventListener("change", function(){ mudaStatusAn(x, s, msg); });
  dir.append(h("div",{class:"c10-an-st"}, "Status", s, msg));
  var ac = h("div",{class:"c10-an-acoes"});
  if (tp) ac.append(botaoCopiar("Copiar texto", tp));
  if (tt) ac.append(botaoCopiar("Copiar título", tt));
  if (drive.indexOf("https://drive.google.com/") === 0) ac.append(linkAn(drive, "Abrir no Drive", "c10-btn"));
  if (ac.childNodes.length) dir.append(ac);
  [["Texto principal",tp],["Título",tt],["Botão",txtAn(x.botao)],["Destino",txtAn(x.destino)],["Público",txtAn(x.publico)],["Observação",txtAn(x.observacao)]].forEach(function(c){
    if (!c[1]) return;
    dir.append(bloco(c[0], h("p",{class:"txt"}, c[0] === "Destino" && c[1].indexOf("https://") === 0 ? linkAn(c[1], c[1]) : c[1])));
  });
  return h("li",{class:"c10-an-det",role:"region","aria-label":"Detalhe do anúncio"},
    h("div",{class:"c10-topo"}, h("h2",{text:nomeAn(x)}), h("button",{type:"button",class:"c10-btn",text:"Fechar",onclick:function(){ escolheAn(x.id); }})),
    h("div",{class:"meta"}, h("span",{class:"pill",text:txtAn(x.formato) || "Anúncio"}), fr ? h("span",{class:"pill" + (corAn(x) ? " fr" : ""),style:corAn(x),text:fr}) : null),
    h("div",{class:"c10-an-corpo" + (img ? "" : " c10-so-txt")}, img ? imgAsset(img, "c10-an-grande", "Ampliar a imagem do anúncio") : null, dir));
}
function renderAnuncios(forcar){
  var box = el("l-anuncios"), at = document.activeElement;
  /* Seletor de status aberto: a atualização de cada minuto espera ele perder o foco. */
  if (!forcar && at && at.tagName === "SELECT" && box.contains(at)){ pendAn = true; return; }
  pendAn = false;
  if (!colEstado("anuncios").carregada) return;
  box.textContent = "";
  var lst = anuncios.filter(function(x){ return (!anF.value || txtAn(x.frente) === anF.value) && (!anS.value || statusAn(x) === anS.value); });
  if (anSel && !lst.some(function(x){ return x.id === anSel; })) anSel = null;
  el("an-n").textContent = anuncios.length ? lst.length + " de " + anuncios.length : "";
  if (!lst.length){ box.append(h("p",{class:"c10-vazio",text:anuncios.length ? "Nenhum anúncio com esse filtro." : "Nenhum anúncio por aqui ainda."})); return; }
  var ordem = ST_AN.slice();
  lst.forEach(function(x){ if (ordem.indexOf(statusAn(x)) < 0) ordem.push(statusAn(x)); });
  ordem.forEach(function(st){
    var g = lst.filter(function(x){ return statusAn(x) === st; }), ul = h("ul",{class:"c10-an-lista"});
    if (!g.length) return;
    g.forEach(function(x){ ul.append(h("li",null, cartaoAn(x))); if (x.id === anSel) ul.append(detalheAn(x)); });
    box.append(h("div",{class:"c10-an-gr"}, h("h3",null, st, h("span",{text:String(g.length)})), ul));
  });
  lazyImgs();
}
el("l-anuncios").addEventListener("focusout", function(){ setTimeout(function(){ if (pendAn && !destruida) renderAnuncios(); }, 0); });

/* ---------- banco de ideias ---------- */
var flF = el("fl-frente"), flS = el("fl-status"), flFm = el("fl-formato");
opts(el("i-frente"), FRENTES, cfg.frentePadrao);
if (VISTAS.indexOf("dispositivos") < 0) el("i-disp").closest("label").hidden = true;
opts(el("i-disp"), DISP.map(function(d){ return d[0]; }).sort(function(a,b){ return a.localeCompare(b,"pt-BR"); }), null, "A definir");
opts(flF, FRENTES, null, "Todas"); opts(flS, ST_IDEIA.slice().sort(function(a,b){ return a.localeCompare(b,"pt-BR"); }), null, "Ativas");
opts(flFm, FORMATOS_IDEIA, null, "Todos");
flF.addEventListener("change", function(){ renderIdeias(true); }); flS.addEventListener("change", function(){ renderIdeias(true); }); flFm.addEventListener("change", function(){ renderIdeias(true); });
/* Ideia sem "formatos" é das antigas, todas de stories: conta como Story no filtro. */
function formatosDe(x){ var f = Array.isArray(x.formatos) ? x.formatos.filter(function(v){ return typeof v === "string" && v; }) : []; return f.length ? f : null; }
function temFormato(x, fm){ var f = formatosDe(x); return !fm || (f ? f.indexOf(fm) >= 0 : fm === "Story"); }
var pendIdeias = false;
/* ---------- lightbox: uma imagem ou uma sequência (anterior/próxima, teclas ← →, arrastar) ---------- */
var LB = {lista: [], rots: [], i: 0, volta: null};
function abreLb(id, lista, rotulos){
  var ids = [], rots = [];
  (Array.isArray(lista) && lista.length ? lista : [id]).forEach(function(x, k){ x = String(x); if (ASSET_RE.test(x) && ids.indexOf(x) < 0){ ids.push(x); rots.push((rotulos && rotulos[k]) || ""); } });
  if (ids.indexOf(String(id)) < 0){ ids = [String(id)]; rots = [""]; }
  LB.lista = ids; LB.rots = rots; LB.i = ids.indexOf(String(id));
  if (el("lb").hidden) LB.volta = document.activeElement;
  el("lb").hidden = false; mostraLb(); el("lb-x").focus();
}
function mostraLb(){
  var lb = el("lb"), img = el("lb-img"), msg = el("lb-msg"), id = LB.lista[LB.i], n = LB.lista.length, varias = n > 1, rot = LB.rots[LB.i] || "";
  img.removeAttribute("src"); img.hidden = false; msg.hidden = true;
  el("lb-ant").hidden = !varias; el("lb-prox").hidden = !varias;
  el("lb-rot").textContent = rot;
  el("lb-cont").textContent = varias ? (LB.i + 1) + " / " + n : "";
  img.alt = rot ? "Imagem ampliada: " + rot : "Imagem ampliada";
  imgConteudo(id).then(function(u){ if (!lb.hidden && LB.lista[LB.i] === id) img.src = u; }, function(){ if (LB.lista[LB.i] !== id) return; img.hidden = true; msg.hidden = false; msg.textContent = "Não consegui carregar a imagem."; });
  /* Pré-carrega as vizinhas para a troca ser imediata. */
  if (varias){ [LB.i + 1, LB.i - 1].forEach(function(k){ imgConteudo(LB.lista[(k + n) % n]).catch(function(){}); }); }
}
function passoLb(d){ var n = LB.lista.length; if (n < 2 || el("lb").hidden) return; LB.i = (LB.i + d + n) % n; mostraLb(); }
function prints(x, rotulo){
  var ids = Array.isArray(x.prints) ? x.prints.filter(function(p){ return ASSET_RE.test(String(p)); }).map(String) : [];
  if (!ids.length) return null;
  var rots = ids.map(function(_, i){ return rotulo ? rotulo(i) : ""; });
  return faixaImgs(ids, rots, function(i){ return "Ver print " + (i+1); });
}
/* Faixa de miniaturas que abrem o lightbox na sequência inteira (prints dos stories, imagens do post do feed). */
function faixaImgs(ids, rots, aria, cls){
  var box = h("div",{class:"prints" + (cls ? " " + cls : "")});
  ids.forEach(function(id, i){ box.append(h("button",{type:"button",class:"print","aria-label":aria(i),onclick:function(){ abreLb(id, ids, rots); }}, imgEl(id))); });
  return box;
}
function fechaLb(){
  el("lb").hidden = true; el("lb-img").removeAttribute("src");
  var v = LB.volta; LB.volta = null;
  if (v && document.contains(v) && v.focus) v.focus({preventScroll: true});
}
/* Foco preso de forma simples: Tab e Shift+Tab circulam entre os controles visíveis do diálogo. */
function prendeFoco(caixa, e){
  if (e.key !== "Tab") return;
  var fs = Array.prototype.filter.call(caixa.querySelectorAll("button,input,select,textarea,[tabindex]:not([tabindex='-1'])"), function(x){ return !x.disabled && !x.hidden && x.offsetParent !== null; });
  if (!fs.length) return;
  var i = fs.indexOf(document.activeElement);
  if (e.shiftKey && (i <= 0)){ e.preventDefault(); fs[fs.length-1].focus(); }
  else if (!e.shiftKey && (i === fs.length - 1 || i < 0)){ e.preventDefault(); fs[0].focus(); }
}
el("lb-x").addEventListener("click", fechaLb);
el("lb-ant").addEventListener("click", function(){ passoLb(-1); });
el("lb-prox").addEventListener("click", function(){ passoLb(1); });
(function(){
  var palco = el("lb-palco"), x0 = null, y0 = 0, arrastou = false;
  palco.addEventListener("pointerdown", function(e){ if (e.target.closest("button")) return; x0 = e.clientX; y0 = e.clientY; arrastou = false; });
  palco.addEventListener("pointerup", function(e){
    if (x0 === null) return;
    var dx = e.clientX - x0, dy = e.clientY - y0; x0 = null;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) arrastou = true;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) passoLb(dx < 0 ? 1 : -1);
  });
  palco.addEventListener("pointercancel", function(){ x0 = null; });
  el("lb").addEventListener("click", function(e){
    if (arrastou){ arrastou = false; return; }
    if (e.target.id === "c10-lb" || e.target === palco) fechaLb();
  });
})();
ouvir(document, "keydown", function(e){
  if (el("lb").hidden) return;
  if (e.key === "Escape") fechaLb();
  else if (e.key === "ArrowLeft"){ e.preventDefault(); passoLb(-1); }
  else if (e.key === "ArrowRight"){ e.preventDefault(); passoLb(1); }
  else prendeFoco(el("lb"), e);
});
function renderIdeias(forcar){
  var ul = el("l-ideias");
  if (!forcar && ul.contains(document.activeElement) && document.activeElement.tagName === "SELECT"){ pendIdeias = true; return; }
  pendIdeias = false; ul.textContent = "";
  var lista = ideias.filter(function(x){ var st = x.status||"Banco"; return (!flF.value || x.frente === flF.value) && (flS.value ? st === flS.value : st !== "Arquivada") && temFormato(x, flFm.value); });
  var ativas = ideias.filter(function(x){ return (x.status||"Banco") !== "Arquivada"; }).length;
  el("fl-n").textContent = lista.length + (flS.value === "Arquivada" ? " arquivadas" : " de " + ativas + " ideias ativas");
  if (!lista.length){ ul.append(h("li",{class:"c10-vazio",text:ideias.length ? "Nenhuma ideia com esse filtro." : (vazioTotal() ? VAZIO_TOTAL : "O banco está vazio. Guarde a primeira ideia no formulário acima.")})); return; }
  lista.forEach(function(x){
    var s = h("select",{"aria-label":"Status da ideia",onchange:function(){ gravar(db.doc("ideias/" + x.id).update({status:s.value})); }}); opts(s, ST_IDEIA, x.status||"Banco");
    var tags = h("div",{class:"tags"});
    (formatosDe(x) || []).forEach(function(v){ tags.append(h("span",{class:"pill fmt",text:v})); });
    if (x.pilar) tags.append(h("span",{class:"pill pil",text:String(x.pilar)}));
    [x.data ? "No calendário: " + DOW[dt(x.data).getDay()] + " " + ddmm(x.data) : null, x.frente, x.tipoSeq, x.tipo, x.tema, x.disp, x.origem ? "Origem: " + x.origem : null].forEach(function(v){ if (v) tags.append(h("span",{class:"pill",text:v})); });
    ul.append(h("li",{class:"ideia",style:"--fr:" + (COR[x.frente]||"var(--line)")}, h("div",{class:"c"}, h("h3",{text:x.ideia||""}), x.detalhe ? h("p",{class:"muted",text:x.detalhe}) : null, prints(x), tags), s));
  });
  lazyImgs();
}
el("l-ideias").addEventListener("focusout", function(){ setTimeout(function(){ if (pendIdeias) renderIdeias(); }, 0); });
el("f-ideia").addEventListener("submit", function(ev){
  ev.preventDefault();
  var msg = el("i-msg"), t = el("i-ideia"), de = el("i-detalhe");
  if (!db || semChaveAtiva){ msg.textContent = "Sem conexão com os dados. A ideia não foi guardada."; return; }
  if (!t.value.trim()) return;
  var doc = {ideia:t.value.trim(), detalhe:de.value.trim(), frente:el("i-frente").value, disp:el("i-disp").value, origem:"Davi", status:"Banco", criada:new Date().toISOString()};
  msg.textContent = "Guardando…";
  db.collection("ideias").add(doc).then(function(){ msg.textContent = "Ideia guardada."; t.value = ""; de.value = ""; flS.value = ""; flF.value = ""; flFm.value = ""; renderIdeias(true); },
    function(e){ msg.textContent = "Não consegui guardar" + (e && e.code ? " (" + e.code + ")" : "") + ". Tente de novo."; });
});

/* ---------- dispositivos ---------- */
function renderDisp(){
  var q = el("b-disp").value.trim().toLowerCase(), box = el("l-disp"); box.textContent = "";
  DISP.filter(function(d){ return !q || (d[0] + " " + (d[1]||"") + " " + (d[2]||"")).toLowerCase().indexOf(q) >= 0; })
    .forEach(function(d){ box.append(h("article",null, h("h3",{text:d[0]}), d[1] ? h("p",{text:d[1]}) : h("p",{class:"muted",text:"Sem descrição na sua planilha."}), d[2] ? h("p",{class:"ex",text:d[2]}) : null)); });
}
el("b-disp").addEventListener("input", renderDisp); renderDisp();

/* ---------- direct ---------- */
/* Monta a tela do Direct na 1ª vez; depois só atualiza. Se a aba for deixada antes de o código
   chegar, a montagem fica para a volta. */
var directApi = null, destruida = false;
function abreDirect(){
  var msg = el("direct-msg");
  if (directApi){ directApi.atualizar(); return; }
  msg.hidden = false; msg.textContent = ""; msg.append(h("p",{class:"c10-vazio",text:"Carregando o Direct…"}));
  carregaDirect(BASE).then(function(D){
    if (destruida || directApi || vista !== "direct" || !painelVisivel()) return;
    var op = {painel: PERFIL, proxy: BASE, cabecalhos: cfg.cabecalhos};
    if (typeof cfg.pedirChave === "function") op.pedirChave = cfg.pedirChave;
    directApi = D.abrir(el("direct"), op);
    msg.hidden = true; msg.textContent = "";
  }).catch(function(e){
    if (destruida) return;
    console.error("[conteudo10x] direct:", e.message);
    msg.textContent = "";
    msg.append(h("div",{class:"c10-vazio"}, h("p",{style:"margin:0 0 10px",text:"Não consegui carregar o Direct."}), h("button",{type:"button",class:"c10-btn",text:"Tentar de novo",onclick:abreDirect})));
  });
}

/* ---------- dados ---------- */
function semChave(){
  if (semChaveAtiva) return;
  semChaveAtiva = true; clearTimeout(timerDemora); aviso("");
  var box = el("chave"); box.textContent = ""; box.hidden = false;
  if (typeof cfg.pedirChave === "function") box.append(h("span",null, h("b",{text:"Informe a chave de operador. "}), "Sem ela os dados do Conteúdo 10x não carregam."),
    h("button",{type:"button",class:"c10-btn cheio",text:"Informar a chave",onclick:function(){
      if (!cfg.pedirChave()) return;
      semChaveAtiva = false; box.hidden = true; aviso("");
      recarregarTudo(); carregarPalavras();
      if (vista === "direct") abreDirect();
    }}));
  else box.append(h("span",null, h("b",{text:"Sessão sem acesso. "}), "Entre de novo no painel para carregar o Conteúdo 10x."));
  var t = typeof cfg.pedirChave === "function" ? "Sem a chave de operador, os dados não carregam." : "Sem uma sessão válida, os dados não carregam.";
  if (!colEstado("dias").carregada && !colEstado("feed").carregada){ DET.textContent = ""; limpaSemanas().insertBefore(h("p",{class:"c10-vazio",text:t}), DET); }
  if (!colEstado("ideias").carregada){ el("l-ideias").textContent = ""; el("l-ideias").append(h("li",{class:"c10-vazio",text:t})); }
  if (!colEstado("feed").carregada){ el("l-producao").textContent = ""; el("l-producao").append(h("p",{class:"c10-vazio",text:t})); }
  if (!colEstado("anuncios").carregada){ el("l-anuncios").textContent = ""; el("l-anuncios").append(h("p",{class:"c10-vazio",text:t})); }
}
function iniciar(){
  db = dbApi;
  timerDemora = setTimeout(function(){ if (!semChaveAtiva) aviso("Os dados estão demorando para chegar. O que aparece aqui pode estar desatualizado."); }, 10000);
  function chegou(s){ if (!s.metadata.fromCache){ clearTimeout(timerDemora); aviso(""); } }
  function erro(e){ clearTimeout(timerDemora); aviso("Perdi a conexão com os dados (" + (e && e.code || "erro") + "). Tento de novo a cada minuto."); }
  /* Mensagem de "tudo vazio" depende das três coleções: redesenha as listas quando qualquer uma chega. */
  function listas(){ if (colEstado("ideias").carregada) renderIdeias(); if (colEstado("feed").carregada) renderProducao(); if (vista === "quadro") renderQuadro(); }
  db.collection("dias").onSnapshot(function(s){
    chegou(s);
    dias = s.docs.map(function(d){ var o = Object.assign({}, d.data()); o.id = d.id; return o; }).sort(function(a,b){ return a.id < b.id ? -1 : 1; });
    escolheSel(); renderSemanas(); renderDetalhe(); listas();
  }, erro);
  db.collection("feed").onSnapshot(function(s){
    chegou(s);
    feed = s.docs.map(function(d){ var o = Object.assign({}, d.data()); o.id = d.id; return o; }).sort(function(a,b){ var x = diaPost(a.id) || a.id, y = diaPost(b.id) || b.id; return x === y ? ordPost(a.id) - ordPost(b.id) : (x < y ? -1 : 1); });
    lerPalavras(); escolheSel(); renderSemanas(); renderDetalhe(); listas();
  }, function(e){ clearTimeout(timerDemora); var lp = el("l-producao"); lp.textContent = ""; lp.append(h("p",{class:"c10-vazio",text:"Os posts do feed não carregaram."})); aviso("Não consegui carregar os posts do feed (" + (e && e.code || "erro") + "). Os stories continuam valendo; tento de novo a cada minuto."); });
  db.collection("ideias").onSnapshot(function(s){
    chegou(s);
    ideias = s.docs.map(function(d){ var o = Object.assign({}, d.data()); o.id = d.id; return o; }).sort(function(a,b){ return ((b.origem==="Davi") - (a.origem==="Davi")) || String(b.criada||"").localeCompare(String(a.criada||"")) || String(a.ideia||"").localeCompare(String(b.ideia||""),"pt-BR"); });
    renderIdeias(); if (dias.length + feed.length === 0) renderSemanas(); listas();
  }, erro);
  /* Anúncios: falha aqui (ex.: proxy antigo, que não conhece a coleção) não mexe no aviso geral nem nas outras vistas. */
  db.collection("anuncios").onSnapshot(function(s){
    anuncios = s.docs.map(function(d){ var o = Object.assign({}, d.data()); o.id = d.id; return o; }).sort(function(a,b){ return txtAn(b.criadoEm).localeCompare(txtAn(a.criadoEm)) || nomeAn(a).localeCompare(nomeAn(b),"pt-BR"); });
    renderAnuncios();
  }, function(e){
    if (colEstado("anuncios").carregada) return;
    var la = el("l-anuncios"); la.textContent = "";
    la.append(h("p",{class:"c10-vazio",text:"Os anúncios não carregaram (" + (e && e.code || "erro") + "). Tento de novo a cada minuto."}));
  });
  recarregarTudo();
}
function painelVisivel(){ return raiz.isConnected && raiz.getClientRects().length > 0; }
/* Chamado pelo painel a cada abertura da aba: carrega na 1ª vez; depois só atualiza. */
function atualizar(){
  if (!semChaveAtiva) carregarPalavras();
  if (!iniciado){ iniciado = true; iniciar(); return; }
  if (!semChaveAtiva) recarregarTudo();
  if (vista === "direct") abreDirect();
}
var relogio = setInterval(function(){ if (iniciado && !semChaveAtiva && painelVisivel() && !document.hidden) recarregarTudo(); }, 60000);

/* ---------- importar da página antiga (uso único) ---------- */
/* Leitor de .zip mínimo: método 0 (store, o que o montarZip da página antiga gera) e 8 (deflate,
   com DecompressionStream nativo). Devolve [{nome, dados: Uint8Array}]. */
function lerZip(buf){
  var u8 = new Uint8Array(buf), dv = new DataView(buf), fim = -1, i;
  for (i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--){ if (dv.getUint32(i, true) === 0x06054b50){ fim = i; break; } }
  if (fim < 0) return Promise.reject(new Error("não parece um arquivo .zip"));
  var total = dv.getUint16(fim + 10, true), pos = dv.getUint32(fim + 16, true), dec = new TextDecoder(), saida = [], seq = Promise.resolve();
  for (i = 0; i < total; i++){
    if (dv.getUint32(pos, true) !== 0x02014b50) return Promise.reject(new Error("índice do .zip corrompido"));
    var metodo = dv.getUint16(pos + 10, true), tamC = dv.getUint32(pos + 20, true), nLen = dv.getUint16(pos + 28, true), xLen = dv.getUint16(pos + 30, true), cLen = dv.getUint16(pos + 32, true), loc = dv.getUint32(pos + 42, true);
    var nome = dec.decode(u8.subarray(pos + 46, pos + 46 + nLen));
    pos += 46 + nLen + xLen + cLen;
    if (nome.slice(-1) === "/") continue;
    var ini = loc + 30 + dv.getUint16(loc + 26, true) + dv.getUint16(loc + 28, true), bruto = u8.slice(ini, ini + tamC);
    (function(nome, metodo, bruto){
      seq = seq.then(function(){
        if (metodo === 0){ saida.push({nome:nome, dados:bruto}); return; }
        if (metodo === 8 && typeof DecompressionStream === "function"){
          var ds = new Blob([bruto]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
          return new Response(ds).arrayBuffer().then(function(ab){ saida.push({nome:nome, dados:new Uint8Array(ab)}); });
        }
        throw new Error("compressão não suportada em " + nome);
      });
    })(nome, metodo, bruto);
  }
  return seq.then(function(){ return saida; });
}
var TIPO_EXT = {png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", webp:"image/webp", gif:"image/gif"};
function paraBase64(u8, tipo){
  return new Promise(function(ok, falha){
    var fr = new FileReader();
    fr.onload = function(){ var s = String(fr.result); ok(s.slice(s.indexOf(",") + 1)); };
    fr.onerror = function(){ falha(new Error("leitura")); };
    fr.readAsDataURL(new Blob([u8], {type: tipo}));
  });
}
/* Repete até 3 vezes em erro de rede ou do servidor (5xx). Erro 4xx não repete. */
function comTentativas(fn){
  var n = 0;
  function vai(){ n++; return fn().catch(function(e){ if (n < 3 && (!e.status || e.status >= 500)) return new Promise(function(r){ setTimeout(r, 1500 * n); }).then(vai); throw e; }); }
  return vai();
}
el("importar").hidden = !cfg.importar;
var impArq = el("imp-arq"), impBtn = el("imp-btn"), impMsg = el("imp-msg"), impProg = el("imp-prog"), impFalhas = el("imp-falhas"), importando = false;
impArq.addEventListener("change", function(){ impBtn.disabled = importando || !impArq.files.length; });
impBtn.addEventListener("click", function(){
  var arq = impArq.files[0]; if (!arq || importando) return;
  importando = true; impBtn.disabled = true; impArq.disabled = true;
  impFalhas.hidden = true; impFalhas.textContent = ""; impProg.hidden = true;
  var falhas = [], r = {imgOk:0, imgExistia:0, docOk:0};
  impMsg.textContent = "Lendo o arquivo…";
  function prog(n, total, rot){ impProg.hidden = false; impProg.max = Math.max(1, total); impProg.value = n; impMsg.textContent = rot + ": " + n + " de " + total; }
  arq.arrayBuffer().then(lerZip).then(function(arqs){
    var dadosArq = arqs.filter(function(a){ return a.nome === "dados.json" || /\/dados\.json$/.test(a.nome); })[0];
    if (!dadosArq) throw new Error("o .zip não tem dados.json");
    var dados = JSON.parse(new TextDecoder().decode(dadosArq.dados));
    var cols = (dados && dados.colecoes) || {};
    var imgs = arqs.map(function(a){ var m = /(?:^|\/)img\/([a-f0-9]{16,64})\.([a-z0-9]+)$/i.exec(a.nome); return m && TIPO_EXT[m[2].toLowerCase()] ? {id:m[1].toLowerCase(), tipo:TIPO_EXT[m[2].toLowerCase()], dados:a.dados, nome:a.nome} : null; }).filter(Boolean);
    var docs = [];
    ["dias","ideias","feed"].forEach(function(c){ (Array.isArray(cols[c]) ? cols[c] : []).forEach(function(d){ if (d && d.id != null && d.data && typeof d.data === "object") docs.push({col:c, id:String(d.id), data:d.data}); }); });
    var seq = Promise.resolve(), feitas = 0;
    imgs.forEach(function(im){
      seq = seq.then(function(){
        prog(feitas, imgs.length, "Imagens");
        return paraBase64(im.dados, im.tipo).then(function(b64){
          return comTentativas(function(){ return pedir("POST", "/redes/img", {id:im.id, tipo:im.tipo, base64:b64}); });
        }).then(function(j){ if (j.existia) r.imgExistia++; else r.imgOk++; }, function(e){ falhas.push("Imagem " + im.nome + ": " + (e && e.message || "erro")); })
          .then(function(){ feitas++; prog(feitas, imgs.length, "Imagens"); });
      });
    });
    var feitosD = 0;
    docs.forEach(function(d){
      seq = seq.then(function(){
        prog(feitosD, docs.length, "Documentos");
        return comTentativas(function(){ return pedir("POST", "/redes/doc/salvar", {col:d.col, id:d.id, data:d.data}); })
          .then(function(){ r.docOk++; }, function(e){ falhas.push(d.col + "/" + d.id + ": " + (e && e.message || "erro")); })
          .then(function(){ feitosD++; prog(feitosD, docs.length, "Documentos"); });
      });
    });
    return seq.then(function(){
      impMsg.textContent = "Importação concluída. Imagens: " + r.imgOk + " enviadas, " + r.imgExistia + " já existiam (" + imgs.length + " no arquivo). Documentos: " + r.docOk + " de " + docs.length + " salvos. " + (falhas.length ? falhas.length + " falharam (lista abaixo)." : "Nenhuma falha.");
    });
  }).catch(function(e){
    impMsg.textContent = "Não consegui importar: " + (e && e.message || "erro") + ".";
  }).then(function(){
    if (falhas.length){ impFalhas.hidden = false; falhas.forEach(function(f){ impFalhas.append(h("li",{text:f})); }); }
    importando = false; impArq.disabled = false; impBtn.disabled = !impArq.files.length;
    if (iniciado && !semChaveAtiva) recarregarTudo();
  });
});

/* Desmonta a tela (troca de perfil no mesmo documento): solta os ouvintes globais e o relógio. */
function destruir(){
  clearInterval(relogio);
  destruida = true;
  if (directApi){ directApi.destruir(); directApi = null; }
  FILA_C.parada = true; FILA_C.pend.length = 0; clearTimeout(FILA_C.timer);
  OUVINTES.forEach(function(o){ o[0].removeEventListener(o[1], o[2]); });
  OUVINTES.length = 0;
  if (imgObs) imgObs.disconnect();
  IMG_URL.forEach(function(p){ p.then(function(u){ URL.revokeObjectURL(u); }, function(){}); });
}
return {atualizar: atualizar, destruir: destruir};
}
})();
