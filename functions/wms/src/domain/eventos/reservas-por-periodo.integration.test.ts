import assert from "node:assert/strict";
import { after, beforeEach, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// Projeto fictício reservado aos testes da regra de homologação. A configuração
// das Functions lê o projeto no primeiro import. Cada arquivo roda em processo próprio.
const PROJECT = "demo-dute-homolog";
const host = process.env.FIRESTORE_EMULATOR_HOST;
assert.ok(host && /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host), "Execute no emulador Firestore local.");
process.env.GCLOUD_PROJECT = PROJECT;
const { entradaDoMover, moveWarehouseBoxTransaction } = await import("../box-move.js");
const { advanceWarehouseTaskTransaction, clientScopedInventoryId, createCustomerRequestTransaction, createInventoryMovementTransaction, recordCycleCountTransaction } = await import("../operations.js");
const { ConfirmarEdicaoSchema, confirmEventEditionTransaction } = await import("./confirmacao.js");
const { eventReservationRef } = await import("../event-calendar.js");
const { previewEditionReservation } = await import("./preview-reservation.js");
const { entradaDoSalvar } = await import("./edicao.js");
const { saveEventEditionTransaction, sendEventEditionTransaction } = await import("./edicao-gravacao.js");
const { criarSolicitacaoDaEdicao } = await import("./envio.js");

const app = initializeApp({ projectId: PROJECT }, "reserva-por-periodo");
const db = getFirestore(app);
const customer = "Cliente de teste";
const sku = "TST-000001";
const item = { sku_code: sku, client_item_code: "ITEM-TESTE", product_name: "Painel de teste", quantity: 3 };
const cliente = { uid: "cliente-teste", role: "cliente", customer_code: customer };
const coordenacao = { uid: "coordenacao-teste", role: "interno", customer_code: customer };
const armazem = { uid: "armazem-teste", role: "wms", customer_code: customer };

beforeEach(async () => {
  const reset = await fetch(`http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  assert.ok(reset.ok, await reset.text());
  await db.collection("users").doc(cliente.uid).set(cliente);
  const batch = db.batch();
  const saldo = { ...item, customer_code: customer, qty_on_hand: 3, qty_available: 3, qty_reserved: 0 };
  batch.set(db.doc(`skus/${sku}`), { sku_code: sku, cod_btg: sku, cod_cliente: item.client_item_code, produto: item.product_name, customer_code: customer });
  batch.set(db.doc("stock_balances/saldo-teste"), { ...saldo, location_id: "A-01" });
  batch.set(db.doc(`client_inventory/${clientScopedInventoryId(customer, sku)}`), saldo);
  for (const [indice, code] of ["A-01", "A-02"].entries()) {
    batch.set(db.doc(`warehouse_positions/${code}`), {
      code, customer_code: customer, status: "active", aisle: "A", shelf: indice + 1, sequence: indice + 1,
      length_m: 1.8, depth_m: 0.75, height_m: 0.65,
    });
  }
  batch.set(db.doc("warehouse_boxes/CX-000001"), {
    id: "CX-000001", code: "CX-000001", customer_code: customer, status: "stored", location_id: "A-01",
    length_m: 0.4, width_m: 0.5, height_m: 0.3, gross_weight_kg: 2,
    origin: { kind: "receipt", receipt_id: "recebimento-teste" },
    lines: [{ ...item, counted_qty: 3 }], unit_count: 3, line_count: 1, sku_codes: [sku],
  });
  await batch.commit();
});
after(async () => { await deleteApp(app); });

/** A base é o dia civil do armazém. A soma é feita em UTC sobre a data, sem mudar o dia pelo fuso. */
function dia(deslocamento: number) {
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const data = new Date(hoje + "T12:00:00Z");
  data.setUTCDate(data.getUTCDate() + deslocamento);
  return data.toISOString().slice(0, 10);
}

function rascunho(nome: string, separacao: string, volta: string) {
  return saveEventEditionTransaction(db, {
    ...entradaDoSalvar({ name: nome, idempotency_key: `rascunho-${nome}`, patch: {
      onde: { local: "Pavilhão de teste" },
      cronograma: [
        { tipo: "entrega_no_local", data: separacao, hora: "08:00" },
        { tipo: "evento", data: separacao, hora: "09:00" },
        { tipo: "retorno_ao_estoque", data: volta, hora: "16:00" },
      ],
      itens: [item],
    } }),
    customer_code: customer,
  }, cliente);
}

function enviar(id: string) {
  return sendEventEditionTransaction(db, { id, customer_code: customer, expected_edicao: 1, idempotency_key: `enviar-${id}` },
    cliente, { criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente) });
}

function confirmar(id: string, separarAte: string, folga?: number) {
  return confirmEventEditionTransaction(db, ConfirmarEdicaoSchema.parse({
    id, expected_edicao: 2, separar_ate: separarAte, idempotency_key: `confirmar-${id}`,
    ...(folga === undefined ? {} : { return_buffer_days: folga }),
  }), coordenacao);
}

async function contar(colecao: string) {
  return (await db.collection(colecao).get()).size;
}

describe("reserva de estoque da edição", () => {
  it("o preview conta somente o STORE e verifica a permissão inclusive no rascunho por id", async () => {
    const ref = db.doc(`client_access/${customer}/stocks/store`);
    const edicao = await rascunho("Prévia de estoque", dia(2), dia(3));
    const criterios = { separation_date: dia(2), return_date: dia(3), items: [{ sku_code: sku, quantity: 4 }] };
    await db.doc("stock_balances/outro").set({ ...item, stock_id: "institucional", customer_code: customer, location_id: "A-02", qty_on_hand: 20, qty_available: 20, qty_reserved: 0 });
    assert.equal((await previewEditionReservation(db, customer, criterios, cliente)).items[0].available, 3);
    await ref.set({ allowed_user_ids: [] });
    await assert.rejects(previewEditionReservation(db, customer, criterios, cliente), { code: "permission-denied" });
    await assert.rejects(previewEditionReservation(db, customer, { edition_id: edicao.id }, cliente), { code: "permission-denied" });
  });

  it("só compromete na confirmação e localiza todas as unidades na prateleira atual ao iniciar a separação", async () => {
    const data = dia(0);
    const a = await rascunho("Feira A", data, dia(1));
    const b = await rascunho("Feira B", dia(3), dia(4));
    assert.equal(await contar("event_reservations"), 0);
    await enviar(a.id);
    await enviar(b.id);
    assert.equal(await contar("event_reservations"), 0);
    assert.equal(await contar("stock_reservations"), 0);
    const confirmado = await confirmar(a.id, data);
    await confirmar(b.id, dia(3));
    assert.equal(await contar("event_reservations"), 2);
    assert.equal(await contar("stock_reservations"), 0);
    assert.equal((await db.doc("stock_balances/saldo-teste").get()).get("qty_reserved"), 0);

    await moveWarehouseBoxTransaction(db, entradaDoMover({
      customer_code: customer, box_code: "CX-000001", from_location_id: "A-01", to_location_id: "A-02",
      idempotency_key: "realocar-antes-da-separacao",
    }), armazem);
    const [picking] = (await db.collection("pick_tasks").where("order_id", "==", confirmado.order_id).get()).docs;
    assert.ok(picking);
    const entrada = { task_uid: `picking:${picking.id}`, expected_status: "planned", idempotency_key: "iniciar-separacao" };
    await advanceWarehouseTaskTransaction(db, entrada, armazem);
    await advanceWarehouseTaskTransaction(db, entrada, armazem);
    const linhas = await db.collection("pick_lines").where("pick_task_id", "==", picking.id).get();
    assert.deepEqual(linhas.docs.map((linha) => [linha.get("location_id"), linha.get("qty_to_pick")]), [["A-02", 3]]);
    assert.equal(await contar("stock_reservations"), 1);
  });

  it("duas confirmações simultâneas não comprometem as mesmas três unidades no mesmo período", async () => {
    const inicio = dia(5), fim = dia(8);
    const a = await rascunho("Mostra Alpha", inicio, fim);
    const b = await rascunho("Mostra Beta", inicio, fim);
    await enviar(a.id);
    await enviar(b.id);
    const tentativas = await Promise.allSettled([confirmar(a.id, inicio), confirmar(b.id, inicio)]);
    const aprovadas = tentativas.filter((tentativa) => tentativa.status === "fulfilled");
    assert.equal(aprovadas.length, 1);
    const falha = tentativas.find((tentativa) => tentativa.status === "rejected");
    assert.ok(falha);
    assert.equal(falha.reason.code, "failed-precondition");
    assert.match(falha.reason.message, /Mostra (Alpha|Beta)/);
    assert.match(falha.reason.message, /3/);
    assert.equal(await contar("event_reservations"), 1);
    assert.equal(await contar("orders"), 1);
    assert.equal(await contar("stock_reservations"), 0);
  });

  it("explica a sobreposição parcial e aplica a folga configurada na fronteira entre dois eventos", async () => {
    const inicio = dia(10), fim = dia(12);
    const a = await rascunho("Circuito Alfa", inicio, fim);
    await enviar(a.id);
    await confirmar(a.id, inicio, 2);
    for (const [nome, de, ate] of [["Parcial", dia(11), dia(13)], ["Limpeza", dia(14), dia(16)]]) {
      const b = await rascunho(nome, de, ate);
      await enviar(b.id);
      await assert.rejects(confirmar(b.id, de), (erro: unknown) => {
        assert.match(String(erro), /Circuito Alfa/);
        assert.match(String(erro), /3/);
        return true;
      });
    }
    const c = await rascunho("Livre", dia(15), dia(17));
    await enviar(c.id);
    await confirmar(c.id, dia(15));
    assert.equal(await contar("event_reservations"), 2);
  });

  it("confirmar um envio legado converte a própria reserva física sem contar as unidades duas vezes", async () => {
    const r = await rascunho("Conferência legada", dia(20), dia(22));
    // Mesmo estado de uma edição enviada antes da migração: o pedido aberto já ocupa a prateleira.
    const antigo = await createCustomerRequestTransaction(db, {
      customer_code: customer, type: "retirada", priority: "normal", idempotency_key: `evento:${r.id}`, items: [item],
    }, cliente);
    const requestId = String(antigo.id);
    await db.doc(`customer_requests/${requestId}`).update({ event_edition_id: r.id });
    await sendEventEditionTransaction(db, {
      id: r.id, customer_code: customer, expected_edicao: 1, idempotency_key: `envio-legado-${r.id}`,
    }, cliente, { criarSolicitacao: async () => ({ request_id: requestId, request_number: String(antigo.request_number) }) });
    const saldo = db.doc("stock_balances/saldo-teste");
    assert.equal((await saldo.get()).get("qty_reserved"), 3);
    await confirmar(r.id, dia(20));
    assert.equal((await saldo.get()).get("qty_reserved"), 0);
    const compromisso = await eventReservationRef(db, requestId, sku).get();
    assert.deepEqual([compromisso.get("status"), compromisso.get("quantity")], ["scheduled", 3]);
    assert.equal(await contar("orders"), 1);
  });

  it("uma retirada definitiva não consome unidades já prometidas para um evento futuro", async () => {
    const feira = await rascunho("Salão de teste", dia(20), dia(22));
    await enviar(feira.id);
    await confirmar(feira.id, dia(20));
    await assert.rejects(createCustomerRequestTransaction(db, {
      customer_code: customer, type: "retirada", priority: "normal", idempotency_key: "retirada-definitiva",
      items: [{ ...item, quantity: 1 }],
    }, cliente), /Salão de teste/);
    const inicio = dia(20), volta = dia(22);
    const dataParaLeitura = (dia: string) => dia.split("-").reverse().join("/");
    await assert.rejects(createInventoryMovementTransaction(db, {
      customer_code: customer, sku_code: sku, client_item_code: item.client_item_code, location_id: "A-01",
      type: "SAIDA", quantity: 1, reason: "Venda definitiva", idempotency_key: "saida-manual",
    }, armazem), (erro: unknown) => {
      assert.ok(erro instanceof Error);
      for (const trecho of ["Salão de teste", "3 unidades", dataParaLeitura(inicio), dataParaLeitura(volta)]) {
        assert.ok(erro.message.includes(trecho), erro.message);
      }
      return true;
    });
    assert.equal(await contar("stock_reservations"), 0);
    assert.equal(await contar("event_reservations"), 1);
    assert.equal((await db.doc("stock_balances/saldo-teste").get()).get("qty_on_hand"), 3);

    const contagem = await recordCycleCountTransaction(db, {
      customer_code: customer, sku_code: sku, client_item_code: item.client_item_code, location_id: "A-01",
      counted_qty: 2, reason: "Inventário físico da prateleira", idempotency_key: "contagem-com-falta",
    }, armazem);
    assert.equal(contagem.adjustment_delta, -1);
    const previa = await previewEditionReservation(db, customer, { edition_id: feira.id });
    assert.equal(previa.items[0]?.available, 2);
    assert.match(previa.message, /2 unidades disponíveis/);
  });

  it("o reagendamento aceito muda a reserva e o recusado preserva o período da edição e do estoque", async () => {
    const a = await rascunho("Exposição", dia(5), dia(7));
    const b = await rascunho("Seminário", dia(12), dia(15));
    await enviar(a.id);
    const pedidoB = await enviar(b.id);
    await confirmar(a.id, dia(5));
    const aprovado = await confirmar(b.id, dia(12));
    const reserva = eventReservationRef(db, String(pedidoB.request_id), sku);
    const mudar = (expected: number, patch: Record<string, unknown>) => saveEventEditionTransaction(db, {
      ...entradaDoSalvar({ id: b.id, expected_edicao: expected, patch }), customer_code: customer,
    }, coordenacao);
    const remarcada = await mudar(aprovado.edition.edicao, { separar_ate: dia(10), label: "Edição de inverno" });
    assert.equal(remarcada.edition.separar_ate, dia(10));
    assert.equal((await reserva.get()).get("separation_date"), dia(10));
    assert.equal((await reserva.get()).get("event_name"), "Seminário · Edição de inverno");
    const renomeada = await mudar(remarcada.edition.edicao, { evento: { name: "Seminário Nacional" } });
    const novoNome = "Seminário Nacional · Edição de inverno";
    const tarefa = (await db.collection("pick_tasks").where("order_id", "==", aprovado.order_id).get()).docs[0]!;
    for (const ref of [reserva, tarefa.ref, db.doc(`orders/${aprovado.order_id}`),
      db.doc(`customer_requests/${pedidoB.request_id}`), db.doc(`client_request_status/${pedidoB.request_id}`)]) {
      assert.equal((await ref.get()).get("event_name"), novoNome);
    }
    const previa = await previewEditionReservation(db, customer, { separation_date: dia(10), return_date: dia(12), items: [item] });
    assert.match(previa.message, /Seminário Nacional · Edição de inverno/);
    await assert.rejects(mudar(renomeada.edition.edicao, { separar_ate: dia(6), label: "Outro nome" }), /Exposição/);
    assert.equal((await db.doc(`client_event_editions/${b.id}`).get()).get("separar_ate"), dia(10));
    assert.equal((await reserva.get()).get("separation_date"), dia(10));
    assert.equal((await reserva.get()).get("event_name"), novoNome);
  });

  it("a ficha do próximo evento indica o pedido que está fora do estoque após o prazo de devolução", async (t) => {
    const inicio = dia(0), volta = dia(1), proxima = dia(3);
    const a = await rascunho("Feira em viagem", inicio, volta);
    const b = await rascunho("Próxima feira", proxima, dia(4));
    await enviar(a.id);
    await enviar(b.id);
    const confirmado = await confirmar(a.id, inicio);
    await confirmar(b.id, proxima);
    const pedido = confirmado.order_id!;
    const [picking] = (await db.collection("pick_tasks").where("order_id", "==", pedido).get()).docs;
    assert.ok(picking);
    const avancar = (task: string, status: string, operation?: Record<string, unknown>): Promise<Record<string, unknown>> =>
      advanceWarehouseTaskTransaction(db, {
        task_uid: task, expected_status: status, idempotency_key: `passo-${task}-${status}`, operation,
      }, armazem);
    await avancar(`picking:${picking.id}`, "planned");
    const linhas = (await db.collection("pick_lines").where("pick_task_id", "==", picking.id).get()).docs;
    const separada = await avancar(`picking:${picking.id}`, "in_progress", {
      picking_lines: linhas.map((l) => ({ pick_line_id: l.id, qty_picked: l.get("qty_to_pick"), status: "confirmed" })),
    });
    const packing = `packing:${separada.pack_task_id}`;
    await avancar(packing, "ready");
    const itens = (await db.collection("order_items").where("order_id", "==", pedido).get()).docs;
    const embalada = await avancar(packing, "in_progress", {
      volume_label: "Volume de teste", seal_code: "TESTE-001", package_count: 1,
      packing_lines: itens.map((l) => ({ order_item_id: l.id, qty_packed: l.get("picked_qty"), status: "confirmed" })),
    });
    const edicaoSeparada = await db.doc(`client_event_editions/${a.id}`).get();
    assert.equal(edicaoSeparada.get("status"), "separado");
    await assert.rejects(saveEventEditionTransaction(db, {
      ...entradaDoSalvar({ id: a.id, expected_edicao: edicaoSeparada.get("edicao"), patch: { separar_ate: dia(1) } }),
      customer_code: customer,
    }, coordenacao), /A separação já começou/);
    assert.equal((await edicaoSeparada.ref.get()).get("separar_ate"), inicio);
    const remessa = `shipping:${embalada.shipment_id}`;
    await avancar(remessa, "ready_to_dispatch", { carrier: "Transportadora de teste", driver_name: "Teste", vehicle_plate: "TST0001" });
    await avancar(remessa, "dispatched", { proof_reference: "Protocolo de teste", delivery_notes: "Entrega de teste" });

    const previa = () => previewEditionReservation(db, customer, { edition_id: b.id });
    assert.deepEqual((await previa()).conflicts, []);
    t.mock.timers.enable({ apis: ["Date"], now: new Date(proxima + "T12:00:00Z") });
    const atraso = await previa();
    assert.equal(atraso.items[0]?.available, 0);
    assert.equal(atraso.conflicts.length, 1);
    assert.deepEqual(
      atraso.conflicts.map((c) => [c.sku_code, c.separation_date, c.return_date, c.quantity, c.overdue]),
      [[sku, inicio, volta, 3, true]],
    );
    assert.match(atraso.message, /Feira em viagem/);
  });
});
