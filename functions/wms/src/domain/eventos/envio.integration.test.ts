import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { createCustomerRequestTransaction, decideCustomerRequestTransaction } from "../operations.js";
import type { CreateOperationalRequestInput } from "../operations.js";
import { entradaDoSalvar } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { criarSolicitacaoDaEdicao } from "./envio.js";

/**
 * O envio da edição do evento com o pedido (eventos, parte 6): a solicitação,
 * o pedido e as projeções do portal levam o id da edição; o pedido comum
 * continua sem o campo, nem null. O envio com itens cria a solicitação na
 * mesma transação, com a reserva, e a edição guarda o número dela.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const EDICAO = "ced_0123456789abcdef";
let db: Firestore;
let app: ReturnType<typeof initializeApp>;

const cristiane = { uid: "cli-1", role: "cliente", customer_code: BTG, name: "Cristiane" };
const manoel = { uid: "manoel", role: "interno", name: "Manoel", customer_code: BTG };

type Ator = typeof cristiane | typeof manoel;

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

async function criar(raw: Record<string, unknown>, ator: Ator = cristiane) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar(raw), customer_code: ator.customer_code }, ator);
}

async function gravada(id: string) {
  return (await db.collection(EDICOES_COLLECTION).doc(id).get()).data() ?? {};
}

async function eventsFor(id: string) {
  const snapshot = await db.collection("events").where("entity_id", "==", id).get();
  return snapshot.docs.map((document) => document.data());
}

async function recusa(promessa: Promise<unknown>, codigo: string, mensagem: string) {
  await assert.rejects(promessa, (erro: unknown) => {
    assert.equal((erro as { code?: string }).code, codigo);
    assert.equal((erro as Error).message, mensagem);
    return true;
  });
}

async function quantos(colecao: string) {
  return (await db.collection(colecao).get()).size;
}

const momento = (tipo: string, data: string, hora: string, extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

const ONDE = { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700" };

/** A Necton de 28/01/2027 com a Polo do estoque: a entrega, o evento e o retorno. */
async function necton(chave: string, quantidade: number) {
  return criar({
    idempotency_key: chave,
    name: "B2B Conference Necton",
    patch: {
      onde: ONDE,
      cronograma: [
        momento("entrega_no_local", "2027-01-28", "08:30"),
        momento("evento", "2027-01-28", "09:00", { ate: "18:00" }),
        momento("retorno_ao_estoque", "2027-01-30", "10:00"),
      ],
      itens: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: quantidade }],
    },
  });
}

/** O envio do rascunho recém-criado como a callable o faz: a solicitação pela transação do envio. */
async function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cristiane, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cristiane),
  });
}

/** O id da solicitação da edição: creq_ e o digest do cliente e da chave evento:<id>, como operations.ts. */
function idDaSolicitacao(editionId: string) {
  return `creq_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: `evento:${editionId}` })).digest("hex").slice(0, 32)}`;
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

  it("3. enviar com itens cria a solicitação na mesma transação, e a edição guarda request_id e request_number", async () => {
    const r = await necton("necton-envio-0003", 1200);
    const enviado = await enviar(r.id, "enviar-envio-0003");
    assert.equal(enviado.status, "enviado");
    const requestId = String(enviado.request_id);
    assert.equal(requestId, idDaSolicitacao(r.id));

    const solicitacao = await dados(`customer_requests/${requestId}`);
    assert.equal(solicitacao.type, "retirada");
    assert.equal(solicitacao.title, "Evento · B2B Conference Necton · 2027");
    assert.equal(solicitacao.description, "Evento B2B Conference Necton, edição 2027: entrega em Hotel Unique");
    assert.equal(solicitacao.destination, "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700");
    assert.equal(solicitacao.due_at, "2027-01-28T11:30:00.000Z");
    assert.equal(solicitacao.request_number, "PED-0001");
    assert.equal(solicitacao.status, "open");
    assert.equal(solicitacao.event_edition_id, r.id);
    assert.equal((await dados(`client_request_status/${requestId}`)).event_edition_id, r.id);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.pedido.request_id, requestId);
    assert.equal(edicao.pedido.request_number, "PED-0001");
    assert.equal(enviado.edition.pedido?.request_number, "PED-0001");
    const enviada = (await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada");
    assert.equal(enviada.length, 1);
    assert.equal(enviada[0].payload.request_id, requestId);
  });

  it("4. clique duplo: a mesma chave devolve a mesma solicitação sem segunda reserva; outra chave recusa 'A edição já foi enviada.'", async () => {
    const r = await necton("necton-envio-0004", 1200);
    const primeiro = await enviar(r.id, "enviar-envio-0004");
    const segundo = await enviar(r.id, "enviar-envio-0004");
    assert.equal(segundo.request_id, primeiro.request_id);
    assert.equal(segundo.edition.pedido?.request_id, primeiro.request_id);
    assert.equal(await quantos("customer_requests"), 1);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);

    await recusa(enviar(r.id, "enviar-envio-0004b"), "failed-precondition", "A edição já foi enviada.");
    assert.equal(await quantos("customer_requests"), 1);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
  });

  it("5. saldo insuficiente: recusa com a frase de sempre e nada grava", async () => {
    const r = await necton("necton-envio-0005", 2500);
    await recusa(enviar(r.id, "enviar-envio-0005"), "failed-precondition", "Saldo insuficiente para o SKU BTG-000001. Disponível: 2000; solicitado: 2500.");

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "rascunho");
    assert.equal(edicao.edicao, 1);
    assert.equal(edicao.pedido, null);
    assert.equal(await quantos("customer_requests"), 0);
    assert.equal(await quantos("client_request_status"), 0);
    assert.equal(await quantos("request_counters"), 0);
    assert.equal(await quantos(OPERATIONS_COLLECTION), 0);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
    assert.equal((await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada").length, 0);
  });

  it("6. a edição só com coleta envia sem solicitação", async () => {
    const r = await criar({
      idempotency_key: "necton-envio-0006",
      name: "B2B Conference Necton",
      patch: {
        onde: ONDE,
        coleta: { quantidade: 300 },
        cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
      },
    });
    const enviado = await enviar(r.id, "enviar-envio-0006");
    assert.equal(enviado.status, "enviado");
    assert.equal(enviado.request_id, null);

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.pedido, null);
    assert.deepEqual(edicao.itens, []);
    assert.equal(await quantos("customer_requests"), 0);
    const enviada = (await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada");
    assert.equal(enviada.length, 1);
    assert.equal(enviada[0].payload.request_id, null);
  });
});
