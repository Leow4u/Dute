import assert from "node:assert/strict";
import { describe, it } from "node:test";

import sharp from "sharp";

import {
  bytesDaMiniatura,
  caminhoDaFotoDoCliente,
  itensComMiniatura,
  LADO_DA_MINIATURA,
  miniaturaParaOEmail,
  recorteCentral,
  tipoPelaAssinatura,
  type ArquivosDaMiniatura,
  type ArquivoGuardado,
} from "./miniatura-do-estoque.js";

const BUCKET = "demo-dute-operations.appspot.com";
const CLIENTE = "DEMO-BTG";

async function png(largura: number, altura: number, pintar: (x: number, y: number) => [number, number, number]): Promise<Buffer> {
  const cru = Buffer.alloc(largura * altura * 3);
  for (let y = 0; y < altura; y += 1) {
    for (let x = 0; x < largura; x += 1) {
      const [r, g, b] = pintar(x, y);
      const i = (y * largura + x) * 3;
      cru[i] = r;
      cru[i + 1] = g;
      cru[i + 2] = b;
    }
  }
  return sharp(cru, { raw: { width: largura, height: altura, channels: 3 } }).png().toBuffer();
}

async function corDoMiolo(jpeg: Buffer): Promise<[number, number, number]> {
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  const x = Math.floor(info.width / 2);
  const y = Math.floor(info.height / 2);
  const i = (y * info.width + x) * info.channels;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

function urlDaFoto(caminho: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(BUCKET)}/o/${encodeURIComponent(caminho)}?alt=media&token=origem`;
}

function memoria(): ArquivosDaMiniatura & { leituras: string[] } {
  const arquivos = new Map<string, ArquivoGuardado>();
  const leituras: string[] = [];
  return {
    leituras,
    async ler(caminho) {
      leituras.push(caminho);
      return arquivos.get(caminho) ?? null;
    },
    async gravar(caminho, bytes, token) {
      arquivos.set(caminho, { bytes, contentType: "image/jpeg", token });
    },
  };
}

describe("recorte quadrado", () => {
  it("foto em pé, deitada e quadrada", () => {
    assert.deepEqual(recorteCentral(300, 900), { left: 0, top: 300, lado: 300 });
    assert.deepEqual(recorteCentral(900, 300), { left: 300, top: 0, lado: 300 });
    assert.deepEqual(recorteCentral(400, 400), { left: 0, top: 0, lado: 400 });
  });

  it("a miniatura fica 96×96 e guarda o miolo", async () => {
    const emPe = await png(4, 8, (_x, y) => (y < 2 ? [255, 0, 0] : y >= 6 ? [0, 0, 255] : [0, 180, 0]));
    const deitada = await png(8, 4, (x) => (x < 2 ? [255, 0, 0] : x >= 6 ? [0, 0, 255] : [0, 180, 0]));
    const quadrada = await png(4, 4, () => [0, 180, 0]);
    for (const origem of [emPe, deitada, quadrada]) {
      const jpeg = await bytesDaMiniatura(origem);
      assert.equal(tipoPelaAssinatura(jpeg), "image/jpeg");
      const meta = await sharp(jpeg).metadata();
      assert.equal(meta.width, LADO_DA_MINIATURA);
      assert.equal(meta.height, LADO_DA_MINIATURA);
      const [r, g, b] = await corDoMiolo(jpeg);
      assert.ok(g > r && g > b, `miolo verde, veio ${r},${g},${b}`);
    }
  });

  it("fonte inválida não vira miniatura", async () => {
    await assert.rejects(() => bytesDaMiniatura(Buffer.from("não é imagem")));
    await assert.rejects(() => bytesDaMiniatura(Buffer.from([0xff, 0xd8, 0xff, 0x00])));
  });
});

describe("miniatura no e-mail", () => {
  it("gera, guarda e reaproveita; URL quebrada e outro cliente ficam sem foto", async () => {
    const arquivos = memoria();
    const foto = urlDaFoto("product-photos/DEMO-BTG/polo-em-pe.png");
    arquivos.gravar(
      "product-photos/DEMO-BTG/polo-em-pe.png",
      await png(4, 8, (_x, y) => (y >= 2 && y < 6 ? [0, 180, 0] : [255, 0, 0])),
      "origem",
    );
    const primeira = await miniaturaParaOEmail({
      url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos, novoToken: () => "token-demo",
    });
    assert.match(primeira, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/demo-dute-operations\.appspot\.com\/o\/product-photos%2FDEMO-BTG%2Fthumbs%2F/);
    assert.match(primeira, /token=token-demo$/);
    const leiturasDepois = arquivos.leituras.length;
    const segunda = await miniaturaParaOEmail({ url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos });
    assert.equal(segunda, primeira);
    assert.equal(arquivos.leituras.length, leiturasDepois + 1, "a segunda vez só lê a miniatura");

    const quebrada = await miniaturaParaOEmail({
      url: urlDaFoto("product-photos/DEMO-BTG/quebrada.png"),
      cliente: CLIENTE,
      bucket: BUCKET,
      arquivos,
    });
    assert.equal(quebrada, "");
    await arquivos.gravar("product-photos/DEMO-BTG/lixo.png", Buffer.from("<html>não é imagem</html>"), "t");
    assert.equal(await miniaturaParaOEmail({
      url: urlDaFoto("product-photos/DEMO-BTG/lixo.png"), cliente: CLIENTE, bucket: BUCKET, arquivos,
    }), "");
    assert.equal(caminhoDaFotoDoCliente(urlDaFoto("product-photos/OUTRO/polo.png"), BUCKET, CLIENTE), null);
    assert.equal(await miniaturaParaOEmail({
      url: urlDaFoto("product-photos/OUTRO/polo.png"), cliente: CLIENTE, bucket: BUCKET, arquivos,
    }), "");
    assert.equal(await miniaturaParaOEmail({
      url: "https://exemplo.invalid/polo.jpg", cliente: CLIENTE, bucket: BUCKET, arquivos,
    }), "");
  });

  it("SKU sem miniatura utilizável sai do e-mail: a URL original não aparece", () => {
    const origem = urlDaFoto("product-photos/DEMO-BTG/polo.png");
    const itens = itensComMiniatura(
      [{ codigo: "DEMO.POLO.P", foto_url: origem }, { codigo: "DEMO.POLO.M" }],
      new Map([[origem, ""]]),
    );
    assert.equal(itens?.[0]?.foto_url, undefined);
    assert.equal(itens?.[1]?.foto_url, undefined);
    const comThumb = itensComMiniatura(
      [{ foto_url: origem }],
      new Map([[origem, "https://firebasestorage.googleapis.com/v0/b/demo/o/thumbs%2Fa.jpg?alt=media&token=demo"]]),
    );
    assert.match(comThumb?.[0]?.foto_url ?? "", /thumbs/);
  });
});
