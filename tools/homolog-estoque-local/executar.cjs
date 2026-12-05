"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { randomBytes } = require("node:crypto");
const {
  ambienteDoEnsaio,
  contasTemporarias,
  FalhaDoEnsaio,
} = require("./contas.cjs");
const { spec, prepare, verify, cleanup } = require("./fixture.cjs");
const {
  verificarAcessoPortal,
  solicitarReposicao,
  conferirReposicao,
  registrarSaidaLoja,
} = require("./portal.cjs");
const { runWms } = require("./wms.cjs");
const { runFornecedor } = require("./fornecedor.cjs");
const { writeReport } = require("./report.cjs");

const baseURL = "https://dute-app-368642218894.southamerica-east1.run.app";
const api = "https://southamerica-east1-dute-homolog.cloudfunctions.net";
const stages = {
  entrada: "Tela publicada e rotas protegidas",
  recusado: "Login inválido recusado pelo Firebase",
  auth: "Provisionamento das contas temporárias",
  dados: "Preparação das mercadorias e permissões do ensaio",
  operador: "Login no navegador e acesso do operador",
  consulta: "Login no navegador e acesso de consulta",
  conector: "Conector do Bling isolado por estoque",
  misto: "Recusa de pedido com dois estoques na API",
  equipe: "Login no navegador da coordenação do armazém",
  pedido: "Reposição sugerida e aprovada pelo operador",
  wms: "Aprovação, separação, embalagem e despacho",
  recebimento: "Chegada do volume e conferência de duas peças",
  saida: "Saída do depósito local para a loja",
  fornecedor: "Recebimento das caixas e peças do fornecedor",
  saldos: "Conciliação independente dos saldos e documentos",
  limpeza: "Retirada dos dados de teste e das contas temporárias",
};

function falhaPublica(error) {
  if (error instanceof FalhaDoEnsaio) return error.message;
  const code = String(error?.code ?? "").match(
    /^(?:auth\/[a-z-]+|ERR_[A-Z_]+|\d{1,3})$/,
  )?.[0];
  const frame = String(error?.stack || "").match(
    /(?:fixture|portal|wms|fornecedor|executar|contas)\.cjs:\d+:\d+/,
  )?.[0];
  return `A verificação falhou${code ? ` (${code})` : ""}${frame ? ` em ${frame}` : ""}.`;
}

async function callable(name, data, token) {
  const r = await fetch(`${api}/${name}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ data }),
    signal: AbortSignal.timeout(65_000),
  });
  const body = await r.json();
  if (!r.ok || body.error) {
    const status = String(body.error?.status ?? "")
      .replace(/[^A-Z_]/g, "")
      .slice(0, 60);
    const error = new FalhaDoEnsaio(
      `${name} respondeu HTTP ${r.status}, ${status}.`,
    );
    error.remoteStatus = status;
    if (
      status === "INVALID_ARGUMENT" &&
      body.error?.message ===
        "Todos os itens do pedido devem pertencer ao mesmo estoque."
    )
      error.mixedStock = true;
    throw error;
  }
  return body.result ?? body.data;
}

async function abrirFormulario(page) {
  await page.goto(`${baseURL}/sign-in`, { waitUntil: "domcontentloaded" });
  const mostrar = page.getByRole("button", {
    name: "Mostrar senha",
    exact: true,
  });
  const ocultar = page.getByRole("button", {
    name: "Ocultar senha",
    exact: true,
  });
  // O formulário pode aparecer antes de estar interativo. Testa o controle com o campo vazio.
  const fim = Date.now() + 20000;
  while (!(await ocultar.isVisible()) && Date.now() < fim) {
    await mostrar.click();
    await ocultar.waitFor({ state: "visible", timeout: 1500 }).catch(() => {});
  }
  await ocultar.click();
  await page.locator('input#senha[type="password"]').waitFor();
}

async function login(browser, account) {
  const context = await browser.newContext({
    locale: "pt-BR",
    viewport: { width: 1440, height: 950 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(22000);
  await abrirFormulario(page);
  await page.getByLabel("E-mail", { exact: true }).fill(account.email);
  await page.getByLabel("Senha", { exact: true }).fill(account.password);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r
          .url()
          .startsWith(
            "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?",
          ),
    ),
    page.getByRole("button", { name: "Entrar", exact: true }).click(),
  ]);
  assert.equal(response.status(), 200);
  const auth = await response.json();
  assert.equal(auth.localId, account.uid);
  await page.waitForURL(
    (url) => url.origin === baseURL && url.pathname !== "/sign-in",
  );
  return page;
}

async function main() {
  const runId = ambienteDoEnsaio(),
    fixture = spec(runId);
  const dir = path.resolve(process.env.EVIDENCIAS);
  fs.mkdirSync(dir, { recursive: true });
  const steps = Object.fromEntries(
    Object.entries(stages).map(([key, name]) => [
      key,
      { name, status: "pendente" },
    ]),
  );
  const images = [];
  let revision = "",
    browser,
    accounts,
    users,
    prepareStarted = false;
  const pages = {};
  let request, shipment;
  function persist() {
    const report = {
      runId,
      baseURL,
      revision,
      steps: Object.values(steps),
      images,
    };
    fs.writeFileSync(
      path.join(dir, "resultado.json"),
      JSON.stringify(report, null, 2),
    );
    return writeReport({ dir, ...report });
  }
  async function stage(key, fn, deps = []) {
    const row = steps[key];
    if (deps.some((dep) => steps[dep].status !== "ok")) {
      row.detail =
        "Depende de " +
        deps
          .filter((dep) => steps[dep].status !== "ok")
          .map((dep) => stages[dep])
          .join(", ") +
        ".";
    } else {
      try {
        row.detail = await fn();
        row.status = "ok";
      } catch (e) {
        row.status = "falhou";
        row.detail = falhaPublica(e);
      }
      // As anotações levam só os resultados sanitizados. Não há traces, cookies ou respostas brutas nos artefatos.
      console.log(
        `::${row.status === "ok" ? "notice" : "error"} title=${row.name}::${row.detail}`,
      );
    }
    persist();
  }
  async function capture(page, slug, locator) {
    assert.equal(new URL(page.url()).origin, baseURL);
    assert.match(slug, /^[a-z0-9-]+$/);
    assert.ok(locator, "A captura deve selecionar a área do ensaio.");
    const file = slug + ".png";
    await locator.screenshot({
      path: path.join(dir, file),
      animations: "disabled",
      timeout: 15000,
    });
    if (!images.some((i) => i.file === file))
      images.push({ file, label: slug.replace(/-/g, " ") });
  }
  const ctx = {
    ...fixture,
    storeId: fixture.stockId,
    baseURL,
    artifactsDir: dir,
    capture,
  };
  try {
    const { chromium } = createRequire(
      path.resolve(process.env.PLAYWRIGHT_TOOL_DIR, "package.json"),
    )("playwright");
    browser = await chromium.launch();
    await stage("entrada", async () => {
      const metadata = await fetch(`${baseURL}/telas-no-aparelho.json`, {
        cache: "no-store",
      });
      if (!metadata.ok)
        throw new FalhaDoEnsaio(
          `O mapa das telas respondeu HTTP ${metadata.status}.`,
        );
      const manifest = await metadata.json();
      assert.match(manifest.versao, /^[0-9a-f]{7,40}$/);
      revision = manifest.versao;
      assert.ok(
        manifest.telas["pages/client/deposito-local"] &&
          manifest.telas["pages/reposicoes-de-estoque"],
      );
      for (const route of [
        "/sign-in",
        "/portal/estoque/saldos",
        "/estoque/reposicoes",
      ]) {
        const page = await browser.newPage({
          viewport: { width: 1280, height: 800 },
          locale: "pt-BR",
        });
        try {
          await page.goto(baseURL + route, { waitUntil: "domcontentloaded" });
          await page.getByLabel("Senha", { exact: true }).waitFor();
          assert.ok(
            await page
              .getByRole("button", { name: "Entrar", exact: true })
              .isVisible(),
          );
          if (route === "/sign-in")
            await capture(page, "01-entrada-homologacao", page.locator("body"));
        } finally {
          await page.close();
        }
      }
      return `Revisão ${revision}. O navegador encontrou a entrada nas três rotas e o mapa contém as telas de estoque local.`;
    });
    await stage(
      "recusado",
      async () => {
        const page = await browser.newPage();
        try {
          await abrirFormulario(page);
          await page
            .getByLabel("E-mail", { exact: true })
            .fill(`inexistente-${runId}@example.invalid`);
          await page
            .getByLabel("Senha", { exact: true })
            .fill(randomBytes(24).toString("hex"));
          const [r] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === "POST" &&
                r
                  .url()
                  .startsWith(
                    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?",
                  ),
            ),
            page.getByRole("button", { name: "Entrar", exact: true }).click(),
          ]);
          assert.equal(r.status(), 400);
          const result = await r.json();
          assert.ok(
            [
              "INVALID_LOGIN_CREDENTIALS",
              "EMAIL_NOT_FOUND",
              "INVALID_PASSWORD",
            ].includes(result.error?.message),
          );
          await page
            .getByRole("alert")
            .filter({ hasText: /Firebase|senha|credenc/i })
            .first()
            .waitFor();
          await capture(
            page,
            "02-login-recusado",
            page
              .getByRole("alert")
              .filter({ hasText: /Firebase|senha|credenc/i })
              .first(),
          );
          return "Uma tentativa com a identidade fictícia inexistente foi recusada pelo Firebase e a tela exibiu o erro.";
        } finally {
          await page.close();
        }
      },
      ["entrada"],
    );
    await stage(
      "auth",
      async () => {
        accounts = contasTemporarias(fixture);
        users = await accounts.criar();
        return "Três contas temporárias foram criadas e autenticadas em dute-homolog.";
      },
      ["entrada"],
    );
    await stage(
      "dados",
      async () => {
        prepareStarted = true;
        const tokens = Object.fromEntries(
          Object.entries(users).map(([role, user]) => [role, user.token]),
        );
        await prepare({ runId, tokens });
        return "Cliente sintético com dois estoques. STORE começa com 20 peças centrais e zero local, INSTITUCIONAL com sete centrais.";
      },
      ["auth"],
    );
    for (const [key, role] of [
      ["operador", "operator"],
      ["consulta", "viewer"],
    ]) {
      await stage(key, async () => {
        pages[role] = await login(browser, users[role]);
        await verificarAcessoPortal(pages[role], ctx, key);
        return key === "operador"
          ? "Login confirmado. STORE disponível para operar. INSTITUCIONAL ficou fora do catálogo autorizado."
          : "Login confirmado. Os dois catálogos e seus carrinhos foram conferidos. A conta de consulta ficou sem ação de movimentação local.";
      }, ["dados"]);
    }
    await stage("conector", async () => {
      try {
        await callable("getStoreConnection", {
          customer_code: fixture.customerCode,
          stock_id: fixture.stockId,
          provider: "bling",
        }, users.viewer.token);
      } catch (error) {
        if (error.remoteStatus === "FAILED_PRECONDITION")
          return "O catálogo DEMO manteve a busca e os produtos sem oferecer Conexões da loja. A função publicada recusou o espelho para esse cliente.";
        throw error;
      }
      throw new FalhaDoEnsaio("O conector da loja ficou disponível para o cliente sintético não habilitado.");
    }, ["consulta"]);
    await stage(
      "misto",
      async () => {
        try {
          await callable(
            "createCustomerRequest",
            {
              customer_code: fixture.customerCode,
              stock_id: fixture.stockId,
              type: "solicitacao",
              idempotency_key: "demo-misto-" + runId,
              title: "DEMO pedido com origens mistas",
              items: [
                {
                  stock_id: fixture.stockId,
                  sku_code: fixture.item.sku,
                  quantity: 1,
                },
                {
                  stock_id: fixture.institutionalId,
                  sku_code: fixture.institutionalItem.sku,
                  quantity: 1,
                },
              ],
            },
            users.viewer.token,
          );
        } catch (error) {
          if (error.mixedStock)
            return "A API recusou explicitamente o pedido misto de uma pessoa com acesso a ambos os estoques.";
          throw error;
        }
        throw new FalhaDoEnsaio(
          "A API aceitou o pedido sintético com origens mistas.",
        );
      },
      ["consulta"],
    );
    await stage(
      "equipe",
      async () => {
        pages.staff = await login(browser, users.staff);
        return "Coordenação de armazém autenticada com uma conta temporária de papel interno.";
      },
      ["dados"],
    );
    await stage(
      "pedido",
      async () => {
        request = await solicitarReposicao(pages.operator, ctx);
        return `Pedido ${request.requestNumber}, sugestão ajustada para ${request.quantity} peças.`;
      },
      ["operador"],
    );
    await stage(
      "wms",
      async () => {
        shipment = await runWms({
          ...fixture,
          ...request,
          page: pages.staff,
          baseUrl: baseURL,
          capture: (slug, region) => capture(pages.staff, slug, region),
          call: (name, payload) => callable(name, payload, users.staff.token),
        });
        return `Pedido ${shipment.orderNumber} separado e embalado pela tela. Despacho pela função oficial do WMS. Volume ${shipment.labels[0].code}.`;
      },
      ["pedido", "equipe"],
    );
    await stage(
      "recebimento",
      async () => {
        const r = await conferirReposicao(
          pages.operator,
          ctx,
          request,
          shipment,
        );
        return `Volume ${r.boxCode} conferido, ${r.confirmed} peças creditadas por leitura.`;
      },
      ["wms"],
    );
    await stage(
      "saida",
      async () => {
        const r = await registrarSaidaLoja(pages.operator, ctx, request);
        return `Saída de ${r.quantity} peça. Central ${r.finalCentral}, depósito local ${r.finalLocal}.`;
      },
      ["recebimento"],
    );
    await stage(
      "fornecedor",
      async () => {
        const r = await runFornecedor({
          page: pages.staff,
          baseURL,
          fixture,
          capture,
        });
        return `NF ${r.invoiceNumber}: duas caixas, três peças. Releitura e persistência verificadas antes da guarda.`;
      },
      ["equipe"],
    );
    await stage(
      "saldos",
      async () => {
        const r = await verify({
          runId,
          requestId: request.requestId,
          checkSupplier: steps.fornecedor.status === "ok",
        });
        return `Central ${r.central}, reservado ${r.reserved}, local ${r.local}, institucional ${r.institutional}.`;
      },
      ["saida"],
    );
  } finally {
    await stage("limpeza", async () => {
      const erros = [];
      if (browser) {
        try {
          await browser.close();
        } catch {
          erros.push("navegador");
        }
      }
      if (prepareStarted) {
        try {
          await cleanup({ runId });
        } catch {
          erros.push("documentos da execução");
        }
      }
      let removed = 0;
      if (accounts) {
        try {
          removed = await accounts.remover();
        } catch {
          erros.push("identidades temporárias");
        }
      }
      if (erros.length)
        throw new FalhaDoEnsaio(
          "Conferir a retirada de " + erros.join(", ") + " desta execução.",
        );
      return `${removed} identidade(s) temporária(s) retirada(s). ${prepareStarted ? "Dados operacionais do ensaio limpos." : "A preparação de mercadorias não foi iniciada."}`;
    });
    const { summaryPath } = persist();
    if (process.env.GITHUB_STEP_SUMMARY)
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        fs.readFileSync(summaryPath),
      );
  }
  if (Object.values(steps).some((s) => s.status !== "ok")) process.exitCode = 1;
}

main().catch((err) => {
  console.error("::error::" + falhaPublica(err));
  process.exitCode = 1;
});
