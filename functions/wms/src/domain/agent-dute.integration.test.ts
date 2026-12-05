import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore, type Firestore } from "firebase-admin/firestore";

import {
  documents,
  invoices,
  listOrders,
  movementSummary,
  orderDetails,
  recentHistory,
  nonOrderRequestStage,
  searchItems,
  stockSummary,
  type AgentScope,
} from "./agent-dute.js";

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const cliente: AgentScope = { customerCode: BTG, audience: "customer" };
let db: Firestore;
let app: ReturnType<typeof initializeApp>;

const at = (iso: string) => Timestamp.fromDate(new Date(iso));

async function seed() {
  const inventory = db.collection("client_inventory");
  await inventory.doc("polo-p").set({
    customer_code: BTG, sku_code: "S1", client_item_code: "A.01.0594.005.P", product_name: "POLO PIQUET MESCLA",
    size: "P", qty_on_hand: 96, qty_reserved: 10, qty_available: 86, estoque_minimo: 40,
  });
  await inventory.doc("polo-gg").set({
    customer_code: BTG, sku_code: "S2", client_item_code: "A.01.0594.005.GG", product_name: "POLO PIQUET MESCLA",
    size: "GG", qty_on_hand: 18, qty_reserved: 0, qty_available: 18, estoque_minimo: 40,
  });
  await inventory.doc("caneca").set({
    customer_code: BTG, sku_code: "S3", client_item_code: "C.0659.001.U", product_name: "Caneca térmica 500 ml",
    qty_on_hand: 0, qty_reserved: 0, qty_available: 0, client_archived: true,
  });
  await inventory.doc("outro").set({
    customer_code: "Outro", sku_code: "X1", product_name: "POLO PIQUET OUTRO CLIENTE", qty_on_hand: 999,
  });

  const status = db.collection("client_request_status");
  await status.doc("req-faria").set({
    customer_code: BTG, type: "retirada", title: "Abastecimento loja Faria Lima", status: "approved",
    operational_status: "separating", item_count: 2, quantity_total: 140,
    created_at: at("2026-09-30T12:00:00Z"), updated_at: at("2026-10-01T10:00:00Z"),
  });
  await status.doc("req-evento").set({
    customer_code: BTG, type: "retirada", title: "Reposição evento SP", status: "closed",
    operational_status: "delivered", created_at: at("2026-09-20T12:00:00Z"), updated_at: at("2026-09-26T18:00:00Z"),
  });
  await status.doc("req-recusado").set({
    customer_code: BTG, type: "retirada", title: "Pedido grande", status: "rejected",
    decision_reason: "saldo insuficiente", created_at: at("2026-09-24T12:00:00Z"), updated_at: at("2026-09-24T15:00:00Z"),
  });
  await status.doc("req-outro").set({
    customer_code: "Outro", type: "retirada", title: "Faria Lima do outro", status: "open",
    created_at: at("2026-10-01T11:00:00Z"), updated_at: at("2026-10-01T11:00:00Z"),
  });
  await db.collection("customer_requests").doc("req-faria").set({
    customer_code: BTG,
    items: [
      { client_item_code: "A.01.0594.005.P", product_name: "POLO PIQUET MESCLA", quantity: 100 },
      { sku_code: "S3", product_name: "Caneca térmica 500 ml", quantity: 40 },
    ],
  });
  await db.collection("customer_requests").doc("req-outro").set({
    customer_code: "Outro", items: [{ product_name: "segredo", quantity: 1 }],
  });

  const movements = db.collection("movements");
  const movement = (
    id: string,
    data: string,
    tipo: "ENTRADA" | "SAIDA",
    qty: number,
    code: string,
    customer = BTG,
    source = tipo === "ENTRADA" ? "wms_receiving" : "wms_shipping",
  ) =>
    movements.doc(id).set({
      data, tipo_mov: tipo, sign: tipo === "ENTRADA" ? 1 : -1, quantity: qty, customer_code: customer, source,
      client_item_code: code, product_name: "POLO PIQUET MESCLA", actor: { name: "Operador interno" }, location_id: "R1-A",
    });
  await movement("m1", "2026-09-02T13:00:00.000Z", "SAIDA", 41, "A.01.0594.005.P");
  await movement("m2", "2026-09-15T13:00:00.000Z", "SAIDA", 30, "A.01.0594.005.GG");
  await movement("m3", "2026-09-10T13:00:00.000Z", "ENTRADA", 200, "A.01.0594.005.P");
  // 01/10 00:30 em São Paulo = fora de setembro.
  await movement("m4", "2026-10-01T03:30:00.000Z", "SAIDA", 7, "A.01.0594.005.P");
  await movement("m5", "2026-09-05T13:00:00.000Z", "SAIDA", 500, "X1", "Outro");
  // A guarda só muda o lugar e a contagem corrige o saldo: nenhuma entra nem sai.
  await movement("m6", "2026-09-11T13:00:00.000Z", "SAIDA", 200, "A.01.0594.005.P", BTG, "wms_putaway");
  await movement("m7", "2026-09-11T13:00:00.000Z", "ENTRADA", 200, "A.01.0594.005.P", BTG, "wms_putaway");
  await movement("m8", "2026-09-20T13:00:00.000Z", "SAIDA", 2, "A.01.0594.005.P", BTG, "functions_cycle_count");

  await db.collection("client_invoices").doc("BTG_2026-08").set({ customer_code: BTG, competencia: "2026-08", total: 18420, status: "emitida" });
  await db.collection("client_invoices").doc("BTG_2026-07").set({ customer_code: BTG, competencia: "2026-07", total: 17000, status: "pago" });
  await db.collection("client_invoices").doc("OUT_2026-08").set({ customer_code: "Outro", competencia: "2026-08", total: 1 });

  await db.collection("client_documents").doc("doc-contrato").set({
    customer_code: BTG, title: "Contrato BTG x Dutelog", customer_visible: true, visibility: "customer", status: "published",
  });
  await db.collection("client_documents").doc("doc-oculto").set({
    customer_code: BTG, title: "Contrato rascunho interno", customer_visible: false, visibility: "internal", status: "archived", archived: true,
  });
}

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "agent-dute-test");
  db = getFirestore(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await seed();
});

after(async () => {
  await deleteApp(app);
});

describe("estoque", () => {
  it("a consulta do agente e o pedido por ID ficam no estoque escolhido", async () => {
    await db.doc("client_inventory/caderno").set({ customer_code: BTG, stock_id: "evento", sku_code: "S1", product_name: "Caderno", qty_on_hand: 3 });
    const scope = { ...cliente, stockId: "evento" };
    assert.equal((await stockSummary(db, scope)).pecas_em_estoque, 3);
    assert.equal((await searchItems(db, scope, "polo")).encontrados, 0);
    assert.deepEqual(await orderDetails(db, scope, "req-faria"), { encontrado: false });
    assert.equal((await stockSummary(db, { ...cliente, stockId: "store" })).pecas_em_estoque, 114);
  });

  it("um acompanhamento de outro estoque não altera a etapa do pedido no resumo nem no detalhe", async () => {
    const scope = { ...cliente, stockId: "store" };
    await db.doc("client_order_tracking/ord_req-faria").set({
      customer_code: BTG, stock_id: "evento", customer_request_id: "req-faria",
      status: "delivered", updated_at: at("2026-10-02T12:00:00Z"),
    });
    const list = await listOrders(db, scope);
    assert.equal(list.pedidos.find(pedido => pedido.id === "req-faria")?.etapa, "Em separação");
    assert.equal((await orderDetails(db, scope, "req-faria")).pedido?.etapa, "Em separação");
    await db.doc("client_order_tracking/remessa-correta").set({
      customer_code: BTG, stock_id: "store", customer_request_id: "req-faria",
      status: "dispatched", updated_at: at("2026-10-03T12:00:00Z"),
    });
    assert.equal((await orderDetails(db, scope, "req-faria")).pedido?.etapa, "Saiu para entrega");
  });

  it("resumo só do próprio cliente, sem arquivados, com itens abaixo do mínimo", async () => {
    const summary = await stockSummary(db, cliente);
    assert.equal(summary.itens, 2);
    assert.equal(summary.pecas_em_estoque, 114);
    assert.equal(summary.pecas_reservadas, 10);
    assert.equal(summary.pecas_disponiveis, 104);
    assert.deepEqual(summary.itens_abaixo_do_minimo.map((item) => item.codigo), ["A.01.0594.005.GG"]);
  });

  it("busca sem acento e sem misturar clientes", async () => {
    const polo = await searchItems(db, cliente, "polo piquet");
    assert.deepEqual(polo.itens.map((item) => item.codigo).sort(), ["A.01.0594.005.GG", "A.01.0594.005.P"]);
    const caneca = await searchItems(db, cliente, "caneca termica");
    assert.equal(caneca.itens[0]?.arquivado, true);
    assert.equal((await searchItems(db, cliente, "outro cliente")).encontrados, 0);
  });

  it("busca traz o total de todos os itens encontrados e o resumo por produto", async () => {
    const polo = await searchItems(db, cliente, "polo", 1);
    assert.equal(polo.itens.length, 1);
    assert.deepEqual(polo.total, { pecas_em_estoque: 114, pecas_reservadas: 10, pecas_disponiveis: 104 });
    assert.deepEqual(polo.por_produto, [
      { nome: "POLO PIQUET MESCLA", itens: 2, em_estoque: 114, disponivel: 104, abaixo_do_minimo: 1 },
    ]);
  });
});

describe("pedidos", () => {
  it("lista do mais recente para o mais antigo com a etapa do portal", async () => {
    const result = await listOrders(db, cliente);
    assert.deepEqual(
      result.pedidos.map((order) => [order.id, order.etapa]),
      [["req-faria", "Em separação"], ["req-evento", "Entregue"], ["req-recusado", "Recusado"]],
    );
    assert.equal(result.pedidos[2].motivo_recusa, "saldo insuficiente");
    const active = await listOrders(db, cliente, { situacao: "andamento" });
    assert.deepEqual(active.pedidos.map((order) => order.id), ["req-faria"]);
  });

  it("usa o acompanhamento publicado na lista e no detalhe e filtra atrasos antes do limite", async () => {
    const requests = db.collection("client_request_status");
    const tracking = db.collection("client_order_tracking");
    const old = at("2000-01-01T12:00:00Z");
    const updated_at = at("2026-10-01T11:00:00Z");
    await Promise.all([
      requests.doc("req-faria").update({ due_at: old }),
      tracking.doc("entrega-teste").set({ customer_code: cliente.customerCode, customer_request_id: "req-faria", status: "dispatched", updated_at }),
      requests.doc("pendente-teste").set({ type: "retirada", customer_code: cliente.customerCode, status: "open", updated_at }),
      tracking.doc("ord_pendente-teste").set({ customer_code: cliente.customerCode, status: "delivered", updated_at }),
      tracking.doc("ord_req-faria").set({ customer_code: "Outro", customer_request_id: "req-faria", status: "cancelled", updated_at: old }),
      requests.doc("aviso-teste").set({ type: "recebimento", customer_code: cliente.customerCode, operational_status: "received", due_at: old, updated_at }),
    ]);
    const active = await listOrders(db, cliente, { situacao: "atrasados", limite: 1 });
    assert.equal(active.atrasados, 1);
    assert.deepEqual(active.pedidos.map((o) => [o.id, o.etapa, o.em_atraso]), [["req-faria", "Saiu para entrega", true]]);
    const detail = await orderDetails(db, cliente, "req-faria");
    assert.deepEqual([detail.pedido?.etapa, detail.pedido?.em_atraso], ["Saiu para entrega", true]);
    const done = await listOrders(db, cliente, { situacao: "concluidos" });
    assert.equal(done.pedidos.find((o) => o.id === "pendente-teste")?.etapa, "Entregue");
    assert.equal(done.pedidos.find((o) => o.id === "aviso-teste")?.etapa, "Recebido");
    assert.equal(done.atrasados, 0);
  });

  it("conta atrasos em até 500 solicitações do portal antes de devolver as 40 primeiras", async () => {
    const requests = db.collection("client_request_status");
    const batch = db.batch();
    for (let index = 0; index < 500; index++) {
      batch.set(requests.doc(`janela-${index}`), {
        customer_code: cliente.customerCode, type: "retirada", status: "open",
        updated_at: Timestamp.fromMillis(Date.UTC(2030, 0, 1) - index * 1000),
        due_at: index === 499 ? "2000-01-01" : null,
      });
    }
    await batch.commit();
    await requests.doc("req-faria").update({ due_at: "1999-01-01" });
    const summary = await listOrders(db, cliente, { limite: 100 });
    assert.deepEqual([summary.total, summary.atrasados, summary.pedidos.length], [500, 1, 40]);
    assert.equal(summary.pedidos.some((order) => order.em_atraso), false);
    const overdue = await listOrders(db, cliente, { situacao: "atrasados" });
    assert.deepEqual(overdue.pedidos.map((order) => order.id), ["janela-499"]);
  });

  it("detalhe por palavras do título traz os itens; id de outro cliente não é encontrado", async () => {
    const detail = await orderDetails(db, cliente, "faria lima");
    assert.equal(detail.encontrado, true);
    assert.equal(detail.pedido?.id, "req-faria");
    assert.deepEqual(detail.itens?.map((item) => item.quantidade), [100, 40]);
    assert.deepEqual(await orderDetails(db, cliente, "req-outro"), { encontrado: false });
  });
});

describe("etapa de aviso cancelado", () => {
  it("cancelado pelo cliente não aparece como recusado", () => {
    assert.equal(nonOrderRequestStage({ status: "cancelled", operational_status: "cancelled" }), "Cancelado");
    assert.equal(nonOrderRequestStage({ status: "rejected" }), "Recusado");
  });
});

describe("movimentações", () => {
  it("soma por item no período de São Paulo, só do próprio cliente e sem dados internos", async () => {
    const result = await movementSummary(db, cliente, { de: "2026-09-01", ate: "2026-09-30" });
    assert.equal(result.pecas_que_sairam, 71);
    assert.equal(result.pecas_que_entraram, 200);
    assert.deepEqual(result.por_item?.[0], { codigo: "A.01.0594.005.P", nome: "POLO PIQUET MESCLA", entradas: 200, saidas: 41 });
    assert.ok(!JSON.stringify(result).includes("Operador interno"));
    assert.ok(!JSON.stringify(result).includes("R1-A"));
  });

  it("a guarda e a contagem não contam como entrada nem saída", async () => {
    // De 11 a 20/09: só a saída de 30 do dia 15. A guarda do dia 11 e a contagem do dia 20 ficam de fora.
    const result = await movementSummary(db, cliente, { de: "2026-09-11", ate: "2026-09-20" });
    assert.deepEqual([result.pecas_que_entraram, result.pecas_que_sairam, result.itens_movimentados], [0, 30, 1]);
  });

  it("recusa período inválido", async () => {
    assert.ok("erro" in (await movementSummary(db, cliente, { de: "2026-09-30", ate: "2026-09-01" })));
    assert.ok("erro" in (await movementSummary(db, cliente, { de: "2026-01-01", ate: "2026-09-30" })));
  });

  it("o volume de outro cliente no período não esconde os movimentos deste", async () => {
    // 5.500 saídas de outro cliente no fim de setembro, mais recentes que todas as da BTG.
    for (let lote = 0; lote < 11; lote += 1) {
      const batch = db.batch();
      for (let i = 0; i < 500; i += 1) {
        batch.set(db.collection("movements").doc(`volume_${lote}_${i}`), {
          data: "2026-09-29T13:00:00.000Z", tipo_mov: "SAIDA", sign: -1, quantity: 1,
          customer_code: "Outro", source: "wms_shipping", client_item_code: "X2", product_name: "segredo",
        });
      }
      await batch.commit();
    }
    const result = await movementSummary(db, cliente, { de: "2026-09-01", ate: "2026-09-30" });
    assert.deepEqual([result.pecas_que_entraram, result.pecas_que_sairam], [200, 71]);
    assert.ok(!JSON.stringify(result).includes("segredo"));
  });

  it("o período com mais movimentos do que o resumo lê soma só os dias inteiros e diz o que ficou de fora", async () => {
    // 4.990 saídas no dia 28/09 e 20 entradas no dia 27: a consulta lê 5.000, e o dia 27 fica pela metade.
    const volume = [
      ...Array.from({ length: 4990 }, (_, i) => [`dia28_${i}`, "2026-09-28T15:00:00.000Z", "SAIDA", 1] as const),
      ...Array.from({ length: 20 }, (_, i) => [`dia27_${i}`, "2026-09-27T15:00:00.000Z", "ENTRADA", 2] as const),
    ];
    for (let inicio = 0; inicio < volume.length; inicio += 500) {
      const batch = db.batch();
      for (const [id, data, tipo, quantity] of volume.slice(inicio, inicio + 500)) {
        batch.set(db.collection("movements").doc(id), {
          data, tipo_mov: tipo, sign: tipo === "ENTRADA" ? 1 : -1, quantity, customer_code: BTG,
          source: tipo === "ENTRADA" ? "wms_receiving" : "wms_shipping", client_item_code: "A.01.0594.005.M", product_name: "POLO PIQUET MESCLA",
        });
      }
      await batch.commit();
    }
    const fim = await movementSummary(db, cliente, { de: "2026-09-01", ate: "2026-09-30" });
    assert.deepEqual(fim.periodo, { de: "2026-09-28", ate: "2026-09-30" });
    assert.deepEqual([fim.pecas_que_entraram, fim.pecas_que_sairam], [0, 4990]);
    assert.match(fim.observacao ?? "", /de 2026-09-01 a 2026-09-27/);
    // O começo, noutra consulta, fecha a conta do mês.
    const comeco = await movementSummary(db, cliente, { de: "2026-09-01", ate: "2026-09-27" });
    assert.deepEqual([comeco.pecas_que_entraram, comeco.pecas_que_sairam, comeco.observacao], [240, 71, undefined]);
  });
});

describe("faturas e documentos", () => {
  it("faturas do cliente, da mais recente para a mais antiga", async () => {
    const result = await invoices(db, cliente);
    assert.deepEqual(result.faturas.map((invoice) => [invoice.competencia, invoice.situacao]), [
      ["2026-08", "A pagar"],
      ["2026-07", "Paga"],
    ]);
  });

  it("cita o vencimento e só mostra a cobrança depois da emissão", async () => {
    const collection = db.collection("client_invoices");
    await Promise.all([
      collection.doc("vencida-teste").set({ customer_code: cliente.customerCode, competencia: "2000-02", status: "emitida", due_at: "2000-03-10" }),
      collection.doc("rascunho-teste").set({ customer_code: cliente.customerCode, competencia: "2000-03", status: "aberto", payment_status: "paid", published_at: "2000-04-01" }),
      collection.doc("historico-pago-teste").set({ customer_code: cliente.customerCode, competencia: "2000-04", status: "historico", payment_status: "paid" }),
    ]);
    const result = await invoices(db, cliente);
    const overdue = result.faturas.find((invoice) => invoice.competencia === "2000-02");
    assert.deepEqual([overdue?.situacao, overdue?.vencimento], ["Vencida", "2000-03-10"]);
    assert.equal(result.faturas.some((invoice) => invoice.competencia === "2000-03"), false);
    assert.equal(result.faturas.find((invoice) => invoice.competencia === "2000-04")?.situacao, "Paga");
  });

  it("cliente não vê documento oculto; equipe interna vê", async () => {
    const customer = await documents(db, cliente, "contrato");
    assert.deepEqual(customer.documentos.map((document) => document.titulo), ["Contrato BTG x Dutelog"]);
    const internal = await documents(db, { customerCode: BTG, audience: "internal" }, "contrato");
    assert.equal(internal.documentos.length, 2);
  });
});

describe("memória da conversa", () => {
  it("mensagens antigas com o mesmo horário: a pergunta vem antes da resposta", async () => {
    // Antes do v2 a pergunta e a resposta eram gravadas com o mesmo horário.
    const batch = db.batch();
    for (const [id, role, content, iso] of [
      ["msg_user_1", "user", "pergunta antiga", "2026-10-01T01:42:00.000Z"],
      ["msg_agent_1", "assistant", "resposta antiga", "2026-10-01T01:42:00.000Z"],
      ["msg_user_2", "user", "outra pergunta", "2026-10-01T01:50:00.000Z"],
      ["msg_agent_2", "assistant", "outra resposta", "2026-10-01T01:50:00.000Z"],
    ]) {
      batch.set(db.collection("agent_messages").doc(id), {
        conversation_id: "c2", customer_code: BTG, user_id: "u1", role, content, created_at_iso: iso,
      });
    }
    await batch.commit();
    const history = await recentHistory(db, { conversationId: "c2", customerCode: BTG, userId: "u1" });
    assert.deepEqual(history.map((message) => message.content), [
      "pergunta antiga", "resposta antiga", "outra pergunta", "outra resposta",
    ]);
  });

  it("devolve as últimas mensagens em ordem, mesmo com mais de 30", async () => {
    const batch = db.batch();
    for (let index = 0; index < 40; index += 1) {
      const minute = String(index).padStart(2, "0");
      const role = index % 2 === 0 ? "user" : "assistant";
      // Ids reais têm prefixo por papel: sem orderBy, msg_agent_* viria antes.
      const id = `msg_${role === "user" ? "user" : "agent"}_${minute}`;
      batch.set(db.collection("agent_messages").doc(id), {
        conversation_id: "c1", customer_code: BTG, user_id: "u1", role,
        content: `m${minute}`, created_at_iso: `2026-10-01T10:${minute}:00.000Z`,
      });
    }
    await batch.commit();
    const history = await recentHistory(db, { conversationId: "c1", customerCode: BTG, userId: "u1" });
    assert.equal(history.length, 20);
    assert.equal(history[0].content, "m20");
    assert.equal(history[19].content, "m39");
    assert.equal(history[0].role, "user");
  });
});
