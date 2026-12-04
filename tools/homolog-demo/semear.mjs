import { applyFixtures, assertHomolog, parseArgs, PROJECT } from "./runner.mjs";

async function main() {
  assertHomolog(process.env);
  const { action, dryRun } = parseArgs(process.argv.slice(2));
  const { entries } = await import("./manifesto.mjs");
  const { caminhosDaTabelaIris, garantirTabelaDoContratoIris } =
    await import("./tabela-iris.mjs");

  if (dryRun) {
    const operacao =
      action === "seed"
        ? "criação dos ausentes e atualização do CNPJ da Íris"
        : "remoção dos documentos deste seed";
    console.log(
      `Simulação (--dry-run) em ${PROJECT}: ${operacao}. ${entries.length} caminhos previstos:`,
    );
    for (const { path, data } of entries) {
      const nome =
        data.titulo ??
        data.nome ??
        data.name ??
        data.label ??
        data.modelo ??
        data.observacao ??
        data.produto;
      console.log(nome ? `${path}  ${nome}` : path);
    }
    return;
  }

  // O SDK usa ADC na homologação e respeita o host de loopback no emulador.
  const { Firestore } = await import("firebase-admin/firestore");
  const db = new Firestore({ projectId: PROJECT });
  try {
    const alvo =
      action === "seed"
        ? entries.filter((entry) => !caminhosDaTabelaIris.has(entry.path))
        : entries;
    let changed = await applyFixtures(db, alvo, action);
    if (action === "seed") changed += await garantirTabelaDoContratoIris(db);
    const verb = action === "seed" ? "criados ou atualizados" : "apagados";
    console.log(
      `${PROJECT}: ${changed} documentos DEMO ${verb} (${entries.length} no manifesto).`,
    );
  } finally {
    await db.terminate();
  }
}

main().catch((error) => {
  console.error(error.message);
  if (
    error.code === "ERR_MODULE_NOT_FOUND" ||
    error.code === "MODULE_NOT_FOUND"
  ) {
    console.error(
      "Prepare o monorepo com pnpm install --frozen-lockfile e pnpm build:homolog-demo.",
    );
  }
  process.exitCode = 1;
});
