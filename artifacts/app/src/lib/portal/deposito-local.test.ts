import { afterEach, describe, expect, it, vi } from "vitest";
import { functionRoute } from "@/lib/functions-api";
import {
  getLocalShopBalances,
  issuedSinceSnapshot,
  quantityInShop,
  shopQuantities,
  suggestedIssue,
  suggestedReplenishment,
  type LocalDepotItem,
} from "./deposito-local";

const polo: LocalDepotItem = {
  sku_code: "SKU-123",
  client_item_code: "POLO-M",
  product_name: "Polo azul",
  central_available: 100,
  local_on_hand: 3,
  awaiting_qty: 2,
  in_transit_qty: 1,
  minimum_stock: 8,
  target_stock: 16,
  shop_minimum_stock: 7,
  shop_target_stock: 10,
};
afterEach(() => vi.unstubAllGlobals());

describe("movimentação do depósito local no portal", () => {
  it("sugere o que falta depois das aprovadas e das peças em trânsito; sem política, permite apenas o pedido manual", () => {
    expect(suggestedReplenishment(polo)).toBe(10);
    expect(suggestedReplenishment({ ...polo, awaiting_qty: 4 })).toBe(0);
    expect(suggestedReplenishment({ ...polo, minimum_stock: null })).toBe(0);
    expect(suggestedReplenishment({ ...polo, target_stock: null })).toBe(0);
  });
  it("consulta o Bling por GET com o cliente e estoque do usuário, sem rota de gravação", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            status: "unavailable",
            last_read_at: null,
            items: [],
          }),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    await getLocalShopBalances("BTG", "store");
    const [url, init] = fetch.mock.calls[0];
    expect(init.method).toBe("GET");
    const route = functionRoute(url, "GET")!;
    expect(route.name).toBe("getLocalShopBalances");
    expect(await route.payload(url, init)).toEqual({
      customer_code: "BTG",
      stock_id: "store",
    });
    expect(functionRoute(url, "POST")).toBeNull();
  });
  it("preserva a quantidade externa em zero e distingue um SKU ausente; o código comercial tem preferência", () => {
    const quantities = shopQuantities({
      status: "current",
      last_read_at: "2026-12-05T12:00:00Z",
      items: [
        { sku_code: "POLO-M", quantity: 0 },
        { sku_code: "SKU-123", quantity: 8 },
      ],
    });
    expect(quantityInShop(polo, quantities)).toBe(0);
    expect(
      quantityInShop({ ...polo, client_item_code: null }, quantities),
    ).toBe(8);
    expect(
      quantityInShop(
        { ...polo, sku_code: "outro", client_item_code: "não lido" },
        quantities,
      ),
    ).toBeNull();
  });
  it("uma saída local já encaminhada impede repetir a sugestão sem alterar o saldo externo", () => {
    const lastRead = "2026-12-05T14:00:00Z";
    const sent = issuedSinceSnapshot(
      [
        {
          id: "antiga",
          created_at: "2026-12-05T13:59:59Z",
          items: [{ sku_code: "SKU-123", quantity: 7 }],
        },
        {
          id: "nova",
          created_at: "2026-12-05T14:01:00Z",
          items: [{ sku_code: "SKU-123", quantity: 1 }],
        },
      ],
      lastRead,
    );
    expect(sent.get("SKU-123")).toBe(1);
    expect(suggestedIssue(polo, 6, 0)).toBe(3);
    expect(suggestedIssue(polo, 6, sent.get("SKU-123")!)).toBe(0);
    expect(suggestedIssue(polo, null, 0)).toBe(0);
  });
});
