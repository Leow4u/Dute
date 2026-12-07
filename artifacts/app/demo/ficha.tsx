/* Ficha do item na demonstração, com dado fictício, para o smoke a 360 px. */
import "../src/index.css";
import { ProductPhotoStudio } from "../src/features/warehouse-ops/product-photo-studio";
import type { StockItem } from "../src/lib/stock-items";
import { ItemCard } from "../src/pages/estoque";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../src/components/ui/sheet";

const FOTO = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const ITEM: StockItem = {
  key: "DEMO-000001",
  skuCode: "DEMO-000001",
  clientCode: "DEMO-000001",
  name: "Peça de demonstração com nome longo o bastante para ocupar a largura toda da ficha",
  detail: "TESTE",
  onHand: 4,
  reserved: 0,
  available: 4,
  locations: [{ id: "A-01", qty: 4 }],
  photos: [`${FOTO}#1`, `${FOTO}#2`, `${FOTO}#3`],
  low: false,
  zero: false,
  sku: { sku_code: "DEMO-000001" },
};

export default function DemoFicha() {
  return (
    <Sheet open>
      <SheetContent side="bottom" className="max-h-[88dvh] overflow-x-hidden overflow-y-auto rounded-t-lg p-0">
        <SheetHeader className="sr-only">
          <SheetTitle>{ITEM.name}</SheetTitle>
          <SheetDescription>Ficha do item</SheetDescription>
        </SheetHeader>
        <ItemCard item={ITEM} caixas={[]} rotuloDaCaixaParada="Parado" />
        <div className="px-5 pb-5">
          <ProductPhotoStudio
            photos={[{ fileUrl: FOTO, fileName: "foto.png", storagePath: "catalog:DEMO-000001" }]}
            customerCode="DEMO"
            productName={ITEM.name}
            category="DEMO"
            context={{}}
            onApprove={async () => undefined}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
