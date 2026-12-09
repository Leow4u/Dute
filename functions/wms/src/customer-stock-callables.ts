import { depotPortalFlags } from "./domain/local-depot-access.js";
import type { CallableRequest } from "firebase-functions/https";
import type { Firestore } from "firebase-admin/firestore";
import {
  authorizedStockRegistry,
  getCustomerStockManagementFor,
  saveCustomerStockFor,
  type StockActor,
} from "./domain/customer-stocks.js";

type Input = { customer_code?: string; name?: string; stock_id?: string; allowed_user_ids?: string[]; furniture_write_user_ids?: string[] };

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
      return db.runTransaction(async (tx) => {
        const registry = await authorizedStockRegistry(tx, db, actor, request.data?.customer_code);
        const customer = actor.role === "cliente" ? actor.customer_code! : request.data.customer_code!;
        const visible = new Set(registry.stocks.map(stock => stock.stock_id));
        return {
          ...registry,
          stocks: await Promise.all(registry.stocks.map(async stock => {
            return { ...stock, ...await depotPortalFlags(tx, db, customer, stock.stock_id, visible) };
          })),
        };
      });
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
