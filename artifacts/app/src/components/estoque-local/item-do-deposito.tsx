import { Package } from "lucide-react";
import { useState } from "react";
import type { DepotLine } from "@/lib/portal/deposito-local";

type Item = Pick<
  DepotLine,
  | "sku_code"
  | "client_item_code"
  | "product_name"
  | "photo_url"
  | "detail"
  | "color"
  | "size"
>;

export function ItemDoDeposito({ item }: { item: Item }) {
  const [broken, setBroken] = useState<string | null>(null);
  const variation =
    item.detail || [item.color, item.size].filter(Boolean).join(" · ");
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted">
        {item.photo_url && broken !== item.photo_url ? (
          <img
            alt=""
            loading="lazy"
            src={item.photo_url}
            className="h-full w-full object-contain"
            onError={() => setBroken(item.photo_url!)}
          />
        ) : (
          <Package
            aria-hidden="true"
            className="size-5 text-muted-foreground"
          />
        )}
      </span>
      <span className="min-w-0 break-words">
        <span className="block font-medium">
          {item.product_name || item.client_item_code || item.sku_code}
        </span>
        {variation && (
          <span className="block text-xs text-muted-foreground">
            {variation}
          </span>
        )}
        <span className="block font-mono text-xs text-muted-foreground">
          {item.client_item_code || item.sku_code}
        </span>
      </span>
    </div>
  );
}

export function nomeDoItem(item: Item) {
  return [item.product_name, item.client_item_code || item.sku_code]
    .filter(Boolean)
    .join(" · ");
}
export function filtrarItens<T extends Item>(items: T[], search: string) {
  const normal = (value: string) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const query = normal(search);
  if (!query) return items;
  return items.filter((item) =>
    normal(
      [
        item.product_name,
        item.client_item_code,
        item.sku_code,
        item.detail,
        item.size,
        item.color,
      ].join(" "),
    ).includes(query),
  );
}
