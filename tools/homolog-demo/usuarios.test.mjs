import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { contasDemo, provisionarUsuarios } from "./usuarios.mjs";

test("as contas de demonstração usam os seis papéis e os aliases esperados", () => {
  assert.deepEqual(contasDemo.map(({ role }) => role).sort(), [
    "campo",
    "cliente",
    "comercial",
    "financeiro",
    "interno",
    "owner",
  ]);
  for (const conta of contasDemo) {
    assert.equal(conta.email, `leonardo+demo.${conta.role}@dutelog.com.br`);
    assert.match(conta.nome, /^DEMO-/);
    assert.ok(!Object.hasOwn(conta, "password"));
  }
  assert.equal(new Set(contasDemo.map((conta) => conta.uid)).size, 6);
});

test("a simulação lista os aliases sem serviços de autenticação", () => {
  const cli = fileURLToPath(new URL("./usuarios.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "--confirmo-homolog"], {
    env: { GCLOUD_PROJECT: "dute-homolog" },
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.equal(result.status, 0, result.stderr);
  for (const { email } of contasDemo) assert.ok(result.stdout.includes(email));
});

test("a negação de leitura do Auth impede qualquer tentativa de criar ou alterar usuários", async () => {
  const chamadas = [];
  const auth = {
    async getUser() {
      chamadas.push("getUser");
      throw Object.assign(new Error("Detalhe interno do transporte"), {
        code: "auth/insufficient-permission",
      });
    },
  };
  await assert.rejects(
    () => provisionarUsuarios({ auth }),
    (error) => {
      assert.match(error.message, /firebaseauth\.users\.get/);
      assert.ok(!error.message.includes("Detalhe interno"));
      return true;
    },
  );
  assert.deepEqual(chamadas, ["getUser"]);
});
