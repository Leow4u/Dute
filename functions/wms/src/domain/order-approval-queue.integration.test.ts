import assert from "node:assert/strict";
import { after, before, beforeEach, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import { readOrderApprovalQueue } from "./order-approval-queue.js";

const project = "demo-dute-approval-queue";
const app = initializeApp({ projectId: project }, project);
const db = getFirestore(app);
const requests = db.collection("customer_requests");
const balances = db.collection("stock_balances");
const foraDaFila = "CONTEUDO_FORA_DA_FILA";

before(() => assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Inicie o emulador Firestore para este teste."));
beforeEach(async () => {
  const url = `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${project}/databases/(default)/documents`;
  assert.ok((await fetch(url, { method: "DELETE" })).ok);
});
after(() => deleteApp(app));

it("preserva as últimas 200 solicitações e projeta os itens sem anexos, fotos ou dados financeiros", async () => {
  const batch = db.batch();
  const ids = Array.from({ length: 218 }, (_, i) => "req-" + String(i).padStart(3, "0"));
  for (const [i, id] of ids.entries()) {
    batch.set(requests.doc(id), {
      created_at: new Date(Date.UTC(2026, 10, 1, 0, i)), title: "Pedido " + i,
      type: "retirada", status: "approved", request_number: "PED-" + i,
      created_entities: { order_id: "ord-" + i },
      items: [{ sku_code: "SKU-A", product_name: "Polo", quantity: 10, photo_url: foraDaFila }],
      attachments: [{ file_url: foraDaFila }], actual_cost_cents: foraDaFila, internal_notes: foraDaFila,
    });
  }
  await batch.commit();
  const queue = await readOrderApprovalQueue(db);
  assert.deepEqual(queue.items.map(row => row.id), ids.slice(-200).reverse());
  const first = queue.items[0];
  assert.equal(first.request_number, "PED-217");
  assert.equal(first.title, "Pedido 217");
  assert.deepEqual(first.created_entities, { order_id: "ord-217" });
  assert.deepEqual(first.items, [{ sku_code: "SKU-A", product_name: "Polo", quantity: 10 }]);
  assert.ok(!JSON.stringify(queue).includes(foraDaFila));
  assert.deepEqual(queue.approval_balances, []);
  await Promise.all([
    requests.doc("req-217").update({ archived: true }),
    requests.doc("req-215").update({ created_at: new Date(Date.UTC(2026, 10, 1, 0, 216)) }),
  ]);
  const depois = await readOrderApprovalQueue(db);
  assert.deepEqual(depois.items.map(row => row.id), ids.slice(18, 217).reverse());
});

it("busca todas as posições uma vez por documento e preserva aliases, cliente e estoque", async () => {
  const batch = db.batch();
  const request = (name: string, campos: Record<string, unknown>) => batch.set(requests.doc(name), {
    created_at: new Date(), status: "open", type: "retirada", ...campos,
  });
  const balance = (name: string, campos: Record<string, unknown>) => batch.set(balances.doc(name), {
    location_id: name, qty_available: 4, ...campos,
  });
  request("legado", { items: [{ cod_sku: "12", cod_cliente: "0007", qtd: 5 }] });
  request("institucional", { customer_code: LEGACY_CUSTOMER_CODE, stock_id: "institucional", sku_code: "OUTRO", quantity: 3 });
  request("ja-reservado", { sku_code: "RESERVADO", quantity: 2, stock_reservation_status: "reserved" });
  request("aprovado", { sku_code: "APROVADO", quantity: 2, status: "approved" });
  request("recebimento", { sku_code: "ENTRADA", quantity: 2, type: "recebimento" });
  request("varios-itens", { items: Array.from({ length: 31 }, (_, i) => ({ sku_code: "LOTE-" + i, quantity: 1 })) });
  balance("prateleira-a", { cod_sku: 12, cod_cliente: "0007", unit_cost: foraDaFila });
  balance("prateleira-b", { customer_code: LEGACY_CUSTOMER_CODE, stock_id: "store", client_item_code: "0007" });
  balance("prateleira-c", { customer_code: LEGACY_CUSTOMER_CODE, stock_id: "institucional", sku_code: "OUTRO" });
  balance("estoque-errado", { stock_id: "institucional", sku_code: "12" });
  balance("cliente-errado", { customer_code: "Outro", sku_code: "12" });
  balance("codigo-diferente", { client_item_code: 7 });
  balance("arquivado", { sku_code: "12", archived: true });
  balance("status-arquivado", { sku_code: "12", status: "archived" });
  balance("prateleira-d", { sku_code: "LOTE-0", cod_sku: "LOTE-30" });
  for (const code of ["RESERVADO", "APROVADO", "ENTRADA"]) balance(code, { sku_code: code });
  await batch.commit();
  const { approval_balances: rows } = await readOrderApprovalQueue(db);
  assert.deepEqual(rows.map(row => row.location_id).sort(), ["prateleira-a", "prateleira-b", "prateleira-c", "prateleira-d"]);
  assert.ok(rows.every(row => row.qty_available === 4));
  assert.ok(!JSON.stringify(rows).includes(foraDaFila));
});

it("propaga a falha ao ler os saldos em vez de confirmar uma disponibilidade vazia", async (t) => {
  await requests.doc("pendente").set({
    created_at: new Date(), type: "retirada", status: "open", sku_code: "A", quantity: 2,
  });
  const collection = db.collection.bind(db);
  t.mock.method(db, "collection", (name: string) => {
    if (name === "stock_balances") throw Error("Saldo indisponível");
    return collection(name);
  });
  await assert.rejects(readOrderApprovalQueue(db), /Saldo indisponível/);
});
