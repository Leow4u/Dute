import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readBlingShop, type ShopCredentials } from "./bling-shop.js";

const valid: ShopCredentials = {
  client_id: "app",
  client_secret: "segredo-de-teste",
  refresh_token: "renovacao-de-teste",
  access_token: "acesso-de-teste",
  expires_at: "2099-01-01T00:00:00Z",
};
const signal = () => AbortSignal.timeout(2500);
function fixture(initial = valid) {
  const versions: ShopCredentials[] = [];
  return {
    versions,
    read: async () => initial,
    save: async (version: ShopCredentials) => {
      versions.push(version);
    },
  };
}
function products() {
  return Response.json({
    data: [
      { id: 18, codigo: "A-01.P" },
      { id: 20, codigo: "B&G" },
    ],
  });
}

describe("consulta do depósito físico do Bling", () => {
  it("consulta apenas códigos do catálogo e saldos do depósito permitido. Zero e quantidade negativa são leituras reais", async () => {
    const urls: URL[] = [];
    const read: typeof fetch = async (address, init) => {
      assert.equal(init?.method, "GET");
      assert.equal(init?.redirect, "error");
      assert.equal(
        new Headers(init?.headers as Record<string, string>).get(
          "Authorization",
        ),
        "Bearer acesso-de-teste",
      );
      const url = new URL(String(address));
      assert.equal(url.origin, "https://api.bling.com.br");
      urls.push(url);
      if (url.pathname === "/Api/v3/produtos") {
        assert.deepEqual(url.searchParams.getAll("codigos[]"), [
          "A-01.P",
          "B&G",
          "SEM-CORRESPONDENCIA",
        ]);
        return Response.json({
          data: [
            { id: 18, codigo: "A-01.P" },
            { id: 20, codigo: "B&G" },
            { id: 24, codigo: "FORA" },
          ],
        });
      }
      assert.equal(url.pathname, "/Api/v3/estoques/saldos/107");
      assert.deepEqual(url.searchParams.getAll("idsProdutos[]"), ["18", "20"]);
      return Response.json({
        data: [
          { produto: { id: 18 }, saldoFisicoTotal: 0, saldoVirtualTotal: 21 },
          {
            produto: { id: 20, codigo: "B&G" },
            saldoFisicoTotal: -1,
            saldoVirtualTotal: 12,
          },
        ],
      });
    };
    assert.deepEqual(
      await readBlingShop(
        "107",
        ["A-01.P", "A-01.P", "B&G", "SEM-CORRESPONDENCIA"],
        fixture(),
        signal(),
        read,
        0,
      ),
      [
        { sku_code: "A-01.P", quantity: 0 },
        { sku_code: "B&G", quantity: -1 },
      ],
    );
    assert.equal(urls.length, 2);
  });

  it("um token expirado gira pelo OAuth e a versão nova é salva antes de consultar qualquer recurso", async () => {
    const vault = fixture({ ...valid, expires_at: "2020-01-01T00:00:00Z" });
    const read: typeof fetch = async (address, init) => {
      if (init?.method === "POST") {
        assert.equal(
          String(address),
          "https://api.bling.com.br/Api/v3/oauth/token",
        );
        assert.equal(
          (init.body as URLSearchParams).get("grant_type"),
          "refresh_token",
        );
        assert.equal(
          new Headers(init.headers as Record<string, string>).get(
            "Authorization",
          ),
          `Basic ${Buffer.from("app:segredo-de-teste").toString("base64")}`,
        );
        return Response.json({
          access_token: "acesso-2",
          refresh_token: "renovacao-2",
          expires_in: 1000,
        });
      }
      assert.equal(
        new Headers(init?.headers as Record<string, string>).get(
          "Authorization",
        ),
        "Bearer acesso-2",
      );
      assert.equal(vault.versions[0]?.refresh_token, "renovacao-2");
      return Response.json({ data: [] });
    };
    assert.deepEqual(
      await readBlingShop("1", ["A-01.P"], vault, signal(), read, 0),
      [],
    );
  });

  it("uma recusa 401 tenta renovar uma única vez e falhas HTTP não viram saldo zero", async () => {
    let renew = 0;
    const read: typeof fetch = async (_address, init) => {
      if (init?.method === "POST") {
        renew++;
        return Response.json({
          access_token: "outro",
          refresh_token: "rotacionado",
          expires_in: 1000,
        });
      }
      return new Response(null, { status: 401 });
    };
    await assert.rejects(
      readBlingShop("1", ["A-01.P"], fixture(), signal(), read, 0),
    );
    assert.equal(renew, 1);
  });

  it("descarta retorno parcial ou incompatível, inclusive SKU extra e saldo sem número", async () => {
    for (const stock of [
      { saldoFisicoTotal: 8, produto: { id: 999 } },
      { saldoFisicoTotal: null, produto: { id: 18 } },
      { saldoFisicoTotal: 4, produto: { id: 18, codigo: "outro" } },
    ]) {
      const read: typeof fetch = async (address) =>
        String(address).includes("/produtos?")
          ? products()
          : Response.json({ data: [stock] });
      await assert.rejects(
        readBlingShop("1", ["A-01.P", "B&G"], fixture(), signal(), read, 0),
      );
    }
    const rateLimited: typeof fetch = async (address) =>
      String(address).includes("/produtos?")
        ? products()
        : new Response(null, { status: 429 });
    await assert.rejects(
      readBlingShop("1", ["A-01.P"], fixture(), signal(), rateLimited, 0),
    );
  });

  it("recusa desvio de rota antes de abrir a credencial", async () => {
    await assert.rejects(
      readBlingShop(
        "1/../../../outra-rota",
        [],
        {
          read: async () => {
            assert.fail("cofre aberto");
          },
          save: async () => {},
        },
        signal(),
      ),
      /invalid_deposit/,
    );
  });
});
