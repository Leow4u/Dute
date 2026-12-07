"use strict";

const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { test } = require("node:test");
const {
  resourceTracker,
  reportScreens,
  codeFor,
  journal,
} = require("./executar.cjs");

test("resumo circulável omite dados e credenciais em erros de ações", async () => {
  const dir = mkdtempSync(join(tmpdir(), "auditoria-teste-"));
  try {
    const log = journal("123456789-1", dir, () => {});
    assert.equal(
      await log.step(
        "telas",
        "abrir-catalogo",
        () => {
          throw Object.assign(new Error("dado-restrito"), {
            code: "auth/token-dado-restrito",
          });
        },
        "store",
      ),
      false,
    );
    const data = readFileSync(join(dir, "resultado.json"), "utf8");
    assert.ok(!data.includes("dado-restrito"));
    assert.equal(JSON.parse(data).steps[0].code, "execution-error");
    assert.equal(
      codeFor({ code: "permission-denied", details: { segredo: "teste" } }),
      "permission-denied",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("relatório de tela projeta só status, rotas estáticas e medições", () => {
  const schema = {
    ROUTES: ["/teste"],
    ROLES: ["rh"],
    STATES: ["pagina"],
    STATUSES: ["medido"],
    METRICS: ["count"],
    SUMMARY: ["planned"],
  };
  const row = {
    role: "rh",
    route: "/teste",
    state: "pagina",
    status: "medido",
    width: 390,
    height: 800,
    metrics: { count: 2 },
    html: "confidencial",
  };
  const report = (line) =>
    reportScreens({ screens: [line], summary: { planned: 1 } }, schema);
  assert.equal(report(row).screens[0].html, undefined);
  assert.throws(() => report({ ...row, route: "/teste?id=privado" }));
  assert.throws(() =>
    report({ ...row, metrics: { ...row.metrics, text: "privado" } }),
  );
  assert.throws(() => report({ ...row, metrics: { count: "privado" } }));
});

function fakeDb() {
  const rows = new Map(),
    ref = (p) => ({
      path: p,
      id: p.split("/").at(-1),
      parent: { id: p.split("/").at(-2) },
      firestore: db,
      async create(data) {
        if (rows.has(p)) throw Error("colisão");
        rows.set(p, data);
      },
      async get() {
        return snap(p);
      },
    });
  const val = (data, field) =>
    field.split(".").reduce((row, k) => row?.[k], data);
  const snap = (p) => ({
    ref: ref(p),
    exists: rows.has(p),
    data: () => rows.get(p),
    get: (field) => val(rows.get(p), field),
  });
  const db = {
    doc: ref,
    rows,
    collection: (name) => ({
      where: (field, op, value) => ({
        get: async () => ({
          docs: [...rows.keys()]
            .filter(
              (p) =>
                p.split("/").slice(0, -1).join("/") === name &&
                val(rows.get(p), field) === value,
            )
            .map(snap),
        }),
      }),
    }),
    runTransaction: (cb) =>
      cb({ get: (ref) => ref.get(), delete: (ref) => rows.delete(ref.path) }),
  };
  return db;
}
const spec = {
  runId: "123456789-1",
  marker: "DEMO-E2E-123456789-1",
  customerCode: "DEMO-LOCAL-123456789-1",
  item: { sku: "QA-HASH-1" },
  institutionalItem: { sku: "QA-HASH-2" },
  boxCode: "QA-BOX",
};
test("limpa criação marcada e relação exata em RH, mesmo quando há documentos reais ao lado", async () => {
  const db = fakeDb(),
    rh = fakeDb(),
    target = resourceTracker(
      spec,
      "DEMO-OUTRO-123456789-1",
      { rh: { uid: "DEMO-UID-123456789-1", email: "rh@example.invalid" } },
      db,
      rh,
    );
  const id = "col_ab0123456789abcd";
  await target.create("collaborators/" + id, { nome: "sintético" });
  rh.rows.set("trainings/gerado", { colaborador_id: id });
  rh.rows.set("trainings/outro", { colaborador_id: "col_outro" });
  target.trackQuery("trainings", "colaborador_id", id, "dute-rh");
  await target.clean();
  assert.deepEqual([...db.rows.keys()], []);
  assert.deepEqual([...rh.rows.keys()], ["trainings/outro"]);
});

test("nega colisões de cliente e IDs genéricos; preserva documento estrangeiro mesmo com guarda coincidente", async () => {
  const db = fakeDb(),
    rh = fakeDb(),
    target = resourceTracker(spec, "DEMO-OUTRO-123456789-1", {}, db, rh);
  await target.create("client_access/DEMO-LOCAL-123456789-1/stocks/store", {});
  db.rows.set("pedidos/real", { stock_id: "store" });
  db.rows.set("events/real", {
    customer_code: "Cliente alheio",
    actor: { uid: spec.marker },
  });
  target.trackQuery("pedidos", "stock_id", "store");
  target.trackQuery("events", "actor.uid", spec.marker);
  await assert.rejects(target.clean(), /Limpeza/);
  assert.ok(db.rows.has("events/real") && db.rows.has("pedidos/real"));
  assert.throws(() => target.track("system_controls/inventory"));
  assert.throws(() => target.database("dute-prod"));
});

test("um create com colisão nunca apaga o documento que já existia", async () => {
  const db = fakeDb(),
    tracker = resourceTracker(spec, "DEMO-OUTRO-123456789-1", {}, db, fakeDb());
  db.rows.set("testes/preexistente", {
    nome: "preservar",
    customer_code: spec.customerCode,
  });
  await assert.rejects(tracker.create("testes/preexistente", {}));
  await assert.rejects(tracker.clean());
  assert.equal(db.rows.get("testes/preexistente").nome, "preservar");
});

test("prova o contador da demanda sintética antes de remover a demanda, sem tocar outra sequência", async () => {
  const db = fakeDb(),
    tracker = resourceTracker(spec, "DEMO-OUTRO-123456789-1", {}, db, fakeDb());
  db.rows.set("demands/D-900", { customer_code: spec.customerCode });
  db.rows.set("service_order_counters/D-900", { demanda: "D-900" });
  db.rows.set("service_order_counters/D-80", { demanda: "D-80" });
  tracker.track("demands/D-900");
  tracker.trackQuery("demands", "customer_code", spec.customerCode);
  tracker.trackQuery("service_order_counters", "demanda", "D-900");
  await tracker.clean();
  assert.deepEqual([...db.rows.keys()], ["service_order_counters/D-80"]);
});

test("seleção de módulos aceita apenas valores conhecidos e aplica os sete por padrão", () => {
  const { parseSuites } = require("./executar.cjs");
  assert.deepEqual(parseSuites(""), parseSuites(undefined));
  assert.deepEqual(parseSuites("eventos"), ["eventos"]);
  assert.deepEqual(parseSuites("mobiliario"), ["mobiliario"]);
  assert.throws(() => parseSuites("mobiliario,armazenagem"));
  assert.deepEqual(parseSuites().slice(-2), ["campo", "fechamento"]);
  assert.equal(parseSuites().length, 7);
  assert.deepEqual(parseSuites("reservas-eventos"), ["reservas-eventos"]);
  assert.deepEqual(parseSuites(" fechamento, campo "), ["fechamento", "campo"]);
  for (const raw of [
    "telas,,apoio",
    "telas,telas",
    "core",
    "../campo",
    "campo;id",
    " ",
    {},
    "x".repeat(1000),
  ])
    assert.throws(() => parseSuites(raw));
});
test("mobiliário aceita apenas a homologação, a execução e as identidades descartáveis correspondentes", () => {
  const { confereEscopo } = require("./mobiliario.cjs");
  const { spec } = require("../homolog-estoque-local/fixture.cjs");
  const settings = {
    GCLOUD_PROJECT: "dute-homolog", GOOGLE_CLOUD_PROJECT: "dute-homolog",
    GITHUB_REPOSITORY: "Leow4u/Dute", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_RUN_ID: "43210", GITHUB_RUN_ATTEMPT: "1", FIRESTORE_EMULATOR_HOST: "", FIREBASE_AUTH_EMULATOR_HOST: "",
  };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  try {
    Object.assign(process.env, settings);
    const fixture = spec("43210-1");
    const scoped = { ...fixture, db: {projectId: "dute-homolog"}, otherCustomerCode: "DEMO-AUD-OUTRO-43210-1",
      baseURL: "https://dute-app-368642218894.southamerica-east1.run.app",
      users: {admin: {uid:"DEMO-E2E-43210-1-admin"}, other: {uid:"DEMO-E2E-43210-1-other"}} };
    assert.doesNotThrow(() => confereEscopo(scoped));
    assert.throws(() => confereEscopo({ ...scoped, db: {projectId:"outro-projeto"} }));
    assert.throws(() => confereEscopo({ ...scoped, otherCustomerCode:"CLIENTE-REAL" }));
    assert.throws(() => confereEscopo({ ...scoped, users:{ ...scoped.users, admin:{uid:"conta-existente"} } }));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("diagnóstico usa somente etapa conhecida, arquivo fixo e linha do código", () => {
  const { diagnostic } = require("./executar.cjs");
  const e = {
    stack:
      "contém-dado\n at f (/tmp/run/tools/auditoria-homolog/campo.cjs:35:5)",
    auditStage: "identidade-campo",
  };
  assert.deepEqual(diagnostic(e), {
    stage: "identidade-campo",
    source: "campo.cjs",
    line: 35,
  });
  assert.deepEqual(
    diagnostic({
      auditStage: "valor-privado",
      stack: "dado\n at /privado/contas.cjs:3:2",
    }),
    {},
  );
});

test("conservar comprovante exige Campo como único módulo e aceitação explícita", () => {
  const { retainFieldEvidenceFor, codeFor } = require("./executar.cjs");
  for (const raw of [undefined, "", "false"])
    assert.equal(retainFieldEvidenceFor(["campo", "telas"], raw), false);
  assert.equal(retainFieldEvidenceFor(["campo"], "true"), true);
  for (const selection of [["telas"], [], ["campo", "apoio"]])
    assert.throws(() => retainFieldEvidenceFor(selection, "true"));
  for (const raw of ["True", "yes", true])
    assert.throws(() => retainFieldEvidenceFor(["campo"], raw));
  assert.equal(
    codeFor({ code: "storage/bucket-not-found" }),
    "storage-bucket-not-found",
  );
  assert.equal(codeFor({ code: "storage/unauthorized" }), "permission-denied");
});

test("reter foto é opt-in exclusivo da suíte de mobiliário", () => {
  const {retainFurniturePhotoFor} = require("./executar.cjs");
  for (const raw of [undefined, "", "false"]) assert.equal(retainFurniturePhotoFor(["mobiliario"], raw), false);
  assert.equal(retainFurniturePhotoFor(["mobiliario"], "true"), true);
  for (const selection of [[], ["campo"], ["mobiliario", "armazenagem"]]) assert.throws(() => retainFurniturePhotoFor(selection, "true"));
  assert.throws(() => retainFurniturePhotoFor(["mobiliario"], "sim"));
});

test("foto retida registra apenas bucket, caminho e hash do único PNG sintético, mesmo se a leitura falhar", async (t) => {
  const {createHash} = require("node:crypto");
  const {fotoDePatrimonio} = require("./mobiliario.cjs");
  for (const outcome of ["confirmado", "falha-na-leitura", "resposta-incerta", "path-externo"]) {
    await t.test(outcome, async () => {
      const runId = "43210-1", customer = "DEMO-AUD-OUTRO-" + runId;
      const bucket = "dute-homolog.firebasestorage.app", stock = "s_" + "a".repeat(64);
      const object = "furniture/" + customer + "/" + stock + "/photos/12345678-1234-4321-8123-123456789abc.png";
      const dir = mkdtempSync(join(tmpdir(), "foto-mobiliario-teste-"));
      const lines = [], log = journal(runId, dir, line => lines.push(line));
      let sends = 0, content;
      const receipt = () => JSON.parse(readFileSync(join(dir,"resultado.json"), "utf8")).foto_mobiliario;
      const ctx = {
        runId, otherCustomerCode:customer, furnitureBucket:{name:bucket},
        recordFurniturePhoto:log.furniturePhoto,
        cleanup:() => assert.fail("Um objeto autorizado para retenção seria apagado."),
        async call(role, name, data) {
          if (name === "uploadFurniturePhoto") {
            assert.equal(role, "admin");
            assert.equal(receipt().status, "envio_iniciado");
            sends++; content = data.content;
            if (outcome === "resposta-incerta") throw Object.assign(new Error("resposta perdida"), {code:"unavailable"});
            if (outcome === "path-externo") return {path:"https://dominio.invalid/?token=SIGILO"};
            return {path:object, token:"SIGILO"};
          }
          assert.equal(name, "getFurniturePhoto");
          assert.equal(data.path, object);
          if (role === "other") throw Object.assign(new Error("negado"), {code:"permission-denied"});
          assert.equal(receipt().status, "caminho_recebido");
          assert.equal(receipt().path, object);
          if (outcome === "falha-na-leitura") throw new Error("leitura falhou");
          return {mime:"image/png", content};
        },
      };
      try {
        if (outcome === "confirmado") assert.equal(await fotoDePatrimonio(ctx,stock),object);
        else await assert.rejects(fotoDePatrimonio(ctx,stock));
        const result = receipt();
        assert.equal(result.sha256, createHash("sha256").update(Buffer.from(content,"base64")).digest("hex"));
        assert.equal(result.bucket,bucket);
        assert.equal(result.run_id,runId);
        assert.equal(result.prefix,"furniture/" + customer + "/" + stock + "/photos/");
        assert.equal(result.path, ["confirmado","falha-na-leitura"].includes(outcome) ? object : null);
        assert.equal(result.status, ({confirmado:"conteudo_verificado","falha-na-leitura":"caminho_recebido","resposta-incerta":"resposta_incerta","path-externo":"resposta_incerta"})[outcome]);
        await assert.rejects(fotoDePatrimonio(ctx,stock));
        assert.equal(sends,1);
        assert.doesNotMatch(lines.join(" "), /SIGILO|https:|iVBORw0K/);
      } finally { rmSync(dir,{recursive:true, force:true}); }
    });
  }
});

test("conferência do SKU recém-cadastrado exige o item no catálogo e saldo físico zero", async () => {
  const {confirmarCadastroSemSaldo}=require("./mobiliario.cjs");
  const view=(products,balances)=>async()=>({products,balances});
  await confirmarCadastroSemSaldo(view([{sku:"MON"}],[{sku:"CAD",quantity:4}]),"MON");
  await assert.rejects(confirmarCadastroSemSaldo(view([],[]),"MON"));
  await assert.rejects(confirmarCadastroSemSaldo(view([{sku:"MON"}],[{sku:"MON",quantity:1}]),"MON"));
});
