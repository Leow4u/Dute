// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecebimentoLocal } from "./recebimento-local";

const api = vi.hoisted(() => vi.fn());
vi.mock("firebase/functions", () => ({
  httpsCallable: (_: unknown, name: string) => (input: unknown) =>
    api(name, input),
}));
vi.mock("@/lib/firebase", () => ({
  firebaseApp: {},
  firebaseAuth: { currentUser: { uid: "operador" } },
}));
vi.mock("@/lib/firebase-functions", () => ({ functionsDoApp: () => ({}) }));

const sku = {
  sku_code: "BTG-1",
  client_item_code: "POLO.M",
  product_name: "Polo azul",
  photo_url: "/polo.jpg",
  size: "M",
  quantity: 2,
};
const code = "PED-1-V1";
const storageKey = JSON.stringify([
  "local-receipt-reader",
  "operador",
  "BTG",
  "store",
  "req1",
]);
let host: HTMLDivElement;
let root: Root;
let queries: QueryClient;

function data(units: number, pendingArrival = false) {
  return {
    id: "ord1",
    order_number: "PED-1",
    can_operate: true,
    status: "receiving",
    boxes: [
      {
        id: "v1",
        code,
        status: pendingArrival ? "in_transit" : "arrived",
        revision: units,
        expected: [sku],
        counted: units ? [{ ...sku, quantity: units }] : [],
        note: "",
      },
    ],
  };
}

function show(stockId = "store") {
  act(() =>
    root.render(
      <StrictMode>
        <QueryClientProvider client={queries}>
          <RecebimentoLocal
            customerCode="BTG"
            stockId={stockId}
            replenishmentId="req1"
          />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
}
function inputScan(value: string) {
  const input = host.querySelector("form input") as HTMLInputElement;
  input.value = value;
  input.form!.dispatchEvent(
    new Event("submit", { cancelable: true, bubbles: true }),
  );
}
function retry() {
  const button = [...host.querySelectorAll("button")].find((el) =>
    el.textContent?.includes("Tentar a mesma leitura"),
  );
  expect(button).toBeDefined();
  act(() => button!.click());
}
async function until(check: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    check();
  });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  api.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => root.unmount());
  queries.clear();
  host.remove();
  vi.unstubAllGlobals();
});

describe("leitor de reposição do portal", () => {
  it("processa chegada, abertura da caixa e duas peças consecutivas no teclado em ordem", async () => {
    const changes: Array<{
      action: string;
      idempotency_key: string;
      box_code: string;
    }> = [];
    let units = 0;
    let arrived = false;
    api.mockImplementation(async (name, input) => {
      if (name === "getLocalDepotReceipt")
        return { data: data(units, !arrived) };
      changes.push(input);
      if (input.action === "arrive") arrived = true;
      if (input.action === "scan") units++;
      return { data: { ok: true } };
    });
    show();
    await until(() =>
      expect(host.textContent).toContain("Leia a etiqueta de cada caixa"),
    );
    act(() => {
      for (const value of ["]C0" + code, code, "POLO.M", "POLO.M"])
        inputScan(value);
    });
    await until(() =>
      expect(host.textContent).toContain("2 previstos · 2 conferidos"),
    );
    expect(changes.map((i) => i.action)).toEqual(["arrive", "scan", "scan"]);
    expect(changes.every((i) => i.box_code === code)).toBe(true);
    expect(new Set(changes.map((i) => i.idempotency_key)).size).toBe(3);
    expect(host.querySelector("img")?.getAttribute("src")).toBe("/polo.jpg");
    expect(document.activeElement).toBe(host.querySelector("form input"));
  });

  it("retoma na mesma caixa após uma resposta perdida mesmo em StrictMode, sem repetir a unidade", async () => {
    const command = { action: "scan", box_code: code, piece_code: "POLO.M" };
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({ box: code, entries: [{ key: "leitura-1", command }] }),
    );
    const keys: string[] = [];
    const applied = new Set<string>();
    api.mockImplementation(async (name, input) => {
      if (name === "getLocalDepotReceipt") return { data: data(applied.size) };
      keys.push(input.idempotency_key);
      applied.add(input.idempotency_key);
      if (keys.length === 1)
        throw Object.assign(new Error("internal"), {
          code: "functions/internal",
        });
      return { data: { ok: true } };
    });
    show("institucional");
    await until(() => expect(host.querySelector("form input")).not.toBeNull());
    expect(host.textContent).not.toContain("leituras pendentes");
    show();
    await until(() =>
      expect(host.textContent).toContain("Tentar a mesma leitura"),
    );
    retry();
    await until(() => expect(keys).toEqual(["leitura-1"]));
    expect(host.textContent).not.toContain("Descartar leitura recusada");
    retry();
    await until(() =>
      expect(host.textContent).toContain("2 previstos · 1 conferidos"),
    );
    expect(keys).toEqual(["leitura-1", "leitura-1"]);
    expect(JSON.parse(sessionStorage.getItem(storageKey)!).entries).toEqual([]);
  });
});
