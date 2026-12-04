import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { volumesDaEdicao, type ItemDoPacote, type PacoteDoPacking } from "./confirmacao.js";
import { viewDaEdicao } from "./edicao.js";

/**
 * Os volumes do packing concluído como a edição do evento os guarda, sem o
 * banco (eventos, parte 7): o romaneio do cliente, com os volumes na ordem do
 * número e, em cada um, um item por produto, com as linhas do mesmo SKU
 * somadas, na ordem da menor linha do pedido de cada SKU, como o romaneio do
 * WMS (itensEmOrdem, em artifacts/app/src/lib/warehouse-ops/volumes-do-pedido.ts).
 * E o que foi de cada SKU: a soma dele em todos os volumes, sem o SKU que não
 * foi em volume nenhum (o gancho do packing grava 0 nele).
 */

const POLO = "BTG-POLO-G";
const BONE = "BTG-BONE";
const CANECA = "BTG-CANECA";

/** A DEMO-Banco Cerrado como a edição a lê: a polo G, com o tamanho; o boné e a caneca, sem ele, e a caneca sem o código do cliente. */
const DEMO_CERRADO = viewDaEdicao("ced_0123456789abcdef", {
  customer_code: "BTG Pactual",
  event_name: "B2B Conference DEMO-Banco Cerrado",
  label: "2027",
  itens: [
    { sku_code: POLO, client_item_code: "POLO-G", product_name: "Camiseta polo G", size: "G", quantity: 10 },
    { sku_code: BONE, client_item_code: "BONE", product_name: "Boné", quantity: 4 },
    { sku_code: CANECA, product_name: "Caneca DEMO-Banco Cerrado", quantity: 6 },
  ],
});

/** Um `packages` como o packing concluído o grava. */
function pacote(id: string, numero: number, unidades: number, pesoKg?: number): PacoteDoPacking {
  return { id, volume_number: numero, packed_units: unidades, weight_kg: pesoKg ?? null };
}

/** Um `package_items` como o packing concluído o grava: o código e o nome da linha do pedido. */
function item(packageId: string, sku: string, linha: number, quantidade: number): ItemDoPacote {
  const daEdicao = DEMO_CERRADO.itens.find((itemDaEdicao) => itemDaEdicao.sku_code === sku)!;
  return {
    package_id: packageId,
    sku_code: sku,
    line_number: linha,
    client_item_code: daEdicao.client_item_code,
    product_name: daEdicao.product_name,
    qty_packed: quantidade,
  };
}

describe("os volumes da edição do evento", () => {
  it("os pacotes fora de ordem saem na ordem do número, com o peso só quando há", () => {
    const { volumes } = volumesDaEdicao(
      DEMO_CERRADO,
      [pacote("pkg_2", 2, 6), pacote("pkg_1", 1, 10, 2.3)],
      [item("pkg_2", CANECA, 2, 6), item("pkg_1", POLO, 1, 10)],
    );
    assert.deepEqual(
      volumes.map((volume) => [volume.numero, volume.unidades, volume.peso_kg, volume.itens.map((itemDoVolume) => itemDoVolume.product_name)]),
      [
        [1, 10, 2.3, ["Camiseta polo G"]],
        [2, 6, null, ["Caneca DEMO-Banco Cerrado"]],
      ],
    );
  });

  it("a polo de duas prateleiras em dois package_items do mesmo volume (6 e 4) vira uma entrada de 10", () => {
    const { volumes, foiPorSku } = volumesDaEdicao(DEMO_CERRADO, [pacote("pkg_1", 1, 10)], [item("pkg_1", POLO, 1, 6), item("pkg_1", POLO, 2, 4)]);
    assert.deepEqual(volumes, [
      { numero: 1, unidades: 10, peso_kg: null, itens: [{ client_item_code: "POLO-G", product_name: "Camiseta polo G", size: "G", quantidade: 10 }] },
    ]);
    assert.equal(foiPorSku.get(POLO), 10);
  });

  it("a polo em dois volumes (3 e 2): uma entrada em cada volume, e o foi da polo é 5", () => {
    const { volumes, foiPorSku } = volumesDaEdicao(
      DEMO_CERRADO,
      [pacote("pkg_1", 1, 3), pacote("pkg_2", 2, 2)],
      [item("pkg_1", POLO, 1, 3), item("pkg_2", POLO, 1, 2)],
    );
    assert.deepEqual(
      volumes.map((volume) => volume.itens.map((itemDoVolume) => [itemDoVolume.product_name, itemDoVolume.quantidade])),
      [[["Camiseta polo G", 3]], [["Camiseta polo G", 2]]],
    );
    assert.equal(foiPorSku.get(POLO), 5);
  });

  it("o boné sem package_item (zerado na separação) fica fora do foi", () => {
    const { foiPorSku } = volumesDaEdicao(DEMO_CERRADO, [pacote("pkg_1", 1, 16)], [item("pkg_1", POLO, 1, 10), item("pkg_1", CANECA, 3, 6)]);
    assert.deepEqual(
      [...foiPorSku.entries()],
      [
        [POLO, 10],
        [CANECA, 6],
      ],
    );
    assert.equal(foiPorSku.has(BONE), false);
  });

  it("as entradas do volume seguem a menor linha do pedido de cada SKU, e não a ordem em que os package_items chegam", () => {
    // Com mais de 99 linhas, a consulta das linhas do pedido traz a oit_…_100 entre a _10 e a _11.
    const { volumes } = volumesDaEdicao(
      DEMO_CERRADO,
      [pacote("pkg_1", 1, 20)],
      [item("pkg_1", CANECA, 100, 6), item("pkg_1", BONE, 11, 4), item("pkg_1", POLO, 12, 4), item("pkg_1", POLO, 10, 6)],
    );
    assert.deepEqual(volumes[0]!.itens, [
      { client_item_code: "POLO-G", product_name: "Camiseta polo G", size: "G", quantidade: 10 },
      { client_item_code: "BONE", product_name: "Boné", size: null, quantidade: 4 },
      { client_item_code: null, product_name: "Caneca DEMO-Banco Cerrado", size: null, quantidade: 6 },
    ]);
  });
});
