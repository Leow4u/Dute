import { describe, expect, it } from "vitest";
import {
  formularioDaTarifa,
  novaFaixaDeFrete,
  tarifaDoFormulario,
  type TarifaDeFrete,
} from "./tarifas-de-frete";

const exemplo: TarifaDeFrete = {
  id: "tarifa-teste",
  name: "Frete fracionado de demonstração",
  stock_id: "mostruario",
  purpose: "online",
  destination_state: "ES",
  postal_from: "01000001",
  postal_to: "01999999",
  valid_from: "2026-10-01",
  valid_until: "2026-10-31",
  basis: "weight_kg",
  bands: [
    { up_to: 3.5, flat_cents: 1123, unit_cents: 127 },
    { up_to: null, flat_cents: 0, unit_cents: 213 },
  ],
};

describe("tarifas de frete por cliente", () => {
  it("preserva os centavos, intervalos, CEPs com zero inicial e escopo ao editar", () => {
    const form = formularioDaTarifa("2026-10-10", exemplo);
    expect(form.faixas[0]).toMatchObject({
      ate: "3,5",
      fixo: "11,23",
      unitario: "1,27",
    });
    form.cepAte = "01999-999";
    expect(tarifaDoFormulario(form)).toEqual(exemplo);
  });

  it("distingue tarifa gratuita de valor não preenchido e salva fixo por pedido", () => {
    const form = formularioDaTarifa("2026-10-10");
    form.nome = "Teste por pedido";
    expect(() => tarifaDoFormulario(form)).toThrow(/Informe o valor/);
    form.faixas[0].fixo = "0";
    expect(tarifaDoFormulario(form)).toMatchObject({
      stock_id: null,
      postal_from: null,
      valid_until: null,
      basis: "fixed",
      bands: [{ up_to: null, flat_cents: 0, unit_cents: 0 }],
    });
  });

  it.each(["length_cm", "volume_m3"] as const)(
    "conserva a unidade da base %s e os limites decimais",
    (basis) => {
      const form = formularioDaTarifa("2026-10-10", { ...exemplo, basis });
      form.faixas[0].ate = "0,075";
      expect(tarifaDoFormulario(form)).toMatchObject({
        basis,
        bands: [
          { up_to: 0.075, flat_cents: 1123, unit_cents: 127 },
          exemplo.bands[1],
        ],
      });
    },
  );

  it("rejeita faixas abertas no meio, limites fora de ordem, CEP incompleto e vigência invertida", () => {
    const form = formularioDaTarifa("2026-10-10", exemplo);
    form.faixas.push(novaFaixaDeFrete());
    expect(() => tarifaDoFormulario(form)).toThrow(/última faixa/);
    form.faixas[1].ate = "1";
    expect(() => tarifaDoFormulario(form)).toThrow(/maior que o anterior/);
    form.cepDe = "010";
    expect(() => tarifaDoFormulario(form)).toThrow(/dois CEPs/);
    form.fim = "2026-09-30";
    expect(() => tarifaDoFormulario(form)).toThrow(/vigência/);
  });
});
