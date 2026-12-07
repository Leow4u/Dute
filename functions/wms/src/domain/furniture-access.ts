import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { customerCodeProblem } from "./customer-profile.js";
import type { FurnitureContext, FurnitureScope } from "./furniture-context.js";
import { eligibleCustomer } from "./furniture-eligibility.js";
import {
  customerStocks, DEFAULT_STOCK_ID, eligibleStockUser, materializeOriginalStock, replaceStockMembership,
  saveCustomerStockInTransaction, type ManagedStock,
} from "./customer-stocks.js";
import { assertFurnitureMigrationReady } from "./furniture-migration.js";

export type { FurnitureScope } from "./furniture-context.js";
const stockKey = /^[a-zA-Z0-9_-]{1,128}$/;
const operationalRoles = ["owner", "admin", "interno", "wms"];
const readOnlyRoles = ["suporte"];

function denied(): never {
  throw new HttpsError("permission-denied", "Você não tem acesso a este estoque.");
}

function validStockKey(value: unknown): value is string {
  return typeof value === "string" && stockKey.test(value) && !/^__.*__$/.test(value) && value !== "geral";
}

function inputGrant(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(validStockKey)) {
    throw new HttpsError("invalid-argument", "Informe uma lista de estoques de área válidos.");
  }
  return [...new Set(value)].sort();
}

export async function loadFurnitureScope(
  db: Firestore, tx: Transaction, customer: string, uid: string, role: string,
): Promise<FurnitureScope> {
  if (customerCodeProblem(customer) || customerCodeProblem(uid)) denied();
  const account = db.collection("furniture_accounts").doc(customer);
  const [person, pilot] = await tx.getAll(db.collection("users").doc(uid), account);
  if (!person.exists || person.get("access_disabled") === true || person.get("directory_hidden") === true || person.get("role") !== role) denied();
  const enabled = pilot.get("enabled") === true;
  if (role === "cliente" && person.get("customer_code") !== customer) denied();
  if (role !== "cliente" && !operationalRoles.includes(role) && !readOnlyRoles.includes(role)) denied();
  if (enabled) await eligibleCustomer({ db, tx, customer });
  if (operationalRoles.includes(role)) return { enabled, read: null, write: null };
  if (readOnlyRoles.includes(role)) return { enabled, read: null, write: [] };
  if (!enabled) return { enabled, read: [], write: [] };
  // No corte, o STORE implícito é materializado. Uma ACL ausente ou
  // inválida depois do corte não reabre o portal da conta inteira.
  const permitted = (await customerStocks(tx, db, customer)).filter(stock =>
    stock.stock_id !== "geral" && !stock.legacy_open && stock.allowed_user_ids.includes(uid));
  return { enabled, read: permitted.map(s => s.stock_id),
    write: permitted.filter(s => s.furniture_write_user_ids.includes(uid)).map(s => s.stock_id) };
}

/** As callables anteriores ao estoque por área só conhecem o cliente inteiro. */
export async function assertLegacyFurniturePortalAllowed(db: Firestore, profile: { role: string; customer_code?: string }) {
  if (profile.role !== "cliente" || !profile.customer_code || customerCodeProblem(profile.customer_code)) return;
  const pilot = await db.collection("furniture_accounts").doc(profile.customer_code).get();
  if (pilot.get("enabled") === true) {
    throw new HttpsError("permission-denied", "Use o portal de estoques por área deste cliente.");
  }
}

export async function adminFurniture(ctx: FurnitureContext, action: string, data: Record<string, unknown>) {
  ctx.admin();
  const { accessRef, id } = await eligibleCustomer(ctx);
  if (action === "activate") {
    if (ctx.scope.enabled) return { enabled: true };
    await assertFurnitureMigrationReady(ctx);
    // O Storage só consulta dois documentos por avaliação. As fotos antigas de
    // OS já usam esse limite com a pessoa e a OS, por isso o perfil guarda esta
    // cópia da restrição, publicada atomicamente com a ativação.
    const users = await ctx.tx.get(ctx.db.collection("users").where("customer_code", "==", ctx.customer));
    await materializeOriginalStock(ctx.tx, ctx.db, ctx.customer, ctx.uid);
    const now = FieldValue.serverTimestamp();
    for (const person of users.docs) ctx.tx.update(person.ref, { furniture_restricted: true });
    ctx.tx.set(ctx.account, { enabled: true, customer_code: ctx.customer, activated_by: ctx.uid, activated_at: now }, { merge: true });
    ctx.tx.set(ctx.db.collection("client_profiles").doc(id), { furniture_enabled: true }, { merge: true });
    ctx.tx.set(accessRef, { furniture_enabled: true }, { merge: true });
    return { enabled: true };
  }
  if (action === "stock.save") {
    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!validStockKey(data.stock_id) || !name || name.length > 80) {
      throw new HttpsError("invalid-argument", "Informe um identificador de estoque de área e um nome de até 80 caracteres.");
    }
    const original = (await customerStocks(ctx.tx, ctx.db, ctx.customer)).find(s => s.stock_id === data.stock_id);
    const readers = original?.legacy_open
      ? (await ctx.tx.get(ctx.db.collection("users").where("customer_code", "==", ctx.customer))).docs
        .filter(doc => eligibleStockUser(doc.data(), ctx.customer)).map(doc => doc.id)
      : original?.allowed_user_ids ?? [];
    await saveCustomerStockInTransaction(ctx.tx, ctx.db, ctx.uid, {
      stock_id: data.stock_id, customer_code: ctx.customer, name, allowed_user_ids: readers,
    }, !original, data.stock_id);
    return { stock_id: data.stock_id, name };
  }
  if (action !== "grant.save" && action !== "billing.grant") throw new HttpsError("invalid-argument", "Administração de estoque desconhecida.");
  const target = data.uid;
  if (typeof target !== "string" || customerCodeProblem(target)) throw new HttpsError("invalid-argument", "Selecione o usuário do cliente.");
  const person = await ctx.tx.get(ctx.db.collection("users").doc(target));
  if (!eligibleStockUser(person.data(), ctx.customer)) throw new HttpsError("failed-precondition", "Selecione um usuário ativo deste cliente.");
  const billing = data.billing_consolidated;
  if ((action === "billing.grant" || billing !== undefined) && typeof billing !== "boolean") {
    throw new HttpsError("invalid-argument", "Informe se a pessoa pode consultar o faturamento consolidado.");
  }
  let read: string[] | undefined, write: string[] | undefined;
  if (action === "grant.save") {
    read = inputGrant(data.read_stock_ids);
    write = inputGrant(data.write_stock_ids);
    if (write.some(key => !read!.includes(key))) throw new HttpsError("invalid-argument", "Conceda consulta a cada estoque que a pessoa pode movimentar.");
    await replaceStockMembership(ctx.tx, ctx.db, ctx.customer, ctx.uid, target, read, write);
  }
  if (typeof billing === "boolean") {
    ctx.tx.set(ctx.account.collection("grants").doc(target), {
      billing_consolidated: billing, updated_by: ctx.uid, updated_at: FieldValue.serverTimestamp(),
    });
  }
  return { uid: target, ...(read && { read_stock_ids: read, write_stock_ids: write }), ...(billing !== undefined && { billing_consolidated: billing }) };
}

/** A lista por pessoa é uma projeção administrativa das mesmas ACLs usadas pelo portal. */
export async function furnitureAdminGrants(ctx: FurnitureContext, stocks: ManagedStock[]) {
  ctx.admin();
  const [people, billing] = await Promise.all([
    ctx.tx.get(ctx.db.collection("users").where("customer_code", "==", ctx.customer)),
    ctx.tx.get(ctx.account.collection("grants").where("billing_consolidated", "==", true)),
  ]);
  const managers = new Set(billing.docs.map(row => row.id));
  return people.docs.filter(p => eligibleStockUser(p.data(), ctx.customer)).map(person => {
    const readable = stocks.filter(s => s.stock_id !== "geral" && ((!ctx.scope.enabled && s.stock_id === DEFAULT_STOCK_ID && s.legacy_open) || s.allowed_user_ids.includes(person.id)));
    return { id: person.id, uid: person.id, read_stock_ids: readable.map(s => s.stock_id),
      write_stock_ids: readable.filter(s => s.furniture_write_user_ids.includes(person.id)).map(s => s.stock_id),
      billing_consolidated: managers.has(person.id) };
  });
}
