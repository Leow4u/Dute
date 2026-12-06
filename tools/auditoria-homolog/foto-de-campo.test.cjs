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
