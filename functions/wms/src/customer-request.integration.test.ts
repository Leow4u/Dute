import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, beforeEach, describe, it } from "node:test";

import { getFirestore, type Firestore } from "firebase-admin/firestore";

/**
 * O pedido do portal pela callable de verdade (`createCustomerRequest`, pelo
 * `.run` do `onCall`), no emulador: o limite de itens e de anexos responde com
 * a mensagem que o cliente lê, e não com a "Falha interna" de um erro de
 * validação solto. O pedido de um evento só nasce pelo envio da edição
 * (eventos, parte 6): o id da edição e a chave `evento:<id>` vindos do
 * navegador recusam logo depois do perfil, antes do schema e da reserva. Ali
 * o estoque está semeado: sem a recusa, o pedido nasceria.
 */

const PROJECT_ID = "demo-dute-operations";

type Wms = typeof import("./index.js");
type Callable = { run: (request: never) => unknown };

let wms: Wms;
let db: Firestore;

before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  wms = await import("./index.js");
  db = getFirestore();
});

beforeEach(async () => {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("users").doc("cli").set({ role: "cliente", customer_code: "ITAU", nome: "Renata" });
});

async function pedir(data: Record<string, unknown>): Promise<unknown> {
  const callable = wms.createCustomerRequest as unknown as Callable;
  return await callable.run({ auth: { uid: "cli", token: { email: "cli@itau.com.br" } }, data, rawRequest: {} } as never);
}

const item = (indice: number) => ({ sku_code: `ITAU-${String(indice).padStart(6, "0")}`, product_name: `Item ${indice}`, quantity: 1 });

describe("limites do pedido do portal", () => {
  it("acima de 100 itens, recusa com a mensagem do limite", async () => {
    await assert.rejects(
      pedir({ type: "retirada", idempotency_key: "grande", destination: "Agência Faria Lima", items: Array.from({ length: 101 }, (_, indice) => item(indice + 1)) }),
      (error: unknown) => {
        const erro = error as { code?: string; message?: string };
        assert.equal(erro.code, "invalid-argument");
        assert.equal(erro.message, "Um pedido leva até 100 itens de separação. Divida em mais de um pedido.");
        return true;
      },
    );
    assert.equal((await db.collection("customer_requests").get()).size, 0);
  });

  it("só registra o aviso com quantidade inteira no limite e chegada válida", async () => {
    const aviso = (quantidade: number, chegada: string) => pedir({
      type: "recebimento", idempotency_key: "limite-do-aviso", due_at: chegada,
      items: [{ ...item(1), quantity: quantidade }],
    });
    for (const quantidade of [-5, 0, 1.5, 1_000_001]) {
      await assert.rejects(aviso(quantidade, "2099-01-12"), { code: "invalid-argument" });
    }
    for (const data of ["2000-01-12", "2099-02-31"]) {
      await assert.rejects(aviso(12, data), { code: "invalid-argument" });
    }
    assert.equal((await db.collection("client_request_status").get()).size, 0);
    const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
    const resposta = await aviso(1_000_000, hoje);
    assert.deepEqual(await aviso(1_000_000, hoje), resposta);
    assert.equal((await db.collection("client_request_status").get()).size, 1);
  });

  it("repete recibo de pedido anterior aos campos de frete usando a mesma chave e hash", async () => {
    const hash = (text: string) => createHash("sha256").update(text).digest("hex");
    const key = "recibo-legado";
    const id = hash(JSON.stringify({ customer: "ITAU", nonce: key })).slice(0, 32);
    // Payload canônico gravado pelo contrato anterior à finalidade, UF e CEP de destino.
    const old = {
      attachments: [],
      customer_code: "ITAU",
      idempotency_key: key,
      items: [],
      priority: "normal",
      type: "solicitacao",
    };
    const result = { id: "creq_" + id, request_number: "SOL-100", status: "open" };
    await db
      .doc("operational_operations/op_request_" + id)
      .set({ input_hash: hash(JSON.stringify(old)), result });
    assert.deepEqual(await pedir({ type: "solicitacao", idempotency_key: key, items: [] }), result);
    assert.equal((await db.collection("customer_requests").count().get()).data().count, 0);
  });

  it("rejeita finalidade, UF ou CEP inválidos e dados de frete em um aviso de chegada", async () => {
    const base = { type: "retirada", idempotency_key: "destino-invalido", items: [item(1)] };
    for (const changes of [
      { order_purpose: "reposição" },
      { destination_state: "XX" },
      { destination_state: 27 },
      { destination_postal_code: 12345678 },
      { destination_postal_code: "00000A00" },
      { destination_postal_code: "123-45678" },
      { type: "recebimento", order_purpose: "online_sale" },
      { type: "solicitacao", destination_state: "AM" },
    ])
      await assert.rejects(pedir({ ...base, ...changes }), { code: "invalid-argument" });
    assert.equal((await db.collection("customer_requests").count().get()).data().count, 0);
  });

  it("acima de 8 anexos, recusa com a mensagem do limite", async () => {
    const anexo = (indice: number) => ({
      file_name: `nota-${indice}.pdf`,
      file_url: `https://example.com/nota-${indice}.pdf`,
      storage_path: `client-requests/ITAU/nota-${indice}.pdf`,
      content_type: "application/pdf",
      size_bytes: 1000,
    });
    await assert.rejects(
      pedir({ type: "recebimento", idempotency_key: "anexos", items: [item(1)], attachments: Array.from({ length: 9 }, (_, indice) => anexo(indice)) }),
      (error: unknown) => {
        const erro = error as { code?: string; message?: string };
        assert.equal(erro.code, "invalid-argument");
        assert.equal(erro.message, "Um pedido leva até 8 anexos.");
        return true;
      },
    );
  });
});

describe("o pedido de um evento só nasce pelo envio da edição", () => {
  const PEDIDO_DE_EVENTO = "O pedido de um evento nasce pelo envio da edição.";

  // O estoque do ITAU-000001, no molde de envio.integration.test.ts: o saldo
  // na prateleira, o SKU e o produto. Sem a guarda, o pedido nasceria, e o
  // "nada nasce" prova a recusa, e não a falta de saldo.
  beforeEach(async () => {
    await Promise.all([
      db.doc("stock_balances/bal-itau").set({
        id: "bal-itau",
        customer_code: "ITAU",
        sku_code: "ITAU-000001",
        client_item_code: "ITEM-1",
        product_name: "Item 1",
        location_id: "A-01",
        qty_on_hand: 10,
        qty_reserved: 0,
        qty_available: 10,
      }),
      db.doc("skus/ITAU-000001").set({
        id: "ITAU-000001",
        customer_code: "ITAU",
        cod_btg: "ITAU-000001",
        sku_code: "ITAU-000001",
        sku_code_key: "ITAU-000001",
        cod_cliente: "ITEM-1",
        cod_cliente_key: "ITEM-1",
        estoque_atual: 10,
        estoque_reservado: 0,
        estoque_disponivel: 10,
      }),
      db.doc("products/ITEM-1").set({ id: "ITEM-1", customer_code: "ITAU", cod_cliente: "ITEM-1", cod_cliente_key: "ITEM-1", estoque_btg: 10 }),
    ]);
  });

  it("o cartão do agente conserva a finalidade escolhida e o destino explicitado no endereço", async () => {
    const id = "msg-entrega";
    await db
      .doc("agent_messages/" + id)
      .set({ user_id: "cli", customer_code: "ITAU", role: "assistant", draft: { tipo: "pedido" } });
    const criado = (await pedir({
      type: "retirada",
      agent_message_id: id,
      idempotency_key: "clique-cartao",
      order_purpose: "other_delivery",
      destination: "Rua São Paulo, 12 · Manaus/AM · CEP 00321-456",
      items: [item(1)],
    })) as { id: string };
    const { decideCustomerRequestTransaction } = await import("./domain/operations.js");
    const aprovado: Record<string, unknown> = await decideCustomerRequestTransaction(
      db,
      { request_id: criado.id, action: "approve", expected_status: "open", idempotency_key: "aprova-cartao" },
      { uid: "ops", role: "wms" },
    );
    for (const path of [
      "customer_requests/" + criado.id,
      "client_request_status/" + criado.id,
      "orders/" + aprovado.order_id,
    ]) {
      const doc = await db.doc(path).get();
      assert.deepEqual(
        [doc.get("order_purpose"), doc.get("destination_state"), doc.get("destination_postal_code")],
        ["other_delivery", "AM", "00321456"],
      );
    }
    assert.equal((await db.doc("agent_messages/" + id).get()).get("draft_sent.request_id"), criado.id);
  });

  /**
   * Pede e confere, nesta ordem, que nenhuma solicitação nasceu e que a
   * recusa é a do evento. A contagem vem antes da frase: sem a guarda, o
   * pedido nasce, e é ela que reprova.
   */
  async function recusaComoEvento(data: Record<string, unknown>) {
    const erro = await pedir(data).then(
      () => undefined,
      (error: unknown) => error as { code?: string; message?: string },
    );
    assert.equal((await db.collection("customer_requests").get()).size, 0);
    assert.deepEqual([erro?.code, erro?.message], ["invalid-argument", PEDIDO_DE_EVENTO]);
  }

  it("o id da edição do evento não entra pelo navegador: recusa com a frase e nada nasce", async () => {
    await recusaComoEvento({ type: "retirada", idempotency_key: "evento-pelo-navegador", destination: "Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [item(1)] });
    // O campo é lido cru, antes do schema: o null, o texto vazio e o longo também dizem a frase.
    for (const valor of [null, "", "x".repeat(121)]) {
      await recusaComoEvento({ type: "retirada", idempotency_key: "evento-pelo-navegador", destination: "Hotel Unique", event_edition_id: valor, items: [item(1)] });
    }
  });

  it("a chave evento:<id> da solicitação da edição também recusa, sem o id: o pedido comum não toma o id dela", async () => {
    await recusaComoEvento({ type: "retirada", idempotency_key: "evento:ced_0123456789abcdef", destination: "Hotel Unique", items: [item(1)] });
    // O schema apara a chave antes do digest do id: com espaço na frente, é a mesma chave.
    await recusaComoEvento({ type: "retirada", idempotency_key: "  evento:ced_0123456789abcdef", destination: "Hotel Unique", items: [item(1)] });
    // A chave que só começa por "evento", sem os dois pontos, segue o caminho de sempre: com o saldo, a solicitação comum nasce, sem o id.
    const comum = (await pedir({ type: "retirada", idempotency_key: "evento-comum", destination: "Hotel Unique", items: [item(1)] })) as { id?: string };
    const nascidas = await db.collection("customer_requests").get();
    assert.deepEqual(nascidas.docs.map((documento) => [documento.id, documento.get("status")]), [[comum.id, "open"]]);
    for (const key of ["event_edition_id", "order_purpose", "destination_state", "destination_postal_code"])
      assert.equal(key in (nascidas.docs[0]?.data() ?? {}), false);
  });
});

describe("estoque de origem do pedido", () => {
  it("reserva, aprova e separa apenas itens do estoque liberado, inclusive na repetição", async () => {
    const cliente = "ITAU";
    const stock = db.doc("client_access/ITAU/stocks/institucional");
    const balances = db.collection("stock_balances");
    const base = { customer_code: cliente, client_item_code: "CADERNO", location_id: "A-01", qty_on_hand: 10, qty_reserved: 0 };
    await Promise.all([
      db.doc("client_access/ITAU").set({ modules: ["wms"] }),
      db.doc("client_access/ITAU/stocks/store").set({ name: "STORE", allowed_user_ids: [] }),
      stock.set({ name: "INSTITUCIONAL", allowed_user_ids: ["cli"] }),
      balances.doc("legado").set({ ...base, sku_code: "ITAU-1" }),
      balances.doc("novo").set({ ...base, sku_code: "ITAU-2", stock_id: "institucional" }),
    ]);
    const pedido = {
      customer_code: cliente, type: "retirada", stock_id: "institucional",
      order_purpose: "online_sale", destination_state: " am ", destination_postal_code: "00123-456",
      idempotency_key: "so-institucional", items: [{ sku_code: "ITAU-2", quantity: 3 }],
    };
    for (const stock_id of ["store", "outro"]) {
      await assert.rejects(pedir({ ...pedido, stock_id }), { code: "permission-denied" });
    }
    await assert.rejects(pedir({ ...pedido, items: [...pedido.items, { sku_code: "ITAU-1", quantity: 1 }] }), { code: "failed-precondition" });
    await assert.rejects(pedir({ ...pedido, items: [{ ...pedido.items[0], stock_id: "store" }] }), { code: "invalid-argument" });
    await assert.rejects(pedir({ ...pedido, items: [{ ...pedido.items[0], client_item_code: "ETIQUETA-ALHEIA" }] }), { code: "failed-precondition" });
    const criado = await pedir(pedido) as { id: string };
    assert.deepEqual(await pedir({ ...pedido, destination_state: "AM", destination_postal_code: "00123456" }), criado);
    await assert.rejects(pedir({ ...pedido, order_purpose: "other_delivery" }), { code: "already-exists" });
    const { advanceWarehouseTaskTransaction, decideCustomerRequestTransaction } = await import("./domain/operations.js");
    const aprovado: Record<string, unknown> = await decideCustomerRequestTransaction(db, { request_id: criado.id, action: "approve", expected_status: "open", idempotency_key: "aprovar" }, { uid: "ops", role: "wms" });
    for (const path of [
      'customer_requests/' + criado.id, 'client_request_status/' + criado.id,
      'orders/' + aprovado.order_id, 'client_order_tracking/' + aprovado.order_id, 'pick_tasks/' + aprovado.pick_task_id,
      'client_inventory/cinv_ITAU__ITAU-2',
    ]) {
      assert.equal((await db.doc(path).get()).get("stock_id"), "institucional", path);
    }
    for (const path of ["customer_requests/" + criado.id, "client_request_status/" + criado.id, "orders/" + aprovado.order_id]) {
      const doc = await db.doc(path).get();
      assert.deepEqual([doc.get("order_purpose"), doc.get("destination_state"), doc.get("destination_postal_code")],
        ["online_sale", "AM", "00123456"], path);
    }
    assert.equal((await balances.doc("legado").get()).get("qty_reserved"), 0);
    assert.equal((await balances.doc("novo").get()).get("qty_reserved"), 3);
    const advance = (task: string, status: string, operation?: Parameters<typeof advanceWarehouseTaskTransaction>[1]["operation"]) =>
      advanceWarehouseTaskTransaction(db, { task_uid: task, expected_status: status, operation }, { uid: "ops", role: "wms" });
    const pick = "picking:" + aprovado.pick_task_id;
    const [line] = (await db.collection("pick_lines").where("pick_task_id", "==", aprovado.pick_task_id).get()).docs;
    const [orderItem] = (await db.collection("order_items").where("order_id", "==", aprovado.order_id).get()).docs;
    await advance(pick, "planned");
    const picked: Record<string, unknown> = await advance(pick, "in_progress", { picking_lines: [{ pick_line_id: line.id, qty_picked: 3 }] });
    const pack = "packing:" + picked.pack_task_id;
    await advance(pack, "ready");
    const packed: Record<string, unknown> = await advance(pack, "in_progress", { seal_code: "L1", packing_lines: [{ order_item_id: orderItem.id, qty_packed: 3 }] });
    const shipment = "shipping:" + packed.shipment_id;
    await advance(shipment, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Operador", vehicle_plate: "TESTE01" });
    await advance(shipment, "dispatched", { proof_reference: "Comprovante", delivery_notes: "Entregue" });
    assert.equal((await balances.doc("legado").get()).get("qty_on_hand"), 10);
    assert.equal((await balances.doc("novo").get()).get("qty_on_hand"), 7);
    assert.equal((await balances.doc("novo").get()).get("qty_reserved"), 0);
    const segundo = await pedir({ ...pedido, idempotency_key: "cancelar" }) as { id: string };
    const cancel = () => (wms.cancelCustomerOrder as unknown as Callable).run({
      auth: { uid: "cli", token: {} }, data: { request_id: segundo.id }, rawRequest: {},
    } as never);
    await cancel();
    assert.equal((await balances.doc("novo").get()).get("qty_reserved"), 0);
    assert.equal((await balances.doc("legado").get()).get("qty_on_hand"), 10);
    await stock.update({ allowed_user_ids: [] });
    await assert.rejects(pedir(pedido), { code: "permission-denied" });
    await assert.rejects(async () => cancel(), { code: "permission-denied" });
  });
});
