import { describe, expect, it } from "vitest";
import { candidatosAAdocao, entradaDaAdocao, podeAdotar } from "./adocao";

describe("adoção de pedidos", () => {
  it("exige coordenação e uma edição enviada sem pedido", () => {
    const linha = { status: "enviado" as const, pedidoId: null };
    expect(podeAdotar(linha, "interno")).toBe(true);
    expect(podeAdotar(linha, "admin")).toBe(true);
    expect(podeAdotar(linha, "wms")).toBe(false);
    expect(podeAdotar({ ...linha, pedidoId: "creq_1" }, "admin")).toBe(false);
    expect(podeAdotar({ ...linha, status: "confirmado" }, "admin")).toBe(false);
  });

  it("distingue um total ausente de um total registrado como zero", () => {
    const pedido = { id: "creq_antiga", type: "retirada", request_number: "SOL-42" };
    expect(candidatosAAdocao([pedido])[0].texto).toBe("SOL-42");
    expect(candidatosAAdocao([{ ...pedido, items: [], quantity_total: 0 }])[0].texto).toBe("SOL-42 · 0 itens · 0 peças");
  });

  it("mostra as saídas disponíveis do cliente, da mais recente para a mais antiga", () => {
    const base = { id: "creq_42", request_number: "PED-0042", created_at: "2026-11-24T22:00:00Z", item_count: 100, quantity_total: 2000, status: "approved", type: "retirada" };
    const outra = { ...base, id: "creq_43", request_number: "PED-0043", created_at: "2026-11-25T20:00:00Z", status: "open", item_count: 1, quantity_total: 1 };
    expect(candidatosAAdocao([base, { ...base, event_edition_id: "ced_1" }, { ...base, status: "cancelled" }, { ...base, status: "rejected" }, { ...base, type: "entrada" }, outra])).toEqual([
      { request_id: "creq_43", texto: "PED-0043 · 25/11/2026 · 1 item · 1 peça · Aberta" },
      { request_id: "creq_42", texto: "PED-0042 · 24/11/2026 · 100 itens · 2.000 peças · Aprovada" },
    ]);
    expect(entradaDaAdocao({ editionId: "ced_1", requestId: "creq_42", chave: "adocao-1" })).toEqual({
      edition_id: "ced_1", request_id: "creq_42", idempotency_key: "adocao-1",
    });
  });
});
