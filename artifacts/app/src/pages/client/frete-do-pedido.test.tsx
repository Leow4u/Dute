// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FreteDoPedido } from "./frete-do-pedido";

const state = vi.hoisted(() => ({
  uid: "loja",
  stock: "store",
  query: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: state.uid } }),
}));
vi.mock("@/lib/portal/stock-context", () => ({
  usePortalStock: () => ({
    stock: { id: state.stock },
    accessKey: state.uid + state.stock,
  }),
}));
vi.mock("./shared", () => ({ fetchJson: state.query }));
let node: HTMLDivElement, root: Root, client: QueryClient;
beforeEach(() => {
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  state.uid = "loja";
  state.stock = "store";
  state.query.mockReset();
});
afterEach(async () => {
  await act(() => root.unmount());
  client.clear();
  node.remove();
});
async function render() {
  await act(() =>
    root.render(
      <QueryClientProvider client={client}>
        <FreteDoPedido id="pedido-demo" />
      </QueryClientProvider>,
    ),
  );
  await act(() => new Promise((r) => setTimeout(r, 50)));
}
it("mostra o frete publicado e o valor contratual; ao trocar de acesso a cobrança da outra conta desaparece", async () => {
  state.query.mockResolvedValueOnce({
    freight: {
      mode: "carrier",
      status: "shipped",
      carrier: "Frota DEMO",
      tracking_code: "REF-001",
      customer_charge_cents: 1500,
      actual_cost_cents: 9900,
    },
  });
  await render();
  expect(node.textContent).toContain("Frota DEMO");
  expect(node.textContent).toContain("Expedido");
  expect(node.textContent).toContain("REF-001");
  expect(node.textContent).toMatch(/15,00/);
  expect(node.textContent).not.toMatch(/99,00|Custo/i);
  expect(JSON.parse(state.query.mock.calls[0][1].body)).toEqual({
    view: "freight",
    stock_id: "store",
    request_id: "pedido-demo",
  });
  state.uid = "eventos";
  state.stock = "institucional";
  state.query.mockResolvedValueOnce({
    freight: {
      mode: "pickup",
      status: "pending",
      carrier: null,
      tracking_code: null,
    },
  });
  await render();
  expect(node.textContent).toContain("Retirada");
  expect(node.textContent).not.toMatch(/15,00|Frota DEMO|Valor do frete/);
});
