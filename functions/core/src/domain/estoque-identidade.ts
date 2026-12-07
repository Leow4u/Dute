import { createHash } from "node:crypto";

export const ESTOQUE_ORIGINAL = "store";

/** O estoque original conserva os IDs históricos dos itens e dos alertas. */
export function hashPorEstoque(cliente: string, estoque: string, chave: string): string {
  const partes = estoque === ESTOQUE_ORIGINAL ? [cliente, chave] : [cliente, estoque, chave];
  return createHash("sha256").update(JSON.stringify(partes)).digest("hex").slice(0, 24);
}
