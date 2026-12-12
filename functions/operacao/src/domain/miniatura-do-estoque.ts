/**
 * Miniatura quadrada da foto do aviso de estoque.
 *
 * O e-mail mostra 48×48. A imagem já nasce quadrada, 96×96 (duas vezes, para
 * a tela retina), recortada no centro, depois de aplicar a rotação do EXIF.
 * Sem `object-fit`: o Gmail e o Outlook para Windows não recortam e esticam
 * a foto em pé.
 *
 * Gera na hora de montar o e-mail, só para os itens que o e-mail lista, e
 * guarda no Storage, no prefixo do cliente. O SKU antigo, sem miniatura,
 * ganha uma na primeira vez. A chave inclui a geração do arquivo: foto
 * substituída não reaproveita a miniatura antiga. A URL é a do token do
 * Firebase, a mesma do cadastro: abre sem sessão e não vence. Fonte
 * inválida, de outro cliente, que não é imagem, ou cujo download estoura o
 * prazo, não vira `<img>`: o e-mail fica no quadrado cinza.
 *
 * O `sharp` entra só aqui, e só na hora de gerar. O binário nativo não
 * carrega com o módulo: se ele faltar, a foto cai no quadrado cinza e o
 * aviso de OS, fatura ou convite segue.
 */
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";

import { getStorage } from "firebase-admin/storage";

import { fotoHttpsDoAviso, ITENS_MOSTRADOS_NO_EMAIL } from "./aviso-estoque-email.js";

type BucketAdmin = ReturnType<ReturnType<typeof getStorage>["bucket"]>;
type Sharp = typeof import("sharp");

export const LADO_DA_MINIATURA = 96;
/** Duas miniaturas de cada vez. O teto de 3 trava um aumento acidental. */
export const CONCORRENCIA_DAS_MINIATURAS = 2;
const TETO_DA_CONCORRENCIA = 3;
/** O download de uma foto não segura a rodada de avisos. */
export const PRAZO_DO_DOWNLOAD_MS = 10_000;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;

let sharpCache: Promise<Sharp | null> | undefined;

/** Import dinâmico de propósito: o binário não pode derrubar os outros avisos. */
async function sharpPadrao(): Promise<Sharp | null> {
  if (!sharpCache) {
    sharpCache = import("sharp")
      .then((mod) => {
        if (typeof mod === "function") return mod;
        const candidato = (mod as { default?: unknown }).default;
        return typeof candidato === "function" ? candidato as Sharp : null;
      })
      .catch(() => null);
  }
  return sharpCache;
}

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

/**
 * JPEG 96×96 do miolo da foto. A rotação do EXIF entra antes da medida:
 * o `metadata()` do sharp ainda devolve o tamanho deitado do arquivo.
 * Recusa o que não é imagem ou não tem medida.
 */
export async function bytesDaMiniatura(origem: Buffer, sharpFn?: Sharp): Promise<Buffer> {
  const sharp = sharpFn ?? (await sharpPadrao());
  if (!sharp) throw new Error("sharp indisponível");
  if (!tipoPelaAssinatura(origem)) throw new Error("não é imagem");
  const orientada = await sharp(origem, { failOn: "error", limitInputPixels: MAX_PIXELS }).rotate().toBuffer({ resolveWithObject: true });
  const largura = orientada.info.width ?? 0;
  const altura = orientada.info.height ?? 0;
  if (largura < 1 || altura < 1) throw new Error("sem medida");
  const recorte = recorteCentral(largura, altura);
  return sharp(orientada.data, { failOn: "error", limitInputPixels: MAX_PIXELS })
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

/** A geração entra na chave: o mesmo caminho com outro arquivo não reusa a miniatura. */
export function caminhoDaMiniatura(cliente: string, origem: string, versao = ""): string {
  const customerId = cliente.replace(/[^\w.-]/g, "_").slice(0, 900);
  const chave = versao ? `${origem}\0${versao}` : origem;
  const nome = createHash("sha256").update(chave).digest("hex").slice(0, 40);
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
  /** Geração, etag ou updated, sem baixar os bytes. null quando o arquivo não existe. */
  versao?(caminho: string): Promise<string | null>;
};

/**
 * Baixa com prazo. O sinal aborta o download; se ele ignorar o sinal, a
 * espera também acaba. Quem chama trata a falha como quadrado cinza.
 */
export async function baixarComPrazo(
  baixar: (signal: AbortSignal) => Promise<Buffer>,
  prazoMs = PRAZO_DO_DOWNLOAD_MS,
): Promise<Buffer> {
  const controller = new AbortController();
  let recusar: (erro: Error) => void = () => undefined;
  const estouro = new Promise<never>((_, reject) => {
    recusar = reject;
  });
  const prazo = setTimeout(() => {
    controller.abort();
    recusar(new Error("tempo esgotado"));
  }, prazoMs);
  try {
    return await Promise.race([
      baixar(controller.signal).catch((erro: unknown) => {
        throw controller.signal.aborted ? new Error("tempo esgotado") : erro;
      }),
      estouro,
    ]);
  } finally {
    clearTimeout(prazo);
  }
}

function bytesDoStream(arquivo: { createReadStream(): Readable }, signal: AbortSignal): Promise<Buffer> {
  if (signal.aborted) return Promise.reject(new Error("tempo esgotado"));
  const stream = arquivo.createReadStream();
  return new Promise((resolve, reject) => {
    const pedacos: Buffer[] = [];
    let total = 0;
    let fechado = false;
    const acabar = (erro?: Error) => {
      if (fechado) return;
      fechado = true;
      signal.removeEventListener("abort", noAbort);
      if (erro) {
        stream.destroy();
        reject(erro);
        return;
      }
      resolve(Buffer.concat(pedacos));
    };
    const noAbort = () => acabar(new Error("tempo esgotado"));
    signal.addEventListener("abort", noAbort);
    stream.on("data", (chunk: Buffer | string) => {
      const parte = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += parte.length;
      if (total > MAX_BYTES) {
        acabar(new Error("arquivo grande"));
        return;
      }
      pedacos.push(parte);
    });
    stream.on("error", (erro: Error) => acabar(erro));
    stream.on("end", () => acabar());
  });
}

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
  /** Teste da falta do binário. Sem isto, o sharp carrega na primeira foto. */
  carregarSharp?: () => Promise<Sharp | null>;
}): Promise<string> {
  const origem = caminhoDaFotoDoCliente(input.url, input.bucket, input.cliente);
  if (!origem) return "";
  let versao = "";
  if (input.arquivos.versao) {
    let lida: string | null;
    try {
      lida = await input.arquivos.versao(origem);
    } catch {
      return "";
    }
    if (lida == null) return "";
    versao = lida;
  }
  const destino = caminhoDaMiniatura(input.cliente, origem, versao);
  let pronta: ArquivoGuardado | null;
  try {
    pronta = await input.arquivos.ler(destino);
  } catch {
    pronta = null;
  }
  if (pronta?.token && pronta.contentType === "image/jpeg" && tipoPelaAssinatura(pronta.bytes) === "image/jpeg") {
    return urlComToken(input.bucket, destino, pronta.token);
  }
  let sharpFn: Sharp | null;
  try {
    sharpFn = input.carregarSharp ? await input.carregarSharp() : await sharpPadrao();
  } catch {
    sharpFn = null;
  }
  if (!sharpFn) return "";
  let fonte: ArquivoGuardado | null;
  try {
    fonte = await input.arquivos.ler(origem);
  } catch {
    return "";
  }
  if (!fonte || fonte.bytes.length === 0 || fonte.bytes.length > MAX_BYTES || !tipoPelaAssinatura(fonte.bytes)) return "";
  let jpeg: Buffer;
  try {
    jpeg = await bytesDaMiniatura(fonte.bytes, sharpFn);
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
    async versao(caminho) {
      const arquivo = bucket.file(caminho);
      try {
        const [existe] = await arquivo.exists();
        if (!existe) return null;
        const [meta] = await arquivo.getMetadata();
        return String(meta.generation ?? meta.etag ?? meta.updated ?? "");
      } catch {
        return null;
      }
    },
    async ler(caminho) {
      const arquivo = bucket.file(caminho);
      let meta: { size?: unknown; contentType?: unknown; generation?: unknown; etag?: unknown; updated?: unknown; metadata?: { firebaseStorageDownloadTokens?: unknown } };
      try {
        const [existe] = await arquivo.exists();
        if (!existe) return null;
        [meta] = await arquivo.getMetadata();
      } catch {
        return null;
      }
      const tamanho = Number(meta.size ?? 0);
      if (Number.isFinite(tamanho) && tamanho > MAX_BYTES) return null;
      let bytes: Buffer;
      try {
        bytes = await baixarComPrazo((signal) => bytesDoStream(arquivo, signal));
      } catch {
        return null;
      }
      const token = String(meta.metadata?.firebaseStorageDownloadTokens ?? "").split(",")[0] ?? "";
      return { bytes, contentType: String(meta.contentType ?? ""), token };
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

/**
 * As fotos dos itens que o e-mail lista, na ordem da lista, sem repetir.
 * O que fica de fora ("E mais N produtos") não gera miniatura.
 */
export function urlsDeFotoDoEvento(payload: Record<string, unknown>): string[] {
  const items = Array.isArray(payload.items) ? payload.items : [];
  const urls: string[] = [];
  const vistas = new Set<string>();
  for (const value of items.slice(0, ITENS_MOSTRADOS_NO_EMAIL)) {
    if (!value || typeof value !== "object") continue;
    const url = fotoHttpsDoAviso((value as { photo_url?: unknown }).photo_url);
    if (!url || vistas.has(url)) continue;
    vistas.add(url);
    urls.push(url);
  }
  return urls;
}

/**
 * Gera as miniaturas na ordem do e-mail, com poucas ao mesmo tempo.
 * Uma falha vira "" e não interrompe as outras.
 */
export async function resolverMiniaturas(
  urls: readonly string[],
  miniatura: (url: string) => Promise<string>,
  concorrencia = CONCORRENCIA_DAS_MINIATURAS,
): Promise<Map<string, string>> {
  const prontas = new Map<string, string>();
  const limite = Math.min(TETO_DA_CONCORRENCIA, Math.max(1, Math.floor(concorrencia)));
  let proximo = 0;
  const trabalhador = async () => {
    for (;;) {
      const indice = proximo;
      proximo += 1;
      if (indice >= urls.length) return;
      const url = urls[indice]!;
      try {
        prontas.set(url, await miniatura(url));
      } catch {
        prontas.set(url, "");
      }
    }
  };
  const trabalhadores = Math.min(limite, urls.length);
  if (trabalhadores > 0) await Promise.all(Array.from({ length: trabalhadores }, () => trabalhador()));
  return prontas;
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
