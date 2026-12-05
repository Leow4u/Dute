import {
  applicationDefault,
  getApps,
  initializeApp,
  type App,
} from "firebase-admin/app";
import {
  FieldValue,
  getFirestore,
  type Firestore,
} from "firebase-admin/firestore";
import {
  managedShopSecret,
  readBlingApp,
  SecretNotConfigured,
  type BlingApp,
  type ShopCredentials,
  type Vault,
} from "./bling-connection-provider-vault.js";

const HOMOLOG = "dute-homolog";
const SECRET = "bling-shop-oauth-btg-store";
const versionId = /^[1-9]\d{0,18}$/;
const loopback = /^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;
type Tokens = Pick<
  ShopCredentials,
  "refresh_token" | "access_token" | "expires_at"
>;
type VersionPayload = { alias: string; tokens: Tokens };

type Versions = {
  add(value: VersionPayload): Promise<string>;
  read(id: string): Promise<VersionPayload>;
  destroy(id: string): Promise<void>;
  app(): Promise<BlingApp>;
};
type ManagedVault = Vault & {
  create(value: ShopCredentials): Promise<void>;
  remove(): Promise<void>;
};

function tokensOnly(value: Tokens): Tokens {
  if (
    typeof value?.refresh_token !== "string" ||
    !value.refresh_token.trim() ||
    (value.access_token !== undefined &&
      (typeof value.access_token !== "string" || !value.access_token.trim())) ||
    (value.expires_at !== undefined &&
      (typeof value.expires_at !== "string" ||
        !Number.isFinite(Date.parse(value.expires_at))))
  ) {
    throw new Error("invalid_bling_credentials");
  }
  return {
    refresh_token: value.refresh_token,
    ...(value.access_token ? { access_token: value.access_token } : {}),
    ...(value.expires_at ? { expires_at: value.expires_at } : {}),
  };
}

function numericVersion(value: unknown): string {
  if (typeof value !== "string" || !versionId.test(value))
    throw new Error("invalid_bling_version");
  return value;
}

/** Transporte REST do segredo pré-provisionado. Todas as dependências externas são explícitas. */
export function blingTokenVersionStore(
  signal: AbortSignal,
  transport: typeof fetch,
  identity: () => Promise<string>,
  readApp: () => Promise<BlingApp>,
): Versions {
  const url = `https://secretmanager.googleapis.com/v1/projects/${HOMOLOG}/secrets/${SECRET}`;
  async function request(
    suffix: string,
    method: "GET" | "POST",
    body?: string,
    cleanup = false,
  ) {
    try {
      const token = await identity();
      return await transport(url + suffix, {
        method,
        redirect: "error",
        signal: cleanup ? AbortSignal.timeout(15_000) : signal,
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
        },
        body,
      });
    } catch {
      throw new Error("bling_secret_unavailable");
    }
  }
  return {
    async add(value) {
      const data = Buffer.from(JSON.stringify(value)).toString("base64");
      const res = await request(
        ":addVersion",
        "POST",
        JSON.stringify({ payload: { data } }),
      );
      if (!res.ok) throw new Error("bling_secret_write_failed");
      const result = (await res.json().catch(() => ({}))) as { name?: string };
      const name =
        typeof result.name === "string" ? result.name.split("/") : [];
      if (
        name.length !== 6 ||
        name[0] !== "projects" ||
        ![HOMOLOG, "368642218894"].includes(name[1]) ||
        name[2] !== "secrets" ||
        name[3] !== SECRET ||
        name[4] !== "versions"
      ) {
        throw new Error("invalid_bling_version");
      }
      return numericVersion(name[5]);
    },
    async read(id) {
      const res = await request(
        "/versions/" + numericVersion(id) + ":access",
        "GET",
      );
      if (res.status === 404) throw new SecretNotConfigured();
      if (!res.ok) throw new Error("bling_secret_read_failed");
      try {
        const result = (await res.json()) as { payload: { data: string } };
        const value = JSON.parse(
          Buffer.from(result.payload.data, "base64").toString("utf8"),
        ) as VersionPayload;
        if (!managedShopSecret.test(value.alias)) throw new Error();
        return { alias: value.alias, tokens: tokensOnly(value.tokens) };
      } catch {
        throw new Error("invalid_bling_credentials");
      }
    },
    async destroy(id) {
      const res = await request(
        "/versions/" + numericVersion(id) + ":destroy",
        "POST",
        "{}",
        true,
      );
      if (res.ok || res.status === 404) return;
      // Repetir após perda de resposta é seguro quando o serviço confirma a destruição.
      if (res.status === 400) {
        const result = (await res.json().catch(() => ({}))) as {
          error?: { status?: string; message?: string };
        };
        if (
          result.error?.status === "FAILED_PRECONDITION" &&
          /\bDESTROYED\b/i.test(result.error.message ?? "")
        )
          return;
      }
      throw new Error("bling_secret_destroy_failed");
    },
    app: readApp,
  };
}

function versionedVault(
  db: Firestore,
  alias: string,
  versions: Versions,
): ManagedVault {
  if (!managedShopSecret.test(alias)) throw new Error("invalid_bling_alias");
  // Coleção exclusiva do Admin SDK. Contém apenas números de versões e a marca de revogação.
  const ref = db.collection("bling_oauth_vault").doc(alias);
  let observed: string | undefined;

  async function cleanRetired() {
    const snap = await ref.get();
    for (const id of (snap.get("retired") ?? []) as string[]) {
      if (id === snap.get("version")) throw new Error("invalid_bling_version");
      await versions.destroy(numericVersion(id));
      await ref.update({ retired: FieldValue.arrayRemove(id) });
    }
  }

  async function publish(value: ShopCredentials, expected: string | null) {
    await cleanRetired();
    const before = await ref.get();
    if (before.get("revoked") || (before.get("version") ?? null) !== expected)
      throw new Error("bling_credentials_changed");
    const id = numericVersion(
      await versions.add({ alias, tokens: tokensOnly(value) }),
    );
    let accepted = false;
    try {
      accepted = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.get("revoked") || (snap.get("version") ?? null) !== expected) {
          tx.set(ref, { retired: FieldValue.arrayUnion(id) }, { merge: true });
          return false;
        }
        tx.set(
          ref,
          {
            version: id,
            revoked: false,
            ...(expected ? { retired: FieldValue.arrayUnion(expected) } : {}),
          },
          { merge: true },
        );
        return true;
      });
    } catch {
      // A resposta de commit pode ter se perdido. Nunca destruir uma versão ainda publicada.
      accepted = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.get("revoked") && snap.get("version") === id) return true;
        tx.set(ref, { retired: FieldValue.arrayUnion(id) }, { merge: true });
        return false;
      });
    }
    if (accepted) observed = id;
    await cleanRetired();
    if (!accepted) throw new Error("bling_credentials_changed");
  }

  return {
    async read() {
      await cleanRetired();
      const before = await ref.get();
      if (before.get("revoked") || !before.get("version"))
        throw new SecretNotConfigured();
      const id = numericVersion(before.get("version"));
      const [app, value] = await Promise.all([
        versions.app(),
        versions.read(id),
      ]);
      const current = await ref.get();
      if (
        value.alias !== alias ||
        current.get("revoked") ||
        current.get("version") !== id
      )
        throw new SecretNotConfigured();
      observed = id;
      return { ...app, ...tokensOnly(value.tokens) };
    },
    create: (value) => publish(value, null),
    async save(value) {
      if (!observed) throw new Error("bling_credentials_must_be_read");
      await publish(value, observed);
    },
    async remove() {
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const id = snap.get("version");
        tx.set(
          ref,
          {
            revoked: true,
            version: null,
            ...(id
              ? { retired: FieldValue.arrayUnion(numericVersion(id)) }
              : {}),
          },
          { merge: true },
        );
      });
      observed = undefined;
      await cleanRetired();
    },
  };
}

export function createVersionedBlingVault(
  project: string,
  alias: string,
  signal: AbortSignal,
): ManagedVault {
  const runtimeProject =
    process.env.GCLOUD_PROJECT ?? process.env.GOOGLE_CLOUD_PROJECT;
  if (
    project !== HOMOLOG ||
    (runtimeProject !== undefined && runtimeProject !== HOMOLOG) ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST ||
    process.env.FUNCTIONS_EMULATOR === "true"
  ) {
    throw new Error("bling_versioned_vault_requires_homolog");
  }
  const appName = "bling-vault-" + project;
  const app =
    getApps().find((a) => a.name === appName) ??
    initializeApp({ projectId: project }, appName);
  const credential = applicationDefault();
  const versions = blingTokenVersionStore(
    signal,
    fetch,
    async () => (await credential.getAccessToken()).access_token,
    () => readBlingApp(project, signal),
  );
  return versionedVault(getFirestore(app), alias, versions);
}

/** Só o emulador de Firestore em loopback pode receber um adaptador de versões de teste. */
export function emulatedBlingVault(
  app: App,
  alias: string,
  versions: Versions,
): ManagedVault {
  if (
    !loopback.test(process.env.FIRESTORE_EMULATOR_HOST ?? "") ||
    !app.options.projectId?.startsWith("demo-")
  ) {
    throw new Error("bling_vault_requires_local_emulator");
  }
  return versionedVault(getFirestore(app), alias, versions);
}
