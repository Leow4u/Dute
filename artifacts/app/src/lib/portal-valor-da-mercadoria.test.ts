// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A callable calcula o valor de cada linha autorizada. O portal soma os
 * valores do estoque selecionado sem consultar o catálogo de preços.
 */

vi.mock("./firebase", () => ({
  firestore: { falso: true },
  firebaseAuth: { currentUser: { uid: "cliente-1", email: "c@example.com", displayName: "Cliente" } },
}));

vi.mock("./functions-api", () => ({
  callFunctionsApi: async (path: string, method: string, init?: RequestInit) => {
    if (path !== "/api/client/stock-data" || method !== "POST") return null;
    expect(JSON.parse(String(init?.body))).toEqual({ stock_id: "loja" });
    return Response.json({
      inventory: [
        { customer_code: "ACME", stock_id: "loja", sku_code: "ACME-000001", qty_on_hand: 4, unit_cost: 25, total_cost: 100 },
        { customer_code: "ACME", stock_id: "loja", sku_code: "ACME-000002", qty_on_hand: 2, total_cost: 90 },
      ],
      orders: [], requests: [], documents: [],
    });
  },
}));

vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof import("firebase/firestore")>()),
  collection: (_db: unknown, nome: string) => ({ nome }),
  doc: (_db: unknown, nome: string, id: string) => ({ nome, id }),
  query: (alvo: { nome: string }) => alvo,
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  getDoc: async () => ({ exists: () => true, id: "cliente-1", data: () => ({ role: "cliente", customer_code: "ACME" }) }),
  getDocs: async (alvo: { nome: string }) => {
    expect(["client_inventory", "catalog_prices"]).not.toContain(alvo.nome);
    const docs = alvo.nome === "client_profiles" ? [{ id: "ACME", data: () => ({ customer_code: "ACME", modules: ["wms"] }) }] : [];
    return { docs, empty: docs.length === 0, size: docs.length };
  },
}));

import { installCloudApi } from "./cloud-api";

beforeAll(() => {
  installCloudApi();
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe("o valor da mercadoria no portal", () => {
  it("soma os valores dos itens publicados para o estoque solicitado", async () => {
    const resposta = await fetch("/api/client/overview?stock_id=loja");
    expect(resposta.status).toBe(200);
    const corpo = (await resposta.json()) as { inventory: { inventory_value: number } };
    expect(corpo.inventory.inventory_value).toBe(4 * 25 + 90);
  });
});
