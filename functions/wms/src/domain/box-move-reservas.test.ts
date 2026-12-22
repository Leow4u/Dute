import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  avisoDaReservaQueAcompanha,
  fatiarReservas,
  quantidadeDaReserva,
  quantidadeReservadaAMigrar,
  separacaoJaComecou,
} from "./box-move-reservas.js";

describe("a reserva no mover de caixa", () => {
  it("lê a quantidade da reserva pelos campos do pedido", () => {
    assert.equal(quantidadeDaReserva({ reserved_qty: 4, quantity: 9 }), 4);
    assert.equal(quantidadeDaReserva({ allocated_qty: 3 }), 3);
    assert.equal(quantidadeDaReserva({ requested_qty: 2 }), 2);
    assert.equal(quantidadeDaReserva({ quantity: 5 }), 5);
    assert.equal(quantidadeDaReserva({}), 0);
  });

  it("só migra o excesso que a origem não cobre depois da caixa sair", () => {
    // Duas caixas: 12 + 8, reservado 5; sai a de 12, ficam 8 ≥ 5.
    assert.equal(quantidadeReservadaAMigrar(20, 5, 12), 0);
    // Reservado 15, sai 12, ficam 8: migram 7.
    assert.equal(quantidadeReservadaAMigrar(20, 15, 12), 7);
    // A única caixa da prateleira: toda a reserva vai junto.
    assert.equal(quantidadeReservadaAMigrar(12, 2, 12), 2);
    assert.equal(quantidadeReservadaAMigrar(12, 0, 12), 0);
  });

  it("a solicitação aberta e o pedido planned ainda não começaram a separação", () => {
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: false, requestStatus: "open" }), false);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: true, pickTaskStatus: "planned" }), false);
  });

  it("bloqueia picked, in_progress, linha separada, pedido sem tarefa e reserva órfã", () => {
    assert.equal(separacaoJaComecou({ reservationStatus: "picked", temOrderId: true, pickTaskStatus: "completed" }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: true, pickTaskStatus: "in_progress" }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: true, pickTaskStatus: "planned", linhaSeparada: true }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: true }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: false, requestStatus: "approved" }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "reserved", temOrderId: false }), true);
    assert.equal(separacaoJaComecou({ reservationStatus: "released", temOrderId: false, requestStatus: "open" }), true);
  });

  it("fatia da reserva mais nova para a mais antiga", () => {
    assert.deepEqual(
      fatiarReservas(
        [
          { id: "res_a", qty: 10 },
          { id: "res_b", qty: 5 },
        ],
        7,
      ),
      [
        { id: "res_a", qty: 10, fica: 8, vai: 2 },
        { id: "res_b", qty: 5, fica: 0, vai: 5 },
      ],
    );
    assert.deepEqual(fatiarReservas([{ id: "res_a", qty: 4 }], 0), [{ id: "res_a", qty: 4, fica: 4, vai: 0 }]);
  });

  it("o aviso diz se a reserva inteira ou só uma parte acompanha a caixa", () => {
    assert.equal(
      avisoDaReservaQueAcompanha("Polo Masculino Piquet Preto · M", "A-01", 2, "PED-0042", false),
      "A reserva de Polo Masculino Piquet Preto · M (2 un.) em A-01 para o pedido PED-0042 acompanha a caixa.",
    );
    assert.equal(
      avisoDaReservaQueAcompanha("Polo Masculino Piquet Preto · M", "A-01", 7, "", true),
      "Parte da reserva de Polo Masculino Piquet Preto · M (7 un.) em A-01 acompanha a caixa.",
    );
  });
});
