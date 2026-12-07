import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { entries } from "./manifesto.mjs";
import { applyFixtures } from "./runner.mjs";

async function conectarAoEmulador(t, projectId) {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  assert.equal(
    process.env.GCLOUD_PROJECT,
    "demo-seed-homolog",
    "Use o projeto isolado demo-seed-homolog.",
  );
  assert.match(
    host ?? "",
    /^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/,
    "O teste exige o emulador em loopback.",
  );
  const { Firestore } = await import("firebase-admin/firestore");
  const db = new Firestore({ projectId, host, ssl: false });
  t.after(() => db.terminate());
  return db;
}

test("ciclo completo e colisões da demonstração no emulador Firestore", async (t) => {
  const db = await conectarAoEmulador(t, "demo-seed-homolog");
  const refs = entries.map(({ path }) => db.doc(path));
  const outside = db.doc("customers/DEMO-SENTINELA-DO-TESTE");
  assert.ok(
    (await db.getAll(...refs, outside)).every((doc) => !doc.exists),
    "Inicie o emulador com banco vazio.",
  );

  // Até uma sentinela com o mesmo marcador deve sobreviver fora do manifesto.
  const sentinel = { name: "DEMO-Sentinela", demoSeed: "DEMO-seed-homolog" };
  await outside.create(sentinel);
  assert.equal(await applyFixtures(db, entries, "seed"), entries.length);
  const seeded = await db.getAll(...refs);
  assert.ok(
    seeded.every(
      (doc) => doc.exists && doc.get("demoSeed") === sentinel.demoSeed,
    ),
  );
  assert.equal(await applyFixtures(db, entries, "seed"), 0);
  assert.equal(await applyFixtures(db, entries, "clean"), entries.length);
  assert.equal(await applyFixtures(db, entries, "clean"), 0);
  assert.ok((await db.getAll(...refs)).every((doc) => !doc.exists));

  const colliding = refs.at(-1);
  const foreign = { name: "DEMO-Documento de outra origem" };
  await colliding.create(foreign);
  await assert.rejects(() => applyFixtures(db, entries, "seed"), /colisão/i);
  assert.ok(
    (await db.getAll(...refs.slice(0, -1))).every((doc) => !doc.exists),
  );

  const owned = { demoSeed: sentinel.demoSeed };
  await refs[0].create(owned);
  await assert.rejects(() => applyFixtures(db, entries, "clean"), /colisão/i);
  assert.deepEqual((await refs[0].get()).data(), owned);
  assert.deepEqual((await colliding.get()).data(), foreign);
  assert.deepEqual((await outside.get()).data(), sentinel);

  await Promise.all([refs[0].delete(), colliding.delete()]);
  // A chave funcional também é única no cadastro, mesmo com outro ID de documento.
  for (const [collection, field] of [
    ["collaborators", "cpf"],
    ["vehicles", "placa"],
  ]) {
    const example = entries.find(({ path }) =>
      path.startsWith(collection + "/"),
    );
    const duplicate = db.collection(collection).doc("DEMO-DUPLICADO-DO-TESTE");
    const externalData = { [field]: example.data[field] };
    await duplicate.create(externalData);
    await assert.rejects(() => applyFixtures(db, entries, "seed"));
    assert.ok((await db.getAll(...refs)).every((doc) => !doc.exists));
    assert.deepEqual((await duplicate.get()).data(), externalData);
    await duplicate.delete();
  }
  await outside.delete();
});

test("a CLI simula, aplica e limpa no namespace de homologação do emulador", async (t) => {
  const projectId = "dute-homolog";
  const db = await conectarAoEmulador(t, projectId);
  assert.deepEqual(
    await db.listCollections(),
    [],
    "Este teste exige um namespace vazio no emulador.",
  );

  const cli = fileURLToPath(new URL("./semear.mjs", import.meta.url));
  function executar(...flags) {
    return execFileSync(
      process.execPath,
      [cli, "--confirmo-homolog", ...flags],
      {
        encoding: "utf8",
        timeout: 30_000,
        env: {
          GCLOUD_PROJECT: projectId,
          GOOGLE_CLOUD_PROJECT: projectId,
          GCP_PROJECT: projectId,
          CLOUDSDK_CORE_PROJECT: projectId,
          FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
          GCE_METADATA_HOST: "127.0.0.1:9",
        },
      },
    );
  }

  const refs = entries.map(({ path }) => db.doc(path));
  assert.match(executar(), /dry-run/);
  assert.ok((await db.getAll(...refs)).every((doc) => !doc.exists));
  executar("--aplicar");
  assert.ok(
    (await db.getAll(...refs)).every(
      (doc) => doc.get("demoSeed") === "DEMO-seed-homolog",
    ),
  );

  const { FieldValue } = await import("firebase-admin/firestore");
  const {
    apagarRastrosDaTabelaIris,
    caminhoDaTabelaAntigaIris,
    caminhoDoEventoDaTabelaIris,
    caminhoDoReciboDaTabelaIris,
    garantirTabelaDoContratoIris,
    idDaOperacaoDaTabelaIris,
  } = await import("./tabela-iris.mjs");
  const { CONTRATO_DEMO_IRIS_ID, tabelaIris } = await import("./catalogo.mjs");
  const nova = db.doc(`price_tables/${tabelaIris.id}`);
  const recibo = db.doc(caminhoDoReciboDaTabelaIris);
  const evento = db.doc(caminhoDoEventoDaTabelaIris);
  await nova.delete();
  await apagarRastrosDaTabelaIris(db);
  const criada = await garantirTabelaDoContratoIris(db);
  const repetida = await garantirTabelaDoContratoIris(db);
  assert.ok(criada > 0);
  assert.equal(repetida, 0);
  const tabelas = await db
    .collection("price_tables")
    .where("customer_code", "==", "DEMO-IRIS")
    .get();
  assert.equal(tabelas.size, 1);
  assert.equal(tabelas.docs[0].get("vigente_de"), tabelaIris.vigente_de);
  assert.equal(tabelas.docs[0].get("validade_dias"), 30);
  assert.equal(tabelas.docs[0].get("contract_id"), CONTRATO_DEMO_IRIS_ID);
  assert.equal(tabelas.docs[0].get("operation_id"), idDaOperacaoDaTabelaIris);
  assert.equal((await recibo.get()).exists, true);
  assert.equal((await evento.get()).get("type"), "price_table.imported");
  await nova.update({
    demoSeed: FieldValue.delete(),
    fonte: { tipo: "fora-do-seed" },
  });
  await garantirTabelaDoContratoIris(db);
  assert.equal((await nova.get()).get("demoSeed"), "DEMO-seed-homolog");
  assert.equal((await nova.get()).get("fonte").tipo, "fora-do-seed");
  assert.equal((await nova.get()).get("validade_dias"), 30);
  await nova.update({ fonte: { tipo: "cadastro_contrato" } });
  assert.equal(await garantirTabelaDoContratoIris(db), 0);

  const antiga = db.doc(caminhoDaTabelaAntigaIris);
  await antiga.set({
    customer_code: "DEMO-IRIS",
    contract_id: null,
    demoSeed: "DEMO-seed-homolog",
    nome: "DEMO-Tabela antiga",
  });
  await nova.update({ demoSeed: FieldValue.delete() });
  executar("--aplicar");
  assert.equal((await antiga.get()).exists, false);
  assert.equal((await nova.get()).get("demoSeed"), "DEMO-seed-homolog");
  assert.equal((await nova.get()).get("contract_id"), CONTRATO_DEMO_IRIS_ID);
  executar("--aplicar");
  assert.equal((await nova.get()).get("demoSeed"), "DEMO-seed-homolog");
  assert.equal((await antiga.get()).exists, false);

  await antiga.set({
    customer_code: "DEMO-IRIS",
    contract_id: null,
    demoSeed: "DEMO-seed-homolog",
  });
  assert.match(executar("--apagar"), /dry-run/);
  assert.ok((await db.getAll(...refs)).every((doc) => doc.exists));
  assert.equal((await recibo.get()).exists, true);
  assert.equal((await evento.get()).exists, true);
  executar("--apagar", "--aplicar");
  assert.ok((await db.getAll(...refs)).every((doc) => !doc.exists));
  assert.equal((await antiga.get()).exists, false);
  assert.equal((await recibo.get()).exists, false);
  assert.equal((await evento.get()).exists, false);
});
