import { HttpsError } from "firebase-functions/https";

import {
  BILLING_ADJUSTMENT_LIMIT,
  type BillingManualAdjustment,
} from "../billing.js";

/**
 * Liberação por ambiente do ajuste manual da fatura (linha avulsa de cobrança,
 * desconto ou crédito no Fechamento do mês). Homologação e, com o OK do
 * Leonardo em 11/12/2026, produção. O teste platform-lists.test.ts confere o espelho
 * desta lista no app (AJUSTE_MANUAL_AMBIENTES_LIBERADOS).
 */
export const AJUSTE_MANUAL_PROJECTS = ["dute-homolog", "dute-prod"];

export function ajusteManualLiberado(projectId: string | undefined): boolean {
  if (!projectId) return false;
  if (AJUSTE_MANUAL_PROJECTS.includes(projectId)) return true;
  // Emuladores dos testes: nunca um projeto real.
  return Boolean(process.env.FIRESTORE_EMULATOR_HOST) && projectId.startsWith("demo-dute-");
}

/** Fora da liberação, a callable recusa antes de ler ou gravar qualquer coisa. */
export function assertAjusteManualLiberado(projectId: string | undefined): void {
  if (ajusteManualLiberado(projectId)) return;
  throw new HttpsError("failed-precondition", "O ajuste manual da fatura ainda não foi liberado neste ambiente.");
}

/** Os ajustes gravados no documento manual da competência; o que não tem forma de ajuste é descartado. */
export function adjustmentsFromStored(value: unknown): BillingManualAdjustment[] {
  if (!Array.isArray(value)) return [];
  const result: BillingManualAdjustment[] = [];
  for (const row of value.slice(0, BILLING_ADJUSTMENT_LIMIT)) {
    if (!row || typeof row !== "object") continue;
    const { id, description, cents } = row as Record<string, unknown>;
    if (typeof id !== "string" || !id || typeof description !== "string" || !description.trim()) continue;
    if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents === 0) continue;
    result.push({ id, description: description.trim(), cents });
  }
  return result;
}
