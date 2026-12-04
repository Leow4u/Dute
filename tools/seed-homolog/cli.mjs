import {
  applicationDefault,
  deleteApp,
  initializeApp,
} from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { armazenagemEventos } from "./armazenagem-eventos.mjs";
import { comercialFinanceiro } from "./comercial-financeiro.mjs";
import { operacaoRh } from "./operacao-rh.mjs";
import { applyFixtures, assertHomolog, PROJECT } from "./runner.mjs";

async function main() {
  assertHomolog(process.env);
  const [action, ...extra] = process.argv.slice(2);
  if (!["seed", "clean"].includes(action) || extra.length > 0) {
    throw new Error(
      "Use pnpm seed:homolog ou pnpm clean:homolog sem argumentos adicionais.",
    );
  }
  const app = initializeApp({
    projectId: PROJECT,
    credential: applicationDefault(),
  });
  try {
    const entries = [
      ...operacaoRh,
      ...comercialFinanceiro,
      ...armazenagemEventos,
    ];
    const changed = await applyFixtures(getFirestore(app), entries, action);
    const verb = action === "seed" ? "criados" : "apagados";
    console.log(
      `${PROJECT}: ${changed} documentos DEMO ${verb} (${entries.length} no manifesto).`,
    );
  } finally {
    await deleteApp(app);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
