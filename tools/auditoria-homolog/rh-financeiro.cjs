"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

const hash = (value) => createHash("sha256").update(value).digest("hex");
const rhDatabase = "dute-rh";
const readFicha = (ctx, role, id) =>
  ctx.call(role, "getRhFicha", { colaborador_id: id });
const denied = (call) =>
  assert.rejects(call, (error) => error.code === "permission-denied");
const wait = { timeout: 30000 };

function localDay() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
  }).format(new Date());
}

async function runRh(ctx) {
  const id = "col_" + hash("rh/" + ctx.marker).slice(0, 16);
  const name = ctx.marker + " · Pessoa de ensaio";
  const course = "Integração " + ctx.runId;
  const ready = await ctx.step(
    "rh-preparar-ficha-sintetica",
    async () => {
      // A Operação é a fonte do cadastro. O RH trabalha no banco separado a partir deste ID.
      await ctx.create("collaborators/" + id, {
        nome: name,
        ativo: true,
        vinculo: "proprio",
        funcao: "Auxiliar de ensaio",
        edicao: 1,
        created_by: ctx.users.rh.uid,
      });
      for (const collection of ["vinculos", "registros"])
        ctx.trackQuery(collection, "colaborador_id", id, rhDatabase);
      for (const collection of ["rh_operations", "events"])
        ctx.trackQuery(collection, "actor.uid", ctx.users.rh.uid, rhDatabase);
      const initial = await readFicha(ctx, "rh", id);
      assert.equal(initial.colaborador.nome, name);
      assert.equal(initial.colaborador.vinculo, "proprio");
      assert.equal(initial.datas_do_vinculo, null);
      assert.equal(initial.registros.length, 0);
    },
    "rh",
  );
  if (!ready) return ctx.skip("rh-jornada-da-ficha", "prerequisite", "rh");

  await ctx.step(
    "rh-administrador-le-e-financeiro-sem-acesso",
    async () => {
      const ficha = await readFicha(ctx, "admin", id);
      assert.equal(ficha.colaborador.id, id);
      await denied(() => readFicha(ctx, "financeiro", id));
      await denied(() =>
        ctx.call("admin", "saveRhVinculo", {
          colaborador_id: id,
          idempotency_key: ctx.marker + "-admissao-negada",
          admissao: localDay(),
        }),
      );
    },
    "admin",
  );

  const view = async () => {
    const page = await ctx.page("rh");
    await ctx.atStage("rh-abrir-ficha", async () => {
      await page.goto(
        ctx.baseURL + "/rh/ficha?colaborador=" + encodeURIComponent(id),
        { waitUntil: "domcontentloaded" },
      );
      await page.getByRole("heading", { name, exact: true }).waitFor(wait);
    });
    return page;
  };
  const day = localDay();
  await ctx.step(
    "rh-admissao-pela-tela-e-releitura",
    async () => {
      const page = await view();
      await ctx.atStage("rh-aplicar-admissao", async () => {
        await page
          .getByRole("button", { name: "Datas do vínculo", exact: true })
          .click();
        const form = page.getByRole("form", { name: "Datas do vínculo" });
        await form.getByLabel("Admissão", { exact: true }).fill(day);
        const [saved] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname.endsWith("/saveRhVinculo"),
            wait,
          ),
          form.getByRole("button", { name: "Salvar", exact: true }).click(),
        ]);
        const body = await saved.json();
        if (!saved.ok()) {
          const status = String(body?.error?.status ?? "")
            .toLowerCase()
            .replaceAll("_", "-");
          throw Object.assign(
            new Error("A gravação da admissão foi recusada."),
            { code: status },
          );
        }
        assert.equal(body?.result?.colaborador_id, id);
        await form.waitFor({ state: "hidden", ...wait });
      });
      await ctx.atStage("rh-reler-admissao", async () => {
        const reread = await readFicha(ctx, "rh", id);
        assert.equal(reread.datas_do_vinculo?.admissao, day);
        assert.equal(reread.datas_do_vinculo.edicao, 1);
      });
      await view();
      await ctx.atStage("rh-reler-admissao", async () => {
        const header = page.locator("header").filter({
          has: page.getByRole("heading", { name, exact: true }),
        });
        const dateShown = day.split("-").reverse().join("/");
        await header
          .getByText("Admissão " + dateShown, { exact: true })
          .waitFor(wait);
        await ctx.capture(page, "rh-admissao", header);
      });
    },
    "rh",
  );

  await ctx.step(
    "rh-treinamento-pela-tela-e-historico",
    async () => {
      const page = await view();
      await page
        .getByRole("button", { name: "Novo registro", exact: true })
        .click();
      const form = page.getByRole("form", { name: "Novo registro" });
      await form.getByLabel("Categoria").selectOption("treinamento");
      await form.getByLabel("Tipo", { exact: true }).selectOption("outro");
      await form.getByLabel("Nome", { exact: true }).fill(course);
      await form.locator("#registro-data").fill(day);
      await form.getByRole("button", { name: "Salvar", exact: true }).click();
      await form.waitFor({ state: "hidden", ...wait });
      const after = await readFicha(ctx, "rh", id);
      assert.equal(after.registros.length, 1);
      const record = after.registros[0];
      assert.equal(record.descricao, course);
      assert.equal(record.categoria, "treinamento");
      assert.equal(record.situacao, "vigente");
      await view();
      const ownCourse = page.getByText(course, { exact: true });
      await ownCourse.waitFor(wait);
      await ctx.capture(
        page,
        "rh-treinamento",
        page.locator("li").filter({ has: ownCourse }),
      );
      // Arquiva somente o ID que a própria ficha devolveu e verifica o histórico no servidor.
      await ctx.call("rh", "archiveRhRecord", {
        idempotency_key: ctx.marker + "-arquivar",
        id: record.id,
        expected_edicao: record.edicao,
      });
      const reread = await readFicha(ctx, "rh", id);
      assert.equal(
        reread.registros.find((row) => row.id === record.id)?.situacao,
        "arquivado",
      );
    },
    "rh",
  );
}

async function runFinanceiro(ctx) {
  const customer = ctx.customerCode + "-NF";
  const period = "2024-03";
  const periodId = customer + "__" + period;
  const total = 12743;
  const number = String(
    BigInt("0x" + hash("nf/" + ctx.marker).slice(0, 12)) || 1n,
  );
  const series = "AUDIT";
  const expectedId =
    "fat_" +
    hash(JSON.stringify({ numero: number, serie: series })).slice(0, 24);
  const note = ctx.marker + " · registro financeiro de ensaio";
  const ready = await ctx.step(
    "financeiro-preparar-competencia-exclusiva",
    async () => {
      assert.match(customer, /^DEMO-[\w-]+$/);
      // O evento da NF dispara o aviso de portal/e-mail apenas para clientes com portal ativo.
      // Esta subconta de uso exclusivo começa fechada, sem módulos, contatos ou usuários.
      await ctx.create("client_access/" + customer, {
        customer_code: customer,
        portal_ativo: false,
        modules: [],
      });
      const contacts = await ctx.db
        .collection("customer_contacts")
        .where("customer_code", "==", customer)
        .limit(1)
        .get();
      assert.ok(contacts.empty);
      for (const collection of ["faturas", "client_faturas"]) {
        const path = collection + "/" + expectedId;
        assert.equal((await ctx.db.doc(path).get()).exists, false);
        ctx.track(path, undefined, { field: "customer_code", value: customer });
      }
      ctx.trackQuery(
        "financeiro_operations",
        "actor.uid",
        ctx.users.financeiro.uid,
      );
      ctx.trackQuery("events", "customer_code", customer);
      await ctx.create("billing_periods/" + periodId, {
        customer_code: customer,
        competencia: period,
        status: "emitido",
        payment_status: "open",
        invoice_snapshot: {
          customer_code: customer,
          competencia: period,
          total_cents: total,
          total: total / 100,
        },
      });
    },
    "financeiro",
  );
  if (!ready)
    return ctx.skip(
      "financeiro-jornada-da-competencia",
      "prerequisite",
      "financeiro",
    );

  const day = localDay();
  const due = new Date(Date.parse(day + "T12:00:00Z") + 7 * 86400000)
    .toISOString()
    .slice(0, 10);
  const submission = {
    idempotency_key: ctx.marker + "-nf-manual",
    demandas: [],
    armazenagem: [periodId],
    nf: { numero: number, serie: series, emitida_em: day },
    vencimento: due,
    forma: "transferencia",
    observacao: note,
  };
  await ctx.step(
    "financeiro-rejeita-gravacao-com-login-rh",
    () => denied(() => ctx.call("rh", "registerNf", submission)),
    "rh",
  );

  await ctx.step(
    "financeiro-localiza-e-revisa-armazenagem-na-fila",
    async () => {
      const page = await ctx.page("financeiro");
      await ctx.atStage("financeiro-abrir-fila", async () => {
        await page.goto(ctx.baseURL + "/financeiro/a-faturar", {
          waitUntil: "domcontentloaded",
        });
        await page
          .getByRole("heading", { name: "A faturar", exact: true })
          .waitFor(wait);
        await page
          .getByRole("searchbox", { name: "Buscar", exact: true })
          .fill(customer);
      });
      await ctx.atStage("financeiro-ler-competencia", async () => {
        const ready = page.getByRole("region", {
          name: "Prontas para faturar",
          exact: true,
        });
        const group = ready.getByRole("group", { name: customer, exact: true });
        const warehouse = group.getByText("Armazenagem 03/2024", {
          exact: true,
        });
        try {
          await warehouse.waitFor(wait);
        } catch (error) {
          if (
            await ready
              .getByText("Não foi possível carregar a fila.", { exact: true })
              .isVisible()
          )
            throw Object.assign(
              new Error("A consulta da fila falhou na tela."),
              { code: "unavailable" },
            );
          if (
            await ready
              .getByText(/^(Nada a faturar|Nada encontrado)$/)
              .isVisible()
          )
            throw Object.assign(
              new Error("A competência do ensaio não apareceu na fila."),
              { code: "not-found" },
            );
          throw error;
        }
        await ctx.capture(page, "financeiro-armazenagem", group);
      });
    },
    "financeiro",
  );

  const registered = await ctx.step(
    "financeiro-registra-nf-manual-sem-emissao-externa",
    async () => {
      const access = await ctx.db.doc("client_access/" + customer).get();
      assert.equal(access.get("portal_ativo"), false);
      const result = await ctx.call("financeiro", "registerNf", submission);
      assert.equal(result.id, expectedId);
      assert.equal(result.valor_cents, total);
      assert.deepEqual(result.armazenagem, [periodId]);
      const retry = await ctx.call("financeiro", "registerNf", submission);
      assert.equal(retry.id, expectedId);
      assert.equal(retry.replayed, true);
      const [privateNf, projection, recorded] = await ctx.db.getAll(
        ctx.db.doc("faturas/" + expectedId),
        ctx.db.doc("client_faturas/" + expectedId),
        ctx.db.doc("billing_periods/" + periodId),
      );
      assert.equal(privateNf.get("customer_code"), customer);
      assert.equal(
        privateNf.get("registrada_por.uid"),
        ctx.users.financeiro.uid,
      );
      assert.equal(projection.get("customer_code"), customer);
      assert.equal(projection.get("saldo_cents"), total);
      assert.equal(privateNf.get("status"), "emitida");
      assert.equal(recorded.get("faturamento.fatura_id"), expectedId);
    },
    "financeiro",
  );
  if (!registered)
    return ctx.skip(
      "financeiro-receber-e-via-comercial",
      "prerequisite",
      "financeiro",
    );

  await ctx.step(
    "financeiro-abre-recebivel-e-confere-via-comercial",
    async () => {
      const page = await ctx.page("financeiro");
      await page.goto(ctx.baseURL + "/financeiro/a-receber");
      await page.getByRole("searchbox", { name: "Buscar" }).fill(customer);
      await page.getByText(customer, { exact: true }).first().waitFor(wait);
      await page.goto(
        ctx.baseURL + "/financeiro/nf?nf=" + encodeURIComponent(expectedId),
      );
      const document = page.getByRole("article");
      await document.getByText(customer, { exact: true }).first().waitFor(wait);
      assert.ok((await document.innerText()).includes(number));
      const charges = document.getByRole("region", {
        name: "Cobrança",
        exact: true,
      });
      await ctx.capture(page, "financeiro-via-comercial", charges);
    },
    "financeiro",
  );
}

async function run(ctx) {
  await runRh(ctx);
  await runFinanceiro(ctx);
}

module.exports = { run };
