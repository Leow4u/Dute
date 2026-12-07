"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createRequire } = require("node:module");
const { randomInt } = require("node:crypto");
const path = require("node:path");
const { spec } = require("../homolog-estoque-local/fixture.cjs");
const { resourceTracker } = require("./executar.cjs");
const { testarAdocaoEMudancaDeEndereco } = require("./reservas-eventos.cjs");

test("o ensaio de adoção, movimento e picking usa a mesma unidade e limpa seus registros", {
  skip: !process.env.FIRESTORE_EMULATOR_HOST && "requer o emulador Firestore",
}, async () => {
  assert.match(process.env.FIRESTORE_EMULATOR_HOST, /^(127\.0\.0\.1|localhost):\d+$/);
  const projectId = "demo-dute-homolog";
  process.env.GCLOUD_PROJECT = projectId;
  const fromWms = createRequire(path.resolve(__dirname, "../../functions/wms/package.json"));
  const { initializeApp, deleteApp } = fromWms("firebase-admin/app");
  const { getFirestore } = fromWms("firebase-admin/firestore");
  const { adoptOrderIntoEditionTransaction } = await import("../../functions/wms/lib/domain/eventos/adocao.js");
  const { entradaDoMover, moveWarehouseBoxTransaction } = await import("../../functions/wms/lib/domain/box-move.js");
  const { advanceWarehouseTaskTransaction } = await import("../../functions/wms/lib/domain/operations.js");
  const { listScheduledStockEventsFor } = await import("../../functions/wms/lib/domain/eventos/agendamentos-do-estoque.js");
  const runId = Date.now() + "-" + randomInt(10000);
  const fixture = spec(runId);
  const app = initializeApp({ projectId }, "auditoria-reservas-" + runId);
  const db = getFirestore(app, "ensaio-reservas-" + runId);
  const users = { staff: { uid: fixture.marker + "-staff", role: "interno" }, wms: { uid: fixture.marker + "-wms", role: "wms" } };
  const tracker = resourceTracker(fixture, fixture.customerCode + "-outro", users, db, null);
  const transacoes = {
    adoptOrderIntoEdition: adoptOrderIntoEditionTransaction,
    moveWarehouseBox: (database, args, ator) => moveWarehouseBoxTransaction(database, entradaDoMover(args), ator),
    advanceWarehouseTask: advanceWarehouseTaskTransaction,
    listScheduledStockEvents: (database, args, ator) => listScheduledStockEventsFor(database, args.customer_code, ator),
  };
  const origem = db.doc("warehouse_positions/" + fixture.position);
  try {
    await origem.create({ customer_code: fixture.customerCode, demoSeed: fixture.marker, code: fixture.position, status: "active" });
    for (const colecao of ["client_event_editions", "event_reservations", "event_calendars", "customer_requests",
      "client_request_status", "orders", "order_items", "pick_tasks", "pick_lines", "stock_reservations", "client_order_tracking",
      "events", "ai_agent_inbox", "movements", "operational_operations"]) {
      tracker.trackQuery(colecao, "customer_code", fixture.customerCode);
    }
    const etapas = [];
    await testarAdocaoEMudancaDeEndereco({ ...fixture, ...tracker, db, users, storeId: fixture.stockId,
      call: (perfil, nome, args) => transacoes[nome](db, args, users[perfil]),
      step: async (nome, executar) => { await executar(); etapas.push(nome); return true; },
    }, "2032-01-27", "2032-01-30");
    assert.equal(etapas.length, 4);
    await tracker.clean();
    // Só a posição de origem fornecida pela fixture externa deve sobreviver ao rastreador da auditoria.
    const colecoes = await db.listCollections();
    for (const colecao of colecoes) {
      const registros = await colecao.get();
      assert.deepEqual(registros.docs.map((doc) => doc.ref.path), colecao.id === "warehouse_positions" ? [origem.path] : [], colecao.id);
    }
  } finally {
    await origem.delete();
    await deleteApp(app);
  }
});
