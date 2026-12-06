import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { billingPolicyFrom, effectiveBillingSource, inheritedSourcesAfterPolicyEdit } from "./billing-customer-policy.js";

import {
  billingMovementDirection,
  billingPaidInFinanceiro,
  billingCustomerCode,
  billingDocumentId,
  legacyBillingDocumentId,
  shouldFreezeCompetencia,
} from "./billing-scope.js";

describe("fatura por cliente", () => {
  it("dois clientes no mesmo mês não compartilham o documento", () => {
    const btg = billingDocumentId("BTG Pactual", "2026-10");
    const acme = billingDocumentId("Acme", "2026-10");
    assert.equal(btg, "BTG_Pactual__2026-10");
    assert.equal(acme, "Acme__2026-10");
    assert.notEqual(btg, acme);
    assert.notEqual(acme, "2026-10");
  });

  it("só a BTG ainda acha a competência antiga pelo mês", () => {
    assert.equal(legacyBillingDocumentId("BTG Pactual", "2026-10"), "2026-10");
    assert.equal(legacyBillingDocumentId("Acme", "2026-10"), null);
  });

  it("congela o mês fechado uma vez e não mexe na foto que já existe", () => {
    assert.equal(shouldFreezeCompetencia("", true), true);
    assert.equal(shouldFreezeCompetencia("frozen", true), false);
    assert.equal(shouldFreezeCompetencia("replace", true), false);
    assert.equal(shouldFreezeCompetencia("baseline", true), false);
    assert.equal(shouldFreezeCompetencia("", false), false);
  });

  it("cliente só fatura o próprio código; a equipe usa o cliente pedido", () => {
    assert.equal(
      billingCustomerCode({ role: "cliente", customer_code: "Acme" }, "BTG Pactual"),
      "Acme",
    );
    assert.equal(
      billingCustomerCode({ role: "financeiro" }, "Acme"),
      "Acme",
    );
    assert.equal(
      billingCustomerCode({ role: "financeiro" }),
      "BTG Pactual",
    );
    assert.throws(
      () => billingCustomerCode({ role: "cliente" }),
      /Cliente sem código/,
    );
  });

  it("a produção focada na armazenagem recebe no WMS; homologação mantém o Financeiro", () => {
    assert.deepEqual(
      ["dute-homolog", "dute-prod", "dute-btg", "demo-dute-operations", undefined].map(billingPaidInFinanceiro),
      [true, false, false, false, false],
    );
  });
});

describe("o lado de cada movimento na cobrança", () => {
  const semFoto = { snapshot: false };
  const comFoto = { snapshot: true };

  it("o recebimento é entrada e a expedição é saída, com ou sem a foto", () => {
    for (const foto of [semFoto, comFoto]) {
      assert.equal(billingMovementDirection({ source: "wms_receiving", sinal: 1 }, foto), "incoming");
      assert.equal(billingMovementDirection({ source: " WMS_Shipping ", sinal: -1 }, foto), "outgoing");
    }
  });

  it("o que o armazém faz por dentro não se cobra, nem sem a foto", () => {
    // As origens que o createMovement grava (domain/operations.ts), fora o recebimento e a expedição.
    const internas = [
      "functions_opening_inventory",
      "functions_opening_inventory_reversal",
      "functions_opening_inventory_transfer",
      "functions_cycle_count",
      "functions_manual_inventory",
      "functions_return_disposition",
      "wms_putaway",
      // O separado do pedido cancelado volta para a EXPEDICAO (pergunta 59).
      "wms_order_cancel",
    ];
    for (const source of internas) {
      for (const [sinal, tipo] of [[1, "ENTRADA"], [-1, "SAIDA"]] as const) {
        assert.equal(billingMovementDirection({ source, sinal, tipo_mov: tipo }, semFoto), null, source);
      }
    }
  });

  it("sem a foto, o legado sem origem conta pelo sinal e, sem sinal, pelo tipo, uma vez só", () => {
    assert.equal(billingMovementDirection({ sinal: 1 }, semFoto), "incoming");
    assert.equal(billingMovementDirection({ sign: -1 }, semFoto), "outgoing");
    assert.equal(billingMovementDirection({ tipo_mov: "entrada" }, semFoto), "incoming");
    assert.equal(billingMovementDirection({ tipo_mov: "SAIDA" }, semFoto), "outgoing");
    // Sinal e tipo que discordam contavam dos dois lados (achado 28 da auditoria de 24/07).
    assert.equal(billingMovementDirection({ sinal: 1, tipo_mov: "SAIDA" }, semFoto), "incoming");
    assert.equal(billingMovementDirection({ sinal: -1, tipo_mov: "ENTRADA" }, semFoto), "outgoing");
    assert.equal(billingMovementDirection({ sinal: 0 }, semFoto), null);
    assert.equal(billingMovementDirection({}, semFoto), null);
  });

  it("com a foto, o legado sem origem já está nela e não conta", () => {
    assert.equal(billingMovementDirection({ sinal: 1, tipo_mov: "ENTRADA" }, comFoto), null);
    assert.equal(billingMovementDirection({ sinal: -1, tipo_mov: "SAIDA" }, comFoto), null);
  });
});


it("aplica só as fontes vigentes do cliente e conserva o cálculo dos cadastros legados", () => {
  const config = {operational_policy: {sources: ["inventario_pecas"], vigente_de:"2026-09", vigente_ate:"2026-10", insured_stock_ids:["store"]}};
  const inside = billingPolicyFrom(config, "2026-09");
  assert.deepEqual(inside, { sources: ["inventario_pecas"], insured_stock_ids: ["store"] });
  assert.equal(effectiveBillingSource("inventario_pecas", true, inside), "inventario_pecas");
  assert.equal(effectiveBillingSource("abastecimento_rj", true, inside), null);
  const outside = billingPolicyFrom(config, "2026-11");
  assert.equal(outside, null);
  assert.equal(effectiveBillingSource("inventario_pecas", true, outside), null);
  assert.equal(effectiveBillingSource("mov_entrada_pecas", false, null), "mov_entrada_pecas");
});

it("trocar a taxa ou o peso conserva fontes herdadas; desmarcar e depois religar opta pela apuração nova", () => {
  const config = {supply_activation:{effective_month:"2026-04", previous_policy:null, lines:[], inherited_sources:["ad_valorem","mov_entrada_pecas"]}};
  assert.equal(inheritedSourcesAfterPolicyEdit(config, ["ad_valorem","mov_entrada_pecas","abastecimento_rj"]), null);
  assert.deepEqual(inheritedSourcesAfterPolicyEdit(config, ["ad_valorem","abastecimento_rj"]), ["ad_valorem"]);
  const edited = {supply_activation:{...config.supply_activation,inherited_sources:["ad_valorem"]}};
  assert.equal(inheritedSourcesAfterPolicyEdit(edited, ["ad_valorem","mov_entrada_pecas","abastecimento_rj"]), null);
  assert.deepEqual(inheritedSourcesAfterPolicyEdit(edited, []), []);
  assert.equal(inheritedSourcesAfterPolicyEdit({}, ["ad_valorem"]), null);
  assert.throws(() => billingPolicyFrom({supply_activation:{...config.supply_activation,effective_month:"2026-99"}}, "2026-03"));
});
