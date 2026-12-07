import { httpsCallable } from "firebase/functions";
import { firebaseApp } from "@/lib/firebase";
import { functionsDoApp } from "@/lib/firebase-functions";

export type EscopoDaConexao = { customer_code: string; stock_id: string };
export type DepositoDoProvedor = { id: string; name: string };
export type ConexaoDaLoja = EscopoDaConexao & {
  provider: "bling";
  status: "disconnected" | "awaiting_deposit" | "linked";
  can_manage: boolean;
  deposit: DepositoDoProvedor | null;
};

async function chamar<T>(nome: string, input: Record<string, unknown>) {
  if (!firebaseApp) throw new Error("Conexão com a plataforma indisponível.");
  const callable = httpsCallable<Record<string, unknown>, T>(
    functionsDoApp(firebaseApp),
    nome,
    { timeout: 155_000 },
  );
  return (await callable({ ...input, provider: "bling" })).data;
}

export const chaveDasConexoes = (
  scope: EscopoDaConexao,
  uid: string,
  grants: string,
) =>
  [
    "store-connection",
    scope.customer_code,
    scope.stock_id,
    uid,
    grants,
    "bling",
  ] as const;
export const getStoreConnection = (scope: EscopoDaConexao) =>
  chamar<ConexaoDaLoja>("getStoreConnection", scope);
export const startStoreConnection = (scope: EscopoDaConexao) =>
  chamar<{ authorization_url: string; expires_at: string }>(
    "startStoreConnection",
    scope,
  );
export const finishStoreConnection = (result: {
  state: string;
  code: string;
}) => chamar<ConexaoDaLoja>("finishStoreConnection", result);
export const listStoreConnectionDeposits = (scope: EscopoDaConexao) =>
  chamar<{ deposits: DepositoDoProvedor[] }>(
    "listStoreConnectionDeposits",
    scope,
  );
export const linkStoreConnectionDeposit = (
  scope: EscopoDaConexao,
  values: { deposit_id: string; sku_code: string },
) =>
  chamar<ConexaoDaLoja>("linkStoreConnectionDeposit", { ...scope, ...values });
export const disconnectStoreConnection = (scope: EscopoDaConexao) =>
  chamar<ConexaoDaLoja>("disconnectStoreConnection", scope);
