// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import App from "@/App";
import { PwaInstallProvider } from "@/lib/pwa-install";
import { queryClient } from "@/lib/queryClient";
import { afterEach, expect, it, vi } from "vitest";

import type { FurnitureSnapshot } from "@/lib/furniture";

const account = vi.hoisted(() => ({
  uid: "gestora",
  publicMetadata: { customer_code: "Cliente de teste", role: "cliente" },
}));
const calls = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAppUser: () => ({ user: account, isLoaded: true }),
  useAppAuth: () => ({ signOut: vi.fn() }),
}));
vi.mock("@/lib/realtime-sync", () => ({ RealtimeSyncBridge: () => null }));
vi.mock("@/lib/telas-no-aparelho", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/telas-no-aparelho")>()),
  agendarGuardaDasTelas: () => undefined,
}));
vi.mock("@/components/theme/theme-provider", () => ({
  AppThemeProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./estoque", async () => {
  const { usePortalStock } = await import("@/lib/portal/stock-context");
  return {
    ClienteEstoque: () => (
      <h1>Estoque de uniformes {usePortalStock().stock?.id}</h1>
    ),
  };
});
vi.mock("firebase/functions", () => ({ httpsCallable: () => calls }));
vi.mock("@/lib/firebase-functions", () => ({ functionsDoApp: () => ({}) }));
vi.mock("@/lib/firebase", () => ({
  firebaseApp: {},
  firebaseStorage: null,
  firestore: null,
  firebaseAuth: null,
  firebaseConfigError: null,
}));

const stocks = [
  { id: "espacos", name: "Gestão de Espaços" },
  { id: "predial", name: "Predial" },
];
const balances = stocks.map(({ id }) => ({
  id,
  sku: "mesa",
  name: `Mesa da ${id}`,
  stock_id: id,
  quantity: 1,
  blocked: 0,
  reserved: 0,
}));
const snapshot: FurnitureSnapshot = {
  enabled: true,
  internal: false,
  admin: false,
  writable: ["espacos"],
  stocks,
  balances,
  products: [],
  projects: [],
  shipments: [],
  reservations: [],
  services: [],
  receipts: [],
  history: [],
  grants: [],
  billing: { invoices: [] },
};

let host: HTMLDivElement;
let root: Root;

afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
  queryClient.clear();
  calls.mockReset();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});
async function ready(predicate: () => boolean) {
  const until = Date.now() + 12000;
  while (!predicate() && Date.now() < until) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  }
  expect(predicate(), window.location.pathname + " " + host.textContent).toBe(
    true,
  );
}
async function mount(furnitureEnabled: boolean) {
  window.history.replaceState(null, "", "/portal/estoque");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/client/profile")
        return Response.json({
          profile: {
            customer_code: account.publicMetadata.customer_code,
            operation_template: furnitureEnabled ? "mobiliario" : "uniformes",
            furniture_enabled: furnitureEnabled,
            modules: ["wms", "financeiro"],
            portal_status: "active",
          },
        });
      if (url === "/api/client/stocks")
        return Response.json({
          managed: true,
          stocks: stocks.map((s) => ({ name: s.name, stock_id: s.id })),
        });
      throw new Error("Consulta inesperada: " + url);
    }),
  );
  calls.mockImplementation(async (input: { stock_id?: string }) => ({
    data: {
      ...snapshot,
      balances: snapshot.balances.filter(
        (b) => !input.stock_id || b.stock_id === input.stock_id,
      ),
    },
  }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <PwaInstallProvider>
        <App />
      </PwaInstallProvider>,
    ),
  );
}
async function click(element: Element | null | undefined) {
  expect(element).toBeTruthy();
  await act(async () => {
    element!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    );
  });
}
it(
  "preserva a área e suas permissões ao navegar por estoque, obras, serviços e faturas",
  { timeout: 25_000 },
  async () => {
    await mount(true);
    await ready(
      () =>
        (host.textContent?.includes("Mesa da espacos") &&
          host.textContent.includes("Mesa da predial")) ||
        false,
    );
    expect(calls).toHaveBeenCalledWith({
      customer_code: account.publicMetadata.customer_code,
    });
    const menu = [...host.querySelectorAll("aside button")];
    expect(
      menu
        .find((b) => b.textContent === "Todos os meus estoques")
        ?.getAttribute("aria-current"),
    ).toBe("page");
    await click(menu.find((b) => b.textContent === "Predial"));
    await ready(
      () =>
        (host.textContent?.includes("Mesa da predial") &&
          !host.textContent.includes("Mesa da espacos")) ||
        false,
    );
    expect(calls).toHaveBeenCalledWith({
      customer_code: account.publicMetadata.customer_code,
      stock_id: "predial",
    });
    expect(
      [...host.querySelectorAll("tbody button")].some(
        (button) => button.textContent === "Reservar",
      ),
    ).toBe(false);
    expect(host.querySelector<HTMLSelectElement>("select")?.value).toBe(
      "predial",
    );
    for (const [path, title] of [
      ["/portal/obras", "Obras e retiradas"],
      ["/portal/servicos-estoque", "Serviços do estoque"],
    ]) {
      await click(host.querySelector(`aside a[href="${path}"]`));
      await ready(() =>
        Array.from(host.querySelectorAll("h1")).some(
          (h) => h.textContent === title,
        ),
      );
      expect(window.location.pathname).toBe(path);
      expect(host.querySelector<HTMLSelectElement>("main select")?.value).toBe(
        "predial",
      );
    }
    await click(host.querySelector('main a[href="/portal/faturas"]'));
    await ready(
      () => host.textContent?.includes("Nenhuma fatura publicada") ?? false,
    );
    expect(window.location.pathname).toBe("/portal/faturas");
    await act(async () => {
      queryClient.setQueryData(
        [
          "portal-stock-access",
          account.publicMetadata.customer_code,
          account.uid,
        ],
        { managed: true, stocks: [] },
      );
    });
    await ready(
      () => host.textContent?.includes("Nenhum estoque liberado") || false,
    );
    expect(host.textContent).not.toContain("Mesa da");
  },
);
it(
  "uniformes preserva a seleção individual e suas telas de estoque",
  { timeout: 20_000 },
  async () => {
    await mount(false);
    await ready(
      () => host.textContent?.includes("Estoque de uniformes espacos") ?? false,
    );
    const menu = [...host.querySelectorAll("aside button")];
    expect(menu.some((b) => b.textContent === "Todos os meus estoques")).toBe(
      false,
    );
    expect(host.querySelector("aside a[href='/portal/obras']")).toBeNull();
    await click(menu.find((b) => b.textContent === "Predial"));
    await ready(
      () => host.textContent?.includes("Estoque de uniformes predial") ?? false,
    );
    expect(calls).not.toHaveBeenCalled();
  },
);
