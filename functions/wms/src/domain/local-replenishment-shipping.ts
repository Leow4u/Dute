import {
  FieldValue,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { localStockRef } from "./local-depot-access.js";
import { stockIdOf } from "./customer-stocks.js";

type PackedRow = { id: string; data: Record<string, unknown> };
type PackedSku = {
  sku_code: string;
  client_item_code: string | null;
  product_name: string;
  quantity: number;
  barcode?: string;
  size?: string;
  photo_url?: string;
};
type LocalShipment = {
  customerCode: string;
  stockId: string;
  orderId: string;
  orderNumber: string;
  requestId: string;
};

export function localShipmentVolumes(
  scope: LocalShipment,
  packages: PackedRow[],
  contents: PackedRow[],
) {
  const seen = new Set<number>();
  const byPackage = new Map<string, Map<string, PackedSku>>();
  function checkScope(row: PackedRow) {
    if (
      row.data.customer_code !== scope.customerCode ||
      stockIdOf(row.data) !== scope.stockId ||
      row.data.order_id !== scope.orderId
    ) {
      throw new HttpsError(
        "failed-precondition",
        "O volume não pertence ao mesmo cliente, estoque e pedido da reposição.",
      );
    }
  }
  for (const box of packages) {
    checkScope(box);
    byPackage.set(box.id, new Map());
  }
  for (const row of contents) {
    checkScope(row);
    const items = byPackage.get(String(row.data.package_id));
    const sku = String(row.data.sku_code ?? "").trim();
    const quantity = Number(row.data.qty_packed);
    if (!items || !sku || !Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new HttpsError(
        "failed-precondition",
        "O conteúdo do volume não confere com o packing da reposição.",
      );
    }
    const item = items.get(sku) ?? {
      sku_code: sku,
      client_item_code: String(row.data.client_item_code ?? "").trim() || null,
      product_name: String(row.data.product_name ?? sku),
      quantity: 0,
      ...(row.data.barcode ? { barcode: String(row.data.barcode) } : {}),
      ...(row.data.size ? { size: String(row.data.size) } : {}),
      ...(row.data.photo_url ? { photo_url: String(row.data.photo_url) } : {}),
    };
    item.quantity += quantity;
    items.set(sku, item);
  }
  return packages.map((box) => {
    const number = Number(box.data.volume_number);
    const expected = [...byPackage.get(box.id)!.values()];
    if (
      !Number.isSafeInteger(number) ||
      number <= 0 ||
      seen.has(number) ||
      !expected.length ||
      expected.reduce((sum, item) => sum + item.quantity, 0) !==
        Number(box.data.packed_units)
    ) {
      throw new HttpsError(
        "failed-precondition",
        "Confira o número, a identificação e a quantidade de cada volume antes de expedir.",
      );
    }
    seen.add(number);
    return {
      id: box.id,
      code: `${scope.orderNumber}-V${number}`,
      volume_number: number,
      expected,
      counted: [],
      status: "in_transit",
    };
  });
}

export function replenishmentRef(
  db: Firestore,
  customerCode: string,
  stockId: string,
  requestId: string,
) {
  return localStockRef(db, customerCode, stockId)
    .collection("local_replenishments")
    .doc(requestId);
}

export function createLocalShipment(
  transaction: Transaction,
  db: Firestore,
  scope: LocalShipment,
  packages: PackedRow[],
  contents: PackedRow[],
) {
  const request = replenishmentRef(
    db,
    scope.customerCode,
    scope.stockId,
    scope.requestId,
  );
  const receipt = request.parent
    .parent!.collection("local_receipts")
    .doc(scope.orderId);
  const volumes = localShipmentVolumes(scope, packages, contents);
  const now = FieldValue.serverTimestamp();
  transaction.create(receipt, {
    id: scope.orderId,
    customer_code: scope.customerCode,
    stock_id: scope.stockId,
    request_id: scope.requestId,
    order_id: scope.orderId,
    order_number: scope.orderNumber,
    status: "in_transit",
    boxes_count: volumes.length,
    checked_count: 0,
    arrived_count: 0,
    shipped_at: now,
  });
  for (const volume of volumes)
    transaction.create(receipt.collection("volumes").doc(volume.id), volume);
  transaction.update(request, {
    status: "shipped",
    receipt_id: receipt.id,
    shipped_at: now,
    updated_at: now,
  });
}
