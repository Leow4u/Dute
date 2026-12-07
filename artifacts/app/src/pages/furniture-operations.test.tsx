// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { FurnitureSnapshot } from "@/lib/furniture";

const mocks = vi.hoisted(() => ({
  data: null as FurnitureSnapshot | null,
  mutate: vi.fn().mockResolvedValue({}),
  model: "mobiliario",
}));
vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({
    code: "Itaú",
    active: {
      name: "Itaú Unibanco",
      profile: { template: { key: mocks.model } },
    },
  }),
}));
vi.mock("@/lib/furniture", () => ({
  useFurniture: () => ({ data: mocks.data, isPending: false, isError: false }),
  useFurnitureCommand: () => ({ mutateAsync: mocks.mutate }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({}),
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data:
      queryKey[0] === "warehouse-positions"
        ? {
            items: [
              { code: "PISO A", customer_code: "Itaú", status: "active" },
            ],
          }
        : [],
    isSuccess: true,
  }),
}));
vi.mock("@/lib/furniture-photo", () => ({
  uploadFurniturePhoto: vi.fn(),
  FurniturePhoto: () => null,
}));
import FurnitureOperations from "./furniture-operations";

let root: Root;
let node: HTMLDivElement;
function button(title: string) {
  return Array.from(node.querySelectorAll("button")).find(
    (el) => el.textContent === title,
  );
}
async function click(title: string) {
  const target = button(title);
  expect(target, title).toBeDefined();
  await act(async () => target!.click());
}
async function render() {
  await act(async () => root.render(<FurnitureOperations />));
}

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, "", "/");
  mocks.model = "mobiliario";
  mocks.mutate.mockClear();
  mocks.data = {
    enabled: true,
    admin: false,
    internal: true,
    writable: null,
    stocks: [
      { id: "obra", name: "Obras" },
      { id: "ti", name: "TI" },
    ],
    balances: [
      {
        id: "pat1",
        asset_id: "pat1",
        asset_tag: "IT0001",
        name: "Monitor",
        sku: "MON",
        stock_id: "obra",
        location: "A-01",
        condition: "bom",
        quantity: 1,
        reserved: 1,
        blocked: 0,
      },
      {
        id: "pat2",
        asset_id: "pat2",
        asset_tag: "IT0002",
        name: "Monitor",
        sku: "MON",
        stock_id: "obra",
        location: "B-02",
        condition: "bom",
        quantity: 1,
        reserved: 0,
        blocked: 0,
      },
    ],
    reservations: [
      {
        id: "req",
        stock_id: "obra",
        sku: "MON",
        status: "active",
        quantity: 1,
        allocations: [{ balance_id: "pat1", quantity: 1 }],
      },
    ],
    grants: [],
    projects: [],
    products: [],
    shipments: [],
    services: [],
    receipts: [],
    history: [],
  };
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});

it("abre o estoque do vínculo e exige nova seleção se a área sair da conta", async () => {
  window.history.replaceState(
    null,
    "",
    "/pedidos?customer_code=Ita%C3%BA&stock_id=ti",
  );
  await render();
  expect(node.querySelector("select")!.value).toBe("ti");
  expect(node.textContent).not.toContain("Monitor · IT0001");

  mocks.data!.stocks = mocks.data!.stocks.filter((stock) => stock.id !== "ti");
  await render();
  expect(node.querySelector("select")!.value).toBe("");
  expect(node.textContent).toContain("O estoque solicitado está indisponível");
  expect(button("Recebimento e guarda")).toBeUndefined();
});

it("mantém as operações fora do piloto e as permissões administrativas restritas", async () => {
  mocks.data!.enabled = false;
  await render();
  expect(node.textContent).toContain("aguarda ativação");
  expect(button("Ativar modelo")).toBeUndefined();
  expect(button("Separação e entrega")).toBeUndefined();
  mocks.data!.admin = true;
  await render();
  expect(button("Ativar modelo")).toBeDefined();
  expect(node.querySelector('a[href="/estoque/gerenciar"]')?.textContent).toBe(
    "Gerenciar estoques e acessos",
  );
  expect(button("Confirmar despacho")).toBeUndefined();
});

it("mostra a consulta do saldo e a etiqueta, mas oculta a transferência em modo leitura", async () => {
  mocks.data!.writable = [];
  await render();
  await click("Monitor · IT0002 · B-02");
  expect(button("Imprimir etiqueta")).toBeDefined();
  expect(button("Confirmar transferência")).toBeUndefined();
  await click("Recebimento e guarda");
  expect(button("Registrar recebimento")).toBeUndefined();
});

it("permite escolher o patrimônio físico de uma reserva por quantidade na separação", async () => {
  await render();
  await click("Separação e entrega");
  const reserve = node.querySelector<HTMLSelectElement>("form select")!;
  await act(async () => {
    reserve.value = "req";
    reserve.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const piece = node.querySelector<HTMLInputElement>('input[value="pat2"]')!;
  await act(async () => piece.click());
  const destination = node.querySelector<HTMLInputElement>(
    'input[name="destination"]',
  )!;
  destination.value = "Agência Central";
  await click("Abrir separação");
  expect(mocks.mutate).toHaveBeenCalledWith({
    action: "shipment.create",
    data: {
      items: [{ reservation_id: "req", quantity: 1, asset_ids: ["pat2"] }],
      destination: "Agência Central",
    },
  });
});

it("oferece atribuição integral de saldo da Geral ao administrador, incluindo a reserva", async () => {
  mocks.data!.admin = true;
  mocks.data!.stocks[0] = { id: "geral", name: "Geral" };
  mocks.data!.balances[0]!.stock_id = "geral";
  mocks.data!.balances[0]!.migrated = true;
  mocks.data!.balances[0]!.quantity = 2;
  await render();
  await click("Monitor · IT0001 · A-01");
  expect(button("Confirmar transferência")).toBeUndefined();
  expect(button("Recebimento e guarda")).toBeUndefined();
  const target = node.querySelector<HTMLSelectElement>(
    'select[name="target_stock_id"]',
  )!;
  target.value = "ti";
  await click("Atribuir à área");
  expect(mocks.mutate).toHaveBeenCalledWith({
    action: "migration.assign",
    data: { balance_id: "pat1", target_stock_id: "ti" },
  });
});

it("oferece apenas estoques operacionais como destino de uma transferência", async () => {
  mocks.data!.stocks.push({ id: "geral", name: "Geral" });
  await render();
  await click("Monitor · IT0002 · B-02");
  const targets = node.querySelectorAll<HTMLOptionElement>(
    'select[name="target_stock_id"] option',
  );
  expect([...targets].map((opt) => opt.value)).toEqual(["", "ti"]);
});

it("combina itens de várias reservas da mesma obra em uma única remessa", async () => {
  mocks.data!.reservations.push({
    id: "chairs",
    stock_id: "obra",
    sku: "CAD",
    status: "active",
    quantity: 4,
    allocations: [],
  });
  await render();
  await click("Separação e entrega");
  const choose = async (element: HTMLSelectElement, value: string) => {
    await act(async () => {
      element.value = value;
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };
  await choose(node.querySelector<HTMLSelectElement>("form select")!, "req");
  await click("Adicionar outra reserva");
  await choose(
    node.querySelectorAll<HTMLSelectElement>("form select")[1]!,
    "chairs",
  );
  node.querySelector<HTMLInputElement>('input[name="qty-1"]')!.value = "3";
  node.querySelector<HTMLInputElement>('input[name="destination"]')!.value =
    "Obra Norte";
  await click("Abrir separação");
  expect(mocks.mutate).toHaveBeenCalledWith({
    action: "shipment.create",
    data: {
      destination: "Obra Norte",
      items: [
        { reservation_id: "req", quantity: 1 },
        { reservation_id: "chairs", quantity: 3 },
      ],
    },
  });
});

it("agrega áreas lógicas por posição física e desconsidera saldo já expedido", async () => {
  const { furniturePositions } = await import("./furniture-operations/map");
  const snapshot = mocks.data!;
  snapshot.balances = [
    { id: "1", stock_id: "obra", quantity: 8, location: "Piso A", area_m2: 3 },
    { id: "2", stock_id: "ti", quantity: 1, location: "PISO A", area_m2: 4 },
    { id: "3", stock_id: "ti", quantity: 1, location: "PISO B" },
    { id: "4", stock_id: "ti", quantity: 0, location: "PISO C", area_m2: 9 },
  ];
  const positions = furniturePositions(snapshot, [], "Itaú");
  expect(
    positions.map((p) => [p.code, p.area, p.balances.length, p.unmeasured]),
  ).toEqual([
    ["PISO A", 7, 2, 0],
    ["PISO B", 0, 1, 1],
  ]);
});

it("exige a condição real ao guardar uma chegada antiga sem inspeção", async () => {
  mocks.data!.receipts.push({
    id: "legacy",
    kind: "receipt",
    status: "received",
    migrated: true,
    quantity: 2,
    sku: "CAD",
    stock_id: "obra",
  });
  await render();
  await click("Recebimento e guarda");
  const form = button("Confirmar guarda")!.closest("form")!;
  form.querySelector<HTMLSelectElement>('[name="location"]')!.value = "PISO A";
  const condition =
    form.querySelector<HTMLSelectElement>('[name="condition"]')!;
  expect(condition.value).toBe("");
  await click("Confirmar guarda");
  expect(mocks.mutate).not.toHaveBeenCalled();
  condition.value = "danificado";
  await click("Confirmar guarda");
  expect(mocks.mutate).toHaveBeenCalledWith({
    action: "receipt.store",
    data: {
      receipt_id: "legacy",
      location: "PISO A",
      volume: "peca",
      condition: "danificado",
    },
  });
});

it("só confirma a entrega com recebedor ou canhoto", async () => {
  mocks.data!.shipments.push({
    id: "S",
    status: "dispatched",
    stock_id: "obra",
    sku: "MON",
    quantity: 1,
    destination: "Obra",
    allocations: [],
  });
  await render();
  await click("Separação e entrega");
  await click("Confirmar entrega");
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(node.textContent).toContain("Informe o recebedor");
  node.querySelector<HTMLInputElement>('[name="recipient"]')!.value = "Maria";
  await click("Confirmar entrega");
  expect(mocks.mutate).toHaveBeenCalledWith({
    action: "shipment.deliver",
    data: { shipment_id: "S", proof: "Maria" },
  });
});
