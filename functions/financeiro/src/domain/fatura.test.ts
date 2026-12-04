import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HttpsError } from "firebase-functions/https";

import {
  autorizacaoExigida,
  autorizacaoLida,
  autorizacoesDaFatura,
  demandaLida,
  documentoDaFatura,
  faturaIdDaNf,
  faturaIdDaNfse,
  interpretarRegistro,
  medicaoLida,
  medicaoNaFatura,
  problemaDaMedicao,
  problemaParaFaturar,
  valorDaRv,
  valorNaMedicao,
} from "./fatura.js";

/** A fatura da demanda (parte 4.1a): a entrada da NF, a demanda, a autorização e o valor. Dados sintéticos. */

function recusa(fn: () => unknown): HttpsError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof HttpsError, String(error));
    return error;
  }
  assert.fail("deveria recusar");
}

const PEDIDO = { idempotency_key: "k-1", demandas: ["10045"], nf: { numero: "001234", emitida_em: "2026-10-23" }, vencimento: "2026-11-20", forma: "boleto" };

const demanda = (extra: Record<string, unknown> = {}) =>
  demandaLida("10045", {
    customer_code: "ITAU",
    customer_name: "DEMO-Banco Aurora",
    etapa: "a_faturar",
    validacao: { rv: 2, etapa: "a_faturar", autorizacao: "pedido_aceite" },
    autorizacao_ids: ["aut_1"],
    ...extra,
  });

describe("a entrada da NF", () => {
  it("lê o pedido, tira o zero à esquerda do número e usa a série 1 sem série", () => {
    const pedido = interpretarRegistro(PEDIDO);
    assert.deepEqual(pedido.nf, { numero: "1234", serie: "1", emitida_em: "2026-10-23" });
    assert.equal(interpretarRegistro({ ...PEDIDO, nf: { ...PEDIDO.nf, serie: "a1" } }).nf.serie, "A1");
  });

  it("recusa demanda repetida, data que não existe, vencimento antes da emissão, forma e campo desconhecidos", () => {
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, demandas: ["10045", "10045"] })).message, /duas vezes/);
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, nf: { ...PEDIDO.nf, emitida_em: "2026-02-30" } })).message, /não existe/);
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, vencimento: "2026-10-22" })).message, "O vencimento vem depois da emissão.");
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, forma: "cheque" })).message, /Forma de pagamento/);
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, valor_cents: 100 })).message, "Campo não aceito: valor_cents.");
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, nf: { ...PEDIDO.nf, numero: "12-34" } })).message, /só dígitos/);
  });

  it("aceita a armazenagem sozinha ou com as demandas, e recusa a NF sem nada (parte 7.2a)", () => {
    assert.deepEqual(interpretarRegistro({ ...PEDIDO, demandas: undefined, armazenagem: ["BTG_Pactual__2026-09"] }).demandas, []);
    assert.deepEqual(interpretarRegistro({ ...PEDIDO, armazenagem: ["2026-08", "BTG_Pactual__2026-09"] }).armazenagem, ["2026-08", "BTG_Pactual__2026-09"]);
    assert.deepEqual(interpretarRegistro(PEDIDO).armazenagem, []);
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, demandas: [] })).message, "Informe ao menos uma demanda.");
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, armazenagem: ["BTG Pactual__2026-09"] })).message, "Competência de armazenagem inválida.");
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, armazenagem: ["2026-08", "2026-08"] })).message, /duas vezes/);
  });

  it("aceita a medição sozinha ou com as demandas; sem medição, o pedido fica como antes (pergunta 64)", () => {
    // Sem a chave: o recibo de idempotência gravado antes da medição continua valendo.
    assert.equal("medicoes" in interpretarRegistro(PEDIDO), false);
    assert.deepEqual(interpretarRegistro({ ...PEDIDO, demandas: [], medicoes: ["ctr_safra_2026-10"] }).medicoes, ["ctr_safra_2026-10"]);
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, demandas: [], medicoes: [] })).message, "Informe ao menos uma demanda.");
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, medicoes: ["ctr_safra"] })).message, "Medição inválida.");
    assert.match(recusa(() => interpretarRegistro({ ...PEDIDO, medicoes: ["a_2026-10", "a_2026-10"] })).message, /duas vezes/);
    assert.equal(recusa(() => interpretarRegistro({ ...PEDIDO, medicoes: ["a_2026-01", "a_2026-02", "a_2026-03", "a_2026-04", "a_2026-05"] })).message, "Uma NF fecha até 4 medições.");
  });

  it("o id da fatura é o da NF: série e número, com ou sem zero à esquerda", () => {
    assert.equal(faturaIdDaNf("1", "1234"), faturaIdDaNf("1", "0001234"));
    assert.notEqual(faturaIdDaNf("1", "1234"), faturaIdDaNf("2", "1234"));
    assert.match(faturaIdDaNf("1", "1234"), /^fat_[a-f0-9]{24}$/);
  });

  it("a NFS-e da Omie tem o id dela: o CT-e e a NF registrados à mão com o mesmo número não colidem", () => {
    assert.equal(faturaIdDaNfse("815"), faturaIdDaNfse("00000815"));
    assert.match(faturaIdDaNfse("815"), /^fat_[a-f0-9]{24}$/);
    for (const serie of ["1", "0", "NFSE"]) assert.notEqual(faturaIdDaNfse("815"), faturaIdDaNf(serie, "815"), serie);
    assert.notEqual(faturaIdDaNfse("815"), faturaIdDaNfse("816"));
  });
});

describe("a demanda e a autorização", () => {
  it("só a demanda A faturar, ainda não faturada e sem medição pendente", () => {
    assert.equal(problemaParaFaturar(demanda()), null);
    assert.equal(problemaParaFaturar(demanda({ etapa: "aguardando_autorizacao" })), "A demanda 10045 não está A faturar.");
    assert.equal(problemaParaFaturar(demanda({ faturamento: { fatura_id: "fat_x" } })), "A demanda 10045 já está faturada.");
    assert.equal(problemaParaFaturar(demanda({ medicao_pendente: true })), "A demanda 10045 espera a medição aprovada.");
    // A reservada por uma emissão da Omie (parte 7.4b) só fatura pela emissão dela.
    const reservada = demanda({ emissao_nf: { id: "nfe_0123456789abcdef0123" } });
    assert.equal(reservada.emissao_nf_id, "nfe_0123456789abcdef0123");
    assert.equal(problemaParaFaturar(reservada), "A demanda 10045 está na emissão da NFS-e pela Omie.");
    assert.equal(problemaParaFaturar(reservada, "nfe_ffffffffffffffffffff"), "A demanda 10045 está na emissão da NFS-e pela Omie.");
    assert.equal(problemaParaFaturar(reservada, "nfe_0123456789abcdef0123"), null);
    assert.equal(problemaParaFaturar(demanda({ emissao_nf: { id: "" } })), null);
  });

  it("a demanda que o contrato manda autorizar fatura só com a autorização registrada do mesmo cliente", () => {
    const registrada = autorizacaoLida("aut_1", { status: "registrada", customer_code: "ITAU", demandas: [{ numero: "10045", rv: 2, valor_cents: 100 }] });
    assert.deepEqual(autorizacoesDaFatura(demanda(), new Map([["aut_1", registrada]])), ["aut_1"]);
    const cancelada = autorizacaoLida("aut_1", { status: "cancelada", customer_code: "ITAU" });
    assert.equal(recusa(() => autorizacoesDaFatura(demanda(), new Map([["aut_1", cancelada]]))).message, "A demanda 10045 não tem autorização de faturamento registrada.");
    const deOutro = autorizacaoLida("aut_1", { status: "registrada", customer_code: "SAFRA" });
    assert.match(recusa(() => autorizacoesDaFatura(demanda(), new Map([["aut_1", deOutro]]))).message, /não tem autorização/);
    // O contrato sem exigência fatura sem autorização.
    assert.deepEqual(autorizacoesDaFatura(demanda({ validacao: { rv: 2, autorizacao: "nenhuma" }, autorizacao_ids: [] }), new Map()), []);
  });

  it("a autorização da medição só se exige da demanda que está numa medição", () => {
    // A demanda por demanda num contrato que autoriza pela medição: a validação a leva direto a A faturar (comercial, destinoDaValidacao).
    const porDemanda = demanda({ validacao: { rv: 2, etapa: "a_faturar", autorizacao: "medicao_aprovada" }, autorizacao_ids: [] });
    assert.equal(autorizacaoExigida(porDemanda), false);
    // Antes, recusava: "não tem autorização de faturamento registrada", e nada no Comercial a destravava.
    assert.deepEqual(autorizacoesDaFatura(porDemanda, new Map()), []);
    // Na medição, a autorização da medição aprovada continua exigida.
    const naMedicao = demanda({ validacao: { etapa: "a_faturar", autorizacao: "medicao_aprovada", medicao_id: "ctr_1_2026-10" }, autorizacao_ids: [] });
    assert.equal(autorizacaoExigida(naMedicao), true);
    assert.match(recusa(() => autorizacoesDaFatura(naMedicao, new Map())).message, /não tem autorização de faturamento registrada/);
    // O pedido e aceite e o portal se exigem sempre.
    assert.equal(autorizacaoExigida(demanda()), true);
  });

  it("a autorização que cita outra RV da demanda não fatura", () => {
    const outraRv = autorizacaoLida("aut_1", { status: "registrada", customer_code: "ITAU", demandas: [{ numero: "10045", rv: 1, valor_cents: 100 }] });
    assert.equal(
      recusa(() => autorizacoesDaFatura(demanda(), new Map([["aut_1", outraRv]]))).message,
      "A autorização cita a RV 1 da demanda 10045; a validada pelo cliente é a RV 2.",
    );
  });

  it("o formato antigo da medição aprovada (autorizacao_id) também conta", () => {
    const lida = demandaLida("10050", { customer_code: "SAFRA", etapa: "a_faturar", validacao: { autorizacao: "medicao_aprovada", medicao_id: "ctr_1_2026-10" }, autorizacao_id: "aut_ctr_1_2026-10" });
    assert.deepEqual([lida.autorizacao_ids, lida.medicao_id, lida.rv], [["aut_ctr_1_2026-10"], "ctr_1_2026-10", null]);
  });
});

describe("o valor da demanda", () => {
  it("o total da RV validada", () => {
    assert.equal(valorDaRv({ numero: "10045", rv: 2 }, { total_cents: 1_234_500 }), 1_234_500);
    assert.equal(recusa(() => valorDaRv({ numero: "10045", rv: null }, null)).message, "A demanda 10045 não tem a RV validada pelo cliente.");
    assert.equal(recusa(() => valorDaRv({ numero: "10045", rv: 2 }, { linhas: [] })).message, "A RV 2 da demanda 10045 não tem o total.");
  });

  it("na medição aprovada, a soma das linhas da demanda", () => {
    const medicao = {
      status: "aprovada",
      linhas: [
        { demanda_numero: "10050", total_cents: 30_000 },
        { demanda_numero: "10051", total_cents: 99_000 },
        { demanda_numero: "10050", total_cents: 12_500 },
      ],
    };
    assert.equal(valorNaMedicao("10050", medicao), 42_500);
    assert.equal(recusa(() => valorNaMedicao("10050", { ...medicao, status: "enviada" })).message, "A medição da demanda 10050 não está aprovada.");
    assert.equal(recusa(() => valorNaMedicao("10052", medicao)).message, "A medição aprovada não tem linha da demanda 10052.");
  });

  it("a medição aprovada: o total das linhas, as demandas na ordem e as linhas sem demanda pelo serviço (pergunta 64)", () => {
    const dados = {
      customer_code: "SAFRA",
      contrato_id: "ctr_safra",
      competencia: "2026-10",
      status: "aprovada",
      autorizacao_id: "aut_ctr_safra_2026-10",
      total_cents: 266_500,
      linhas: [
        { demanda_numero: "10051", total_cents: 99_000, itens: [{ servico: "Montagem", total_cents: 99_000 }] },
        { demanda_numero: "10050", total_cents: 30_000, itens: [] },
        { demanda_numero: "10051", total_cents: 12_500, itens: [{ total_cents: 12_500 }] },
        { demanda_numero: null, total_cents: 80_000, itens: [{ servico: "Equipe fixa", total_cents: 80_000 }] },
        { total_cents: 45_000, itens: [{ servico: " Equipe fixa ", total_cents: 40_000 }, { servico: "", total_cents: 5_000 }] },
      ],
    };
    const medicao = medicaoLida("ctr_safra_2026-10", dados);
    assert.deepEqual([medicao.total_cents, medicao.demandas, medicao.sem_demanda, medicao.autorizacao_id], [
      266_500,
      ["10051", "10050"],
      [
        { servico: "Equipe fixa", valor_cents: 120_000 },
        { servico: "Sem serviço", valor_cents: 5_000 },
      ],
      "aut_ctr_safra_2026-10",
    ]);
    assert.equal(problemaDaMedicao(medicao), null);
    assert.deepEqual(medicaoNaFatura(medicao), {
      medicao_id: "ctr_safra_2026-10",
      contrato_id: "ctr_safra",
      competencia: "2026-10",
      autorizacao_id: "aut_ctr_safra_2026-10",
      valor_cents: 266_500,
      demandas: ["10051", "10050"],
      sem_demanda: medicao.sem_demanda,
    });

    // O total gravado que não bate com as linhas, a linha sem valor e os itens que não somam a linha deixam a medição sem total.
    for (const quebrada of [
      { ...dados, total_cents: 266_501 },
      { ...dados, linhas: [...dados.linhas, { total_cents: -1 }] },
      { ...dados, total_cents: 81_000, linhas: [{ total_cents: 81_000, itens: [{ servico: "Equipe fixa", total_cents: 80_000 }] }] },
      { ...dados, total_cents: 0, linhas: [] },
    ]) {
      assert.equal(problemaDaMedicao(medicaoLida("ctr_safra_2026-10", quebrada)), "A medição de 10/2026 tem linha sem valor ou fora do total.", JSON.stringify(quebrada.linhas));
    }
    assert.equal(problemaDaMedicao(medicaoLida("ctr_safra_2026-10", { ...dados, status: "enviada" })), "A medição de 10/2026 não está aprovada.");
    assert.equal(problemaDaMedicao(medicaoLida("ctr_safra_2026-10", { ...dados, faturamento: { fatura_id: "fat_1" } })), "A medição de 10/2026 já está numa NF.");
    const reservada = medicaoLida("ctr_safra_2026-10", { ...dados, emissao_nf: { id: "nfe_1" } });
    assert.equal(problemaDaMedicao(reservada), "A medição de 10/2026 está na emissão da NFS-e pela Omie.");
    assert.equal(problemaDaMedicao(reservada, "nfe_1"), null);
    assert.equal(problemaDaMedicao(medicaoLida("ctr_safra_2026-10", { ...dados, customer_code: "" })), "A medição de 10/2026 não tem cliente.");
    // Sem o id da autorização gravado, vale o que a aprovação cria.
    assert.equal(medicaoLida("ctr_safra_2026-10", { ...dados, autorizacao_id: null }).autorizacao_id, "aut_ctr_safra_2026-10");
  });

  it("o documento da fatura soma as demandas e a armazenagem e junta as autorizações sem repetir", () => {
    const documento = documentoDaFatura({
      id: "fat_000000000000000000000001",
      customer_code: "ITAU",
      customer_name: "DEMO-Banco Aurora",
      demandas: [
        { numero: "10045", rv: 2, medicao_id: null, autorizacao_ids: ["aut_1"], valor_cents: 100_000 },
        { numero: "10046", rv: 0, medicao_id: null, autorizacao_ids: ["aut_1", "aut_2"], valor_cents: 25_050 },
      ],
      armazenagem: [{ periodo_id: "ITAU__2026-09", competencia: "2026-09", valor_cents: 7_508 }],
      nf: { numero: "1234", serie: "1", emitida_em: "2026-10-23" },
      vencimento: "2026-11-20",
      forma: "boleto",
      observacao: null,
      registrada_por: { uid: "fin-1", role: "financeiro" },
      registrada_em: "2026-10-23T15:00:00.000Z",
      operation_id: "op_x",
    });
    assert.equal(documento.valor_cents, 125_050 + 7_508);
    assert.deepEqual(documento.periodo_ids, ["ITAU__2026-09"]);
    assert.deepEqual(documento.autorizacao_ids, ["aut_1", "aut_2"]);
    assert.deepEqual(documento.demanda_numeros, ["10045", "10046"]);
    assert.equal(documento.status, "emitida");
    assert.equal(documento.nf_chave, "1:1234");
  });

  it("a medição soma ao documento só as linhas sem demanda: as demandas dela já estão em demandas (pergunta 64)", () => {
    const base = {
      id: "fat_000000000000000000000002",
      customer_code: "SAFRA",
      customer_name: "DEMO-Banco Horizonte",
      armazenagem: [],
      nf: { numero: "2318", serie: "1", emitida_em: "2026-10-23" },
      vencimento: "2026-11-20",
      forma: "boleto" as const,
      observacao: null,
      registrada_por: { uid: "fin-1", role: "financeiro" },
      registrada_em: "2026-10-23T15:00:00.000Z",
      operation_id: "op_y",
    };
    const documento = documentoDaFatura({
      ...base,
      demandas: [
        { numero: "10050", rv: null, medicao_id: "ctr_safra_2026-10", autorizacao_ids: ["aut_ctr_safra_2026-10"], valor_cents: 42_500 },
        { numero: "10051", rv: null, medicao_id: "ctr_safra_2026-10", autorizacao_ids: ["aut_ctr_safra_2026-10"], valor_cents: 99_000 },
      ],
      medicoes: [
        {
          medicao_id: "ctr_safra_2026-10",
          contrato_id: "ctr_safra",
          competencia: "2026-10",
          autorizacao_id: "aut_ctr_safra_2026-10",
          valor_cents: 266_500,
          demandas: ["10050", "10051"],
          sem_demanda: [{ servico: "Equipe fixa", valor_cents: 125_000 }],
        },
      ],
    });
    assert.equal(documento.valor_cents, 266_500);
    assert.deepEqual([documento.medicao_ids, documento.autorizacao_ids], [["ctr_safra_2026-10"], ["aut_ctr_safra_2026-10"]]);
    // A medição só com a equipe fixa cita a autorização dela, sem demanda nenhuma.
    const soEquipe = documentoDaFatura({
      ...base,
      demandas: [],
      medicoes: [{ medicao_id: "ctr_safra_2026-09", contrato_id: "ctr_safra", competencia: "2026-09", autorizacao_id: "aut_ctr_safra_2026-09", valor_cents: 80_000, demandas: [], sem_demanda: [{ servico: "Equipe fixa", valor_cents: 80_000 }] }],
    });
    assert.deepEqual([soEquipe.valor_cents, soEquipe.autorizacao_ids, soEquipe.demanda_numeros], [80_000, ["aut_ctr_safra_2026-09"], []]);
    // A NF sem medição não ganha os campos.
    const semMedicao = documentoDaFatura({ ...base, demandas: [{ numero: "10045", rv: 1, medicao_id: null, autorizacao_ids: [], valor_cents: 1 }] });
    assert.equal("medicoes" in semMedicao || "medicao_ids" in semMedicao, false);
  });
});
