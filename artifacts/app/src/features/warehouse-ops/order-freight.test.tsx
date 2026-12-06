// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AbrirFrete, FretesDaCompetencia } from "./order-freight";
import { centavosDoFrete, type FreteDoPedido } from "@/lib/wms/frete";

const mocks = vi.hoisted(() => ({
  role: "wms",
  ler: vi.fn(),
  listar: vi.fn(),
  salvar: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({
    user: { uid: "demo-" + mocks.role, publicMetadata: { role: mocks.role } },
  }),
}));
vi.mock("@/lib/wms/frete", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/wms/frete")>();
  return {
    ...original,
    lerFrete: mocks.ler,
    listarFretes: mocks.listar,
    salvarFrete: mocks.salvar,
  };
});

const row: FreteDoPedido = {
  freight: {
    order_id: "pedido-1",
    order_number: "PED-1",
    customer_code: "DEMO",
    stock_id: "teste",
    stock_name: "Materiais",
    mode: "carrier",
    carrier: "Transportadora de teste",
    tracking_code: "TR-1",
    package_count: 2,
    shipment_id: "remessa-1",
    service_order_numbers: ["OS-10"],
    demand_number: "100",
    status: "scheduled",
    version: 4,
  },
  finance: {
    billing_basis: "separate",
    review_status: "pending",
    actual_cost_cents: 1200,
    quoted_cost_cents: 1400,
    customer_charge_cents: 1700,
  },
};
let root: Root;
let client: QueryClient;
const button = (label: string) =>
  Array.from(document.body.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === label,
  )!;
const click = async (label: string) => {
  expect(button(label)).toBeTruthy();
  await act(async () => button(label).click());
};
async function render(node: ReactNode) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>{node}</QueryClientProvider>,
    ),
  );
}
async function open() {
  await render(<AbrirFrete orderId="pedido-1" customer="DEMO" />);
  await click("Entrega e frete");
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("Materiais"),
  );
}
function write(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = "wms";
  mocks.ler.mockResolvedValue(row);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  document.body.replaceChildren();
});

describe("Entrega e frete do pedido", () => {
  it("o armazém lê origem, transportadora, rastreio, volumes e OS. Custos ficam fora mesmo que a resposta os contenha", async () => {
    await open();
    const text = document.body.textContent!;
    expect(text).toContain("Transportadora de teste");
    expect(text).toContain("TR-1");
    expect(text).toContain("OS-10");
    expect(button("Editar transporte")).toBeTruthy();
    expect(text).not.toContain("Conferência financeira");
    expect(text).not.toContain("17,00");
  });
  it("a validação financeira exige o perfil correto, o pedido real e a versão lida", async () => {
    mocks.role = "financeiro";
    mocks.salvar.mockResolvedValue({
      ...row,
      freight: { ...row.freight, version: 5 },
      finance: { ...row.finance!, review_status: "approved" },
    });
    await open();
    expect(button("Editar transporte")).toBeUndefined();
    expect(document.body.textContent).toContain("17,00");
    await click("Validar frete");
    await vi.waitFor(() =>
      expect(mocks.salvar).toHaveBeenCalledWith(
        "pedido-1",
        4,
        expect.any(String),
        { review: "approve" },
      ),
    );
    await vi.waitFor(() =>
      expect(document.body.textContent).toContain("Validada"),
    );
  });
  it("mantém moeda brasileira, zero informado e custo ausente distintos", () => {
    expect(centavosDoFrete("1.204,09")).toBe(120409);
    expect(centavosDoFrete("0,00")).toBe(0);
    expect(centavosDoFrete("")).toBeNull();
    expect(() => centavosDoFrete("-10")).toThrow();
  });
  it("pedido cancelado permite consultar sem botão de alteração", async () => {
    mocks.role = "admin";
    mocks.ler.mockResolvedValue({
      ...row,
      freight: { ...row.freight, status: "cancelled" },
    });
    await open();
    expect(document.body.textContent).toContain("Cancelado");
    expect(button("Editar transporte")).toBeUndefined();
    expect(button("Validar frete")).toBeUndefined();
  });
  it("salva o rastreio mantendo o escopo do pedido em trânsito", async () => {
    mocks.ler.mockResolvedValue({
      ...row,
      freight: { ...row.freight, status: "shipped" },
    });
    mocks.salvar.mockResolvedValue({
      ...row,
      freight: { ...row.freight, tracking_code: "TR-2", version: 5 },
    });
    await open();
    await click("Editar transporte");
    const input = Array.from(document.body.querySelectorAll("input")).find(
      (el) => el.value === "TR-1",
    )!;
    await act(async () => write(input, "TR-2"));
    await click("Salvar transporte");
    await vi.waitFor(() =>
      expect(mocks.salvar).toHaveBeenCalledWith(
        "pedido-1",
        4,
        expect.any(String),
        {
          operation: {
            mode: "carrier",
            carrier: "Transportadora de teste",
            tracking_code: "TR-2",
          },
        },
      ),
    );
  });
  it("a fila do mês consulta sob demanda por cliente, competência e papel", async () => {
    mocks.listar.mockResolvedValue({ items: [row], next_cursor: null });
    await render(<FretesDaCompetencia customer="DEMO" competencia="2026-10" />);
    expect(button("Fretes dos pedidos da competência")).toBeUndefined();
    mocks.role = "financeiro";
    await render(<FretesDaCompetencia customer="DEMO" competencia="2026-10" />);
    expect(mocks.listar).not.toHaveBeenCalled();
    await click("Fretes dos pedidos da competência");
    await vi.waitFor(() =>
      expect(button("Ver frete do pedido PED-1")).toBeTruthy(),
    );
    expect(mocks.listar).toHaveBeenCalledWith("DEMO", "2026-10", null);
  });
});
