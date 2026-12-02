import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { entradaDe } from "./edicao.js";
import { SalvarEquipeSchema } from "./equipe.js";

/**
 * A equipe, o veículo e as observações da Dutelog na edição do evento, sem o
 * banco (eventos, parte 8): a entrada estrita, com a recusa que diz o campo e
 * o limite, e o vazio que vira null.
 */

const base = { edition_id: "ced_0123456789abcdef", expected_edicao: 4 };

function recusaDaEntrada(raw: unknown, mensagem: string) {
  assert.throws(
    () => entradaDe(SalvarEquipeSchema, raw),
    (erro: unknown) => {
      assert.equal((erro as { code?: string }).code, "invalid-argument");
      assert.equal((erro as Error).message, mensagem);
      return true;
    },
  );
}

describe("a equipe da edição", () => {
  it("a entrada recusa dizendo o campo e o limite", () => {
    recusaDaEntrada({ ...base, equipe: { veiculo: "x".repeat(61) } }, "O veículo passa de 60 caracteres");
    recusaDaEntrada({ ...base, equipe: { estoquistas: "x".repeat(121) } }, "Os estoquistas passam de 120 caracteres");
    recusaDaEntrada({ ...base, equipe: { do_cliente: "x".repeat(121) } }, "A equipe do cliente passa de 120 caracteres");
    recusaDaEntrada({ ...base, equipe: { contato_no_local: "x".repeat(121) } }, "O contato no local passa de 120 caracteres");
    recusaDaEntrada({ ...base, observacoes_dutelog: "x".repeat(2001) }, "As observações da Dutelog passam de 2000 caracteres");
    recusaDaEntrada({ ...base }, "Informe a equipe ou as observações");
    recusaDaEntrada({ ...base, expected_edicao: 0, observacoes_dutelog: "Levar o carrinho" }, "Informe a versão da edição");
    recusaDaEntrada({ edition_id: base.edition_id, observacoes_dutelog: "Levar o carrinho" }, "Informe a versão da edição");
    recusaDaEntrada({ ...base, observacoes_dutelog: "Levar o carrinho", status: "fechado" }, "Campo não aceito: status");
    recusaDaEntrada({ ...base, equipe: { motorista: "Rafael" } }, "Campo não aceito: equipe.motorista");
  });

  it("a equipe vem inteira, com o vazio em null; as observações vazias também", () => {
    const entrada = entradaDe(SalvarEquipeSchema, {
      ...base,
      equipe: { estoquistas: " Guilherme e Rafael ", do_cliente: "", veiculo: "Fiorino DUT-0001", contato_no_local: null },
      observacoes_dutelog: "  ",
    });
    assert.deepEqual(entrada.equipe, { estoquistas: "Guilherme e Rafael", do_cliente: null, veiculo: "Fiorino DUT-0001", contato_no_local: null });
    assert.equal(entrada.observacoes_dutelog, null);

    const soObservacoes = entradaDe(SalvarEquipeSchema, { ...base, observacoes_dutelog: "Levar o carrinho" });
    assert.equal(soObservacoes.equipe, undefined);
    assert.equal(soObservacoes.observacoes_dutelog, "Levar o carrinho");
  });
});
