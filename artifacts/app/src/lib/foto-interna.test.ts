import { crc32 } from "node:zlib";
import { JSDOM } from "jsdom";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prepararFotoInterna } from "./foto-interna";

const marca = "foto-sintetica";

function jpegComExif(largura = 40, altura = 30) {
  const canvas = createCanvas(largura, altura);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#c00";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0f0";
  for (let x = 16; x < canvas.width; x += 3) ctx.fillRect(x, 0, 1, canvas.height);
  const jpeg = canvas.toBuffer("image/jpeg", 8);
  // TIFF little-endian com um ImageDescription (ASCII), dentro de APP1/Exif.
  const descricao = Buffer.from(marca + "\0");
  const tiff = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x0e, 1, 2, 0, descricao.length, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0"), tiff, descricao]);
  const app1 = Buffer.from([0xff, 0xe1, 0, 0]);
  app1.writeUInt16BE(exif.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), app1, exif, jpeg.subarray(2)]);
}

beforeEach(() => {
  // Canvas nativo: os pixels passam por um codec real também nos testes Node.
  vi.stubGlobal("createImageBitmap", async (arquivo: File) => {
    const imagem = await loadImage(Buffer.from(await arquivo.arrayBuffer()));
    return Object.assign(imagem, { close: vi.fn() });
  });
  vi.stubGlobal("document", { createElement: () => createCanvas(1, 1) });
});

afterEach(() => vi.unstubAllGlobals());

describe("fotos da interface interna", () => {
  it("a JPEG de 40 × 30 abaixo de 2 MB perde o segmento EXIF e mantém a imagem legível", async () => {
    const original = jpegComExif();
    expect(original.byteLength).toBeLessThan(2 * 1024 * 1024);
    expect(original.includes("Exif\0\0")).toBe(true);
    expect(original.includes(marca)).toBe(true);

    const pronta = await prepararFotoInterna(new File([Uint8Array.from(original)], "teste.jpg", { type: "image/jpeg" }));
    const bytes = Buffer.from(await pronta.arrayBuffer());
    // O JPEG de baixa qualidade fica maior ao recodificar. O original continua proibido.
    expect(pronta.size).toBeGreaterThan(original.byteLength);
    expect(pronta.name).toBe("teste.jpg");
    expect(pronta.type).toBe("image/jpeg");
    expect(bytes.includes("Exif\0\0")).toBe(false);
    expect(bytes.includes(marca)).toBe(false);
    const imagem = await loadImage(bytes);
    expect([imagem.width, imagem.height]).toEqual([40, 30]);
    const ctx = createCanvas(40, 30).getContext("2d");
    ctx.drawImage(imagem, 0, 0);
    expect(ctx.getImageData(5, 5, 1, 1).data[0]).toBeGreaterThan(190);
  });

  it("reconhece a JPEG de uma câmera sem MIME nem extensão", async () => {
    const semTipo = new File([Uint8Array.from(jpegComExif())], "captura");
    const pronta = await prepararFotoInterna(semTipo);
    expect(pronta.name).toBe("captura.jpg");
    expect(pronta.type).toBe("image/jpeg");
    expect(Buffer.from(await pronta.arrayBuffer()).includes(marca)).toBe(false);
  });

  it.each(["image/png", "image/webp"] as const)("mantém o tipo, nome e transparência de %s sem devolver o original", async (tipo) => {
    const nome = "teste." + tipo.split("/")[1];
    const pixels = createCanvas(20, 10);
    const bytes = tipo === "image/png" ? pixels.toBuffer(tipo) : pixels.toBuffer(tipo, 80);
    const original = new File([Uint8Array.from(bytes)], nome, { type: tipo });
    const pronta = await prepararFotoInterna(original, { manterTipo: true });
    expect(pronta).not.toBe(original);
    expect([pronta.type, pronta.name]).toEqual([tipo, nome]);
    const ctx = createCanvas(20, 10).getContext("2d");
    ctx.drawImage(await loadImage(Buffer.from(await pronta.arrayBuffer())), 0, 0);
    expect(ctx.getImageData(0, 0, 1, 1).data[3]).toBe(0);
  });

  it("reduz uma foto grande do catálogo a 2000 px antes de enviar", async () => {
    const bytes = createCanvas(3200, 1600).toBuffer("image/png");
    const original = new File([Uint8Array.from(bytes)], "teste.png", { type: "image/png" });
    const pronta = await prepararFotoInterna(original);
    const imagem = await loadImage(Buffer.from(await pronta.arrayBuffer()));
    expect([pronta.name, pronta.type]).toEqual(["teste.jpg", "image/jpeg"]);
    expect([imagem.width, imagem.height]).toEqual([2000, 1000]);
  });

  it("impede que uma imagem ilegível ou uma falha do encoder envie o original", async () => {
    const ilegivel = new File(["Exif"], "teste.jpg", { type: "image/jpeg" });
    await expect(prepararFotoInterna(ilegivel)).rejects.toMatchObject({ code: "invalid-argument" });

    vi.stubGlobal("document", { createElement: () => Object.assign(createCanvas(1, 1), { toBlob: (pronto: (blob: null) => void) => pronto(null) }) });
    const legivel = new File([Uint8Array.from(jpegComExif())], "sem-mime.JPEG");
    await expect(prepararFotoInterna(legivel)).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("preserva os bytes do PDF", async () => {
    const pdf = new File(["%PDF-"], "teste.pdf", { type: "application/pdf" });
    expect(await prepararFotoInterna(pdf)).toBe(pdf);
  });
});

describe("imagens anexadas como documentos", () => {
  it("retira o EXIF do scan sem reduzir as dimensões nem mudar o formato", async () => {
    const arquivo = new File([Uint8Array.from(jpegComExif(2600, 180))], "digitalizacao.jpg", { type: "image/jpeg" });
    const pronto = await prepararFotoInterna(arquivo, { documento: true });
    const bytes = Buffer.from(await pronto.arrayBuffer());
    expect([pronto.type, pronto.name]).toEqual([arquivo.type, arquivo.name]);
    expect(bytes.includes("Exif\0\0")).toBe(false);
    const imagem = await loadImage(bytes);
    expect([imagem.width, imagem.height]).toEqual([2600, 180]);
  });

  it.each(["image/jpeg", "image/png", "image/webp"] as const)("preserva os bytes de %s sem metadados EXIF", async (tipo) => {
    const imagem = createCanvas(2300, 20);
    const bytes = tipo === "image/png" ? imagem.toBuffer(tipo) : imagem.toBuffer(tipo, 80);
    const arquivo = new File([Uint8Array.from(bytes)], "digitalizacao", { type: tipo });
    expect(await prepararFotoInterna(arquivo, { documento: true })).toBe(arquivo);
  });

  it("reconhece EXIF pela assinatura da foto renomeada como documento", async () => {
    const disfarce = new File([Uint8Array.from(jpegComExif())], "arquivo.pdf", { type: "application/pdf" });
    const limpo = await prepararFotoInterna(disfarce, { documento: true });
    expect(limpo.type).toBe("image/jpeg");
    expect(Buffer.from(await limpo.arrayBuffer()).includes(marca)).toBe(false);
    // O destino de uma proposta já foi reservado como PDF.
    await expect(prepararFotoInterna(disfarce, { manterTipo: true })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("preserva o GIF comum e recusa a extensão de aplicativo XMP", async () => {
    const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
    const arquivo = (bytes: Buffer) => new File([Uint8Array.from(bytes)], "animacao.gif", { type: "image/gif" });
    const desenho = arquivo(gif);
    expect(await prepararFotoInterna(desenho, { documento: true })).toBe(desenho);
    const xmp = Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from("XMP DataXMP"), Buffer.from([4]), Buffer.from("Exif"), Buffer.from([0])]);
    const comExif = arquivo(Buffer.concat([gif.subarray(0, -1), xmp, gif.subarray(-1)]));
    await expect(prepararFotoInterna(comExif, { documento: true })).rejects.toThrow(/metadados da imagem animada/);
  });

  it("preserva o SVG vetorial e recusa a foto incorporada ou os metadados", async () => {
    const dom = new JSDOM();
    vi.stubGlobal("DOMParser", dom.window.DOMParser);
    const svg = (corpo: string) => new File(['<svg xmlns="http://www.w3.org/2000/svg">', corpo, "</svg>"], "vetor.svg", { type: "image/svg+xml" });
    try {
      const desenho = svg('<circle r="5" />');
      expect(await prepararFotoInterna(desenho, { documento: true })).toBe(desenho);
      await expect(prepararFotoInterna(svg('<image href="data:image/jpeg;base64,/9g=" />'), { documento: true })).rejects.toThrow(/imagem incorporada/);
      await expect(prepararFotoInterna(svg("<metadata>Exif</metadata>"), { documento: true })).rejects.toThrow(/metadados/);
    } finally {
      dom.window.close();
    }
  });

  it("mantém os quadros de APNG e recusa a animação que precisaria ser achatada para tirar EXIF", async () => {
    const png = createCanvas(10, 10).toBuffer("image/png");
    const fimDoCabecalho = 33;
    function bloco(tipo: string, dados: Buffer) {
      const bytes = Buffer.alloc(dados.length + 12);
      bytes.writeUInt32BE(dados.length);
      bytes.write(tipo, 4);
      dados.copy(bytes, 8);
      bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
      return bytes;
    }
    const controleDaAnimacao = bloco("acTL", Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]));
    const quadro = Buffer.alloc(26);
    quadro.writeUInt32BE(10, 4);
    quadro.writeUInt32BE(10, 8);
    const partes = [png.subarray(0, fimDoCabecalho), controleDaAnimacao, bloco("fcTL", quadro)];
    const original = (adicionais: Buffer[]) => new File([Uint8Array.from(Buffer.concat([...partes, ...adicionais, png.subarray(fimDoCabecalho)]))], "procedimento.png", { type: "image/png" });
    const semExif = original([]);
    expect(await prepararFotoInterna(semExif, { documento: true })).toBe(semExif);
    const comExif = original([bloco("eXIf", Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]))]);
    await expect(prepararFotoInterna(comExif, { documento: true })).rejects.toThrow(/metadados da imagem animada/);
  });
});
