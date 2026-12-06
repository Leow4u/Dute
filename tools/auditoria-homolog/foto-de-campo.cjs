"use strict";
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const projectId = "dute-homolog";
const bucketName = projectId + ".firebasestorage.app";
const webKey = "AIzaSyBPaH5X0wHbF_geH1zit0rwyJWmdb3Q7Ds";
const cleanupPermissions = ["storage.objects.get", "storage.objects.delete"];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function photoName(marker) {
  return (
    "ft_" +
    createHash("sha256")
      .update(marker + ":campo-photo")
      .digest("hex")
      .slice(0, 16) +
    ".png"
  );
}

async function metadata(file) {
  try {
    return (await file.getMetadata())[0];
  } catch (error) {
    if (Number(error.code) === 404) return null;
    throw error;
  }
}

function checkedUpload({ s, db, bucket, account, cleanup, atStage, upload }) {
  return async function uploadFieldPhoto({ orderNumber, fileName, bytes }) {
    assert.ok(/^\d{5,8}-\d{2}$/.test(orderNumber));
    assert.equal(fileName, photoName(s.marker));
    assert.ok(
      bytes instanceof Uint8Array &&
        bytes.byteLength >= 33 &&
        bytes.byteLength <= 512,
    );
    const png = Buffer.from(bytes);
    assert.ok(
      png.subarray(0, 8).equals(pngSignature) &&
        png.toString("ascii", 12, 16) === "IHDR" &&
        png.readUInt32BE(16) === 1 &&
        png.readUInt32BE(20) === 1,
    );
    const name = "os/" + orderNumber + "/fotos/" + fileName;
    assert.equal(bucket.name, bucketName);
    const file = bucket.file(name);
    const expectedOrder = async () => {
      const order = await db.doc("service_orders/" + orderNumber).get();
      assert.ok(
        order.exists &&
          order.get("customer_code") === s.customerCode &&
          order.get("equipe_uids")?.includes(account.uid),
      );
    };
    await atStage("ordem-campo", expectedOrder);
    await atStage("permissao-limpeza-storage", async () => {
      const [grants] = await bucket.iam.testPermissions(cleanupPermissions);
      if (!cleanupPermissions.every((key) => grants[key] === true))
        throw Object.assign(new Error("Limpeza do arquivo não autorizada."), {
          code: "permission-denied",
        });
    });
    await atStage("metadata-storage", async () =>
      assert.equal(await metadata(file), null),
    );
    // Pré-registro cobre a resposta de upload perdida; a Storage Rule permite apenas criação.
    // A limpeza só alcança a geração marcada desta execução, na OS do mesmo cliente e técnico.
    cleanup(async () => {
      const stored = await metadata(file);
      if (!stored) return;
      await expectedOrder();
      assert.ok(
        stored.name === name &&
          stored.bucket === bucketName &&
          stored.metadata?.audit_run === s.marker &&
          typeof stored.generation === "string" &&
          /^\d+$/.test(stored.generation),
      );
      await file.delete({ ifGenerationMatch: stored.generation });
    });
    const uploaded = await upload(name, png);
    assert.ok(
      uploaded.fullPath === name &&
        uploaded.bucket === bucketName &&
        uploaded.customMetadata?.audit_run === s.marker,
    );
    return name;
  };
}

function fieldPhotoClient({ s, db, app, account, cleanup, atStage, fromWms }) {
  const { getStorage } = fromWms("firebase-admin/storage");
  const bucket = getStorage(app).bucket(bucketName);
  const dependencies = createRequire(
    path.join(process.env.PLAYWRIGHT_TOOL_DIR, "package.json"),
  );
  const { initializeApp, deleteApp } = dependencies("firebase/app");
  const { getAuth, signInWithEmailAndPassword } = dependencies("firebase/auth");
  const {
    getStorage: clientStorage,
    ref,
    uploadBytes,
  } = dependencies("firebase/storage");
  const upload = async (name, bytes) => {
    const client = initializeApp(
      { projectId, apiKey: webKey, storageBucket: bucketName },
      "auditoria-campo-" + s.runId,
    );
    try {
      await atStage("identidade-campo", async () => {
        const cred = await signInWithEmailAndPassword(
          getAuth(client),
          account.email,
          account.password,
        );
        assert.equal(cred.user.uid, account.uid);
      });
      return await atStage("upload-campo", async () => {
        const storage = clientStorage(client);
        storage.maxUploadRetryTime = 30000;
        storage.maxOperationRetryTime = 30000;
        const result = await uploadBytes(ref(storage, name), bytes, {
          contentType: "image/png",
          customMetadata: { audit_run: s.marker },
        });
        return result.metadata;
      });
    } finally {
      await deleteApp(client);
    }
  };
  return checkedUpload({ s, db, bucket, account, cleanup, atStage, upload });
}
module.exports = { fieldPhotoClient, checkedUpload, photoName };
