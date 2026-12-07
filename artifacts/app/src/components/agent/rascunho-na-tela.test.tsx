// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { takeDraft, type OrderDraft, type ShipmentDraft } from "@/lib/agent-draft";

/**
 * O cartão do Agent Dute levado à tela ("Abrir no Estoque", "Abrir na tela
 * Envios") vai com a mensagem dele: o envio pela tela fica ligado ao cartão,
 * e a mesma mensagem nunca vira dois pedidos. Antes, o rascunho ia sem ela,
 * e o cartão continuava oferecendo o próprio envio.
 */

const account = vi.hoisted(() => ({
  stock: { id: "store", name: "STORE" } as { id: string; name: string } | null,
  inventory: { items: [{ sku_code: "BTG-000101", qty_available: 12 }] } as { items: Record<string, unknown>[] } | undefined,
}));
vi.mock("@/lib/portal/stock-context", () => ({ usePortalStock: () => ({ stock: account.stock }) }));
vi.mock("@/pages/client/shared", async (original) => ({
  ...(await original<typeof import("@/pages/client/shared")>()),
  useClientOverview: () => ({ data: account.inventory ? { inventory: account.inventory } : undefined, isLoading: !account.inventory, isError: false }),
}));

import { OrderDraftCard } from "./order-draft-card";
import { ShipmentDraftCard } from "./shipment-draft-card";

const PEDIDO: OrderDraft = {
  tipo: "pedido",
  destino: "Agência Faria Lima",
  linhas: [{ sku_code: "BTG-000101", codigo: "A.01.0805.002.PP", nome: "Polo PP", quantidade: 10, disponivel: 12 }],
  pendencias: [],
};

const AVISO: ShipmentDraft = {
  tipo: "envio",
  fornecedor: "Malharia Sul",
  linhas: [{ codigo: "A.01.0805.002.PP", nome: "Polo PP", quantidade: 50, situacao: "no_estoque" }],
};

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;

async function mostrar(cartao: React.ReactNode) {
  await act(async () =>
    raiz!.render(
      <QueryClientProvider client={new QueryClient()}>
        <Router ssrPath="/portal/agente">{cartao}</Router>
      </QueryClientProvider>,
    ),
  );
}

async function digitar(seletor: string, valor: string) {
  const campo = container!.querySelector<HTMLInputElement>(seletor)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clicar(texto: string) {
  const botao = [...container!.querySelectorAll("button")].find((item) => item.textContent?.trim() === texto);
  if (!botao) throw new Error(`Sem o botão ${texto}`);
  await act(async () => botao.click());
}

function rascunhoGuardado() {
  return JSON.parse(window.sessionStorage.getItem("dute.agent-draft") ?? "null") as Record<string, unknown> | null;
}

beforeEach(() => {
  account.stock = { id: "store", name: "STORE" };
  account.inventory = { items: [{ sku_code: "BTG-000101", qty_available: 12 }] };
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  container?.remove();
  raiz = null;
  container = null;
});

describe("o cartão do agente levado à tela", () => {
  it("mantém ambas as ações bloqueadas sem os SKUs no estoque e oculta o cartão sem acesso", async () => {
    const actions = () => [...container!.querySelectorAll("button")].filter(button =>
      button.textContent?.includes("Enviar pedido") || button.textContent?.includes("Abrir no Estoque para adicionar itens")
    );
    for (const inventory of [undefined, { items: [] }]) {
      account.inventory = inventory;
      await mostrar(<OrderDraftCard draft={PEDIDO} messageId="msg_agent_1" />);
      expect(actions()).toHaveLength(2);
      expect(actions().every(button => button.disabled || button.getAttribute("aria-disabled") === "true")).toBe(true);
    }
    account.stock = null;
    await mostrar(<OrderDraftCard draft={PEDIDO} messageId="msg_agent_1" />);
    expect(container!.textContent).toBe("");
  });

  it('"Abrir no Estoque" leva a mensagem do cartão no rascunho', async () => {
    await mostrar(<OrderDraftCard draft={PEDIDO} messageId="msg_agent_1" />);
    await clicar("Abrir no Estoque para adicionar itens");
    expect(rascunhoGuardado()).toMatchObject({ tipo: "pedido", mensagem: "msg_agent_1", destino: "Agência Faria Lima" });
  });

  it('"Abrir na tela Envios" leva a mensagem do cartão no rascunho', async () => {
    await mostrar(<ShipmentDraftCard draft={AVISO} messageId="msg_agent_2" />);
    await digitar('input[placeholder="dd/mm/aaaa"]', "02032028");
    await digitar('input[aria-label="Quantidade do item 1"]', "1.200");
    await clicar("Abrir na tela Envios");
    expect(takeDraft("envio")).toMatchObject({
      tipo: "envio", mensagem: "msg_agent_2", fornecedor: "Malharia Sul", chegada: "2028-03-02",
      linhas: [{ quantidadeDigitada: "1.200", quantidade: 1200 }],
    });
  });
});
