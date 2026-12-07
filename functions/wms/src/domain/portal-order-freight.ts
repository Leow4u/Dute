import type { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import {
  freightRequest,
  wmsFreightCoverage,
} from "../api/shared/freight-supply.js";
import { LEGACY_BILLING_CUSTOMER } from "./billing-scope.js";
import {
  assertStockAccess,
  stockIdOf,
  type StockActor,
} from "./customer-stocks.js";
import { publicOrderFreight } from "./order-freight.js";

const denied = () =>
  new HttpsError("permission-denied", "Frete indisponível para este pedido.");
const validId = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length > 0 &&
  v.length <= 1500 &&
  !v.includes("/") &&
  v !== "." &&
  v !== "..";

export function readPortalOrderFreight(
  db: Firestore,
  actor: StockActor,
  customer: string,
  stockId: string | undefined,
  requestId: string,
) {
  if (
    actor.role !== "cliente" ||
    actor.customer_code !== customer ||
    !validId(requestId)
  )
    throw denied();
  return db.runTransaction(
    async (tx) => {
      const request = await tx.get(
        db.collection("customer_requests").doc(requestId),
      );
      if (!request.exists || request.get("customer_code") !== customer)
        throw denied();
      const origin = stockIdOf(request.data());
      if (stockId !== undefined && origin !== stockId) throw denied();
      await assertStockAccess(tx, db, actor, customer, origin);

      let id =
        request.get("created_entities")?.order_id ?? request.get("order_id");
      if (id == null) {
        const links = await tx.get(
          db
            .collection("orders")
            .where("customer_request_id", "==", requestId)
            .limit(2),
        );
        if (links.empty) return { freight: null };
        if (links.size !== 1) throw denied();
        id = links.docs[0].id;
      }
      if (!validId(id)) throw denied();
      const [orderDoc, financeDoc] = await tx.getAll(
        db.collection("orders").doc(id),
        db.collection("order_freight_finance").doc(id),
      );
      const order = orderDoc.data();
      if (
        !order ||
        order.customer_code !== customer ||
        stockIdOf(order) !== origin ||
        (order.customer_request_id != null &&
          order.customer_request_id !== requestId)
      )
        throw denied();
      const shipId =
        order.shipment_id ||
        "ship_" + id.replace(/[^\w.-]/g, "_").slice(0, 900);
      if (!validId(shipId)) throw denied();
      const ship = (
        await tx.get(db.collection("shipments").doc(shipId))
      ).data();
      if (
        ship &&
        (ship.order_id !== id ||
          ship.customer_code !== customer ||
          stockIdOf(ship) !== origin)
      )
        throw denied();
      const freight = publicOrderFreight(order, ship);
      if (!freight.mode && !freight.carrier && !freight.tracking_code)
        return { freight: null };
      const f = financeDoc.data();
      const charge = f?.customer_charge_cents;
      const approved =
        f?.review_status === "approved" &&
        f.billing_basis === "separate" &&
        f.customer_code === customer &&
        f.stock_id === origin &&
        f.order_id === id &&
        Number.isSafeInteger(charge) &&
        charge >= 0 &&
        freight.mode !== "pickup" &&
        freight.status !== "cancelled";
      if (
        approved &&
        (await wmsFreightCoverage(
          tx,
          db,
          id,
          order,
          await freightRequest(tx, db, id, order),
          LEGACY_BILLING_CUSTOMER,
          f,
        )) !== "wms_supply"
      ) {
        return { freight: { ...freight, customer_charge_cents: charge } };
      }
      return { freight };
    },
    { readOnly: true },
  );
}
