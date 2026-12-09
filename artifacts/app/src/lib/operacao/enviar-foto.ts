import { doc, getDocFromServer } from "firebase/firestore";
import { ref } from "firebase/storage";

import { enviarComProgresso } from "../envio-de-fotos";
import { prepararFotoInterna } from "../foto-interna";
import { firestore } from "../firebase";
import { obterStorage } from "../storage-do-app";
import { instanteDaFoto, nomeDaFoto, problemaDaFoto } from "./andamento";
import { chamarOperacao } from "./api";
import { aceitaFoto, MOTIVO_FOTO_BLOQUEADA } from "./ficha-da-os";

/**
 * Sobe a foto ao Storage no caminho da OS e a anexa pela callable
 * (parte 3.7c): o storage.rules libera o envio, e attachPhoto confere o
 * arquivo antes de gravar. O nome e o instante saem na escolha do arquivo,
 * para a mesma tentativa repetir o mesmo arquivo e a mesma chave.
 *
 * As fotos sobem sem EXIF, no tipo indicado pela extensão do caminho.
 */

export type FotoEscolhida = { arquivo: File; nome: string; instante: string };

/** As fotos escolhidas com nome e instante, ou o problema da primeira que não vale. */
export function escolherFotos(arquivos: readonly File[], diaDaOs: string | null, agora = new Date()): { fotos: FotoEscolhida[]; problema: string | null } {
  const fotos: FotoEscolhida[] = [];
  for (const arquivo of arquivos) {
    const problema = problemaDaFoto(arquivo);
    const nome = nomeDaFoto(arquivo.type);
    if (problema || !nome) return { fotos, problema: `${arquivo.name}: ${problema ?? "Use foto JPG, PNG ou WebP."}` };
    fotos.push({ arquivo, nome, instante: instanteDaFoto(arquivo.lastModified, diaDaOs, agora) });
  }
  return { fotos, problema: null };
}

/** O Storage da OS limita tanto a foto como a via assinada pelo tamanho final. */
export async function prepararFotoDaOs(original: File): Promise<File> {
  const pronta = await prepararFotoInterna(original, { manterTipo: true });
  const problema = problemaDaFoto(pronta);
  if (problema) throw Object.assign(new Error(problema), { code: "invalid-argument" });
  return pronta;
}

export async function enviarFoto(
  numero: string,
  foto: FotoEscolhida,
  contexto: { chave: string; ocorrencia?: string | null; etapa?: string | null; linha?: string | null },
  aoProgredir?: (fracao: number) => void,
  sinal?: AbortSignal,
): Promise<void> {
  const storage = await obterStorage();
  if (!storage) throw new Error("Firebase não configurado.");
  const arquivo = await prepararFotoDaOs(foto.arquivo);
  await enviarComProgresso(ref(storage, `os/${numero}/fotos/${foto.nome}`), arquivo, { contentType: arquivo.type }, aoProgredir, sinal).catch(async (error: unknown) => {
    if ((error as { code?: string })?.code !== "storage/unauthorized" || !firestore) throw error;
    // A OS pode ter mudado durante o envio. Se ainda aceita foto, a recusa pode ser de uma tentativa anterior com o mesmo arquivo.
    const os = await getDocFromServer(doc(firestore, "service_orders", numero));
    if (!os.exists()) throw error;
    if (!aceitaFoto(os.get("status"))) throw new Error(MOTIVO_FOTO_BLOQUEADA);
  });
  await chamarOperacao("attachPhoto", {
    idempotency_key: contexto.chave,
    numero,
    arquivo: foto.nome,
    instante: foto.instante,
    ...(contexto.ocorrencia ? { ocorrencia: contexto.ocorrencia } : {}),
    ...(contexto.etapa ? { etapa: contexto.etapa } : {}),
    ...(contexto.linha ? { linha: contexto.linha } : {}),
  });
}

/**
 * Sobe a assinatura (no escritório, a foto da via assinada no papel) ao
 * Storage, em os/{numero}/assinatura (parte 3.9a); completeServiceOrder
 * confere o arquivo depois. Repetir a tentativa não sobrescreve.
 */
export async function enviarAssinatura(numero: string, assinatura: { arquivo: Blob; nome: string; contentType: string }): Promise<void> {
  const storage = await obterStorage();
  if (!storage) throw new Error("Firebase não configurado.");
  const original = new File([assinatura.arquivo], assinatura.nome, { type: assinatura.contentType });
  const arquivo = await prepararFotoDaOs(original);
  await enviarComProgresso(ref(storage, `os/${numero}/assinatura/${assinatura.nome}`), arquivo, { contentType: assinatura.contentType }).catch((error: unknown) => {
    if ((error as { code?: string })?.code !== "storage/unauthorized") throw error;
  });
}
