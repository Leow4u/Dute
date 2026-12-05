import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import {
  advanceWarehouseTaskTransaction,
  clientScopedInventoryId,
  createCustomerRequestTransaction,
  createReturnReceiptTransaction,
  decideCustomerRequestTransaction,
} from "../operations.js";
import { adoptOrderIntoEditionTransaction } from "./adocao.js";
import { attachEventPhotoTransaction, type BucketDosEventos } from "./arquivos.js";
import { entradaDe, entradaDoSalvar, viewDaEdicao } from "./edicao.js";
import { EDICOES_COLLECTION, PRECOS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { registerEventMomentTransaction } from "./momentos.js";
import { closeEventEditionTransaction, setEventEditionPriceTransaction } from "./preco.js";
import { ROTULOS_DO_RETORNO, ReceberRetornoSchema, receiveEventReturnTransaction } from "./retorno.js";

const PROJECT_ID = "demo-dute-operations";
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
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-adocao-test");
  db = getFirestore(app);
});

after(async () => {
  await deleteApp(app);
});

const PRODUTOS = [
  {
    sku: POLO,
    codigo: "A.01.0809.002",
    nome: "Polo Masculino Piquet Arpoador",
    tamanho: "G",
    saldos: [
      ["A-01", 600],
      ["A-02", 400],
    ] as const,
  },
  { sku: SACOLA, codigo: "J.0149.003", nome: "Sacola Quadrada BTG", tamanho: "N1", saldos: [["A-02", 700]] as const },
  { sku: CANECA, codigo: "B.0412.001", nome: "Caneca Necton", tamanho: null, saldos: [["A-01", 300]] as const },
];

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("users").doc(cliente.uid).set(cliente);
  const position = (code: string, shelf: number) =>
    db
      .collection("warehouse_positions")
      .doc(code)
      .set({ code, aisle: "A", shelf, sequence: shelf, length_m: 1.8, depth_m: 0.75, height_m: 0.5, customer_code: BTG, status: "active" });
  const escritas: Promise<unknown>[] = [
    db.collection("customers").doc("BTG_Pactual").set({ code: BTG, customer_code: BTG, name: BTG, sku_prefix: "BTG", status: "active" }),
    position("A-01", 1),
    position("A-02", 2),
  ];
  for (const produto of PRODUTOS) {
    const total = produto.saldos.reduce((soma, [, quantidade]) => soma + quantidade, 0);
    escritas.push(
      db
        .collection("skus")
        .doc(produto.sku)
        .set({ customer_code: BTG, sku_code: produto.sku, cod_btg: produto.sku, cod_cliente: produto.codigo }),
      db
        .collection("client_inventory")
        .doc(clientScopedInventoryId(BTG, produto.sku))
        .set({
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

/** A separação e o packing passam pelas tarefas reais do pedido antigo. */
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
    seal_code: "88412",
    package_count: 1,
    packing_lines: itens.docs.map((item) => ({ order_item_id: item.id, qty_packed: Number(item.get("picked_qty")), status: "confirmed" })),
  });
  return { packTaskId, shipmentId: String(embalado.shipment_id) };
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

const momento = (tipo: string, data: string, hora: string, ate?: string) => ({ tipo, data, hora, ...(ate ? { ate } : {}) });
async function edicaoEnviada(chave = "primeira") {
  const criada = await saveEventEditionTransaction(
    db,
    {
      ...entradaDoSalvar({
        idempotency_key: `criar-edicao-${chave}`,
        name: `B2B Conference Necton ${chave}`,
        patch: {
          label: "2027",
          onde: { local: "Hotel Unique" },
          itens: [],
          coleta: { quantidade: 2190 },
          cronograma: [
            momento("coleta_no_cliente", "2027-01-28", "05:00"),
            momento("entrega_no_local", "2027-01-28", "08:30"),
            momento("montagem", "2027-01-28", "10:00", "19:00"),
            momento("evento", "2027-01-29", "08:00", "20:00"),
            momento("desmontagem", "2027-01-29", "20:00"),
            momento("retorno_ao_estoque", "2027-01-30", "09:00"),
          ],
        },
      }),
      customer_code: BTG,
    },
    cliente,
  );
  await sendEventEditionTransaction(
    db,
    { id: criada.id, expected_edicao: 1, idempotency_key: `enviar-edicao-${chave}`, customer_code: BTG },
    cliente,
  );
  assert.equal((await gravada(criada.id)).pedido, null);
  return criada.id;
}

const itensSolicitados = PRODUTOS.map((p, i) => ({
  sku_code: p.sku,
  client_item_code: p.codigo,
  product_name: p.nome,
  quantity: [1000, 700, 300][i],
}));
async function solicitar() {
  const criada = await createCustomerRequestTransaction(
    db,
    {
      type: "retirada",
      priority: "normal",
      destination: "Hotel Unique",
      customer_code: BTG,
      items: itensSolicitados,
      idempotency_key: "necton-24-11-simulada",
    },
    cliente,
  );
  return String(criada.id);
}
async function aprovar(request_id: string) {
  const result = (await decideCustomerRequestTransaction(
    db,
    { request_id, action: "approve", expected_status: "open", idempotency_key: "aprovar-necton-simulada" },
    coordenacao,
  )) as Record<string, unknown>;
  return { orderId: String(result.order_id), pickTaskId: String(result.pick_task_id) };
}
async function pedidoDoWms(entregar: boolean) {
  const requestId = await solicitar();
  const { orderId, pickTaskId } = await aprovar(requestId);
  const { shipmentId } = await separarEEmbalar(orderId, pickTaskId);
  if (entregar) {
    await avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" });
    await avancar(`shipping:${shipmentId}`, "dispatched", {
      proof_reference: "Recebido na doca do hotel",
      delivery_notes: "Entrega simulada recebida pelo cliente.",
    });
  }
  return { requestId, orderId };
}
function adotar(edition_id: string, request_id: string, idempotency_key = "adotar-necton-simulada") {
  return adoptOrderIntoEditionTransaction(db, { edition_id, request_id, idempotency_key }, coordenacao);
}

async function retratoDasColecoes(colecoes: string[]) {
  return Promise.all(
    colecoes.map(async (c) => {
      const docs = (await db.collection(c).get()).docs;
      return [c, docs.map((d) => ({ id: d.id, dados: d.data() }))];
    }),
  );
}
const estoqueEDevolucoes = [
  "stock_balances",
  "movements",
  "stock_reservations",
  "putaway_tasks",
  "client_inventory",
  "ops_aggregates",
  "products",
  "skus",
  "returns",
  "return_items",
];
const colecoesDaAdocao = [
  "customer_requests",
  "orders",
  "client_request_status",
  "client_order_tracking",
  EDICOES_COLLECTION,
  "events",
  "operational_operations",
];
async function eventosDaEdicao(id: string) {
  return (await db.collection("events").where("entity_id", "==", id).get()).docs.map((d) => d.data());
}
const bucket: BucketDosEventos = { conferir: async () => ({ contentType: "image/jpeg", size: 1200, generation: "1" }), apagar: async () => {} };

describe("a adoção do pedido existente", () => {
  it("uma edição não adota solicitação ou pedido de outro estoque do mesmo cliente", async () => {
    const edicao = await edicaoEnviada();
    const solicitacao = await solicitar();
    const ref = db.collection("customer_requests").doc(solicitacao);
    await ref.update({ stock_id: "institucional" });
    await assert.rejects(adotar(edicao, solicitacao), /solicitação é de outro estoque/);

    await ref.update({ stock_id: "store" });
    const { orderId } = await aprovar(solicitacao);
    await db.collection("orders").doc(orderId).update({ stock_id: "institucional" });
    await assert.rejects(adotar(edicao, solicitacao), /pedido é de outro estoque/);
    assert.equal((await ref.get()).get("event_edition_id"), undefined);
  });

  it("1. liga os quatro documentos e copia a separação sem mudar o estoque nem o status do pedido", async () => {
    const id = await edicaoEnviada();
    const { orderId, requestId } = await pedidoDoWms(false);
    const antes = await retratoDasColecoes(estoqueEDevolucoes);
    const resultado = await adotar(id, requestId);
    assert.deepEqual(
      resultado.events.map((e) => e.type),
      ["evento.pedido_adotado", "evento.edicao_confirmada", "evento.edicao_separada"],
    );
    for (const [colecao, docId] of [
      ["customer_requests", requestId],
      ["client_request_status", requestId],
      ["orders", orderId],
      ["client_order_tracking", orderId],
    ]) {
      assert.equal((await db.collection(colecao).doc(docId).get()).get("event_edition_id"), id);
    }
    const edicao = viewDaEdicao(id, await gravada(id));
    assert.deepEqual(
      [edicao.status, edicao.edicao, edicao.itens_total, edicao.pecas_total, edicao.separar_ate],
      ["separado", 3, 3, 2000, "2027-01-27"],
    );
    assert.deepEqual(
      edicao.itens.map((i) => i.foi),
      [1000, 700, 300],
    );
    assert.deepEqual([edicao.pedido?.lacre, edicao.pedido?.volumes_total, edicao.pedido?.volumes[0].itens[0].size], ["88412", 1, "G"]);
    assert.ok(edicao.confirmada_em && edicao.pedido?.adotado_em);
    assert.equal(edicao.pedido.adotado_por?.uid, coordenacao.uid);
    assert.equal("separar_ate" in edicao.pedido, false);
    assert.equal((await db.doc(`orders/${orderId}`).get()).get("status"), "EM_EXPEDICAO");
    assert.deepEqual(await retratoDasColecoes(estoqueEDevolucoes), antes);
  });
  it("2. o pedido aberto se liga sem inventar a saída; a aprovação de Pedidos confirma a edição", async () => {
    const id = await edicaoEnviada();
    const req = await solicitar();
    const resultado = await adotar(id, req);
    assert.deepEqual([resultado.status, resultado.order_id, resultado.events.map((e) => e.type)], ["enviado", null, ["evento.pedido_adotado"]]);
    const enviada = viewDaEdicao(id, await gravada(id));
    assert.equal(enviada.pedido?.request_id, req);
    assert.deepEqual(
      enviada.itens.map((i) => i.foi),
      [null, null, null],
    );
    const { orderId } = await aprovar(req);
    const confirmada = viewDaEdicao(id, await gravada(id));
    assert.deepEqual([confirmada.status, confirmada.pedido?.order_id, confirmada.separar_ate], ["confirmado", orderId, "2027-01-27"]);
    assert.equal(confirmada.pedido?.adotado_em, enviada.pedido?.adotado_em);
  });
  it("3. copia a entrega do pedido, o comprovante e o feito da entrega no local", async () => {
    const id = await edicaoEnviada();
    const { orderId, requestId } = await pedidoDoWms(true);
    const antes = await retratoDasColecoes(estoqueEDevolucoes);
    const r = await adotar(id, requestId);
    assert.deepEqual(
      r.events.map((e) => e.type),
      ["evento.pedido_adotado", "evento.edicao_confirmada", "evento.edicao_separada", "evento.edicao_no_evento"],
    );
    const edicao = viewDaEdicao(id, await gravada(id));
    const pedido = await db.doc(`orders/${orderId}`).get();
    const quando = pedido.get("delivered_at").toDate().toISOString();
    const feito = edicao.cronograma.find((m) => m.tipo === "entrega_no_local")?.feito;
    assert.deepEqual(
      [edicao.status, edicao.pedido?.entregue_em, edicao.pedido?.comprovante, feito?.origem, feito?.inicio, pedido.get("status")],
      ["no_evento", quando, "Recebido na doca do hotel", "pedido", quando, "ENTREGUE"],
    );
    assert.deepEqual(await retratoDasColecoes(estoqueEDevolucoes), antes);
  });
  it("4. recusa registros incompatíveis sem gravar vínculos, auditoria nem recibo", async () => {
    const id = await edicaoEnviada();
    const { orderId, requestId } = await pedidoDoWms(false);
    const edicao = db.collection(EDICOES_COLLECTION).doc(id);
    const req = db.collection("customer_requests").doc(requestId);
    const cronograma = (await edicao.get()).get("cronograma");
    const linha = (await db.collection("package_items").limit(1).get()).docs[0].ref;
    for (const [ref, campo, valor, motivo] of [
      [edicao, "status", "confirmado", "Só uma edição enviada adota um pedido."],
      [req, "customer_code", "Outro", "A solicitação é de outro cliente."],
      [req, "event_edition_id", "outra", "A solicitação já pertence a uma edição."],
      [req, "status", "cancelled", "A solicitação foi recusada ou cancelada."],
      [
        req,
        "items",
        [...itensSolicitados, { ...itensSolicitados[0], quantity: 1_000_000 }],
        "Confira os itens e as quantidades da solicitação.",
      ],
      [
        req,
        "items",
        Array.from({ length: 101 }, (_, i) => ({ ...itensSolicitados[0], sku_code: `teste-${i}` })),
        "Confira os itens e as quantidades da solicitação.",
      ],
      [
        edicao,
        "cronograma",
        cronograma.filter((m: { tipo: string }) => m.tipo !== "entrega_no_local"),
        "Informe a data e a hora da entrega no local",
      ],
      [db.doc(`orders/${orderId}`), "customer_code", "Outro", "Os registros do pedido são de outro cliente."],
      [db.doc(`client_order_tracking/${orderId}`), "event_edition_id", "outra", "O pedido ou a solicitação já pertence a uma edição."],
      [
        db.doc(`client_order_tracking/${orderId}`),
        "customer_request_id",
        "outra",
        "Confira o vínculo entre a solicitação, o pedido e a remessa.",
      ],
      [db.doc(`client_request_status/${requestId}`), "customer_code", "Outro", "Os registros do pedido são de outro cliente."],
      [linha, "qty_packed", 9999, "Confira os itens e as quantidades dos volumes do pedido."],
    ] as const) {
      const original = (await ref.get()).data()!;
      await ref.update({ [campo]: valor });
      const antes = await retratoDasColecoes(colecoesDaAdocao);
      await assert.rejects(adotar(id, requestId), { code: "failed-precondition", message: motivo });
      assert.deepEqual(await retratoDasColecoes(colecoesDaAdocao), antes);
      await ref.set(original);
    }
  });
  it("5. a mesma chave concorrente repete o resultado e a chave com conteúdo diferente recusa", async () => {
    const id = await edicaoEnviada();
    const { requestId } = await pedidoDoWms(false);
    const resultados = await Promise.all([adotar(id, requestId), adotar(id, requestId)]);
    assert.deepEqual(resultados[1], resultados[0]);
    await assert.rejects(adotar(id, "outro"), { code: "already-exists" });
    await assert.rejects(adotar(id, requestId, "nova-chave-0001"), { code: "failed-precondition", message: "A edição já tem pedido." });
    assert.equal((await eventosDaEdicao(id)).filter((e) => e.type === "evento.pedido_adotado").length, 1);
  });
  it("duas edições disputando a mesma solicitação deixam um só vínculo", async () => {
    const a = await edicaoEnviada("A"),
      b = await edicaoEnviada("B");
    const req = await solicitar();
    const resultados = await Promise.allSettled([adotar(a, req), adotar(b, req)]);
    assert.equal(resultados.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(resultados.find((r) => r.status === "rejected")?.reason.code, "failed-precondition");
    const vencedora = (await db.doc(`customer_requests/${req}`).get()).get("event_edition_id");
    assert.equal((await gravada(vencedora === a ? b : a)).pedido, null);
  });
  it("6. o pedido adotado também aceita o retorno convencional, que movimenta o estoque", async () => {
    const id = await edicaoEnviada();
    const { requestId } = await pedidoDoWms(true);
    await adotar(id, requestId);
    const raw = entradaDaNecton(id, "retorno-convencional");
    const r = await receiveEventReturnTransaction(db, entradaDe(ReceberRetornoSchema, raw, ROTULOS_DO_RETORNO), armazem);
    assert.equal(r.status, "retornado");
    assert.ok((await db.collection("movements").where("source", "==", "functions_event_return").get()).size > 0);
    assert.equal(
      (await closeEventEditionTransaction(db, { edition_id: id, idempotency_key: "fechar-convencional" }, coordenacao)).status,
      "fechado",
    );
  });
  it("7. a história simulada da Necton fecha pelo fluxo real sem alterar a devolução ou movimentar o estoque de novo", async () => {
    const id = await edicaoEnviada();
    const { requestId } = await pedidoDoWms(true);
    const existente = await createReturnReceiptTransaction(
      db,
      {
        customer_code: BTG,
        source: "cliente",
        reference: "recebimento simulado Necton",
        idempotency_key: "devolucao-necton-simulada",
        items: itensSolicitados.map((i, pos) => ({ ...i, quantity: [996, 699, 299][pos] })),
      },
      armazem,
    );
    const antes = await retratoDasColecoes(estoqueEDevolucoes);
    const adotada = await adotar(id, requestId);
    assert.equal(adotada.status, "no_evento");
    const momentos = viewDaEdicao(id, await gravada(id)).cronograma;
    const momentoId = (tipo: string) => momentos.find((m) => m.tipo === tipo)!.id;
    for (const [tipo, campo, quando] of [
      ["montagem", "inicio", "2027-01-28T13:00:00.000Z"],
      ["montagem", "fim", "2027-01-28T22:00:00.000Z"],
      ["evento", "inicio", "2027-01-29T11:00:00.000Z"],
      ["evento", "fim", "2027-01-29T23:00:00.000Z"],
      ["desmontagem", "inicio", "2027-01-29T23:00:00.000Z"],
    ]) {
      await registerEventMomentTransaction(
        db,
        { edition_id: id, momento_id: momentoId(tipo), [campo]: quando, idempotency_key: `simular-${tipo}-${campo}` },
        armazem,
      );
    }
    for (const [indice, tipo] of ["montagem", "evento", "desmontagem"].entries()) {
      await attachEventPhotoTransaction(
        db,
        { edition_id: id, momento_id: momentoId(tipo), arquivo: `ft_000000000000000${indice + 1}.jpg`, idempotency_key: `simular-foto-${tipo}` },
        armazem,
        bucket,
      );
    }
    const raw = { ...entradaDaNecton(id, "retorno-historico"), sem_estoque: { return_id: existente.return_id } };
    const r = await receiveEventReturnTransaction(db, entradaDe(ReceberRetornoSchema, raw, ROTULOS_DO_RETORNO), armazem);
    assert.equal(r.status, "retornado");
    await setEventEditionPriceTransaction(
      db,
      { edition_id: id, fechado_cents: 980000, fechado_observacao: null, idempotency_key: "preco-necton-simulada" },
      { ...coordenacao, role: "financeiro" },
      bucket,
    );
    await closeEventEditionTransaction(db, { edition_id: id, idempotency_key: "fechar-necton-simulada" }, coordenacao);
    const dados = await gravada(id);
    const edicao = viewDaEdicao(id, dados);
    assert.deepEqual(
      edicao.itens.map((i) => [i.foi, i.voltou, i.avariadas, i.nao_voltaram]),
      [
        [1000, 996, 2, 2],
        [700, 699, 1, 0],
        [300, 299, 0, 1],
      ],
    );
    assert.deepEqual(
      [edicao.status, edicao.coleta.distribuidos, dados.retorno.sem_estoque, edicao.retorno?.return_id, edicao.fotos.length],
      ["fechado", 260, true, existente.return_id, 3],
    );
    assert.equal((await db.collection(PRECOS_COLLECTION).doc(id).get()).get("fechado_cents"), 980000);
    assert.doesNotMatch(JSON.stringify(dados), /cents|R\$|CX-/);
    assert.equal(await quantos("returns"), 1);
    assert.equal((await db.collection("movements").where("source", "==", "functions_event_return").get()).size, 0);
    assert.deepEqual(await retratoDasColecoes(estoqueEDevolucoes), antes);
    const eventos = await eventosDaEdicao(id);
    const esperados = [
      "evento.edicao_salva",
      "evento.edicao_enviada",
      ...adotada.events.map((e) => e.type),
      ...Array<string>(5).fill("evento.momento_registrado"),
      ...Array<string>(3).fill("evento.foto_anexada"),
      "evento.retorno_registrado",
      "evento.preco_fechado",
      "evento.edicao_fechada",
    ];
    assert.deepEqual(eventos.map((e) => e.type).sort(), [...esperados].sort());
    const instante = (tipo: string) =>
      eventos
        .filter((e) => e.type === tipo)
        .map((e) => String(e.occurred_at))
        .sort();
    for (let i = 1; i < esperados.length; i++) {
      if (esperados[i - 1] !== esperados[i]) assert.ok(instante(esperados[i - 1]).at(-1)! <= instante(esperados[i])[0]);
    }
  });
});
