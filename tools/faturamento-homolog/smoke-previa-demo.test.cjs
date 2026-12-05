"use strict";
const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {
  competenciaAberta,
  conferirCadastro,
  conferirPrevia,
} = require("./smoke-previa-demo.cjs");

const agora = new Date("2026-12-15T12:00:00Z");
const sessoes = { staff: { token: "abc" }, viewer: { token: "def" } };
const previa = {
  competencia: "2027-01",
  status: "aberto",
  review_version: "revisao-ficticia",
  review_items: [],
  evidence: {},
  emission: { can_emit: false },
};
const negada = { error: { status: "PERMISSION_DENIED" } };

function ensaio(respostas) {
  const chamadas = [];
  const transporte = async (url, init) => {
    chamadas.push({
      url,
      metodo: init.method,
      auth: init.headers.authorization,
      data: JSON.parse(init.body).data,
    });
    const [body, status] = respostas[chamadas.length - 1];
    return Response.json(body, { status });
  };
  return {
    chamadas,
    executar: () => conferirPrevia(sessoes, { transporte, agora }),
  };
}

describe("consulta publicada do cliente da demonstração", () => {
  it("segue mês de São Paulo inclusive na virada do ano", () => {
    assert.equal(
      competenciaAberta(new Date("2027-01-01T02:59:59Z")),
      "2027-01",
    );
    assert.equal(
      competenciaAberta(new Date("2027-01-01T03:00:00Z")),
      "2027-02",
    );
  });

  it("exige o cadastro conhecido e a marca da carga sintética", () => {
    const dados = {
      demoSeed: "DEMO-seed-homolog",
      code: "DEMO-IRIS",
      customer_code: "DEMO-IRIS",
    };
    const doc = (campos, exists = true) => ({
      exists,
      get: (campo) => campos[campo],
    });
    assert.doesNotThrow(() => conferirCadastro(doc(dados)));
    for (const campo of Object.keys(dados)) {
      assert.throws(
        () => conferirCadastro(doc({ ...dados, [campo]: "outra-ficha" })),
        /cliente sintético/,
      );
    }
    assert.throws(
      () => conferirCadastro(doc(dados, false)),
      /cliente sintético/,
    );
  });

  it("verifica a revisão e a recusa de outro perfil sem depender de serviços ou preços", async () => {
    const { executar, chamadas } = ensaio([
      [{ result: previa }, 200],
      [negada, 403],
    ]);
    await executar();
    assert.deepEqual(
      chamadas.map((chamada) => chamada.auth),
      ["Bearer abc", "Bearer def"],
    );
    for (const chamada of chamadas) {
      assert.equal(
        chamada.url,
        "https://southamerica-east1-dute-homolog.cloudfunctions.net/getBillingPreview",
      );
      assert.equal(chamada.metodo, "POST");
      assert.deepEqual(chamada.data, {
        customer_code: "DEMO-IRIS",
        competencia: "2027-01",
      });
    }
  });

  it("rejeita versão anterior do backend e nunca mostra o conteúdo de uma resposta", async () => {
    for (const campos of [
      { review_version: "" },
      { competencia: "2026-12" },
      { emission: { can_emit: true } },
      { review_items: null },
      { evidence: null },
    ]) {
      const { executar } = ensaio([
        [
          { result: { ...previa, ...campos, descricao: "DADO-RESERVADO" } },
          200,
        ],
      ]);
      await assert.rejects(
        executar,
        (erro) =>
          /revisão e a permissão/.test(erro.message) &&
          !erro.message.includes("DADO-RESERVADO"),
      );
    }
    const { executar } = ensaio([
      [{ error: { message: "DADO-RESERVADO" } }, 500],
    ]);
    await assert.rejects(executar, {
      message: "A consulta de suporte falhou (HTTP 500).",
    });
  });

  it("falha se o papel sem permissão receber dados ou se a autenticação falhar", async () => {
    for (const segunda of [
      [{ result: previa }, 200],
      [{ error: { status: "UNAUTHENTICATED" } }, 401],
      [{ error: { status: "INTERNAL" } }, 403],
    ]) {
      const { executar } = ensaio([[{ result: previa }, 200], segunda]);
      await assert.rejects(executar, /perfil sem acesso/);
    }
  });
});
