import type { DocumentData, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { freightRequest, wmsFreightCoverage } from "../api/shared/freight-supply.js";
import type { BillingOrderFreight } from "../billing.js";
import { LEGACY_BILLING_CUSTOMER } from "./billing-scope.js";

function cancelled(row: DocumentData | undefined) {
  return (
    !!row &&
    (Boolean(row.cancelled_at || row.canceled_at || row.reversed_at) ||
      /^(cancel|estorn|rejeit|reject)/i.test(String(row.status ?? "")))
  );
}

/** Cobranças sem demanda operacional, lidas na mesma transação que congela seu valor. */
export async function readBillingOrderFreights(
  db: Firestore,
  tx: Transaction,
  customer: string,
  month: string,
): Promise<BillingOrderFreight[]> {
  const query = db.collection("order_freight_finance").where("customer_code", "==", customer).where("billing_competencia", "==", month);
  const decisions = (await tx.get(query)).docs.filter((doc) => {
    const data = doc.data();
    return (
      data.review_status === "approved" && data.billing_basis === "separate" && !data.wms_invoice_id && data.customer_charge_cents !== 0
    );
  });
  const result: BillingOrderFreight[] = [];
  for (let start = 0; start < decisions.length; start += 30) {
    const group = decisions.slice(start, start + 30);
    const ids = group.map((doc) => doc.id);
    // A demanda antiga às vezes tem o vínculo só do lado da Operação. A NF operacional tem prioridade.
    const [orders, demands, services] = await Promise.all([
      tx.getAll(...ids.map((id) => db.collection("orders").doc(id))),
      tx.get(db.collection("demands").where("pedido_wms.order_id", "in", ids).select("customer_code","stock_id","pedido_wms.order_id")),
      tx.get(db.collection("service_orders").where("pedido_wms.order_id", "in", ids).select("customer_code","stock_id","pedido_wms.order_id")),
    ]);
    const assigned = [...demands.docs, ...services.docs].filter(d => d.get("customer_code") === customer);
    const eligible = await Promise.all(
      group.map(async (doc, i): Promise<BillingOrderFreight | null> => {
        const record = doc.data(),
          order = orders[i]!.data();
        if (order?.source === "furniture_shipment") return null;
        if (
          !order ||
          record.order_id !== doc.id ||
          order.customer_code !== customer ||
          (order.stock_id ?? "store") !== record.stock_id ||
          !Number.isSafeInteger(record.customer_charge_cents) ||
          record.customer_charge_cents < 0
        )
          throw new HttpsError(
            "failed-precondition",
            "Confira o cliente, o estoque e o valor da revisão de frete antes de emitir a fatura.",
          );
        const related = assigned.filter(d => d.get("pedido_wms.order_id") === doc.id);
        if (related.some(d => d.get("stock_id") != null && d.get("stock_id") !== record.stock_id))
          throw new HttpsError("failed-precondition", "A ordem de serviço e o frete têm estoques de origem diferentes.");
        if (cancelled(order) || related.length || order.entrega?.demanda || order.entrega?.os_numeros?.length) return null;
        const mode = order.freight?.mode;
        if (mode !== "carrier" && (mode !== "dutelog" || order.entrega?.modo === "dutelog")) return null;
        const shipmentId = order.shipment_id ?? "ship_" + doc.id.replace(/[^\w.-]/g, "_").slice(0, 900);
        if (typeof shipmentId !== "string" || !shipmentId || shipmentId.includes("/"))
          throw new HttpsError("failed-precondition", "Vínculo de expedição inválido para o frete.");
        const shipment = (await tx.get(db.collection("shipments").doc(shipmentId))).data();
        if (
          shipment &&
          (shipment.order_id !== doc.id || shipment.customer_code !== customer || (shipment.stock_id ?? "store") !== record.stock_id)
        )
          throw new HttpsError("failed-precondition", "A expedição não corresponde ao pedido de frete.");
        if (cancelled(shipment)) return null;
        const request = await freightRequest(tx, db, doc.id, order);
        if (cancelled(request) || (await wmsFreightCoverage(tx, db, doc.id, order, request, LEGACY_BILLING_CUSTOMER, record)))
          return null;
        return {
          orderId: doc.id,
          orderNumber: String(order.order_number || order.num_pedido || doc.id),
          stockId: record.stock_id,
          cents: record.customer_charge_cents,
        };
      }),
    );
    for (const row of eligible) if (row) result.push(row);
  }
  return result.sort((a, b) => (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0));
}
