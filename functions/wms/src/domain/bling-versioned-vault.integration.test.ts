import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import {
  blingTokenVersionStore,
  createVersionedBlingVault,
  emulatedBlingVault,
} from "./bling-versioned-vault.js";
import { SecretNotConfigured } from "./bling-connection-provider-vault.js";

const project = "demo-bling-versions";
const app = initializeApp({ projectId: project }, project);
let db: Firestore;
let idx = 0;
const fresh = () =>
  "bling-shop-oauth-" + (++idx).toString(16).padStart(64, "0");
const creds = (key: string) => ({
  client_id: "app",
  client_secret: "app-private",
  refresh_token: key,
  access_token: key + "-access",
});
type Adapter = Parameters<typeof emulatedBlingVault>[2];
type Payload = Parameters<Adapter["add"]>[0];

function fixture() {
  const records = new Map<string, Payload>();
  let n = 0;
  const storage: Adapter = {
    async add(value) {
      const id = String(++n);
      records.set(id, value);
      return id;
    },
    async read(id) {
      const record = records.get(id);
      if (!record) throw new SecretNotConfigured();
      return record;
    },
    async destroy(id) {
      records.delete(id);
    },
    async app() {
      return { client_id: "app", client_secret: "app-private" };
    },
  };
  return {
    storage,
    records,
    vault: (name: string) => emulatedBlingVault(app, name, storage),
  };
}

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

describe("versões OAuth do Bling em um único segredo", () => {
  before(async () => {
    assert.match(
      process.env.FIRESTORE_EMULATOR_HOST ?? "",
      /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/,
    );
    db = getFirestore(app);
    const aliases = await db.collection("bling_oauth_vault").select().get();
    await Promise.all(aliases.docs.map((alias) => alias.ref.delete()));
  });
  after(() => deleteApp(app));

  it("usa somente adicionar, acessar e destruir versão numérica do segredo fixo", async () => {
    const alias = fresh(),
      base =
        "https://secretmanager.googleapis.com/v1/projects/dute-homolog/secrets/bling-shop-oauth-btg-store";
    const seen: string[] = [];
    let data = "";
    const rest = blingTokenVersionStore(
      AbortSignal.timeout(3000),
      async (url, init) => {
        assert.equal(
          (init?.headers as Record<string, string> | undefined)?.Authorization,
          "Bearer simulated",
        );
        const suffix = String(url).slice(base.length);
        assert.ok(String(url).startsWith(base));
        seen.push(suffix);
        if (suffix === ":addVersion") {
          assert.equal(init?.method, "POST");
          data = JSON.parse(String(init.body)).payload.data;
          const saved = JSON.parse(Buffer.from(data, "base64").toString());
          assert.deepEqual(saved, {
            alias,
            tokens: { refresh_token: "a", access_token: "a-access" },
          });
          return Response.json({
            name: "projects/368642218894/secrets/bling-shop-oauth-btg-store/versions/124",
          });
        }
        if (suffix === "/versions/124:access") {
          assert.equal(init?.method, "GET");
          return Response.json({ payload: { data } });
        }
        assert.equal(suffix, "/versions/124:destroy");
        assert.equal(init?.method, "POST");
        return Response.json(
          {
            error: {
              status: "FAILED_PRECONDITION",
              message: "Version is in state DESTROYED.",
            },
          },
          { status: 400 },
        );
      },
      async () => "simulated",
      async () => ({ client_id: "app", client_secret: "app-private" }),
    );
    const v = emulatedBlingVault(app, alias, rest);
    await v.create(creds("a"));
    assert.deepEqual(await v.read(), creds("a"));
    await v.remove();
    assert.deepEqual(seen, [
      ":addVersion",
      "/versions/124:access",
      "/versions/124:destroy",
    ]);
    await assert.rejects(rest.read("latest"), /invalid_bling_version/);
    await assert.rejects(rest.destroy("../another"), /invalid_bling_version/);
  });

  it("guarda apenas tokens no segredo e apenas referências no Firestore", async () => {
    const id = fresh(),
      { records, vault } = fixture();
    const v = vault(id);
    await assert.rejects(v.save(creds("before-read")), /must_be_read/);
    await v.create(creds("first"));
    assert.deepEqual(records.get("1"), {
      alias: id,
      tokens: { refresh_token: "first", access_token: "first-access" },
    });
    assert.deepEqual(await v.read(), creds("first"));
    await v.save(creds("second"));
    assert.deepEqual([...records.keys()], ["2"]);
    assert.deepEqual(
      (await db.collection("bling_oauth_vault").doc(id).get()).data(),
      { version: "2", revoked: false, retired: [] },
    );
    await v.remove();
    await assert.rejects(v.read(), SecretNotConfigured);
    await assert.rejects(vault(id).create(creds("again")), /changed/);
    assert.equal(records.size, 0);
  });

  it("preserva a versão vencedora quando duas renovações partem da mesma referência", async () => {
    const id = fresh(),
      { records, storage, vault } = fixture();
    const a = vault(id),
      b = vault(id);
    await a.create(creds("initial"));
    await Promise.all([a.read(), b.read()]);
    const entered = gate(),
      resume = gate(),
      add = storage.add;
    storage.add = async (value) => {
      const ver = await add(value);
      if (value.tokens.refresh_token === "late") {
        entered.release();
        await resume.wait;
      }
      return ver;
    };
    const late = a.save(creds("late"));
    await entered.wait;
    await b.save(creds("winner"));
    resume.release();
    await assert.rejects(late, /changed/);
    assert.equal(records.size, 1);
    assert.deepEqual(await b.read(), creds("winner"));
  });

  for (const op of ["create", "save"] as const) {
    it(
      "revogação durante " + op + " destrói também a versão que chegou depois",
      async () => {
        const id = fresh(),
          other = fresh(),
          { records, storage, vault } = fixture();
        await vault(other).create(creds("other-alias"));
        const v = vault(id);
        if (op === "save") {
          await v.create(creds("initial"));
          await v.read();
        }
        const entered = gate(),
          resume = gate(),
          add = storage.add;
        storage.add = async (value) => {
          const num = await add(value);
          entered.release();
          await resume.wait;
          return num;
        };
        const delayed = v[op](creds("late"));
        await entered.wait;
        await vault(id).remove();
        resume.release();
        await assert.rejects(delayed, /changed/);
        await assert.rejects(v.read(), SecretNotConfigured);
        await assert.rejects(v.create(creds("forbidden")), /changed/);
        assert.equal(records.size, 1);
        assert.deepEqual(await vault(other).read(), creds("other-alias"));
      },
    );
  }

  it("registra versão a retirar e retoma a destruição após falha temporária", async () => {
    const id = fresh(),
      { records, storage, vault } = fixture();
    const v = vault(id);
    await v.create(creds("initial"));
    const destroy = storage.destroy;
    storage.destroy = async () => {
      throw new Error("unavailable");
    };
    await assert.rejects(v.remove(), /unavailable/);
    assert.deepEqual(
      (await db.collection("bling_oauth_vault").doc(id).get()).data(),
      { version: null, revoked: true, retired: ["1"] },
    );
    storage.destroy = destroy;
    await vault(id).remove();
    await vault(id).remove();
    assert.equal(records.size, 0);
    await assert.rejects(v.read(), SecretNotConfigured);
  });

  it("recusa um payload de outro alias e nunca acessa Google no projeto simulado", async () => {
    const id = fresh(),
      { records, vault } = fixture();
    await vault(id).create(creds("initial"));
    records.set("1", {
      alias: fresh(),
      tokens: { refresh_token: "not-owned" },
    });
    await assert.rejects(vault(id).read(), SecretNotConfigured);
    assert.throws(
      () => createVersionedBlingVault(project, id, AbortSignal.timeout(10)),
      /requires_homolog/,
    );
    assert.throws(
      () =>
        createVersionedBlingVault("dute-homolog", id, AbortSignal.timeout(10)),
      /requires_homolog/,
    );
    assert.throws(() => vault("untrusted-name"), /invalid_bling_alias/);
  });
});
