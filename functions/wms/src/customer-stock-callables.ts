import type { CallableRequest } from "firebase-functions/https";
import type { Firestore } from "firebase-admin/firestore";
import {
  authorizedStockRegistry,
  getCustomerStockManagementFor,
  saveCustomerStockFor,
  type StockActor,
} from "./domain/customer-stocks.js";

type Input = { customer_code?: string; name?: string; stock_id?: string; allowed_user_ids?: string[] };

export function customerStockHandlers<P extends StockActor>(
  db: Firestore,
  getProfile: (request: CallableRequest<unknown>) => Promise<P>,
  requireAccessWrite: (profile: P) => void,
) {
  async function manager(request: CallableRequest<unknown>) {
    const profile = await getProfile(request);
    requireAccessWrite(profile);
    return profile.uid;
  }

  return {
    async list(request: CallableRequest<Input>) {
      const actor = await getProfile(request);
      return db.runTransaction((tx) =>
        authorizedStockRegistry(tx, db, actor, request.data?.customer_code),
      );
    },
    async management(request: CallableRequest<Input>) {
      return getCustomerStockManagementFor(db, await manager(request), request.data?.customer_code);
    },
    async create(request: CallableRequest<Input>) {
      return saveCustomerStockFor(db, await manager(request), request.data ?? {}, true);
    },
    async setAccess(request: CallableRequest<Input>) {
      return saveCustomerStockFor(db, await manager(request), request.data ?? {}, false);
    },
  };
}
