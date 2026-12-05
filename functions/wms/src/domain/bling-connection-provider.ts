import {
  blingSession,
  blingTokens,
  projectShopVault,
  readBlingShop,
} from "./bling-shop.js";
import {
  managedShopSecret,
  readBlingApp,
  type BlingApp,
  type ShopCredentials,
  type Vault,
} from "./bling-connection-provider-vault.js";
import { createVersionedBlingVault } from "./bling-versioned-vault.js";
import type { StockConnectionProvider } from "./stock-connection.js";

const BLING_AUTHORIZE = "https://bling.com.br/Api/v3/oauth/authorize";
export const BLING_CALLBACK =
  "https://dute-app-368642218894.southamerica-east1.run.app/portal/estoque";
const PAGE_SIZE = 100;
const MAX_PAGES = 30;
type AttemptVault = Vault & {
  create(value: ShopCredentials): Promise<void>;
  remove(): Promise<void>;
};
type Deps = {
  readApp(project: string, signal: AbortSignal): Promise<BlingApp>;
  vault(project: string, alias: string, signal: AbortSignal): AttemptVault;
  legacyVault(project: string, secret: string, signal: AbortSignal): Vault;
  fetch: typeof fetch;
  intervalMs: number;
};

export function createBlingConnectionProvider(
  project: string,
  injected?: Deps,
) {
  const deps: Deps = injected ?? {
    readApp: readBlingApp,
    vault: createVersionedBlingVault,
    legacyVault: projectShopVault,
    fetch,
    intervalMs: 350,
  };

  function signal() {
    // O emulador usa dependências explícitas, jamais as credenciais ADC da máquina.
    if (
      (project !== "dute-homolog" &&
        !(project.startsWith("demo-") && injected)) ||
      (!injected &&
        (process.env.FUNCTIONS_EMULATOR === "true" ||
          process.env.FIRESTORE_EMULATOR_HOST))
    ) {
      throw new Error("bling_environment_not_enabled");
    }
    return AbortSignal.timeout(35_000);
  }
  function vault(alias: string, deadline: AbortSignal) {
    if (!managedShopSecret.test(alias))
      throw new Error("invalid_managed_secret_reference");
    return deps.vault(project, alias, deadline);
  }
  function credentials(alias: string, deadline: AbortSignal): Vault {
    if (managedShopSecret.test(alias)) return vault(alias, deadline);
    if (
      !/^bling-shop-[a-z0-9-]{1,80}$/.test(alias) ||
      alias === "bling-shop-oauth-btg-store"
    )
      throw new Error("invalid_secret_reference");
    return deps.legacyVault(project, alias, deadline);
  }
  return {
    async authorizationUrl(state: string) {
      const deadline = signal();
      if (!/^[a-zA-Z0-9._~-]{16,512}$/.test(state))
        throw new Error("invalid_oauth_state");
      const client = await deps.readApp(project, deadline);
      const url = new URL(BLING_AUTHORIZE);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: client.client_id,
        state,
        redirect_uri: BLING_CALLBACK,
      }).toString();
      return url.toString();
    },
    async exchangeAndStore(code: string, alias: string) {
      const deadline = signal();
      const attempt = vault(alias, deadline);
      if (
        typeof code !== "string" ||
        !code.trim() ||
        code.length > 2048 ||
        /\s/.test(code)
      )
        throw new Error("invalid_oauth_code");
      const client = await deps.readApp(project, deadline);
      const tokens = await blingTokens(
        client,
        new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: BLING_CALLBACK,
        }),
        deps.fetch,
        deadline,
      );
      await attempt.create(tokens);
    },
    async listDeposits(
      alias: string,
    ): Promise<Array<{ id: string; name: string }>> {
      const deadline = signal();
      const list = await blingSession(
        credentials(alias, deadline),
        deadline,
        deps.fetch,
        deps.intervalMs,
      );
      const found = new Map<string, string>();
      for (let page = 1; page <= MAX_PAGES; page++) {
        const rows = await list(
          "depositos",
          new URLSearchParams({
            pagina: String(page),
            limite: String(PAGE_SIZE),
            situacao: "1",
          }),
        );
        if (rows.length > PAGE_SIZE) throw new Error("invalid_deposit_page");
        for (const row of rows) {
          // A API usa inteiros int64. Campos numéricos arredondados em JSON não representam um ID confiável.
          if (
            typeof row.id !== "string" &&
            !(typeof row.id === "number" && Number.isSafeInteger(row.id))
          )
            throw new Error("invalid_deposit");
          const id = String(row.id);
          if (
            !/^[1-9]\d{0,18}$/.test(id) ||
            typeof row.descricao !== "string" ||
            !row.descricao.trim() ||
            found.has(id)
          )
            throw new Error("invalid_deposit");
          found.set(id, row.descricao.trim());
        }
        if (rows.length < PAGE_SIZE)
          return [...found].map(([id, name]) => ({ id, name }));
      }
      throw new Error("too_many_deposits");
    },
    async testDeposit(alias: string, depositId: string, skuCode: string) {
      const deadline = signal();
      if (
        typeof skuCode !== "string" ||
        !skuCode.trim() ||
        skuCode.trim() !== skuCode ||
        skuCode.length > 200
      )
        throw new Error("invalid_sku");
      const result = await readBlingShop(
        depositId,
        [skuCode],
        credentials(alias, deadline),
        deadline,
        deps.fetch,
        deps.intervalMs,
      );
      if (result.length !== 1 || result[0]?.sku_code !== skuCode)
        throw new Error("sku_balance_not_found");
    },
    async discard(alias: string) {
      const deadline = signal();
      // Credenciais legadas são administradas externamente e podem servir a outros vínculos.
      if (!managedShopSecret.test(alias)) return;
      await vault(alias, deadline).remove();
    },
  } satisfies StockConnectionProvider;
}
