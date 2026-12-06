"use strict";

const { spec } = require("../homolog-estoque-local/fixture.cjs");

const HML = "https://dute-app-368642218894.southamerica-east1.run.app";
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 320, height: 740 },
  { width: 1440, height: 900 },
];

// Somente endereços de consulta. Os únicos cliques reais expandem controles locais
// conhecidos. O relatório registra o caminho da tela sem parâmetros ou IDs.
const PAGES = {
  store: [
    "/portal", "/portal/estoque", "/portal/pedidos", "/portal/recebimentos",
    "/portal/reposicoes", "/portal/recebimentos-locais", "/portal/estoque/saldos",
    "/portal/faturas", "/portal/faturas/relatorio", "/portal/documentos", "/portal/agente",
  ],
  institucional: ["/portal/estoque", "/portal/pedidos"],
  wms: [
    "/estoque", "/estoque/posicoes", "/estoque/mapa", "/pedidos", "/pedidos/lista",
    "/wms/receber", "/wms/contagem", "/wms/contagem/abertura", "/catalogo/saldos",
  ],
  financeiro: [
    "/dashboard", "/faturamento", "/financeiro", "/financeiro/a-faturar", "/financeiro/a-receber",
    "/financeiro/faturas", "/financeiro/relatorios",
  ],
  comercial: ["/comercial", "/comercial/clientes", "/comercial/orcamentos", "/comercial/contratos"],
  operacao: ["/campo"],
  staff: ["/operacao", "/operacao/agenda", "/operacao/demandas"],
  suporte: ["/configuracoes/sistema", "/catalogo"],
  rh: ["/rh", "/rh/pessoas"],
  admin: ["/configuracoes", "/configuracoes/conta", "/reports", "/agente", "/agente/painel"],
  owner: ["/faturamento/tabela", "/estoque/gerenciar", "/configuracoes/integracoes", "/configuracoes/pessoas"],
};
const ROLES = Object.freeze(Object.keys(PAGES));
const ROUTES = Object.freeze([...new Set(Object.values(PAGES).flat())]);
const STATES = Object.freeze(["pagina", "filtros", "novo_item", "origem", "aviso_envio", "estoque_minimo", "nova_tarifa"]);
const STATUSES = Object.freeze([
  "medido", "redirecionada", "sessao_indisponivel", "sem_acesso", "nao_encontrada",
  "falha_leitura", "falha_navegacao", "inconclusiva", "controle_ausente",
]);
const METRICS = Object.freeze([
  "viewportPx", "pageOverflowPx", "clippedControls", "internalScrollers",
  "tablesWithInternalScroll", "tablesClipped", "tablesWiderThanViewport",
  "controlsOffscreenHorizontally", "controlsUnder24", "controlsUnder44", "controlsWithoutName",
  "controlsProbed", "controlsActionable", "controlsNotActionable", "dialogsWithoutName",
  "imagesWithoutAlt", "headingsH1", "paragraphsOver240", "wordsFirstViewport",
  "recordTablePresent", "recordTablePopulated", "recordTableColumns", "recordTableCards",
  "recordTableDesktop", "recordTableWidthPx", "recordTableContainerPx", "recordTableClippedCells",
  "criticalActionPresent", "criticalActionOutside", "serviceReportPresent", "serviceReportWithData",
  "smallTextFirstViewport", "loadingIndicators", "readErrors", "blockedWrites", "unclassifiedRequestsBlocked",
]);
const SUMMARY = Object.freeze([
  "planned", "measured", "unavailable", "withPageOverflow",
  "withClippedControls", "withClippedTables", "withUnnamedControls",
]);
const CONTROLS = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
  '[role="button"]', '[role="tab"]', '[role="checkbox"]', '[role="combobox"]',
  '[role="radio"]', '[role="switch"]', '[role="menuitem"]', '[role="option"]',
].join(",");
const INDICATORS = {
  busy: '[aria-busy="true"],[data-carregando-tela],[data-fantasmas][data-visivel],[data-linha-de-estado][data-estado="carregando"]',
  failed: "[data-falha-na-leitura],[data-falha-na-secao]",
};
// Rótulos constantes do produto. A coleta retorna grandezas e presença, sem
// copiar para os artefatos texto das linhas, quantidades de estoque ou preços.
const RECORD_TABLE = Object.freeze({
  "/portal/reposicoes": "Sugestões de reposição",
  "/portal/estoque/saldos": "Saldos por item",
  "/estoque/posicoes": "Posições do armazém",
  "/catalogo": "Cadastro de produtos",
  "/catalogo/saldos": "SKUs e saldos",
  "/comercial/contratos": "Tabelas de preços do contrato",
  "/reports": "Prévia do relatório",
});

const OPEN_STATES = {
  "/comercial/clientes": "nova_tarifa",
  "/portal/recebimentos": "aviso_envio",
  "/reports": "estoque_minimo",
  "/portal/estoque": "filtros",
  "/faturamento/tabela": "novo_item",
  "/faturamento": "origem",
};

// As bibliotecas do Firebase fazem várias leituras por POST. Diferencia o canal
// Listen do Write, e bloqueia por padrão as callables que não têm nome de consulta.
function readOnlyRequest(request) {
  const method = request.method();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
  if (method !== "POST") return false;
  const url = new URL(request.url());
  const host = url.hostname;
  if (host === "firestore.googleapis.com") {
    return /\/google\.firestore\.v1\.Firestore\/(?:Listen\/channel|BatchGetDocuments|GetDocument|RunQuery|RunAggregationQuery|ListDocuments|ListCollectionIds)$|:(?:beginTransaction|rollback|batchGet|runQuery|runAggregationQuery|partitionQuery|listCollectionIds)$/.test(url.pathname);
  }
  if (host.endsWith(".cloudfunctions.net")) {
    return /^[a-z0-9-]+-dute-homolog\.cloudfunctions\.net$/.test(host) && url.pathname !== "/getLocalShopBalances"
      && /^\/(?:get|list|read|preview|consultar|listar|ler|obter|buscar)[A-Z][a-zA-Z0-9]*$/.test(url.pathname);
  }
  if (url.origin === HML) return ["/api/client/stock-data", "/api/agent-dute/stock-history"].includes(url.pathname);
  return host === "securetoken.googleapis.com" && url.pathname === "/v1/token"
    || host === "identitytoolkit.googleapis.com" && url.pathname === "/v1/accounts:lookup";
}

function browserStatus(indicators) {
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest('[hidden],[inert],[aria-hidden="true"]');
  const main = Array.from(document.querySelectorAll('main,[role="main"]')).filter(visible).at(-1);
  const scope = main || document;
  const hasIndicator = (selector) => scope.matches?.(selector) || Array.from(scope.querySelectorAll(selector)).some(visible);
  const headings = Array.from(document.querySelectorAll("h1,h2,[role=heading]")).filter(visible);
  if (headings.some((el) => /^página não encontrada$/i.test(el.textContent.trim()))) return "nao_encontrada";
  if (headings.some((el) => /^(sem acesso|acesso (negado|restrito)|módulo (não liberado|indisponível)|nenhum estoque liberado)$/i.test(el.textContent.trim()))) return "sem_acesso";
  if (hasIndicator(indicators.failed)) return "falha_leitura";
  if (hasIndicator(indicators.busy)) return "inconclusiva";
  return main && main.innerText.trim() && headings.length ? "medido" : "inconclusiva";
}

async function pageStatus(page, route) {
  const url = new URL(page.url());
  if (url.origin !== HML || url.pathname === "/sign-in") return "sessao_indisponivel";
  if (url.pathname.replace(/\/$/, "") !== route) return "redirecionada";
  const status = await page.evaluate(browserStatus, INDICATORS);
  if (status !== "medido") return status;
  // O shell da aba já pode ter um título enquanto a tela interna ainda carrega.
  const title = {
    "/faturamento/tabela": "Serviços e valores",
    "/faturamento": "Serviços do mês",
    "/portal/faturas/relatorio": "Extrato de serviços logísticos",
  }[route];
  if (title && !await page.getByRole("heading", {name: title, exact: true}).isVisible()) return "inconclusiva";
  return status;
}

async function settle(page, route, timeout = 9000) {
  const deadline = Date.now() + timeout;
  let consecutive = 0;
  let last = "inconclusiva";
  while (Date.now() < deadline) {
    const status = await pageStatus(page, route);
    consecutive = status === last ? consecutive + 1 : 1;
    last = status;
    // Aguarda a guarda da rota, a hidratação e o aparecimento dos esqueletos atrasados.
    if (status !== "inconclusiva" && consecutive >= 3) break;
    await page.waitForTimeout(210);
  }
  return last;
}

async function contentRoot(page, state) {
  if (state === "novo_item" || state === "filtros" || state === "nova_tarifa") {
    const dialog = page.getByRole("dialog").last();
    const element = await dialog.elementHandle({timeout: 2500});
    try {
      // Na animação de entrada, os controles já estão visíveis enquanto o painel se desloca.
      await element.waitForElementState("stable", {timeout: 2500});
    } finally {
      await element.dispose();
    }
    return dialog;
  }
  const main = page.locator('main:visible,[role="main"]:visible').last();
  return await main.count() ? main : page.locator("body");
}

// Executada dentro do navegador. Somente indicadores numéricos e índices de
// controles retornam à automação. Conteúdo, nomes acessíveis, URLs e valores não saem da página.
function geometry(root, {selector, indicators, tableName, route, state}) {
  const doc = document.documentElement;
  const vw = doc.clientWidth;
  const vh = window.innerHeight;
  const visible = (el) => {
    if (el.closest('[hidden],[inert],[aria-hidden="true"]') || !el.getClientRects().length) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 1 && rect.height > 1 && style.visibility !== "hidden" && style.opacity !== "0";
  };
  const elements = (selector) => Array.from(root.querySelectorAll(selector)).filter(visible);
  const scrollable = (el) => /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowX) && el.scrollWidth > el.clientWidth + 1;
  // O WMS contém a página num <main> fixo e rola seu filho direto. Essa
  // rolagem é de toda a página da aplicação, ao contrário da rolagem de uma tabela.
  const pageScrollers = new Set([document.scrollingElement || doc]);
  for (const main of document.querySelectorAll('main,[role="main"]')) {
    pageScrollers.add(main);
    for (const child of main.children) {
      if (child.matches('div,section') && child.querySelector('h1,[role="heading"][aria-level="1"]') &&
          child.getBoundingClientRect().width >= main.getBoundingClientRect().width * 0.9 && scrollable(child)) {
        pageScrollers.add(child);
      }
    }
  }
  const ancestors = (el) => {
    // O scroller principal é o indicador de página, nunca um invólucro de tabela.
    const nodes = [];
    for (let p = el.parentElement; p && p !== doc && p !== document.body; p = p.parentElement) nodes.push(p);
    return nodes;
  };
  const clips = (el) => {
    let {left, right} = el.getBoundingClientRect();
    let insideScroller = false;
    let clipped = false;
    for (const p of ancestors(el)) {
      const style = getComputedStyle(p);
      if (scrollable(p) && !pageScrollers.has(p)) {
        insideScroller = true;
        // O conteúdo é alcançável pela rolagem interna. A partir daqui só uma
        // obstrução do próprio scroller em um ancestral indica perda de acesso.
        ({left, right} = p.getBoundingClientRect());
      } else if (/^(hidden|clip)$/.test(style.overflowX)) {
        const r = p.getBoundingClientRect();
        if (left < r.left - 2 || right > r.right + 2) clipped = true;
      }
    }
    return { insideScroller, clipped, outside: left < -2 || right > vw + 2 };
  };
  const hitBox = (el) => {
    if (el.matches('input[type="checkbox"],input[type="radio"]')) {
      // O rótulo que envolve o controle também recebe o toque.
      const label = el.closest("label");
      if (label && visible(label)) return label.getBoundingClientRect();
    }
    return el.getBoundingClientRect();
  };
  const metrics = {
    viewportPx: vw,
    pageOverflowPx: Math.max(0, (document.scrollingElement || doc).scrollWidth - vw, ...Array.from(pageScrollers)
      .filter((el) => el !== doc && scrollable(el)).map((el) => el.scrollWidth - el.clientWidth)),
    clippedControls: 0, internalScrollers: 0, tablesWithInternalScroll: 0, tablesClipped: 0,
    tablesWiderThanViewport: 0, controlsOffscreenHorizontally: 0, controlsUnder24: 0,
    controlsUnder44: 0, controlsWithoutName: 0, controlsProbed: 0, controlsActionable: 0,
    controlsNotActionable: 0, dialogsWithoutName: 0,
    imagesWithoutAlt: elements('img:not([alt]):not([role="presentation"]):not([role="none"])').length,
    headingsH1: elements('h1,[role="heading"][aria-level="1"]').length,
    paragraphsOver240: elements("p").filter((el) => el.innerText.trim().length > 240).length,
    wordsFirstViewport: 0, smallTextFirstViewport: 0,
    recordTablePresent: 0, recordTablePopulated: 0, recordTableColumns: 0,
    recordTableCards: 0, recordTableDesktop: 0, recordTableWidthPx: 0,
    recordTableContainerPx: 0, recordTableClippedCells: 0, criticalActionPresent: 0,
    criticalActionOutside: 0, serviceReportPresent: 0, serviceReportWithData: 0,
    loadingIndicators: elements(indicators.busy).length + Number(root.matches(indicators.busy)),
    readErrors: elements(indicators.failed).length + Number(root.matches(indicators.failed)),
    blockedWrites: 0, unclassifiedRequestsBlocked: 0,
  };
  metrics.internalScrollers = [root, ...root.querySelectorAll("*")].filter((el) => !pageScrollers.has(el) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && visible(el) && scrollable(el)).length;
  for (const table of elements('table,[role="table"],[role="grid"]')) {
    const { insideScroller, clipped } = clips(table);
    const ownScroll = scrollable(table);
    const wider = Math.max(table.getBoundingClientRect().width, table.scrollWidth) > vw + 2;
    if (wider) metrics.tablesWiderThanViewport++;
    if (insideScroller || ownScroll) metrics.tablesWithInternalScroll++;
    if (clipped) metrics.tablesClipped++;
  }

  if (tableName) {
    const table = elements("table").find((el) => el.getAttribute("aria-label") === tableName);
    if (table) {
      metrics.recordTablePresent = 1;
      metrics.recordTableWidthPx = Math.round(table.getBoundingClientRect().width);
      metrics.recordTableContainerPx = table.parentElement.clientWidth;
      // Linhas de espera ou a célula mesclada "nenhum item" não constituem dados.
      const rows = Array.from(table.tBodies).flatMap((body) => Array.from(body.rows))
        .filter((row) => visible(row) && row.querySelector("td[data-rotulo]"));
      if (rows.length) {
        metrics.recordTablePopulated = 1;
        metrics.recordTableColumns = rows[0].cells.length;
        metrics.recordTableCards = Number(rows.every((row) => getComputedStyle(row).display === "grid"));
        metrics.recordTableDesktop = Number(rows.every((row) => getComputedStyle(row).display === "table-row"));
        const area = table.parentElement.getBoundingClientRect();
        for (const row of rows) {
          for (const cell of row.cells) {
            const rect = cell.getBoundingClientRect();
            const scroller = clips(cell);
            if (!visible(cell) || scroller.clipped || rect.left < Math.max(0, area.left) - 2 || rect.right > Math.min(vw, area.right) + 2) metrics.recordTableClippedCells++;
          }
        }
      }
    }
  }
  const critical = state === "aviso_envio" ? "Adicionar item" : route === "/portal/faturas/relatorio" ? "Salvar PDF" : null;
  if (critical) {
    const action = elements("button").find((element) => element.innerText.trim() === critical);
    if (action) {
      metrics.criticalActionPresent = 1;
      const info = clips(action);
      metrics.criticalActionOutside = Number(info.clipped || info.outside);
    }
  }
  if (route === "/portal/faturas/relatorio") {
    const report = elements("ul,table").find((el) => ["Valores por serviço", "Valores por serviço e mês"].includes(el.getAttribute("aria-label")));
    if (report) {
      metrics.serviceReportPresent = 1;
      // A listagem também traz Total e Pedidos entregues com valores zerados.
      const count = report.tagName === "UL" ? report.querySelectorAll(":scope > li").length : report.tBodies[0]?.rows.length;
      metrics.serviceReportWithData = Number((count || 0) > 2);
    }
  }

  const all = Array.from(root.querySelectorAll(selector));
  const candidates = [];
  for (const [index, el] of all.entries()) {
    if (!visible(el) || el.matches(":disabled") || el.closest('[aria-disabled="true"]')) continue;
    const r = hitBox(el);
    const viewport = r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    const {clipped, outside} = clips(el);
    if (outside) metrics.controlsOffscreenHorizontally++;
    if (clipped) metrics.clippedControls++;
    if (Math.min(r.width, r.height) < 24) metrics.controlsUnder24++;
    if (Math.min(r.width, r.height) < 44) metrics.controlsUnder44++;
    candidates.push({index, viewport, clipped: clipped || outside, field: el.matches('input,select,textarea,[role="combobox"]')});
  }
  // Primeiro e último, campo editável e controle com suspeita geométrica. Não
  // exercita os handlers: o Playwright verifica estabilidade e hit-testing com trial.
  const indices = [...new Set([
    candidates.find((x) => x.viewport)?.index,
    candidates.find((x) => x.field)?.index,
    candidates.find((x) => x.clipped)?.index,
    candidates.at(-1)?.index,
  ].filter((i) => i !== undefined))];

  // Densidade do primeiro viewport, sem contar linhas fora da área de rolagem.
  // Cada palavra é contada apenas quando sua linha pertence à área visível.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segment = document.createRange();
  const smallParents = new Set();
  let node;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (!parent || !node.textContent.trim() || !visible(parent) || parent.closest("script,style,svg")) continue;
    const bounds = parent.getBoundingClientRect();
    if (bounds.bottom <= 0 || bounds.top >= vh || bounds.right <= 0 || bounds.left >= vw) continue;
    segment.selectNodeContents(node);
    const lines = Array.from(segment.getClientRects());
    const hits = lines.filter((r) => {
      if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return false;
      const x = (Math.max(0, r.left) + Math.min(vw - 1, r.right)) / 2;
      const y = (Math.max(0, r.top) + Math.min(vh - 1, r.bottom)) / 2;
      const hit = document.elementFromPoint(x, y);
      return hit && (parent.contains(hit) || hit.contains(parent));
    });
    if (!hits.length) continue;
    if (hits.length === lines.length) metrics.wordsFirstViewport += node.textContent.trim().split(/\s+/).length;
    else {
      for (const match of node.textContent.matchAll(/\S+/g)) {
        segment.setStart(node, match.index);
        segment.setEnd(node, match.index + match[0].length);
        const r = segment.getBoundingClientRect();
        if (hits.some((h) => r.top < h.bottom && h.top < r.bottom && r.left < vw && r.right > 0)) metrics.wordsFirstViewport++;
      }
    }
    if (parseFloat(getComputedStyle(parent).fontSize) < 12) smallParents.add(parent);
  }
  metrics.smallTextFirstViewport = smallParents.size;
  return {metrics, indices};
}

async function measure(page, state, blocked, route) {
  const root = await contentRoot(page, state);
  await root.waitFor({state: "visible", timeout: 2500});
  const {metrics, indices} = await root.evaluate(geometry, {selector: CONTROLS, indicators: INDICATORS, tableName: RECORD_TABLE[route], route, state});
  const nameRoles = ["link", "button", "textbox", "searchbox", "spinbutton", "combobox", "checkbox", "radio", "switch", "tab", "menuitem", "option"];
  const names = await Promise.all(nameRoles.map((role) => root.getByRole(role, {name: "", exact: true}).count()));
  metrics.controlsWithoutName = names.reduce((sum, count) => sum + count, 0);
  metrics.dialogsWithoutName = await page.getByRole("dialog", {name: "", exact: true}).count();
  for (const index of indices) {
    metrics.controlsProbed++;
    try {
      await root.locator(CONTROLS).nth(index).click({trial: true, timeout: 1300});
      metrics.controlsActionable++;
    } catch {
      metrics.controlsNotActionable++;
    }
  }
  Object.assign(metrics, blocked());
  return metrics;
}

function measuredStatus(status, metrics) {
  if (metrics.blockedWrites || metrics.unclassifiedRequestsBlocked) return "inconclusiva";
  if (metrics.readErrors) return "falha_leitura";
  if (metrics.loadingIndicators) return "inconclusiva";
  return status;
}

async function resetViewport(page, size) {
  await page.setViewportSize(size);
  await page.evaluate(async () => {
    // O corpo no celular costuma estar travado e a área principal rolar sozinha.
    for (const node of document.querySelectorAll("html,body,main,main *")) {
      if (node.scrollLeft || node.scrollTop) node.scrollTo({left: 0, top: 0, behavior: "instant"});
    }
    if (document.fonts) await Promise.race([document.fonts.ready, new Promise((done) => setTimeout(done, 1500))]);
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
}

function triggerFor(page, state) {
  if (state === "aviso_envio") return page.getByRole("button", {name: "Avisar um envio", exact: true});
  if (state === "estoque_minimo") return page.getByRole("button", {name: /No mínimo ou abaixo/i});
  if (state === "filtros") return page.getByRole("button", {name: /^Filtros(?:,|$)/i});
  if (state === "novo_item") return page.getByRole("button", {name: "Novo item", exact: true});
  return page.locator('main article summary:visible').filter({hasText: /^Ver origem$/i});
}

async function freightRateForm(page, blocked, customerCode, route) {
  if (typeof customerCode !== "string" || !/^DEMO-LOCAL-[A-Z0-9_-]+$/.test(customerCode)) {
    return {status: "controle_ausente", metrics: null};
  }
  try {
    const search = page.getByRole("searchbox", {name: "Buscar por nome ou CNPJ", exact: true});
    await search.fill(customerCode, {timeout: 3000});
    const customer = page.locator("button[aria-pressed]").filter({has: page.getByText(customerCode, {exact: true})});
    await customer.click({timeout: 5000});
    const ficha = page.getByRole("region", {name: "Ficha do cliente", exact: true});
    await ficha.getByRole("heading", {name: customerCode, exact: true}).waitFor({timeout: 3500});
    await ficha.getByRole("tab", {name: "Dados", exact: true}).click();
    await ficha.locator("summary").filter({hasText: /^Tarifas de frete do cliente$/}).click();
    await ficha.getByRole("button", {name: "Nova tarifa", exact: true}).click({timeout: 6500});
    const dialog = page.getByRole("dialog", {name: "Nova tarifa de frete", exact: true});
    await dialog.getByRole("textbox", {name: "Nome da tarifa", exact: true}).waitFor({timeout: 3000});
    await dialog.getByRole("combobox", {name: "Estoque", exact: true}).waitFor({timeout: 3000});
    const metrics = await measure(page, "nova_tarifa", blocked, route);
    return {status: measuredStatus("medido", metrics), metrics};
  } catch {
    return {status: "inconclusiva", metrics: null};
  } finally {
    // Descarta o formulário vazio e o filtro local; nunca aciona Salvar.
    await page.goto(HML + route, {waitUntil: "domcontentloaded", timeout: 15000}).catch(() => {});
    await settle(page, route, 4000).catch(() => {});
  }
}

async function expandedState(page, state, blocked, route, customerCode) {
  if (state === "nova_tarifa") return freightRateForm(page, blocked, customerCode, route);
  const trigger = triggerFor(page, state).first();
  if (!await trigger.waitFor({state:"visible", timeout:5000}).then(() => true, () => false)) return {status: "controle_ausente", metrics: null};
  try {
    // Abre somente vistas locais de leitura ou o formulário vazio. Não confirma nem envia.
    await trigger.click({timeout: 2500});
    if (state === "novo_item") await page.getByRole("dialog",{name:"Novo item",exact:true}).getByLabel("Serviço / Item",{exact:true}).waitFor({timeout:4000});
    if (state === "origem") await trigger.locator("..").evaluate((el) => {
      if (el.tagName !== "DETAILS" || !el.open) throw new Error("detalhe-fechado");
    });
    if (state === "aviso_envio") await page.getByRole("button", {name: "Adicionar item", exact: true}).waitFor();
    const metrics = await measure(page, state, blocked, route);
    return {status: measuredStatus("medido", metrics), metrics};
  } catch {
    return {status: "inconclusiva", metrics: null};
  } finally {
    if (state === "aviso_envio" || state === "estoque_minimo") {
      // A abertura substitui a lista ou troca a seleção do relatório. Volta à
      // rota limpa do mesmo ambiente (o guard de rede permanece instalado).
      await page.goto(HML + route, {waitUntil: "domcontentloaded", timeout: 15000}).catch(() => {});
      await settle(page, route, 4000).catch(() => {});
    } else if (state === "origem") {
      if (await trigger.locator("..").getAttribute("open").catch(() => null) !== null) await trigger.click({timeout: 1500}).catch(() => {});
    } else {
      await page.keyboard.press("Escape").catch(() => {});
      await page.getByRole("dialog").last().waitFor({state: "hidden", timeout: 1600}).catch(() => {});
    }
  }
}

function entry(role, route, size, state, status, metrics = null) {
  return {role, route, ...size, state, status, metrics};
}

function unavailable(role, route, status) {
  return VIEWPORTS.flatMap((size) => ["pagina", OPEN_STATES[route]].filter(Boolean)
    .map((state) => entry(role, route, size, state, status)));
}

function targetUrl(route, fixture) {
  const url = new URL(route, HML);
  if (route === "/wms/contagem") {
    url.searchParams.set("customer_code", fixture.customerCode);
    url.searchParams.set("stock_id", fixture.institutionalId);
  }
  if (route === "/faturamento") url.searchParams.set("competencia", fixture.month);
  if (route === "/portal/faturas/relatorio") {
    url.searchParams.set("de", fixture.reportMonth);
    url.searchParams.set("ate", fixture.reportMonth);
  }
  return url.href;
}

// O cliente exclusivo do run recebe só uma linha de serviço e uma projeção de
// leitura. O cenário não chama a emissão, o envio nem o pagamento de faturas.
async function prepareScreenFixture(ctx) {
  const expected = spec(ctx.runId);
  if (ctx.marker !== expected.marker || ctx.customerCode !== expected.customerCode || ctx.institutionalId !== expected.institutionalId) {
    throw new Error("fixture-do-ensaio-invalida");
  }
  const month = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric", month: "2-digit", timeZone: "America/Sao_Paulo",
  }).format(new Date());
  const [year, number] = month.split("-").map(Number);
  const reportMonth = new Date(Date.UTC(year, number - 2, 15)).toISOString().slice(0, 7);
  const service = {id: 8401, grupo: "servicos", item: "Conferência de ensaio", unidade: "serviço", valor_unit: 5};
  await ctx.create("billing_price_list/" + ctx.marker + "-tela-servico", {
    ...service, customer_code: ctx.customerCode, auto_source: null, ativo: true, ordem: 1,
  });
  await ctx.create("client_invoices/" + ctx.marker + "-tela-extrato", {
    customer_code: ctx.customerCode, competencia: reportMonth, status: "emitido", total: 5, total_cents: 500,
    lines: [{...service, qtde: 1, total: 5}], issued_at: reportMonth + "-28T12:00:00Z", source: "auditoria_sintetica_de_tela",
  });
  return {customerCode: ctx.customerCode, institutionalId: ctx.institutionalId, month, reportMonth};
}

async function visit(page, role, route, writes, fixture) {
  const {customerCode} = fixture;
  const result = [];
  const startWrites = writes();
  const blocked = () => {
    const now = writes();
    return {blockedWrites: now.blockedWrites - startWrites.blockedWrites, unclassifiedRequestsBlocked: now.unclassifiedRequestsBlocked - startWrites.unclassifiedRequestsBlocked};
  };
  try {
    await page.setViewportSize(VIEWPORTS[0]);
    const response = await page.goto(targetUrl(route, fixture), {waitUntil: "domcontentloaded", timeout: 20000});
    if (!response || response.status() >= 400) return unavailable(role, route, response?.status() === 404 ? "nao_encontrada" : "falha_navegacao");
    await settle(page, route);
  } catch {
    return unavailable(role, route, "falha_navegacao");
  }
  for (const size of VIEWPORTS) {
    let status = "inconclusiva";
    let metrics = null;
    try {
      await resetViewport(page, size);
      status = await pageStatus(page, route);
      if (status === "inconclusiva") status = await settle(page, route, 1600);
      if (["medido", "falha_leitura", "inconclusiva"].includes(status)) {
        metrics = await measure(page, "pagina", blocked, route);
        status = measuredStatus(status, metrics);
      }
    } catch {
      status = "inconclusiva";
    }
    result.push(entry(role, route, size, "pagina", status, metrics));
    const extra = OPEN_STATES[route];
    if (extra) {
      const opened = status === "medido" ? await expandedState(page, extra, blocked, route, customerCode) : {status, metrics: null};
      result.push(entry(role, route, size, extra, opened.status, opened.metrics));
    }
  }
  return result;
}

function summarize(screens) {
  const measured = screens.filter((s) => s.status === "medido" && s.metrics);
  return {
    planned: screens.length, measured: measured.length, unavailable: screens.length - measured.length,
    withPageOverflow: measured.filter((s) => s.metrics.pageOverflowPx > 2).length,
    withClippedControls: measured.filter((s) => s.metrics.clippedControls > 0).length,
    withClippedTables: measured.filter((s) => s.metrics.tablesClipped > 0).length,
    withUnnamedControls: measured.filter((s) => s.metrics.controlsWithoutName > 0).length,
  };
}

async function run(ctx) {
  if (ctx.baseURL !== HML) throw new Error("destino-invalido");
  const fixture = await prepareScreenFixture(ctx);
  const screens = [];
  const sessionErrors = new Map();
  let nextRole = 0;
  // Cada papel tem sua página autenticada. Limita o número de sessões em
  // navegação simultânea e mantém os três viewports sobre os mesmos dados.
  async function worker() {
    while (nextRole < ROLES.length) {
      const role = ROLES[nextRole++];
      let page;
      try { page = await ctx.page(role); } catch (error) {
        sessionErrors.set(role, error);
        for (const route of PAGES[role]) screens.push(...unavailable(role, route, "sessao_indisponivel"));
        continue;
      }
      let blockedWrites = 0, unclassifiedRequestsBlocked = 0;
      const guard = async (intercept) => {
        const req = intercept.request();
        const url = new URL(req.url());
        if (req.isNavigationRequest() && req.frame() === page.mainFrame() && url.origin !== HML && url.protocol !== "about:") {
          await intercept.abort();
        } else if (readOnlyRequest(req)) {
          await intercept.fallback();
        } else {
          // Provedores de telemetria de terceiros podem postar em background.
          // Não contaminam o contador de tentativas de escrita da aplicação.
          const knownWrite = /(?:Firestore\/Write\/channel|:(?:commit|batchWrite)|\/(?:save|set|update|delete|remove|create|record|send|write|chatWith|sync|assign|publish|mark)[A-Z])/.test(url.pathname);
          if (knownWrite || ["PUT", "PATCH", "DELETE"].includes(req.method()) || url.hostname === "firebasestorage.googleapis.com") blockedWrites++;
          else if (url.origin === HML || url.hostname.endsWith(".cloudfunctions.net") || url.hostname === "firestore.googleapis.com") unclassifiedRequestsBlocked++;
          await intercept.abort();
        }
      };
      try {
        await page.route("**/*", guard);
        for (const route of PAGES[role]) {
          const rows = await visit(page, role, route, () => ({blockedWrites, unclassifiedRequestsBlocked}), fixture).catch(() => unavailable(role, route, "falha_navegacao"));
          screens.push(...rows);
        }
      } finally {
        if (!page.isClosed()) {
          await page.goto("about:blank", {timeout: 4000}).catch(() => {});
          await page.unroute("**/*", guard).catch(() => {});
        }
      }
    }
  }
  await Promise.all([worker(), worker()]);
  screens.sort((a, b) => a.role.localeCompare(b.role) || a.route.localeCompare(b.route) || a.width - b.width || a.state.localeCompare(b.state));
  const report = {screens, summary: summarize(screens)};
  await ctx.writeReport("telas.json", report);
  // O relatório é gravado mesmo se a coleta de um perfil inteiro ficar bloqueada.
  for (const role of ROLES) {
    const sampled = screens.some((s) => s.role === role && s.status === "medido");
    await ctx.step("telas-" + role, async () => {
      if (sessionErrors.has(role)) throw sessionErrors.get(role);
      if (!sampled) throw new Error("sem-tela-medida");
    }, role);
  }
  await ctx.step("telas-cliente-tarifas-de-frete", async () => {
    if (!screens.some((s) => s.role === "comercial" && s.route === "/comercial/clientes" &&
      s.width === 390 && s.state === "nova_tarifa" && s.status === "medido")) {
      throw new Error("formulario-de-tarifa-nao-verificado");
    }
  }, "comercial");
  await ctx.step("telas-faturamento-e-contagem", async () => {
    const required = [
      ["/faturamento", "origem"], ["/faturamento/tabela", "novo_item"],
      ["/wms/contagem", "pagina"], ["/portal/faturas/relatorio", "pagina"],
    ];
    for (const [route, state] of required) {
      const rows = screens.filter(row => row.route === route && row.state === state && row.status === "medido");
      if (!VIEWPORTS.every(({width}) => rows.some(row => row.width === width &&
        (route !== "/portal/faturas/relatorio" || row.metrics.serviceReportWithData === 1)))) {
        throw new Error("estado-do-ensaio-nao-verificado");
      }
    }
  }, "admin");
  return report;
}

module.exports = {run, ROLES, ROUTES, STATES, STATUSES, METRICS, SUMMARY};
