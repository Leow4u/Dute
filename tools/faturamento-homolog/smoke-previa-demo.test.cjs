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

describe("legado sem dependência de tarifas privadas", () => {
  const { conferirPreviaLegada } = require("./smoke-previa-demo.cjs");
  const doc = (id, data) => ({ id, get: (campo) => data[campo] });
  const lpu = [
    doc("fisico", { id: 2, item: "Posição Pallet – Armazenamento mensal" }),
    doc("mobiliario", {
      id: "antigo",
      item: "→ Quantidade de móveis armazenados",
      unidade: "peças",
    }),
    doc("outro", { item: "Entrega de volumes" }),
    doc("arquivado", {
      item: "Posição Pallet – Armazenamento mensal",
      ativo: false,
    }),
  ];
  const linha = { price_list_id: 2, qtde: 7, furniture_pallet_qty: null };
  const review = { price_list_id: 2, furniture_pallet_qty: null };
  async function executar(docs, itens, reviewItems, chamadas = []) {
    return conferirPreviaLegada(sessoes.staff, docs, {
      agora,
      transporte: async (url, init) => {
        chamadas.push({
          url,
          data: JSON.parse(init.body).data,
          auth: init.headers.authorization,
        });
        return Response.json({
          result: { ...previa, grupos: [{ itens }], review_items: reviewItems },
        });
      },
    });
  }

  it("consulta apenas o cliente de demonstração no próximo mês e confere os IDs importados nas duas visões", async () => {
    const chamadas = [];
    await executar(lpu, [linha], [review], chamadas);
    assert.deepEqual(
      chamadas.map((c) => c.data),
      [{ customer_code: "DEMO-BTG", competencia: "2027-01" }],
    );
    assert.equal(chamadas[0].auth, "Bearer abc");
    assert.match(
      chamadas[0].url,
      /dute-homolog\.cloudfunctions\.net\/getBillingPreview$/,
    );
    await executar(
      lpu,
      [{ ...linha, furniture_pallet_qty: 3 }],
      [{ ...review, furniture_pallet_qty: 3 }],
    );
  });

  it("falha se o legado continua faturável, está na revisão, falta o detalhamento ou ele entra na linha errada", async () => {
    for (const [linhas, rev] of [
      [[linha, { price_list_id: "antigo" }], [review]],
      [[linha], [review, { price_list_id: "antigo" }]],
      [[{ price_list_id: 2, qtde: 7 }], [review]],
      [[linha], [{ price_list_id: 2 }]],
      [
        [{ ...linha, furniture_pallet_qty: 8 }],
        [{ ...review, furniture_pallet_qty: 8 }],
      ],
      [[{ ...linha, furniture_pallet_qty: 1 }], [review]],
      [[linha, { price_list_id: "outro", furniture_pallet_qty: 0 }], [review]],
    ])
      await assert.rejects(executar(lpu, linhas, rev), /móveis/);
  });

  it("aceita o pai ativo com o filho arquivado ou com cadastro já corrigido", async () => {
    for (const docs of [
      [lpu[0]],
      [
        lpu[0],
        doc("antigo", {
          item: "Quantidade de móveis armazenados",
          unidade: "peças",
          archived: true,
        }),
      ],
    ]) {
      const chamadas = [];
      assert.match(
        await executar(docs, [linha], [review], chamadas),
        /já corrigido/,
      );
      assert.deepEqual(
        chamadas.map((c) => c.data.customer_code),
        ["DEMO-BTG"],
      );
    }
    await assert.rejects(
      executar(
        [
          lpu[0],
          doc("antigo", {
            item: "Quantidade de móveis armazenados",
            unidade: "peças",
            ativo: false,
          }),
        ],
        [linha, { price_list_id: "antigo" }],
        [review],
      ),
      /ainda aparece/,
    );
  });

  it("sem pai na demo, consulta somente a prévia futura da conta legada e valida o pai pelo nome", async () => {
    const { LEGACY_BILLING_CUSTOMER } =
      await import("../../functions/wms/src/domain/billing-scope.ts");
    const pai = { ...linha, item: "Posição de pallet", grupo: "Armazenamento" };
    const chamadas = [];
    assert.match(await executar([], [pai], [review], chamadas), /conta legada/);
    assert.deepEqual(
      chamadas.map((c) => c.data),
      [{ customer_code: LEGACY_BILLING_CUSTOMER, competencia: "2027-01" }],
    );
    await assert.rejects(
      executar(
        [],
        [
          pai,
          {
            price_list_id: "f",
            item: "→ Quantidade de móveis armazenados",
            unidade: "peças",
          },
        ],
        [review],
      ),
      /ainda aparece/,
    );
    await assert.rejects(
      executar([], [pai], [review, { price_list_id: "extra" }]),
      /sem serviço/,
    );
    await assert.rejects(executar([lpu[1]], [], []), /inconclusivo/);
  });

  it("distingue um pai ambíguo na demo da falta dele", async () => {
    const chamadas = [];
    await assert.rejects(
      executar(
        [...lpu, doc("outra", { item: "Posição de pallet" })],
        [],
        [],
        chamadas,
      ),
      /ambígua/,
    );
    assert.equal(chamadas.length, 0);
  });
});
