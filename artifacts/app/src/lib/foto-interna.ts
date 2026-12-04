import { preparoDaImagemDoDocumento } from "./imagem-do-documento";
import { COMPACT_ABOVE_BYTES, JPEG_QUALITY, fitWithin } from "./attachment-compact";

const formatoPorExtensao: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", jfif: "image/jpeg",
  png: "image/png", webp: "image/webp", gif: "image/gif",
  avif: "image/avif", heif: "image/heif", heic: "image/heic",
  tif: "image/tiff", tiff: "image/tiff", bmp: "image/bmp", svg: "image/svg+xml",
};

/** Câmeras podem entregar um Blob sem nome e com MIME genérico. */
async function tipoDaImagem(arquivo: File, extensao: string): Promise<string | undefined> {
  if (arquivo.type.startsWith("image/")) return arquivo.type;
  if (extensao && Object.hasOwn(formatoPorExtensao, extensao)) return formatoPorExtensao[extensao];

  // Downloads e compartilhamentos por outros apps podem atribuir qualquer MIME.
  const prefixo = arquivo.slice(0, 16);
  const dados = prefixo.arrayBuffer ? await prefixo.arrayBuffer() : await new Promise<ArrayBuffer>((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(leitor.result as ArrayBuffer);
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsArrayBuffer(prefixo);
  });
  const bytes = new Uint8Array(dados);
  const assinatura = String.fromCharCode(...bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (assinatura.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (assinatura.startsWith("GIF87a") || assinatura.startsWith("GIF89a")) return "image/gif";
  if (assinatura.startsWith("BM") && assinatura.slice(6, 10) === "\0\0\0\0") return "image/bmp";
  if (assinatura.startsWith("RIFF") && assinatura.slice(8, 12) === "WEBP") return "image/webp";
  if (assinatura.startsWith("II*\0") || assinatura.startsWith("MM\0*")) return "image/tiff";
  if (assinatura.slice(4, 8) === "ftyp") {
    const marca = assinatura.slice(8, 12);
    if (/^(avif|avis)$/.test(marca)) return "image/avif";
    if (/^(heic|heix|hevc|hevx|mif1|msf1)$/.test(marca)) return "image/heif";
  }
  if (/^\s*<(?:svg\b|\?xml|!--|!DOCTYPE\s+svg)/i.test(assinatura)) {
    const xml = new DOMParser().parseFromString(await arquivo.text(), "application/xml");
    if (xml.documentElement.localName === "svg" && xml.documentElement.namespaceURI === "http://www.w3.org/2000/svg") return "image/svg+xml";
  }
  return undefined;
}

function nomeDaImagem(nome: string, extensao: string, tipo: string) {
  if (formatoPorExtensao[extensao] === tipo) return nome;
  const novaExtensao = tipo === "image/jpeg" ? "jpg" : tipo === "image/svg+xml" ? "svg" : tipo.slice(6);
  return nome.replace(/\.[^.]+$/, "") + "." + novaExtensao;
}

/**
 * Redesenha inclusive a foto pequena para eliminar o EXIF com a orientação
 * aplicada. Documentos preservam a resolução, o formato e, quando possível,
 * a codificação original. OS e propostas já têm uma extensão contratada.
 */
export async function prepararFotoInterna(arquivo: File, { manterTipo = false, documento = false } = {}): Promise<File> {
  const extensao = /\.([a-z0-9]+)$/i.exec(arquivo.name.trim())?.[1].toLowerCase() ?? "";
  const tipo = await tipoDaImagem(arquivo, extensao);
  if (!tipo) return arquivo;
  if (manterTipo && tipo !== (arquivo.type || formatoPorExtensao[extensao])) {
    throw Object.assign(new Error("O formato da imagem não corresponde ao arquivo selecionado."), { code: "invalid-argument" });
  }

  let imagem: ImageBitmap | undefined;
  let mensagem = "Não foi possível preparar a foto. Escolha outra imagem em JPG, PNG ou WebP.";
  try {
    if (documento) {
      const preparo = await preparoDaImagemDoDocumento(arquivo, tipo);
      if (preparo === "preservar") {
        if (arquivo.type === tipo) return arquivo;
        return new File([arquivo], nomeDaImagem(arquivo.name, extensao, tipo), { type: tipo, lastModified: arquivo.lastModified });
      }
      if (preparo === "vetor-com-metadados") {
        mensagem = "O SVG contém uma imagem incorporada ou metadados. Remova-os antes de anexar.";
        throw new Error();
      }
      if (preparo === "animacao-com-metadados") {
        mensagem = "Remova os metadados da imagem animada antes de anexar.";
        throw new Error();
      }
    }
    imagem = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
    const escala = documento ? 1 : fitWithin(imagem.width, imagem.height);
    const compactar = escala < 1 || arquivo.size > COMPACT_ABOVE_BYTES;
    const manterFormato = documento || manterTipo || (!compactar && (tipo === "image/png" || tipo === "image/webp"));
    const saida = manterFormato ? tipo : "image/jpeg";
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(imagem.width * escala));
    canvas.height = Math.max(1, Math.round(imagem.height * escala));
    const contexto = canvas.getContext("2d");
    if (!contexto) throw new Error();
    if (saida === "image/jpeg") {
      contexto.fillStyle = "#fff";
      contexto.fillRect(0, 0, canvas.width, canvas.height);
    }
    contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, saida, documento ? 0.95 : JPEG_QUALITY));
    // Alguns navegadores devolvem PNG quando não conseguem codificar no tipo pedido.
    if (!blob?.size || ((documento || manterTipo) && blob.type !== tipo)) throw new Error();
    const nome = nomeDaImagem(arquivo.name, extensao, blob.type);
    return new File([blob], nome, { type: blob.type, lastModified: arquivo.lastModified });
  } catch {
    // A fila offline reconhece uma foto ilegível como falha definitiva.
    throw Object.assign(new Error(mensagem), { code: "invalid-argument" });
  } finally {
    imagem?.close();
  }
}
