import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { createCustomerRequestTransaction, decideCustomerRequestTransaction } from "../operations.js";
import type { CreateOperationalRequestInput } from "../operations.js";

/**
 * O envio da edição do evento com o pedido (eventos, parte 6): a solicitação,
 * o pedido e as projeções do portal levam o id da edição; o pedido comum
 * continua sem o campo, nem null.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const EDICAO = "ced_0123456789abcdef";
let db: Firestore;
let app: ReturnType<typeof initializeApp>;

const cristiane = { uid: "cli-1", role: "cliente", customer_code: BTG, name: "Cristiane" };
const manoel = { uid: "manoel", role: "interno", name: "Manoel", customer_code: BTG };

const retirada = (chave: string, quantidade: number): CreateOperationalRequestInput => ({
  type: "retirada",
  priority: "normal",
  title: "Kit boas-vindas",
  destination: "BTG Faria Lima",
  customer_code: "BTG Pactual",
  idempotency_key: chave,
  items: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: quantidade }],
});

async function dados(caminho: string) {
  return (await db.doc(caminho).get()).data() ?? {};
}

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-envio-test");
  db = getFirestore(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  // O saldo da Polo para a reserva: a reserva acha o saldo pelo cliente e pelo SKU.
  await Promise.all([
    db.doc("stock_balances/bal-evento").set({
      id: "bal-evento",
      customer_code: BTG,
      sku_code: "BTG-000001",
      client_item_code: "POLO-P",
      product_name: "Polo Masculino Piquet Preto",
      location_id: "A-01",
      qty_on_hand: 2000,
      qty_reserved: 0,
      qty_available: 2000,
    }),
    db.doc("skus/BTG-000001").set({
      id: "BTG-000001",
      cod_btg: "BTG-000001",
      sku_code: "BTG-000001",
      sku_code_key: "BTG-000001",
      cod_cliente: "POLO-P",
      cod_cliente_key: "POLO-P",
      estoque_atual: 2000,
      estoque_reservado: 0,
      estoque_disponivel: 2000,
    }),
    db.doc("products/POLO-P").set({ id: "POLO-P", cod_cliente: "POLO-P", cod_cliente_key: "POLO-P", estoque_btg: 2000 }),
  ]);
});

after(async () => {
  await deleteApp(app);
});

describe("o envio da edição do evento e o pedido", () => {
  it("1. a solicitação com event_edition_id leva o id à solicitação e ao portal; a comum não ganha o campo", async () => {
    const criada = await createCustomerRequestTransaction(db, { ...retirada("evento-1", 5), event_edition_id: EDICAO }, cristiane);
    assert.equal((await db.doc(`customer_requests/${criada.id}`).get()).get("event_edition_id"), EDICAO);
    assert.equal((await db.doc(`client_request_status/${criada.id}`).get()).get("event_edition_id"), EDICAO);

    const comum = await createCustomerRequestTransaction(db, retirada("comum-1", 1), cristiane);
    assert.equal((await dados(`customer_requests/${comum.id}`)).status, "open");
    assert.equal((await dados(`client_request_status/${comum.id}`)).status, "open");
    assert.equal("event_edition_id" in ((await db.doc(`customer_requests/${comum.id}`).get()).data() ?? {}), false);
    assert.equal("event_edition_id" in ((await db.doc(`client_request_status/${comum.id}`).get()).data() ?? {}), false);
  });

  it("2. a aprovação copia o id ao pedido e ao acompanhamento; o pedido comum fica sem o campo", async () => {
    const doEvento = await createCustomerRequestTransaction(db, { ...retirada("evento-2", 5), event_edition_id: EDICAO }, cristiane);
    const comum = await createCustomerRequestTransaction(db, retirada("comum-2", 1), cristiane);

    const aprovadoDoEvento = (await decideCustomerRequestTransaction(
      db,
      { request_id: String(doEvento.id), action: "approve", expected_status: "open", idempotency_key: "aprova-evento-2" },
      manoel,
    )) as Record<string, unknown>;
    const aprovadoComum = (await decideCustomerRequestTransaction(
      db,
      { request_id: String(comum.id), action: "approve", expected_status: "open", idempotency_key: "aprova-comum-2" },
      manoel,
    )) as Record<string, unknown>;

    const pedidoDoEvento = String(aprovadoDoEvento.order_id);
    assert.equal((await dados(`orders/${pedidoDoEvento}`)).event_edition_id, EDICAO);
    assert.equal((await dados(`client_order_tracking/${pedidoDoEvento}`)).event_edition_id, EDICAO);

    const pedidoComum = String(aprovadoComum.order_id);
    assert.equal((await dados(`orders/${pedidoComum}`)).customer_request_id, String(comum.id));
    assert.equal((await dados(`client_order_tracking/${pedidoComum}`)).customer_request_id, String(comum.id));
    assert.equal("event_edition_id" in (await dados(`orders/${pedidoComum}`)), false);
    assert.equal("event_edition_id" in (await dados(`client_order_tracking/${pedidoComum}`)), false);
  });
});
