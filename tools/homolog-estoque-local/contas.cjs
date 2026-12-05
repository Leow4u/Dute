"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { createRequire } = require("node:module");
const path = require("node:path");
const wms = createRequire(
  path.resolve(__dirname, "../../functions/wms/package.json"),
);
const { applicationDefault, initializeApp, deleteApp } =
  wms("firebase-admin/app");
const { getAuth } = wms("firebase-admin/auth");

const project = "dute-homolog";
// Chave pública da aplicação Web publicada em homologacao.yml.
const webKey = "AIzaSyBPaH5X0wHbF_geH1zit0rwyJWmdb3Q7Ds";
const identityURL = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${webKey}`;

class FalhaDoEnsaio extends Error {}

function ambienteDoEnsaio() {
  assert.equal(process.env.GCLOUD_PROJECT, project);
  assert.equal(process.env.GOOGLE_CLOUD_PROJECT, project);
  assert.equal(process.env.GITHUB_REPOSITORY, "Leow4u/Dute");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  assert.equal(process.env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.match(process.env.GITHUB_RUN_ID ?? "", /^\d{1,20}$/);
  assert.match(process.env.GITHUB_RUN_ATTEMPT ?? "", /^\d{1,5}$/);
  assert.ok(
    !process.env.FIREBASE_AUTH_EMULATOR_HOST &&
      !process.env.FIRESTORE_EMULATOR_HOST,
  );
  return `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT}`;
}

function contasTemporarias(fixture, roles = ["operator", "viewer", "staff"]) {
  assert.equal(fixture.runId, ambienteDoEnsaio());
  const credential = applicationDefault();
  const app = initializeApp(
    { projectId: project, credential },
    `contas-${fixture.runId}`,
  );
  const auth = getAuth(app);
  const contas = {};
  const tentativas = [];
  const permissoes = [
    "firebaseauth.users.get",
    "firebaseauth.users.create",
    "firebaseauth.users.delete",
  ];

  async function permissoesDeAuth() {
    const { access_token } = await credential.getAccessToken();
    const response = await fetch(
      `https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ permissions: permissoes }),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!response.ok)
      throw new FalhaDoEnsaio(
        `O Google não confirmou as permissões da identidade do ensaio (HTTP ${response.status}).`,
      );
    const allowed = (await response.json()).permissions ?? [];
    const missing = permissoes.filter((p) => !allowed.includes(p));
    if (missing.length)
      throw new FalhaDoEnsaio(
        "Permissões ausentes no Firebase Auth de dute-homolog para as contas temporárias: " +
          missing.join(", ") +
          ".",
      );
  }

  async function criar() {
    await permissoesDeAuth();
    for (const role of roles) {
      const uid = `DEMO-E2E-${fixture.runId}-${role}`;
      const email = `demo-local-${fixture.runId}-${role}@example.invalid`;
      assert.equal(fixture.emails[role], email);
      const displayName = `DEMO estoque ${fixture.runId} ${role}`;
      const password = randomBytes(40).toString("base64url") + "aA1!";
      try {
        await auth.getUser(uid);
        throw new FalhaDoEnsaio(
          "Já existe uma identidade com a UID desta execução.",
        );
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
      // Se a resposta se perder, o finally só remove a identidade após conferir todos os identificadores.
      tentativas.push({ uid, email, displayName });
      const created = await auth.createUser({
        uid,
        email,
        displayName,
        password,
        emailVerified: true,
      });
      assert.equal(created.uid, uid);
      const response = await fetch(identityURL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok)
        throw new FalhaDoEnsaio(
          `O Firebase recusou a autenticação da conta de teste (${role}, HTTP ${response.status}).`,
        );
      const data = await response.json();
      assert.equal(data.localId, uid);
      assert.equal(data.email, email);
      assert.ok(data.idToken);
      contas[role] = { uid, email, password, token: data.idToken };
    }
    return contas;
  }

  async function remover() {
    let falhas = 0;
    try {
      for (const { uid, email, displayName } of tentativas.reverse()) {
        try {
          const user = await auth.getUser(uid);
          assert.equal(user.uid, uid);
          assert.equal(user.email, email);
          assert.equal(user.displayName, displayName);
          await auth.deleteUser(uid);
        } catch (error) {
          if (error.code !== "auth/user-not-found") falhas++;
        }
      }
    } finally {
      await deleteApp(app);
    }
    if (falhas)
      throw new FalhaDoEnsaio(
        `A retirada de ${falhas} conta(s) de teste precisa ser conferida pelo administrador de homologação.`,
      );
    return tentativas.length;
  }
  return { criar, remover };
}

module.exports = { ambienteDoEnsaio, contasTemporarias, FalhaDoEnsaio };
