import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { assertCustomerIdentityAvailable, assertSkuPrefixAvailable, readClientAccess, readContractedModules } from "./customer-profile.js";

const PROJECT_ID = "demo-dute-operations";

let db: Firestore;
let app: ReturnType<typeof initializeApp>;

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "customer-profile-test");
  db = getFirestore(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("customers").doc("BTG_Pactual").set({ code: "BTG Pactual", name: "BTG Pactual", sku_prefix: "BTG", status: "active", archived: false });
  await db.collection("customers").doc("Antigo").set({ code: "Antigo", name: "Cliente antigo", sku_prefix: "ANT", status: "archived", archived: true });
});

after(async () => {
  await deleteApp(app);
});

function check(prefix: string, documentId: string) {
  return db.runTransaction((transaction) => assertSkuPrefixAvailable(transaction, db, prefix, documentId));
}

describe("sigla do SKU única entre clientes ativos", () => {
  it("recusa a sigla de outro cliente ativo", async () => {
    await assert.rejects(check("BTG", "Itau"), /A sigla BTG já é do cliente BTG Pactual/);
  });

  it("aceita a própria sigla no update e uma sigla livre", async () => {
    await assert.doesNotReject(check("BTG", "BTG_Pactual"));
    await assert.doesNotReject(check("ITAU", "Itau"));
  });

  it("sigla de cliente arquivado fica livre", async () => {
    await assert.doesNotReject(check("ANT", "Novo"));
  });
});

function checkCode(code: string, documentId: string, document?: string) {
  return db.runTransaction((transaction) =>
    assertCustomerIdentityAvailable(transaction, db, { code, document, documentId }),
  );
}

describe("código operacional único entre cadastros", () => {
  it("recusa o código de outro cadastro, mesmo com outro id", async () => {
    await assert.rejects(checkCode("BTG Pactual", "btg-pactual"), /O código BTG Pactual já é do cliente BTG Pactual/);
  });

  it("recusa também o código de cadastro arquivado", async () => {
    await assert.rejects(checkCode("Antigo", "Antigo_2"), /já é do cliente Cliente antigo/);
  });

  it("acha cadastro antigo que só tem customer_code", async () => {
    await db.collection("customers").doc("legado").set({ customer_code: "Legado", name: "Legado" });
    await assert.rejects(checkCode("Legado", "Legado"), /já é do cliente Legado/);
  });

  it("aceita código livre", async () => {
    await assert.doesNotReject(checkCode("Itaú", "Ita_"));
  });

  it("compara sem acento e sem maiúsculas: Itau colide com ITAÚ", async () => {
    await db.collection("customers").doc("ITA_").set({ code: "ITAÚ", customer_code: "ITAÚ", name: "Itaú Unibanco", sku_prefix: "ITAU" });
    await assert.rejects(checkCode("Itau", "Itau"), /O código Itau já é do cliente Itaú Unibanco/);
  });

  it("o código do Comercial colide com o do WMS: BTG-PACTUAL e BTG Pactual", async () => {
    await assert.rejects(checkCode("BTG-PACTUAL", "BTG-PACTUAL"), /já é do cliente BTG Pactual \(cadastrado como BTG Pactual\)/);
  });

  it("recusa o código de um prospect do Comercial", async () => {
    await db.collection("customers").doc("ACME").set({ code: "ACME", customer_code: "ACME", name: "Acme Ltda", stage: "prospect" });
    await assert.rejects(checkCode("acme", "acme"), /já é do prospect Acme Ltda, no Comercial/);
  });

  it("recusa a raiz de CNPJ de outro cadastro, mesmo arquivado", async () => {
    await db.collection("customers").doc("Antigo").set({ document: "11.111.111/0001-91" }, { merge: true });
    await assert.rejects(checkCode("Novo", "Novo", "11111111000272"), /raiz do CNPJ 11111111 já é do cliente Cliente antigo/);
    await assert.doesNotReject(checkCode("Novo", "Novo", "22.222.222/0001-91"));
    await assert.doesNotReject(checkCode("Novo", "Novo"));
  });
});

describe("cliente sem wms não disputa sigla vazia", () => {
  type Callable = { run: (request: never) => Promise<unknown> };
  let mutate: Callable;

  before(async () => {
    const index = (await import("../index.js")) as unknown as { mutateManagedEntity: Callable };
    mutate = index.mutateManagedEntity;
  });

  function comoAdmin(data: Record<string, unknown>) {
    return mutate.run({
      auth: { uid: "admin-sigla", token: { email: "admin-sigla@dutelog.com.br" } },
      data,
      rawRequest: { headers: {} },
    } as never);
  }

  async function criar(code: string, data: Record<string, unknown>, chave: string) {
    await comoAdmin({
      resource: "customers",
      action: "create",
      data: { code, name: code, ...data },
      idempotency_key: chave,
    });
  }

  it("dois clientes sem wms nascem sem sigla e o cliente com wms continua exigindo sigla única", async () => {
    await db.collection("users").doc("admin-sigla").set({ role: "admin", nome: "Admin", email: "admin-sigla@dutelog.com.br" });
    await criar("ALFA", { modules: ["operacao"] }, "alfa-sem-sigla");
    await criar("BETA", { modules: ["financeiro"] }, "beta-sem-sigla");
    const alfa = (await db.collection("customers").doc("ALFA").get()).data() ?? {};
    const beta = (await db.collection("customers").doc("BETA").get()).data() ?? {};
    assert.equal(Object.prototype.hasOwnProperty.call(alfa, "sku_prefix"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(beta, "sku_prefix"), false);
    await assert.rejects(criar("GAMA", { modules: ["wms"] }, "gama-sem-sigla"), /Informe a sigla/);
    await criar("GAMA", { modules: ["wms"], sku_prefix: "GAMA" }, "gama-com-sigla");
    await assert.rejects(criar("DELTA", { modules: ["wms"], sku_prefix: "GAMA" }, "delta-sigla-repetida"), /já é do cliente/);
  });

  it("editar cliente sem wms apaga a sigla do cadastro e mantém a da projeção", async () => {
    await db.collection("users").doc("admin-sigla").set({ role: "admin", nome: "Admin", email: "admin-sigla@dutelog.com.br" });
    await db.collection("customers").doc("NUBL").set({
      code: "NUBL",
      customer_code: "NUBL",
      name: "Nubl",
      sku_prefix: "NUBL",
      status: "active",
      operation_template: "uniformes",
      modules: ["operacao"],
      archived: false,
    });
    await db.collection("client_profiles").doc("NUBL").set({ id: "NUBL", customer_code: "NUBL", name: "Nubl", sku_prefix: "NUBL" });
    await comoAdmin({
      resource: "customers",
      action: "update",
      id: "NUBL",
      data: { sku_prefix: "" },
      idempotency_key: "nubl-sem-sigla",
    });
    const cadastro = (await db.collection("customers").doc("NUBL").get()).data() ?? {};
    assert.equal(Object.prototype.hasOwnProperty.call(cadastro, "sku_prefix"), false);
    assert.equal((await db.collection("client_profiles").doc("NUBL").get()).get("sku_prefix"), "NUBL");
  });
});

describe("módulos contratados pelo código (client_access)", () => {
  it("sem o documento vale armazenagem e faturas, o que a BTG tem hoje", async () => {
    assert.deepEqual(await readContractedModules(db, "BTG Pactual"), ["wms", "financeiro"]);
  });

  it("lê o documento pelo código cru, com espaço", async () => {
    await db.collection("client_access").doc("BTG Pactual").set({ customer_code: "BTG Pactual", modules: ["operacao"] });
    assert.deepEqual(await readContractedModules(db, "BTG Pactual"), ["operacao"]);
  });

  it("código que não serve de id não quebra a leitura", async () => {
    assert.deepEqual(await readContractedModules(db, "BTG/SP"), ["wms", "financeiro"]);
    assert.deepEqual(await readContractedModules(db, ""), ["wms", "financeiro"]);
  });

  it("o portal: desligado só com portal_ativo false; sem o documento ou sem o campo, ligado", async () => {
    assert.deepEqual(await readClientAccess(db, "BTG Pactual"), { modules: ["wms", "financeiro"], portalAtivo: true });
    await db.collection("client_access").doc("Antigo").set({ customer_code: "Antigo", modules: ["wms"] });
    assert.deepEqual(await readClientAccess(db, "Antigo"), { modules: ["wms"], portalAtivo: true });
    await db.collection("client_access").doc("Antigo").set({ customer_code: "Antigo", modules: ["wms"], portal_ativo: false });
    assert.deepEqual(await readClientAccess(db, "Antigo"), { modules: ["wms"], portalAtivo: false });
    assert.deepEqual(await readClientAccess(db, "BTG/SP"), { modules: ["wms", "financeiro"], portalAtivo: true });
  });
});
