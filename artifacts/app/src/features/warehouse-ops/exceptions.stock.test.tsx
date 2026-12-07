// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

import { functionRoute } from "@/lib/functions-api";
import { ReturnWorkspace } from "./exceptions";

const { fetchJson } = vi.hoisted(() => ({ fetchJson: vi.fn() }));
vi.mock("@/lib/warehouse-ops/model", async (original) => ({
  ...(await original<typeof import("@/lib/warehouse-ops/model")>()), fetchJson,
}));
vi.mock("@/lib/active-customer-context", () => ({ useActiveCustomer: () => ({ code: "BTG Pactual", active: { name: "BTG" } }) }));
vi.mock("@/lib/wms/customer-stocks", () => ({
  useCustomerStocks: () => ({ data: { stocks: [{ stock_id: "store", name: "STORE" }, { stock_id: "inst", name: "INSTITUCIONAL" }] } }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
let root: Root;
let container: HTMLDivElement;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  client.clear();
  vi.unstubAllGlobals();
});

function input() {
  return container.querySelector<HTMLInputElement>('input[aria-label="Código do cliente da linha 1"]')!;
}
async function typeCode(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function waitForText(value: string) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(container.textContent).toContain(value);
  });
}

it("busca, registra e mostra as devoluções no estoque escolhido, mesmo com o mesmo código do cliente", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const catalog = [
    { id: "SKU-S", sku_code: "SKU-S", cod_cliente: "COD-1", produto: "Sacola da loja" },
    { id: "SKU-I", stock_id: "inst", sku_code: "SKU-I", cod_cliente: "COD-1", produto: "Sacola institucional" },
  ];
  const pending = [
    { id: "r1-item", return_id: "r1", product_name: "Triagem da loja", status: "pending_disposition" },
    { id: "r2-item", return_id: "r2", stock_id: "inst", product_name: "Triagem institucional", status: "pending_disposition" },
  ];
  let submitted: Record<string, unknown> | undefined;
  fetchJson.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const callable = functionRoute(url, "POST")!;
      expect(callable.name).toBe("createReturnReceipt");
      submitted = await callable.payload(url, init);
      return { return_id: "r3", return_item_ids: ["r3-item"] };
    }
    const items = url.startsWith("/api/skus?") ? catalog : url.startsWith("/api/return-items?") ? pending : [];
    return { items, has_more: false };
  });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<QueryClientProvider client={client}><ReturnWorkspace /></QueryClientProvider>));
  await waitForText("Triagem da loja");
  await typeCode("COD-1");
  await waitForText("Sacola da loja");
  expect(container.textContent).not.toContain("Triagem institucional");

  const select = container.querySelector("select")!;
  await act(async () => {
    select.value = "inst";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waitForText("Triagem institucional");
  expect(container.textContent).not.toContain("Triagem da loja");
  expect(input().value).toBe("");
  await typeCode("SKU-S");
  expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')!.getAttribute("aria-disabled")).toBe("true");
  await typeCode("COD-1");
  await waitForText("Sacola institucional");
  expect(container.textContent).not.toContain("Sacola da loja");
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(submitted).toMatchObject({
    customer_code: "BTG Pactual", stock_id: "inst",
    items: [{ sku_code: "SKU-I", client_item_code: "COD-1", product_name: "Sacola institucional" }],
  });
});
