import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { activateSupply } from "./ativar-abastecimento.mjs";

const now = new Date("2042-06-17T16:00:00Z");
const month = "2042-06";
const routes = ["abastecimento_sp", "abastecimento_rj"];
const emulator = process.env.FIRESTORE_EMULATOR_HOST;

const existingPolicy = {
  sources: ["ad_valorem", "inventario_pecas"],
  vigente_de: "2042-02",
  vigente_ate: "2042-11",
  insured_stock_ids: ["estoque-segurado-do-ensaio"],
  observacao_contratual: { conferida: true },
};

async function fixture(db, name, withPolicy = true) {
  const customer = "DEMO-ATIVACAO-" + name;
  const periodId = customer + "__" + month;
  const refs = {
    config: db.doc("billing_config/customer_" + customer),
    sp: db.doc("billing_price_list/" + name + "-sp"),
    rj: db.doc("billing_price_list/" + name + "-rj"),
    insurance: db.doc("billing_price_list/" + name + "-seguro"),
    unrelated: db.doc("billing_price_list/" + name + "-lote"),
    table: db.doc("price_tables/" + name),
    period: db.doc("billing_periods/" + periodId),
    manual: db.doc("billing_manual/" + periodId),
    published: db.doc("client_invoices/" + periodId),
    previousPeriod: db.doc("billing_periods/" + customer + "__2042-05"),
    extra: db.doc("billing_price_list/" + name + "-extra"),
  };
  const prices = ["1.83", "4.57"];
  const rows = routes.map((source, index) => ({
    customer_code: customer,
    id: 21 + index,
    grupo: "transporte",
    item: index === 0 ? "Abastecimento SP" : "Abastecimento RJ",
    unidade: "viagem",
    ativo: true,
    auto_source: null,
    valor_unit: 9.71,
    lpu_item_id: source + "-catalogo",
    observacao_origem: { descricao: "Vínculo original" },
  }));
  const config = {
    customer_code: customer,
    ad_valorem_rate: 0.0017,
    referencia_interna: { versao: "de-ensaio" },
    ...(withPolicy ? { operational_policy: existingPolicy } : {}),
  };
  const batch = db.batch();
  for (const [ref, data] of [
    [refs.sp, rows[0]],
    [refs.rj, rows[1]],
    [refs.config, config],
    [
      refs.insurance,
      {
        customer_code: customer,
        id: 23,
        item: "Seguro",
        auto_source: "ad_valorem",
        ativo: true,
      },
    ],
    [
      refs.unrelated,
      {
        customer_code: customer,
        id: 24,
        item: "Lote de demonstração",
        auto_source: null,
        valor_unit: 3.29,
      },
    ],
    [
      refs.table,
      {
        customer_code: customer,
        vigente_de: "2042-04-01",
        vigente_ate: "2042-08-31",
        precos: Object.fromEntries(
          rows.map((row, index) => [row.lpu_item_id, { preco: prices[index] }]),
        ),
      },
    ],
    [
      refs.period,
      { customer_code: customer, competencia: month, status: "aberto" },
    ],
    [
      refs.previousPeriod,
      {
        customer_code: customer,
        competencia: "2042-05",
        status: "emitido",
        invoice_snapshot: {
          linhas: [{ descricao: "Emissão anterior ao ensaio" }],
        },
      },
    ],
  ])
    batch.create(ref, data);
  await batch.commit();
  return {
    customer,
    refs,
    rows,
    config,
    activate: () => activateSupply(db, { customer, now }),
  };
}

// Os timestamps detectam inclusive regravações com o mesmo conteúdo.
async function versions(db, refs) {
  const snapshots = await db.getAll(...Object.values(refs));
  return Object.fromEntries(
    snapshots.map((doc) => [
      doc.ref.path,
      doc.exists ? doc.updateTime.toProto() : null,
    ]),
  );
}

function assertOutcome(result, estado, linhas, politicas) {
  assert.equal(result.estado, estado);
  assert.equal(result.linhas_alteradas, linhas);
  assert.equal(result.politicas_alteradas, politicas);
}

test(
  "ativação de abastecimento no Firestore local",
  { skip: !emulator },
  async (t) => {
    assert.match(emulator, /^(?:127\.0\.0\.1|localhost):\d+$/);
    const require = createRequire(
      new URL("../../functions/wms/package.json", import.meta.url),
    );
    const { initializeApp, deleteApp } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const app = initializeApp({ projectId: "demo-ativar-" + process.pid });
    t.after(() => deleteApp(app));
    const db = getFirestore(app);

    await t.test(
      "ativa só as duas linhas e a política, preserva a LPU e repete sem gravação",
      async () => {
        const { activate, config, refs, rows } = await fixture(db, "vigente");
        const { sp, rj, config: configRef, ...untouched } = refs;
        const before = await versions(db, untouched);
        assertOutcome(await activate(), "ativado", 2, 1);
        const updated = await db.getAll(sp, rj);
        for (const [index, doc] of updated.entries()) {
          const row = doc.data();
          for (const [key, value] of Object.entries(rows[index])) {
            if (key !== "auto_source" && key !== "unidade")
              assert.deepEqual(row[key], value, key);
          }
          assert.equal(row.auto_source, routes[index]);
          assert.equal(row.unidade, "pedido");
        }
        const saved = (await configRef.get()).data();
        assert.equal(saved.ad_valorem_rate, config.ad_valorem_rate);
        assert.deepEqual(saved.referencia_interna, config.referencia_interna);
        assert.deepEqual(saved.operational_policy, {
          ...existingPolicy,
          sources: saved.operational_policy.sources,
          max_supply_weight_kg: 350,
        });
        assert.deepEqual(
          [...saved.operational_policy.sources].sort(),
          [...existingPolicy.sources, ...routes].sort(),
        );
        assert.deepEqual(await versions(db, untouched), before);
        const after = await versions(db, refs);
        assertOutcome(await activate(), "ja_ativo", 0, 0);
        assert.deepEqual(await versions(db, refs), after);
      },
    );

    await t.test(
      "cria a política ausente mantendo fontes já usadas pelo cliente",
      async () => {
        const { activate, config, refs } = await fixture(
          db,
          "sem-politica",
          false,
        );
        assertOutcome(await activate(), "ativado", 2, 1);
        const saved = (await refs.config.get()).data();
        assert.equal(saved.ad_valorem_rate, config.ad_valorem_rate);
        assert.deepEqual(saved.referencia_interna, config.referencia_interna);
        assert.deepEqual(
          [...saved.operational_policy.sources].sort(),
          ["ad_valorem", ...routes].sort(),
        );
        assert.equal(saved.operational_policy.max_supply_weight_kg, 350);
        const after = await versions(db, refs);
        assertOutcome(await activate(), "ja_ativo", 0, 0);
        assert.deepEqual(await versions(db, refs), after);
      },
    );

    await t.test(
      "repetição após emissão e no mês seguinte conserva a competência e o histórico original",
      async () => {
        const { activate, customer, refs } = await fixture(db, "repeticao");
        assertOutcome(await activate(), "ativado", 2, 1);
        const marker = (await refs.config.get()).get("supply_activation");
        assert.equal(marker.effective_month, month);
        assert.deepEqual(
          marker.lines.map((row) => [
            row.document_id,
            row.auto_source,
            row.unidade,
            row.source,
          ]),
          [
            [refs.sp.id, null, "viagem", routes[0]],
            [refs.rj.id, null, "viagem", routes[1]],
          ],
        );
        assert.equal(
          marker.previous_policy.vigente_de,
          existingPolicy.vigente_de,
        );
        assert.equal(marker.previous_policy.observacao_contratual, undefined);
        await refs.period.update({ status: "emitido" });
        const before = await versions(db, refs);
        assertOutcome(await activate(), "ja_ativo", 0, 0);
        assertOutcome(
          await activateSupply(db, {
            customer,
            now: new Date("2042-07-01T18:00:00Z"),
          }),
          "ja_ativo",
          0,
          0,
        );
        assert.deepEqual(await versions(db, refs), before);
      },
    );
    await t.test(
      "herda a origem da linha existente inativa para manter o comportamento quando o cliente a reativar",
      async () => {
        const { activate, refs, customer } = await fixture(
          db,
          "inativa",
          false,
        );
        await refs.extra.create({
          customer_code: customer,
          ativo: false,
          auto_source: "inventario_pecas",
          item: "Inventário",
        });
        assertOutcome(await activate(), "ativado", 2, 1);
        const saved = (await refs.config.get()).data();
        assert.deepEqual(saved.supply_activation.inherited_sources.sort(), [
          "ad_valorem",
          "inventario_pecas",
        ]);
        assert.deepEqual(
          saved.operational_policy.sources.sort(),
          ["ad_valorem", "inventario_pecas", ...routes].sort(),
        );
        assert.equal((await refs.extra.get()).get("ativo"), false);
      },
    );
    const blocked = [
      [
        "unidade que cobra por peso",
        ({ refs }) => refs.sp.update({ unidade: "kg" }),
      ],
      [
        "outra linha com o mesmo identificador de revisão",
        ({ refs, rows, customer }) =>
          refs.extra.create({
            customer_code: customer,
            id: rows[0].id,
            item: "Serviço diferente",
            ativo: true,
          }),
      ],
      [
        "fatura publicada embora a competência antiga continue aberta",
        ({ refs, customer }) =>
          refs.published.create({
            customer_code: customer,
            competencia: month,
            status: "emitido",
          }),
      ],
      [
        "marcador incompleto de transição",
        ({ refs }) =>
          refs.config.update({ supply_activation: { effective_month: month } }),
      ],
      ["falta uma das rotas", ({ refs }) => refs.rj.delete()],
      [
        "mais de uma linha para a mesma rota",
        ({ refs, rows }) => refs.extra.create({ ...rows[0], id: 34 }),
      ],
      [
        "nome que designa as duas rotas",
        ({ refs }) => refs.sp.update({ item: "Abastecimento SP e RJ" }),
      ],
      [
        "linha já ligada a outra fonte",
        ({ refs }) => refs.rj.update({ auto_source: "inventario_pecas" }),
      ],
      [
        "preço vinculado zerado com preço positivo no próprio item",
        ({ refs, rows }) =>
          refs.table.update({
            [`precos.${rows[1].lpu_item_id}.preco`]: "0.00",
          }),
      ],
      [
        "tabela vinculada fora de vigência",
        ({ refs }) => refs.table.update({ vigente_ate: "2042-05-31" }),
      ],
      [
        "limite de peso divergente",
        ({ refs }) =>
          refs.config.update({ "operational_policy.max_supply_weight_kg": 17 }),
      ],
      [
        "política fora de vigência",
        ({ refs }) =>
          refs.config.update({ "operational_policy.vigente_de": "2042-08" }),
      ],
      [
        "competência fechada",
        ({ refs }) => refs.period.update({ status: "emitido" }),
      ],
      [
        "foto de emissão na competência",
        ({ refs }) => refs.period.update({ invoice_snapshot: { linhas: [] } }),
      ],
      [
        "quantidade manual já lançada na rota",
        ({ refs, customer, rows }) =>
          refs.manual.create({
            customer_code: customer,
            competencia: month,
            items: [{ price_list_id: rows[0].id, qtde: 1 }],
          }),
      ],
      [
        "quantidade revisada na rota",
        ({ refs, customer, rows }) =>
          refs.manual.create({
            customer_code: customer,
            competencia: month,
            review_items: [
              {
                price_list_id: rows[1].id,
                override_qty: 2,
                internal_note: "Conferido no ensaio",
              },
            ],
          }),
      ],
    ];
    for (const [index, [label, change]] of blocked.entries()) {
      await t.test(
        "bloqueia sem modificar documentos quando há " + label,
        async () => {
          const scoped = await fixture(db, "bloqueio-" + index);
          await change(scoped);
          const before = await versions(db, scoped.refs);
          const result = await scoped.activate();
          assertOutcome(result, "bloqueado", 0, 0);
          assert.equal(typeof result.motivo, "string");
          assert.ok(result.motivo.trim());
          assert.deepEqual(await versions(db, scoped.refs), before);
        },
      );
    }
  },
);

test("ativação sem confirmação ou com projeto divergente falha antes de autenticar", () => {
  const cli = new URL("./ativar-abastecimento.mjs", import.meta.url);
  for (const env of [
    { GCLOUD_PROJECT: "dute-homolog", CONFIRMAR_ABASTECIMENTO: "false" },
    { GCLOUD_PROJECT: "outro", CONFIRMAR_ABASTECIMENTO: "true" },
  ]) {
    const result = spawnSync(process.execPath, [cli.pathname], {
      encoding: "utf8",
      env: {
        ...env,
        GITHUB_ACTIONS: "true",
        GITHUB_EVENT_NAME: "workflow_dispatch",
        GITHUB_REF: "refs/heads/main",
      },
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Ativação interrompida/);
    assert.doesNotMatch(result.stderr, /firebase|Error:|outro/);
  }
});
