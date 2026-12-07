// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { Anunciador } from "@/lib/carregando/anunciador";
import { CARREGANDO } from "@/lib/carregando/tempo";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { gravarRefluxos, type RefluxosGravados } from "@/test/refluxo";
import { textosDaTela, textosForaDaLista } from "@/test/textos";

/**
 * A solicitação que nasce do envio da edição do evento em Pedidos › Para
 * aprovar (eventos, parte 6): a linha diz o título, "Evento · nome · label",
 * e não a descrição da entrega; a comum continua pela descrição. Dados
 * sintéticos.
 */

type Decisao = {
  id: string;
  acao: string;
  corpo: Record<string, unknown>;
  responder: (corpo: unknown, status?: number) => void;
};

const estado = vi.hoisted(() => ({
  toast: vi.fn(),
  solicitacoes: [] as Array<Record<string, unknown>>,
  ops: { queues: {}, alerts: [] } as Record<string, unknown>,
  avancos: [] as string[],
  respostasDoAvanco: [] as Array<(corpo: unknown, status?: number) => void>,
  decisoes: [] as Decisao[],
  leituras: [] as string[],
  /** Com a lista, a leitura das filas espera até o teste soltar (a releitura que chega depois). */
  opsPresas: null as Array<() => void> | null,
  papel: "admin",
  /** As solicitações lidas pelo id (o "Para quando" de quem não lê a lista), pela chave da leitura. */
  documentos: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { publicMetadata: { role: estado.papel } } }) }));
// Como na produção: os Eventos ligados e a Operação desligada (o link da ficha não depende da Operação).
vi.mock("@/lib/liberacao", async (importOriginal) => ({ ...(await importOriginal<object>()), EVENTOS_LIBERADO: true, OPERACAO_LIBERADO: false }));
vi.mock("@/lib/active-customer-context", () => ({ useActiveCustomer: () => ({ active: { code: "BTG", name: "BTG Pactual" }, code: "BTG" }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: estado.toast }) }));
vi.mock("@/lib/operacao/leitura", () => ({
  useLeitura: () => ({ itens: [], erro: false }),
  useDocumento: (chave: string | null, _referencia: unknown, mapear: (id: string, data: Record<string, unknown>) => unknown) => {
    const data = chave ? estado.documentos[chave] : undefined;
    return { item: data ? mapear(String(data.id), data) : undefined, erro: false, tentando: false, tentar: async () => undefined, falta: null, lidaEm: null };
  },
}));
vi.mock("@/features/warehouse-ops/opening-inventory-status", () => ({
  useOpeningInventorySession: () => ({ data: undefined }),
  OpeningInventoryNotice: () => null,
}));

import Pedidos, { noMeioDaFrase } from "./pedidos";
import { requestTitle } from "./customer-requests";

const AGORA = new Date("2026-11-13T13:00:00.000Z");

function solicitacao(numero: string, unidades: number) {
  return {
    id: `req_${numero}`,
    type: "retirada",
    customer_code: "BTG Pactual",
    title: "Kit boas-vindas",
    description: `Pedido ${numero}`,
    status: "open",
    stock_reservation_status: "reserved",
    created_at: new Date(AGORA.getTime() - 25 * 60_000).toISOString(),
    items: [
      { sku_code: "BTG-000001", quantity: unidades - 2 },
      { sku_code: "BTG-000002", quantity: 1 },
      { sku_code: "BTG-000003", quantity: 1 },
    ],
  };
}

function solicitacaoDoEvento() {
  return { ...solicitacao("evento", 1200), title: "Evento · B2B Conference Necton · 2027", description: "Evento B2B Conference Necton, edição 2027: entrega em Hotel Unique", event_edition_id: "ced_0123456789abcdef", items: [{ sku_code: "BTG-000001", quantity: 1200 }] };
}

function resposta(corpo: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => corpo, text: async () => JSON.stringify(corpo) };
}

async function servir(entrada: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(entrada), "http://localhost");
  const metodo = (init?.method ?? "GET").toUpperCase();
  if (url.pathname === "/api/warehouse/ops") {
    const presas = estado.opsPresas;
    if (presas) await new Promise<void>((soltar) => presas.push(soltar));
    return resposta(estado.ops);
  }
  const avanco = url.pathname.match(/^\/api\/warehouse\/tasks\/([^/]+)\/advance$/);
  if (avanco && metodo === "POST") {
    // A entrega fica em andamento até o teste responder.
    estado.avancos.push(decodeURIComponent(avanco[1]));
    return new Promise((resolver) => estado.respostasDoAvanco.push((corpo, status) => resolver(resposta(corpo, status))));
  }
  if (url.pathname === "/api/stock-balances") return resposta({ items: [], has_more: false });
  if (url.pathname === "/api/customer-requests") return resposta({ items: estado.solicitacoes.map((item) => ({ ...item })) });
  const decisao = url.pathname.match(/^\/api\/customer-requests\/([^/]+)\/(approve|reject)$/);
  if (decisao && metodo === "POST") {
    return new Promise((resolver) => {
      estado.decisoes.push({
        id: decodeURIComponent(decisao[1]),
        acao: decisao[2],
        corpo: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        responder: (corpo, status = 200) => resolver(resposta(corpo, status)),
      });
    });
  }
  const leitura = url.pathname.match(/^\/api\/customer-requests\/([^/]+)$/);
  if (leitura && metodo === "GET") {
    const id = decodeURIComponent(leitura[1]);
    estado.leituras.push(id);
    const achada = estado.solicitacoes.find((item) => item.id === id);
    return achada ? resposta({ ...achada }) : resposta({ message: "Registro não encontrado." }, 404);
  }
  throw new Error(`API inesperada: ${metodo} ${url.pathname}`);
}

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;
let cliente: QueryClient;

async function passar(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** A linha da solicitação: o primeiro ancestral do título que tem botões. */
function linha(titulo: string): HTMLElement {
  const nome = Array.from(container!.querySelectorAll("p")).find((p) => p.firstChild?.textContent === titulo);
  let no = nome?.parentElement ?? null;
  while (no && !no.querySelector("button")) no = no.parentElement;
  if (!no) throw new Error(`sem a linha ${titulo}`);
  return no;
}

/** O rótulo do botão em repouso: a camada de repouso do botão de ação, ou o texto do botão comum. */
function rotuloDeRepouso(botao: HTMLButtonElement): string {
  return (botao.querySelector('[data-camada="repouso"]')?.textContent ?? botao.textContent ?? "").trim();
}

/** O rótulo que está na tela: a camada atual do botão de ação, ou o texto do botão comum. */
function rotuloAtual(botao: HTMLButtonElement): string {
  return (botao.querySelector(".botao-acao-camada[data-atual]")?.textContent ?? botao.textContent ?? "").trim();
}

function botao(titulo: string, rotulo: "Aprovar" | "Recusar"): HTMLButtonElement {
  const achado = Array.from(linha(titulo).querySelectorAll("button")).find((item) => rotuloDeRepouso(item) === rotulo);
  if (!achado) throw new Error(`sem ${rotulo} em ${titulo}`);
  return achado;
}

async function tocar(alvo: HTMLButtonElement) {
  await act(async () => {
    alvo.click();
  });
}

function grupoParaAprovar(): HTMLElement {
  const grupo = Array.from(container!.querySelectorAll("section")).find((section) => section.querySelector("h2")?.textContent?.startsWith("Para aprovar"));
  if (!grupo) throw new Error("sem o grupo Para aprovar");
  return grupo;
}

function anuncio(): string {
  return container!.querySelector("[data-anunciador]")?.textContent ?? "";
}

/** Livre: nem desabilitado nem travado. */
function livre(alvo: HTMLButtonElement) {
  return !alvo.hasAttribute("disabled") && alvo.getAttribute("aria-disabled") !== "true";
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(AGORA);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(servir));
  estado.toast.mockReset();
  estado.decisoes.length = 0;
  estado.leituras.length = 0;
  estado.avancos.length = 0;
  estado.respostasDoAvanco.length = 0;
  estado.opsPresas = null;
  estado.papel = "admin";
  estado.documentos = {};
  estado.ops = { queues: {}, alerts: [] };
  estado.solicitacoes = [solicitacao("1042", 12), solicitacaoDoEvento()];
  cliente = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  await act(async () => {
    raiz!.render(
      <QueryClientProvider client={cliente}>
        <Anunciador />
        <Pedidos />
      </QueryClientProvider>,
    );
  });
  for (let vez = 0; vez < 20 && !container.textContent?.includes("Pedido 1042"); vez += 1) await passar(10);
  expect(container.textContent).toContain("Pedido 1042");
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container?.remove();
  container = null;
  cliente.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a solicitação do evento em Para aprovar", () => {
  const PERMITIDOS: ReadonlyArray<string | RegExp> = [
    "Para aprovar",
    /^\d+$/,
    /^Pedido 104[235]$/,
    /^Retirada · BTG Pactual · Origem · STORE · \d+ itens · \d+ un\.$/,
    "há 25 min",
    /^· há \d+ min$/,
    "·",
    "Recusar",
    "Recusando…",
    "Recusado",
    "Não recusado",
    "Aprovar",
    "Aprovando…",
    "Aprovado",
    "Não aprovado",
    "Conferir",
    "Aprovando pedido 1042…",
    "Demorando mais que o normal",
    /^\d+:\d{2}$/,
    "Sem confirmação",
    "Saldo insuficiente para 12 un.",
  ];

  it("a solicitação do evento diz 'Evento · nome · label' em Para aprovar; a comum continua pela descrição", async () => {
    const grupo = grupoParaAprovar();
    expect(grupo.contains(linha("Evento · B2B Conference Necton · 2027"))).toBe(true);
    expect(grupo.textContent).not.toContain("entrega em Hotel Unique");
    expect(grupo.contains(linha("Pedido 1042"))).toBe(true);
    expect(grupo.textContent).not.toContain("Kit boas-vindas");
    expect(textosForaDaLista(grupo.outerHTML, [...PERMITIDOS, "Evento", "Evento · B2B Conference Necton · 2027", /^Retirada · BTG Pactual · Origem · STORE · 1 item · 1\.200 un\.$/])).toEqual([]);
    const html = grupo.outerHTML;
    // O axe usa o relógio de verdade.
    vi.useRealTimers();
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("requestTitle prefere o título só na solicitação do evento", () => {
    expect(requestTitle({ id: "a", title: "T", description: "D" })).toBe("D");
    expect(requestTitle({ id: "a", title: "T", description: "D", event_edition_id: "ced_x" })).toBe("T");
  });
});

/** A tarefa de separação do pedido que nasceu da solicitação do evento. */
const SEPARACAO_DO_EVENTO = {
  id: "pick_ord_evento",
  reference: "pick_ord_evento",
  order_id: "ord_evento",
  customer_request_id: "req_evento_aprovada",
  title: "PED-0007",
  status: "planned",
  can_advance: true,
  exception_count: 0,
  customer_code: "BTG",
  items: [],
};

/** Monta Pedidos de novo, com o papel e as filas de agora. */
async function remontar(esperado: string) {
  act(() => raiz?.unmount());
  raiz = createRoot(container!);
  cliente.clear();
  await act(async () => {
    raiz!.render(
      <QueryClientProvider client={cliente}>
        <Anunciador />
        <Pedidos />
      </QueryClientProvider>,
    );
  });
  for (let vez = 0; vez < 20 && !container!.textContent?.includes(esperado); vez += 1) await passar(10);
  expect(container!.textContent).toContain(esperado);
}

/** Os links "Evento" de cada grupo; a linha do pedido o repete no celular, embaixo dos itens. */
function linksDoEvento(grupo?: string): string[] {
  const raiz = grupo ? Array.from(container!.querySelectorAll("section")).find((section) => section.querySelector("h2")?.textContent?.startsWith(grupo)) : container!;
  return [
    ...new Set(
      Array.from(raiz?.querySelectorAll("a") ?? [])
        .filter((link) => link.textContent?.trim() === "Evento")
        .map((link) => link.getAttribute("href") ?? ""),
    ),
  ];
}

describe("o link da ficha do evento em Pedidos (eventos, parte 8)", () => {
  it("a solicitação do evento em Para aprovar e o pedido dela em Para separar levam à ficha; a comum não", async () => {
    estado.solicitacoes = [solicitacao("1042", 12), solicitacaoDoEvento(), { ...solicitacaoDoEvento(), id: "req_evento_aprovada", status: "approved" }];
    estado.ops = { alerts: [], queues: { picking: { key: "picking", tasks: [SEPARACAO_DO_EVENTO] } } };
    await remontar("PED-0007");
    expect(linksDoEvento("Para aprovar")).toEqual(["/eventos/edicao?id=ced_0123456789abcdef"]);
    expect(linksDoEvento("Para separar")).toEqual(["/eventos/edicao?id=ced_0123456789abcdef"]);
    expect(linha("Pedido 1042").textContent).not.toContain("Evento");
  });

  it("o wms, que não lê a lista das solicitações, chega à ficha pela solicitação lida pelo id", async () => {
    estado.papel = "wms";
    estado.ops = { alerts: [], queues: { picking: { key: "picking", tasks: [SEPARACAO_DO_EVENTO] } } };
    estado.documentos = {
      "customer_requests/req_evento_aprovada:para-quando": { id: "req_evento_aprovada", due_at: "2027-01-26T12:00:00.000Z", event_edition_id: "ced_0123456789abcdef" },
    };
    await remontar("PED-0007");
    expect(linksDoEvento("Para separar")).toEqual(["/eventos/edicao?id=ced_0123456789abcdef"]);
  });
});
