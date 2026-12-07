// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { closedInvoices } from "@/lib/billing-insights";
import { buildInvoiceView } from "@/lib/invoice-view";
import { InvoiceDocument } from "./invoice-document";

const line = { grupo: "armazenamento", item: "Posição de pallet", qtde: 8, unidade: "pallet", valor_unit: 17, total: 136 };
const month = "2026-05";

function documentFor(record: Record<string, unknown>, draft = false) {
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(
    <InvoiceDocument competencia={month} customerName="Conta de demonstração" view={buildInvoiceView(record)} draft={draft} />,
  );
  return node.querySelector(".print-area")!;
}

describe("pallets de móveis na fatura impressa e no portal", () => {
  it("a prévia e a publicação imprimem o mesmo detalhe na armazenagem com uma só linha de cobrança", () => {
    const stored = { ...line, furniture_pallet_qty: 3 };
    const published = { status: "emitido", competencia: month, lines: [stored], total: 136 };
    const preview = { grupos: [{ grupo: line.grupo, itens: [stored] }], total: 136 };
    for (const document of [documentFor(preview, true), documentFor(published)]) {
      const service = document.querySelector(".invoice-service")!;
      expect(service.querySelector("td")!.textContent).toContain("Posição de palletPallets de móveis · 3 de 8 no total");
      expect(document.querySelector(".invoice-group")!.textContent).not.toContain("Pallets de móveis");
      expect(service.querySelector('[data-cell-label="Valor unitário"]')!.textContent).toMatch(/17,00/);
      expect(service.querySelector('[data-cell-label="Total"]')!.textContent).toMatch(/136,00/);
      expect(document.querySelectorAll("tbody tr")).toHaveLength(2); // Cabeçalho do grupo e único serviço.
      expect(document.querySelector("tbody tr:last-child td:last-child")!.textContent).toMatch(/136,00/);
    }
    const invoices = closedInvoices([published, { ...published, status: "aberto" }]);
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({ total: 136, pallets: { group: line.grupo, furniture: 3, total: 8 } });
  });

  it("zero informado aparece inclusive para um mês sem pallets cobrados", () => {
    const doc = documentFor({ lines: [{ ...line, qtde: 0, total: 0, furniture_pallet_qty: 0 }], total: 0 });
    expect(doc.textContent).toContain("Pallets de móveis · 0 de 0 no total");
    expect(doc.querySelector("tbody")).toBeNull();
  });

  it("informação inválida ou registro sem quantidade confirmada não aparece na fatura", () => {
    for (const raw of [{ ...line, furniture_pallet_qty: 9 }, { ...line, furniture_pallet_qty: 0.3 }, { ...line, qtde: null, furniture_pallet_qty: 0 }]) {
      expect(documentFor({ lines: [raw] }).textContent).not.toContain("Pallets de móveis");
    }
  });

  it("o histórico sem informação de pallets mantém o documento antigo", () => {
    for (const legacy of [line, { ...line, furniture_pallet_qty: null }, { ...line, item: "Móveis em estoque", unidade: "peça" }]) {
      expect(documentFor({ lines: [legacy] }).textContent).not.toContain("Pallets de móveis");
    }
  });
});
