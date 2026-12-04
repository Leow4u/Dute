import {
  firstText,
  inventoryItemAvailable,
  inventoryItemClientCode,
  inventoryItemName,
  inventoryItemReserved,
  inventoryItemPhoto,
  inventoryItemReceiving,
  inventoryItemSku,
  inventoryItemTotal,
  inventoryItemValue,
  type InventoryItem,
} from "./shared";

export type StockProduct = {
  key: string;
  sku: string;
  clientCode: string;
  clientItemCode?: string | null;
  name: string;
  category: string;
  /** O campo Tamanho da projeção (size); o nome e o tamanho saem do código do cliente quando ele diz. */
  size: string | null;
  available: number;
  /** No RECEBIMENTO, ainda sem guarda: aparece, mas não entra no pedido (decisão 10). */
  receiving: number;
  reserved: number;
  total: number;
  value: number;
  photoUrl: string | null;
  /** Mínimo da ficha publicado no portal; sem ele, nunca é "baixo". */
  minimum?: number;
  /** Arquivado pelo cliente e ainda sem saldo. */
  archived: boolean;
  sources: InventoryItem[];
};

/** Produtos da vitrine (o Início usa para contar os abaixo do mínimo como o Estoque). */
export function groupInventoryProducts(items: InventoryItem[]) {
  const grouped = new Map<string, StockProduct>();

  for (const item of items) {
    if (inventoryItemSku(item) === "SKU") continue;
    const sku = inventoryItemSku(item);
    const name = inventoryItemName(item);
    const category = firstText(item.category, item.categoria, "Sem categoria")!;
    const clientCode = inventoryItemClientCode(item);
    const clientItemCode = firstText(item.client_item_code, item.cod_cliente) ?? null;
    const size = firstText((item as { size?: unknown }).size) ?? null;
    const key = [sku, clientItemCode ?? "", name, category].join("::");
    const current = grouped.get(key) ?? {
      key,
      sku,
      clientCode,
      clientItemCode,
      name,
      category,
      size,
      available: 0,
      receiving: 0,
      reserved: 0,
      total: 0,
      value: 0,
      photoUrl: null,
      minimum: undefined,
      archived: false,
      sources: [],
    };

    current.available += inventoryItemAvailable(item);
    current.receiving += inventoryItemReceiving(item);
    current.reserved += inventoryItemReserved(item);
    current.total += inventoryItemTotal(item);
    current.value += inventoryItemValue(item);
    current.photoUrl = current.photoUrl ?? inventoryItemPhoto(item);
    current.size = current.size ?? size;
    current.sources.push(item);
    grouped.set(key, current);
  }

  for (const product of grouped.values()) {
    const minimums = product.sources
      .map((source) => (source as { estoque_minimo?: unknown }).estoque_minimo)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    product.minimum = minimums.length ? Math.max(...minimums) : undefined;
    // Arquivado só enquanto zerado: se o saldo voltar, reaparece na vitrine.
    product.archived =
      product.total <= 0 &&
      product.sources.length > 0 &&
      product.sources.every((source) => (source as { client_archived?: unknown }).client_archived === true);
  }

  return [...grouped.values()].sort((left, right) => {
    if (right.available !== left.available)
      return right.available - left.available;
    if (right.value !== left.value) return right.value - left.value;
    return left.name.localeCompare(right.name, "pt-BR");
  });
}
