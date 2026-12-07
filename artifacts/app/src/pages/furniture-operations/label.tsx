import { Barcode } from "@/components/labels/label-sheet";
import { Button } from "@/components/ui/button";
import type { FurnitureRow } from "@/lib/furniture";
import { FurniturePhoto } from "@/lib/furniture-photo";
import { CONDITIONS } from "./forms";

export function FurnitureLabel({
  row,
  customer,
  stock,
}: {
  row: FurnitureRow;
  customer: string;
  stock: string;
}) {
  const code = row.asset_id || row.id;
  const condition = CONDITIONS[row.condition as keyof typeof CONDITIONS];
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="print-area grid w-fit max-w-full gap-1 rounded-md bg-card p-3 text-foreground">
        <p className="font-semibold">{row.name || row.sku}</p>
        <p className="text-sm">
          {customer} · {stock}
        </p>
        <div className="flex items-start gap-3">
          <div className="text-sm">
            <p>
              SKU {row.sku}
              {row.location ? ` · ${row.location}` : ""}
            </p>
            {row.asset_tag && <p>Patrimônio {row.asset_tag}</p>}
            {row.serial && <p>Série {row.serial}</p>}
            <p>
              {condition ? `${condition} · ` : ""}
              {row.quantity} un.
            </p>
          </div>
          {row.photo && (
            <FurniturePhoto
              path={row.photo}
              alt={`Foto de ${row.name || row.sku}`}
              className="h-14 w-16 object-contain"
            />
          )}
        </div>
        <div className="max-w-72">
          <Barcode value={code} heightMm={9} />
        </div>
        <p className="break-all font-mono text-xs">{code}</p>
      </div>
      <Button
        className="no-print mt-3"
        variant="outline"
        type="button"
        onClick={() => window.print()}
      >
        Imprimir etiqueta
      </Button>
    </div>
  );
}
