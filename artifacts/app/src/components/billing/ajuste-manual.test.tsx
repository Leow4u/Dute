// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { textosForaDaLista } from "@/test/textos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { centavosComSinal, centavosDoTexto, textoDoValor } from "@/lib/wms/ajuste-manual";
import { AjusteManual } from "./ajuste-manual";

vi.mock("@/lib/wms/ajuste-manual", async (original) => ({
  ...(await original<typeof import("@/lib/wms/ajuste-manual")>()),
  salvarAjustesManuais: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.body.innerHTML = "";
});

it("o valor digitado vira centavos com o sinal do tipo", () => {
  expect(centavosDoTexto("150,00")).toBe(15000);
  expect(centavosDoTexto("1.250,5")).toBe(125050);
  expect(centavosDoTexto("R$ 345,23")).toBe(34523);
  expect(centavosDoTexto("0")).toBeNull();
  expect(centavosDoTexto("")).toBeNull();
  expect(centavosDoTexto("abc")).toBeNull();
  expect(centavosDoTexto("-10")).toBeNull();
  expect(centavosComSinal("345,23", "desconto")).toBe(-34523);
  expect(centavosComSinal("345,23", "acrescimo")).toBe(34523);
  expect(textoDoValor(-34523)).toBe("345,23");
});

it("mostra só rótulos, dados e ações, sem legenda, e passa no axe", async () => {
  const raiz = document.createElement("div");
  document.body.appendChild(raiz);
  await act(async () => {
    createRoot(raiz).render(
      <AjusteManual
        aberto
        ajustes={[{ id: "a1", description: "Crédito de outubro", cents: -34523 }]}
        totalCents={505948}
        competencia="2026-11"
        cliente="BTG_Pactual"
        versao="v1"
        aoFechar={() => {}}
        aoSalvar={() => {}}
      />,
    );
  });
  const html = document.body.innerHTML;
  expect(textosForaDaLista(html, [
    "Ajuste manual", "Desconto", "Acréscimo", "Crédito de outubro", "Editar", "Remover", "Tipo",
    "Valor (R$)", "Descrição", "Total da fatura", "Fechar", "Salvar ajuste", "Salvando…", "Conferir", "Close",
    /^[−+] R\$\s[\d.,]+$/, /^R\$\s[\d.,]+$/,
  ])).toEqual([]);
  expect(html).toContain("R$");
  expect(await violacoesDeAcessibilidade(html)).toEqual([]);
});
