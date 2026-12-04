import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import { buildShipmentDraft } from "./domain/agent-drafts.js";
import { agentToolsForRole } from "./domain/agent-dute.js";

const PORTAL = [
  "resumo_estoque",
  "buscar_itens",
  "listar_pedidos",
  "ver_pedido",
  "movimentacoes",
  "faturas",
  "documentos",
  "conversas_anteriores",
  "sugerir_anotacao",
  "sugerir_rotina",
  "consultar_playbook",
];

describe("consultas do Agent Dute por papel", () => {
  it("cliente tem o que o portal mostra e os rascunhos", () => {
    assert.deepEqual(agentToolsForRole("cliente"), [...PORTAL, "rascunho_pedido", "rascunho_envio"]);
  });

  it("o cliente sem as faturas no contrato não consulta faturas; com elas, consulta", () => {
    assert.equal(agentToolsForRole("cliente", ["wms"]).includes("faturas"), false);
    assert.equal(agentToolsForRole("cliente", ["wms", "financeiro"]).includes("faturas"), true);
    assert.deepEqual(agentToolsForRole("cliente", ["wms"]), [...PORTAL.filter((name) => name !== "faturas"), "rascunho_pedido", "rascunho_envio"]);
  });

  it("rascunhos são só do cliente", () => {
    for (const role of ["owner", "admin", "interno", "suporte", "wms", "financeiro"]) {
      assert.equal(agentToolsForRole(role).some((name) => name.startsWith("rascunho_")), false, role);
    }
  });

  it("WMS tem o chão do armazém, sem faturas nem prévia", () => {
    const tools = agentToolsForRole("wms");
    for (const name of ["recebimentos", "tarefas_armazem", "enderecos", "conversas_anteriores"]) assert.ok(tools.includes(name as never), name);
    for (const name of ["faturas", "previa_faturamento", "fila_solicitacoes", "eventos"]) {
      assert.equal(tools.includes(name as never), false, name);
    }
  });

  it("financeiro tem o portal e a prévia, sem a operação", () => {
    assert.deepEqual(agentToolsForRole("financeiro"), [...PORTAL, "previa_faturamento"]);
  });

  it("coordenação tem a operação; as faturas e a prévia só para quem lê faturamento", () => {
    for (const role of ["owner", "admin", "suporte", "interno"]) {
      const tools = agentToolsForRole(role);
      for (const name of ["fila_solicitacoes", "recebimentos", "tarefas_armazem", "enderecos", "eventos"]) {
        assert.ok(tools.includes(name as never), `${role}: ${name}`);
      }
      // O interno não lê faturamento (canReadBilling nas regras): o valor das faturas não chega a ele pelo agente.
      assert.equal(tools.includes("faturas"), role !== "interno", `${role}: faturas`);
      assert.equal(tools.includes("previa_faturamento"), role !== "interno", role);
    }
  });

  it("papel desconhecido não consulta nada", () => {
    assert.deepEqual(agentToolsForRole("visitante"), []);
  });
});

it("o rascunho de envio do WMS recusa a linha inválida inteira e aceita o teto", async () => {
  const consulta = { where: () => consulta, limit: () => consulta, get: async () => ({ docs: [] }) };
  const db = { collection: () => consulta } as unknown as Firestore;
  const cliente = { audience: "customer" as const, customerCode: "CLIENTE-TESTE" };
  for (const quantidade of [-5, 0, 2.5, 1_000_001]) {
    await assert.rejects(buildShipmentDraft(db, cliente, {
      itens: [{ nome: "Item A", quantidade: 1 }, { nome: "Item B", quantidade }],
    }), /inteiro entre 1 e 1.000.000/);
  }
  const envio = await buildShipmentDraft(db, cliente, { itens: [{ nome: "Item A", quantidade: 1_000_000 }] });
  assert.equal(envio.linhas[0]?.quantidade, 1_000_000);
});
