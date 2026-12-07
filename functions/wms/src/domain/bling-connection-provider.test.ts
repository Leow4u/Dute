import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BLING_CALLBACK,
  createBlingConnectionProvider,
} from "./bling-connection-provider.js";
import {
  readBlingApp,
  SecretNotConfigured,
  type ShopCredentials,
} from "./bling-connection-provider-vault.js";

const ref = "bling-shop-oauth-" + "a".repeat(64);
const state = "a_test_state_4d780df47";
const app = {
  client_id: "synthetic-client",
  client_secret: "test-only-secret",
};
const credentials: ShopCredentials = {
  ...app,
  access_token: "test-only-token",
  refresh_token: "test-only-refresh",
  expires_at: "2099-01-01T00:00:00Z",
};
function fixture(request: typeof fetch, project = "demo-bling-provider") {
  const writes: ShopCredentials[] = [];
  let removed = 0;
  let appReads = 0;
  const provider = createBlingConnectionProvider(project, {
    legacyVault: (_, name) => {
      assert.equal(name, "bling-shop-legado");
      return { read: async () => credentials, save: async () => {} };
    },
    readApp: async () => {
      appReads++;
      return app;
    },
    vault: (_, alias) => {
      assert.equal(alias, ref);
      return {
        read: async () => writes.at(-1) || credentials,
        create: async (value) => {
          writes.push(value);
        },
        save: async (value) => {
          writes.push(value);
        },
        remove: async () => {
          removed++;
        },
      };
    },
    fetch: request,
    intervalMs: 0,
  });
  return { provider, writes, removed: () => removed, appReads: () => appReads };
}

describe("onboarding do depósito da loja no Bling", () => {
  it("emite autorização para o host oficial, state opaco e URI fixa da homologação", async () => {
    const { provider } = fixture(async () => assert.fail("chamada HTTP"));
    const url = new URL(await provider.authorizationUrl(state));
    assert.equal(url.origin, "https://bling.com.br");
    assert.equal(url.pathname, "/Api/v3/oauth/authorize");
    assert.equal(url.searchParams.get("redirect_uri"), BLING_CALLBACK);
    assert.deepEqual([...url.searchParams.keys()].sort(), [
      "client_id",
      "redirect_uri",
      "response_type",
      "state",
    ]);
    assert.equal(url.searchParams.get("state"), state);
    assert.equal(url.searchParams.get("client_id"), app.client_id);
    assert.equal(url.searchParams.get("response_type"), "code");
    assert.ok(!url.href.includes(app.client_secret));
    await assert.rejects(
      provider.authorizationUrl("https://fora.invalid"),
      /invalid_oauth_state/,
    );
    const disallowed = fixture(
      async () => assert.fail("API aberta"),
      "projeto-real-de-teste",
    );
    await assert.rejects(
      disallowed.provider.authorizationUrl(state),
      /environment_not_enabled/,
    );
    assert.equal(disallowed.appReads(), 0);
  });
  it("troca o code via Basic no servidor, codifica parâmetros e guarda somente na tentativa", async () => {
    const code = "valor+/%2e&teste";
    const { provider, writes } = fixture(async (address, init) => {
      assert.equal(
        String(address),
        "https://api.bling.com.br/Api/v3/oauth/token",
      );
      assert.equal(init?.method, "POST");
      assert.equal(init?.redirect, "error");
      const headers = new Headers(init.headers as Record<string, string>);
      assert.equal(
        headers.get("Authorization"),
        "Basic " +
          Buffer.from(app.client_id + ":" + app.client_secret).toString(
            "base64",
          ),
      );
      assert.equal(headers.get("enable-jwt"), "1");
      const body = new URLSearchParams(String(init.body));
      assert.equal(body.get("code"), code);
      assert.equal(body.get("redirect_uri"), BLING_CALLBACK);
      assert.equal(body.get("grant_type"), "authorization_code");
      assert.ok(!body.has("client_secret"));
      return Response.json({
        access_token: "token-novo",
        refresh_token: "refresh-novo",
        expires_in: 7200,
      });
    });
    assert.equal(await provider.exchangeAndStore(code, ref), undefined);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]?.refresh_token, "refresh-novo");
    await assert.rejects(
      provider.exchangeAndStore(code, "bling-shop-legado"),
      /invalid_managed_secret_reference/,
    );
    assert.equal(writes.length, 1);
    const rejected = fixture(
      async () =>
        new Response("oauth-header:" + app.client_secret, { status: 400 }),
    );
    await assert.rejects(rejected.provider.exchangeAndStore(code, ref), {
      message: "bling_http_error",
    });
    assert.equal(rejected.writes.length, 0);
  });
  it("percorre depósitos ativos paginados, detecta paginação repetida e ID sem precisão", async () => {
    const seen: number[] = [];
    const { provider } = fixture(async (address, init) => {
      const url = new URL(String(address));
      assert.equal(init?.method, "GET");
      assert.equal(url.pathname, "/Api/v3/depositos");
      assert.equal(url.searchParams.get("situacao"), "1");
      assert.equal(url.searchParams.get("limite"), "100");
      const page = Number(url.searchParams.get("pagina"));
      seen.push(page);
      return Response.json({
        data:
          page === 1
            ? Array.from({ length: 100 }, (_, i) => ({
                id: i + 1,
                descricao: "D" + i,
              }))
            : [{ id: "9007199254740993", descricao: " Loja " }],
      });
    });
    const rows = await provider.listDeposits(ref);
    assert.equal(rows.length, 101);
    assert.deepEqual(rows[100], { id: "9007199254740993", name: "Loja" });
    assert.deepEqual(seen, [1, 2]);
    for (const bad of [
      [{ id: Number.MAX_SAFE_INTEGER + 1, descricao: "Loja" }],
      Array.from({ length: 100 }, (_, i) => ({
        id: i + 1,
        descricao: "Depósito",
      })),
    ]) {
      await assert.rejects(
        fixture(async () => Response.json({ data: bad })).provider.listDeposits(
          ref,
        ),
        /invalid_deposit/,
      );
    }
  });
  it("repete apenas a consulta atingida pelo limite transitório e interrompe a paginação se a falha persistir", async () => {
    for (const recovered of [true, false]) {
      let calls = 0;
      const { provider } = fixture(async (_address, init) => {
        calls++;
        assert.equal(init?.method, "GET");
        if (calls === 1 || !recovered)
          return new Response(null, {
            status: 429,
            headers: { "Retry-After": "0" },
          });
        return Response.json({ data: [] });
      });
      const result = provider.listDeposits(ref);
      if (recovered) assert.deepEqual(await result, []);
      else await assert.rejects(result, /bling_http_error/);
      assert.equal(calls, 2);
    }
  });
  it("requer correspondência real do SKU no catálogo e leitura física do depósito, inclusive zero", async () => {
    for (const scenario of [
      "ok",
      "sem-produto",
      "sem-saldo",
      "produto-errado",
    ]) {
      const { provider } = fixture(async (address, init) => {
        const url = new URL(String(address));
        assert.equal(init?.method, "GET");
        if (url.pathname.endsWith("/produtos")) {
          assert.deepEqual(url.searchParams.getAll("codigos[]"), ["P.M"]);
          return Response.json({
            data: scenario === "sem-produto" ? [] : [{ id: 22, codigo: "P.M" }],
          });
        }
        assert.equal(url.pathname, "/Api/v3/estoques/saldos/101");
        assert.deepEqual(url.searchParams.getAll("idsProdutos[]"), ["22"]);
        return Response.json({
          data:
            scenario === "sem-saldo"
              ? []
              : [
                  {
                    produto: {
                      id: scenario === "produto-errado" ? 11 : 22,
                      codigo: "P.M",
                    },
                    saldoFisicoTotal: 0,
                  },
                ],
        });
      });
      const run = provider.testDeposit(ref, "101", "P.M");
      if (scenario === "ok") assert.equal(await run, undefined);
      else await assert.rejects(run);
    }
  });
  it("remove apenas a credencial da tentativa gerenciada e bloqueia valores injetados", async () => {
    const { provider, removed } = fixture(async () =>
      assert.fail("rede inesperada"),
    );
    await provider.discard("bling-shop-antigo");
    await provider.discard("../bling-connection-app");
    assert.equal(removed(), 0);
    await provider.discard(ref);
    assert.equal(removed(), 1);
    await assert.rejects(
      provider.testDeposit(ref, "101/2", "P.M"),
      /invalid_deposit/,
    );
  });
  it("permite consultar o depósito e testar o SKU de uma configuração legada sem sobrescrever a credencial", async () => {
    const { provider } = fixture(async (address) => {
      const route = new URL(String(address)).pathname;
      if (route.endsWith("/depositos"))
        return Response.json({ data: [{ id: 2, descricao: "Loja" }] });
      if (route.endsWith("/produtos"))
        return Response.json({ data: [{ id: 13, codigo: "SKU" }] });
      assert.equal(route, "/Api/v3/estoques/saldos/2");
      return Response.json({
        data: [{ produto: { id: 13 }, saldoFisicoTotal: 1 }],
      });
    });
    assert.deepEqual(await provider.listDeposits("bling-shop-legado"), [
      { id: "2", name: "Loja" },
    ]);
    await provider.testDeposit("bling-shop-legado", "2", "SKU");
    await assert.rejects(
      provider.listDeposits("bling-shop-oauth-btg-store"),
      /invalid_secret_reference/,
    );
  });
  it("busca o app no segredo fixo do projeto e nunca retorna o conteúdo de um erro do cofre", async () => {
    let calls = 0;
    const result = await readBlingApp(
      "demo-bling",
      AbortSignal.timeout(1000),
      async (address, init) => {
        calls++;
        assert.equal(
          String(address),
          "https://secretmanager.googleapis.com/v1/projects/demo-bling/secrets/bling-connection-app/versions/latest:access",
        );
        assert.equal(
          new Headers(init?.headers as Record<string, string>).get(
            "Authorization",
          ),
          "Bearer synthetic",
        );
        return Response.json({
          payload: {
            data: Buffer.from(JSON.stringify(app)).toString("base64"),
          },
        });
      },
      async () => "synthetic",
    );
    assert.equal(calls, 1);
    assert.deepEqual(result, app);
    await assert.rejects(
      readBlingApp(
        "demo-bling",
        AbortSignal.timeout(1000),
        async () => new Response(app.client_secret, { status: 404 }),
        async () => "unused",
      ),
      SecretNotConfigured,
    );
  });
});
