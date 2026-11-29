import { describe, expect, it } from "vitest";

import {
  codigoDaFamilia,
  itensComProduto,
  itensDoPainel,
  itensQueABuscaAcha,
  limiteDosItensAtingido,
  quantidadesNoEvento,
  textoDoDisponivel,
  textoDoVerTodos,
  type ProdutoDoCatalogo,
} from "./itens-do-estoque";
import type { ItemDaEdicao, ItemView } from "./tipos";

/**
 * O Estoque do portal montando o evento (docs/mockups/EventosPortalEstoque.dc.html):
 * a quantidade de cada SKU no evento, o produto do cartão que vira linha da
 * edição, o limite de 100 itens e a busca do painel "Itens do evento", da
 * linha mais recente para a mais antiga. Dados sintéticos.
 */

const POLO_M: ItemDaEdicao = {
  sku_code: "BTG-000001",
  client_item_code: "A.01.0809.002.M",
  product_name: "Polo Masculino Piquet Arpoador",
  size: "M",
  category: "Polo",
  quantity: 300,
};
const POLO_G: ItemDaEdicao = { ...POLO_M, sku_code: "BTG-000002", client_item_code: "A.01.0809.002.G", size: "G", quantity: 200 };
const BALCAO: ItemDaEdicao = { sku_code: "BTG-000005", client_item_code: "MAT-021", product_name: "Balcão de Recepção", size: null, category: "Móveis", quantity: 1 };

/** A toalha de tamanho único, fora do evento: o código do cliente termina em U, e o tamanho fica vazio. */
const TOALHA: ProdutoDoCatalogo = { sku: "BTG-000003", clientItemCode: "C.0659.001.U", name: "Toalha de Academia", size: null, category: "Toalha" };

/** O produto do cartão de uma linha da edição. */
function produto(item: ItemDaEdicao): ProdutoDoCatalogo {
  return { sku: item.sku_code, clientItemCode: item.client_item_code, name: item.product_name, size: item.size ?? null, category: item.category ?? "Sem categoria" };
}

/** A linha como a leitura a entrega: os cinco campos do que foi e voltou, nulos no rascunho. */
function lida(item: ItemDaEdicao): ItemView {
  return {
    sku_code: item.sku_code,
    client_item_code: item.client_item_code ?? null,
    product_name: item.product_name,
    size: item.size ?? null,
    category: item.category ?? null,
    quantity: item.quantity,
    foi: null,
    voltou: null,
    avariadas: null,
    nao_voltaram: null,
    observacao: null,
  };
}

describe("a quantidade de cada SKU no evento", () => {
  it("quantidadesNoEvento: uma entrada por sku_code", () => {
    expect(quantidadesNoEvento([POLO_M, POLO_G])).toEqual({ "BTG-000001": 300, "BTG-000002": 200 });
    expect(quantidadesNoEvento([])).toEqual({});
  });
});

describe("o produto do cartão que vira linha da edição", () => {
  it("itensComProduto troca a linha do SKU na mesma posição, acrescenta o SKU novo ao fim e tira com 0", () => {
    expect(itensComProduto([POLO_M, POLO_G], produto(POLO_M), 120).map((item) => item.quantity)).toEqual([120, 200]);
    expect(itensComProduto([POLO_M], TOALHA, 1).at(-1)).toEqual({
      sku_code: "BTG-000003",
      client_item_code: "C.0659.001.U",
      product_name: "Toalha de Academia",
      size: null,
      category: "Toalha",
      quantity: 1,
    });
    expect(itensComProduto([POLO_M, POLO_G], produto(POLO_M), 0)).toEqual([POLO_G]);
    // O SKU que não está no evento não entra com 0.
    expect(itensComProduto([POLO_M], TOALHA, 0)).toEqual([POLO_M]);
  });

  it("a linha lida fica com os campos dela e só muda a quantidade; a lista de antes não muda", () => {
    const itens = [lida(POLO_M), lida(POLO_G)];
    const depois = itensComProduto(itens, produto(POLO_M), 250);
    expect(depois).toEqual([{ ...lida(POLO_M), quantity: 250 }, lida(POLO_G)]);
    expect(itens[0].quantity).toBe(300);
  });

  it("o produto sem código do cliente vai com client_item_code null, 'Sem categoria' vai como null e o nome do cadastro passa por displayName; nenhuma chave fica undefined", () => {
    const caneca: ProdutoDoCatalogo = { sku: "BTG-000010", name: "CANECA TÉRMICA BTG", size: null, category: "Sem categoria" };
    const [linha] = itensComProduto([], caneca, 2);
    expect(linha).toEqual({ sku_code: "BTG-000010", client_item_code: null, product_name: "Caneca térmica BTG", size: null, category: null, quantity: 2 });
    expect(Object.keys(linha).sort()).toEqual(["category", "client_item_code", "product_name", "quantity", "size", "sku_code"]);
    expect(Object.values(linha)).not.toContain(undefined);
  });
});

describe("o limite de 100 itens", () => {
  it("limiteDosItensAtingido: 100 itens e SKU novo; nem 99, nem o SKU que já está", () => {
    const cem = Array.from({ length: 100 }, (_, indice) => ({ ...POLO_M, sku_code: `BTG-${String(indice).padStart(6, "0")}` }));
    expect(limiteDosItensAtingido(cem, "BTG-999999")).toBe(true);
    expect(limiteDosItensAtingido(cem, "BTG-000007")).toBe(false);
    expect(limiteDosItensAtingido(cem.slice(1), "BTG-999999")).toBe(false);
  });
});

describe("a busca do painel 'Itens do evento'", () => {
  it("itensQueABuscaAcha: pelo nome com o tamanho, pelo código do cliente, pelo SKU e pelo tipo, sem acento nem caixa, na ordem da lista", () => {
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "arpoador g")).toEqual([POLO_G]);
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "0809.002.M")).toEqual([POLO_M]);
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "polo")).toEqual([POLO_M, POLO_G]);
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "btg-000002")).toEqual([POLO_G]);
    expect(itensQueABuscaAcha([POLO_M, BALCAO], "balcao")).toEqual([BALCAO]);
    expect(itensQueABuscaAcha([POLO_M, BALCAO], "MOVEIS")).toEqual([BALCAO]);
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "caneca")).toEqual([]);
    expect(itensQueABuscaAcha([POLO_M, POLO_G], "  ")).toEqual([POLO_M, POLO_G]);
  });

  it("itensDoPainel: da linha mais recente para a mais antiga, e a busca mantém essa ordem; a lista da edição não muda", () => {
    const itens = [POLO_M, POLO_G, BALCAO];
    expect(itensDoPainel(itens, "")).toEqual([BALCAO, POLO_G, POLO_M]);
    expect(itensDoPainel(itens, "polo")).toEqual([POLO_G, POLO_M]);
    expect(itens).toEqual([POLO_M, POLO_G, BALCAO]);
  });
});

describe("os textos da linha do painel e do 'Ver os N itens'", () => {
  it("codigoDaFamilia: o código do cliente sem a variação, o mesmo do cartão e do diálogo; sem variação, o código inteiro; sem código, o SKU", () => {
    expect(codigoDaFamilia(POLO_M)).toBe("A.01.0809.002");
    expect(codigoDaFamilia({ sku_code: TOALHA.sku, client_item_code: TOALHA.clientItemCode })).toBe("C.0659.001");
    expect(codigoDaFamilia(BALCAO)).toBe("MAT-021");
    expect(codigoDaFamilia({ sku_code: "BTG-000010", client_item_code: null })).toBe("BTG-000010");
    expect(codigoDaFamilia({ sku_code: "BTG-000010", client_item_code: "  " })).toBe("BTG-000010");
  });

  it("textoDoDisponivel e textoDoVerTodos: o número em pt-BR e o singular em 1", () => {
    expect(textoDoDisponivel(284)).toBe("284 disponíveis");
    expect(textoDoDisponivel(1)).toBe("1 disponível");
    expect(textoDoDisponivel(0)).toBe("0 disponíveis");
    expect(textoDoDisponivel(1200)).toBe("1.200 disponíveis");
    expect(textoDoVerTodos(100)).toBe("Ver os 100 itens");
    expect(textoDoVerTodos(2)).toBe("Ver os 2 itens");
    expect(textoDoVerTodos(1)).toBe("Ver o item");
  });
});
