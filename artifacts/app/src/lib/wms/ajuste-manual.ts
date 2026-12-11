import { httpsCallable } from "firebase/functions";
import { callableSemResposta, mensagemDaFalta } from "../conexao";
import { firebaseApp } from "../firebase";
import { functionsDoApp } from "../firebase-functions";
import { mensagemDoErro } from "../operacao/api";

/** Linha avulsa da fatura: o valor em centavos leva o sinal (positivo cobra, negativo abate). */
export type AjusteManual = { id: string; description: string; cents: number };

export const LIMITE_DE_AJUSTES_MANUAIS = 20;

export type SalvarAjustesInput = {
  competencia: string;
  customer_code: string;
  expected_review_version?: string;
  adjustments: AjusteManual[];
  idempotency_key: string;
};

/** "150,00" ou "1.250,5" em centavos; vazio, zero ou texto que não é valor dão null. */
export function centavosDoTexto(texto: string): number | null {
  const limpo = texto.trim().replace(/\s|R\$/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(limpo)) return null;
  const [inteiro, fracao = ""] = limpo.replace(/\./g, "").split(",");
  const centavos = Number(inteiro) * 100 + Number(fracao.padEnd(2, "0"));
  return Number.isSafeInteger(centavos) && centavos > 0 ? centavos : null;
}

/** O valor do campo (sem sinal) e o tipo viram os centavos com sinal. */
export function centavosComSinal(texto: string, tipo: "desconto" | "acrescimo"): number | null {
  const valor = centavosDoTexto(texto);
  return valor === null ? null : tipo === "desconto" ? -valor : valor;
}

export function textoDoValor(cents: number): string {
  return (Math.abs(cents) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export async function salvarAjustesManuais(input: SalvarAjustesInput): Promise<{ ok: true; total_cents: number; review_version: string }> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  try {
    return (await httpsCallable<SalvarAjustesInput, { ok: true; total_cents: number; review_version: string }>(functionsDoApp(firebaseApp), "saveBillingAdjustments")(input)).data;
  } catch (error) {
    throw new Error(callableSemResposta(error) ? mensagemDaFalta() : mensagemDoErro(error));
  }
}
