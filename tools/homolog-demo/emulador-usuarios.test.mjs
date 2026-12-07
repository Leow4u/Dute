import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { entries } from "./manifesto.mjs";
import { applyFixtures } from "./runner.mjs";
import { contasDemo, provisionarUsuarios } from "./usuarios.mjs";

const projeto = "demo-seed-homolog";
const loopback = /^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;

test("provisiona e recupera as seis contas DEMO em Auth e Firestore locais", async (t) => {
  assert.equal(process.env.GCLOUD_PROJECT, projeto);
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
  assert.match(authHost ?? "", loopback, "Inicie o emulador Auth em loopback.");
  assert.match(
    firestoreHost ?? "",
    loopback,
    "Inicie o emulador Firestore em loopback.",
  );
  const { initializeApp, deleteApp } = await import("firebase-admin/app");
  const { getAuth } = await import("firebase-admin/auth");
  const { Firestore } = await import("firebase-admin/firestore");
  const app = initializeApp({ projectId: projeto }, "usuarios-demo");
  const auth = getAuth(app);
  // O namespace de perfis é isolado do ciclo de dados da outra suíte.
  const db = new Firestore({
    projectId: "demo-seed-usuarios",
    host: firestoreHost,
    ssl: false,
  });
  t.after(() => Promise.all([deleteApp(app), db.terminate()]));
  assert.deepEqual(await db.listCollections(), [], "Use emuladores vazios.");
  assert.equal((await auth.listUsers()).users.length, 0);
  await applyFixtures(db, entries, "seed");

  const [primeira] = contasDemo;
  const lira = db.doc("collaborators/col_de00000000000001");
  const acessoCliente = db.doc("client_access/DEMO-IRIS");
  const usuarios = contasDemo.map(({ uid }) => db.doc(`users/${uid}`));
  const campo = contasDemo.find(({ role }) => role === "campo");
  assert.ok(campo);
  // Expor só as operações permitidas torna uma gravação de senha ou alteração
  // de conta preexistente observável, inclusive nas reexecuções.
  const authDoSeed = {
    getUser: auth.getUser.bind(auth),
    getUserByEmail: auth.getUserByEmail.bind(auth),
    createUser(dados) {
      assert.ok(
        !Object.hasOwn(dados, "password"),
        "O seed deve criar a conta sem senha.",
      );
      return auth.createUser(dados);
    },
  };
  const executar = () => provisionarUsuarios({ auth: authDoSeed, db });

  await t.test(
    "UID e e-mail ocupados não são adotados nem alterados",
    async () => {
      for (const ocupante of [
        { uid: "uid-alheio-ao-seed", email: primeira.email },
        { uid: primeira.uid, email: "outro@demo.example.invalid" },
      ]) {
        await auth.createUser(ocupante);
        await assert.rejects(executar);
        const atual = await auth.getUser(ocupante.uid);
        assert.equal(atual.email, ocupante.email);
        assert.equal((await auth.listUsers()).users.length, 1);
        await auth.deleteUser(ocupante.uid);
      }
    },
  );

  await t.test(
    "protege perfil preexistente e vínculo do motorista com outro login",
    async () => {
      const alheio = { email: primeira.email, role: "cliente" };
      await usuarios[0].create(alheio);
      await assert.rejects(executar);
      assert.deepEqual((await usuarios[0].get()).data(), alheio);
      await usuarios[0].delete();
      await lira.update({ usuario_uid: "uid-de-outro-motorista" });
      await assert.rejects(executar);
      assert.equal(
        (await lira.get()).get("usuario_uid"),
        "uid-de-outro-motorista",
      );
      assert.equal((await auth.listUsers()).users.length, 0);
      await lira.update({ usuario_uid: null });

      const projecaoAlheia = {
        customer_code: "OUTRO-CLIENTE",
        modules: ["wms"],
      };
      await acessoCliente.set(projecaoAlheia);
      await assert.rejects(executar);
      assert.deepEqual((await acessoCliente.get()).data(), projecaoAlheia);
      assert.equal((await auth.listUsers()).users.length, 0);
      await acessoCliente.delete(); // A execução válida deverá recriar a projeção.
    },
  );

  await t.test(
    "uma falha de permissão permite retomar só as contas ainda ausentes",
    async () => {
      let criadas = 0;
      const authInterrompido = {
        ...authDoSeed,
        async createUser(dados) {
          if (criadas === 2)
            throw Object.assign(new Error("Negado"), {
              code: "auth/insufficient-permission",
            });
          const usuario = await authDoSeed.createUser(dados);
          criadas++;
          return usuario;
        },
      };
      await assert.rejects(
        () => provisionarUsuarios({ auth: authInterrompido, db }),
        /firebaseauth\.users\.create/,
      );
      assert.equal((await auth.listUsers()).users.length, 2);
      assert.deepEqual(await executar(), { criadas: 4, existentes: 2 });
      for (const { email, uid, role } of contasDemo) {
        const perfil = await db.doc(`users/${uid}`).get();
        assert.equal(perfil.get("email"), email);
        assert.equal(perfil.get("role"), role);
        assert.equal(perfil.get("access_disabled"), false);
        assert.equal(perfil.get("demoSeed"), "DEMO-seed-homolog");
        if (role === "cliente")
          assert.equal(perfil.get("customer_code"), "DEMO-IRIS");
      }
      assert.equal((await lira.get()).get("usuario_uid"), campo.uid);
      const visiveis = await db
        .collection("service_orders")
        .where("equipe_uids", "array-contains", campo.uid)
        .get();
      assert.equal(visiveis.size, 2);
      const acesso = await acessoCliente.get();
      assert.equal(acesso.get("demoSeed"), "DEMO-seed-homolog");
      assert.equal(acesso.get("customer_code"), "DEMO-IRIS");
      assert.equal(acesso.get("portal_ativo"), true);
      for (const modulo of ["wms", "operacao", "financeiro"])
        assert.ok(acesso.get("modules").includes(modulo));
    },
  );

  await t.test(
    "o seed preserva o acesso depois de o usuário definir sua primeira senha",
    async () => {
      const { uid, email } = primeira;
      const password = randomBytes(32).toString("base64url");
      const login = () =>
        fetch(
          `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulador`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email, password, returnSecureToken: true }),
            redirect: "error",
          },
        );
      assert.ok(
        !(await login()).ok,
        "A senha do usuário ainda não foi definida.",
      );
      // Representa no emulador o estado após o usuário concluir a recuperação.
      await auth.updateUser(uid, { password });
      async function conferirLogin() {
        const resposta = await login();
        assert.ok(
          resposta.ok,
          "O login deve aceitar a senha escolhida pelo usuário.",
        );
        assert.equal((await resposta.json()).localId, uid);
      }
      await conferirLogin();
      const refs = [...usuarios, lira, acessoCliente];
      const antes = await db.getAll(...refs);
      assert.deepEqual(await executar(), { criadas: 0, existentes: 6 });
      const depois = await db.getAll(...refs);
      assert.ok(
        antes.every((doc, i) => doc.updateTime.isEqual(depois[i].updateTime)),
      );
      await conferirLogin();
    },
  );
  // O outro teste de integração usa o mesmo emulador descartável.
  await Promise.all(usuarios.map((ref) => ref.delete()));
  await Promise.all(contasDemo.map(({ uid }) => auth.deleteUser(uid)));
  await applyFixtures(db, entries, "clean");
});
