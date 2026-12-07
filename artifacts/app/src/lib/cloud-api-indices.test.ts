import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Cada consulta que as telas fazem pelo roteador do navegador (cloud-api.ts)
 * tem o índice composto no firestore.indexes.json. O emulador não confere
 * índice, e sem ele a tela não quebra: readPaged cai na leitura das mais
 * recentes (o hardCap da rota) e filtra em memória, e o que é mais antigo
 * some sem aviso. Tela nova, ou filtro novo numa tela, entra na lista.
 */

type Restricao =
  | { tipo: "where"; campo: string; op: string }
  | { tipo: "orderBy"; campo: string; direcao: "asc" | "desc" }
  | { tipo: "outra" };
type Consulta = { colecao: string; restricoes: Restricao[] };

type Servido = { id: string; data: () => Record<string, unknown> };

const { lidas, servidos, auth } = vi.hoisted(() => ({
  lidas: [] as Consulta[],
  auth: { currentUser: null as { uid: string } | null },
  /** O que cada coleção devolve; sem entrada, nada. */
  servidos: {} as Record<string, Servido[]>,
}));

vi.mock("./firebase", () => ({ firebaseAuth: auth, firestore: {} }));
vi.mock("./functions-api", () => ({ callFunctionsApi: vi.fn(async () => null) }));
vi.mock("firebase/firestore", async (importOriginal) => {
  const original = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...original,
    doc: (_db: unknown, caminho: string, id: string) => ({ caminho, id }),
    getDoc: async ({ caminho, id }: { caminho: string; id: string }) => {
      const entry = servidos[caminho]?.find(row => row.id === id);
      return { exists: () => Boolean(entry), data: () => entry?.data() };
    },
    collection: (_db: unknown, caminho: string) => ({ caminho }),
    documentId: () => "__name__",
    where: (campo: unknown, op: string) => ({ tipo: "where", campo: String(campo), op }),
    orderBy: (campo: unknown, direcao: "asc" | "desc" = "asc") => ({ tipo: "orderBy", campo: String(campo), direcao }),
    limit: () => ({ tipo: "outra" }),
    startAfter: () => ({ tipo: "outra" }),
    query: (alvo: { caminho: string }, ...restricoes: Restricao[]) => ({ colecao: alvo.caminho, restricoes }),
    getDocs: async (consulta: Consulta) => {
      lidas.push(consulta);
      return { docs: servidos[consulta.colecao] ?? [] };
    },
    getCountFromServer: async (consulta: Consulta) => {
      lidas.push(consulta);
      return { data: () => ({ count: 0 }) };
    },
  };
});

import { installCloudApi } from "./cloud-api";
import { LEGACY_CUSTOMER_CODE } from "./active-customer";
import { GRUPOS_DA_AGENDA, consultaDaAgenda } from "./eventos/agenda";
import { consultaDasEdicoesDoCliente, consultaDosEventosDoCliente, consultaDosPrecosDoCliente } from "./eventos/leitura";
import { documentsListUrl } from "./document-rows";

type Indice = {
  collectionGroup: string;
  queryScope: string;
  fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }>;
};

const INDICES = (
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../../firestore.indexes.json", import.meta.url)), "utf8")) as {
    indexes: Indice[];
  }
).indexes;

const IGUALDADE = new Set(["==", "in", "array-contains", "array-contains-any"]);
const DIRECAO = { asc: "ASCENDING", desc: "DESCENDING" } as const;
type Ordem = [campo: string, direcao: string];

/** Sem a ordem pelo id no fim quando ela segue a direção da anterior: o Firestore a põe sozinho. */
function semIdImplicito(ordens: Ordem[]): Ordem[] {
  const ultima = ordens.at(-1);
  if (!ultima || ultima[0] !== "__name__") return ordens;
  const anterior = ordens.at(-2);
  return (anterior ? anterior[1] : "ASCENDING") === ultima[1] ? ordens.slice(0, -1) : ordens;
}

/** O índice composto que a consulta pede, ou null quando os de campo único bastam. */
function indicePedido(consulta: Consulta): { igualdades: string[]; ordens: Ordem[] } | null {
  const filtros = consulta.restricoes.flatMap((restricao) => (restricao.tipo === "where" ? [restricao] : []));
  const igualdades = [...new Set(filtros.filter((filtro) => IGUALDADE.has(filtro.op)).map((filtro) => filtro.campo))].sort();
  const faixas = [...new Set(filtros.filter((filtro) => !IGUALDADE.has(filtro.op)).map((filtro) => filtro.campo))];
  let ordens = consulta.restricoes.flatMap((restricao): Ordem[] => (restricao.tipo === "orderBy" ? [[restricao.campo, DIRECAO[restricao.direcao]]] : []));
  // A contagem não ordena: com faixa, o Firestore ordena pelo campo dela.
  if (!ordens.length) ordens = faixas.map((campo): Ordem => [campo, "ASCENDING"]);
  ordens = semIdImplicito(ordens);
  // Só igualdades o Firestore junta pelos índices de campo único; sem
  // igualdade, uma ordem só usa o índice do próprio campo.
  if (!ordens.length || (!igualdades.length && ordens.length === 1)) return null;
  return { igualdades, ordens };
}

function serve(indice: Indice, pedido: { igualdades: string[]; ordens: Ordem[] }): boolean {
  const campos = semIdImplicito(indice.fields.map((campo): Ordem => [campo.fieldPath, campo.order ?? campo.arrayConfig ?? ""]));
  if (campos.length !== pedido.igualdades.length + pedido.ordens.length) return false;
  const iniciais = campos.slice(0, pedido.igualdades.length).map(([campo]) => campo).sort();
  const resto = campos.slice(pedido.igualdades.length);
  return iniciais.join() === pedido.igualdades.join() && resto.every(([campo, direcao], posicao) => campo === pedido.ordens[posicao]?.[0] && direcao === pedido.ordens[posicao]?.[1]);
}

/** O índice que falta para a consulta, escrito como no firestore.indexes.json, ou null. */
function indiceQueFalta(consulta: Consulta): string | null {
  const pedido = indicePedido(consulta);
  if (!pedido) return null;
  const doGrupo = INDICES.filter((indice) => indice.collectionGroup === consulta.colecao && indice.queryScope === "COLLECTION");
  if (doGrupo.some((indice) => serve(indice, pedido))) return null;
  const campos = [...pedido.igualdades.map((campo) => `${campo} ASCENDING`), ...pedido.ordens.map(([campo, direcao]) => `${campo} ${direcao}`)];
  return `${consulta.colecao} (${campos.join(", ")})`;
}

/** As consultas das telas, com a tela que as faz. */
const CONSULTAS_DAS_TELAS: Array<[tela: string, caminho: string]> = [
  ["Eventos › Adotar pedido: as solicitações do cliente", "/api/customer-requests?customer_code=Itau&limit=50"],
  ["Configurações › Usuários: os clientes do convite", "/api/customers?status=active&limit=250"],
  ["Receber: as solicitações abertas do cliente", "/api/customer-requests?customer_code=Itau&status=open&limit=200"],
  ["Exceções: as devoluções sem destino", "/api/return-items?status=pending_disposition&limit=500"],
  ["Documentos do financeiro", documentsListUrl("financeiro")],
  ["Estoque: as últimas movimentações do item", "/api/movements?cod_sku=ITAU-000001&limit=5"],
  ["Estoque › Histórico: o tipo", "/api/movements?tipo_mov=ENTRADA&limit=50&offset=0"],
  ["Estoque › Histórico: a busca", "/api/movements?search=ITAU-0001&limit=50&offset=0"],
  ["Estoque › Histórico: o tipo e a busca", "/api/movements?search=ITAU-0001&tipo_mov=ENTRADA&limit=50&offset=0"],
  ["Estoque, Etiquetas, Inventário, Pedidos (a caixa de cada item da lista de separação) e a contagem por caixa: as caixas do cliente", "/api/warehouse/boxes?customer_code=Itau&limit=1000"],
  ["Mapa, lista de separação e contagem por caixa: as posições na ordem de caminhada", "/api/warehouse/positions?limit=2000"],
  ["Mapa, Estoque, Relatórios e contagem por caixa: os saldos por prateleira", "/api/stock-balances?limit=2000"],
  ["Pedidos: a situação", "/api/orders?status=pending&limit=50&offset=0"],
];

beforeEach(() => {
  lidas.length = 0;
  auth.currentUser = null;
  for (const colecao of Object.keys(servidos)) delete servidos[colecao];
  vi.stubGlobal("window", { fetch: vi.fn(), location: { origin: "https://dute.test" } });
  installCloudApi();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("o índice de cada consulta das telas", () => {
  it.each(CONSULTAS_DAS_TELAS)("%s", async (_tela, caminho) => {
    const resposta = await window.fetch(caminho);
    expect(resposta.status).toBe(200);
    expect(lidas.length).toBeGreaterThan(0);
    expect(lidas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
  });

  // A rota das filas não cai em outra leitura quando falta índice: faltou um,
  // Pedidos, Receber e o Início param. Sem tarefa, as linhas nem são lidas;
  // estas três tarefas fazem as quatro leituras.
  it("Pedidos, Receber e o Início: as linhas, os itens e as reservas das tarefas das filas", async () => {
    const registro = (id: string, dados: Record<string, unknown>): Servido => ({ id, data: () => ({ id, ...dados }) });
    servidos.inbound_receipts = [registro("inb_creq_1", { status: "created", created_at: "2026-11-02T10:00:00.000Z" })];
    servidos.pick_tasks = [registro("pick_ord_creq_1", { order_id: "ord_creq_1", status: "planned" })];
    servidos.pack_tasks = [registro("pack_ord_creq_2", { order_id: "ord_creq_2", status: "ready" })];

    const resposta = await window.fetch("/api/warehouse/ops");
    expect(resposta.status).toBe(200);
    expect(lidas.map((consulta) => consulta.colecao)).toEqual(
      expect.arrayContaining(["inbound_items", "pick_lines", "order_items", "stock_reservations"]),
    );
    expect(lidas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
  });

  it("Estoque: limita o que o servidor lê a cada dimensão explícita e dispensa a contagem à parte", async () => {
    const client = "Outro cliente";
    const rows = [
      { id: "antigo" },
      { id: "principal", customer_code: LEGACY_CUSTOMER_CODE, stock_id: "store" },
      { id: "institucional", customer_code: LEGACY_CUSTOMER_CODE, stock_id: "secundario" },
      { id: "novo", customer_code: client, stock_id: "store" },
      { id: "externo", customer_code: client, stock_id: "secundario" },
    ];
    const scopes: Array<[string, string, string[], string[]]> = [
      [LEGACY_CUSTOMER_CODE, "store", [], ["antigo", "principal"]],
      [LEGACY_CUSTOMER_CODE, "secundario", ["stock_id"], ["institucional"]],
      [client, "store", ["customer_code"], ["novo"]],
      [client, "secundario", ["customer_code", "stock_id"], ["externo"]],
    ];

    for (const [path, collection] of [["skus", "skus"], ["products", "products"], ["stock-balances", "stock_balances"]]) {
      // O mock entrega até as linhas de outros estoques; a camada de compatibilidade também deve preservar o escopo.
      servidos[collection] = rows.map(row => ({ id: row.id, data: () => row }));
      for (const [customer, stock, fields, ids] of scopes) {
        lidas.length = 0;
        const params = new URLSearchParams({ view: "stock-items", limit: "2000", customer_code: customer, stock_id: stock });
        const response = await window.fetch(`/api/${path}?${params}`);
        expect(response.status).toBe(200);
        const page = await response.json();
        expect(page.items.map((row: {id: string}) => row.id)).toEqual(ids);
        expect(lidas).toHaveLength(1);
        expect(lidas[0].restricoes.filter(r => r.tipo === "where").map(r => r.campo)).toEqual(fields);
        expect(indiceQueFalta(lidas[0])).toBeNull();
      }
    }
  });

  it("Estoque: aplica à tabela de preços do administrador o mesmo escopo compatível com cadastros antigos", async () => {
    auth.currentUser = { uid: "admin-teste" };
    servidos.users = [{ id: "admin-teste", data: () => ({ role: "admin" }) }];
    const scopes: Array<[string, string, string[]]> = [
      [LEGACY_CUSTOMER_CODE, "store", []],
      [LEGACY_CUSTOMER_CODE, "institucional", ["stock_id"]],
      ["Outro cliente", "store", ["customer_code"]],
      ["Outro cliente", "institucional", ["customer_code", "stock_id"]],
    ];
    for (const [customer, stock, fields] of scopes) {
      lidas.length = 0;
      const params = new URLSearchParams({ view: "stock-items", customer_code: customer, stock_id: stock });
      const response = await window.fetch(`/api/products?${params}`);
      expect(response.status).toBe(200);
      const prices = lidas.find(read => read.colecao === "catalog_prices");
      expect(prices?.restricoes.filter(r => r.tipo === "where").map(r => r.campo)).toEqual(fields);
      expect(lidas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
    }
  });

  // Os Eventos (eventos, parte 1; spec, "Regras do Firestore, índices e
  // zeragem"): o índice nasce antes das telas. As consultas delas entram em
  // CONSULTAS_DAS_TELAS quando as telas entrarem (o portal na parte 4, a
  // agenda da Armazenagem na parte 7).
  it("Portal › Eventos: as edições, os eventos e os preços do cliente, ao vivo, têm índice", () => {
    const db = {} as Parameters<typeof consultaDasEdicoesDoCliente>[0];
    const consultas = [consultaDasEdicoesDoCliente(db, "Itau"), consultaDosEventosDoCliente(db, "Itau"), consultaDosPrecosDoCliente(db, "Itau")] as unknown as Consulta[];
    expect(consultas.map((consulta) => consulta.colecao)).toEqual(["client_event_editions", "client_events", "client_event_prices"]);
    expect(consultas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
  });

  // A agenda lê direto do Firestore, fora do roteador: CONSULTAS_DAS_TELAS não a vê.
  it("Armazenagem › Eventos: a agenda de todos os clientes, ao vivo, tem índice", () => {
    const db = {} as Parameters<typeof consultaDaAgenda>[0];
    const consultas = GRUPOS_DA_AGENDA.map((grupo) => consultaDaAgenda(db, grupo)) as unknown as Consulta[];
    expect(consultas.map((consulta) => consulta.colecao)).toEqual(GRUPOS_DA_AGENDA.map(() => "client_event_editions"));
    expect(consultas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
  });

  it("os Eventos: as edições do portal e os eventos do cliente", () => {
    const igual = (campo: string): Restricao => ({ tipo: "where", campo, op: "==" });
    const ordem = (campo: string, direcao: "asc" | "desc"): Restricao => ({ tipo: "orderBy", campo, direcao });
    const consultas: Consulta[] = [
      // O portal: as edições do cliente, e as de um status.
      { colecao: "client_event_editions", restricoes: [igual("customer_code"), ordem("updated_at", "desc")] },
      { colecao: "client_event_editions", restricoes: [igual("customer_code"), igual("status"), ordem("updated_at", "desc")] },
      // Os eventos ativos do cliente, pelo nome.
      { colecao: "client_events", restricoes: [igual("customer_code"), igual("status"), ordem("name", "asc")] },
    ];
    expect(consultas.map(indiceQueFalta).filter(Boolean)).toEqual([]);
  });

  it("a conta do índice: igualdade antes, depois a ordem, na direção dela", () => {
    const tipoEBusca: Consulta = {
      colecao: "movements",
      restricoes: [
        { tipo: "where", campo: "tipo_mov", op: "==" },
        { tipo: "where", campo: "cod_sku", op: ">=" },
        { tipo: "where", campo: "cod_sku", op: "<" },
        { tipo: "orderBy", campo: "cod_sku", direcao: "asc" },
        { tipo: "orderBy", campo: "__name__", direcao: "asc" },
      ],
    };
    expect(indicePedido(tipoEBusca)).toEqual({ igualdades: ["tipo_mov"], ordens: [["cod_sku", "ASCENDING"]] });
    // A mesma ordem ao contrário pede outro índice.
    const aoContrario: Consulta = {
      colecao: "movements",
      restricoes: [
        { tipo: "where", campo: "tipo_mov", op: "==" },
        { tipo: "orderBy", campo: "data", direcao: "asc" },
        { tipo: "orderBy", campo: "__name__", direcao: "asc" },
      ],
    };
    expect(indiceQueFalta(aoContrario)).toBe("movements (tipo_mov ASCENDING, data ASCENDING)");
    // Uma ordem só, sem igualdade, usa o índice do próprio campo.
    expect(indicePedido({ colecao: "movements", restricoes: [{ tipo: "orderBy", campo: "data", direcao: "desc" }, { tipo: "orderBy", campo: "__name__", direcao: "desc" }] })).toBeNull();
  });
});
