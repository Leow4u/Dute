// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConexaoDaLoja } from "@/lib/portal/conexoes-da-loja";
import { ConexoesDaLoja } from "./conexoes-da-loja";

const api = vi.hoisted(() => ({
  getStoreConnection: vi.fn(),
  startStoreConnection: vi.fn(),
  finishStoreConnection: vi.fn(),
  listStoreConnectionDeposits: vi.fn(),
  linkStoreConnectionDeposit: vi.fn(),
  disconnectStoreConnection: vi.fn(),
}));
vi.mock("@/lib/portal/conexoes-da-loja", async (real) => ({
  ...(await real<typeof import("@/lib/portal/conexoes-da-loja")>()),
  ...api,
}));
const props = {
  uid: "u1",
  customer: "Demo",
  stockId: "store",
  accessKey: "u1/store",
  products: [{ sku: "demo-m", label: "Polo · M" }],
};
const scope = { customer_code: props.customer, stock_id: props.stockId };
const local = { id: "45", name: "Loja São Paulo" };
const status = (
  state: ConexaoDaLoja["status"],
  manager = true,
): ConexaoDaLoja => ({
  ...scope,
  provider: "bling",
  status: state,
  can_manage: manager,
  deposit: state === "linked" ? local : null,
});

let root: Root, dom: HTMLDivElement, cache: QueryClient;
const button = (text: string) =>
  Array.from(dom.querySelectorAll("button")).find(
    (b) =>
      b.querySelector("[data-camada][data-atual]")?.textContent === text ||
      b.textContent === text,
  );
const wait = async (condition: () => unknown) => {
  for (let i = 0; i < 100 && !condition(); i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  expect(condition()).toBeTruthy();
};
async function click(label: string) {
  await wait(() => button(label));
  await act(async () => button(label)!.click());
}
async function mount(result: ConexaoDaLoja) {
  api.getStoreConnection.mockResolvedValue(result);
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <ConexoesDaLoja {...props} />
      </QueryClientProvider>,
    ),
  );
  await wait(() => dom.querySelector("img"));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  api.listStoreConnectionDeposits.mockResolvedValue({ deposits: [local] });
  cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  dom = document.createElement("div");
  document.body.append(dom);
  root = createRoot(dom);
});
afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  dom.remove();
});
describe("Conexões da loja no catálogo", () => {
  it.each([
    [
      "functions/failed-precondition",
      "Peça à administração da Dutelog para configurar a integração com o Bling. Depois, volte aqui para conectar.",
    ],
    [
      "functions/unavailable",
      "Não foi possível abrir a autorização do Bling. Tente conectar novamente.",
    ],
  ])(
    "orienta o gerente conforme a falha %s ao conectar",
    async (code, message) => {
      api.startStoreConnection.mockRejectedValue(
        Object.assign(new Error("erro simulado"), { code }),
      );
      await mount(status("disconnected"));
      await click("Conectar");
      expect(api.startStoreConnection).toHaveBeenCalledWith(scope);
      await wait(
        () => dom.querySelector('[role="alert"]')?.textContent === message,
      );
      expect(button("Conectar")?.getAttribute("aria-disabled")).not.toBe(
        "true",
      );
    },
  );
  it.each(["linked", "disconnected"] as const)(
    "mantém o estado %s em consulta sem controles de gestão",
    async (state) => {
      await mount(status(state, false));
      expect(button("Conectar")).toBeUndefined();
      expect(button("Gerenciar")).toBeUndefined();
      expect(dom.querySelector("a")?.getAttribute("href") ?? null).toBe(
        state === "linked" ? "/portal/estoque/loja" : null,
      );
      expect(api.listStoreConnectionDeposits).not.toHaveBeenCalled();
    },
  );
  it("só vincula o depósito escolhido após testar com o SKU interno do estoque", async () => {
    api.linkStoreConnectionDeposit.mockResolvedValue(status("linked"));
    await mount(status("awaiting_deposit"));
    await wait(() => dom.querySelectorAll("select").length === 2);
    await click("Testar e vincular");
    expect(api.linkStoreConnectionDeposit).not.toHaveBeenCalled();
    const select = dom.querySelector("select")!;
    await act(async () => {
      select.value = local.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Testar e vincular");
    expect(api.linkStoreConnectionDeposit).toHaveBeenCalledWith(scope, {
      deposit_id: local.id,
      sku_code: "demo-m",
    });
    await wait(() => button("Gerenciar"));
    expect(dom.textContent).toContain("Conectado · Loja São Paulo");
  });
  it("preserva o vínculo ao cancelar e só desconecta após confirmação", async () => {
    api.disconnectStoreConnection.mockResolvedValue(status("disconnected"));
    await mount(status("linked"));
    await click("Gerenciar");
    await click("Desconectar");
    await click("Cancelar");
    expect(api.disconnectStoreConnection).not.toHaveBeenCalled();
    await click("Desconectar");
    await click("Confirmar desconexão");
    expect(api.disconnectStoreConnection).toHaveBeenCalledWith(scope);
    await wait(() => button("Conectar"));
  });
});
