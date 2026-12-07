// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A ficha ao lado da fila não passa sozinha ao orçamento vizinho. O que
 * está nela e sai do segmento (outra pessoa o enviou) continua nela, como
 * está agora, e "Enviar ao cliente" não manda o vizinho. Antes, a ficha
 * caía no primeiro da fila, e o envio de um clique ia para ele.
 */

type Registro = Record<string, unknown>;

const estado = vi.hoisted(() => ({
  demandas: [] as Array<Record<string, unknown>>,
  orcamentos: [] as Array<Record<string, unknown>>,
  envioPendente: null as Promise<void> | null,
  chamadas: [] as Array<{ nome: string; dados: Record<string, unknown> }>,
}));

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "u-gui", fullName: "Guilherme", publicMetadata: { role: "comercial" } }, isLoaded: true }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => undefined }) }));

vi.mock("@/lib/comercial/api", async (original) => ({
  ...(await original<typeof import("@/lib/comercial/api")>()),
  chamarComercial: async (nome: string, dados: Record<string, unknown>) => {
    estado.chamadas.push({ nome, dados });
    if (estado.envioPendente) await estado.envioPendente;
    return { numero: dados.numero, status: "enviado", etapa: "aguardando_cliente", edicao: 5, rv: 0 };
  },
}));

vi.mock("@/lib/comercial/leitura", () => ({
  // A nova tentativa das leituras ao vivo (carregamento v2, parte 13g): sem efeito aqui.
  novaTentativaDe: () => ({ tentando: false, tentar: () => undefined }),
  juntarTentativas: () => ({ tentando: false, tentar: () => undefined }),
  SEM_NOVA_TENTATIVA: { tentando: false, tentar: () => undefined },
  useLeitura: (chave: string | null, _consulta: unknown, mapear: (id: string, dados: Registro) => unknown) => {
    const fonte = chave === "demands" ? estado.demandas : chave === "quotes" ? estado.orcamentos : [];
    return { itens: fonte.map((dados) => mapear(String(dados.numero), dados)).filter(Boolean), erro: false };
  },
  useNomes: () => () => null,
  useDocumento: () => ({ dados: null, erro: false }),
}));

import { Anunciador, INTERVALO_DO_ANUNCIO_MS } from "@/lib/carregando/anunciador";
import ComercialOrcamentosPage from "./orcamentos";
import { rotuloDoBotao } from "@/test/botoes";

function demanda(numero: string, extra: Registro = {}): Registro {
  return {
    numero,
    customer_code: "ITAU-UNIBANCO",
    customer_name: "Itaú Unibanco",
    contrato_id: "ct-itau",
    entrada: "comercial",
    canal: "email",
    tipo: "planejada",
    titulo: `Mudança ${numero}`,
    recebida_em: "2026-10-20T11:47:00.000Z",
    origem: { local_id: "loc_ceic", complemento: "6º andar" },
    destino: null,
    execucao: { datas: [], de: null, ate: null, a_definir: true, visita_tecnica: null },
    etapa: "para_enviar",
    etapa_desde: "2026-10-21T11:50:00.000Z",
    marcos: [{ etapa: "para_enviar", em: "2026-10-21T11:50:00.000Z", por_uid: "u-leo" }],
    numero_legado: null,
    perda: null,
    cancelamento: null,
    ...extra,
  };
}

function orcamento(numero: string, extra: Registro = {}): Registro {
  return {
    numero,
    rotulo: numero,
    customer_code: "ITAU-UNIBANCO",
    rv: 0,
    tipo_rv: "proposta",
    status: "aprovado",
    edicao: 4,
    data_base: "2026-10-20",
    tabela: { id: "pt_itau_com", nome: "LPU Itaú v2.0", variante: "Comercial" },
    linhas: [{ id: "ln_1", origem: "tabela", total_cents: 1_000_000, quantidade: "1", preco: "10000" }],
    subtotal_cents: 1_000_000,
    ajustes_cents: 0,
    total_cents: 1_000_000,
    marcas: [],
    autor_uid: "u-gui",
    aprovacao: { por_uid: "u-leo", em: "2026-10-21T11:50:00.000Z", edicao: 4 },
    devolucao: null,
    passo_em: "2026-10-21T11:50:00.000Z",
    ...extra,
  };
}

let raiz: Root | null = null;
let container: HTMLElement | null = null;

async function mostrar() {
  const pagina = <><Anunciador /><ComercialOrcamentosPage /></>;
  await act(async () => raiz!.render(pagina));
}

function naFicha(): string {
  return container!.querySelector('aside[aria-label="Orçamento selecionado"] a')?.textContent ?? "";
}

function botao(texto: string): HTMLButtonElement | undefined {
  return [...container!.querySelectorAll<HTMLButtonElement>('aside[aria-label="Orçamento selecionado"] button')].find((item) => rotuloDoBotao(item) === texto);
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState({}, "", "/comercial/orcamentos");
  // A 10045 espera há mais tempo: a fila de "Para enviar" abre nela.
  estado.demandas = [demanda("10045", { etapa_desde: "2026-10-21T10:00:00.000Z" }), demanda("10050")];
  estado.orcamentos = [orcamento("10045"), orcamento("10050")];
  estado.chamadas = [];
  estado.envioPendente = null;
  container = document.createElement("main");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  container?.remove();
  raiz = null;
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a ficha ao lado da fila do Comercial", () => {
  it("uma transmissão em andamento exibe o gerúndio e ignora toques repetidos", async () => {
    vi.useFakeTimers();
    let recusar!: (motivo: Error) => void;
    estado.envioPendente = new Promise<void>((_, rejeitar) => { recusar = rejeitar; });
    await mostrar();
    const enviar = botao("Enviar ao cliente")!;
    act(() => enviar.click());
    expect(enviar.getAttribute("aria-disabled")).toBe("true");
    expect(enviar.disabled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(botao("Enviando ao cliente…")).toBe(enviar);
    expect(enviar.getAttribute("aria-busy")).toBe("true");
    act(() => enviar.click());
    expect(estado.chamadas).toHaveLength(1);
    await act(async () => recusar(new Error("O orçamento mudou.")));
  });

  it("o orçamento que outra pessoa enviou fica na ficha, e o envio de um clique não vai para o vizinho", async () => {
    await mostrar();
    expect(naFicha()).toBe("10045");
    expect(botao("Enviar ao cliente")).toBeDefined();

    // Outra pessoa enviou a 10045: ela sai de "Para enviar".
    estado.demandas = [demanda("10045", { etapa: "aguardando_cliente", etapa_desde: "2026-10-25T12:00:00.000Z" }), demanda("10050")];
    estado.orcamentos = [orcamento("10045", { status: "enviado", edicao: 5 }), orcamento("10050")];
    await mostrar();
    expect(naFicha()).toBe("10045");
    expect(botao("Enviar ao cliente")).toBeUndefined();
    expect(estado.chamadas).toEqual([]);
  });
});

describe("navegação na carteira", () => {
  function lista() {
    return container!.querySelector('section[aria-label="Orçamentos"]')!;
  }

  function linhas() {
    return Array.from(lista().querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
  }

  it("mantém a ficha no mesmo orçamento quando muda a ordenação", async () => {
    estado.demandas = [demanda("10045", { customer_name: "Zeta", etapa_desde: "2026-10-20T09:00:00.000Z" }), demanda("10050", { customer_name: "Alfa" })];
    estado.orcamentos = [orcamento("10045"), orcamento("10050", { total_cents: 2_000_000 })];
    await mostrar();
    expect(linhas()[0].textContent).toContain("10045");
    const ordenar = lista().querySelector<HTMLSelectElement>('[aria-label="Ordenar orçamentos"]')!;
    for (const [escolha, primeiro] of [["valor", "10050"], ["tempo", "10045"], ["cliente", "10050"]]) {
      act(() => {
        ordenar.value = escolha;
        ordenar.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(linhas()[0].textContent).toContain(primeiro);
      expect(naFicha()).toBe("10045");
    }
  });

  it("no celular, abre a ficha da linha escolhida e volta para a lista", async () => {
    vi.stubGlobal("matchMedia", (consulta: string) => ({ matches: consulta === "(max-width: 1023px)", addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    await mostrar();
    expect(naFicha()).toBe("");
    container!.scrollTop = 320;
    const segunda = linhas()[1];
    act(() => segunda.click());
    expect(naFicha()).toBe("10050");
    expect(new URLSearchParams(window.location.search).get("ficha")).toBe("10050");
    expect(container!.scrollTop).toBe(0);
    expect(document.activeElement).toBe(botao("Voltar"));
    act(() => botao("Voltar")!.click());
    expect(container!.scrollTop).toBe(320);
    expect(new URLSearchParams(window.location.search).has("ficha")).toBe(false);
    expect(document.activeElement).toBe(segunda);
  });

  it("abre a ficha indicada pelo link no celular mesmo quando outra etapa está filtrada", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    window.history.replaceState({}, "", "/comercial/orcamentos?etapa=perdida&ficha=10050");
    await mostrar();
    expect(naFicha()).toBe("10050");
    act(() => botao("Voltar")!.click());
    expect(naFicha()).toBe("");
    expect(window.location.search).toBe("?etapa=perdida");
    expect(lista().querySelector("h2")?.textContent).toBe("Nenhum orçamento perdido");
  });

  it("permite escolher uma etapa vazia no menu e voltar à carteira pelo estado vazio", async () => {
    await mostrar();
    const etapas = container!.querySelector('[role="group"][aria-label="Etapa"]')!;
    const menu = etapas.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    expect(menu.textContent).toContain("Mais etapas");
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const aprovar = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((el) => el.textContent?.includes("Para aprovar"));
    expect(aprovar).toBeDefined();
    act(() => aprovar!.click());
    expect(lista().querySelector("h2")?.textContent).toBe("Nenhum orçamento para aprovar");
    const voltar = Array.from(lista().querySelectorAll("button")).find((el) => el.textContent === "Ver todos os 2 orçamentos");
    expect(voltar).toBeDefined();
    act(() => voltar!.click());
    expect(linhas()).toHaveLength(2);
    expect(etapas.querySelector('[aria-pressed="true"]')?.textContent).toContain("Todos");
  });

  it("anuncia a busca sem resultado e mantém o segmento ao limpar", async () => {
    vi.useFakeTimers();
    await mostrar();
    const busca = lista().querySelector<HTMLInputElement>('[aria-label="Buscar orçamento"]')!;
    const valorNativo = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      valorNativo.call(busca, "sem correspondência");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(lista().querySelector("h2")?.textContent).toBe("Nenhum resultado para esta busca");
    await act(async () => { await vi.advanceTimersByTimeAsync(INTERVALO_DO_ANUNCIO_MS); });
    const anunciador = container!.querySelector("[data-anunciador]")!;
    expect(anunciador.textContent).toBe("Nenhum resultado para esta busca");
    const limpar = Array.from(lista().querySelectorAll("button")).find((el) => el.textContent === "Limpar busca");
    expect(limpar).toBeDefined();
    act(() => limpar!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(INTERVALO_DO_ANUNCIO_MS); });
    expect(anunciador.textContent).toBe("2 orçamentos");
    expect(busca.value).toBe("");
    expect(linhas()).toHaveLength(2);
    expect(container!.querySelector('[role="group"][aria-label="Etapa"] [aria-pressed="true"]')?.textContent).toContain("Para enviar");
  });
});
