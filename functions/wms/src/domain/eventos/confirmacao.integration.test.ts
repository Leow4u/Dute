import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore, type Timestamp } from "firebase-admin/firestore";

import {
  advanceWarehouseTaskTransaction,
  cancelWarehouseOrderTransaction,
  createCustomerRequestTransaction,
  decideCustomerRequestTransaction,
  type DecideCustomerRequestOptions,
} from "../operations.js";
import { closeOrderVolume, completeOrderSeparation, setPickLineSeparated } from "../pick-progress.js";
import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } from "./confirmacao.js";
import { CancelarEdicaoSchema, entradaDe, entradaDoSalvar } from "./edicao.js";
import {
  EDICOES_COLLECTION,
  OPERATIONS_COLLECTION,
  cancelEventEditionTransaction,
  saveEventEditionTransaction,
  sendEventEditionTransaction,
} from "./edicao-gravacao.js";
import { cancelarEdicaoComSolicitacao, criarSolicitacaoDaEdicao } from "./envio.js";

/**
 * A confirmação da edição do evento (eventos, parte 7), no emulador: a
 * enviada com pedido se confirma na aprovação da solicitação, numa transação
 * só, com o "separar até" (o dado, ou a véspera da entrega no local); a
 * aprovação feita em Pedidos também confirma, com o padrão. A edição só com
 * coleta se confirma na transação própria, com o recibo op_evento_confirm_.
 * A repetição com a mesma chave devolve o mesmo, sem segundo pedido; a versão
 * velha, o status fora de enviado e a solicitação já decidida recusam sem
 * gravar nada. O pedido comum aprova como sempre.
 *
 * Depois, a edição anda com o pedido, sem ninguém digitar: o packing
 * concluído (pela bancada ou pelo avanço genérico) a deixa separada, com os
 * volumes e o que foi de cada item; a entrega a leva ao evento, com o feito
 * da entrega no local quando ele ainda não existe; a recusa da solicitação e
 * o cancelamento do pedido a cancelam, com o motivo, na mesma transação. A
 * coordenação cancela a confirmada e a separada pela porta do cancelamento
 * (com pedido, é o cancelamento do pedido), e a cliente não.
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

/** A DEMO-Banco Cerrado de 28/01/2027 com a polo G e o boné do estoque: a entrega, o evento e o retorno. */
async function demoCerrado(chave: string) {
  return criar({
    idempotency_key: chave,
    name: "B2B Conference DEMO-Banco Cerrado",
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

/** A DEMO-Banco Cerrado enviada: a solicitação aberta, com a reserva, e a edição na versão 2. */
async function enviadaComPedido(sufixo: string) {
  const criada = await demoCerrado(`demo-cerrado-confirma-${sufixo}`);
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

/** A solicitação comum da BTG, como Portal › Pedidos a cria: a polo e o boné, com a reserva, sem event_edition_id. */
async function solicitacaoComum(sufixo: string) {
  const criada = await createCustomerRequestTransaction(
    db,
    {
      type: "retirada",
      priority: "normal",
      title: "Uniformes do evento",
      customer_code: BTG,
      idempotency_key: `pedido-comum-${sufixo}`,
      items: [
        { sku_code: POLO, product_name: "Camiseta polo G", quantity: 5 },
        { sku_code: BONE, product_name: "Boné", quantity: 4 },
      ],
    },
    cliente,
  );
  return String(criada.id);
}

/** O recibo da confirmação sem pedido: op_evento_confirm_ e o digest do cliente e da chave, como confirmacao.ts. */
function reciboDaConfirmacao(chave: string) {
  return `op_evento_confirm_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: chave })).digest("hex").slice(0, 32)}`;
}

async function recibosDaConfirmacao() {
  return (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith("op_evento_confirm_")).length;
}

/** O recibo do cancelamento sem pedido: op_evento_cancel_ e o digest do cliente e da chave, como edicao-gravacao.ts. */
function reciboDoCancelamento(chave: string) {
  return `op_evento_cancel_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: chave })).digest("hex").slice(0, 32)}`;
}

async function recibosDoCancelamento() {
  return (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith("op_evento_cancel_")).length;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** O autor gravado na edição (actorRef de edicao-gravacao.ts). */
const autorDe = (ator: { uid: string; name: string; role: string }) => ({ uid: ator.uid, name: ator.name, role: ator.role });

let chaves = 0;
function chave(prefixo: string) {
  chaves += 1;
  return `${prefixo}-${String(chaves).padStart(6, "0")}`;
}

/** A bancada, como pick-progress.integration.test.ts: separar a linha, fechar o volume e concluir com o lacre L-0101. */
function separar(pickTaskId: string, pickLineId: string) {
  return setPickLineSeparated(db, { pick_task_id: pickTaskId, pick_line_id: pickLineId, separated: true, idempotency_key: chave("separar") }, guilherme) as Promise<Record<string, unknown>>;
}

/** "Separar menos", como pick-progress.integration.test.ts: o separado de fato, com o motivo. */
function separarMenos(pickTaskId: string, pickLineId: string, separado: number, motivo: string) {
  return setPickLineSeparated(
    db,
    { pick_task_id: pickTaskId, pick_line_id: pickLineId, separated: true, separated_qty: separado, shortage_reason: motivo, idempotency_key: chave("separar-menos") },
    guilherme,
  ) as Promise<Record<string, unknown>>;
}

function fecharVolume(pickTaskId: string, volumeId: string, pesoKg?: number) {
  return closeOrderVolume(db, { pick_task_id: pickTaskId, volume_id: volumeId, weight_kg: pesoKg, idempotency_key: chave("fechar-volume") }, guilherme) as Promise<Record<string, unknown>>;
}

/** A conclusão com diferença (a linha separada a menos) é só da coordenação. */
function concluir(pickTaskId: string, ator: typeof guilherme | typeof coordenacao = guilherme) {
  return completeOrderSeparation(db, { pick_task_id: pickTaskId, seal_code: "L-0101", idempotency_key: chave("concluir") }, ator) as Promise<Record<string, unknown>>;
}

/** O avanço genérico da tarefa: o segundo argumento é o status de agora, não o de destino. */
function avancar(taskUid: string, expectedStatus: string, operation?: Record<string, unknown>, ator: typeof guilherme | typeof coordenacao = guilherme) {
  return advanceWarehouseTaskTransaction(
    db,
    { task_uid: taskUid, expected_status: expectedStatus, operation, idempotency_key: `${taskUid}:${expectedStatus}:${ator.uid}` },
    ator,
  ) as Promise<Record<string, unknown>>;
}

/** A tarefa de separação do pedido e as linhas da polo e do boné, achadas pelo SKU. */
async function linhasDoPedido(orderId: string) {
  const pickTaskId = `pick_${orderId}`;
  const linhas = await db.collection("pick_lines").where("pick_task_id", "==", pickTaskId).get();
  const linhaDe = (sku: string) => linhas.docs.find((linha) => linha.get("sku_code") === sku)!.id;
  return { pickTaskId, linhaPolo: linhaDe(POLO), linhaBone: linhaDe(BONE) };
}

/** A DEMO-Banco Cerrado enviada e confirmada pela agenda, com o separar até padrão: o pedido aprovado, por separar. */
async function confirmadaComPedido(sufixo: string) {
  const { id, requestId } = await enviadaComPedido(sufixo);
  const confirmada = await confirmar({ id, expected_edicao: 2, idempotency_key: `confirmar-${sufixo}` });
  const orderId = String(confirmada.order_id);
  return { id, requestId, orderId, ...(await linhasDoPedido(orderId)) };
}

/** A confirmada separada pela bancada em dois volumes: a polo no 1 (2,3 kg), o boné no 2, e a conclusão com o lacre. */
async function separadaPelaBancada(sufixo: string) {
  const confirmada = await confirmadaComPedido(sufixo);
  await separar(confirmada.pickTaskId, confirmada.linhaPolo);
  await fecharVolume(confirmada.pickTaskId, "v1", 2.3);
  await separar(confirmada.pickTaskId, confirmada.linhaBone);
  const concluido = await concluir(confirmada.pickTaskId);
  return { ...confirmada, concluido };
}

/** A saída e a entrega da remessa: a saída pede quem leva, o motorista e a placa; a entrega, o comprovante e a observação. */
async function entregar(shipmentId: string, quemEntrega: typeof guilherme | typeof coordenacao = coordenacao) {
  await avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" });
  return avancar(`shipping:${shipmentId}`, "dispatched", { proof_reference: "Recebido por Ana", delivery_notes: "Recebido no local." }, quemEntrega);
}

/** O cancelamento como a callable o faz: a entrada validada, com o cliente da edição, pela porta de envio.ts. */
async function cancelar(id: string, chaveDoCancelamento: string, ator: Ator = coordenacaoNaBtg, motivo?: string) {
  const input = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: chaveDoCancelamento, ...(motivo ? { motivo } : {}) });
  return cancelarEdicaoComSolicitacao(db, { ...input, customer_code: BTG }, ator);
}

/** O patch como a callable o faz, pela coordenação se nada disser: a entrada validada, com o cliente da edição. */
async function mudar(id: string, expected: number, patch: Record<string, unknown>, ator: Ator = coordenacaoNaBtg) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar({ id, expected_edicao: expected, patch }), customer_code: BTG }, ator);
}

/** O que está na EXPEDICAO, por SKU. */
async function naExpedicao() {
  const saldos = await db.collection("stock_balances").where("location_id", "==", "EXPEDICAO").get();
  return Object.fromEntries(saldos.docs.map((saldo) => [String(saldo.get("sku_code")), Number(saldo.get("qty_on_hand"))]));
}

/** Os eventos de auditoria dos Eventos, de todas as edições. */
async function eventosDosEventos() {
  return (await db.collection("events").get()).docs.filter((documento) => String(documento.get("type")).startsWith("evento.")).length;
}

function carimbo(valor: unknown) {
  const instante = valor as Timestamp;
  return `${instante.seconds}.${instante.nanoseconds}`;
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
    // Recibo da parte 7: a decisão trazia a edição, a versão e o prazo, sem o campo do preço.
    const [reciboAntigo] = (await db.collection(OPERATIONS_COLLECTION).where("kind", "==", "customer_request.approve").get()).docs;
    const decisaoDaParte7 = {
      action: "approve",
      event_edition: { edition_id: id, expected_edicao: 2, separar_ate: entrada.separar_ate },
      expected_status: "open",
      idempotency_key: `evento:confirm:${entrada.idempotency_key}`,
      request_id: requestId,
    };
    await reciboAntigo.ref.update({ input_hash: createHash("sha256").update(JSON.stringify(decisaoDaParte7)).digest("hex") });
    assert.deepEqual(await confirmar(entrada), primeira);
    assert.deepEqual(await confirmar({ ...entrada, preco: null }), primeira);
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
    const rascunho = await demoCerrado("demo-cerrado-confirma-0004r");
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
    const criada = await demoCerrado("demo-cerrado-confirma-0004b");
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
      idempotency_key: "demo-cerrado-confirma-0005",
      name: "B2B Conference DEMO-Banco Cerrado",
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
    const confirmacaoDaParte7 = { expected_edicao: 2, id: criada.id, idempotency_key: entrada.idempotency_key, separar_ate: null };
    await db.collection(OPERATIONS_COLLECTION).doc(reciboDaConfirmacao(entrada.idempotency_key)).update({
      input_hash: createHash("sha256").update(JSON.stringify(confirmacaoDaParte7)).digest("hex"),
    });
    assert.deepEqual(await confirmar(entrada), confirmada);
    assert.deepEqual(await confirmar({ ...entrada, preco: null }), confirmada);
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

  it("8. a recusa em Pedidos cancela a edição enviada com o motivo; evento edicao_cancelada { status_anterior: 'enviado' }", async () => {
    const { id, requestId } = await enviadaComPedido("0008");
    const recusaDePedidos = { request_id: requestId, action: "reject" as const, reason: "Cliente adiou o evento", expected_status: "open", idempotency_key: "recusa-0008" };

    const recusada = (await decideCustomerRequestTransaction(db, recusaDePedidos, coordenacao)) as Record<string, unknown>;
    assert.equal(recusada.status, "rejected");
    assert.ok((recusada.events as Array<{ type: string }>).some((evento) => evento.type === "evento.edicao_cancelada"));

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.cancelamento_motivo, "Cliente adiou o evento");
    assert.deepEqual(edicao.cancelada_por, autorDe(coordenacao));
    assert.equal(typeof edicao.cancelada_em?.toDate, "function");
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.equal(edicao.updated_by.uid, coordenacao.uid);
    assert.match(edicao.pedido.cancelado_em, ISO);
    assert.equal(edicao.pedido.request_id, requestId);
    assert.equal(edicao.pedido.order_id, null);
    const canceladas = await eventosDoTipo(id, "evento.edicao_cancelada");
    assert.equal(canceladas.length, 1);
    assert.deepEqual(canceladas[0].payload, { edition_id: id, status_anterior: "enviado" });
    assert.equal(canceladas[0].actor.uid, coordenacao.uid);

    // A solicitação recusada solta a reserva; o recibo é o da decisão, nunca um op_evento_cancel_.
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "rejected");
    assert.equal((await dados("stock_balances/bal-polo")).qty_reserved, 0);
    assert.equal((await dados("stock_balances/bal-bone")).qty_reserved, 0);
    assert.equal(await recibosDoCancelamento(), 0);

    // A repetição devolve o recibo da decisão: nada se grava de novo.
    await decideCustomerRequestTransaction(db, recusaDePedidos, coordenacao);
    assert.equal((await gravada(id)).edicao, 3);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("9. o packing concluído pela bancada (completeOrderSeparation, dois volumes, L-0101) deixa a edição separada: separado_em, lacre, volumes_total 2, volumes[] com numero, unidades e itens (código, nome, tamanho, quantidade), foi por item (POLO 5, BONE 4); evento edicao_separada { volumes: 2, pecas: 9 }", async () => {
    const { id, orderId, concluido } = await separadaPelaBancada("0009");
    assert.equal(concluido.seal_code, "L-0101");

    const edicao = await gravada(id);
    assert.equal(edicao.status, "separado");
    assert.equal(edicao.edicao, 4);
    assert.match(edicao.pedido.separado_em, ISO);
    assert.equal(edicao.pedido.lacre, "L-0101");
    assert.equal(edicao.pedido.volumes_total, 2);
    // O romaneio do cliente: sem caixa, posição nem valor.
    assert.deepEqual(edicao.pedido.volumes, [
      { numero: 1, unidades: 5, peso_kg: 2.3, itens: [{ client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantidade: 5 }] },
      { numero: 2, unidades: 4, peso_kg: null, itens: [{ client_item_code: BONE, product_name: "Boné", size: null, quantidade: 4 }] },
    ]);
    assert.deepEqual(
      edicao.itens.map((item: Record<string, unknown>) => [item.sku_code, item.quantity, item.foi, item.voltou]),
      [
        [POLO, 5, 5, null],
        [BONE, 4, 4, null],
      ],
    );
    assert.equal(edicao.pedido.order_id, orderId);
    assert.equal(edicao.pedido.entregue_em, null);
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.equal(edicao.updated_by.uid, guilherme.uid);

    const separadas = await eventosDoTipo(id, "evento.edicao_separada");
    assert.equal(separadas.length, 1);
    assert.deepEqual(separadas[0].payload, { edition_id: id, order_id: orderId, volumes: 2, pecas: 9 });
    assert.equal((await dados(`orders/${orderId}`)).status, "EM_EXPEDICAO");
    assert.equal((await db.collection("packages").where("order_id", "==", orderId).get()).size, 2);
  });

  it("10. o packing concluído pelo avanço genérico (volume único) escreve a mesma edição, com um volume", async () => {
    // A cadeia de operations.integration.test.ts: separar e embalar pela tarefa, com o número de volumes digitado.
    const pelaTarefa = async (sufixo: string, volumes: number) => {
      const { id, orderId, pickTaskId } = await confirmadaComPedido(sufixo);
      await avancar(`picking:${pickTaskId}`, "planned");
      const linhas = await db.collection("pick_lines").where("pick_task_id", "==", pickTaskId).get();
      await avancar(`picking:${pickTaskId}`, "in_progress", {
        picking_lines: linhas.docs.map((linha) => ({ pick_line_id: linha.id, qty_picked: Number(linha.get("qty_to_pick")), status: "confirmed" })),
      });
      await avancar(`packing:pack_${orderId}`, "ready");
      const itens = await db.collection("order_items").where("order_id", "==", orderId).get();
      await avancar(`packing:pack_${orderId}`, "in_progress", {
        seal_code: "L-0101",
        package_count: volumes,
        packing_lines: itens.docs.map((item) => ({ order_item_id: item.id, qty_packed: Number(item.get("picked_qty")), status: "confirmed" })),
      });
      return { id, orderId };
    };

    const umVolume = await pelaTarefa("0010", 1);
    let edicao = await gravada(umVolume.id);
    assert.equal(edicao.status, "separado");
    assert.match(edicao.pedido.separado_em, ISO);
    assert.equal(edicao.pedido.lacre, "L-0101");
    assert.equal(edicao.pedido.volumes_total, 1);
    assert.deepEqual(edicao.pedido.volumes, [
      {
        numero: 1,
        unidades: 9,
        peso_kg: null,
        itens: [
          { client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantidade: 5 },
          { client_item_code: BONE, product_name: "Boné", size: null, quantidade: 4 },
        ],
      },
    ]);
    assert.deepEqual(
      edicao.itens.map((item: Record<string, unknown>) => [item.sku_code, item.foi]),
      [
        [POLO, 5],
        [BONE, 4],
      ],
    );
    let separadas = await eventosDoTipo(umVolume.id, "evento.edicao_separada");
    assert.equal(separadas.length, 1);
    assert.deepEqual(separadas[0].payload, { edition_id: umVolume.id, order_id: umVolume.orderId, volumes: 1, pecas: 9 });

    // Três volumes digitados: o packing grava um packages só, e a edição guarda o número da remessa.
    const tresVolumes = await pelaTarefa("0010b", 3);
    edicao = await gravada(tresVolumes.id);
    assert.equal(edicao.status, "separado");
    assert.equal(edicao.pedido.volumes_total, 3);
    assert.equal(edicao.pedido.volumes.length, 1);
    assert.equal(edicao.pedido.volumes[0].unidades, 9);
    assert.equal((await dados(`shipments/ship_${tresVolumes.orderId}`)).package_count, 3);
    separadas = await eventosDoTipo(tresVolumes.id, "evento.edicao_separada");
    assert.deepEqual(separadas[0].payload, { edition_id: tresVolumes.id, order_id: tresVolumes.orderId, volumes: 3, pecas: 9 });
  });

  it("11. a entrega (dispatched e delivered) deixa a edição no evento: entregue_em, entregue_por, comprovante e o feito de entrega_no_local com origem pedido; evento edicao_no_evento", async () => {
    const { id, orderId, concluido } = await separadaPelaBancada("0011");
    const shipmentId = String(concluido.shipment_id);

    await avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" });
    // A saída sozinha não muda a edição: só a entrega.
    assert.equal((await gravada(id)).status, "separado");
    // Quem confirma a entrega é quem entregou.
    await avancar(`shipping:${shipmentId}`, "dispatched", { proof_reference: "Recebido por Ana", delivery_notes: "Recebido no local." }, coordenacao);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "no_evento");
    assert.equal(edicao.edicao, 5);
    assert.match(edicao.pedido.entregue_em, ISO);
    assert.deepEqual(edicao.pedido.entregue_por, autorDe(coordenacao));
    assert.equal(edicao.pedido.comprovante, "Recebido por Ana");
    assert.equal(edicao.pedido.lacre, "L-0101");
    const entrega = edicao.cronograma.find((momento: Record<string, unknown>) => momento.tipo === "entrega_no_local");
    assert.deepEqual(entrega.feito, {
      inicio: edicao.pedido.entregue_em,
      fim: null,
      observacao: null,
      origem: "pedido",
      registrado_por: autorDe(coordenacao),
      registrado_em: edicao.pedido.entregue_em,
      corrigido_em: null,
    });
    // Os outros momentos continuam sem registro.
    assert.deepEqual(
      edicao.cronograma.filter((momento: Record<string, unknown>) => momento.tipo !== "entrega_no_local").map((momento: Record<string, unknown>) => momento.feito),
      [null, null],
    );
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.equal(edicao.updated_by.uid, coordenacao.uid);

    const noEvento = await eventosDoTipo(id, "evento.edicao_no_evento");
    assert.equal(noEvento.length, 1);
    assert.deepEqual(noEvento[0].payload, { edition_id: id, order_id: orderId, entregue_em: edicao.pedido.entregue_em });
    assert.equal((await dados(`orders/${orderId}`)).status, "ENTREGUE");
  });

  it("12. a entrega com entrega_no_local já registrado à mão leva a edição ao evento sem mudar o feito", async () => {
    const { id, concluido } = await separadaPelaBancada("0012");
    // O registro à mão é da parte 8: o feito gravado direto, no array inteiro (o Firestore não muda item de array por caminho).
    const antes = await gravada(id);
    const registrado = {
      inicio: "2027-01-28T10:45:00.000Z",
      fim: null,
      observacao: "Registrado à mão",
      origem: "registro",
      registrado_por: { uid: "coord-1", name: "Mariana Lopes", role: "interno" },
      registrado_em: "2027-01-28T10:46:00.000Z",
      corrigido_em: null,
    };
    const cronograma = (antes.cronograma as Array<Record<string, unknown>>).map((momento) =>
      momento.tipo === "entrega_no_local" ? { ...momento, feito: registrado } : momento,
    );
    await db.collection(EDICOES_COLLECTION).doc(id).update({ cronograma });

    await entregar(String(concluido.shipment_id));

    const edicao = await gravada(id);
    assert.equal(edicao.status, "no_evento");
    assert.equal(edicao.edicao, antes.edicao + 1);
    // O feito da mão fica como estava, e o cronograma inteiro também.
    assert.deepEqual(edicao.cronograma, cronograma);
    assert.match(edicao.pedido.entregue_em, ISO);
    assert.deepEqual(edicao.pedido.entregue_por, autorDe(coordenacao));
    assert.equal(edicao.pedido.comprovante, "Recebido por Ana");
    assert.equal((await eventosDoTipo(id, "evento.edicao_no_evento")).length, 1);
  });

  it("13. o cancelamento do pedido pela coordenação (cancelWarehouseOrderTransaction) cancela a edição separada com o motivo, e o separado volta à EXPEDICAO", async () => {
    const { id, orderId } = await separadaPelaBancada("0013");
    const pedidoDeCancelamento = { order_id: orderId, reason: "Evento cancelado pelo cliente", idempotency_key: "cancelar-pedido-0013" };

    const cancelado = await cancelWarehouseOrderTransaction(db, pedidoDeCancelamento, coordenacao);
    assert.equal(cancelado.status, "CANCELADO");
    assert.ok((cancelado.events as Array<{ type: string }>).some((evento) => evento.type === "evento.edicao_cancelada"));

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, 5);
    assert.equal(edicao.cancelamento_motivo, "Evento cancelado pelo cliente");
    assert.deepEqual(edicao.cancelada_por, autorDe(coordenacao));
    assert.equal(typeof edicao.cancelada_em?.toDate, "function");
    assert.match(edicao.pedido.cancelado_em, ISO);
    // O que a separação gravou fica, para a história.
    assert.equal(edicao.pedido.lacre, "L-0101");
    assert.equal(edicao.pedido.volumes_total, 2);
    const canceladas = await eventosDoTipo(id, "evento.edicao_cancelada");
    assert.equal(canceladas.length, 1);
    assert.deepEqual(canceladas[0].payload, { edition_id: id, status_anterior: "separado" });

    assert.equal((await dados(`orders/${orderId}`)).status, "CANCELADO");
    assert.deepEqual(await naExpedicao(), { [POLO]: 5, [BONE]: 4 });

    // A repetição devolve o recibo do pedido: nada se grava de novo.
    await cancelWarehouseOrderTransaction(db, pedidoDeCancelamento, coordenacao);
    assert.equal((await gravada(id)).edicao, 5);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("14. cancelarEdicaoComSolicitacao pela coordenação em confirmado cancela o pedido e a edição numa transação; sem motivo recusa 'Informe o motivo' sem gravar; a mesma chave devolve o mesmo pela rota idempotente, sem gravar de novo", async () => {
    const { id, orderId } = await confirmadaComPedido("0014");

    // A cliente não cancela a confirmada; a coordenação, sem o motivo, recusa antes de qualquer escrita.
    await recusa(cancelar(id, "cancelar-0014c", cliente), "failed-precondition", "Só a coordenação cancela uma edição confirmada.");
    await recusa(cancelar(id, "cancelar-0014a"), "invalid-argument", "Informe o motivo");
    assert.equal((await gravada(id)).status, "confirmado");
    assert.equal((await gravada(id)).edicao, 3);
    assert.equal((await dados(`orders/${orderId}`)).status, "PENDENTE");
    assert.equal((await dados("stock_balances/bal-polo")).qty_reserved, 5);

    const cancelada = await cancelar(id, "cancelar-0014", coordenacaoNaBtg, "Cliente adiou o evento");
    assert.deepEqual(cancelada, { id, resultado: "cancelada" });
    const pedido = await dados(`orders/${orderId}`);
    assert.equal(pedido.status, "CANCELADO");
    assert.equal(pedido.cancel_reason, "Cliente adiou o evento");
    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, 4);
    assert.equal(edicao.cancelamento_motivo, "Cliente adiou o evento");
    assert.deepEqual(edicao.cancelada_por, autorDe(coordenacaoNaBtg));
    assert.match(edicao.pedido.cancelado_em, ISO);
    let canceladas = await eventosDoTipo(id, "evento.edicao_cancelada");
    assert.equal(canceladas.length, 1);
    assert.deepEqual(canceladas[0].payload, { edition_id: id, status_anterior: "confirmado" });
    assert.equal((await dados("stock_balances/bal-polo")).qty_reserved, 0);
    assert.equal((await dados("stock_balances/bal-bone")).qty_reserved, 0);
    // O recibo é o do cancelamento do pedido (evento:cancel:<chave>), nunca um op_evento_cancel_.
    assert.equal(await recibosDoCancelamento(), 0);

    // A mesma chave: a rota idempotente devolve o mesmo, sem gravar de novo.
    assert.deepEqual(await cancelar(id, "cancelar-0014", coordenacaoNaBtg, "Cliente adiou o evento"), cancelada);
    assert.equal((await gravada(id)).edicao, 4);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
    assert.equal((await eventosDoTipo(orderId, "order.cancelled")).length, 1);

    // A separada: o separado volta à EXPEDICAO, com a guarda de volta a cada prateleira.
    const segunda = await separadaPelaBancada("0014b");
    // O motivo curto recusa com a frase do cancelamento do pedido, antes de qualquer escrita.
    await recusa(cancelar(segunda.id, "cancelar-0014b-ok", coordenacaoNaBtg, "ok"), "invalid-argument", "Informe o motivo do cancelamento.");
    assert.equal((await gravada(segunda.id)).status, "separado");
    assert.equal((await dados(`orders/${segunda.orderId}`)).status, "EM_EXPEDICAO");

    assert.deepEqual(await cancelar(segunda.id, "cancelar-0014b", coordenacaoNaBtg, "Cliente adiou o evento"), { id: segunda.id, resultado: "cancelada" });
    assert.equal((await dados(`orders/${segunda.orderId}`)).status, "CANCELADO");
    assert.deepEqual(await naExpedicao(), { [POLO]: 5, [BONE]: 4 });
    const guardas = await db.collection("putaway_tasks").where("order_id", "==", segunda.orderId).get();
    assert.deepEqual(guardas.docs.map((guarda) => String(guarda.get("destination_location_id"))).sort(), ["A-01", "A-02"]);
    const separadaCancelada = await gravada(segunda.id);
    assert.equal(separadaCancelada.status, "cancelado");
    assert.match(separadaCancelada.pedido.cancelado_em, ISO);
    canceladas = await eventosDoTipo(segunda.id, "evento.edicao_cancelada");
    assert.equal(canceladas.length, 1);
    assert.deepEqual(canceladas[0].payload, { edition_id: segunda.id, status_anterior: "separado" });
  });

  it("15. o cancelamento do pedido cuja edição já está cancelada não grava de novo; o pedido sem event_edition_id separa, entrega e cancela como sempre, sem evento evento.*", async () => {
    const { id, orderId, pickTaskId, linhaPolo, linhaBone } = await confirmadaComPedido("0015");
    // A edição cancelada por fora do pedido, gravada direto.
    await db.collection(EDICOES_COLLECTION).doc(id).update({ status: "cancelado", "pedido.cancelado_em": "2027-01-20T12:00:00.000Z" });
    await separar(pickTaskId, linhaPolo);
    await separar(pickTaskId, linhaBone);
    await recusa(concluir(pickTaskId), "failed-precondition", "A edição do evento está cancelada e não recebe o pedido.");
    assert.equal((await db.collection("packages").where("order_id", "==", orderId).get()).size, 0);

    const antes = await gravada(id);
    const canceladasAntes = (await eventosDoTipo(id, "evento.edicao_cancelada")).length;
    const cancelado = await cancelWarehouseOrderTransaction(db, { order_id: orderId, reason: "Evento cancelado", idempotency_key: "cancelar-pedido-0015" }, coordenacao);
    assert.equal(cancelado.status, "CANCELADO");
    assert.equal((await dados(`orders/${orderId}`)).status, "CANCELADO");
    const depois = await gravada(id);
    assert.equal(depois.status, "cancelado");
    assert.equal(depois.edicao, antes.edicao);
    assert.equal(depois.pedido.cancelado_em, "2027-01-20T12:00:00.000Z");
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, canceladasAntes);

    // O pedido comum: separa, entrega e cancela como sempre, sem evento evento.*.
    const dosEventos = await eventosDosEventos();
    const comum = async (sufixo: string) => {
      const criada = await createCustomerRequestTransaction(
        db,
        {
          type: "retirada",
          priority: "normal",
          title: "Uniformes do evento",
          customer_code: BTG,
          idempotency_key: `pedido-comum-${sufixo}`,
          items: [
            { sku_code: POLO, product_name: "Camiseta polo G", quantity: 5 },
            { sku_code: BONE, product_name: "Boné", quantity: 4 },
          ],
        },
        cliente,
      );
      const aprovada = await aprovar(String(criada.id), `aprova-comum-${sufixo}`);
      const pedidoComum = String(aprovada.order_id);
      assert.equal("event_edition_id" in (await dados(`orders/${pedidoComum}`)), false);
      return { orderId: pedidoComum, ...(await linhasDoPedido(pedidoComum)) };
    };
    const entregue = await comum("0015a");
    await separar(entregue.pickTaskId, entregue.linhaPolo);
    await separar(entregue.pickTaskId, entregue.linhaBone);
    const concluido = await concluir(entregue.pickTaskId);
    await entregar(String(concluido.shipment_id));
    assert.equal((await dados(`orders/${entregue.orderId}`)).status, "ENTREGUE");
    const cancelavel = await comum("0015b");
    const comumCancelado = await cancelWarehouseOrderTransaction(db, { order_id: cancelavel.orderId, reason: "Cliente desistiu", idempotency_key: "cancelar-pedido-0015b" }, coordenacao);
    assert.equal(comumCancelado.status, "CANCELADO");
    assert.equal(await eventosDosEventos(), dosEventos);
  });

  it("16. a coordenação muda o separar até em confirmado e em separado; o cliente não: o patch de saveEventEditionTransaction com separar_ate, depois da confirmação e depois do packing, grava a data na raiz da edição; o do cliente em confirmado recusa 'A edição não aceita mudança neste status' e a data fica", async () => {
    const { id, pickTaskId, linhaPolo, linhaBone } = await confirmadaComPedido("0016");
    assert.equal((await gravada(id)).separar_ate, "2027-01-27");

    await mudar(id, 3, { separar_ate: "2027-01-25" });
    let edicao = await gravada(id);
    assert.equal(edicao.separar_ate, "2027-01-25");
    assert.equal(edicao.edicao, 4);
    assert.equal("separar_ate" in edicao.pedido, false);

    await recusa(mudar(id, 4, { separar_ate: "2027-01-20" }, cliente), "failed-precondition", "A edição não aceita mudança neste status");
    assert.equal((await gravada(id)).separar_ate, "2027-01-25");

    await separar(pickTaskId, linhaPolo);
    await separar(pickTaskId, linhaBone);
    await concluir(pickTaskId);
    edicao = await gravada(id);
    assert.equal(edicao.status, "separado");
    assert.equal(edicao.edicao, 5);

    await mudar(id, 5, { separar_ate: "2027-01-26" });
    edicao = await gravada(id);
    assert.equal(edicao.separar_ate, "2027-01-26");
    assert.equal(edicao.status, "separado");
    assert.equal(edicao.edicao, 6);
  });

  it("17. depois da confirmação, a coordenação muda o onde, e a solicitação, o portal, o pedido e o acompanhamento ficam com o destino novo", async () => {
    const { id, requestId, orderId } = await confirmadaComPedido("0017");
    const caminhos = [`customer_requests/${requestId}`, `client_request_status/${requestId}`, `orders/${orderId}`, `client_order_tracking/${orderId}`];
    for (const caminho of caminhos) assert.equal((await dados(caminho)).destination, "Hotel Unique", caminho);

    // O cliente avisa a troca de local: a coordenação grava o onde novo na confirmada.
    await mudar(id, 3, { onde: { local: "Expo Center Norte", endereco: "R. José Bernardo Pinto, 333" } });
    for (const caminho of caminhos) assert.equal((await dados(caminho)).destination, "Expo Center Norte · R. José Bernardo Pinto, 333", caminho);

    // Só o contato no local, com o local e o endereço iguais: o pedido e o acompanhamento não se regravam.
    const doPedido = [`orders/${orderId}`, `client_order_tracking/${orderId}`];
    const carimbos = async () => Promise.all(doPedido.map(async (caminho) => carimbo((await dados(caminho)).updated_at)));
    const antes = await carimbos();
    await mudar(id, 4, {
      onde: { local: "Expo Center Norte", endereco: "R. José Bernardo Pinto, 333", contato: { nome: "Paula", telefone: "11 98888-0000" } },
    });
    assert.equal((await gravada(id)).onde.contato.nome, "Paula");
    assert.deepEqual(await carimbos(), antes);
    for (const caminho of doPedido) assert.equal((await dados(caminho)).destination, "Expo Center Norte · R. José Bernardo Pinto, 333", caminho);
  });

  it("18. a coordenação cancela a edição confirmada sem pedido, com o motivo; a cliente não", async () => {
    const criada = await criar({
      idempotency_key: "demo-cerrado-confirma-0018",
      name: "B2B Conference DEMO-Banco Cerrado",
      patch: {
        onde: { local: "Hotel Unique" },
        coleta: { quantidade: 300 },
        cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
      },
    });
    assert.equal((await enviar(criada.id, "enviar-confirma-0018")).request_id, null);
    await confirmar({ id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-0018" });
    assert.equal((await gravada(criada.id)).status, "confirmado");

    await recusa(cancelar(criada.id, "cancelar-0018c", cliente), "failed-precondition", "Só a coordenação cancela uma edição confirmada.");
    await recusa(cancelar(criada.id, "cancelar-0018a"), "invalid-argument", "Informe o motivo");
    assert.equal((await gravada(criada.id)).status, "confirmado");
    assert.equal(await recibosDoCancelamento(), 0);

    const entrada = ["cancelar-0018", coordenacaoNaBtg, "O cliente desistiu por telefone"] as const;
    assert.deepEqual(await cancelar(criada.id, ...entrada), { id: criada.id, resultado: "cancelada" });
    const edicao = await gravada(criada.id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, 4);
    assert.equal(edicao.cancelamento_motivo, "O cliente desistiu por telefone");
    assert.deepEqual(edicao.cancelada_por, autorDe(coordenacaoNaBtg));
    assert.equal(edicao.pedido, null);
    const canceladas = await eventosDoTipo(criada.id, "evento.edicao_cancelada");
    assert.equal(canceladas.length, 1);
    assert.deepEqual(canceladas[0].payload, { edition_id: criada.id, status_anterior: "confirmado" });
    const recibo = await dados(`${OPERATIONS_COLLECTION}/${reciboDoCancelamento("cancelar-0018")}`);
    assert.equal(recibo.kind, "evento.cancel");
    assert.deepEqual(recibo.result, { id: criada.id, resultado: "cancelada" });

    // A repetição devolve o recibo, sem gravar de novo.
    assert.deepEqual(await cancelar(criada.id, ...entrada), { id: criada.id, resultado: "cancelada" });
    assert.equal((await gravada(criada.id)).edicao, 4);
    assert.equal((await eventosDoTipo(criada.id, "evento.edicao_cancelada")).length, 1);
  });

  it("19. o mesmo item em duas linhas: o salvar recusa 'O item Camiseta polo G · G se repete.' e nada grava; a edição gravada direto com a linha repetida recusa no envio, sem solicitação nem reserva", async () => {
    // O packing grava em cada linha o que foi do SKU: com duas linhas da polo, as duas ficariam com 8, e a edição diria 16.
    const frase = "O item Camiseta polo G · G se repete.";
    const polo = { sku_code: POLO, client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantity: 5 };
    const comARepetida = [polo, { ...polo, quantity: 3 }];

    // A criação com a linha repetida: nem a edição nem o evento nascem.
    await recusa(
      criar({
        idempotency_key: "demo-cerrado-confirma-0019",
        name: "B2B Conference DEMO-Banco Cerrado",
        patch: {
          onde: { local: "Hotel Unique" },
          cronograma: [momento("entrega_no_local", "2027-01-28", "08:00"), momento("evento", "2027-01-28", "10:00", { ate: "18:00" })],
          itens: comARepetida,
        },
      }),
      "invalid-argument",
      frase,
    );
    assert.equal(await quantos(EDICOES_COLLECTION), 0);
    assert.equal(await eventosDosEventos(), 0);

    // O patch do rascunho com a linha repetida, pela cliente: a edição não muda.
    const criada = await demoCerrado("demo-cerrado-confirma-0019b");
    await recusa(mudar(criada.id, 1, { itens: comARepetida }, cliente), "invalid-argument", frase);
    const rascunho = await gravada(criada.id);
    assert.equal(rascunho.edicao, 1);
    assert.deepEqual(
      rascunho.itens.map((item: Record<string, unknown>) => [item.sku_code, item.quantity]),
      [
        [POLO, 5],
        [BONE, 4],
      ],
    );

    // A edição gravada direto com a linha repetida, como antes desta recusa: o envio recusa, sem solicitação nem reserva.
    const [linhaDaPolo, linhaDoBone] = rascunho.itens as Array<Record<string, unknown>>;
    await db.collection(EDICOES_COLLECTION).doc(criada.id).update({ itens: [linhaDaPolo, { ...linhaDaPolo, quantity: 3 }, linhaDoBone], itens_total: 3, pecas_total: 12 });
    await recusa(enviar(criada.id, "enviar-confirma-0019"), "failed-precondition", frase);
    const edicao = await gravada(criada.id);
    assert.equal(edicao.status, "rascunho");
    assert.equal(edicao.edicao, 1);
    assert.equal(edicao.pedido, null);
    assert.equal(await quantos("customer_requests"), 0);
    assert.equal(await quantos("client_request_status"), 0);
    assert.equal(await quantos("stock_reservations"), 0);
    assert.equal((await dados("stock_balances/bal-polo")).qty_reserved, 0);
    assert.equal((await eventosDoTipo(criada.id, "evento.edicao_enviada")).length, 0);
  });

  it("20. a recusa em Pedidos com o motivo de 700 caracteres: a edição cancela com os 500 primeiros, e a solicitação guarda o motivo inteiro", async () => {
    // A decisão comum não limita o motivo; na edição, que a cliente lê, ele vai até 500, como nas outras portas do cancelamento.
    const { id, requestId } = await enviadaComPedido("0020");
    const motivo = `Cliente adiou o evento. ${"x".repeat(676)}`;
    assert.equal(motivo.length, 700);

    const recusada = (await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "reject", reason: motivo, expected_status: "open", idempotency_key: "recusa-longa-0020" },
      coordenacao,
    )) as Record<string, unknown>;
    assert.equal(recusada.status, "rejected");

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.cancelamento_motivo.length, 500);
    assert.equal(edicao.cancelamento_motivo, motivo.slice(0, 500));
    assert.equal((await dados(`customer_requests/${requestId}`)).decision_reason, motivo);
    assert.equal((await dados(`client_request_status/${requestId}`)).decision_reason, motivo);
  });

  it("21. a solicitação da BTG gravada direto com o event_edition_id da edição enviada do DEMO-Banco Aurora, que aponta de volta para ela: a aprovação sem opção recusa 'O pedido não é desta edição.' pelo cliente da edição, e nada grava", async () => {
    const ITAU = "DEMO-Banco Aurora";
    const CAMISETA = "ITAU-CAMISETA-M";
    const clienteDoAurora = { uid: "client-aurora", email: "eventos@aurora.example", name: "Eventos DEMO-Banco Aurora", role: "cliente", customer_code: ITAU };
    // O DEMO-Banco Aurora, com o saldo da camiseta: o envio da edição dele cria a solicitação dele, com a reserva.
    await Promise.all([
      db.collection("customers").doc("DEMO-Banco Aurora").set({ code: ITAU, customer_code: ITAU, name: "DEMO-Banco Aurora", sku_prefix: "ITAU", status: "active" }),
      db.collection("stock_balances").doc("bal-aurora-camiseta").set({
        id: "bal-aurora-camiseta",
        customer_code: ITAU,
        sku_code: CAMISETA,
        client_item_code: CAMISETA,
        product_name: "Camiseta DEMO-Banco Aurora",
        category: "UNIFORMES",
        location_id: "A-03",
        qty_on_hand: 10,
        qty_reserved: 0,
        qty_available: 10,
        unit_cost: 30,
      }),
    ]);
    const doAurora = await saveEventEditionTransaction(
      db,
      {
        ...entradaDoSalvar({
          idempotency_key: "convencao-aurora-0021",
          name: "Convenção regional",
          patch: {
            onde: { local: "Expo Center Norte" },
            cronograma: [
              momento("entrega_no_local", "2027-02-10", "08:00"),
              momento("evento", "2027-02-10", "10:00", { ate: "18:00" }),
              momento("retorno_ao_estoque", "2027-02-12", "09:00"),
            ],
            itens: [{ sku_code: CAMISETA, client_item_code: CAMISETA, product_name: "Camiseta DEMO-Banco Aurora", size: "M", quantity: 3 }],
          },
        }),
        customer_code: ITAU,
      },
      clienteDoAurora,
    );
    const enviadaDoAurora = await sendEventEditionTransaction(db, { id: doAurora.id, expected_edicao: 1, idempotency_key: "enviar-aurora-0021", customer_code: ITAU }, clienteDoAurora, {
      criarSolicitacao: criarSolicitacaoDaEdicao(db, clienteDoAurora),
    });
    assert.ok(enviadaDoAurora.request_id);

    // A solicitação da BTG aponta a edição do DEMO-Banco Aurora, e a edição aponta de volta para ela: a volta que o gancho confere
    // passa, e só o cliente da edição separa as duas. Sem a volta, o gancho recusaria com a mesma frase.
    const requestId = await solicitacaoComum("0021");
    await db.doc(`customer_requests/${requestId}`).update({ event_edition_id: doAurora.id });
    await db.collection(EDICOES_COLLECTION).doc(doAurora.id).update({ "pedido.request_id": requestId });

    await recusa(aprovar(requestId, "aprova-0021"), "failed-precondition", "O pedido não é desta edição.");
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "open");
    assert.equal((await db.doc(`orders/ord_${requestId}`).get()).exists, false);
    assert.equal(await quantos("orders"), 0);
    const doAuroraDepois = await gravada(doAurora.id);
    assert.equal(doAuroraDepois.status, "enviado");
    assert.equal(doAuroraDepois.edicao, 2);
    assert.equal(doAuroraDepois.pedido.order_id, null);
    assert.equal((await eventosDoTipo(doAurora.id, "evento.edicao_confirmada")).length, 0);
  });

  it("22. a solicitação comum da BTG gravada direto com o event_edition_id da edição enviada de outra solicitação: a aprovação sem opção recusa 'O pedido não é desta edição.' no gancho, e nada grava", async () => {
    // A edição aponta a primeira solicitação, e a segunda aponta a edição: as leituras passam, e o gancho confere a volta.
    const { id, requestId: primeira } = await enviadaComPedido("0022");
    const segunda = await solicitacaoComum("0022");
    await db.doc(`customer_requests/${segunda}`).update({ event_edition_id: id });

    await recusa(aprovar(segunda, "aprova-0022"), "failed-precondition", "O pedido não é desta edição.");
    assert.equal((await dados(`customer_requests/${segunda}`)).status, "open");
    assert.equal((await db.doc(`orders/ord_${segunda}`).get()).exists, false);
    assert.equal(await quantos("orders"), 0);
    const edicao = await gravada(id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.edicao, 2);
    assert.equal(edicao.pedido.request_id, primeira);
    assert.equal(edicao.pedido.order_id, null);
    assert.equal((await dados(`customer_requests/${primeira}`)).status, "open");
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 0);
  });

  it("23. cancelEventEditionTransaction direto na confirmada com pedido, pela coordenação e com o motivo, recusa 'A edição mudou em outra aba': a edição fica confirmada, o pedido não se cancela, e não há recibo nem evento do cancelamento", async () => {
    // Com pedido, a porta cancela o pedido, e o gancho, a edição: a transação da edição sozinha deixaria o pedido ativo.
    const { id, orderId } = await confirmadaComPedido("0023");
    const entrada = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: "cancelar-direto-0023", motivo: "Cliente desistiu" });

    await recusa(cancelEventEditionTransaction(db, { ...entrada, customer_code: BTG }, coordenacaoNaBtg), "failed-precondition", "A edição mudou em outra aba");
    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.pedido.order_id, orderId);
    assert.equal(edicao.pedido.cancelado_em, null);
    assert.equal((await dados(`orders/${orderId}`)).status, "PENDENTE");
    assert.equal((await dados("stock_balances/bal-polo")).qty_reserved, 5);
    assert.equal(await recibosDoCancelamento(), 0);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 0);
  });

  it("24. a polo de duas prateleiras (6 em A-01 e 4 em A-02) no mesmo volume e o boné zerado por 'Separar menos': o volume da edição leva a polo uma vez, com 10; foi POLO 10 e BONE 0; evento edicao_separada { volumes: 1, pecas: 10 }", async () => {
    // A polo em duas prateleiras: o envio reserva de cada uma, e o pedido tem uma linha por prateleira.
    const polo = await dados("stock_balances/bal-polo");
    await db.collection("stock_balances").doc("bal-polo").set({ ...polo, qty_on_hand: 6, qty_available: 6 });
    await db.collection("stock_balances").doc("bal-polo-a02").set({ ...polo, id: "bal-polo-a02", location_id: "A-02", qty_on_hand: 4, qty_available: 4 });
    const criada = await criar({
      idempotency_key: "demo-cerrado-duas-prateleiras-0024",
      name: "B2B Conference DEMO-Banco Cerrado",
      patch: {
        onde: { local: "Hotel Unique" },
        cronograma: [
          momento("entrega_no_local", "2027-01-28", "08:00"),
          momento("evento", "2027-01-28", "10:00", { ate: "18:00" }),
          momento("retorno_ao_estoque", "2027-01-30", "09:00"),
        ],
        itens: [
          { sku_code: POLO, client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantity: 10 },
          { sku_code: BONE, client_item_code: BONE, product_name: "Boné", quantity: 4 },
        ],
      },
    });
    await enviar(criada.id, "enviar-duas-prateleiras-0024");
    const confirmada = await confirmar({ id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-duas-prateleiras-0024" });
    const orderId = String(confirmada.order_id);
    const pickTaskId = `pick_${orderId}`;
    const linhas = (await db.collection("pick_lines").where("pick_task_id", "==", pickTaskId).get()).docs;
    const daPolo = linhas.filter((linha) => linha.get("sku_code") === POLO);
    assert.deepEqual(daPolo.map((linha) => Number(linha.get("qty_to_pick"))).sort((a, b) => a - b), [4, 6]);

    // As duas linhas da polo no volume aberto; o boné, avariado, não segue.
    for (const linha of daPolo) await separar(pickTaskId, linha.id);
    await separarMenos(pickTaskId, linhas.find((linha) => linha.get("sku_code") === BONE)!.id, 0, "avaria");
    await concluir(pickTaskId, coordenacao);

    const pacotes = await db.collection("package_items").where("order_id", "==", orderId).get();
    assert.deepEqual(pacotes.docs.map((pacote) => pacote.get("sku_code")), [POLO, POLO]);
    const edicao = await gravada(criada.id);
    assert.equal(edicao.status, "separado");
    assert.equal(edicao.pedido.volumes_total, 1);
    assert.deepEqual(edicao.pedido.volumes, [
      { numero: 1, unidades: 10, peso_kg: null, itens: [{ client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantidade: 10 }] },
    ]);
    assert.deepEqual(
      edicao.itens.map((item: Record<string, unknown>) => [item.sku_code, item.quantity, item.foi]),
      [
        [POLO, 10, 10],
        [BONE, 4, 0],
      ],
    );
    const separadas = await eventosDoTipo(criada.id, "evento.edicao_separada");
    assert.equal(separadas.length, 1);
    assert.deepEqual(separadas[0].payload, { edition_id: criada.id, order_id: orderId, volumes: 1, pecas: 10 });
  });
});
