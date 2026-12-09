/**
 * Detecta os blocos de metadados dos contêineres que também podem guardar
 * animações. Um PNG/WebP sem esses blocos pode seguir byte por byte, com
 * os quadros, a transparência, o perfil de cor e a compressão originais.
 */
function blocosDaImagem(bytes: Uint8Array, png: boolean) {
  const dados = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const texto = (i: number, n: number) => String.fromCharCode(...bytes.subarray(i, i + n));
  const cabecalhoValido = png
    ? texto(0, 8) === "\x89PNG\r\n\x1a\n"
    : texto(0, 4) === "RIFF" && texto(8, 4) === "WEBP" && dados.getUint32(4, true) + 8 === bytes.length;
  if (!cabecalhoValido) throw new Error();
  let animada = false;
  let metadados = false;
  let i = png ? 8 : 12;
  while (i + 8 <= bytes.length) {
    const bloco = texto(i + (png ? 4 : 0), 4);
    const tamanho = dados.getUint32(i + (png ? 0 : 4), !png);
    i += png ? 12 + tamanho : 8 + tamanho + (tamanho % 2);
    if (bloco === "acTL" || bloco === "ANIM") animada = true;
    // O ImageMagick também pode gravar EXIF como um perfil textual no PNG.
    if (["eXIf", "tEXt", "zTXt", "iTXt", "EXIF", "XMP "].includes(bloco)) metadados = true;
    if (bloco === "IEND") break;
  }
  if (i !== bytes.length) throw new Error();
  return { animada, metadados };
}

/** Percorre os blocos sem confundir bytes LZW dos quadros com extensões do GIF. */
function gifComMetadados(bytes: Uint8Array): boolean {
  const assinatura = String.fromCharCode(...bytes.subarray(0, 6));
  if (assinatura !== "GIF87a" && assinatura !== "GIF89a") throw new Error();
  const tabelaDeCores = (flags: number) => flags & 0x80 ? 3 * (2 << (flags & 7)) : 0;
  let i = 13 + tabelaDeCores(bytes[10]);
  while (i < bytes.length) {
    const bloco = bytes[i++];
    if (bloco === 0x3b && i === bytes.length) return false;
    if (bloco === 0x21) {
      const rotulo = bytes[i++];
      if (rotulo === 0xff) {
        const app = String.fromCharCode(...bytes.subarray(i + 1, i + 12));
        // Só o controle de loop. XMP DataXMP e outras extensões privadas podem carregar EXIF.
        if (bytes[i] !== 11 || (app !== "NETSCAPE2.0" && app !== "ANIMEXTS1.0")) return true;
      } else if (rotulo !== 0xf9) {
        return true; // Comentários, texto e blocos desconhecidos.
      }
    } else if (bloco === 0x2c) {
      i += 10 + tabelaDeCores(bytes[i + 8]); // descritor, tabela local e tamanho inicial do código LZW
    } else {
      throw new Error();
    }
    while (i < bytes.length && bytes[i] !== 0) i += 1 + bytes[i];
    i++;
  }
  throw new Error();
}

/** Decide se o documento precisa de uma nova codificação para remover EXIF. */
export async function preparoDaImagemDoDocumento(arquivo: File, tipo: string): Promise<"preservar" | "redesenhar" | "animacao-com-metadados" | "vetor-com-metadados"> {
  if (tipo === "image/svg+xml") {
    // O desenho vetorial é um documento, assim como o PDF. Não rasterizar nem confiar só na extensão.
    const svg = await arquivo.text();
    const raiz = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    if (raiz.localName !== "svg" || raiz.namespaceURI !== "http://www.w3.org/2000/svg") throw new Error();
    if (raiz.querySelector("image, feImage, foreignObject, metadata") || /(?:data:|exif|xpacket|ns\.adobe\.com)/i.test(svg)) return "vetor-com-metadados";
    return "preservar";
  }
  if (tipo === "image/gif") {
    return gifComMetadados(new Uint8Array(await arquivo.arrayBuffer())) ? "animacao-com-metadados" : "preservar";
  }
  if (tipo === "image/png" || tipo === "image/webp") {
    const { animada, metadados } = blocosDaImagem(new Uint8Array(await arquivo.arrayBuffer()), tipo === "image/png");
    if (!metadados) return "preservar";
    if (animada) return "animacao-com-metadados";
  }
  if (tipo === "image/jpeg") {
    const bytes = new Uint8Array(await arquivo.arrayBuffer());
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error();
    // O EXIF e o XMP vivem em APP1. Sem esse marcador, não há motivo para
    // recomprimir o escaneamento em JPEG e degradar os detalhes do texto.
    for (let i = bytes.indexOf(0xff, 2); i >= 0; i = bytes.indexOf(0xff, i + 1)) {
      if (bytes[i + 1] === 0xe1) return "redesenhar";
    }
    return "preservar";
  }
  return "redesenhar";
}
