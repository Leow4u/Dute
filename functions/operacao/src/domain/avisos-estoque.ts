import type { Firestore, Transaction } from "firebase-admin/firestore";

import { contractedModulesFrom } from "./platform-roles.js";
import { CLIENT_ACCESS_COLLECTION, USERS_COLLECTION } from "./profile.js";

type StockModel = "estoque_disponivel" | "estoque_parado";

export function modeloDeEstoque(modelo: unknown): modelo is StockModel {
  return modelo === "estoque_disponivel" || modelo === "estoque_parado";
}

const STORE = "store";

function stockId(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value) && !/^__.*__$/.test(value)
    ? value : undefined;
}

export async function origemDoAvisoDeEstoque(
  tx: Transaction, db: Firestore, customer: string, modelo: StockModel, documento: Record<string, unknown>,
): Promise<string | null> {
  if (documento.customer_code !== customer) return null;
  const stocks = db.collection(CLIENT_ACCESS_COLLECTION).doc(customer).collection("stocks");
  const id = stockId(documento.stock_id);
  if (documento.stock_id !== undefined && !id) return null;
  if (modelo === "estoque_parado") {
    const itens = documento.itens_enviados;
    if (!Array.isArray(itens) || !itens.length) return null;
    const origens = itens.map(item => item?.stock_id);
    if (id && origens.some(origem => origem !== id)) return null;
    if (!id && origens.some(origem => origem !== undefined && origem !== STORE)) return null;
  }
  if (id && id !== STORE) return (await tx.get(stocks.doc(id))).exists ? id : null;
  // Um recebimento antigo é do estoque original. Já o alerta de parados
  // antigo somava itens do cliente inteiro; ele perde a origem comprovável
  // quando há estoques gerenciados e o agregado não identifica nenhum.
  if (modelo === "estoque_parado" && !id && !(await tx.get(stocks.limit(1))).empty) return null;
  return STORE;
}

/** O contato comercial continua precisando do opt-in. No cadastro gerenciado,
 * o endereço também precisa ser o de um login ativo liberado para o estoque. */
export async function restringirDestinatariosDeEstoque(
  tx: Transaction, db: Firestore, customer: string, id: string, emails: readonly string[], uid?: string,
): Promise<string[]> {
  if (!stockId(id) || !emails.length) return [];
  const acesso = db.collection(CLIENT_ACCESS_COLLECTION).doc(customer);
  const stocks = acesso.collection("stocks");
  const [contrato, stock] = await Promise.all([tx.get(acesso), tx.get(stocks.doc(id))]);
  if (contrato.get("portal_ativo") === false || !contractedModulesFrom(contrato.get("modules")).includes("wms")) return [];
  if (!stock.exists) {
    return id === STORE && (await tx.get(stocks.limit(1))).empty ? [...emails] : [];
  }
  const grants = stock.get("allowed_user_ids");
  if (!Array.isArray(grants) || !grants.length) return [];
  const allowedUsers = new Set(grants);
  const users = await tx.get(db.collection(USERS_COLLECTION).where("customer_code", "==", customer)
    .select("email", "role", "access_disabled", "directory_hidden"));
  const permitidos = new Set(users.docs.filter(doc =>
    allowedUsers.has(doc.id) && (!uid || uid === doc.id) && doc.get("role") === "cliente" &&
    doc.get("access_disabled") !== true && doc.get("directory_hidden") !== true,
  ).map(doc => String(doc.get("email") ?? "").trim().toLowerCase()));
  return emails.filter(email => permitidos.has(email.trim().toLowerCase()));
}

export function modeloDeOs(modelo: unknown) {
  return modelo === "os_agendada" || modelo === "os_iniciada" || modelo === "os_concluida";
}

/** Os fretes antigos registravam o pedido na demanda. Em uma conta com estoques
 * gerenciados, uma origem sem identificação nunca libera destinatários gerais. */
export async function origemDoAvisoDaOs(tx:Transaction, db:Firestore, cliente:string, numero:string, os:Record<string,any>) {
  if(os.customer_code!==cliente) return null;
  const demandId=typeof os.demanda==="string" ? os.demanda : numero.split("-")[0];
  const parent=!os.portal_origin && /^\d{5,8}$/.test(demandId) ? (await tx.get(db.collection("demands").doc(demandId))).data() : undefined;
  const wms=os.portal_origin==="wms" || os.pedido_wms || os.retorno_ao_armazem || parent?.canal==="wms" || parent?.pedido_wms;
  if(!wms) {
    if(os.portal_origin==="operacao" || parent?.customer_code===cliente) return {estoque:null};
    const managed=await tx.get(db.collection(CLIENT_ACCESS_COLLECTION).doc(cliente).collection("stocks").limit(1));
    return managed.empty ? {estoque:null} : null;
  }
  const orderId=os.pedido_wms?.order_id ?? os.retorno_ao_armazem?.order_id ?? parent?.pedido_wms?.order_id;
  if(typeof orderId!=="string" || !orderId || orderId.includes("/")) return null;
  const pedido=(await tx.get(db.collection("orders").doc(orderId))).data();
  if(pedido?.customer_code!==cliente) return null;
  const estoque=stockId(pedido.stock_id ?? STORE);
  return estoque && (os.stock_id==null || os.stock_id===estoque) ? {estoque} : null;
}
