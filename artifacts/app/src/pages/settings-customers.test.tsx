// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fronteiras = vi.hoisted(() => ({
  pessoas: vi.fn(),
  escutar: vi.fn(),
  convites: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({ firestore: {}, firebaseApp: {}, firebaseAuth: null }));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "admin-1", publicMetadata: { role: "admin" } }, isLoaded: true }),
}));
vi.mock("@workspace/api-client-react", () => ({
  useListBillingUsers: fronteiras.pessoas,
  getListBillingUsersQueryKey: () => ["billing-users"],
  useUpdateUserRole: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/liberacao", async (original) => ({
  ...await original<typeof import("@/lib/liberacao")>(),
  PLATAFORMA_LIBERADA: true,
  COMERCIAL_LIBERADO: false,
  EVENTOS_LIBERADO: true,
  RECEBIMENTO_POR_CAIXA_LIBERADO: true,
}));
vi.mock("firebase/firestore", async (original) => ({
  ...await original<typeof import("firebase/firestore")>(),
  collection: vi.fn((_db: unknown, path: string) => ({ path })),
  where: vi.fn((field: string, operator: string, value: string) => ({ field, operator, value })),
  query: vi.fn((collection: unknown, ...constraints: unknown[]) => ({ collection, constraints })),
  onSnapshot: fronteiras.escutar,
  // Os convites pendentes (components/pessoas/dados.ts).
  getDocs: fronteiras.convites,
}));

import SettingsCustomers from "./settings-customers";
import { operationTemplate } from "@/lib/operations";
import { INTERVALO_DO_TOQUE_MS } from "@/lib/campo/toque-unico";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosForaDaLista } from "@/test/textos";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/**
 * Configurações › Clientes (docs/mockups/ConfigClientes.dc.html e
 * ConfigCliente.dc.html): a galeria de cartões e a página do cliente, com a
 * edição por seção, e o diálogo "Novo cliente". Os textos de cada estado
 * estão listados (a trava contra legenda) e o axe roda sobre cada um.
 */

type Cliente = Record<string, unknown> & { id: string; code: string; name: string };

const BTG: Cliente = {
  id: "btg", code: "BTG Pactual", name: "BTG", sku_prefix: "BTG", status: "active", portal_status: "active",
  operation_template: "uniformes", legal_name: "Banco BTG Pactual S.A.", document: "12.345.678/0001-90",
  primary_contact_name: "Ana Souza", primary_contact_email: "ana@btg.example", notes: "Retirada às terças.",
  modules: ["wms", "financeiro"], created_at: "2026-07-30T13:00:00.000Z",
};
const ITAU: Cliente = {
  id: "ITAU", code: "ITAU", name: "Itaú Unibanco", sku_prefix: "", status: "active", portal_status: "inactive",
  operation_template: "mobiliario", modules: ["wms", "operacao", "financeiro"],
};
const SAFRA: Cliente = {
  id: "SAFRA", code: "SAFRA", name: "Banco Safra", sku_prefix: "SAFRA", status: "archived", archived: true,
  portal_status: "inactive", operation_template: "uniformes",
};
const posicao = (code: string, aisle: string, customer_code: string | null, sequence: number) => ({
  id: code, code, aisle, shelf: sequence, length_m: 1.2, depth_m: 0.6, height_m: 0.5, sequence, customer_code,
});
const POSICOES = [
  posicao("A-01", "A", BTG.code, 1), posicao("A-02", "A", BTG.code, 2), posicao("A-03", "A", BTG.code, 3),
  posicao("B-01", "B", BTG.code, 4), posicao("C-01", "C", null, 5),
];
const caixa = (code: string, location_id: string) => ({
  id: code, code, customer_code: BTG.code, status: "stored", location_id, length_m: 0.5, width_m: 0.5, height_m: 0.35,
});
const CAIXAS = [caixa("CX-000001", "A-01"), caixa("CX-000002", "A-01"), caixa("CX-000003", "B-01")];
const PESSOAS = [
  { id: "p1", nome: "Ana Souza", email: "ana@btg.example", role: "cliente", customer_code: BTG.code },
  { id: "p2", nome: "Marcos Ribeiro", email: "marcos@btg.example", role: "cliente", customer_code: BTG.code },
  { id: "p3", nome: "Zeca", email: "zeca@btg.example", role: "cliente", customer_code: BTG.code, access_disabled: true },
  { id: "p4", nome: "Leonardo", email: "diretoria@dutelog.example", role: "admin" },
];
const CONVITES = [
  {
    id: "t".repeat(36), nome: "Tiago Moreira", email: "tiago@btg.example", role: "cliente", customer_code: BTG.code,
    status: "pending", email_status: "sent", email_requested_at: "2026-10-20T13:00:00.000Z",
  },
];
const CONTATO = {
  id: "ct_ana", customer_code: BTG.code, nome: "Ana Souza", email: "ana@btg.example", empresa: null, telefone: null,
  papel: "gestor_cliente", ativo: true, avisos: ["estoque_parado"],
};

let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
let clientes: Cliente[];
let falharClientes: boolean;
/** A mensagem da leitura dos clientes que falhou (a falta de conexão diz "Sem conexão…"). */
let mensagemDaFalhaDosClientes: string;
let falharPosicoes: boolean;
let respostaDoPatch: { status: number; body: unknown };
/** Com a lista, a criação do cliente espera até o teste soltar (o diálogo gravando, parte 13a). */
let criacaoPresa: Array<() => void> | null;
/** Com a lista, a gravação da seção espera até o teste soltar (o Salvar em andamento, parte 13e). */
let patchPreso: Array<() => void> | null;
/** As posições não respondem (a zona ainda lendo, parte 13e). */
let posicoesPresas: boolean;
/** A leitura dos clientes espera a vez: cada uma fica aqui até o teste a soltar. */
let clientesPresos: Array<() => void> | null;
let chamadas: Array<{ method: string; path: string; body: Record<string, unknown> | null }>;
let assinaturas: Array<{ value: string; next: (snapshot: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => void }>;

// Até 3 s: com a máquina ocupada (a suíte inteira), os marcos de 300 ms passam do 1 s padrão do waitFor.
async function esperar(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    assertion();
  }, { timeout: 3_000 });
}

function botao(label: string, scope: ParentNode = document) {
  return [...scope.querySelectorAll<HTMLButtonElement>("button")].find(
    (button) =>
      button.textContent?.trim() === label ||
      button.getAttribute("aria-label") === label ||
      // O confirmar dos diálogos é o BotaoDeAcao (parte 13a): o rótulo é o da camada atual.
      button.querySelector(".botao-acao-camada[data-atual]")?.textContent?.trim() === label,
  );
}

async function tocar(label: string, scope: ParentNode = document) {
  let button: HTMLButtonElement | undefined;
  await esperar(() => { button = botao(label, scope); expect(button, `botão ${label}`).toBeTruthy(); });
  await act(async () => button!.click());
}

function link(texto: string, scope: ParentNode = container) {
  return [...scope.querySelectorAll<HTMLAnchorElement>("a")].find((item) => item.textContent?.trim() === texto);
}

async function marcarModulo(rotulo: string) {
  const label = [...dialogo().querySelectorAll("label")].find((item) => item.textContent?.trim() === rotulo);
  expect(label, rotulo).toBeTruthy();
  const caixa = label!.querySelector<HTMLInputElement>('input[type="checkbox"]');
  expect(caixa, rotulo).toBeTruthy();
  await act(async () => caixa!.click());
}

async function preencher(id: string, value: string) {
  await act(async () => {
    const input = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
    expect(input, `campo ${id}`).not.toBeNull();
    const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function buscar(value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>('input[type="search"][aria-label="Buscar cliente"]')!;
    expect(input, "busca da galeria").toBeTruthy();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** O filtro da galeria pelo rótulo (o botão traz a contagem junto). */
async function filtrar(rotulo: string) {
  const botoes = [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Filtrar clientes"] button')];
  const button = botoes.find((item) =>
    item.textContent?.startsWith(rotulo),
  );
  expect(button, `filtro ${rotulo}`).toBeTruthy();
  await act(async () => button!.click());
  expect(botoes.filter((item) => item.getAttribute("aria-pressed") === "true")).toEqual([button]);
  expect(botoes.filter((item) => item.getAttribute("aria-pressed") === "false")).toHaveLength(3);
}

function cartoes() {
  return [...container.querySelectorAll<HTMLAnchorElement>('ul[aria-label="Clientes"] a')];
}

function secao(titulo: string) {
  const heading = [...container.querySelectorAll("h2")].find((item) => item.textContent?.trim() === titulo);
  expect(heading, `seção ${titulo}`).toBeTruthy();
  return heading!.closest("section")!;
}

function patches() {
  return chamadas.filter((chamada) => chamada.method === "PATCH");
}

function dialogo() {
  const elemento = document.querySelector<HTMLElement>('[role="dialog"]');
  expect(elemento, "o diálogo").not.toBeNull();
  return elemento!;
}

function detalhesDoCadastro(titulo: string) {
  const summary = [...dialogo().querySelectorAll("details > summary")].find(
    (elemento) => elemento.textContent?.trim().startsWith(titulo),
  );
  expect(summary, titulo).toBeTruthy();
  return { summary: summary! as HTMLElement, details: summary!.parentElement as HTMLDetailsElement };
}

/** O dado do diálogo pelo rótulo: o <dd> do <dt>. */
function dadoDoDialogo(rotulo: string) {
  const termo = [...dialogo().querySelectorAll("dt")].find((item) => item.textContent?.trim() === rotulo);
  expect(termo, `dado ${rotulo}`).toBeTruthy();
  return termo!.nextElementSibling as HTMLElement;
}

/** Troca o modelo pelo <select> que o Radix guarda para o formulário. */
async function escolherModelo(modelo: string) {
  await act(async () => {
    const select = [...dialogo().querySelectorAll<HTMLSelectElement>("select")].find((item) =>
      [...item.options].some((option) => option.value === modelo),
    );
    expect(select, `seletor do modelo ${modelo}`).toBeTruthy();
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, modelo);
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function montar(endereco = "/configuracoes/clientes") {
  window.history.replaceState(null, "", endereco);
  await act(async () => root.render(<QueryClientProvider client={client}><SettingsCustomers /></QueryClientProvider>));
}

async function abrirGaleria() {
  await montar();
  await esperar(() => expect(cartoes().length).toBeGreaterThan(0));
}

async function abrirCliente(code: string) {
  await montar(`/configuracoes/clientes?cliente=${encodeURIComponent(code)}`);
  await esperar(() => expect(container.querySelector("h1#cliente-titulo")).not.toBeNull());
}

async function publicarContatos(contatos: Array<typeof CONTATO>) {
  await esperar(() => expect(assinaturas.length).toBeGreaterThan(0));
  const ultima = assinaturas.at(-1)!;
  await act(async () => ultima.next({ docs: contatos.map(({ id, ...data }) => ({ id, data: () => data })) }));
}

beforeEach(() => {
  vi.stubEnv("VITE_FIREBASE_PROJECT_ID", "dute-prod");
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  clientes = [ITAU, SAFRA, BTG];
  falharClientes = false;
  mensagemDaFalhaDosClientes = "Sem acesso ao cadastro.";
  falharPosicoes = false;
  respostaDoPatch = { status: 200, body: { ok: true } };
  criacaoPresa = null;
  patchPreso = null;
  posicoesPresas = false;
  clientesPresos = null;
  chamadas = [];
  assinaturas = [];
  fronteiras.pessoas.mockReset().mockReturnValue({ data: { items: PESSOAS }, isLoading: false });
  fronteiras.convites.mockReset().mockResolvedValue({ docs: CONVITES.map(({ id, ...data }) => ({ id, data: () => data })) });
  // A escuta pede as mudanças de metadados (as opções antes do next, desde a parte 13i do carregamento v2).
  fronteiras.escutar.mockReset().mockImplementation((consulta: { constraints: Array<{ value: string }> }, ...resto: unknown[]) => {
    const next = (typeof resto[0] === "function" ? resto[0] : resto[1]) as (typeof assinaturas)[number]["next"];
    assinaturas.push({ value: consulta.constraints[0]!.value, next });
    return () => undefined;
  });
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = decodeURIComponent(new URL(String(input), "https://dute.test").pathname);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    chamadas.push({ method, path, body });
    const resposta = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
    if (path === "/api/customers" && method === "GET") {
      const presa = clientesPresos;
      if (presa) await new Promise<void>((soltar) => presa.push(soltar));
      return falharClientes ? resposta({ message: mensagemDaFalhaDosClientes }, 500) : resposta({ items: clientes });
    }
    if (path === "/api/customers" && method === "POST") {
      const presa = criacaoPresa;
      if (presa) await new Promise<void>((soltar) => presa.push(soltar));
      clientes = [...clientes, { ...(body as Cliente), id: String(body!.code) }];
      return resposta({ ok: true });
    }
    if (path.startsWith("/api/customers/") && method === "PATCH") {
      const presa = patchPreso;
      if (presa) await new Promise<void>((soltar) => presa.push(soltar));
      return resposta(respostaDoPatch.body, respostaDoPatch.status);
    }
    if (path.startsWith("/api/customers/") && method === "DELETE") return resposta({ ok: true });
    if (path === "/api/warehouse/positions") {
      if (posicoesPresas) return new Promise<Response>(() => undefined);
      return falharPosicoes ? resposta({ message: "Falhou." }, 500) : resposta({ items: POSICOES, has_more: false });
    }
    if (path === "/api/warehouse/boxes") return resposta({ items: CAIXAS, has_more: false });
    if (path === "/api/invites" && method === "POST") return resposta({ ok: true }, 201);
    return resposta({ items: [], has_more: false });
  }));
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  client.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

const TEXTOS_DA_GALERIA = [
  "Clientes", "Todos", "Com portal", "Sem portal", "Arquivados", /^\d+$/, "Novo cliente",
  // BTG
  "BT", "BTG", "BTG Pactual", "Portal ativo", "Uniformes e materiais", "btg", "prateleiras · Ruas A e B", "no portal",
  "sigla do SKU", "Armazenagem", "Financeiro", "4 prateleiras · 2 no portal",
  // Itaú, sem sigla nem zona
  "IU", "Itaú Unibanco", "ITAU", "Mobiliário", "—", "zona a definir", "A definir", "Operação",
];

const UNIFORMES = operationTemplate("uniformes")!;
const MOBILIARIO = operationTemplate("mobiliario")!;
const INSUMOS = operationTemplate("insumos")!;
const TEXTOS_DO_NOVO_CLIENTE = [
  "Novo cliente", "Identificação", "Operação e acesso", "Nome exibido", "Código operacional", "Sigla do SKU", "SKU gerado: BTG-000001",
  "Detalhes do modelo", "Dados fiscais, contato e observações", "Opcional",
  "Modelo de operação", "Uniformes e materiais", "Mobiliário", "Insumos internos (em construção)",
  "Portal do cliente", "Ativo", "Sem portal", "Módulos contratados", "Armazenagem", "Operação", "Financeiro",
  "Pacote de código do cliente", "Nenhum", "lib/operations/packs/btg.ts",
  "Razão social", "CNPJ", "Contato principal", "E-mail do contato", "Observações internas",
  ...[UNIFORMES, MOBILIARIO, INSUMOS].map((modelo) => `O que o modelo ${modelo.label} define`),
  "Pronto", "Disponível para piloto", "Em construção",
  // A ficha do modelo (rótulo e valor) é dado: vem do código do modelo, em lib/operations/templates.
  ...[UNIFORMES, MOBILIARIO, INSUMOS].flatMap((modelo) => modelo.defines.flatMap(({ label, value }) => [label, value])),
  "Cancelar", "Criar cliente", "Criando…", "Conferir", "Fechar",
];

describe("Configurações › Clientes, a galeria", () => {
  it("um cartão por cliente ativo, com os números e os módulos; sem tabela, sem legenda e sem violação de acessibilidade", async () => {
    await abrirGaleria();
    expect(container.querySelector("table")).toBeNull();
    expect(cartoes().map((cartao) => cartao.getAttribute("href"))).toEqual([
      "/configuracoes/clientes?cliente=BTG%20Pactual",
      "/configuracoes/clientes?cliente=ITAU",
    ]);
    const [btg, itau] = cartoes();
    for (const texto of ["BTG Pactual", "Portal ativo", "Uniformes e materiais", "btg", "prateleiras · Ruas A e B", "no portal", "Armazenagem", "Financeiro"]) {
      expect(btg!.textContent?.replace(/ /g, " ")).toContain(texto);
    }
    expect(btg!.querySelectorAll("dd")[0]!.textContent).toBe("4");
    expect(btg!.querySelectorAll("dd")[1]!.textContent).toBe("2");
    for (const texto of ["ITAU", "Sem portal", "Mobiliário", "zona a definir", "A definir", "Operação"]) {
      expect(itau!.textContent).toContain(texto);
    }
    expect(btg!.textContent).toContain("4 prateleiras · 2 no portal");
    const itauSemIndicadores = itau!.cloneNode(true) as HTMLElement;
    itauSemIndicadores.querySelector("dl")!.remove();
    expect(itauSemIndicadores.textContent).not.toMatch(/zona a definir|sigla a definir|0 no portal|0 prateleiras/i);
    const filtros = [...container.querySelectorAll('[role="group"][aria-label="Filtrar clientes"] button')];
    expect(filtros.map((button) => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([
      ["Todos2", "true"], ["Com portal1", "false"], ["Sem portal1", "false"], ["Arquivados1", "false"],
    ]);
    expect(textosForaDaLista(container.innerHTML, TEXTOS_DA_GALERIA)).toEqual([]);
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
  });

  it("os filtros e a busca escolhem os cartões; sem resultado, a tela diz isso", async () => {
    await abrirGaleria();
    await filtrar("Arquivados");
    expect(cartoes().map((cartao) => cartao.textContent?.includes("Banco Safra"))).toEqual([true]);
    expect(cartoes()[0]!.textContent).toContain("Arquivado");
    await filtrar("Com portal");
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0]!.textContent).toContain("BTG Pactual");
    await filtrar("Todos");
    await buscar("itau");
    expect(cartoes()).toHaveLength(1);
    expect(cartoes()[0]!.textContent).toContain("Itaú Unibanco");
    await buscar("12.345.678");
    expect(cartoes()[0]!.textContent).toContain("BTG Pactual");
    await buscar("zzz");
    expect(cartoes()).toHaveLength(0);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Nenhum cliente encontrado");
    await buscar("");
    await filtrar("Sem portal");
    expect(cartoes().map((cartao) => cartao.textContent?.includes("Itaú Unibanco"))).toEqual([true]);
  });

  it("combina Arquivados e busca pelo fim de nomes e códigos longos e abre o cadastro pelo código completo", async () => {
    const nomeBase = "AdministradoraDePatrimonioEmEmpreendimentosComerciais";
    const codigoBase = "AdministrativoPatrimonialRegiaoMetropolitana";
    const arquivado = { ...SAFRA, id: "antigo-norte", name: nomeBase + "SetorNorte", code: codigoBase + "-DivisãoNorte" };
    const outroArquivado = { ...SAFRA, id: "antigo-sul", name: nomeBase + "SetorSul", code: codigoBase + "-DivisãoSul" };
    const ativo = { ...ITAU, id: "atual-norte", name: nomeBase + "SetorNorteAtual", code: codigoBase + "-DivisãoNorteAtual" };
    clientes = [arquivado, ativo, outroArquivado];
    await abrirGaleria();
    await buscar("setornorte");
    expect(cartoes().map((cartao) => cartao.querySelector("h2")?.textContent)).toEqual([ativo.name]);
    await filtrar("Arquivados");
    expect(cartoes().map((cartao) => cartao.querySelector("h2")?.textContent)).toEqual([arquivado.name]);
    await buscar("divisaosul");
    expect(cartoes()).toHaveLength(1);
    const cartao = cartoes()[0]!;
    expect(cartao.querySelector("h2")?.textContent).toBe(outroArquivado.name);
    expect(cartao.textContent).toContain(outroArquivado.code);
    expect(cartao.textContent).toContain("Arquivado");
    expect(cartao.getAttribute("href")).toBe(`/configuracoes/clientes?cliente=${encodeURIComponent(outroArquivado.code)}`);
    await act(async () => cartao.click());
    await esperar(() => expect(container.querySelector("h1#cliente-titulo")?.textContent).toContain(outroArquivado.name));
    expect(new URLSearchParams(window.location.search).get("cliente")).toBe(outroArquivado.code);
  });

  it("a leitura que falhou mostra o aviso com 'Tentar de novo', nunca o vazio; tentar de novo lê outra vez", async () => {
    falharClientes = true;
    await montar();
    await esperar(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    expect(container.querySelector('[role="alert"]')!.textContent).toContain("Sem acesso ao cadastro.");
    expect(container.textContent).not.toContain("Nenhum cliente cadastrado");
    falharClientes = false;
    await tocar("Tentar de novo");
    await esperar(() => expect(cartoes()).toHaveLength(2));
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("sem cliente cadastrado, a tela diz isso e deixa o 'Novo cliente'", async () => {
    clientes = [];
    await montar();
    await esperar(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Nenhum cliente cadastrado"));
    expect(botao("Novo cliente")?.disabled).toBe(false);
    expect(container.querySelector('[aria-label="Filtrar clientes"]')).toBeNull();
    expect(textosForaDaLista(container.innerHTML, ["Clientes", "Novo cliente", "Nenhum cliente cadastrado"])).toEqual([]);
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
  });

  it("sem as posições lidas, o cartão não afirma a zona", async () => {
    falharPosicoes = true;
    await abrirGaleria();
    await esperar(() => expect(cartoes()[0]!.querySelectorAll("dt")[0]!.textContent).toBe("prateleiras"));
    expect(cartoes()[0]!.querySelectorAll("dd")[0]!.textContent).toBe("—");
    expect(container.textContent).not.toContain("zona a definir");
    expect(container.textContent).not.toContain("Ruas A e B");
    expect(cartoes()[0]!.textContent).toContain("2 no portal");
  });

  it("o cartão abre a página do cliente, e o caminho volta à galeria", async () => {
    await abrirGaleria();
    await act(async () => cartoes()[1]!.click());
    await esperar(() => expect(container.querySelector("h1#cliente-titulo")?.textContent).toContain("Itaú Unibanco"));
    expect(window.location.search).toBe("?cliente=ITAU");
    await act(async () => link("Clientes")!.click());
    await esperar(() => expect(cartoes()).toHaveLength(2));
    expect(window.location.search).toBe("");
  });

  it("'Novo cliente' abre com identificação e operação visíveis, detalhes fechados e dados em branco", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");
    const form = dialogo().querySelector<HTMLFormElement>("#customer-form")!;
    expect(form.noValidate).toBe(true);
    for (const nome of ["Identificação", "Operação e acesso"]) {
      expect([...form.querySelectorAll("h3")].some((titulo) => titulo.textContent?.trim() === nome)).toBe(true);
    }
    for (const id of ["c-name", "c-code", "c-prefix", "c-template", "c-portal"]) {
      expect(form.querySelector(`#${id}`), id).toBeTruthy();
      expect(form.querySelector(`#${id}`)?.closest("details"), id).toBeNull();
    }
    expect(detalhesDoCadastro("Detalhes do modelo").details.open).toBe(false);
    const fiscal = detalhesDoCadastro("Dados fiscais, contato e observações");
    expect(fiscal.details.open).toBe(false);
    expect(fiscal.summary.textContent).toContain("Opcional");
    expect(form.textContent).not.toContain("SKU gerado:");
    expect([...form.querySelectorAll("[placeholder]")].map((elemento) => elemento.getAttribute("placeholder")).join(" ")).not.toMatch(/Ita[uú]|BTG|Dutelog/i);
    const observacoes = fiscal.details.querySelector<HTMLTextAreaElement>("#c-notes")!;
    expect(observacoes.getAttribute("placeholder")).toBeNull();
    expect(observacoes.value).toBe("");
  });

  it("'Novo cliente' indica o primeiro campo inválido, leva o foco ao erro e evita a gravação", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");

    async function conferirErro(id: string, mensagem: string) {
      await tocar("Criar cliente", dialogo());
      await esperar(() => {
        const campo = dialogo().querySelector(`#${id}`)!;
        expect(campo.getAttribute("aria-invalid")).toBe("true");
        expect(document.activeElement).toBe(campo);
        const alerta = dialogo().querySelector('[role="alert"]')!;
        expect(alerta.textContent).toBe(mensagem);
        expect(campo.getAttribute("aria-describedby")?.split(" ")).toContain(alerta.id);
      });
      expect(chamadas.filter((chamada) => chamada.method === "POST")).toHaveLength(0);
    }
    await conferirErro("c-name", "Informe o nome do cliente.");
    await preencher("c-name", "Empresa Exemplo");
    await conferirErro("c-code", "Informe o código operacional do cliente.");
    await preencher("c-code", "EMP");
    await preencher("c-prefix", "E");
    expect(dialogo().textContent).not.toContain("SKU gerado:");
    await conferirErro("c-prefix", "Use 2 a 6 letras ou números, começando por letra.");
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
  });

  it("'Novo cliente' reabre o detalhe do e-mail inválido e conserva os dados até a correção", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");
    await preencher("c-name", "Empresa Exemplo");
    await preencher("c-code", "EXEMPLO");
    await marcarModulo("Operação");
    const fiscal = detalhesDoCadastro("Dados fiscais, contato e observações");
    await act(async () => fiscal.summary.click());
    await preencher("c-email", "contato-invalido");
    await preencher("c-notes", "Receber em dias úteis.");
    await act(async () => fiscal.summary.click());
    expect(fiscal.details.open).toBe(false);
    await tocar("Criar cliente", dialogo());
    const email = fiscal.details.querySelector<HTMLInputElement>("#c-email")!;
    await esperar(() => {
      expect(fiscal.details.open).toBe(true);
      expect(document.activeElement).toBe(email);
      expect(email.getAttribute("aria-invalid")).toBe("true");
      expect(dialogo().querySelector('[role="alert"]')?.textContent).toContain("E-mail do contato inválido.");
    });
    expect(chamadas.filter((chamada) => chamada.method === "POST")).toHaveLength(0);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
    expect(email.value).toBe("contato-invalido");
    expect(fiscal.details.querySelector<HTMLTextAreaElement>("#c-notes")?.value).toBe("Receber em dias úteis.");
    await preencher("c-email", "contato@example.org");
    await tocar("Criar cliente", dialogo());
    await esperar(() => expect(container.querySelector("h1#cliente-titulo")?.textContent).toContain("Empresa Exemplo"));
    const posts = chamadas.filter((chamada) => chamada.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({ name: "Empresa Exemplo", code: "EXEMPLO", primary_contact_email: "contato@example.org", notes: "Receber em dias úteis." });
    expect(posts[0]!.body).not.toHaveProperty("sku_prefix");
  });

  it("'Novo cliente' exige um módulo e grava a seleção corrigida sem perder o modelo", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");
    await preencher("c-name", "Empresa Exemplo");
    await preencher("c-code", "EXEMPLO");
    await escolherModelo("mobiliario");
    const grupo = [...dialogo().querySelectorAll("fieldset")].find(
      (campo) => campo.querySelector("legend")?.textContent?.trim() === "Módulos contratados",
    )!;
    expect(grupo).toBeTruthy();
    const modulos = [...grupo.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(modulos.map((campo) => campo.closest("label")?.textContent)).toEqual(["Armazenagem", "Operação", "Financeiro"]);
    expect(modulos.filter((campo) => campo.checked)).toHaveLength(0);
    await tocar("Criar cliente", dialogo());
    await esperar(() => expect(dialogo().querySelector('[role="alert"]')?.textContent).toContain("Marque ao menos um módulo contratado."));
    expect(grupo.contains(document.activeElement)).toBe(true);
    expect(grupo.matches('[aria-invalid="true"]') || grupo.querySelector('[aria-invalid="true"]') !== null).toBe(true);
    expect(chamadas.filter((chamada) => chamada.method === "POST")).toHaveLength(0);
    const armazenagem = modulos.find((campo) => campo.closest("label")?.textContent === "Armazenagem");
    expect(armazenagem).toBeTruthy();
    await act(async () => armazenagem!.click());
    expect(armazenagem!.checked).toBe(true);
    expect(dialogo().querySelector('[role="alert"]')).toBeNull();
    await tocar("Criar cliente", dialogo());
    await esperar(() => expect(chamadas.find((chamada) => chamada.method === "POST")?.body).toMatchObject({
      code: "EXEMPLO", operation_template: "mobiliario", modules: ["wms"],
    }));
  });

  it("'Novo cliente' cadastra, e o cliente criado abre na página dele", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");
    await preencher("c-name", "Banco Inter");
    await preencher("c-code", "INTER");
    expect((document.getElementById("c-prefix") as HTMLInputElement).value).toBe("BANCO");
    await marcarModulo("Armazenagem");
    await marcarModulo("Financeiro");
    await tocar("Criar cliente");
    await esperar(() => expect(container.querySelector("h1#cliente-titulo")?.textContent).toContain("Banco Inter"));
    const criacao = chamadas.find((chamada) => chamada.method === "POST")!;
    expect(criacao.body).toMatchObject({ code: "INTER", name: "Banco Inter", sku_prefix: "BANCO", operation_template: "uniformes", modules: ["wms", "financeiro"] });
    expect(window.location.search).toBe("?cliente=INTER");
  });

  it("'Novo cliente' gravando: o Esc, o toque fora, o X e o Cancelar não fecham, e o Cancelar fica aria-disabled (parte 13a)", async () => {
    criacaoPresa = [];
    await abrirGaleria();
    await tocar("Novo cliente");
    await preencher("c-name", "Banco Inter");
    await preencher("c-code", "INTER");
    await marcarModulo("Armazenagem");
    await marcarModulo("Financeiro");
    await tocar("Criar cliente");
    await esperar(() => {
      expect(criacaoPresa).toHaveLength(1);
      expect(dialogo().hasAttribute("data-ocupado")).toBe(true);
    });
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    });
    for (const rotulo of ["Fechar", "Cancelar"]) {
      const elemento = botao(rotulo, dialogo())!;
      expect(elemento.getAttribute("aria-disabled"), rotulo).toBe("true");
      expect(elemento.disabled, rotulo).toBe(false);
      await act(async () => elemento.click());
    }
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(botao("Criar cliente", dialogo())!.disabled).toBe(false);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
    for (const soltar of criacaoPresa!.splice(0)) soltar();
    await esperar(() => expect(container.querySelector("h1#cliente-titulo")?.textContent).toContain("Banco Inter"));
  });

  it("'Novo cliente' só tem rótulos, dados e ações: o pacote é o arquivo ou 'Nenhum', e sem violação de acessibilidade", async () => {
    await abrirGaleria();
    await tocar("Novo cliente");
    expect(textosForaDaLista(dialogo().innerHTML, TEXTOS_DO_NOVO_CLIENTE)).toEqual([]);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
    const modelo = detalhesDoCadastro("Detalhes do modelo");
    await act(async () => modelo.summary.click());
    expect(modelo.details.open).toBe(true);
    const pacote = dadoDoDialogo("Pacote de código do cliente");
    expect(pacote.closest("details")).toBe(modelo.details);
    expect(pacote.textContent).toBe("Nenhum");
    function conferirFicha(template: typeof UNIFORMES) {
      expect(modelo.details.querySelector("h4")?.textContent).toBe(`O que o modelo ${template.label} define`);
      for (const { label, value } of template.defines) {
        const dado = dadoDoDialogo(label);
        expect(dado.closest("details")).toBe(modelo.details);
        expect(dado.textContent).toBe(value);
      }
    }
    conferirFicha(UNIFORMES);

    // O código do pacote da BTG, no modelo dele: o pacote é o arquivo, em fonte fixa.
    await preencher("c-name", "BTG Pactual");
    await preencher("c-code", "BTG Pactual");
    expect(dialogo().textContent).toContain("SKU gerado: BTG-000001");
    expect(textosForaDaLista(dialogo().innerHTML, TEXTOS_DO_NOVO_CLIENTE)).toEqual([]);
    expect(dadoDoDialogo("Pacote de código do cliente").querySelector(".font-mono")?.textContent).toBe("lib/operations/packs/btg.ts");
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);

    await escolherModelo("mobiliario");
    conferirFicha(MOBILIARIO);
    expect(dadoDoDialogo("Pacote de código do cliente").textContent).toBe("Nenhum");
    expect((document.getElementById("c-portal") as HTMLButtonElement).disabled).toBe(false);
    expect(textosForaDaLista(dialogo().innerHTML, TEXTOS_DO_NOVO_CLIENTE)).toEqual([]);

    // O modelo sem portal deixa o portal em "Sem portal".
    await escolherModelo("insumos");
    conferirFicha(INSUMOS);
    expect(textosForaDaLista(dialogo().innerHTML, TEXTOS_DO_NOVO_CLIENTE)).toEqual([]);
    expect(dadoDoDialogo("Pacote de código do cliente").textContent).toBe("Nenhum");
    expect(document.getElementById("c-portal")?.textContent).toBe("Sem portal");
    expect((document.getElementById("c-portal") as HTMLButtonElement).disabled).toBe(true);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
  });
});

const TEXTOS_DA_PAGINA_BTG = [
  "Clientes", "BTG", "BT", "Portal ativo", "BTG Pactual", "·", "Uniformes e materiais", "btg", "cliente desde 30/07/2026",
  "Avisos", "Avisos por e-mail", "Convidar",
  "4", "prateleiras · Ruas A e B", "2", "pessoas no portal", "1", "contatos de aviso", "sigla do SKU",
  "Operação", "Editar", "Modelo de operação", "Pronto", "Pacote de código", "Sigla do SKU", "BTG-000001",
  "Módulos contratados", "Armazenagem", "Financeiro", "Conferência da chegada", "Por caixa",
  "Armazém", "Posições", "Zona", "Ruas A e B · 4 prateleiras", "Rua A", "1 de 3 ocupadas", "Rua B", "1 de 1 ocupadas", "Caixas guardadas", "3",
  "Portal do cliente", "Situação", "Ativo",
  "Telas do portal", "Agent Dute, Início, Estoque, Eventos, Envios para a Dutelog, Pedidos, Faturas, Documentos",
  // As pessoas do portal (docs/mockups/ConfigClientePessoas.dc.html).
  "Pessoas · 2 · 1 convite pendente", "Arquivados · 1", "AS", "MR", "TM", "Marcos Ribeiro", "marcos@btg.example",
  "Tiago Moreira", "tiago@btg.example", "Convite pendente", /^E-mail enviado · \d{2}\/\d{2}$/, "Reenviar",
  "Contrato", "Razão social", "Banco BTG Pactual S.A.", "CNPJ", "12.345.678/0001-90", "Contato principal", "Ana Souza", "ana@btg.example",
  "Observações internas", "Retirada às terças.",
  "Novo contato", "Gestor do cliente", "Itens parados", "Desativar",
  // As camadas do botão de ação da linha (BotaoDeAcao, parte 13e): o gerúndio e o "Conferir" ficam escondidos.
  "Desativando…", "Conferir",
];

describe("Configurações › Clientes, a página do cliente", () => {
  it("o cabeçalho, os números e as seções; sem legenda e sem violação de acessibilidade", async () => {
    await abrirCliente(BTG.code);
    await publicarContatos([CONTATO]);
    await esperar(() => expect(secao("Armazém").textContent).toContain("1 de 3 ocupadas"));
    const cabecalho = container.querySelector("h1#cliente-titulo")!.closest("section")!;
    expect(cabecalho.textContent).toContain("cliente desde 30/07/2026");
    // O "Convidar" saiu do cabeçalho: mora na seção do portal e abre o convite ali.
    expect(botao("Convidar", cabecalho)).toBeUndefined();
    expect(link("Convidar")).toBeUndefined();
    expect(container.querySelector('a[href="#avisos-por-email"]')).not.toBeNull();
    expect(botao("Mais ações")).toBeTruthy();
    const numeros = [...cabecalho.querySelectorAll("dl > div")].map((item) => item.textContent?.replace(/ /g, " "));
    expect(numeros).toEqual(["prateleiras · Ruas A e B4", "pessoas no portal2", "contatos de aviso1", "sigla do SKUBTG"]);
    expect(secao("Operação").textContent).toContain("Por caixa");
    expect(secao("Armazém").textContent).toContain("Caixas guardadas3");
    await esperar(() => expect(secao("Portal do cliente").textContent).toContain("Pessoas · 2 · 1 convite pendente"));
    expect(botao("Convidar", secao("Portal do cliente"))).toBeTruthy();
    const pessoas = [...secao("Portal do cliente").querySelectorAll("li")].map((item) => item.textContent);
    expect(pessoas).toHaveLength(3);
    expect(pessoas.join(" | ")).toContain("Ana Souza");
    expect(pessoas.join(" | ")).toContain("Tiago Moreira");
    expect(pessoas.join(" | ")).not.toContain("Zeca");
    expect(secao("Contrato").textContent).toContain("Retirada às terças.");
    expect(secao("Avisos por e-mail").textContent).toContain("Itens parados");
    expect(assinaturas.every((assinatura) => assinatura.value === BTG.code)).toBe(true);
    expect(textosForaDaLista(container.innerHTML, TEXTOS_DA_PAGINA_BTG)).toEqual([]);
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
  });

  it("Editar a operação grava o cadastro inteiro com a sigla nova e volta à leitura", async () => {
    await abrirCliente(BTG.code);
    await tocar("Editar operação");
    expect((document.getElementById("operacao-sigla") as HTMLInputElement).value).toBe("BTG");
    expect(textosForaDaLista(secao("Operação").innerHTML, [
      "Operação", "Modelo de operação", "Uniformes e materiais", "Sigla do SKU", "Módulos contratados", "Armazenagem", "Operação",
      "Financeiro", "Cancelar", "Salvar", "Salvando…", "Conferir",
      // As opções do seletor do modelo (o <select> que o Radix guarda para o formulário).
      "Mobiliário", "Insumos internos (em construção)",
    ])).toEqual([]);
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
    await preencher("operacao-sigla", "btgp");
    await tocar("Salvar", secao("Operação"));
    await esperar(() => expect(secao("Operação").querySelector("form")).toBeNull());
    expect(patches()).toHaveLength(1);
    expect(patches()[0]!.path).toBe("/api/customers/btg");
    expect(patches()[0]!.body).toMatchObject({
      sku_prefix: "BTGP", name: "BTG", operation_template: "uniformes", portal_status: "active", status: "active",
      legal_name: "Banco BTG Pactual S.A.", primary_contact_email: "ana@btg.example", modules: ["wms", "financeiro"],
    });
    expect(patches()[0]!.body).not.toHaveProperty("code");
  });

  it("o contrato: o erro de validação e o do servidor ficam no formulário; o certo grava", async () => {
    await abrirCliente(BTG.code);
    await tocar("Editar contrato");
    // "ana@btg" passa na validação do navegador (type=email) e não na do cadastro.
    await preencher("contrato-email", "ana@btg");
    await tocar("Salvar", secao("Contrato"));
    await esperar(() => expect(secao("Contrato").querySelector('[role="alert"]')?.textContent).toBe("E-mail do contato inválido."));
    expect(patches()).toHaveLength(0);
    await preencher("contrato-email", "ana@btg.example");
    await preencher("contrato-nome", "BTG Pactual Asset");
    respostaDoPatch = { status: 400, body: { message: "Falha do servidor." } };
    await tocar("Salvar", secao("Contrato"));
    await esperar(() => expect(secao("Contrato").querySelector('[role="alert"]')?.textContent).toBe("Falha do servidor."));
    expect((document.getElementById("contrato-nome") as HTMLInputElement).value).toBe("BTG Pactual Asset");
    respostaDoPatch = { status: 200, body: { ok: true } };
    // O Salvar é o botão de ação (parte 13e): o segundo toque dentro de 1 s é o toque duplo, e a nova tentativa
    // vem depois dele.
    await act(async () => new Promise((pronto) => setTimeout(pronto, INTERVALO_DO_TOQUE_MS)));
    await tocar("Salvar", secao("Contrato"));
    await esperar(() => expect(secao("Contrato").querySelector("form")).toBeNull());
    expect(patches().at(-1)!.body).toMatchObject({ name: "BTG Pactual Asset", sku_prefix: "BTG", primary_contact_email: "ana@btg.example" });
  });

  it("sem sigla no cadastro, a seção pede a sigla para gravar; sem sigla não há arquivar", async () => {
    await abrirCliente(ITAU.code);
    expect(secao("Operação").textContent).toContain("A definir");
    expect(botao("Mais ações")).toBeUndefined();
    expect(link("Convidar")).toBeUndefined();
    await tocar("Editar contrato");
    expect((document.getElementById("contrato-sigla") as HTMLInputElement).value).toBe("ITAU");
    await tocar("Salvar", secao("Contrato"));
    await esperar(() => expect(secao("Contrato").querySelector("form")).toBeNull());
    expect(patches()[0]!.body).toMatchObject({ sku_prefix: "ITAU", name: "Itaú Unibanco", operation_template: "mobiliario", portal_status: "inactive" });
    await tocar("Editar portal do cliente");
    expect(document.getElementById("portal-sigla")).not.toBeNull();
  });

  it("o arquivado fica só para leitura e não lê os contatos", async () => {
    await abrirCliente(SAFRA.code);
    expect(container.querySelector("h1#cliente-titulo")!.textContent).toContain("Arquivado");
    expect([...container.querySelectorAll("button")].filter((button) => button.textContent?.includes("Editar"))).toHaveLength(0);
    expect(botao("Mais ações")).toBeUndefined();
    expect(link("Convidar")).toBeUndefined();
    expect(container.querySelector("#avisos-por-email")).toBeNull();
    expect(fronteiras.escutar).not.toHaveBeenCalled();
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
  });

  it("'Mais ações' › 'Arquivar cliente' pede a confirmação e arquiva", async () => {
    await abrirCliente(BTG.code);
    await act(async () => {
      botao("Mais ações")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    await esperar(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) => element.textContent === "Arquivar cliente");
    await act(async () => item!.click());
    await esperar(() => expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain("Arquivar BTG?"));
    await tocar("Arquivar", document.querySelector('[role="alertdialog"]')!);
    await esperar(() => expect(chamadas.some((chamada) => chamada.method === "DELETE")).toBe(true));
    expect(chamadas.find((chamada) => chamada.method === "DELETE")!.path).toBe("/api/customers/btg");
  });

  it("o código que não é de nenhum cliente diz isso e volta à galeria", async () => {
    await montar("/configuracoes/clientes?cliente=NINGUEM");
    await esperar(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("Cliente não encontrado"));
    expect(link("Clientes")?.getAttribute("href")).toBe("/configuracoes/clientes");
  });

  it("sem as posições lidas, a página não afirma a zona e oferece ler de novo", async () => {
    falharPosicoes = true;
    await abrirCliente(BTG.code);
    await esperar(() => expect(secao("Armazém").querySelector('[role="alert"]')?.textContent).toBe("Não foi possível ler a ocupação."));
    expect(secao("Armazém").textContent).not.toContain("Ruas A e B");
    falharPosicoes = false;
    await tocar("Tentar de novo", secao("Armazém"));
    await esperar(() => expect(secao("Armazém").textContent).toContain("1 de 3 ocupadas"));
  });
});

describe("Configurações › Clientes, as pessoas do portal", () => {
  /** Abre o menu "…" de uma pessoa e devolve o item pelo texto. */
  async function itemDoMenu(pessoa: string, item: string) {
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(`[aria-label="Ações de ${pessoa}"]`)!
        .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
    });
    await esperar(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    const achado = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) => element.textContent === item);
    expect(achado, `item ${item}`).toBeTruthy();
    return achado!;
  }

  function convites() {
    return chamadas.filter((chamada) => chamada.method === "POST" && chamada.path === "/api/invites");
  }

  it("'Convidar' abre o convite do portal já com o cliente: o perfil Cliente e as telas; sem legenda e sem violação de acessibilidade", async () => {
    await abrirCliente(BTG.code);
    await tocar("Convidar", secao("Portal do cliente"));
    await esperar(() => expect(dialogo().textContent).toContain("Convidar para o portal · BTG"));
    expect(dialogo().querySelector("#invite-cliente")).toBeNull();
    expect(dadoDoDialogo("Perfil").textContent).toBe("Cliente");
    expect(dadoDoDialogo("Telas do portal").textContent).toBe(
      "Agent Dute, Início, Estoque, Eventos, Envios para a Dutelog, Pedidos, Faturas, Documentos",
    );
    expect(
      textosForaDaLista(dialogo().innerHTML, [
        "Convidar para o portal · BTG", "Nome", "E-mail", "Perfil", "Cliente", "Telas do portal",
        "Agent Dute, Início, Estoque, Eventos, Envios para a Dutelog, Pedidos, Faturas, Documentos", "Cancelar", "Enviar convite", "Enviando…", "Conferir", "Fechar",
      ]),
    ).toEqual([]);
    expect(await violacoesDeAcessibilidade(document.body.innerHTML)).toEqual([]);
    await preencher("invite-nome", "Juliana Prado");
    await preencher("invite-email", "Juliana@BTG.example");
    await tocar("Enviar convite", dialogo());
    await esperar(() => expect(convites()).toHaveLength(1));
    expect(convites()[0]!.body).toMatchObject({ nome: "Juliana Prado", email: "juliana@btg.example", role: "cliente", customer_code: BTG.code });
    await esperar(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  });

  it("os arquivados do cliente aparecem a pedido, e 'Convidar novamente' traz a pessoa para o convite do mesmo cliente", async () => {
    await abrirCliente(BTG.code);
    await esperar(() => expect(botao("Arquivados · 1", secao("Portal do cliente"))).toBeTruthy());
    expect(botao("Arquivados · 1")!.getAttribute("aria-expanded")).toBe("false");
    await tocar("Arquivados · 1", secao("Portal do cliente"));
    expect(botao("Arquivados · 1")!.getAttribute("aria-expanded")).toBe("true");
    const zeca = [...secao("Portal do cliente").querySelectorAll("li")].find((item) => item.textContent?.includes("Zeca"));
    expect(zeca?.textContent).toContain("Acesso removido");
    await act(async () => (await itemDoMenu("Zeca", "Convidar novamente")).click());
    await esperar(() => expect(dialogo().textContent).toContain("Convidar para o portal · BTG"));
    expect((document.getElementById("invite-nome") as HTMLInputElement).value).toBe("Zeca");
    expect((document.getElementById("invite-email") as HTMLInputElement).value).toBe("zeca@btg.example");
    await tocar("Enviar convite", dialogo());
    await esperar(() => expect(convites()).toHaveLength(1));
    expect(convites()[0]!.body).toMatchObject({ email: "zeca@btg.example", role: "cliente", customer_code: BTG.code });
  });

  it("o convite pendente: 'Reenviar' na linha pede a confirmação e reenvia", async () => {
    await abrirCliente(BTG.code);
    await esperar(() => expect(botao("Reenviar o convite de Tiago Moreira")).toBeTruthy());
    await tocar("Reenviar o convite de Tiago Moreira");
    await esperar(() => expect(dialogo().textContent).toContain("tiago@btg.example"));
    await tocar("Reenviar convite", dialogo());
    await esperar(() => expect(chamadas.some((chamada) => chamada.path === `/api/invites/${"t".repeat(36)}/resend`)).toBe(true));
  });

  it("sem portal e sem gente, a seção não lista pessoas nem convida; o arquivado não convida", async () => {
    await abrirCliente(ITAU.code);
    await esperar(() => expect(secao("Portal do cliente").textContent).toContain("Sem portal"));
    expect(secao("Portal do cliente").textContent).not.toContain("Pessoas ·");
    expect(botao("Convidar", secao("Portal do cliente"))).toBeUndefined();
    await act(async () => root.unmount());
    root = createRoot(container);
    await abrirCliente(SAFRA.code);
    expect(botao("Convidar", secao("Portal do cliente"))).toBeUndefined();
  });

  it("a leitura das pessoas que falhou diz isso na seção e lê de novo", async () => {
    fronteiras.convites.mockRejectedValueOnce(new Error("sem rede"));
    await abrirCliente(BTG.code);
    await esperar(() => expect(secao("Portal do cliente").querySelector('[role="alert"]')?.textContent).toBe("Não foi possível ler as pessoas."));
    await tocar("Tentar de novo", secao("Portal do cliente"));
    await esperar(() => expect(secao("Portal do cliente").textContent).toContain("Pessoas · 2 · 1 convite pendente"));
  });
});

/**
 * O carregamento v2 nas páginas de Clientes (parte 13e): nenhum número antes
 * de ler (antes, "0 no portal" e "Pessoas · 0" enquanto as pessoas liam, e
 * "…" no lugar das prateleiras), a espera com a caixa e o rótulo, e o Salvar
 * da seção como o botão de ação, sem `disabled`.
 */
describe("Configurações › Clientes enquanto lê", () => {
  const LENDO = { data: undefined, isLoading: true, isPending: true, isFetching: true, isError: false, error: null };

  it("a galeria não afirma quantas pessoas entram no portal antes de ler as pessoas", async () => {
    fronteiras.pessoas.mockReturnValue(LENDO);
    await abrirGaleria();
    const btg = cartoes().find((cartao) => cartao.textContent?.includes("BTG Pactual"))!;
    const noPortal = [...btg.querySelectorAll("dl > div")].find((item) => item.textContent?.includes("no portal"))!;
    expect(noPortal.querySelector('[data-esqueleto][data-forma="contagem"]')).not.toBeNull();
    expect(noPortal.querySelector("dd")!.textContent).toBe("");
    expect(btg.textContent).not.toMatch(/\d+ no portal/);
    await esperar(() => expect(btg.textContent).toContain("4 prateleiras"));
  });

  it("a página do cliente: o bloco no lugar do número de pessoas, Pessoas · ▪ e a espera aos 300 ms", async () => {
    fronteiras.pessoas.mockReturnValue(LENDO);
    await abrirCliente(BTG.code);
    const cabecalho = container.querySelector("h1#cliente-titulo")!.closest("section")!;
    const pessoas = [...cabecalho.querySelectorAll("dl > div")].find((item) => item.textContent?.includes("pessoas no portal"))!;
    expect(pessoas.querySelector("dd [data-esqueleto]")).not.toBeNull();
    expect(pessoas.querySelector("dd")!.textContent).toBe("");
    const portal = secao("Portal do cliente");
    expect(portal.textContent).not.toContain("Pessoas · 0");
    expect(portal.querySelector("h3 [data-esqueleto]")).not.toBeNull();
    await esperar(() => expect(portal.textContent).toContain("Carregando pessoas…"));
    expect(portal.querySelector('[role="status"]')).toBeNull();
    expect(portal.querySelector("[data-carregando-na-regiao] [data-spinner]")).not.toBeNull();
  });

  it("as prateleiras lendo: o bloco, nunca a reticência solta", async () => {
    posicoesPresas = true;
    await abrirCliente(BTG.code);
    const cabecalho = container.querySelector("h1#cliente-titulo")!.closest("section")!;
    const prateleiras = [...cabecalho.querySelectorAll("dl > div")].find((item) => item.textContent?.includes("prateleiras"))!;
    expect(prateleiras.querySelector("dd")!.textContent).toBe("");
    expect(prateleiras.querySelector("dd [data-esqueleto]")).not.toBeNull();
    await esperar(() => expect(secao("Armazém").textContent).toContain("Carregando a ocupação…"));
    expect(textosForaDaLista(secao("Armazém").innerHTML, ["Armazém", "Posições", "Carregando a ocupação…"])).toEqual([]);
  });

  it("o Salvar da seção é o botão de ação: Salvando… com aria-busy, e o Cancelar aria-disabled, nunca disabled", async () => {
    patchPreso = [];
    await abrirCliente(BTG.code);
    await tocar("Editar contrato");
    await preencher("contrato-nome", "BTG Pactual Asset");
    await tocar("Salvar", secao("Contrato"));
    await esperar(() => expect(secao("Contrato").querySelector('button[aria-busy="true"]')).not.toBeNull());
    const salvar = secao("Contrato").querySelector<HTMLButtonElement>('button[aria-busy="true"]')!;
    expect(salvar.querySelector(".botao-acao-camada[data-atual]")?.textContent).toBe("Salvando…");
    expect(salvar.disabled).toBe(false);
    const cancelar = botao("Cancelar", secao("Contrato"))!;
    expect(cancelar.getAttribute("aria-disabled")).toBe("true");
    expect(cancelar.disabled).toBe(false);
    await act(async () => cancelar.click());
    expect(secao("Contrato").querySelector("form")).not.toBeNull();
    for (const soltar of patchPreso.splice(0)) soltar();
    await esperar(() => expect(secao("Contrato").querySelector("form")).toBeNull());
  });

  it("a ocupação que falhou: Tentar de novo com aria-disabled enquanto tenta, nunca disabled", async () => {
    falharPosicoes = true;
    await abrirCliente(BTG.code);
    await esperar(() => expect(secao("Armazém").querySelector('[role="alert"]')?.textContent).toBe("Não foi possível ler a ocupação."));
    expect(
      textosForaDaLista(secao("Armazém").innerHTML, ["Armazém", "Posições", "Não foi possível ler a ocupação.", "Tentar de novo", "Tentando de novo…"]),
    ).toEqual([]);
    const tentar = botao("Tentar de novo", secao("Armazém"))!;
    expect(tentar.disabled).toBe(false);
    // O toque: a nova leitura fica presa, e o aviso fica na tela com "Tentando de novo…" e o foco no botão; antes,
    // a seção voltava a "Carregando a ocupação…", e o foco caía no body.
    posicoesPresas = true;
    tentar.focus();
    await act(async () => tentar.click());
    await act(async () => new Promise((pronto) => setTimeout(pronto, 400)));
    expect(secao("Armazém").querySelector('[role="alert"]')?.textContent).toBe("Não foi possível ler a ocupação.");
    expect(secao("Armazém").textContent).not.toContain("Carregando a ocupação…");
    const tentando = botao("Tentando de novo…", secao("Armazém"))!;
    expect(tentando).toBeTruthy();
    expect(tentando.getAttribute("aria-disabled")).toBe("true");
    expect(tentando.disabled).toBe(false);
    expect(document.activeElement).toBe(tentando);
  });

  it("a ocupação que volta: o foco que estava no Tentar de novo vai ao título da seção, nunca ao body", async () => {
    falharPosicoes = true;
    await abrirCliente(BTG.code);
    await esperar(() => expect(botao("Tentar de novo", secao("Armazém"))).toBeTruthy());
    falharPosicoes = false;
    botao("Tentar de novo", secao("Armazém"))!.focus();
    await act(async () => botao("Tentar de novo", secao("Armazém"))!.click());
    await esperar(() => expect(secao("Armazém").textContent).toContain("Caixas guardadas"));
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toBe("Armazém");
  });

  it("as pessoas do portal que falharam: o título não fica lendo para sempre, e o leitor de tela ouve Pessoas, sem o separador", async () => {
    fronteiras.convites.mockRejectedValue(new Error("Falhou."));
    await abrirCliente(BTG.code);
    await esperar(() => expect(secao("Portal do cliente").querySelector('[role="alert"]')?.textContent).toBe("Não foi possível ler as pessoas."));
    const falha = secao("Portal do cliente").querySelector<HTMLElement>("[data-falha-na-secao]")!;
    expect(textosForaDaLista(falha.outerHTML, ["Não foi possível ler as pessoas.", "Tentar de novo", "Tentando de novo…"])).toEqual([]);
    const titulo = secao("Portal do cliente").querySelector("h3")!;
    expect(titulo.querySelector("[data-esqueleto]")).toBeNull();
    expect(titulo.textContent).toBe("Pessoas · —");
    // O separador e o "—" ficam fora da árvore, como o "· ▪" do Segmentado.
    const foraDaArvore = titulo.querySelector('[aria-hidden="true"]')!;
    expect(foraDaArvore.textContent).toBe(" · —");
  });

  it("o Salvar que grava fecha o formulário e devolve o foco ao Editar da seção, nunca ao body", async () => {
    patchPreso = [];
    await abrirCliente(BTG.code);
    await tocar("Editar contrato");
    await preencher("contrato-nome", "BTG Pactual Asset");
    const salvar = botao("Salvar", secao("Contrato"))!;
    salvar.focus();
    await act(async () => salvar.click());
    await esperar(() => expect(patchPreso!.length).toBe(1));
    for (const soltar of patchPreso.splice(0)) soltar();
    await esperar(() => expect(secao("Contrato").querySelector("form")).toBeNull());
    await esperar(() => expect(document.activeElement).toBe(botao("Editar contrato", secao("Contrato"))));
  });

  it("a galeria com as prateleiras que não vieram diz a falha, com Tentar de novo, além do — nos cartões", async () => {
    falharPosicoes = true;
    await abrirGaleria();
    await esperar(() => expect(container.querySelector("[data-falha-na-secao]")).not.toBeNull());
    const falha = container.querySelector<HTMLElement>("[data-falha-na-secao]")!;
    expect(falha.textContent).toContain("Não foi possível ler as prateleiras.");
    expect(textosForaDaLista(falha.outerHTML, ["Não foi possível ler as prateleiras.", "Tentar de novo", "Tentando de novo…"])).toEqual([]);
    falharPosicoes = false;
    await tocar("Tentar de novo");
    await esperar(() => expect(container.querySelector("[data-falha-na-secao]")).toBeNull());
  });

  it("sem rede, a página do cliente diz a falta de conexão, no aviso âmbar, e não o erro vermelho", async () => {
    falharClientes = true;
    mensagemDaFalhaDosClientes = "Sem conexão. Tente de novo quando o sinal voltar.";
    await montar(`/configuracoes/clientes?cliente=${encodeURIComponent(BTG.code)}`);
    await esperar(() => expect(container.querySelector("[data-falta]")).not.toBeNull());
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toMatch(/Sem conexão\.|Reconectando…/);
  });
});

/**
 * A nova tentativa da leitura dos clientes no relógio da espera (carregamento
 * v2, junção das partes 10 e 13): "Tentando de novo…" só depois de 300 ms. A
 * que falha de novo logo não pisca o botão nem muda o alerta, que o leitor de
 * tela releria inteiro (antes, o `isFetching` cru ia direto ao botão).
 */
describe("Configurações › Clientes, a nova tentativa rápida", () => {
  it.each([
    ["na galeria", "/configuracoes/clientes"],
    ["na página do cliente", `/configuracoes/clientes?cliente=${encodeURIComponent("BTG")}`],
  ])("%s, a que falha de novo antes de 300 ms não muda o botão nem o alerta", async (_onde, endereco) => {
    falharClientes = true;
    await montar(endereco);
    await esperar(() => expect(container.querySelector('[role="alert"]')).not.toBeNull());
    const alerta = container.querySelector('[role="alert"]')!;
    const antes = alerta.textContent;
    const vistos: string[] = [];
    const observador = new MutationObserver(() => vistos.push(alerta.textContent ?? ""));
    observador.observe(alerta, { subtree: true, childList: true, characterData: true });
    // A nova leitura fica presa até o teste a soltar: a tela desenha com ela a caminho, e ela falha de novo logo.
    clientesPresos = [];
    const presos = clientesPresos;
    await tocar("Tentar de novo");
    await esperar(() => expect(presos.length).toBe(1));
    expect(botao("Tentar de novo")).toBeDefined();
    await act(async () => presos.splice(0).forEach((soltar) => soltar()));
    await esperar(() => expect(client.isFetching()).toBe(0));
    observador.disconnect();
    expect(vistos.filter((texto) => texto.includes("Tentando de novo"))).toEqual([]);
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(antes);
  });
});
