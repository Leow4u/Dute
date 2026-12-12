/**
 * Miniatura quadrada da foto do aviso de estoque.
 *
 * O e-mail mostra 48×48. A imagem já nasce quadrada, 96×96 (duas vezes, para
 * a tela retina), recortada no centro. Sem `object-fit`: o Gmail e o Outlook
 * para Windows não recortam e esticam a foto em pé.
 *
 * Gera na hora de montar o e-mail e guarda no Storage, no prefixo do cliente.
 * O SKU antigo, sem miniatura, ganha uma na primeira vez. A URL é a do token
 * do Firebase, a mesma do cadastro: abre sem sessão e não vence. Fonte
 * inválida, de outro cliente ou que não é imagem não vira `<img>`: o e-mail
 * fica no quadrado cinza.
 */
import { createHash, randomUUID } from "node:crypto";

import { getStorage } from "firebase-admin/storage";
import sharp from "sharp";

type BucketAdmin = ReturnType<ReturnType<typeof getStorage>["bucket"]>;

export const LADO_DA_MINIATURA = 96;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;

export type Recorte = { left: number; top: number; lado: number };

/** O quadrado central. Foto em pé corta em cima e embaixo; deitada, nas laterais. */
export function recorteCentral(largura: number, altura: number): Recorte {
  const lado = Math.min(largura, altura);
  return {
    left: Math.floor((largura - lado) / 2),
    top: Math.floor((altura - lado) / 2),
    lado,
  };
}

export function tipoPelaAssinatura(bytes: Buffer): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

/** JPEG 96×96 do miolo da foto. Recusa o que não é imagem ou não tem medida. */
export async function bytesDaMiniatura(origem: Buffer): Promise<Buffer> {
  if (!tipoPelaAssinatura(origem)) throw new Error("não é imagem");
  const imagem = sharp(origem, { failOn: "error", limitInputPixels: MAX_PIXELS });
  const meta = await imagem.metadata();
  const largura = meta.width ?? 0;
  const altura = meta.height ?? 0;
  if (largura < 1 || altura < 1) throw new Error("sem medida");
  const recorte = recorteCentral(largura, altura);
  return imagem
    .extract({ left: recorte.left, top: recorte.top, width: recorte.lado, height: recorte.lado })
    .resize(LADO_DA_MINIATURA, LADO_DA_MINIATURA, { fit: "fill" })
    .jpeg({ quality: 80 })
    .toBuffer();
}

/**
 * O objeto da foto no bucket deste cliente. O id do caminho segue
 * `productPhotoPath` do WMS: só o prefixo do cliente, nunca uma URL solta.
 */
export function caminhoDaFotoDoCliente(url: string, bucket: string, cliente: string): string | null {
  let path = "";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return null;
    const firebasePrefix = `/v0/b/${encodeURIComponent(bucket)}/o/`;
    if (parsed.hostname === "firebasestorage.googleapis.com" && parsed.pathname.startsWith(firebasePrefix)) {
      path = decodeURIComponent(parsed.pathname.slice(firebasePrefix.length));
    } else if (parsed.hostname === "storage.googleapis.com" && parsed.pathname.startsWith(`/${bucket}/`)) {
      path = decodeURIComponent(parsed.pathname.slice(bucket.length + 2));
    }
  } catch {
    return null;
  }
  const customerId = cliente.replace(/[^\w.-]/g, "_").slice(0, 900);
  if (
    !path ||
    path.split("/").some((part) => !part || part === "." || part === "..") ||
    ![`product-photos/${customerId}/`, `customers/${customerId}/product-photos/`].some((prefix) => path.startsWith(prefix))
  ) {
    return null;
  }
  return path;
}

export function caminhoDaMiniatura(cliente: string, origem: string): string {
  const customerId = cliente.replace(/[^\w.-]/g, "_").slice(0, 900);
  const nome = createHash("sha256").update(origem).digest("hex").slice(0, 40);
  return `product-photos/${customerId}/thumbs/${nome}.jpg`;
}

/** A URL pública do token. Não usa o emulador: o cliente de e-mail abre o domínio do Firebase. */
export function urlComToken(bucket: string, caminho: string, token: string): string {
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(caminho)}?alt=media&token=${encodeURIComponent(token)}`;
}

export type ArquivoGuardado = { bytes: Buffer; contentType: string; token: string };

/** O Storage visto pela miniatura. O teste troca por um mapa em memória. */
export type ArquivosDaMiniatura = {
  ler(caminho: string): Promise<ArquivoGuardado | null>;
  gravar(caminho: string, bytes: Buffer, token: string): Promise<void>;
};

/**
 * A URL da miniatura, ou "" quando não dá para gerar. "" é o quadrado cinza:
 * o e-mail não recebe a URL original.
 */
export async function miniaturaParaOEmail(input: {
  url: string;
  cliente: string;
  bucket: string;
  arquivos: ArquivosDaMiniatura;
  novoToken?: () => string;
}): Promise<string> {
  const origem = caminhoDaFotoDoCliente(input.url, input.bucket, input.cliente);
  if (!origem) return "";
  const destino = caminhoDaMiniatura(input.cliente, origem);
  const pronta = await input.arquivos.ler(destino);
  if (pronta?.token && pronta.contentType === "image/jpeg" && tipoPelaAssinatura(pronta.bytes) === "image/jpeg") {
    return urlComToken(input.bucket, destino, pronta.token);
  }
  const fonte = await input.arquivos.ler(origem);
  if (!fonte || fonte.bytes.length === 0 || fonte.bytes.length > MAX_BYTES || !tipoPelaAssinatura(fonte.bytes)) return "";
  let jpeg: Buffer;
  try {
    jpeg = await bytesDaMiniatura(fonte.bytes);
  } catch {
    return "";
  }
  if (tipoPelaAssinatura(jpeg) !== "image/jpeg") return "";
  const token = input.novoToken?.() ?? randomUUID();
  try {
    await input.arquivos.gravar(destino, jpeg, token);
  } catch {
    const gravada = await input.arquivos.ler(destino).catch(() => null);
    if (gravada?.token && tipoPelaAssinatura(gravada.bytes) === "image/jpeg") {
      return urlComToken(input.bucket, destino, gravada.token);
    }
    return "";
  }
  return urlComToken(input.bucket, destino, token);
}

/** O bucket do Admin SDK. A gravação só cria: se outra chamada ganhou, quem lê de novo pega o token dela. */
export function arquivosDoBucket(bucket: BucketAdmin): ArquivosDaMiniatura {
  return {
    async ler(caminho) {
      const arquivo = bucket.file(caminho);
      const [existe] = await arquivo.exists();
      if (!existe) return null;
      const [meta] = await arquivo.getMetadata();
      const tamanho = Number(meta.size ?? 0);
      if (Number.isFinite(tamanho) && tamanho > MAX_BYTES) return null;
      const [bytes] = await arquivo.download();
      const token = String(meta.metadata?.firebaseStorageDownloadTokens ?? "").split(",")[0];
      return { bytes, contentType: meta.contentType ?? "", token };
    },
    async gravar(caminho, bytes, token) {
      await bucket.file(caminho).save(bytes, {
        contentType: "image/jpeg",
        metadata: { metadata: { firebaseStorageDownloadTokens: token } },
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    },
  };
}

export function miniaturasDoBucket(bucket: BucketAdmin): (url: string, cliente: string) => Promise<string> {
  const arquivos = arquivosDoBucket(bucket);
  return (url, cliente) => miniaturaParaOEmail({ url, cliente, bucket: bucket.name, arquivos }).catch(() => "");
}

export function urlsDeFotoDoEvento(payload: Record<string, unknown>): string[] {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const urls = items.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const url = (value as { photo_url?: unknown }).photo_url;
    return typeof url === "string" && url.trim() ? [url.trim()] : [];
  });
  return [...new Set(urls)];
}

/** Troca a URL de origem pela miniatura. Sem miniatura, a foto sai: quadrado cinza. */
export function itensComMiniatura<T extends { foto_url?: string }>(
  itens: readonly T[] | undefined,
  prontas: ReadonlyMap<string, string>,
): T[] | undefined {
  if (!itens) return undefined;
  return itens.map((item) => {
    if (!item.foto_url) return { ...item };
    const thumb = prontas.get(item.foto_url);
    return { ...item, foto_url: thumb || undefined };
  });
}
