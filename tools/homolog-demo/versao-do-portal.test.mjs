import assert from "node:assert/strict";
import test from "node:test";
import { verificarVersaoDoPortal } from "./versao-do-portal.mjs";

const sha = "0123456789abcdef0123456789abcdef01234567";
const comVersao = (versao) => async () => Response.json({ versao });

test("consulta o manifesto fixo pelo GET e aceita a revisão publicada abreviada ou inteira", async () => {
  for (const versao of [sha.slice(0, 7), sha]) {
    await verificarVersaoDoPortal(sha, async (url, opcoes) => {
      assert.equal(url, "https://dute-app-368642218894.southamerica-east1.run.app/telas-no-aparelho.json");
      assert.equal(opcoes.method, "GET");
      assert.equal(opcoes.cache, "no-store");
      assert.equal(opcoes.redirect, "error");
      return Response.json({ versao });
    });
  }
});

test("recusa revisão anterior, ausente, curta ou inválida e erro na consulta do manifesto", async () => {
  for (const versao of ["eeeeeeee", null, sha.slice(0, 6), sha + "0", "desconhecida", 1234567]) {
    await assert.rejects(verificarVersaoDoPortal(sha, comVersao(versao)), /não confirmou/);
  }
  await assert.rejects(verificarVersaoDoPortal(sha, async () => new Response(null, {status: 503})), /consultar/);
  await assert.rejects(verificarVersaoDoPortal(sha, async () => new Response("<html>")), SyntaxError);
  await assert.rejects(verificarVersaoDoPortal("", async () => assert.fail("GET inesperado")), /revisão esperada/);
});
