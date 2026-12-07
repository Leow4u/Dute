"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const { ambienteDoEnsaio } = require("./contas.cjs");
const wms = createRequire(path.resolve(__dirname, "../../functions/wms/package.json"));
const { initializeApp, applicationDefault, deleteApp } = wms("firebase-admin/app");
const { getFirestore, FieldValue } = wms("firebase-admin/firestore");
const { getAuth } = wms("firebase-admin/auth");
const stocks = wms("./lib/domain/customer-stocks.js");
const depot = wms("./lib/domain/local-depot-access.js");
const customer = "BTG Pactual";
const sourceID = "store";

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

function emailHash(value) {
  return hash(String(value || "").trim().toLowerCase());
}

async function accountForCheck(db, auth, emailDigest) {
  assert.match(emailDigest || "", /^[a-f0-9]{64}$/, "Informe o SHA-256 do e-mail da conta a verificar.");
  const profiles = await db.collection("users").where("customer_code", "==", customer).get();
  const matches = profiles.docs.filter(doc => emailHash(doc.get("email")) === emailDigest);
  assert.equal(matches.length, 1, "Selecione uma única conta existente do BTG.");
  const id = matches[0].id;
  const user = await auth.getUser(id);
  assert.ok(!user.disabled && emailHash(user.email) === emailDigest, "A conta precisa estar ativa no Firebase Auth.");
  return { uid: id, role: "cliente", customer_code: customer };
}

async function accessAt(tx, db, actor, id, registry) {
  const visibleStocks = new Set(registry.stocks.map(stock => stock.stock_id));
  const allowed = visibleStocks.has(id);
  const flags = allowed && await depot.depotPortalFlags(tx, db, customer, id, visibleStocks);
  let read = false;
  try {
    await depot.assertLocalDepot(tx, db, actor, customer, id, "read");
    read = true;
  } catch (error) {
    if (!["permission-denied", "failed-precondition"].includes(error.code)) throw error;
  }
  const listed = flags?.local_depot_enabled === true;
  assert.equal(read, listed, "O menu e a autorização de consulta do depósito divergem.");
  return { estoque: allowed, telas_do_deposito: listed, consulta_direta: read };
}

async function inspect(tx, db, actor, digest) {
  const ref = stocks.stockCollection(db, customer);
  const [stockDocs, profile, registry, settings] = await Promise.all([
    tx.get(ref),
    tx.get(db.collection("users").doc(actor.uid)),
    stocks.authorizedStockRegistry(tx, db, actor, customer),
    depot.localDepotSettings(tx, db, customer, sourceID),
  ]);
  assert.ok(stocks.eligibleStockUser(profile.data(), customer) && emailHash(profile.get("email")) === digest,
    "O cadastro da conta mudou. Confira o cliente e o acesso ao portal.");
  const source = stockDocs.docs.find(doc => doc.id === sourceID);
  const targets = stockDocs.docs.filter(doc => doc.get("name") === "LOCAL");
  assert.equal(source?.get("name"), "STORE", "Origem STORE não encontrada.");
  assert.equal(targets.length, 1, "O cadastro precisa conter exatamente um destino LOCAL.");
  const target = targets[0];
  for (const doc of [source, target]) {
    assert.equal(doc.get("customer_code"), customer, "Cliente divergente no cadastro do estoque.");
    assert.equal(doc.get("stock_id"), doc.id, "Identificador divergente no cadastro do estoque.");
    assert.ok(Array.isArray(doc.get("allowed_user_ids")), "O estoque precisa ter acessos explícitos.");
  }
  assert.ok(settings.enabled, "O depósito do STORE está desativado.");
  const incoming = await tx.get(target.ref.collection("local_settings").doc("source"));
  const linked = settings.destination_stock_id === target.id && incoming.get("stock_id") === sourceID;
  assert.ok(linked || (settings.destination_stock_id === null && !incoming.exists),
    "Existe um vínculo divergente. Confira o depósito antes de continuar.");
  const historyCollections = ["local_replenishments", "local_issues", "local_balances", "local_receipts", "local_policies"];
  const [store, local, own, history] = await Promise.all([
    accessAt(tx, db, actor, sourceID, registry),
    accessAt(tx, db, actor, target.id, registry),
    depot.localDepotSettings(tx, db, customer, target.id),
    Promise.all(historyCollections.map(name => tx.get(target.ref.collection(name).limit(1)))),
  ]);
  if (linked) {
    assert.equal(store.telas_do_deposito, false, "O depósito ainda aparece no STORE.");
    assert.equal(local.telas_do_deposito, local.estoque, "O acesso ao depósito diverge do acesso ao LOCAL.");
  }
  const grants = [source, target].map(doc => [doc.get("allowed_user_ids"), doc.get("furniture_write_user_ids")]);
  return {
    source: source.ref,
    destinationID: target.id,
    linked,
    grantsHash: hash(JSON.stringify([grants, settings.operator_ids, settings.connection_manager_ids])),
    report: {
      vinculado: linked, destino: target.id, STORE: store, LOCAL: local,
      cadastro_do_local: {
        deposito_habilitado: own.enabled,
        abastece_outro_estoque: Boolean(own.destination_stock_id),
        operadores_cadastrados: own.operator_ids.length,
        operadores_exclusivos_do_local: own.operator_ids.filter(uid => !settings.operator_ids.includes(uid)).length,
        uf_local: own.destination_state,
        uf_store: settings.destination_state,
        historico: historyCollections.filter((_, index) => !history[index].empty),
      },
    },
  };
}

async function main() {
  const runID = ambienteDoEnsaio();
  const action = process.env.ACAO_DEPOSITO;
  assert.ok(["conferir-deposito-btg", "vincular-deposito-btg"].includes(action), "Operação desconhecida.");
  const apply = action === "vincular-deposito-btg";
  const digest = process.env.CONTA_SHA256;
  const app = initializeApp({ projectId: "dute-homolog", credential: applicationDefault() });
  try {
    const db = getFirestore(app);
    const actor = await accountForCheck(db, getAuth(app), digest);
    const before = await db.runTransaction(async tx => {
      const state = await inspect(tx, db, actor, digest);
      if (apply && !state.linked) {
        await depot.setLocalDepotDestinationInTransaction(tx, db, customer, sourceID, state.destinationID, null);
        tx.set(state.source.collection("local_settings").doc("depot"), {
          updated_by: "homologacao-vinculo-btg/" + runID,
          updated_at: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      return state;
    }, apply ? {} : { readOnly: true });
    console.log("Situação encontrada", JSON.stringify(before.report));
    if (apply) {
      const after = await db.runTransaction(tx => inspect(tx, db, actor, digest), { readOnly: true });
      assert.ok(after.linked && after.destinationID === before.destinationID, "Vínculo não confirmado.");
      assert.equal(after.grantsHash, before.grantsHash, "Os acessos mudaram entre as conferências.");
      console.log(before.linked ? "Vínculo já existente e conferido" : "Vínculo aplicado e conferido", JSON.stringify(after.report));
    }
  } finally {
    await deleteApp(app);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
