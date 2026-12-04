import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import {
  EVENTOS_DO_CLIENTE,
  OPERACAO_EVENT_PAYLOADS,
  OPERACAO_EVENT_SOURCE,
  OPERACAO_EVENT_TYPES,
  buildOperacaoEvent,
  type OperacaoEventType,
} from "./events.js";

/**
 * O evento do cadastro não carrega a pessoa nem o veículo: quem lê `events`
 * inclui wms e suporte, e o roteador de avisos do WMS não pode transformar
 * o tipo em aviso ao cliente.
 */

const EXEMPLOS: Record<OperacaoEventType, Record<string, unknown>> = {
  "collaborator.created": { id: "col_aaaaaaaaaaaaaaaa" },
  "collaborator.updated": { id: "col_aaaaaaaaaaaaaaaa", edicao_antes: 1, edicao_depois: 2 },
  "collaborator.deactivated": { id: "col_aaaaaaaaaaaaaaaa" },
  "collaborator.reactivated": { id: "col_aaaaaaaaaaaaaaaa" },
  "vehicle.created": { id: "vei_aaaaaaaaaaaaaaaa" },
  "vehicle.updated": { id: "vei_aaaaaaaaaaaaaaaa", edicao_antes: 2, edicao_depois: 3 },
  "vehicle.deactivated": { id: "vei_aaaaaaaaaaaaaaaa" },
  "vehicle.reactivated": { id: "vei_aaaaaaaaaaaaaaaa" },
  "os.created": { id: "10045-01", demanda: "10045", seq: 1, linhas: 2 },
  "os.survey_opened": {
    id: "10045-01",
    demanda: "10045",
    seq: 1,
    data: "2026-10-22",
    equipe: [{ colaborador_id: "col_aaaaaaaaaaaaaaaa", papel: "lider", vinculo: "proprio" }],
    veiculos: [],
  },
  "os.survey_sent": {
    id: "10045-01",
    demanda: "10045",
    instante: "2026-10-22T19:10:00.000Z",
    canal: "celular",
    informado_por: "col_aaaaaaaaaaaaaaaa",
    ambientes: 4,
    itens: 3,
    fotos: 17,
    medidas: 3,
  },
  "os.planned": {
    id: "10045-02",
    demanda: "10045",
    seq: 2,
    linhas: 3,
    data: null,
    equipe: [{ colaborador_id: "col_aaaaaaaaaaaaaaaa", papel: "lider", vinculo: "proprio" }],
    veiculos: [],
  },
  "os.scheduled": {
    id: "10045-01",
    demanda: "10045",
    data: "2026-10-22",
    inicio: "07:30",
    fim: "18:00",
    equipe: [
      { colaborador_id: "col_aaaaaaaaaaaaaaaa", papel: "motorista", vinculo: "proprio" },
      { colaborador_id: "col_bbbbbbbbbbbbbbbb", papel: null, vinculo: "terceiro" },
    ],
    veiculos: ["vei_aaaaaaaaaaaaaaaa"],
  },
  "os.items_changed": { id: "10045-01", demanda: "10045", linhas: 2, edicao_antes: 2, edicao_depois: 3 },
  "os.cancelled": { id: "10045-01", demanda: "10045" },
  "os.started": { id: "10045-01", demanda: "10045", instante: "2026-10-22T10:05:00.000Z" },
  "os.step_recorded": {
    id: "10045-01",
    demanda: "10045",
    etapa: "chegada_origem",
    instante: "2026-10-22T10:40:00.000Z",
    canal: "escritorio",
    informado_por: "col_aaaaaaaaaaaaaaaa",
  },
  "os.item_executed": {
    id: "10045-01",
    demanda: "10045",
    linha: "ln_1",
    quantidade: "128",
    anterior: "96",
    instante: "2026-10-22T17:20:00.000Z",
    canal: "escritorio",
    informado_por: "col_aaaaaaaaaaaaaaaa",
  },
  "os.item_added_in_field": {
    id: "10045-01",
    demanda: "10045",
    linha: "cp_aaaaaaaaaaaaaaaa",
    quantidade: "10",
    nova_linha: true,
    lpu_item_id: "lpu_cadeira",
    instante: "2026-10-22T12:32:00.000Z",
    canal: "celular",
    informado_por: null,
  },
  "os.photo_attached": {
    id: "10045-01",
    demanda: "10045",
    foto: "ft_0123456789abcdef",
    etapa: "carregamento",
    ocorrencia: null,
    linha: "ln_1",
    instante: "2026-10-22T10:52:00.000Z",
    canal: "escritorio",
  },
  "os.presence_recorded": { id: "10045-01", demanda: "10045", colaborador_id: "col_aaaaaaaaaaaaaaaa", tipo: "entrada", instante: "2026-10-22T10:30:00.000Z", canal: "celular" },
  "os.completed": {
    id: "10045-01",
    demanda: "10045",
    instante: "2026-10-22T20:50:00.000Z",
    canal: "celular",
    informado_por: "col_aaaaaaaaaaaaaaaa",
    aceite: "assinatura",
    itens_a_menos: 1,
    fotos_do_final: 6,
  },
  "os.signed": { id: "10045-01", demanda: "10045", instante: "2026-10-22T20:50:00.000Z", canal: "celular" },
  "os.completed_without_acceptance": { id: "10045-01", demanda: "10045", instante: "2026-10-22T20:50:00.000Z", canal: "escritorio" },
  "os.completion_refused": { id: "10045-01", demanda: "10045", instante: "2026-10-22T20:52:00.000Z", canal: "celular" },
  "os.signature_attached": { id: "10045-01", demanda: "10045", instante: "2026-10-22T20:52:00.000Z" },
  "os.refused_completion_dismissed": { id: "10045-01", demanda: "10045" },
  "os.reviewed": {
    id: "10045-01",
    demanda: "10045",
    linhas: 5,
    divergencias: 2,
    corrigidas: 0,
    decisoes: { cobrar: 0, aditivo: 1, absorver: 0, proxima_os: 1, encerrar: 0 },
    minutos_planejados: 630,
    minutos_reais: 615,
    pessoas: 8,
  },
  "os.addendum_requested": { id: "10045-01", demanda: "10045", linhas: 1 },
  "os.warehouse_return_due": { id: "10050-02", demanda: "10050", instante: "2026-10-30T21:40:00.000Z", pedido: "ord_118" },
  "os.reopened": { id: "10045-01", demanda: "10045", demanda_reaberta: false },
  "demand.execution_reviewed": { id: "10045", de: "2026-10-22", ate: "2026-10-22", os: 1 },
  "os.occurrence_recorded": { id: "10045-01", demanda: "10045", ocorrencia: "oc_01", instante: "2026-10-22T11:00:00.000Z", canal: "celular" },
  "demand.direct_opened": { id: "10053", tipo: "paraquedas", tipo_calculado: "emergencial", linhas: 1 },
  "demand.storage_opened": { id: "10050", tipo: "planejada", linhas: 3, os: 2, retorno: true },
  "collaborator.cnh_expiring": { id: "col_aaaaaaaaaaaaaaaa", dia: "2026-10-23", dias: 12 },
  "vehicle.maintenance_due": { id: "vei_aaaaaaaaaaaaaaaa", dia: "2026-10-23", dias: -2 },
  "portal.service_requested": { id: "sol_aaaaaaaaaaaaaaaa", tipo_servico: "transporte", data: "2026-10-24", anexos: 1 },
  "portal.service_accepted": { id: "sol_aaaaaaaaaaaaaaaa", demanda: "10053" },
  "portal.service_declined": { id: "sol_aaaaaaaaaaaaaaaa" },
  "retention.applied": { id: "ret_20261026T062000", antes_de: "2026-07-28", avisos: 3, emails: 2, por_cliente: [{ cliente: "ITAU", avisos: 3, emails: 2 }] },
  "os.photos_removed": { id: "10050-01", demanda: "10050", fotos: 12, ficaram: 2, revisada_em: "2025-10-20" },
};

const doCliente = (type: OperacaoEventType) => type.startsWith("os.") || type.startsWith("demand.") || type.startsWith("portal.");

function wmsNoticeWords(): string[] {
  const source = readFileSync(fileURLToPath(new URL("../../../wms/src/index.ts", import.meta.url)), "utf8");
  const body = source.match(/function notificationKindForEvent\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(body, "notificationKindForEvent não encontrado em functions/wms/src/index.ts");
  return [...body[1].matchAll(/\.includes\("([^"]+)"\)/g)].map((match) => match[1].toLowerCase());
}

describe("eventos do cadastro da Operação", () => {
  it("todo tipo tem payload strict e o exemplo passa", () => {
    assert.deepEqual([...OPERACAO_EVENT_TYPES].sort(), Object.keys(EXEMPLOS).sort());
    for (const type of OPERACAO_EVENT_TYPES) {
      const schema = OPERACAO_EVENT_PAYLOADS[type] as z.ZodTypeAny;
      assert.ok(schema instanceof z.ZodObject, type);
      const parsed = OPERACAO_EVENT_PAYLOADS[type].safeParse(EXEMPLOS[type]);
      assert.equal(parsed.success, true, type);
      assert.equal(OPERACAO_EVENT_PAYLOADS[type].safeParse({ ...EXEMPLOS[type], cpf: "52998224725" }).success, false, type);
      assert.equal(OPERACAO_EVENT_PAYLOADS[type].safeParse({ ...EXEMPLOS[type], nome: "Ana Souza" }).success, false, type);
      assert.equal(OPERACAO_EVENT_PAYLOADS[type].safeParse({ ...EXEMPLOS[type], placa: "ABC1D23" }).success, false, type);
    }
  });

  it("o colaborador com o login do app trocado leva só os números das OS que ganharam o login novo", () => {
    const schema = OPERACAO_EVENT_PAYLOADS["collaborator.updated"];
    const base = EXEMPLOS["collaborator.updated"];
    assert.equal(schema.safeParse({ ...base, os_com_acesso: ["10045-01", "10045-02"] }).success, true);
    assert.equal(schema.safeParse({ ...base, os_com_acesso: [] }).success, false);
    assert.equal(schema.safeParse({ ...base, os_com_acesso: ["u-ana"] }).success, false);
  });

  it("título e descrição são fixos, sem nome, documento ou valor", () => {
    for (const type of OPERACAO_EVENT_TYPES) {
      const event = buildOperacaoEvent({
        operation_id: "op_teste",
        type,
        entity_id: EXEMPLOS[type].id as string,
        payload: EXEMPLOS[type] as never,
        actor: EVENTOS_DO_CLIENTE.includes(type)
          ? { uid: "c1", role: "cliente", name: "Roberto", email: "roberto@aurora.example" }
          : { uid: "u1", role: "interno", name: "Leonardo", email: "leonardo@dutelog.com.br" },
        customer_code: doCliente(type) ? "ITAU" : null,
        occurred_at: "2026-10-22T03:00:00.000Z",
      });
      assert.equal(event.source, OPERACAO_EVENT_SOURCE);
      assert.equal(event.customer_code, doCliente(type) ? "ITAU" : null);
      assert.equal(event.severity, "info");
      for (const text of [event.title, event.description, JSON.stringify(event.payload)]) {
        assert.equal(text.includes("Ana"), false, text);
        assert.equal(text.includes("529"), false, text);
        assert.equal(text.includes("ABC"), false, text);
        assert.equal(/R\$/.test(text), false, text);
      }
    }
  });

  it("nenhum tipo contém as palavras do roteador de avisos do WMS", () => {
    const words = wmsNoticeWords();
    for (const expected of ["order", "invoice", "receb", "inventory", "billing"]) {
      assert.ok(words.includes(expected), words.join(", "));
    }
    for (const type of OPERACAO_EVENT_TYPES) {
      for (const word of words) assert.equal(type.toLowerCase().includes(word), false, `${type} ${word}`);
    }
  });
});
