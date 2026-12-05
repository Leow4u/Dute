import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

const PROJECT_ID = "demo-dute-homolog";
const emulator = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(emulator && /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(emulator), "Execute no emulador Firestore local.");
process.env.GCLOUD_PROJECT = PROJECT_ID;

const { eventReservationRef } = await import("../event-calendar.js");
const { billingMovementDirection } = await import("../billing-scope.js");
const { advanceWarehouseTaskTransaction, clientScopedInventoryId, createReturnReceiptTransaction, decideCustomerRequestTransaction, setReturnDispositionTransaction } = await import("../operations.js");
const { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } = await import("./confirmacao.js");
const { entradaDe, entradaDoSalvar } = await import("./edicao.js");
const { EDICOES_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } = await import("./edicao-gravacao.js");
const { criarSolicitacaoDaEdicao } = await import("./envio.js");
const { ROTULOS_DO_REGISTRO, RegistrarMomentoSchema, registerEventMomentTransaction } = await import("./momentos.js");
const { ROTULOS_DO_RETORNO, ReceberRetornoSchema, receiveEventReturnTransaction } = await import("./retorno.js");

/**
 * O retorno da edição do evento ao estoque (eventos, parte 9), no emulador:
 * a Necton nasce pelo caminho real (salvar, enviar, aprovar, separar,
 * embalar e entregar) e volta numa transação só: a ENTRADA do que voltou na
 * EXPEDICAO, a guarda de volta à prateleira de onde cada SKU saiu mais, o
 * que voltou da coleta, o feito do momento retorno_ao_estoque, a edição
 * retornada e o evento evento.retorno_registrado. A mesma chave devolve o
 * mesmo; outra chave, o pedido ainda não entregue, a linha que falta e o
 * estoque congelado recusam sem gravar nada. A edição só com coleta volta sem
 * mexer no estoque.
 */

const BTG = "BTG Pactual";
const POLO = "BTG-000101";
const SACOLA = "BTG-000102";
const CANECA = "BTG-000103";
const CHEGOU = "2027-01-30T12:30:00.000Z";

const coordenacao = { uid: "coord-1", email: "coord@dutelog.com.br", name: "Mariana Lopes", role: "interno", customer_code: "Dutelog" };
const armazem = { uid: "wms-1", email: "guilherme@dutelog.com.br", name: "Guilherme Dantas", role: "wms", customer_code: "Dutelog" };
const cliente = { uid: "client-1", email: "compras@btg.com.br", name: "Compras BTG", role: "cliente", customer_code: BTG };

let db: Firestore;
let app: ReturnType<typeof initializeApp>;

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-retorno-test");
  db = getFirestore(app);
});

after(async () => {
  await deleteApp(app);
});

const PRODUTOS = [
  { sku: POLO, codigo: "A.01.0809.002", nome: "Polo Masculino Piquet Arpoador", tamanho: "G", saldos: [["A-01", 600], ["A-02", 400]] as const },
  { sku: SACOLA, codigo: "J.0149.003", nome: "Sacola Quadrada BTG", tamanho: "N1", saldos: [["A-02", 700]] as const },
  { sku: CANECA, codigo: "B.0412.001", nome: "Caneca Necton", tamanho: null, saldos: [["A-01", 300]] as const },
];

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("users").doc(cliente.uid).set(cliente);
  const position = (code: string, shelf: number) =>
    db.collection("warehouse_positions").doc(code).set({ code, aisle: "A", shelf, sequence: shelf, length_m: 1.8, depth_m: 0.75, height_m: 0.5, customer_code: BTG, status: "active" });
  const escritas: Promise<unknown>[] = [
    db.collection("customers").doc("BTG_Pactual").set({ code: BTG, customer_code: BTG, name: BTG, sku_prefix: "BTG", status: "active" }),
    position("A-01", 1),
    position("A-02", 2),
  ];
  for (const produto of PRODUTOS) {
    const total = produto.saldos.reduce((soma, [, quantidade]) => soma + quantidade, 0);
    escritas.push(
      db.collection("client_inventory").doc(clientScopedInventoryId(BTG, produto.sku)).set({
        id: clientScopedInventoryId(BTG, produto.sku),
        customer_code: BTG,
        sku_code: produto.sku,
        client_item_code: produto.codigo,
        product_name: produto.nome,
        size: produto.tamanho,
        qty_on_hand: total,
        qty_reserved: 0,
        qty_available: total,
        qty_receiving: 0,
        status: "active",
      }),
    );
    for (const [local, quantidade] of produto.saldos) {
      const id = `bal-${produto.sku}-${local}`;
      escritas.push(
        db.collection("stock_balances").doc(id).set({
          id,
          customer_code: BTG,
          sku_code: produto.sku,
          client_item_code: produto.codigo,
          product_name: produto.nome,
          location_id: local,
          qty_on_hand: quantidade,
          qty_reserved: 0,
          qty_available: quantidade,
        }),
      );
    }
  }
  await Promise.all(escritas);
});

async function gravada(id: string) {
  return (await db.collection(EDICOES_COLLECTION).doc(id).get()).data() ?? {};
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

/** O avanço genérico da tarefa: o segundo argumento é o status de agora, não o de destino. */
function avancar(taskUid: string, expectedStatus: string, operation?: Record<string, unknown>) {
  return advanceWarehouseTaskTransaction(
    db,
    { task_uid: taskUid, expected_status: expectedStatus, operation, idempotency_key: `${taskUid}:${expectedStatus}` },
    armazem,
  ) as Promise<Record<string, unknown>>;
}

/** Separado e embalado, como order-cancel.integration.test.ts: o gancho do packing deixa a edição separada com o que foi. */
async function separarEEmbalar(orderId: string, pickTaskId: string) {
  await avancar(`picking:${pickTaskId}`, "planned");
  const linhas = await db.collection("pick_lines").where("pick_task_id", "==", pickTaskId).get();
  const separado = await avancar(`picking:${pickTaskId}`, "in_progress", {
    picking_lines: linhas.docs.map((linha) => ({ pick_line_id: linha.id, qty_picked: Number(linha.get("qty_to_pick")), status: "confirmed" })),
  });
  const packTaskId = String(separado.pack_task_id);
  await avancar(`packing:${packTaskId}`, "ready");
  const itens = await db.collection("order_items").where("order_id", "==", orderId).get();
  const embalado = await avancar(`packing:${packTaskId}`, "in_progress", {
    volume_label: "VOL-1",
    seal_code: "L-0098",
    package_count: 1,
    packing_lines: itens.docs.map((item) => ({ order_item_id: item.id, qty_packed: Number(item.get("picked_qty")), status: "confirmed" })),
  });
  return { packTaskId, shipmentId: String(embalado.shipment_id) };
}

const momento = (tipo: string, data: string, hora: string, extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

/** O envio como a callable o faz: a solicitação pela transação do envio. */
function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cliente, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente),
  });
}

/**
 * A Necton pelo caminho real, até o evento: salva pela cliente, enviada (a
 * solicitação com os três itens), aprovada pela coordenação sem opção (o
 * gancho confirma), separada e embalada (o gancho grava o que foi) e, com
 * `entregue`, entregue (o gancho a leva ao evento). Sem `entregue`, a
 * remessa só sai: o pedido fica EXPEDIDO e a edição, separada.
 */
async function edicaoNoEvento({ entregue = true }: { entregue?: boolean } = {}) {
  const criada = await saveEventEditionTransaction(
    db,
    {
      ...entradaDoSalvar({
        idempotency_key: "necton-retorno-0001",
        name: "B2B Conference Necton",
        patch: {
          label: "2027",
          onde: { local: "Hotel Unique" },
          cronograma: [
            momento("coleta_no_cliente", "2027-01-28", "05:00"),
            momento("entrega_no_local", "2027-01-28", "08:30"),
            momento("evento", "2027-01-28", "09:00", { ate: "18:00" }),
            momento("retorno_ao_estoque", "2027-01-30", "09:00"),
          ],
          itens: PRODUTOS.map((produto, indice) => ({
            sku_code: produto.sku,
            client_item_code: produto.codigo,
            product_name: produto.nome,
            quantity: [1000, 700, 300][indice],
          })),
          coleta: { quantidade: 2190 },
        },
      }),
      customer_code: BTG,
    },
    cliente,
  );
  const enviada = await enviar(criada.id, "enviar-retorno-0001");
  const aprovada = (await decideCustomerRequestTransaction(
    db,
    { request_id: String(enviada.request_id), action: "approve", expected_status: "open", idempotency_key: "aprovar-retorno-0001" },
    coordenacao,
  )) as Record<string, unknown>;
  const orderId = String(aprovada.order_id);
  const { shipmentId } = await separarEEmbalar(orderId, String(aprovada.pick_task_id));
  await avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" });
  if (entregue) {
    await avancar(`shipping:${shipmentId}`, "dispatched", { proof_reference: "Recebido na doca do hotel", delivery_notes: "Recebido pelo cliente." });
  }
  const edicao = await gravada(criada.id);
  const pedido = edicao.pedido as Record<string, unknown>;
  assert.equal(edicao.status, entregue ? "no_evento" : "separado");
  assert.deepEqual((edicao.itens as Array<Record<string, unknown>>).map((item) => item.foi), [1000, 700, 300]);
  return { id: criada.id, requestId: String(enviada.request_id), orderId, orderNumber: String(pedido.order_number), shipmentId };
}

/** A entrada certa da Necton: 996 + 2, 699 + 1 (a alça quebrada), 299 + 0 e 1.930 da coleta. */
function entradaDaNecton(id: string, chave: string): Record<string, unknown> {
  return {
    edition_id: id,
    chegou_em: CHEGOU,
    itens: [
      { sku_code: POLO, client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2 },
      { sku_code: SACOLA, client_item_code: "J.0149.003", voltou: 699, avariadas: 1, observacao: "alça quebrada" },
      { sku_code: CANECA, client_item_code: "B.0412.001", voltou: 299, avariadas: 0 },
    ],
    coleta: { voltou: 1930 },
    idempotency_key: chave,
  };
}

/** O retorno como a callable o faz: a entrada validada, com o rótulo da observação, por quem opera. */
async function retornar(raw: Record<string, unknown>) {
  return receiveEventReturnTransaction(db, entradaDe(ReceberRetornoSchema, raw, ROTULOS_DO_RETORNO), armazem);
}

/** Os saldos de cada SKU por local. */
async function saldos() {
  const snapshot = await db.collection("stock_balances").get();
  const porSku: Record<string, Record<string, number>> = {};
  for (const saldo of snapshot.docs) {
    const sku = String(saldo.get("sku_code"));
    porSku[sku] = { ...(porSku[sku] ?? {}), [String(saldo.get("location_id"))]: Number(saldo.get("qty_on_hand")) };
  }
  return porSku;
}

async function movimentosDoRetorno() {
  return (await db.collection("movements").where("source", "==", "functions_event_return").get()).docs.map((documento) => documento.data());
}

/** O retrato do que o retorno grava: para conferir que a recusa não gravou nada. */
async function retrato(id: string) {
  return {
    edicao: await gravada(id),
    saldos: await saldos(),
    movimentos: await quantos("movements"),
    guardas: await quantos("putaway_tasks"),
    devolucoes: await quantos("returns"),
    eventos: await quantos("events"),
  };
}

describe("o retorno da edição do evento ao estoque", () => {
  it("1. o retorno da Necton: a ENTRADA na EXPEDICAO, a guarda de volta à origem, a edição retornada e o evento", async () => {
    const { id, requestId, orderId, orderNumber } = await edicaoNoEvento();
    const antes = await gravada(id);
    const compromisso = eventReservationRef(db, requestId, POLO);
    const fora = await compromisso.get();
    assert.deepEqual([fora.get("status"), fora.get("outstanding_qty"), fora.get("physical_qty")], ["dispatched", 1000, 0]);

    const resultado = await retornar(entradaDaNecton(id, "retorno-0001"));
    assert.equal(resultado.ok, true);
    assert.equal(resultado.edition_id, id);
    assert.equal(resultado.status, "retornado");
    const conferido = await compromisso.get();
    assert.deepEqual([
      conferido.get("outstanding_qty"), conferido.get("pending_putaway_qty"),
      conferido.get("pending_disposition_qty"), conferido.get("written_off_qty"), conferido.get("returns"),
    ], [0, 996, 2, 2, [{ date: "2027-01-30", quantity: 996 }]]);
    assert.deepEqual([resultado.itens, resultado.voltaram, resultado.avariadas, resultado.nao_voltaram], [3, 1994, 3, 3]);
    assert.deepEqual(resultado.coleta, { voltou: 1930, distribuidos: 260 });
    assert.deepEqual(
      resultado.guardas.map((guarda) => [guarda.sku_code, guarda.quantity, guarda.destination]),
      [[POLO, 996, "A-01"], [SACOLA, 699, "A-02"], [CANECA, 299, "A-01"]],
    );

    const porSku = await saldos();
    assert.deepEqual(porSku[POLO], { "A-01": 0, "A-02": 0, EXPEDICAO: 996 });
    assert.deepEqual(porSku[SACOLA], { "A-02": 0, EXPEDICAO: 699 });
    assert.deepEqual(porSku[CANECA], { "A-01": 0, EXPEDICAO: 299 });
    const portal = (await db.collection("client_inventory").doc(clientScopedInventoryId(BTG, POLO)).get()).data() ?? {};
    assert.deepEqual([portal.qty_on_hand, portal.qty_available, portal.qty_receiving, portal.product_name], [996, 0, 0, "Polo Masculino Piquet Arpoador"]);

    const movimentos = await movimentosDoRetorno();
    assert.equal(movimentos.length, 3);
    for (const movimento of movimentos) {
      assert.equal(movimento.tipo_mov, "ENTRADA");
      assert.equal(movimento.location_id, "EXPEDICAO");
      assert.equal(movimento.occurred_at, CHEGOU);
      assert.equal(movimento.edition_id, id);
      assert.equal(movimento.order_id, orderId);
      assert.equal(movimento.order_number, orderNumber);
      assert.equal(movimento.movement_kind, "event_return_in");
      assert.equal(billingMovementDirection(movimento, { snapshot: false }), null);
    }

    const guardas = (await db.collection("putaway_tasks").where("event_edition_id", "==", id).get()).docs.map((documento) => documento.data());
    assert.deepEqual(
      guardas.map((guarda) => [guarda.sku_code, guarda.status, guarda.source_location_id, guarda.destination_location_id, guarda.quantity, guarda.source]).sort(),
      [
        [POLO, "planned", "EXPEDICAO", "A-01", 996, "functions_event_return"],
        [SACOLA, "planned", "EXPEDICAO", "A-02", 699, "functions_event_return"],
        [CANECA, "planned", "EXPEDICAO", "A-01", 299, "functions_event_return"],
      ].sort(),
    );
    assert.equal(guardas.find((guarda) => guarda.sku_code === POLO)?.title, "Guardar Polo Masculino Piquet Arpoador · G");

    const depois = await gravada(id);
    assert.equal(depois.status, "retornado");
    assert.equal(depois.edicao, Number(antes.edicao) + 1);
    assert.deepEqual(
      (depois.itens as Array<Record<string, unknown>>).map((item) => [item.foi, item.voltou, item.avariadas, item.nao_voltaram, item.observacao]),
      [[1000, 996, 2, 2, null], [700, 699, 1, 0, "alça quebrada"], [300, 299, 0, 1, null]],
    );
    assert.deepEqual(depois.coleta, { ...(antes.coleta as Record<string, unknown>), voltou: 1930, distribuidos: 260 });
    const retorno = depois.retorno as Record<string, unknown>;
    assert.equal(retorno.chegou_em, CHEGOU);
    assert.equal((retorno.registrado_por as Record<string, unknown>).uid, "wms-1");
    assert.equal(retorno.return_id, resultado.return_id);
    const cronograma = depois.cronograma as Array<Record<string, unknown>>;
    const momentoDoRetorno = cronograma.find((gravado) => gravado.tipo === "retorno_ao_estoque")!;
    const idDoMomento = (antes.cronograma as Array<Record<string, unknown>>).find((gravado) => gravado.tipo === "retorno_ao_estoque")!.id;
    assert.equal(momentoDoRetorno.id, idDoMomento);
    const feito = momentoDoRetorno.feito as Record<string, unknown>;
    assert.deepEqual([feito.inicio, feito.fim, feito.origem, (feito.registrado_por as Record<string, unknown>).uid], [CHEGOU, null, "retorno", "wms-1"]);
    // O pedido fica como a entrega o deixou.
    assert.equal((await db.collection("orders").doc(orderId).get()).get("status"), "ENTREGUE");

    const eventos = (await db.collection("events").where("type", "==", "evento.retorno_registrado").get()).docs.map((documento) => documento.data());
    assert.equal(eventos.length, 1);
    assert.deepEqual(eventos[0]!.payload, { edition_id: id, return_id: resultado.return_id, itens: 3, voltaram: 1994, avariadas: 3, nao_voltaram: 3 });
  });

  it("2. a mesma chave devolve o mesmo; outra chave recusa 'O retorno desta edição já foi registrado.' e os movimentos continuam três", async () => {
    const { id } = await edicaoNoEvento();
    const primeiro = await retornar(entradaDaNecton(id, "retorno-0002"));
    const repetido = await retornar(entradaDaNecton(id, "retorno-0002"));
    assert.deepEqual(repetido, primeiro);
    await recusa(retornar(entradaDaNecton(id, "retorno-0003")), "failed-precondition", "O retorno desta edição já foi registrado.");
    await recusa(
      retornar({ ...entradaDaNecton(id, "retorno-0002"), observacao: "outra" }),
      "already-exists",
      "A chave de idempotência já foi usada com outro conteúdo.",
    );
    assert.equal((await movimentosDoRetorno()).length, 3);
  });

  it("3. com o pedido EXPEDIDO (a edição posta em no_evento à mão) recusa 'O pedido ainda não foi entregue.' e nada muda", async () => {
    const { id, orderId } = await edicaoNoEvento({ entregue: false });
    assert.equal((await db.collection("orders").doc(orderId).get()).get("status"), "EXPEDIDO");
    await db.collection(EDICOES_COLLECTION).doc(id).update({ status: "no_evento" });
    const antes = await retrato(id);
    await recusa(retornar(entradaDaNecton(id, "retorno-0004")), "failed-precondition", "O pedido ainda não foi entregue.");
    assert.deepEqual(await retrato(id), antes);
  });

  it("4. a linha que falta e a que passa do que foi recusam dizendo o item", async () => {
    const { id } = await edicaoNoEvento();
    const antes = await retrato(id);
    const entrada = entradaDaNecton(id, "retorno-0005");
    const itens = entrada.itens as Array<Record<string, unknown>>;
    await recusa(retornar({ ...entrada, itens: itens.slice(0, 2) }), "failed-precondition", "Falta a linha do retorno de Caneca Necton");
    await recusa(
      retornar({ ...entrada, itens: [{ ...itens[0], voltou: 999 }, ...itens.slice(1)] }),
      "failed-precondition",
      "Polo Masculino Piquet Arpoador · G: voltou e avariadas passam do que foi (1000)",
    );
    assert.deepEqual(await retrato(id), antes);
  });

  it("5. a observação de 121 caracteres e a coleta sem o que voltou recusam dizendo o campo", async () => {
    const { id } = await edicaoNoEvento();
    const antes = await retrato(id);
    const entrada = entradaDaNecton(id, "retorno-0006");
    const itens = entrada.itens as Array<Record<string, unknown>>;
    await recusa(
      retornar({ ...entrada, itens: [{ ...itens[0], observacao: "x".repeat(121) }, ...itens.slice(1)] }),
      "invalid-argument",
      "A observação de A.01.0809.002 passa de 120 caracteres",
    );
    const { coleta: _coleta, ...semColeta } = entrada;
    await recusa(retornar(semColeta), "failed-precondition", "Informe o que voltou da coleta");
    assert.deepEqual(await retrato(id), antes);
  });

  it("6. a edição só com coleta, sem pedido, registra a coleta e vira retornado sem movimento nem devolução, mesmo com o estoque congelado", async () => {
    const criada = await saveEventEditionTransaction(
      db,
      {
        ...entradaDoSalvar({
          idempotency_key: "feira-retorno-0001",
          name: "Feira de Uniformes",
          patch: {
            onde: { local: "Expo Center Norte" },
            coleta: { quantidade: 300 },
            cronograma: [
              momento("coleta_no_cliente", "2027-01-27", "07:00"),
              momento("evento", "2027-01-28", "10:00", { ate: "18:00" }),
              momento("retorno_ao_estoque", "2027-01-30", "09:00"),
            ],
          },
        }),
        customer_code: BTG,
      },
      cliente,
    );
    await enviar(criada.id, "enviar-feira-0001");
    await confirmEventEditionTransaction(
      db,
      entradaDe(ConfirmarEdicaoSchema, { id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-feira-0001" }, ROTULOS_DA_CONFIRMACAO),
      coordenacao,
    );
    const evento = (await gravada(criada.id)).cronograma as Array<Record<string, unknown>>;
    const momentoDoEvento = String(evento.find((gravado) => gravado.tipo === "evento")!.id);
    await registerEventMomentTransaction(
      db,
      entradaDe(RegistrarMomentoSchema, { edition_id: criada.id, momento_id: momentoDoEvento, inicio: "2027-01-28T13:00:00.000Z", idempotency_key: "registrar-feira-0001" }, ROTULOS_DO_REGISTRO),
      armazem,
    );
    assert.equal((await gravada(criada.id)).status, "no_evento");
    await db.collection("system_controls").doc("inventory").set({ movements_frozen: true });
    const movimentosAntes = await quantos("movements");

    const resultado = await retornar({ edition_id: criada.id, chegou_em: CHEGOU, itens: [], coleta: { voltou: 280 }, idempotency_key: "retorno-feira-0001" });
    assert.deepEqual([resultado.status, resultado.itens, resultado.voltaram, resultado.return_id], ["retornado", 0, 0, null]);
    assert.deepEqual(resultado.coleta, { voltou: 280, distribuidos: 20 });
    assert.deepEqual(resultado.guardas, []);
    const depois = await gravada(criada.id);
    assert.equal(depois.status, "retornado");
    assert.deepEqual([(depois.coleta as Record<string, unknown>).voltou, (depois.coleta as Record<string, unknown>).distribuidos], [280, 20]);
    assert.equal(await quantos("movements"), movimentosAntes);
    assert.equal(await quantos("returns"), 0);
    assert.equal(await quantos("putaway_tasks"), 0);
  });

  it("7. a guarda de volta é a de sempre, e a prateleira que saiu do cadastro deixa a guarda sem destino", async () => {
    const { id, requestId } = await edicaoNoEvento();
    // A A-02 não recebe mais guarda: a sacola, que saiu só dela, volta sem destino.
    await db.collection("warehouse_positions").doc("A-02").update({ status: "blocked" });
    const resultado = await retornar(entradaDaNecton(id, "retorno-0007"));
    const polo = resultado.guardas.find((guarda) => guarda.sku_code === POLO)!;
    const sacola = resultado.guardas.find((guarda) => guarda.sku_code === SACOLA)!;
    assert.equal(polo.destination, "A-01");
    assert.equal(sacola.destination, null);
    const guardaDaSacola = (await db.collection("putaway_tasks").doc(sacola.putaway_task_id).get()).data() ?? {};
    assert.equal("destination_location_id" in guardaDaSacola, false);
    assert.equal("location_id" in guardaDaSacola, false);

    const guardada = await avancar(`putaway:${polo.putaway_task_id}`, "planned", {
      source_location_id: "EXPEDICAO",
      destination_location_id: "A-01",
      location_id: "A-01",
      quantity: 996,
    });
    assert.equal(guardada.status, "completed");
    assert.equal((await eventReservationRef(db, requestId, POLO).get()).get("pending_putaway_qty"), 0);
    const porSku = await saldos();
    assert.equal(porSku[POLO]!["A-01"], 996);
    assert.equal(porSku[POLO]!.EXPEDICAO, 0);
    const portal = (await db.collection("client_inventory").doc(clientScopedInventoryId(BTG, POLO)).get()).data() ?? {};
    assert.equal(portal.qty_available, 996);
  });

  it("8. o estoque congelado não grava nada", async () => {
    const { id } = await edicaoNoEvento();
    await db.collection("system_controls").doc("inventory").set({ movements_frozen: true });
    const antes = await retrato(id);
    await recusa(
      retornar(entradaDaNecton(id, "retorno-0008")),
      "failed-precondition",
      "Movimentações de estoque estão temporariamente bloqueadas para reconciliação.",
    );
    assert.deepEqual(await retrato(id), antes);
  });

  it("9. as 3 avariadas nascem como devolução para triagem, com a referência da edição e do pedido, e a edição guarda o return_id", async () => {
    const { id, orderNumber } = await edicaoNoEvento();
    const resultado = await retornar({ ...entradaDaNecton(id, "retorno-0009"), observacao: "Voltou no caminhão da Dutelog" });
    assert.ok(resultado.return_id);

    const devolucoes = (await db.collection("returns").get()).docs;
    assert.equal(devolucoes.length, 1);
    const devolucao = devolucoes[0]!.data();
    assert.equal(devolucoes[0]!.id, resultado.return_id);
    assert.deepEqual(
      [devolucao.customer_code, devolucao.source, devolucao.reference, devolucao.notes, devolucao.status, devolucao.item_count, devolucao.qty_total, devolucao.qty_pending_disposition, devolucao.received_at],
      [BTG, "retorno_do_evento", `Evento B2B Conference Necton · 2027 · ${orderNumber}`, "Voltou no caminhão da Dutelog", "received", 2, 3, 3, CHEGOU],
    );
    const itens = (await db.collection("return_items").where("return_id", "==", resultado.return_id).get()).docs.map((documento) => documento.data());
    assert.deepEqual(
      itens
        .sort((a, b) => Number(a.line_number) - Number(b.line_number))
        .map((item) => [item.line_number, item.sku_code, item.client_item_code, item.product_name, item.quantity, item.condition, item.notes, item.status, item.disposition, item.received_at]),
      [
        [1, POLO, "A.01.0809.002", "Polo Masculino Piquet Arpoador", 2, "damaged_return", null, "pending_disposition", "pending", CHEGOU],
        [2, SACOLA, "J.0149.003", "Sacola Quadrada BTG", 1, "damaged_return", "alça quebrada", "pending_disposition", "pending", CHEGOU],
      ],
    );

    const recebidas = (await db.collection("events").where("type", "==", "return.received").get()).docs.map((documento) => documento.data());
    assert.equal(recebidas.length, 1);
    assert.equal(recebidas[0]!.entity_id, resultado.return_id);
    assert.equal(recebidas[0]!.title, "Devolução recebida para triagem");
    assert.equal(((await gravada(id)).retorno as Record<string, unknown>).return_id, resultado.return_id);
    const registrado = (await db.collection("events").where("type", "==", "evento.retorno_registrado").get()).docs[0]!.data();
    assert.equal((registrado.payload as Record<string, unknown>).return_id, resultado.return_id);
    assert.ok(resultado.events.some((evento) => evento.type === "return.received"));
  });

  it("a triagem repõe apenas as recuperadas e mantém a baixa das descartadas", async () => {
    const { id, requestId } = await edicaoNoEvento();
    const recebido = await retornar(entradaDaNecton(id, "triagem-periodo"));
    const linhas = await db.collection("return_items").where("return_id", "==", recebido.return_id).get();
    for (const linha of linhas.docs) {
      const recuperar = linha.get("sku_code") === POLO;
      await setReturnDispositionTransaction(db, {
        return_item_id: linha.id, disposition: recuperar ? "available" : "discard",
        ...(recuperar ? { location_id: "A-01" } : { notes: "Descarte conferido." }),
        idempotency_key: "triagem-periodo",
      }, armazem);
    }
    const recuperada = await eventReservationRef(db, requestId, POLO).get();
    assert.equal(recuperada.get("pending_disposition_qty"), 0);
    assert.equal(recuperada.get("written_off_qty"), 2);
    assert.deepEqual(recuperada.get("returns"), [{ date: "2027-01-30", quantity: 996 }, { date: "2027-01-30", quantity: 2 }]);
    const descartada = await eventReservationRef(db, requestId, SACOLA).get();
    assert.equal(descartada.get("written_off_qty"), 1);
    assert.equal(descartada.get("pending_disposition_qty"), 0);
    assert.deepEqual(descartada.get("returns"), [{ date: "2027-01-30", quantity: 699 }]);
  });

  it("10. a devolução tem os campos da devolução de sempre (paridade com createReturnReceiptTransaction)", async () => {
    const { id } = await edicaoNoEvento();
    const resultado = await retornar(entradaDaNecton(id, "retorno-0010"));
    await db.collection("skus").doc(POLO).set({ sku_code: POLO, cod_btg: POLO, cod_cliente: "A.01.0809.002", customer_code: BTG });
    const avulsa = await createReturnReceiptTransaction(
      db,
      {
        customer_code: BTG,
        source: "cliente",
        reference: "NF 123",
        notes: "Devolução do cliente",
        idempotency_key: "devolucao-avulsa-0001",
        items: [{ sku_code: POLO, client_item_code: "A.01.0809.002", product_name: "Polo Masculino Piquet Arpoador", quantity: 1, unit_cost: 40, notes: "furo" }],
      },
      armazem,
    );
    const chaves = async (colecao: string, campo: string, valor: unknown) =>
      new Set((await db.collection(colecao).where(campo, "==", valor).get()).docs.flatMap((documento) => Object.keys(documento.data())));
    const retorno = await db.collection("returns").doc(String(resultado.return_id)).get();
    assert.equal(retorno.get("stock_id"), "store");
    assert.equal(retorno.get("stock_name"), "STORE");
    const doEvento = await chaves("returns", "id", resultado.return_id);
    const daAvulsa = await chaves("returns", "id", avulsa.return_id);
    assert.deepEqual([...daAvulsa].filter((chave) => !doEvento.has(chave)), []);
    const itensDoEvento = await chaves("return_items", "return_id", resultado.return_id);
    const itensDaAvulsa = await chaves("return_items", "return_id", avulsa.return_id);
    assert.deepEqual([...itensDaAvulsa].filter((chave) => chave !== "unit_cost" && !itensDoEvento.has(chave)), []);
    const eventoDe = async (returnId: unknown) =>
      (await db.collection("events").where("entity_id", "==", returnId).get()).docs.map((documento) => documento.data()).find((evento) => evento.type === "return.received")!;
    const payloadDoEvento = new Set(Object.keys(await eventoDe(resultado.return_id).then((evento) => evento.payload as Record<string, unknown>)));
    const payloadDaAvulsa = Object.keys((await eventoDe(avulsa.return_id)).payload as Record<string, unknown>);
    assert.deepEqual(payloadDaAvulsa.filter((chave) => !payloadDoEvento.has(chave)), []);
  });

  async function prepararDevolucao() {
    const fixture = await edicaoNoEvento();
    await db.collection(EDICOES_COLLECTION).doc(fixture.id).update({ "pedido.adotado_em": CHEGOU });
    for (const produto of PRODUTOS) await db.collection("skus").doc(produto.sku).set({ sku_code: produto.sku, cod_btg: produto.sku, cod_cliente: produto.codigo, customer_code: BTG });
    const recebidaEm = "2027-01-30T12:29:41.321Z";
    const criada = await createReturnReceiptTransaction(db, {
      customer_code: BTG, source: "cliente", received_at: recebidaEm, idempotency_key: "retorno-antes-da-adocao",
      items: PRODUTOS.map((p, i) => ({ sku_code: p.sku, client_item_code: p.codigo, product_name: p.nome, quantity: [996, 699, 299][i]! })),
    }, armazem);
    const returnId = String(criada.return_id);
    const entrada = { ...entradaDaNecton(fixture.id, "retorno-historico"), sem_estoque: { return_id: returnId } };
    return { ...fixture, entrada, returnId, recebidaEm };
  }

  it("liga a devolução manual com 1.994 boas sem referência, usa a chegada original, grava 3 avariadas e 3 ausentes sem alterar a fonte nem o estoque", async () => {
    const { id, entrada, returnId, recebidaEm } = await prepararDevolucao();
    await db.collection("system_controls").doc("inventory").set({ movements_frozen: true });
    const colecoes = ["stock_balances", "movements", "putaway_tasks", "client_inventory", "skus", "returns", "return_items", "orders"];
    const retratoDasFontes = () => Promise.all(colecoes.map(async (nome) => (await db.collection(nome).get()).docs.map((d) => [d.id, d.data()])));
    const antes = await retratoDasFontes();
    const resultado = await retornar(entrada);
    assert.deepEqual(await retornar(entrada), resultado);
    assert.deepEqual([resultado.voltaram, resultado.avariadas, resultado.nao_voltaram], [1994, 3, 3]);
    assert.deepEqual(resultado.guardas, []);
    assert.equal(resultado.return_id, returnId);
    assert.deepEqual(await retratoDasFontes(), antes);
    const edicao = await gravada(id);
    assert.equal(edicao.status, "retornado");
    assert.equal(edicao.retorno.sem_estoque, true);
    assert.equal(edicao.retorno.chegou_em, recebidaEm);
    assert.notEqual(edicao.retorno.registrado_em, recebidaEm);
    const eventos = await db.collection("events").where("type", "==", "evento.retorno_registrado").get();
    assert.equal(eventos.size, 1);
    assert.equal(eventos.docs[0]!.data().payload.return_id, returnId);
  });

  it("recusa vincular sem adoção, outra empresa, outro pedido, uma devolução ausente ou quantidades incompatíveis por SKU", async () => {
    const { id, entrada, returnId } = await prepararDevolucao();
    const edicao = db.collection(EDICOES_COLLECTION).doc(id);
    const fonte = db.collection("returns").doc(returnId);
    await edicao.update({ "pedido.adotado_em": null });
    await recusa(retornar(entrada), "failed-precondition", "Sem mexer no estoque só numa edição que adotou o pedido.");
    await edicao.update({ "pedido.adotado_em": CHEGOU });
    await recusa(retornar({ ...entrada, sem_estoque: { return_id: "ret_ausente" } }), "failed-precondition", "A devolução não foi encontrada em Devoluções.");
    await fonte.update({ customer_code: "OUTRA" });
    await recusa(retornar(entrada), "failed-precondition", "A devolução é de outro cliente.");
    await fonte.update({ customer_code: BTG, reference: "PED-9983 · outro pedido" });
    await recusa(retornar(entrada), "failed-precondition", "A devolução é de outro pedido.");
    await fonte.update({ reference: null, qty_total: 1993 });
    await recusa(retornar(entrada), "failed-precondition", "As quantidades da edição não conferem com a devolução registrada.");
    await fonte.update({ qty_total: 1994 });
    const items = (await db.collection("return_items").where("return_id", "==", returnId).get()).docs;
    const polo = items.find((item) => item.get("sku_code") === POLO)!;
    const sacola = items.find((item) => item.get("sku_code") === SACOLA)!;
    await polo.ref.update({ quantity: 995 });
    await sacola.ref.update({ quantity: 700 });
    await recusa(retornar(entrada), "failed-precondition", `A quantidade de ${POLO} não confere com a devolução registrada.`);
    await polo.ref.update({ quantity: 996, disposition: "damaged" });
    await sacola.ref.update({ quantity: 699 });
    await recusa(retornar(entrada), "failed-precondition", `A quantidade de ${POLO} não confere com a devolução registrada.`);
    assert.equal((await gravada(id)).status, "no_evento");
    assert.equal((await movimentosDoRetorno()).length, 0);
  });

  it("pedido com número SOL e solicitação renumerada aceita o PED dela e recusa números ou IDs conflitantes", async () => {
    const { id, orderId, entrada, returnId } = await prepararDevolucao();
    await db.collection(EDICOES_COLLECTION).doc(id).update({ "pedido.order_number": "SOL-A1234567", "pedido.request_number": "PED-0042" });
    await db.collection("orders").doc(orderId).update({ order_number: "SOL-A1234567", num_pedido: "SOL-A1234567" });
    const fonte = db.collection("returns").doc(returnId);
    for (const reference of ["PED-0042 e PED-9999", "SOL-B7654321"]) {
      await fonte.update({ reference });
      await recusa(retornar(entrada), "failed-precondition", "A devolução é de outro pedido.");
    }
    await fonte.update({ reference: "PED-0042", order_id: "ord_outro" });
    await recusa(retornar(entrada), "failed-precondition", "A devolução é de outro pedido.");
    await fonte.update({ order_id: orderId, order_number: "SOL-A1234567" });
    assert.equal((await retornar(entrada)).return_id, returnId);
  });

  it("fonte antiga sem linhas confere pelo total recebido, incluindo as avariadas quando presentes", async () => {
    const { id, entrada, returnId, orderId, orderNumber } = await prepararDevolucao();
    const docs = (await db.collection("return_items").where("return_id", "==", returnId).get()).docs;
    await Promise.all(docs.map((d) => d.ref.delete()));
    const fonte = db.collection("returns").doc(returnId);
    await fonte.update({ qty_total: 1997, order_id: "ord_outro" });
    await recusa(retornar(entrada), "failed-precondition", "A devolução é de outro pedido.");
    await fonte.update({ order_id: orderId, reference: `${orderNumber} · retorno do evento`, qty_total: 1998 });
    await recusa(retornar(entrada), "failed-precondition", "As quantidades da edição não conferem com a devolução registrada.");
    await fonte.update({ qty_total: 1997 });
    assert.equal((await retornar(entrada)).return_id, returnId);
    assert.equal((await gravada(id)).retorno.sem_estoque, true);
  });

  it("quando o operador escolhe o retorno comum numa edição adotada, conserva ENTRADA e guarda", async () => {
    const { id } = await edicaoNoEvento();
    await db.collection(EDICOES_COLLECTION).doc(id).update({ "pedido.adotado_em": CHEGOU });
    const resultado = await retornar(entradaDaNecton(id, "retorno-comum-adotado"));
    assert.equal(resultado.guardas.length, 3);
    assert.equal((await movimentosDoRetorno()).length, 3);
    assert.equal((await gravada(id)).retorno.sem_estoque, false);
  });

  it("só uma edição pode referenciar a mesma devolução mesmo com duas confirmações concorrentes", async () => {
    const { id, entrada } = await prepararDevolucao();
    const outra = db.collection(EDICOES_COLLECTION).doc("ced_0000000000001234");
    await outra.set({ ...await gravada(id), id: outra.id });
    const resultados = await Promise.allSettled([retornar(entrada), retornar({ ...entrada, edition_id: outra.id })]);
    assert.equal(resultados.filter((r) => r.status === "fulfilled").length, 1);
    const recusado = resultados.find((r) => r.status === "rejected");
    assert.match(String(recusado?.reason), /A devolução já está ligada a uma edição/);
    assert.equal((await movimentosDoRetorno()).length, 0);
  });

  it("11. sem avariadas não nasce devolução e return_id é null", async () => {
    const { id } = await edicaoNoEvento();
    const entrada = entradaDaNecton(id, "retorno-0011");
    const itens = (entrada.itens as Array<Record<string, unknown>>).map((linha) => ({ ...linha, avariadas: 0 }));
    const resultado = await retornar({ ...entrada, itens });
    assert.equal(resultado.return_id, null);
    assert.equal(resultado.avariadas, 0);
    assert.equal(await quantos("returns"), 0);
    assert.equal(await quantos("return_items"), 0);
    assert.equal(((await gravada(id)).retorno as Record<string, unknown>).return_id, null);
  });
});
