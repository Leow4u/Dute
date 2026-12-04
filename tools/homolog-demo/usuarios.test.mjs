import assert from "node:assert/strict";
import test from "node:test";

import { clienteSecretManager, obterCredenciais } from "./senhas.mjs";
import { contasDemo } from "./usuarios.mjs";

function cofreEmMemoria() {
  let existe = false;
  let ultima = null;
  const escritas = [];
  return {
    escritas,
    async lerUltima() {
      return ultima;
    },
    async historicoDeVersoes() {
      if (!existe) return "ausente";
      return ultima === null ? "vazio" : "existente";
    },
    async criarSegredo() {
      if (existe) return false;
      escritas.push("criar");
      existe = true;
      return true;
    },
    async adicionarVersao(conteudo) {
      escritas.push("versionar");
      ultima = conteudo;
    },
  };
}

test("a primeira versão conserva senhas diferentes para as cinco contas nas reexecuções", async () => {
  const client = cofreEmMemoria();
  const first = await obterCredenciais(client, contasDemo, {
    permitirCriacao: true,
  });
  const stored = await obterCredenciais(client, contasDemo, {
    permitirCriacao: false,
  });
  assert.deepEqual(
    Object.keys(first).sort(),
    contasDemo.map(({ email }) => email).sort(),
  );
  assert.equal(new Set(Object.values(first)).size, 5);
  assert.ok(
    contasDemo.every(
      ({ email }) =>
        typeof first[email] === "string" &&
        first[email].length >= 24 &&
        first[email] === stored[email],
    ),
    "A senha deve ser forte e estável.",
  );
  assert.deepEqual(client.escritas, ["criar", "versionar"]);
});

test("a ausência ou corrupção da versão não causa rotação das contas existentes", async () => {
  for (const ultima of [null, "{}", "versão inválida"]) {
    const client = cofreEmMemoria();
    client.lerUltima = async () => ultima;
    await assert.rejects(() =>
      obterCredenciais(client, contasDemo, { permitirCriacao: false }),
    );
    assert.deepEqual(client.escritas, []);
  }
});

test("retoma uma publicação de versão cujo retorno se perdeu sem criar nova senha", async () => {
  const client = cofreEmMemoria();
  const adicionar = client.adicionarVersao;
  client.adicionarVersao = async (conteudo) => {
    await adicionar(conteudo);
    throw new Error("Resposta de confirmação perdida");
  };
  await assert.rejects(() =>
    obterCredenciais(client, contasDemo, { permitirCriacao: true }),
  );
  const gravadas = JSON.parse(await client.lerUltima());
  const retomadas = await obterCredenciais(client, contasDemo, {
    permitirCriacao: true,
  });
  assert.ok(
    contasDemo.every(({ email }) => gravadas[email] === retomadas[email]),
  );
  assert.deepEqual(client.escritas, ["criar", "versionar"]);
});

test("a negação do IAM termina a leitura antes de qualquer gravação e não expõe a resposta", async (t) => {
  const logs = [];
  for (const metodo of ["log", "warn", "error"])
    t.mock.method(console, metodo, (...args) =>
      logs.push(JSON.stringify(args)),
    );
  const tokenDeTeste = "token-simulado-somente-no-teste";
  const mensagemSensivel = "resposta-sensivel-simulada";
  const requests = [];
  const client = clienteSecretManager(
    { getAccessToken: async () => ({ access_token: tokenDeTeste }) },
    async (url, init) => {
      requests.push([String(url), init?.method ?? "GET"]);
      return new Response(
        JSON.stringify({ error: { message: mensagemSensivel } }),
        { status: 403 },
      );
    },
  );
  await assert.rejects(
    () => obterCredenciais(client, contasDemo, { permitirCriacao: true }),
    (error) => {
      assert.match(error.message, /secretmanager\.versions\.access/);
      assert.ok(
        !String(error).includes(mensagemSensivel) &&
          !String(error).includes(tokenDeTeste),
      );
      return true;
    },
  );
  assert.ok(
    logs.every(
      (line) =>
        !line.includes(mensagemSensivel) && !line.includes(tokenDeTeste),
    ),
    "Os logs devem omitir credenciais e respostas do serviço.",
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0][1], "GET");
  assert.match(requests[0][0], /\/projects\/dute-homolog\/secrets\//);
});
