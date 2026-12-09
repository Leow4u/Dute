// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { SkuModal } from "./skus";

vi.mock("@/features/warehouse-ops/opening-inventory-status", () => ({
  useOpeningInventorySession: () => ({ data: { status: "completed" } }),
}));

it("a edição apresenta os dois códigos originais como somente leitura e permite editar o nome", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const client = new QueryClient();
  const sku = { id: 1, cod_btg: "DEMO-1", cod_cliente: "CAD-M", produto: "Caderno" };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><SkuModal sku={sku} /></QueryClientProvider>));
    await act(async () => container.querySelector("button")!.click());
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector<HTMLInputElement>("#cod_btg")).toMatchObject({ value: sku.cod_btg, readOnly: true });
    expect(dialog.querySelector<HTMLInputElement>("#cod_cliente")).toMatchObject({ value: sku.cod_cliente, readOnly: true });
    expect(dialog.querySelector<HTMLInputElement>("#produto")).toMatchObject({ value: sku.produto, readOnly: false });
  } finally {
    act(() => root.unmount());
    container.remove();
    client.clear();
    vi.unstubAllGlobals();
  }
});
