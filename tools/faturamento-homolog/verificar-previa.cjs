"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { createRequire } = require("node:module");
const {
  ambienteDoEnsaio,
  contasTemporarias,
} = require("../homolog-estoque-local/contas.cjs");
const wms = createRequire(
  path.resolve(__dirname, "../../functions/wms/package.json"),
);
const { initializeApp, deleteApp, applicationDefault } =
  wms("firebase-admin/app");
const { getFirestore } = wms("firebase-admin/firestore");

async function verificar(
  token,
  cliente,
  competencia,
  regras,
  cadastros,
  pilot,
  legado,
) {
  const url =
    "https://southamerica-east1-dute-homolog.cloudfunctions.net/getBillingPreview";
  const resposta = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify({ data: { customer_code: cliente, competencia } }),
    signal: AbortSignal.timeout(75000),
  });
  const dados = await resposta.json();
  assert.ok(
    resposta.ok && !dados.error,
    "A leitura da prévia respondeu " +
      resposta.status +
      " (" +
      (dados.error?.status ?? "sem erro informado") +
      ")",
  );
  const previa = dados.result;
  assert.equal(previa.status, "aberto");
  assert.ok(previa.review_version && Array.isArray(previa.review_items));
  assert.equal(previa.emission.can_emit, false);
  const linhas = previa.grupos.flatMap((grupo) => grupo.itens);
  assert.ok(
    linhas.length && linhas.every((linha) => typeof linha.item === "string"),
  );
  const peloId = new Map(
    linhas.map((linha) => [String(linha.price_list_id), linha]),
  );
  const automaticas = new Set(
    regras.filter((regra) => regra.source).map((regra) => regra.source),
  );
  assert.equal(linhas.filter((linha) => linha.auto).length, automaticas.size);
  assert.ok(
    previa.ad_valorem_rate === pilot.insurance_rate,
    "Taxa do seguro diferente da configuração.",
  );
  for (const regra of regras) {
    const itens = cadastros.filter(
      (doc) =>
        (doc.get("customer_code") || legado) === cliente &&
        doc.get("billing_rule") === regra.key,
    );
    assert.equal(itens.length, 1, "Verificar o cadastro de " + regra.label);
    const linha = peloId.get(String(itens[0].get("id") ?? itens[0].id));
    assert.ok(linha, "Falta a linha " + regra.label);
    assert.equal(linha.auto_source, regra.source, regra.label);
    if (regra.source) {
      const origem = previa.evidence?.[regra.source];
      const revisao = previa.review_items.find(
        (item) => String(item.price_list_id) === String(linha.price_list_id),
      );
      assert.ok(
        origem &&
          ["verified", "partial", "unavailable"].includes(origem.status),
        "Falta evidência de " + regra.label,
      );
      assert.ok(revisao, "Falta revisão de " + regra.label);
      if (origem.status !== "verified" && revisao.override_qty == null) {
        assert.ok(
          revisao.pending_reason,
          "Falta a pendência de " + regra.label,
        );
      }
    }
    const preco =
      regra.source === "ad_valorem"
        ? pilot.insurance_rate
        : pilot.prices[regra.key];
    assert.ok(
      linha.valor_unit === preco,
      "Preço da prévia diverge da tarifa configurada para " + regra.label,
    );
  }
  assert.ok(
    linhas.reduce((total, linha) => total + linha.total_cents, 0) ===
      previa.total_cents,
    "O total diverge dos subtotais.",
  );
  console.log(
    "Prévia conferida em homologação: fontes, tarifas, pendências e total validados.",
  );
}

async function main() {
  const runId = ambienteDoEnsaio();
  const app = initializeApp(
    { projectId: "dute-homolog", credential: applicationDefault() },
    "previa-homolog",
  );
  const db = getFirestore(app);
  const email = "demo-local-" + runId + "-staff@example.invalid";
  const contas = contasTemporarias({ runId, emails: { staff: email } }, [
    "staff",
  ]);
  const perfil = db.collection("users").doc("DEMO-E2E-" + runId + "-staff");
  const data = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(new Date());

  try {
    const { staff } = await contas.criar();
    // O perfil de suporte lê a competência corrente. Consultar um mês fechado pode congelar sua base.
    await perfil.create({
      uid: staff.uid,
      nome: "Ensaio de faturamento",
      role: "suporte",
      email,
      ensaio_faturamento: runId,
    });
    const { readBillingPilot, BILLING_SERVICES } =
      await import("../homolog-demo/tarifas-btg.mjs");
    const pilot = readBillingPilot();
    const { LEGACY_CUSTOMER_CODE } =
      await import("../../functions/wms/lib/domain/customer-scope.js");
    const cadastros = await db
      .collection("billing_price_list")
      .where(
        "billing_rule",
        "in",
        BILLING_SERVICES.map((regra) => regra.key),
      )
      .select("customer_code", "billing_rule", "id")
      .get();
    for (const cliente of pilot.customers)
      await verificar(
        staff.token,
        cliente,
        data,
        BILLING_SERVICES,
        cadastros.docs,
        pilot,
        LEGACY_CUSTOMER_CODE,
      );
  } finally {
    try {
      await db.runTransaction(async (tx) => {
        const doc = await tx.get(perfil);
        if (
          doc.get("ensaio_faturamento") === runId &&
          doc.get("email") === email
        )
          tx.delete(perfil);
      });
    } finally {
      try {
        await contas.remover();
      } finally {
        await deleteApp(app);
      }
    }
  }
}

main().catch((error) => {
  console.error(
    error.code === "ERR_ASSERTION"
      ? error.message
      : "Falha ao verificar a prévia de homologação.",
  );
  process.exitCode = 1;
});
