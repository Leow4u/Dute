import { describe, expect, it } from "vitest";

import { edicaoDaDemoCerrado } from "@/test/eventos-demo-cerrado";
import { itemDeEntrada } from "./itens";
import { aPartirDeDaBusca, conteudoDaNovaEdicao, hrefDaNovaEdicao } from "./nova-edicao";

describe("nova edição a partir da anterior", () => {
  it("leva só o local, a coleta prevista, os itens solicitados e as observações do cliente, inclusive valor declarado zero", () => {
    const origem = edicaoDaDemoCerrado({ status: "fechado", observacoes_dutelog: "Uso interno" });
    origem.coleta.voltou = 100;
    origem.itens[0] = { ...origem.itens[0], foi: 80, voltou: 70, avariadas: 2, observacao: "Avaria no retorno" };
    const nova = conteudoDaNovaEdicao(origem, { valorDeclaradoCents: 0 });
    expect(nova.eventId).toBe(origem.event_id);
    expect(nova.patch).toEqual({
      onde: origem.onde, itens: origem.itens.map(itemDeEntrada),
      coleta: { onde: origem.coleta.onde, quantidade: origem.coleta.quantidade, valor_declarado_cents: 0 },
      observacoes: origem.observacoes,
    });
    expect(conteudoDaNovaEdicao(origem, null).patch.coleta).not.toHaveProperty("valor_declarado_cents");
    expect(nova.cronogramaSemData).toEqual(origem.cronograma.map(({ tipo, rotulo, previsto }) => ({ tipo, rotulo, ...previsto, data: "" })));
    origem.cronograma[0].previsto.hora = null;
    expect(conteudoDaNovaEdicao(origem, null).cronogramaSemData[0].hora).toBeNull();
  });

  it("o link da edição e o parâmetro de origem preservam o ID", () => {
    const url = new URL(hrefDaNovaEdicao("ced_teste+2027"), "https://portal.test");
    expect(url.pathname).toBe("/portal/eventos/novo");
    expect(aPartirDeDaBusca(url.search)).toBe("ced_teste+2027");
    expect(aPartirDeDaBusca("?evento=cve_1")).toBeNull();
  });
});
