import { strict as assert } from "node:assert";
import { test } from "node:test";
import { checkFreightRates, type FreightRate } from "./freight-rate-book.js";
import {
  freightDestination,
  packageFreightMeasures,
  quoteFromRateBook,
} from "./freight-rates.js";

const base: FreightRate = {
  id: "remessa",
  name: "Frete fracionado",
  stock_id: "store",
  purpose: "online",
  destination_state: "MG",
  postal_from: "30000000",
  postal_to: "34999999",
  valid_from: "2026-02-01",
  valid_until: "2026-10-31",
  basis: "weight_kg",
  bands: [
    { up_to: 5, flat_cents: 2800, unit_cents: 0 },
    { up_to: 15, flat_cents: 1000, unit_cents: 300 },
  ],
};
const order = {
  customer_code: "DEMO",
  stock_id: "store",
  channel: "Venda online",
  destination_state: "MG",
  destination_cep: "31000-123",
  created_at: "2026-02-24",
};

test("cada pedido escolhe a faixa inclusiva exata e arredonda uma vez em centavos", () => {
  for (const [kg, expected] of [
    [1, 2800],
    [5, 2800],
    [5.5, 2650],
    [10.125, 4038],
    [15, 5500],
  ]) {
    const q = quoteFromRateBook([base], 3, order, undefined, { weight_kg: kg });
    assert.equal(q.amount_cents, expected);
    assert.equal(q.table_version, 3);
    assert.equal(q.rate_id, base.id);
  }
  assert.equal(
    quoteFromRateBook([base], 1, order, undefined, { weight_kg: 16 }).status,
    "missing_rate",
  );
  assert.equal(
    quoteFromRateBook([base], 1, order, undefined, {}).status,
    "missing_measure",
  );
});
test("estoque, finalidade, endereço e vigência restringem a cotação", () => {
  for (const change of [
    { stock_id: "inst" },
    { channel: "Balcão" },
    { destination_state: "RJ" },
    { destination_cep: "20000-222" },
    { created_at: "2026-11-01" },
  ])
    assert.equal(
      quoteFromRateBook([base], 1, { ...order, ...change }, undefined, {
        weight_kg: 1,
      }).amount_cents,
      null,
    );
  const fallback: FreightRate = {
    ...base,
    id: "geral",
    stock_id: null,
    purpose: "all",
    destination_state: null,
    postal_from: null,
    postal_to: null,
  };
  assert.equal(
    quoteFromRateBook([fallback, base], 1, order, undefined, { weight_kg: 7 })
      .rate_id,
    base.id,
  );
  assert.equal(
    quoteFromRateBook(
      [fallback, base],
      1,
      { ...order, destination_state: "SC" },
      undefined,
      { weight_kg: 7 },
    ).rate_id,
    fallback.id,
  );
  assert.equal(
    quoteFromRateBook(
      [fallback, base],
      1,
      { ...order, destination_cep: undefined },
      undefined,
      { weight_kg: 7 },
    ).amount_cents,
    null,
  );
  assert.deepEqual(
    freightDestination({ destino: "Florianópolis - SC, 88000-123" }),
    { state: "SC", postal: "88000123" },
  );
});
test("a finalidade estruturada define a tarifa e o logradouro sozinho não identifica o destino", () => {
  const delivery = { ...base, purpose: "delivery" as const, id: "balcao" };
  const rates = [base, delivery];
  assert.equal(
    quoteFromRateBook(
      rates,
      1,
      { ...order, order_purpose: "other_delivery" },
      undefined,
      { weight_kg: 2 },
    ).rate_id,
    delivery.id,
  );
  assert.equal(
    quoteFromRateBook(
      rates,
      1,
      { ...order, channel: "Portal do cliente" },
      { order_purpose: "online_sale" },
      { weight_kg: 2 },
    ).rate_id,
    base.id,
  );
  assert.deepEqual(
    freightDestination({
      order_purpose: "online_sale",
      destination: "Rua São Paulo, 49",
    }),
    { state: null, postal: null },
  );
  assert.deepEqual(
    freightDestination({
      order_purpose: "other_delivery",
      destination: "Rua São Paulo, 49 – Manaus/AM, CEP 00123-456",
    }),
    { state: "AM", postal: "00123456" },
  );
  assert.deepEqual(freightDestination({ destination: "Loja São Paulo" }), {
    state: "SP",
    postal: null,
  });
  assert.deepEqual(
    freightDestination({
      destination_state: "AM",
      destination_postal_code: "00123456",
      destination: "Rua São Paulo, 49",
    }),
    { state: "AM", postal: "00123456" },
  );
});
test("tarifa de abastecimento fixa conta o pedido inteiro", () => {
  const fixed: FreightRate = {
    ...base,
    purpose: "replenishment",
    postal_from: null,
    postal_to: null,
    basis: "fixed",
    bands: [{ up_to: null, flat_cents: 2500, unit_cents: 0 }],
  };
  const restock = {
    ...order,
    channel: null,
    order_purpose: "store_replenishment",
  };
  assert.equal(
    quoteFromRateBook([fixed], 1, restock, undefined, { weight_kg: 60 })
      .amount_cents,
    2500,
  );
  assert.equal(
    quoteFromRateBook([fixed], 1, order, undefined, {}).amount_cents,
    null,
  );
});
test("cubagem soma caixas, usa o maior lado em cm e sinaliza uma caixa não medida", () => {
  const boxes = [
    { weight_kg: 1, length_m: 1, width_m: 0.5, height_m: 0.5 },
    { weight_kg: 2, length_cm: 50, width_cm: 40, height_cm: 20 },
  ];
  const totals = packageFreightMeasures(boxes);
  assert.deepEqual(totals, { weight_kg: 3, length_cm: 100, volume_m3: 0.29 });
  for (const [basis, amount] of [
    ["volume_m3", 29],
    ["length_cm", 10000],
  ] as const) {
    const rule = {
      ...base,
      basis,
      bands: [{ up_to: null, flat_cents: 0, unit_cents: 100 }],
    };
    assert.equal(
      quoteFromRateBook([rule], 1, order, undefined, totals).amount_cents,
      amount,
    );
  }
  assert.equal(packageFreightMeasures([...boxes, {}]).weight_kg, null);
  assert.equal(
    packageFreightMeasures([...boxes, { weight_kg: 2 }]).volume_m3,
    null,
  );
});
test("recusa tarifas ambíguas e tabelas de faixas desordenadas", () => {
  assert.throws(
    () => checkFreightRates([base, { ...base, id: "outra" }]),
    /coincidem/,
  );
  assert.throws(
    () => checkFreightRates([{ ...base, bands: base.bands.slice().reverse() }]),
    /Ordene/,
  );
  checkFreightRates([base, { ...base, id: "outra", stock_id: "inst" }]);
  assert.equal(
    quoteFromRateBook([base, { ...base, id: "outra" }], 1, order, undefined, {})
      .status,
    "ambiguous",
  );
});
