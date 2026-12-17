import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { contaAnteriorAoConvite, conviteVencido, decisaoDoNovoLink, prazoDoConvite, VALIDADE_DO_CONVITE_MS } from "./convite-prazo.js";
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

describe("novo link de acesso do mesmo convite", () => {
  const agora = new Date("2026-12-16T12:00:00.000Z");
  const ha = (ms: number) => new Date(agora.getTime() - ms).toISOString();

  it("libera o primeiro, segura o minuto e o quinto da hora", () => {
    assert.equal(decisaoDoNovoLink([], agora), "enviar");
    assert.equal(decisaoDoNovoLink([ha(2 * 60 * 1000)], agora), "enviar");
    assert.equal(decisaoDoNovoLink([ha(30 * 1000)], agora), "aguarde_minuto");
    assert.equal(decisaoDoNovoLink([ha(50 * 60 * 1000), ha(40 * 60 * 1000), ha(30 * 60 * 1000), ha(20 * 60 * 1000)], agora), "enviar");
    assert.equal(
      decisaoDoNovoLink([ha(50 * 60 * 1000), ha(40 * 60 * 1000), ha(30 * 60 * 1000), ha(20 * 60 * 1000), ha(10 * 60 * 1000)], agora),
      "aguarde_hora",
    );
    assert.equal(decisaoDoNovoLink([ha(2 * 60 * 60 * 1000), ha(90 * 60 * 1000)], agora), "enviar");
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
