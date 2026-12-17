import { describe, expect, it } from "vitest";

import { regrasDaSenha, senhaPronta } from "./senha-do-convite";
import { conviteEncerrado, destinoDoConvite, primeiroNome } from "./convite";
import { validadeDoConvite } from "./validade-do-convite";

describe("senha do convite", () => {
  it("fica pronta com 8 caracteres, maiúscula, número e a confirmação igual", () => {
    expect(senhaPronta("Exemplo2026", "Exemplo2026")).toBe(true);
    expect(regrasDaSenha("exemplo", "exemplo")).toMatchObject({ tamanho: false, maiuscula: false, numero: false });
    expect(regrasDaSenha("Exemplo2026", "Outra2026").confirma).toBe(false);
    expect(senhaPronta("Exemplo2026", "exemplo2026")).toBe(false);
  });
});

describe("destino e convite encerrado", () => {
  it("cliente vai ao portal e a equipe a Pedidos", () => {
    expect(destinoDoConvite({ role: "cliente", cliente: "DEMO-BTG" }).href).toBe("/portal");
    expect(destinoDoConvite({ role: "cliente", cliente: "DEMO-BTG" }).rotulo).toBe("Ir para o portal DEMO-BTG");
    expect(destinoDoConvite({ role: "wms", cliente: null })).toMatchObject({ href: "/pedidos", rotulo: "Ir para Pedidos" });
    expect(primeiroNome("Maria Exemplo", "maria@demo.test")).toBe("Maria");
    expect(primeiroNome("", "maria@demo.test")).toBe("Maria");
  });

  it("lê vencido, usado e cancelado, e ignora o pendente", () => {
    const token = "a".repeat(32);
    expect(conviteEncerrado(token, { email: "Ana@Demo.test", status: "expired", customer_name: "DEMO-BTG", expires_at: "2026-12-15T21:10:00.000Z" })).toMatchObject({
      email: "ana@demo.test",
      status: "expired",
      cliente: "DEMO-BTG",
    });
    expect(conviteEncerrado(token, { email: "ana@demo.test", status: "pending" })).toBeNull();
  });
});

describe("validade na lista de quem administra", () => {
  const agora = new Date("2026-12-16T12:00:00.000Z");

  it("diz as horas que faltam, o vencido e o pedido de novo convite", () => {
    expect(validadeDoConvite({ expires_at: "2026-12-19T08:00:00.000Z" }, agora).rotulo).toBe("Enviado · vence em 68 h");
    expect(validadeDoConvite({ expires_at: "2026-12-16T16:00:00.000Z" }, agora).tom).toBe("aviso");
    expect(validadeDoConvite({ expires_at: "2026-12-14T12:00:00.000Z" }, agora).rotulo).toBe("Vencido há 2 dias");
    expect(validadeDoConvite({ renewal_requested: true, renewal_requested_at: "2026-12-16T12:42:00.000Z" }, agora).rotulo).toBe("Novo convite solicitado");
    expect(validadeDoConvite({}, agora)).toMatchObject({ tom: "antigo", rotulo: "Convite antigo" });
  });
});
