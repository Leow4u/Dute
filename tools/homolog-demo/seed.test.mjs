import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { applyFixtures, assertHomolog, parseArgs } from "./runner.mjs";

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
        update(ref, data) {
          assert.ok(documents.has(ref.path));
          writes.push(ref.path);
          documents.set(ref.path, { ...documents.get(ref.path), ...data });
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

test("exige GCLOUD_PROJECT apontando explicitamente para a homologação", () => {
  for (const env of [
    {},
    { GOOGLE_CLOUD_PROJECT: project },
    { GCLOUD_PROJECT: "" },
    { GCLOUD_PROJECT: "outro-projeto" },
    { GCLOUD_PROJECT: project, FIRESTORE_EMULATOR_HOST: "198.51.100.1:8188" },
    {
      GCLOUD_PROJECT: project,
      FIRESTORE_EMULATOR_HOST: "localhost.example:8188",
    },
  ]) {
    assert.throws(() => assertHomolog(env));
  }
  assert.doesNotThrow(() => assertHomolog({ GCLOUD_PROJECT: project }));
  assert.doesNotThrow(() =>
    assertHomolog({
      GCLOUD_PROJECT: project,
      FIRESTORE_EMULATOR_HOST: "127.0.0.1:8188",
    }),
  );
});

test("recusa indicações conflitantes do projeto", () => {
  for (const key of [
    "PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "CLOUDSDK_PROJECT",
    "GOOGLE_CLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "GCP_PROJECT",
  ]) {
    assert.throws(() =>
      assertHomolog({ GCLOUD_PROJECT: project, [key]: "outro-projeto" }),
    );
    assert.doesNotThrow(() =>
      assertHomolog({ GCLOUD_PROJECT: project, [key]: project }),
    );
  }
});

test("as duas operações simulam por padrão e exigem confirmação até para simular", () => {
  for (const [action, flags] of [
    ["seed", []],
    ["clean", ["--apagar"]],
  ]) {
    for (const options of [[], ["--dry-run"], ["--aplicar"]]) {
      assert.throws(() => parseArgs([...flags, ...options]));
      assert.deepEqual(
        parseArgs(["--confirmo-homolog", ...flags, ...options]),
        {
          action,
          dryRun: !options.includes("--aplicar"),
        },
      );
    }
  }
  for (const extra of [
    ["--dry-run", "--aplicar"],
    ["--desconhecido"],
    ["--confirmo-homolog"],
    ["outro"],
  ]) {
    assert.throws(() => parseArgs(["--confirmo-homolog", ...extra]));
  }
});

test("a CLI lista o manifesto completo em dry-run sem abrir conexões de rede", async () => {
  const { entries } = await import("./manifesto.mjs");
  const script = fileURLToPath(new URL("./semear.mjs", import.meta.url));
  // Uma tentativa de usar rede (inclusive via gRPC) falha imediatamente no subprocesso.
  const noNetwork = `
    import { Socket } from "node:net";
    import { registerHooks } from "node:module";
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (context.parentURL?.endsWith("/semear.mjs") && specifier.startsWith("firebase-admin/")) {
          throw new Error("Inicialização do Admin SDK pela CLI no dry-run");
        }
        return nextResolve(specifier, context);
      }
    });
    Socket.prototype.connect = () => { throw new Error("Rede indisponível no dry-run"); };
    globalThis.fetch = () => { throw new Error("Rede indisponível no dry-run"); };
  `;
  for (const flags of [[], ["--apagar"]]) {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "data:text/javascript," + encodeURIComponent(noNetwork),
        script,
        "--confirmo-homolog",
        ...flags,
      ],
      { encoding: "utf8", env: { GCLOUD_PROJECT: project }, timeout: 20_000 },
    );
    assert.equal(result.status, 0, result.stderr);
    const lines = result.stdout.trim().split(/\r?\n/);
    assert.match(lines[0], /dry-run/);
    const paths = lines.slice(1).map((line) => line.split(/\s+/)[0]);
    const {
      caminhoDaTabelaAntigaIris,
      caminhoDoEventoDaTabelaIris,
      caminhoDoReciboDaTabelaIris,
    } = await import("./tabela-iris.mjs");
    const esperados = entries.map(({ path }) => path);
    if (flags.includes("--apagar")) {
      esperados.push(
        caminhoDaTabelaAntigaIris,
        caminhoDoReciboDaTabelaIris,
        caminhoDoEventoDaTabelaIris,
      );
    }
    assert.deepEqual(paths.sort(), esperados.sort());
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

test("popular atualiza apenas o CNPJ da Íris marcada e preserva as edições do cadastro", async () => {
  const path = "customers/DEMO-IRIS";
  const entry = {
    database: "(default)",
    path,
    data: { name: "DEMO-Íris", document: "11.222.333/0001-81" },
  };
  const cadastro = {
    demoSeed: marker,
    name: "DEMO-Íris editada",
    document: null,
  };
  const { db, documents } = firestore([[path, cadastro]]);
  assert.equal(await applyFixtures(db, [entry], "seed"), 1);
  assert.deepEqual(documents.get(path), {
    ...cadastro,
    document: entry.data.document,
  });
  assert.equal(await applyFixtures(db, [entry], "seed"), 0);
  const outro = firestore([[path, { document: null }]]);
  await assert.rejects(
    () => applyFixtures(outro.db, [entry], "seed"),
    /Colisão/,
  );
  assert.deepEqual(outro.writes, []);
});
