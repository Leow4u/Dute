import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { entradaDe, viewDaEdicao, type EdicaoView, type MomentoView } from "./edicao.js";
import {
  ROTULOS_DO_REGISTRO,
  RegistrarMomentoSchema,
  feitoDepoisDoRegistro,
  problemaDoRegistro,
  statusDaRemessa,
  statusDepoisDoRegistro,
  type FeitoDoMomento,
  type RegistrarMomento,
} from "./momentos.js";

/**
 * O registro dos momentos da edição sem o banco (eventos, parte 8): a
 * entrada estrita, as recusas que dizem o momento, o feito depois de cada
 * escrita (o início uma vez, o fim como segunda escrita, a correção com
 * corrigido_em e a origem de sempre), o status que o primeiro registro da
 * entrega no local ou do evento leva a no_evento na edição sem pedido, e o
 * status da remessa do pedido.
 */

const T1 = "2027-01-28T10:00:00.000Z";
const T2 = "2027-01-28T12:00:00.000Z";
const ANTES_DE_T1 = "2027-01-28T09:00:00.000Z";
const AGORA = "2027-01-28T12:05:00.000Z";

const MARIANA = { uid: "coord-1", name: "Mariana Lopes", role: "interno" };
const GUILHERME = { uid: "wms-1", name: "Guilherme Dantas", role: "wms" };

const previsto = (data: string, hora: string | null, ate: string | null = null) => ({ data, hora, ate, local: null, observacao: null });

/** A DEMO-Banco Cerrado com os sete momentos: a Montagem com fim previsto (19:00), a Desmontagem sem ele. */
const CRONOGRAMA = [
  { id: "mo_00000001", tipo: "coleta_no_cliente", previsto: previsto("2027-01-27", "07:00") },
  { id: "mo_00000002", tipo: "entrega_no_local", previsto: previsto("2027-01-28", "08:00") },
  { id: "mo_00000003", tipo: "montagem", previsto: previsto("2027-01-28", "09:00", "19:00") },
  { id: "mo_00000004", tipo: "evento", previsto: previsto("2027-01-29", "10:00", "18:00") },
  { id: "mo_00000005", tipo: "desmontagem", previsto: previsto("2027-01-29", "19:00") },
  { id: "mo_00000006", tipo: "retorno_ao_estoque", previsto: previsto("2027-01-30", "09:00") },
  { id: "mo_00000007", tipo: "outro", rotulo: "Ensaio", previsto: previsto("2027-01-27", "15:00") },
];

function demoCerrado(status: string, extra: Record<string, unknown> = {}): EdicaoView {
  return viewDaEdicao("ced_0123456789abcdef", {
    customer_code: "BTG Pactual",
    event_name: "B2B Conference DEMO-Banco Cerrado",
    label: "2027",
    status,
    edicao: 3,
    cronograma: CRONOGRAMA,
    ...extra,
  });
}

const confirmada = demoCerrado("confirmado");
const fechada = demoCerrado("fechado");
const enviada = demoCerrado("enviado");
const separada = demoCerrado("separado", { pedido: { request_id: "req_1", order_id: "ord_req_1", order_number: "PED-0001" } });

const doTipo = (edicao: EdicaoView, tipo: string) => edicao.cronograma.find((momento) => momento.tipo === tipo)!;

const registrado = (inicio: string, extra: Partial<FeitoDoMomento> = {}): FeitoDoMomento => ({
  inicio,
  fim: null,
  observacao: null,
  origem: "registro",
  registrado_por: GUILHERME,
  registrado_em: inicio,
  corrigido_em: null,
  ...extra,
});

const comFeito = (momento: MomentoView, feito: FeitoDoMomento): MomentoView => ({ ...momento, feito });

const montagem = doTipo(confirmada, "montagem");
const montagemIniciada = comFeito(montagem, registrado(T1));
const desmontagemIniciada = comFeito(doTipo(confirmada, "desmontagem"), registrado(T1));
const retorno = doTipo(confirmada, "retorno_ao_estoque");
const entrega = doTipo(separada, "entrega_no_local");
const ensaio = doTipo(confirmada, "outro");

/** A DEMO-Banco Cerrado no evento: a entrega no local registrada pelo gancho da entrega do pedido. */
const noEvento = demoCerrado("no_evento", { pedido: { request_id: "req_1", order_id: "ord_req_1", order_number: "PED-0001" } });
const entregaDoPedido = comFeito(doTipo(noEvento, "entrega_no_local"), registrado(T1, { origem: "pedido" }));

const base: RegistrarMomento = { edition_id: "ced_0123456789abcdef", momento_id: "mo_00000003", idempotency_key: "registrar-0001" };

function recusaDaEntrada(raw: unknown, mensagem: string) {
  assert.throws(
    () => entradaDe(RegistrarMomentoSchema, raw, ROTULOS_DO_REGISTRO),
    (erro: unknown) => {
      assert.equal((erro as { code?: string }).code, "invalid-argument");
      assert.equal((erro as Error).message, mensagem);
      return true;
    },
  );
}

describe("o registro dos momentos da edição", () => {
  it("a entrada: sem início, fim, observação nem entrega recusa; corrigir sem expected_edicao recusa; chave extra recusa; a observação de 301 caracteres recusa com o rótulo da chamada", () => {
    recusaDaEntrada({ ...base }, "Informe o início, o fim ou a observação");
    recusaDaEntrada({ ...base, corrigir: true, observacao: "Doca B" }, "Informe a versão da edição para corrigir");
    recusaDaEntrada({ ...base, inicio: T1, quem: "Guilherme" }, "Campo não aceito: quem");
    recusaDaEntrada({ ...base, observacao: "x".repeat(301) }, "A observação do momento passa de 300 caracteres");
    recusaDaEntrada({ ...base, inicio: "28/01/2027 10:00" }, "O início inválido");
    recusaDaEntrada({ ...base, momento_id: "montagem", inicio: T1 }, "O momento inválido");
    recusaDaEntrada({ ...base, entrega: { quem_levou: "Rafael", placa: "x".repeat(21) } }, "A placa passa de 20 caracteres");
    recusaDaEntrada({ ...base, entrega: { placa: "DUT-0001" } }, "Informe quem levou");

    const valida = entradaDe(RegistrarMomentoSchema, { ...base, inicio: "2027-01-28T07:00:00-03:00", observacao: "  Doca B  " }, ROTULOS_DO_REGISTRO);
    assert.equal(valida.inicio, "2027-01-28T07:00:00-03:00");
    assert.equal(valida.observacao, "Doca B");
    const corrigir = entradaDe(RegistrarMomentoSchema, { ...base, corrigir: true, expected_edicao: 3, fim: T2 }, ROTULOS_DO_REGISTRO);
    assert.equal(corrigir.corrigir, true);
  });

  it("as recusas dizem o momento", () => {
    assert.equal(problemaDoRegistro(fechada, montagem, { ...base, inicio: T1 }, null), "A edição já está fechada.");
    assert.equal(problemaDoRegistro(demoCerrado("cancelado"), montagem, { ...base, inicio: T1 }, null), "A edição já está fechada.");
    assert.equal(problemaDoRegistro(enviada, montagem, { ...base, inicio: T1 }, null), "A edição ainda não foi confirmada.");
    assert.equal(problemaDoRegistro(confirmada, retorno, { ...base, inicio: T1 }, null), "O retorno ao estoque é registrado em Registrar o retorno.");
    assert.equal(problemaDoRegistro(confirmada, montagem, { ...base, fim: T2 }, null), "Registre o início de Montagem antes do fim.");
    assert.equal(problemaDoRegistro(confirmada, desmontagemIniciada, { ...base, fim: T2 }, null), "Desmontagem e coleta não tem fim previsto.");
    assert.equal(problemaDoRegistro(confirmada, montagemIniciada, { ...base, inicio: T1 }, null), "Montagem já foi registrado.");
    assert.equal(problemaDoRegistro(confirmada, montagemIniciada, { ...base, fim: ANTES_DE_T1 }, null), "O fim de Montagem está antes do início.");
    assert.equal(problemaDoRegistro(confirmada, montagem, { ...base, inicio: T2, fim: T1 }, null), "O fim de Montagem está antes do início.");
    assert.equal(
      problemaDoRegistro(confirmada, comFeito(montagem, registrado(T1, { fim: T2 })), { ...base, fim: T2 }, null),
      "O fim de Montagem já foi registrado.",
    );
    assert.equal(problemaDoRegistro(confirmada, montagem, { ...base, observacao: "Doca B" }, null), "Registre o início de Montagem antes da observação.");
    // O outro momento leva o rótulo dele e registra o fim sem fim previsto.
    assert.equal(problemaDoRegistro(confirmada, ensaio, { ...base, fim: T2 }, null), "Registre o início de Ensaio antes do fim.");
    assert.equal(problemaDoRegistro(confirmada, comFeito(ensaio, registrado(T1)), { ...base, fim: T2 }, null), null);

    // A entrega no local com pedido.
    assert.equal(problemaDoRegistro(separada, entrega, { ...base, inicio: T1 }, "nao_separado"), "O pedido ainda não foi separado.");
    assert.equal(problemaDoRegistro(separada, entrega, { ...base, inicio: T1 }, "ready_to_dispatch"), "Informe quem levou e a placa.");
    assert.equal(problemaDoRegistro(separada, entrega, { ...base, observacao: "Doca B" }, "dispatched"), "Informe quem levou e a placa.");
    const levou = { quem_levou: "Rafael", placa: "DUT-0001" };
    assert.equal(problemaDoRegistro(separada, entrega, { ...base, entrega: levou }, "ready_to_dispatch"), null);
    assert.equal(problemaDoRegistro(separada, entrega, { ...base, entrega: levou, observacao: "Doca B" }, "dispatched"), null);
    assert.equal(problemaDoRegistro(noEvento, entregaDoPedido, { ...base, entrega: levou }, "delivered"), "Entrega no local já foi registrado.");
    assert.equal(
      problemaDoRegistro(confirmada, montagemIniciada, { ...base, entrega: levou }, null),
      "Só a entrega no local com pedido leva quem levou e a placa.",
    );
    assert.equal(
      problemaDoRegistro(confirmada, doTipo(confirmada, "entrega_no_local"), { ...base, inicio: T1, entrega: levou }, null),
      "Só a entrega no local com pedido leva quem levou e a placa.",
    );
    // A hora da entrega com pedido vem da entrega do pedido, também na ficha.
    assert.equal(
      problemaDoRegistro(separada, entrega, { ...base, inicio: T1, entrega: levou }, "ready_to_dispatch"),
      "A hora de Entrega no local veio do pedido: só a observação muda.",
    );

    // A correção.
    assert.equal(problemaDoRegistro(confirmada, montagem, { ...base, corrigir: true, expected_edicao: 3, inicio: T1 }, null), "Montagem ainda não foi registrado.");
    assert.equal(
      problemaDoRegistro(noEvento, entregaDoPedido, { ...base, corrigir: true, expected_edicao: 3, inicio: T1 }, "delivered"),
      "A hora de Entrega no local veio do pedido: só a observação muda.",
    );
    assert.equal(problemaDoRegistro(noEvento, entregaDoPedido, { ...base, corrigir: true, expected_edicao: 3, observacao: "Doca B" }, "delivered"), null);
    const voltou = comFeito(doTipo(noEvento, "entrega_no_local"), registrado(T1, { origem: "retorno" }));
    assert.equal(
      problemaDoRegistro(noEvento, voltou, { ...base, corrigir: true, expected_edicao: 3, fim: T2 }, null),
      "A hora de Entrega no local veio do retorno: só a observação muda.",
    );
    assert.equal(problemaDoRegistro(confirmada, montagemIniciada, { ...base, corrigir: true, expected_edicao: 3, inicio: ANTES_DE_T1, fim: T2 }, null), null);
    assert.equal(
      problemaDoRegistro(confirmada, comFeito(montagem, registrado(ANTES_DE_T1, { fim: T1 })), { ...base, corrigir: true, expected_edicao: 3, inicio: T2 }, null),
      "O fim de Montagem está antes do início.",
    );
  });

  it("o feito: início uma vez, fim como segunda escrita, a correção com corrigido_em e a origem de sempre", () => {
    const inicio = feitoDepoisDoRegistro(null, { ...base, inicio: "2027-01-28T07:00:00-03:00", observacao: "Doca B" }, GUILHERME, AGORA);
    assert.deepEqual(inicio, {
      inicio: T1,
      fim: null,
      observacao: "Doca B",
      origem: "registro",
      registrado_por: GUILHERME,
      registrado_em: AGORA,
      corrigido_em: null,
    });

    const fim = feitoDepoisDoRegistro(inicio, { ...base, fim: T2 }, MARIANA, AGORA);
    assert.deepEqual(fim, { ...inicio, fim: T2 });

    const observacao = feitoDepoisDoRegistro(fim, { ...base, observacao: "Doca C" }, MARIANA, AGORA);
    assert.deepEqual(observacao, { ...fim, observacao: "Doca C" });

    const corrigido = feitoDepoisDoRegistro(fim, { ...base, corrigir: true, expected_edicao: 4, inicio: ANTES_DE_T1 }, MARIANA, "2027-01-29T08:00:00.000Z");
    assert.deepEqual(corrigido, { ...fim, inicio: ANTES_DE_T1, corrigido_em: "2027-01-29T08:00:00.000Z" });

    const doPedido = registrado(T1, { origem: "pedido" });
    const comObservacao = feitoDepoisDoRegistro(doPedido, { ...base, corrigir: true, expected_edicao: 4, observacao: "Doca B" }, MARIANA, AGORA);
    assert.deepEqual(comObservacao, { ...doPedido, observacao: "Doca B", corrigido_em: AGORA });

    // A entrega pela ficha só acrescenta a observação ao feito que o gancho gravou.
    const entregue = feitoDepoisDoRegistro(doPedido, { ...base, entrega: { quem_levou: "Rafael", placa: "DUT-0001" }, observacao: "Doca B" }, MARIANA, AGORA);
    assert.deepEqual(entregue, { ...doPedido, observacao: "Doca B" });
  });

  it("o status: confirmado sem pedido vira no_evento no primeiro entre entrega no local e evento; com pedido e nos outros fica", () => {
    assert.equal(statusDepoisDoRegistro("confirmado", "evento", false), "no_evento");
    assert.equal(statusDepoisDoRegistro("confirmado", "entrega_no_local", false), "no_evento");
    assert.equal(statusDepoisDoRegistro("confirmado", "montagem", false), "confirmado");
    assert.equal(statusDepoisDoRegistro("confirmado", "evento", true), "confirmado");
    assert.equal(statusDepoisDoRegistro("no_evento", "evento", false), "no_evento");
    assert.equal(statusDepoisDoRegistro("retornado", "entrega_de_volta", true), "retornado");
  });

  it("statusDaRemessa: sem remessa é nao_separado; o status da remessa em minúsculas nos outros", () => {
    assert.equal(statusDaRemessa(null), "nao_separado");
    assert.equal(statusDaRemessa({ status: "READY_TO_DISPATCH" }), "ready_to_dispatch");
    assert.equal(statusDaRemessa({ status: "dispatched" }), "dispatched");
    assert.equal(statusDaRemessa({ status: "Delivered" }), "delivered");
  });
});
