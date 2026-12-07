import { beforeEach, describe, expect, it, vi } from "vitest";

const chamadas = vi.hoisted(() => ({ nucleo: [] as Array<[string, Record<string, unknown>]>, wms: [] as Array<[string, RequestInit | undefined]> }));

vi.mock("../memoria/api", () => ({
  chamarNucleo: vi.fn(async (nome: string, dados: Record<string, unknown>) => {
    chamadas.nucleo.push([nome, dados]);
    if (nome.startsWith("list")) return { items: [{ id: "x" }] };
    if (nome === "seedDutePlaybooks") return { created: 7 };
    if (nome === "runDuteRoutineNow") return { id: dados.id, conversation_id: `routine_${String(dados.id)}` };
    return { id: "pb_novo123" };
  }),
}));

vi.mock("@/components/agent/chat", () => ({
  fetchChatJson: vi.fn(async (url: string, init?: RequestInit) => {
    chamadas.wms.push([url, init]);
    return {};
  }),
}));

const firestore = vi.hoisted(() => ({ soCache: false, docs: [] as Array<{ id: string; data: () => Record<string, unknown> }> }));

vi.mock("../firebase", () => ({ firebaseApp: {}, firebaseAuth: { currentUser: { uid: "uid-ana" } }, firestore: {} }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<typeof import("firebase/firestore")>()),
  collection: (_db: unknown, nome: string) => ({ nome }),
  query: (...partes: unknown[]) => ({ partes }),
  where: () => ({}),
  orderBy: () => ({}),
  limit: () => ({}),
  // Sem o servidor, o SDK responde do cache, com sucesso.
  getDocs: async () => ({ docs: firestore.docs, metadata: { fromCache: firestore.soCache } }),
  onSnapshot: () => () => undefined,
}));

// O stream da callable como o SDK entrega quando a function cai (ou passa do timeoutSeconds): os pedaços e o fim, sem a linha do resultado; o `data` fica pendente para sempre.
vi.mock("../firebase-functions", () => ({ functionsDoApp: () => ({}) }));
vi.mock("firebase/functions", () => ({
  httpsCallable: () => {
    const callable = () => Promise.resolve({ data: {} });
    callable.stream = async () => ({
      stream: (async function* () {
        yield { type: "tool", name: "listar_pedidos" };
      })(),
      data: new Promise(() => undefined),
    });
    return callable;
  },
}));

import { PRAZO_ESGOTADO } from "../conexao";
import { CLIENTE_DO_WMS, chaveNoAlvo, clienteDoEstoque, clienteDoNucleo, conversasDoModulo, mensagensDaConversa } from "./cliente";

/**
 * O cliente do Agent Dute no app (parte 5.5i): o do WMS segue os caminhos de
 * antes; o do núcleo leva o cliente e o módulo da conversa a cada callable, e
 * a rotina alterada fica no módulo dela.
 */

beforeEach(() => {
  chamadas.nucleo.length = 0;
  chamadas.wms.length = 0;
});

describe("as conversas e as mensagens do núcleo", () => {
  it("só as do módulo, da mais recente; a de antes do núcleo é da Armazenagem", () => {
    const lidas = [
      { id: "a", title: "Estoque", last_message_at: "2026-10-23T10:00:00.000Z" },
      { id: "b", title: "Orçamento", modulo: "comercial", last_message_at: "2026-10-23T12:00:00.000Z" },
      { id: "c", title: "", modulo: "wms", last_message_at: "2026-10-23T11:00:00.000Z", routine_id: "rot_1" },
      { id: "d", title: "Sem data", modulo: "wms", last_message_at: "" },
    ];
    expect(conversasDoModulo(lidas, "wms")).toEqual([
      { id: "c", title: "Conversa", last_message_at: "2026-10-23T11:00:00.000Z", routine_id: "rot_1" },
      { id: "a", title: "Estoque", last_message_at: "2026-10-23T10:00:00.000Z" },
    ]);
    expect(conversasDoModulo(lidas, "comercial").map((conversa) => conversa.id)).toEqual(["b"]);
    expect(conversasDoModulo(lidas, "financeiro")).toEqual([]);
  });

  it("as mensagens em ordem, a pergunta antes da resposta no empate, sem a leitura da nota", () => {
    const mensagens = mensagensDaConversa([
      { id: "r", role: "assistant", content: "Feito.", created_at_iso: "2026-10-23T10:00:00.000Z", tools_used: ["resumo_estoque"], draft: { tipo: "anotacao", texto: "x" } },
      { id: "p", role: "user", content: "Oi", created_at_iso: "2026-10-23T10:00:00.000Z", context: "[Nota fiscal anexada…]", attachments: [{ file_name: "nf.pdf", storage_path: "operational-documents/ITAU/nf.pdf", file_url: "https://x" }] },
    ]);
    expect(mensagens.map((mensagem) => mensagem.id)).toEqual(["p", "r"]);
    expect(mensagens[0]).toEqual({ id: "p", role: "user", content: "Oi", created_at: "2026-10-23T10:00:00.000Z", source: null, tools_used: [], draft: undefined, draft_sent: undefined, attachments: [{ file_name: "nf.pdf", storage_path: "operational-documents/ITAU/nf.pdf" }] });
    expect("context" in mensagens[0]!).toBe(false);
    expect(mensagens[1]!.tools_used).toEqual(["resumo_estoque"]);
  });
});

describe("o agente do núcleo", () => {
  const agente = clienteDoNucleo("comercial", "ITAU");

  it("cada alvo tem o cache dele; o do WMS fica com as chaves de antes", () => {
    expect(chaveNoAlvo(agente, ["agent-dute-routines"])).toEqual(["nucleo", "comercial", "ITAU", "agent-dute-routines"]);
    expect(chaveNoAlvo(CLIENTE_DO_WMS, ["agent-dute-routines"])).toEqual(["agent-dute-routines"]);
  });

  it("as rotinas levam o cliente e o módulo; a alterada fica no módulo dela", async () => {
    expect(await agente.rotinas.listar()).toEqual({ routines: [{ id: "x" }] });
    await agente.rotinas.salvar({ name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: true });
    await agente.rotinas.salvar({ id: "rot_0123456789abcdef0123", modulo: "wms", name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: false });
    expect(await agente.rotinas.rodar("rot_0123456789abcdef0123")).toEqual({ id: "rot_0123456789abcdef0123", conversation_id: "routine_rot_0123456789abcdef0123" });
    await agente.rotinas.excluir("rot_0123456789abcdef0123");
    expect(chamadas.nucleo).toEqual([
      ["listDuteRoutines", { customer_code: "ITAU", modulo: "comercial" }],
      ["saveDuteRoutine", { name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: true, customer_code: "ITAU", modulo: "comercial" }],
      ["saveDuteRoutine", { id: "rot_0123456789abcdef0123", name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: false, customer_code: "ITAU", modulo: "wms" }],
      ["runDuteRoutineNow", { id: "rot_0123456789abcdef0123" }],
      ["deleteDuteRoutine", { id: "rot_0123456789abcdef0123" }],
    ]);
  });

  it("as anotações e os playbooks do cliente; a decisão só com o que foi preenchido; o cartão pela mensagem", async () => {
    expect(await agente.anotacoes.listar()).toEqual({ notes: [{ id: "x" }] });
    await agente.anotacoes.decidir("note_1", "approve", { text: "  ", visibility: "todos" });
    await agente.anotacoes.sugerir!("msg_agent_1");
    await agente.anotacoes.escrever!({ text: "Coleta na doca 2 só depois das 14h", visibility: "equipe" });
    expect(await agente.playbooks.listar()).toEqual({ playbooks: [{ id: "x" }] });
    expect(await agente.playbooks.salvar({ title: "Devolução", when: "Quando devolve", steps: ["Abrir"], open_points: [], audience: "equipe" })).toEqual({ id: "pb_novo123" });
    await agente.playbooks.decidir("pb_novo123", "archive");
    expect(await agente.playbooks.carregar()).toEqual({ created: 7 });
    const [lista, decisao, sugestao, escrita, playbooks, salvo, decidido, carga] = chamadas.nucleo;
    expect(lista).toEqual(["listDuteNotes", { customer_code: "ITAU" }]);
    expect(decisao).toEqual(["decideDuteNote", { customer_code: "ITAU", id: "note_1", action: "approve", visibility: "todos" }]);
    expect(sugestao).toEqual(["suggestDuteNote", { agent_message_id: "msg_agent_1" }]);
    expect(escrita).toEqual(["writeDuteNote", { customer_code: "ITAU", text: "Coleta na doca 2 só depois das 14h", visibility: "equipe" }]);
    expect(playbooks).toEqual(["listDutePlaybooks", { customer_code: "ITAU" }]);
    expect(salvo![0]).toBe("saveDutePlaybook");
    expect(salvo![1]).toMatchObject({ customer_code: "ITAU", title: "Devolução", audience: "equipe" });
    expect(String(salvo![1].idempotency_key)).toMatch(/^[0-9a-f-]{36}$/);
    expect(decidido).toEqual(["decideDutePlaybook", { customer_code: "ITAU", id: "pb_novo123", action: "archive" }]);
    expect(carga).toEqual(["seedDutePlaybooks", { customer_code: "ITAU" }]);
  });
});

describe("o agente do WMS", () => {
  it("histórico e rotinas do portal carregam só o estoque escolhido e separam o cache por usuário", async () => {
    const agente = clienteDoEstoque("inst", "uid-A");
    expect(chaveNoAlvo(agente, ["chat"])).not.toEqual(chaveNoAlvo(clienteDoEstoque("inst", "uid-B"), ["chat"]));
    expect(chaveNoAlvo(agente, ["chat"])).not.toEqual(chaveNoAlvo(clienteDoEstoque("store", "uid-A"), ["chat"]));
    await agente.conversas();
    await agente.mensagens("conversa");
    await agente.rotinas.listar();
    await agente.rotinas.salvar({ name: "Institucional" });
    await agente.rotinas.rodar("rot_1");
    await agente.rotinas.excluir("rot_1");
    expect(chamadas.wms.map(([url, init]) => [url, init?.body ? JSON.parse(String(init.body)) : new Headers(init?.headers).get("x-stock-id")])).toEqual([
      ["/api/agent-dute/stock-history", { stock_id: "inst" }],
      ["/api/agent-dute/stock-history", { stock_id: "inst", conversation_id: "conversa" }],
      ["/api/agent-dute/routines", "inst"],
      ["/api/agent-dute/routines", { name: "Institucional", stock_id: "inst" }],
      ["/api/agent-dute/routines/rot_1/run", { stock_id: "inst" }],
      ["/api/agent-dute/routines/rot_1/delete", { stock_id: "inst" }],
    ]);
  });

  it("os caminhos de antes, sem o módulo da rotina, e sem cartão de anotação", async () => {
    await CLIENTE_DO_WMS.rotinas.salvar({ modulo: "wms", name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: true });
    await CLIENTE_DO_WMS.rotinas.rodar("rot_1");
    await CLIENTE_DO_WMS.anotacoes.decidir("note_1", "reject");
    expect(chamadas.wms.map(([url, init]) => [url, init?.body ? JSON.parse(String(init.body)) : undefined])).toEqual([
      ["/api/agent-dute/routines", { name: "Saldo", prompt: "Quanto tenho?", frequency: "daily", time: "08:00", active: true }],
      ["/api/agent-dute/routines/rot_1/run", {}],
      ["/api/agent-dute/notes/note_1/reject", {}],
    ]);
    expect(CLIENTE_DO_WMS.anotacoes.sugerir).toBeNull();
    expect(CLIENTE_DO_WMS.anotacoes.escrever).toBeNull();
    expect(chamadas.nucleo).toEqual([]);
  });
});

describe("as conversas do núcleo sem o servidor (carregamento v2, parte 12)", () => {
  it("a leitura que só achou o cache é falta de conexão, e não a lista velha ou vazia", async () => {
    const nucleo = clienteDoNucleo("wms", "BTG");
    firestore.docs = [{ id: "a", data: () => ({ title: "Estoque", last_message_at: "2026-11-13T10:00:00.000Z" }) }];
    firestore.soCache = false;
    expect((await nucleo.conversas()).conversations.map((conversa) => conversa.id)).toEqual(["a"]);
    firestore.soCache = true;
    await expect(nucleo.conversas()).rejects.toMatchObject({ code: expect.stringMatching(/^sem_(conexao|resposta)$/) });
    await expect(nucleo.mensagens("a")).rejects.toMatchObject({ code: expect.stringMatching(/^sem_(conexao|resposta)$/) });
    firestore.soCache = false;
  });
});

describe("a conversa com o núcleo quando o stream fecha sem o resultado", () => {
  it("a function que caiu ou passou do prazo dela vira o prazo esgotado, e não uma espera sem fim", async () => {
    const pedacos: unknown[] = [];
    const conversa = clienteDoNucleo("wms", "BTG").conversar({ message: "Quais pedidos estão atrasados?", conversation_id: "c1" }, (pedaco) => pedacos.push(pedaco));
    const resultado = await Promise.race([conversa.then(() => "resolveu", (erro: Error) => erro.message), new Promise((ok) => setTimeout(() => ok("pendente"), 50))]);
    expect(pedacos).toEqual([{ type: "tool", name: "listar_pedidos" }]);
    expect(resultado).toBe(PRAZO_ESGOTADO);
  });
});
