import { parseArgs } from "node:util";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { FieldPath, getFirestore } from "firebase-admin/firestore";
import { migrateEventReservation } from "../domain/event-reservation-migration.js";
import { EDICOES_COLLECTION } from "../domain/eventos/edicao-gravacao.js";

const { values } = parseArgs({
  options: { projeto: { type: "string" }, edicao: { type: "string" }, aplicar: { type: "boolean", default: false } },
});
const projectId = values.projeto;
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (host ? !/^(localhost|127\.0\.0\.1):\d+$/.test(host) || projectId !== "demo-dute-homolog" : projectId !== "dute-homolog") {
  throw new Error("Informe --projeto dute-homolog ou use demo-dute-homolog com o emulador Firestore local.");
}

const app = initializeApp({ projectId });
const db = getFirestore(app);
async function conferir(id: string) {
  try {
    const result = await migrateEventReservation(db, id, values.aplicar);
    console.log(id, result);
  } catch (error) {
    console.error(id, error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
try {
  if (values.edicao) {
    await conferir(values.edicao);
  } else {
    // Uma edição por transação. O cursor por id permite repetir a varredura inteira.
    const candidates = db.collection(EDICOES_COLLECTION)
      .where("status", "in", ["enviado", "confirmado"]).orderBy(FieldPath.documentId()).select().limit(100);
    let cursor: string | undefined;
    for (;;) {
      const page = await (cursor ? candidates.startAfter(cursor) : candidates).get();
      for (const doc of page.docs) await conferir(doc.id);
      if (page.size < 100) break;
      cursor = page.docs.at(-1)!.id;
    }
  }
} finally {
  await deleteApp(app);
}
