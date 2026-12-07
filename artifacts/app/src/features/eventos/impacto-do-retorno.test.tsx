import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import type { AgendamentoDoEstoque } from "@/lib/wms/agendamentos-do-estoque";
import { NECTON_NO_EVENTO } from "@/test/eventos-ficha";
import { ImpactoDoRetorno, itensComPendenciaNoRetorno } from "./impacto-do-retorno";

const { agendamentos } = vi.hoisted(() => ({ agendamentos: vi.fn() }));
vi.mock("@/lib/wms/agendamentos-do-estoque", () => ({ useAgendamentosDoEstoque: agendamentos }));
vi.mock("@/lib/eventos/reserva", () => ({ RESERVA_POR_PERIODO: true }));

const edicao = NECTON_NO_EVENTO;
const item = { ...edicao.itens[0]!, quantity: 1, foi: 1 };
const diaDoRetorno = edicao.cronograma.find((momento) => momento.tipo === "retorno_ao_estoque")!.previsto.data;

describe("efeito do retorno sobre os próximos eventos", () => {
  it("o próprio dia previsto ainda está no prazo e só conta itens que saíram", () => {
    const fora = { ...edicao, itens: [item, { ...item, sku_code: "OUTRO", foi: 0 }] };
    expect(itensComPendenciaNoRetorno(fora, diaDoRetorno)).toEqual([]);
    expect(itensComPendenciaNoRetorno(fora, "2027-01-31")).toEqual([item]);
  });

  it("o retorno em dia e completo libera o item; a avaria e a falta identificam os itens a conferir", () => {
    const bom = { ...item, voltou: 1 };
    const avariado = { ...item, sku_code: "AV", voltou: 0, avariadas: 1 };
    const faltante = { ...item, sku_code: "FALTA", voltou: 0 };
    const retorno = { chegou_em: "2027-01-31T01:30:00Z", registrado_em: null, registrado_por: null, observacao: null, return_id: null };
    const origem = { ...edicao, status: "retornado" as const, retorno, itens: [bom, avariado, faltante] };
    expect(itensComPendenciaNoRetorno(origem, "2027-02-02")).toEqual([avariado, faltante]);
    expect(itensComPendenciaNoRetorno({ ...origem, retorno: { ...retorno, chegou_em: "2027-01-31T04:00:00Z" } }, "2027-02-02")).toEqual(origem.itens);
  });

  it("mostra o evento com déficit para o SKU afetado e abre a ficha interna correta", () => {
    const reserva: AgendamentoDoEstoque = {
      event_id: "req_proxima", event_edition_id: "ed_proxima", event_name: "Próxima feira", sku_code: item.sku_code,
      quantity: 2, deficit_qty: 1, separation_date: "2098-10-15", return_date: "2098-10-20", return_buffer_days: 1,
    };
    agendamentos.mockReturnValue({ data: { items: [reserva, { ...reserva, event_name: "A própria feira", event_edition_id: edicao.id },
      { ...reserva, event_name: "Outro produto", sku_code: "OUTRO" }, { ...reserva, event_name: "Saldo suficiente", deficit_qty: 0 }] } });
    const comAvaria = { ...edicao, status: "retornado" as const, itens: [{ ...item, voltou: 0, avariadas: 1 }] };
    const html = renderToStaticMarkup(<Router ssrPath="/eventos/edicao"><ImpactoDoRetorno edicao={comAvaria} /></Router>);
    expect(html).toContain("Próxima feira");
    expect(html).toContain("/eventos/edicao?id=ed_proxima");
    expect(html).toContain("1 unidade em falta");
    expect(html).not.toMatch(/A própria feira|Outro produto|Saldo suficiente/);
  });
});
