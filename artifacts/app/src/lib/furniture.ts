import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { httpsCallable } from "firebase/functions";
import { useRef } from "react";
import { aparelhoSemRede, SemConexao } from "./conexao";
import { useAppUser } from "./auth";
import { firebaseApp } from "./firebase";
import { functionsDoApp } from "./firebase-functions";
import { OPERATION_PROFILE_QUERY_KEY } from "./operation-profile";

export type FurnitureRow = { id: string; [field: string]: any };
export type FurnitureSnapshot = {
  admin: boolean; internal: boolean; enabled: boolean; writable: string[] | null;
  stocks: FurnitureRow[]; products: FurnitureRow[]; balances: FurnitureRow[];
  projects: FurnitureRow[]; reservations: FurnitureRow[]; shipments: FurnitureRow[];
  billing?: { invoices: { id: string; competencia: string; status: "emitido" | "pago"; total_cents: number;
    linhas: { item: string; unidade: string | null; quantidade: number; total_cents: number }[] }[] };
  receipts: FurnitureRow[]; services: FurnitureRow[]; history: FurnitureRow[]; grants: FurnitureRow[];
};
export type FurnitureMutation = { action: string; data: Record<string, unknown>; idempotency_key?: string };

export async function furnitureCallable<T>(name: string, input: Record<string, unknown>): Promise<T> {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  const callable = httpsCallable<Record<string, unknown>, T>(functionsDoApp(firebaseApp), name);
  return (await callable(input)).data;
}

export function useFurniture(customer: string, stockId?: string, portalAccess?: { key?: string; enabled: boolean }) {
  const { user } = useAppUser();
  return useQuery({
    queryKey: ["furniture", customer, user?.uid, stockId ?? null, ...(portalAccess ? [portalAccess.key] : [])],
    queryFn: () => furnitureCallable<FurnitureSnapshot>("getFurnitureInventory", { customer_code: customer, ...(stockId ? { stock_id: stockId } : {}) }),
    enabled: Boolean(user?.uid && customer) && (portalAccess?.enabled ?? true),
    ...(portalAccess && { staleTime: 0, refetchInterval: 30_000 }),
    retry: false,
  });
}

export function useFurnitureCommand(customer: string) {
  const { user } = useAppUser();
  const cache = useQueryClient();
  const keys = useRef(new Map<string, string>());
  return useMutation({
    networkMode: "always",
    mutationFn: async ({action, data, idempotency_key}: FurnitureMutation) => {
      if (aparelhoSemRede()) throw new SemConexao();
      const fingerprint = JSON.stringify([customer, user?.uid, action, data]);
      const key = idempotency_key ?? keys.current.get(fingerprint) ?? crypto.randomUUID();
      keys.current.set(fingerprint, key);
      const result = await furnitureCallable<Record<string, any>>("mutateFurnitureInventory", {customer_code: customer, action, data, idempotency_key: key});
      keys.current.delete(fingerprint);
      return result;
    },
    onSuccess: async (_result, { action }) => {
      await cache.invalidateQueries({queryKey: ["furniture", customer]});
      if (["stock.save", "grant.save", "activate"].includes(action)) {
        await cache.invalidateQueries({queryKey:["portal-stock-access", customer]});
      }
      if (action === "activate") {
        await Promise.all([
          cache.invalidateQueries({queryKey: ["client-profiles"]}),
          cache.invalidateQueries({queryKey: [OPERATION_PROFILE_QUERY_KEY, customer]}),
        ]);
      }
    },
  });
}
