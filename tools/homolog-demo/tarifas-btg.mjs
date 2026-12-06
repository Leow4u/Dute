import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { assertHomolog, PROJECT } from "./runner.mjs";
import { readReceiptActivation } from "../../functions/wms/lib/api/shared/supply-activation.js";
import {
  isLegacyFurniturePieceLine,
  isStoragePalletLine,
} from "../../functions/wms/lib/api/shared/billing-pallet-detail.js";

export const BILLING_SERVICES = [
  {
    key: "seguro",
    label: "Seguro ad valorem",
    group: "ad_valorem",
    unit: "% do estoque",
    source: "ad_valorem",
    matches: /\bad valorem\b|^seguro(?: sobre (?:o )?estoque)?$/,
    possible: /\bseguro\b/,
  },
  {
    key: "recebimento_peca",
    label: "Recebimento por peça",
    group: "recebimento",
    unit: "peça",
    source: "mov_entrada_pecas",
    matches:
      /\b(?:entrada|recebimento)\b.*\b(pecas?|unidades?)\b(?!.*\blote\b)/,
    possible:
      /^recebimento(?: de mercadorias?)?$|^conferencia (?:do|de) recebimento$|\brecebimento\b.*\b(?:pecas?|unidades?)\b.*\blote\b/,
  },
  {
    key: "inventario_peca",
    label: "Inventário físico",
    group: "servicos",
    unit: "peça",
    source: "inventario_pecas",
    matches:
      /^inventario(?: fisico)?(?: (?:x|vs|e) (?:o )?(?:estoque )?sistemico)?(?: por (?:peca|unidade))?$/,
    possible: /\binventario\b/,
  },
  {
    key: "abastecimento_sp",
    label: "Abastecimento SP",
    group: "transporte",
    unit: "pedido",
    source: "abastecimento_sp",
    matches: /\babastecimento\b.*\b(sp|sao paulo)\b/,
    possible:
      /\b(abastecimento|transporte)\b.*\b(sp|sao paulo)\b|^abastecimento$/,
  },
  {
    key: "abastecimento_rj",
    label: "Abastecimento RJ",
    group: "transporte",
    unit: "pedido",
    source: "abastecimento_rj",
    matches: /\babastecimento\b.*\b(rj|rio de janeiro)\b/,
    possible:
      /\b(abastecimento|transporte)\b.*\b(rj|rio de janeiro)\b|^abastecimento$/,
  },
  {
    key: "pallet",
    label: "Posição de pallet",
    group: "armazenamento",
    unit: "pallet/mês",
    source: null,
    possible:
      /\b(?:armazenagem|armazenamento|posic(?:ao|oes))\b.*\b(?:paletes?|pallets?)\b|^(?:paletes?|pallets?)$/,
  },
  {
    key: "estoquista_diaria",
    label: "Estoquista no cliente",
    group: "servicos",
    unit: "diária",
    source: null,
    matches:
      /^(?:diaria (?:de |do )?)?estoquista(?: no cliente| diaria| de loja)?$/,
    possible: /\bestoquista\b/,
  },
  {
    key: "lote_avulso",
    label: "Recebimento avulso por lote",
    group: "recebimento",
    unit: "lote",
    source: null,
    matches: /\brecebimento\b.*(?:\bavulso\b.*\blote\b|\blote\b.*\bavulso\b)/,
    possible: /\blote\b/,
  },
  {
    key: "movimentacao_sistemica",
    label: "Movimentação sistêmica",
    group: "servicos",
    unit: "evento",
    source: null,
    matches: /\bmovimentacao (?:de |do )?(?:estoque )?sistemic[ao]\b/,
    possible: /\bmovimentacao\b.*\bsistemic[ao]\b/,
  },
];

export function readBillingPilot(raw = process.env.DUTE_HOMOLOG_BILLING_PILOT) {
  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error("Configuração privada de tarifas ausente ou inválida.");
  }
  const keys = BILLING_SERVICES.filter((r) => r.key !== "seguro").map(
    (r) => r.key,
  );
  const validAmount = (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (
    !config ||
    !Array.isArray(config.customers) ||
    !config.customers.length ||
    config.customers.length > 2 ||
    !config.customers.every(
      (code) =>
        typeof code === "string" &&
        code === code.trim() &&
        code.length > 0 &&
        code.length <= 200,
    ) ||
    new Set(config.customers).size !== config.customers.length ||
    !validAmount(config.insurance_rate) ||
    config.insurance_rate > 1 ||
    (config.max_supply_weight_kg !== undefined &&
      (!validAmount(config.max_supply_weight_kg) ||
        config.max_supply_weight_kg <= 0)) ||
    !config.prices ||
    !keys.every((key) => validAmount(config.prices[key])) ||
    Object.keys(config.prices).some((key) => !keys.includes(key))
  ) {
    throw new Error(
      "Confira os códigos, as tarifas e a taxa na configuração privada do piloto.",
    );
  }
  return {
    customers: config.customers,
    prices: config.prices,
    insurance_rate: config.insurance_rate,
    ...(config.max_supply_weight_kg == null
      ? {}
      : { max_supply_weight_kg: config.max_supply_weight_kg }),
  };
}

export const billingRuleDocumentId = (customer, key) =>
  "tarifa_" +
  createHash("sha256")
    .update(JSON.stringify([customer, key]))
    .digest("hex")
    .slice(0, 32);

export function normalizedBillingName(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function separateService(rule, row) {
  const name = normalizedBillingName(row.item);
  const unit = normalizedBillingName(row.unidade);
  const group = normalizedBillingName(row.grupo);
  if (rule === "estoquista_diaria")
    return /\b(h|hr|hrs|hora|horas|horista|mes|mensal)\b/.test(
      unit + " " + name,
    );
  if (rule === "pallet")
    return /\b(recebimento|expedicao|transporte|descarga|carga)\b/.test(
      group + " " + name,
    );
  return false;
}

export function planBillingServices(
  pilot,
  customer,
  items,
  bindings = {},
  effectivePrices = new Map(),
) {
  if (!pilot.customers.includes(customer))
    throw new Error("Cliente fora do piloto de faturamento.");
  const changes = [],
    warnings = [],
    conflicts = [];
  const used = new Set(),
    keys = new Set(BILLING_SERVICES.map((rule) => rule.key));
  const tariffItems = [];
  for (const row of items) {
    // O recebimento por caixa tem sua própria ativação e preço por cliente.
    if (row.data.auto_source === "recebimento_caixas") continue;
    if (!isLegacyFurniturePieceLine(row.data)) {
      tariffItems.push(row);
      continue;
    }
    if (
      row.data.ativo !== false ||
      row.data.archived !== true ||
      row.data.auto_source != null
    )
      changes.push({
        id: row.documentId,
        method: "update",
        data: { ativo: false, archived: true, auto_source: null },
      });
  }
  if (Object.keys(bindings).some((key) => !keys.has(key)))
    throw new Error("Vínculo informado para regra desconhecida.");
  for (const r of BILLING_SERVICES) {
    const price = r.key === "seguro" ? 0 : pilot.prices[r.key];
    const requested = bindings[r.key];
    const named = tariffItems.filter(
      (row) =>
        !row.data.billing_rule &&
        !separateService(r.key, row.data) &&
        (r.key === "pallet"
          ? isStoragePalletLine(row.data)
          : r.matches.test(normalizedBillingName(row.data.item))),
    );
    const tagged = tariffItems.filter((row) => row.data.billing_rule === r.key);
    const created = billingRuleDocumentId(customer, r.key);
    const choice =
      requested === "novo" && tagged.some((row) => row.documentId === created)
        ? created
        : requested;
    const exact = tagged.length ? tagged : named;
    if (
      tagged.length > 1 ||
      (tagged.length && choice && choice !== tagged[0].documentId)
    ) {
      conflicts.push(
        `${r.label}: existe vínculo da regra em ${tagged.map((row) => row.documentId).join(", ")}.`,
      );
      continue;
    }
    const possible = tariffItems.filter(
      (row) =>
        !row.data.billing_rule &&
        !separateService(r.key, row.data) &&
        r.possible.test(normalizedBillingName(row.data.item)),
    );
    const matches =
      choice && choice !== "novo"
        ? tariffItems.filter((row) => row.documentId === choice)
        : exact;
    if (
      choice === "novo"
        ? exact.length > 0
        : matches.length > 1 ||
          (choice && matches.length !== 1) ||
          (!matches.length && possible.length)
    ) {
      conflicts.push(
        `${r.label}: revisar vínculos ${[...new Set([...exact, ...possible].map((row) => row.documentId))].join(", ") || "ID cadastrado não encontrado"}.`,
      );
      continue;
    }
    const old = choice === "novo" ? undefined : matches[0];
    if (old && separateService(r.key, old.data)) {
      conflicts.push(
        `${r.label}: ${old.documentId} tem natureza ou unidade distinta e deve permanecer separado.`,
      );
      continue;
    }
    if (
      old &&
      (used.has(old.documentId) ||
        (old.data.billing_rule && old.data.billing_rule !== r.key))
    ) {
      conflicts.push(
        `${r.label}: o item ${old.documentId} também pertence a outra regra.`,
      );
      continue;
    }
    if (!old) {
      const docId = billingRuleDocumentId(customer, r.key);
      if (items.some((row) => row.documentId === docId)) {
        conflicts.push(`O identificador de ${r.label} já está em uso.`);
        continue;
      }
      changes.push({
        id: docId,
        method: "create",
        data: {
          id: docId,
          customer_code: customer,
          item: r.label,
          grupo: r.group,
          unidade: r.unit,
          valor_unit: price,
          ativo: true,
          ordem: 100 + BILLING_SERVICES.indexOf(r),
          auto_source: r.source,
          billing_rule: r.key,
          ...(r.key === "pallet" ? { furniture_pallet_detail: true } : {}),
        },
      });
      continue;
    }
    used.add(old.documentId);
    const data = {};
    if (r.key === "pallet" && old.data.furniture_pallet_detail !== true)
      data.furniture_pallet_detail = true;
    if (old.data.billing_rule !== r.key) data.billing_rule = r.key;
    if ((old.data.auto_source ?? null) !== r.source)
      data.auto_source = r.source;
    if (r.key !== "seguro" && old.data.unidade !== r.unit)
      data.unidade = r.unit;
    if (old.data.ativo === false || old.data.archived)
      conflicts.push(
        `${old.documentId}: o serviço pactuado está inativo. Confira o cadastro.`,
      );
    if (r.key !== "seguro") {
      if (old.data.lpu_item_id) {
        const found = effectivePrices.get(old.data.lpu_item_id);
        if (found?.tipo !== "preco" || Number(found.preco) !== price) {
          conflicts.push(
            `${r.key}: confira o preço e a vigência no Comercial para o item ${old.documentId}.`,
          );
        }
      } else if (
        old.data.valor_unit == null ||
        Number(old.data.valor_unit) !== price
      ) {
        data.valor_unit = price;
        warnings.push(`${r.key}: a tarifa WMS será atualizada.`);
      }
    }
    if (Object.keys(data).length)
      changes.push({ id: old.documentId, method: "update", data });
  }
  for (const item of tariffItems) {
    if (used.has(item.documentId)) continue;
    if (item.data.auto_source)
      changes.push({
        id: item.documentId,
        method: "update",
        data: { auto_source: null },
      });
  }
  return { changes, warnings, conflicts };
}

// O cadastro confirma os códigos persistidos. Nomes de exibição, e-mails e siglas não identificam um cliente.
export async function provisionBilling(
  db,
  {
    pilot = readBillingPilot(),
    apply = false,
    bindings = {},
    now = new Date(),
  } = {},
) {
  const {
    COMERCIAL_PRICE_TABLES,
    dataBaseDaCompetencia,
    tabelaDoComercialLida,
    precoNaTabela,
  } = await import("../../functions/wms/lib/domain/billing-price-tables.js");
  const { LEGACY_BILLING_CUSTOMER } =
    await import("../../functions/wms/lib/domain/billing-scope.js");
  const competencia = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    timeZone: "America/Sao_Paulo",
  }).format(now);
  const date = dataBaseDaCompetencia(competencia);
  if (
    Object.keys(bindings).some(
      (slot) => !pilot.customers.some((_, index) => String(index + 1) === slot),
    )
  )
    throw new Error("Vínculo de cliente fora do piloto.");
  return db.runTransaction(async (tx) => {
    const [profiles, customers, prices, tableSnapshots, configs] =
      await Promise.all([
        tx.get(
          db
            .collection("client_profiles")
            .select("customer_code", "code", "status", "archived"),
        ),
        tx.get(
          db
            .collection("customers")
            .select("customer_code", "code", "status", "archived"),
        ),
        tx.get(db.collection("billing_price_list")),
        Promise.all(
          pilot.customers.map((code) =>
            tx.get(
              db
                .collection(COMERCIAL_PRICE_TABLES)
                .where("customer_code", "==", code),
            ),
          ),
        ),
        Promise.all(
          pilot.customers.map((code) =>
            tx.get(
              db
                .collection("billing_config")
                .doc("customer_" + encodeURIComponent(code)),
            ),
          ),
        ),
      ]);
    const present = new Set(
      [...profiles.docs, ...customers.docs]
        .filter((d) => !d.get("archived") && d.get("status") !== "archived")
        .map((d) =>
          String(d.get("customer_code") ?? d.get("code") ?? d.id).trim(),
        ),
    );
    const reports = pilot.customers.map((code, index) => {
      const items = prices.docs
        .filter(
          (d) =>
            (String(d.get("customer_code") ?? "").trim() ||
              LEGACY_BILLING_CUSTOMER) === code,
        )
        .map((d) => ({ documentId: d.id, data: d.data() }));
      const tables = tableSnapshots[index].docs
        .map((d) => tabelaDoComercialLida(d.id, d.data()))
        .filter(Boolean);
      const effectivePrices = new Map(
        items
          .filter((i) => i.data.lpu_item_id)
          .map((i) => [
            i.data.lpu_item_id,
            precoNaTabela(tables, i.data.lpu_item_id, date),
          ]),
      );
      const { changes, conflicts, warnings } = planBillingServices(
        pilot,
        code,
        items,
        bindings[String(index + 1)],
        effectivePrices,
      );
      if (!present.has(code))
        conflicts.push(
          "Código ausente dos cadastros ativos (client_profiles/customers). O cliente precisa ser identificado pelo cadastro.",
        );
      const config = configs[index].data() ?? {};
      if (configs[index].exists && config.customer_code !== code)
        conflicts.push("A configuração anterior não pertence ao cliente.");
      const pieceId = readReceiptActivation(config)?.lines.find(
        (line) => line.source === "mov_entrada_pecas",
      )?.document_id;
      if (
        pieceId &&
        changes.some(
          (change) =>
            change.id === pieceId && Object.hasOwn(change.data, "valor_unit"),
        )
      ) {
        conflicts.push(
          "A referência do piloto diverge da tarifa de recebimento por peça já ativada.",
        );
      }
      const policy = config.operational_policy;
      if (
        (policy?.vigente_de && policy.vigente_de > competencia) ||
        (policy?.vigente_ate && policy.vigente_ate < competencia)
      ) {
        conflicts.push(
          "A vigência da apuração não inclui a competência do piloto. Confira a configuração deste cliente.",
        );
      }
      const currentRate = config.ad_valorem_rate;
      const sources = BILLING_SERVICES.map((r) => r.source).filter(Boolean);
      if (
        Array.isArray(policy?.sources) &&
        policy.sources.includes("recebimento_caixas")
      )
        sources.push("recebimento_caixas");
      const cfg = {};
      if (!configs[index].exists) cfg.customer_code = code;
      if (currentRate !== pilot.insurance_rate)
        cfg.ad_valorem_rate = pilot.insurance_rate;
      if (currentRate != null && currentRate !== pilot.insurance_rate)
        warnings.push("A taxa de seguro do cliente será atualizada.");
      if (
        config.operational_policy &&
        !Array.isArray(config.operational_policy.sources)
      )
        conflicts.push("Política existente com fontes ilegíveis.");
      else if (
        (pilot.max_supply_weight_kg !== undefined &&
          policy?.max_supply_weight_kg !== pilot.max_supply_weight_kg) ||
        !config.operational_policy ||
        JSON.stringify([...config.operational_policy.sources].sort()) !==
          JSON.stringify([...sources].sort())
      ) {
        cfg.operational_policy = {
          ...(config.operational_policy ?? {}),
          sources,
          ...(pilot.max_supply_weight_kg == null
            ? {}
            : { max_supply_weight_kg: pilot.max_supply_weight_kg }),
        };
      }
      return {
        code,
        competencia,
        known: present.has(code),
        changes,
        config: cfg,
        conflicts,
        warnings,
      };
    });
    if (apply && reports.every((r) => !r.conflicts.length)) {
      for (const [index, report] of reports.entries()) {
        for (const change of report.changes) {
          const ref = db.collection("billing_price_list").doc(change.id);
          if (change.method === "create") tx.create(ref, change.data);
          else tx.update(ref, change.data);
        }
        if (Object.keys(report.config).length)
          tx.set(configs[index].ref, report.config, { merge: true });
      }
    }
    return reports;
  });
}

async function main() {
  assertHomolog(process.env);
  const action = process.argv[2];
  if (!["simular-tarifas-btg", "aplicar-tarifas-btg"].includes(action))
    throw new Error("Informe a ação de simulação ou aplicação das tarifas.");
  if (
    !process.env.FIRESTORE_EMULATOR_HOST &&
    (process.env.GITHUB_ACTIONS !== "true" ||
      process.env.GITHUB_REF !== "refs/heads/main" ||
      process.env.GITHUB_EVENT_NAME !== "workflow_dispatch")
  )
    throw new Error(
      "A execução remota requer o fluxo manual na main de homologação.",
    );
  const require = createRequire(
    new URL("../../functions/wms/package.json", import.meta.url),
  );
  const { initializeApp } = require("firebase-admin/app");
  const { getFirestore } = require("firebase-admin/firestore");
  const db = getFirestore(initializeApp({ projectId: PROJECT }));
  const reports = await provisionBilling(db, {
    apply: action === "aplicar-tarifas-btg",
    bindings: JSON.parse(process.env.TARIFAS_VINCULOS || "{}"),
  });
  console.log(
    JSON.stringify(
      { project: PROJECT, action, reports: publicBillingReports(reports) },
      null,
      2,
    ),
  );
  if (reports.some((report) => report.conflicts.length)) process.exitCode = 1;
}

export function publicBillingReports(reports) {
  return reports.map((report, index) => ({
    slot: index + 1,
    known: report.known,
    competencia: report.competencia,
    create: report.changes.filter((c) => c.method === "create").length,
    update: report.changes.filter((c) => c.method === "update").length,
    config_changed: Object.keys(report.config).length > 0,
    conflicts: report.conflicts,
    warnings: report.warnings,
  }));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await main();
  } catch {
    console.error(
      "Não foi possível concluir a verificação. Confira o ambiente de homologação, a configuração privada e os vínculos do piloto.",
    );
    process.exitCode = 1;
  }
}
