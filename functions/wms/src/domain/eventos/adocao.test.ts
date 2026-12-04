import assert from "node:assert/strict";
import { it } from "node:test";

import { Timestamp } from "firebase-admin/firestore";

import {
  AdotarPedidoSchema,
  eventosDaAdocao,
  itensAdotados,
  pedidoAdotado,
  problemaDaAdocao,
  statusAdotado,
  type FatosDoPedido,
} from "./adocao.js";
import { entradaDe, viewDaEdicao } from "./edicao.js";

const agora = "2027-01-28T11:20:00.000Z";
const por = { uid: "coord", name: "Ana", role: "interno" };
const edicao = viewDaEdicao("ced_1", {
  status: "enviado",
  customer_code: "BTG",
  cronograma: ["entrega_no_local", "evento", "retorno_ao_estoque"].map((tipo, i) => ({
    id: tipo,
    tipo,
    previsto: { data: "2027-01-28", hora: ["08:00", "09:00", "18:00"][i] },
  })),
});
const aberta: FatosDoPedido = {
  solicitacao: {
    id: "req",
    customer_code: "BTG",
    request_number: "SOL-1",
    type: "retirada",
    status: "open",
    event_edition_id: null,
    items: ["Polo", "Caneca"].map((sku_code) => ({ sku_code, product_name: sku_code, client_item_code: null, quantity: 3 })),
  },
  pedido: null,
  remessa: null,
  volumes: [],
  foi: new Map(),
  lacre: null,
  separado_em: null,
};
const entregue: FatosDoPedido = {
  ...aberta,
  pedido: { id: "ped", order_number: "PED-0042", created_at: agora, delivered_at: agora, status: "ENTREGUE" },
  remessa: { id: "rem", status: "delivered", proof_reference: "Recebido na doca do hotel" },
  lacre: "88412",
  separado_em: agora,
  foi: new Map([["Polo", 3]]),
};
it("recusa o estado, o vínculo e o cliente antes de conferir o cronograma", () => {
  assert.equal(problemaDaAdocao({ ...edicao, status: "confirmado" }, aberta), "Só uma edição enviada adota um pedido.");
  const pedido = pedidoAdotado(entregue, "no_evento", agora, por);
  assert.equal(problemaDaAdocao({ ...edicao, pedido }, aberta), "A edição já tem pedido.");
  for (const [mudanca, mensagem] of [
    [{ customer_code: "DEMO-Banco Aurora" }, "A solicitação é de outro cliente."],
    [{ event_edition_id: "outra" }, "A solicitação já pertence a uma edição."],
    [{ type: "recebimento" }, "Só uma solicitação de saída vira pedido do evento."],
    [{ status: "rejected" }, "A solicitação foi recusada ou cancelada."],
    [{ status: "cancelled" }, "A solicitação foi recusada ou cancelada."],
  ] as const) {
    assert.equal(problemaDaAdocao(edicao, { ...aberta, solicitacao: { ...aberta.solicitacao, ...mudanca } }), mensagem);
  }
  assert.equal(problemaDaAdocao(edicao, { ...entregue, pedido: { ...entregue.pedido!, status: "CANCELADO" } }), "O pedido foi cancelado.");
  assert.equal(
    problemaDaAdocao({ ...edicao, cronograma: edicao.cronograma.filter((m) => m.tipo === "evento") }, aberta),
    "Informe a data e a hora da entrega no local",
  );
  assert.equal(problemaDaAdocao(edicao, aberta), null);
});
it("copia os status e distingue o item ainda não separado do item que não foi", () => {
  assert.equal(statusAdotado(aberta), "enviado");
  assert.deepEqual(
    ["PENDENTE", "SEPARACAO", "EM_EXPEDICAO", "EXPEDIDO", "ENTREGUE"].map((status) =>
      statusAdotado({ ...entregue, pedido: { ...entregue.pedido!, status } }),
    ),
    ["confirmado", "confirmado", "separado", "separado", "no_evento"],
  );
  assert.deepEqual(
    itensAdotados(aberta, new Map()).map((i) => i.foi),
    [null, null],
  );
  const itens = itensAdotados(entregue, new Map([["Polo", { size: "G", category: "Polo" }]]));
  assert.deepEqual(
    itens.map((i) => i.foi),
    [3, 0],
  );
  assert.deepEqual(itens[0], {
    ...aberta.solicitacao.items[0],
    size: "G",
    category: "Polo",
    foi: 3,
    voltou: null,
    avariadas: null,
    nao_voltaram: null,
    observacao: null,
  });
  assert.deepEqual(eventosDaAdocao("enviado"), ["evento.pedido_adotado"]);
  assert.deepEqual(eventosDaAdocao("no_evento"), [
    "evento.pedido_adotado",
    "evento.edicao_confirmada",
    "evento.edicao_separada",
    "evento.edicao_no_evento",
  ]);
});
it("normaliza a adoção nova e a ausente nos pedidos já gravados", () => {
  const pedido = pedidoAdotado(entregue, "no_evento", agora, por);
  assert.deepEqual(
    [pedido.order_number, pedido.lacre, pedido.entregue_em, pedido.comprovante],
    ["PED-0042", "88412", agora, "Recebido na doca do hotel"],
  );
  assert.equal("separar_ate" in pedido, false);
  const com = viewDaEdicao("ced", { pedido: { ...pedido, adotado_em: Timestamp.fromDate(new Date(agora)) } }).pedido!;
  const sem = viewDaEdicao("ced", { pedido: { order_id: "ped" } }).pedido!;
  assert.deepEqual([com.adotado_em, com.adotado_por, sem.adotado_em, sem.adotado_por], [agora, por, null, null]);
});
it("só aceita ids de documento e entradas conhecidas, com o rótulo da solicitação", () => {
  const base = { edition_id: "ced", idempotency_key: "adotar-0001" };
  assert.throws(() => entradaDe(AdotarPedidoSchema, base), { code: "invalid-argument", message: "Informe a solicitação" });
  for (const request_id of ["", ".", "..", "p/1", "__errado__"])
    assert.equal(AdotarPedidoSchema.safeParse({ ...base, request_id }).success, false);
  assert.equal(AdotarPedidoSchema.safeParse({ ...base, request_id: "ped", extra: true }).success, false);
});
