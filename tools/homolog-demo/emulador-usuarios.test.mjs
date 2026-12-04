import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";

import { entries } from "./manifesto.mjs";
import { applyFixtures } from "./runner.mjs";
import { contasDemo, provisionarUsuarios } from "./usuarios.mjs";

const projeto = "demo-seed-homolog";
const loopback = /^(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;

test("provisiona e recupera as cinco contas DEMO em Auth e Firestore locais", async (t) => {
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
  const usuarios = contasDemo.map(({ uid }) => db.doc(`users/${uid}`));
  const campo = contasDemo.find(({ role }) => role === "campo");
  assert.ok(campo);
  let senhas;
  let versoes = 0;
  async function credenciais(contas, { permitirCriacao }) {
    if (!senhas) {
      assert.ok(permitirCriacao);
      versoes++;
      senhas = Object.fromEntries(
        contas.map(({ email }) => [
          email,
          randomBytes(32).toString("base64url"),
        ]),
      );
    } else {
      assert.equal(
        permitirCriacao,
        false,
        "A retomada deve exigir a versão guardada.",
      );
    }
    return senhas;
  }
  const executar = () => provisionarUsuarios({ auth, db, credenciais });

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
        assert.equal(versoes, 0);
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
      assert.equal(versoes, 0);
      await lira.update({ usuario_uid: null });
    },
  );

  await t.test(
    "retoma uma criação parcial com as credenciais originais e sem duplicação",
    async () => {
      let criadas = 0;
      const authInterrompido = {
        getUser: auth.getUser.bind(auth),
        getUserByEmail: auth.getUserByEmail.bind(auth),
        async createUser(payload) {
          if (criadas === 2)
            throw Object.assign(
              new Error(`Detalhe simulado do serviço: ${payload.password}`),
              {
                code: "auth/insufficient-permission",
              },
            );
          const user = await auth.createUser(payload);
          criadas++;
          return user;
        },
      };
      await assert.rejects(
        () => provisionarUsuarios({ auth: authInterrompido, db, credenciais }),
        (error) => {
          const mensagem = String(error);
          assert.ok(
            !Object.values(senhas).some((valor) => mensagem.includes(valor)),
            "A mensagem deve omitir as credenciais.",
          );
          assert.match(mensagem, /firebaseauth\.users\.create/);
          return true;
        },
      );
      assert.equal((await auth.listUsers()).users.length, 2);
      assert.equal(versoes, 1);
      assert.deepEqual(await executar(), { criadas: 3, existentes: 2 });
      const ordensDoCampo = await db
        .collection("service_orders")
        .where("equipe_uids", "array-contains", campo.uid)
        .get();
      assert.equal(ordensDoCampo.size, 2);
      const refs = [
        ...usuarios,
        lira,
        ...ordensDoCampo.docs.map((os) => os.ref),
      ];
      const antes = await db.getAll(...refs);
      assert.deepEqual(await executar(), { criadas: 0, existentes: 5 });
      const depois = await db.getAll(...refs);
      assert.ok(
        antes.every((doc, i) => doc.updateTime.isEqual(depois[i].updateTime)),
      );
      assert.equal((await lira.get()).get("usuario_uid"), campo.uid);
      assert.equal(versoes, 1);
      assert.equal((await auth.listUsers()).users.length, 5);

      for (const { email, uid, role } of contasDemo) {
        const perfil = await db.doc(`users/${uid}`).get();
        assert.equal(perfil.get("email"), email);
        assert.equal(perfil.get("role"), role);
        assert.equal(perfil.get("access_disabled"), false);
        if (role === "cliente")
          assert.equal(perfil.get("customer_code"), "DEMO-IRIS");
        assert.ok(
          !Object.values(senhas).some((senha) =>
            JSON.stringify(perfil.data()).includes(senha),
          ),
          "O perfil deve conter somente os dados de acesso ao app.",
        );
        assert.equal(perfil.get("demoSeed"), "DEMO-seed-homolog");
        const url = `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=emulador`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            email,
            password: senhas[email],
            returnSecureToken: true,
          }),
        });
        assert.ok(
          res.ok,
          "A senha preservada precisa autenticar o usuário no emulador.",
        );
        assert.equal((await res.json()).localId, uid);
      }
    },
  );
  // O outro teste de integração usa o mesmo emulador descartável.
  await Promise.all(usuarios.map((ref) => ref.delete()));
  await Promise.all(contasDemo.map(({ uid }) => auth.deleteUser(uid)));
  await applyFixtures(db, entries, "clean");
});
