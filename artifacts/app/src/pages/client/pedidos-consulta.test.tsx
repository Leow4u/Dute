// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ClientePedidos } from "./pedidos";

const store = { id: "store", name: "STORE" };
const institucional = { id: "inst", name: "INSTITUCIONAL" };
const scope = { accessKey: "ana-store-inst", stocks: [store, institucional], stock: store };
vi.mock("@/lib/portal/stock-context", () => ({ usePortalStock: () => scope }));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { uid: scope.accessKey } }) }));

afterEach(() => vi.unstubAllGlobals());

it("abre Pedidos sem consultar o catálogo e lê os comprovantes por pedido e acesso", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const chamadas: Array<{ view: string; request_id?: string }> = [];
  const pendentes = new Map<string, (resposta: Response) => void>();
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("/api/client/stock-data");
    expect(init.method).toBe("POST");
    const consulta = JSON.parse(String(init.body));
    chamadas.push(consulta);
    if (consulta.view === "orders") {
      const requests = [
        { id: "a", request_number: "PED-0001", type: "retirada", status: "open" },
        { id: "b", request_number: "PED-0002", stock_id: "inst", type: "retirada", status: "approved" },
      ].filter(p => scope.stocks.some(stock => stock.id === (p.stock_id || "store")));
      return Response.json({ customer_code: "teste", orders: [], requests });
    }
    if (consulta.view === "order_documents") {
      return new Promise<Response>(resolve => pendentes.set(consulta.request_id, resolve));
    }
    if (consulta.view === "freight") return Response.json({ freight: null });
    throw new Error("Consulta inesperada");
  }));
  const render = () => act(async () => root.render(<QueryClientProvider client={client}><ClientePedidos /></QueryClientProvider>));
  const botao = (texto: string) => [...container.querySelectorAll("button")].find(el => el.textContent?.includes(texto))!;
  const esperarTexto = async (texto: string) => vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(container.textContent).toContain(texto);
  });
  const responder = (id: string, title: string) => act(async () => {
    pendentes.get(id)!(Response.json({ documents: [{ id, document_type: "comprovante_entrega", title }] }));
  });
  try {
    await render();
    await esperarTexto("PED-0001");
    expect(container.textContent).toContain("PED-0002");
    expect(chamadas).toEqual([{ view: "orders" }]);
    await act(async () => botao("PED-0001").click());
    expect(container.textContent).toContain("Estoque de origem: STORE");
    expect(chamadas).toContainEqual({ view: "order_documents", request_id: "a" });
    await act(async () => botao("Pedidos").click());
    await act(async () => botao("PED-0002").click());
    expect(chamadas).toContainEqual({ view: "order_documents", request_id: "b" });
    expect(chamadas).toContainEqual({ view: "freight", request_id: "b" });
    await responder("a", "Recibo exclusivo do primeiro pedido");
    await responder("b", "Recibo do segundo pedido");
    await esperarTexto("Recibo do segundo pedido");
    expect(container.textContent).not.toContain("Recibo exclusivo do primeiro pedido");
    scope.accessKey = "outro-usuario-store";
    scope.stocks = [store];
    await render();
    await esperarTexto("PED-0001");
    expect(chamadas.filter(c => c.view === "orders")).toHaveLength(2);
    expect(container.textContent).not.toMatch(/PED-0002|Recibo do segundo pedido/);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
