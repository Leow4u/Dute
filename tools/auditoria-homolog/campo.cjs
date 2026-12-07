"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { spec } = require("../homolog-estoque-local/fixture.cjs");
const { photoName } = require("./foto-de-campo.cjs");

const hash = (value) =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgC64EAAFNANu7gcjXAAAAAElFTkSuQmCC",
  "base64",
);
const tz = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const wait = { state: "visible", timeout: 30000 };

async function record(ctx, path) {
  const snap = await ctx.db.doc(path).get();
  assert.ok(snap.exists);
  assert.equal(snap.get("customer_code"), ctx.customerCode);
  return snap.data();
}

function track(ctx, title) {
  for (const name of [
    "demands",
    "service_orders",
    "events",
    "client_notifications",
  ])
    ctx.trackQuery(name, "customer_code", ctx.customerCode);
  for (const uid of [ctx.users.staff.uid, ctx.users.operacao.uid])
    ctx.trackQuery("operacao_operations", "actor.uid", uid);
  // Uma resposta perdida pode esconder o número de uma demanda efetivamente aberta.
  ctx.cleanup(async () => {
    const result = await ctx.db
      .collection("demands")
      .where("customer_code", "==", ctx.customerCode)
      .get();
    for (const doc of result.docs)
      if (doc.get("titulo") === title) {
        ctx.track(doc.ref.path);
        ctx.trackQuery("service_order_counters", "demanda", doc.id);
      }
  });
}

async function attachEvidence(ctx, numero, input, path) {
  const attached = async () =>
    (await record(ctx, "service_orders/" + numero)).fotos?.some(
      (photo) => photo.etapa === "fim" && photo.caminho === path,
    );
  try {
    await ctx.call("operacao", "attachPhoto", input);
  } catch (error) {
    if (await attached()) return;
    if (
      ![
        "unavailable",
        "internal",
        "aborted",
        "deadline-exceeded",
        "ECONNRESET",
        "retry-limit-exceeded",
      ].includes(error.code) &&
      !["TimeoutError", "AbortError", "TypeError"].includes(error.name)
    )
      throw error;
    await ctx.call("operacao", "attachPhoto", input);
  }
  assert.ok(await attached());
}

async function fillFieldConclusion(ctx, numero, linha, motivo, rememberInput) {
  const page = await ctx.page("operacao");
  await page.goto(
    new URL("/campo/concluir?numero=" + numero, ctx.baseURL).href,
    { waitUntil: "domcontentloaded" },
  );
  await page
    .getByRole("heading", { name: "Concluir OS " + numero, exact: true })
    .waitFor(wait);
  await page.getByLabel("Motivo da diferença", { exact: true }).fill(motivo);
  await page.getByLabel("Sem responsável no local", { exact: true }).check();
  await page
    .getByLabel("Quem recebeu", { exact: true })
    .fill("Recepção de ensaio");
  const submit = page.getByRole("button", {
    name: "Concluir sem aceite no local",
    exact: true,
  });
  await submit.waitFor(wait);
  const isCompletion = (request) =>
    request.method() === "POST" &&
    new URL(request.url()).pathname.endsWith("/completeServiceOrder");
  const capture = (request) => {
    if (!isCompletion(request)) return;
    const data = request.postDataJSON()?.data;
    if (
      data?.numero === numero &&
      data.aceite === "sem_aceite" &&
      data.responsavel?.nome === "Recepção de ensaio" &&
      data.diferencas?.length === 1 &&
      data.diferencas[0].linha === linha &&
      data.diferencas[0].motivo === motivo &&
      data.idempotency_key
    )
      rememberInput(data);
  };
  page.on("request", capture);
  try {
    const [response] = await Promise.all([
      page.waitForResponse((r) => isCompletion(r.request()), {
        timeout: 65000,
      }),
      submit.click(),
    ]);
    assert.ok(response.ok());
    assert.equal((await response.json()).result?.status, "em_revisao");
  } finally {
    page.off("request", capture);
  }
}

async function run(ctx) {
  const expected = spec(ctx.runId);
  assert.equal(ctx.customerCode, expected.customerCode);
  assert.equal(ctx.marker, expected.marker);
  const retained = ctx.retainFieldEvidence === true;
  if (retained) {
    const { fieldEvidence } = ctx;
    assert.equal(fieldEvidence.customerCode, "DEMO-CAMPO-" + ctx.runId);
    assert.notEqual(fieldEvidence.customerCode, ctx.customerCode);
    ctx = { ...ctx, ...fieldEvidence };
  }
  const customer = ctx.customerCode;
  const title = "Transporte de volumes de ensaio " + ctx.runId;
  const key = (s) => ctx.marker + "-campo-" + s;
  const leader = "col_" + hash(key("lider")),
    assistant = "col_" + hash(key("ajudante"));
  const fileName = photoName(ctx.marker);
  const anchor = Date.now(),
    at = (minutes) => new Date(anchor + minutes * 60000).toISOString();
  const day = tz.format(new Date(at(-7)));
  const step = (name, action, role = "operacao") =>
    ctx.step(name, action, role);
  const skip = (name, reason) => ctx.skip(name, reason, "operacao");
  track(ctx, title);
  let numero, demanda, linha;
  if (
    !(await step(
      "preparar-equipe-e-demanda-de-transporte",
      async () => {
        if (retained) {
          await ctx.create("customers/" + customer, {
            id: customer,
            code: customer,
            customer_code: customer,
            name: "DEMO Campo · Comprovante " + ctx.runId,
            status: "active",
            stage: "cliente",
            archived: false,
            modules: [],
            portal_status: "inactive",
          });
          await ctx.create("client_access/" + customer, {
            customer_code: customer,
            customer_id: customer,
            portal_ativo: false,
            modules: [],
          });
        }
        const contacts = await ctx.db
          .collection("customer_contacts")
          .where("customer_code", "==", customer)
          .get();
        assert.ok(contacts.docs.every((doc) => !doc.get("email")));
        for (const [id, role, uid] of [
          [leader, "lider", ctx.users.operacao.uid],
          [assistant, "ajudante", null],
        ]) {
          // Identificador deliberadamente fictício no campo obrigatório do cadastro de apoio.
          await ctx.create("collaborators/" + id, {
            id,
            nome: "DEMO " + role + " " + ctx.runId,
            cpf: "DEMO-" + id,
            ...(retained
              ? {
                  customer_code: customer,
                  observacao: "Comprovante sintético de Campo " + ctx.runId,
                }
              : {}),
            funcao: role,
            vinculo: "proprio",
            papeis: [role],
            usuario_uid: uid,
            ativo: true,
            edicao: 1,
          });
        }
        const out = await ctx.call("staff", "openDirectDemand", {
          idempotency_key: key("demanda"),
          customer_code: customer,
          titulo: title,
          canal: "telefone",
          recebida_em: at(-30),
          executar_ate: at(120),
          itens: [
            {
              item: "Volumes sintéticos de ensaio",
              unidade: "un",
              quantidade: "2",
            },
          ],
        });
        demanda = out.numero;
        assert.match(demanda, /^\d{5,8}$/);
        const demand = await record(ctx, "demands/" + demanda);
        assert.equal(demand.titulo, title);
        assert.equal(demand.itens_pedidos.length, 1);
        linha = demand.itens_pedidos[0].id;
      },
      "staff",
    ))
  )
    return skip("planejar-e-executar-os", "preparo-indisponivel");
  if (
    !(await step(
      "planejar-os-para-o-login-de-campo",
      async () => {
        const out = await ctx.call("staff", "saveServiceOrder", {
          action: "plan",
          idempotency_key: key("plano"),
          demanda,
          ordens: [
            {
              itens: [{ id: linha, planejado: "2" }],
              janela: { data: day, inicio: "09:00", fim: "17:00" },
              equipe: [
                { colaborador_id: leader, papel: "lider" },
                { colaborador_id: assistant, papel: "ajudante" },
              ],
              veiculos: [],
            },
          ],
        });
        [numero] = out.numeros;
        assert.match(numero, /^\d{5,8}-\d{2}$/);
        const os = await record(ctx, "service_orders/" + numero);
        assert.equal(os.status, "agendada");
        assert.equal(os.demanda, demanda);
        assert.equal(os.equipe.length, 2);
        assert.deepEqual(os.equipe_uids, [ctx.users.operacao.uid]);
      },
      "staff",
    ))
  )
    return skip("iniciar-e-concluir-os", "planejamento-indisponivel");
  const href = "/campo/os?numero=" + numero;
  await step("minhas-os-abre-a-ordem-atribuida", async () => {
    const page = await ctx.page("operacao");
    await page.goto(new URL("/campo", ctx.baseURL).href);
    const card = page
      .locator("article")
      .filter({ has: page.getByText("OS " + numero, { exact: true }) });
    await card.waitFor(wait);
    await ctx.capture(page, "campo-minhas-os-atribuida", card);
    await card.locator('a[href="' + href + '"]').click();
    await page.waitForURL(
      (u) =>
        u.pathname === "/campo/os" && u.searchParams.get("numero") === numero,
    );
  });
  const base = {
    numero,
    instante: at(-1),
    aceite: "sem_aceite",
    responsavel: { nome: "Recepção de ensaio" },
    diferencas: [],
  };
  const finish = (s, extra = {}) =>
    ctx.call("operacao", "completeServiceOrder", {
      ...base,
      idempotency_key: key(s),
      ...extra,
    });
  const refusal = (p, code) => assert.rejects(p, (e) => e.code === code);
  await step("conclusao-antes-do-inicio-e-recusada", async () => {
    await refusal(finish("cedo"), "failed-precondition");
    assert.equal(
      (await record(ctx, "service_orders/" + numero)).status,
      "agendada",
    );
  });
  if (
    !(await step("primeira-etapa-muda-a-os-para-em-execucao", async () => {
      await ctx.call("operacao", "registerStep", {
        numero,
        idempotency_key: key("inicio"),
        etapa: "saida_patio",
        instante: at(-7),
      });
      assert.equal(
        (await record(ctx, "service_orders/" + numero)).status,
        "em_execucao",
      );
    }))
  )
    return skip("foto-e-conclusao", "inicio-indisponivel");
  await step("lider-registra-entrada-e-saida-do-ajudante", async () => {
    for (const [tipo, m] of [
      ["entrada", -6],
      ["saida", -3],
    ])
      await ctx.call("operacao", "registerPresence", {
        numero,
        idempotency_key: key(tipo),
        colaborador_id: assistant,
        tipo,
        instante: at(m),
      });
    const mark = (await record(ctx, "service_orders/" + numero)).presencas.find(
      (p) => p.colaborador_id === assistant,
    );
    assert.equal(mark.entrada.instante, at(-6));
    assert.equal(mark.saida.instante, at(-3));
  });
  if (
    !(await step(
      "informar-um-de-dois-volumes-exige-justificativa",
      async () => {
        await ctx.call("operacao", "registerItem", {
          action: "executed",
          numero,
          idempotency_key: key("quantidade"),
          linha,
          executado: "1",
          instante: at(-5),
        });
        await refusal(finish("sem-motivo"), "invalid-argument");
        assert.equal(
          (await record(ctx, "service_orders/" + numero)).status,
          "em_execucao",
        );
      },
    ))
  )
    return skip("registrar-conclusao", "itens-indisponiveis");
  const diff = {
    diferencas: [
      { linha, motivo: "Um volume permaneceu em conferência no ensaio" },
    ],
  };
  await step("sem-foto-final-a-ordem-continua-em-execucao", async () => {
    await refusal(finish("sem-foto", diff), "failed-precondition");
    assert.equal(
      (await record(ctx, "service_orders/" + numero)).status,
      "em_execucao",
    );
  });
  if (
    !(await step("lider-envia-e-anexa-a-foto-da-sua-os", async () => {
      const remote = await ctx.uploadFieldPhoto({
        orderNumber: numero,
        fileName,
        bytes: png,
      });
      assert.equal(remote, "os/" + numero + "/fotos/" + fileName);
      await attachEvidence(
        ctx,
        numero,
        {
          numero,
          idempotency_key: key("foto"),
          arquivo: fileName,
          instante: at(-2),
          etapa: "fim",
        },
        remote,
      );
    }))
  )
    return skip("concluir-com-evidencia", "foto-indisponivel");
  let browserInput;
  if (retained) {
    await step("campo-confirma-sem-aceite-no-formulario", async () => {
      await fillFieldConclusion(
        ctx,
        numero,
        linha,
        diff.diferencas[0].motivo,
        (data) => {
          browserInput = data;
        },
      );
      assert.ok(browserInput);
    });
  }
  const confirmConclusion = async () =>
    browserInput
      ? ctx.call("operacao", "completeServiceOrder", browserInput)
      : finish("concluir", diff);
  if (
    !(await step(
      "concluir-sem-aceite-no-local-encaminha-para-revisao",
      async () => {
        if (
          (await record(ctx, "service_orders/" + numero)).status ===
          "em_execucao"
        )
          await confirmConclusion();
        const os = await record(ctx, "service_orders/" + numero);
        assert.equal(os.status, "em_revisao");
        assert.equal(os.conclusao.aceite, "sem_aceite");
        assert.equal(os.conclusao.assinatura, null);
        assert.equal(os.conclusao.canal, "celular");
        assert.deepEqual(os.conclusao.arquivos_do_final, [fileName]);
        assert.deepEqual(
          os.conclusao.diferencas.map((x) => [
            x.linha,
            x.previsto,
            x.executado,
          ]),
          [[linha, "2", "1"]],
        );
      },
    ))
  )
    return skip("confirmar-os-em-feito", "conclusao-indisponivel");
  await step("repeticao-da-conclusao-nao-duplica-o-evento", async () => {
    assert.equal((await confirmConclusion()).replayed, true);
    const ev = await ctx.db
      .collection("events")
      .where("customer_code", "==", customer)
      .get();
    assert.equal(
      ev.docs.filter(
        (e) =>
          e.get("type") === "os.completed" && e.get("entity_id") === numero,
      ).length,
      1,
    );
  });
  await step("minhas-os-mostra-a-ordem-concluida-em-feito", async () => {
    const page = await ctx.page("operacao");
    await page.goto(new URL("/campo", ctx.baseURL).href);
    const link = page
      .getByRole("region", { name: "Feito" })
      .locator('a[href="' + href + '"]');
    await link.waitFor(wait);
    await link.click();
    const badge = page.getByText("OS concluída", { exact: true });
    await badge.waitFor(wait);
    await ctx.capture(page, "campo-os-concluida", badge);
  });
}
module.exports = { run };
