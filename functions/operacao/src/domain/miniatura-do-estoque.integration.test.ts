import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import sharp from "sharp";

import { arquivosDoBucket, miniaturaParaOEmail } from "./miniatura-do-estoque.js";

/**
 * A miniatura no emulador de Storage: grava o JPEG 96×96 com o token do
 * Firebase e, na segunda chamada, reaproveita. Fonte inválida não gera arquivo.
 */

const PROJECT_ID = "demo-dute-operacao";
const BUCKET = "demo-dute-operacao.appspot.com";
const CLIENTE = "DEMO-BTG";

let app: ReturnType<typeof initializeApp>;

before(() => {
  assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST, "Execute este teste pelo emulador de Storage.");
  app = initializeApp({ projectId: PROJECT_ID, storageBucket: BUCKET }, `miniatura-${Date.now()}`);
});

after(async () => {
  await deleteApp(app);
});

async function pngEmPe(): Promise<Buffer> {
  const largura = 8;
  const altura = 24;
  const cru = Buffer.alloc(largura * altura * 3);
  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      const i = (y * largura + x) * 3;
      const verde = y >= 8 && y < 16;
      cru[i] = verde ? 0 : 220;
      cru[i + 1] = verde ? 180 : 0;
      cru[i + 2] = 0;
    }
  }
  return sharp(cru, { raw: { width: largura, height: altura, channels: 3 } }).png().toBuffer();
}

describe("miniatura no Storage", () => {
  it("grava o quadrado de 96 e reaproveita; lixo e outro cliente não geram foto", async () => {
    const bucket = getStorage(app).bucket(BUCKET);
    const arquivos = arquivosDoBucket(bucket);
    const origem = "product-photos/DEMO-BTG/polo-em-pe.png";
    await bucket.file(origem).save(await pngEmPe(), { contentType: "image/png", resumable: false });
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(BUCKET)}/o/${encodeURIComponent(origem)}?alt=media&token=origem`;
    const primeira = await miniaturaParaOEmail({ url, cliente: CLIENTE, bucket: BUCKET, arquivos, novoToken: () => "token-demo" });
    assert.match(primeira, /token=token-demo$/);
    const caminho = decodeURIComponent(new URL(primeira).pathname.split("/o/")[1] ?? "");
    const [bytes] = await bucket.file(caminho).download();
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.width, 96);
    assert.equal(meta.height, 96);
    assert.equal(meta.format, "jpeg");
    const segunda = await miniaturaParaOEmail({ url, cliente: CLIENTE, bucket: BUCKET, arquivos });
    assert.equal(segunda, primeira);

    const lixo = "product-photos/DEMO-BTG/quebrada.png";
    await bucket.file(lixo).save(Buffer.from("não é imagem"), { contentType: "image/png", resumable: false });
    const urlLixo = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(BUCKET)}/o/${encodeURIComponent(lixo)}?alt=media&token=lixo`;
    assert.equal(await miniaturaParaOEmail({ url: urlLixo, cliente: CLIENTE, bucket: BUCKET, arquivos }), "");
    const deOutro = origem.replace("DEMO-BTG", "OUTRO");
    const urlOutro = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(BUCKET)}/o/${encodeURIComponent(deOutro)}?alt=media&token=x`;
    assert.equal(await miniaturaParaOEmail({ url: urlOutro, cliente: CLIENTE, bucket: BUCKET, arquivos }), "");
  });
});
