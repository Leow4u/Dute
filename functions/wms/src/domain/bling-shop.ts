import { applicationDefault } from "firebase-admin/app";
import { setTimeout as delay } from "node:timers/promises";

const BLING_API = "https://api.bling.com.br/Api/v3";
const PRODUCT_BATCH = 50;

export type ShopBalance = { sku_code: string; quantity: number };
export type ShopCredentials = {
  client_id: string;
  client_secret: string;
  refresh_token: string;
  access_token?: string;
  expires_at?: string;
};

type Transport = typeof fetch;
type Vault = {
  read(): Promise<ShopCredentials>;
  save(value: ShopCredentials): Promise<void>;
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_response");
  return value as Record<string, unknown>;
}

function nonEmpty(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error("invalid_response");
  return value;
}

export class SecretNotConfigured extends Error {}
class BlingHttpError extends Error {
  constructor(readonly status: number) {
    super("bling_http_error");
  }
}

/** A credencial permanece no Secret Manager do projeto, inclusive após a rotação do refresh token. */
export function projectShopVault(
  projectId: string,
  secret: string,
  signal: AbortSignal,
): Vault {
  if (
    !/^[a-z0-9-]+$/.test(projectId) ||
    !/^bling-shop-[a-z0-9-]{1,80}$/.test(secret)
  )
    throw new Error("invalid_secret_reference");
  const url = `https://secretmanager.googleapis.com/v1/projects/${projectId}/secrets/${secret}`;
  async function call(suffix: string, value?: ShopCredentials) {
    const { access_token } = await applicationDefault().getAccessToken();
    const response = await fetch(url + suffix, {
      method: value ? "POST" : "GET",
      redirect: "error",
      signal,
      headers: {
        Authorization: `Bearer ${access_token}`,
        "Content-Type": "application/json",
      },
      ...(value
        ? {
            body: JSON.stringify({
              payload: {
                data: Buffer.from(JSON.stringify(value)).toString("base64"),
              },
            }),
          }
        : {}),
    });
    if (response.status === 404 && value === undefined)
      throw new SecretNotConfigured();
    if (!response.ok) throw new Error("secret_unavailable");
    return response;
  }
  return {
    async read() {
      const response = await call("/versions/latest:access");
      const raw = record(await response.json());
      const content = Buffer.from(
        nonEmpty(record(raw.payload).data),
        "base64",
      ).toString("utf8");
      try {
        const doc = record(JSON.parse(content));
        return {
          client_id: nonEmpty(doc.client_id),
          client_secret: nonEmpty(doc.client_secret),
          refresh_token: nonEmpty(doc.refresh_token),
          ...(typeof doc.access_token === "string"
            ? { access_token: doc.access_token }
            : {}),
          ...(typeof doc.expires_at === "string"
            ? { expires_at: doc.expires_at }
            : {}),
        };
      } catch {
        throw new SecretNotConfigured();
      }
    },
    async save(value) {
      await call(":addVersion", value);
    },
  };
}

async function renewedCredentials(
  vault: Vault,
  credentials: ShopCredentials,
  request: Transport,
  signal: AbortSignal,
): Promise<ShopCredentials> {
  // Único POST ao Bling: OAuth. Nenhum método de escrita de estoque é exposto.
  const response = await request(`${BLING_API}/oauth/token`, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      Authorization: `Basic ${Buffer.from(`${credentials.client_id}:${credentials.client_secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      "enable-jwt": "1",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: credentials.refresh_token,
    }),
  });
  if (!response.ok) throw new BlingHttpError(response.status);
  const body = record(await response.json());
  if (
    typeof body.expires_in !== "number" ||
    !Number.isFinite(body.expires_in) ||
    body.expires_in <= 0
  )
    throw new Error("invalid_token_expiry");
  const next = {
    ...credentials,
    access_token: nonEmpty(body.access_token),
    refresh_token: nonEmpty(body.refresh_token),
    expires_at: new Date(Date.now() + body.expires_in * 1000).toISOString(),
  };
  await vault.save(next);
  return next;
}

/** Consulta apenas códigos do catálogo autorizado e apenas saldo físico do depósito configurado. */
export async function readBlingShop(
  depositId: string,
  codes: string[],
  vault: Vault,
  signal: AbortSignal,
  request: Transport = fetch,
  intervalMs = 350,
): Promise<ShopBalance[]> {
  if (!/^[1-9]\d{0,18}$/.test(depositId)) throw new Error("invalid_deposit");
  let credentials = await vault.read();
  if (!codes.length) return [];
  let renewed = false;
  let lastRequest = 0;
  const send: Transport = async (address, options) => {
    const waitMs = lastRequest + intervalMs - Date.now();
    if (waitMs > 0) await delay(waitMs, undefined, { signal });
    lastRequest = Date.now();
    return request(address, options);
  };
  async function renew() {
    credentials = await renewedCredentials(vault, credentials, send, signal);
    renewed = true;
  }
  if (
    !credentials.access_token ||
    !(Date.parse(credentials.expires_at ?? "") > Date.now() + 60_000)
  )
    await renew();
  async function list(
    path: string,
    params: URLSearchParams,
  ): Promise<Record<string, unknown>[]> {
    async function get() {
      return send(`${BLING_API}/${path}?${params}`, {
        method: "GET",
        redirect: "error",
        signal,
        headers: {
          Authorization: `Bearer ${credentials.access_token}`,
          Accept: "application/json",
        },
      });
    }
    let response = await get();
    if (response.status === 401 && !renewed) {
      await renew();
      response = await get();
    }
    if (!response.ok) throw new BlingHttpError(response.status);
    const body = record(await response.json());
    if (!Array.isArray(body.data)) throw new Error("invalid_response");
    return body.data.map(record);
  }

  const unique = [...new Set(codes)];
  const quantities = new Map<string, number>();
  for (let offset = 0; offset < unique.length; offset += PRODUCT_BATCH) {
    const batch = new Set(unique.slice(offset, offset + PRODUCT_BATCH));
    const productsQuery = new URLSearchParams({ limite: "100" });
    for (const code of batch) productsQuery.append("codigos[]", code);
    const ids = new Map<number, string>();
    const seenCodes = new Set<string>();
    for (const item of await list("produtos", productsQuery)) {
      if (typeof item.codigo !== "string" || !batch.has(item.codigo)) continue;
      if (
        typeof item.id !== "number" ||
        !Number.isSafeInteger(item.id) ||
        item.id <= 0 ||
        ids.has(item.id) ||
        seenCodes.has(item.codigo)
      )
        throw new Error("ambiguous_product");
      ids.set(item.id, item.codigo);
      seenCodes.add(item.codigo);
    }
    if (!ids.size) continue;
    const balanceQuery = new URLSearchParams();
    for (const id of ids.keys())
      balanceQuery.append("idsProdutos[]", String(id));
    for (const row of await list(
      `estoques/saldos/${depositId}`,
      balanceQuery,
    )) {
      const product = record(row.produto);
      const code =
        typeof product.id === "number" ? ids.get(product.id) : undefined;
      if (
        !code ||
        (product.codigo && product.codigo !== code) ||
        quantities.has(code) ||
        typeof row.saldoFisicoTotal !== "number" ||
        !Number.isFinite(row.saldoFisicoTotal)
      )
        throw new Error("invalid_deposit_balance");
      quantities.set(code, row.saldoFisicoTotal);
    }
  }
  return [...quantities].map(([sku_code, quantity]) => ({
    sku_code,
    quantity,
  }));
}
