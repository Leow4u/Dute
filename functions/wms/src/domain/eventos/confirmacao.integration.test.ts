import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { createCustomerRequestTransaction, decideCustomerRequestTransaction, type DecideCustomerRequestOptions } from "../operations.js";
import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } from "./confirmacao.js";
import { entradaDe, entradaDoSalvar } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { criarSolicitacaoDaEdicao } from "./envio.js";

/**
 * A confirmação da edição do evento (eventos, parte 7), no emulador: a
 * enviada com pedido se confirma na aprovação da solicitação, numa transação
 * só, com o "separar até" (o dado, ou a véspera da entrega no local); a
 * aprovação feita em Pedidos também confirma, com o padrão. A edição só com
 * coleta se confirma na transação própria, com o recibo op_evento_confirm_.
 * A repetição com a mesma chave devolve o mesmo, sem segundo pedido; a versão
 * velha, o status fora de enviado e a solicitação já decidida recusam sem
 * gravar nada. O pedido comum aprova como sempre.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const POLO = "BTG-POLO-G";
const BONE = "BTG-BONE";

const coordenacao = { uid: "coord-1", email: "coord@dutelog.com.br", name: "Mariana Lopes", role: "interno", customer_code: "Dutelog" };
const guilherme = { uid: "wms-1", email: "guilherme@dutelog.com.br", name: "Guilherme Dantas", role: "wms", customer_code: "Dutelog" };
const cliente = { uid: "client-1", email: "compras@btg.com.br", name: "Compras BTG", role: "cliente", customer_code: BTG };
const coordenacaoNaBtg = { ...coordenacao, customer_code: BTG };

type Ator = typeof cliente | typeof coordenacaoNaBtg;

let db: Firestore;
let app: ReturnType<typeof initializeApp>;

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-confirmacao-test");
  db = getFirestore(app);
});

after(async () => {
  await deleteApp(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  const position = (code: string, shelf: number) =>
    db.collection("warehouse_positions").doc(code).set({ code, aisle: "A", shelf, sequence: shelf, length_m: 1.8, depth_m: 0.75, height_m: 0.5, customer_code: BTG, status: "active" });
  const balance = (id: string, skuCode: string, productName: string, locationId: string, quantity: number) =>
    db.collection("stock_balances").doc(id).set({
      id,
      customer_code: BTG,
      sku_code: skuCode,
      client_item_code: skuCode,
      product_name: productName,
      category: "UNIFORMES",
      location_id: locationId,
      qty_on_hand: quantity,
      qty_reserved: 0,
      qty_available: quantity,
      unit_cost: 40,
    });
  // O saldo cabe em mais de um envio por caso: o envio reserva, e a solicitação gravada recusada direto não solta a reserva.
  await Promise.all([
    db.collection("customers").doc("BTG_Pactual").set({ code: BTG, customer_code: BTG, name: BTG, sku_prefix: "BTG", status: "active" }),
    position("A-01", 1),
    position("A-02", 2),
    balance("bal-polo", POLO, "Camiseta polo G", "A-01", 20),
    balance("bal-bone", BONE, "Boné", "A-02", 12),
  ]);
});

async function dados(caminho: string) {
  return (await db.doc(caminho).get()).data() ?? {};
}

async function gravada(id: string) {
  return (await db.collection(EDICOES_COLLECTION).doc(id).get()).data() ?? {};
}

async function eventosDoTipo(entityId: string, tipo: string) {
  const snapshot = await db.collection("events").where("entity_id", "==", entityId).get();
  return snapshot.docs.map((documento) => documento.data()).filter((evento) => evento.type === tipo);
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

/** A criação como a callable a faz: a entrada validada, com o cliente da edição. */
async function criar(raw: Record<string, unknown>, ator: Ator = cliente) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar(raw), customer_code: BTG }, ator);
}

/** A Necton de 28/01/2027 com a polo G e o boné do estoque: a entrega, o evento e o retorno. */
async function necton(chave: string) {
  return criar({
    idempotency_key: chave,
    name: "B2B Conference Necton",
    patch: {
      onde: { local: "Hotel Unique" },
      cronograma: [
        momento("entrega_no_local", "2027-01-28", "08:00"),
        momento("evento", "2027-01-28", "10:00", { ate: "18:00" }),
        momento("retorno_ao_estoque", "2027-01-30", "09:00"),
      ],
      itens: [
        { sku_code: POLO, client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantity: 5 },
        { sku_code: BONE, client_item_code: BONE, product_name: "Boné", quantity: 4 },
      ],
    },
  });
}

/** O envio do rascunho recém-criado como a callable o faz: a solicitação pela transação do envio. */
async function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cliente, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente),
  });
}

/** A Necton enviada: a solicitação aberta, com a reserva, e a edição na versão 2. */
async function enviadaComPedido(sufixo: string) {
  const criada = await necton(`necton-confirma-${sufixo}`);
  const enviada = await enviar(criada.id, `enviar-confirma-${sufixo}`);
  return { id: criada.id, requestId: String(enviada.request_id) };
}

/** A confirmação como a callable a faz: a entrada validada, com o rótulo do separar até, pela coordenação. */
async function confirmar(raw: Record<string, unknown>) {
  return confirmEventEditionTransaction(db, entradaDe(ConfirmarEdicaoSchema, raw, ROTULOS_DA_CONFIRMACAO), coordenacao);
}

/** A aprovação como Pedidos › Para aprovar a faz (sem opção) ou como a confirmação a costura (com ela). */
async function aprovar(requestId: string, chave: string, opcoes?: DecideCustomerRequestOptions) {
  return (await decideCustomerRequestTransaction(
    db,
    { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: chave },
    coordenacao,
    opcoes,
  )) as Record<string, unknown>;
}

/** O recibo da confirmação sem pedido: op_evento_confirm_ e o digest do cliente e da chave, como confirmacao.ts. */
function reciboDaConfirmacao(chave: string) {
  return `op_evento_confirm_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: chave })).digest("hex").slice(0, 32)}`;
}

async function recibosDaConfirmacao() {
  return (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith("op_evento_confirm_")).length;
}

describe("a confirmação da edição do evento", () => {
  it("1. confirmar a enviada com pedido: confirmado, order_id, order_number e o separar até dado; a solicitação aprovada; o pedido com event_edition_id; um evento evento.edicao_confirmada", async () => {
    const { id, requestId } = await enviadaComPedido("0001");
    const orderId = `ord_${requestId}`;

    const confirmada = await confirmar({ id, expected_edicao: 2, separar_ate: "2027-01-26", idempotency_key: "confirmar-0001" });
    assert.equal(confirmada.id, id);
    assert.equal(confirmada.status, "confirmado");
    assert.equal(confirmada.separar_ate, "2027-01-26");
    assert.equal(confirmada.order_id, orderId);
    assert.equal(confirmada.order_number, "PED-0001");
    assert.equal(confirmada.edition.status, "confirmado");
    assert.equal(confirmada.edition.edicao, 3);
    assert.equal(confirmada.edition.separar_ate, "2027-01-26");
    assert.equal(confirmada.edition.pedido?.order_id, orderId);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.separar_ate, "2027-01-26");
    assert.equal(edicao.pedido.request_id, requestId);
    assert.equal(edicao.pedido.request_number, "PED-0001");
    assert.equal(edicao.pedido.order_id, orderId);
    assert.equal(edicao.pedido.order_number, "PED-0001");
    assert.equal(typeof edicao.confirmada_em?.toDate, "function");
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.equal(edicao.updated_by.uid, coordenacao.uid);

    const solicitacao = await dados(`customer_requests/${requestId}`);
    assert.equal(solicitacao.status, "approved");
    assert.equal(solicitacao.created_entities.order_id, orderId);
    // A edição confirmada vai ao resultado da decisão, nunca ao que ela grava na solicitação.
    assert.equal("event_edition" in solicitacao.created_entities, false);
    assert.equal((await dados(`client_request_status/${requestId}`)).status, "approved");
    assert.equal((await dados(`orders/${orderId}`)).event_edition_id, id);
    assert.equal((await dados(`client_order_tracking/${orderId}`)).event_edition_id, id);

    const confirmacoes = await eventosDoTipo(id, "evento.edicao_confirmada");
    assert.equal(confirmacoes.length, 1);
    assert.deepEqual(confirmacoes[0].payload, { edition_id: id, order_id: orderId, separar_ate: "2027-01-26" });
    assert.equal(confirmacoes[0].actor.uid, coordenacao.uid);
    assert.equal((await eventosDoTipo(requestId, "customer_request.approved")).length, 1);
    // Com pedido, o recibo é o da decisão da solicitação, nunca um op_evento_confirm_.
    assert.equal(await recibosDaConfirmacao(), 0);
    const recibos = await db.collection(OPERATIONS_COLLECTION).where("target_id", "==", requestId).get();
    const daDecisao = recibos.docs.map((documento) => documento.data()).find((recibo) => recibo.kind === "customer_request.approve");
    assert.deepEqual(daDecisao?.result.event_edition, { id, status: "confirmado", separar_ate: "2027-01-26" });
  });

  it("2. sem separar_ate, a véspera da entrega no local: entrega 2027-01-28 → 2027-01-27", async () => {
    const semCampo = await enviadaComPedido("0002");
    const comNulo = await enviadaComPedido("0002b");

    assert.equal((await confirmar({ id: semCampo.id, expected_edicao: 2, idempotency_key: "confirmar-0002" })).separar_ate, "2027-01-27");
    // O null da tela (o campo de data vazio) é o mesmo padrão.
    assert.equal((await confirmar({ id: comNulo.id, expected_edicao: 2, separar_ate: null, idempotency_key: "confirmar-0002b" })).separar_ate, "2027-01-27");
    for (const { id } of [semCampo, comNulo]) {
      assert.equal((await gravada(id)).separar_ate, "2027-01-27");
      const confirmacoes = await eventosDoTipo(id, "evento.edicao_confirmada");
      assert.equal(confirmacoes.length, 1);
      assert.equal(confirmacoes[0].payload.separar_ate, "2027-01-27");
    }
  });

  it("3. a mesma chave devolve o mesmo resultado sem segundo pedido; expected_edicao velho recusa 'A edição mudou em outra aba' e a solicitação continua open", async () => {
    const { id, requestId } = await enviadaComPedido("0003");

    // A outra aba ainda com a versão do rascunho: recusa, e nada se grava.
    await recusa(confirmar({ id, expected_edicao: 1, idempotency_key: "confirmar-0003a" }), "failed-precondition", "A edição mudou em outra aba");
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "open");
    assert.equal((await db.doc(`orders/ord_${requestId}`).get()).exists, false);
    const intacta = await gravada(id);
    assert.equal(intacta.status, "enviado");
    assert.equal(intacta.edicao, 2);
    assert.equal(intacta.separar_ate, null);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 0);

    const entrada = { id, expected_edicao: 2, separar_ate: "2027-01-26", idempotency_key: "confirmar-0003" };
    const primeira = await confirmar(entrada);
    // A resposta perdida: a repetição com a mesma chave devolve o mesmo, sem segundo pedido nem segundo evento.
    assert.deepEqual(await confirmar(entrada), primeira);
    assert.equal(await quantos("orders"), 1);
    assert.equal(await quantos("pick_tasks"), 1);
    assert.equal((await gravada(id)).edicao, 3);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);
    assert.equal((await eventosDoTipo(requestId, "customer_request.approved")).length, 1);

    // A mesma chave com outro separar até é outra operação.
    await recusa(
      confirmar({ ...entrada, separar_ate: "2027-01-25" }),
      "already-exists",
      "A chave de idempotência já foi usada com outro conteúdo.",
    );
    assert.equal((await gravada(id)).separar_ate, "2027-01-26");
  });

  it("4. fora de enviado recusa 'A edição não está enviada.'; a solicitação de outra edição recusa 'O pedido não é desta edição.'", async () => {
    // O rascunho com itens, ainda sem envio: a rota própria.
    const rascunho = await necton("necton-confirma-0004r");
    await recusa(confirmar({ id: rascunho.id, expected_edicao: 1, idempotency_key: "confirmar-0004r" }), "failed-precondition", "A edição não está enviada.");
    assert.equal((await gravada(rascunho.id)).status, "rascunho");

    // A edição já confirmada, com outra chave: a rota do pedido.
    const { id, requestId } = await enviadaComPedido("0004");
    await confirmar({ id, expected_edicao: 2, idempotency_key: "confirmar-0004" });
    await recusa(confirmar({ id, expected_edicao: 3, idempotency_key: "confirmar-0004b" }), "failed-precondition", "A edição não está enviada.");
    assert.equal((await gravada(id)).edicao, 3);
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "approved");
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);

    // A confirmação de uma edição não aprova a solicitação de outra.
    const outra = await enviadaComPedido("0004o");
    await recusa(aprovar(outra.requestId, "aprova-0004o", { eventEdition: { edition_id: id } }), "failed-precondition", "O pedido não é desta edição.");
    assert.equal((await dados(`customer_requests/${outra.requestId}`)).status, "open");
    assert.equal((await db.doc(`orders/ord_${outra.requestId}`).get()).exists, false);
    assert.equal((await gravada(outra.id)).status, "enviado");

    // O id sem edição, e o que nem é id de documento.
    for (const naoEdicao of ["ced_0000000000000000", "ced/0000000000000000"]) {
      await recusa(confirmar({ id: naoEdicao, expected_edicao: 1, idempotency_key: "confirmar-0004n" }), "not-found", "Edição não encontrada.");
    }
  });

  it("4b. a edição com itens enviada antes da parte 6, sem pedido, recusa 'Esta edição foi enviada antes do pedido: cancele e envie de novo.'", async () => {
    const criada = await necton("necton-confirma-0004b");
    // Como a callable antes da parte 6: o envio sem a solicitação.
    await sendEventEditionTransaction(db, { id: criada.id, expected_edicao: 1, idempotency_key: "enviar-confirma-0004b", customer_code: BTG }, cliente);

    await recusa(
      confirmar({ id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-0004b" }),
      "failed-precondition",
      "Esta edição foi enviada antes do pedido: cancele e envie de novo.",
    );
    const edicao = await gravada(criada.id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.edicao, 2);
    assert.equal(edicao.pedido, null);
    assert.equal(await recibosDaConfirmacao(), 0);
    assert.equal((await eventosDoTipo(criada.id, "evento.edicao_confirmada")).length, 0);
    assert.equal(await quantos("customer_requests"), 0);
  });

  it("4c. a solicitação recusada ou cancelada antes do gancho: a confirmação diz o estado e o caminho", async () => {
    const casos = [
      ["0004c", "rejected", "O pedido desta edição foi recusado: cancele a edição."],
      ["0004c2", "cancelled", "O pedido desta edição foi cancelado pelo cliente: cancele a edição."],
    ] as const;
    for (const [sufixo, status, frase] of casos) {
      const { id, requestId } = await enviadaComPedido(sufixo);
      // O estado de antes dos ganchos: a solicitação decidida, e a edição ainda enviada.
      await db.doc(`customer_requests/${requestId}`).update({ status });

      await recusa(confirmar({ id, expected_edicao: 2, idempotency_key: `confirmar-${sufixo}` }), "failed-precondition", frase);
      // Pedidos também diz o estado, e não o "Status divergente" da decisão.
      await recusa(aprovar(requestId, `aprova-${sufixo}`), "failed-precondition", frase);

      const edicao = await gravada(id);
      assert.equal(edicao.status, "enviado");
      assert.equal(edicao.edicao, 2);
      assert.equal((await db.doc(`orders/ord_${requestId}`).get()).exists, false);
      assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 0);
    }
  });

  it("4d. o separar até fora de AAAA-MM-DD recusa 'O separar até inválido'", () => {
    const entrada = { id: "ced_0123456789abcdef", expected_edicao: 1, separar_ate: "28/01/2027", idempotency_key: "confirmar-0001" };
    const recusaDaEntrada = (raw: Record<string, unknown>, mensagem: string) =>
      assert.throws(
        () => entradaDe(ConfirmarEdicaoSchema, raw, ROTULOS_DA_CONFIRMACAO),
        (erro: unknown) => {
          assert.equal((erro as { code?: string }).code, "invalid-argument");
          assert.equal((erro as Error).message, mensagem);
          return true;
        },
      );
    recusaDaEntrada(entrada, "O separar até inválido");
    // O preço é da parte 10: a entrada estrita não aceita o campo.
    recusaDaEntrada({ ...entrada, separar_ate: "2027-01-27", fechado_cents: 150000 }, "Campo não aceito: fechado_cents");
    assert.deepEqual(entradaDe(ConfirmarEdicaoSchema, { ...entrada, separar_ate: "2027-01-27" }, ROTULOS_DA_CONFIRMACAO), { ...entrada, separar_ate: "2027-01-27" });
  });

  it("5. sem itens do estoque (só coleta): confirmada na transação própria, com o recibo op_evento_confirm_ e o separar_ate da véspera do evento", async () => {
    const criada = await criar({
      idempotency_key: "necton-confirma-0005",
      name: "B2B Conference Necton",
      patch: {
        onde: { local: "Hotel Unique" },
        coleta: { quantidade: 300 },
        cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
      },
    });
    assert.equal((await enviar(criada.id, "enviar-confirma-0005")).request_id, null);

    const entrada = { id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-0005" };
    const confirmada = await confirmar(entrada);
    assert.equal(confirmada.id, criada.id);
    assert.equal(confirmada.status, "confirmado");
    assert.equal(confirmada.separar_ate, "2027-01-27");
    assert.equal(confirmada.order_id, null);
    assert.equal(confirmada.order_number, null);
    assert.equal(confirmada.edition.status, "confirmado");

    const edicao = await gravada(criada.id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.separar_ate, "2027-01-27");
    assert.equal(edicao.pedido, null);
    assert.equal(typeof edicao.confirmada_em?.toDate, "function");
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.equal(edicao.updated_by.uid, coordenacao.uid);

    // O recibo guarda só ids, o status e o separar até: a repetição relê a edição, que tem o contato no local.
    const recibo = await dados(`${OPERATIONS_COLLECTION}/${reciboDaConfirmacao("confirmar-0005")}`);
    assert.equal(recibo.kind, "evento.confirm");
    assert.equal(recibo.target_id, criada.id);
    assert.equal(recibo.customer_code, BTG);
    assert.deepEqual(recibo.result, { id: criada.id, status: "confirmado", separar_ate: "2027-01-27", order_id: null, order_number: null });

    const confirmacoes = await eventosDoTipo(criada.id, "evento.edicao_confirmada");
    assert.equal(confirmacoes.length, 1);
    assert.deepEqual(confirmacoes[0].payload, { edition_id: criada.id, order_id: null, separar_ate: "2027-01-27" });
    assert.equal(await quantos("customer_requests"), 0);

    // A repetição devolve o mesmo sem gravar de novo; outro separar até com a mesma chave recusa.
    assert.deepEqual(await confirmar(entrada), confirmada);
    assert.equal((await gravada(criada.id)).edicao, 3);
    assert.equal((await eventosDoTipo(criada.id, "evento.edicao_confirmada")).length, 1);
    await recusa(confirmar({ ...entrada, separar_ate: "2027-01-20" }), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
  });

  it("6. a aprovação feita em Pedidos (decideCustomerRequestTransaction sem opção) confirma a edição com o separar até padrão; repetida, não grava de novo", async () => {
    const { id, requestId } = await enviadaComPedido("0006");
    const orderId = `ord_${requestId}`;

    const aprovada = await aprovar(requestId, "aprova-pedidos-0006");
    assert.equal(aprovada.status, "approved");
    assert.equal(aprovada.order_id, orderId);
    assert.deepEqual(aprovada.event_edition, { id, status: "confirmado", separar_ate: "2027-01-27" });
    assert.ok((aprovada.events as Array<{ type: string }>).some((evento) => evento.type === "evento.edicao_confirmada"));

    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.separar_ate, "2027-01-27");
    assert.equal(edicao.pedido.order_id, orderId);
    assert.equal(edicao.pedido.order_number, "PED-0001");
    assert.equal((await dados(`orders/${orderId}`)).event_edition_id, id);
    // A edição confirmada fica fora do que a decisão grava na solicitação e no evento dela.
    assert.equal("event_edition" in (await dados(`customer_requests/${requestId}`)).created_entities, false);
    const aprovacoes = await eventosDoTipo(requestId, "customer_request.approved");
    assert.equal(aprovacoes.length, 1);
    assert.equal("event_edition" in aprovacoes[0].payload, false);

    // A repetição devolve o recibo da decisão: nada se grava de novo.
    assert.deepEqual(await aprovar(requestId, "aprova-pedidos-0006"), aprovada);
    assert.equal((await gravada(id)).edicao, 3);
    assert.equal(await quantos("orders"), 1);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);
    assert.equal((await eventosDoTipo(requestId, "customer_request.approved")).length, 1);
  });

  it("7. a solicitação sem event_edition_id aprova como sempre: sem edição, sem evento evento.*", async () => {
    const criada = await createCustomerRequestTransaction(
      db,
      {
        type: "retirada",
        priority: "normal",
        title: "Uniformes do evento",
        customer_code: BTG,
        idempotency_key: "pedido-comum-0007",
        items: [
          { sku_code: POLO, product_name: "Camiseta polo G", quantity: 5 },
          { sku_code: BONE, product_name: "Boné", quantity: 4 },
        ],
      },
      cliente,
    );
    const requestId = String(criada.id);

    // A opção de uma edição no pedido comum recusa: ele não é de edição nenhuma.
    await recusa(aprovar(requestId, "aprova-comum-0007b", { eventEdition: { edition_id: "ced_0123456789abcdef" } }), "failed-precondition", "O pedido não é desta edição.");
    const aprovada = await aprovar(requestId, "aprova-comum-0007");
    assert.equal(aprovada.status, "approved");
    assert.equal("event_edition" in aprovada, false);
    const pedido = await dados(`orders/ord_${requestId}`);
    assert.equal(pedido.status, "PENDENTE");
    assert.equal("event_edition_id" in pedido, false);
    assert.equal(await quantos(EDICOES_COLLECTION), 0);
    const eventos = (await db.collection("events").get()).docs.map((documento) => String(documento.get("type")));
    assert.equal(eventos.filter((tipo) => tipo.startsWith("evento.")).length, 0);
    assert.ok(eventos.includes("customer_request.approved"));
  });
});
