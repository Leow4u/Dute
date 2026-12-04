import assert from "node:assert/strict";
import test from "node:test";

import { applyFixtures, assertHomolog } from "./runner.mjs";

const project = "dute-homolog";
const marker = "DEMO-seed-homolog";
const fixtures = ["DEMO-AURORA", "DEMO-LUA"].map((name) => ({
  database: "(default)",
  path: `customers/${name}`,
  data: { name },
}));

function firestore(initialDocuments = []) {
  const documents = new Map(initialDocuments);
  const writes = [];
  const db = {
    doc: (path) => ({ path }),
    async runTransaction(callback) {
      return callback({
        async getAll(...refs) {
          return refs.map((ref) => ({
            ref,
            exists: documents.has(ref.path),
            get: (field) => documents.get(ref.path)?.[field],
          }));
        },
        create(ref, data) {
          assert.ok(!documents.has(ref.path));
          writes.push(ref.path);
          documents.set(ref.path, data);
        },
        delete(ref) {
          writes.push(ref.path);
          documents.delete(ref.path);
        },
      });
    },
  };
  return { db, documents, writes };
}

test("exige um projeto explícito de homologação", () => {
  for (const env of [
    {},
    { GCLOUD_PROJECT: project },
    { GOOGLE_CLOUD_PROJECT: "" },
    { GOOGLE_CLOUD_PROJECT: "outro-projeto" },
    {
      GOOGLE_CLOUD_PROJECT: project,
      FIRESTORE_EMULATOR_HOST: "localhost:8080",
    },
  ]) {
    assert.throws(() => assertHomolog(env));
  }
  assert.doesNotThrow(() => assertHomolog({ GOOGLE_CLOUD_PROJECT: project }));
});

test("recusa indicações conflitantes do projeto", () => {
  for (const key of [
    "PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "CLOUDSDK_PROJECT",
    "GCLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "GCP_PROJECT",
  ]) {
    assert.throws(() =>
      assertHomolog({ GOOGLE_CLOUD_PROJECT: project, [key]: "outro-projeto" }),
    );
    assert.doesNotThrow(() =>
      assertHomolog({ GOOGLE_CLOUD_PROJECT: project, [key]: project }),
    );
  }
});

test("repetir o seed preserva as edições e recria apenas o que falta", async () => {
  const { db, documents, writes } = firestore();

  await applyFixtures(db, fixtures, "seed");
  for (const { path, data } of fixtures) {
    assert.equal(documents.get(path).name, data.name);
    assert.equal(documents.get(path).demoSeed, marker);
  }
  assert.equal(writes.length, fixtures.length);

  const [edited, missing] = fixtures;
  documents.set(edited.path, { name: "DEMO-EDIÇÃO", demoSeed: marker });
  await applyFixtures(db, fixtures, "seed");
  assert.equal(documents.get(edited.path).name, "DEMO-EDIÇÃO");
  assert.equal(writes.length, fixtures.length);

  documents.delete(missing.path);
  await applyFixtures(db, fixtures, "seed");
  assert.equal(documents.get(missing.path).name, missing.data.name);
  assert.equal(writes.length, fixtures.length + 1);
});

test("a limpeza pode ser repetida e alcança somente os caminhos do manifesto", async () => {
  const outside = [
    ["customers/DEMO-FORA", { name: "DEMO-FORA", demoSeed: marker }],
    ["customers/OUTRO", { name: "OUTRO" }],
  ];
  const { db, documents, writes } = firestore(outside);
  await applyFixtures(db, fixtures, "seed");

  await applyFixtures(db, fixtures, "clean");
  assert.deepEqual([...documents], outside);
  assert.equal(writes.length, fixtures.length * 2);
  await applyFixtures(db, fixtures, "clean");
  assert.deepEqual([...documents], outside);
  assert.equal(writes.length, fixtures.length * 2);
});

for (const action of ["seed", "clean"]) {
  test(`${action} interrompe antes de gravar quando um caminho pertence a outro registro`, async () => {
    const [first, conflicting] = fixtures;
    for (const data of [
      conflicting.data,
      { ...conflicting.data, demoSeed: "DEMO-outro" },
    ]) {
      const initial = [[conflicting.path, data]];
      if (action === "clean") {
        initial.unshift([first.path, { ...first.data, demoSeed: marker }]);
      }
      const { db, documents, writes } = firestore(initial);
      await assert.rejects(() => applyFixtures(db, fixtures, action));
      assert.deepEqual(writes, []);
      assert.deepEqual([...documents], initial);
    }
  });
}
