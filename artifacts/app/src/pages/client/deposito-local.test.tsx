// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PortalStockProvider } from "@/lib/portal/stock-context";
import type { LocalDepot, LocalDepotItem } from "@/lib/portal/deposito-local";
import {
  ClienteRecebimentosLocais,
  ClienteReposicoes,
  ClienteSaldosPorLocal,
  ClienteSaldoDaLoja,
} from "./deposito-local";

const central = { stock_id: "store", name: "STORE", stock_connection_enabled: true };
const local = { stock_id: "destino-72", name: "LOCAL", local_depot_enabled: true };
type Stock = { stock_id: string; name: string; local_depot_enabled?: boolean; stock_connection_enabled?: boolean };
let stocks: Stock[];
const newLocation = () => memoryLocation({ path: "/portal/reposicoes", record: true });
let location: ReturnType<typeof newLocation>;
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({
    user: {
      uid: "u1",
      publicMetadata: { role: "cliente", customer_code: "Cliente teste" },
    },
  }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: () => undefined }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const product: LocalDepotItem = {
  sku_code: "polo",
  client_item_code: "P-001",
  product_name: "Polo azul",
  photo_url: "/test-polo.jpg",
  detail: "Azul · M",
  central_available: 40,
  local_on_hand: 3,
  awaiting_qty: 2,
  in_transit_qty: 1,
  minimum_stock: 8,
  target_stock: 16,
  shop_minimum_stock: 7,
  shop_target_stock: 10,
};
const base: LocalDepot = {
  enabled: true,
  can_operate: true,
  has_shop_mirror: true,
  stock_id: "store",
  stock_name: "STORE",
  items: [product],
  replenishments: [],
  issues: [],
  receipts: [],
};
let depot: LocalDepot;
let client: QueryClient, root: Root, container: HTMLDivElement;
const fetchMock = vi.fn();
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function btn(label: string) {
  return [...container.querySelectorAll("button")].find(
    (button) => button.textContent?.trim() === label,
  );
}
async function until(test: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (test()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
  expect(test()).toBe(true);
}
async function mount(Page: typeof ClienteReposicoes) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <Router hook={location.hook}>
          <PortalStockProvider uid="u1" customer="Cliente teste" enabled>
            <Page />
          </PortalStockProvider>
        </Router>
      </QueryClientProvider>,
    ),
  );
}
function apiReads(path: string) {
  return fetchMock.mock.calls.filter((call) => call[0] === path);
}
beforeEach(() => {
  depot = structuredClone(base);
  stocks = [{ ...central, local_depot_enabled: true }];
  location = newLocation();
  sessionStorage.clear();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (url === "/api/client/stocks") return json({ managed: true, stocks });
    if (url.endsWith("local-depot")) return json(depot);
    if (url.endsWith("local-shop-balances"))
      return json({
        status: "current",
        last_read_at: "2026-12-05T12:00:00Z",
        items: [{ sku_code: "P-001", quantity: 6 }],
      });
    return json({ id: "confirmado", status: "issued" });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  container.remove();
  vi.unstubAllGlobals();
});

describe("depósito local do estoque selecionado no portal", () => {
  it.each([ClienteSaldosPorLocal, ClienteReposicoes, ClienteRecebimentosLocais])(
    "sai da tela local já aberta quando a pessoa perde o destino e conserva o STORE",
    async (Page) => {
      stocks = [central, local];
      sessionStorage.setItem('dute.portal.estoque.["Cliente teste","u1"]', local.stock_id);
      depot.stock_id = local.stock_id;
      depot.shop_stock_id = central.stock_id;
      await mount(Page);
      await until(() => container.textContent!.includes("Estoque · LOCAL"));
      expect(apiReads("/api/client/local-depot").map((call) => call[1].headers["x-stock-id"])).toEqual([local.stock_id]);
      for (const call of apiReads("/api/client/local-shop-balances")) {
        expect(call[1].headers["x-stock-id"]).toBe(central.stock_id);
      }

      stocks = [central];
      await act(async () => { await client.invalidateQueries({ queryKey: ["portal-stock-access"] }); });
      await until(() => location.history.at(-1) === "/portal/estoque");
      expect(container.textContent).not.toContain("Estoque · LOCAL");
      expect(apiReads("/api/client/local-depot")).toHaveLength(1);
    },
  );
  it("com acesso só ao LOCAL permite receber e repor, sem abrir a disponibilidade da origem ou o Bling", async () => {
    stocks = [local];
    depot.stock_id = local.stock_id;
    depot.items[0].central_available = null;
    depot.has_shop_mirror = false;
    await mount(ClienteSaldosPorLocal);
    await until(() => !!btn("Registrar saída para a loja"));
    expect(container.textContent).not.toContain("Central disponível");
    expect(container.textContent).not.toContain("Consultar loja no Bling");
    expect(container.textContent).toContain("Depósito local");
    expect(apiReads("/api/client/local-shop-balances")).toHaveLength(0);

    await mount(ClienteReposicoes);
    await until(() => !!btn("Revisar sugestão"));
    await act(async () => btn("Revisar sugestão")!.click());
    await act(async () => btn("Aprovar sugestão e solicitar")!.click());
    await until(() => apiReads("/api/client/local-replenishments").length === 1);
    const body = apiReads("/api/client/local-replenishments")[0][1].body;
    expect(JSON.parse(body).stock_id).toBe(local.stock_id);
  });
  it("estoque sem espelho conserva saída manual, sem abrir Bling por link direto ou pela consulta de saldos", async () => {
    depot.has_shop_mirror = false;
    await mount(ClienteSaldosPorLocal);
    await until(() => !!btn("Registrar saída para a loja"));
    expect(container.textContent).not.toContain("Consultar loja no Bling");
    expect(container.textContent).not.toContain(
      "A sugestão precisa de uma leitura da loja.",
    );
    await mount(ClienteSaldoDaLoja);
    await until(() =>
      container.textContent!.includes("Consulta da loja indisponível"),
    );
    expect(apiReads("/api/client/local-shop-balances")).toHaveLength(0);
  });
  it("pessoa com acesso de consulta vê a foto da variação e saldos, mas não pode registrar saídas nem aprovar reposições", async () => {
    depot.can_operate = false;
    await mount(ClienteSaldosPorLocal);
    await until(() => container.textContent!.includes("Última leitura"));
    expect(container.querySelector('img[src="/test-polo.jpg"]')).not.toBeNull();
    expect(container.textContent).toContain("Azul · M");
    expect(btn("Registrar saída para a loja")).toBeUndefined();
    await mount(ClienteReposicoes);
    await until(() => container.textContent!.includes("Sugestão de reposição"));
    expect(btn("Revisar sugestão")).toBeUndefined();
    expect(btn("Solicitar reposição manual")).toBeUndefined();
  });
  it("mantém cada quantidade com o rótulo do seu local e mostra o pedido sugerido no mesmo item", async () => {
    await mount(ClienteSaldosPorLocal);
    await until(() => container.textContent!.includes("Última leitura"));
    const saldo = container.querySelector('table[aria-label="Saldos por item"] tbody tr')!;
    expect(saldo.querySelector('[data-rotulo="Central disponível"]')?.textContent).toBe("40");
    expect(saldo.querySelector('[data-rotulo="Depósito local"]')?.textContent).toBe("3");
    expect(saldo.querySelector('[data-rotulo="Em trânsito"]')?.textContent).toBe("1");
    expect(saldo.querySelector('[data-rotulo="Loja · Bling"]')?.textContent).toBe("6");

    await mount(ClienteReposicoes);
    await until(() => !!container.querySelector('table[aria-label="Sugestões de reposição"]'));
    const sugestao = container.querySelector('table[aria-label="Sugestões de reposição"] tbody tr')!;
    expect(sugestao.querySelector('[data-rotulo="Pedir"]')?.textContent).toBe("10");
    expect(sugestao.querySelector('[data-destaque="titulo"]')?.textContent).toContain("P-001");
  });

  it("a aprovação repete a chave após uma resposta perdida e evita duplo envio", async () => {
    const url = "/api/client/local-replenishments";
    const defaultFetch = fetchMock.getMockImplementation()!;
    let release: () => void = () => undefined;
    const writes: Array<Record<string, unknown>> = [];
    fetchMock.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path !== url) return defaultFetch(path, init);
      writes.push(JSON.parse(String(init?.body)));
      if (writes.length === 1)
        return json({ message: "Resposta perdida" }, 503);
      await new Promise<void>((done) => {
        release = done;
      });
      return json({ id: "RP-1", status: "pending" });
    });
    await mount(ClienteReposicoes);
    await until(() => !!btn("Revisar sugestão"));
    await act(async () => btn("Revisar sugestão")!.click());
    expect(
      container.querySelector<HTMLInputElement>('input[type="number"]')?.value,
    ).toBe("10");
    await act(async () => btn("Aprovar sugestão e solicitar")!.click());
    await until(() => container.textContent!.includes("Resposta perdida"));
    await act(async () => {
      const form = container.querySelector("form")!;
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[1]).toMatchObject({
      customer_code: "Cliente teste",
      stock_id: "store",
      source: "suggested",
      items: [{ sku_code: "polo", quantity: 10 }],
    });
    await act(async () => release());
    await until(() => !!btn("Revisar sugestão"));
  });
  it("a entrega debita pelo endpoint local e mantém o Bling exclusivamente em consulta", async () => {
    await mount(ClienteSaldosPorLocal);
    await until(() => container.textContent!.includes("Última leitura"));
    await act(async () => btn("Registrar saída para a loja")!.click());
    const field = container.querySelector<HTMLInputElement>(
      'input[type="number"]',
    )!;
    expect(field.value).toBe("3");
    const setValue = async (quantity: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(field, quantity);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await setValue("4");
    await act(async () => {
      container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(apiReads("/api/client/local-issues")).toHaveLength(0);
    await setValue("2");
    await act(async () => btn("Confirmar saída local")!.click());
    await until(() => apiReads("/api/client/local-issues").length === 1);
    expect(
      JSON.parse(String(apiReads("/api/client/local-issues")[0][1].body)),
    ).toMatchObject({
      customer_code: "Cliente teste",
      stock_id: "store",
      items: [{ sku_code: "polo", quantity: 2 }],
    });
    expect(
      apiReads("/api/client/local-shop-balances").every(
        (call) => call[1].method === "GET",
      ),
    ).toBe(true);
    expect(apiReads("/api/client/local-replenishments")).toHaveLength(0);
  });

  it("a fila mostra apenas reposições expedidas ou recebidas com acesso à conferência", async () => {
    depot.replenishments = [
      {
        id: "creq_pendente",
        request_number: "PED-1",
        source: "manual",
        status: "pending",
        items: [],
        created_at: "2026-12-05",
      },
      {
        id: "creq_2",
        order_number: "PED-2",
        source: "suggested",
        status: "shipped",
        receipt_id: "entrega",
        items: [{ sku_code: "polo", quantity: 3 }],
        created_at: "2026-12-05",
      },
    ];
    depot.receipts = [
      {
        id: "entrega",
        order_number: "PED-2",
        status: "checking",
        boxes_count: 3,
        checked_count: 1,
        arrived_count: 2,
        shipped_at: "2026-12-05",
      },
    ];
    await mount(ClienteRecebimentosLocais);
    await until(() =>
      container.textContent!.includes("1 de 3 volumes conferidos"),
    );
    expect(container.textContent).not.toContain("PED-1");
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "/portal/recebimentos-locais?receber=creq_2",
    );
  });
});
