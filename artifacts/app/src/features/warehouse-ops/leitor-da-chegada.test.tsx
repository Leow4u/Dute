// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LeitorDaChegada } from "./leitor-da-chegada";
import type { CaixaDaChegada } from "@/lib/wms/caixas-do-recebimento";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  scan: vi.fn(),
  announce: vi.fn(),
}));
vi.mock("@/lib/wms/caixas-do-recebimento", () => ({
  iniciarCaixa: api.start,
  lerPecaDaCaixa: api.scan,
  pedidoFoiRejeitado: (e: { code?: string }) => e.code === "invalid-argument",
}));
vi.mock("@/lib/carregando/anunciador", () => ({
  useAnuncio: () => api.announce,
}));
vi.mock("@/lib/firebase", () => ({
  firebaseAuth: { currentUser: { uid: "operador" } },
}));
const line = {
  inbound_item_id: "item-1",
  sku_code: "SHIRT",
  product_name: "Camisa",
  client_item_code: "CAM-M",
  size: "M",
  line_number: 1,
  counted_qty: 1,
};
function box(code: string, alias: string): CaixaDaChegada {
  return {
    code,
    supplier_box_code: alias,
    arrival_expected_boxes: 2,
    lines: [],
    unit_count: 0,
    status: "counting",
    location_id: "",
    length_m: null,
    width_m: null,
    height_m: null,
    gross_weight_kg: null,
    allow_stacking: false,
    allow_tilt: false,
    conference_revision: 0,
    refused_positions: [],
  };
}
const first = box("CX-000001", "ORIGEM-1"),
  second = box("CX-000002", "ORIGEM-2");
function Frame({ initial }: { initial: CaixaDaChegada[] }) {
  const [boxes, setBoxes] = useState(initial);
  return (
    <LeitorDaChegada
      boxes={boxes}
      items={[
        {
          id: "item-1",
          sku_code: "SHIRT",
          client_item_code: "CAM-M",
          photo_url: "/camisa.png",
          expected_quantity: 1,
        },
      ]}
      scope={{ customer_code: "BTG", receipt_id: "NF1" }}
      updateBox={(next) =>
        setBoxes((prev) => [...prev.filter((b) => b.code !== next.code), next])
      }
      refresh={async () => {}}
      onCloseBox={() => {}}
      onReview={() => {}}
    />
  );
}
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sessionStorage.clear();
  vi.resetAllMocks();
  const div = document.createElement("div");
  document.body.append(div);
  root = createRoot(div);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function scan(code: string) {
  const field = document.querySelector<HTMLInputElement>(
    "#supplier-receipt-scan",
  )!;
  field.value = code;
  field.form!.dispatchEvent(
    new Event("submit", { bubbles: true, cancelable: true }),
  );
}
describe("leitor da chegada", () => {
  it("completa o romaneio antes de abrir caixa e lançar unidade, preservando a foto e a divergência", async () => {
    api.start.mockResolvedValue({ box: second });
    api.scan.mockResolvedValue({
      line: { ...line, counted_qty: 2 },
      inbound_item: { id: "item-1", boxed_qty: 2 },
      draft_unit_count: 2,
      conference_revision: 1,
    });
    await act(async () => root.render(<Frame initial={[first]} />));
    await act(async () => {
      scan("ORIGEM-1");
      scan("CAM-M");
    });
    expect(api.start).not.toHaveBeenCalled();
    expect(api.scan).not.toHaveBeenCalled();
    await act(async () => scan("ORIGEM-2"));
    expect(api.start).toHaveBeenCalledWith(
      expect.objectContaining({
        expected_boxes: 2,
        supplier_box_code: "ORIGEM-2",
      }),
    );
    await act(async () => scan("CX-000001"));
    const input = document.querySelector<HTMLInputElement>(
      "#supplier-receipt-scan",
    )!;
    input.focus();
    await act(async () => scan("CAM-M"));
    expect(api.scan).toHaveBeenCalledWith(
      expect.objectContaining({
        box_code: first.code,
        barcode: "CAM-M",
        idempotency_key: expect.any(String),
      }),
    );
    expect(document.activeElement).toBe(input);
    expect(
      document.querySelector("[data-scan-state=difference] img"),
    ).not.toBeNull();
  });
  it("retenta a primeira leitura com a chave original antes de enviar a próxima leitura rápida", async () => {
    api.scan
      .mockRejectedValueOnce(new Error("Sem rede"))
      .mockResolvedValue({
        line,
        inbound_item: { id: "item-1", boxed_qty: 1 },
        draft_unit_count: 1,
        conference_revision: 1,
      });
    await act(async () => root.render(<Frame initial={[first, second]} />));
    await act(async () => scan("ORIGEM-1"));
    await act(async () => {
      scan("CAM-M");
      scan("CAM-M");
    });
    expect(api.scan).toHaveBeenCalledTimes(1);
    const retry = [...document.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Tentar novamente"),
    )!;
    await act(async () => retry.click());
    expect(api.scan).toHaveBeenCalledTimes(3);
    const keys = api.scan.mock.calls.map((args) => args[0].idempotency_key);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(sessionStorage.length).toBe(0);
  });
});
