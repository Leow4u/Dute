import { createHash, randomUUID } from "node:crypto";
import type { DocumentData, Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { DEFAULT_STOCK_ID, type StockActor } from "./customer-stocks.js";
import {
  assertLocalDepot,
  assertStockConnectionReader,
  localDocumentId,
  localStockRef,
  supportsLocalShopMirror,
} from "./local-depot-access.js";
import {
  projectShopVault,
  readBlingShop,
  SecretNotConfigured,
  type ShopBalance,
} from "./bling-shop.js";

type Status = "current" | "refreshing" | "unavailable" | "not_configured";
type Mirror = {
  status: Status;
  last_read_at: string | null;
  items: ShopBalance[];
};
type Connection = { deposit: string; secret: string; version: string };
type Reader = (
  connection: Connection,
  codes: string[],
) => Promise<ShopBalance[]>;

const VALID_MS = 60_000;
const DEADLINE_MS = 110_000;
const LEASE_MS = DEADLINE_MS + 20_000;
const RETRY_MS = 30_000;

export function blingReader(project: string): Reader {
  return (connection, codes) => {
    const signal = AbortSignal.timeout(DEADLINE_MS);
    return readBlingShop(
      connection.deposit,
      codes,
      projectShopVault(project, connection.secret, signal),
      signal,
    );
  };
}

function result(
  status: Status,
  snapshot?: DocumentData,
  codes: string[] = [],
): Mirror {
  const visible = new Set(codes);
  return {
    status,
    last_read_at:
      typeof snapshot?.last_read_at === "string" ? snapshot.last_read_at : null,
    items: Array.isArray(snapshot?.items)
      ? (snapshot.items as ShopBalance[]).filter((item) =>
          visible.has(item.sku_code),
        )
      : [],
  };
}

/** Só publica uma leitura completa. O espelho privado nunca entra em reservas, pedidos ou ajustes. */
export async function getLocalShopBalancesFor(
  db: Firestore,
  actor: StockActor,
  input: { customer_code?: unknown; stock_id?: unknown },
  read: Reader,
): Promise<Mirror> {
  const customer = localDocumentId(input?.customer_code, "Cliente");
  const stock = localDocumentId(input?.stock_id, "Estoque");
  const stockRef = localStockRef(db, customer, stock);
  const configRef = stockRef.collection("local_integrations").doc("bling_shop");
  const cacheRef = stockRef
    .collection("local_integrations")
    .doc("bling_shop_snapshot");
  const inventory = db
    .collection("client_inventory")
    .where("customer_code", "==", customer)
    .select("sku_code", "client_item_code", "stock_id", "client_archived");
  const lease = randomUUID();
  type Reservation =
    | { response: Mirror }
    | { connection: Connection; codes: string[]; fingerprint: string };

  async function inspect(completed?: {
    status: "current" | "unavailable" | "not_configured";
    items: ShopBalance[];
    reservation: Extract<Reservation, { connection: Connection }>;
  }): Promise<Reservation> {
    return db.runTransaction(async (tx) => {
      const access = await assertStockConnectionReader(tx, db, actor, customer, stock);
      if (access.destination_stock_id) {
        await assertLocalDepot(tx, db, actor, customer, access.destination_stock_id, "read");
      }
      if (!supportsLocalShopMirror(customer, stock))
        throw new HttpsError(
          "failed-precondition",
          "O espelho da loja não está disponível para este estoque.",
        );
      const config = await tx.get(configRef);
      if (!config.exists || config.get("enabled") !== true)
        return { response: result("not_configured") };
      const deposit = config.get("deposit_id"),
        secret = config.get("oauth_secret");
      if (
        typeof deposit !== "string" ||
        !/^[1-9]\d{0,18}$/.test(deposit) ||
        typeof secret !== "string" ||
        !/^bling-shop-[a-z0-9-]{1,80}$/.test(secret)
      )
        return { response: result("not_configured") };
      const version = `${config.updateTime!.seconds}.${config.updateTime!.nanoseconds}`;
      const [cached, catalog] = await Promise.all([
        tx.get(cacheRef),
        tx.get(inventory),
      ]);
      const codes = new Set<string>();
      for (const doc of catalog.docs) {
        const row = doc.data();
        if (
          (row.stock_id ?? DEFAULT_STOCK_ID) !== stock ||
          row.client_archived === true
        )
          continue;
        const code = row.client_item_code || row.sku_code;
        if (typeof code === "string" && code.trim()) codes.add(code.trim());
      }
      const sorted = [...codes].sort();
      const fingerprint = createHash("sha256")
        .update(JSON.stringify(sorted))
        .digest("hex");
      const snapshot =
        cached.get("config_version") === version ? cached.data() : undefined;
      const now = Date.now();

      if (completed) {
        if (
          completed.reservation.connection.version !== version ||
          snapshot?.lease !== lease
        ) {
          return { response: result("refreshing", snapshot, sorted) };
        }
        if (completed.status === "current") {
          // Sem SKU para consultar, o cofre foi verificado, mas não houve leitura do ERP.
          const readAt = completed.reservation.codes.length
            ? new Date(now).toISOString()
            : (snapshot?.last_read_at ?? null);
          const next = {
            config_version: version,
            fingerprint: completed.reservation.fingerprint,
            items: completed.items,
            status: "current",
            last_read_at: readAt,
            lease: null,
            retry_at: now + VALID_MS,
          };
          tx.set(cacheRef, next);
          return { response: result("current", next, sorted) };
        }
        tx.set(
          cacheRef,
          { status: completed.status, lease: null, retry_at: now + RETRY_MS },
          { merge: true },
        );
        return {
          response:
            completed.status === "not_configured"
              ? result("not_configured")
              : result("unavailable", snapshot, sorted),
        };
      }

      if (snapshot?.lease && snapshot.lease_until > now)
        return { response: result("refreshing", snapshot, sorted) };
      if (
        snapshot &&
        snapshot.retry_at > now &&
        (snapshot.status !== "current" || snapshot.fingerprint === fingerprint)
      ) {
        return {
          response:
            snapshot.status === "not_configured"
              ? result("not_configured")
              : result(snapshot.status, snapshot, sorted),
        };
      }
      const patch = {
        config_version: version,
        lease,
        lease_until: now + LEASE_MS,
      };
      tx.set(cacheRef, patch, { merge: Boolean(snapshot) });
      return {
        codes: sorted,
        fingerprint,
        connection: { deposit, secret, version },
      };
    });
  }

  const begin = await inspect();
  if ("response" in begin) return begin.response;
  let status: "current" | "unavailable" | "not_configured" = "current";
  let items: ShopBalance[] = [];
  try {
    items = await read(begin.connection, begin.codes);
    if (Buffer.byteLength(JSON.stringify(items)) > 800_000)
      throw new Error("snapshot_too_large");
  } catch (error) {
    status =
      error instanceof SecretNotConfigured ? "not_configured" : "unavailable";
  }
  let end: Reservation;
  try {
    end = await inspect({ status, items, reservation: begin });
  } catch (error) {
    // Uma revogação durante o HTTP também libera a próxima leitura pelo restante da equipe.
    await db.runTransaction(async (tx) => {
      const current = await tx.get(cacheRef);
      if (current.get("lease") === lease) tx.update(cacheRef, { lease: null });
    });
    throw error;
  }
  if (!("response" in end)) throw new Error("invalid_reservation");
  return end.response;
}
