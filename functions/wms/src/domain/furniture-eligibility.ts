import { HttpsError } from "firebase-functions/https";
import type { FurnitureContext } from "./furniture-context.js";
import { customerCodeProblem, isProspect, portalAtivoDoCadastro } from "./customer-profile.js";

function hasWms(value: unknown) {
  return value === undefined || (Array.isArray(value) && value.includes("wms"));
}

export async function eligibleCustomer(ctx: Pick<FurnitureContext, "db" | "tx" | "customer">) {
  const accessRef = ctx.db.collection("client_access").doc(ctx.customer);
  const access = await ctx.tx.get(accessRef);
  const id = access.get("customer_id");
  if (typeof id !== "string" || customerCodeProblem(id)) {
    throw new HttpsError("failed-precondition", "Salve o cadastro do cliente com o modelo Mobiliário antes de configurar os estoques.");
  }
  const customer = await ctx.tx.get(ctx.db.collection("customers").doc(id));
  const row = customer.data();
  if (!row || (row.customer_code ?? row.code ?? id) !== ctx.customer || row.operation_template !== "mobiliario"
    || (row.status ?? "active") !== "active" || !portalAtivoDoCadastro(row) || isProspect(row)
    || !hasWms(row.modules) || access.get("portal_ativo") === false
    || !hasWms(access.get("modules"))) {
    throw new HttpsError("failed-precondition", "O cliente precisa estar ativo, com modelo Mobiliário, portal ligado e armazenagem contratada.");
  }
  return { accessRef, id };
}
