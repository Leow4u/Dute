import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { camposDaSolicitacao, viewDaEdicao } from "./edicao.js";
import { chaveDaSolicitacaoDaEdicao, solicitacaoDaEdicao } from "./envio.js";

/**
 * A solicitação da edição do evento sem o banco (eventos, parte 6): a
 * retirada que o envio cria, com o título e a descrição do evento, o destino,
 * o prazo da entrega no local, os itens (com o código e o nome do estoque de
 * agora, quando ele os tem) e a chave que repete a mesma solicitação. O
 * título, a descrição, o destino e o prazo saem de camposDaSolicitacao, que
 * o patch depois do envio usa para a solicitação acompanhar a edição.
 */

const EDICAO = "ced_0123456789abcdef";

/** A DEMO-Banco Cerrado de 28/01/2027, como a edição a lê: dois itens, o segundo sem o código do cliente. */
function daDemoCerrado(onde: Record<string, unknown> = { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700" }) {
  return viewDaEdicao(EDICAO, {
    customer_code: "BTG Pactual",
    event_name: "B2B Conference DEMO-Banco Cerrado",
    label: "2027",
    onde,
    cronograma: [{ id: "mo_0a1b2c3d", tipo: "entrega_no_local", previsto: { data: "2027-01-28", hora: "08:30" } }],
    itens: [
      { sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: 1200 },
      { sku_code: "BTG-000002", product_name: "Caneca DEMO-Banco Cerrado", quantity: 300 },
    ],
  });
}

describe("a solicitação da edição do evento", () => {
  it("a solicitação da edição: retirada, título, descrição, destino, o prazo da entrega no local, os itens e a chave", () => {
    const pedido = solicitacaoDaEdicao(daDemoCerrado());
    assert.equal(pedido.type, "retirada");
    assert.equal(pedido.title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
    assert.equal(pedido.description, "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique");
    assert.equal(pedido.destination, "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700");
    assert.equal(pedido.due_at, "2027-01-28T11:30:00.000Z");
    assert.deepEqual(pedido.items[0], { sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: 1200 });
    assert.equal("client_item_code" in pedido.items[1], false);
    assert.deepEqual([pedido.idempotency_key, pedido.event_edition_id, pedido.customer_code], ["evento:ced_0123456789abcdef", "ced_0123456789abcdef", "BTG Pactual"]);
  });

  it("sem endereço, o destino é só o local; a chave da solicitação é evento:<id>", () => {
    assert.equal(solicitacaoDaEdicao(daDemoCerrado({ local: "Hotel Unique" })).destination, "Hotel Unique");
    assert.equal(chaveDaSolicitacaoDaEdicao("ced_1"), "evento:ced_1");
  });

  it("com o estoque de agora, o item leva o código e o nome dele; sem ele, ou sem o campo, os da edição", () => {
    // Só a montagem: quem recusa o código que mudou é criarSolicitacaoDaEdicao, antes de montar.
    const doEstoque = new Map<string, { client_item_code: string | null; product_name: string | null }>([
      ["BTG-000001", { client_item_code: "POLO-PR", product_name: "Camisa Polo Masculina Piquet Preta" }],
      ["BTG-000002", { client_item_code: null, product_name: null }],
    ]);
    assert.deepEqual(solicitacaoDaEdicao(daDemoCerrado(), doEstoque).items, [
      { sku_code: "BTG-000001", client_item_code: "POLO-PR", product_name: "Camisa Polo Masculina Piquet Preta", quantity: 1200 },
      { sku_code: "BTG-000002", product_name: "Caneca DEMO-Banco Cerrado", quantity: 300 },
    ]);
    assert.deepEqual(solicitacaoDaEdicao(daDemoCerrado()).items, [
      { sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: 1200 },
      { sku_code: "BTG-000002", product_name: "Caneca DEMO-Banco Cerrado", quantity: 300 },
    ]);
  });

  it("os campos que acompanham a edição: com e sem label, sem endereço e sem a hora da entrega", () => {
    assert.deepEqual(camposDaSolicitacao(daDemoCerrado()), {
      title: "Evento · B2B Conference DEMO-Banco Cerrado · 2027",
      description: "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique",
      destination: "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700",
      due_at: "2027-01-28T11:30:00.000Z",
    });
    assert.deepEqual(camposDaSolicitacao({ ...daDemoCerrado(), label: null }), {
      title: "Evento · B2B Conference DEMO-Banco Cerrado",
      description: "Evento B2B Conference DEMO-Banco Cerrado: entrega em Hotel Unique",
      destination: "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700",
      due_at: "2027-01-28T11:30:00.000Z",
    });
    // Sem endereço, o destino é só o local; sem local nem endereço, o destino é null e a descrição não diz a entrega.
    assert.equal(camposDaSolicitacao(daDemoCerrado({ local: "Hotel Unique" })).destination, "Hotel Unique");
    const semOnde = camposDaSolicitacao(daDemoCerrado({}));
    assert.equal(semOnde.destination, null);
    assert.equal(semOnde.description, "Evento B2B Conference DEMO-Banco Cerrado, edição 2027");
    // Sem a hora da entrega no local, o prazo é null: a hora não vem do evento.
    const semHora = viewDaEdicao(EDICAO, {
      customer_code: "BTG Pactual",
      event_name: "B2B Conference DEMO-Banco Cerrado",
      label: "2027",
      onde: { local: "Hotel Unique" },
      cronograma: [
        { id: "mo_0a1b2c3d", tipo: "entrega_no_local", previsto: { data: "2027-01-28" } },
        { id: "mo_1a2b3c4d", tipo: "evento", previsto: { data: "2027-01-28", hora: "09:00" } },
      ],
    });
    assert.equal(camposDaSolicitacao(semHora).due_at, null);
    assert.equal(camposDaSolicitacao(semHora).title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
  });
});
