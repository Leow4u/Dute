import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import {
  SaveCommercialCustomerInput,
  SaveCustomerContactInput,
  SaveCustomerLocationInput,
  avisosDoContato,
  parseEntrada,
  problemaDosAvisos,
  prospectPayload,
  saveCommercialCustomerFor,
  saveCustomerContactFor,
  saveCustomerLocationFor,
} from "./cadastro.js";
import type { ComercialProfile } from "./profile.js";

/**
 * Entrada e papéis do cadastro comercial, sem banco: o que é recusado aqui
 * não chega a ler nada (o banco falso derruba o teste se for tocado).
 */

const intocavel = new Proxy(
  {},
  {
    get() {
      throw new Error("o banco não podia ser lido");
    },
  },
) as unknown as Firestore;

const comercial: ComercialProfile = { uid: "com-1", role: "comercial", name: "Comercial DEMO" };
const owner: ComercialProfile = { uid: "owner-1", role: "owner" };

async function rejeita(promise: Promise<unknown>, code: string, message?: RegExp): Promise<HttpsError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof HttpsError, `esperava HttpsError, veio ${String(error)}`);
    assert.equal(error.code, code, error.message);
    if (message) assert.match(error.message, message);
    return error;
  }
  assert.fail("deveria recusar");
}

function entrada(schema: Parameters<typeof parseEntrada>[0], data: unknown) {
  try {
    return parseEntrada(schema, data);
  } catch (error) {
    assert.ok(error instanceof HttpsError);
    assert.equal(error.code, "invalid-argument", error.message);
    throw error;
  }
}

describe("entrada do saveCommercialCustomer", () => {
  it("sem ação, ação desconhecida ou campo a mais: invalid-argument em português", async () => {
    await rejeita(saveCommercialCustomerFor(intocavel, comercial, { idempotency_key: "k" }), "invalid-argument", /action: use create, update, mark_client, archive/);
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "delete", idempotency_key: "k", customer_code: "X" }),
      "invalid-argument",
    );
    await rejeita(saveCommercialCustomerFor(intocavel, comercial, null), "invalid-argument");
  });

  it("o Comercial nunca recebe sigla, modelo, módulos, estágio nem projeção", async () => {
    for (const campo of ["sku_prefix", "operation_template", "modules", "stage", "client_profiles", "status", "portal_status", "origem"]) {
      await rejeita(
        saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "k", name: "DEMO-Banco Aurora", [campo]: "x" }),
        "invalid-argument",
        new RegExp(`Campo não aceito: ${campo}`),
      );
    }
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, {
        action: "update",
        idempotency_key: "k",
        customer_code: "DEMO-AURORA",
        comercial: { omie_ids: ["1"] },
      }),
      "invalid-argument",
      /Campo não aceito: omie_ids/,
    );
  });

  it("nome curto, código inválido, CNPJ inválido e UF desconhecida", async () => {
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "k", name: "I" }),
      "invalid-argument",
      /Informe o nome/,
    );
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "k", name: "DEMO-Banco Aurora", code: "DEMO-ÁURORA" }),
      "invalid-argument",
      /Código do cliente inválido/,
    );
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "k", name: "DEMO-Banco Aurora", document: "12.345.678/0001-00" }),
      "invalid-argument",
      /CNPJ inválido/,
    );
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "k", name: "DEMO-Banco Aurora", comercial: { uf: "XX" } }),
      "invalid-argument",
      /UF inválida/,
    );
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "create", idempotency_key: "  ", name: "DEMO-Banco Aurora" }),
      "invalid-argument",
      /chave de idempotência/,
    );
  });

  it("responsável que o Firestore não aceita como id é invalid-argument, antes de ler o banco", async () => {
    for (const uid of ["a/b", "__x__", ".", ".."]) {
      await rejeita(
        saveCommercialCustomerFor(intocavel, comercial, {
          action: "create",
          idempotency_key: "k",
          name: "DEMO-Banco Aurora",
          comercial: { responsavel_uid: uid },
        }),
        "invalid-argument",
        /Responsável inválido/,
      );
      await rejeita(
        saveCommercialCustomerFor(intocavel, comercial, {
          action: "update",
          idempotency_key: "k",
          customer_code: "DEMO-AURORA",
          comercial: { responsavel_uid: uid },
        }),
        "invalid-argument",
        /Responsável inválido/,
      );
    }
  });

  it("texto vazio limpa o campo e a UF vem em maiúsculas", () => {
    const input = entrada(SaveCommercialCustomerInput, {
      action: "update",
      idempotency_key: "k",
      customer_code: "DEMO-AURORA",
      legal_name: "  ",
      comercial: { cidade: " São Paulo ", uf: "sp" },
    });
    assert.equal(input.action, "update");
    if (input.action !== "update") return;
    assert.equal(input.legal_name, null);
    assert.deepEqual(input.comercial, { cidade: "São Paulo", uf: "SP" });
  });
});

describe("papéis do cadastro comercial", () => {
  it("o comercial não arquiva: permission-denied antes de ler o banco", async () => {
    await rejeita(
      saveCommercialCustomerFor(intocavel, comercial, { action: "archive", idempotency_key: "k", customer_code: "DEMO-AURORA" }),
      "permission-denied",
      /Só owner e admin arquivam/,
    );
  });

  it("papel sem o Comercial não grava nada, nem local nem contato", async () => {
    for (const role of ["wms", "interno", "suporte", "financeiro", "campo", "cliente"] as const) {
      const caller: ComercialProfile = { uid: `${role}-1`, role };
      await rejeita(
        saveCommercialCustomerFor(intocavel, caller, { action: "create", idempotency_key: "k", name: "DEMO-Banco Aurora" }),
        "permission-denied",
      );
      await rejeita(
        saveCustomerLocationFor(intocavel, caller, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "POLO" }),
        "permission-denied",
      );
      await rejeita(
        saveCustomerContactFor(intocavel, caller, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "Fulano" }),
        "permission-denied",
      );
    }
  });

  it("owner passa da barreira (e só então lê o banco)", async () => {
    await assert.rejects(
      saveCommercialCustomerFor(intocavel, owner, { action: "archive", idempotency_key: "k", customer_code: "DEMO-AURORA" }),
      /o banco não podia ser lido/,
    );
  });
});

describe("entrada de local e contato", () => {
  it("local: sigla em maiúsculas, CEP com hífen e endereço sem campo a mais", async () => {
    const local = entrada(SaveCustomerLocationInput, {
      idempotency_key: "k",
      customer_code: "DEMO-AURORA",
      nome: "POLO – Torre DEMO",
      sigla: "polo",
      endereco: { logradouro: "Rua de Demonstração", numero: "100", cidade: "São Paulo", uf: "sp", cep: "00000000" },
    });
    assert.equal(local.sigla, "POLO");
    assert.equal(local.endereco?.cep, "00000-000");
    assert.equal(local.endereco?.uf, "SP");
    for (const errado of [
      { sigla: "PO LO" },
      { endereco: { cep: "0000" } },
      { endereco: { pais: "BR" } },
      { local_id: "loc/1" },
    ]) {
      await rejeita(
        saveCustomerLocationFor(intocavel, comercial, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "POLO", ...errado }),
        "invalid-argument",
      );
    }
  });

  it("local_id e contato_id no formato reservado do Firestore são invalid-argument, antes de ler o banco", async () => {
    for (const id of ["__x__", "__loc__"]) {
      await rejeita(
        saveCustomerLocationFor(intocavel, comercial, { idempotency_key: "k", customer_code: "DEMO-AURORA", local_id: id, nome: "POLO" }),
        "invalid-argument",
        /Id inválido/,
      );
      await rejeita(
        saveCustomerContactFor(intocavel, comercial, { idempotency_key: "k", customer_code: "DEMO-AURORA", contato_id: id, nome: "Fulano" }),
        "invalid-argument",
        /Id inválido/,
      );
    }
  });

  it("contato: e-mail em minúsculas, telefone só com dígitos, papel da lista", async () => {
    const contato = entrada(SaveCustomerContactInput, {
      idempotency_key: "k",
      customer_code: "DEMO-AURORA",
      nome: "Fulano de Tal",
      email: " Fulano@Gerenciadora.example.invalid ",
      telefone: "(11) 90000-0000",
      empresa: "Gerenciadora X",
      papel: "gerenciadora",
    });
    assert.equal(contato.email, "fulano@gerenciadora.example.invalid");
    assert.equal(contato.telefone, "11900000000");
    for (const errado of [{ email: "fulano@" }, { telefone: "123" }, { papel: "diretor" }, { cpf: "123" }]) {
      await rejeita(
        saveCustomerContactFor(intocavel, comercial, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "Fulano", ...errado }),
        "invalid-argument",
      );
    }
  });
});

describe("os avisos do contato por e-mail (parte 4.6b)", () => {
  it("aceita o aviso de estoque disponível em todos os papéis de contato", () => {
    for (const papel of ["gestor_cliente", "gerenciadora", "financeiro", "outro"]) {
      const contato = entrada(SaveCustomerContactInput, {
        idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "Fulano de Tal",
        email: "fulano@cliente.example.invalid", papel, avisos: ["estoque_disponivel"],
      });
      assert.deepEqual(contato.avisos, ["estoque_disponivel"]);
      assert.equal(problemaDosAvisos(contato.avisos!, papel, contato.email), null);
    }
  });

  it("a lista vem na ordem dos modelos, sem repetir; modelo fora da lista recusa", async () => {
    const contato = entrada(SaveCustomerContactInput, {
      idempotency_key: "k",
      customer_code: "DEMO-AURORA",
      nome: "Fulano de Tal",
      avisos: ["nf_emitida", "os_agendada", "nf_emitida"],
    });
    assert.deepEqual(contato.avisos, ["os_agendada", "nf_emitida"]);
    assert.equal(entrada(SaveCustomerContactInput, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "Fulano" }).avisos, undefined);
    for (const avisos of [["os_cancelada"], "os_agendada", [1]]) {
      await rejeita(saveCustomerContactFor(intocavel, comercial, { idempotency_key: "k", customer_code: "DEMO-AURORA", nome: "Fulano", avisos }), "invalid-argument");
    }
    assert.deepEqual(avisosDoContato(["os_concluida", "x", "os_agendada"]), ["os_agendada", "os_concluida"]);
    assert.deepEqual(avisosDoContato(undefined), []);
  });

  it("aviso pede o e-mail; a NF, que leva valor, só para o gestor e o financeiro do cliente", () => {
    assert.equal(problemaDosAvisos([], "gerenciadora", null), null);
    assert.match(problemaDosAvisos(["os_agendada"], "gestor_cliente", null) ?? "", /e-mail/);
    assert.equal(problemaDosAvisos(["os_agendada", "os_concluida"], "gerenciadora", "contato@example.invalid"), null);
    assert.equal(problemaDosAvisos(["nf_emitida"], "gestor_cliente", "contato@example.invalid"), null);
    assert.equal(problemaDosAvisos(["nf_emitida"], "financeiro", "contato@example.invalid"), null);
    for (const papel of ["gerenciadora", "outro"]) assert.match(problemaDosAvisos(["nf_emitida"], papel, "contato@example.invalid") ?? "", /leva o valor/, papel);
  });
});

describe("documento do prospect", () => {
  it("só os campos do Comercial: nada de sigla, modelo, módulos nem projeção", () => {
    const payload = prospectPayload(
      "DEMO-AURORA",
      {
        code: "DEMO-AURORA",
        name: "DEMO-Banco Aurora",
        legal_name: null,
        document: null,
        origem: "comercial",
        comercial: { responsavel_uid: "com-1", cidade: null, uf: null, omie_ids: [] },
      },
      "com-1",
    );
    for (const campo of ["sku_prefix", "operation_template", "modules", "billing_mode", "client_profiles", "client_access"]) {
      assert.equal(campo in payload, false, campo);
    }
    assert.equal(payload.stage, "prospect");
    assert.equal(payload.status, "active");
    assert.equal(payload.portal_status, "inactive");
    assert.equal(payload.customer_code, "DEMO-AURORA");
    assert.equal(payload.code, "DEMO-AURORA");
    assert.equal(payload.origem, "comercial");
  });
});
