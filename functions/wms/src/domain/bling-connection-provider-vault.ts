import { applicationDefault } from "firebase-admin/app";

const APP_SECRET = "bling-connection-app";
export const managedShopSecret = /^bling-shop-oauth-[0-9a-f]{64}$/;

export class SecretNotConfigured extends Error {}
export type BlingApp = { client_id: string; client_secret: string };
export type ShopCredentials = BlingApp & {
  refresh_token: string;
  access_token?: string;
  expires_at?: string;
};
export type Vault = {
  read(): Promise<ShopCredentials>;
  save(value: ShopCredentials): Promise<void>;
};

export function jsonRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("invalid_response");
  return value as Record<string, unknown>;
}
export function nonEmpty(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new Error("invalid_response");
  return value;
}

/** Lê o app indicado pelo ambiente. O browser nunca fornece o nome do segredo. */
export async function readBlingApp(
  projectId: string,
  signal: AbortSignal,
  request: typeof fetch = fetch,
  identity = async () =>
    (await applicationDefault().getAccessToken()).access_token,
): Promise<BlingApp> {
  if (!/^[a-z0-9-]+$/.test(projectId)) throw new Error("invalid_project");
  const endpoint =
    "https://secretmanager.googleapis.com/v1/projects/" +
    projectId +
    "/secrets/" +
    APP_SECRET +
    "/versions/latest:access";
  const response = await request(endpoint, {
    method: "GET",
    redirect: "error",
    signal,
    headers: { Authorization: "Bearer " + (await identity()) },
  });
  if (response.status === 404) throw new SecretNotConfigured();
  if (!response.ok) throw new Error("secret_unavailable");
  try {
    const data = jsonRecord(jsonRecord(await response.json()).payload).data;
    const app = jsonRecord(
      JSON.parse(Buffer.from(nonEmpty(data), "base64").toString("utf8")),
    );
    return {
      client_id: nonEmpty(app.client_id),
      client_secret: nonEmpty(app.client_secret),
    };
  } catch {
    throw new SecretNotConfigured();
  }
}
