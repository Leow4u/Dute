import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { billingMovementDirection } from "../billing-scope.js";
import { sentidoDoMovimento } from "../sentido-do-movimento.js";
import { ROTULO_DO_CAMPO, entradaDe, viewDaEdicao, type EdicaoView } from "./edicao.js";
import {
  EVENT_RETURN_SOURCE,
  ROTULOS_DO_RETORNO,
  ReceberRetornoSchema,
  linhasDoRetorno,
  confereQuantidade,
  prateleiraDeOrigem,
  problemaDoRetorno,
  totaisDoRetorno,
  type ReceberRetorno,
} from "./retorno.js";

/**
 * O retorno da edição do evento sem o banco (eventos, parte 9): a entrada
 * estrita que diz o campo, as recusas na ordem, a conta de cada linha (o que
 * não voltou é o que foi menos o que voltou e as avariadas) e a prateleira
 * de onde o SKU saiu mais, para onde a guarda o devolve.
 */

const CHEGOU = "2027-01-30T12:30:00.000Z";

const item = (sku_code: string, client_item_code: string, product_name: string, size: string | null, quantity: number) => ({
  sku_code,
  client_item_code,
  product_name,
  size,
  category: null,
  quantity,
  foi: quantity,
  voltou: null,
  avariadas: null,
  nao_voltaram: null,
  observacao: null,
});

function demoCerrado(status: string, extra: Record<string, unknown> = {}): EdicaoView {
  return viewDaEdicao("ced_0123456789abcdef", {
    customer_code: "BTG Pactual",
    event_name: "B2B Conference DEMO-Banco Cerrado",
    label: "2027",
    status,
    edicao: 6,
    cronograma: [{ id: "mo_00000006", tipo: "retorno_ao_estoque", previsto: { data: "2027-01-30", hora: "09:00" } }],
    itens: [
      item("BTG-000101", "A.01.0809.002", "Polo Masculino Piquet Arpoador", "G", 1000),
      item("BTG-000102", "J.0149.003", "Sacola Quadrada BTG", "N1", 700),
      item("BTG-000103", "B.0412.001", "Caneca DEMO-Banco Cerrado", null, 300),
    ],
    coleta: { quantidade: 2190 },
    pedido: { order_id: "ord_1", order_number: "PED-0001" },
    ...extra,
  });
}

it("as unidades já classificadas como avaria não comprovam peças boas", () => {
  assert.equal(confereQuantidade({ total: 10, boas: 0, avariadas: 5 }, 10, 5), false);
  assert.equal(confereQuantidade({ total: 10, boas: 0, avariadas: 5 }, 5, 5), true);
  assert.equal(confereQuantidade({ total: 1994, boas: 0, avariadas: 0 }, 1994, 3), true);
});

const DEMO_CERRADO = demoCerrado("no_evento");
const ENTREGUE = { status: "ENTREGUE" };

it("aceita o vínculo de Devoluções e recusa caminhos em lugar do id", () => {
  const entrada = { ...ENTRADA, sem_estoque: { return_id: "ret_1" } };
  assert.deepEqual(entradaDe(ReceberRetornoSchema, entrada, ROTULOS_DO_RETORNO), entrada);
  assert.equal(ReceberRetornoSchema.safeParse({ ...entrada, sem_estoque: { return_id: "ret_1/x/y" } }).success, false);
  assert.equal(demoCerrado("retornado", { retorno: {} }).retorno?.sem_estoque, false);
  assert.equal(demoCerrado("retornado", { retorno: { sem_estoque: true } }).retorno?.sem_estoque, true);
});

const ENTRADA: ReceberRetorno = {
  edition_id: "ced_0123456789abcdef",
  chegou_em: CHEGOU,
  itens: [
    { sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2 },
    { sku_code: "BTG-000102", client_item_code: "J.0149.003", voltou: 699, avariadas: 1, observacao: "alça quebrada" },
    { sku_code: "BTG-000103", client_item_code: "B.0412.001", voltou: 299, avariadas: 0 },
  ],
  coleta: { voltou: 1930 },
  idempotency_key: "retorno-demo-cerrado-0001",
};

/** A ENTRADA com a linha do SKU trocada pela dada. */
function comLinha(linha: Record<string, unknown>): Record<string, unknown> {
  return { ...ENTRADA, itens: ENTRADA.itens.map((atual) => (atual.sku_code === linha.sku_code ? linha : atual)) };
}

describe("problemaDoRetorno", () => {
  it("1. a edição antes do evento recusa: ainda não está no evento", () => {
    for (const status of ["rascunho", "enviado", "confirmado", "separado"]) {
      assert.equal(problemaDoRetorno(demoCerrado(status), ENTREGUE, ENTRADA), "A edição ainda não está no evento.", status);
    }
  });

  it("2. a retornada, a fechada e a com o retorno gravado recusam: o retorno já foi registrado", () => {
    for (const edicao of [demoCerrado("retornado"), demoCerrado("fechado"), demoCerrado("no_evento", { retorno: { chegou_em: CHEGOU } })]) {
      assert.equal(problemaDoRetorno(edicao, ENTREGUE, ENTRADA), "O retorno desta edição já foi registrado.");
    }
  });

  it("3. a cancelada recusa", () => {
    assert.equal(problemaDoRetorno(demoCerrado("cancelado"), ENTREGUE, ENTRADA), "A edição foi cancelada.");
  });

  it("4. a chegada que não é instante recusa", () => {
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, { ...ENTRADA, chegou_em: "amanhã" }), "Informe a hora da chegada");
  });

  it("5. o pedido ainda não entregue recusa", () => {
    assert.equal(problemaDoRetorno(DEMO_CERRADO, { status: "EXPEDIDO" }, ENTRADA), "O pedido ainda não foi entregue.");
  });

  it("6. a linha de um SKU fora da edição recusa", () => {
    const entrada = { ...ENTRADA, itens: [...ENTRADA.itens, { sku_code: "BTG-999", voltou: 1, avariadas: 0 }] };
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, entrada), "O item BTG-999 não é desta edição.");
  });

  it("7. o item que foi sem linha recusa dizendo o nome", () => {
    const entrada = { ...ENTRADA, itens: ENTRADA.itens.filter((linha) => linha.sku_code !== "BTG-000103") };
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, entrada), "Falta a linha do retorno de Caneca DEMO-Banco Cerrado");
  });

  it("8. voltou e avariadas acima do que foi recusam dizendo o nome e o que foi", () => {
    const entrada = comLinha({ sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 999, avariadas: 2 }) as ReceberRetorno;
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, entrada), "Polo Masculino Piquet Arpoador · G: voltou e avariadas passam do que foi (1000)");
  });

  it("9. a coleta sem o que voltou recusa", () => {
    const { coleta: _coleta, ...semColeta } = ENTRADA;
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, semColeta), "Informe o que voltou da coleta");
  });

  it("10. a coleta acima do que foi coletado recusa", () => {
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, { ...ENTRADA, coleta: { voltou: 2191 } }), "O que voltou da coleta passa do que foi coletado (2190)");
  });

  it("o retorno certo da DEMO-Banco Cerrado passa", () => {
    assert.equal(problemaDoRetorno(DEMO_CERRADO, ENTREGUE, ENTRADA), null);
  });
});

describe("as linhas do retorno", () => {
  it("a conta da DEMO-Banco Cerrado: 1.994 voltaram, 3 avariadas, 3 não voltaram", () => {
    const linhas = linhasDoRetorno(DEMO_CERRADO, ENTRADA);
    assert.deepEqual(linhas.map((linha) => linha.nao_voltaram), [2, 0, 1]);
    assert.deepEqual(totaisDoRetorno(linhas), { itens: 3, voltaram: 1994, avariadas: 3, nao_voltaram: 3 });
    assert.deepEqual(linhas.map((linha) => linha.observacao), [null, "alça quebrada", null]);
  });

  it("a prateleira de origem é de onde o SKU saiu mais; sem reserva, nenhuma", () => {
    const reservas = [
      { sku_code: "BTG-000101", location_id: "A-02", consumed_qty: 400 },
      { sku_code: "BTG-000101", location_id: "A-01", consumed_qty: 600 },
    ];
    assert.equal(prateleiraDeOrigem(reservas, "BTG-000101"), "A-01");
    assert.equal(prateleiraDeOrigem(reservas, "BTG-000102"), null);
    // O empate fica com a primeira em ordem alfabética.
    const empate = [
      { sku_code: "BTG-000101", location_id: "B-01", consumed_qty: 5 },
      { sku_code: "BTG-000101", location_id: "A-03", consumed_qty: 5 },
    ];
    assert.equal(prateleiraDeOrigem(empate, "BTG-000101"), "A-03");
  });
});

describe("a entrada do retorno", () => {
  const entrada = (raw: unknown) => entradaDe(ReceberRetornoSchema, raw, ROTULOS_DO_RETORNO); // como a callable lê

  it("a entrada recusa dizendo o campo", () => {
    assert.throws(
      () => entrada(comLinha({ sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2, observacao: "x".repeat(121) })),
      { code: "invalid-argument", message: "A observação de A.01.0809.002 passa de 120 caracteres" },
    );
    assert.throws(() => entrada({ ...ENTRADA, observacao: "x".repeat(501) }), { message: "A observação do retorno passa de 500 caracteres" });
    assert.equal("observacao" in ROTULO_DO_CAMPO, false); // a parte 8 usa a mesma chave para o momento: o rótulo vem da chamada
    for (const errada of [comLinha({ sku_code: "BTG-000101", voltou: -1, avariadas: 0 }), { ...ENTRADA, extra: 1 }]) {
      assert.throws(() => entrada(errada), { code: "invalid-argument" });
    }
  });

  it("o item repetido, a chegada e a coleta recusam dizendo o campo", () => {
    assert.throws(() => entrada({ ...ENTRADA, itens: [...ENTRADA.itens, ENTRADA.itens[0]] }), { code: "invalid-argument", message: "O item BTG-000101 se repete." });
    assert.throws(() => entrada({ ...ENTRADA, chegou_em: undefined }), { message: "Informe a hora da chegada" });
    assert.throws(() => entrada({ ...ENTRADA, coleta: { voltou: 1_000_001 } }), { message: "O que voltou da coleta passa de 1.000.000" });
    assert.throws(() => entrada(comLinha({ sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2.5 })), {
      message: "As avariadas de A.01.0809.002 inválidas",
    });
  });

  it("a entrada certa passa como veio", () => {
    assert.deepEqual(entrada(ENTRADA), ENTRADA);
  });
});

describe("a ENTRADA do retorno é interna (eventos, parte 9)", () => {
  it("fica fora do relógio do estoque e da cobrança", () => {
    assert.equal(sentidoDoMovimento(EVENT_RETURN_SOURCE, "ENTRADA"), null);
    assert.equal(billingMovementDirection({ source: EVENT_RETURN_SOURCE, tipo_mov: "ENTRADA", sinal: 1, qtde: 6 }, { snapshot: false }), null);
  });
});
