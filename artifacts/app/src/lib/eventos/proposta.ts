import { ref } from "firebase/storage";

import { enviarComProgresso } from "../envio-de-fotos";
import { prepararFotoInterna } from "../foto-interna";
import { obterStorage } from "../storage-do-app";
import { tipoDoArquivo } from "./anexos";
import { nomeDoArquivo } from "./arquivos";
import { centavosDoValorDeclarado } from "./formulario";
import type { Preco, Proposta } from "./tipos";

/**
 * O preço fechado e a proposta no navegador
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "O preço fechado e o
 * valor declarado" e "A confirmação, o 'separar até' e o preço"; eventos,
 * parte 10): os reais digitados viram centavos pela regra dos Eventos (a do
 * valor declarado), e a proposta sobe para valores/ antes da callable, que a
 * confere no bucket. Só quem escreve valores (owner, admin e financeiro) vê
 * estes campos; o "Confirmar" dele é "Confirmar e fechar preço". Os tipos e o
 * tamanho são os da regra de valores/ e de preco.ts.
 */

/** A proposta: PDF ou imagem, nunca a planilha (a regra de valores/). */
export const TIPOS_DA_PROPOSTA = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;
/** A proposta vai até isto (a regra é `<=`). */
export const TAMANHO_DA_PROPOSTA = 10 * 1024 * 1024;

const ehDaProposta = (tipo: string) => (TIPOS_DA_PROPOSTA as readonly string[]).includes(tipo);

/** "R$ 9.800,00", "9.800" ou "6200,5" em centavos; o vazio e o que não é preço, null. */
export function centavosDoPreco(texto: string): number | null {
  return centavosDoValorDeclarado(texto) ?? null;
}

/** O nome da proposta no Storage: o dc_ do PDF e da imagem; null para o resto. */
export function nomeDaProposta(tipo: string): string | null {
  return ehDaProposta(tipo) ? nomeDoArquivo("dc", tipo) : null;
}

/** Onde quem escreve valores sobe a proposta (o caminho valores/ do storage.rules). */
export function caminhoDeValores(customerCode: string, editionId: string, arquivo: string): string {
  return `eventos/${customerCode}/${editionId}/valores/${arquivo}`;
}

/** A recusa antes de subir: o tipo e o tamanho da regra de valores/. */
export function problemaDaProposta(arquivo: { name: string; type: string; size: number }): string | null {
  if (!ehDaProposta(tipoDoArquivo(arquivo))) return "A proposta precisa ser PDF ou imagem.";
  if (arquivo.size > TAMANHO_DA_PROPOSTA) return "A proposta passa de 10 MB.";
  return null;
}

/** A proposta como vai à callable: o nome do Storage e o nome que a pessoa vê. */
export function propostaDoArquivo(arquivo: { name: string }, nome: string): Proposta {
  return { arquivo: nome, nome: arquivo.name.trim().slice(0, 120) || nome };
}

/**
 * Sobe a proposta para valores/, no nome dado (o mesmo em todas as
 * tentativas do mesmo arquivo): a imagem compactada no tipo dela, o PDF como
 * veio. Na nova tentativa, o arquivo que já subiu conta como subido (a regra
 * só cria o que não existe: `storage/unauthorized`).
 */
export async function subirProposta(
  arquivo: File,
  alvo: { customer_code: string; edition_id: string },
  nome: string,
  aoProgredir?: (fracao: number) => void,
): Promise<Proposta> {
  const storage = await obterStorage();
  if (!storage) throw new Error("Firebase não configurado.");
  const tipo = tipoDoArquivo(arquivo);
  if (!ehDaProposta(tipo)) throw new Error("A proposta precisa ser PDF ou imagem.");
  const pronto = await prepararFotoInterna(arquivo, { manterTipo: true });
  const problema = problemaDaProposta(pronto);
  if (problema) throw Object.assign(new Error(problema), { code: "invalid-argument" });
  await enviarComProgresso(ref(storage, caminhoDeValores(alvo.customer_code, alvo.edition_id, nome)), pronto, { contentType: tipo }, aoProgredir).catch(
    (erro: unknown) => {
      if ((erro as { code?: string } | null)?.code !== "storage/unauthorized") throw erro;
    },
  );
  return propostaDoArquivo(arquivo, nome);
}

/** Os campos do preço como a pessoa os vê: o texto do preço, o que ele cobre e a proposta escolhida. */
export type ValorDoPreco = { preco: string; cobre: string; proposta: File | null };

export const PRECO_VAZIO: ValorDoPreco = { preco: "", cobre: "", proposta: null };

/**
 * O preço que vai à callable, sem a proposta (ela sobe antes): tudo vazio é
 * sem preço; o que cobre ou a proposta sem o preço, e o preço que não vira
 * centavos, pedem o preço, como o servidor.
 */
export function precoDosCampos(valor: ValorDoPreco): { preco: Omit<Preco, "proposta"> | null; erro: string | null } {
  const texto = valor.preco.trim();
  const cobre = valor.cobre.trim();
  if (!texto && !cobre && !valor.proposta) return { preco: null, erro: null };
  const centavos = centavosDoPreco(texto);
  if (centavos === null) return { preco: null, erro: "Informe o preço fechado" };
  return { preco: { fechado_cents: centavos, fechado_observacao: cobre || null }, erro: null };
}

/** O "Confirmar" de quem escreve valores fecha o preço no mesmo ato (decisão 7 da spec). */
export function rotuloDoConfirmar(escreveValores: boolean): string {
  return escreveValores ? "Confirmar e fechar preço" : "Confirmar";
}
