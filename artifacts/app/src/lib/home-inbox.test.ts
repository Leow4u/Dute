import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { buildHomeInbox, isAwaitingTriage } from "./home-inbox";
import type { WarehouseOpsResponse, WarehouseTask } from "./warehouse-ops/model";

function task(overrides: Partial<WarehouseTask> & { id: string }): WarehouseTask {
  return { status: "planned", can_advance: true, exception_count: 0, ...overrides };
}

function ops(queues: Record<string, WarehouseTask[]>, extra: Partial<WarehouseOpsResponse> = {}) {
  return {
    queues: Object.fromEntries(
      Object.entries(queues).map(([key, tasks]) => [key, { key, tasks }]),
    ),
    ...extra,
  } as WarehouseOpsResponse;
}

const busyOps = ops(
  {
    picking: [
      task({ id: "p1", reference: "pick_ord_1", title: "PED-1" }),
      task({ id: "p2", reference: "pick_ord_2", title: "PED-2" }),
      task({
        id: "p3",
        reference: "pick_ord_3",
        title: "PED-3",
        blocked_reason: "Falta física na rua B",
      }),
      // Legado derivado: não avança, fica fora da fila.
      task({ id: "p4", reference: "pick_ord_4", title: "PED-4", can_advance: false }),
    ],
    expedition: [
      task({ id: "s1", reference: "ship_ord_1", title: "PED-1", status: "ready_to_dispatch" }),
      task({ id: "s5", reference: "ship_ord_5", title: "PED-5", status: "dispatched" }),
      task({ id: "s6", reference: "ship_ord_6", title: "PED-6", status: "delivered" }),
    ],
    receiving: [
      task({ id: "r1", title: "NF 88213", status: "expected" }),
      task({ id: "r2", title: "NF 88100", status: "received" }),
    ],
  },
  {
    metrics: { agent_alerts: 2 },
    alerts: [{ id: "a1", title: "Saldo divergente em 3 SKUs" }],
  },
);

const requests = [
  { id: "q1", status: "submitted", title: "Retirada 40 un" },
  { id: "q2", status: undefined, title: "Recebimento NF 9" },
  { id: "q3", status: "approved", title: "Já aprovada" },
  { id: "q4", status: "Rejeitada", title: "Recusada" },
];

describe("buildHomeInbox", () => {
  it("lista o que precisa de ação para o admin, bloqueios primeiro", () => {
    const { items, summary } = buildHomeInbox({
      role: "admin",
      ops: busyOps,
      requests,
      agenteDoNucleo: false,
    });

    expect(items.map((item) => [item.id, item.title, item.href])).toEqual([
      ["blocked:ord_3", "Pedido PED-3 com exceção", "/pedidos"],
      ["triage", "2 solicitações para aprovar", "/solicitacoes"],
      ["to-pick", "1 pedido para separar", "/pedidos"],
      ["to-ship", "2 pedidos para entregar", "/pedidos"],
      ["receipts", "1 recebimento para conferir", "/wms/receber"],
      ["agent", "2 avisos para revisar", "/agente/painel"],
    ]);
    expect(items[0].detail).toBe("Falta física na rua B");
    expect(items[1].detail).toBe("Retirada 40 un · Recebimento NF 9");
    expect(items[5].detail).toBe("Saldo divergente em 3 SKUs e mais 1");
    expect(summary).toEqual({ toPick: 2, toShip: 1, inTransit: 1, openReceipts: 1 });
  });

  it("com o agente do núcleo, não conta a caixa antiga do agente", () => {
    // O radar do painel é este "Precisa de você": a linha voltaria para ele.
    const { items } = buildHomeInbox({ role: "admin", ops: busyOps, requests, agenteDoNucleo: true });
    expect(items.map((item) => item.id)).not.toContain("agent");
    expect(items.some((item) => item.href === "/agente/painel")).toBe(false);
  });

  it("com o agente do núcleo, as anotações e os playbooks para aprovar levam ao painel e ao Conhecimento", () => {
    const agentDecisions = {
      notes: ["A BTG pede a entrega na portaria até as 10h", "Nas NFs de uniformes, contar por tamanho"],
      playbooks: ["Aprovar solicitação", "Receber", "Recebimento com divergência", "Separar e embalar", "Entregar", "Pedido pelo portal", "Aviso de envio"],
    };
    const { items } = buildHomeInbox({ role: "admin", ops: busyOps, requests, agentDecisions, agenteDoNucleo: true });
    expect(items.slice(-2).map((item) => [item.id, item.tone, item.title, item.detail, item.href, item.actionLabel])).toEqual([
      ["agent-notes", "agent", "2 anotações do Agent Dute para aprovar", "A BTG pede a entrega na portaria até as 10h e mais 1", "/agente/painel", "Revisar"],
      ["agent-playbooks", "agent", "7 playbooks do Agent Dute para aprovar", "Aprovar solicitação · Receber e mais 5", "/agente/conhecimento", "Revisar"],
    ]);
    expect(buildHomeInbox({ role: "admin", agentDecisions: { notes: ["Só uma anotação"], playbooks: [] }, agenteDoNucleo: true }).items.map((item) => [item.title, item.detail])).toEqual([
      ["1 anotação do Agent Dute para aprovar", "Só uma anotação"],
    ]);
    // O armazém não decide o agente: as telas são da coordenação.
    expect(buildHomeInbox({ role: "wms", agentDecisions, agenteDoNucleo: true }).items).toEqual([]);
    // Sem o agente do núcleo, não há o que decidir por aqui.
    expect(buildHomeInbox({ role: "admin", agentDecisions, agenteDoNucleo: false }).items).toEqual([]);
  });

  it("fica vazia quando não há nada parado", () => {
    expect(buildHomeInbox({ role: "admin", ops: ops({}), requests: [] })).toEqual({
      items: [],
      summary: { toPick: 0, toShip: 0, inTransit: 0, openReceipts: 0 },
    });
  });

  it("não quebra sem dados carregados", () => {
    expect(buildHomeInbox({ role: "admin" }).items).toEqual([]);
  });

  it("só mostra itens cuja tela o papel consegue abrir", () => {
    // Nem os avisos do agente: o painel é da coordenação, como a memória dele nas regras.
    const financeiro = buildHomeInbox({ role: "financeiro", ops: busyOps, requests });
    expect(financeiro.items.map((item) => item.id)).toEqual([]);

    const wms = buildHomeInbox({ role: "wms", ops: busyOps, requests });
    expect(wms.items.map((item) => item.id)).toEqual([
      "blocked:ord_3",
      "to-pick",
      "to-ship",
      "receipts",
    ]);
  });

  it("mostra no máximo 3 pedidos bloqueados", () => {
    const blockedOps = ops({
      picking: [1, 2, 3, 4, 5].map((n) =>
        task({ id: `p${n}`, reference: `pick_ord_${n}`, title: `PED-${n}`, exception_count: 1 }),
      ),
    });
    const { items } = buildHomeInbox({ role: "admin", ops: blockedOps });
    expect(items.filter((item) => item.tone === "critical")).toHaveLength(3);
    expect(items[0].detail).toBe("1 exceção aberta");
  });
});

describe("o evento para confirmar (eventos, parte 7)", () => {
  const edicao = { id: "ced_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", customer_code: "BTG Pactual", status: "enviado" as const };
  const solicitacaoDaEdicao = { id: "q5", status: "open", title: "Retirada do evento", event_edition_id: "ced_1" };

  it("a edição enviada vira 'Evento para confirmar' para a coordenação, leva a /eventos e não aparece para o wms; a de outro status não conta", () => {
    expect(buildHomeInbox({ role: "admin", eventEditions: [edicao] }).items).toContainEqual({ id: "event-editions", tone: "attention", title: "1 evento para confirmar", detail: "B2B Conference DEMO-Banco Cerrado (BTG Pactual)", href: "/eventos", actionLabel: "Confirmar" });
    expect(buildHomeInbox({ role: "admin", eventEditions: [edicao, { ...edicao, id: "ced_2", event_name: "Convenção regional" }] }).items.find((item) => item.id === "event-editions")?.title).toBe("2 eventos para confirmar");
    expect(buildHomeInbox({ role: "wms", eventEditions: [edicao] }).items.map((item) => item.id)).not.toContain("event-editions");
    expect(buildHomeInbox({ role: "admin", eventEditions: [{ ...edicao, status: "no_evento" as const }] }).items.map((item) => item.id)).not.toContain("event-editions");
  });

  it("com duas edições, o detalhe separa uma da outra: o evento e o cliente entre parênteses, e ' · ' entre as edições; sem o nome, só o cliente; sem o cliente, só o nome", () => {
    const detalhe = (eventEditions: (typeof edicao)[]) => buildHomeInbox({ role: "admin", eventEditions }).items.find((item) => item.id === "event-editions")?.detail;
    const demoCerrado = { ...edicao, customer_code: "BTG" };
    const convencao = { ...edicao, id: "ced_2", event_name: "Convenção regional", customer_code: "DEMO-Banco Aurora" };
    expect(detalhe([demoCerrado, convencao])).toBe("B2B Conference DEMO-Banco Cerrado (BTG) · Convenção regional (DEMO-Banco Aurora)");
    expect(detalhe([demoCerrado, convencao, { ...demoCerrado, id: "ced_3", event_name: "Feira de Investimentos" }])).toBe("B2B Conference DEMO-Banco Cerrado (BTG) · Convenção regional (DEMO-Banco Aurora) e mais 1");
    expect(detalhe([{ ...demoCerrado, event_name: "" }, convencao])).toBe("BTG · Convenção regional (DEMO-Banco Aurora)");
    expect(detalhe([{ ...demoCerrado, customer_code: "" }])).toBe("B2B Conference DEMO-Banco Cerrado");
  });

  it("só quem confirma a edição (owner, admin e interno) vê o item; o suporte e o financeiro, não", () => {
    for (const role of ["owner", "admin", "interno"] as const) {
      expect(buildHomeInbox({ role, eventEditions: [edicao] }).items.map((item) => item.id), role).toEqual(["event-editions"]);
    }
    for (const role of ["suporte", "financeiro", "wms"] as const) {
      expect(buildHomeInbox({ role, eventEditions: [edicao] }).items, role).toEqual([]);
    }
  });

  it("fica logo depois das solicitações para aprovar, e a solicitação da edição não conta duas vezes (decisão 11)", () => {
    const { items } = buildHomeInbox({ role: "admin", ops: busyOps, requests: [...requests, solicitacaoDaEdicao], eventEditions: [edicao], agenteDoNucleo: false });
    expect(items.map((item) => item.id)).toEqual(["blocked:ord_3", "triage", "event-editions", "to-pick", "to-ship", "receipts", "agent"]);
    expect(items[1].title).toBe("2 solicitações para aprovar");
    expect(items[1].detail).toBe("Retirada 40 un · Recebimento NF 9");
    // Só a solicitação da edição: nada para aprovar em Pedidos no Início, só o evento para confirmar.
    expect(buildHomeInbox({ role: "admin", requests: [solicitacaoDaEdicao], eventEditions: [edicao] }).items.map((item) => item.title)).toEqual(["1 evento para confirmar"]);
    // Sem a edição (o campo nulo), a solicitação comum conta como sempre.
    expect(buildHomeInbox({ role: "admin", requests: [{ id: "q6", status: "open", title: "Retirada comum", event_edition_id: null }] }).items.map((item) => item.title)).toEqual(["1 solicitação para aprovar"]);
  });
});

describe("o retorno do evento para registrar (eventos, parte 9)", () => {
  const noEvento = (id: string, customer_code: string, event_name: string) => ({ id, status: "no_evento" as const, customer_code, event_name, label: "2027" });
  const eventEditions = [noEvento("ced_1", "BTG Pactual", "B2B Conference DEMO-Banco Cerrado"), noEvento("ced_2", "DEMO-Banco Aurora", "Convenção regional"), { ...noEvento("ced_3", "BTG Pactual", "Feira"), status: "enviado" as const }];

  it("a edição no evento pede o retorno a quem opera, de todos os clientes", () => {
    const item = buildHomeInbox({ role: "wms", eventEditions }).items.find((i) => i.id === "event-returns");
    expect([item?.tone, item?.title, item?.detail, item?.href, item?.actionLabel]).toEqual([
      "attention",
      "2 retornos de evento para registrar",
      "B2B Conference DEMO-Banco Cerrado (BTG Pactual) · Convenção regional (DEMO-Banco Aurora)",
      "/eventos",
      "Registrar retorno",
    ]);
    expect(buildHomeInbox({ role: "admin", eventEditions: eventEditions.slice(0, 1) }).items.map((i) => i.title)).toContain("Retorno do evento para registrar");
    for (const role of ["owner", "interno"] as const) expect(buildHomeInbox({ role, eventEditions }).items.map((i) => i.id), role).toContain("event-returns");
    for (const role of ["suporte", "financeiro", "comercial"] as const) expect(buildHomeInbox({ role, eventEditions }).items.map((i) => i.id), role).not.toContain("event-returns");
    // A enviada é da parte 7, que já filtra status === "enviado": só ela conta em "event-editions", e só para a coordenação.
    expect(buildHomeInbox({ role: "admin", eventEditions }).items.find((i) => i.id === "event-editions")?.title).toBe("1 evento para confirmar");
    expect(buildHomeInbox({ role: "wms", eventEditions: eventEditions.slice(2) }).items.map((i) => i.id)).not.toContain("event-returns");
  });

  it("fica logo depois do evento para confirmar", () => {
    expect(buildHomeInbox({ role: "admin", ops: busyOps, requests, eventEditions, agenteDoNucleo: false }).items.map((i) => i.id).slice(0, 6)).toEqual(
      expect.arrayContaining(["event-editions", "event-returns"]),
    );
    const ids = buildHomeInbox({ role: "admin", ops: busyOps, requests, eventEditions, agenteDoNucleo: false }).items.map((i) => i.id);
    expect(ids.indexOf("event-returns")).toBe(ids.indexOf("event-editions") + 1);
  });
});

describe("edições para fechar no Início", () => {
  const retornada = { id: "ced_1", customer_code: "BTG", event_name: "Encontro de parceiros", label: "2026", status: "retornado" as const };

  it("a coordenação vê as retornadas, depois dos retornos a registrar", () => {
    const eventEditions = [retornada, { ...retornada, id: "ced_2", status: "no_evento" as const }];
    const { items } = buildHomeInbox({ role: "admin", eventEditions });
    expect(items.map((item) => item.id)).toEqual(["event-returns", "event-closings"]);
    expect(items[1]).toEqual({ id: "event-closings", tone: "attention", title: "1 edição para fechar", detail: "Encontro de parceiros (BTG)", href: "/eventos", actionLabel: "Fechar" });
    for (const role of ["interno", "owner"] as const) {
      const duas = buildHomeInbox({ role, eventEditions: [retornada, { ...retornada, id: "ced_3", event_name: "Feira" }] });
      expect(duas.items[0]).toMatchObject({ title: "2 edições para fechar", detail: "Encontro de parceiros (BTG) · Feira (BTG)" });
    }
    for (const role of ["wms", "suporte", "financeiro"] as const) {
      expect(buildHomeInbox({ role, eventEditions }).items.map((item) => item.id)).not.toContain("event-closings");
    }
  });
});

describe("isAwaitingTriage", () => {
  it.each([
    [undefined, true],
    ["open", true],
    ["Enviada", true],
    ["em análise", true],
    ["approved", false],
    ["Encerrada", false],
    ["concluído", false],
    ["cancelled", false],
    ["Cancelada", false],
  ])("%s → %s", (status, expected) => {
    expect(isAwaitingTriage(status)).toBe(expected);
  });
});

describe("o Início da Armazenagem não traz mais o Comercial (parte 2.5)", () => {
  it("a página não lê nada do Comercial", () => {
    const home = readFileSync(new URL("../pages/home.tsx", import.meta.url), "utf8");
    expect(home).not.toMatch(/lib\/comercial/);
    expect(home).not.toMatch(/paraAprovar|contratos:|autorizacoes:|medicoes:/);
  });
});

