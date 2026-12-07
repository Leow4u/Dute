// Reconciliação única de tarifas já existentes. O histórico permite ao WMS ler as condições da competência original.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { assertHomolog, PROJECT } from "./runner.mjs";
import { normalizedBillingName } from "./tarifas-btg.mjs";
import { readSupplyCatalog } from "./abastecimento-cadastro.mjs";
import {
  freightMonth,
  supplyRoutes,
} from "../../functions/wms/lib/api/shared/freight-supply.js";
import {
  BILLING_METRIC_SOURCES,
  billingPolicyFrom,
  customerBillingConfigId,
} from "../../functions/wms/lib/domain/billing-customer-policy.js";
import {
  billingDocumentId,
  legacyBillingDocumentId,
  LEGACY_BILLING_CUSTOMER,
} from "../../functions/wms/lib/domain/billing-scope.js";

import {
  billingTermsForMonth,
  readSupplyActivation,
  readReceiptActivation,
} from "../../functions/wms/lib/api/shared/supply-activation.js";

const monthFormat = /^\d{4}-(0[1-9]|1[0-2])$/;
const perService =
  /^(?:(?:r |por )?(?:pedidos?|entregas?|viagens|viagem|abastecimentos?|servicos?|unidades?|un|und|vez|quinzenal|semanal|quinzena|semana))(?: (?:de )?ate 350 (?:kg|quilos))?$/;
function blocked(motivo) {
  return {
    estado: "bloqueado",
    motivo,
    linhas_alteradas: 0,
    politicas_alteradas: 0,
  };
}
const unchanged = () => ({
  estado: "ja_ativo",
  linhas_alteradas: 0,
  politicas_alteradas: 0,
});

function compatibleUnit(value) {
  if (value == null || (typeof value === "string" && !value.trim()))
    return true;
  return (
    typeof value === "string" && perService.test(normalizedBillingName(value))
  );
}
function policyProblem(policy, month) {
  if (policy == null) return null;
  if (
    typeof policy !== "object" ||
    Array.isArray(policy) ||
    [policy.vigente_de, policy.vigente_ate].some(
      (bound) =>
        bound != null &&
        (typeof bound !== "string" || !monthFormat.test(bound)),
    )
  )
    return "politica_invalida";
  try {
    if (!billingPolicyFrom({ operational_policy: policy }, month))
      return "politica_fora_da_vigencia";
  } catch {
    return "politica_invalida";
  }
  return policy.max_supply_weight_kg != null &&
    policy.max_supply_weight_kg !== 350
    ? "teto_divergente"
    : null;
}

// O histórico contém os campos que influenciam o cálculo na competência passada.
export function policyHistory(previous) {
  if (previous == null) return null;
  const fields = [
    "sources",
    "vigente_de",
    "vigente_ate",
    "insured_stock_ids",
    "max_supply_weight_kg",
  ];
  return Object.fromEntries(
    fields
      .filter((field) => Object.hasOwn(previous, field))
      .map((field) => [field, previous[field]]),
  );
}

function routeReview(manual, ids) {
  if (manual == null) return false;
  if (
    (manual.items != null && !Array.isArray(manual.items)) ||
    (manual.review_items != null && !Array.isArray(manual.review_items))
  )
    return true;
  const target = (row) => row && ids.has(String(row.price_list_id));
  return (
    (manual.items ?? []).some(target) ||
    (manual.review_items ?? []).some(
      (row) => target(row) && (row.override_qty != null || !!row.internal_note),
    )
  );
}

function closed(period) {
  return (
    period &&
    ((period.status ?? "aberto") !== "aberto" ||
      period.invoice_snapshot != null ||
      period.review_snapshot != null ||
      !!period.faturamento?.fatura_id ||
      period.emitido_em != null ||
      period.pago_em != null)
  );
}
export async function checkPeriod(db, tx, customer, month, ids) {
  const keys = [
    billingDocumentId(customer, month),
    legacyBillingDocumentId(customer, month),
  ].filter(Boolean);
  for (const key of keys) {
    const [period, manual, invoice] = await Promise.all(
      ["billing_periods", "billing_manual", "client_invoices"].map(
        async (collection) =>
          (await tx.get(db.collection(collection).doc(key))).data(),
      ),
    );
    if (
      [period, manual, invoice].some(
        (data) =>
          data &&
          ((data.customer_code && data.customer_code !== customer) ||
            (data.competencia && data.competencia !== month)),
      )
    )
      return "escopo_divergente";
    if (
      closed(period) ||
      (invoice &&
        (invoice.status !== "aberto" ||
          invoice.published_at ||
          invoice.emitido_em ||
          invoice.pago_em))
    )
      return "competencia_encerrada";
    if (routeReview(manual, ids))
      return "lancamento_manual_ou_revisao_existente";
  }
  return null;
}

function validMarker(config, catalog, month) {
  let marker;
  try {
    marker = readSupplyActivation(config);
  } catch {
    return false;
  }
  return (
    marker?.effective_month <= month &&
    marker.lines.length === supplyRoutes.length &&
    marker.inherited_sources.every(
      (source) =>
        BILLING_METRIC_SOURCES.includes(source) &&
        !supplyRoutes.includes(source),
    ) &&
    catalog.routes.every(({ source, record }) =>
      marker.lines.some(
        (line) =>
          line.source === source &&
          line.document_id === record.id &&
          (line.auto_source == null || line.auto_source === source) &&
          compatibleUnit(line.unidade),
      ),
    )
  );
}

export async function activateSupply(
  db,
  { now = new Date(), customer = LEGACY_BILLING_CUSTOMER } = {},
) {
  const month = freightMonth(now);
  return db.runTransaction(async (tx) => {
    const configRef = db
      .collection("billing_config")
      .doc(customerBillingConfigId(customer));
    const [settings, catalog] = await Promise.all([
      tx.get(configRef),
      readSupplyCatalog(db, tx, customer, month),
    ]);
    const config = settings.data() ?? {};
    if (settings.exists && config.customer_code !== customer)
      return blocked("escopo_divergente");
    const previous = config.operational_policy ?? null;
    if (catalog.routes.some((route) => route.conflict))
      return blocked("vinculo_ambiguo_ou_divergente");
    if (catalog.routes.some((route) => !route.record))
      return blocked("linha_ausente");
    const ready =
      previous?.max_supply_weight_kg === 350 &&
      Array.isArray(previous?.sources) &&
      catalog.routes.every(
        ({ source, record }) =>
          previous.sources.includes(source) &&
          record.get("auto_source") === source &&
          record.get("unidade") === "pedido",
      );
    if (config.supply_activation != null) {
      // A repetição não move o corte, inclusive após a emissão ou uma mudança posterior de vigência.
      return ready && validMarker(config, catalog, month)
        ? unchanged()
        : blocked("transicao_anterior_divergente");
    }
    if (!catalog.open) return blocked("competencia_encerrada");
    const policyError = policyProblem(previous, month);
    if (policyError) return blocked(policyError);
    if (catalog.routes.some((route) => !(route.cents > 0)))
      return blocked("preco_efetivo_ausente_ou_nao_positivo");
    if (
      catalog.routes.some(
        ({ record }) => !compatibleUnit(record.get("unidade")),
      )
    )
      return blocked("unidade_divergente");
    const lineIds = new Set(
      catalog.routes.map(({ record }) => String(record.get("id") ?? record.id)),
    );
    if (
      lineIds.size !== 2 ||
      catalog.ambiguousPublicIds.some((id) => lineIds.has(id))
    )
      return blocked("identificador_de_linha_ambiguo");
    const before = await checkPeriod(db, tx, customer, month, lineIds);
    if (before) return blocked(before);
    if (ready) return unchanged();

    const afterReceipts = readReceiptActivation(config);
    const previousInherited = afterReceipts
      ? billingTermsForMonth(config, month).inheritedSources
      : null;
    const inherited = (
      previousInherited ?? (previous === null ? catalog.sources : [])
    ).filter(
      (source) =>
        BILLING_METRIC_SOURCES.includes(source) &&
        !supplyRoutes.includes(source),
    );
    const sources = [
      ...new Set([...(previous?.sources ?? inherited), ...supplyRoutes]),
    ];
    const marker = {
      effective_month: month,
      previous_policy: policyHistory(previous),
      ...(afterReceipts
        ? { previous_inherited_sources: previousInherited }
        : {}),
      inherited_sources: inherited,
      lines: catalog.routes.map(({ source, record }) => ({
        document_id: record.id,
        source,
        auto_source: record.get("auto_source") ?? null,
        unidade: record.get("unidade") ?? null,
      })),
    };
    let changed = 0;
    for (const { source, record } of catalog.routes) {
      if (
        record.get("auto_source") === source &&
        record.get("unidade") === "pedido"
      )
        continue;
      tx.update(record.ref, { auto_source: source, unidade: "pedido" });
      changed++;
    }
    const patch = {
      operational_policy: { ...previous, sources, max_supply_weight_kg: 350 },
      supply_activation: marker,
    };
    if (settings.exists) tx.update(configRef, patch);
    else tx.create(configRef, { customer_code: customer, ...patch });
    return {
      estado: "ativado",
      linhas_alteradas: changed,
      politicas_alteradas: 1,
    };
  });
}

async function main() {
  assertHomolog(process.env);
  if (
    process.env.CONFIRMAR_ABASTECIMENTO !== "true" ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    process.env.FIRESTORE_EMULATOR_HOST
  )
    throw new Error("confirmacao_ou_ambiente_invalido");
  const require = createRequire(
    new URL("../../functions/wms/package.json", import.meta.url),
  );
  const { initializeApp, deleteApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ projectId: PROJECT });
  try {
    const report = await activateSupply(getFirestore(app));
    console.log(JSON.stringify(report));
    if (report.estado === "bloqueado") process.exitCode = 1;
  } finally {
    await deleteApp(app);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch(() => {
    console.error(
      "Ativação interrompida: não foi possível confirmar a reconciliação em homologação.",
    );
    process.exitCode = 1;
  });
}
