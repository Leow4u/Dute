import { beforeEach, expect, it, vi } from "vitest";
import {
  disconnectStoreConnection,
  finishStoreConnection,
  getStoreConnection,
  linkStoreConnectionDeposit,
  listStoreConnectionDeposits,
  startStoreConnection,
} from "./conexoes-da-loja";

const call = vi.hoisted(() => vi.fn());
vi.mock("@/lib/firebase", () => ({ firebaseApp: {} }));
vi.mock("@/lib/firebase-functions", () => ({ functionsDoApp: () => ({}) }));
vi.mock("firebase/functions", () => ({
  httpsCallable: (_app: unknown, name: string) => (data: unknown) =>
    call(name, data),
}));
beforeEach(() => {
  call.mockReset().mockResolvedValue({ data: "demo" });
});

it("envia a conexão e o escopo do estoque em consultas e mutações", async () => {
  const scope = { customer_code: "Cliente", stock_id: "store" };
  expect(await getStoreConnection(scope)).toBe("demo");
  await startStoreConnection(scope);
  await listStoreConnectionDeposits(scope);
  await linkStoreConnectionDeposit(scope, {
    deposit_id: "35",
    sku_code: "sku",
  });
  await disconnectStoreConnection(scope);
  const fields = { ...scope, provider: "bling" };
  expect(call.mock.calls).toEqual([
    ["getStoreConnection", fields],
    ["startStoreConnection", fields],
    ["listStoreConnectionDeposits", fields],
    [
      "linkStoreConnectionDeposit",
      { ...fields, deposit_id: "35", sku_code: "sku" },
    ],
    ["disconnectStoreConnection", fields],
  ]);
});

it("devolve o código somente à callable autenticada que resolve o escopo pelo estado", async () => {
  await finishStoreConnection({ code: "provisorio", state: "tentativa" });
  expect(call).toHaveBeenCalledWith("finishStoreConnection", {
    provider: "bling",
    code: "provisorio",
    state: "tentativa",
  });
});
