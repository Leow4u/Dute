import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { billingCustomerOf } from "../../functions/wms/lib/billing.js";
import { freightMonth } from "../../functions/wms/lib/api/shared/freight-supply.js";
import {
  billingTermsForMonth,
  readReceiptActivation,
} from "../../functions/wms/lib/api/shared/supply-activation.js";
import {
  BILLING_METRIC_SOURCES,
  billingPolicyFrom,
  customerBillingConfigId,
} from "../../functions/wms/lib/domain/billing-customer-policy.js";
import {
  COMERCIAL_PRICE_TABLES,
  dataBaseDaCompetencia,
  tabelaDoComercialLida,
} from "../../functions/wms/lib/domain/billing-price-tables.js";
import { LEGACY_BILLING_CUSTOMER } from "../../functions/wms/lib/domain/billing-scope.js";
import { registeredPrice } from "./abastecimento-cadastro.mjs";
import { checkPeriod, policyHistory } from "./ativar-abastecimento.mjs";
import { assertHomolog, PROJECT } from "./runner.mjs";
import {
  billingRuleDocumentId,
  normalizedBillingName,
} from "./tarifas-btg.mjs";

const services = [
  {
    source: "recebimento_caixas",
    rule: "recebimento_caixa",
    name: "Recebimento por Pedido – Caixa",
    unit: "caixa",
    unitPattern: /^(caixas?( s)?|cx)$/,
    namePattern: /\bcaixas?\b/,
    rate: "box_cents",
  },
  {
    source: "mov_entrada_pecas",
    rule: "recebimento_peca",
    name: "Recebimento por peça",
    unit: "peça",
    unitPattern: /^(pecas?( s)?|unidades?( s)?|un|und|unid)$/,
    namePattern: /\b(pecas?|unidades?)\b/,
    rate: "piece_cents",
  },
];
const sources = services.map((service) => service.source);

export function privateReceiptRates(raw) {
  let rates;
  try {
    rates = JSON.parse(raw);
  } catch {
    /* saída sem conteúdo do parâmetro privado */
  }
  if (
    !rates ||
    Object.keys(rates).length !== services.length ||
    !services.every(
      ({ rate }) =>
        Number.isSafeInteger(rates[rate]) &&
        rates[rate] > 0 &&
        Math.round((rates[rate] / 100) * 100) === rates[rate],
    )
  ) {
    throw new Error("Referência privada de recebimento ausente ou inválida.");
  }
  return rates;
}

const active = (doc) => doc.get("ativo") !== false && !doc.get("archived");
const publicId = (doc) => String(doc.get("id") ?? doc.id);
const blocked = (motivo) => ({ estado: "bloqueado", motivo, gravacoes: 0 });

// Classifica pela unidade faturável e pelos vínculos existentes; os nomes só identificam a natureza do serviço.
function receiptMatch(doc, service) {
  const name = normalizedBillingName(doc.get("item"));
  const unit = normalizedBillingName(doc.get("unidade"));
  const rule = doc.get("billing_rule") || null;
  const source = doc.get("auto_source") || null;
  const selected = rule === service.rule || source === service.source;
  const reception =
    /^(recebimento|entrada)\b|^conferencia (?:do|de) recebimento\b/.test(name);
  const separate = /\b(expedicao|inventario|kits?|paletes?|pallets?)\b/.test(
    name,
  );
  const lot = /\blotes?\b/.test(name);
  const lotUnit = /^(?:por )?lotes?(?: s)?(?: (?:por )?pedidos?)?$/.test(unit);
  const unitMatches = service.unitPattern.test(unit);
  const named = service.namePattern.test(name);
  const generic =
    /^(recebimento|entrada)( de mercadorias?)?$|^conferencia (?:do|de) recebimento$/.test(
      name,
    );
  const piece = service.rule === "recebimento_peca";
  if (!selected && (!reception || separate)) return null;
  if (
    !selected &&
    piece &&
    !named &&
    /\bcaixas?\b/.test(name) &&
    services[0].unitPattern.test(unit)
  )
    return null;
  if (
    piece &&
    reception &&
    !source &&
    lot &&
    (rule === "lote_avulso" || (!rule && lotUnit))
  )
    return null;
  // Até uma linha por lote manual sem quantidade automática deve ter unidade/regra coerente para ser descartada.
  if (
    !selected &&
    !named &&
    !(generic && unitMatches) &&
    !(piece && lot && (unitMatches || !lotUnit))
  )
    return null;

  const conflict =
    !reception ||
    separate ||
    !unitMatches ||
    (lot && !(piece && named)) ||
    Boolean(rule && rule !== service.rule) ||
    Boolean(source && source !== service.source);
  return {
    doc,
    conflict,
    mixedManual: piece && lot && named && unitMatches && !rule && !source,
    classification: {
      nome:
        !reception || separate
          ? "outro_servico"
          : lot
            ? named
              ? "medida_e_lote"
              : "lote"
            : named
              ? "medida"
              : "generico",
      unidade: unitMatches
        ? "da_medida"
        : lotUnit
          ? "lote"
          : /\blotes?\b/.test(unit)
            ? "mista_com_lote"
            : "outra",
      fonte: !source
        ? "manual"
        : source === service.source
          ? "da_medida"
          : "outra",
      regra: !rule
        ? "sem_vinculo"
        : rule === service.rule
          ? "da_medida"
          : rule === "lote_avulso"
            ? "lote"
            : "outra",
    },
  };
}

export async function receiptSetup(
  db,
  {
    rates,
    apply = false,
    now = new Date(),
    customer = LEGACY_BILLING_CUSTOMER,
  },
) {
  const month = freightMonth(now);
  const validated = privateReceiptRates(JSON.stringify(rates));
  const configRef = db
    .collection("billing_config")
    .doc(customerBillingConfigId(customer));
  const prices = db.collection("billing_price_list");
  return db.runTransaction(async (tx) => {
    const list =
      customer === LEGACY_BILLING_CUSTOMER
        ? prices
        : prices.where("customer_code", "==", customer);
    const [configDoc, fieldRows] = await Promise.all([
      tx.get(configRef),
      tx.get(
        list.select(
          "customer_code",
          "id",
          "item",
          "unidade",
          "ativo",
          "archived",
          "billing_rule",
          "auto_source",
        ),
      ),
    ]);
    const config = configDoc.data() ?? {};
    if (configDoc.exists && config.customer_code !== customer)
      return blocked("escopo_divergente");
    const rows = fieldRows.docs.filter(
      (doc) =>
        billingCustomerOf(doc.get("customer_code"), LEGACY_BILLING_CUSTOMER) ===
        customer,
    );
    const plans = [];
    let tables;
    for (const service of services) {
      const matches = rows
        .filter(active)
        .map((doc) => receiptMatch(doc, service))
        .filter(Boolean);
      const priced = [];
      for (const match of matches) {
        const record = await tx.get(match.doc.ref);
        const data = record.data();
        if (data.lpu_item_id && tables === undefined) {
          const result = await tx.get(
            db
              .collection(COMERCIAL_PRICE_TABLES)
              .where("customer_code", "==", customer),
          );
          tables = result.docs.flatMap(
            (doc) => tabelaDoComercialLida(doc.id, doc.data()) ?? [],
          );
        }
        const cents = registeredPrice(
          data,
          tables ?? [],
          dataBaseDaCompetencia(month),
        );
        priced.push({
          ...match,
          doc: record,
          priceStatus:
            cents === validated[service.rate]
              ? "confere"
              : cents == null
                ? "indisponivel"
                : "diverge",
        });
      }
      // Uma linha claramente identificada e conferida pode coexistir com o legado manual "peça (lote)" de outro preço.
      // Nenhum nome misto, por si só, autoriza criar, alterar ou descartar uma linha concorrente.
      const confirmed = priced.filter(
        (row) => !row.conflict && row.priceStatus === "confere",
      );
      const candidates =
        confirmed.length === 1
          ? priced.filter(
              (row) =>
                row === confirmed[0] ||
                !(row.mixedManual && row.priceStatus === "diverge"),
            )
          : priced;
      if (candidates.length > 1 || candidates.some((row) => row.conflict)) {
        return {
          ...blocked("linha_ambigua_" + service.rule),
          diagnostico: priced.map((row) => ({
            ...row.classification,
            preco: row.priceStatus,
          })),
        };
      }
      const selected = candidates[0];
      if (selected && selected.priceStatus !== "confere") {
        return {
          ...blocked("preco_divergente_" + service.rule),
          diagnostico: [
            { ...selected.classification, preco: selected.priceStatus },
          ],
        };
      }
      const match = selected?.doc;
      if (!match && service.unit === "caixa")
        return blocked("linha_caixa_ausente");
      if (
        !match &&
        rows.some((doc) => !active(doc) && receiptMatch(doc, service))
      )
        return blocked("linha_arquivada_" + service.rule);
      const ref =
        match?.ref ?? prices.doc(billingRuleDocumentId(customer, service.rule));
      const snap = match ?? (await tx.get(ref));
      if (!match && snap.exists) return blocked("identificador_ja_em_uso");
      const docId = publicId(snap);
      if (
        rows.some(
          (doc) => doc.id !== ref.id && active(doc) && publicId(doc) === docId,
        )
      )
        return blocked("id_ambiguo");
      const data = snap.data();
      plans.push({ service, ref, data, docId });
    }
    if (new Set(plans.map((p) => p.docId)).size !== plans.length)
      return blocked("id_ambiguo");
    const existingPolicy = config.operational_policy ?? null;
    const configured = billingPolicyFrom(config, month);
    if (existingPolicy && !configured)
      return blocked("politica_fora_da_vigencia");
    const before = billingTermsForMonth(config, month);
    const ready = plans.every(
      ({ service, data }) =>
        data?.auto_source === service.source &&
        configured?.sources.includes(service.source) &&
        !before.inheritedSources.includes(service.source),
    );
    const marker = readReceiptActivation(config);
    if (marker) {
      if (
        !ready ||
        marker.effective_month > month ||
        marker.lines?.length !== plans.length ||
        !plans.every(({ service, ref }) =>
          marker.lines.some(
            (line) =>
              line.document_id === ref.id && line.source === service.source,
          ),
        )
      ) {
        return blocked("ativacao_anterior_divergente");
      }
      return {
        estado: "confirmado",
        tarifas_conferidas: true,
        fontes_ativas: true,
        gravacoes: 0,
      };
    }
    if (ready)
      return {
        estado: "confirmado",
        tarifas_conferidas: true,
        fontes_ativas: true,
        gravacoes: 0,
      };
    const conflict = await checkPeriod(
      db,
      tx,
      customer,
      month,
      new Set(plans.map((p) => p.docId)),
    );
    if (conflict) return blocked(conflict);
    const inherited = existingPolicy
      ? before.inheritedSources
      : [
          ...new Set(
            rows
              .map((doc) => doc.get("auto_source"))
              .filter((s) => BILLING_METRIC_SOURCES.includes(s)),
          ),
        ];
    const nextSources = [
      ...new Set([...(configured?.sources ?? inherited), ...sources]),
    ];
    const creates = plans.filter((plan) => !plan.data).length;
    if (!apply)
      return {
        estado: "pronto",
        fontes_ativas: false,
        tarifas_existentes_conferidas: true,
        linhas_a_criar: creates,
        gravacoes: 0,
      };
    let writes = 1;
    for (const { service, ref, data } of plans) {
      if (!data) {
        tx.create(ref, {
          customer_code: customer,
          id: ref.id,
          item: service.name,
          unidade: service.unit,
          grupo: "recebimento",
          billing_rule: service.rule,
          auto_source: service.source,
          ativo: true,
          valor_unit: validated[service.rate] / 100,
        });
        writes++;
      } else if (data.auto_source !== service.source) {
        tx.update(ref, { auto_source: service.source });
        writes++;
      }
    }
    tx.set(
      configRef,
      {
        ...(configDoc.exists ? {} : { customer_code: customer }),
        operational_policy: { ...existingPolicy, sources: nextSources },
        receipt_activation: {
          effective_month: month,
          previous_policy: policyHistory(existingPolicy),
          previous_inherited_sources: before.inheritedSources,
          inherited_sources: inherited.filter((s) => !sources.includes(s)),
          lines: plans.map(({ service, ref, data }) => ({
            source: service.source,
            document_id: ref.id,
            auto_source: data?.auto_source ?? null,
            unidade: data?.unidade ?? null,
            ...(!data ? { previously_absent: true } : {}),
          })),
        },
      },
      { merge: true },
    );
    return {
      estado: "ativado",
      tarifas_conferidas: true,
      fontes_ativas: true,
      linhas_criadas: creates,
      gravacoes: writes,
    };
  });
}

async function main() {
  assertHomolog(process.env);
  const action = process.argv[2];
  if (
    !["verificar", "ativar"].includes(action) ||
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    (action === "ativar" && process.env.CONFIRMAR_RECEBIMENTO !== "true")
  ) {
    throw new Error("Destino ou operação inválidos.");
  }
  const rates = privateReceiptRates(process.env.DUTE_HOMOLOG_RECEIPT_RATES);
  const require = createRequire(
    new URL("../../functions/wms/package.json", import.meta.url),
  );
  const { initializeApp, deleteApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const app = initializeApp({ projectId: PROJECT });
  try {
    const result = await receiptSetup(getFirestore(app), {
      rates,
      apply: action === "ativar",
    });
    console.log(JSON.stringify(result));
    if (
      result.estado === "bloqueado" ||
      (action === "verificar" &&
        process.env.REQUER_ATIVO === "true" &&
        result.estado !== "confirmado")
    )
      process.exitCode = 1;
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
      "Verificação de recebimento indisponível; confira a referência privada e o destino de homologação.",
    );
    process.exitCode = 1;
  });
}
