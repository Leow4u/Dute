import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { STATUS_DA_EDICAO } from "./dominio.js";
import { ARQUIVO_DE_VALORES, entradaDe } from "./edicao.js";
import {
  FecharPrecoSchema,
  TAMANHO_DA_PROPOSTA,
  TIPOS_DE_VALORES,
  assertPrecoDeQuemEscreveValores,
  caminhoDeValores,
  escreveValores,
  problemaDaProposta,
  problemaParaFechar,
  problemaParaFecharPreco,
} from "./preco.js";

/**
 * O preço fechado, a proposta e o fechamento da edição do evento, sem o
 * banco (eventos, parte 10): a entrada estrita que diz o campo, quem escreve
 * valores, de que status o preço se fecha e a edição se fecha, e o que a
 * proposta no bucket tem de errado.
 */

const base = (extra: Record<string, unknown>) => ({ edition_id: "ced_0123456789abcdef", idempotency_key: "preco-teste-1", fechado_cents: 980000, ...extra });

function recusa(fn: () => unknown, code: string, message: string) {
  assert.throws(fn, (erro: unknown) => {
    assert.equal((erro as { code?: string }).code, code);
    assert.equal((erro as Error).message, message);
    return true;
  });
}

describe("o preço fechado e o fechamento da edição", () => {
  it("a entrada do preço recusa por campo", () => {
    recusa(() => entradaDe(FecharPrecoSchema, base({ fechado_cents: undefined })), "invalid-argument", "Informe o preço fechado");
    recusa(() => entradaDe(FecharPrecoSchema, base({ fechado_observacao: "x".repeat(501) })), "invalid-argument", "A observação do preço passa de 500 caracteres");
    recusa(() => entradaDe(FecharPrecoSchema, base({ proposta: { arquivo: "proposta.pdf", nome: "Proposta" } })), "invalid-argument", "O arquivo da proposta inválido");
    assert.equal(entradaDe(FecharPrecoSchema, base({})).fechado_cents, 980000);
  });

  it("só owner, admin e financeiro escrevem valores; o preco de quem não escreve é permission-denied", () => {
    assert.deepEqual(["owner", "admin", "financeiro", "interno", "wms", "suporte", "cliente"].map(escreveValores), [true, true, true, false, false, false, false]);
    recusa(() => assertPrecoDeQuemEscreveValores("interno", { preco: { fechado_cents: 980000 } }), "permission-denied", "Só quem vê valores fecha o preço.");
    assert.doesNotThrow(() => assertPrecoDeQuemEscreveValores("interno", { separar_ate: "2027-01-26" }));
    assert.doesNotThrow(() => assertPrecoDeQuemEscreveValores("admin", { preco: { fechado_cents: 980000 } }));
  });

  it("o preço se fecha de confirmado a retornado; a edição só se fecha retornada", () => {
    const CONFIRMA = "O preço se fecha a partir da confirmação.";
    const FECHADA = "A edição já está fechada.";
    const RETORNO = "Registre o retorno antes de fechar a edição.";
    assert.deepEqual(STATUS_DA_EDICAO.map(problemaParaFecharPreco), [CONFIRMA, CONFIRMA, null, null, null, null, FECHADA, FECHADA]);
    assert.deepEqual(STATUS_DA_EDICAO.map(problemaParaFechar), [RETORNO, RETORNO, RETORNO, RETORNO, RETORNO, null, FECHADA, FECHADA]);
  });

  it("a proposta no bucket: ausente recusa sem apagar; outro tipo ou acima de 10 MB apaga e recusa", () => {
    assert.deepEqual(problemaDaProposta(null), { mensagem: "A proposta não chegou ao armazenamento. Envie de novo.", apagar: false });
    assert.deepEqual(problemaDaProposta({ contentType: "application/zip", size: 10 }), { mensagem: "A proposta precisa ser PDF ou imagem.", apagar: true });
    assert.deepEqual(problemaDaProposta({ contentType: "application/pdf", size: TAMANHO_DA_PROPOSTA + 1 }), { mensagem: "A proposta passa de 10 MB.", apagar: true });
    assert.equal(problemaDaProposta({ contentType: "application/pdf", size: TAMANHO_DA_PROPOSTA }), null);
    assert.equal(caminhoDeValores("BTG", "ced_0123456789abcdef", "dc_0000000000000001.pdf"), "eventos/BTG/ced_0123456789abcdef/valores/dc_0000000000000001.pdf");
  });

  it("a regra de valores/ aceita o mesmo arquivo que a callable", () => {
    const regras = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../../../storage.rules"), "utf8");
    const bloco = regras.slice(regras.indexOf("/valores/{arquivo}"), regras.indexOf("allow update, delete", regras.indexOf("/valores/{arquivo}")));
    assert.ok(bloco.includes(`arquivo.matches('${ARQUIVO_DE_VALORES.source.replace("\\.", "[.]")}')`));
    assert.ok(bloco.includes(`request.resource.size <= ${TAMANHO_DA_PROPOSTA / (1024 * 1024)} * 1024 * 1024`));
    const tipos = new RegExp(`^(?:${/contentType\.matches\('([^']+)'\)/.exec(bloco)?.[1]})$`);
    assert.ok(TIPOS_DE_VALORES.every((tipo) => tipos.test(tipo)));
    assert.equal(tipos.test("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), false);
  });
});
