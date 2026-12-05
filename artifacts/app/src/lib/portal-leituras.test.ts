// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O contrato decide quais dados o portal solicita. O armazém consulta a
 * callable com ACL por estoque, e as faturas usam a projeção do cliente.
 */

const estado = vi.hoisted(() => ({
  lidas: [] as string[],
  modules: undefined as unknown,
  chamadas: [] as Array<Record<string, unknown>>,
}));

vi.mock("./firebase", () => ({
  firestore: { falso: true },
  firebaseAuth: { currentUser: { uid: "cliente-1", email: "c@example.com", displayName: "Cliente" } },
}));

vi.mock("./functions-api", () => ({
  callFunctionsApi: async (path: string, method: string, init?: RequestInit) => {
    if (path !== "/api/client/stock-data" || method !== "POST") return null;
    estado.chamadas.push(JSON.parse(String(init?.body)));
    return Response.json({ inventory: [], orders: [], requests: [], documents: [] });
  },
}));

vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof import("firebase/firestore")>()),
  collection: (_db: unknown, nome: string) => ({ nome }),
  doc: (_db: unknown, nome: string, id: string) => ({ nome, id }),
  query: (alvo: { nome: string }) => alvo,
  where: () => ({}),
  and: (...clauses: unknown[]) => ({ and: clauses }),
  or: (...clauses: unknown[]) => ({ or: clauses }),
  orderBy: () => ({}),
  limit: () => ({}),
  getDoc: async () => ({ exists: () => true, id: "cliente-1", data: () => ({ role: "cliente", customer_code: "ACME" }) }),
  getDocs: async (alvo: { nome: string }) => {
    estado.lidas.push(alvo.nome);
    const docs =
      alvo.nome === "client_profiles" && estado.modules !== null
        ? [{ id: "ACME", data: () => ({ customer_code: "ACME", modules: estado.modules }) }]
        : [];
    return { docs, empty: docs.length === 0, size: docs.length };
  },
}));

import { installCloudApi } from "./cloud-api";

const PROJECOES = ["client_inventory", "client_order_tracking", "client_request_status", "client_invoices", "client_documents", "catalog_prices"];

beforeAll(() => {
  installCloudApi();
});

afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  estado.lidas.length = 0;
  estado.chamadas.length = 0;
});

async function projecoesLidas(modules: unknown) {
  estado.modules = modules;
  const resposta = await fetch("/api/client/overview");
  expect(resposta.status).toBe(200);
  return PROJECOES.filter((nome) => estado.lidas.includes(nome));
}

describe("o portal lê só o que o contrato abre", () => {
  it("só com a Operação: nenhuma projeção do armazém nem fatura", async () => {
    expect(await projecoesLidas(["operacao"])).toEqual([]);
    expect(estado.lidas).toEqual(["client_profiles"]);
    expect(estado.chamadas).toEqual([]);
  });

  it("armazenagem sem financeiro: o armazém, sem as faturas", async () => {
    expect(await projecoesLidas(["wms", "operacao"])).toEqual([]);
    expect(estado.chamadas).toEqual([{}]);
  });

  it("só o financeiro: as faturas", async () => {
    expect(await projecoesLidas(["financeiro"])).toEqual(["client_invoices"]);
    expect(estado.chamadas).toEqual([]);
  });

  it("sem o campo no perfil, o padrão da BTG: armazenagem e faturas", async () => {
    expect(await projecoesLidas(undefined)).toEqual(["client_invoices"]);
    expect(estado.chamadas).toEqual([{}]);
  });
});
