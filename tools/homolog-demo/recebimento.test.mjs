import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  billingLineForMonth,
  billingTermsForMonth,
} from "../../functions/wms/lib/api/shared/supply-activation.js";
import { billingRuleDocumentId } from "./tarifas-btg.mjs";
import { activateSupply } from "./ativar-abastecimento.mjs";
import { privateReceiptRates, receiptSetup } from "./recebimento.mjs";

const rates = { box_cents: 267, piece_cents: 83 };
const month = "2042-06";
const now = new Date(month + "-17T12:00:00Z");
const sources = ["recebimento_caixas", "mov_entrada_pecas"];
test("as duas referências privadas em centavos são obrigatórias", () => {
  assert.deepEqual(privateReceiptRates(JSON.stringify(rates)), rates);
  for (const raw of [
    undefined,
    "invalid",
    "null",
    "[]",
    "5",
    JSON.stringify({ ...rates, secret: true }),
    JSON.stringify({ ...rates, box_cents: 0 }),
    JSON.stringify({ ...rates, piece_cents: "83" }),
    JSON.stringify({ ...rates, piece_cents: 1.2 }),
  ]) {
    assert.throws(
      () => privateReceiptRates(raw),
      /^Error: Referência privada de recebimento ausente ou inválida\.$/,
    );
  }
});
test("a CLI recusa outros projetos, branches, emuladores e escrita sem confirmação", () => {
  const cli = new URL("./recebimento.mjs", import.meta.url);
  for (const change of [
    { GCLOUD_PROJECT: "outro" },
    { GITHUB_REF: "refs/heads/outro" },
    { FIRESTORE_EMULATOR_HOST: "127.0.0.1:443" },
    { CONFIRMAR_RECEBIMENTO: "false" },
  ]) {
    const run = spawnSync(process.execPath, [cli.pathname, "ativar"], {
      encoding: "utf8",
      env: {
        GCLOUD_PROJECT: "dute-homolog",
        GITHUB_ACTIONS: "true",
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_REF: "refs/heads/main",
        CONFIRMAR_RECEBIMENTO: "true",
        DUTE_HOMOLOG_RECEIPT_RATES: JSON.stringify(rates),
        ...change,
      },
    });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, "");
    assert.match(run.stderr, /destino de homologação/);
    assert.doesNotMatch(run.stderr, /267|83|box_cents/);
  }
});

async function fixture(db, suffix, { piece = true, scoped = true } = {}) {
  const customer = "DEMO-RECEIPT-" + suffix;
  const line = (key) =>
    db.collection("billing_price_list").doc(suffix + "-" + key);
  const refs = {
    box: line("caixa"),
    piece: line("peca"),
    extra: line("extra"),
    lot: line("lote"),
    invoice: db.doc("client_invoices/" + customer + "__" + month),
    inventory: line("inventario"),
    dispatch: line("expedicao"),
    otherCustomer: line("outro"),
    pallet: line("pallet"),
    insurance: line("seguro"),
    created: db
      .collection("billing_price_list")
      .doc(billingRuleDocumentId(customer, "recebimento_peca")),
    table: db.doc("price_tables/" + suffix),
    config: db.doc("billing_config/customer_" + customer),
    manual: db.doc("billing_manual/" + customer + "__" + month),
  };
  const row = (item, unidade, valor_unit) => ({
    customer_code: customer,
    item,
    unidade,
    valor_unit,
    ativo: true,
  });
  const supply = {
    effective_month: "2042-05",
    previous_policy: null,
    inherited_sources: ["ad_valorem", "mov_entrada_pecas"],
    lines: ["abastecimento_sp", "abastecimento_rj"].map((source) => ({
      document_id: suffix + "-" + source,
      source,
      auto_source: null,
      unidade: "viagem",
    })),
  };
  const previousPolicy = {
    sources: [
      "ad_valorem",
      "abastecimento_sp",
      "abastecimento_rj",
      "mov_entrada_pecas",
    ],
    max_supply_weight_kg: 350,
    insured_stock_ids: ["deposito"],
    nota_comercial: "anotação privada preservada",
  };
  const records = [
    [
      refs.box,
      {
        ...row("Recebimento por Pedido – Caixa", "Caixa(s)", 4.61),
        id: 1,
        lpu_item_id: "CX",
      },
    ],
    ...(piece
      ? [
          [
            refs.piece,
            {
              ...row(
                "Recebimento por peça",
                "Peça(s)",
                rates.piece_cents / 100,
              ),
              id: 2,
            },
          ],
        ]
      : []),
    [
      refs.lot,
      row("Recebimento de mercadorias avulso por lote", "lote", 19.97),
    ],
    [refs.pallet, row("Recebimento por Pedido - Palete", "palete", 3.02)],
    [refs.dispatch, row("Expedição por Pedido – Peça", "peça", 8.11)],
    [
      refs.inventory,
      {
        ...row("Inventário Físico x Sistêmico", "peça", 1.35),
        auto_source: "inventario_pecas",
      },
    ],
    [refs.insurance, { ...row("Seguro", "%", 0), auto_source: "ad_valorem" }],
    [
      refs.otherCustomer,
      {
        ...row("Recebimento por Pedido – Caixa", "caixa", 1.74),
        customer_code: "OUTRO-" + suffix,
      },
    ],
    [
      refs.table,
      {
        customer_code: customer,
        vigente_de: "2042-01-01",
        precos: { CX: { preco: "2.67" } },
      },
    ],
    [
      refs.config,
      {
        customer_code: customer,
        ad_valorem_rate: 0.0031,
        ...(scoped
          ? { operational_policy: previousPolicy, supply_activation: supply }
          : {}),
      },
    ],
  ];
  const batch = db.batch();
  for (const [ref, data] of records) batch.create(ref, data);
  await batch.commit();
  return {
    customer,
    refs,
    supply,
    previousPolicy,
    run: (options = {}) =>
      receiptSetup(db, { customer, now, rates, ...options }),
  };
}

async function versions(db, refs) {
  const snapshots = await db.getAll(...Object.values(refs));
  return Object.fromEntries(
    snapshots.map((doc) => [
      doc.ref.path,
      doc.exists ? doc.updateTime.toProto() : null,
    ]),
  );
}
test(
  "ativação cumulativa em Firestore emulado",
  { skip: !process.env.FIRESTORE_EMULATOR_HOST },
  async (t) => {
    assert.match(
      process.env.FIRESTORE_EMULATOR_HOST,
      /^(localhost|127\.0\.0\.1):\d+$/,
    );
    const require = createRequire(
      new URL("../../functions/wms/package.json", import.meta.url),
    );
    const { initializeApp, deleteApp } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const app = initializeApp({ projectId: "demo-receipt-" + process.pid });
    t.after(() => deleteApp(app));
    const db = getFirestore(app);
    await t.test(
      "confere a LPU, preserva seguro, abastecimento, outros serviços e reaplicações",
      async () => {
        const { run, refs, supply, previousPolicy, customer } = await fixture(
          db,
          "vigente",
        );
        const before = await versions(db, refs);
        assert.equal((await run()).estado, "pronto");
        assert.deepEqual(await versions(db, refs), before);
        const { box, piece, config, ...others } = refs;
        const unchanged = await versions(db, others);
        const oldPrices = (await db.getAll(box, piece)).map((doc) =>
          doc.data(),
        );
        assert.deepEqual(await run({ apply: true }), {
          estado: "ativado",
          tarifas_conferidas: true,
          fontes_ativas: true,
          linhas_criadas: 0,
          gravacoes: 3,
        });
        assert.deepEqual(await versions(db, others), unchanged);
        const docs = await db.getAll(box, piece);
        docs.forEach((doc, i) =>
          assert.deepEqual(doc.data(), {
            ...oldPrices[i],
            auto_source: sources[i],
          }),
        );
        const current = (await config.get()).data();
        assert.deepEqual(current.supply_activation, supply);
        assert.deepEqual(current.operational_policy, {
          ...previousPolicy,
          sources: [...previousPolicy.sources, "recebimento_caixas"],
        });
        assert.deepEqual(current.receipt_activation.inherited_sources, [
          "ad_valorem",
        ]);
        assert.equal(
          current.receipt_activation.previous_policy.nota_comercial,
          undefined,
        );
        for (const m of ["2042-04", "2042-05"]) {
          const past = billingTermsForMonth(current, m);
          docs.forEach((doc, i) =>
            assert.equal(
              billingLineForMonth(doc.data(), doc.id, past.previousLines)
                .auto_source,
              oldPrices[i].auto_source ?? null,
            ),
          );
          assert.equal(
            past.policy?.sources.includes("recebimento_caixas") ?? false,
            false,
          );
          assert.deepEqual(
            past.inheritedSources,
            m === "2042-04" ? [] : supply.inherited_sources,
          );
        }
        await refs.invoice.create({
          customer_code: customer,
          competencia: month,
          status: "emitido",
        });
        const after = await versions(db, refs);
        for (const date of [now, new Date("2042-07-01T16:00:00Z")]) {
          const repeat = await run({ apply: true, now: date });
          assert.equal(repeat.estado, "confirmado");
          assert.equal(repeat.gravacoes, 0);
        }
        assert.deepEqual(await versions(db, refs), after);
      },
    );
    await t.test(
      "reutiliza o vínculo de peça que o piloto já confirmou em uma linha antiga com lote no nome",
      async () => {
        const { run, refs } = await fixture(db, "vinculo-legado");
        await refs.piece.update({
          item: "Recebimento por Pedido – Peça (lote)",
          unidade: "peça",
          billing_rule: "recebimento_peca",
          auto_source: "mov_entrada_pecas",
        });
        assert.equal((await run({ apply: true })).estado, "ativado");
        assert.equal((await refs.created.get()).exists, false);
        assert.equal((await run()).estado, "confirmado");
      },
    );
    await t.test(
      "uma linha mista com medida por peça e preço conferido pode ser recuperada sem vínculo prévio",
      async () => {
        const { run, refs } = await fixture(db, "peca-mista-exata");
        await refs.piece.update({
          item: "Recebimento por Pedido - Peça (lote)",
          unidade: "unidade(s)",
        });
        assert.equal((await run({ apply: true })).estado, "ativado");
        assert.equal((await refs.created.get()).exists, false);
        assert.equal(
          (await refs.piece.get()).get("auto_source"),
          "mov_entrada_pecas",
        );
      },
    );
    await t.test(
      "as linhas manuais por lote e lote/pedido ficam intactas ao criar a medida por peça",
      async () => {
        const { run, refs, customer } = await fixture(db, "lote-pedido", {
          piece: false,
        });
        await refs.lot.update({
          item: "Recebimento por Pedido - Peça (lote)",
          unidade: "Lote/Pedido",
        });
        await refs.extra.create({
          customer_code: customer,
          item: "Recebimento avulso por lote",
          billing_rule: "lote_avulso",
          unidade: "unidade",
          valor_unit: 19.27,
        });
        const lots = { lot: refs.lot, extra: refs.extra },
          before = await versions(db, lots);
        assert.equal((await run({ apply: true })).linhas_criadas, 1);
        assert.equal((await run()).estado, "confirmado");
        assert.deepEqual(await versions(db, lots), before);
      },
    );
    await t.test(
      "conserva o recebimento manual sem vínculo por lote mesmo com o nome indicando apenas peça",
      async () => {
        const { run, refs } = await fixture(db, "lote-sem-nome", {
          piece: false,
        });
        await refs.lot.update({
          item: "Recebimento por peça",
          unidade: "lote",
        });
        const before = await versions(db, { lot: refs.lot });
        assert.equal((await run()).linhas_a_criar, 1);
        assert.equal((await run({ apply: true })).linhas_criadas, 1);
        assert.equal(
          (await refs.created.get()).get("auto_source"),
          "mov_entrada_pecas",
        );
        assert.deepEqual(await versions(db, { lot: refs.lot }), before);
        assert.equal((await run()).estado, "confirmado");
      },
    );
    await t.test(
      "um serviço de peça confirmado coexiste com o serviço manual misto de outra tarifa",
      async () => {
        const { run, refs, customer } = await fixture(db, "misto-mais-peca");
        await refs.extra.create({
          customer_code: customer,
          item: "Recebimento por Pedido – Peça (lote)",
          unidade: "peça",
          valor_unit: 17.27,
          ativo: true,
        });
        const before = await versions(db, { extra: refs.extra });
        assert.equal((await run({ apply: true })).estado, "ativado");
        assert.equal((await refs.created.get()).exists, false);
        assert.deepEqual(await versions(db, { extra: refs.extra }), before);
      },
    );
    await t.test(
      "ambiguidade expõe apenas classificações para distinguir linhas concorrentes",
      async () => {
        const { run, refs, customer } = await fixture(db, "diagnostico");
        const privateName =
          "Recebimento especial por Peça (lote) - Referência particular de ensaio";
        await refs.extra.create({
          customer_code: customer,
          item: privateName,
          unidade: "peça",
          valor_unit: rates.piece_cents / 100,
          ativo: true,
        });
        const scope = {
          extra: refs.extra,
          piece: refs.piece,
          config: refs.config,
          box: refs.box,
        };
        const before = await versions(db, scope);
        const result = await run({ apply: true });
        assert.equal(result.motivo, "linha_ambigua_recebimento_peca");
        assert.equal(result.diagnostico.length, 2);
        assert.deepEqual(
          new Set(result.diagnostico.map((row) => row.nome)),
          new Set(["medida", "medida_e_lote"]),
        );
        assert.deepEqual(
          new Set(result.diagnostico.map((row) => row.preco)),
          new Set(["confere"]),
        );
        assert.ok(!JSON.stringify(result).includes(privateName));
        assert.ok(!JSON.stringify(result).includes(customer));
        assert.deepEqual(await versions(db, scope), before);
        await refs.extra.update({
          auto_source: "mov_entrada_pecas",
          unidade: "Lote/Pedido",
          valor_unit: 19.97,
        });
        const conflicting = await run({ apply: true });
        assert.equal(conflicting.motivo, "linha_ambigua_recebimento_peca");
        assert.ok(
          conflicting.diagnostico.some(
            (row) =>
              row.fonte === "da_medida" &&
              row.unidade === "lote" &&
              row.preco === "diverge",
          ),
        );
      },
    );
    await t.test(
      "cria a linha específica só quando ausente e conserva os meses anteriores",
      async () => {
        const { run, refs } = await fixture(db, "ausente", {
          piece: false,
          scoped: false,
        });
        assert.equal((await run()).linhas_a_criar, 1);
        assert.equal((await run({ apply: true })).linhas_criadas, 1);
        const config = (await refs.config.get()).data();
        assert.deepEqual(
          new Set(config.operational_policy.sources),
          new Set([...sources, "inventario_pecas", "ad_valorem"]),
        );
        const row = (await refs.created.get()).data();
        assert.equal(row.valor_unit, rates.piece_cents / 100);
        assert.equal(row.auto_source, sources[1]);
        assert.equal(
          billingLineForMonth(
            row,
            refs.created.id,
            billingTermsForMonth(config, "2042-05").previousLines,
          ).ativo,
          false,
        );
        assert.equal(
          billingLineForMonth(
            row,
            refs.created.id,
            billingTermsForMonth(config, month).previousLines,
          ).ativo,
          true,
        );
        assert.equal((await run()).estado, "confirmado");
      },
    );
    await t.test(
      "ativar frete depois do recebimento preserva as duas vigências e o método do seguro",
      async () => {
        const { run, refs, customer } = await fixture(db, "frete-depois", {
          piece: false,
          scoped: false,
        });
        const routes = ["abastecimento_sp", "abastecimento_rj"];
        for (const source of routes) {
          await db
            .collection("billing_price_list")
            .doc(customer + "-" + source)
            .create({
              customer_code: customer,
              item:
                source === "abastecimento_sp"
                  ? "Abastecimento SP"
                  : "Abastecimento RJ",
              unidade: "viagem",
              valor_unit: 4.37,
              ativo: true,
            });
        }
        assert.equal((await run({ apply: true })).estado, "ativado");
        const afterReceipts = (await refs.config.get()).data();
        const inherited = billingTermsForMonth(
          afterReceipts,
          month,
        ).inheritedSources;
        assert.equal(inherited.includes("ad_valorem"), true);
        assert.equal(
          (await activateSupply(db, { customer, now })).estado,
          "ativado",
        );
        const final = (await refs.config.get()).data();
        assert.deepEqual(
          final.supply_activation.previous_inherited_sources,
          inherited,
        );
        assert.deepEqual(
          billingTermsForMonth(final, month).inheritedSources,
          inherited,
        );
        const previous = billingTermsForMonth(final, "2042-05");
        assert.equal(previous.policy, null);
        assert.equal(
          billingLineForMonth(
            (await refs.created.get()).data(),
            refs.created.id,
            previous.previousLines,
          ).ativo,
          false,
        );
        assert.equal(
          billingLineForMonth(
            (await refs.box.get()).data(),
            refs.box.id,
            previous.previousLines,
          ).auto_source,
          null,
        );
        assert.equal((await run()).estado, "confirmado");
        assert.equal(
          (await activateSupply(db, { customer, now })).estado,
          "ja_ativo",
        );
      },
    );
    for (const [idx, [reason, change]] of [
      [
        "preco_divergente_recebimento_caixa",
        ({ refs }) => refs.table.update({ "precos.CX.preco": "1.79" }),
      ],
      [
        "preco_divergente_recebimento_peca",
        ({ refs }) => refs.piece.update({ valor_unit: 7.27 }),
      ],
      [
        "linha_ambigua_recebimento_peca",
        ({ refs }) =>
          refs.inventory.update({ auto_source: "mov_entrada_pecas" }),
      ],
      [
        "preco_divergente_recebimento_peca",
        ({ refs }) =>
          refs.piece.update({
            item: "Recebimento por Pedido – Peça (lote)",
            valor_unit: 11.27,
          }),
      ],
      [
        "linha_arquivada_recebimento_peca",
        ({ refs }) => refs.piece.update({ ativo: false }),
      ],
      [
        "linha_ambigua_recebimento_caixa",
        ({ refs }) => refs.box.update({ unidade: "quilo" }),
      ],
      ["linha_caixa_ausente", ({ refs }) => refs.box.delete()],
      [
        "linha_ambigua_recebimento_caixa",
        ({ refs, customer }) =>
          refs.extra.create({
            item: "Recebimento por caixa",
            unidade: "caixa",
            customer_code: customer,
            valor_unit: 2.67,
          }),
      ],
      [
        "id_ambiguo",
        ({ refs, customer }) =>
          refs.extra.create({
            id: 1,
            item: "Outro serviço",
            customer_code: customer,
            ativo: true,
          }),
      ],
      [
        "competencia_encerrada",
        ({ refs, customer }) =>
          refs.invoice.create({
            customer_code: customer,
            competencia: month,
            status: "emitido",
          }),
      ],
      [
        "lancamento_manual_ou_revisao_existente",
        ({ refs, customer }) =>
          refs.manual.create({
            customer_code: customer,
            competencia: month,
            review_items: [{ price_list_id: 2, override_qty: 6 }],
          }),
      ],
      [
        "identificador_ja_em_uso",
        async ({ refs }) => {
          await refs.piece.delete();
          await refs.created.create({
            customer_code: "OUTRA",
            item: "Outro item",
          });
        },
      ],
    ].entries()) {
      await t.test(
        "bloqueia sem modificar a conta • " + reason + " • " + idx,
        async () => {
          const scenario = await fixture(db, "blocked-" + idx);
          await change(scenario);
          const before = await versions(db, scenario.refs);
          const result = await scenario.run({ apply: true });
          assert.equal(result.estado, "bloqueado");
          assert.equal(result.motivo, reason);
          assert.equal(result.gravacoes, 0);
          assert.deepEqual(await versions(db, scenario.refs), before);
        },
      );
    }
  },
);
