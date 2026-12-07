import { createHash, randomBytes } from "node:crypto";
import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { managedShopSecret } from "./bling-connection-provider-vault.js";
import { type StockActor, stockIdOf } from "./customer-stocks.js";
import {
  assertStockConnectionReader,
  assertStockConnectionManager,
  localDocumentId,
  localStockRef,
  supportsLocalShopMirror,
} from "./local-depot-access.js";

export type BlingDeposit = { id: string; name: string };
export interface StockConnectionProvider {
  authorizationUrl(state: string): string | Promise<string>;
  exchangeAndStore(code: string, credentialRef: string): Promise<void>;
  listDeposits(credentialRef: string): Promise<BlingDeposit[]>;
  testDeposit(
    credentialRef: string,
    depositId: string,
    commercialSku: string,
  ): Promise<void>;
  discard(credentialRef: string): Promise<void>;
}
type Scope = { customer_code: string; stock_id: string };
type Input = Record<string, unknown>;
type Active = { secret: string; deposit: BlingDeposit; managed: boolean };
type Pending = { secret: string; uid: string };
type Connection = {
  config: DocumentReference;
  control: DocumentReference;
  cache: DocumentReference;
  active?: Active;
  pending?: Pending;
  processing?: string;
  stateHash?: string;
  version: string;
};
const liveSecret = /^bling-shop-[a-z0-9-]{1,80}$/;
const depositId = /^[1-9]\d{0,18}$/;
const ttl = 10 * 60 * 1000;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const changed = () =>
  new HttpsError(
    "aborted",
    "A conexão mudou. Atualize o estoque e tente novamente.",
  );
const invalidState = () =>
  new HttpsError(
    "failed-precondition",
    "A autorização expirou ou já foi usada. Inicie uma nova conexão.",
  );
function record(value: unknown): Input {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpsError("invalid-argument", "Informe a conexão.");
  const input = value as Input;
  if (input.provider !== undefined && input.provider !== "bling")
    throw new HttpsError("invalid-argument", "Provedor inválido.");
  return input;
}
function scopeFrom(input: Input): Scope {
  return {
    customer_code: localDocumentId(input.customer_code, "Cliente"),
    stock_id: localDocumentId(input.stock_id, "Estoque"),
  };
}
function publicStatus(
  scope: Scope,
  conn: Connection,
  actor: StockActor,
  manager: boolean,
) {
  return {
    ...scope,
    provider: "bling" as const,
    can_manage: manager,
    status:
      manager && conn.pending?.uid === actor.uid
        ? ("awaiting_deposit" as const)
        : conn.active
          ? ("linked" as const)
          : ("disconnected" as const),
    deposit: conn.active?.deposit || null,
  };
}
function selectCredential(conn: Connection, uid: string) {
  const secret =
    conn.pending?.uid === uid ? conn.pending.secret : conn.active?.secret;
  if (!secret)
    throw new HttpsError(
      "failed-precondition",
      "Autorize uma conta Bling antes de selecionar o depósito.",
    );
  return secret;
}
function validDeposits(list: BlingDeposit[]): BlingDeposit[] {
  if (
    !Array.isArray(list) ||
    list.some(
      (row) =>
        !row ||
        typeof row.id !== "string" ||
        !depositId.test(row.id) ||
        typeof row.name !== "string" ||
        !row.name.trim(),
    ) ||
    new Set(list.map((row) => row.id)).size !== list.length
  )
    throw new HttpsError(
      "unavailable",
      "Não foi possível confirmar os depósitos no Bling.",
    );
  return list.map(({ id, name }) => ({ id, name: name.trim().slice(0, 180) }));
}

export function createStockConnectionService(
  db: Firestore,
  provider: StockConnectionProvider,
  projectId: string,
) {
  const states = db.collection("stock_connection_oauth_states");
  function inputFor(raw: unknown) {
    const emulator = process.env.FIRESTORE_EMULATOR_HOST;
    if (
      (emulator &&
        !/^(?:localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/.test(emulator)) ||
      (projectId !== "dute-homolog" &&
        !(emulator && /^demo-[a-z0-9-]+$/.test(projectId)))
    ) {
      throw new HttpsError(
        "failed-precondition",
        "A conexão com o provedor não está habilitada neste ambiente.",
      );
    }
    return record(raw);
  }
  async function load(
    tx: Transaction,
    actor: StockActor,
    scope: Scope,
    manage: boolean,
  ) {
    const { customer_code: customer, stock_id: stock } = scope;
    const access = manage
      ? await assertStockConnectionManager(tx, db, actor, customer, stock)
      : await assertStockConnectionReader(tx, db, actor, customer, stock);
    if (!supportsLocalShopMirror(customer, stock))
      throw new HttpsError(
        "failed-precondition",
        "O Bling não está disponível para este estoque.",
      );
    const integration = localStockRef(db, customer, stock).collection(
      "local_integrations",
    );
    const config = integration.doc("bling_shop"),
      control = integration.doc("bling_oauth"),
      cache = integration.doc("bling_shop_snapshot");
    const [saved, staged] = await tx.getAll(config, control);
    const secret = saved.get("oauth_secret"),
      id = saved.get("deposit_id"),
      pending = staged.get("pending_secret"),
      uid = staged.get("pending_uid");
    const conn: Connection = {
      config,
      control,
      cache,
      version: [saved, staged]
        .map((doc) =>
          doc.updateTime
            ? doc.updateTime.seconds + "/" + doc.updateTime.nanoseconds
            : "-",
        )
        .join(":"),
      processing: staged.get("processing_secret"),
      stateHash: staged.get("state_hash"),
    };
    if (
      saved.get("enabled") === true &&
      typeof secret === "string" &&
      liveSecret.test(secret) &&
      typeof id === "string" &&
      depositId.test(id)
    ) {
      conn.active = {
        secret,
        deposit: {
          id,
          name: String(saved.get("deposit_name") || "Depósito " + id),
        },
        managed: saved.get("connection_source") === "portal_oauth",
      };
    }
    if (
      typeof pending === "string" &&
      managedShopSecret.test(pending) &&
      typeof uid === "string"
    )
      conn.pending = { secret: pending, uid };
    return { conn, manager: access.can_manage_connections };
  }
  function retire(
    tx: Transaction,
    control: DocumentReference,
    secret: unknown,
    inFlight = false,
  ) {
    if (typeof secret === "string" && managedShopSecret.test(secret)) {
      tx.set(control.collection("retirements").doc(secret), {
        retired_at: FieldValue.serverTimestamp(),
        discard_after: Timestamp.fromMillis(inFlight ? Date.now() + ttl : 0),
      });
    }
  }
  // A revogação lógica e o registro para descarte são atômicos. Se o cofre estiver
  // indisponível, a próxima operação de gestão retoma o descarte da mesma geração.
  async function drain(control: DocumentReference) {
    try {
      const jobs = await control
        .collection("retirements")
        .where("discard_after", "<=", Timestamp.now())
        .limit(20)
        .get();
      await Promise.allSettled(
        jobs.docs.map(async (job) => {
          if (!managedShopSecret.test(job.id)) return;
          await provider.discard(job.id);
          await job.ref.delete({ lastUpdateTime: job.updateTime });
        }),
      );
    } catch {
      /* O vínculo já foi removido e o registro privado fica para nova tentativa. */
    }
  }
  async function depositChoices(secret: string) {
    try {
      return validDeposits(await provider.listDeposits(secret));
    } catch {
      throw new HttpsError(
        "unavailable",
        "Não foi possível consultar os depósitos no Bling. Tente novamente.",
      );
    }
  }
  async function choice(tx: Transaction, actor: StockActor, scope: Scope) {
    const { conn } = await load(tx, actor, scope, true);
    return { conn, secret: selectCredential(conn, actor.uid) };
  }
  async function commercialCode(tx: Transaction, scope: Scope, sku: string) {
    const rows = await tx.get(
      db
        .collection("client_inventory")
        .where("customer_code", "==", scope.customer_code)
        .where("sku_code", "==", sku),
    );
    const matches = rows.docs.filter(
      (row) =>
        stockIdOf(row.data()) === scope.stock_id &&
        row.get("client_archived") !== true,
    );
    if (matches.length !== 1)
      throw new HttpsError(
        "failed-precondition",
        "Selecione um SKU cadastrado neste estoque.",
      );
    const commercial = matches[0]!.get("client_item_code") || sku;
    if (typeof commercial !== "string" || !commercial.trim())
      throw new HttpsError(
        "failed-precondition",
        "O SKU não possui código comercial válido.",
      );
    return commercial.trim();
  }

  return {
    async status(actor: StockActor, raw: unknown) {
      const scope = scopeFrom(inputFor(raw));
      return db.runTransaction(
        async (tx) => {
          const { conn, manager } = await load(tx, actor, scope, false);
          return publicStatus(scope, conn, actor, manager);
        },
        { readOnly: true },
      );
    },
    async start(actor: StockActor, raw: unknown) {
      const scope = scopeFrom(inputFor(raw));
      await db.runTransaction((tx) => load(tx, actor, scope, true), {
        readOnly: true,
      });
      const state = randomBytes(32).toString("base64url"),
        digest = hash(state);
      let url: string;
      try {
        url = await provider.authorizationUrl(state);
      } catch {
        throw new HttpsError(
          "failed-precondition",
          "A configuração do aplicativo Bling está indisponível.",
        );
      }
      const expires = Timestamp.fromMillis(Date.now() + ttl);
      const control = await db.runTransaction(async (tx) => {
        const { conn } = await load(tx, actor, scope, true);
        if (conn.stateHash) tx.delete(states.doc(conn.stateHash));
        retire(tx, conn.control, conn.processing, true);
        tx.set(
          conn.control,
          { state_hash: digest, processing_secret: FieldValue.delete() },
          { merge: true },
        );
        tx.create(states.doc(digest), {
          ...scope,
          uid: actor.uid,
          expires_at: expires,
        });
        return conn.control;
      });
      await drain(control);
      return {
        authorization_url: url,
        expires_at: expires.toDate().toISOString(),
      };
    },
    async finish(actor: StockActor, raw: unknown) {
      const input = inputFor(raw);
      if (
        typeof input.state !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(input.state)
      )
        throw invalidState();
      if (
        typeof input.code !== "string" ||
        !input.code.trim() ||
        input.code.length > 2048
      )
        throw new HttpsError(
          "invalid-argument",
          "Código de autorização inválido.",
        );
      const code = input.code,
        digest = hash(input.state),
        stateRef = states.doc(digest);
      const secret = "bling-shop-oauth-" + randomBytes(32).toString("hex");
      const { scope, control, config } = await db.runTransaction(async (tx) => {
        const saved = await tx.get(stateRef);
        if (
          !saved.exists ||
          saved.get("uid") !== actor.uid ||
          (saved.get("expires_at")?.toMillis() || 0) <= Date.now()
        )
          throw invalidState();
        const scope = scopeFrom(saved.data()!);
        if (
          (input.stock_id !== undefined && input.stock_id !== scope.stock_id) ||
          (input.customer_code !== undefined &&
            input.customer_code !== scope.customer_code)
        )
          throw invalidState();
        const { conn } = await load(tx, actor, scope, true);
        if (conn.stateHash !== digest) throw invalidState();
        tx.delete(stateRef);
        tx.set(
          conn.control,
          { state_hash: FieldValue.delete(), processing_secret: secret },
          { merge: true },
        );
        return { scope, control: conn.control, config: conn.config };
      });
      try {
        try {
          await provider.exchangeAndStore(code, secret);
        } catch {
          throw new HttpsError(
            "failed-precondition",
            "O Bling não confirmou a autorização. Inicie uma nova conexão.",
          );
        }
        const status = await db.runTransaction(async (tx) => {
          const { conn } = await load(tx, actor, scope, true);
          if (conn.processing !== secret) throw changed();
          retire(tx, conn.control, conn.pending?.secret);
          tx.set(
            conn.control,
            {
              processing_secret: FieldValue.delete(),
              pending_secret: secret,
              pending_uid: actor.uid,
            },
            { merge: true },
          );
          return publicStatus(
            scope,
            { ...conn, pending: { secret, uid: actor.uid } },
            actor,
            true,
          );
        });
        await drain(control);
        return status;
      } catch (error) {
        // A troca pode ter criado o segredo mesmo se a confirmação da rede falhou.
        await db.runTransaction(async (tx) => {
          const [row, active] = await tx.getAll(control, config);
          if (
            row.get("pending_secret") === secret ||
            (active.get("enabled") === true &&
              active.get("oauth_secret") === secret)
          )
            return;
          if (row.get("processing_secret") === secret)
            tx.update(control, { processing_secret: FieldValue.delete() });
          retire(tx, control, secret);
        });
        await drain(control);
        throw error;
      }
    },
    async listDeposits(actor: StockActor, raw: unknown) {
      const scope = scopeFrom(inputFor(raw));
      const initial = await db.runTransaction(
        (tx) => choice(tx, actor, scope),
        { readOnly: true },
      );
      const deposits = await depositChoices(initial.secret);
      await db.runTransaction(
        async (tx) => {
          const current = await choice(tx, actor, scope);
          if (current.conn.version !== initial.conn.version) throw changed();
        },
        { readOnly: true },
      );
      return { deposits };
    },
    async link(actor: StockActor, raw: unknown) {
      const input = inputFor(raw),
        scope = scopeFrom(input);
      const sku = localDocumentId(input.sku_code, "SKU"),
        id = input.deposit_id;
      if (typeof id !== "string" || !depositId.test(id))
        throw new HttpsError("invalid-argument", "Depósito inválido.");
      const initial = await db.runTransaction(
        async (tx) => ({
          ...(await choice(tx, actor, scope)),
          code: await commercialCode(tx, scope, sku),
        }),
        { readOnly: true },
      );
      const selected = (await depositChoices(initial.secret)).find(
        (item) => item.id === id,
      );
      if (!selected)
        throw new HttpsError(
          "failed-precondition",
          "Este depósito não foi encontrado na conta autorizada.",
        );
      try {
        await provider.testDeposit(initial.secret, id, initial.code);
      } catch {
        throw new HttpsError(
          "failed-precondition",
          "Não foi possível confirmar o saldo do SKU neste depósito.",
        );
      }
      const status = await db.runTransaction(async (tx) => {
        const { conn, secret } = await choice(tx, actor, scope);
        if (
          secret !== initial.secret ||
          conn.version !== initial.conn.version ||
          (await commercialCode(tx, scope, sku)) !== initial.code
        )
          throw changed();
        const isPending = conn.pending?.secret === secret;
        if (conn.active?.managed && conn.active.secret !== secret)
          retire(tx, conn.control, conn.active.secret);
        tx.set(conn.config, {
          enabled: true,
          deposit_id: id,
          deposit_name: selected.name,
          oauth_secret: secret,
          connection_source:
            isPending || conn.active?.managed ? "portal_oauth" : "legacy",
          updated_at: FieldValue.serverTimestamp(),
          updated_by: actor.uid,
        });
        if (isPending)
          tx.set(
            conn.control,
            {
              pending_secret: FieldValue.delete(),
              pending_uid: FieldValue.delete(),
            },
            { merge: true },
          );
        tx.delete(conn.cache);
        return publicStatus(
          scope,
          {
            ...conn,
            pending: isPending ? undefined : conn.pending,
            active: {
              secret,
              deposit: selected,
              managed: isPending || !!conn.active?.managed,
            },
          },
          actor,
          true,
        );
      });
      await drain(initial.conn.control);
      return status;
    },
    async disconnect(actor: StockActor, raw: unknown) {
      const scope = scopeFrom(inputFor(raw));
      const { status, control } = await db.runTransaction(async (tx) => {
        const { conn } = await load(tx, actor, scope, true);
        if (conn.stateHash) tx.delete(states.doc(conn.stateHash));
        if (conn.active?.managed) retire(tx, conn.control, conn.active.secret);
        retire(tx, conn.control, conn.processing, true);
        retire(tx, conn.control, conn.pending?.secret);
        tx.delete(conn.control);
        tx.delete(conn.cache);
        tx.set(conn.config, {
          enabled: false,
          updated_at: FieldValue.serverTimestamp(),
          updated_by: actor.uid,
        });
        return {
          status: publicStatus(
            scope,
            { ...conn, pending: undefined, active: undefined },
            actor,
            true,
          ),
          control: conn.control,
        };
      });
      await drain(control);
      return status;
    },
  };
}
