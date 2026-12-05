"use strict";

// Diagnóstico de homologação: lê somente a configuração do estoque e os
// metadados dos dois segredos da integração. O consentimento pertence ao cliente.
const { createRequire } = require("node:module");
const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { ambienteDoEnsaio } = require("./contas.cjs");

const wms = createRequire(
  path.resolve(__dirname, "../../functions/wms/package.json"),
);
const { applicationDefault, initializeApp, deleteApp } =
  wms("firebase-admin/app");
const { getFirestore } = wms("firebase-admin/firestore");

async function main() {
  ambienteDoEnsaio();
  const projectId = "dute-homolog";
  const credential = applicationDefault();
  const app = initializeApp({ projectId, credential }, "metadados-bling");
  const resultados = {};
  function registrar(nome, resumo) {
    resultados[nome] = resumo;
    console.log(`::notice title=${nome}::${resumo}`);
  }
  try {
    const db = getFirestore(app);
    const { localDepotSettings } =
      await import("../../functions/wms/lib/domain/local-depot-access.js");
    const { LEGACY_CUSTOMER_CODE } =
      await import("../../functions/wms/lib/domain/customer-scope.js");
    const { DEFAULT_STOCK_ID } =
      await import("../../functions/wms/lib/domain/customer-stocks.js");
    const settings = await db.runTransaction(
      (tx) =>
        localDepotSettings(tx, db, LEGACY_CUSTOMER_CODE, DEFAULT_STOCK_ID),
      { readOnly: true },
    );
    registrar(
      "STORE na homologação",
      `Depósito local habilitado: ${settings.enabled ? "sim" : "não"}. Pessoas indicadas para gerenciar conexões: ${settings.connection_manager_ids?.length || 0}.`,
    );

    const { access_token } = await credential.getAccessToken();
    for (const [name, resource] of [
      ["bling-connection-app", "bling-connection-app/versions/latest"],
      ["bling-shop-oauth-btg-store", "bling-shop-oauth-btg-store"],
    ]) {
      const url = `https://secretmanager.googleapis.com/v1/projects/${projectId}/secrets/${resource}`;
      const res = await fetch(url, {
        headers: { authorization: `Bearer ${access_token}` },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      let status;
      if (res.ok) {
        status =
          name === "bling-connection-app"
            ? (await res.json()).state === "ENABLED"
              ? "Versão mais recente habilitada."
              : "Versão mais recente inativa."
            : "Segredo provisionado.";
      } else {
        status =
          res.status === 404
            ? "Recurso ausente."
            : `Metadados sem confirmação para o executor (HTTP ${res.status}).`;
      }
      registrar(name, status);
    }
  } finally {
    await deleteApp(app);
    if (process.env.EVIDENCIAS) {
      await mkdir(process.env.EVIDENCIAS, { recursive: true });
      await writeFile(
        path.join(process.env.EVIDENCIAS, "conexao-bling.json"),
        JSON.stringify(resultados, null, 2),
      );
    }
  }
}

main().catch(() => {
  console.warn(
    "::warning::Não foi possível verificar os pré-requisitos do Bling na homologação.",
  );
});
