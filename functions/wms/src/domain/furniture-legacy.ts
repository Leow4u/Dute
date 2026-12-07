import type { Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { customerCodeProblem } from "./customer-profile.js";

/** A ativação e as entradas/saídas do WMS anterior disputam a mesma versão do marcador. */
export async function assertLegacyStockWritable(tx: Transaction, db: Firestore, customer: unknown): Promise<void> {
  if (typeof customer !== "string" || customerCodeProblem(customer)) return;
  const pilot = await tx.get(db.collection("furniture_accounts").doc(customer));
  if (pilot.get("enabled") === true) {
    throw new HttpsError("failed-precondition", "Este cliente movimenta materiais pelo estoque por área.");
  }
}
