// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  autorizacaoBling,
  CALLBACK_BLING,
  capturarRetornoBling,
  consumirRetornoBling,
  temRetornoBling,
} from "./retorno-bling";

const sessao = {
  uid: "gerente",
  customer: "Cliente de teste",
  stockId: "store",
};
const state = "estado-sintetico";
const storage = "dute.portal.bling.autorizacao";

function retorno(query: string) {
  window.history.replaceState(null, "", "/portal/estoque?" + query);
  capturarRetornoBling();
}

beforeEach(() => {
  consumirRetornoBling(sessao, false);
  sessionStorage.clear();
  sessionStorage.setItem(
    storage,
    JSON.stringify({ ...sessao, state, expiresAt: Date.now() + 60_000 }),
  );
});

describe("retorno da autorização do Bling", () => {
  it("aceita somente o provedor e o destino cadastrados", () => {
    const url = new URL("https://bling.com.br/Api/v3/oauth/authorize");
    url.search = new URLSearchParams({
      response_type: "code",
      state,
      client_id: "demo",
      redirect_uri: CALLBACK_BLING,
    }).toString();
    expect(autorizacaoBling(url.href).href).toBe(url.href);
    expect(() =>
      autorizacaoBling(url.href.replace("bling.com.br/", "outro.example/")),
    ).toThrow();
    expect(() =>
      autorizacaoBling(url.href.replace("/Api/v3/oauth/authorize", "/outro")),
    ).toThrow();
    url.searchParams.set("redirect_uri", "https://outro.example/callback");
    expect(() => autorizacaoBling(url.href)).toThrow();
  });

  it("limpa código e estado antes de renderizar e conclui apenas uma vez na mesma sessão", () => {
    retorno("code=demo&state=" + state + "&filtro=sku");
    expect(location.search).toBe("?filtro=sku");
    expect(temRetornoBling()).toBe(true);
    expect(consumirRetornoBling(sessao, true)).toEqual({
      kind: "authorized",
      code: "demo",
      state,
    });
    expect(consumirRetornoBling(sessao, true)).toBeNull();
    expect(sessionStorage.getItem(storage)).toBeNull();
  });

  it("reconhece cancelamento do gerente e descarta a descrição vinda do provedor", () => {
    retorno("error=access_denied&error_description=motivo&state=" + state);
    expect(location.search).toBe("");
    expect(consumirRetornoBling(sessao, true)).toEqual({ kind: "canceled" });
  });

  it.each([
    [{ ...sessao, uid: "outra-pessoa" }, true, state],
    [{ ...sessao, customer: "Outra conta" }, true, state],
    [{ ...sessao, stockId: "outro" }, true, state],
    [sessao, false, state],
    [sessao, true, "estado-alheio"],
  ] as const)(
    "recusa retorno fora da tentativa da sessão",
    (session, allowed, returnedState) => {
      retorno("code=demo&state=" + returnedState);
      expect(consumirRetornoBling(session, allowed)).toEqual({
        kind: "invalid",
      });
    },
  );

  it("recusa retorno ambíguo ou expirado", () => {
    retorno("code=um&code=dois&state=" + state);
    expect(consumirRetornoBling(sessao, true)).toEqual({ kind: "invalid" });
    sessionStorage.setItem(
      storage,
      JSON.stringify({ ...sessao, state, expiresAt: Date.now() - 1 }),
    );
    retorno("code=um&state=" + state);
    expect(consumirRetornoBling(sessao, true)).toEqual({ kind: "invalid" });
  });
});
