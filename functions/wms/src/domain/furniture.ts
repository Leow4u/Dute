import { FieldValue, Timestamp, type Firestore, type Query } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { assertInventoryOperationsEnabled } from "./operations.js";
import { adminFurniture, furnitureAdminGrants, loadFurnitureScope } from "./furniture-access.js";
import { furnitureDigest, furnitureId, makeFurnitureContext, type FurnitureActor, type FurnitureContext, type FurnitureData } from "./furniture-context.js";
import { customerStocks } from "./customer-stocks.js";
import { fulfillFurniture } from "./furniture-fulfillment.js";
import { migrateFurniture } from "./furniture-migration.js";
import { receiveFurniture } from "./furniture-receiving.js";
import { serviceFurniture } from "./furniture-services.js";
import { markGeneralActivity, furniturePublishedInvoices } from "./furniture-billing.js";

const adminActions = ["activate", "stock.save", "grant.save", "billing.grant"];
const receivingActions = ["product.save", "receipt.notice", "receipt.receive", "receipt.store", "transfer"];
const fulfillmentActions = ["project.create", "reserve", "release", "shipment.create", "shipment.dispatch", "shipment.deliver", "shipment.cancel"];

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k,v]) => [k,stable(v)]));
  }
  return value;
}

function inputData(value: unknown): FurnitureData {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpsError("invalid-argument", "Dados da operação inválidos.");
  return value as FurnitureData;
}

function customerFor(actor: FurnitureActor, requested: unknown) {
  const customer = furnitureId(requested, "cliente");
  if (actor.role === "cliente" && actor.customer_code !== customer) throw new HttpsError("permission-denied", "Cliente fora do seu acesso.");
  return customer;
}

export async function runFurnitureCommand(db: Firestore, actor: FurnitureActor, request: FurnitureData) {
  const customer = customerFor(actor, request.customer_code);
  const action = furnitureId(request.action, "ação");
  const data = inputData(request.data ?? {});
  const key = furnitureId(request.idempotency_key, "operação");
  const operationId = furnitureDigest([customer, actor.uid, key]);
  const signature = furnitureDigest([action, stable(data)]);
  return db.runTransaction(async tx => {
    const scope = await loadFurnitureScope(db, tx, customer, actor.uid, actor.role);
    const ctx = makeFurnitureContext(db, tx, actor, customer, scope, operationId);
    const migration = ["migration.preview", "migration.prepare", "migration.assign"].includes(action);
    const admin = adminActions.includes(action) || migration;
    if (admin) ctx.admin();
    else if (!scope.enabled) throw new HttpsError("failed-precondition", "Ative os estoques por área neste cliente antes de movimentar.");
    if (actor.role === "cliente" && !scope.write?.length) throw new HttpsError("permission-denied", "Este acesso permite apenas consulta.");
    const receipt = ctx.account.collection("commands").doc(operationId);
    const previous = await tx.get(receipt);
    if (previous.exists) {
      if (previous.get("signature") !== signature) throw new HttpsError("already-exists", "A mesma chave foi usada em outra operação.");
      const result = previous.get("result") as FurnitureData;
      if (actor.role === "cliente") {
        for (const id of (previous.get("authorized_stocks") ?? [])) ctx.stock(id, true);
      }
      return result;
    }
    if (!admin) {
      if (scope.write !== null && scope.write.length === 0) throw new HttpsError("permission-denied", "Este acesso permite apenas consulta.");
      await assertInventoryOperationsEnabled(tx, db);
    }
    let result: FurnitureData;
    const authorized = new Set<string>();
    const stock = ctx.stock;
    ctx.stock = (id, write) => { stock(id, write); authorized.add(id); };
    if (migration) result = await migrateFurniture(ctx, action, data);
    else if (admin) result = await adminFurniture(ctx, action, data);
    else if (receivingActions.includes(action)) result = await receiveFurniture(ctx, action, data);
    else if (fulfillmentActions.includes(action)) result = await fulfillFurniture(ctx, action, data);
    else if (action.startsWith("service.")) result = await serviceFurniture(ctx, action, data);
    else throw new HttpsError("invalid-argument", "Ação de estoque desconhecida.");
    if (action === "migration.preview") return result;
    if (scope.enabled && (authorized.has("geral") || action === "migration.assign")) markGeneralActivity(ctx);
    tx.create(receipt, { signature, action, actor: actor.uid, authorized_stocks: [...authorized], result, created_at: FieldValue.serverTimestamp() });
    const stockId = result.stock_id ?? data.stock_id ?? (authorized.size === 1 ? [...authorized][0] : null);
    tx.set(ctx.account.collection("history").doc(operationId), {
      action, actor_uid: actor.uid, stock_id: stockId ?? null, created_at: FieldValue.serverTimestamp(),
      ...Object.fromEntries(["project_id", "reservation_id", "shipment_id", "balance_id", "receipt_id", "service_id", "sku", "quantity"]
        .map(k => [k, result[k] ?? data[k]]).filter(([,v]) => typeof v === "string" || typeof v === "number")),
    }, { merge: true });
    return result;
  });
}

type Row = Record<string, unknown> & { id: string };
function serialize(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, serialize(v)]));
  return value;
}

async function rows(ctx: FurnitureContext, collection: string, stockIds: string[] | null): Promise<Row[]> {
  const ref = ctx.account.collection(collection);
  const queries: Query[] = [];
  if (stockIds === null) queries.push(ref);
  else for (let i = 0; i < stockIds.length; i += 30) {
    queries.push(ref.where("stock_id", "in", stockIds.slice(i, i + 30)));
  }
  const snapshots = await Promise.all(queries.map(query => ctx.tx.get(query)));
  return snapshots.flatMap(page => page.docs.map(doc => ({ ...doc.data(), id: doc.id })));
}

const groups = ["balances", "reservations", "shipments", "receipts", "services", "history"] as const;
export async function readFurnitureSnapshot(db: Firestore, actor: FurnitureActor, input: FurnitureData) {
  const customer = customerFor(actor, input.customer_code);
  const requested = input.stock_id ? furnitureId(input.stock_id, "estoque") : undefined;
  return db.runTransaction(async tx => {
    const scope = await loadFurnitureScope(db, tx, customer, actor.uid, actor.role);
    const ctx = makeFurnitureContext(db, tx, actor, customer, scope, "");
    const internal = actor.role !== "cliente";
    const admin = ["owner", "admin"].includes(actor.role);
    if (requested) ctx.stock(requested);
    const ids = requested ? [requested] : scope.read;
    const result = {
      enabled: scope.enabled, internal, admin, writable: scope.write,
      stocks: [] as Row[], grants: [] as Row[], products: [] as Row[], projects: [] as Row[], balances: [] as Row[],
      reservations: [] as Row[], shipments: [] as Row[], receipts: [] as Row[], services: [] as Row[], history: [] as Row[],
    };
    if (!scope.enabled && !admin) return result;
    const registry = await customerStocks(tx, db, customer);
    const stocks: Row[] = registry.map(({stock_id, name}) => ({id: stock_id, stock_id, name}));
    if (internal) stocks.push({id: "geral", stock_id: "geral", name: "Geral"});
    const grants = admin ? await furnitureAdminGrants(ctx, registry) : [];
    result.stocks = stocks.filter(s => scope.read === null || (s.id !== "geral" && scope.read.includes(s.id)));
    result.grants = grants;
    if (!scope.enabled) return serialize(result);
    const [products, projects, ...scoped] = await Promise.all([rows(ctx, "products", null), rows(ctx, "projects", null), ...groups.map(g => rows(ctx, g, ids))]);
    groups.forEach((key, i) => { result[key] = scoped[i]!; });
    const referenced = new Set(scoped.flat().map(r => r.project_id));
    result.products = internal ? products : scope.read?.length ? products.map(row =>
      Object.fromEntries(["id", "sku", "name", "tracking", "type", "brand", "model", "color", "dimensions"].filter(k => row[k] !== undefined).map(k => [k, row[k]])) as Row) : [];
    // Os totais e as movimentações respeitam o filtro do estoque. O catálogo de
    // obras autorizado também serve para destinar a primeira peça de outra área.
    const accessibleStocks = scope.read;
    result.projects = projects.filter(row => accessibleStocks === null || referenced.has(row.id) || accessibleStocks.includes(String(row.stock_id)) ||
      (Array.isArray(row.stock_ids) && row.stock_ids.some(id => accessibleStocks.includes(id))))
      .map(row => internal ? row : {
        id: row.id, name: row.name, address: row.address, status: row.status,
        stock_ids: Array.isArray(row.stock_ids) ? row.stock_ids.filter(id => accessibleStocks?.includes(id)) : [],
      });
    if (!internal) {
      result.history = result.history.map(({ actor_uid: _uid, ...row }) => row);
    }
    const billing = await furniturePublishedInvoices(ctx, stocks);
    return serialize(billing ? { ...result, billing } : result);
  }, {readOnly: true});
}

export async function authorizeFurniturePhoto(db: Firestore, actor: FurnitureActor, input: FurnitureData) {
  const customer = customerFor(actor, input.customer_code);
  const path = typeof input.path === "string" ? input.path : "";
  const segments = path.split("/");
  if (segments.length !== 5 || segments[0] !== "furniture" || segments[1] !== customer || segments[3] !== "photos" ||
      !/^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(segments[4] ?? "")) {
    throw new HttpsError("invalid-argument", "Caminho de foto inválido.");
  }
  await db.runTransaction(async tx => {
    const scope = await loadFurnitureScope(db, tx, customer, actor.uid, actor.role);
    if (!scope.enabled) throw new HttpsError("permission-denied", "Estoque por área inativo.");
    const ctx = makeFurnitureContext(db, tx, actor, customer, scope, "");
    if (scope.read !== null && !scope.read.includes(segments[2]!)) {
      const matching = await tx.get(ctx.account.collection("balances").where("photo","==",path));
      if (!matching.docs.some(doc => scope.read!.includes(doc.get("stock_id")) && doc.get("stock_id") !== "geral" && doc.get("quantity") > 0)) {
        throw new HttpsError("permission-denied", "Foto fora dos seus estoques.");
      }
    } else ctx.stock(segments[2]!);
  }, {readOnly: true});
  return path;
}
