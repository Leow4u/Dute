import { and, or, where } from "firebase/firestore";
import { PUBLISHED_INVOICE_STATUSES } from "@workspace/dominio";

/** A mesma condição de leitura do portal nas regras de client_invoices. */
export function escopoDasFaturasPublicadas(cliente: string) {
  return and(
    where("customer_code", "==", cliente),
    or(
      where("status", "in", [...PUBLISHED_INVOICE_STATUSES]),
      and(where("status", "==", "historico"), where("payment_status", "==", "paid")),
    ),
  );
}
