import type { Firestore, Transaction } from "firebase-admin/firestore";
import { VEHICLES_COLLECTION } from "./cadastro.js";
import type { VeiculoDaOs } from "./os.js";
import { placaCanonica } from "./rastreio.js";

/** Vincula pelo id da escala, inclusive a antiga que só guardava agenda.veiculo_id. */
export async function lerPlacaVinculada(db: Firestore, veiculo: VeiculoDaOs, tx?: Transaction): Promise<string | null> {
  if (!/^vei_[a-f0-9]{16}$/.test(veiculo.veiculo_id)) return null;
  const ref = db.collection(VEHICLES_COLLECTION).doc(veiculo.veiculo_id);
  const cadastro = tx ? await tx.get(ref) : await ref.get();
  const gravada: unknown = cadastro.get("placa");
  if (typeof gravada !== "string") return null;
  const placa = placaCanonica(gravada);
  if (!/^[A-Z]{3}\d[A-Z\d]\d{2}$/.test(placa)) return null;
  return !veiculo.placa || placaCanonica(veiculo.placa) === placa ? placa : null;
}
