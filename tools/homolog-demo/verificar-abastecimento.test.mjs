import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import test from "node:test";
import { BILLING_SERVICES } from "./tarifas-btg.mjs";
import { verifySupply, passed } from "./verificar-abastecimento.mjs";

const customer = "cliente-sintetico";
const now = new Date("2027-03-01T01:00:00Z"); // fevereiro em São Paulo
const sources = ["abastecimento_sp", "abastecimento_rj"];
const prices = Object.fromEntries(
  BILLING_SERVICES.filter((service) => service.key !== "seguro").map(
    (service) => [service.key, 12.37],
  ),
);
const reference = { customers: [customer], prices, insurance_rate: 0.017 };

function fixture({
  policy = { sources, max_supply_weight_kg: 350 },
  rows,
  tables = {},
  period,
} = {}) {
  const records = {
    billing_price_list:
      rows ??
      Object.fromEntries(
        sources.map((source) => [
          source,
          {
            customer_code: customer,
            auto_source: source,
            valor_unit: prices[source],
            unidade: "pedido",
          },
        ]),
      ),
    billing_periods: period ? { [customer + "__2027-02"]: period } : {},
    billing_config: {
      ["customer_" + customer]: {
        customer_code: customer,
        operational_policy: policy,
        ad_valorem_rate: 0.017,
      },
    },
    price_tables: tables,
    freight_rate_books: {},
  };
  const snapshot = (id, value) => ({
    id,
    exists: value != null,
    data: () => value,
    get: (name) =>
      name.split(".").reduce((entry, segment) => entry?.[segment], value),
  });
  function query(name, filter) {
    return {
      name,
      filter,
      select: () => query(name, filter),
      where: (...condition) => query(name, condition),
      doc: (id) => ({ name, id, path: name + "/" + id }),
      isEqual: (other) =>
        other.name === name &&
        JSON.stringify(other.filter) === JSON.stringify(filter),
    };
  }
  return {
    collection: (name) => {
      assert.ok(
        Object.hasOwn(records, name),
        "leitura fora da configuração financeira",
      );
      return query(name);
    },
    runTransaction: (read, options) => {
      assert.deepEqual(options, { readOnly: true });
      // A interface disponibilizada à cotação e ao diagnóstico só permite leitura.
      return read({
        get: async (ref) => {
          const recordsInCollection = records[ref.name];
          if (ref.id != null)
            return snapshot(ref.id, recordsInCollection[ref.id]);
          const [field, op, target] = ref.filter ?? [];
          const entries = Object.entries(recordsInCollection).filter(
            ([, row]) => {
              if (!field) return true;
              if (op === "in") return target.includes(row[field]);
              assert.equal(op, "==");
              return row[field] === target;
            },
          );
          return {
            docs: entries.map(([id, row]) => ({
              ...snapshot(id, row),
              ref: query(ref.name).doc(id),
            })),
          };
        },
      });
    },
  };
}
const verify = (options, rawPilot) =>
  verifySupply(fixture(options), { customer, now, rawPilot });

test("cotação e apuração WMS medem um pedido por UF, aceitam o teto e devolvem o excesso à conferência", async () => {
  const result = await verify();
  assert.equal(result.competencia, "2027-02");
  assert.equal(result.referencia_privada, "ausente");
  assert.deepEqual(
    result.rotas.map((r) => r.uf),
    ["SP", "RJ"],
  );
  for (const r of result.rotas) {
    assert.equal(r.estado, "confirmado");
    assert.equal(r.por_pedido, true);
    assert.equal(r.cotacao_positiva, true);
    assert.equal(r.limite_de_peso, "configurado_350_kg");
    assert.equal(r.excesso_encaminhado_para_conferencia, true);
    assert.equal(r.valor_cadastrado_confere_com_referencia, null);
  }
  assert.ok(passed(result));
  assert.doesNotMatch(
    JSON.stringify(result),
    /cliente-sintetico|12[.,]?37|simulacao-em-memoria|abastecimento_[sr]/,
  );
});

test("tarifa manual, mesmo com preço, e fonte sem política ativa não se tornam cobrança por pedido", async () => {
  const result = await verify({
    policy: null,
    rows: {
      manual: {
        customer_code: customer,
        item: "Abastecimento para a loja de São Paulo",
        valor_unit: 2.39,
      },
      automatic: {
        customer_code: customer,
        auto_source: sources[1],
        valor_unit: 3.27,
      },
      foreign: {
        customer_code: "outro",
        auto_source: sources[0],
        valor_unit: 9.56,
      },
    },
  });
  assert.deepEqual(
    result.rotas.map((r) => [
      r.estado,
      r.valor_cadastrado_positivo,
      r.por_pedido,
      r.cotacao_positiva,
    ]),
    [
      ["sem_fonte_automatica", true, false, null],
      ["sem_regra_por_pedido", true, false, true],
    ],
  );
  assert.equal(passed(result), false);
});

test("a cotação respeita a vigência comercial vinculada e isola ambiguidade, preço zero e ausência de faixa", async () => {
  const row = (source, extra) => ({
    customer_code: customer,
    auto_source: source,
    valor_unit: 0,
    ...extra,
  });
  const rows = {
    manualValue: row(sources[0], { lpu_item_id: "exemplo" }),
    zero: row(sources[1]),
  };
  const tables = {
    table: {
      customer_code: customer,
      vigente_de: "2027-01-01",
      precos: { exemplo: { preco: "12.37" } },
    },
  };
  const result = await verify({ rows, tables }, JSON.stringify(reference));
  assert.deepEqual(
    result.rotas.map((r) => [
      r.estado,
      r.valor_cadastrado_confere_com_referencia,
    ]),
    [
      ["confirmado", true],
      ["sem_valor_positivo", false],
    ],
  );
  const noRate = await verify({ rows, tables: {} });
  assert.equal(noRate.rotas[0].estado, "sem_cotacao_wms");
  assert.equal(noRate.rotas[0].valor_cadastrado_positivo, null);
  const conflict = await verify({
    rows: { ...rows, other: rows.zero },
    tables,
  });
  assert.equal(conflict.rotas[1].estado, "fonte_ambigua");
  assert.equal(conflict.rotas[1].valor_cadastrado_positivo, null);
});

test("ausência de teto é explícita; limite diferente ou referência privada divergente demandam revisão", async () => {
  const open = await verify({ policy: { sources } }, JSON.stringify(reference));
  assert.ok(passed(open));
  assert.equal(open.rotas[0].limite_de_peso, "nao_configurado");
  assert.equal(open.rotas[0].excesso_encaminhado_para_conferencia, null);
  const other = await verify({ policy: { sources, max_supply_weight_kg: 7 } });
  assert.equal(other.rotas[1].limite_de_peso, "configurado_outro_limite");
  assert.equal(other.rotas[1].excesso_encaminhado_para_conferencia, true);
  assert.equal(passed(other), false);
  for (const [raw, expected] of [
    ["{", "invalida"],
    [JSON.stringify({ ...reference, customers: ["outro"] }), "fora_do_escopo"],
  ]) {
    const result = await verify({}, raw);
    assert.equal(result.referencia_privada, expected);
    assert.equal(result.rotas[0].valor_cadastrado_confere_com_referencia, null);
    assert.equal(passed(result), false);
  }
});

test("competência já emitida não aceita o pedido sintético, mesmo com as duas tarifas vigentes", async () => {
  const result = await verify({ period: { status: "emitido" } });
  assert.equal(passed(result), false);
  assert.ok(
    result.rotas.every(
      (r) =>
        r.estado === "competencia_encerrada" &&
        !r.por_pedido &&
        r.cotacao_positiva === null,
    ),
  );
});

test("CLI rejeita outro projeto antes de autenticar e não devolve detalhe privado", () => {
  const cli = new URL("./verificar-abastecimento.mjs", import.meta.url);
  const result = spawnSync(process.execPath, [cli.pathname], {
    encoding: "utf8",
    env: {
      GCLOUD_PROJECT: "outro-projeto",
      DUTE_HOMOLOG_BILLING_PILOT: "privado",
    },
  });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Conferência indisponível/);
  assert.doesNotMatch(result.stderr, /outro-projeto|privado|firebase|Error:/);
});

test(
  "no Firestore emulado a verificação preserva os documentos, e uma tarifa manual com nome de duas rotas fica sem valor confirmado",
  { skip: !process.env.FIRESTORE_EMULATOR_HOST },
  async () => {
    assert.match(
      process.env.FIRESTORE_EMULATOR_HOST,
      /^(?:127\.0\.0\.1|localhost):\d+$/,
    );
    const require = createRequire(
      new URL("../../functions/wms/package.json", import.meta.url),
    );
    const { initializeApp, deleteApp } = require("firebase-admin/app");
    const { getFirestore } = require("firebase-admin/firestore");
    const app = initializeApp(
      { projectId: "demo-abastecimento-" + process.pid },
      "verificacao-somente-leitura",
    );
    const db = getFirestore(app);
    try {
      const scoped = db.collection("billing_price_list");
      const rj = scoped.doc("rj");
      const docs = [
        [
          db.collection("billing_config").doc("customer_" + customer),
          {
            customer_code: customer,
            operational_policy: { sources, max_supply_weight_kg: 350 },
          },
        ],
        [
          scoped.doc("sp"),
          {
            customer_code: customer,
            auto_source: sources[0],
            valor_unit: 12.37,
          },
        ],
        [
          rj,
          {
            customer_code: customer,
            auto_source: sources[1],
            valor_unit: 12.37,
          },
        ],
        [
          scoped.doc("outro"),
          {
            customer_code: "outro",
            auto_source: sources[0],
            valor_unit: 17.29,
          },
        ],
      ];
      await Promise.all(docs.map(([ref, row]) => ref.create(row)));
      const before = await Promise.all(docs.map(([ref]) => ref.get()));
      const result = await verifySupply(db, { customer, now });
      assert.ok(passed(result));
      const after = await Promise.all(docs.map(([ref]) => ref.get()));
      assert.ok(
        before.every((snap, index) =>
          snap.updateTime.isEqual(after[index].updateTime),
        ),
      );
      assert.deepEqual((await db.listCollections()).map((c) => c.id).sort(), [
        "billing_config",
        "billing_price_list",
      ]);
      await rj.set({
        customer_code: customer,
        item: "Abastecimento SP e RJ",
        valor_unit: 27.39,
      });
      const unbound = await verifySupply(db, { customer, now });
      assert.equal(unbound.rotas[1].estado, "sem_fonte_automatica");
      assert.equal(unbound.rotas[1].valor_cadastrado_positivo, null);
    } finally {
      await deleteApp(app);
    }
  },
);
