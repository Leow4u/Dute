// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RevisaoDosServicos,
  revisarLinha,
} from "@/components/billing/revisao-dos-servicos";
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
const cotacao = {
  status: "calculated",
  source: "table",
  amount_cents: 1935,
  rate_id: "demo-peso",
  rate_name: "Tarifa de teste",
  table_version: 3,
  basis: "weight_kg",
  quantity: 4.5,
} as const;
function campo(label: string) {
  const wrapper = [...document.body.querySelectorAll("label")].find(
    (el) => el.textContent?.trim() === label,
  );
  expect(wrapper, label).toBeTruthy();
  const result = wrapper!.querySelector("input");
  expect(result).toBeTruthy();
  return result!;
}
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
  it("o armazém informa apenas a medida ausente, mantém o peso conferido e não recebe cotação", async () => {
    const measures = { weight_kg: 4.5, length_cm: null, volume_m3: null };
    mocks.ler.mockResolvedValue({
      ...row,
      freight: {
        ...row.freight,
        measurements: measures,
        package_measurements: measures,
        manual_measurements: { ...measures, weight_kg: 6 },
      },
      finance: { ...row.finance!, quote: cotacao },
    });
    mocks.salvar.mockResolvedValue({
      ...row,
      freight: { ...row.freight, version: 5 },
    });
    await open();
    expect(document.body.textContent).toContain("4,5 kg · Dos volumes");
    expect(document.body.textContent).not.toContain("Tarifa de teste");
    await click("Informar medidas");
    expect(button("Editar transporte").disabled).toBe(true);
    await act(async () => write(campo("Maior lado dos volumes (cm)"), "32,5"));
    await click("Salvar medidas");
    await vi.waitFor(() =>
      expect(mocks.salvar).toHaveBeenCalledWith(
        "pedido-1",
        4,
        expect.any(String),
        { measurements: { length_cm: 32.5 } },
      ),
    );
  });
  it.each([false, true])(
    "o financeiro aceita a versão da tabela e pode optar por um valor ajustado (ajuste %s)",
    async (ajustar) => {
      mocks.role = "financeiro";
      mocks.ler.mockResolvedValue({
        ...row,
        finance: { ...row.finance!, quote: cotacao },
      });
      mocks.salvar.mockResolvedValue({
        ...row,
        freight: { ...row.freight, version: 5 },
      });
      await open();
      expect(document.body.textContent).toContain(
        "Tarifa de teste · Versão 3 · 4,5 kg",
      );
      await click("Usar valor sugerido");
      expect(campo("Valor ao cliente (R$)").value).toBe("19,35");
      if (ajustar)
        await act(async () => write(campo("Valor ao cliente (R$)"), "20,00"));
      await click("Salvar valores");
      await vi.waitFor(() =>
        expect(mocks.salvar).toHaveBeenCalledWith(
          "pedido-1",
          4,
          expect.any(String),
          {
            finance: {
              billing_basis: "separate",
              quoted_cost_cents: 1400,
              actual_cost_cents: 1200,
              customer_charge_cents: ajustar ? 2000 : 1935,
              ...(!ajustar && {
                accepted_quote: {
                  rate_id: "demo-peso",
                  table_version: 3,
                  amount_cents: 1935,
                },
              }),
            },
          },
        ),
      );
    },
  );
  it("a edição posterior do custo envia somente a identidade do aceite e preserva o valor aprovado", async () => {
    mocks.role = "financeiro";
    const accepted = { ...cotacao, rate_name: "Nome arquivado" };
    mocks.ler.mockResolvedValue({
      ...row,
      finance: {
        ...row.finance!,
        quote: cotacao,
        accepted_quote: accepted,
        customer_charge_cents: 1935,
      },
    });
    mocks.salvar.mockResolvedValue({
      ...row,
      freight: { ...row.freight, version: 5 },
    });
    await open();
    await click("Editar valores");
    await act(async () => write(campo("Custo realizado (R$)"), "13,00"));
    await click("Salvar valores");
    await vi.waitFor(() =>
      expect(mocks.salvar).toHaveBeenCalledWith(
        "pedido-1",
        4,
        expect.any(String),
        {
          finance: {
            billing_basis: "separate",
            quoted_cost_cents: 1400,
            actual_cost_cents: 1300,
            customer_charge_cents: 1935,
            accepted_quote: {
              rate_id: "demo-peso",
              table_version: 3,
              amount_cents: 1935,
            },
          },
        },
      ),
    );
  });
  it("o abastecimento já apurado não pede nova validação nem admite cobrar frete adicional", async () => {
    mocks.role = "admin";
    const finance = {
      ...row.finance!,
      billing_basis: "wms_supply",
      covered_by_wms: true,
      quote: { ...cotacao, source: "wms_supply" },
    };
    mocks.ler.mockResolvedValue({ ...row, finance });
    await open();
    expect(document.body.textContent).toContain("Apurado no WMS");
    expect(button("Validar frete")).toBeUndefined();
    expect(button("Usar valor sugerido")).toBeUndefined();
    await click("Editar valores");
    const base = document.body.querySelector("select")!;
    expect(base.value).toBe("wms_supply");
    expect(base.disabled).toBe(true);
    expect(document.body.textContent).not.toContain("Valor ao cliente (R$)");
  });
  it("um frete fechado preserva valores, medidas e origem para consulta", async () => {
    mocks.role = "admin";
    const measures = { weight_kg: null, length_cm: 9, volume_m3: null };
    mocks.ler.mockResolvedValue({
      ...row,
      freight: {
        ...row.freight,
        measurements: measures,
        measurements_locked: true,
      },
      finance: {
        ...row.finance!,
        quote: cotacao,
        locked: true,
        locked_reason: "Frete incluído na fatura de teste.",
      },
    });
    await open();
    expect(document.body.textContent).toContain(
      "Frete incluído na fatura de teste.",
    );
    expect(button("Informar medidas")).toBeUndefined();
    expect(button("Editar valores")).toBeUndefined();
    expect(button("Usar valor sugerido")).toBeUndefined();
    expect(button("Validar frete")).toBeUndefined();
  });
  it("o fechamento encaminha a edição do frete aprovado ao pedido de origem", async () => {
    const linha = {
      price_list_id: "order_freight:pedido-1",
      grupo: "transporte",
      item: "Frete do pedido PED-1",
      unidade: "pedido",
      qtde: 1,
      valor_unit: 19.35,
      total: 19.35,
      auto: true,
      auto_source: "order_freight",
    };
    await render(
      <RevisaoDosServicos
        itens={[revisarLinha(linha)]}
        editavel={true}
        alterar={vi.fn()}
        somenteExcecoes={false}
        filtrar={vi.fn()}
        fichaDoFrete={(id) => <button>{id}</button>}
      />,
    );
    expect(button("pedido-1")).toBeTruthy();
    expect(button("Ajustar")).toBeUndefined();
    expect(document.body.textContent).toContain("Valor ao cliente aprovado");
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
