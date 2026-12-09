// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  furniture: false,
  bill: vi.fn(),
  save: vi.fn(),
  config: vi.fn(),
  saveConfig: vi.fn(),
  stocks: [
    {
      stock_id: "store",
      name: "STORE",
      allowed_user_ids: [],
      legacy_open: true,
    },
    {
      stock_id: "inst",
      name: "INSTITUCIONAL",
      allowed_user_ids: ["ana"],
      legacy_open: false,
    },
  ],
  users: [
    { uid: "ana", name: "Ana", email: "ana@example.com" },
    { uid: "bia", name: "Bia", email: "bia@example.com" },
  ],
}));
vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({
    code: "BTG Pactual",
    active: {
      name: "BTG",
      profile: {
        template: { key: api.furniture ? "mobiliario" : "uniformes" },
        furnitureEnabled: api.furniture,
        modules: ["wms", "financeiro"],
      },
    },
  }),
}));
vi.mock("@/lib/furniture", () => ({
  useFurniture: () => ({
    data: { balances: [
      { stock_id: "inst", sku: "mesa", quantity: 2, reserved: 1, blocked: 0 },
      { stock_id: "inst", sku: "mesa", quantity: 3, reserved: 0, blocked: 1 },
    ] },
  }),
  useFurnitureCommand: () => ({ mutateAsync: api.bill, isPending: false }),
}));
vi.mock("@/lib/wms/customer-stocks", () => ({
  useStockManagement: () => ({
    data: { stocks: api.stocks, users: api.users },
  }),
  useStockSkus: () => ({ data: { items: [] } }),
  saveStock: api.save,
  getLocalDepotConfig: api.config,
  setLocalDepotConfig: api.saveConfig,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
import GerenciarEstoques from "./gerenciar-estoques";

let root: Root;
let client: QueryClient;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.furniture = false;
  api.bill.mockReset().mockResolvedValue({});
  api.config
    .mockReset()
    .mockResolvedValue({ stock_id: "inst", enabled: false, operator_ids: [] });
  api.saveConfig
    .mockReset()
    .mockResolvedValue({
      stock_id: "inst",
      enabled: true,
      operator_ids: ["ana"],
    });
  api.save.mockReset().mockResolvedValue({ name: "EVENTOS" });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const div = document.createElement("div");
  document.body.appendChild(div);
  root = createRoot(div);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <GerenciarEstoques />
      </QueryClientProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function clickText(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find(
    (b) =>
      b.textContent?.trim() === text ||
      b.querySelector("[data-atual]")?.textContent?.trim() === text,
  );
  expect(button).toBeDefined();
  return act(async () => {
    button!.click();
  });
}

async function openFurniture() {
  api.furniture = true;
  await act(async () => root.render(
    <QueryClientProvider client={client}><GerenciarEstoques /></QueryClientProvider>,
  ));
}
async function change(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("gerenciar estoques do cliente ativo", () => {
  it("exibe o saldo físico do mobiliário e salva consulta e solicitação no mesmo estoque cadastrado", async () => {
    await openFurniture();
    const open = document.querySelector<HTMLButtonElement>('button[aria-label^="Gerenciar acesso de INSTITUCIONAL"]')!;
    expect(open.closest("li")?.textContent).toContain("1 item · 5 peças · 3 disponíveis");
    await act(async () => open.click());
    const permission = (name: string) => document.querySelector<HTMLSelectElement>(`select[aria-label="Acesso de ${name}"]`)!;
    expect(permission("Ana").value).toBe("read");
    expect(permission("Bia").value).toBe("none");
    await change(permission("Bia"), "write");
    await clickText("Salvar acessos");
    expect(api.save).toHaveBeenCalledWith("BTG Pactual", "", ["ana", "bia"], "inst", ["bia"]);
  });

  it("concede faturamento individualmente e bloqueia quem só consulta parte dos estoques", async () => {
    await openFurniture();
    await clickText("Faturas consolidadas");
    const user = document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
    await change(user, "bia");
    const allow = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!;
    expect(allow().disabled).toBe(true);
    await change(user, "ana");
    expect(allow().disabled).toBe(false);
    await act(async () => allow().click());
    await clickText("Salvar autorização");
    expect(api.bill).toHaveBeenCalledWith({ action: "billing.grant", data: { uid: "ana", billing_consolidated: true } });
  });
  it("cria com nome livre, começa sem acesso e envia somente as pessoas escolhidas", async () => {
    await clickText("Novo estoque");
    const input = document.querySelector<HTMLInputElement>("#stock-name")!;
    const checks = [
      ...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    expect(checks.every((check) => !check.checked)).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, " EVENTOS ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      checks[1].click();
    });
    await clickText("Criar estoque");
    expect(api.save).toHaveBeenCalledWith(
      "BTG Pactual",
      "EVENTOS",
      ["bia"],
      undefined,
    );
  });

  it("habilita o depósito somente no estoque selecionado e lista apenas os operadores com acesso", async () => {
    const trigger = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Configurar depósito local de INSTITUCIONAL"]',
    )!;
    await act(async () => trigger.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(api.config).toHaveBeenCalledWith("BTG Pactual", "inst");
    const dialog = document.querySelector('[role="dialog"]')!;
    const checks = dialog.querySelectorAll<HTMLInputElement>(
      'input[type="checkbox"]',
    );
    expect(checks).toHaveLength(2);
    expect(dialog.textContent).toContain("Ana");
    expect(dialog.textContent).not.toContain("Bia");
    await act(async () => checks[0]!.click());
    await act(async () => checks[1]!.click());
    await clickText("Salvar configuração");
    expect(api.saveConfig).toHaveBeenCalledWith("BTG Pactual", {
      expected_destination_stock_id: null,
      stock_id: "inst",
      enabled: true,
      operator_ids: ["ana"],
    });
  });

  it("vincula o destino pelo ID e usa seus acessos para operadores, preservando a gestão do Bling na origem", async () => {
    api.config.mockResolvedValue({
      stock_id: "store",
      enabled: true,
      operator_ids: ["ana"],
      connection_manager_ids: ["bia"],
    });
    const open = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Configurar depósito local de STORE"]',
    )!;
    await act(async () => open.click());
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"] select')).toBeTruthy());
    const dialog = document.querySelector('[role="dialog"]')!;
    const destination = [...dialog.querySelectorAll<HTMLSelectElement>("select")].find(
      (select) => select.labels?.[0]?.textContent?.includes("Estoque que recebe as reposições"),
    )!;
    await change(destination, "inst");
    const [operators, managers] = dialog.querySelectorAll("fieldset");
    expect(operators.textContent).toContain("INSTITUCIONAL");
    expect(operators.textContent).not.toContain("Bia");
    const ana = operators.querySelector("input")!;
    expect(ana.checked).toBe(false);
    expect(managers.querySelector<HTMLInputElement>("input:checked")?.closest("label")?.textContent).toContain("Bia");
    await act(async () => ana.click());
    await clickText("Salvar configuração");
    expect(api.saveConfig).toHaveBeenCalledWith("BTG Pactual", {
      stock_id: "store",
      enabled: true,
      operator_ids: ["ana"],
      expected_destination_stock_id: null,
      destination_stock_id: "inst",
    });
  });

  it("abre a configuração existente na origem quando o admin começa pelo destino", async () => {
    api.config.mockImplementation(async (_customer: string, id: string) => id === "inst"
      ? { stock_id: "inst", source_stock_id: "store", enabled: false, operator_ids: [] }
      : { stock_id: "store", destination_stock_id: "inst", enabled: true, operator_ids: [] });
    const open = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Configurar depósito local de INSTITUCIONAL"]',
    )!;
    await act(async () => open.click());
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Configurar em STORE"));
    expect(document.querySelector('[role="dialog"] form')).toBeNull();
    await clickText("Configurar em STORE");
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"] form')).toBeTruthy());
    expect(api.config).toHaveBeenCalledWith("BTG Pactual", "store");
    expect(document.querySelector<HTMLSelectElement>('[role="dialog"] select')?.value).toBe("inst");
  });

  it("revoga a última pessoa e mantém o estoque", async () => {
    const open = document.querySelector<HTMLButtonElement>(
      'button[aria-label^="Gerenciar acesso de INSTITUCIONAL"]',
    )!;
    await act(async () => open.click());
    const check = document.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!;
    expect(check.checked).toBe(true);
    await act(async () => check.click());
    await clickText("Salvar acessos");
    expect(api.save).toHaveBeenCalledWith("BTG Pactual", "", [], "inst");
  });

  it("permite revogar a gestora do Bling e conceder a outra pessoa separadamente da operação do STORE", async () => {
    api.config.mockResolvedValue({
      stock_id: "store",
      enabled: true,
      operator_ids: ["ana"],
      connection_manager_ids: ["bia"],
    });
    const open = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Configurar depósito local de STORE"]',
    )!;
    await act(async () => open.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
    const groups = document.querySelectorAll<HTMLFieldSetElement>(
      '[role="dialog"] fieldset',
    );
    expect(groups).toHaveLength(2);
    expect(groups[1]!.querySelector("legend")?.textContent).toBe(
      "Quem pode gerenciar a conexão com o Bling",
    );
    const checkboxes = (group: HTMLFieldSetElement) => [
      ...group.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    ];
    expect(checkboxes(groups[0]!).map((b) => b.checked)).toEqual([true, false]);
    const [ana, bia] = checkboxes(groups[1]!);
    expect([ana!.checked, bia!.checked]).toEqual([false, true]);
    await act(async () => bia!.click());
    await act(async () => ana!.click());
    await clickText("Salvar configuração");
    expect(api.saveConfig).toHaveBeenCalledWith("BTG Pactual", {
      expected_destination_stock_id: null,
      stock_id: "store",
      enabled: true,
      operator_ids: ["ana"],
      connection_manager_ids: ["ana"],
      expected_connection_manager_ids: ["bia"],
    });
  });
});
