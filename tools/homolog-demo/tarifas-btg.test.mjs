import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { receiptSetup } from "./recebimento.mjs";
import { activateSupply } from "./ativar-abastecimento.mjs";
import {
  readBillingPilot,
  BILLING_SERVICES,
  planBillingServices,
  provisionBilling,
  publicBillingReports,
} from "./tarifas-btg.mjs";
import {
  isLegacyFurniturePieceLine,
  isStoragePalletLine,
  supportsFurniturePalletDetail,
} from "../../functions/wms/lib/api/shared/billing-pallet-detail.js";

const pilot = readBillingPilot(
  JSON.stringify({
    customers: ["Sintético A", "Sintético B"],
    insurance_rate: 0.013,
    max_supply_weight_kg: 67,
    prices: {
      recebimento_peca: 1.49,
      inventario_peca: 2.49,
      abastecimento_sp: 19.91,
      abastecimento_rj: 28.82,
      pallet: 16.25,
      estoquista_diaria: 29.75,
      lote_avulso: 71.45,
      movimentacao_sistemica: 53.34,
    },
  }),
);
const [first, demo] = pilot.customers;
const item = (documentId, data) => ({ documentId, data });

test("classifica a medida em peças e só habilita o detalhamento na posição mensal do cliente", () => {
  const line = {
    item: "→ Quantidade de móveis armazenados",
    unidade: "Peça(s)",
  };
  assert.ok(isLegacyFurniturePieceLine(line));
  assert.ok(
    isLegacyFurniturePieceLine({
      item: "QUANTIDADE DE MOVEIS ARMAZENADOS",
      unidade: "peças",
    }),
  );
  assert.equal(
    isLegacyFurniturePieceLine({ ...line, unidade: "pallet" }),
    false,
  );
  assert.equal(
    isLegacyFurniturePieceLine({
      ...line,
      item: "Quantidade de produtos armazenados",
    }),
    false,
  );
  const parent = {
    item: "Posição Pallet – Armazenamento mensal",
    furniture_pallet_detail: true,
  };
  assert.ok(isStoragePalletLine(parent));
  assert.ok(isStoragePalletLine({ item: "Pallet", unidade: "pallet/mês" }));
  assert.ok(
    planBillingServices(pilot, first, [
      item("duvidoso", { item: "Pallet" }),
    ]).conflicts.some((message) => message.includes("duvidoso")),
  );
  assert.equal(isStoragePalletLine({ ...parent, grupo: "Recebimento" }), false);
  assert.ok(supportsFurniturePalletDetail(first, first));
  assert.ok(supportsFurniturePalletDetail("DEMO-Sintético", first));
  assert.ok(supportsFurniturePalletDetail("OUTRO", first, [parent]));
  for (const fields of [
    { customer_code: first },
    { grupo: "Recebimento" },
    { ativo: false },
    { archived: true },
    { furniture_pallet_detail: false },
  ]) {
    assert.equal(
      supportsFurniturePalletDetail("OUTRO", first, [{ ...parent, ...fields }]),
      false,
    );
  }
});

test("arquiva apenas o lançamento legado em peças e marca o pai, sem converter quantidade ou preço", () => {
  const rows = [
    item("pecas", {
      item: "→ Quantidade de móveis armazenados",
      unidade: "Peça(s)",
      ativo: true,
      valor_unit: 7,
    }),
    item("produtos", {
      item: "Quantidade de produtos armazenados",
      unidade: "Peça(s)",
      ativo: true,
    }),
    item("movel_m2", {
      item: "Área de mobiliário",
      unidade: "m²",
      ativo: true,
    }),
    item("armazenagem", {
      item: "Posição Pallet – Armazenamento mensal",
      unidade: "pallet/mês",
      valor_unit: pilot.prices.pallet,
    }),
  ];
  const { changes, conflicts } = planBillingServices(pilot, first, rows);
  assert.deepEqual(conflicts, []);
  assert.deepEqual(changes.find((c) => c.id === "pecas").data, {
    ativo: false,
    archived: true,
    auto_source: null,
  });
  assert.equal(
    changes.find((c) => c.id === "armazenagem").data.furniture_pallet_detail,
    true,
  );
  assert.ok(changes.every((c) => !["produtos", "movel_m2"].includes(c.id)));
  const applied = new Map(rows.map((row) => [row.documentId, row.data]));
  for (const change of changes)
    applied.set(change.id, { ...applied.get(change.id), ...change.data });
  assert.deepEqual(
    planBillingServices(
      pilot,
      first,
      Array.from(applied, ([id, data]) => item(id, data)),
    ).changes,
    [],
  );
  assert.ok(
    planBillingServices(pilot, first, rows, { pallet: "pecas" }).conflicts
      .length,
  );
});

test("regras do contrato, sem quantidade automática para pallets, diárias e avulsos", () => {
  const plan = planBillingServices(pilot, first, []);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(
    plan.changes.map((op) => [
      op.data.billing_rule,
      op.data.valor_unit,
      op.data.auto_source,
    ]),
    [
      ["seguro", 0, "ad_valorem"],
      ["recebimento_peca", 1.49, "mov_entrada_pecas"],
      ["inventario_peca", 2.49, "inventario_pecas"],
      ["abastecimento_sp", 19.91, "abastecimento_sp"],
      ["abastecimento_rj", 28.82, "abastecimento_rj"],
      ["pallet", 16.25, null],
      ["estoquista_diaria", 29.75, null],
      ["lote_avulso", 71.45, null],
      ["movimentacao_sistemica", 53.34, null],
    ],
  );
  assert.ok(
    plan.changes.every(
      (c) => c.data.qty == null && c.data.customer_code === first,
    ),
  );
  const applied = plan.changes.map((c) => item(c.id, c.data));
  assert.deepEqual(planBillingServices(pilot, first, applied), {
    changes: [],
    conflicts: [],
    warnings: [],
  });
  assert.throws(
    () => planBillingServices(pilot, "OUTRO", []),
    /fora do piloto/,
  );
});

test("mantém cada linha da LPU, atualiza o pactuado e preserva tarifas personalizadas dos demais serviços", () => {
  const rows = [
    item("entrada", {
      item: "Entrada por peça",
      ordem: 3,
      id: 48,
      valor_unit: 10.5,
    }),
    item("pal", {
      item: "Posição de pallet",
      valor_unit: 71,
      auto_source: "pallet",
    }),
    item("extra", {
      item: "Entrega expressa",
      valor_unit: 908.76,
      unidade: "km",
      auto_source: "mov_count",
    }),
  ];
  const plan = planBillingServices(pilot, first, rows);
  assert.deepEqual(plan.conflicts, []);
  assert.deepEqual(plan.changes.find((c) => c.id === "entrada").data, {
    billing_rule: "recebimento_peca",
    auto_source: "mov_entrada_pecas",
    unidade: "peça",
    valor_unit: 1.49,
  });
  assert.equal(plan.changes.find((c) => c.id === "pal").data.valor_unit, 16.25);
  assert.deepEqual(plan.changes.find((c) => c.id === "extra").data, {
    auto_source: null,
  });
});

test("nome ambíguo requer vínculo explícito e tabela comercial prevalece com sua vigência", () => {
  const rows = [
    item("lote", {
      item: "Recebimento por lote/pedido",
      valor_unit: 35,
      lpu_item_id: "item-lote",
    }),
  ];
  assert.match(
    planBillingServices(pilot, first, rows).conflicts.join(" "),
    /revisar vínculos lote/,
  );
  const choose = { lote_avulso: "lote" };
  assert.match(
    planBillingServices(pilot, first, rows, choose).conflicts.join(" "),
    /Confira o preço|confira o preço/,
  );
  const table = (price) =>
    new Map([["item-lote", { tipo: "preco", preco: price }]]);
  assert.match(
    planBillingServices(
      pilot,
      first,
      rows,
      choose,
      table("72.66"),
    ).conflicts.join(" "),
    /confira o preço/,
  );
  const linked = planBillingServices(
    pilot,
    first,
    rows,
    choose,
    table("71.45"),
  );
  assert.deepEqual(linked.conflicts, []);
  assert.equal(
    linked.changes.find((c) => c.id === "lote").data.valor_unit,
    undefined,
  );
  const duplicate = [
    ...rows,
    item("a", { item: "Inventário" }),
    item("b", { item: "Inventário físico" }),
  ];
  assert.match(
    planBillingServices(pilot, first, duplicate).conflicts.join(" "),
    /revisar vínculos a, b/,
  );
  assert.throws(
    () => planBillingServices(pilot, first, [], { chave_errada: "novo" }),
    /desconhecida/,
  );
});

test("reconhece nomes do cadastro e separa diárias e armazenagem de outros serviços", () => {
  const rows = [
    item("mov", { item: "Movimentação Estoque Sistêmico" }),
    item("pos", { item: "Posição Pallet – Armazenamento mensal" }),
    item("inv", { item: "Inventário Físico x Sistêmico" }),
    item("horista", { item: "Estoquista", unidade: "hora", valor_unit: 14.86 }),
    item("pal-recebimento", {
      item: "Pallet",
      grupo: "Recebimento",
      unidade: "pallet",
      valor_unit: 38,
    }),
    item("peca-lote", {
      item: "Recebimento por Pedido – Peça (lote)",
      valor_unit: 1.49,
    }),
  ];
  const plan = planBillingServices(pilot, first, rows);
  assert.deepEqual(
    plan.changes
      .filter((c) => ["mov", "pos", "inv"].includes(c.id))
      .map((c) => c.data.billing_rule)
      .sort(),
    ["inventario_peca", "movimentacao_sistemica", "pallet"],
  );
  assert.ok(
    plan.changes.every((c) => !["horista", "pal-recebimento"].includes(c.id)),
  );
  assert.ok(
    plan.changes.some(
      (c) =>
        c.method === "create" && c.data.billing_rule === "estoquista_diaria",
    ),
  );
  assert.match(
    plan.conflicts.join(" "),
    /Recebimento por peça: revisar vínculos peca-lote/,
  );
  assert.match(
    plan.conflicts.join(" "),
    /Recebimento avulso por lote: revisar vínculos peca-lote/,
  );
  const bound = planBillingServices(pilot, first, rows, {
    recebimento_peca: "peca-lote",
    lote_avulso: "novo",
  });
  assert.deepEqual(bound.conflicts, []);
  assert.ok(
    bound.changes.some(
      (c) => c.id === "peca-lote" && c.data.auto_source === "mov_entrada_pecas",
    ),
  );
});

test("oculta a configuração inválida e reaplica uma criação autorizada por vínculo", () => {
  assert.throws(
    () => readBillingPilot('{"campo-privado":'),
    (error) => !error.message.includes("campo-privado"),
  );
  const binding = { lote_avulso: "novo", recebimento_peca: "entrada" };
  const original = [
    item("entrada", {
      item: "Recebimento por Pedido – Peça (lote)",
      valor_unit: 3,
    }),
  ];
  const plan = planBillingServices(pilot, first, original, binding);
  const merged = new Map(original.map((row) => [row.documentId, row.data]));
  for (const change of plan.changes)
    merged.set(change.id, { ...merged.get(change.id), ...change.data });
  const after = Array.from(merged, ([id, values]) => item(id, values));
  assert.deepEqual(planBillingServices(pilot, first, after, binding), {
    changes: [],
    warnings: [],
    conflicts: [],
  });
});

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
test(
  "Firestore emulado verifica o cadastro antes de gravar e isola tarifas, tabelas e faturas",
  { skip: !emulator },
  async () => {
    assert.match(emulator, /^(127\.0\.0\.1|localhost):\d+$/);
    const require = createRequire(
      new URL("../../functions/wms/package.json", import.meta.url),
    );
    const { initializeApp, deleteApp } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const app = initializeApp(
      { projectId: "demo-billing-fees-" + process.pid },
      "billing-fees",
    );
    const db = getFirestore(app);
    try {
      const external = {
        customer_code: "OUTRO",
        item: "Quantidade de móveis armazenados",
        unidade: "Peça(s)",
        valor_unit: 432,
        auto_source: "mov_count",
      };
      const invoice = { status: "emitido", total_cents: 19340 };
      const manual = { items: [{ price_list_id: "pecas", qtde: 27 }] };
      await Promise.all([
        db.doc("billing_price_list/terceiro").set(external),
        db.doc("billing_periods/emitido").set(invoice),
        db.doc("billing_manual/antigo").set(manual),
        db.doc("billing_price_list/pecas").set({
          item: "→ Quantidade de móveis armazenados",
          unidade: "Peça(s)",
          ativo: true,
          customer_code: first,
          valor_unit: 2,
        }),
        db.doc("billing_price_list/entrada").set({
          customer_code: first,
          item: "Entrada por peça",
          valor_unit: 3,
          id: 12,
        }),
        db.doc("billing_config/default").set({ ad_valorem_rate: 0.009 }),
        db.doc("client_profiles/real").set({ customer_code: first }),
        db
          .doc("client_profiles/parecido")
          .set({ name: demo, customer_code: "Cod-distinto" }),
      ]);
      let plan = await provisionBilling(db, { pilot, apply: true });
      assert.equal(plan.filter((p) => !p.known).length, 1);
      assert.equal((await db.collection("billing_price_list").get()).size, 3);
      await db.doc("customers/demo").set({ code: demo });
      plan = await provisionBilling(db, { pilot });
      assert.ok(plan.every((p) => p.known && !p.conflicts.length));
      assert.equal((await db.collection("billing_price_list").get()).size, 3);
      assert.equal(
        (await db.doc("billing_price_list/pecas").get()).get("ativo"),
        true,
      );
      const publicText = JSON.stringify(publicBillingReports(plan));
      for (const secret of [
        ...pilot.customers,
        ...Object.values(pilot.prices),
        pilot.insurance_rate,
      ]) {
        assert.ok(
          !publicText.includes(String(secret)),
          "Resumo circulável não inclui dados do contrato.",
        );
      }
      const applied = await provisionBilling(db, { pilot, apply: true });
      assert.ok(applied.every((p) => !p.conflicts.length));
      const retry = await provisionBilling(db, { pilot, apply: true });
      assert.ok(
        retry.every((p) => !p.changes.length && !Object.keys(p.config).length),
      );
      assert.equal(
        (await db.collection("billing_price_list").get()).size,
        2 * BILLING_SERVICES.length + 2,
      );
      const pieces = (await db.doc("billing_price_list/pecas").get()).data();
      assert.equal(pieces.archived, true);
      assert.equal(pieces.ativo, false);
      assert.equal(pieces.valor_unit, 2);
      assert.deepEqual(
        (await db.doc("billing_manual/antigo").get()).data(),
        manual,
      );
      assert.equal(
        (await db.doc("billing_price_list/entrada").get()).get("valor_unit"),
        1.49,
      );
      assert.deepEqual(
        (await db.doc("billing_price_list/terceiro").get()).data(),
        external,
      );
      assert.deepEqual((await db.doc("billing_config/default").get()).data(), {
        ad_valorem_rate: 0.009,
      });
      assert.deepEqual(
        (await db.doc("billing_periods/emitido").get()).data(),
        invoice,
      );
      const cfg = (
        await db
          .doc("billing_config/customer_" + encodeURIComponent(first))
          .get()
      ).data();
      assert.equal(cfg.ad_valorem_rate, 0.013);
      assert.equal(cfg.operational_policy.sources.length, 5);
      assert.equal(
        cfg.operational_policy.max_supply_weight_kg,
        pilot.max_supply_weight_kg,
      );

      // Operação real: a ativação posterior de caixas e peças continua em vigor após a manutenção da tabela original e do frete.
      const dataDoCorte = new Date("2042-06-17T12:00:00Z");
      const referencia = {
        box_cents: 267,
        piece_cents: Math.round(pilot.prices.recebimento_peca * 100),
      };
      const pilotoComFrete = { ...pilot, max_supply_weight_kg: 350 };
      const params = { customer: first, now: dataDoCorte, rates: referencia };
      const caixa = db.doc("billing_price_list/entrada-caixa");
      await caixa.create({
        customer_code: first,
        item: "Recebimento por Pedido – Caixa",
        unidade: "caixa",
        valor_unit: referencia.box_cents / 100,
        ativo: true,
      });
      const setupFrete = () =>
        activateSupply(db, { customer: first, now: dataDoCorte });
      const configRef = db.doc(
        "billing_config/customer_" + encodeURIComponent(first),
      );
      await configRef.update({
        "operational_policy.max_supply_weight_kg": 350,
      });
      const sp = await db
        .collection("billing_price_list")
        .where("customer_code", "==", first)
        .where("billing_rule", "==", "abastecimento_sp")
        .get();
      await sp.docs[0].ref.update({ auto_source: null });
      assert.equal((await setupFrete()).estado, "ativado");
      assert.equal(
        (await receiptSetup(db, { ...params, apply: true })).estado,
        "ativado",
      );
      const markedConfig = (await configRef.get()).data();
      assert.equal(
        markedConfig.operational_policy.sources.includes("recebimento_caixas"),
        true,
      );
      const updated = await provisionBilling(db, {
        pilot: pilotoComFrete,
        now: dataDoCorte,
        apply: true,
      });
      const customerReport = updated.find((report) => report.code === first);
      assert.deepEqual(customerReport.conflicts, []);
      assert.deepEqual(customerReport.changes, []);
      assert.deepEqual(customerReport.config, {});
      assert.deepEqual((await configRef.get()).data(), markedConfig);
      assert.equal(
        (await caixa.get()).get("auto_source"),
        "recebimento_caixas",
      );
      assert.equal((await setupFrete()).estado, "ja_ativo");
      const stale = await provisionBilling(db, {
        pilot: {
          ...pilotoComFrete,
          prices: { ...pilotoComFrete.prices, recebimento_peca: 3.27 },
        },
        now: dataDoCorte,
        apply: true,
      });
      assert.match(
        stale.find((report) => report.code === first).conflicts.join(" "),
        /tarifa de recebimento por peça já ativada/,
      );
      assert.equal(
        (await db.doc("billing_price_list/entrada").get()).get("valor_unit"),
        pilotoComFrete.prices.recebimento_peca,
      );
      assert.equal((await receiptSetup(db, params)).estado, "confirmado");
    } finally {
      await deleteApp(app);
    }
  },
);
