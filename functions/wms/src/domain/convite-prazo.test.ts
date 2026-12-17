import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { contaAnteriorAoConvite, conviteVencido, prazoDoConvite, VALIDADE_DO_CONVITE_MS } from "./convite-prazo.js";
import { senhaDoConviteValida } from "./senha-do-convite.js";

const AGORA = new Date("2026-12-16T15:00:00.000Z");

describe("prazo de 72 horas do convite", () => {
  it("o prazo nasce 72 horas depois da criação ou do reenvio", () => {
    assert.equal(prazoDoConvite(AGORA).toISOString(), "2026-12-19T15:00:00.000Z");
    assert.equal(prazoDoConvite(AGORA).getTime() - AGORA.getTime(), VALIDADE_DO_CONVITE_MS);
  });

  it("sem expires_at ou com o prazo no passado, o link está vencido", () => {
    assert.equal(conviteVencido(undefined, AGORA), true);
    assert.equal(conviteVencido(null, AGORA), true);
    assert.equal(conviteVencido("2026-12-16T15:00:00.000Z", AGORA), true);
    assert.equal(conviteVencido(new Date("2026-12-16T14:59:00.000Z"), AGORA), true);
    assert.equal(conviteVencido({ seconds: Math.floor(AGORA.getTime() / 1000) - 1 }, AGORA), true);
  });

  it("com expires_at no futuro, o link ainda vale", () => {
    assert.equal(conviteVencido("2026-12-19T15:00:00.000Z", AGORA), false);
    assert.equal(conviteVencido({ toMillis: () => AGORA.getTime() + 1000 }, AGORA), false);
  });
});

describe("conta existente antes do convite", () => {
  it("rejeita uid criado antes do convite e aceita o que o link acabou de criar", () => {
    assert.equal(contaAnteriorAoConvite("2026-12-01T00:00:00.000Z", "2026-12-16T12:00:00.000Z"), true);
    assert.equal(contaAnteriorAoConvite("2026-12-16T14:00:00.000Z", "2026-12-16T12:00:00.000Z"), false);
    assert.equal(contaAnteriorAoConvite("nao-e-data", "2026-12-16T12:00:00.000Z"), false);
    assert.equal(contaAnteriorAoConvite("2026-12-01T00:00:00.000Z", undefined), false);
  });
});

describe("senha do convite", () => {
  it("pede 8 caracteres, uma maiúscula e um número", () => {
    assert.equal(senhaDoConviteValida("Exemplo2026"), true);
    assert.equal(senhaDoConviteValida("exemplo2026"), false);
    assert.equal(senhaDoConviteValida("Exemplooo"), false);
    assert.equal(senhaDoConviteValida("Ex1"), false);
    assert.equal(senhaDoConviteValida(""), false);
  });
});
