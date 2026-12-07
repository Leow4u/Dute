"use strict";
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
const { spec } = require("../homolog-estoque-local/fixture.cjs");

const projectId = "dute-homolog";
const bucketName = projectId + ".firebasestorage.app";
const webKey = "AIzaSyBPaH5X0wHbF_geH1zit0rwyJWmdb3Q7Ds";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+bFRsAAAAASUVORK5CYII=", "base64");

function createProductPhotoProbe({ s, db, app, account, cleanup, fromWms, call }) {
  return async function uploadProductPhoto(lineId) {
    const expected = spec(s.runId);
    assert.equal(s.customerCode, expected.customerCode);
    assert.equal(s.marker, expected.marker);
    assert.equal(app.options.projectId, projectId);
    assert.match(lineId, /^inbi_[\w.-]+$/);
    const line = await db.doc("inbound_items/" + lineId).get();
    assert.equal(line.get("customer_code"), expected.customerCode);
    assert.equal(line.get("stock_id"), expected.institutionalId);
    assert.equal(line.get("product_registration"), "new");
    assert.equal(line.get("client_item_code"), expected.item.code.replace(/-POL\.M$/, "-AVISO.U"));
    const bucket = fromWms("firebase-admin/storage").getStorage(app).bucket(bucketName);
    const needed = ["storage.objects.get", "storage.objects.delete"];
    try {
      const [allowed] = await bucket.iam.testPermissions(needed);
      if (!needed.every(permission => allowed[permission] === true)) return null;
    } catch (error) {
      if (Number(error.code) === 403) return null;
      throw error;
    }
    const filename = "amostra.png";
    const target = await call("wms", "createProductPhotoUploadTarget", {
      customer_code: s.customerCode, client_item_code: lineId, sdk_upload: true,
      file_name: filename, content_type: "image/png", size_bytes: png.length,
    });
    const name = target.storage_path;
    const prefix = "product-photos/" + s.customerCode.replace(/[^\w.-]/g, "_") + "/" + lineId + "/";
    assert.ok(name.startsWith(prefix) && /^\d{4}-\d{2}\/\d+-amostra\.png$/.test(name.slice(prefix.length)));
    const stored = bucket.file(name);
    assert.equal((await stored.exists())[0], false);
    cleanup(async () => {
      let metadata;
      try { [metadata] = await stored.getMetadata(); }
      catch (error) { if (Number(error.code) === 404) return; throw error; }
      assert.equal(metadata.name, name);
      assert.equal(metadata.bucket, bucketName);
      assert.equal(metadata.metadata?.audit_run, s.marker);
      assert.equal(metadata.metadata?.audit_actor, account.uid);
      assert.match(String(metadata.generation), /^\d+$/);
      await stored.delete({ifGenerationMatch:metadata.generation});
    });

    const sdk = createRequire(path.join(process.env.PLAYWRIGHT_TOOL_DIR, "package.json"));
    const { initializeApp, deleteApp } = sdk("firebase/app");
    const { getAuth, signInWithEmailAndPassword } = sdk("firebase/auth");
    const { getStorage, ref, uploadBytes, getDownloadURL } = sdk("firebase/storage");
    const client = initializeApp({projectId, apiKey:webKey, storageBucket:bucketName}, "conferencia-" + s.runId);
    try {
      const session = await signInWithEmailAndPassword(getAuth(client), account.email, account.password);
      assert.equal(session.user.uid, account.uid);
      const storage = getStorage(client);
      storage.maxOperationRetryTime = 30000;
      storage.maxUploadRetryTime = 30000;
      const object = ref(storage, name);
      const write = await uploadBytes(object, png, {contentType:"image/png", customMetadata:{audit_run:s.marker, audit_actor:account.uid}});
      assert.equal(write.metadata.fullPath, name);
      assert.equal(write.metadata.bucket, bucketName);
      return { path:name, url: await getDownloadURL(object) };
    } finally {
      await deleteApp(client);
    }
  };
}
module.exports = { createProductPhotoProbe };
