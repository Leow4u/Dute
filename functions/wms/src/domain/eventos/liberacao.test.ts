import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { assertEventosLiberado, eventosLiberado } from "./liberacao.js";

/**
 * A liberação por ambiente dos Eventos (eventos, parte 1), sem o banco. A
 * lista é a cópia de EVENTOS_AMBIENTES_LIBERADOS do app, travada pelo
 * platform-lists.test.ts de lá.
 */

const FRASE = "Eventos ainda não liberados neste ambiente.";

describe("a liberação dos Eventos por ambiente", () => {
  it("libera os projetos de homologação e produção", () => {
    assert.equal(eventosLiberado("dute-homolog"), true);
    assert.equal(eventosLiberado("dute-prod"), true);
    assert.equal(eventosLiberado("dute-btg"), false);
    assert.equal(eventosLiberado(undefined), false);
    assert.equal(eventosLiberado(""), false);
  });

  it("a callable atende nos projetos liberados e recusa os demais com failed-precondition", () => {
    assert.throws(() => assertEventosLiberado("dute-btg"), { code: "failed-precondition", message: FRASE });
    assert.throws(() => assertEventosLiberado(undefined), { code: "failed-precondition", message: FRASE });
    assert.doesNotThrow(() => assertEventosLiberado("dute-homolog"));
    assert.doesNotThrow(() => assertEventosLiberado("dute-prod"));
  });
});
