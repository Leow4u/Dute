"use strict";

// Ensaio sintético, com WIF/ADC do runner oficial de homologação. O chamador
// cria logins novos com createUser e os revoga em finally. Este módulo só
// verifica os ID tokens e gerencia documentos da execução no Firestore.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const { resolve } = require("node:path");

const fromWms = createRequire(
  resolve(__dirname, "../../functions/wms/package.json"),
);
const PROJECT = "dute-homolog";
const ROLES = ["operator", "viewer", "staff"];
const png = {
  polo: "iVBORw0KGgoAAAANSUhEUgAAAIwAAACMCAIAAAAhotZpAAADFElEQVR42u3dP2sUQRjH8cnDgYWNXXrBTktfgQi+Eps0YmVjZWMlNja+EkGsU6TUIhCwTypBrrCzWBiGvdu9nX/PPDP5/qrc5djbmc/+Zi97F+5sv//riO0IUwASAQkkAhIBCSQCEgEJJAISSAQkAhJIBCQCEkgEJAISSKXz7NVbU9vRya4jmK+f3003f377lLM1vx1/Z84GFXJm8yNdsyP9/MnzDxcvpp9fv/mYPLOX13fhzfdffjjnbm+uwjsNgllBOlQJb3ohn4lq+4T6As0yOYUxaNYSaR1mRSjWaVagLVSmwJoheaElmy1OJ6mWCrRF6KhWEyexL7Sew1cB/ikur++KCIX72eRlYYMmpQmtlCms1P7fH+fcwwePTvJEIbXtk/TboaOVOvy5lFDDPkkvQicnNHbGYx/f0Ek66tDKtE6/8lsuLtrWSXR46q1yNRisOYlmgfKFjk79kkfs/WadRE3ISGMKNkzNSboTCmc59txTfA3UcZJ+O2Th5KTjJD0KTfO+ffZjH2/NqfwVh7Yd+v3ru3Pu8dOX+k9d73qEjCTUNvX6JAjZdxKE7DsJQvadBCH7TpLJg5CCkxQpEEJVnSRfCIzaToKQfSdByL5T3GUhhHKSfN1IELLfp8QmQZVco4QmpVwFp1JqC136qzv/TLc3V7NPSyccVv0WYuPj89/CyHo/Ka1S4Tg76mLCbpd6hynrslBYqeE7pLzEFUOKXfra/m+C2qJXZIkriTTtx5ZKjSF0cqThMEuNVNT2fowOrQ+h0oEolY6yGdWQp6JwUMWXuFpIS0vfMKeipWWjxhJXEWmlUsMILS3v9Qa4qzoG/4fUYELKJ1pR2PtRhdRGJ70fZWN3SAmJgAQSAYmABBIBiYAEEgEJJAISAQkkAhIBCSQCEkhMAUgEJJAISAQkkAhIBCSQCEggEZAISCARkAhIIBGQCEggEZBAIiARkEAiIBGQQCIggURAIiCBREAia9m1ffr78009NGnwZH0TGaFJBCSQCEggEZAISCARkAhIIBGQQCIgEZBAIiARkEAiSvkPg6vAL9d4otwAAAAASUVORK5CYII=",
  caderno:
    "iVBORw0KGgoAAAANSUhEUgAAAIwAAACMCAIAAAAhotZpAAABZ0lEQVR42u3ZoQ3CQBiAUUo6ARo8YQcGwDBGLa6mpgaDq2UMDAOwAwuAxpALAoMgAVfRlLZc3qfqLr3X/040CeE+0rAb2wJIggRJkAQJkiAJEiRBgiRIggRJ/ZV2v+S63Pz1lh3KquMVky5/+tXw3C7X98NkNu1l68/H0+d5sVoOispx506K6JTr8XVMUvPyIsuLDJIgtTRPkAQJkiBBEiRBgiRIggRJkCAJkiBBEiRBgiRIggRJkCAJkiBBEiRBgiRIkARJkCAJkiBBEiRBgiRIkARJkCAJkiBBEiRIgiRIkARJkCAJkiBBEiRIgiRIkARJkCAJEiRBEiRIgiRIkARJkCAJEiRBEiRIgiRIkAQJkiAJEiRB0oCQDmUV08bNnw+TpG9JCPeOl1yXm8hmaLfd/3TFNO6Dwp3UsF9/d/G9jjvJnVRbXmRmaOhIctxBEiRBgiRIkARJkCAJkiBBEiRItgCSWugFLpIzMTXGtKwAAAAASUVORK5CYII=",
};

function ean13(prefix) {
  const check = [...prefix].reduce(
    (sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1),
    0,
  );
  return prefix + String((10 - (check % 10)) % 10);
}

function spec(runId) {
  if (typeof runId !== "string" || !/^[a-z0-9][a-z0-9-]{0,35}$/.test(runId))
    throw new Error("Identificador DEMO inválido.");
  const hash = createHash("sha256").update(runId).digest("hex").toUpperCase();
  const customer = "DEMO-LOCAL-" + runId.toUpperCase();
  const marker = "DEMO-E2E-LOCAL-" + runId;
  const tag = "DEMO-" + hash.slice(0, 12);
  const address =
    "D" +
    hash.slice(0, 3) +
    "-" +
    (100 + (parseInt(hash.slice(3, 10), 16) % 900));
  // Os códigos de acesso restrito 20–29 destinam-se ao uso interno.
  const barcode = (variant) =>
    ean13(
      "28" +
        (BigInt("0x" + hash.slice(0, 12)) % 1000000000n)
          .toString()
          .padStart(9, "0") +
        variant,
    );
  const item = (second) => ({
    sku: tag + (second ? "-000002" : "-000001"),
    code: tag + (second ? "-CAD.U" : "-POL.M"),
    name: second ? "DEMO Caderno institucional" : "DEMO Camisa polo azul",
    size: second ? "U" : "M",
    color: second ? "Verde" : "Azul",
    barcode: barcode(second ? "2" : "1"),
    photoUrl: "data:image/png;base64," + (second ? png.caderno : png.polo),
  });
  const primary = item(false),
    secondary = item(true);
  return {
    runId,
    marker,
    customerName: customer,
    customerCode: customer,
    stockId: "store",
    stockName: "STORE",
    institutionalId: "institucional",
    restrictedStockId: "institucional",
    institutionalName: "INSTITUCIONAL",
    item: primary,
    institutionalItem: secondary,
    skuCode: primary.sku,
    sku: primary.sku,
    clientCode: primary.code,
    barCode: primary.barcode,
    position: address,
    boxCode: tag + "-CX",
    pickMode: "box",
    emails: Object.fromEntries(
      ROLES.map((role) => [
        role,
        `demo-local-${runId}-${role}@example.invalid`,
      ]),
    ),
    uids: Object.fromEntries(
      ROLES.map((role) => [role, `DEMO-E2E-${runId}-${role}`]),
    ),
    fornecedor: {
      receiptId: tag + "-FORN",
      receiptNumber: tag + "-REC",
      invoiceNumber: tag + "-NF",
      sku: primary.sku,
      barcode: primary.barcode,
      boxCodes: [tag + "-FORN-01", tag + "-FORN-02"],
    },
  };
}

async function environment(runId) {
  const { assertHomolog } = await import("../homolog-demo/runner.mjs");
  assertHomolog(process.env);
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    assert.equal(process.env.GITHUB_REPOSITORY, "Leow4u/Dute");
    assert.equal(process.env.GITHUB_REF, "refs/heads/main");
    assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.match(process.env.GITHUB_RUN_ID || "", /^\d{1,20}$/);
    assert.match(process.env.GITHUB_RUN_ATTEMPT || "", /^\d{1,5}$/);
    assert.equal(
      runId,
      process.env.GITHUB_RUN_ID + "-" + process.env.GITHUB_RUN_ATTEMPT,
    );
  }
  if (
    process.env.FIREBASE_AUTH_EMULATOR_HOST &&
    (!process.env.FIRESTORE_EMULATOR_HOST ||
      !/^(localhost|127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}$/.test(
        process.env.FIREBASE_AUTH_EMULATOR_HOST,
      ))
  )
    throw new Error(
      "Autenticação emulada só pode acompanhar um Firestore emulado em loopback.",
    );
  const { getApps, initializeApp } = fromWms("firebase-admin/app");
  const app =
    getApps().find((a) => a.name === "homolog-fixture-local") ||
    initializeApp({ projectId: PROJECT }, "homolog-fixture-local");
  const db = fromWms("firebase-admin/firestore").getFirestore(app);
  assert.equal(db.projectId, PROJECT);
  return { db, auth: fromWms("firebase-admin/auth").getAuth(app) };
}

async function manifest(s) {
  const [
    { stockProductId, stockClientCodeKey, clientScopedInventoryId },
    { clientProfileProjection },
    { normalizePosition },
  ] = await Promise.all([
    import("../../functions/wms/lib/domain/operations.js"),
    import("../../functions/wms/lib/domain/customer-profile.js"),
    import("../../functions/wms/lib/domain/warehouse-positions.js"),
  ]);
  const now = new Date(),
    storeRoot = `client_access/${s.customerCode}/stocks/`;
  const rows = new Map();
  function doc(path, data) {
    if (rows.has(path)) throw new Error("Documento repetido na fixture DEMO.");
    rows.set(path, {
      created_at: now,
      updated_at: now,
      ...data,
      demoSeed: s.marker,
    });
  }
  const c = s.customerCode,
    customer = {
      id: c,
      name: c,
      code: c,
      customer_code: c,
      status: "active",
      stage: "cliente",
      archived: false,
      operation_template: "uniformes",
      sku_prefix: "D" + s.item.sku.slice(5, 10),
      portal_status: "active",
      modules: ["wms"],
    };
  doc("customers/" + c, customer);
  doc("client_profiles/" + c, clientProfileProjection(c, customer, {}));
  doc("client_access/" + c, {
    customer_code: c,
    customer_id: c,
    modules: ["wms"],
    portal_ativo: true,
  });
  for (const role of ROLES) {
    doc("users/" + s.uids[role], {
      uid: s.uids[role],
      nome: "DEMO " + role,
      email: s.emails[role],
      role: role === "staff" ? "interno" : "cliente",
      access_disabled: false,
      ...(role === "staff" ? {} : { customer_code: c }),
    });
  }
  const [aisle, shelf] = s.position.split("-");
  doc(
    "warehouse_positions/" + s.position,
    normalizePosition({
      aisle,
      shelf: Number(shelf),
      customer_code: c,
      length_m: 1.8,
      depth_m: 0.75,
      height_m: 0.55,
      max_weight_kg: 80,
      sequence: 1,
      status: "active",
    }),
  );
  for (const [stockId, name, item, qty] of [
    [s.stockId, s.stockName, s.item, 20],
    [s.institutionalId, s.institutionalName, s.institutionalItem, 7],
  ]) {
    const source = stockId === s.stockId;
    const scope = { customer_code: c, stock_id: stockId, stock_name: name };
    const data = {
      ...scope,
      sku_code: item.sku,
      client_item_code: item.code,
      product_name: item.name,
      barcode: item.barcode,
      size: item.size,
      color: item.color,
      category: source ? "POLO" : "PAPELARIA",
      primary_photo_url: item.photoUrl,
      photo_urls: [item.photoUrl],
    };
    const portalQuantities = {
      qty_on_hand: qty,
      qty_available: qty,
      qty_reserved: 0,
      qty_receiving: 0,
    };
    const catalog = {
      ...data,
      cod_cliente: item.code,
      cod_cliente_key: stockClientCodeKey(c, stockId, item.code),
      produto: item.name,
      tamanho: item.size,
      cor: item.color,
      barcode_key: item.barcode,
      archived: false,
      status: "active",
    };
    doc(storeRoot + stockId, {
      ...scope,
      name,
      allowed_user_ids: source
        ? [s.uids.operator, s.uids.viewer]
        : [s.uids.viewer],
    });
    doc(storeRoot + stockId + "/local_settings/depot", {
      enabled: true,
      operator_ids: source ? [s.uids.operator] : [],
    });
    doc("skus/" + item.sku, {
      id: item.sku,
      ...catalog,
      cod_btg: item.sku,
      sku_code_key: item.sku,
      estoque_atual: qty,
      estoque_disponivel: qty,
      estoque_reservado: 0,
    });
    const pid = stockProductId(c, stockId, item.code);
    doc("products/" + pid, {
      ...catalog,
      id: pid,
      estoque_btg: qty,
      num_skus: 1,
    });
    const bid = s.marker + "-" + (source ? "STORE" : "INST");
    doc("stock_balances/" + bid, {
      id: bid,
      ...data,
      ...portalQuantities,
      location_id: s.position,
      status: "available",
    });
    const inv = clientScopedInventoryId(c, item.sku);
    doc("client_inventory/" + inv, {
      id: inv,
      ...data,
      ...portalQuantities,
      published_at: now,
      status: "active",
    });
    if (source)
      doc(storeRoot + stockId + "/local_policies/" + item.sku, {
        sku_code: item.sku,
        minimum_stock: 2,
        target_stock: 3,
        shop_minimum_stock: null,
        shop_target_stock: null,
      });
  }
  const scope = {
    customer_code: c,
    stock_id: s.stockId,
    stock_name: s.stockName,
  };
  const f = s.fornecedor,
    sk = s.item;
  const sourceLine = {
    line_number: 1,
    sku_code: sk.sku,
    client_item_code: sk.code,
    product_name: sk.name,
    size: sk.size,
  };
  doc("warehouse_boxes/" + s.boxCode, {
    ...scope,
    id: s.boxCode,
    code: s.boxCode,
    status: "stored",
    location_id: s.position,
    length_m: 0.4,
    width_m: 0.3,
    height_m: 0.25,
    gross_weight_kg: 3.7,
    unit_count: 20,
    line_count: 1,
    sku_codes: [sk.sku],
    stored_at: now.toISOString(),
    origin: { kind: "manual" },
    lines: [{ ...sourceLine, counted_qty: 20 }],
  });
  doc("inbound_receipts/" + f.receiptId, {
    ...scope,
    id: f.receiptId,
    receipt_number: f.receiptNumber,
    status: "created",
    priority: "normal",
    supplier: "DEMO Fornecedor " + s.runId,
    invoice_number: f.invoiceNumber,
    reference: f.invoiceNumber,
    item_count: 1,
    qty_expected: 3,
    qty_received: 0,
    conference_mode: "per_box",
    source: "wms_unplanned_receipt",
    received_at: now.toISOString(),
  });
  const lineId = "inbi_" + f.receiptId + "_01";
  doc("inbound_items/" + lineId, {
    ...scope,
    id: lineId,
    receipt_id: f.receiptId,
    receipt_number: f.receiptNumber,
    ...sourceLine,
    barcode: sk.barcode,
    photo_urls: [sk.photoUrl],
    product_registration: "existing",
    location_id: "RECEBIMENTO",
    expected_qty: 3,
    received_qty: 0,
    status: "expected",
    source: "wms_unplanned_receipt",
  });
  return rows;
}

async function prepare({ runId, tokens }) {
  const s = spec(runId),
    { db, auth } = await environment(runId);
  const issued = await Promise.all(
    ROLES.map((role) => auth.verifyIdToken(tokens?.[role])),
  );
  for (const [i, token] of issued.entries()) {
    const role = ROLES[i];
    if (
      token.aud !== PROJECT ||
      token.uid !== s.uids[role] ||
      token.email !== s.emails[role] ||
      token.firebase?.sign_in_provider !== "password"
    )
      throw new Error(
        "O login não corresponde à identidade sintética esperada para " +
          role +
          ".",
      );
  }
  const m = await manifest(s),
    refs = [...m.keys()].map((path) => db.doc(path));
  await db.runTransaction(async (tx) => {
    const existing = await tx.getAll(...refs);
    if (existing.some((d) => d.exists && d.get("demoSeed") !== s.marker))
      throw new Error("Colisão com documento fora da fixture DEMO.");
    if (existing.every((d) => d.exists)) return;
    if (existing.some((d) => d.exists))
      throw new Error("Fixture parcial. Use um novo identificador de ensaio.");
    // Nomes/SKUs da fixture não podem já pertencer a outra organização com outro ID.
    const owners = await Promise.all(
      ["code", "customer_code"].map((key) =>
        tx.get(
          db.collection("customers").where(key, "==", s.customerCode).limit(1),
        ),
      ),
    );
    if (owners.some((q) => !q.empty))
      throw new Error("Código de cliente já está em uso.");
    for (const ref of refs) tx.create(ref, m.get(ref.path));
  });
  return s;
}

function n(doc, key) {
  const value = doc.get(key);
  assert.equal(typeof value, "number", `Campo numérico ausente: ${key}`);
  return value;
}
async function verify({ runId, requestId, checkSupplier = true }) {
  const s = spec(runId),
    { db } = await environment(runId),
    root = db.doc(`client_access/${s.customerCode}/stocks/${s.stockId}`);
  return db.runTransaction(
    async (tx) => {
      const [
        customer,
        central,
        local,
        institutional,
        orders,
        issues,
        receipts,
        box,
      ] = await Promise.all([
        tx.get(db.doc("customers/" + s.customerCode)),
        tx.get(db.doc("stock_balances/" + s.marker + "-STORE")),
        tx.get(root.collection("local_balances").doc(s.sku)),
        tx.get(db.doc("stock_balances/" + s.marker + "-INST")),
        tx.get(root.collection("local_replenishments")),
        tx.get(root.collection("local_issues")),
        tx.get(root.collection("local_receipts")),
        tx.get(db.doc("warehouse_boxes/" + s.boxCode)),
      ]);
      assert.equal(customer.get("demoSeed"), s.marker);
      assert.equal(n(central, "qty_on_hand"), 18);
      assert.equal(n(central, "qty_reserved"), 0);
      assert.equal(n(central, "qty_available"), 18);
      assert.equal(n(institutional, "qty_on_hand"), 7);
      assert.equal(n(institutional, "qty_reserved"), 0);
      assert.equal(n(local, "qty_on_hand"), 1);
      assert.equal(n(box, "taken_units"), 2);
      assert.equal(orders.size, 1);
      assert.equal(issues.size, 1);
      assert.equal(receipts.size, 1);
      const order = orders.docs[0],
        issue = issues.docs[0],
        receipt = receipts.docs[0];
      if (requestId) assert.equal(order.id, requestId);
      for (const row of [order, issue, receipt, central, local, box]) {
        assert.equal(row.get("customer_code"), s.customerCode);
        assert.equal(row.get("stock_id"), s.stockId);
      }
      assert.equal(order.get("status"), "received");
      assert.equal(order.get("source"), "suggested");
      assert.equal(order.get("items").length, 1);
      assert.equal(order.get("items")[0].sku_code, s.sku);
      assert.equal(order.get("items")[0].quantity, 2);
      assert.equal(issue.get("items").length, 1);
      assert.equal(issue.get("items")[0].sku_code, s.sku);
      assert.equal(issue.get("items")[0].quantity, 1);
      assert.equal(receipt.id, order.get("receipt_id"));
      assert.equal(receipt.get("request_id"), order.id);
      assert.equal(receipt.get("order_id"), order.get("order_id"));
      assert.equal(receipt.get("status"), "received");
      assert.equal(n(receipt, "checked_count"), 1);
      const volume = await tx.get(receipt.ref.collection("volumes"));
      assert.equal(volume.size, 1);
      const v = volume.docs[0];
      assert.equal(v.get("code"), receipt.get("order_number") + "-V1");
      assert.equal(v.get("status"), "checked");
      for (const field of ["expected", "counted"]) {
        assert.equal(v.get(field).length, 1);
        assert.equal(v.get(field)[0].sku_code, s.sku);
        assert.equal(v.get(field)[0].quantity, 2);
      }
      if (checkSupplier) {
        const rows = await tx.get(
          db
            .collection("warehouse_boxes")
            .where("origin.receipt_id", "==", s.fornecedor.receiptId),
        );
        const labels = rows.docs
          .map((doc) => doc.get("supplier_box_code"))
          .sort();
        assert.deepEqual(labels, [...s.fornecedor.boxCodes].sort());
        assert.ok(
          rows.docs.every(
            (doc) =>
              doc.get("customer_code") === s.customerCode &&
              doc.get("stock_id") === s.stockId &&
              doc.get("status") !== "stored",
          ),
        );
        assert.equal(
          rows.docs.reduce(
            (sum, doc) =>
              sum +
              (doc.get("lines") || []).reduce(
                (q, line) => q + line.counted_qty,
                0,
              ),
            0,
          ),
          3,
        );
      }
      return {
        customerCode: s.customerCode,
        requestId: order.id,
        orderNumber: receipt.get("order_number"),
        central: 18,
        reserved: 0,
        local: 1,
        institutional: 7,
        received: 2,
        issued: 1,
        boxCode: v.get("code"),
        supplierChecked: checkSupplier,
      };
    },
    { readOnly: true },
  );
}

// Remove somente o cliente DEMO e seus documentos operacionais identificáveis.
// Eventos, movimentos, recibos de idempotência e os contadores do WMS são
// históricos do ensaio. A sequência compartilhada de caixas nunca é revertida.
const OPERATIONAL_COLLECTIONS = [
  "inbound_receipts",
  "inbound_items",
  "warehouse_boxes",
  "stock_balances",
  "stock_reservations",
  "orders",
  "order_items",
  "pick_tasks",
  "pick_lines",
  "pack_tasks",
  "packages",
  "package_items",
  "shipments",
  "shipment_items",
  "customer_requests",
  "client_request_status",
  "client_order_tracking",
  "client_inventory",
  "client_portal_status",
  "catalog_prices",
  "putaway_tasks",
];

async function cleanup({ runId }) {
  const s = spec(runId),
    { db } = await environment(runId);
  let count = 0;
  const profiles = ROLES.map((role) => db.doc("users/" + s.uids[role]));
  await db.runTransaction(async (tx) => {
    const snapshots = await tx.getAll(...profiles);
    for (const snapshot of snapshots) {
      if (!snapshot.exists) continue;
      if (snapshot.get("demoSeed") !== s.marker)
        throw new Error("O perfil não pertence a este ensaio DEMO.");
      tx.delete(snapshot.ref);
    }
  });
  const owner = db.doc("customers/" + s.customerCode),
    ownerSnapshot = await owner.get();
  if (!ownerSnapshot.exists) return { removed: 0, profiles: "revoked" };
  if (ownerSnapshot.get("demoSeed") !== s.marker)
    throw new Error("O cadastro não pertence a este ensaio DEMO.");
  const manifestRows = await manifest(s);
  const removals = new Map();
  function include(doc) {
    if (
      !doc.exists ||
      doc.ref.path === owner.path ||
      doc.ref.parent.id === "users"
    )
      return;
    if (doc.get("demoSeed") && doc.get("demoSeed") !== s.marker)
      throw new Error("Outro marcador DEMO no escopo do ensaio.");
    if (doc.get("customer_code") && doc.get("customer_code") !== s.customerCode)
      throw new Error("Documento de outro cliente no escopo do ensaio.");
    removals.set(doc.ref.path, doc);
  }
  // A árvore privada está ancorada no contrato marcado desta execução.
  async function descendants(ref) {
    for (const collection of await ref.listCollections()) {
      for (const child of (await collection.get()).docs) {
        await descendants(child.ref);
        include(child);
      }
    }
  }
  const access = db.doc("client_access/" + s.customerCode);
  const accessDoc = await access.get();
  if (accessDoc.exists && accessDoc.get("demoSeed") !== s.marker)
    throw new Error("Contrato DEMO sem o marcador esperado.");
  await descendants(access);
  for (const collection of OPERATIONAL_COLLECTIONS) {
    const rows = await db
      .collection(collection)
      .where("customer_code", "==", s.customerCode)
      .get();
    for (const row of rows.docs) include(row);
  }
  const registered = await db.getAll(
    ...[...manifestRows.keys()].map((path) => db.doc(path)),
  );
  for (const row of registered) {
    if (row.exists && row.get("demoSeed") !== s.marker)
      throw new Error("Colisão ao remover documento do manifesto DEMO.");
    include(row);
  }
  const docs = [...removals.values()];
  for (let i = 0; i < docs.length; i += 200) {
    const batch = db.batch();
    for (const doc of docs.slice(i, i + 200))
      batch.delete(doc.ref, { lastUpdateTime: doc.updateTime });
    await batch.commit();
    count += Math.min(200, docs.length - i);
  }
  await owner.delete({ lastUpdateTime: ownerSnapshot.updateTime });
  return { removed: count + 1, profiles: "revoked" };
}

module.exports = { spec, prepare, verify, cleanup };
