import type { CallableRequest } from "firebase-functions/https";
import type { Firestore } from "firebase-admin/firestore";
import {
  assertLocalDepot,
  incomingDepotSourceId,
  localDocumentId,
  saveLocalDepotConfig,
} from "./domain/local-depot-access.js";
import {
  getLocalDepotFor,
  mutateLocalDepot,
  setLocalPolicy,
} from "./domain/local-depot.js";
import type { StockActor } from "./domain/customer-stocks.js";

export function localDepotHandlers(
  db: Firestore,
  getProfile: (request: CallableRequest<unknown>) => Promise<StockActor>,
) {
  async function context(request: CallableRequest<Record<string, unknown>>) {
    const actor = await getProfile(request),
      data = request.data || {};
    const customer_code = localDocumentId(
      data.customer_code ?? actor.customer_code,
      "Cliente",
    );
    const stock_id = localDocumentId(data.stock_id, "Estoque");
    return { actor, data, scope: { customer_code, stock_id } };
  }
  return {
    async read(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope } = await context(request);
      return getLocalDepotFor(db, actor, scope);
    },
    async config(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope } = await context(request);
      return db.runTransaction(async (tx) => {
        const { stock_id, enabled, operator_ids, connection_manager_ids, destination_state, destination_stock_id } =
          await assertLocalDepot(
            tx,
            db,
            actor,
            scope.customer_code,
            scope.stock_id,
            "manage",
          );
        const source = await incomingDepotSourceId(tx, db, scope.customer_code, scope.stock_id);
        return {
          stock_id,
          ...(source && { source_stock_id: source }),
          enabled,
          operator_ids,
          destination_state,
          destination_stock_id,
          ...(connection_manager_ids !== undefined
            ? { connection_manager_ids }
            : {}),
        };
      });
    },
    async configure(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope, data } = await context(request);
      return saveLocalDepotConfig(
        db,
        actor,
        scope.customer_code,
        scope.stock_id,
        data.enabled,
        data.operator_ids,
        data.connection_manager_ids,
        data.expected_connection_manager_ids,
        data.destination_state,
        data.destination_stock_id,
        data.expected_destination_stock_id,
      );
    },
    async policy(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope, data } = await context(request);
      return setLocalPolicy(db, actor, scope, data);
    },
    async replenish(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope, data } = await context(request);
      return mutateLocalDepot(db, actor, scope, data, "replenish");
    },
    async issue(request: CallableRequest<Record<string, unknown>>) {
      const { actor, scope, data } = await context(request);
      return mutateLocalDepot(db, actor, scope, data, "issue");
    },
  };
}
