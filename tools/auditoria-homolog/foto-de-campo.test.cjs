"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkedUpload, photoName } = require("./foto-de-campo.cjs");
const projectBucket = "dute-homolog.firebasestorage.app";
function fixture() {
  const s = { marker: "fixture-foto", customerCode: "DEMO-QA" };
  const fileName = photoName(s.marker),
    orderNumber = "12345-67",
    uid = "tecnico-ficticio";
  const name = "os/" + orderNumber + "/fotos/" + fileName;
  const bytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j/FkAAAAASUVORK5CYII=",
    "base64",
  );
  const p = { fileName, orderNumber, bytes },
    callbacks = [],
    calls = [];
  const data = { customer_code: s.customerCode, equipe_uids: [uid] };
  const db = {
    doc(key) {
      assert.equal(key, "service_orders/" + orderNumber);
      return { get: async () => ({ exists: true, get: (f) => data[f] }) };
    },
  };
  const state = { stored: null, canDelete: true };
  const file = {
    getMetadata: async () => {
      if (!state.stored) throw Object.assign(Error(), { code: 404 });
      return [state.stored];
    },
    async delete(opts) {
      assert.equal(opts.ifGenerationMatch, state.stored.generation);
      state.stored = null;
      calls.push("delete");
    },
  };
  const bucket = {
    name: projectBucket,
    file: (key) => {
      assert.equal(key, name);
      return file;
    },
    iam: {
      testPermissions: async () => [
        {
          "storage.objects.get": true,
          "storage.objects.delete": state.canDelete,
        },
      ],
    },
  };
  const upload = async (key, b) => {
    calls.push("upload");
    assert.ok(callbacks.length && key === name && b.equals(bytes));
    state.stored = {
      bucket: projectBucket,
      name,
      metadata: { audit_run: s.marker },
      generation: "18446744073709551610",
    };
    if (state.loseResponse) throw Error();
    return {
      fullPath: name,
      bucket: projectBucket,
      customMetadata: { audit_run: s.marker },
    };
  };
  const run = checkedUpload({
    s,
    db,
    bucket,
    account: { uid },
    cleanup: (f) => callbacks.push(f),
    atStage: (_, f) => f(),
    upload,
  });
  return { run, p, callbacks, calls, data, state, name };
}
test("foto sintética passa pela identidade do campo e limpa exatamente a geração criada", async () => {
  const f = fixture();
  assert.equal(await f.run(f.p), f.name);
  await f.callbacks[0]();
  assert.deepEqual(f.calls, ["upload", "delete"]);
  assert.equal(f.state.stored, null);
});
test("falta de permissão de limpeza, arquivo preexistente, OS ou nome alheio impedem envio", async () => {
  for (const inject of [
    (f) => {
      f.state.canDelete = false;
    },
    (f) => {
      f.state.stored = {};
    },
    (f) => {
      f.data.customer_code = "outro";
    },
    (f) => {
      f.data.equipe_uids = [];
    },
    (f) => {
      f.p.fileName = "outra.png";
    },
    (f) => {
      f.p.bytes = Buffer.alloc(48);
    },
  ]) {
    const f = fixture();
    inject(f);
    await assert.rejects(f.run(f.p));
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.callbacks, []);
  }
});
test("limpa após resposta de upload perdida, preserva arquivo se o marcador ou a OS mudou", async () => {
  const f = fixture();
  f.state.loseResponse = true;
  await assert.rejects(f.run(f.p));
  await f.callbacks[0]();
  assert.deepEqual(f.calls, ["upload", "delete"]);
  for (const change of [
    (x) => {
      x.state.stored.metadata.audit_run = "outra";
    },
    (x) => {
      x.data.customer_code = "outro";
    },
    (x) => {
      x.state.stored.generation = "incerta";
    },
  ]) {
    const g = fixture();
    await g.run(g.p);
    change(g);
    await assert.rejects(g.callbacks[0]());
    assert.deepEqual(g.calls, ["upload"]);
  }
});

function retainedFixture() {
  const { retainedUpload } = require("./foto-de-campo.cjs");
  const runId = "123456789-3",
    s = {
      runId,
      marker: "sintetico-" + runId,
      customerCode: "DEMO-CAMPO-" + runId,
    };
  const account = { uid: "campo-sintetico" };
  const common = fixture(),
    input = { ...common.p, fileName: photoName(s.marker) };
  const order = {
    customer_code: s.customerCode,
    status: "em_execucao",
    equipe_uids: [account.uid],
  };
  const physicalProof = { status: "absent" };
  const state = { stored: null },
    log = [];
  const denied = (code) => Object.assign(Error(), { code });
  const client = {
    readOrder: async (numero) => {
      assert.equal(numero, input.orderNumber);
      log.push("order");
      return order;
    },
    readPhoto: async (name) => {
      assert.equal(
        name,
        "os/" + input.orderNumber + "/fotos/" + input.fileName,
      );
      log.push("read");
      if (state.errorOnRead) throw denied(state.errorOnRead);
      return state.stored;
    },
    send: async (name, bytes, metadata) => {
      log.push("write");
      if (state.reject) throw denied(state.reject);
      const data = {
        bucket: projectBucket,
        fullPath: name,
        size: bytes.length,
        contentType: metadata.contentType,
        customMetadata: metadata.customMetadata,
        generation: "18446744073709551611",
      };
      state.stored = { ...data };
      if (state.corruptActor)
        state.stored.customMetadata = {
          ...metadata.customMetadata,
          audit_actor: "outro",
        };
      if (state.corruptSize) state.stored.size += 1;
      if (state.responseLost) throw Error();
      if (state.lostVisibility) state.errorOnRead = "storage/unknown";
      return data;
    },
  };
  return {
    input,
    log,
    state,
    order,
    physicalProof,
    s,
    async run() {
      return retainedUpload({
        s,
        account,
        input,
        client,
        physicalProof,
        atStage: (_, fn) => fn(),
      });
    },
  };
}
test("retenção usa técnico, lê OS, confirma ausência e relê titular, geração, nome e tamanho", async () => {
  const f = retainedFixture();
  const path = await f.run();
  assert.equal(
    path,
    "os/" + f.input.orderNumber + "/fotos/" + f.input.fileName,
  );
  assert.equal(f.physicalProof.status, "verified");
  assert.deepEqual(f.log, ["order", "read", "write", "read", "order"]);
  await assert.rejects(f.run());
});
test("nega colisões, OS de terceiro e falta de leitura antes de enviar qualquer byte", async () => {
  for (const change of [
    (f) => (f.state.stored = { generation: "4" }),
    (f) => (f.order.equipe_uids = []),
    (f) => (f.order.customer_code = "real"),
    (f) => (f.s.customerCode = "real"),
    (f) => (f.state.errorOnRead = "storage/unauthorized"),
  ]) {
    const f = retainedFixture();
    change(f);
    await assert.rejects(f.run());
    assert.ok(!f.log.includes("write"));
    assert.equal(f.physicalProof.status, "absent");
  }
});
test("recusa de gravação limpa o grupo e distingue bucket ausente de falta de acesso", async () => {
  for (const code of [
    "storage/unauthorized",
    "storage/unauthenticated",
    "storage/bucket-not-found",
    "storage/project-not-found",
    "storage/quota-exceeded",
  ]) {
    const f = retainedFixture();
    f.state.reject = code;
    await assert.rejects(f.run(), (e) => e.code === code);
    assert.equal(f.physicalProof.status, "absent");
    assert.equal(f.state.stored, null);
  }
});
test("reconcilia a resposta perdida sem nova escrita e não declara preservado um arquivo sem confirmação", async () => {
  const f = retainedFixture();
  f.state.responseLost = true;
  await f.run();
  assert.equal(f.physicalProof.status, "verified");
  assert.equal(f.log.filter((x) => x === "write").length, 1);
  for (const field of ["lostVisibility", "corruptSize", "corruptActor"]) {
    const g = retainedFixture();
    g.state[field] = true;
    await assert.rejects(g.run());
    assert.equal(g.physicalProof.status, "uncertain");
  }
  const g = retainedFixture();
  g.state.reject = "storage/unknown";
  await assert.rejects(g.run());
  assert.equal(g.physicalProof.status, "absent");
});

test("404 genérico de objeto não é evidência de bucket ausente", () => {
  const { storageError } = require("./foto-de-campo.cjs");
  const missing = {
    code: "storage/object-not-found",
    serverResponse: '{"error":{"code":404,"message":"Not Found."}}',
  };
  assert.equal(storageError(missing), missing);
  const bucket = {
    ...missing,
    serverResponse:
      '{"error":{"code":404,"message":"The specified bucket does not exist."}}',
  };
  assert.equal(storageError(bucket).code, "storage/bucket-not-found");
  assert.equal(
    storageError({ code: "storage/unknown", status: 404 }).code,
    "storage/target-not-found",
  );
});
