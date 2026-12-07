import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { atualizarHistorico, confirmarEnvio, pedidoEmEnvio } from "./cache-do-pedido";
import { clientOverviewQueryKey, overviewKey, ordersKey, comSaldoDoPedido, type ClientOverview, type ClientRequest } from "./shared";

describe("pedidos otimistas no portal", () => {
  const visao: ClientOverview = {
    customer: { code: "teste" },
    inventory: { available_pieces: 8, reserved_pieces: 2, items: [{ sku_code: "A", client_item_code: "codigo", qty_available: 8, qty_reserved: 2 }] },
    requests: [{ id: "antigo", status: "open" }],
  };
  const provisoria = pedidoEmEnvio({ type: "retirada", items: [{ sku_code: "A", quantity: 5 }], idempotency_key: "teste" });
  const cancelada: ClientRequest = { id: "antigo", items: [{ client_item_code: "codigo", quantity: 2 }], status: "cancelled", reserva_no_cache: "liberar" };

  it("soma operações sobre o mesmo SKU, respeita o código da projeção antiga e reverte só a recusada", () => {
    const cliente = new QueryClient();
    cliente.setQueryData(clientOverviewQueryKey, visao);
    const ler = () => comSaldoDoPedido(cliente.getQueryData<ClientOverview>(clientOverviewQueryKey)!);
    atualizarHistorico(cliente, "outra", () => [provisoria]);
    expect(ler()).toBe(visao);
    atualizarHistorico(cliente, "teste", (pedidos) => [provisoria, ...pedidos]);
    expect(ler().request_history?.map((p) => p.id)).toEqual([provisoria.id, "antigo"]);
    expect(ler().inventory).toMatchObject({ available_pieces: 3, reserved_pieces: 7 });
    atualizarHistorico(cliente, "teste", () => [provisoria, cancelada]);
    expect(ler().inventory?.items?.[0]).toMatchObject({ qty_available: 5, qty_reserved: 5 });
    atualizarHistorico(cliente, "teste", (pedidos) => pedidos.filter((p) => p.id !== provisoria.id));
    expect(ler().inventory?.items?.[0]).toMatchObject({ qty_available: 10, qty_reserved: 0 });
    expect(visao.inventory?.items?.[0]).toMatchObject({ qty_available: 8, qty_reserved: 2 });
    cliente.clear();
  });

  it("reserva no catálogo de origem e no histórico desse acesso, mantendo os demais catálogos e logins isolados", () => {
    const cliente = new QueryClient();
    const chaves = [overviewKey("ana"), overviewKey("ana", "institucional"), overviewKey("ana", "store"), overviewKey("leo", "institucional"), ordersKey("ana"), ordersKey("leo")];
    for (const key of chaves) cliente.setQueryData(key, visao);
    atualizarHistorico(cliente, "teste", () => [provisoria], "ana", "institucional");
    expect(chaves.map(key => cliente.getQueryData<ClientOverview>(key)?.request_history)).toEqual([[provisoria], [provisoria], undefined, undefined, [provisoria], undefined]);
    cliente.clear();
  });

  it("uma reserva por código comercial no histórico agregado só altera as peças do estoque de origem", () => {
    const item = { client_item_code: "mesmo", qty_available: 8, qty_reserved: 0 };
    const agregado: ClientOverview = {
      inventory: { items: [{ ...item, sku_code: "S1" }, { ...item, sku_code: "I1", stock_id: "inst" }] },
      request_history: [{ stock_id: "inst", reserva_no_cache: "reservar", items: [{ client_item_code: "mesmo", quantity: 2 }] }],
    };
    const itens = comSaldoDoPedido(agregado).inventory!.items!;
    expect(itens.map(p => p.qty_available)).toEqual([8, 6]);
  });

  it("a confirmação troca o registro provisório sem duplicar resposta reconciliada", () => {
    const confirmado = { id: "pedido-teste", request_number: "PED-001", status: "open" };
    expect(confirmarEnvio([provisoria], provisoria, confirmado)).toMatchObject([{ ...confirmado, items: provisoria.items }]);
    expect(confirmarEnvio([provisoria, confirmado], provisoria, confirmado)).toEqual([confirmado]);
  });
});
