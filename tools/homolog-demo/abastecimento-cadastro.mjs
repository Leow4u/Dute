import { BILLING_SERVICES, normalizedBillingName } from "./tarifas-btg.mjs";
import {
  supplyRoutes,
  freightPriceReads,
} from "../../functions/wms/lib/api/shared/freight-supply.js";
import { billingCustomerOf } from "../../functions/wms/lib/billing.js";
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

export function registeredPrice(row, tables, date) {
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

// Uma regra explícita, a fonte já gravada e o reconhecedor do piloto devem apontar à mesma linha.
// Nunca desambigua duas tarifas pelo preço nem usa as semelhanças vagas do cadastro assistido.
function identifyRoute(rows, source) {
  const rule = BILLING_SERVICES.find((service) => service.key === source);
  const other = BILLING_SERVICES.find(
    (service) => supplyRoutes.includes(service.key) && service.key !== source,
  );
  const sourced = rows.filter((row) => row.get("auto_source") === source);
  const candidates = rows.filter(
    (row) =>
      row.get("billing_rule") === source ||
      row.get("auto_source") === source ||
      rule.matches.test(normalizedBillingName(row.get("item"))),
  );
  const conflict =
    candidates.length > 1 ||
    candidates.some((row) => {
      const tag = row.get("billing_rule");
      const auto = row.get("auto_source");
      return (
        (tag && tag !== source) ||
        (auto && auto !== source) ||
        other.matches.test(normalizedBillingName(row.get("item")))
      );
    });
  return {
    candidate: !conflict && candidates.length === 1 ? candidates[0].ref : null,
    conflict,
    sourced: sourced.length,
  };
}

export async function readSupplyCatalog(db, tx, customer, month) {
  const reads = freightPriceReads(tx);
  // As linhas sem customer_code pertencem ao cliente legado. Esta primeira passagem lê só classificação.
  const prices = db.collection("billing_price_list");
  const query =
    customer === LEGACY_BILLING_CUSTOMER
      ? prices
      : prices.where("customer_code", "==", customer);
  const [metadata, periodRef] = await Promise.all([
    tx.get(
      query.select(
        "id",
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
  const period = (await reads.doc(periodRef.ref)).data() ?? {};
  if (period.customer_code && period.customer_code !== customer)
    throw new Error("competencia_invalida");
  const customerRows = metadata.docs.filter(
    (row) =>
      billingCustomerOf(row.get("customer_code"), LEGACY_BILLING_CUSTOMER) ===
      customer,
  );
  const rows = customerRows.filter(
    (row) => row.get("ativo") !== false && !row.get("archived"),
  );
  const open =
    (period.status ?? "aberto") === "aberto" &&
    period.invoice_snapshot == null &&
    !period.faturamento?.fatura_id;
  const routes = [];
  for (const source of supplyRoutes) {
    const match = identifyRoute(rows, source);
    const record = match.candidate ? await reads.doc(match.candidate) : null;
    const row = record?.data();
    let tables = [];
    if (typeof row?.lpu_item_id === "string" && row.lpu_item_id.trim()) {
      const result = await reads.query(
        db
          .collection(COMERCIAL_PRICE_TABLES)
          .where("customer_code", "==", customer),
      );
      tables = result.docs.flatMap(
        (doc) => tabelaDoComercialLida(doc.id, doc.data()) ?? [],
      );
    }
    routes.push({
      source,
      sourced: match.sourced,
      conflict: match.conflict,
      record,
      cents: registeredPrice(row, tables, dataBaseDaCompetencia(month)),
    });
  }
  const sources = [
    ...new Set(
      customerRows.map((row) => row.get("auto_source")).filter(Boolean),
    ),
  ];
  const seen = new Set();
  const ambiguousPublicIds = [];
  for (const row of rows) {
    const id = String(row.get("id") ?? row.id);
    if (seen.has(id)) ambiguousPublicIds.push(id);
    seen.add(id);
  }
  return { reads, routes, sources, open, ambiguousPublicIds };
}
