import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { revisarLinha, RevisaoDosServicos } from "./revisao-dos-servicos";

it("mostra a caixa da NF e a entrada de peças nas respectivas origens da cobrança", () => {
  const servicos = [
    {
      source: "recebimento_caixas",
      nome: "Recebimento por caixa",
      quantidade: 4,
      tarifa: 10,
      unidade: "caixas",
    },
    {
      source: "mov_entrada_pecas",
      nome: "Recebimento por peça",
      quantidade: 600,
      tarifa: 0.2,
      unidade: "peças",
    },
  ];
  const itens = servicos.map(({ source, nome, quantidade, tarifa, unidade }) =>
    revisarLinha(
      {
        price_list_id: source,
        grupo: "recebimento",
        item: nome,
        qtde: quantidade,
        valor_unit: tarifa,
        total: quantidade * tarifa,
        auto: true,
        auto_source: source,
        unidade,
      },
      {
        price_list_id: source,
        suggested_qty: quantidade,
        override_qty: null,
        pending_reason: null,
        internal_note: null,
      },
      {
        source,
        status: "verified",
        description: "Conferência do fornecedor",
        record_count: 1,
        unresolved_count: 0,
        references: [
          {
            id: "id-interno",
            receipt_number: "REC-14",
            ...(source === "recebimento_caixas"
              ? { invoice_number: "302" }
              : {}),
            quantity: quantidade,
            date: "2026-12-05",
            stock_id: "STORE",
          },
        ],
      },
    ),
  );
  const html = renderToStaticMarkup(
    <RevisaoDosServicos
      itens={itens}
      editavel
      somenteExcecoes={false}
      filtrar={() => {}}
      alterar={() => {}}
    />,
  );
  for (const { nome } of servicos) {
    expect(html).toContain(`Ajustar ${nome}`);
  }
  expect(html).toContain(
    "Recebimento REC-14 · NF 302 · 05/12/2026 · STORE · 4 caixas",
  );
  expect(html).toContain("Recebimento REC-14 · 05/12/2026 · STORE · 600 peças");
});
