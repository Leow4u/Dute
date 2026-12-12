import assert from "node:assert/strict";
import { describe, it } from "node:test";

import sharp from "sharp";

import {
  baixarComPrazo,
  bytesDaMiniatura,
  caminhoDaFotoDoCliente,
  caminhoDaMiniatura,
  CONCORRENCIA_DAS_MINIATURAS,
  itensComMiniatura,
  LADO_DA_MINIATURA,
  miniaturaParaOEmail,
  PRAZO_DO_DOWNLOAD_MS,
  recorteCentral,
  resolverMiniaturas,
  tipoPelaAssinatura,
  urlsDeFotoDoEvento,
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

  it("a rotação EXIF entra antes do recorte", async () => {
    const largura = 80;
    const altura = 40;
    const cru = Buffer.alloc(largura * altura * 3);
    for (let y = 0; y < altura; y += 1) {
      for (let x = 0; x < largura; x += 1) {
        const i = (y * largura + x) * 3;
        const vermelho = y < altura / 2;
        cru[i] = vermelho ? 255 : 0;
        cru[i + 2] = vermelho ? 0 : 255;
      }
    }
    const pngExif = await sharp(cru, { raw: { width: largura, height: altura, channels: 3 } }).png().withMetadata({ orientation: 6 }).toBuffer();
    const jpeg = await bytesDaMiniatura(pngExif);
    const { data } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
    assert.ok(data[2]! > 200 && data[0]! < 40, `o topo da foto em pé fica azul, veio ${data[0]},${data[1]},${data[2]}`);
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

  it("a geração do arquivo entra na chave: foto nova não reaproveita a antiga", async () => {
    const arquivos = memoria();
    const origem = "product-photos/DEMO-BTG/polo.png";
    const foto = urlDaFoto(origem);
    await arquivos.gravar(origem, await png(4, 4, () => [0, 180, 0]), "origem");
    let versao = "1";
    const comVersao: ArquivosDaMiniatura = {
      versao: async (caminho) => (caminho === origem ? versao : null),
      ler: (caminho) => arquivos.ler(caminho),
      gravar: (caminho, bytes, token) => arquivos.gravar(caminho, bytes, token),
    };
    const primeira = await miniaturaParaOEmail({
      url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos: comVersao, novoToken: () => "token-1",
    });
    assert.equal(primeira.includes(encodeURIComponent(caminhoDaMiniatura(CLIENTE, origem, "1"))), true);
    const segunda = await miniaturaParaOEmail({ url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos: comVersao });
    assert.equal(segunda, primeira);
    versao = "2";
    const terceira = await miniaturaParaOEmail({
      url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos: comVersao, novoToken: () => "token-2",
    });
    assert.notEqual(terceira, primeira);
    assert.match(terceira, /token=token-2$/);
  });

  it("tempo esgotado no download vira quadrado cinza", async () => {
    const foto = urlDaFoto("product-photos/DEMO-BTG/lenta.png");
    const arquivos: ArquivosDaMiniatura = {
      async ler() {
        try {
          await baixarComPrazo(
            (signal) => new Promise((resolve, reject) => {
              signal.addEventListener("abort", () => reject(new Error("tempo esgotado")), { once: true });
            }),
            20,
          );
          return { bytes: Buffer.alloc(0), contentType: "image/png", token: "t" };
        } catch {
          return null;
        }
      },
      async gravar() {
        throw new Error("não grava");
      },
    };
    assert.equal(await miniaturaParaOEmail({ url: foto, cliente: CLIENTE, bucket: BUCKET, arquivos }), "");
    await assert.rejects(
      () => baixarComPrazo((signal) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("abortado")), { once: true });
      }), 15),
      /tempo esgotado/,
    );
    assert.equal(PRAZO_DO_DOWNLOAD_MS, 10_000);
  });

  it("sharp que não carrega deixa o quadrado cinza e não grava", async () => {
    const arquivos = memoria();
    const origem = "product-photos/DEMO-BTG/polo.png";
    await arquivos.gravar(origem, await png(4, 4, () => [0, 180, 0]), "origem");
    let gravou = false;
    const vigia: ArquivosDaMiniatura = {
      ler: (caminho) => arquivos.ler(caminho),
      gravar: async (caminho, bytes, token) => {
        gravou = true;
        await arquivos.gravar(caminho, bytes, token);
      },
    };
    const resultado = await miniaturaParaOEmail({
      url: urlDaFoto(origem),
      cliente: CLIENTE,
      bucket: BUCKET,
      arquivos: vigia,
      carregarSharp: async () => {
        throw new Error("binário ausente");
      },
    });
    assert.equal(resultado, "");
    assert.equal(gravou, false);
    const semBinario = await miniaturaParaOEmail({
      url: urlDaFoto(origem),
      cliente: CLIENTE,
      bucket: BUCKET,
      arquivos: vigia,
      carregarSharp: async () => null,
    });
    assert.equal(semBinario, "");
    assert.equal(gravou, false);
  });
});

describe("fotos que o e-mail mostra", () => {
  it("mais de 10 itens gera só as 10 primeiras, duas de cada vez, na ordem", async () => {
    const urls = Array.from({ length: 12 }, (_, indice) => urlDaFoto(`product-photos/DEMO-BTG/${indice}.png`));
    const escolhidas = urlsDeFotoDoEvento({ items: urls.map((photo_url) => ({ photo_url })) });
    assert.deepEqual(escolhidas, urls.slice(0, 10));
    const comBuraco = urlsDeFotoDoEvento({
      items: [
        { photo_url: urls[0] },
        { photo_url: "  " },
        { photo_url: urls[0] },
        { photo_url: "http://inseguro.example/foto.png" },
        ...urls.slice(1, 11).map((photo_url) => ({ photo_url })),
      ],
    });
    assert.deepEqual(comBuraco, [urls[0]!, ...urls.slice(1, 7)]);
    assert.equal(comBuraco.includes(urls[7]!), false);

    let emCurso = 0;
    let pico = 0;
    const ordem: string[] = [];
    const liberar: Array<() => void> = [];
    let seguir = false;
    const feito = resolverMiniaturas(escolhidas, (url) => new Promise((resolve) => {
      emCurso += 1;
      pico = Math.max(pico, emCurso);
      ordem.push(url);
      const soltar = () => {
        emCurso -= 1;
        resolve(`thumb-${url}`);
      };
      if (seguir) soltar();
      else liberar.push(soltar);
    }));
    assert.equal(ordem.length, CONCORRENCIA_DAS_MINIATURAS);
    assert.deepEqual(ordem, escolhidas.slice(0, CONCORRENCIA_DAS_MINIATURAS));
    liberar.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ordem.length, CONCORRENCIA_DAS_MINIATURAS + 1);
    assert.equal(ordem[CONCORRENCIA_DAS_MINIATURAS], escolhidas[CONCORRENCIA_DAS_MINIATURAS]);
    seguir = true;
    while (liberar.length > 0) liberar.shift()?.();
    const prontas = await feito;
    assert.equal(prontas.size, 10);
    assert.equal(pico, CONCORRENCIA_DAS_MINIATURAS);
    assert.equal(prontas.get(escolhidas[0]!)?.startsWith("thumb-"), true);

    let picoAlto = 0;
    let emCursoAlto = 0;
    const segurando: Array<() => void> = [];
    let seguirAlto = false;
    const acima = resolverMiniaturas(escolhidas, (url) => new Promise((resolve) => {
      emCursoAlto += 1;
      picoAlto = Math.max(picoAlto, emCursoAlto);
      const soltar = () => {
        emCursoAlto -= 1;
        resolve(url);
      };
      if (seguirAlto) soltar();
      else segurando.push(soltar);
    }), 9);
    assert.equal(segurando.length, 3);
    seguirAlto = true;
    while (segurando.length > 0) segurando.shift()?.();
    await acima;
    assert.equal(picoAlto, 3);
  });
});
