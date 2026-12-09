"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const assert = require("node:assert/strict");
const {
  ambienteDoEnsaio,
  contasTemporarias,
  FalhaDoEnsaio,
} = require("../homolog-estoque-local/contas.cjs");
const fixtures = require("../homolog-estoque-local/fixture.cjs");
const fromWms = createRequire(
  path.resolve(__dirname, "../../functions/wms/package.json"),
);
const { initializeApp, applicationDefault, deleteApp } =
  fromWms("firebase-admin/app");
const { getFirestore } = fromWms("firebase-admin/firestore");
const project = "dute-homolog";
const baseURL = "https://dute-app-368642218894.southamerica-east1.run.app";
const zapURL = "https://dute-zap-368642218894.southamerica-east1.run.app";
const api = "https://southamerica-east1-dute-homolog.cloudfunctions.net/";
const roles = {
  owner: "owner",
  admin: "admin",
  staff: "interno",
  wms: "wms",
  comercial: "comercial",
  financeiro: "financeiro",
  campo: "campo",
  rh: "rh",
  suporte: "suporte",
  painel: "painel",
  zap: "admin",
  operator: "cliente",
  viewer: "cliente",
  other: "cliente",
};
const loginKey = (role) =>
  ({ store: "operator", institucional: "viewer", operacao: "campo" })[role] ??
  role;
const suites = Object.freeze([
  "armazenagem",
  "comercial-operacao",
  "rh-financeiro",
  "apoio",
  "telas",
  "campo",
  "fechamento",
]);
const optionalSuites = ["desempenho-pedidos", "reservas-eventos", "eventos", "mobiliario"];
function parseSuites(raw) {
  if (raw === undefined || raw === "") return [...suites];
  assert.ok(typeof raw === "string" && raw.length <= 180, "Seleção inválida.");
  const selected = raw.split(",").map((name) => name.trim());
  assert.ok(
    selected.every((name) => suites.includes(name) || optionalSuites.includes(name)),
    "Módulo inválido.",
  );
  assert.equal(new Set(selected).size, selected.length, "Módulo repetido.");
  if (selected.includes("mobiliario")) assert.equal(selected.length, 1, "Execute Mobiliário isoladamente.");
  return selected;
}
function retainEvidenceFor(selection, raw, suite) {
  if (raw === undefined || raw === "" || raw === "false") return false;
  assert.ok(
    raw === "true" && selection.length === 1 && selection[0] === suite,
    "Retenção exige seleção exclusiva do módulo autorizado.",
  );
  return true;
}
function retainFieldEvidenceFor(selection, raw) {
  return retainEvidenceFor(selection, raw, "campo");
}
function retainFurniturePhotoFor(selection, raw) {
  return retainEvidenceFor(selection, raw, "mobiliario");
}
const limit = (value, re) => typeof value === "string" && re.test(value);
const slug = (s) => limit(s, /^[a-z][a-z0-9_-]{0,100}$/);
const safeCodes = new Set([
  "invalid-argument",
  "permission-denied",
  "not-found",
  "failed-precondition",
  "already-exists",
  "unauthenticated",
  "unavailable",
  "resource-exhausted",
  "deadline-exceeded",
  "aborted",
  "internal",
  "unimplemented",
  "cancelled",
  "out-of-range",
  "data-loss",
  "unknown",
]);
function codeFor(error) {
  const storageCodes = {
    "storage/unauthorized": "permission-denied",
    "storage/unauthenticated": "unauthenticated",
    "storage/bucket-not-found": "storage-bucket-not-found",
    "storage/project-not-found": "storage-project-not-found",
    "storage/object-not-found": "storage-object-not-found",
    "storage/target-not-found": "storage-target-not-found",
    "storage/unauthorized-app": "storage-app-denied",
    "storage/quota-exceeded": "resource-exhausted",
    "storage/retry-limit-exceeded": "deadline-exceeded",
  };
  if (Object.hasOwn(storageCodes, error?.code)) return storageCodes[error.code];
  if (safeCodes.has(error?.code)) return error.code;
  if (error?.name === "TimeoutError" || error?.name === "AbortError")
    return "timeout";
  if (error?.code === "ERR_ASSERTION") return "assertion";
  if (error instanceof FalhaDoEnsaio) return "firebase-auth";
  return "execution-error";
}
const stages = new Set([
  "pagina-login",
  "formulario-login",
  "identidade-login",
  "destino-login",
  "ordem-campo",
  "permissao-limpeza-storage",
  "metadata-storage",
  "identidade-campo",
  "upload-campo",
  "colisao-comprovante",
  "validar-comprovante",
  "documento-rota",
  "documento-redirecionado",
  "documento-leitura",
  "documento-nao-encontrado",
  "documento-renderizacao",
  "documento-item",
  "documento-preco",
  "documento-captura",
  "rh-abrir-ficha",
  "rh-aplicar-admissao",
  "rh-reler-admissao",
  "financeiro-abrir-fila",
  "financeiro-ler-competencia",
]);
async function atStage(stage, work) {
  assert.ok(stages.has(stage));
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && !stages.has(error.auditStage))
      error.auditStage = stage;
    throw error;
  }
}
function diagnostic(error) {
  const details = {};
  if (stages.has(error?.auditStage)) details.stage = error.auditStage;
  const names = [...suites, ...optionalSuites, "foto-de-campo", "reserva-carrinho", "reserva-retorno", "executar"];
  for (const frame of String(error?.stack ?? "")
    .split("\n")
    .slice(1)) {
    const match = frame.match(
      /[/\\]tools[/\\]auditoria-homolog[/\\]([a-z-]+)\.cjs:(\d{1,5}):\d+\)?$/,
    );
    if (match && names.includes(match[1])) {
      details.source = match[1] + ".cjs";
      details.line = Number(match[2]);
      break;
    }
  }
  return details;
}
function journal(runId, dir, announce = console.log) {
  const rows = [],
    out = { runId, revision: null, steps: rows };
  fs.mkdirSync(dir, { recursive: true });
  function write(name, value) {
    const file = path.join(dir, name);
    fs.writeFileSync(file + ".tmp", JSON.stringify(value, null, 2), {
      mode: 0o600,
    });
    fs.renameSync(file + ".tmp", file);
  }
  function record(scenario, step, role, status, code, details = {}) {
    assert.ok(slug(scenario) && slug(step));
    assert.ok(!role || Object.hasOwn(roles, loginKey(role)));
    rows.push({ scenario, step, role: role ?? null, status, code, ...details });
    write("resultado.json", out);
    announce("DUTE_AUDITORIA_ETAPA " + JSON.stringify(rows.at(-1)));
  }
  return {
    out,
    write,
    record,
    furniturePhoto({status, run_id, bucket, prefix, path: object, sha256}) {
      assert.equal(run_id, runId);
      assert.match(run_id, /^\d{1,20}-\d{1,5}$/);
      assert.equal(bucket, "dute-homolog.firebasestorage.app");
      const expected = "furniture/DEMO-AUD-OUTRO-" + runId + "/";
      assert.ok(typeof prefix === "string" && prefix.startsWith(expected));
      assert.match(prefix.slice(expected.length), /^s_[a-f0-9]{64}\/photos\/$/);
      assert.match(sha256, /^[a-f0-9]{64}$/);
      const stages = ["envio_iniciado", "recusado", "resposta_incerta", "caminho_recebido", "conteudo_verificado"];
      assert.ok(stages.includes(status));
      if (status === "caminho_recebido" || status === "conteudo_verificado") {
        assert.ok(typeof object === "string" && object.startsWith(prefix));
        assert.match(object.slice(prefix.length), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.png$/);
      } else assert.equal(object, null);
      const previous = out.foto_mobiliario;
      if (previous) {
        assert.equal(previous.prefix, prefix);
        assert.equal(previous.sha256, sha256);
        if (status === "conteudo_verificado") {
          assert.equal(previous.status, "caminho_recebido");
          assert.equal(previous.path, object);
        } else {
          assert.equal(previous.status, "envio_iniciado");
          assert.notEqual(status, "envio_iniciado");
        }
      } else assert.equal(status, "envio_iniciado");
      out.foto_mobiliario = {status, run_id, bucket, prefix, path: object, sha256};
      write("resultado.json", out);
      announce("DUTE_AUDITORIA_FOTO_MOBILIARIO " + JSON.stringify(out.foto_mobiliario));
    },
    async step(scenario, label, fn, role) {
      try {
        await fn();
      } catch (e) {
        record(scenario, label, role, "failed", codeFor(e), diagnostic(e));
        return false;
      }
      record(scenario, label, role, "passed", null);
      return true;
    },
  };
}

function resourceTracker(s, otherCustomerCode, users, db, rh) {
  const tracked = new Map(),
    queries = [],
    callbacks = [];
  const scoped = new Set([
    s.marker,
    s.customerCode,
    otherCustomerCode,
    s.boxCode,
    s.item.sku,
    s.institutionalItem.sku,
    ...Object.values(users).flatMap((u) => [u.uid, u.email]),
  ]);
  const selected = (value) => {
    if (!value || value === "(default)" || value === db) return db;
    if (value === "dute-rh" || value === rh) return rh;
    throw new Error("Banco não autorizado.");
  };
  const scopedValue = (value) =>
    typeof value === "string" &&
    (scoped.has(value) ||
      value.includes(s.marker) ||
      value.includes(s.customerCode) ||
      value.includes(otherCustomerCode) ||
      new RegExp("(^|[^0-9])" + s.runId + "([^0-9]|$)").test(value));
  const distinctiveId = (id) =>
    /^[a-z]{2,24}_[a-f0-9]{12,64}$/i.test(id) ||
    /^[a-zA-Z0-9]{20}$/.test(id) ||
    /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id);
  const mark = (snap) => {
    const row = snap.data();
    if (row?.audit_run && row.audit_run !== s.marker) return false;
    if (row?.demoSeed && row.demoSeed !== s.marker) return false;
    return (
      row?.audit_run === s.marker ||
      row?.demoSeed === s.marker ||
      row?.customer_code === s.customerCode ||
      row?.customer_code === otherCustomerCode
    );
  };
  const safeRef = (name, database) => {
    assert.ok(
      typeof name === "string" &&
        !name.includes("//") &&
        !name.startsWith("/") &&
        !name.endsWith("/"),
    );
    assert.ok(
      !/^(?:system_controls|system_settings|counters|counters_sku|sequences|sku_counters|zap_messages|zap_conversations)(?:\/|$)/.test(
        name,
      ),
    );
    return selected(database).doc(name);
  };
  function track(name, database, guard) {
    const ref = safeRef(name, database);
    if (guard) assert.ok(guard.field && scopedValue(guard.value));
    tracked.set((ref.firestore === rh ? "rh:" : "default:") + ref.path, {
      ref,
      guard,
    });
  }
  async function create(name, data, database) {
    const ref = safeRef(name, database);
    track(name, database, { field: "audit_run", value: s.marker });
    await ref.create({ ...data, audit_run: s.marker });
    if (distinctiveId(ref.id)) scoped.add(ref.id);
    return ref;
  }
  function trackQuery(name, field, value, database) {
    assert.ok(
      typeof name === "string" &&
        typeof field === "string" &&
        typeof value === "string" &&
        value.length,
    );
    const store = selected(database);
    safeRef(name + "/tmp", store);
    queries.push({ collection: store.collection(name), field, value });
  }
  async function remove(ref, guard, fromQuery = false) {
    await ref.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const owned = mark(snap);
      const fieldOwned =
        guard &&
        (scopedValue(guard.value) ||
          (fromQuery && guard.verifiedParent === true)) &&
        snap.get(guard.field) === guard.value;
      const actorOwned = [
        "uid",
        "actor_uid",
        "created_by",
        "actor.uid",
        "created_by.uid",
        "requested_by.uid",
        "subject_uid",
        "customer_id",
        "reference_id",
        "order_id",
        "request_id",
        "target_id",
        "contact_id",
        "customerCode",
        "user_id",
        "colaborador_id",
        "pessoa_id",
        "vinculo_id",
        "demanda_id",
        "nf_id",
      ].some((key) => scopedValue(snap.get(key)));
      const account = snap.get("customer_code");
      const foreign =
        (typeof account === "string" && account && !scopedValue(account)) ||
        (snap.get("audit_run") && snap.get("audit_run") !== s.marker) ||
        (snap.get("demoSeed") && snap.get("demoSeed") !== s.marker);
      if (
        foreign ||
        (guard ? !fieldOwned : !(owned || (!fromQuery && actorOwned)))
      )
        throw new Error("Vínculo com o ensaio não comprovado.");
      if (distinctiveId(ref.id)) scoped.add(ref.id);
      tx.delete(ref);
    });
  }
  async function clean() {
    let failures = 0;
    for (const fn of callbacks.reverse()) {
      try {
        await fn();
      } catch {
        failures++;
      }
    }
    // Demanda/OS usam números sequenciais da plataforma. Um número, sozinho,
    // não comprova escopo. Confere a relação pelo pai antes de qualquer exclusão.
    const parents = {
      demanda: "demands",
      demanda_id: "demands",
      colaborador_id: "collaborators",
      order_id: "orders",
      request_id: "customer_requests",
      nf_id: "faturas",
    };
    for (const q of queries) {
      if (scopedValue(q.value) || !parents[q.field]) continue;
      const witness = [...tracked.values()].find(
        (t) => t.ref.id === q.value && t.ref.parent?.id === parents[q.field],
      );
      if (witness) {
        try {
          const snap = await witness.ref.get();
          q.verifiedParent =
            snap.exists &&
            (mark(snap) ||
              scopedValue(snap.get("created_by.uid")) ||
              scopedValue(snap.get("created_by")));
        } catch {
          q.verifiedParent = false;
        }
      }
    }
    for (const q of queries) {
      try {
        if (!scopedValue(q.value) && !q.verifiedParent)
          throw new Error("Vínculo da consulta não identificado.");
        const rows = await q.collection.where(q.field, "==", q.value).get();
        for (const doc of rows.docs) await remove(doc.ref, q, true);
      } catch {
        failures++;
      }
    }
    for (const { ref, guard } of [...tracked.values()].reverse()) {
      try {
        await remove(ref, guard);
      } catch {
        failures++;
      }
    }
    if (failures) throw new Error("Limpeza incompleta.");
  }
  return {
    database: selected,
    create,
    track,
    trackQuery,
    cleanup: (fn) => {
      assert.equal(typeof fn, "function");
      callbacks.push(fn);
    },
    clean,
  };
}

function reportScreens(data, schema) {
  const { ROUTES, STATES, STATUSES, METRICS, ROLES, SUMMARY } = schema;
  const numbers = (values, keys) => {
    assert.ok(values && typeof values === "object" && !Array.isArray(values));
    assert.ok(Object.keys(values).every((key) => keys.includes(key)));
    const result = {};
    for (const key of keys) {
      assert.ok(
        Object.hasOwn(values, key) &&
          Number.isFinite(values[key]) &&
          values[key] >= 0,
      );
      result[key] = values[key];
    }
    return result;
  };
  assert.ok(Array.isArray(data.screens) && data.screens.length <= 600);
  return {
    screens: data.screens.map((row) => {
      assert.ok(
        ROLES.includes(row.role) &&
          routesIncludes(row.route, ROUTES) &&
          STATES.includes(row.state) &&
          STATUSES.includes(row.status),
      );
      assert.ok(
        Number.isInteger(row.width) &&
          row.width > 0 &&
          row.width < 5000 &&
          Number.isInteger(row.height) &&
          row.height > 0 &&
          row.height < 5000,
      );
      return {
        role: row.role,
        route: row.route,
        width: row.width,
        height: row.height,
        state: row.state,
        status: row.status,
        metrics: row.metrics === null ? null : numbers(row.metrics, METRICS),
      };
    }),
    summary: numbers(data.summary, SUMMARY),
  };
  function routesIncludes(route, routes) {
    return routes.includes(route) && /^\/[a-z0-9/-]*$/.test(route);
  }
}

function browserAccess(browser, accounts, s, otherCustomerCode, privateDir) {
  const sessions = new Map();
  async function login(role, origin) {
    const key = loginKey(role),
      account = accounts[key];
    assert.ok(account && browser);
    const context = await browser.newContext({
      locale: "pt-BR",
      viewport: { width: 1440, height: 950 },
      serviceWorkers: "block",
    });
    try {
      // A escolha é persistida por UID, como o seletor de cliente do próprio app.
      if (origin === baseURL)
        await context.addInitScript(
          ({ uid, customer, appOrigin }) => {
            if (location.origin === appOrigin)
              localStorage.setItem("dute.active-customer." + uid, customer);
          },
          {
            uid: account.uid,
            appOrigin: origin,
            customer: key === "other" ? otherCustomerCode : s.customerCode,
          },
        );
      const page = await context.newPage();
      page.setDefaultTimeout(18000);
      await atStage("pagina-login", async () => {
        await page.goto(origin + (origin === zapURL ? "/" : "/sign-in"), {
          waitUntil: "domcontentloaded",
        });
        assert.equal(new URL(page.url()).origin, origin);
      });
      const email = page.getByLabel("E-mail", { exact: true }),
        password = page.getByLabel("Senha", { exact: true });
      await atStage("formulario-login", async () => {
        if (origin === baseURL) {
          // A página oficial pode renderizar antes da hidratação. O alternador vazio
          // confirma que o formulário já responde sem depender de pausas fixas.
          const show = page.getByRole("button", {
            name: "Mostrar senha",
            exact: true,
          });
          const hide = page.getByRole("button", {
            name: "Ocultar senha",
            exact: true,
          });
          const deadline = Date.now() + 20000;
          while (!(await hide.isVisible()) && Date.now() < deadline) {
            await show.click();
            await hide
              .waitFor({ state: "visible", timeout: 1500 })
              .catch(() => {});
          }
          await hide.click();
          await page.locator('input#senha[type="password"]').waitFor();
        }
        await email.fill(account.email);
        await password.fill(account.password);
      });
      await atStage("identidade-login", async () => {
        await Promise.all([
          page
            .waitForResponse(
              (r) =>
                r.request().method() === "POST" &&
                r
                  .url()
                  .startsWith(
                    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?",
                  ),
            )
            .then(async (res) => {
              if (!res.ok()) {
                const reason = (await res.json().catch(() => null))?.error
                  ?.message;
                const limited =
                  res.status() === 429 ||
                  (typeof reason === "string" &&
                    reason.startsWith("TOO_MANY_ATTEMPTS_TRY_LATER"));
                throw Object.assign(new Error("Login recusado."), {
                  code: limited ? "resource-exhausted" : "unauthenticated",
                });
              }
              // Validar a resposta imediatamente: o site recarrega ao entrar.
              assert.equal((await res.json()).localId, account.uid);
            }),
          page.getByRole("button", { name: "Entrar", exact: true }).click(),
        ]);
      });
      await atStage("destino-login", async () => {
        if (origin === baseURL)
          await page.waitForURL(
            (u) => u.origin === baseURL && u.pathname !== "/sign-in",
          );
        else await email.waitFor({ state: "hidden" });
      });
      return page;
    } catch (error) {
      await context.close().catch(() => {});
      throw error;
    }
  }
  function page(role, url = baseURL) {
    const origin = new URL(url).origin;
    assert.ok(origin === baseURL || (role === "zap" && origin === zapURL));
    const key = loginKey(role) + "|" + origin;
    if (!sessions.has(key))
      sessions.set(
        key,
        login(role, origin).catch((error) => {
          sessions.delete(key);
          throw error;
        }),
      );
    return sessions.get(key);
  }
  async function capture(page, label, locator) {
    assert.ok(
      slug(label) &&
        [baseURL, zapURL].includes(new URL(page.url()).origin) &&
        locator &&
        locator.page() === page,
    );
    // Nenhuma captura, mesmo de um elemento mínimo, vai para o diretório de artefatos públicos.
    await locator.screenshot({
      path: path.join(privateDir, label + ".png"),
      animations: "disabled",
      timeout: 15000,
    });
  }
  return { page, capture };
}

async function seedProfiles(ctx, accounts, tracker) {
  const { clientProfileProjection } =
    await import("../../functions/wms/lib/domain/customer-profile.js");
  const contracted = ["wms", "operacao", "financeiro"];
  const primary = ctx.db.doc("customers/" + ctx.customerCode);
  const ref = ctx.db.doc("client_access/" + ctx.customerCode);
  await ctx.db.runTransaction(async (tx) => {
    const store = ref.collection("stocks").doc(ctx.storeId),
      institutional = ref.collection("stocks").doc(ctx.institutionalId);
    const profile = ctx.db.doc("client_profiles/" + ctx.customerCode);
    const snapshots = await tx.getAll(
      primary,
      ref,
      profile,
      store,
      institutional,
    );
    assert.ok(snapshots.every((d) => d.get("demoSeed") === ctx.marker));
    const customer = { ...snapshots[0].data(), modules: contracted };
    tx.update(primary, { modules: contracted });
    tx.set(
      profile,
      clientProfileProjection(ctx.customerCode, customer, snapshots[2].data()),
      { merge: true },
    );
    tx.update(ref, { modules: contracted });
    tx.update(store, { allowed_user_ids: [accounts.operator.uid] });
    tx.update(institutional, { allowed_user_ids: [accounts.viewer.uid] });
  });
  const other = ctx.otherCustomerCode;
  const otherData = {
    id: other,
    code: other,
    name: other,
    customer_code: other,
    status: "active",
    stage: "cliente",
    archived: false,
    portal_status: "active",
    modules: contracted,
    operation_template: ctx.furniture ? "mobiliario" : "uniformes",
    sku_prefix: "DQA",
  };
  await tracker.create("customers/" + other, otherData);
  await tracker.create(
    "client_profiles/" + other,
    clientProfileProjection(other, otherData, {}),
  );
  await tracker.create("client_access/" + other, {
    customer_code: other,
    customer_id: other,
    modules: contracted,
    portal_ativo: true,
  });
  await tracker.create("client_access/" + other + "/stocks/store", {
    customer_code: other,
    stock_id: "store",
    name: "STORE",
    status: "active",
    allowed_user_ids: [accounts.other.uid],
  });
  for (const [key, role] of Object.entries(roles)) {
    if (["staff", "operator", "viewer"].includes(key)) continue;
    const { uid, email } = accounts[key];
    await tracker.create("users/" + uid, {
      uid,
      email,
      nome: "DEMO " + key,
      role,
      access_disabled: false,
      ...(key === "other" ? { customer_code: other } : {}),
    });
  }
}

const externalCalls = new Set([
  "ingestZap",
  "runZapRetention",
  "sendInviteEmailVerification",
  "emitNfOmie",
  "actOnNfEmission",
  "runNotifications",
  "runOmieSync",
  "sendEventEdition",
  "sendInvite",
  "inviteUser",
  "acceptInvite",
  "startBlingStockConnection",
  "finishBlingStockConnection",
]);
function callableClient(accounts) {
  const issuedAt = Object.fromEntries(
    Object.keys(accounts).map((key) => [key, Date.now()]),
  );
  return async function call(role, name, data = {}) {
    const key = loginKey(role),
      user = accounts[key];
    assert.ok(
      user && /^[a-z][a-zA-Z0-9]+$/.test(name) && !externalCalls.has(name),
    );
    if (role === "zap") assert.equal(name, "registrarAcessoZap");
    if (Date.now() - issuedAt[key] > 50 * 60 * 1000) {
      // Reautenticar a própria conta de ensaio mantém a sessão em percursos demorados.
      const response = await fetch(
        "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=AIzaSyBPaH5X0wHbF_geH1zit0rwyJWmdb3Q7Ds",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email: user.email,
            password: user.password,
            returnSecureToken: true,
          }),
          signal: AbortSignal.timeout(20000),
        },
      );
      assert.ok(response.ok);
      const auth = await response.json();
      assert.ok(auth.localId === user.uid && auth.idToken);
      user.token = auth.idToken;
      issuedAt[key] = Date.now();
    }
    const response = await fetch(api + name, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + user.token,
      },
      body: JSON.stringify({ data }),
      signal: AbortSignal.timeout(85000),
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Resposta não JSON.");
    }
    if (!response.ok || payload.error) {
      const code = String(payload?.error?.status ?? "unknown")
        .toLowerCase()
        .replaceAll("_", "-");
      const err = new Error(safeCodes.has(code) ? code : "unknown");
      err.code = err.message;
      // Alguns contratos de negócio usam código estruturado para decidir o desvio do cenário. Esses dados nunca vão ao relatório.
      err.details = payload?.error?.details;
      err.remoteStatus = payload?.error?.status;
      throw err;
    }
    return payload.result ?? payload.data;
  };
}

async function main() {
  const runId = ambienteDoEnsaio();
  const selectedSuites = parseSuites(process.env.AUDITORIA_SUITES);
  const retainFurniturePhoto = retainFurniturePhotoFor(selectedSuites, process.env.AUDITORIA_RETER_FOTO_MOBILIARIO);
  if (retainFurniturePhoto) assert.equal(process.env.GITHUB_RUN_ATTEMPT, "1", "Uma foto retida requer um disparo novo e explícito.");
  const retainFieldEvidence = retainFieldEvidenceFor(
    selectedSuites,
    process.env.AUDITORIA_RETER_COMPROVANTE,
  );
  assert.ok(
    process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP),
  );
  const dir = path.join(process.env.RUNNER_TEMP, "auditoria-publica-" + runId);
  const privateDir = fs.mkdtempSync(
    path.join(process.env.RUNNER_TEMP, "auditoria-privada-"),
  );
  const log = journal(runId, dir);
  const app = initializeApp(
    { projectId: project, credential: applicationDefault() },
    "auditoria-" + runId,
  );
  const db = getFirestore(app),
    rh = getFirestore(app, "dute-rh");
  const s = fixtures.spec(runId),
    otherCustomerCode = "DEMO-AUD-OUTRO-" + runId;
  const keys = Object.keys(roles),
    emails = Object.fromEntries(
      keys.map((key) => [
        key,
        "demo-local-" + runId + "-" + key + "@example.invalid",
      ]),
    );
  const proofSpec = { ...s, customerCode: "DEMO-CAMPO-" + runId };
  const physicalProof = { status: "absent" };
  let accounts, users, browser, tracker, proofTracker;
  let started = false;
  try {
    const furniture = selectedSuites.includes("mobiliario");
    const revisionOk = await log.step("infra", "versao-publicada", async () => {
      const response = await fetch(baseURL + "/telas-no-aparelho.json", {
        cache: "no-store",
        signal: AbortSignal.timeout(25000),
      });
      assert.ok(response.ok);
      const revision = (await response.json()).versao;
      assert.ok(limit(revision, /^[0-9a-f]{7,40}$/));
      log.out.revision = revision;
      if (furniture) {
        const expected = process.env.AUDITORIA_REVISAO_ESPERADA || process.env.GITHUB_SHA;
        assert.ok(limit(expected, /^[0-9a-f]{40}$/) && expected === process.env.GITHUB_SHA && expected.startsWith(revision));
      }
    });
    if (furniture && !revisionOk) throw new Error("Revisão de homologação não confirmada.");
    await log.step("infra", "iniciar-chromium", async () => {
      const { chromium } = createRequire(
        path.join(process.env.PLAYWRIGHT_TOOL_DIR, "package.json"),
      )("playwright");
      browser = await chromium.launch();
    });
    const ready = await log.step("infra", "criar-logins", async () => {
      accounts = contasTemporarias({ runId, emails }, keys);
      users = await accounts.criar();
    });
    const base =
      ready &&
      (await log.step("infra", "preparar-clientes-e-estoques", async () => {
        started = true;
        await fixtures.prepare({
          runId,
          tokens: Object.fromEntries(
            ["staff", "operator", "viewer"].map((key) => [
              key,
              users[key].token,
            ]),
          ),
        });
        tracker = resourceTracker(s, otherCustomerCode, users, db, rh);
        if (retainFieldEvidence)
          proofTracker = resourceTracker(
            proofSpec,
            proofSpec.customerCode,
            users,
            db,
            rh,
          );
        await seedProfiles(
          { ...s, otherCustomerCode, storeId: s.stockId, db, furniture },
          users,
          tracker,
        );
      }));
    const call = ready ? callableClient(users) : null;
    const access = ready
      ? browserAccess(browser, users, s, otherCustomerCode, privateDir)
      : null;
    // O registro padrão de entrada no painel Zap é histórico de auditoria do sistema.
    for (const scenario of selectedSuites) {
      if (!base) {
        log.record(scenario, "iniciar", null, "blocked", "fixture");
        continue;
      }
      await log.step(scenario, "executar", async () => {
        const mod = require("./" + scenario + ".cjs");
        assert.equal(typeof mod.run, "function");
        const publicUsers = Object.fromEntries(
          [...keys, "store", "institucional", "operacao"].map((role) => {
            const { uid, email } = users[loginKey(role)];
            return [role, { uid, id: uid, email }];
          }),
        );
        const context = {
          ...s,
          fixture: s,
          storeId: s.stockId,
          otherCustomerCode,
          baseURL,
          zapURL,
          db,
          users: publicUsers,
          artifactsDir: privateDir,
          database: tracker.database,
          create: tracker.create,
          track: tracker.track,
          trackQuery: tracker.trackQuery,
          cleanup: tracker.cleanup,
          call,
          atStage,
          ...(scenario === "mobiliario" ? {
            ...(retainFurniturePhoto ? {
              recordFurniturePhoto: log.furniturePhoto,
            } : {}),
            furnitureBucket: fromWms("firebase-admin/storage").getStorage(app).bucket("dute-homolog.firebasestorage.app"),
          } : {}),
          ...(scenario === "armazenagem" ? {
            uploadProductPhoto: require("./foto-de-produto.cjs").createProductPhotoProbe({
              s, db, app, account: users.wms, cleanup: tracker.cleanup, fromWms, call,
            }),
          } : {}),
          ...(scenario === "campo"
            ? {
                retainFieldEvidence,
                ...(retainFieldEvidence
                  ? {
                      fieldEvidence: {
                        customerCode: proofSpec.customerCode,
                        create: proofTracker.create,
                        track: proofTracker.track,
                        trackQuery: proofTracker.trackQuery,
                        cleanup: proofTracker.cleanup,
                      },
                    }
                  : {}),
                uploadFieldPhoto:
                  require("./foto-de-campo.cjs").fieldPhotoClient({
                    s: retainFieldEvidence ? proofSpec : s,
                    db,
                    app,
                    account: users.campo,
                    cleanup: tracker.cleanup,
                    atStage,
                    fromWms,
                    physicalProof: retainFieldEvidence ? physicalProof : null,
                  }),
              }
            : {}),
          ...access,
          step: (label, fn, role) => log.step(scenario, label, fn, role),
          skip: (label, reason, role) => {
            assert.ok(slug(reason));
            log.record(scenario, label, role, "skipped", reason);
          },
          writeReport: (name, data) => {
            assert.ok(scenario === "telas" && name === "telas.json");
            const report = reportScreens(data, mod);
            log.write(name, report);
            console.log(
              "DUTE_AUDITORIA_TELAS_RESUMO " + JSON.stringify(report.summary),
            );
            for (const row of report.screens)
              console.log("DUTE_AUDITORIA_TELA " + JSON.stringify(row));
          },
        };
        await mod.run(context);
        if (
          log.out.steps.some(
            (row) => row.scenario === scenario && row.status === "failed",
          )
        ) {
          throw new Error("Etapa não concluída.");
        }
      });
    }
  } finally {
    if (browser)
      await log.step("infra", "fechar-navegador", () => browser.close());
    if (proofTracker) {
      if (physicalProof.status === "verified")
        log.record(
          "infra",
          "comprovante-sintetico-preservado",
          "operacao",
          "passed",
          null,
        );
      else if (physicalProof.status === "absent")
        await log.step("infra", "remover-os-sintetica-sem-comprovante", () =>
          proofTracker.clean(),
        );
      else
        log.record(
          "infra",
          "conferir-os-com-envio-incerto",
          "operacao",
          "failed",
          "object-unconfirmed",
        );
    }
    if (tracker)
      await log.step("infra", "remover-documentos", () => tracker.clean());
    if (started)
      await log.step("infra", "remover-fixture", () =>
        fixtures.cleanup({ runId }),
      );
    if (accounts)
      await log.step("infra", "remover-logins", () => accounts.remover());
    await log.step("infra", "remover-capturas", async () => {
      fs.rmSync(privateDir, { recursive: true, force: true });
    });
    await log.step("infra", "encerrar-sdk", () => deleteApp(app));
    console.log(
      "DUTE_AUDITORIA_EXECUCAO " +
        JSON.stringify({
          runId,
          revision: log.out.revision,
          steps: log.out.steps.length,
        }),
    );
  }
  if (
    log.out.steps.some(
      (row) => row.status === "failed" || row.status === "blocked",
    )
  )
    process.exitCode = 1;
}
module.exports = {
  resourceTracker,
  reportScreens,
  codeFor,
  journal,
  parseSuites,
  retainFieldEvidenceFor,
  retainFurniturePhotoFor,
  diagnostic,
};
if (require.main === module)
  main().catch(() => {
    console.error("A auditoria de homologação não foi concluída.");
    process.exitCode = 1;
  });
