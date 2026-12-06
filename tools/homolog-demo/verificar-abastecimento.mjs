import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { assertHomolog, PROJECT } from "./runner.mjs";
import {
  BILLING_SERVICES,
  normalizedBillingName,
  readBillingPilot,
} from "./tarifas-btg.mjs";
import {
  freightMonth,
  freightPriceReads,
  supplyRoutes,
} from "../../functions/wms/lib/api/shared/freight-supply.js";
import { billingCustomerOf } from "../../functions/wms/lib/billing.js";
import { loadBillingCustomerSettings } from "../../functions/wms/lib/domain/billing-customer-policy.js";
import { supplyOrders } from "../../functions/wms/lib/domain/billing-operational-sources.js";
import {
  COMERCIAL_PRICE_TABLES,
  dataBaseDaCompetencia,
  precoNaTabela,
  tabelaDoComercialLida,
} from "../../functions/wms/lib/domain/billing-price-tables.js";
import {
  LEGACY_BILLING_CUSTOMER,
  resolveBillingDocument,
} from "../../functions/wms/lib/domain/billing-scope.js";
import { DEFAULT_STOCK_ID } from "../../functions/wms/lib/domain/customer-stocks.js";
import { quoteOrderFreight } from "../../functions/wms/lib/domain/freight-rates.js";

function reference(raw, customer) {
  if (!raw?.trim()) return { status: "ausente" };
  try {
    const pilot = readBillingPilot(raw);
    if (!pilot.customers.includes(customer))
      return { status: "fora_do_escopo" };
    return { status: "disponivel", prices: pilot.prices };
  } catch {
    return { status: "invalida" };
  }
}

function registeredPrice(row, tables, date) {
  if (!row) return null;
  let value = row.valor_unit;
  if (typeof row.lpu_item_id === "string" && row.lpu_item_id.trim()) {
    const result = precoNaTabela(tables, row.lpu_item_id.trim(), date);
    if (result.tipo !== "preco") return null;
    value = result.preco;
  }
  if (value == null || String(value).trim() === "") return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const cents = Math.round((Number(value) + Number.EPSILON) * 100);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

function routeStatus(open, sourceCount, enabled, sample, positive, weightOK) {
  if (!open) return "competencia_encerrada";
  if (sourceCount === 0) return "sem_fonte_automatica";
  if (sourceCount > 1) return "fonte_ambigua";
  if (!enabled) return "sem_regra_por_pedido";
  if (!sample?.quoted) return "sem_cotacao_wms";
  if (!sample.measured) return "sem_medicao_por_pedido";
  if (!positive || sample.amount <= 0) return "sem_valor_positivo";
  if (weightOK === false) return "falha_no_limite_de_peso";
  return "confirmado";
}

export async function verifySupply(
  db,
  { now = new Date(), rawPilot, customer = LEGACY_BILLING_CUSTOMER } = {},
) {
  const month = freightMonth(now);
  const ref = reference(rawPilot, customer);
  return db.runTransaction(
    async (tx) => {
      // Como a prévia, inclui linhas antigas sem customer_code. Só lê campos da LPU.
      const [settings, prices, periodRef] = await Promise.all([
        loadBillingCustomerSettings(db, customer, month, tx),
        tx.get(
          db
            .collection("billing_price_list")
            .select(
              "customer_code",
              "billing_rule",
              "item",
              "auto_source",
              "ativo",
              "archived",
            ),
        ),
        resolveBillingDocument(db, "billing_periods", customer, month, tx),
      ]);
      const period = (await tx.get(periodRef.ref)).data() ?? {};
      if (period.customer_code && period.customer_code !== customer)
        throw new Error("competencia_invalida");
      const open =
        (period.status ?? "aberto") === "aberto" &&
        period.invoice_snapshot == null;
      const rows = prices.docs.filter(
        (doc) =>
          billingCustomerOf(
            doc.get("customer_code"),
            LEGACY_BILLING_CUSTOMER,
          ) === customer &&
          doc.get("ativo") !== false &&
          !doc.get("archived"),
      );
      const reads = freightPriceReads(tx);
      const tables = async () =>
        (
          await reads.query(
            db
              .collection(COMERCIAL_PRICE_TABLES)
              .where("customer_code", "==", customer),
          )
        ).docs.flatMap(
          (doc) => tabelaDoComercialLida(doc.id, doc.data()) ?? [],
        );
      const limit = settings.policy?.max_supply_weight_kg;
      const weightStatus =
        limit == null
          ? "nao_configurado"
          : limit === 350
            ? "configurado_350_kg"
            : "configurado_outro_limite";
      const routes = [];
      for (const source of supplyRoutes) {
        const state = source === "abastecimento_sp" ? "SP" : "RJ";
        const rule = BILLING_SERVICES.find((service) => service.key === source);
        const sourced = rows.filter((doc) => doc.get("auto_source") === source);
        const tagged = rows.filter(
          (doc) =>
            doc.get("billing_rule") === source && !doc.get("auto_source"),
        );
        const otherRule = BILLING_SERVICES.find(
          (service) =>
            supplyRoutes.includes(service.key) && service.key !== source,
        );
        const named = rows.filter((doc) => {
          const name = normalizedBillingName(doc.get("item"));
          return (
            !doc.get("billing_rule") &&
            !doc.get("auto_source") &&
            rule.matches.test(name) &&
            !otherRule.matches.test(name)
          );
        });
        const candidates = sourced.length
          ? sourced
          : tagged.length
            ? tagged
            : named;
        // O preço só é lido para uma linha unívoca e já atribuída ao cliente.
        const row =
          candidates.length === 1
            ? (await reads.doc(candidates[0].ref)).data()
            : undefined;
        const cents = registeredPrice(
          row,
          typeof row?.lpu_item_id === "string" && row.lpu_item_id.trim()
            ? await tables()
            : [],
          dataBaseDaCompetencia(month),
        );
        const enabled = settings.policy?.sources.includes(source) === true;
        const order = {
          id: "simulacao-em-memoria-" + state,
          stock_id: DEFAULT_STOCK_ID,
          customer_code: customer,
          order_purpose: "store_replenishment",
          destination_state: state,
          created_at: now.toISOString(),
        };
        async function simulate(weight) {
          const packages = [
            { order_id: order.id, stock_id: order.stock_id, weight_kg: weight },
          ];
          const count = supplyOrders(month, [order], [], packages, limit);
          const quote = await quoteOrderFreight(
            tx,
            db,
            order.id,
            order,
            undefined,
            packages,
            {},
            LEGACY_BILLING_CUSTOMER,
            undefined,
            reads,
          );
          const hasQuote =
            quote.source === "wms_supply" &&
            quote.status === "calculated" &&
            quote.basis === "fixed" &&
            quote.rate_id === source &&
            quote.quantity === 1;
          return {
            measured: count.metrics[source] === 1,
            pending: count.evidence[source].unresolved_count === 1,
            quoted: hasQuote,
            amount: hasQuote ? quote.amount_cents : null,
          };
        }
        const sample = open ? await simulate(limit ?? 1) : null;
        const over =
          open && limit != null && sample?.quoted && enabled
            ? await simulate(limit + 1)
            : null;
        const weightOK =
          over == null ? null : over.pending && !over.measured && !over.quoted;
        const perOrder = !!(
          open &&
          enabled &&
          sourced.length === 1 &&
          sample?.measured &&
          sample.quoted
        );
        const positive = cents == null ? null : cents > 0;
        const expected = ref.prices
          ? Math.round((ref.prices[source] + Number.EPSILON) * 100)
          : null;
        routes.push({
          uf: state,
          estado: routeStatus(
            open,
            sourced.length,
            enabled,
            sample,
            positive,
            weightOK,
          ),
          medicao_por_pedido_habilitada: enabled,
          fonte_automatica_unica: sourced.length === 1,
          valor_cadastrado_positivo: positive,
          por_pedido: perOrder,
          cotacao_positiva: sample?.amount == null ? null : sample.amount > 0,
          limite_de_peso: weightStatus,
          excesso_encaminhado_para_conferencia: weightOK,
          valor_cadastrado_confere_com_referencia:
            expected != null && cents != null ? cents === expected : null,
          cotacao_confere_com_referencia:
            expected != null && sample?.amount != null
              ? sample.amount === expected
              : null,
        });
      }
      return {
        competencia: month,
        referencia_privada: ref.status,
        rotas: routes,
      };
    },
    { readOnly: true },
  );
}

export function passed(report) {
  return (
    ["ausente", "disponivel"].includes(report.referencia_privada) &&
    report.rotas.every(
      (route) =>
        route.estado === "confirmado" &&
        route.limite_de_peso !== "configurado_outro_limite" &&
        route.valor_cadastrado_confere_com_referencia !== false &&
        route.cotacao_confere_com_referencia !== false,
    )
  );
}

async function main() {
  assertHomolog(process.env);
  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    process.env.FIRESTORE_EMULATOR_HOST
  )
    throw new Error("ambiente_invalido");
  const require = createRequire(
    new URL("../../functions/wms/package.json", import.meta.url),
  );
  const { initializeApp, deleteApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ projectId: PROJECT });
  try {
    const report = await verifySupply(getFirestore(app), {
      rawPilot: process.env.DUTE_HOMOLOG_BILLING_PILOT,
    });
    console.log(JSON.stringify(report, null, 2));
    if (!passed(report)) process.exitCode = 1;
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
      "Conferência indisponível: falha ao ler ou validar as regras de homologação.",
    );
    process.exitCode = 1;
  });
}
