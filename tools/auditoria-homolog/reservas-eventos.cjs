"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");
const { testarPedidoDaRoupa } = require("./reserva-carrinho.cjs");
const { testarImpactoDoRetorno } = require("./reserva-retorno.cjs");

const limite = { timeout: 35000 };
const etiqueta = "Edição de treinamento";

function somarDias(data, dias) {
  const dia = new Date(data + "T12:00:00Z");
  dia.setUTCDate(dia.getUTCDate() + dias);
  return dia.toISOString().slice(0, 10);
}

function idValido(id) {
  assert.ok(typeof id === "string" && id.length && !id.includes("/"));
  return id;
}

async function unidade(ctx, colecao, campo, id) {
  const docs = await ctx.db.collection(colecao).where(campo, "==", idValido(id)).get();
  assert.equal(docs.size, 1, colecao);
  const doc = docs.docs[0];
  assert.equal(doc.get("customer_code"), ctx.customerCode);
  assert.equal(doc.get("stock_id"), ctx.storeId);
  return doc;
}

async function run(ctx) {
  const fixture = spec(ctx.runId);
  assert.equal(new URL(ctx.baseURL).origin, "https://dute-app-368642218894.southamerica-east1.run.app");
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.storeId, "store");
  assert.equal(ctx.item.sku, fixture.item.sku);
  assert.equal(ctx.item.code, fixture.item.code);
  assert.equal(ctx.item.name, fixture.item.name);
  assert.notEqual(ctx.users.store.uid, ctx.users.staff.uid);

  const nomes = ["Feira de treinamento A ", "Feira de treinamento B "].map((prefixo) => prefixo + ctx.runId);
  const cliente = { customer_code: ctx.customerCode };
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const inicio = somarDias(hoje, 30);
  const entrega = somarDias(inicio, 1);
  const fim = somarDias(inicio, 3);
  const nomeEvento = nomes[0] + " · " + etiqueta;
  const key = (nome) => ctx.marker + "-periodo-" + nome;
  const consulta = (quantidade) => ({ ...cliente, separation_date: inicio, return_date: fim,
    items: [{ sku_code: ctx.item.sku, quantity: quantidade }] });

  // Ids de recibos podem existir mesmo quando a resposta da callable se perde.
  // As consultas são registradas antes da primeira escrita e limitadas ao cliente/contas descartáveis.
  for (const colecao of ["client_events", "client_event_editions", "client_event_prices", "event_reservations",
    "event_calendars", "customer_requests", "client_request_status", "orders", "order_items", "pick_tasks",
    "pick_lines", "stock_reservations", "client_order_tracking", "putaway_tasks", "events", "ai_agent_inbox",
    "movements", "operational_operations", "request_counters"]) {
    ctx.trackQuery(colecao, "customer_code", ctx.customerCode);
  }
  for (const perfil of ["store", "staff"]) {
    ctx.trackQuery("operational_operations", "actor.uid", ctx.users[perfil].uid);
  }

  async function cancelarEdicoes() {
    const todas = await ctx.db.collection("client_event_editions").where("customer_code", "==", ctx.customerCode).get();
    for (const edicao of todas.docs) {
      if (!nomes.includes(edicao.get("event_name")) || edicao.get("status") === "cancelado") continue;
      assert.equal(edicao.get("created_by.uid"), ctx.users.store.uid);
      assert.ok(["rascunho", "enviado", "confirmado"].includes(edicao.get("status")));
      const resultado = await ctx.call("staff", "cancelEventEdition", { ...cliente, id: edicao.id,
        motivo: "Encerramento da auditoria sintética de reservas", idempotency_key: key("cancelar-" + edicao.id) });
      assert.ok(["cancelada", "excluida"].includes(resultado.resultado));
    }
  }
  ctx.cleanup(cancelarEdicoes);

  async function criar(nome, quantidade, nonce) {
    const r = await ctx.call("store", "saveEventEdition", {
      ...cliente, name: nome, idempotency_key: key(nonce), patch: {
        label: etiqueta, onde: { local: "Pavilhão de treinamento" },
        cronograma: [
          { tipo: "entrega_no_local", data: entrega, hora: "08:00" },
          { tipo: "evento", data: entrega, hora: "09:00" },
          { tipo: "retorno_ao_estoque", data: fim, hora: "16:00" },
        ],
        itens: [{ sku_code: ctx.item.sku, client_item_code: ctx.item.code, product_name: ctx.item.name, quantity: quantidade }],
      },
    });
    assert.equal(r.created, true);
    assert.equal(r.edition.customer_code, ctx.customerCode);
    assert.equal(r.edition.status, "rascunho");
    assert.equal(r.edition.event_name, nome);
    idValido(r.id);
    return r;
  }
  // Prepara o estado inicial da confirmação sem disparar o fluxo de envio da edição.
  async function prepararEdicaoEnviada(edicao) {
    const { viewDaEdicao } = await import("../../functions/wms/lib/domain/eventos/edicao.js");
    const { solicitacaoDaEdicao } = await import("../../functions/wms/lib/domain/eventos/envio.js");
    const ref = ctx.db.collection("client_event_editions").doc(idValido(edicao.id));
    const requestId = ctx.marker + "-" + ref.id;
    return ctx.db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      assert.equal(doc.get("customer_code"), ctx.customerCode);
      assert.equal(doc.get("created_by.uid"), ctx.users.store.uid);
      assert.ok(nomes.includes(doc.get("event_name")));
      assert.equal(doc.get("status"), "rascunho");
      assert.equal(doc.get("edicao"), edicao.edicao);
      const view = viewDaEdicao(ref.id, doc.data());
      const pedido = solicitacaoDaEdicao(view);
      assert.equal(pedido.items.length, 1);
      assert.equal(pedido.items[0].sku_code, ctx.item.sku);
      const agora = new Date();
      const numero = "QA-" + ref.id;
      const row = {
        id: requestId, request_number: numero, customer_code: ctx.customerCode, audit_run: ctx.marker,
        event_edition_id: ref.id, stock_id: ctx.storeId, stock_name: ctx.stockName,
        title: pedido.title, description: pedido.description, destination: pedido.destination,
        due_at: pedido.due_at, type: pedido.type, priority: pedido.priority, items: pedido.items,
        item_count: 1, quantity_total: pedido.items[0].quantity, status: "open",
        reserved_quantity_total: 0, stock_reservation_status: "awaiting_confirmation",
        requested_by: doc.get("created_by"), created_at: agora, updated_at: agora,
      };
      tx.create(ctx.db.collection("customer_requests").doc(requestId), row);
      tx.create(ctx.db.collection("client_request_status").doc(requestId), {
        ...row, operational_status: "awaiting_review", published_at: agora,
      });
      const versao = edicao.edicao + 1;
      tx.update(ref, { status: "enviado", edicao: versao, enviada_em: agora, updated_at: agora,
        pedido: { request_id: requestId, request_number: numero } });
      return { id: ref.id, request_id: requestId, versao };
    });
  }
  function confirmar(envio) {
    return ctx.call("staff", "confirmEventEdition", { id: envio.id, expected_edicao: envio.versao,
      separar_ate: inicio, idempotency_key: key("confirmar-" + envio.id) });
  }

  let primeira, segunda, envioA, reserva, comprometida, solicitada;
  const iniciou = await ctx.step("reservas-criar-dois-eventos-com-a-camisa-store", async () => {
    const previsao = await ctx.call("store", "previewEventReservation", consulta(1));
    assert.equal(previsao.items.length, 1);
    const capacidade = previsao.items[0].available;
    assert.equal(previsao.items[0].sku_code, ctx.item.sku);
    assert.equal(capacidade, 20, "Saldo inicial da camisa no STORE da fixture");
    comprometida = capacidade - 1;
    solicitada = 2;
    primeira = await criar(nomes[0], comprometida, "feira-a");
    segunda = await criar(nomes[1], solicitada, "feira-b");
    assert.notEqual(primeira.id, segunda.id);
  }, "store");
  if (!iniciou) return;

  const confirmou = await ctx.step("reservas-confirmar-apenas-o-primeiro-evento", async () => {
    envioA = await prepararEdicaoEnviada(primeira);
    const r = await confirmar(envioA);
    assert.equal(r.status, "confirmado");
    reserva = await unidade(ctx, "event_reservations", "event_edition_id", primeira.id);
    assert.equal(reserva.get("status"), "scheduled");
    assert.equal(reserva.get("order_id"), idValido(r.order_id));
    assert.equal(reserva.get("event_id"), envioA.request_id);
    assert.equal(reserva.get("event_name"), nomeEvento);
    assert.equal(reserva.get("sku_code"), ctx.item.sku);
    assert.equal(reserva.get("separation_date"), inicio);
    assert.equal(reserva.get("return_date"), fim);
    assert.equal(reserva.get("quantity"), comprometida);
    assert.equal(reserva.get("physical_qty"), 0);
    assert.equal((await ctx.db.collection("stock_reservations").where("order_id", "==", r.order_id).get()).empty, true);
  }, "staff");
  if (!confirmou) return;

  await ctx.step("reservas-disponiveis-fora-do-periodo", async () => {
    const fora = await ctx.call("store", "previewEventReservation", {
      ...consulta(comprometida + 1), separation_date: somarDias(fim, 2), return_date: somarDias(fim, 4),
    });
    assert.equal(fora.message, "");
    assert.equal(fora.items[0].available, comprometida + 1);
  }, "store");

  await ctx.step("reservas-ver-conflito-e-ajustar-quantidade-na-tela", async () => {
    const page = await ctx.page("store");
    await page.goto(ctx.baseURL + "/portal/eventos/edicao?id=" + encodeURIComponent(segunda.id), { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Ver os 1 itens", exact: true }).first().click();
    const dialogo = page.getByRole("dialog", { name: "Itens do evento · " + nomes[1] });
    const previa = await ctx.call("store", "previewEventReservation", consulta(solicitada));
    assert.equal(previa.items[0]?.available, 1);
    assert.ok(previa.message.includes(nomeEvento));
    const aviso = dialogo.getByText(previa.message, { exact: true });
    await aviso.waitFor(limite);
    await ctx.capture(page, "reservas-evento-sobreposto", dialogo);
    // Uma única variante, a camisa polo M desta fixture. O outro input no diálogo é de busca.
    const quantidade = dialogo.locator('input[inputmode="numeric"]');
    assert.equal(await quantidade.count(), 1);
    assert.equal(await quantidade.inputValue(), String(solicitada));
    const [resposta] = await Promise.all([
      page.waitForResponse((r) => {
        if (r.request().method() !== "POST" || !new URL(r.url()).pathname.endsWith("/previewEventReservation")) return false;
        const dados = r.request().postDataJSON()?.data;
        return dados?.customer_code === ctx.customerCode && dados.separation_date === inicio && dados.return_date === fim &&
          dados.items?.length === 1 && dados.items[0].sku_code === ctx.item.sku && dados.items[0].quantity === 1;
      }, limite),
      quantidade.fill("1").then(() => quantidade.press("Enter")),
    ]);
    assert.equal(resposta.ok(), true);
    const body = await resposta.json();
    assert.deepEqual((body.result ?? body.data).items, [{ sku_code: ctx.item.sku, quantity: 1, available: 1 }]);
    assert.equal((body.result ?? body.data).message, "");
    await aviso.waitFor({ ...limite, state: "hidden" });
    await dialogo.getByText("Disponível no período · 1", { exact: true }).waitFor(limite);
    await ctx.capture(page, "reservas-evento-quantidade-disponivel", dialogo);
    await dialogo.getByRole("button", { name: "Pronto", exact: true }).click();
    // Aguarda o autosave da quantidade ajustada antes de voltar a ensaiar o conflito no servidor.
    const doc = ctx.db.collection("client_event_editions").doc(segunda.id);
    const prazo = Date.now() + limite.timeout;
    while ((await doc.get()).get("itens")?.[0]?.quantity !== 1) {
      assert.ok(Date.now() < prazo, "O ajuste de quantidade não foi salvo.");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await page.goto(ctx.baseURL + "/portal/eventos", { waitUntil: "domcontentloaded" });
  }, "store");

  // O rascunho permanece editável. Restaurar a quantidade inicial permite verificar a decisão
  // transacional com o mesmo segundo evento, inclusive se a verificação visual falhar.
  await ctx.step("reservas-recusar-a-confirmacao-sobreposta", async () => {
    const ref = ctx.db.collection("client_event_editions").doc(segunda.id);
    let atual = (await ref.get()).data();
    assert.equal(atual.customer_code, ctx.customerCode);
    assert.equal(atual.status, "rascunho");
    if (atual.itens[0].quantity !== solicitada) {
      const corrigiu = await ctx.call("store", "saveEventEdition", { ...cliente, id: segunda.id,
        expected_edicao: atual.edicao, patch: { itens: [{ sku_code: ctx.item.sku, client_item_code: ctx.item.code,
          product_name: ctx.item.name, quantity: solicitada }] } });
      atual = corrigiu.edition;
    }
    const envio = await prepararEdicaoEnviada({ id: segunda.id, edicao: atual.edicao });
    await assert.rejects(confirmar(envio), (e) => {
      assert.equal(e.code, "failed-precondition");
      assert.equal(e.details?.code, "EVENT_PERIOD_CONFLICT");
      assert.equal(e.details.sku_code, ctx.item.sku);
      assert.equal(e.details.requested, solicitada);
      assert.equal(e.details.available, 1);
      assert.ok(e.details.conflicts.some((c) => c.event_id === envioA.request_id && c.event_name === nomeEvento &&
        c.separation_date === inicio && c.return_date === fim && c.quantity === comprometida));
      return true;
    });
    assert.equal((await ref.get()).get("status"), "enviado");
    assert.equal((await ctx.db.collection("orders").where("customer_request_id", "==", envio.request_id).get()).empty, true);
    assert.equal((await ctx.db.collection("event_reservations").where("event_edition_id", "==", segunda.id).get()).empty, true);
    assert.equal((await reserva.ref.get()).get("status"), "scheduled");
  }, "staff");

  await ctx.step("reservas-recusar-pedido-avulso-da-roupa", () =>
    testarPedidoDaRoupa(ctx, { nomeEvento, inicio, fim, quantidade: solicitada }), "store");

  await ctx.step("reservas-conferir-saldo-apos-as-recusas", async () => {
    const saldo = await unidade(ctx, "stock_balances", "sku_code", ctx.item.sku);
    assert.equal(saldo.get("qty_on_hand"), comprometida + 1);
    assert.equal(saldo.get("qty_reserved"), 0);
    const previa = await ctx.call("store", "previewEventReservation", consulta(solicitada));
    assert.equal(previa.items[0].available, 1);
    assert.equal(previa.conflicts.length, 1);
    assert.equal(previa.conflicts[0].event_id, envioA.request_id);
  }, "store");

  await ctx.step("reservas-liberar-compromisso-por-cancelamento", async () => {
    await cancelarEdicoes();
    assert.equal((await reserva.ref.get()).get("status"), "cancelled");
    const previa = await ctx.call("store", "previewEventReservation", consulta(comprometida + 1));
    assert.equal(previa.message, "");
    assert.equal(previa.items[0]?.available, comprometida + 1);
  }, "staff");
  await testarAdocaoEMudancaDeEndereco(ctx, inicio, fim);
  await testarImpactoDoRetorno(ctx, somarDias(hoje, -1), inicio, fim);
}

async function testarAdocaoEMudancaDeEndereco(ctx, inicio, fim) {
  const { clientScopedInventoryId } = await import("../../functions/wms/lib/domain/operations.js");
  const fixture = spec(ctx.runId);
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.storeId, "store");
  const cliente = { customer_code: ctx.customerCode, stock_id: ctx.storeId };
  const sku = "QA-" + ctx.runId.toUpperCase() + "-ESPELHO";
  const item = { sku_code: sku, client_item_code: sku, product_name: "Espelho de treinamento", quantity: 1 };
  const origem = fixture.position;
  const corredor = "QA" + fixture.item.sku.slice(5, 17);
  const destino = corredor + "-01";
  const caixa = "CX-9" + ctx.runId.replace(/\D/g, "").padStart(6, "0");
  const id = ctx.marker + "-avulso";
  const pedido = "ord_" + id;
  const edicao = id + "-edicao";
  const chave = (etapa) => id + "-" + etapa;
  const vinculo = { ...cliente, customer_request_id: id, order_id: pedido };
  const saldo = { ...cliente, ...item, qty_on_hand: 1, qty_reserved: 1, qty_available: 0 };
  const prateleira = ctx.db.doc("stock_balances/" + id);
  const inventario = ctx.db.collection("client_inventory").doc(clientScopedInventoryId(ctx.customerCode, sku));
  const historico = ctx.db.doc("movements/" + id);
  const pedidoOriginal = ctx.db.doc("orders/" + pedido);
  const tarefa = ctx.db.doc("pick_tasks/" + id);
  const estoque = () => ctx.db.collection("stock_balances").where("sku_code", "==", sku).get();
  const movimentos = () => ctx.db.collection("movements").where("sku_code", "==", sku).get();
  const reservaAntiga = ctx.db.doc("stock_reservations/" + id);
  const passado = somarDias(inicio, -38) + "T15:00:00.000Z";
  ctx.trackQuery("stock_balances", "sku_code", sku);
  ctx.trackQuery("operational_operations", "actor.uid", ctx.users.wms.uid);

  // Simula somente o histórico de entrada e aprovação. As três transições sob teste usam as callables publicadas.
  const preparou = await ctx.step("reservas-preparar-avulso-aprovado-com-endereco-original", async () => {
    const posicao = await ctx.db.doc("warehouse_positions/" + origem).get();
    assert.equal(posicao.get("customer_code"), ctx.customerCode);
    assert.equal(posicao.get("demoSeed"), ctx.marker);
    const instante = new Date(passado);
    const registros = [
      ["warehouse_positions/" + destino, { ...cliente, code: destino, aisle: corredor, shelf: 1,
        sequence: 2, status: "active", length_m: 1.8, depth_m: 0.75, height_m: 0.65 }],
      ["warehouse_boxes/" + caixa, { ...cliente, id: caixa, code: caixa, status: "stored", location_id: origem,
        length_m: 0.4, width_m: 0.5, height_m: 0.3, gross_weight_kg: 2,
        origin: { kind: "receipt", receipt_id: id }, lines: [{ ...item, counted_qty: 1 }], unit_count: 1, line_count: 1, sku_codes: [sku] }],
      ["skus/" + sku, { ...cliente, sku_code: sku, cod_btg: sku, cod_cliente: sku, produto: item.product_name,
        estoque_atual: 1, estoque_reservado: 1, estoque_disponivel: 0 }],
      [inventario.path, saldo], [prateleira.path, { ...saldo, location_id: origem }],
      [historico.path, { ...cliente, sku_code: sku, type: "inventory.received", tipo_mov: "ENTRADA",
        quantity: 1, qty_before: 0, qty_after: 1, location_id: origem, occurred_at: passado, created_at: instante }],
      ["customer_requests/" + id, { ...cliente, id, status: "approved", type: "retirada", items: [{ ...item, location_id: origem }],
        reserved_quantity_total: 1, stock_reservation_status: "reserved", created_entities: { order_id: pedido, pick_task_id: id } }],
      ["client_request_status/" + id, { ...cliente, reserved_quantity_total: 1, status: "approved" }],
      [pedidoOriginal.path, { ...vinculo, status: "PENDENTE", order_number: id, created_at: instante }],
      [tarefa.path, { ...vinculo, status: "planned", picked_units: 0 }],
      ["order_items/" + id, { ...vinculo, ...item, location_id: origem, status: "open", picked_qty: 0 }],
      ["pick_lines/" + id, { ...vinculo, ...item, pick_task_id: id, location_id: origem, status: "open", qty_picked: 0 }],
      [reservaAntiga.path, { ...vinculo, ...item, location_id: origem, status: "reserved", reserved_qty: 1 }],
      ["client_event_editions/" + edicao, { ...cliente, status: "enviado", edicao: 2, pedido: null, itens: [],
        event_name: "Feira do espelho " + ctx.runId, label: etiqueta, cronograma: [
          { tipo: "entrega_no_local", previsto: { data: somarDias(inicio, 1), hora: "08:00" } },
          { tipo: "evento", previsto: { data: somarDias(inicio, 2) } },
          { tipo: "retorno_ao_estoque", previsto: { data: fim } },
        ] }],
    ];
    for (const [caminho, dados] of registros) await ctx.create(caminho, dados);
  }, "staff");
  if (!preparou) return;

  let compromisso;
  const adotou = await ctx.step("reservas-adotar-sem-baixa-e-preservar-historico", async () => {
    const historicoOriginal = (await historico.get()).data();
    const args = { edition_id: edicao, request_id: id, idempotency_key: chave("adotar") };
    const resultado = await ctx.call("staff", "adoptOrderIntoEdition", args);
    assert.equal(resultado.status, "confirmado");
    assert.equal(resultado.order_id, pedido);
    assert.deepEqual(await ctx.call("staff", "adoptOrderIntoEdition", args), resultado);
    const original = await pedidoOriginal.get();
    assert.equal(original.get("event_edition_id"), edicao);
    assert.equal(original.get("created_at").toDate().toISOString(), passado);
    assert.equal((await tarefa.get()).get("status"), "planned");
    assert.equal((await tarefa.get()).get("picked_units"), 0);
    assert.deepEqual((await historico.get()).data(), historicoOriginal);
    assert.equal((await movimentos()).size, 1);
    for (const ref of [prateleira, inventario]) {
      const doc = await ref.get();
      assert.deepEqual([doc.get("qty_on_hand"), doc.get("qty_reserved"), doc.get("qty_available")], [1, 0, 1]);
    }
    assert.equal((await reservaAntiga.get()).exists, false);
    const agenda = await unidade(ctx, "event_reservations", "event_edition_id", edicao);
    assert.deepEqual([agenda.get("status"), agenda.get("sku_code"), agenda.get("quantity"), agenda.get("physical_qty"),
      agenda.get("separation_date"), agenda.get("return_date")], ["scheduled", sku, 1, 0, inicio, fim]);
    const painel = await ctx.call("wms", "listScheduledStockEvents", cliente);
    assert.deepEqual(painel.items.filter((entrada) => entrada.sku_code === sku), [{
      sku_code: sku, event_id: id, event_edition_id: edicao, event_name: agenda.get("event_name"),
      quantity: 1, separation_date: inicio, return_date: fim, return_buffer_days: 1, deficit_qty: 0,
    }]);
    compromisso = agenda.ref;
  }, "staff");
  if (!adotou) return;

  const moveu = await ctx.step("reservas-mover-caixa-com-unidade-ainda-agendada", async () => {
    const resultado = await ctx.call("wms", "moveWarehouseBox", { customer_code: ctx.customerCode,
      box_code: caixa, from_location_id: origem, to_location_id: destino, idempotency_key: chave("mover") });
    assert.equal(resultado.units, 1);
    assert.equal((await ctx.db.doc("warehouse_boxes/" + caixa).get()).get("location_id"), destino);
    const saldos = (await estoque()).docs;
    assert.equal(saldos.reduce((soma, doc) => soma + doc.get("qty_on_hand"), 0), 1);
    assert.equal(saldos.find((doc) => doc.get("location_id") === destino)?.get("qty_available"), 1);
    const agendada = await compromisso.get();
    assert.deepEqual([agendada.get("status"), agendada.get("physical_qty")], ["scheduled", 0]);
  }, "wms");
  if (!moveu) return;

  await ctx.step("reservas-iniciar-separacao-no-endereco-novo", async () => {
    await ctx.call("wms", "advanceWarehouseTask", { task_uid: "picking:" + id, expected_status: "planned",
      idempotency_key: chave("separar") });
    const linhas = await ctx.db.collection("pick_lines").where("pick_task_id", "==", id).get();
    assert.deepEqual(linhas.docs.map((linha) => [linha.get("sku_code"), linha.get("location_id"), linha.get("qty_to_pick")]), [[sku, destino, 1]]);
    const fisica = await unidade(ctx, "stock_reservations", "order_id", pedido);
    assert.deepEqual([fisica.get("location_id"), fisica.get("reserved_qty")], [destino, 1]);
    const emSeparacao = await compromisso.get();
    assert.deepEqual([emSeparacao.get("status"), emSeparacao.get("physical_qty")], ["picking", 1]);
  }, "wms");
}

module.exports = { run, testarAdocaoEMudancaDeEndereco };
