import { LPU_ITEMS_COLLECTION } from "../../functions/comercial/lib/domain/catalogo.js";
import { saveContractPriceTableFor } from "../../functions/comercial/lib/domain/contract-price-tables.js";
import { operationDocId } from "../../functions/comercial/lib/domain/operations.js";
import { PRICE_TABLES_COLLECTION } from "../../functions/comercial/lib/domain/tabelas.js";
import {
  CONTRATO_DEMO_IRIS_ID,
  entradaDaTabelaIris,
  itensIris,
  tabelaIris,
} from "./catalogo.mjs";

const marker = "DEMO-seed-homolog";

export const caminhosDaTabelaIris = new Set([
  `${PRICE_TABLES_COLLECTION}/${tabelaIris.id}`,
  ...itensIris.map((item) => `${LPU_ITEMS_COLLECTION}/${item.id}`),
]);

const ator = {
  uid: marker,
  role: "owner",
  name: "DEMO-Equipe do ateliê",
};

async function carimbarItens(db) {
  for (const item of itensIris) {
    const ref = db.doc(`${LPU_ITEMS_COLLECTION}/${item.id}`);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new Error(`Item ${item.id} da tabela DEMO não foi gravado.`);
    }
    const nome = String(snap.get("item") ?? "");
    if (!nome.startsWith("DEMO-")) {
      throw new Error(
        `Colisão em ${ref.path}: o documento não pertence ao seed.`,
      );
    }
    if (snap.get("demoSeed") && snap.get("demoSeed") !== marker) {
      throw new Error(
        `Colisão em ${ref.path}: o documento não pertence ao seed.`,
      );
    }
    const patch = {};
    if (snap.get("demoSeed") !== marker) patch.demoSeed = marker;
    if (snap.get("origem_tabela_id") !== tabelaIris.id)
      patch.origem_tabela_id = tabelaIris.id;
    if (Object.keys(patch).length) await ref.update(patch);
  }
}

/**
 * Grava a tabela de DEMO-IRIS pela mesma função do Comercial, ligada ao
 * contrato. Repetir a carga não cria outra vigência: se a tabela DEMO já
 * está lá, só confirma o carimbo. Só dute-homolog, chamado por semear.mjs.
 */
export async function garantirTabelaDoContratoIris(db) {
  const tabelaRef = db.doc(`${PRICE_TABLES_COLLECTION}/${tabelaIris.id}`);
  const atual = await tabelaRef.get();
  if (atual.exists) {
    if (atual.get("demoSeed") !== marker) {
      throw new Error(
        `Colisão em ${tabelaRef.path}: o documento não pertence ao seed.`,
      );
    }
    await carimbarItens(db);
    return 0;
  }
  const reciboId = operationDocId(
    "contract_price_table_save",
    { contrato_id: CONTRATO_DEMO_IRIS_ID },
    entradaDaTabelaIris.idempotency_key,
  );
  const recibo = db.doc(`comercial_operations/${reciboId}`);
  if ((await recibo.get()).exists) await recibo.delete();
  await saveContractPriceTableFor(db, ator, entradaDaTabelaIris);
  if (!(await tabelaRef.get()).exists) {
    throw new Error("A tabela DEMO-IRIS não foi gravada.");
  }
  await tabelaRef.update({ demoSeed: marker });
  await carimbarItens(db);
  return 1 + itensIris.length;
}
