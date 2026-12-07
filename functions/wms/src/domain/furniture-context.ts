import { createHash } from "node:crypto";
import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

export type FurnitureData = Record<string, unknown>;
export type FurnitureScope = { enabled: boolean; read: string[] | null; write: string[] | null };
export type FurnitureActor = { uid: string; role: string; customer_code?: string };
export type FurnitureContext = {
  db: Firestore;
  tx: Transaction;
  account: DocumentReference;
  customer: string;
  uid: string;
  role: string;
  scope: FurnitureScope;
  operationId: string;
  stock: (id: string, write?: boolean) => void;
  internal: () => void;
  admin: () => void;
};

export function furnitureId(value: unknown, subject: string): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 180 ||
      (value.includes("/") || /\p{Cc}/u.test(value)) || /^\.{1,2}$|^__.*__$/u.test(value.trim())) {
    throw new HttpsError("invalid-argument", `Identificador inválido para ${subject}.`);
  }
  return value.trim();
}

export function furnitureDigest(parts: unknown): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export function makeFurnitureContext(db: Firestore, tx: Transaction, actor: FurnitureActor, customer: string,
  scope: FurnitureScope, operationId: string): FurnitureContext {
  function deny(): never {
    throw new HttpsError("permission-denied", "Você não tem acesso a esta operação de estoque.");
  }
  return {
    db, tx, account: db.collection("furniture_accounts").doc(customer), customer, scope, operationId,
    uid: actor.uid, role: actor.role,
    stock(id, write = false) {
      furnitureId(id, "estoque");
      const grants = write ? scope.write : scope.read;
      if (actor.role === "cliente" && id === "geral") deny();
      if (grants !== null && !grants.includes(id)) deny();
    },
    internal() {
      if (!["owner", "admin", "interno", "wms"].includes(actor.role)) deny();
    },
    admin() {
      if (!["owner", "admin"].includes(actor.role)) deny();
    },
  };
}
