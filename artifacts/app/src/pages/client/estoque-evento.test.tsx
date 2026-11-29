// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { Anunciador } from "@/lib/carregando/anunciador";
import { browserCartStorage, cartStorageKey, readStoredCart } from "@/lib/client-cart";
import type { ClientEvent } from "@/lib/client-events";
import type { ProdutoDoEstoque } from "@/lib/eventos/itens";
import { hrefDoEstoqueDoEvento } from "@/lib/eventos/navegacao";
import type { EdicaoView, ItemDaEdicao, ItemView, PatchDaEdicao, ResultadoDoSalvar } from "@/lib/eventos/tipos";
import type { FaltaDaLeitura } from "@/lib/operacao/leitura";
import { edicaoDaNecton } from "@/test/eventos-necton";

import type { ItensDoEventoDialogo } from "./evento-itens-dialogo";

/**
 * O Estoque do portal montando o evento (spec, "As telas › Portal" e
 * "Liberação por ambiente e o legado"; prancha
 * docs/mockups/EventosPortalEstoque.dc.html): `/portal/estoque?evento=<edição>`
 * com a liberação dos Eventos ligada. A edição é lida ao vivo e gravada pela
 * callable, as duas simuladas: a leitura entrega o documento do servidor
 * (`estado.edicao`) quando a escuta emite, e cada gravação fica presa até o
 * teste responder ou recusar. Dados sintéticos.
 */

/** Uma gravação presa (o molde de evento-formulario-rascunho.test.tsx): a entrada e quem responde. */
type Gravacao = { entrada: PatchDaEdicao; resolver: (resultado: ResultadoDoSalvar) => void; rejeitar: (erro: unknown) => void };

/** As props com que a tela abriu o diálogo "Itens do evento" da parte 4. */
type PropsDoDialogo = Parameters<typeof ItensDoEventoDialogo>[0];

/** Um item de client_inventory como o overview do portal o entrega. */
type ItemDoPortal = {
  id: string;
  sku_code: string;
  client_item_code: string;
  product_name: string;
  category: string;
  size?: string;
  qty_on_hand: number;
  qty_available: number;
  primary_photo_url?: string;
};

const estado = vi.hoisted(() => {
  const estado = {
    /** O documento da edição no servidor, o que a escuta entrega: `undefined` lendo, `null` sem documento. */
    edicao: undefined as EdicaoView | null | undefined,
    /** A leitura falhou; a falta é a que ela diz. */
    erro: false,
    falta: "servidor" as FaltaDaLeitura,
    /** Quantas vezes a tela pediu a nova tentativa da leitura. */
    tentativas: 0,
    tentar: () => undefined as void,
    /** Os ids que a tela pediu à leitura da edição (`null` quando não lê nada). */
    idsLidos: new Set<string | null>(),
    versao: 0,
    ouvintes: new Set<() => void>(),
    /** A escuta ao vivo entrega o documento do servidor de agora (chame dentro de `act`). */
    emitir: () => undefined as void,
    gravacoes: [] as Gravacao[],
    toasts: [] as Array<Record<string, unknown>>,
    dialogo: null as PropsDoDialogo | null,
    /** O que o overview do portal devolve em `inventory.items`. */
    estoque: [] as ItemDoPortal[],
    /** O que o Eventos de hoje (`/api/client/events`) devolve. */
    eventosDoLegado: [] as ClientEvent[],
    /** O caminho de cada pedido ao servidor, na ordem. */
    pedidos: [] as string[],
  };
  estado.tentar = () => {
    estado.tentativas += 1;
  };
  estado.emitir = () => {
    estado.versao += 1;
    for (const ouvinte of [...estado.ouvintes]) ouvinte();
  };
  return estado;
});

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "uid-ana", publicMetadata: { role: "cliente", customer_code: "BTG" } }, isLoaded: true }),
}));
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({
    toast: (aviso: Record<string, unknown>) => {
      estado.toasts.push(aviso);
    },
  }),
}));
// O .env.local da máquina pode ligar ou desligar a liberação: o teste a fixa.
vi.mock("@/lib/liberacao", async (original) => ({ ...(await original<typeof import("@/lib/liberacao")>()), EVENTOS_LIBERADO: true }));
vi.mock("@/lib/eventos/use-eventos", async () => {
  const { useSyncExternalStore } = await import("react");
  const assinar = (ouvinte: () => void) => {
    estado.ouvintes.add(ouvinte);
    return () => {
      estado.ouvintes.delete(ouvinte);
    };
  };
  return {
    useEdicaoDoEvento: (id: string | null) => {
      useSyncExternalStore(assinar, () => estado.versao);
      estado.idsLidos.add(id);
      return {
        edicao: id ? estado.edicao : undefined,
        erro: Boolean(id) && estado.erro,
        tentando: false,
        tentar: estado.tentar,
        falta: id && estado.erro ? estado.falta : null,
        lidaEm: null,
      };
    },
  };
});
vi.mock("@/lib/wms/eventos", () => ({
  salvarEdicao: (entrada: PatchDaEdicao) =>
    new Promise<ResultadoDoSalvar>((resolver, rejeitar) => {
      estado.gravacoes.push({ entrada, resolver, rejeitar });
    }),
}));
vi.mock("@/pages/client/evento-itens-dialogo", async () => {
  const { createPortal } = await import("react-dom");
  return {
    ItensDoEventoDialogo: (props: PropsDoDialogo) => {
      estado.dialogo = props;
      return createPortal(
        <div role="dialog" aria-label={`Itens do evento · ${props.edicao.event_name}`}>
          <h2>Itens do evento · {props.edicao.event_name}</h2>
        </div>,
        document.body,
      );
    },
  };
});

import { ClienteEstoque } from "./estoque";

// Os dados (docs/superpowers/plans/2026-11-26-eventos-parte-05.md, item 31).

/** A linha como a leitura a entrega: os cinco campos do que foi e voltou, nulos no rascunho. */
function lida(item: ItemDaEdicao): ItemView {
  return {
    sku_code: item.sku_code,
    client_item_code: item.client_item_code ?? null,
    product_name: item.product_name,
    size: item.size ?? null,
    category: item.category ?? null,
    quantity: item.quantity,
    foi: null,
    voltou: null,
    avariadas: null,
    nao_voltaram: null,
    observacao: null,
  };
}

/** A polo Arpoador da Necton em P, M, G e GG, com 120, 300, 200 e 80 no evento. */
const POLO: ItemView[] = edicaoDaNecton().itens.slice(0, 4);
const [POLO_P, POLO_M, POLO_G, POLO_GG] = POLO;
/** O livre de hoje de cada tamanho da polo: falta na P (120 no evento) e na M (300). */
const LIVRE_DA_POLO = new Map([
  [POLO_P.sku_code, 68],
  [POLO_M.sku_code, 284],
  [POLO_G.sku_code, 209],
  [POLO_GG.sku_code, 86],
]);

/**
 * Os 96 itens de enchimento até os 100 da edição: 95 de 13 peças e o último
 * de 65, cada um sozinho no cartão e sem "Polo" nem "Toalha" no nome (o cartão
 * da polo se acha por `card("Arpoador")`).
 */
const ENCHIMENTO: ItemView[] = Array.from({ length: 96 }, (_, indice) => {
  const numero = String(indice + 1).padStart(3, "0");
  return lida({
    sku_code: `BTG-${String(indice + 5).padStart(6, "0")}`,
    client_item_code: `BRD-${numero}`,
    product_name: `Brinde Necton ${numero}`,
    size: null,
    category: "Brindes",
    quantity: indice === 95 ? 65 : 13,
  });
});
/** O livre de cada item de enchimento: cobre o evento (13 ou 65) e fica abaixo da polo M na ordem do saldo. */
const LIVRE_DO_ENCHIMENTO = 100;

/** A toalha, fora do evento: o cartão "TOALHA · C.0659.001" da prancha, com 672 livres (o código termina no U do tamanho único). */
const TOALHA = { sku_code: "BTG-000101", client_item_code: "C.0659.001.U", product_name: "Toalha de Academia", category: "Toalha", livre: 672 };

/** A Necton com 100 itens e 2.000 peças: a polo (700) e os 96 de enchimento (1.300); a toalha fica fora. */
const EDICAO: EdicaoView = edicaoDaNecton({ itens: [...POLO, ...ENCHIMENTO] });
/** A do caso 3: a EDICAO sem o item de enchimento de 65 peças (99 itens, 1.935 peças). */
const EDICAO_99: EdicaoView = edicaoDaNecton({ itens: [...POLO, ...ENCHIMENTO.slice(0, 95)] });

function itemDoPortal(item: { sku_code: string; client_item_code: string | null; product_name: string; category: string | null; size?: string | null }, livre: number): ItemDoPortal {
  return {
    id: `inv_${item.sku_code}`,
    sku_code: item.sku_code,
    client_item_code: item.client_item_code ?? "",
    product_name: item.product_name,
    category: item.category ?? "",
    ...(item.size ? { size: item.size } : {}),
    qty_on_hand: livre,
    qty_available: livre,
  };
}

/** O Estoque do cliente: a polo, a toalha e o enchimento, todos com o livre da prateleira. */
const ESTOQUE: ItemDoPortal[] = [
  ...POLO.map((item) => itemDoPortal(item, LIVRE_DA_POLO.get(item.sku_code)!)),
  itemDoPortal(TOALHA, TOALHA.livre),
  ...ENCHIMENTO.map((item) => itemDoPortal(item, LIVRE_DO_ENCHIMENTO)),
];

/** Os produtos do Estoque como a tela os passa ao diálogo e à falta de saldo (o saldo livre e a foto de cada SKU). */
function produtosDe(estoque: readonly ItemDoPortal[]): ProdutoDoEstoque[] {
  return estoque.map((item) => ({
    sku: item.sku_code,
    clientItemCode: item.client_item_code,
    total: item.qty_on_hand,
    available: item.qty_available,
    value: 0,
    photoUrl: item.primary_photo_url ?? null,
  }));
}

/**
 * O Eventos de hoje, que o "Usar no pedido" lia pelo `?evento=`: se o legado
 * lesse a URL, acharia aqui o mesmo id (a edição ou um modelo antigo, cev_) e
 * montaria o pedido com a polo M.
 */
const MODELO_ANTIGO = "cev_00000000000000a1";
const EVENTOS_DO_LEGADO: ClientEvent[] = [EDICAO.id, MODELO_ANTIGO].map((id) => ({
  id,
  name: "B2B Conference Necton",
  description: null,
  venue: "Hotel Unique",
  address: null,
  next_date: null,
  schedule: null,
  logistics: null,
  items: [{ sku_code: POLO_M.sku_code, client_item_code: POLO_M.client_item_code, product_name: POLO_M.product_name, quantity: 300 }],
}));

// O arnês (o de estoque-carregando.test.tsx), com as ajudas dos casos.

const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

let raiz: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.edicao = EDICAO;
  estado.erro = false;
  estado.falta = "servidor";
  estado.tentativas = 0;
  estado.idsLidos.clear();
  estado.versao = 0;
  estado.ouvintes.clear();
  estado.gravacoes = [];
  estado.toasts = [];
  estado.dialogo = null;
  estado.estoque = ESTOQUE;
  estado.eventosDoLegado = EVENTOS_DO_LEGADO;
  estado.pedidos = [];
  window.localStorage.clear();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL) => {
      const url = new URL(String(entrada), window.location.origin);
      estado.pedidos.push(url.pathname);
      if (url.pathname === "/api/client/overview") return json({ customer: { code: "BTG", name: "BTG Pactual" }, inventory: { items: estado.estoque } });
      if (url.pathname === "/api/client/events") return json({ events: estado.eventosDoLegado });
      if (url.pathname.startsWith("/api/client/inventory/dates/")) return json({ datas: [] });
      return json({});
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => raiz?.unmount());
  raiz = null;
  container.remove();
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

const espera = (ms: number) => act(async () => new Promise((pronto) => setTimeout(pronto, ms)));

async function ate(condicao: () => unknown, limiteMs = 3_000) {
  const fim = Date.now() + limiteMs;
  while (!condicao()) {
    if (Date.now() > fim) throw new Error("A tela não chegou ao estado esperado em 3 s.");
    await espera(20);
  }
}

async function montar(tela: ReactNode) {
  await act(async () =>
    raiz!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        {/* Antes da tela, como no App: a região já está na página quando a tela fala. */}
        <Anunciador />
        <Router>{tela}</Router>
      </QueryClientProvider>,
    ),
  );
}

/** Abre o Estoque na busca dada (`?evento=…`, ou nada) e espera o catálogo. */
async function abrirOEstoque(caminho = "/portal/estoque") {
  window.history.replaceState(null, "", caminho);
  await montar(<ClienteEstoque />);
  await ate(() => card("Arpoador"));
}

/** O "Escolher no Estoque" do formulário: o Estoque com o `?evento=` da edição, que o servidor tem como `edicao`. */
function abrirNoEvento(edicao: EdicaoView = EDICAO) {
  estado.edicao = edicao;
  return abrirOEstoque(hrefDoEstoqueDoEvento(edicao.id));
}

/** O botão pelo rótulo; o botão de ação, pela camada que está na tela. */
function botao(rotulo: string, dentro: ParentNode = container) {
  return [...dentro.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === rotulo || item.querySelector(".botao-acao-camada[data-atual]")?.textContent?.trim() === rotulo,
  );
}

const card = (nome: string) => [...container.querySelectorAll<HTMLElement>('[data-testid="stock-card"]')].find((item) => item.textContent?.includes(nome))!;
const anunciado = () => container.querySelector("[data-anunciador]")?.textContent ?? "";

/** O diálogo aberto (num portal, fora do container) pelo nome que o leitor de tela ouve. */
function dialogo(nome: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((item) => {
    const rotulo = item.getAttribute("aria-label") ?? document.getElementById(item.getAttribute("aria-labelledby") ?? "")?.textContent;
    return rotulo?.trim() === nome;
  });
}

/** Quantos pedidos foram ao caminho dado. */
const pedidosA = (caminho: string) => estado.pedidos.filter((pedido) => pedido === caminho).length;

/** O pedido avulso guardado neste aparelho (por cliente e pessoa). */
const pedidoGuardado = () => readStoredCart(browserCartStorage(), cartStorageKey("BTG", "uid-ana")).cart;

/** As linhas da polo no pedido avulso guardado. */
const poloNoPedido = () => Object.keys(pedidoGuardado()).filter((chave) => POLO.some((item) => chave.startsWith(`${item.sku_code}::`)));

/** O que o servidor grava com o patch: os itens dele como a leitura os entrega, os totais refeitos e a edição seguinte. */
function gravadaNoServidor(entrada: PatchDaEdicao): EdicaoView {
  const base = estado.edicao;
  if (!base) throw new Error("Sem a edição no servidor.");
  const pedidos: readonly ItemDaEdicao[] = entrada.patch.itens ?? base.itens;
  const itens = pedidos.map(lida);
  return { ...base, itens, itens_total: itens.length, pecas_total: itens.reduce((soma, item) => soma + item.quantity, 0), edicao: entrada.expected_edicao + 1 };
}

/** A gravação presa responde: o documento do servidor passa a ser o gravado e a resposta chega; a escuta, só com `emitir()`. */
async function responder(gravacao: Gravacao | undefined = estado.gravacoes.at(-1)) {
  if (!gravacao) throw new Error("Nenhuma gravação a responder.");
  const edition = gravadaNoServidor(gravacao.entrada);
  estado.edicao = edition;
  await act(async () => gravacao.resolver({ id: edition.id, edicao: edition.edicao, created: false, edition }));
}

/** A gravação presa é recusada sem gravar nada, com o erro como o wrapper o entrega (a frase e o código da callable). */
async function recusar(gravacao: Gravacao | undefined = estado.gravacoes.at(-1), code = "failed-precondition", message = "A edição mudou em outra aba") {
  if (!gravacao) throw new Error("Nenhuma gravação a recusar.");
  await act(async () => gravacao.rejeitar(Object.assign(new Error(message), { code })));
}

/** A escuta ao vivo entrega o documento do servidor de agora. */
function emitir() {
  act(() => estado.emitir());
}

/** O relógio falso só onde o tempo é o que se testa: o catálogo carrega antes, no relógio real. */
async function comRelogioFalso(passos: () => Promise<void>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  try {
    await passos();
  } finally {
    vi.useRealTimers();
  }
}

/** Anda o relógio falso. */
const avancar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("com a liberação, o legado do 'Usar no pedido' não lê o ?evento=", () => {
  it("com ?evento= de uma edição em rascunho, nada é pedido a /api/client/events, o ?evento= fica na URL e o pedido guardado não ganha a polo", async () => {
    await abrirNoEvento(EDICAO);
    expect(pedidosA("/api/client/overview")).toBeGreaterThan(0);
    expect(pedidosA("/api/client/events")).toBe(0);
    expect(new URLSearchParams(window.location.search).get("evento")).toBe(EDICAO.id);
    expect(poloNoPedido()).toEqual([]);
    expect(estado.toasts).toEqual([]);
  });
});
