import type { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

/** O agente do WMS atende o portal com divisões. O núcleo atende os demais clientes e a equipe. */
export async function estoqueGerenciado(db: Firestore, cliente?: string | null) {
  if (!cliente) return false;
  return !(await db.collection("client_access").doc(cliente).collection("stocks").limit(1).get()).empty;
}

export async function assegurarAgenteDoNucleo(db: Firestore, perfil: { role: string; customerCode?: string | null }) {
  if (perfil.role === "cliente" && await estoqueGerenciado(db, perfil.customerCode)) {
    throw new HttpsError("permission-denied", "Abra o Agent Dute pelo estoque autorizado no portal.");
  }
}
