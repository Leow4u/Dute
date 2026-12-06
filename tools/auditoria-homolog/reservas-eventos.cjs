"use strict";

const assert = require("node:assert/strict");
const { spec } = require("../homolog-estoque-local/fixture.cjs");
const { testarPedidoDaRoupa } = require("./reserva-carrinho.cjs");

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
}

module.exports = { run };
