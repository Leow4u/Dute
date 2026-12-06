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

function validatedPhoto(s, { orderNumber, fileName, bytes }) {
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
  return { name, png, orderNumber };
}
function checkedUpload({ s, db, bucket, account, cleanup, atStage, upload }) {
  return async function uploadFieldPhoto(input) {
    const { name, png, orderNumber } = validatedPhoto(s, input);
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

// O técnico usa Auth, Firestore e Storage do app publicado. O único objeto
// autorizado tem nome por execução e carrega o ator e o marcador nos metadados.
function matchesProof(value, name, png, marker, uid) {
  return (
    value?.bucket === bucketName &&
    value.fullPath === name &&
    value.contentType === "image/png" &&
    value.size === png.length &&
    value.customMetadata?.audit_run === marker &&
    value.customMetadata?.audit_actor === uid &&
    typeof value.generation === "string" &&
    /^\d+$/.test(value.generation)
  );
}
function storageError(error) {
  // O SDK converte qualquer 404 de getMetadata em object-not-found. Só
  // classificamos bucket ausente se o servidor o identificar explicitamente.
  if (!(error?.code === "storage/object-not-found" || error?.status === 404))
    return error;
  let response;
  try {
    response = JSON.parse(error.serverResponse)?.error;
  } catch {
    /* Mensagem não estruturada. */
  }
  if (
    response?.status === "BUCKET_NOT_FOUND" ||
    response?.errors?.some((e) => e.reason === "bucketNotFound") ||
    /^(?:the specified bucket does not exist|bucket not found|no such bucket)[.!]?$/i.test(
      response?.message ?? "",
    )
  )
    return Object.assign(new Error("Bucket indisponível."), {
      code: "storage/bucket-not-found",
    });
  if (error.status === 404 && error.code === "storage/unknown")
    return Object.assign(new Error("Destino não encontrado."), {
      code: "storage/target-not-found",
    });
  return error;
}
async function retainedUpload({
  s,
  account,
  input,
  client,
  physicalProof,
  atStage,
}) {
  assert.equal(s.customerCode, "DEMO-CAMPO-" + s.runId);
  assert.equal(physicalProof.status, "absent");
  const { name, png, orderNumber } = validatedPhoto(s, input);
  async function witness() {
    const order = await client.readOrder(orderNumber);
    assert.ok(
      order &&
        order.customer_code === s.customerCode &&
        order.status === "em_execucao" &&
        order.equipe_uids?.includes(account.uid),
    );
  }
  await atStage("ordem-campo", witness);
  await atStage("colisao-comprovante", async () => {
    const existing = await client.readPhoto(name);
    if (existing)
      throw Object.assign(new Error("Caminho ocupado."), {
        code: "already-exists",
      });
  });
  const metadata = {
    contentType: "image/png",
    customMetadata: { audit_run: s.marker, audit_actor: account.uid },
  };
  physicalProof.status = "uncertain";
  let reply;
  try {
    reply = await atStage("upload-campo", () =>
      client.send(name, png, metadata),
    );
  } catch (err) {
    // A recusa expressa do servidor ocorre antes de uma gravação. Em respostas
    // inconclusivas o mesmo técnico reconcilia o objeto antes da limpeza.
    if (
      [
        "storage/unauthorized",
        "storage/unauthenticated",
        "storage/unauthorized-app",
        "storage/bucket-not-found",
        "storage/project-not-found",
        "storage/target-not-found",
        "storage/quota-exceeded",
      ].includes(err?.code)
    ) {
      physicalProof.status = "absent";
      throw err;
    }
    const persisted = await atStage("validar-comprovante", () =>
      client.readPhoto(name),
    );
    if (!persisted) {
      physicalProof.status = "absent";
      throw err;
    }
    await atStage("validar-comprovante", async () => {
      assert.ok(matchesProof(persisted, name, png, s.marker, account.uid));
      await witness();
    });
    physicalProof.status = "verified";
    return name;
  }
  await atStage("validar-comprovante", async () => {
    const persisted = await client.readPhoto(name);
    assert.ok(
      matchesProof(reply, name, png, s.marker, account.uid) &&
        matchesProof(persisted, name, png, s.marker, account.uid) &&
        reply.generation === persisted.generation,
    );
    await witness();
  });
  physicalProof.status = "verified";
  return name;
}
function fieldPhotoClient({
  s,
  db,
  app,
  account,
  cleanup,
  atStage,
  fromWms,
  physicalProof,
}) {
  const dependencies = createRequire(
    path.join(process.env.PLAYWRIGHT_TOOL_DIR, "package.json"),
  );
  const { initializeApp, deleteApp } = dependencies("firebase/app");
  const { getAuth, signInWithEmailAndPassword } = dependencies("firebase/auth");
  const { getStorage, ref, uploadBytes, getMetadata } =
    dependencies("firebase/storage");
  async function withTechnician(work) {
    const client = initializeApp(
      { projectId, apiKey: webKey, storageBucket: bucketName },
      "auditoria-campo-" + s.runId,
    );
    try {
      await atStage("identidade-campo", async () => {
        const credential = await signInWithEmailAndPassword(
          getAuth(client),
          account.email,
          account.password,
        );
        assert.equal(credential.user.uid, account.uid);
      });
      const storage = getStorage(client);
      storage.maxUploadRetryTime = 30000;
      storage.maxOperationRetryTime = 30000;
      return await work({
        async send(name, bytes, metadata) {
          try {
            return (await uploadBytes(ref(storage, name), bytes, metadata))
              .metadata;
          } catch (error) {
            throw storageError(error);
          }
        },
        async readPhoto(name) {
          try {
            return await getMetadata(ref(storage, name));
          } catch (error) {
            const cause = storageError(error);
            if (cause.code === "storage/object-not-found") return null;
            throw cause;
          }
        },
        async readOrder(numero) {
          const { getFirestore, getDocFromServer, doc } =
            dependencies("firebase/firestore");
          const snap = await getDocFromServer(
            doc(getFirestore(client), "service_orders", numero),
          );
          return snap.data();
        },
      });
    } finally {
      await deleteApp(client);
    }
  }
  if (physicalProof)
    return (input) =>
      withTechnician((client) =>
        retainedUpload({ s, account, input, client, physicalProof, atStage }),
      );
  const { getStorage: adminStorage } = fromWms("firebase-admin/storage");
  return checkedUpload({
    s,
    db,
    bucket: adminStorage(app).bucket(bucketName),
    account,
    cleanup,
    atStage,
    upload: (name, bytes) =>
      withTechnician((client) =>
        atStage("upload-campo", () =>
          client.send(name, bytes, {
            contentType: "image/png",
            customMetadata: { audit_run: s.marker },
          }),
        ),
      ),
  });
}
module.exports = {
  fieldPhotoClient,
  checkedUpload,
  photoName,
  retainedUpload,
  storageError,
};
