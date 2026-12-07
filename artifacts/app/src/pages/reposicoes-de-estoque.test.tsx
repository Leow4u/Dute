// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReposicoesDeEstoque from "./reposicoes-de-estoque";

const api = vi.hoisted(() => ({ get: vi.fn(), decide: vi.fn() }));
vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({ code: "TESTE" }),
}));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { publicMetadata: { role: "owner" } } }),
}));
vi.mock("@/lib/wms/customer-stocks", () => ({
  useCustomerStocks: () => ({
    data: {
      stocks: [
        { stock_id: "store", name: "Loja" },
        { stock_id: "inst", name: "Institucional" },
      ],
    },
  }),
  decideReplenishment: api.decide,
  setLocalDepotPolicy: vi.fn(),
}));
vi.mock("@/lib/portal/deposito-local", () => ({ getLocalDepot: api.get }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

let root: Root, client: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const div = document.createElement("div");
  document.body.append(div);
  root = createRoot(div);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
it("aprova a solicitação uma vez e encaminha à bancada real do pedido criado no estoque de origem", async () => {
  let status = "pending";
  api.get.mockImplementation(async (customer: string, stock: string) => ({
    enabled: true,
    stock_id: stock,
    stock_name: "Loja",
    items: [],
    replenishments: [
      {
        id: "REQ1",
        source: "manual",
        status,
        order_id: status === "approved" ? "ord 1" : null,
        items: [{ sku_code: "CAM", product_name: "Camisa", quantity: 2 }],
      },
    ],
  }));
  api.decide.mockImplementation(async () => {
    status = "approved";
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ReposicoesDeEstoque />
      </QueryClientProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  const button = (text: string) =>
    [...document.querySelectorAll("button")].find(
      (b) => b.textContent === text,
    )!;
  expect(api.get).toHaveBeenCalledWith("TESTE", "store");
  expect(document.querySelector('a[href*="/pedidos/separar"]')).toBeNull();
  await act(async () => button("Aprovar reposição").click());
  await act(async () => button("Confirmar").click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(api.decide).toHaveBeenCalledWith("REQ1", "approve", undefined);
  expect(
    document.querySelector('a[href="/pedidos/separar?pedido=ord%201"]'),
  ).not.toBeNull();
});
