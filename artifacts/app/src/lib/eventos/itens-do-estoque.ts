import { LIMITES, nomeComTamanho } from "@workspace/dominio";

import { displayName, splitVariant } from "../stock-variants";
import { normalizeSlug } from "../warehouse-ops/model";
import { comQuantidade, type ItemLido } from "./itens";

/**
 * A escolha dos itens da edição no Estoque do portal, no modo "montando o
 * evento" (docs/mockups/EventosPortalEstoque.dc.html; spec, "As telas ›
 * Portal"): a quantidade de cada SKU no evento, o produto do cartão que vira
 * linha da edição, o limite de 100 itens e a busca do painel "Itens do
 * evento". Regras puras; quem grava é a tela, sempre com a lista inteira.
 */

/**
 * O produto do cartão que vira linha da edição. O saldo e a foto ficam no
 * `ProdutoDoEstoque` (itens.ts), o que o diálogo e a falta de saldo recebem.
 */
export type ProdutoDoCatalogo = {
  sku: string;
  /** Opcional, como no produto do Estoque: sem ele, a linha vai com null. */
  clientItemCode?: string | null;
  name: string;
  size: string | null;
  category: string;
};

/** Linhas à vista no painel "Itens do evento", antes de "Ver os N itens". */
export const ITENS_A_VISTA_NO_PAINEL = 6;

/** O tipo que o Estoque dá ao produto sem categoria (groupInventoryProducts): não é um tipo, e vai como null. */
const SEM_CATEGORIA = "Sem categoria";

/** A quantidade de cada SKU no evento. */
export function quantidadesNoEvento(itens: readonly ItemLido[]): Readonly<Record<string, number>> {
  const quantidades: Record<string, number> = {};
  for (const item of itens) quantidades[item.sku_code] = (quantidades[item.sku_code] ?? 0) + item.quantity;
  return quantidades;
}

/** A linha nova da edição, com os seis campos de entrada e nenhum undefined. */
function linhaDoProduto(produto: ProdutoDoCatalogo, quantidade: number): ItemLido {
  const categoria = produto.category.trim();
  return {
    sku_code: produto.sku,
    client_item_code: produto.clientItemCode ?? null,
    product_name: displayName(produto.name),
    size: produto.size ?? null,
    category: categoria && categoria !== SEM_CATEGORIA ? categoria : null,
    quantity: quantidade,
  };
}

/**
 * A lista com a quantidade do produto: o SKU que já está no evento muda na
 * mesma posição, o novo entra no fim e 0 tira a linha.
 */
export function itensComProduto(itens: readonly ItemLido[], produto: ProdutoDoCatalogo, quantidade: number): ItemLido[] {
  if (quantidade <= 0 || itens.some((item) => item.sku_code === produto.sku)) return comQuantidade(itens, produto.sku, quantidade);
  return [...itens, linhaDoProduto(produto, quantidade)];
}

/** A edição já leva o máximo de itens, e o SKU não é um deles: ele não entra. */
export function limiteDosItensAtingido(itens: readonly ItemLido[], sku: string): boolean {
  return itens.length >= LIMITES.itens && !itens.some((item) => item.sku_code === sku);
}

/** As linhas que a busca acha pelo nome com o tamanho, pelos códigos e pelo tipo, sem acento nem caixa, na ordem da lista. */
export function itensQueABuscaAcha<T extends ItemLido>(itens: readonly T[], busca: string): T[] {
  const consulta = normalizeSlug(busca);
  if (!consulta) return [...itens];
  return itens.filter((item) =>
    [nomeComTamanho({ nome: item.product_name, codigo: item.client_item_code, tamanho: item.size }), item.client_item_code, item.sku_code, item.category].some(
      (texto) => normalizeSlug(texto).includes(consulta),
    ),
  );
}

/** As linhas do painel: da mais recente para a mais antiga (a lista da edição de trás para a frente), só as que a busca acha. */
export function itensDoPainel<T extends ItemLido>(itens: readonly T[], busca: string): T[] {
  return itensQueABuscaAcha([...itens].reverse(), busca);
}

/**
 * O código da família na linha do painel, o mesmo do cartão e do diálogo: o
 * do cliente sem a variação ("A.01.0809.002"), o inteiro quando ele não tem
 * variação ("MAT-021") e o SKU sem código do cliente.
 */
export function codigoDaFamilia(item: Pick<ItemLido, "sku_code" | "client_item_code">): string {
  const codigo = item.client_item_code?.trim() ?? "";
  return splitVariant(codigo)?.base ?? (codigo || item.sku_code);
}

const NUMERO = new Intl.NumberFormat("pt-BR");

/** "284 disponíveis"; com um, "1 disponível". */
export function textoDoDisponivel(disponivel: number): string {
  return `${NUMERO.format(disponivel)} ${disponivel === 1 ? "disponível" : "disponíveis"}`;
}

/** "Ver os 100 itens"; com um, "Ver o item" (o "Ver o volume" da separação). */
export function textoDoVerTodos(itens: number): string {
  return itens === 1 ? "Ver o item" : `Ver os ${NUMERO.format(itens)} itens`;
}
