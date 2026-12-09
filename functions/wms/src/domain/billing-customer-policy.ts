import { z } from "genkit";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { LEGACY_BILLING_CUSTOMER } from "./billing-scope.js";
import { billingTermsForMonth, latestBillingActivation } from "../api/shared/supply-activation.js";

export const BILLING_METRIC_SOURCES = [
  "ad_valorem",
  "mov_entrada_pecas",
  "recebimento_caixas",
  "inventario_pecas",
  "abastecimento_sp",
  "abastecimento_rj",
] as const;

const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .nullable()
  .optional();
export const billingPolicyPatch = z
  .object({
    sources: z
      .array(z.enum(BILLING_METRIC_SOURCES))
      .max(BILLING_METRIC_SOURCES.length)
      .transform((values) => [...new Set(values)]),
    vigente_de: month,
    vigente_ate: month,
    max_supply_weight_kg: z.number().finite().positive().nullable().optional(),
  })
  .strict()
  .refine(
    (policy) =>
      !policy.vigente_de ||
      !policy.vigente_ate ||
      policy.vigente_de <= policy.vigente_ate,
  );

export function effectiveBillingSource(
  value: unknown,
  scopedPolicy: boolean,
  policy: BillingCustomerPolicy | null,
): string | null {
  if (typeof value !== "string" || !value) return null;
  if (
    (scopedPolicy || value === "recebimento_caixas") &&
    (BILLING_METRIC_SOURCES as readonly string[]).includes(value) &&
    !policy?.sources.includes(value)
  )
    return null;
  return value;
}

export const customerBillingConfigId = (customer: string) =>
  "customer_" + encodeURIComponent(customer);
type Row = Record<string, unknown>;
export function inheritedSourcesAfterPolicyEdit(config: Row, sources: readonly string[]) {
  const latest = latestBillingActivation(config);
  if (!latest) return null;
  const inheritedSources = latest.activation.inherited_sources;
  const retained = inheritedSources.filter(source => sources.includes(source));
  // Ao desmarcar e depois religar, o usuário passa a usar a apuração nova.
  return retained.length === inheritedSources.length ? null : { [latest.field]: { inherited_sources: retained } };
}
export type BillingCustomerPolicy = {
  sources: string[];
  insured_stock_ids?: string[];
  max_supply_weight_kg?: number;
};
export function billingPolicyFrom(
  config: Row,
  competencia: string,
): BillingCustomerPolicy | null {
  return policyInForce(billingTermsForMonth(config, competencia).policy, competencia);
}

function policyInForce(policy: unknown, competencia: string): BillingCustomerPolicy | null {
  if (!policy || typeof policy !== "object") return null;
  const r = policy as Row;
  if (
    (typeof r.vigente_de === "string" && r.vigente_de > competencia) ||
    (typeof r.vigente_ate === "string" && r.vigente_ate < competencia)
  )
    return null;
  if (
    !Array.isArray(r.sources) ||
    r.sources.some(
      (source) =>
        typeof source !== "string" ||
        !(BILLING_METRIC_SOURCES as readonly string[]).includes(source),
    )
  )
    throw new Error("Política de faturamento com fonte de medição inválida.");
  const stocks = r.insured_stock_ids;
  if (
    stocks !== undefined &&
    (!Array.isArray(stocks) ||
      stocks.some((id) => typeof id !== "string" || !id.trim()))
  ) {
    throw new Error("Política de seguro com estoque inválido.");
  }
  const weight = r.max_supply_weight_kg;
  if (
    weight != null &&
    (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0)
  ) {
    throw new Error("A política de faturamento exige um limite de peso positivo.");
  }
  return {
    sources: [...new Set(r.sources as string[])],
    ...(weight == null ? {} : { max_supply_weight_kg: weight }),
    ...(Array.isArray(stocks)
      ? { insured_stock_ids: [...new Set(stocks.map((id) => id.trim()))] }
      : {}),
  };
}

export async function loadBillingCustomerSettings(
  db: Firestore,
  customer: string,
  competencia: string,
  transaction?: Transaction,
) {
  const settings = db.collection("billing_config");
  const scoped = settings.doc(customerBillingConfigId(customer));
  const existing = transaction
    ? await transaction.get(scoped)
    : await scoped.get();
  const chosen = existing.data();
  if (chosen && chosen.customer_code !== customer)
    throw new Error("A configuração financeira não pertence ao cliente.");
  const ref = settings.doc("default");
  const needsDefault = chosen?.ad_valorem_rate == null;
  const legacy = needsDefault
    ? (transaction ? await transaction.get(ref) : await ref.get()).data()
    : undefined;
  const config: Record<string, unknown> = {
    ...(customer === LEGACY_BILLING_CUSTOMER ? legacy : {}),
    ...chosen,
    ad_valorem_rate:
      chosen?.ad_valorem_rate ?? legacy?.ad_valorem_rate ?? 0.005,
  };
  const terms = billingTermsForMonth(chosen, competencia);
  const policy = policyInForce(terms.policy, competencia);
  return {
    config,
    scopedPolicy: terms.policy != null,
    policy,
    previousLines: terms.previousLines,
    measuredSources: policy?.sources.filter(source => !terms.inheritedSources.includes(source)) ?? [],
  };
}
