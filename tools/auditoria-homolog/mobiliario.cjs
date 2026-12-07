"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { crc32 } = require("node:zlib");
const { ambienteDoEnsaio } = require("../homolog-estoque-local/contas.cjs");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

function confereEscopo(ctx) {
  const runId = ambienteDoEnsaio();
  const fixture = spec(runId);
  assert.equal(ctx.runId, runId);
  assert.equal(ctx.db.projectId, "dute-homolog");
  assert.equal(ctx.baseURL, "https://dute-app-368642218894.southamerica-east1.run.app");
  assert.equal(ctx.customerCode, fixture.customerCode);
  assert.equal(ctx.marker, fixture.marker);
  assert.equal(ctx.otherCustomerCode, "DEMO-AUD-OUTRO-" + runId);
  for (const role of ["admin", "other"]) {
    assert.equal(ctx.users[role].uid, "DEMO-E2E-" + runId + "-" + role);
  }
}

const porCliente = ["orders", "order_items", "movements", "events", "client_portal_status", "client_order_tracking", "request_counters"];
async function preparar(ctx) {
  confereEscopo(ctx);
  const customer = ctx.otherCustomerCode;
  const root = ctx.db.doc("furniture_accounts/" + customer);
  const access = ctx.db.doc("client_access/" + customer);
  const [company, contract, profile, member, admin, store] = await ctx.db.getAll(
    ctx.db.doc("customers/" + customer), access, ctx.db.doc("client_profiles/" + customer),
    ctx.db.doc("users/" + ctx.users.other.uid), ctx.db.doc("users/" + ctx.users.admin.uid),
    access.collection("stocks").doc("store"),
  );
  for (const row of [company, contract, profile, member, admin, store]) assert.equal(row.get("audit_run"), ctx.marker);
  assert.equal(company.get("operation_template"), "mobiliario");
  assert.equal(contract.get("customer_id"), customer);
  assert.equal(member.get("role"), "cliente");
  assert.equal(member.get("customer_code"), customer);
  assert.equal(admin.get("role"), "admin");
  assert.deepEqual(store.get("allowed_user_ids"), [ctx.users.other.uid]);
  // Nenhum documento de outra execução pode preexistir, inclusive filhos órfãos.
  assert.equal((await root.listCollections()).length, 0);
  await ctx.create(root.path, { customer_code: customer });
  ctx.cleanup(async () => {
    const current = await root.get();
    if (!current.exists) return;
    assert.equal(current.get("audit_run"), ctx.marker);
    assert.equal(current.get("customer_code"), customer);
    await ctx.db.recursiveDelete(root);
    assert.equal((await root.listCollections()).length, 0);
  });
  for (const collection of porCliente) ctx.trackQuery(collection, "customer_code", customer);
  ctx.trackQuery(access.collection("stocks").path, "customer_code", customer);
  const position = "MOB-" + ctx.runId;
  await ctx.create("warehouse_positions/" + position, {
    code: position, customer_code: customer, status: "active", length_m: 4, depth_m: 2,
  });
  return position;
}

function linha(snapshot, stock, sku) {
  const rows = snapshot.balances.filter(row => row.stock_id === stock && row.sku === sku);
  assert.equal(rows.length, 1);
  return [rows[0].quantity, rows[0].reserved];
}

// Acrescenta ao PNG de 1 px um bloco de texto legítimo, exclusivo da execução.
function imagem(runId) {
  const base = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+bFRsAAAAASUVORK5CYII=", "base64");
  const data = Buffer.from("audit_run\0" + runId);
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write("tEXt", 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([base.subarray(0, -12), chunk, base.subarray(-12)]);
}

async function fotoDePatrimonio(ctx, stock) {
  const customer = ctx.otherCustomerCode;
  assert.match(ctx.runId, /^\d{1,20}-\d{1,5}$/);
  assert.equal(customer, "DEMO-AUD-OUTRO-" + ctx.runId);
  assert.match(stock, /^s_[a-f0-9]{64}$/);
  const bucket = ctx.furnitureBucket;
  assert.equal(bucket.name, "dute-homolog.firebasestorage.app");
  const prefix = "furniture/" + customer + "/" + stock + "/photos/";
  const validate = (name) => {
    assert.ok(typeof name === "string" && name.startsWith(prefix));
    assert.match(name.slice(prefix.length), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.png$/);
  };
  const bytes = imagem(ctx.runId);
  const md5 = createHash("md5").update(bytes).digest("base64");
  let uploaded, rejected = false;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const record = (status) => ctx.recordFurniturePhoto?.({
    status, run_id: ctx.runId, bucket: bucket.name, prefix, path: uploaded ?? null, sha256,
  });
  if (ctx.recordFurniturePhoto) {
    record("envio_iniciado");
  } else {
    const permissions = ["storage.objects.get", "storage.objects.delete"];
    const [allowed] = await bucket.iam.testPermissions([...permissions, "storage.objects.list"]);
    if (!permissions.every(p => allowed[p])) throw Object.assign(new Error("permission-denied"), {code:"permission-denied"});

    ctx.cleanup(async () => {
      if (rejected) return;
      let file;
      if (uploaded) {
        validate(uploaded);
        file = bucket.file(uploaded);
      } else {
        // Só na resposta perdida procuramos o objeto deste envio. Sem listagem, a incerteza permanece no relatório.
        if (!allowed["storage.objects.list"]) throw Object.assign(new Error("object-unconfirmed"), {code:"object-unconfirmed"});
        const [files, more] = await bucket.getFiles({prefix, maxResults: 2, autoPaginate: false});
        assert.ok(!more && files.length <= 1);
        if (!files.length) return;
        file = files[0];
        validate(file.name);
      }
      let info;
      try { [info] = await file.getMetadata(); }
      catch (error) { if (Number(error.code) === 404) return; throw error; }
      assert.equal(info.bucket, bucket.name);
      assert.equal(info.name, file.name);
      assert.equal(info.contentType, "image/png");
      assert.equal(info.md5Hash, md5);
      assert.equal(Number(info.size), bytes.length);
      assert.match(String(info.generation), /^\d+$/);
      await file.delete({ifGenerationMatch:info.generation});
    });
  }
  try {
    const response = await ctx.call("admin", "uploadFurniturePhoto", {
      customer_code: customer, stock_id: stock, mime: "image/png", content: bytes.toString("base64"),
    });
    validate(response.path);
    uploaded = response.path;
  } catch (error) {
    // Recusas de autenticação, escopo e formato do handler ocorrem antes de persistir a foto.
    rejected = ["unauthenticated", "permission-denied", "invalid-argument"].includes(error.code);
    record(rejected ? "recusado" : "resposta_incerta");
    throw error;
  }
  record("caminho_recebido");
  const path = uploaded;
  const copy = await ctx.call("admin", "getFurniturePhoto", {customer_code: customer, path});
  assert.equal(copy.mime, "image/png");
  assert.ok(Buffer.from(copy.content, "base64").equals(bytes));
  record("conteudo_verificado");
  await assert.rejects(ctx.call("other", "getFurniturePhoto", {customer_code: customer, path}), {code:"permission-denied"});
  return path;
}

async function confirmarCadastroSemSaldo(view, sku) {
  const snapshot = await view("admin");
  assert.ok(snapshot.products.some(product => product.sku === sku));
  assert.equal(snapshot.balances.filter(row => row.sku === sku).reduce((sum, row) => sum + row.quantity, 0), 0);
}
async function run(ctx) {
  const position = await preparar(ctx);
  const customer_code = ctx.otherCustomerCode;
  const sku = ctx.marker + "-CAD";
  const name = "Cadeira de treinamento " + ctx.runId;
  const cliente = "other";
  const admin = "admin";
  const own = "store";
  const call = (role, action, data, suffix = action) => ctx.call(role, "mutateFurnitureInventory", {
    customer_code, action, data, idempotency_key: ctx.marker + "-" + suffix,
  });
  const view = (role, stock) => ctx.call(role, "getFurnitureInventory", {
    customer_code, ...(stock && { stock_id: stock }),
  });
  let privateStock, project, ownReservation, privateReservation;
  const configured = await ctx.step("estoques-e-acessos-do-cliente-sintetico", async () => {
    const stock = await ctx.call(admin, "createCustomerStock", {
      customer_code, name: "Área técnica " + ctx.runId, allowed_user_ids: [], furniture_write_user_ids: [],
    });
    privateStock = stock.stock_id;
    assert.ok(/^s_[a-f0-9]{64}$/.test(privateStock));
    await ctx.call(admin, "setCustomerStockAccess", {
      customer_code, stock_id: own, allowed_user_ids: [ctx.users.other.uid], furniture_write_user_ids: [ctx.users.other.uid],
    });
    const preview = await call(admin, "migration.preview", {});
    assert.equal(preview.reconciled, true);
    assert.equal(preview.total, 0);
    await call(admin, "activate", {});
    const personal = await view(cliente);
    assert.equal(personal.enabled, true);
    assert.deepEqual(personal.stocks.map(row => row.id), [own]);
    assert.deepEqual(personal.writable, [own]);
  }, admin);
  if (!configured) return;
  const received = await ctx.step("receber-e-guardar-em-duas-areas", async () => {
    await call(admin, "product.save", { sku, name, tracking: "quantity" });
    await confirmarCadastroSemSaldo(view, sku);
    for (const [stock_id, quantity] of [[own, 20], [privateStock, 10]]) {
      const receipt = await call(admin, "receipt.receive", { stock_id, sku, quantity, condition: "bom" }, "receber-" + stock_id);
      await call(admin, "receipt.store", { receipt_id: receipt.receipt_id, location: position, area_m2: 1, volume: "palete" }, "guardar-" + stock_id);
    }
    const snapshot = await view(admin);
    assert.deepEqual(linha(snapshot, own, sku), [20, 0]);
    assert.deepEqual(linha(snapshot, privateStock, sku), [10, 0]);
  }, admin);
  if (!received) return;
  const reserved = await ctx.step("reservar-a-mesma-obra-em-duas-areas", async () => {
    const result = await call(cliente, "project.create", { stock_id: own, name: "Obra de treinamento " + ctx.runId, address: "Galpão de treinamento" });
    project = result.project_id;
    ownReservation = (await call(cliente, "reserve", { stock_id: own, project_id: project, sku, quantity: 8 })).reservation_id;
    privateReservation = (await call(admin, "reserve", { stock_id: privateStock, project_id: project, sku, quantity: 2 })).reservation_id;
    const personal = await view(cliente);
    assert.deepEqual(personal.projects.map(row => [row.id, row.stock_ids]), [[project, [own]]]);
    assert.deepEqual(personal.reservations.map(row => row.id), [ownReservation]);
    assert.deepEqual(linha(personal, own, sku), [20, 8]);
    assert.ok(personal.history.every(row => row.stock_id === own));
  }, cliente);
  if (!reserved) return;
  await ctx.step("recusar-consulta-e-liberacao-na-outra-area", async () => {
    await assert.rejects(view(cliente, privateStock), { code: "permission-denied" });
    await assert.rejects(call(cliente, "release", { reservation_id: privateReservation, quantity: 1 }), { code: "permission-denied" });
    assert.deepEqual(linha(await view(admin, privateStock), privateStock, sku), [10, 2]);
  }, cliente);
  const partial = await ctx.step("entregar-parte-da-reserva-e-conferir-o-pedido", async () => {
    const { shipment_id } = await call(cliente, "shipment.create", {
      reservation_id: ownReservation, quantity: 5, destination: "Galpão de treinamento",
    });
    await call(admin, "shipment.dispatch", { shipment_id });
    await call(admin, "shipment.deliver", { shipment_id, proof: "Equipe de treinamento" });
    const personal = await view(cliente, own);
    assert.deepEqual(linha(personal, own, sku), [15, 3]);
    assert.equal(personal.reservations.find(row => row.id === ownReservation)?.quantity, 3);
    const shipment = personal.shipments.find(row => row.id === shipment_id);
    assert.equal(shipment?.status, "delivered");
    assert.equal(shipment.project_id, project);
    assert.deepEqual(linha(await view(admin, privateStock), privateStock, sku), [10, 2]);
    const order = await ctx.db.doc("orders/" + shipment_id).get();
    assert.equal(order.get("customer_code"), customer_code);
    assert.equal(order.get("status"), "ENTREGUE");
    assert.equal(order.get("qtd_sep"), 5);
  }, admin);
  if (!partial) return;
  await ctx.step("entregar-o-restante-em-outra-viagem", async () => {
    const {shipment_id} = await call(cliente, "shipment.create", {
      reservation_id: ownReservation, quantity: 3, destination: "Galpão de treinamento",
    }, "segunda-saida");
    await call(admin, "shipment.dispatch", {shipment_id}, "segundo-despacho");
    await call(admin, "shipment.deliver", {shipment_id, proof: "Segundo comprovante de treinamento"}, "segunda-entrega");
    const personal = await view(cliente, own);
    assert.deepEqual(linha(personal, own, sku), [12, 0]);
    assert.equal(personal.reservations.find(row => row.id === ownReservation)?.quantity, 0);
    const deliveries = personal.shipments.filter(row => row.project_id === project && row.status === "delivered");
    assert.deepEqual(deliveries.map(row => row.quantity).sort(), [3, 5]);
    assert.deepEqual(deliveries.map(row => row.proof).sort(), ["Equipe de treinamento", "Segundo comprovante de treinamento"]);
    assert.equal(new Set(deliveries.map(row => row.trip_id)).size, 2);
    const order = await ctx.db.doc("orders/" + shipment_id).get();
    assert.equal(order.get("customer_code"), customer_code);
    assert.equal(order.get("status"), "ENTREGUE");
    assert.equal(order.get("qtd_sep"), 3);
  }, admin);
  let photo;
  const photographed = await ctx.step("enviar-ler-e-restringir-a-foto-do-monitor", async () => {
    photo = await fotoDePatrimonio(ctx, privateStock);
  }, admin);
  if (!photographed) return;
  await ctx.step("reservar-monitor-por-patrimonio-na-outra-area", async () => {
    const monitor = ctx.marker + "-MON";
    await call(admin, "product.save", { sku: monitor, name: "Monitor sintético", tracking: "piece" }, "cadastrar-monitor");
    await confirmarCadastroSemSaldo(view, monitor);
    const received = await call(admin, "receipt.receive", {
      sku: monitor, stock_id: privateStock, quantity: 1, condition:"bom", photo,
      asset_tag: ctx.marker + "-PAT", serial: ctx.marker + "-SER", project_id: project,
    }, "receber-monitor");
    assert.ok(received.asset_id);
    await call(admin, "receipt.store", {receipt_id:received.receipt_id, location:position, volume:"peca"}, "guardar-monitor");
    const area = await view(admin, privateStock);
    const item = area.balances.find(row => row.asset_id === received.asset_id);
    assert.equal(item?.reserved, 1);
    assert.equal(item.quantity, 1);
    assert.equal(item.photo, photo);
    assert.equal(item.stock_id, privateStock);
    const reservation = area.reservations.find(row => row.asset_id === received.asset_id);
    assert.equal(reservation?.project_id, project);
    assert.equal(reservation.quantity, 1);
    assert.deepEqual(linha(area, privateStock, sku), [10, 2]);
    assert.equal((await view(cliente)).balances.some(row => row.asset_id === received.asset_id), false);
  }, admin);
}

module.exports = { run, confereEscopo, fotoDePatrimonio, confirmarCadastroSemSaldo };
