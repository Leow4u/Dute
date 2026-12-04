// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import type { EdicaoView } from "@/lib/eventos/tipos";
import { botaoPeloRotulo } from "@/test/botoes";
import { CONVENCAO_CONFIRMADA, ENCONTRO_RETORNADO, FEIRA_EM_RASCUNHO, DEMO_CERRADO_ENVIADA_COM_PEDIDO } from "@/test/eventos-agenda";

/**
 * Armazenagem › Eventos, pelo caminho de verdade: a agenda lê as edições de
 * todos os clientes ao vivo, uma leitura por grupo (a chave `eventos:<grupo>`),
 * e o "Confirmar" da coordenação abre o diálogo com o "separar até" proposto e
 * manda a confirmação com a chave da tentativa, sem campo vazio. A recusa
 * fica no diálogo; o resultado incerto repete a mesma chave. O wms vê a fila
 * sem a ação. Os casos da confirmação rodam com o interno, que não vê preço;
 * o admin, que escreve valores, confirma e fecha o preço no mesmo ato (parte
 * 10). Dados sintéticos; a callable simulada (lib/wms/eventos.ts).
 */

const estado = vi.hoisted(() => ({
  /** As edições ao vivo de cada grupo, pela chave da leitura. */
  consultas: {} as Record<string, Array<Record<string, unknown>>>,
  papel: { atual: "admin" },
  toast: vi.fn(),
  confirmar: vi.fn(),
  adotar: vi.fn(),
  lerPrecos: vi.fn(),
}));

vi.mock("@/lib/firebase", async (original) => ({ ...(await original<object>()), firestore: {} }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<object>()),
  collection: (_db: unknown, nome: string) => nome,
  documentId: () => "__name__",
  where: (campo: string, operador: string, ids: string[]) => ({ campo, operador, ids }),
  query: (colecao: string, filtro: object) => ({ colecao, ...filtro }),
  getDocs: estado.lerPrecos,
}));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { uid: "u_1", fullName: "Guilherme Dantas", publicMetadata: { role: estado.papel.atual } }, isLoaded: true }) }));
vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({
    code: "BTG",
    isLoading: false,
    falhou: false,
    options: [
      { code: "BTG", name: "BTG Pactual" },
      { code: "DEMO-Banco Aurora", name: "DEMO-Banco Aurora" },
    ],
  }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: estado.toast }) }));
vi.mock("@/lib/wms/eventos", () => ({ confirmarEdicao: estado.confirmar, adotarPedido: estado.adotar }));
vi.mock("@/lib/operacao/leitura", async (original) => ({
  ...(await original<object>()),
  useLeitura: (chave: string | null, _consulta: unknown, mapear: (id: string, data: Record<string, unknown>) => unknown) => {
    const docs = chave ? estado.consultas[chave] : undefined;
    return {
      itens: docs ? docs.map((data) => mapear(String(data.id), data)).filter((item) => item !== null) : null,
      erro: false,
      tentando: false,
      tentar: async () => undefined,
      falta: null,
      lidaEm: null,
    };
  },
}));

import PaginaEventos from "./eventos";

/** A edição como o Firestore a guarda (a leitura a lê pela edicaoDaLeitura). */
const doc = (view: EdicaoView): Record<string, unknown> => ({ ...view });

const DEMO_CERRADO = { ...DEMO_CERRADO_ENVIADA_COM_PEDIDO, id: "ced_1", edicao: 3 };

let raiz: Root | null = null;
let container: HTMLDivElement;
let queryClient: QueryClient;

/**
 * O relógio falso anda 1 s: as respostas simuladas chegam, o Radix liga o
 * diálogo, e o toque seguinte no mesmo botão passa do intervalo do toque
 * duplo (1 s) e é outro pedido.
 */
async function esperar() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });
}

async function montar() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  raiz = createRoot(container);
  await renderizar();
}

async function renderizar() {
  await act(async () => {
    raiz!.render(
      <QueryClientProvider client={queryClient}>
        <Router ssrPath="/eventos">
          <PaginaEventos />
        </Router>
      </QueryClientProvider>,
    );
  });
  await esperar();
}

async function tocar(elemento: Element | null | undefined) {
  if (!elemento) throw new Error("Nada para tocar.");
  await act(async () => (elemento as HTMLElement).click());
  await esperar();
}

const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]');

/** O Confirmar da linha (o do diálogo é o outro). */
function confirmarDaLinha(): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>("button")].find((botao) => botao.textContent === "Confirmar");
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-11-25T13:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.papel.atual = "interno";
  estado.toast.mockReset();
  estado.confirmar.mockReset();
  estado.adotar.mockReset();
  estado.lerPrecos.mockReset().mockResolvedValue({ docs: [], metadata: { fromCache: false } });
  estado.consultas = {
    "eventos:para_confirmar": [doc(DEMO_CERRADO)],
    "eventos:proximos": [doc(CONVENCAO_CONFIRMADA)],
    "eventos:rascunhos": [doc(FEIRA_EM_RASCUNHO)],
    "eventos:em_andamento": [],
    "eventos:para_fechar": [],
    "eventos:fechados": [],
  };
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  vi.useRealTimers();
  raiz = null;
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("a agenda dos eventos", () => {
  it("só busca pedidos ao abrir, pagina por cliente e adota com a mesma chave após uma recusa", async () => {
    const recente = { id: "creq_51", request_number: "PED-0051", customer_code: "BTG", type: "retirada", status: "open" };
    const antiga = { ...recente, id: "creq_1", request_number: "PED-0001" };
    const fetch = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("cursor=")
      ? { items: [antiga] } : { items: [recente], next_cursor: "cursor anterior" })));
    vi.stubGlobal("fetch", fetch);
    estado.consultas["eventos:para_confirmar"] = [doc({ ...DEMO_CERRADO, pedido: null, itens: [] })];
    await montar();
    expect(fetch).not.toHaveBeenCalled();
    await tocar(botaoPeloRotulo(container, "Adotar pedido"));
    expect(fetch.mock.calls[0]?.[0]).toBe("/api/customer-requests?customer_code=BTG&limit=50");
    await tocar(botaoPeloRotulo(dialogo()!, "Adotar pedido"));
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("Escolha o pedido");
    expect(estado.adotar).not.toHaveBeenCalled();
    await tocar(botaoPeloRotulo(dialogo()!, "Carregar pedidos anteriores"));
    expect(fetch.mock.calls[1]?.[0]).toContain("cursor=cursor+anterior");
    const select = dialogo()!.querySelector("select")!;
    expect([...select.options].map((o) => o.value)).toEqual(["", recente.id, antiga.id]);
    await act(async () => {
      select.value = antiga.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    let recusar!: (e: Error) => void;
    estado.adotar.mockImplementationOnce(() => new Promise((_resolve, reject) => { recusar = reject; })).mockResolvedValueOnce({});
    await tocar(botaoPeloRotulo(dialogo()!, "Adotar pedido"));
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(dialogo()).not.toBeNull();
    await act(async () => recusar(Object.assign(new Error("A solicitação já pertence a uma edição."), { code: "failed-precondition" })));
    await esperar();
    expect(dialogo()!.querySelector('[role="alert"]')?.textContent).toBe("A solicitação já pertence a uma edição.");
    await tocar(botaoPeloRotulo(dialogo()!, "Adotar pedido"));
    const entrada = estado.adotar.mock.calls[0]![0];
    expect(entrada).toEqual({ edition_id: DEMO_CERRADO.id, request_id: antiga.id, idempotency_key: expect.any(String) });
    expect(estado.adotar.mock.calls[1]![0]).toEqual(entrada);
    expect(dialogo()).toBeNull();
    expect(estado.toast).toHaveBeenCalledWith({ title: "Pedido adotado pela edição" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("lê os seis grupos de todos os clientes, com o nome do cadastro; o filtro conta Próximos com as enviadas", async () => {
    await montar();
    expect(container.textContent).toContain("B2B Conference DEMO-Banco Cerrado");
    expect(container.textContent).toContain("BTG Pactual · Hotel Unique");
    expect(container.textContent).toContain("DEMO-Banco Aurora · Centro de convenções Rebouças");
    expect(container.textContent).toContain("Feira de Investimentos");
    const proximos = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Situação"] button')].find((botao) => botao.textContent?.startsWith("Próximos"));
    expect(proximos?.textContent).toBe("Próximos · 3");
    expect(proximos?.getAttribute("aria-pressed")).toBe("true");
  });

  it("o Confirmar abre o diálogo com o separar até proposto e manda a confirmação, sem campo vazio; o sucesso avisa e relê o Início", async () => {
    estado.confirmar.mockResolvedValue({ id: "ced_1", status: "confirmado", separar_ate: "2027-01-27", order_id: "ord_1", order_number: "PED-0007", edition: DEMO_CERRADO });
    await montar();
    const invalidar = vi.spyOn(queryClient, "invalidateQueries");
    await tocar(confirmarDaLinha());
    expect(dialogo()?.textContent).toContain("Confirmar a edição");
    expect(dialogo()?.querySelector<HTMLInputElement>('input[placeholder="dd/mm/aaaa"]')?.value).toBe("27/01/2027");
    // O interno não escreve valores: o diálogo da parte 7, sem o preço.
    expect(dialogo()?.textContent).not.toContain("Preço fechado");
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar"));
    expect(estado.confirmar).toHaveBeenCalledTimes(1);
    const [entrada] = estado.confirmar.mock.calls[0]!;
    expect(entrada).toEqual({ id: "ced_1", expected_edicao: 3, separar_ate: "2027-01-27", idempotency_key: expect.any(String) });
    expect(Object.values(entrada as object).every((valor) => valor !== undefined)).toBe(true);
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Edição confirmada." }));
    expect(invalidar).toHaveBeenCalledWith({ queryKey: ["eventos"] });
    expect(dialogo()).toBeNull();
  });

  it("a data que a coordenação escolhe vai no lugar da proposta", async () => {
    estado.confirmar.mockResolvedValue({ id: "ced_1", status: "confirmado", separar_ate: "2027-01-25", order_id: "ord_1", order_number: "PED-0007", edition: DEMO_CERRADO });
    await montar();
    await tocar(confirmarDaLinha());
    const campo = dialogo()!.querySelector<HTMLInputElement>('input[placeholder="dd/mm/aaaa"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, "25/01/2027");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar"));
    expect(estado.confirmar.mock.calls[0]![0]).toEqual(expect.objectContaining({ separar_ate: "2027-01-25" }));
  });

  it("a recusa do servidor fica no diálogo, e o botão volta a Confirmar", async () => {
    estado.confirmar.mockRejectedValue(Object.assign(new Error("A edição não está enviada."), { code: "failed-precondition" }));
    await montar();
    await tocar(confirmarDaLinha());
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar"));
    expect(dialogo()?.querySelector('[role="alert"]')?.textContent).toBe("A edição não está enviada.");
    expect(botaoPeloRotulo(dialogo()!, "Confirmar")).toBeTruthy();
    expect(botaoPeloRotulo(dialogo()!, "Tentar de novo")).toBeUndefined();
    expect(estado.toast).not.toHaveBeenCalled();
  });

  it("depois de um resultado incerto, o aviso diz que não houve confirmação e a nova tentativa leva a mesma chave", async () => {
    estado.confirmar
      .mockRejectedValueOnce(Object.assign(new Error("Sem conexão."), { code: "unavailable" }))
      .mockResolvedValueOnce({ id: "ced_1", status: "confirmado", separar_ate: "2027-01-27", order_id: "ord_1", order_number: "PED-0007", edition: DEMO_CERRADO });
    await montar();
    await tocar(confirmarDaLinha());
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar"));
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sem confirmação do servidor" }));
    expect(dialogo()?.querySelector('[role="alert"]')).toBeNull();
    await tocar(botaoPeloRotulo(dialogo()!, "Tentar de novo"));
    expect(estado.confirmar).toHaveBeenCalledTimes(2);
    expect(estado.confirmar.mock.calls[1]![0].idempotency_key).toBe(estado.confirmar.mock.calls[0]![0].idempotency_key);
    expect(estado.toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Edição confirmada." }));
  });

  it("o erro sem código também é incerto: o botão diz Tentar de novo", async () => {
    estado.confirmar.mockRejectedValueOnce(new Error("Falha interna no servidor."));
    await montar();
    await tocar(confirmarDaLinha());
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar"));
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Sem confirmação do servidor" }));
    expect(botaoPeloRotulo(dialogo()!, "Tentar de novo")).toBeTruthy();
  });

  it("o admin digita o preço e o que ele cobre no Confirmar e fechar preço: confirmarEdicao leva o preço, sem a chave proposta", async () => {
    estado.papel.atual = "admin";
    estado.confirmar.mockResolvedValue({ id: "ced_1", status: "confirmado", separar_ate: "2027-01-27", order_id: "ord_1", order_number: "PED-0007", edition: DEMO_CERRADO });
    await montar();
    expect(confirmarDaLinha()).toBeUndefined();
    await tocar([...container.querySelectorAll<HTMLButtonElement>("button")].find((botao) => botao.textContent === "Confirmar e fechar preço"));
    const campo = (rotulo: string) => {
      const label = [...dialogo()!.querySelectorAll("label")].find((elemento) => elemento.textContent === rotulo);
      return document.getElementById(label!.htmlFor) as HTMLInputElement;
    };
    for (const [rotulo, valor] of [
      ["Preço fechado", "9.800,00"],
      ["Cobre", "Frete, equipe e montagem"],
    ] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo(rotulo), valor);
        campo(rotulo).dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await tocar(botaoPeloRotulo(dialogo()!, "Confirmar e fechar preço"));
    expect(estado.confirmar).toHaveBeenCalledTimes(1);
    const [entrada] = estado.confirmar.mock.calls[0]!;
    expect(entrada).toEqual({
      id: "ced_1",
      expected_edicao: 3,
      separar_ate: "2027-01-27",
      preco: { fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem" },
      idempotency_key: expect.any(String),
    });
    expect(Object.keys((entrada as { preco: object }).preco)).not.toContain("proposta");
    expect(estado.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Edição confirmada." }));
  });

  it("o wms vê a agenda sem o Confirmar", async () => {
    estado.papel.atual = "wms";
    await montar();
    expect(container.textContent).toContain("B2B Conference DEMO-Banco Cerrado");
    expect(confirmarDaLinha()).toBeUndefined();
    expect(container.textContent).not.toContain("Ver pedido");
    expect(container.textContent).toContain("Abrir");
    expect(estado.lerPrecos).not.toHaveBeenCalled();
  });

  it("o preço só consulta as edições de Próximos ou Para fechar em lotes de até 30, com a mesma chave para a lista em qualquer ordem", async () => {
    estado.papel.atual = "admin";
    const ids = Array.from({ length: 31 }, (_, i) => `ced_${String(i).padStart(2, "0")}`);
    estado.consultas["eventos:proximos"] = [...ids].reverse().map((id) => doc({ ...CONVENCAO_CONFIRMADA, id }));
    const ler = (ids: string[]) => ({ colecao: "client_event_prices", campo: "__name__", operador: "in", ids });
    await montar();
    expect(estado.lerPrecos.mock.calls.map(([consulta]) => consulta)).toEqual([ler(ids.slice(0, 30)), ler(ids.slice(30))]);
    expect(queryClient.getQueryData(["eventos", "precos", ids])).toEqual({});
    estado.consultas["eventos:proximos"].reverse();
    const situacao = (rotulo: string) => [...container.querySelectorAll('[aria-label="Situação"] button')].find((el) => el.textContent?.startsWith(rotulo));
    // A busca da agenda é local. Outra renderização lê os IDs em ordem diferente e reutiliza a consulta.
    const busca = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(busca, "Convenção");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(estado.lerPrecos).toHaveBeenCalledTimes(2);
    for (const rotulo of ["Em andamento", "Fechados", "Para fechar"]) await tocar(situacao(rotulo));
    expect(estado.lerPrecos).toHaveBeenCalledTimes(2);
  });

  it("só aponta preço em falta após resposta do servidor; na falha de releitura, omite o dado anterior, e no refresh mostra o preço atualizado", async () => {
    estado.papel.atual = "admin";
    estado.consultas["eventos:proximos"] = [];
    estado.consultas["eventos:para_fechar"] = [doc(ENCONTRO_RETORNADO)];
    await montar();
    let concluir!: (resposta: unknown) => void;
    estado.lerPrecos.mockImplementationOnce(() => new Promise((resolve) => { concluir = resolve; }));
    await tocar([...container.querySelectorAll('[aria-label="Situação"] button')].find((el) => el.textContent?.startsWith("Para fechar")));
    expect(container.textContent).toContain("Faltam as fotos do retorno");
    expect(container.textContent).not.toContain("o preço fechado");
    await act(async () => concluir({ docs: [], metadata: { fromCache: false } }));
    await esperar();
    expect(container.textContent).toContain("Faltam o preço fechado e as fotos do retorno");

    estado.lerPrecos.mockRejectedValueOnce(new Error("Sem conexão."));
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ["eventos"] }); });
    await esperar();
    expect(container.textContent).toContain("Faltam as fotos do retorno");
    expect(container.textContent).not.toContain("o preço fechado");

    estado.lerPrecos.mockResolvedValueOnce({
      docs: [{ id: ENCONTRO_RETORNADO.id, data: () => ({ fechado_cents: 620_000 }) }],
      metadata: { fromCache: false },
    });
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ["eventos"] }); });
    await esperar();
    expect(container.textContent?.replace(/\s/g, " ")).toContain("R$ 6.200,00");
    expect(container.textContent).not.toContain("o preço fechado");

    // O WMS nem usa o preço que a sessão anterior deixou no cache do React Query.
    estado.papel.atual = "wms";
    await renderizar();
    expect(container.textContent).not.toContain("R$");
    estado.lerPrecos.mockClear();
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ["eventos"] }); });
    expect(estado.lerPrecos).not.toHaveBeenCalled();
  });

  it("o Abrir da linha leva à ficha da edição (parte 8)", async () => {
    const local = memoryLocation({ path: "/eventos", record: true });
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    raiz = createRoot(container);
    await act(async () => {
      raiz!.render(
        <QueryClientProvider client={queryClient}>
          <Router hook={local.hook}>
            <PaginaEventos />
          </Router>
        </QueryClientProvider>,
      );
    });
    await esperar();
    const abrir = [...container.querySelectorAll<HTMLAnchorElement>("a")].find((link) => link.textContent === "Abrir" && link.getAttribute("href")?.includes("ced_1"));
    expect(abrir?.getAttribute("href")).toBe("/eventos/edicao?id=ced_1");
    await tocar(abrir);
    expect(local.history.at(-1)).toBe("/eventos/edicao?id=ced_1");
  });

  it("a busca filtra as linhas de todos os grupos à vista", async () => {
    await montar();
    const busca = container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(busca, "aurora");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("Convenção regional");
    expect(container.textContent).not.toContain("B2B Conference DEMO-Banco Cerrado");
    expect(container.textContent).not.toContain("Feira de Investimentos");
    expect(container.textContent).toContain("Nenhuma edição encontrada.");
  });
});
