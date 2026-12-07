// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FurnitureSnapshot } from "@/lib/furniture";
import { Anunciador } from "@/lib/carregando/anunciador";
import { FurniturePortalView, type FurnitureSection } from "./furniture";
import { ShipmentProof, FurnitureInvoices } from "./furniture-documents";
import { stockGroups, eligibleAsset, unclaimedReturn } from "./furniture-stock";

const space = { id: "espacos", name: "Gestão de Espaços" };
const building = { id: "predial", name: "Predial" };
const data: FurnitureSnapshot = {
  admin: false,
  internal: false,
  enabled: true,
  writable: [space.id],
  stocks: [space, building],
  projects: [
    {
      id: "agencia",
      name: "Reforma da agência",
      address: "Rua Dois, 10",
      status: "active",
      stock_ids: [space.id, building.id],
    },
  ],
  products: [
    { id: "m1", sku: "m1", name: "Cadeira", tracking: "quantity" },
    { id: "t1", sku: "t1", name: "Monitor", tracking: "piece" },
  ],
  balances: [
    {
      id: "e1",
      stock_id: space.id,
      sku: "m1",
      quantity: 20,
      reserved: 8,
      blocked: 0,
      location: "A-1",
      condition: "bom",
    },
    {
      id: "p1",
      stock_id: building.id,
      sku: "m1",
      quantity: 10,
      reserved: 0,
      blocked: 0,
      location: "A-1",
      condition: "bom",
    },
    {
      id: "pat123",
      stock_id: space.id,
      sku: "t1",
      quantity: 1,
      reserved: 0,
      blocked: 0,
      asset_id: "pat123",
      asset_tag: "PAT-456",
      serial: "SeR19",
      location: "A-1",
      condition: "bom",
    },
  ],
  reservations: [
    {
      id: "res1",
      stock_id: space.id,
      sku: "m1",
      quantity: 8,
      status: "active",
      project_id: "agencia",
    },
  ],
  shipments: [],
  receipts: [
    {
      id: "rec1",
      kind: "receipt",
      status: "received",
      stock_id: space.id,
      sku: "m1",
      quantity: 3,
    },
  ],
  services: [],
  grants: [],
  history: [],
};
const send = vi.fn(
  async (_action: string, _data: Record<string, unknown>) => ({}),
);
let root: Root;
let host: HTMLDivElement;
async function open(section: FurnitureSection, snapshot = data) {
  function View() {
    const [stock, selectStock] = useState(
      snapshot.stocks.length === 1 ? snapshot.stocks[0].id : "",
    );
    return (
      <FurniturePortalView
        section={section}
        snapshot={snapshot}
        submit={send}
        stock={stock}
        selectStock={selectStock}
      />
    );
  }
  await act(async () =>
    root.render(
      <>
        <Anunciador />
        <View />
      </>,
    ),
  );
}
function button(text: string, root: ParentNode = document) {
  const node = [...root.querySelectorAll("button")].find(
    (el) =>
      (el.querySelector("[data-camada][data-atual]") ?? el).textContent ===
      text,
  );
  if (!node) throw new Error("Botão ausente " + text);
  return node;
}
async function click(text: string, root?: ParentNode) {
  await act(async () => button(text, root).click());
}
function change(input: HTMLSelectElement | HTMLInputElement, value: string) {
  const proto =
    input instanceof HTMLInputElement
      ? HTMLInputElement.prototype
      : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, value);
  input.dispatchEvent(
    new Event(input instanceof HTMLInputElement ? "input" : "change", {
      bubbles: true,
    }),
  );
}
beforeEach(() => {
  send.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});
describe("estoque por área no portal", () => {
  it("separa por estoque mesmo no mesmo endereço, separa recebimento e localiza patrimônio e série", () => {
    const chairs = stockGroups(data, "", "cadeira");
    expect(
      chairs.map((s) => [s.stock, s.available, s.reserved, s.receiving]),
    ).toEqual([
      [space.id, 12, 8, 3],
      [building.id, 10, 0, 0],
    ]);
    for (const code of ["pat-456", "ser19"])
      expect(stockGroups(data, space.id, code).map((row) => row.sku)).toEqual([
        "t1",
      ]);
    expect(stockGroups(data, building.id, "ser19")).toEqual([]);
  });
  it("a vista consolidada permite reservar apenas no estoque com permissão de movimentação", async () => {
    await open("estoque");
    const rows = [...host.querySelectorAll("tbody tr")];
    expect(
      rows
        .find((row) => row.textContent?.includes("Predial"))
        ?.querySelector("td:last-child button"),
    ).toBeNull();
    expect(
      rows.find((row) => row.textContent?.includes("Gestão de Espaços"))
        ?.textContent,
    ).toContain("Reservar");
    await act(async () => change(host.querySelector("select")!, building.id));
    expect(host.textContent).not.toContain("Monitor");
    expect(host.querySelector("tbody tr")?.textContent).not.toContain(
      "Reservar",
    );
  });
  it("uma reserva por patrimônio envia o identificador, a obra e o estoque da peça", async () => {
    await open("estoque");
    await click("Monitor");
    await click("Reservar esta peça");
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () =>
      change(dialog.querySelector('select[name="project"]')!, "agencia"),
    );
    await click("Reservar material", dialog);
    expect(send).toHaveBeenCalledWith("reserve", {
      stock_id: space.id,
      sku: "t1",
      project_id: "agencia",
      quantity: 1,
      asset_id: "pat123",
    });
  });
  it("mantém o foco e impede o segundo envio enquanto a reserva aguarda confirmação", async () => {
    let complete!: () => void;
    send.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () => resolve({});
        }),
    );
    await open("estoque");
    await click("Monitor");
    await click("Reservar esta peça");
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const confirm = button("Reservar material", dialog);
    await act(async () => confirm.click());
    expect(document.activeElement).toBe(confirm);
    expect(confirm.getAttribute("aria-disabled")).toBe("true");
    expect(confirm.disabled).toBe(false);
    expect(button("Voltar", dialog).getAttribute("aria-disabled")).toBe("true");
    await act(async () => {
      confirm.click();
      dialog.querySelector("form")!.requestSubmit();
      button("Voltar", dialog).click();
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(dialog.isConnected).toBe(true);
    await act(async () => complete());
    expect(dialog.isConnected).toBe(false);
    expect(host.querySelector("[data-anunciador]")?.textContent).toContain(
      "Reserva registrada",
    );
  });
  it("uma retirada parcial usa a reserva, mantém o destino da obra e confirma a quantidade escolhida", async () => {
    await open("obras");
    await click("Solicitar retirada");
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => {
      change(dialog.querySelector('input[name="quantity"]')!, "5");
      change(dialog.querySelector('input[name="date"]')!, "2099-12-12");
    });
    await click("Solicitar retirada", dialog);
    expect(send).toHaveBeenCalledWith("shipment.create", {
      reservation_id: "res1",
      quantity: 5,
      destination: "Rua Dois, 10",
      date: "2099-12-12",
    });
  });

  it("agrupa uma etapa somente com as reservas da mesma área e obra", async () => {
    const otherStock = {
      ...data.reservations[0],
      id: "r3",
      stock_id: building.id,
    };
    const secondLine = {
      ...data.reservations[0],
      id: "r2",
      sku: "t1",
      quantity: 2,
    };
    await open("obras", {
      ...data,
      reservations: [...data.reservations, secondLine, otherStock],
    });
    await click("Solicitar retirada");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('input[name="quantity.r3"]')).toBeNull();
    await act(async () => {
      change(dialog.querySelector('input[name="quantity"]')!, "5");
      change(dialog.querySelector('input[name="quantity.r2"]')!, "1");
      change(dialog.querySelector('input[name="date"]')!, "2099-12-12");
    });
    await click("Solicitar retirada", dialog);
    expect(send).toHaveBeenCalledWith("shipment.create", {
      items: [
        { reservation_id: "res1", quantity: 5 },
        { reservation_id: "r2", quantity: 1 },
      ],
      destination: "Rua Dois, 10",
      date: "2099-12-12",
    });
  });
  it("oferece reserva de uma peça coberta por reserva genérica somente se puder substituí-la", () => {
    const original = { ...data.balances[2], sku: "t1", reserved: 1 };
    const replacement = {
      ...data.balances[2],
      id: "pat457",
      asset_id: "pat457",
    };
    const reservation = {
      id: "r",
      stock_id: space.id,
      sku: original.sku,
      quantity: 1,
      status: "active",
      allocations: [{ balance_id: original.id, quantity: 1 }],
    };
    const scoped = {
      ...data,
      balances: [original, replacement],
      reservations: [reservation],
    };
    expect(eligibleAsset(scoped, original)).toBe(true);
    expect(
      eligibleAsset(
        {
          ...scoped,
          balances: [original, { ...replacement, stock_id: building.id }],
        },
        original,
      ),
    ).toBe(false);
    expect(
      eligibleAsset(
        {
          ...scoped,
          reservations: [{ ...reservation, asset_id: original.id }],
        },
        original,
      ),
    ).toBe(false);
  });
  it("limita nova devolução à quantidade entregue ainda sem pedido de retorno", () => {
    const shipment = {
      id: "retirada",
      allocations: [{ balance_id: "e1", quantity: 5 }],
    };
    const returned = {
      id: "serv",
      kind: "return",
      balance_id: "e1",
      shipment_id: "retirada",
      quantity: 3,
      status: "completed",
    };
    expect(
      unclaimedReturn({ ...data, services: [returned] }, shipment, "e1"),
    ).toBe(2);
    expect(
      unclaimedReturn(
        { ...data, services: [{ ...returned, status: "cancelled" }] },
        shipment,
        "e1",
      ),
    ).toBe(5);
  });

  it("imprime apenas a parcela entregue da remessa autorizada pelo servidor", async () => {
    const shipped = {
      id: "env1",
      sku: "m1",
      stock_id: space.id,
      project_id: "agencia",
      status: "delivered",
      quantity: 5,
      destination: "Rua Dois, 10",
      proof: "Maria Lopes",
    };
    const hidden = {
      ...shipped,
      id: "env2",
      stock_id: "financeiro",
      proof: "Recebedor de outra área",
    };
    await act(async () =>
      root.render(
        <ShipmentProof
          data={{ ...data, shipments: [shipped, hidden] }}
          id="env1"
          customer="Conta de teste"
        />,
      ),
    );
    expect(host.querySelector(".print-area")?.textContent).toContain(
      "Maria Lopes",
    );
    expect(host.querySelector(".print-area")?.textContent).not.toContain(
      "Recebedor de outra área",
    );
    await act(async () =>
      root.render(
        <ShipmentProof
          data={{ ...data, shipments: [shipped, hidden] }}
          id="env2"
          customer="Conta de teste"
        />,
      ),
    );
    expect(host.textContent).toContain("Comprovante indisponível");
    expect(host.querySelector(".print-area")).toBeNull();
  });
  it("só imprime uma fatura quando o snapshot contém a concessão financeira", async () => {
    const billing: FurnitureSnapshot = {
      ...data,
      billing: {
        invoices: [
          {
            id: "fat",
            competencia: "2026-10",
            status: "emitido",
            total_cents: 12000,
            linhas: [
              {
                item: "Armazenagem",
                quantidade: 4,
                unidade: "posição",
                total_cents: 12000,
              },
            ],
          },
        ],
      },
    };
    await act(async () => root.render(<FurnitureInvoices data={billing} />));
    await click("Ver fatura");
    expect(host.querySelector(".print-area")?.textContent).toContain(
      "Armazenagem",
    );
    await act(async () => root.render(<FurnitureInvoices data={data} />));
    expect(host.querySelector(".print-area")).toBeNull();
    expect(host.textContent).not.toContain("120,00");
  });

  it("permite avisar material destinado à obra antes do recebimento", async () => {
    await open("estoque");
    await click("Avisar envio");
    const dialog = document.querySelector('[role="dialog"]')!;
    await act(async () => {
      change(dialog.querySelector('select[name="sku"]')!, "m1");
      change(dialog.querySelector('select[name="project"]')!, "agencia");
      change(dialog.querySelector('input[name="quantity"]')!, "6");
    });
    await click("Avisar envio", dialog);
    expect(send).toHaveBeenCalledWith("receipt.notice", {
      stock_id: space.id,
      sku: "m1",
      project_id: "agencia",
      quantity: 6,
    });
  });
  it("seis peças conferidas, cinco aptas e uma avariada mostram cinco reservadas e uma pendente na obra", async () => {
    const notices = [
      {
        id: "n",
        stock_id: space.id,
        sku: "m1",
        kind: "notice",
        status: "complete",
        quantity: 6,
        received_quantity: 6,
        project_id: "agencia",
      },
      {
        id: "r",
        stock_id: space.id,
        sku: "m1",
        kind: "receipt",
        status: "stored",
        quantity: 5,
        blocked_quantity: 0,
        project_id: "agencia",
      },
      {
        id: "blocked",
        stock_id: space.id,
        sku: "m1",
        kind: "receipt",
        status: "stored",
        quantity: 1,
        blocked_quantity: 1,
        balance_id: "bad",
        project_id: "agencia",
      },
    ];
    const scoped = {
      ...data,
      receipts: notices,
      balances: [
        ...data.balances,
        {
          id: "bad",
          stock_id: space.id,
          sku: "m1",
          quantity: 1,
          reserved: 0,
          blocked: 1,
        },
      ],
      reservations: [{ ...data.reservations[0], quantity: 5 }],
    };
    await open("obras", scoped);
    const summary = host.querySelector(
      'dl[aria-label="Quantidades das obras exibidas"]',
    )!;
    const values = Object.fromEntries(
      [...summary.querySelectorAll("div")].map((row) => [
        row.querySelector("dt")?.textContent,
        row.querySelector("dd")?.textContent,
      ]),
    );
    expect(values).toMatchObject({
      "Previstas ou pendentes": "1",
      "Reservadas para retirada": "5",
    });
    expect(host.textContent).toContain("Pendente por conservação");
  });
});
