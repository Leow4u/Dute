import { describe, expect, it } from "vitest";
import { hojeNoPortal, problemaDaChegadaDoAviso } from "@workspace/dominio";
import { dataAoLadoQuandoAnoCompletado, dataParaExibir, lerDataDigitada, prazoDoPedidoEmIso, problemaDaData, problemaDoPrazoDoPedido } from "./data-do-campo";

describe("data do portal", () => {
  it("aceita digitação e colagem com e sem barras, limitando o ano a quatro dígitos", () => {
    for (const entrada of ["29022028", "29/02/2028", "29/02/20289", "2028-02-29"]) {
      const valor = lerDataDigitada(entrada);
      expect(valor).toBe("2028-02-29");
      expect(dataParaExibir(valor)).toBe("29/02/2028");
    }
  });

  it("aceita dia com um dígito, ano de dois dígitos e separadores, e recusa 31/02", () => {
    expect(lerDataDigitada("8/12/26")).toBe("2026-12-08");
    expect(lerDataDigitada("08122026")).toBe("2026-12-08");
    expect(lerDataDigitada("08-12-2026")).toBe("2026-12-08");
    expect(lerDataDigitada("08.12.2026")).toBe("2026-12-08");
    expect(lerDataDigitada("08 12 2026")).toBe("2026-12-08");
    expect(dataParaExibir(lerDataDigitada("8/12/26"))).toBe("08/12/2026");
    expect(lerDataDigitada("31/02/26")).toBe("31/02/2026");
    expect(problemaDaData("31/02/2026")).toBeTruthy();
    expect(lerDataDigitada("08/12/20261")).toBe("2026-12-08");
    expect(lerDataDigitada("8/1")).toBe("8/1");
  });

  it("sem ano, usa o ano corrente ou o seguinte se o dia já passou", () => {
    const antes = new Date("2026-12-01T15:00:00.000Z");
    const depois = new Date("2026-12-20T15:00:00.000Z");
    expect(lerDataDigitada("08/12", { completarSemAno: true, agora: antes })).toBe("2026-12-08");
    expect(lerDataDigitada("08/12", { completarSemAno: true, agora: depois })).toBe("2027-12-08");
    expect(dataAoLadoQuandoAnoCompletado("08/12", { agora: depois })).toBe("08/12/2027");
    expect(dataAoLadoQuandoAnoCompletado("08/12/2027", { agora: depois })).toBeNull();
    expect(lerDataDigitada("08/12")).toBe("08/12");
  });

  it("mantém dias incompletos e impossíveis editáveis, sem os normalizar para outro mês", () => {
    for (const entrada of ["31/04/2028", "29/02/2027", "31/12/2"]) {
      const valor = lerDataDigitada(entrada);
      expect(dataParaExibir(valor)).toBe(entrada);
      expect(problemaDaData(valor)).toBeTruthy();
    }
    expect(problemaDaData("")).toBeUndefined();
    expect(lerDataDigitada("2027-02-29")).toBe("29/02/2027");
  });

  it("o prazo de um carrinho já guardado e o digitado agora valem na hora de São Paulo", () => {
    const limite = new Date("2028-03-02T13:00:00Z");
    expect(prazoDoPedidoEmIso("2028-03-02T10:00")).toBe(limite.toISOString());
    expect(problemaDoPrazoDoPedido("2028-03-02T10:00", limite)).toBeNull();
    expect(problemaDoPrazoDoPedido("2028-03-02T09:59", limite)).toContain("já passou");
    for (const incompleto of ["02/03/2T10:00", "2028-03-02T", "2028-02-30T10:00"]) {
      expect(prazoDoPedidoEmIso(incompleto)).toBeUndefined();
      expect(problemaDoPrazoDoPedido(incompleto, limite)).toContain("válidos");
    }
  });

  it("a chegada de hoje continua válida até a meia-noite de São Paulo", () => {
    const hoje = hojeNoPortal(new Date("2028-04-02T01:30:00.000Z"));
    expect(hoje).toBe("2028-04-01");
    expect(problemaDaChegadaDoAviso("2028-04-01T03:00:00.000Z", hoje)).toBeUndefined();
    expect(problemaDaChegadaDoAviso("2028-04-01T02:59:59.999Z", hoje)).toBeTruthy();
    expect(problemaDaChegadaDoAviso("2028-04-31T12:00:00-03:00", hoje)).toBeTruthy();
  });
});
