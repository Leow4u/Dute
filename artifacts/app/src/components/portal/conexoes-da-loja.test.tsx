// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PortalStockProvider, usePortalStock } from "@/lib/portal/stock-context";
import { Anunciador } from "@/lib/carregando/anunciador";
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
const feedback = vi.hoisted(() => ({
  toast: vi.fn(),
  iniciarAutorizacao: vi.fn(),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: feedback.toast }),
}));
vi.mock("@/lib/portal/retorno-bling", async (real) => ({
  ...(await real<typeof import("@/lib/portal/retorno-bling")>()),
  iniciarAutorizacao: feedback.iniciarAutorizacao,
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
let stocks: { stock_id: string; name: string; local_depot_enabled?: boolean; shop_depot_stock_id?: string }[];
const central = { stock_id: "store", name: "STORE" };
function BalanceSelection() {
  const { stock } = usePortalStock();
  return <div>Saldo do depósito {stock?.name}</div>;
}
const trigger = () =>
  document.body.querySelector<HTMLButtonElement>(
    'button[aria-label="Conexões da loja"]',
  );
const dialog = () =>
  document.body.querySelector<HTMLElement>('[role="dialog"]');
const button = (text: string) =>
  Array.from(dialog()?.querySelectorAll("button") ?? []).find(
    (b) =>
      b.querySelector("[data-camada][data-atual]")?.textContent === text ||
      b.textContent?.trim() === text,
  );
const wait = async (condition: () => unknown) => {
  for (let i = 0; i < 100 && !condition(); i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  expect(condition()).toBeTruthy();
};
async function click(label: string) {
  await wait(() => button(label));
  await act(async () => button(label)!.click());
}
type Notice = ComponentProps<typeof ConexoesDaLoja>["notice"];
async function mount(result: ConexaoDaLoja, notice?: Notice) {
  api.getStoreConnection.mockResolvedValue(result);
  const location = memoryLocation({ path: "/portal/estoque" });
  await act(async () =>
    root.render(
      <QueryClientProvider client={cache}>
        <Anunciador />
        <Router hook={location.hook}>
          <PortalStockProvider uid={props.uid} customer={props.customer} enabled>
            <Switch>
              <Route path="/portal/estoque/loja"><BalanceSelection /></Route>
              <Route><ConexoesDaLoja {...props} notice={notice} /></Route>
            </Switch>
          </PortalStockProvider>
        </Router>
      </QueryClientProvider>,
    ),
  );
  await wait(() =>
    cache
      .getQueryCache()
      .getAll()
      .some((query) => query.state.data === result),
  );
}
async function open() {
  expect(dialog()).toBeNull();
  await wait(() => trigger());
  await act(async () => {
    trigger()!.focus();
    trigger()!.click();
  });
  await wait(() => dialog());
  const title = document.getElementById(
    dialog()!.getAttribute("aria-labelledby")!,
  );
  expect(title?.textContent).toBe("Conexões da loja");
}
async function escape() {
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await wait(() => !dialog());
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.resetAllMocks();
  sessionStorage.clear();
  stocks = [{ ...central, local_depot_enabled: true, shop_depot_stock_id: central.stock_id }];
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ managed: true, stocks }))));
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
  vi.unstubAllGlobals();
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
      await open();
      await click("Conectar");
      expect(api.startStoreConnection).toHaveBeenCalledWith(scope);
      await wait(
        () =>
          dialog()?.querySelector('[role="alert"]')?.textContent === message,
      );
      expect(button("Conectar")?.getAttribute("aria-disabled")).not.toBe(
        "true",
      );
    },
  );
  it("mantém o catálogo sem ação de conexão para consulta sem vínculo", async () => {
    await mount(status("disconnected", false));
    expect(trigger()).toBeNull();
    expect(dialog()).toBeNull();
    expect(dom.textContent).not.toContain("Bling");
    expect(api.listStoreConnectionDeposits).not.toHaveBeenCalled();
  });
  it("abre Ver saldo para consulta com vínculo e devolve o foco ao fechar com Escape", async () => {
    await mount(status("linked", false));
    expect(dom.querySelector('a[href="/portal/estoque/loja"]')).toBeNull();
    await open();
    const openedWith = trigger();
    await wait(
      () =>
        document.activeElement?.id ===
        dialog()!.getAttribute("aria-labelledby"),
    );
    const link = dialog()!.querySelector('a[href="/portal/estoque/loja"]');
    expect(link?.textContent).toContain("Ver saldo");
    expect(button("Conectar")).toBeUndefined();
    expect(button("Gerenciar")).toBeUndefined();
    expect(api.listStoreConnectionDeposits).not.toHaveBeenCalled();
    await escape();
    await wait(() => document.activeElement === openedWith);
  });
  it("abre o saldo exatamente no destino vinculado ao STORE", async () => {
    stocks = [
      { ...central, shop_depot_stock_id: "predio" },
      { stock_id: "outro", name: "Outro destino", local_depot_enabled: true },
      { stock_id: "predio", name: "LOCAL", local_depot_enabled: true },
    ];
    await mount(status("linked", false));
    await open();
    const link = dialog()!.querySelector<HTMLAnchorElement>('a[href="/portal/estoque/loja"]');
    expect(link?.textContent).toContain("Ver saldo");
    await act(async () => link!.click());
    await wait(() => dom.textContent?.includes("Saldo do depósito LOCAL"));
  });
  it("o gerente que só acessa o STORE conserva a gestão da conexão sem o atalho para o saldo", async () => {
    stocks = [central];
    await mount(status("linked"));
    await open();
    expect(dialog()!.querySelector('a[href="/portal/estoque/loja"]')).toBeNull();
    await click("Gerenciar");
    expect(button("Reconectar")).toBeDefined();
  });
  it("abre o retorno da autorização e só vincula o depósito escolhido após testar o SKU interno", async () => {
    const notice = {
      kind: "info",
      text: "Conta autorizada. Escolha o depósito para consultar.",
    } as const;
    api.linkStoreConnectionDeposit.mockResolvedValue(status("linked"));
    await mount(status("awaiting_deposit"), notice);
    await wait(() => dialog()?.querySelectorAll("select").length === 2);
    await click("Testar e vincular");
    expect(api.linkStoreConnectionDeposit).not.toHaveBeenCalled();
    const select = dialog()!.querySelector("select")!;
    await act(async () => {
      select.value = local.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await click("Testar e vincular");
    expect(api.linkStoreConnectionDeposit).toHaveBeenCalledWith(scope, {
      deposit_id: local.id,
      sku_code: "demo-m",
    });
    await wait(() => !dialog() && feedback.toast.mock.calls.length === 1);
    expect(feedback.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Depósito vinculado ao Bling" }),
    );
    await open();
    await wait(() => button("Gerenciar"));
    expect(dialog()!.textContent).toContain(local.name);
    expect(dialog()!.textContent).not.toContain(notice.text);
    expect(dialog()!.textContent).not.toContain("Depósito vinculado ao Bling");
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
  });
  it.each([
    [
      "error",
      "Não foi possível confirmar a autorização no Bling. Inicie uma nova conexão.",
    ],
    ["info", "Você cancelou a autorização no Bling."],
  ] as const)("anuncia o retorno OAuth %s no diálogo", async (kind, text) => {
    await mount(status("disconnected"), { kind, text });
    await wait(() => dialog()?.textContent?.includes(text));
    const announcement =
      kind === "error"
        ? dialog()!.querySelector('[role="alert"]')
        : document.body.querySelector('[data-anunciador][aria-live="polite"]');
    await wait(() => announcement?.textContent === text);
    expect(announcement!.closest('[aria-hidden="true"]')).toBeNull();
  });
  it("encaminha a reconexão à autorização a partir da gestão do depósito vinculado", async () => {
    const url = "https://www.bling.com.br/Api/v3/oauth/authorize",
      expires = "2026-12-01T20:00:00Z";
    api.startStoreConnection.mockResolvedValue({
      authorization_url: url,
      expires_at: expires,
    });
    await mount(status("linked"));
    await open();
    await click("Gerenciar");
    await click("Reconectar");
    expect(api.startStoreConnection).toHaveBeenCalledWith(scope);
    await wait(() => feedback.iniciarAutorizacao.mock.calls.length === 1);
    expect(feedback.iniciarAutorizacao).toHaveBeenCalledWith(
      { uid: props.uid, customer: props.customer, stockId: props.stockId },
      url,
      expires,
    );
  });
  it("preserva o vínculo ao cancelar e só desconecta após confirmação", async () => {
    api.disconnectStoreConnection.mockResolvedValue(status("disconnected"));
    await mount(status("linked"));
    await open();
    await click("Gerenciar");
    await click("Desconectar");
    await click("Cancelar");
    expect(api.disconnectStoreConnection).not.toHaveBeenCalled();
    expect(feedback.toast).not.toHaveBeenCalled();
    await click("Desconectar");
    await click("Confirmar desconexão");
    expect(api.disconnectStoreConnection).toHaveBeenCalledWith(scope);
    await wait(() => !dialog() && feedback.toast.mock.calls.length === 1);
    expect(feedback.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Bling desconectado deste estoque" }),
    );
    await open();
    await wait(() => button("Conectar"));
    expect(dialog()!.textContent).not.toContain(
      "Bling desconectado deste estoque",
    );
    expect(
      dialog()!.querySelector('a[href="/portal/estoque/loja"]'),
    ).toBeNull();
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
  });
});
