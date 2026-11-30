// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LIMITES } from "@workspace/dominio";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { Anunciador } from "@/lib/carregando/anunciador";
import { CARREGANDO } from "@/lib/carregando/tempo";
import { browserCartStorage, cartStorageKey, patchStoredCart, readStoredCart } from "@/lib/client-cart";
import type { ClientEvent } from "@/lib/client-events";
import { periodoDaEdicao } from "@/lib/eventos/cronograma";
import { comQuantidade, faltasDeSaldo, itemDeEntrada, textoDasFaltas, type ProdutoDoEstoque } from "@/lib/eventos/itens";
import { hrefDaEdicao, hrefDoEstoqueDoEvento } from "@/lib/eventos/navegacao";
import type { EdicaoView, ItemDaEdicao, ItemView, PatchDaEdicao, ResultadoDoSalvar } from "@/lib/eventos/tipos";
import type { FaltaDaLeitura } from "@/lib/operacao/leitura";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { depoisDoToqueDuplo, rotuloDoBotao, textosVisiveis, travado } from "@/test/botoes";
import { edicaoDaNecton } from "@/test/eventos-necton";
import { textosDaTela, textosForaDaLista } from "@/test/textos";

import { GRAVAR_APOS_MS } from "./estoque-evento";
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
  /** No RECEBIMENTO, ainda sem guarda. */
  qty_receiving?: number;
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
    /** Os envios do pedido avulso (POST /api/client/requests), cada um preso até o teste dar a resposta. */
    envios: [] as Array<(resposta: Response) => void>,
    /** O que a tela pediu ao Anunciador para dizer, na ordem (o dito e o que esperou a vez). */
    anuncios: [] as string[],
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
// O Anunciador de verdade, com o registro do que a tela pede para dizer: a confirmação que não pode ser dita se confere
// sem esperar o intervalo dele.
vi.mock("@/lib/carregando/anunciador", async (original) => {
  const real = await original<typeof import("@/lib/carregando/anunciador")>();
  const falar = real.useAnuncio();
  const anunciar = (texto: string) => {
    estado.anuncios.push(texto);
    return falar(texto);
  };
  return { ...real, useAnuncio: () => anunciar };
});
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

import { ClienteEstoque, groupInventoryProducts } from "./estoque";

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
/** A do caso 4: a EDICAO com a polo M em 250 (o contador sobe a 300, acima dos 284 livres). */
const EDICAO_M_250: EdicaoView = edicaoDaNecton({ itens: comQuantidade([...POLO, ...ENCHIMENTO], POLO_M.sku_code, 250) });
/** O primeiro do enchimento, fora da EDICAO_98: o terceiro cartão, depois da toalha e da polo. */
const BRINDE_001 = ENCHIMENTO[0];
/** A EDICAO sem o primeiro e o último do enchimento (98 itens): a toalha e o "Brinde Necton 001" entram um depois do outro. */
const EDICAO_98: EdicaoView = edicaoDaNecton({ itens: [...POLO, ...ENCHIMENTO.slice(1, 95)] });
/**
 * Outro rascunho do cliente, na versão 7, com 40 toalhas: o que o voltar do navegador abre no Estoque ainda montado
 * (o ?evento= troca, e a rota não).
 */
const OUTRA: EdicaoView = edicaoDaNecton({
  id: "ced_fedcba9876543210",
  event_id: "cve_fedcba9876543210",
  event_name: "Feira de Varejo",
  edicao: 7,
  itens: [lida({ sku_code: TOALHA.sku_code, client_item_code: TOALHA.client_item_code, product_name: TOALHA.product_name, size: null, category: TOALHA.category, quantity: 40 })],
});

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
  estado.envios = [];
  estado.anuncios = [];
  window.localStorage.clear();
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(entrada), window.location.origin);
      estado.pedidos.push(url.pathname);
      if (url.pathname === "/api/client/requests" && init?.method === "POST") return new Promise<Response>((responder) => estado.envios.push(responder));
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

/**
 * O prazo de cada caso de tela. Todos montam o catálogo de 101 produtos, e o
 * arnês guarda o estado no módulo: o caso que estoura o prazo não para, e o
 * resto dele roda dentro do caso seguinte (responde a gravação dele, mexe na
 * tela dele). Com 30 s, o runner lento termina o caso numa conferência ou no
 * limite do `ate` (10 s), que fica abaixo do prazo.
 */
const PRAZO_DO_CASO = { timeout: 30_000 };

async function ate(condicao: () => unknown, limiteMs = 10_000) {
  const fim = Date.now() + limiteMs;
  while (!condicao()) {
    if (Date.now() > fim) throw new Error(`A tela não chegou ao estado esperado em ${limiteMs / 1000} s.`);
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

/** O pedido avulso guardado neste aparelho com duas toalhas, para o Hotel Unique; devolve a chave da linha. */
function guardarOPedidoDaToalha(): string {
  const [daToalha] = groupInventoryProducts([itemDoPortal(TOALHA, TOALHA.livre)]);
  patchStoredCart(browserCartStorage(), cartStorageKey("BTG", "uid-ana"), { cart: { [daToalha!.key]: 2 }, destination: "Hotel Unique" });
  return daToalha!.key;
}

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

// As peças do modo na tela. No jsdom o CSS não esconde nada: a coluna (só na
// janela larga) e a gaveta (abaixo dela) se acham pela estrutura e pelos aria-*.

const aFaixa = () => container.querySelector<HTMLElement>('[data-testid="faixa-do-evento"]');
/** A coluna "Itens do evento" ao lado do catálogo; a da gaveta fica no portal, fora do container. */
const aColuna = () => container.querySelector<HTMLElement>('aside[data-testid="painel-do-evento"]');
const oCabecalho = () => container.querySelector<HTMLElement>("main header")!;
const aBarra = () => container.querySelector<HTMLElement>('[data-testid="stock-toolbar"]')!;
/** Os dois "Itens do evento" do cabeçalho: o da janela larga (leva à coluna) e o de baixo dela (abre a gaveta, com aria-expanded). */
const botoesDoCabecalho = () => [...oCabecalho().querySelectorAll<HTMLButtonElement>('button[aria-label^="Abrir os itens do evento"]')];
const botaoDaGaveta = () => botoesDoCabecalho().find((item) => item.hasAttribute("aria-expanded"))!;
const botaoDaColuna = () => botoesDoCabecalho().find((item) => !item.hasAttribute("aria-expanded"))!;
/** A gaveta "Itens do evento" (o SideDrawer) e o diálogo da lista inteira (o da parte 4, simulado). */
const aGaveta = () => dialogo("Itens do evento");
const oDialogoDosItens = () => dialogo(`Itens do evento · ${EDICAO.event_name}`);
const oPainelDaGaveta = () => aGaveta()?.querySelector<HTMLElement>('[data-testid="painel-do-evento"]') ?? null;
const oResultado = () => container.querySelector('[data-testid="stock-results-count"]')?.textContent;
const oSaldoDaBarra = () => aBarra().querySelector<HTMLSelectElement>('select[aria-label="Filtrar por saldo"]')!;
const aBarraDoCelular = () => [...container.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.startsWith("Evento ·"));
const aFalhaDaEdicao = () => container.querySelector<HTMLElement>("[data-falha-na-secao]");
const osCards = () => [...container.querySelectorAll<HTMLElement>('[data-testid="stock-card"]')];

/** O valor e o texto de cada opção do select. */
const opcoes = (select: HTMLSelectElement) => [...select.options].map((opcao) => [opcao.value, opcao.textContent]);
const SALDO_FORA_DO_MODO = ["todos", "disponiveis", "baixo", "zerado"];

/** O antes e o depois na ordem do documento. */
const vemAntes = (antes: Node, depois: Node) => Boolean(antes.compareDocumentPosition(depois) & Node.DOCUMENT_POSITION_FOLLOWING);

/** O toque da pessoa: o foco vai ao controle (o click() do jsdom não o leva) e o clique acontece. */
async function tocar(elemento: HTMLElement | null | undefined) {
  if (!elemento) throw new Error("O controle não está na tela.");
  elemento.focus();
  await act(async () => elemento.click());
}

async function escolher(select: HTMLSelectElement, valor: string) {
  await act(async () => {
    select.value = valor;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** A busca muda sem montar a tela de novo (o wouter ouve o pushState). */
function irPara(caminho: string) {
  act(() => window.history.pushState(null, "", caminho));
}

/**
 * O voltar do navegador para outra edição com o Estoque montado: o ?evento= troca, e a leitura começa do zero, como a
 * escuta ao vivo faz com a chave nova (o modo fecha enquanto ela lê), até entregar o documento da outra.
 */
function abrirPelaLeitura(edicao: EdicaoView) {
  estado.edicao = undefined;
  irPara(hrefDoEstoqueDoEvento(edicao.id));
  estado.edicao = edicao;
  emitir();
}

/** O caminho de agora, com a busca. */
const aUrl = () => `${window.location.pathname}${window.location.search}`;

/** O último item do evento, o mais recente: a primeira linha do painel ("Brinde Necton 096", 65 peças). */
const ULTIMO = ENCHIMENTO[95];

// O cartão, a lista e o detalhe no modo (itens 12 a 18 do plano).

/** O nome da polo como o contador do cartão o diz, com o tamanho. */
const POLO_NOME = "Polo Masculino Piquet Arpoador";
/** As camadas da ação do evento que não estão à vista no repouso: a espera, o sucesso e o "Conferir" (o erro repete o rótulo). */
const CAMADAS_DA_ACAO = ["Gravando no evento…", "No evento", "Conferir"];
/** As seis chaves do item de entrada (o ItemDaEdicaoSchema do servidor é `.strict()`). */
const SEIS_CHAVES = ["category", "client_item_code", "product_name", "quantity", "size", "sku_code"];
const FOTO_DA_POLO = "https://fotos.exemplo/polo-arpoador.jpg";

/** O botão do tamanho no cartão ("M", com o disponível embaixo). */
function tamanho(cartao: HTMLElement, rotulo: string) {
  const achado = [...cartao.querySelectorAll<HTMLButtonElement>('[role="group"] button')].find((item) => item.firstElementChild?.textContent === rotulo);
  if (!achado) throw new Error(`O tamanho ${rotulo} não está no cartão.`);
  return achado;
}

/** A ação do evento no cartão, na linha ou no detalhe ("Adicionar ao evento", "Alterar no evento"). */
const acaoDoEvento = (raiz: ParentNode) =>
  [...raiz.querySelectorAll<HTMLButtonElement>("button.botao-acao")].find((item) => item.textContent?.includes("Gravando no evento…"));
/** O contador do cartão, da linha ou do detalhe. */
const contador = (raiz: ParentNode) => raiz.querySelector<HTMLInputElement>('input[type="number"]');
/** O + e o − do contador, pelo nome do produto que ele diz. */
const mais = (raiz: ParentNode, nome: string) => raiz.querySelector<HTMLElement>(`[aria-label="Aumentar quantidade de ${nome}"]`);
const menos = (raiz: ParentNode, nome: string) => raiz.querySelector<HTMLElement>(`[aria-label="Diminuir quantidade de ${nome}"]`);
/** A linha do disponível do cartão, como a pessoa a lê. */
const linhaDoDisponivel = (cartao: HTMLElement) =>
  [...cartao.querySelectorAll("p")]
    .find((item) => /disponíve|Sem saldo no momento/.test(item.textContent ?? ""))
    ?.textContent?.replace(/\s+/g, " ")
    .trim();
/** O valor de um número do detalhe, pelo rótulo dele ("No evento"). */
const fato = (raiz: ParentNode, rotulo: string) => [...raiz.querySelectorAll("p")].find((item) => item.textContent === rotulo)?.nextElementSibling?.textContent;
/** A quantidade do SKU numa gravação. */
const quantidadeGravada = (gravacao: Gravacao | undefined, sku: string) => gravacao?.entrada.patch.itens?.find((item) => item.sku_code === sku)?.quantity;
/** O rodapé do detalhe aberto da toalha e a confirmação dele ("1 peça no evento", "1 peça adicionada ao pedido"). */
function oDetalheDaToalha() {
  const rodape = () => dialogo(TOALHA.product_name)!.querySelector<HTMLElement>('[data-testid="detalhe-rodape"]')!;
  const adicionado = () => rodape().querySelector('[data-testid="detalhe-adicionado"]')?.textContent;
  return { rodape, adicionado };
}
/** As confirmações do detalhe que a tela pediu ao Anunciador, na ordem. */
const confirmacoesAnunciadas = () => estado.anuncios.filter((texto) => /^[\d.]+ peças? (no evento|adicionadas? ao pedido)$/.test(texto));
const aBuscaDaBarra = () => aBarra().querySelector<HTMLInputElement>('input[aria-label="Buscar por nome ou código"]')!;

async function digitar(campo: HTMLInputElement | null | undefined, valor: string) {
  if (!campo) throw new Error("O campo não está na tela.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// O painel e o diálogo ligados na tela (itens 19 a 23 do plano).

/** A linha do painel pelo nome que ela diz ("Brinde Necton 096", "Polo … · M"), pelo contador dela. */
const linhaDoPainel = (painel: ParentNode, nome: string) => painel.querySelector<HTMLElement>(`[aria-label="Quantidade de ${nome}"]`)?.closest("li") ?? null;
/**
 * O nome escrito na linha do painel, pelo texto dele (não o rótulo do contador nem o do X): o elemento que recebe o
 * foco, com o nome e o tamanho em pedaços dentro dele.
 */
const nomeDaLinha = (painel: ParentNode, nome: string) => {
  const escrito = linhaDoPainel(painel, nome)?.querySelector<HTMLElement>("[data-nome-da-linha]") ?? null;
  return escrito?.textContent === nome ? escrito : null;
};
/** O X da linha do painel. */
const tirar = (painel: ParentNode, nome: string) => painel.querySelector<HTMLElement>(`[aria-label="Tirar ${nome} do evento"]`);
/** O "Voltar ao evento" da faixa, da coluna ou da gaveta, em qualquer camada (também no gerúndio). */
const oVoltar = (raiz: ParentNode) => [...raiz.querySelectorAll<HTMLButtonElement>("button.botao-acao")].find((item) => item.textContent?.includes("Voltar ao evento"));
/** A linha de estado da gravação no rodapé da gaveta ("Gravando no evento…"). */
const aLinhaDaGravacao = (raiz: ParentNode) => raiz.querySelector<HTMLElement>("[data-gravando-no-evento]");
/**
 * As esperas à vista na raiz: os "Gravando no evento…" e as caixas do indicador, sem as camadas escondidas do botão de
 * ação (o `textosVisiveis` junta os textos iguais e mostraria um só).
 */
function esperasAVista(raiz: ParentNode) {
  const aVista = (elemento: Element) => !elemento.closest('.botao-acao-camada[aria-hidden="true"]');
  const comOGerundio = [...raiz.querySelectorAll("*")].filter(
    (elemento) => aVista(elemento) && [...elemento.childNodes].some((no) => no.nodeType === Node.TEXT_NODE && no.textContent?.trim() === "Gravando no evento…"),
  );
  return { gerundios: comOGerundio.length, caixas: [...raiz.querySelectorAll("[data-spinner]")].filter(aVista).length };
}
/** Os produtos que o diálogo recebeu, pelo SKU e pelo disponível, em ordem. */
const oSaldoDosProdutos = (produtos: readonly ProdutoDoEstoque[]) => produtos.map((produto) => [produto.sku, produto.available]).sort();

/** O Estoque sem o Brinde 096: com a EDICAO_99, só a toalha fica fora do evento. */
const ESTOQUE_SO_A_TOALHA_FORA = ESTOQUE.filter((item) => item.sku_code !== ULTIMO.sku_code);

/**
 * Esconde o que o CSS esconde na janela estreita, que o jsdom só vê no estilo da linha: abaixo do xl, a coluna "Itens
 * do evento" fica no DOM com o "hidden xl:block"; abaixo do md, o "Filtrar por saldo" da barra, com o "hidden
 * md:block", e o "Filtros" da janela larga, com o "hidden md:inline-flex" (o celular filtra pelo "Filtros" dele, o
 * "md:hidden", que abre o painel de baixo). Devolve o que escondeu.
 */
function esconderComoOCss(elemento: HTMLElement) {
  elemento.style.display = "none";
  return elemento;
}
const oInvolucroDaColuna = () => aColuna()!.parentElement!;
const oInvolucroDoSaldoDaBarra = () => oSaldoDaBarra().closest("label")!.parentElement!;
/** Os dois "Filtros" da barra: o da janela larga (o popover) e o do celular (o painel de baixo). */
const osFiltrosDaBarra = () => [...aBarra().querySelectorAll<HTMLButtonElement>('button[aria-label^="Filtros"]')];
const oFiltrosDaJanelaLarga = () => osFiltrosDaBarra().find((item) => item.classList.contains("md:inline-flex"))!;
const oFiltrosDoCelular = () => osFiltrosDaBarra().find((item) => item.classList.contains("md:hidden"))!;
/** O chip "Fora do evento" sobre a lista: do md para cima, escondido (o "md:hidden"), porque o saldo está no select da barra. */
const oChipDoForaDoEvento = () => container.querySelector<HTMLElement>('[aria-label="Tirar o filtro Fora do evento"]')!;

/**
 * "Adicionar ao evento" no produto da raiz, a resposta e a volta da ação ao repouso, como no caso do cartão tocado
 * que fica em "Fora do evento": depois dela, o produto sai da lista (relógio falso).
 */
async function adicionarAteORepouso(raiz: () => HTMLElement | null | undefined) {
  await comRelogioFalso(async () => {
    await tocar(acaoDoEvento(raiz()!));
    expect(estado.gravacoes).toHaveLength(1);
    await avancar(300);
    await responder();
    await avancar(500);
    await avancar(1_000);
    await act(async () => undefined);
  });
}

/** O Esc da pessoa, no controle que tem o foco. */
async function apertarEsc() {
  await act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
}

/** O rodapé do detalhe aberto do produto, pelo nome dele. */
const oRodapeDoDetalhe = (nome: string) => dialogo(nome)!.querySelector<HTMLElement>('[data-testid="detalhe-rodape"]')!;

/**
 * "Adicionar ao evento" no detalhe aberto do produto, a resposta e a volta da ação ao repouso (relógio falso): em "Fora
 * do evento", o produto sai da lista com o detalhe aberto.
 */
async function adicionarPeloDetalheAteORepouso(nome: string) {
  await comRelogioFalso(async () => {
    await tocar(acaoDoEvento(oRodapeDoDetalhe(nome))!);
    await avancar(300);
    await responder();
    await avancar(500);
    await avancar(1_000);
    await act(async () => undefined);
  });
}

/** O Esc fecha o detalhe do produto, e a volta do foco, uma volta do relógio depois, acontece. */
async function fecharODetalhePeloEsc(nome: string) {
  await apertarEsc();
  await ate(() => !dialogo(nome));
  await espera(0);
}

/**
 * As promessas recusadas sem tratamento enquanto o caso roda. O Node as avisa
 * no fim da volta do relógio em que ficaram sem quem as trate, e o vitest as
 * conta como erro da rodada inteira; aqui elas ficam no caso que as fez.
 */
function vigiarRecusasSemTratamento() {
  const recusas: unknown[] = [];
  const ouvir = (motivo: unknown) => {
    recusas.push(motivo);
  };
  process.on("unhandledRejection", ouvir);
  return {
    recusas,
    parar: () => {
      process.off("unhandledRejection", ouvir);
    },
  };
}

describe("o Estoque do portal montando o evento (EventosPortalEstoque.dc.html)", PRAZO_DO_CASO, () => {
  it("1. com ?evento= de um rascunho, a faixa diz o evento, as datas e o total, com 'Ver os 100 itens' e 'Voltar ao evento', antes da barra; o cabeçalho troca 'Ver pedido' por 'Itens do evento'; textos e axe", async () => {
    await abrirNoEvento();
    const faixa = aFaixa()!;
    expect(faixa).not.toBeNull();
    const textos = ["Montando o evento", EDICAO.event_name, `· ${periodoDaEdicao(EDICAO.cronograma)} ·`, "100 itens · 2.000 peças", "no evento", "Ver os 100 itens", "Voltar ao evento"];
    expect(textosVisiveis(faixa.outerHTML)).toEqual(textos);
    expect(textosForaDaLista(faixa.outerHTML, [...textos, "Gravando no evento…", "Conferir"])).toEqual([]);
    expect(vemAntes(faixa, aBarra())).toBe(true);
    expect(container.querySelector('[aria-label^="Abrir pedido"]')).toBeNull();
    expect(botoesDoCabecalho().map((item) => item.getAttribute("aria-label"))).toEqual(["Abrir os itens do evento, 100 itens", "Abrir os itens do evento, 100 itens"]);
    expect(botaoDaGaveta().getAttribute("aria-expanded")).toBe("false");
    expect(textosDaTela(oCabecalho().outerHTML)).toEqual(["Estoque", "10.919 peças em 101 itens", "Itens do evento", "100"]);
    // A pílula do número: o branco do botão direto no primário (6,0:1 no claro e 4,9:1 no escuro, tokens.test.ts; o véu
    // de 20% dava 4,0 e 3,5:1), marcada pela borda clara.
    for (const doCabecalho of botoesDoCabecalho()) {
      const pilula = doCabecalho.querySelector<HTMLElement>('span[aria-hidden="true"]')!;
      expect(pilula.textContent).toBe("100");
      const classes = pilula.className.split(/\s+/);
      expect(classes.filter((classe) => classe.startsWith("bg-"))).toEqual([]);
      expect(classes).toEqual(expect.arrayContaining(["border", "border-primary-foreground/70"]));
    }
    expect(oCabecalho().querySelector("svg.lucide-calendar-days")?.getAttribute("aria-hidden")).toBe("true");
    expect(await violacoesDeAcessibilidade(oCabecalho().outerHTML + faixa.outerHTML)).toEqual([]);
    expect(estado.toasts).toEqual([]);
  });

  it("2. o cartão da polo, na M, leva 'No evento · 700', '284 disponíveis neste tamanho · 300 no evento', o contador em 300 e 'Alterar no evento'; a toalha, '672 disponíveis', o contador em 1 e 'Adicionar ao evento'; textos e axe", async () => {
    await abrirNoEvento();
    // O cartão abre no primeiro tamanho com saldo, a P.
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("68 disponíveis neste tamanho · 120 no evento");
    await tocar(tamanho(card("Arpoador"), "M"));
    const polo = card("Arpoador");
    const daPolo = [
      "No evento · 700",
      "Polo · A.01.0809.002",
      "MASC",
      "Masculino",
      POLO_NOME,
      "P",
      "68 disp.",
      "M",
      "284 disp.",
      "G",
      "209 disp.",
      "GG",
      "86 disp.",
      "284",
      "disponíveis neste tamanho · 300 no evento",
      "Alterar no evento",
    ];
    expect(textosVisiveis(polo.outerHTML)).toEqual(daPolo);
    expect(textosForaDaLista(polo.outerHTML, [...daPolo, ...CAMADAS_DA_ACAO])).toEqual([]);
    expect(contador(polo)?.value).toBe("300");
    expect(polo.querySelector("svg.lucide-check")?.getAttribute("aria-hidden")).toBe("true");
    // Já no evento: o contorno, ativo e cheio como na prancha, com o contador igual ao do evento.
    expect(acaoDoEvento(polo)!.className).not.toContain("text-primary-foreground");
    expect(travado(acaoDoEvento(polo)!)).toBe(false);
    expect(acaoDoEvento(polo)!.hasAttribute("data-esmaecido")).toBe(false);
    expect(await violacoesDeAcessibilidade(polo.outerHTML)).toEqual([]);

    const toalha = card(TOALHA.product_name);
    const daToalha = ["Toalha · C.0659.001", TOALHA.product_name, "672", "disponíveis", "Adicionar ao evento"];
    expect(textosVisiveis(toalha.outerHTML)).toEqual(daToalha);
    expect(textosForaDaLista(toalha.outerHTML, [...daToalha, ...CAMADAS_DA_ACAO])).toEqual([]);
    expect(contador(toalha)?.value).toBe("1");
    // O SKU novo: o primário, com o +.
    expect(acaoDoEvento(toalha)!.className).toContain("text-primary-foreground");
    expect(acaoDoEvento(toalha)!.querySelector(".botao-acao-camada[data-atual] svg.lucide-plus")).not.toBeNull();
    expect(travado(acaoDoEvento(toalha)!)).toBe(false);
    expect(await violacoesDeAcessibilidade(toalha.outerHTML)).toEqual([]);
    expect(estado.gravacoes).toEqual([]);
  });

  it("3. com a EDICAO_99, 'Adicionar ao evento' da toalha grava a lista inteira, reduzida aos seis campos, com expected_edicao 3, size e category, sem campo undefined; 'Gravando no evento…' aos 300 ms só no cartão tocado; a faixa fica em 100 itens", async () => {
    await abrirNoEvento(EDICAO_99);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("99 itens · 1.935 peças");
    const toalha = () => card(TOALHA.product_name);
    await comRelogioFalso(async () => {
      await tocar(botao("Adicionar ao evento", toalha()));
      expect(estado.gravacoes).toHaveLength(1);
      const { entrada } = estado.gravacoes[0];
      expect(entrada).toStrictEqual({
        id: EDICAO_99.id,
        expected_edicao: 3,
        patch: {
          itens: [
            ...EDICAO_99.itens.map(itemDeEntrada),
            { sku_code: TOALHA.sku_code, client_item_code: "C.0659.001.U", product_name: "Toalha de Academia", size: null, category: "Toalha", quantity: 1 },
          ],
        },
      });
      for (const item of entrada.patch.itens ?? []) expect(Object.keys(item).sort()).toEqual(SEIS_CHAVES);
      expect(JSON.stringify(entrada)).not.toMatch(/"(foi|voltou|avariadas|nao_voltaram|observacao)"/);
      expect(JSON.stringify(entrada)).not.toContain("undefined");
      // A lista em vigor já leva a toalha; o botão tocado continua o mesmo até a espera aparecer.
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 1.936 peças");
      await avancar(299);
      expect(rotuloDoBotao(acaoDoEvento(toalha())!)).toBe("Adicionar ao evento");
      await avancar(1);
      expect(rotuloDoBotao(acaoDoEvento(toalha())!)).toBe("Gravando no evento…");
      const gravando = osCards().filter((cartao) => [...cartao.querySelectorAll("button")].some((item) => rotuloDoBotao(item) === "Gravando no evento…"));
      expect(gravando).toHaveLength(1);
      expect(gravando[0]).toBe(toalha());
      await responder();
      await avancar(500);
      expect(rotuloDoBotao(acaoDoEvento(toalha())!)).toBe("No evento");
    });
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 1.936 peças");
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.toasts).toEqual([]);
  });

  it("4. o contador do evento não é limitado pelo saldo: 300 na polo M, com 284 disponíveis, fica 300 e grava 300", async () => {
    await abrirNoEvento(EDICAO_M_250);
    await tocar(tamanho(card("Arpoador"), "M"));
    expect(contador(card("Arpoador"))?.value).toBe("250");
    // O contador igual ao do evento não trava "Alterar no evento" (a prancha o desenha ativo).
    expect(travado(acaoDoEvento(card("Arpoador"))!)).toBe(false);
    await digitar(contador(card("Arpoador")), "300");
    expect(contador(card("Arpoador"))?.value).toBe("300");
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("284 disponíveis neste tamanho · 250 no evento");
    await tocar(botao("Alterar no evento", card("Arpoador")));
    expect(estado.gravacoes).toHaveLength(1);
    expect(quantidadeGravada(estado.gravacoes[0], POLO_M.sku_code)).toBe(300);
    await responder();
    expect(contador(card("Arpoador"))?.value).toBe("300");
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("284 disponíveis neste tamanho · 300 no evento");
  });

  it("5. com 100 itens, 'Adicionar ao evento' de um SKU novo não chama o servidor: o botão dá o erro e o toast diz a frase do servidor; 'Alterar no evento' de um dos 100 grava", async () => {
    await abrirNoEvento();
    const toalha = () => card(TOALHA.product_name);
    // A prancha: com 100 itens, "Adicionar ao evento" fica ativo; o toque recusa.
    expect(travado(acaoDoEvento(toalha())!)).toBe(false);
    await tocar(botao("Adicionar ao evento", toalha()));
    expect(estado.gravacoes).toEqual([]);
    expect(estado.toasts).toEqual([{ title: "A edição leva até 100 itens", variant: "destructive" }]);
    await ate(() => acaoDoEvento(toalha())?.getAttribute("data-estado") === "erro");
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 2.000 peças");
    expect(contador(toalha())?.value).toBe("1");

    await tocar(tamanho(card("Arpoador"), "M"));
    await tocar(menos(card("Arpoador"), `${POLO_NOME} · M`));
    await tocar(botao("Alterar no evento", card("Arpoador")));
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.gravacoes[0].entrada.patch.itens).toHaveLength(100);
    expect(quantidadeGravada(estado.gravacoes[0], POLO_M.sku_code)).toBe(299);
  });

  it("6. o saldo oferece Todos, Com saldo, No evento e Fora do evento, com as contagens, na barra e no painel do celular; 'No evento' deixa a polo e os 96 de enchimento, e 'Fora do evento', só a toalha", async () => {
    await abrirNoEvento();
    const noModo = [
      ["todos", "Todos · 101"],
      ["disponiveis", "Com saldo · 101"],
      ["no_evento", "No evento · 100"],
      ["fora_do_evento", "Fora do evento · 1"],
    ];
    expect(opcoes(oSaldoDaBarra())).toEqual(noModo);
    expect(oResultado()).toBe("101 itens encontrados");
    await escolher(oSaldoDaBarra(), "no_evento");
    expect(oResultado()).toBe("100 itens no evento");
    expect(card("Arpoador")).toBeDefined();
    expect(card("Toalha")).toBeUndefined();
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    expect(oResultado()).toBe("1 item fora do evento");
    expect(osCards()).toHaveLength(1);
    expect(osCards()[0].textContent).toContain(TOALHA.product_name);
    // O painel de filtros do celular oferece as mesmas opções.
    await tocar([...container.querySelectorAll<HTMLButtonElement>('button[aria-label^="Filtros"]')].find((item) => item.classList.contains("md:hidden")));
    const doCelular = [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select[aria-label="Filtrar por saldo"]')];
    expect(doCelular).toHaveLength(1);
    expect(opcoes(doCelular[0])).toEqual(noModo);
    expect(doCelular[0].value).toBe("fora_do_evento");
  });

  it("7. o painel 'Itens do evento' na coluna: o total, a falta de saldo pela textoDasFaltas(faltasDeSaldo(...)) da parte 4, a busca, as seis linhas da mais recente para a mais antiga com o nome e o tamanho, o código da família e o disponível do Estoque, o contador e o X, 'Mostrando 6 de 100 itens', 'Ver os 100 itens' e o rodapé com 'Voltar ao evento'; textos e axe", async () => {
    estado.estoque = ESTOQUE.map((item) => (POLO.some((daPolo) => daPolo.sku_code === item.sku_code) ? { ...item, primary_photo_url: FOTO_DA_POLO } : item));
    await abrirNoEvento();
    const coluna = aColuna()!;
    // A linha da falta é a da parte 4, com os produtos do Estoque: a polo P e a M passam do disponível.
    const falta = textoDasFaltas(faltasDeSaldo(EDICAO.itens, produtosDe(estado.estoque)));
    expect(falta).toBe(`Falta saldo em 2 itens: ${POLO_NOME} · P (no evento 120, disponível 68), ${POLO_NOME} · M (no evento 300, disponível 284)`);
    // As seis mais recentes: o fim da lista da edição, de trás para a frente.
    const recentes = ENCHIMENTO.slice(-6).reverse();
    const textos = [
      "Itens do evento",
      "B2B Conference Necton · 100 itens · 2.000 peças",
      falta!,
      "Tela cheia",
      ...recentes.flatMap((item) => [item.product_name, `${item.client_item_code} · 100 disponíveis`]),
      "Mostrando 6 de 100 itens",
      "Ver os 100 itens",
      "100 itens",
      "2.000 peças",
      "Voltar ao evento",
    ];
    expect(textosVisiveis(coluna.outerHTML)).toEqual(textos);
    expect(textosForaDaLista(coluna.outerHTML, [...textos, "Gravando no evento…", "Conferir"])).toEqual([]);
    expect(coluna.querySelectorAll("li")).toHaveLength(6);
    const busca = coluna.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect([busca.placeholder, busca.getAttribute("aria-label")]).toEqual(["Buscar entre os 100 itens do evento", "Buscar entre os 100 itens do evento"]);
    const ultima = linhaDoPainel(coluna, ULTIMO.product_name)!;
    expect(coluna.querySelector("li")).toBe(ultima);
    expect([contador(ultima)?.value, contador(ultima)?.min, contador(ultima)?.max]).toEqual(["65", "1", String(LIMITES.quantidade)]);
    expect(tirar(ultima, ULTIMO.product_name)).not.toBeNull();
    expect(ultima.querySelector("img")).toBeNull();
    expect(await violacoesDeAcessibilidade(coluna.outerHTML)).toEqual([]);

    // A busca acha a polo, na ordem do painel (a mais recente primeiro), com o código da família, o disponível e a foto.
    await digitar(busca, "arpoador");
    // O nome e o tamanho ficam em pedaços: cada linha pelo nome inteiro e pela linha de baixo.
    const daPolo = [...aColuna()!.querySelectorAll("li")].map((linha) => {
      const nome = linha.querySelector<HTMLElement>("[data-nome-da-linha]");
      return [nome?.textContent, nome?.nextElementSibling?.textContent];
    });
    expect(daPolo).toEqual([
      [`${POLO_NOME} · GG`, "A.01.0809.002 · 86 disponíveis"],
      [`${POLO_NOME} · G`, "A.01.0809.002 · 209 disponíveis"],
      [`${POLO_NOME} · M`, "A.01.0809.002 · 284 disponíveis"],
      [`${POLO_NOME} · P`, "A.01.0809.002 · 68 disponíveis"],
    ]);
    expect(textosVisiveis(aColuna()!.outerHTML).filter((texto) => texto.startsWith("Mostrando"))).toEqual(["Mostrando 4 de 4 itens"]);
    const m = linhaDoPainel(aColuna()!, `${POLO_NOME} · M`)!;
    expect(m.querySelector("img")?.getAttribute("src")).toBe(FOTO_DA_POLO);
    expect(m.querySelector("img")?.getAttribute("alt")).toBe("");
    expect(await violacoesDeAcessibilidade(aColuna()!.outerHTML)).toEqual([]);
  });

  it("8. o contador do painel grava uma vez, um segundo depois da mudança (relógio falso); o X grava na hora, sem a linha; 'Ver os N itens' do painel abre o diálogo com a lista em vigor e os produtos do Estoque, com o foco no botão tocado, e o onMudar dele grava na hora", async () => {
    await abrirNoEvento();
    const nome = ULTIMO.product_name;
    await comRelogioFalso(async () => {
      await tocar(mais(aColuna()!, nome));
      // A lista em vigor já tem a mudança; nada foi ao servidor.
      expect(contador(linhaDoPainel(aColuna()!, nome)!)?.value).toBe("66");
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 2.001 peças");
      await avancar(GRAVAR_APOS_MS - 1);
      expect(estado.gravacoes).toEqual([]);
      await avancar(1);
      expect(estado.gravacoes).toHaveLength(1);
    });
    expect(estado.gravacoes[0].entrada).toStrictEqual({
      id: EDICAO.id,
      expected_edicao: 3,
      patch: { itens: comQuantidade(EDICAO.itens, ULTIMO.sku_code, 66).map(itemDeEntrada) },
    });
    await responder();
    emitir();

    // O X grava na hora, com a lista sem a linha, que sai do painel.
    const penultimo = ENCHIMENTO[94];
    await tocar(tirar(aColuna()!, penultimo.product_name));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toStrictEqual({
      id: EDICAO.id,
      expected_edicao: 4,
      patch: { itens: comQuantidade(estado.edicao!.itens, penultimo.sku_code, 0).map(itemDeEntrada) },
    });
    expect(estado.gravacoes[1].entrada.patch.itens).toHaveLength(99);
    expect(linhaDoPainel(aColuna()!, penultimo.product_name)).toBeNull();
    expect(textosVisiveis(aColuna()!.outerHTML)).toContain("B2B Conference Necton · 99 itens · 1.988 peças");
    await responder();
    emitir();

    // "Ver os 99 itens" do painel: o diálogo da parte 4 com a lista em vigor e os produtos do Estoque. O foco fica no
    // botão tocado, a quem o diálogo o devolve ao fechar.
    const verTodos = botao("Ver os 99 itens", aColuna()!)!;
    await tocar(verTodos);
    expect(oDialogoDosItens()).toBeDefined();
    expect(document.activeElement).toBe(verTodos);
    expect(estado.dialogo!.edicao.itens).toEqual(estado.edicao!.itens);
    expect(oSaldoDosProdutos(estado.dialogo!.produtos ?? [])).toEqual(oSaldoDosProdutos(produtosDe(ESTOQUE)));
    act(() => estado.dialogo!.onMudar(comQuantidade(estado.dialogo!.edicao.itens, POLO_G.sku_code, 199)));
    expect(estado.gravacoes).toHaveLength(3);
    expect(estado.gravacoes[2].entrada).toStrictEqual({
      id: EDICAO.id,
      expected_edicao: 5,
      patch: { itens: comQuantidade(estado.edicao!.itens, POLO_G.sku_code, 199).map(itemDeEntrada) },
    });
    await responder();
    expect(estado.dialogo!.edicao.itens.find((item) => item.sku_code === POLO_G.sku_code)?.quantity).toBe(199);
    expect(estado.toasts).toEqual([]);
  });

  it("10. a leitura que falha (a edição apagada ou de outro cliente: a regra nega) fica na região, sem toast e com o ?evento= na URL", async () => {
    estado.edicao = undefined;
    estado.erro = true;
    estado.falta = "servidor";
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    expect(aFalhaDaEdicao()?.textContent).toContain("Não foi possível carregar a edição.");
    expect(estado.toasts).toEqual([]);
    expect(new URLSearchParams(window.location.search).get("evento")).toBe(EDICAO.id);
    expect(aFaixa()).toBeNull();
  });

  it("10. o ?evento= que não é de edição (o 'Usar no pedido' antigo, cev_) não é lido: toast 'Edição não encontrada', o Estoque sem o modo e nada pedido ao legado", async () => {
    await abrirOEstoque(`/portal/estoque?evento=${MODELO_ANTIGO}`);
    await ate(() => estado.toasts.length > 0);
    expect(estado.toasts).toEqual([{ title: "Edição não encontrada", description: "Ela pode ter sido excluída. Veja a lista em Eventos.", variant: "destructive" }]);
    await ate(() => aUrl() === "/portal/estoque");
    expect([...estado.idsLidos]).toEqual([null]);
    expect(pedidosA("/api/client/events")).toBe(0);
    expect(aFaixa()).toBeNull();
    expect(aColuna()).toBeNull();
    expect(poloNoPedido()).toEqual([]);
    expect(card("Arpoador")).toBeDefined();
  });

  it("10. a edição sem documento lido (null) também volta ao Estoque com 'Edição não encontrada'; a enviada vai à página dela com 'A edição já foi enviada'", async () => {
    estado.edicao = null;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    await ate(() => estado.toasts.length > 0);
    expect(estado.toasts).toEqual([{ title: "Edição não encontrada", description: "Ela pode ter sido excluída. Veja a lista em Eventos.", variant: "destructive" }]);
    await ate(() => aUrl() === "/portal/estoque");
    expect(aFaixa()).toBeNull();

    estado.toasts = [];
    estado.edicao = { ...EDICAO, status: "enviado" };
    irPara(hrefDoEstoqueDoEvento(EDICAO.id));
    await ate(() => estado.toasts.length > 0);
    expect(estado.toasts).toEqual([{ title: "A edição já foi enviada", description: "Os itens não mudam depois do envio." }]);
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
    expect(aFaixa()).toBeNull();
  });

  it("11. lendo a edição (estado.edicao undefined), aos 300 ms, 'Abrindo o evento…' com a caixa, antes da barra, e o catálogo continua; aos 10 s, 'Tentar de novo' chama o tentar da leitura (relógio falso)", async () => {
    estado.edicao = undefined;
    await abrirOEstoque();
    await comRelogioFalso(async () => {
      irPara(hrefDoEstoqueDoEvento(EDICAO.id));
      const regiao = () => container.querySelector<HTMLElement>("[data-carregando-na-regiao]");
      expect(regiao()).not.toBeNull();
      await avancar(299);
      expect(regiao()!.textContent).toBe("");
      await avancar(1);
      expect(regiao()!.textContent).toContain("Abrindo o evento…");
      expect(regiao()!.querySelector("[data-spinner]")?.getAttribute("aria-hidden")).toBe("true");
      expect(vemAntes(regiao()!, aBarra())).toBe(true);
      expect(card("Arpoador")).toBeDefined();
      expect(aFaixa()).toBeNull();
      await avancar(10_000);
      const tentar = botao("Tentar de novo", regiao()!);
      expect(tentar).toBeDefined();
      await act(async () => tentar!.click());
      expect(estado.tentativas).toBe(1);
    });
  });

  it("12. no celular, a barra fixa diz 'Evento · 100 itens · 2.000 peças' e 'Ver ›' e abre o painel na gaveta", async () => {
    await abrirNoEvento();
    const barra = aBarraDoCelular()!;
    expect(barra.className).toContain("md:hidden");
    expect(textosDaTela(barra.outerHTML)).toEqual(["Evento · 100 itens · 2.000 peças", "Ver ›"]);
    expect(container.textContent).not.toContain("Pedido ·");
    await tocar(barra);
    expect(oPainelDaGaveta()).not.toBeNull();
    expect(aBarraDoCelular()).toBeUndefined();
  });

  it("13. a leitura que falha fica na região antes da barra com 'Não foi possível carregar a edição.' e 'Tentar de novo', que chama o tentar da leitura; nenhum toast, o ?evento= fica e o catálogo segue sem o modo; a nova tentativa que lê abre o modo; textos e axe", async () => {
    estado.edicao = undefined;
    estado.erro = true;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    const falha = aFalhaDaEdicao()!;
    expect(textosDaTela(falha.outerHTML)).toEqual(["Não foi possível carregar a edição.", "Tentar de novo"]);
    expect(vemAntes(falha, aBarra())).toBe(true);
    expect(await violacoesDeAcessibilidade(falha.outerHTML)).toEqual([]);
    expect(aFaixa()).toBeNull();
    expect(aColuna()).toBeNull();
    expect(opcoes(oSaldoDaBarra()).map(([valor]) => valor)).toEqual(SALDO_FORA_DO_MODO);
    expect(container.querySelector('[aria-label^="Abrir pedido"]')).not.toBeNull();
    await act(async () => botao("Tentar de novo", falha)!.click());
    expect(estado.tentativas).toBe(1);
    expect(estado.toasts).toEqual([]);
    expect(new URLSearchParams(window.location.search).get("evento")).toBe(EDICAO.id);
    // A nova tentativa lê a edição: a escuta a entrega, e o modo abre.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    expect(aFalhaDaEdicao()).toBeNull();
    expect(aFaixa()).not.toBeNull();
    expect(aColuna()).not.toBeNull();
  });

  it("sem ?evento=, nenhum ramo do modo: nem 'Abrindo o evento…', nem a faixa, nem a coluna, e a leitura da edição não lê nada", async () => {
    await abrirOEstoque();
    expect(container.querySelector("[data-carregando-na-regiao]")).toBeNull();
    await comRelogioFalso(async () => {
      await avancar(10_000);
      expect(container.textContent).not.toContain("Abrindo o evento…");
    });
    expect([...estado.idsLidos]).toEqual([null]);
    expect(aFaixa()).toBeNull();
    expect(aColuna()).toBeNull();
    expect(aBarraDoCelular()).toBeUndefined();
    expect(botoesDoCabecalho()).toEqual([]);
    expect(estado.toasts).toEqual([]);
    // Na Lista, o contador do pedido é o de sempre, não o compacto do evento.
    await tocar(botao("Lista"));
    const daM = [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === POLO_M.client_item_code)!;
    expect(contador(daM)?.className).toContain("h-9 w-20");
  });

  it("a edição que chega depois do catálogo não o monta de novo: a busca, o cartão e o tamanho escolhido ficam, e o foco continua na busca", async () => {
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    await tocar(tamanho(card("Arpoador"), "M"));
    const busca = aBuscaDaBarra();
    const cartao = card("Arpoador");
    busca.focus();
    await digitar(busca, "polo");
    expect(document.activeElement).toBe(busca);
    estado.edicao = EDICAO;
    emitir();
    expect(aFaixa()).not.toBeNull();
    expect(aBuscaDaBarra()).toBe(busca);
    expect(busca.value).toBe("polo");
    expect(document.activeElement).toBe(busca);
    expect(card("Arpoador")).toBe(cartao);
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("284 disponíveis neste tamanho · 300 no evento");
  });

  it("a edição lida sem documento (null) depois do catálogo volta ao Estoque com 'Edição não encontrada' sem montar o catálogo de novo: depois do toast e do replace, a busca, o que foi digitado e o foco nela ficam", async () => {
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    await tocar(tamanho(card("Arpoador"), "M"));
    const busca = aBuscaDaBarra();
    const cartao = card("Arpoador");
    busca.focus();
    await digitar(busca, "polo");
    expect(document.activeElement).toBe(busca);
    estado.edicao = null;
    emitir();
    await ate(() => estado.toasts.length > 0);
    expect(estado.toasts).toEqual([{ title: "Edição não encontrada", description: "Ela pode ter sido excluída. Veja a lista em Eventos.", variant: "destructive" }]);
    await ate(() => aUrl() === "/portal/estoque");
    expect(aBuscaDaBarra()).toBe(busca);
    expect(busca.value).toBe("polo");
    expect(document.activeElement).toBe(busca);
    expect(card("Arpoador")).toBe(cartao);
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("284 disponíveis neste tamanho");
  });

  it("o modo que fecha com a tela aberta não monta o catálogo de novo: a busca, o cartão e o tamanho escolhido ficam, e o foco continua na busca", async () => {
    await abrirNoEvento();
    await tocar(tamanho(card("Arpoador"), "M"));
    const busca = aBuscaDaBarra();
    const cartao = card("Arpoador");
    busca.focus();
    await digitar(busca, "polo");
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    expect(aBuscaDaBarra()).toBe(busca);
    expect(busca.value).toBe("polo");
    expect(document.activeElement).toBe(busca);
    expect(card("Arpoador")).toBe(cartao);
    expect(linhaDoDisponivel(card("Arpoador"))).toBe("284 disponíveis neste tamanho");
  });

  it("a coluna 'Itens do evento' que sai com o foco dentro dela (o modo que fecha) leva o foco à busca da barra, nunca ao body (WCAG 2.4.3)", async () => {
    await abrirNoEvento();
    const buscaDaColuna = aColuna()!.querySelector<HTMLInputElement>('input[aria-label="Buscar entre os 100 itens do evento"]')!;
    buscaDaColuna.focus();
    expect(document.activeElement).toBe(buscaDaColuna);
    // A escuta que falha (a edição apagada noutra aba) fecha o modo, e a coluna sai com o foco.
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aColuna()).toBeNull();
    await act(async () => undefined);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(aBuscaDaBarra());

    // O mesmo com o foco no contador de uma linha, quando a leitura volta e falha de novo.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    const doUltimo = contador(linhaDoPainel(aColuna()!, ULTIMO.product_name)!)!;
    doUltimo.focus();
    expect(document.activeElement).toBe(doUltimo);
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aColuna()).toBeNull();
    await act(async () => undefined);
    expect(document.activeElement).toBe(aBuscaDaBarra());
    expect(estado.toasts).toEqual([]);
  });

  it("a faixa que sai com o foco dentro dela (o modo que fecha) leva o foco ao 'Tentar de novo' da falha que entra no lugar dela e, na troca de edição pela leitura, à busca da barra; nunca ao body (WCAG 2.4.3)", async () => {
    await abrirNoEvento();
    // O "Ver os 100 itens" da faixa (o foco volta a ele quando o diálogo fecha), e a escuta que falha fecha o modo.
    botao("Ver os 100 itens", aFaixa()!)!.focus();
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    await act(async () => undefined);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(botao("Tentar de novo", aFalhaDaEdicao()!));
    // A leitura volta (a falha que sai leva o foco ao título); com o foco no "Voltar ao evento" da faixa, o mesmo.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    await act(async () => undefined);
    oVoltar(aFaixa()!)!.focus();
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    await act(async () => undefined);
    expect(document.activeElement).toBe(botao("Tentar de novo", aFalhaDaEdicao()!));
    // A troca para outra edição pela leitura (o voltar do navegador): o "Abrindo o evento…" não tem o que receba o foco,
    // e ele vai à busca da barra, onde fica quando a outra abre.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    await act(async () => undefined);
    botao("Ver os 100 itens", aFaixa()!)!.focus();
    abrirPelaLeitura(OUTRA);
    await act(async () => undefined);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(document.activeElement).toBe(aBuscaDaBarra());
    expect(estado.toasts).toEqual([]);
  });

  it("os 'Itens do evento' do cabeçalho que saem com o foco (o modo que fecha) o levam ao 'Ver pedido' que entra no lugar deles; o 'Ver pedido' que sai com o foco (o modo que abre) o leva ao 'Itens do evento' à vista; nunca ao body (WCAG 2.4.3)", async () => {
    await abrirNoEvento();
    const verPedido = () => container.querySelector<HTMLElement>('[aria-label^="Abrir pedido"]');
    for (const doCabecalho of [botaoDaGaveta, botaoDaColuna]) {
      doCabecalho().focus();
      estado.erro = true;
      estado.edicao = undefined;
      emitir();
      expect(botoesDoCabecalho()).toEqual([]);
      await act(async () => undefined);
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toBe(verPedido());
      estado.erro = false;
      estado.edicao = EDICAO;
      emitir();
      await act(async () => undefined);
    }
    // A edição que chega depois do catálogo, com o foco no "Ver pedido": o foco vai ao "Itens do evento" à vista, o de
    // baixo do xl; no xl, com o de baixo escondido, ao da coluna.
    estado.edicao = undefined;
    emitir();
    await act(async () => undefined);
    verPedido()!.focus();
    estado.edicao = EDICAO;
    emitir();
    await act(async () => undefined);
    expect(document.activeElement).toBe(botaoDaGaveta());
    const noXl = document.createElement("style");
    noXl.textContent = 'main header button[aria-label^="Abrir os itens do evento"][aria-expanded] { display: none; }';
    document.head.append(noXl);
    try {
      estado.edicao = undefined;
      emitir();
      await act(async () => undefined);
      verPedido()!.focus();
      estado.edicao = EDICAO;
      emitir();
      await act(async () => undefined);
      expect(document.activeElement).toBe(botaoDaColuna());
    } finally {
      noXl.remove();
    }
    expect(estado.toasts).toEqual([]);
  });

  it("a barra do celular que sai com o foco sem outra no lugar (o modo que fecha com o pedido vazio) leva o foco ao título da página, nunca ao body (WCAG 2.4.3)", async () => {
    await abrirNoEvento();
    aBarraDoCelular()!.focus();
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aBarraDoCelular()).toBeUndefined();
    expect(container.textContent).not.toContain("Pedido ·");
    await act(async () => undefined);
    expect(document.activeElement).toBe(container.querySelector("main h1"));
  });

  it("com o pedido guardado, o 'Pedido ·' toma o lugar do 'Evento ·' no mesmo botão quando o modo fecha, com o foco; o modo que abre sem itens no evento tira a barra, e o foco vai ao título da página", async () => {
    guardarOPedidoDaToalha();
    await abrirNoEvento();
    const barra = aBarraDoCelular()!;
    barra.focus();
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    const doPedido = [...container.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.startsWith("Pedido ·"));
    expect(doPedido).toBe(barra);
    await act(async () => undefined);
    expect(document.activeElement).toBe(barra);
    // A leitura volta com a edição sem itens: o modo abre, e a barra sai sem outra no lugar.
    estado.erro = false;
    estado.edicao = edicaoDaNecton({ itens: [] });
    emitir();
    expect(aFaixa()).not.toBeNull();
    expect([...container.querySelectorAll("button")].some((item) => item.textContent?.startsWith("Pedido ·"))).toBe(false);
    await act(async () => undefined);
    expect(document.activeElement).toBe(container.querySelector("main h1"));
  });

  it("sem o ?evento= de uma edição, a barra e o catálogo ficam direto no conteúdo da tela, sem invólucro, como na produção", async () => {
    await abrirOEstoque();
    const conteudo = container.querySelector('[data-testid="client-module-content"] > div');
    expect(conteudo).not.toBeNull();
    expect(aBarra().parentElement).toBe(conteudo);
  });

  it("o modo que fecha com a tela aberta devolve o filtro a 'Todos' e fecha o diálogo e a gaveta; o que abre leva 'Abaixo do mínimo' a 'Todos'", async () => {
    await abrirNoEvento();
    await escolher(oSaldoDaBarra(), "no_evento");
    expect(oResultado()).toBe("100 itens no evento");
    await tocar(botao("Ver os 100 itens", aFaixa()!));
    expect(oDialogoDosItens()).toBeDefined();
    // A escuta que falha fecha o modo.
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    expect(oDialogoDosItens()).toBeUndefined();
    expect(oSaldoDaBarra().value).toBe("todos");
    expect(opcoes(oSaldoDaBarra()).map(([valor]) => valor)).toEqual(SALDO_FORA_DO_MODO);
    expect(oResultado()).toBe("101 itens encontrados");
    // A escuta volta e o modo abre; a gaveta aberta fecha com o modo que fecha de novo.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    await tocar(botaoDaGaveta());
    expect(oPainelDaGaveta()).not.toBeNull();
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aGaveta()).toBeUndefined();

    // Sem o modo, "Abaixo do mínimo"; o modo que abre o leva a "Todos", que o select do modo oferece.
    estado.erro = false;
    irPara("/portal/estoque");
    await escolher(oSaldoDaBarra(), "baixo");
    expect(oSaldoDaBarra().value).toBe("baixo");
    estado.edicao = EDICAO;
    irPara(hrefDoEstoqueDoEvento(EDICAO.id));
    expect(aFaixa()).not.toBeNull();
    expect(oSaldoDaBarra().value).toBe("todos");
    expect(oResultado()).toBe("101 itens encontrados");
  });

  it("o envio do pedido avulso a caminho segura o modo: a edição que chega não fecha a gaveta 'Seu pedido' no meio do envio; recusado o envio, o modo abre depois do toast", async () => {
    const daToalha = guardarOPedidoDaToalha();
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO_99.id));
    await tocar(container.querySelector<HTMLElement>('[aria-label^="Abrir pedido"]'));
    const pedido = () => dialogo("Seu pedido");
    await tocar(botao("Enviar pedido para a Dutelog", pedido()!));
    await ate(() => estado.envios.length === 1 && pedido()?.hasAttribute("data-ocupado"));
    // A edição chega com o envio a caminho: o modo espera, e a gaveta que grava não fecha no meio (parte 13a).
    estado.edicao = EDICAO_99;
    emitir();
    expect(pedido()).toBeDefined();
    expect(pedido()?.hasAttribute("data-ocupado")).toBe(true);
    expect(aFaixa()).toBeNull();
    expect(aColuna()).toBeNull();
    // O envio recusado: o toast e, depois dele, o modo; o pedido guardado fica para depois do evento.
    await act(async () => estado.envios[0](json({ message: "Estoque insuficiente para a toalha." }, 409)));
    await ate(() => aFaixa() !== null);
    expect(estado.toasts).toEqual([{ title: "Não foi possível enviar o pedido", description: "Estoque insuficiente para a toalha.", variant: "destructive" }]);
    expect(pedido()).toBeUndefined();
    expect(pedidoGuardado()).toEqual({ [daToalha]: 2 });
  });

  it("o envio do pedido avulso que dá certo com a edição chegando no meio leva a Pedidos, como sem o modo", async () => {
    guardarOPedidoDaToalha();
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO_99.id));
    await tocar(container.querySelector<HTMLElement>('[aria-label^="Abrir pedido"]'));
    await tocar(botao("Enviar pedido para a Dutelog", dialogo("Seu pedido")!));
    await ate(() => estado.envios.length === 1 && dialogo("Seu pedido")?.hasAttribute("data-ocupado"));
    estado.edicao = EDICAO_99;
    emitir();
    expect(dialogo("Seu pedido")).toBeDefined();
    await act(async () => estado.envios[0](json({ id: "req_0000000000000001" }, 201)));
    await ate(() => aUrl() === "/portal/pedidos");
    expect(estado.toasts).toEqual([{ title: "Pedido enviado para a Dutelog", description: "Acompanhe a separação e a entrega em Pedidos." }]);
    expect(pedidoGuardado()).toEqual({});
  });

  it("'Voltar ao evento' com a gravação pendente grava na hora e só então navega para a edição, sem replace (relógio falso)", async () => {
    await abrirNoEvento();
    const nome = ULTIMO.product_name;
    let antes = 0;
    // No relógio real, a máquina lenta deixa passar o segundo do painel antes da conferência do "nada gravado".
    await comRelogioFalso(async () => {
      await tocar(aColuna()!.querySelector<HTMLElement>(`[aria-label="Aumentar quantidade de ${nome}"]`));
      // O painel junta as mudanças de um segundo: nada gravado ainda.
      expect(estado.gravacoes).toHaveLength(0);
      antes = window.history.length;
      await tocar(botao("Voltar ao evento", aFaixa()!));
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada.expected_edicao).toBe(3);
      expect(estado.gravacoes[0].entrada.patch.itens?.find((item) => item.sku_code === ULTIMO.sku_code)?.quantity).toBe(66);
      await avancar(300);
      expect(botao("Gravando no evento…", aFaixa()!)).toBeDefined();
      expect(aUrl()).toBe(hrefDoEstoqueDoEvento(EDICAO.id));
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
    expect(window.history.length).toBe(antes + 1);
  });

  it("'Voltar ao evento' não puxa de volta quem saiu do Estoque durante a espera: a gravação chega, e a URL fica onde a pessoa foi", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao("Adicionar ao evento", card(TOALHA.product_name)));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    expect(estado.gravacoes).toHaveLength(1);
    // Pedidos, pelo menu: a rota troca e o Estoque sai da tela.
    act(() => window.history.pushState(null, "", "/portal/pedidos"));
    act(() => raiz!.unmount());
    raiz = null;
    const antes = window.history.length;
    await responder();
    // Uma volta do laço: as promessas encadeadas na resposta terminam antes dela.
    await espera(0);
    expect(aUrl()).toBe("/portal/pedidos");
    expect(window.history.length).toBe(antes);
  });

  it("'Voltar ao evento' só navega se a edição aberta ainda é a do toque: com outra aberta no Estoque montado (o voltar do navegador), a gravação chega e a tela fica na outra", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao("Adicionar ao evento", card(TOALHA.product_name)));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    const vez = estado.gravacoes[0];
    // O servidor grava na primeira; a escuta da tela já é a da outra.
    const gravada = gravadaNoServidor(vez.entrada);
    estado.edicao = OUTRA;
    irPara(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    await act(async () => vez.resolver({ id: gravada.id, edicao: gravada.edicao, created: false, edition: gravada }));
    await espera(0);
    expect(aUrl()).toBe(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(aFaixa()).not.toBeNull();
  });

  it("o 'Voltar ao evento' que espera é o da edição do toque: com outra aberta no Estoque montado (o voltar do navegador, com a leitura no meio), o da outra fica livre e espera a fila dela, e a espera da primeira, quando acaba, não solta a da outra", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao("Adicionar ao evento", card(TOALHA.product_name)));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("andamento");
    const vez = estado.gravacoes[0];
    const gravada = gravadaNoServidor(vez.entrada);
    abrirPelaLeitura(OUTRA);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("repouso");
    expect(oVoltar(aColuna()!)!.getAttribute("data-estado")).toBe("repouso");
    // A mudança na outra espera o segundo do painel; o "Voltar ao evento" dela a manda na hora e espera a resposta.
    await tocar(mais(aColuna()!, TOALHA.product_name));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: OUTRA.id, expected_edicao: 7 });
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("andamento");
    // A primeira responde: a espera dela acaba sem soltar a da outra, e a tela fica na outra.
    await act(async () => vez.resolver({ id: gravada.id, edicao: gravada.edicao, created: false, edition: gravada }));
    await espera(0);
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("andamento");
    expect(aUrl()).toBe(hrefDoEstoqueDoEvento(OUTRA.id));
    // A outra responde: a tela vai à edição dela, sem replace.
    const antes = window.history.length;
    await responder(estado.gravacoes[1]);
    await ate(() => aUrl() === hrefDaEdicao(OUTRA.id));
    expect(window.history.length).toBe(antes + 1);
  });

  it("de volta pelo histórico à edição cujo 'Voltar ao evento' ainda espera, depois do toque no da outra, o dela segue em andamento e não aceita outro toque: a resposta põe a edição uma vez só no histórico, e a da outra, depois, não navega", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao("Adicionar ao evento", card(TOALHA.product_name)));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    const daPrimeira = estado.gravacoes[0];
    const gravadaNaPrimeira = gravadaNoServidor(daPrimeira.entrada);
    // O voltar do navegador abre a outra no Estoque montado: um "+" no painel dela e o "Voltar ao evento" dela, que manda
    // a lista na hora e espera a resposta.
    abrirPelaLeitura(OUTRA);
    await tocar(mais(aColuna()!, TOALHA.product_name));
    await tocar(botao("Voltar ao evento", aFaixa()!));
    expect(estado.gravacoes.map(({ entrada }) => [entrada.id, entrada.expected_edicao, entrada.patch.itens?.length])).toEqual([
      [EDICAO_99.id, 3, 100],
      [OUTRA.id, 7, 1],
    ]);
    const daOutra = estado.gravacoes[1];
    const gravadaNaOutra = gravadaNoServidor(daOutra.entrada);
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("andamento");
    // O avançar do navegador volta à primeira, que ainda espera: o "Voltar ao evento" dela segue em andamento, e o toque
    // nele não começa outra espera, que navegaria de novo para a mesma edição.
    abrirPelaLeitura(EDICAO_99);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(EDICAO_99.event_name);
    expect(oVoltar(aFaixa()!)!.getAttribute("data-estado")).toBe("andamento");
    await tocar(oVoltar(aFaixa()!));
    expect(estado.gravacoes).toHaveLength(2);
    // A primeira responde: a tela vai à edição dela, com uma entrada só no histórico.
    const antes = window.history.length;
    await act(async () => daPrimeira.resolver({ id: gravadaNaPrimeira.id, edicao: gravadaNaPrimeira.edicao, created: false, edition: gravadaNaPrimeira }));
    await ate(() => aUrl() === hrefDaEdicao(EDICAO_99.id));
    await espera(0);
    expect(window.history.length).toBe(antes + 1);
    // A da outra responde depois, com a tela fora dela: nada navega.
    await act(async () => daOutra.resolver({ id: gravadaNaOutra.id, edicao: gravadaNaOutra.edicao, created: false, edition: gravadaNaOutra }));
    await espera(0);
    expect(window.history.length).toBe(antes + 1);
    expect(aUrl()).toBe(hrefDaEdicao(EDICAO_99.id));
  });

  it("a coluna 'Itens do evento' fica ao lado do catálogo, sem o X; o 'Itens do evento' da janela larga leva o foco à busca dela; o de baixo dela abre a gaveta (aria-expanded), com o X, e fechar devolve o foco a ele", async () => {
    await abrirNoEvento();
    const coluna = aColuna()!;
    expect(coluna).not.toBeNull();
    expect(vemAntes(aBarra(), coluna)).toBe(true);
    expect(coluna.querySelectorAll("li")).toHaveLength(6);
    expect(coluna.querySelector('[aria-label="Fechar itens do evento"]')).toBeNull();
    await tocar(botaoDaColuna());
    expect(document.activeElement).toBe(coluna.querySelector('input[aria-label="Buscar entre os 100 itens do evento"]'));
    expect(aGaveta()).toBeUndefined();

    await tocar(botaoDaGaveta());
    expect(botaoDaGaveta().getAttribute("aria-expanded")).toBe("true");
    const painel = oPainelDaGaveta()!;
    expect(painel).not.toBeNull();
    expect(painel.tagName).toBe("DIV");
    await tocar(painel.querySelector<HTMLElement>('[aria-label="Fechar itens do evento"]'));
    expect(aGaveta()).toBeUndefined();
    expect(botaoDaGaveta().getAttribute("aria-expanded")).toBe("false");
    await ate(() => document.activeElement === botaoDaGaveta());
  });

  it("'Tela cheia' da coluna abre a gaveta larga com todas as linhas; 'Recolher' volta à coluna, e com a gravação a caminho fica travado", async () => {
    await abrirNoEvento();
    await tocar(botao("Tela cheia", aColuna()!));
    expect(aGaveta()?.className).toContain("max-w-[1200px]");
    expect(oPainelDaGaveta()!.querySelectorAll("li")).toHaveLength(100);
    await tocar(oPainelDaGaveta()!.querySelector<HTMLElement>(`[aria-label="Tirar ${ULTIMO.product_name} do evento"]`));
    expect(estado.gravacoes).toHaveLength(1);
    const recolher = () => botao("Recolher", oPainelDaGaveta()!)!;
    expect(recolher().getAttribute("aria-disabled")).toBe("true");
    await tocar(recolher());
    expect(aGaveta()).toBeDefined();
    await responder();
    // A resposta solta o Recolher; se ela chegou depois dos 300 ms, o travado fica o mínimo de 500 ms na tela.
    await ate(() => recolher().getAttribute("aria-disabled") === null);
    await tocar(recolher());
    expect(aGaveta()).toBeUndefined();
    await ate(() => document.activeElement === botao("Tela cheia", aColuna()!));
  });

  it("'Ver os 100 itens' abre o diálogo da parte 4 com a lista em vigor e os produtos do Estoque; da gaveta, ela fecha antes e o foco fica no 'Itens do evento' do cabeçalho; 'Escolher mais' e o fechar só fecham", async () => {
    await abrirNoEvento();
    await tocar(botao("Ver os 100 itens", aFaixa()!));
    expect(oDialogoDosItens()).toBeDefined();
    expect(estado.dialogo!.edicao.itens).toEqual(EDICAO.itens);
    const doEstoque = (produtos: readonly ProdutoDoEstoque[]) => produtos.map((produto) => [produto.sku, produto.available]).sort();
    expect(doEstoque(estado.dialogo!.produtos ?? [])).toEqual(doEstoque(produtosDe(ESTOQUE)));
    act(() => estado.dialogo!.onEscolherMais());
    expect(oDialogoDosItens()).toBeUndefined();

    await tocar(botaoDaGaveta());
    await tocar(botao("Ver os 100 itens", oPainelDaGaveta()!));
    expect(aGaveta()).toBeUndefined();
    expect(oDialogoDosItens()).toBeDefined();
    expect(document.activeElement).toBe(botaoDaGaveta());
    act(() => estado.dialogo!.onFechar());
    expect(oDialogoDosItens()).toBeUndefined();
    expect(estado.gravacoes).toEqual([]);
  });

  it("a gravação recusada vira o toast com a frase do servidor; a do conflito leva 'Os itens na tela já são os gravados: confira e tente de novo.'", async () => {
    await abrirNoEvento();
    const tirar = () => aColuna()!.querySelector<HTMLElement>(`[aria-label="Tirar ${ULTIMO.product_name} do evento"]`);
    await tocar(tirar());
    expect(estado.gravacoes).toHaveLength(1);
    await recusar(estado.gravacoes[0], "unavailable", "O servidor não respondeu.");
    expect(estado.toasts).toEqual([{ title: "O servidor não respondeu.", variant: "destructive" }]);
    // A recusa descartou a lista: a linha voltou. O toque seguinte, depois da janela do toque duplo, é outro pedido.
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(tirar());
    } finally {
      voltarORelogio();
    }
    expect(estado.gravacoes).toHaveLength(2);
    await recusar(estado.gravacoes[1]);
    expect(estado.toasts[1]).toEqual({ title: "A edição mudou em outra aba", description: "Os itens na tela já são os gravados: confira e tente de novo.", variant: "destructive" });
  });

  it("a recusa pelo X do painel e pelo onMudar do diálogo só dá o toast: nenhuma promessa recusada fica sem tratamento, e a lista volta à do servidor", async () => {
    const semTratamento = vigiarRecusasSemTratamento();
    try {
      await abrirNoEvento();
      await tocar(tirar(aColuna()!, ULTIMO.product_name));
      expect(linhaDoPainel(aColuna()!, ULTIMO.product_name)).toBeNull();
      await recusar(estado.gravacoes[0]);
      await tocar(botao("Ver os 100 itens", aFaixa()!));
      act(() => estado.dialogo!.onMudar(comQuantidade(estado.dialogo!.edicao.itens, POLO_G.sku_code, 199)));
      expect(estado.gravacoes).toHaveLength(2);
      await recusar(estado.gravacoes[1], "unavailable", "O servidor não respondeu.");
      // Uma volta do relógio: é no fim dela que o Node avisa a promessa recusada sem tratamento.
      await espera(0);
      expect(semTratamento.recusas).toEqual([]);
      expect(estado.toasts).toEqual([
        { title: "A edição mudou em outra aba", description: "Os itens na tela já são os gravados: confira e tente de novo.", variant: "destructive" },
        { title: "O servidor não respondeu.", variant: "destructive" },
      ]);
      // A lista em vigor voltou ao documento: a linha tirada voltou, e o diálogo mostra a polo G de antes.
      expect(linhaDoPainel(aColuna()!, ULTIMO.product_name)).not.toBeNull();
      expect(estado.dialogo!.edicao.itens.find((item) => item.sku_code === POLO_G.sku_code)?.quantity).toBe(200);
    } finally {
      semTratamento.parar();
    }
  });

  it("a recusa que chega com a pessoa fora do Estoque não fala da tela: o toast diz que a mudança nos itens do evento não foi gravada", async () => {
    await abrirNoEvento();
    await tocar(mais(aColuna()!, ULTIMO.product_name));
    // Saindo da tela, a lista que esperava o segundo do painel vai na hora; a recusa chega na tela seguinte.
    act(() => raiz!.unmount());
    raiz = null;
    expect(estado.gravacoes).toHaveLength(1);
    await recusar();
    expect(estado.toasts).toEqual([{ title: "A edição mudou em outra aba", description: "A mudança nos itens do evento não foi gravada.", variant: "destructive" }]);
  });

  it("a recusa que chega com o modo fechado, ou com outra edição aberta, diz que a mudança nos itens do evento não foi gravada, sem a frase da tela", async () => {
    await abrirNoEvento();
    // O X grava na hora; a leitura falha e o modo fecha com a gravação a caminho.
    await tocar(tirar(aColuna()!, ULTIMO.product_name));
    expect(estado.gravacoes).toHaveLength(1);
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    await recusar(estado.gravacoes[0], "unavailable", "O servidor não respondeu.");
    expect(estado.toasts).toEqual([{ title: "O servidor não respondeu.", description: "A mudança nos itens do evento não foi gravada.", variant: "destructive" }]);

    // A leitura volta; depois, a outra edição abre com o Estoque montado (o voltar do navegador): a lista da primeira
    // que esperava o segundo do painel vai na hora, e a recusa dela não fala da tela da outra.
    estado.erro = false;
    estado.edicao = EDICAO;
    emitir();
    await tocar(mais(aColuna()!, ULTIMO.product_name));
    estado.edicao = OUTRA;
    irPara(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 3 });
    await recusar(estado.gravacoes[1]);
    expect(estado.toasts[1]).toEqual({ title: "A edição mudou em outra aba", description: "A mudança nos itens do evento não foi gravada.", variant: "destructive" });
    expect(estado.toasts).toHaveLength(2);
  });

  it("a edição enviada pela outra aba solta a lista que esperava o segundo do painel, sem mandá-la: um toast só, 'A edição já foi enviada', e nada vai ao servidor, nem no desmonte (relógio falso)", async () => {
    await abrirNoEvento();
    await comRelogioFalso(async () => {
      await tocar(mais(aColuna()!, ULTIMO.product_name));
      expect(estado.gravacoes).toEqual([]);
      estado.edicao = { ...EDICAO, status: "enviado", edicao: 4 };
      emitir();
      expect(estado.toasts).toEqual([{ title: "A edição já foi enviada", description: "Os itens não mudam depois do envio." }]);
      expect(aUrl()).toBe(hrefDaEdicao(EDICAO.id));
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toEqual([]);
    });
    act(() => raiz!.unmount());
    raiz = null;
    expect(estado.gravacoes).toEqual([]);
    expect(estado.toasts).toHaveLength(1);
  });

  it("a recusa da gravação que estava a caminho quando a outra aba enviou a edição não dá outro toast: fica 'A edição já foi enviada'; a recusa da outra edição, que segue em rascunho, ainda avisa", async () => {
    // Na outra (a do voltar do navegador), o X da toalha a caminho.
    await abrirNoEvento(OUTRA);
    await tocar(tirar(aColuna()!, TOALHA.product_name));
    expect(estado.gravacoes).toHaveLength(1);
    // Na primeira, o X do último item a caminho, e a outra aba envia a primeira.
    abrirPelaLeitura(EDICAO);
    await tocar(tirar(aColuna()!, ULTIMO.product_name));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.id).toBe(EDICAO.id);
    estado.edicao = { ...EDICAO, status: "enviado", edicao: 4 };
    emitir();
    const doEnvio = { title: "A edição já foi enviada", description: "Os itens não mudam depois do envio." };
    expect(estado.toasts).toEqual([doEnvio]);
    expect(aUrl()).toBe(hrefDaEdicao(EDICAO.id));
    // A página da edição tira o Estoque da tela; o servidor recusa a gravação da enviada que estava a caminho.
    act(() => raiz!.unmount());
    raiz = null;
    await recusar(estado.gravacoes[1], "failed-precondition", "A edição já foi enviada.");
    await espera(0);
    expect(estado.toasts).toEqual([doEnvio]);
    await recusar(estado.gravacoes[0], "unavailable", "O servidor não respondeu.");
    expect(estado.toasts).toEqual([
      doEnvio,
      { title: "O servidor não respondeu.", description: "A mudança nos itens do evento não foi gravada.", variant: "destructive" },
    ]);
  });

  it("dois '+' no painel em 600 ms: uma gravação só, um segundo depois do segundo, com a soma (relógio falso)", async () => {
    await abrirNoEvento();
    const nome = ULTIMO.product_name;
    await comRelogioFalso(async () => {
      await tocar(mais(aColuna()!, nome));
      await avancar(600);
      await tocar(mais(aColuna()!, nome));
      expect(contador(linhaDoPainel(aColuna()!, nome)!)?.value).toBe("67");
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 2.002 peças");
      // O relógio recomeça no segundo toque: aos 1.599 ms do primeiro, nada.
      await avancar(GRAVAR_APOS_MS - 1);
      expect(estado.gravacoes).toEqual([]);
      await avancar(1);
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada).toStrictEqual({
        id: EDICAO.id,
        expected_edicao: 3,
        patch: { itens: comQuantidade(EDICAO.itens, ULTIMO.sku_code, 67).map(itemDeEntrada) },
      });
      await avancar(GRAVAR_APOS_MS * 5);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });

  it("o campo vazio no painel não tira a linha nem grava; digitar 250 grava uma vez, um segundo depois do último dígito (relógio falso)", async () => {
    await abrirNoEvento();
    const nome = ULTIMO.product_name;
    const campo = () => contador(linhaDoPainel(aColuna()!, nome)!)!;
    await comRelogioFalso(async () => {
      await digitar(campo(), "");
      expect(campo().value).toBe("");
      await avancar(GRAVAR_APOS_MS * 2);
      expect(estado.gravacoes).toEqual([]);
      expect(linhaDoPainel(aColuna()!, nome)).not.toBeNull();
      expect(textosVisiveis(aColuna()!.outerHTML)).toContain("B2B Conference Necton · 100 itens · 2.000 peças");
      for (const digitado of ["2", "25", "250"]) {
        await digitar(campo(), digitado);
        await avancar(100);
      }
      expect(campo().value).toBe("250");
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 2.185 peças");
      await avancar(GRAVAR_APOS_MS - 101);
      expect(estado.gravacoes).toEqual([]);
      await avancar(1);
      expect(estado.gravacoes).toHaveLength(1);
      expect(quantidadeGravada(estado.gravacoes[0], ULTIMO.sku_code)).toBe(250);
      expect(estado.gravacoes[0].entrada.patch.itens).toHaveLength(100);
    });
    expect(contador(linhaDoPainel(aColuna()!, nome)!)?.value).toBe("250");
  });

  it("duas mudanças no diálogo antes da primeira resposta: a segunda espera a primeira e leva as duas, com o edicao que ela devolveu", async () => {
    await abrirNoEvento();
    await tocar(botao("Ver os 100 itens", aFaixa()!));
    const noDialogo = (sku: string) => estado.dialogo!.edicao.itens.find((item) => item.sku_code === sku)?.quantity;
    act(() => estado.dialogo!.onMudar(comQuantidade(estado.dialogo!.edicao.itens, POLO_G.sku_code, 199)));
    expect(estado.gravacoes).toHaveLength(1);
    // O diálogo já mostra a lista a caminho: a segunda mudança se monta sobre ela.
    expect(noDialogo(POLO_G.sku_code)).toBe(199);
    act(() => estado.dialogo!.onMudar(comQuantidade(estado.dialogo!.edicao.itens, POLO_GG.sku_code, 79)));
    expect(estado.gravacoes).toHaveLength(1);
    expect([noDialogo(POLO_G.sku_code), noDialogo(POLO_GG.sku_code)]).toEqual([199, 79]);
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toStrictEqual({
      id: EDICAO.id,
      expected_edicao: 4,
      patch: { itens: comQuantidade(comQuantidade(EDICAO.itens, POLO_G.sku_code, 199), POLO_GG.sku_code, 79).map(itemDeEntrada) },
    });
    await responder(estado.gravacoes[1]);
    emitir();
    expect([noDialogo(POLO_G.sku_code), noDialogo(POLO_GG.sku_code)]).toEqual([199, 79]);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 1.998 peças");
    expect(estado.toasts).toEqual([]);
  });

  it("na gaveta de baixo do xl, 'Tela cheia' a alarga com todas as linhas, sem 'Mostrando…', e 'Recolher' volta às seis, com a gaveta aberta e o foco no mesmo botão", async () => {
    await abrirNoEvento();
    await tocar(botaoDaGaveta());
    const painel = () => oPainelDaGaveta()!;
    const mostrando = () => textosVisiveis(painel().outerHTML).filter((texto) => texto.startsWith("Mostrando"));
    expect(aGaveta()?.className).toContain("max-w-[440px]");
    expect(painel().querySelectorAll("li")).toHaveLength(6);
    expect(mostrando()).toEqual(["Mostrando 6 de 100 itens"]);
    await tocar(botao("Tela cheia", painel()));
    expect(aGaveta()?.className).toContain("max-w-[1200px]");
    const linhas = [...painel().querySelectorAll("li")];
    expect(linhas).toHaveLength(100);
    // Da mais recente para a mais antiga: o último do enchimento primeiro, a polo P por último.
    expect(linhas[0]).toBe(linhaDoPainel(painel(), ULTIMO.product_name));
    expect(linhas[99]).toBe(linhaDoPainel(painel(), `${POLO_NOME} · P`));
    expect(mostrando()).toEqual([]);
    expect(document.activeElement).toBe(botao("Recolher", painel()));
    await tocar(botao("Recolher", painel()));
    expect(aGaveta()).toBeDefined();
    expect(aGaveta()?.className).toContain("max-w-[440px]");
    expect(painel().querySelectorAll("li")).toHaveLength(6);
    expect(mostrando()).toEqual(["Mostrando 6 de 100 itens"]);
    expect(document.activeElement).toBe(botao("Tela cheia", painel()));
  });

  it("a gaveta aberta pela barra do celular: com a gravação a caminho, o Esc não fecha; depois fecha, e o foco vai ao 'Itens do evento' do cabeçalho à vista, porque a barra saiu com a gaveta; no celular, sem ele à vista, ao título da página", async () => {
    await abrirNoEvento();
    await tocar(aBarraDoCelular());
    expect(oPainelDaGaveta()).not.toBeNull();
    await tocar(tirar(oPainelDaGaveta()!, ULTIMO.product_name));
    expect(estado.gravacoes).toHaveLength(1);
    expect(aGaveta()?.hasAttribute("data-ocupado")).toBe(true);
    await apertarEsc();
    expect(aGaveta()).toBeDefined();
    await responder();
    await ate(() => !aGaveta()?.hasAttribute("data-ocupado"));
    await apertarEsc();
    expect(aGaveta()).toBeUndefined();
    await ate(() => document.activeElement === botaoDaGaveta());
    expect(aBarraDoCelular()).toBeDefined();

    // No celular, os dois "Itens do evento" do cabeçalho ficam escondidos: o foco vai ao título da página.
    const celular = document.createElement("style");
    celular.textContent = 'main header button[aria-label^="Abrir os itens do evento"] { display: none; }';
    document.head.append(celular);
    try {
      await tocar(aBarraDoCelular());
      expect(oPainelDaGaveta()).not.toBeNull();
      await tocar(oPainelDaGaveta()!.querySelector<HTMLElement>('[aria-label="Fechar itens do evento"]'));
      expect(aGaveta()).toBeUndefined();
      await ate(() => document.activeElement === container.querySelector("main h1"));
    } finally {
      celular.remove();
    }
  });

  it("na gaveta, com a gravação a caminho, o rodapé diz 'Gravando no evento…' aos 300 ms, numa linha de estado em cima do 'Voltar ao evento', que fica livre, e o Anunciador diz; aos 10 s, 'Demorando mais que o normal', e aos 70 s, 'Sem confirmação do servidor'; na coluna e na faixa, nada muda (relógio falso)", async () => {
    await abrirNoEvento();
    await tocar(botaoDaGaveta());
    const painel = () => oPainelDaGaveta()!;
    const rodape = () => oVoltar(painel())!.parentElement!;
    const aviso = (raiz: ParentNode) => raiz.querySelector<HTMLElement>("[data-aviso-de-espera]");
    await comRelogioFalso(async () => {
      await tocar(tirar(painel(), ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(1);
      await avancar(CARREGANDO.atrasoMs - 1);
      expect(aLinhaDaGravacao(painel())).toBeNull();
      expect(estado.anuncios).not.toContain("Gravando no evento");
      await avancar(1);
      expect(aLinhaDaGravacao(painel())?.textContent).toBe("Gravando no evento…");
      expect(rodape().contains(aLinhaDaGravacao(painel()))).toBe(true);
      expect(vemAntes(aLinhaDaGravacao(painel())!, oVoltar(painel())!)).toBe(true);
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["99 itens", "1.935 peças", "Gravando no evento…", "Voltar ao evento"]);
      expect(estado.anuncios).toContain("Gravando no evento");
      // O "Voltar ao evento" da gaveta fica no próprio estado, como o da faixa e o da coluna: no repouso, livre para o toque.
      for (const raiz of [painel(), aColuna()!, aFaixa()!]) {
        expect(rotuloDoBotao(oVoltar(raiz)!)).toBe("Voltar ao evento");
        expect(oVoltar(raiz)!.getAttribute("aria-disabled")).toBeNull();
        expect(oVoltar(raiz)!.hasAttribute("data-afundado")).toBe(false);
      }
      expect(aLinhaDaGravacao(aColuna()!)).toBeNull();
      expect(aLinhaDaGravacao(aFaixa()!)).toBeNull();
      expect(aviso(painel())).toBeNull();
      await avancar(CARREGANDO.demoraMs - CARREGANDO.atrasoMs);
      expect(aviso(painel())?.textContent).toContain("Demorando mais que o normal");
      expect(vemAntes(aLinhaDaGravacao(painel())!, aviso(painel())!)).toBe(true);
      expect(aLinhaDaGravacao(painel())?.textContent).toBe("Gravando no evento…");
      await avancar(CARREGANDO.desisteMs - CARREGANDO.demoraMs);
      expect(aviso(painel())?.textContent).toContain("Sem confirmação do servidor");
      expect(aviso(aColuna()!)).toBeNull();
      expect(estado.anuncios).toEqual(expect.arrayContaining(["Gravando no evento", "Demorando mais que o normal", "Sem confirmação do servidor"]));
      await responder();
      await avancar(CARREGANDO.minimoMs);
      expect(aLinhaDaGravacao(painel())).toBeNull();
      expect(aviso(painel())).toBeNull();
      expect(rotuloDoBotao(oVoltar(painel())!)).toBe("Voltar ao evento");
    });
    expect(aUrl()).toBe(hrefDoEstoqueDoEvento(EDICAO.id));
  });

  it("na gaveta, o 'Voltar ao evento' tocado com a gravação do X a caminho espera a fila e navega para a edição, sem replace; depois do toque, o gerúndio é o do próprio botão, como na faixa (relógio falso)", async () => {
    await abrirNoEvento();
    await tocar(botaoDaGaveta());
    const painel = () => oPainelDaGaveta()!;
    let antes = 0;
    await comRelogioFalso(async () => {
      await tocar(tirar(painel(), ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(1);
      await avancar(50);
      // A gravação do painel não trava o botão: sem toque, ele não afunda, e o toque chega a ele.
      expect(oVoltar(painel())!.hasAttribute("data-afundado")).toBe(false);
      expect(oVoltar(painel())!.getAttribute("aria-disabled")).toBeNull();
      antes = window.history.length;
      await tocar(oVoltar(painel()));
      expect(oVoltar(painel())!.getAttribute("data-estado")).toBe("andamento");
      await avancar(CARREGANDO.atrasoMs);
      expect(rotuloDoBotao(oVoltar(painel())!)).toBe("Gravando no evento…");
      expect(estado.gravacoes).toHaveLength(1);
      expect(aUrl()).toBe(hrefDoEstoqueDoEvento(EDICAO.id));
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
    expect(window.history.length).toBe(antes + 1);
    expect(estado.gravacoes).toHaveLength(1);
  });

  it("na gaveta, o 'Voltar ao evento' tocado com a lista do '+' já a caminho, passado o segundo do painel, espera a gravação e navega para a edição, sem replace (relógio falso)", async () => {
    await abrirNoEvento();
    await tocar(botaoDaGaveta());
    const painel = () => oPainelDaGaveta()!;
    let antes = 0;
    await comRelogioFalso(async () => {
      await tocar(mais(painel(), ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(0);
      await avancar(GRAVAR_APOS_MS + 50);
      expect(estado.gravacoes).toHaveLength(1);
      expect(quantidadeGravada(estado.gravacoes[0], ULTIMO.sku_code)).toBe(66);
      antes = window.history.length;
      await tocar(oVoltar(painel()));
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
    expect(window.history.length).toBe(antes + 1);
    expect(estado.gravacoes).toHaveLength(1);
  });

  it("na coluna, nada muda: o 'Voltar ao evento' tocado com a gravação do X a caminho espera e navega para a edição, sem replace, e o rodapé dela não tem a linha da gravação (relógio falso)", async () => {
    await abrirNoEvento();
    let antes = 0;
    await comRelogioFalso(async () => {
      await tocar(tirar(aColuna()!, ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(1);
      await avancar(50);
      antes = window.history.length;
      await tocar(oVoltar(aColuna()!));
      await avancar(CARREGANDO.atrasoMs);
      expect(rotuloDoBotao(oVoltar(aColuna()!)!)).toBe("Gravando no evento…");
      expect(aLinhaDaGravacao(aColuna()!)).toBeNull();
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
    expect(window.history.length).toBe(antes + 1);
  });

  it("na gaveta, o 'Voltar ao evento' tocado com a lista a caminho fica com a espera dela: o rodapé diz 'Gravando no evento…' uma vez, com uma caixa, no botão, como na faixa; a linha já à vista cede ao botão quando o indicador dele entra, sem vão e sem as duas juntas (relógio falso)", async () => {
    await abrirNoEvento();
    await tocar(botaoDaGaveta());
    const painel = () => oPainelDaGaveta()!;
    const rodape = () => oVoltar(painel())!.parentElement!;
    await comRelogioFalso(async () => {
      // O "+" junta as mudanças de um segundo; o "Voltar ao evento" antes dele manda a lista na hora e espera a resposta.
      await tocar(mais(painel(), ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(0);
      await tocar(oVoltar(painel()));
      expect(estado.gravacoes).toHaveLength(1);
      await avancar(CARREGANDO.atrasoMs - 1);
      expect(esperasAVista(rodape())).toEqual({ gerundios: 0, caixas: 0 });
      await avancar(1);
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      expect(rotuloDoBotao(oVoltar(painel())!)).toBe("Gravando no evento…");
      expect(aLinhaDaGravacao(painel())).toBeNull();
      // Aos 10 s, o aviso da gaveta em ação entra, e a espera segue só no botão.
      await avancar(CARREGANDO.demoraMs - CARREGANDO.atrasoMs);
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["100 itens", "2.001 peças", "Demorando mais que o normal", "0:10", "Gravando no evento…"]);
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));

    // De volta ao Estoque no modo: o X grava na hora, e a linha da gravação entra aos 300 ms; o toque no "Voltar ao
    // evento" logo depois a deixa até o indicador do botão entrar, aos 300 ms do toque, sem esperar o mínimo dela, e
    // daí a espera fica só no botão.
    irPara(hrefDoEstoqueDoEvento(EDICAO.id));
    await tocar(botaoDaGaveta());
    await comRelogioFalso(async () => {
      await tocar(tirar(painel(), ULTIMO.product_name));
      expect(estado.gravacoes).toHaveLength(2);
      await avancar(CARREGANDO.atrasoMs);
      expect(aLinhaDaGravacao(painel())?.textContent).toBe("Gravando no evento…");
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await avancar(20);
      await tocar(oVoltar(painel()));
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await avancar(CARREGANDO.atrasoMs - 1);
      expect(aLinhaDaGravacao(painel())?.textContent).toBe("Gravando no evento…");
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await avancar(1);
      expect(aLinhaDaGravacao(painel())).toBeNull();
      expect(rotuloDoBotao(oVoltar(painel())!)).toBe("Gravando no evento…");
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await avancar(CARREGANDO.minimoMs - 20 - CARREGANDO.atrasoMs);
      expect(aLinhaDaGravacao(painel())).toBeNull();
      expect(esperasAVista(rodape())).toEqual({ gerundios: 1, caixas: 1 });
      await responder();
    });
    await ate(() => aUrl() === hrefDaEdicao(EDICAO.id));
  });

  it("o duplo clique no X da coluna e da gaveta tira uma linha só: a de baixo, que sobe para o lugar com o X no mesmo ponto, fica; depois da janela do toque duplo, o X dela a tira", async () => {
    await abrirNoEvento();
    const [primeira, segunda, terceira, quarta] = ENCHIMENTO.slice(-4).reverse();
    const primeiroX = (painel: ParentNode) => painel.querySelector<HTMLElement>('li button[aria-label^="Tirar "]');
    // Na coluna: o primeiro clique tira a primeira linha, e o segundo cai no X da que subiu para o lugar dela.
    expect(primeiroX(aColuna()!)).toBe(tirar(aColuna()!, primeira.product_name));
    await tocar(primeiroX(aColuna()!));
    expect(primeiroX(aColuna()!)).toBe(tirar(aColuna()!, segunda.product_name));
    await tocar(primeiroX(aColuna()!));
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.gravacoes[0].entrada.patch.itens).toHaveLength(99);
    await responder();
    emitir();
    expect(estado.gravacoes).toHaveLength(1);
    expect(linhaDoPainel(aColuna()!, segunda.product_name)).not.toBeNull();
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(primeiroX(aColuna()!));
    } finally {
      voltarORelogio();
    }
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.patch.itens).toHaveLength(98);
    expect(estado.gravacoes[1].entrada.patch.itens?.some((item) => item.sku_code === segunda.sku_code)).toBe(false);
    await responder();
    emitir();

    // Na gaveta, o mesmo: com a gravação a caminho, o segundo clique não tira a linha que subiu.
    await tocar(botaoDaGaveta());
    const gaveta = () => oPainelDaGaveta()!;
    expect(primeiroX(gaveta())).toBe(tirar(gaveta(), terceira.product_name));
    await tocar(primeiroX(gaveta()));
    await tocar(primeiroX(gaveta()));
    expect(estado.gravacoes).toHaveLength(3);
    await responder();
    emitir();
    expect(estado.gravacoes).toHaveLength(3);
    expect(estado.gravacoes[2].entrada.patch.itens).toHaveLength(97);
    expect(linhaDoPainel(gaveta(), quarta.product_name)).not.toBeNull();
    expect(estado.toasts).toEqual([]);
  });

  it("o X da coluna tira a linha na hora e leva o foco ao nome da linha que ficou no lugar dela, com o tabindex -1 e o anel do foco, nunca ao body (WCAG 2.4.3) nem a um campo ou botão: as setas e o segundo Enter não mudam o número dela nem gravam (relógio falso)", async () => {
    await abrirNoEvento();
    const [, segunda, terceira] = ENCHIMENTO.slice(-3).reverse();
    await tocar(tirar(aColuna()!, segunda.product_name));
    expect(estado.gravacoes).toHaveLength(1);
    expect(linhaDoPainel(aColuna()!, segunda.product_name)).toBeNull();
    await ate(() => document.activeElement !== document.body);
    const nome = nomeDaLinha(aColuna()!, terceira.product_name);
    expect(nome).not.toBeNull();
    expect(document.activeElement).toBe(nome);
    // Como o título da coluna: fora do Tab, sem mudar valor com as setas, e com o sinal do foco do sistema.
    expect(nome!.getAttribute("tabindex")).toBe("-1");
    expect(nome!.matches("input, button, select, textarea, a[href]")).toBe(false);
    expect(nome!.className.split(/\s+/)).toEqual(expect.arrayContaining(["focus-visible:outline-hidden", "focus-visible:ring-2", "focus-visible:ring-foco"]));
    await responder();
    emitir();
    // As setas do leitor de tela que segue lendo, o segundo Enter ou a tecla segurada caem no nome, que não grava.
    await comRelogioFalso(async () => {
      for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
        await act(async () => {
          document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        });
      }
      await act(async () => (document.activeElement as HTMLElement).click());
      await avancar(GRAVAR_APOS_MS);
    });
    expect(document.activeElement).toBe(nomeDaLinha(aColuna()!, terceira.product_name));
    expect(estado.gravacoes).toHaveLength(1);
    expect(contador(linhaDoPainel(aColuna()!, terceira.product_name)!)?.value).toBe(String(terceira.quantity));
  });

  it("o X da última linha à vista da coluna leva o foco ao nome da linha de cima, e a seguinte sobe para o lugar dela", async () => {
    await abrirNoEvento();
    const vistas = ENCHIMENTO.slice(-6).reverse();
    await tocar(tirar(aColuna()!, vistas[5].product_name));
    await ate(() => document.activeElement !== document.body);
    expect(document.activeElement).toBe(nomeDaLinha(aColuna()!, vistas[4].product_name));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
    expect(aColuna()!.querySelectorAll("li")).toHaveLength(6);
  });

  it("o X da única linha da coluna, sem linha vizinha nem nome a focar, leva o foco ao lugar de antes: o título da página, nem campo nem botão", async () => {
    await abrirNoEvento(edicaoDaNecton({ itens: [POLO_M] }));
    await tocar(tirar(aColuna()!, `${POLO_NOME} · M`));
    await ate(() => document.activeElement !== document.body);
    expect(document.activeElement).toBe(container.querySelector("main h1"));
    expect(estado.gravacoes[0].entrada.patch.itens).toEqual([]);
  });

  it("em 'Fora do evento', o cartão tocado fica na grade até a ação do evento voltar ao repouso: 'Gravando no evento…' e 'No evento' à vista, o resultado pela lista em vigor e o segundo clique sem gravar o cartão de baixo; quando ele sai, o foco vai ao cartão que ficou no lugar, nunca ao body (WCAG 2.4.3; relógio falso)", async () => {
    await abrirNoEvento(EDICAO_98);
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const nomesDosCartoes = () =>
      osCards().map((cartao) => [TOALHA.product_name, BRINDE_001.product_name, ULTIMO.product_name].find((nome) => cartao.textContent?.includes(nome)));
    expect(oResultado()).toBe("3 itens fora do evento");
    expect(nomesDosCartoes()).toEqual([TOALHA.product_name, BRINDE_001.product_name, ULTIMO.product_name]);
    await comRelogioFalso(async () => {
      const acao = acaoDoEvento(card(TOALHA.product_name))!;
      await tocar(acao);
      expect(estado.gravacoes).toHaveLength(1);
      // A lista em vigor já leva a toalha, e o resultado conta por ela; o cartão tocado fica, com o foco no botão.
      expect(oResultado()).toBe("2 itens fora do evento");
      expect(nomesDosCartoes()).toEqual([TOALHA.product_name, BRINDE_001.product_name, ULTIMO.product_name]);
      expect(document.activeElement).toBe(acao);
      // O segundo clique do duplo clique cai no mesmo botão, que espera: o Brinde 001 não entra no evento.
      await tocar(acaoDoEvento(osCards()[0]));
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("99 itens · 1.923 peças");
      await avancar(300);
      expect(rotuloDoBotao(acaoDoEvento(card(TOALHA.product_name))!)).toBe("Gravando no evento…");
      await responder();
      await avancar(500);
      expect(rotuloDoBotao(acaoDoEvento(card(TOALHA.product_name))!)).toBe("No evento");
      expect(document.activeElement).toBe(acaoDoEvento(card(TOALHA.product_name)));
      // A ação volta ao repouso: a toalha sai da grade, e o foco vai ao cartão que subiu para o lugar dela.
      await avancar(1_000);
      await act(async () => undefined);
      expect(card(TOALHA.product_name)).toBeUndefined();
      expect(nomesDosCartoes()).toEqual([BRINDE_001.product_name, ULTIMO.product_name]);
      expect(document.activeElement).toBe(botao(BRINDE_001.product_name, card(BRINDE_001.product_name)));
    });
    expect(oResultado()).toBe("2 itens fora do evento");
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.toasts).toEqual([]);
  });

  it("na Lista, em 'Fora do evento', a linha tocada também fica até a ação voltar ao repouso, e o segundo clique não grava a linha de baixo; quando ela sai, o foco vai ao nome da linha que ficou no lugar, que abre o detalhe e não grava, nunca ao body nem ao título (relógio falso)", async () => {
    await abrirNoEvento(EDICAO_98);
    await tocar(botao("Lista"));
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const linhas = () => [...container.querySelectorAll<HTMLElement>("tbody tr")];
    const linha = (nome: string) => linhas().find((item) => item.textContent?.includes(nome));
    expect(oResultado()).toBe("3 itens fora do evento");
    await comRelogioFalso(async () => {
      const acao = acaoDoEvento(linha(TOALHA.product_name)!)!;
      await tocar(acao);
      expect(estado.gravacoes).toHaveLength(1);
      expect(oResultado()).toBe("2 itens fora do evento");
      expect(linhas()[0]).toBe(linha(TOALHA.product_name));
      expect(document.activeElement).toBe(acao);
      // O segundo clique do duplo clique cai no mesmo botão, que espera: o Brinde 001 não entra no evento.
      await tocar(acaoDoEvento(linhas()[0]));
      expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("99 itens · 1.923 peças");
      await avancar(300);
      expect(rotuloDoBotao(acaoDoEvento(linha(TOALHA.product_name)!)!)).toBe("Gravando no evento…");
      await responder();
      await avancar(500);
      expect(rotuloDoBotao(acaoDoEvento(linha(TOALHA.product_name)!)!)).toBe("No evento");
      await avancar(1_000);
      await act(async () => undefined);
      expect(linha(TOALHA.product_name)).toBeUndefined();
      expect(document.activeElement).toBe(botao(BRINDE_001.product_name, linha(BRINDE_001.product_name)!));
    });
    expect(oResultado()).toBe("2 itens fora do evento");
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.toasts).toEqual([]);
  });

  it("em 'Fora do evento', quando sai o último cartão, com a coluna escondida (abaixo do xl), o foco vai ao 'Filtrar por saldo' da barra, fora da coluna e nunca ao body (WCAG 2.4.3; relógio falso)", async () => {
    estado.estoque = ESTOQUE_SO_A_TOALHA_FORA;
    await abrirNoEvento(EDICAO_99);
    const involucro = esconderComoOCss(oInvolucroDaColuna());
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    expect(oResultado()).toBe("1 item fora do evento");
    expect(osCards()).toHaveLength(1);
    await adicionarAteORepouso(() => card(TOALHA.product_name));
    expect(osCards()).toEqual([]);
    expect(oResultado()).toBe("0 itens fora do evento");
    expect(document.activeElement).not.toBe(document.body);
    expect(involucro.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(oSaldoDaBarra());
    expect(estado.toasts).toEqual([]);
  });

  it("na Lista, em 'Fora do evento', quando sai a última linha, o foco também vai ao 'Filtrar por saldo' da barra, e não ao título nem ao body (relógio falso)", async () => {
    estado.estoque = ESTOQUE_SO_A_TOALHA_FORA;
    await abrirNoEvento(EDICAO_99);
    await tocar(botao("Lista"));
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const linhas = () => [...container.querySelectorAll<HTMLElement>("tbody tr")];
    expect(linhas()).toHaveLength(1);
    await adicionarAteORepouso(() => linhas()[0]);
    expect(linhas()).toEqual([]);
    expect(document.activeElement).toBe(oSaldoDaBarra());
    expect(estado.toasts).toEqual([]);
  });

  it("abaixo do md, onde o 'Filtrar por saldo' da barra fica escondido, o último cartão que sai de 'Fora do evento' leva o foco ao 'Filtros' do celular, que abre o mesmo filtro, e não à busca, que abriria o teclado (relógio falso)", async () => {
    estado.estoque = ESTOQUE_SO_A_TOALHA_FORA;
    await abrirNoEvento(EDICAO_99);
    const involucro = esconderComoOCss(oInvolucroDaColuna());
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    // Abaixo do md: o select do saldo e o "Filtros" da janela larga ficam escondidos; o do celular, à vista.
    esconderComoOCss(oInvolucroDoSaldoDaBarra());
    esconderComoOCss(oFiltrosDaJanelaLarga());
    expect(oFiltrosDoCelular()).toBeDefined();
    await adicionarAteORepouso(() => card(TOALHA.product_name));
    expect(osCards()).toEqual([]);
    expect(involucro.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(oFiltrosDoCelular());
    expect(document.activeElement).not.toBe(aBuscaDaBarra());
  });

  it("em 'No evento', o último cartão que a recusa por conflito tira do evento leva o foco ao 'Filtrar por saldo' da barra, com a coluna escondida, e não ao body", async () => {
    await abrirNoEvento(edicaoDaNecton({ itens: [POLO_M] }));
    const involucro = esconderComoOCss(oInvolucroDaColuna());
    await escolher(oSaldoDaBarra(), "no_evento");
    expect(oResultado()).toBe("1 item no evento");
    const polo = () => card("Arpoador");
    await tocar(mais(polo(), `${POLO_NOME} · M`));
    await tocar(acaoDoEvento(polo()));
    expect(estado.gravacoes).toHaveLength(1);
    // A outra aba tirou a polo do evento: a escuta traz o documento sem ela, e a gravação volta recusada pelo conflito.
    estado.edicao = { ...estado.edicao!, itens: [], itens_total: 0, pecas_total: 0, edicao: estado.edicao!.edicao + 1 };
    emitir();
    expect(polo()).toBeDefined();
    await recusar();
    await ate(() => osCards().length === 0);
    await ate(() => document.activeElement !== document.body);
    expect(involucro.contains(document.activeElement)).toBe(false);
    expect(document.activeElement).toBe(oSaldoDaBarra());
    expect(estado.toasts).toEqual([
      { title: "A edição mudou em outra aba", description: "Os itens na tela já são os gravados: confira e tente de novo.", variant: "destructive" },
    ]);
  });

  it("em 'Fora do evento', o detalhe que fecha depois de o cartão que o abriu sair da grade, adicionado pelo detalhe, leva o foco ao cartão que ficou no lugar, ao controle que abre o detalhe, e não ao chip escondido do saldo nem à ação do evento do cartão de antes (relógio falso)", async () => {
    await abrirNoEvento(EDICAO_98);
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const chip = esconderComoOCss(oChipDoForaDoEvento());
    // O primeiro cartão: a toalha entra no evento pelo detalhe e sai da grade com ele aberto; o Esc o fecha.
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    await adicionarPeloDetalheAteORepouso(TOALHA.product_name);
    expect(card(TOALHA.product_name)).toBeUndefined();
    expect(dialogo(TOALHA.product_name)).toBeDefined();
    await fecharODetalhePeloEsc(TOALHA.product_name);
    expect(document.activeElement).not.toBe(chip);
    expect(document.activeElement).toBe(botao(BRINDE_001.product_name, card(BRINDE_001.product_name)));
    // O último cartão, depois do Brinde 001: ele sai com o detalhe aberto, e o foco vai ao cartão de antes, ao controle
    // que abre o detalhe, e não à ação do evento dele, que grava.
    await tocar(botao(ULTIMO.product_name, card(ULTIMO.product_name)));
    await adicionarPeloDetalheAteORepouso(ULTIMO.product_name);
    expect(card(ULTIMO.product_name)).toBeUndefined();
    await fecharODetalhePeloEsc(ULTIMO.product_name);
    expect(document.activeElement).not.toBe(acaoDoEvento(card(BRINDE_001.product_name)));
    expect(document.activeElement).toBe(botao(BRINDE_001.product_name, card(BRINDE_001.product_name)));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.toasts).toEqual([]);
  });

  it("na Lista, em 'Fora do evento', o detalhe que fecha depois de a linha sair leva o foco ao nome da linha que ficou no lugar, e não ao chip escondido; com o Esc no 'No evento', a volta ao nome da linha segue para o da linha do lugar dela quando ela sai (relógio falso)", async () => {
    await abrirNoEvento(EDICAO_98);
    await tocar(botao("Lista"));
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const chip = esconderComoOCss(oChipDoForaDoEvento());
    const linha = (nome: string) => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.textContent?.includes(nome));
    // A primeira linha: a toalha sai da lista com o detalhe aberto.
    await tocar(botao(TOALHA.product_name, linha(TOALHA.product_name)!));
    await adicionarPeloDetalheAteORepouso(TOALHA.product_name);
    expect(linha(TOALHA.product_name)).toBeUndefined();
    await fecharODetalhePeloEsc(TOALHA.product_name);
    expect(document.activeElement).not.toBe(chip);
    expect(document.activeElement).toBe(botao(BRINDE_001.product_name, linha(BRINDE_001.product_name)!));
    // A primeira linha de agora, o Brinde 001: o Esc no "No evento" fecha o detalhe com a linha ainda na lista, e o foco
    // volta ao nome dela; quando ela sai, ele vai ao nome da linha que ficou no lugar.
    await tocar(botao(BRINDE_001.product_name, linha(BRINDE_001.product_name)!));
    await comRelogioFalso(async () => {
      await tocar(acaoDoEvento(oRodapeDoDetalhe(BRINDE_001.product_name))!);
      await avancar(300);
      await responder();
      await avancar(600);
      expect(rotuloDoBotao(acaoDoEvento(oRodapeDoDetalhe(BRINDE_001.product_name))!)).toBe("No evento");
      await apertarEsc();
      await avancar(1);
      expect(dialogo(BRINDE_001.product_name)).toBeUndefined();
      expect(document.activeElement).toBe(botao(BRINDE_001.product_name, linha(BRINDE_001.product_name)!));
      await avancar(1_000);
      await act(async () => undefined);
    });
    expect(linha(BRINDE_001.product_name)).toBeUndefined();
    expect(document.activeElement).not.toBe(chip);
    expect(document.activeElement).toBe(botao(ULTIMO.product_name, linha(ULTIMO.product_name)!));
    expect(estado.toasts).toEqual([]);
  });

  it("em 'Fora do evento', o detalhe que fecha depois de o único cartão sair da grade, adicionado pelo detalhe, leva o foco ao 'Filtrar por saldo' da barra, e não ao chip escondido do saldo (relógio falso)", async () => {
    estado.estoque = ESTOQUE_SO_A_TOALHA_FORA;
    await abrirNoEvento(EDICAO_99);
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    const chip = esconderComoOCss(oChipDoForaDoEvento());
    expect(osCards()).toHaveLength(1);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    await adicionarPeloDetalheAteORepouso(TOALHA.product_name);
    expect(osCards()).toEqual([]);
    await fecharODetalhePeloEsc(TOALHA.product_name);
    expect(document.activeElement).not.toBe(chip);
    expect(document.activeElement).toBe(oSaldoDaBarra());
    expect(estado.toasts).toEqual([]);
  });

  it("com seis itens ou menos, a coluna não tem a busca, e o 'Itens do evento' da janela larga leva o foco ao título dela", async () => {
    await abrirNoEvento(edicaoDaNecton({ itens: [POLO_P, POLO_M, POLO_G] }));
    expect(aColuna()!.querySelector('input[type="search"]')).toBeNull();
    expect(aColuna()!.querySelectorAll("li")).toHaveLength(3);
    await tocar(botaoDaColuna());
    expect(document.activeElement).toBe(aColuna()!.querySelector("h2"));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("9. a recusa 'A edição mudou em outra aba' pelo cartão só avisa: a escuta já trouxe a outra aba, o cartão mostra os 250 dela, nada é relido, e o próximo 'Alterar no evento' grava com expected_edicao 4; a mesma recusa pelo diálogo só dá o toast", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    await tocar(mais(polo(), `${POLO_NOME} · M`));
    expect(contador(polo())?.value).toBe("301");
    await tocar(botao("Alterar no evento", polo()));
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.gravacoes[0].entrada.expected_edicao).toBe(3);
    const lidos = pedidosA("/api/client/overview");
    // A outra aba gravou antes: a escuta traz a edição 4, com a polo M em 250.
    estado.edicao = { ...EDICAO, edicao: 4, itens: comQuantidade(EDICAO.itens, POLO_M.sku_code, 250), pecas_total: 1_950 };
    emitir();
    await recusar(estado.gravacoes[0]);
    expect(estado.toasts).toEqual([{ title: "A edição mudou em outra aba", description: "Os itens na tela já são os gravados: confira e tente de novo.", variant: "destructive" }]);
    // O rascunho saiu com a lista que esperava: o cartão é o documento que a escuta trouxe.
    expect(contador(polo())?.value).toBe("250");
    expect(linhaDoDisponivel(polo())).toBe("284 disponíveis neste tamanho · 250 no evento");
    expect(polo().textContent).toContain("No evento · 650");
    expect(estado.tentativas).toBe(0);
    expect(pedidosA("/api/client/overview")).toBe(lidos);

    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(mais(polo(), `${POLO_NOME} · M`));
      await tocar(botao("Alterar no evento", polo()));
    } finally {
      voltarORelogio();
    }
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    expect(quantidadeGravada(estado.gravacoes[1], POLO_M.sku_code)).toBe(251);
    await responder(estado.gravacoes[1]);
    expect(contador(polo())?.value).toBe("251");

    // A mesma recusa pelo onMudar do diálogo: só o toast, sem promessa rejeitada sem tratamento.
    await tocar(botao("Ver os 100 itens", aFaixa()!));
    act(() => estado.dialogo!.onMudar(comQuantidade(estado.dialogo!.edicao.itens, POLO_G.sku_code, 199)));
    expect(estado.gravacoes).toHaveLength(3);
    expect(estado.gravacoes[2].entrada.expected_edicao).toBe(5);
    await recusar(estado.gravacoes[2]);
    expect(estado.toasts).toHaveLength(2);
    expect(estado.toasts[1]).toEqual(estado.toasts[0]);
  });

  it("a recusa que não é conflito mantém o rascunho do contador para a nova tentativa, que grava o mesmo número", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    await tocar(mais(polo(), `${POLO_NOME} · M`));
    await tocar(botao("Alterar no evento", polo()));
    await recusar(estado.gravacoes[0], "unavailable", "O servidor não respondeu.");
    expect(estado.toasts).toEqual([{ title: "O servidor não respondeu.", variant: "destructive" }]);
    // A lista em vigor voltou ao documento (300); o contador guarda os 301 da pessoa.
    expect(contador(polo())?.value).toBe("301");
    expect(linhaDoDisponivel(polo())).toBe("284 disponíveis neste tamanho · 300 no evento");
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(botao("Alterar no evento", polo()));
    } finally {
      voltarORelogio();
    }
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(3);
    expect(quantidadeGravada(estado.gravacoes[1], POLO_M.sku_code)).toBe(301);
  });

  it("os contadores recomeçam quando o modo abre ou fecha: o número digitado para o pedido não vira o do evento, nem o do evento o do pedido", async () => {
    await abrirOEstoque();
    const toalha = () => card(TOALHA.product_name);
    await digitar(contador(toalha()), "5");
    expect(contador(toalha())?.value).toBe("5");
    irPara(hrefDoEstoqueDoEvento(EDICAO.id));
    expect(aFaixa()).not.toBeNull();
    expect(contador(toalha())?.value).toBe("1");
    await digitar(contador(toalha()), "900");
    expect(contador(toalha())?.value).toBe("900");
    irPara("/portal/estoque");
    expect(aFaixa()).toBeNull();
    expect(contador(toalha())?.value).toBe("1");
  });

  it("dois 'Adicionar ao evento' em cartões diferentes, com a primeira gravação presa: a segunda espera e leva os dois, com o edicao que a primeira devolveu", async () => {
    await abrirNoEvento(EDICAO_98);
    await tocar(botao("Adicionar ao evento", card(TOALHA.product_name)));
    await tocar(botao("Adicionar ao evento", card(BRINDE_001.product_name)));
    expect(estado.gravacoes).toHaveLength(1);
    const primeira = estado.gravacoes[0].entrada.patch.itens?.map((item) => item.sku_code) ?? [];
    expect(primeira.slice(-1)).toEqual([TOALHA.sku_code]);
    expect(primeira).not.toContain(BRINDE_001.sku_code);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 1.924 peças");
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    const segunda = estado.gravacoes[1].entrada;
    expect(segunda.expected_edicao).toBe(4);
    expect(segunda.patch.itens).toHaveLength(100);
    expect(segunda.patch.itens?.slice(-2).map((item) => item.sku_code)).toEqual([TOALHA.sku_code, BRINDE_001.sku_code]);
    await responder(estado.gravacoes[1]);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain("100 itens · 1.924 peças");
    expect(estado.toasts).toEqual([]);
  });

  it("dois tamanhos do mesmo cartão, um logo depois do outro: o segundo toque não é o toque duplo do primeiro, e os dois gravam", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    await tocar(mais(polo(), `${POLO_NOME} · M`));
    await tocar(botao("Alterar no evento", polo()));
    expect(estado.gravacoes).toHaveLength(1);
    await tocar(tamanho(polo(), "G"));
    expect(rotuloDoBotao(acaoDoEvento(polo())!)).toBe("Alterar no evento");
    await tocar(mais(polo(), `${POLO_NOME} · G`));
    await tocar(botao("Alterar no evento", polo()));
    // A G espera a M chegar e vai com as duas mudanças.
    expect(estado.gravacoes).toHaveLength(1);
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    expect(quantidadeGravada(estado.gravacoes[1], POLO_M.sku_code)).toBe(301);
    expect(quantidadeGravada(estado.gravacoes[1], POLO_G.sku_code)).toBe(201);
  });

  it("digitar 250 no contador da polo M e tocar 'Alterar no evento' grava a lista inteira com 250", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    await digitar(contador(polo()), "250");
    expect(contador(polo())?.value).toBe("250");
    expect(travado(acaoDoEvento(polo())!)).toBe(false);
    await tocar(botao("Alterar no evento", polo()));
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.gravacoes[0].entrada.patch.itens).toEqual(comQuantidade(EDICAO.itens, POLO_M.sku_code, 250).map(itemDeEntrada));
    // A lista em vigor já tem os 250 do contador: o botão que espera não esmaece a 0,45 por isso.
    expect(acaoDoEvento(polo())!.getAttribute("data-estado")).toBe("andamento");
    expect(acaoDoEvento(polo())!.hasAttribute("data-esmaecido")).toBe(false);
    await responder();
    expect(contador(polo())?.value).toBe("250");
    expect(linhaDoDisponivel(polo())).toBe("284 disponíveis neste tamanho · 250 no evento");
  });

  it("o número mudado no contador do cartão durante a gravação fica: a resposta não o troca pelo gravado, 'Alterar no evento' fica livre e o toque seguinte grava o novo", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    await digitar(contador(polo()), "250");
    await tocar(botao("Alterar no evento", polo()));
    expect(estado.gravacoes).toHaveLength(1);
    // Com a gravação a caminho, a pessoa corrige o número.
    await digitar(contador(polo()), "260");
    expect(contador(polo())?.value).toBe("260");
    await responder();
    expect(contador(polo())?.value).toBe("260");
    expect(linhaDoDisponivel(polo())).toBe("284 disponíveis neste tamanho · 250 no evento");
    await ate(() => rotuloDoBotao(acaoDoEvento(polo())!) === "Alterar no evento");
    expect(travado(acaoDoEvento(polo())!)).toBe(false);
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(botao("Alterar no evento", polo()));
    } finally {
      voltarORelogio();
    }
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    expect(quantidadeGravada(estado.gravacoes[1], POLO_M.sku_code)).toBe(260);
  });

  it("no detalhe, o número mudado durante a gravação também fica, e a confirmação do número antigo não aparece, nem no Anunciador", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await digitar(contador(rodape()), "250");
    await tocar(botao("Adicionar ao evento", rodape()));
    expect(quantidadeGravada(estado.gravacoes[0], TOALHA.sku_code)).toBe(250);
    await digitar(contador(rodape()), "260");
    await responder();
    expect(contador(rodape())?.value).toBe("260");
    expect(fato(dialogo(TOALHA.product_name)!, "No evento")).toBe("250");
    expect(adicionado()).toBe("");
    expect(confirmacoesAnunciadas()).toEqual([]);
  });

  it("'Alterar no evento' com o contador igual ao do evento fica ativo e cheio, como na prancha (sem esmaecer, sem aria-disabled e nunca disabled); o toque não vai ao servidor e diz 'No evento'; o contador que muda grava (relógio falso)", async () => {
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "M"));
    const acao = () => acaoDoEvento(polo())!;
    expect(rotuloDoBotao(acao())).toBe("Alterar no evento");
    expect(contador(polo())?.value).toBe("300");
    expect(acao().hasAttribute("aria-disabled")).toBe(false);
    expect(acao().hasAttribute("data-esmaecido")).toBe(false);
    expect(acao().className.split(" ")).not.toContain("opacity-45");
    expect(acao().hasAttribute("disabled")).toBe(false);
    await comRelogioFalso(async () => {
      await tocar(acao());
      // O mesmo número que já está no evento: nada a gravar, e o botão confirma.
      expect(estado.gravacoes).toEqual([]);
      expect(rotuloDoBotao(acao())).toBe("No evento");
      await avancar(1_100);
      expect(rotuloDoBotao(acao())).toBe("Alterar no evento");
      expect(travado(acao())).toBe(false);
      // O contador que muda grava, com o número novo.
      await tocar(mais(polo(), `${POLO_NOME} · M`));
      await tocar(acao());
      expect(estado.gravacoes).toHaveLength(1);
      expect(quantidadeGravada(estado.gravacoes[0], POLO_M.sku_code)).toBe(301);
    });
    expect(estado.toasts).toEqual([]);
  });

  it("no detalhe, 'Alterar no evento' com o número que já está no evento também não vai ao servidor: o botão diz 'No evento', e a confirmação '300 peças no evento' aparece, também no Anunciador", async () => {
    await abrirNoEvento();
    await tocar(tamanho(card("Arpoador"), "M"));
    await tocar(botao(POLO_NOME, card("Arpoador")));
    const rodape = () => dialogo(POLO_NOME)!.querySelector<HTMLElement>('[data-testid="detalhe-rodape"]')!;
    expect(contador(rodape())?.value).toBe("300");
    expect(travado(acaoDoEvento(rodape())!)).toBe(false);
    await tocar(acaoDoEvento(rodape()));
    expect(estado.gravacoes).toEqual([]);
    await ate(() => rodape().querySelector('[data-testid="detalhe-adicionado"]')?.textContent === "300 peças no evento");
    expect(rotuloDoBotao(acaoDoEvento(rodape())!)).toBe("No evento");
    expect(confirmacoesAnunciadas()).toEqual(["300 peças no evento"]);
  });

  it("o selo 'No evento · 700', com o check, vai sobre a foto do cartão, no estilo do selo do pedido; textos e axe", async () => {
    estado.estoque = ESTOQUE.map((item) => (POLO.some((daPolo) => daPolo.sku_code === item.sku_code) ? { ...item, primary_photo_url: FOTO_DA_POLO } : item));
    await abrirNoEvento();
    const polo = card("Arpoador");
    const foto = polo.querySelector<HTMLElement>('button[aria-label^="Ver detalhes de"]');
    expect(foto).not.toBeNull();
    const selo = [...foto!.querySelectorAll<HTMLElement>("span")].find((item) => item.textContent === "No evento · 700");
    expect(selo).toBeDefined();
    expect(selo!.className).toContain("bg-primary");
    expect(selo!.querySelector("svg.lucide-check")?.getAttribute("aria-hidden")).toBe("true");
    expect(polo.textContent?.match(/No evento · 700/g)).toHaveLength(1);
    expect(await violacoesDeAcessibilidade(polo.outerHTML)).toEqual([]);
  });

  it("o singular: '1 disponível · 1 no evento' no cartão com uma peça livre e uma no evento; fora do modo, '1 disponível'", async () => {
    estado.estoque = ESTOQUE.map((item) => (item.sku_code === TOALHA.sku_code ? { ...item, qty_on_hand: 1, qty_available: 1 } : item));
    const comAToalha = edicaoDaNecton({
      itens: [...EDICAO_99.itens, lida({ sku_code: TOALHA.sku_code, client_item_code: TOALHA.client_item_code, product_name: TOALHA.product_name, size: null, category: TOALHA.category, quantity: 1 })],
    });
    await abrirNoEvento(comAToalha);
    // Com uma peça, a toalha vai ao fim do saldo: a busca a traz.
    await digitar(aBuscaDaBarra(), "Toalha");
    expect(linhaDoDisponivel(card(TOALHA.product_name))).toBe("1 disponível · 1 no evento");
    irPara("/portal/estoque");
    expect(aFaixa()).toBeNull();
    expect(linhaDoDisponivel(card(TOALHA.product_name))).toBe("1 disponível");
  });

  it("o zerado que está no evento mostra o contador e 'Alterar no evento', sem a reposição, e grava; o zerado fora dele segue com 'Avisar reposição' e 'Arquivar'", async () => {
    estado.estoque = ESTOQUE.map((item) =>
      item.sku_code === POLO_GG.sku_code || item.sku_code === TOALHA.sku_code ? { ...item, qty_on_hand: 0, qty_available: 0 } : item,
    );
    await abrirNoEvento();
    const polo = () => card("Arpoador");
    await tocar(tamanho(polo(), "GG"));
    expect(linhaDoDisponivel(polo())).toBe("Sem saldo no momento · 80 no evento");
    expect(contador(polo())?.value).toBe("80");
    expect(rotuloDoBotao(acaoDoEvento(polo())!)).toBe("Alterar no evento");
    expect(botao("Avisar reposição", polo())).toBeUndefined();
    expect(botao("Arquivar", polo())).toBeUndefined();
    await tocar(menos(polo(), `${POLO_NOME} · GG`));
    await tocar(botao("Alterar no evento", polo()));
    expect(estado.gravacoes).toHaveLength(1);
    expect(quantidadeGravada(estado.gravacoes[0], POLO_GG.sku_code)).toBe(79);

    // A toalha zerada, fora do evento, vai ao fim do saldo: a busca a traz.
    await digitar(aBuscaDaBarra(), "Toalha");
    const toalha = card(TOALHA.product_name);
    expect(linhaDoDisponivel(toalha)).toBe("Sem saldo no momento");
    expect(contador(toalha)).toBeNull();
    expect(acaoDoEvento(toalha)).toBeUndefined();
    expect(botao("Avisar reposição", toalha)).toBeDefined();
    expect(botao("Arquivar", toalha)).toBeDefined();
  });

  it("no detalhe do zerado que está no evento, o aviso de sem saldo, que manda avisar a reposição ou arquivar, não aparece, e o rodapé tem o contador e 'Alterar no evento'; o aviso de 'em recebimento' fica; o zerado fora do evento segue com o aviso e as ações dele", async () => {
    estado.estoque = ESTOQUE.map((item) =>
      item.sku_code === POLO_GG.sku_code || item.sku_code === TOALHA.sku_code
        ? { ...item, qty_on_hand: 0, qty_available: 0 }
        : item.sku_code === POLO_G.sku_code
          ? { ...item, qty_on_hand: 12, qty_available: 0, qty_receiving: 12 }
          : item,
    );
    await abrirNoEvento();
    await tocar(tamanho(card("Arpoador"), "GG"));
    await tocar(botao(POLO_NOME, card("Arpoador")));
    const detalhe = () => dialogo(POLO_NOME)!;
    const aviso = (raiz: HTMLElement) => raiz.querySelector('[data-testid="detalhe-aviso"]')?.textContent ?? null;
    const rodape = () => detalhe().querySelector<HTMLElement>('[data-testid="detalhe-rodape"]')!;
    expect(fato(detalhe(), "No evento")).toBe("80");
    expect(aviso(detalhe())).toBeNull();
    expect(rotuloDoBotao(acaoDoEvento(rodape())!)).toBe("Alterar no evento");
    expect(botao("Avisar reposição", rodape())).toBeUndefined();
    expect(botao("Arquivar", rodape())).toBeUndefined();
    // A G, no evento e em recebimento: o aviso de "em recebimento" fica.
    await tocar(tamanho(detalhe(), "G"));
    expect(fato(detalhe(), "No evento")).toBe("200");
    expect(aviso(detalhe())).toBe("Há peças deste produto em recebimento na Dutelog: entram no disponível para pedido depois da guarda.");
    // A toalha zerada, fora do evento: o aviso de sem saldo e as ações dele seguem.
    await tocar(detalhe().querySelector<HTMLElement>('[aria-label="Fechar detalhe"]'));
    expect(dialogo(POLO_NOME)).toBeUndefined();
    await digitar(aBuscaDaBarra(), "Toalha");
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const daToalha = dialogo(TOALHA.product_name)!;
    expect(aviso(daToalha)).toBe("Produto sem saldo disponível. Avise a Dutelog sobre a reposição ou arquive o produto; o histórico é preservado.");
    expect(botao("Avisar reposição", daToalha)).toBeDefined();
    expect(botao("Arquivar", daToalha)).toBeDefined();
    expect(estado.gravacoes).toEqual([]);
  });

  it("a lista: a coluna 'Evento' no lugar de 'Pedido', '300 no evento' na polo M, o contador do evento e a ação; textos e axe", async () => {
    await abrirNoEvento();
    await tocar(botao("Lista"));
    const tabela = container.querySelector<HTMLTableElement>("table")!;
    expect([...tabela.querySelectorAll("th")].map((item) => item.textContent)).toEqual(["Código", "Produto", "Disponível", "Em recebimento", "Reservado", "Evento"]);
    const linha = (codigo: string) => [...tabela.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === codigo)!;
    const m = linha(POLO_M.client_item_code!);
    const daM = [POLO_M.client_item_code!, `${POLO_NOME} · M`, "MASC", "Masculino", "Polo", "300 no evento", "284", "0", "Alterar no evento"];
    expect(textosVisiveis(m.outerHTML)).toEqual(daM);
    expect(textosForaDaLista(m.outerHTML, [...daM, ...CAMADAS_DA_ACAO])).toEqual([]);
    expect(contador(m)?.value).toBe("300");
    expect(travado(acaoDoEvento(m)!)).toBe(false);
    const toalha = linha(TOALHA.client_item_code);
    const daToalha = [TOALHA.client_item_code, TOALHA.product_name, "Toalha", "672", "0", "Adicionar ao evento"];
    expect(textosVisiveis(toalha.outerHTML)).toEqual(daToalha);
    expect(textosForaDaLista(toalha.outerHTML, [...daToalha, ...CAMADAS_DA_ACAO])).toEqual([]);
    expect(container.textContent).not.toContain("no pedido");
    const cabecalho = tabela.querySelector("thead")!.outerHTML;
    expect(await violacoesDeAcessibilidade(`<table>${cabecalho}<tbody>${m.outerHTML}${toalha.outerHTML}</tbody></table>`)).toEqual([]);

    await tocar(botao("Adicionar ao evento", toalha));
    expect(estado.toasts).toEqual([{ title: "A edição leva até 100 itens", variant: "destructive" }]);
    await digitar(contador(m), "250");
    await tocar(botao("Alterar no evento", m));
    expect(quantidadeGravada(estado.gravacoes[0], POLO_M.sku_code)).toBe(250);
  });

  it("na Lista, montando o evento, a tela fica sem a coluna 'Itens do evento' também na janela larga: o 'Itens do evento' do cabeçalho abre a gaveta em toda largura, e o contador da célula 'Evento' é o compacto; de volta à Grade, a coluna volta", async () => {
    await abrirNoEvento();
    expect(aColuna()).not.toBeNull();
    await tocar(botao("Lista"));
    expect(aColuna()).toBeNull();
    // Um "Itens do evento" só no cabeçalho, o da gaveta, sem o xl:hidden: no xl, ele também abre a gaveta.
    expect(botoesDoCabecalho()).toHaveLength(1);
    const doCabecalho = botoesDoCabecalho()[0];
    expect(doCabecalho.getAttribute("aria-expanded")).toBe("false");
    expect(doCabecalho.className.split(/\s+/)).toEqual(expect.arrayContaining(["hidden", "md:inline-flex"]));
    expect(doCabecalho.className.split(/\s+/)).not.toContain("xl:hidden");
    const linha = (codigo: string) => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === codigo)!;
    for (const codigo of [POLO_M.client_item_code!, TOALHA.client_item_code]) expect(contador(linha(codigo))?.className).toContain("h-8 w-14");
    await tocar(doCabecalho);
    expect(doCabecalho.getAttribute("aria-expanded")).toBe("true");
    expect(oPainelDaGaveta()).not.toBeNull();
    expect(aGaveta()?.className).toContain("max-w-[440px]");
    await tocar(oPainelDaGaveta()!.querySelector<HTMLElement>('[aria-label="Fechar itens do evento"]'));
    expect(aGaveta()).toBeUndefined();
    await ate(() => document.activeElement === doCabecalho);
    // De volta à Grade, a coluna volta ao lado do catálogo, com os dois "Itens do evento", um de cada largura.
    await tocar(botao("Grade"));
    expect(aColuna()).not.toBeNull();
    expect(botoesDoCabecalho()).toHaveLength(2);
  });

  it("na Lista do modo, o contador fica em cima da ação do evento, numa pilha alinhada à direita, com o 'Ver detalhes' ao lado: lado a lado, a ação do evento, mais larga que o 'Adicionar', estoura a tabela em 1366 e 1440 px", async () => {
    await abrirNoEvento();
    await tocar(botao("Lista"));
    const linha = (codigo: string) => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === codigo)!;
    for (const codigo of [POLO_M.client_item_code!, TOALHA.client_item_code]) {
      const acao = acaoDoEvento(linha(codigo))!;
      const passo = contador(linha(codigo))!;
      const pilha = acao.parentElement!;
      expect(pilha.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex", "flex-col", "items-end"]));
      expect(pilha.contains(passo)).toBe(true);
      expect(Boolean(passo.compareDocumentPosition(acao) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      const detalhes = linha(codigo).querySelector<HTMLElement>('[aria-label="Ver detalhes"]')!;
      expect(pilha.contains(detalhes)).toBe(false);
      expect(pilha.parentElement!.contains(detalhes)).toBe(true);
      expect(pilha.parentElement!.className.split(/\s+/)).toContain("items-center");
    }
  });

  it("na Lista do modo, a linha zerada fora do evento empilha 'Avisar reposição' e 'Arquivar', e o 'Ver detalhes' não encolhe: lado a lado, na coluna da pilha, o rótulo saía do botão e a ponta dele caía no 'Arquivar'; o Produto tem 280 px de mínimo, para a tabela caber em 1366 px com a barra de rolagem e um código XGG", async () => {
    estado.estoque = ESTOQUE.map((item) => (item.sku_code === TOALHA.sku_code ? { ...item, qty_on_hand: 0, qty_available: 0 } : item));
    await abrirNoEvento();
    await tocar(botao("Lista"));
    await digitar(aBuscaDaBarra(), "Toalha");
    const linha = () => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === TOALHA.client_item_code)!;
    const repor = botao("Avisar reposição", linha())!;
    const grade = repor.parentElement!;
    expect(grade.className.split(/\s+/)).toEqual(expect.arrayContaining(["grid", "grid-cols-1"]));
    expect(grade.className.split(/\s+/)).not.toContain("grid-cols-2");
    expect(grade.contains(botao("Arquivar", linha())!)).toBe(true);
    expect(linha().querySelector<HTMLElement>('[aria-label="Ver detalhes"]')!.className.split(/\s+/)).toContain("shrink-0");
    const produto = [...container.querySelectorAll<HTMLElement>("thead th")].find((th) => th.textContent === "Produto")!;
    expect(produto.className.split(/\s+/)).toContain("min-w-[280px]");
    expect(produto.className.split(/\s+/)).not.toContain("min-w-[300px]");
  });

  it("com a Lista à vista e o foco no contador de uma linha, a edição que chega depois do catálogo não troca o contador: o mesmo campo fica, já o compacto da pilha, e o foco continua nele", async () => {
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO.id));
    await tocar(botao("Lista"));
    const linha = () => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === POLO_M.client_item_code)!;
    const campo = contador(linha())!;
    expect(campo.className).toContain("h-9 w-20");
    act(() => campo.focus());
    expect(document.activeElement).toBe(campo);
    estado.edicao = EDICAO;
    emitir();
    expect(aFaixa()).not.toBeNull();
    expect(contador(linha())).toBe(campo);
    expect(campo.isConnected).toBe(true);
    expect(campo.className).toContain("h-8 w-14");
    expect(acaoDoEvento(linha())!.parentElement!.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex", "flex-col", "items-end"]));
    expect(document.activeElement).toBe(campo);
  });

  it("o detalhe no modo: 'No evento' no lugar de 'No pedido', o contador e 'Adicionar ao evento'; a gravação segura o detalhe; a confirmação '1 peça no evento' com 'Ver itens do evento' só depois de gravar, também no Anunciador; 'Ver itens do evento' abre o painel", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const detalhe = () => dialogo(TOALHA.product_name)!;
    expect(detalhe()).toBeDefined();
    expect(fato(detalhe(), "No evento")).toBe("0");
    expect(fato(detalhe(), "No pedido")).toBeUndefined();
    const rodape = () => detalhe().querySelector<HTMLElement>('[data-testid="detalhe-rodape"]')!;
    const adicionado = () => rodape().querySelector('[data-testid="detalhe-adicionado"]')?.textContent;
    const fechar = () => detalhe().querySelector<HTMLElement>('[aria-label="Fechar detalhe"]')!;
    expect(contador(rodape())?.value).toBe("1");
    expect(rotuloDoBotao(acaoDoEvento(rodape())!)).toBe("Adicionar ao evento");
    expect(fechar().getAttribute("aria-disabled")).toBeNull();
    await tocar(botao("Adicionar ao evento", rodape()));
    expect(estado.gravacoes).toHaveLength(1);
    expect(quantidadeGravada(estado.gravacoes[0], TOALHA.sku_code)).toBe(1);
    // A gravação segura o detalhe (o diálogo em ação): o X fica travado e não fecha, e a confirmação espera.
    expect(fechar().getAttribute("aria-disabled")).toBe("true");
    await tocar(fechar());
    expect(dialogo(TOALHA.product_name)).toBeDefined();
    expect(adicionado()).toBe("");
    expect(botao("Ver itens do evento", rodape())).toBeUndefined();
    await responder();
    expect(adicionado()).toBe("1 peça no evento");
    expect(fato(detalhe(), "No evento")).toBe("1");
    await ate(() => anunciado() === "1 peça no evento");
    expect(textosForaDaLista(rodape().outerHTML, ["1 peça no evento", "Ver itens do evento", "Adicionar ao evento", "Alterar no evento", ...CAMADAS_DA_ACAO])).toEqual([]);

    // Mudar o contador tira a confirmação; a nova gravação diz o plural.
    await digitar(contador(rodape()), "300");
    expect(adicionado()).toBe("");
    await ate(() => rotuloDoBotao(acaoDoEvento(rodape())!) === "Alterar no evento");
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      await tocar(botao("Alterar no evento", rodape()));
    } finally {
      voltarORelogio();
    }
    expect(quantidadeGravada(estado.gravacoes[1], TOALHA.sku_code)).toBe(300);
    await responder();
    expect(adicionado()).toBe("300 peças no evento");
    expect(fato(detalhe(), "No evento")).toBe("300");

    // Abaixo do xl, a coluna fica escondida (o hidden xl:block, que o jsdom não carrega): "Ver itens do evento" abre o
    // painel na gaveta, no lugar do detalhe.
    aColuna()!.parentElement!.style.display = "none";
    await tocar(botao("Ver itens do evento", rodape()));
    expect(dialogo(TOALHA.product_name)).toBeUndefined();
    expect(oPainelDaGaveta()).not.toBeNull();
  });

  it("na Grade, no xl (a coluna à vista), 'Ver itens do evento' do detalhe fecha o detalhe e leva o foco à busca da coluna, sem a gaveta e sem a volta do foco ao cartão; na Lista, abre a gaveta", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await tocar(botao("Adicionar ao evento", rodape()));
    await responder();
    expect(adicionado()).toBe("1 peça no evento");
    const busca = aColuna()!.querySelector<HTMLInputElement>('input[aria-label="Buscar entre os 100 itens do evento"]')!;
    await tocar(botao("Ver itens do evento", rodape()));
    expect(dialogo(TOALHA.product_name)).toBeUndefined();
    expect(aGaveta()).toBeUndefined();
    await ate(() => document.activeElement === busca);
    // A volta do foco de quem fecha o detalhe (uma volta do relógio depois) não o leva ao cartão.
    await espera(0);
    expect(document.activeElement).toBe(busca);

    // Na Lista, sem a coluna, o "Ver itens do evento" abre a gaveta.
    await tocar(botao("Lista"));
    const daToalha = () => [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.textContent?.includes(TOALHA.product_name))!;
    await tocar(botao(TOALHA.product_name, daToalha()));
    // A ação da toalha volta ao repouso depois do "No evento" do toque de antes.
    await ate(() => rotuloDoBotao(acaoDoEvento(oDetalheDaToalha().rodape())!) === "Alterar no evento");
    await tocar(botao("Alterar no evento", oDetalheDaToalha().rodape()));
    await ate(() => botao("Ver itens do evento", oDetalheDaToalha().rodape()));
    await tocar(botao("Ver itens do evento", oDetalheDaToalha().rodape()));
    expect(dialogo(TOALHA.product_name)).toBeUndefined();
    expect(oPainelDaGaveta()).not.toBeNull();
    expect(estado.gravacoes).toHaveLength(1);
  });

  it("no detalhe no modo, com a gravação a caminho, o 'Fechar detalhe' travado esmaece só o ícone aos 300 ms, com o anel do foco cheio (relógio falso)", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const fechar = () => dialogo(TOALHA.product_name)!.querySelector<HTMLElement>('[aria-label="Fechar detalhe"]')!;
    const classes = () => fechar().className.split(/\s+/);
    await comRelogioFalso(async () => {
      await tocar(botao("Adicionar ao evento", oDetalheDaToalha().rodape()));
      expect(fechar().getAttribute("aria-disabled")).toBe("true");
      expect(classes()).not.toContain("[&_svg]:opacity-45");
      await avancar(CARREGANDO.atrasoMs + 20);
      expect(classes()).toEqual(expect.arrayContaining(["[&_svg]:opacity-45", "hover:[&_svg]:opacity-45", "focus-visible:ring-foco"]));
      expect(classes()).not.toContain("opacity-45");
      expect(classes()).not.toContain("hover:opacity-45");
      await responder();
    });
  });

  it("a confirmação do detalhe é do modo em que a peça entrou: a do pedido não vira '1 peça no evento' quando o modo abre, nem volta quando ele fecha, e o Anunciador não a diz de novo", async () => {
    estado.edicao = undefined;
    await abrirOEstoque(hrefDoEstoqueDoEvento(EDICAO_99.id));
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await tocar(botao("Adicionar ao pedido", rodape()));
    expect(adicionado()).toBe("1 peça adicionada ao pedido");
    // A edição chega com o detalhe aberto: o modo abre, e o que foi ao pedido não é dito como do evento.
    estado.edicao = EDICAO_99;
    emitir();
    expect(aFaixa()).not.toBeNull();
    expect(fato(dialogo(TOALHA.product_name)!, "No evento")).toBe("0");
    expect(adicionado()).toBe("");
    expect(botao("Ver itens do evento", rodape())).toBeUndefined();
    // O modo fecha (a leitura falha): a confirmação do pedido não volta.
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    expect(adicionado()).toBe("");
    expect(botao("Ver pedido", rodape())).toBeUndefined();
    expect(estado.gravacoes).toEqual([]);
    expect(confirmacoesAnunciadas()).toEqual(["1 peça adicionada ao pedido"]);
  });

  it("a confirmação do evento não atravessa o modo que fecha: com a leitura que falha, '1 peça no evento' sai do detalhe sem virar a do pedido, nem no Anunciador", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await tocar(botao("Adicionar ao evento", rodape()));
    await responder();
    expect(adicionado()).toBe("1 peça no evento");
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    expect(dialogo(TOALHA.product_name)).toBeDefined();
    expect(adicionado()).toBe("");
    expect(botao("Ver pedido", rodape())).toBeUndefined();
    expect(confirmacoesAnunciadas()).toEqual(["1 peça no evento"]);
  });

  it("a gravação do detalhe que responde com o modo fechado não confirma nada, nem quando a leitura volta e o modo abre de novo, nem no Anunciador", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await tocar(botao("Adicionar ao evento", rodape()));
    const vez = estado.gravacoes[0];
    const gravada = gravadaNoServidor(vez.entrada);
    // A leitura falha com a gravação a caminho, e o modo fecha; a pessoa digita 5 para o pedido, e o servidor responde.
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    await digitar(contador(rodape()), "5");
    await act(async () => vez.resolver({ id: gravada.id, edicao: gravada.edicao, created: false, edition: gravada }));
    await espera(0);
    expect(adicionado()).toBe("");
    expect(contador(rodape())?.value).toBe("5");
    // A leitura volta com a toalha gravada: o modo abre de novo, sem a confirmação de antes.
    estado.erro = false;
    estado.edicao = gravada;
    emitir();
    expect(aFaixa()).not.toBeNull();
    expect(fato(dialogo(TOALHA.product_name)!, "No evento")).toBe("1");
    expect(adicionado()).toBe("");
    expect(confirmacoesAnunciadas()).toEqual([]);
  });

  it("a recusa por conflito que chega com o modo fechado não mexe no contador do pedido: o número digitado para o pedido fica", async () => {
    await abrirNoEvento(EDICAO_99);
    const toalha = () => card(TOALHA.product_name);
    await tocar(botao("Adicionar ao evento", toalha()));
    expect(estado.gravacoes).toHaveLength(1);
    estado.erro = true;
    estado.edicao = undefined;
    emitir();
    expect(aFaixa()).toBeNull();
    // Fora do modo, o contador é o do pedido.
    await digitar(contador(toalha()), "5");
    await recusar(estado.gravacoes[0]);
    expect(contador(toalha())?.value).toBe("5");
  });

  it("a gravação do detalhe que responde com outra edição aberta (o voltar do navegador) não confirma nada na outra, nem no Anunciador", async () => {
    await abrirNoEvento(EDICAO_99);
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await tocar(botao("Adicionar ao evento", rodape()));
    const vez = estado.gravacoes[0];
    const gravada = gravadaNoServidor(vez.entrada);
    estado.edicao = OUTRA;
    irPara(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(fato(dialogo(TOALHA.product_name)!, "No evento")).toBe("40");
    await act(async () => vez.resolver({ id: gravada.id, edicao: gravada.edicao, created: false, edition: gravada }));
    await espera(0);
    expect(adicionado()).toBe("");
    expect(confirmacoesAnunciadas()).toEqual([]);
  });

  it("a ação do evento é por edição: com outra aberta no Estoque montado (o voltar do navegador, com a leitura no meio), a gravação a caminho da primeira não segura o cartão, a linha da Lista, o 'Fora do evento' nem o detalhe da outra, o sucesso dela não aparece na outra, e o toque na outra grava nela", async () => {
    await abrirNoEvento(EDICAO_99);
    const toalha = () => card(TOALHA.product_name);
    await tocar(botao("Adicionar ao evento", toalha()));
    expect(estado.gravacoes).toHaveLength(1);
    expect(acaoDoEvento(toalha())!.getAttribute("data-estado")).toBe("andamento");
    const vez = estado.gravacoes[0];
    // O servidor grava na primeira; a escuta da tela já é a da outra, que tem 40 toalhas.
    const gravada = gravadaNoServidor(vez.entrada);
    abrirPelaLeitura(OUTRA);
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(acaoDoEvento(toalha())!.getAttribute("data-estado")).toBe("repouso");
    expect(rotuloDoBotao(acaoDoEvento(toalha())!)).toBe("Alterar no evento");
    await tocar(botao("Lista"));
    const daToalha = [...container.querySelectorAll<HTMLElement>("tbody tr")].find((item) => item.querySelector("td")?.textContent === TOALHA.client_item_code)!;
    expect(acaoDoEvento(daToalha)!.getAttribute("data-estado")).toBe("repouso");
    await tocar(botao("Grade"));
    // Em "Fora do evento", a toalha, que está na outra, não fica na tela pela espera da primeira.
    await escolher(oSaldoDaBarra(), "fora_do_evento");
    expect(oResultado()).toBe("100 itens fora do evento");
    expect(toalha()).toBeUndefined();
    await escolher(oSaldoDaBarra(), "todos");
    await tocar(botao(TOALHA.product_name, toalha()));
    const { rodape } = oDetalheDaToalha();
    expect(dialogo(TOALHA.product_name)!.hasAttribute("data-ocupado")).toBe(false);
    expect(acaoDoEvento(rodape())!.getAttribute("data-estado")).toBe("repouso");
    // A primeira responde: o "No evento" dela não aparece na outra.
    await act(async () => vez.resolver({ id: gravada.id, edicao: gravada.edicao, created: false, edition: gravada }));
    await espera(0);
    expect(acaoDoEvento(rodape())!.getAttribute("data-estado")).toBe("repouso");
    expect(acaoDoEvento(toalha())!.getAttribute("data-estado")).toBe("repouso");
    // O toque na outra grava nela, com o edicao dela.
    await digitar(contador(rodape()), "41");
    await tocar(botao("Alterar no evento", rodape()));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: OUTRA.id, expected_edicao: 7 });
    expect(quantidadeGravada(estado.gravacoes[1], TOALHA.sku_code)).toBe(41);
    expect(acaoDoEvento(rodape())!.getAttribute("data-estado")).toBe("andamento");
  });

  it("a edição aberta que troca com o Estoque montado recomeça o modo, também sem a leitura no meio: o número digitado nos contadores, a gaveta, o diálogo e a confirmação do detalhe ficam com a edição de antes", async () => {
    await abrirNoEvento(EDICAO_99);
    const polo = () => card("Arpoador");
    // Na primeira, 7 no contador da polo P (120 no evento), e a gaveta aberta.
    await digitar(contador(polo()), "7");
    await tocar(botaoDaGaveta());
    expect(oPainelDaGaveta()).not.toBeNull();
    // A outra abre direto, sem a leitura no meio (o documento dela já lido): a gaveta fecha, e o contador da polo é o
    // da outra, que não a tem.
    estado.edicao = OUTRA;
    irPara(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(OUTRA.event_name);
    expect(aGaveta()).toBeUndefined();
    expect(contador(polo())?.value).toBe("1");
    // O diálogo da lista inteira da outra fecha quando a primeira volta, também direto.
    await tocar(botao("Ver o item", aFaixa()!));
    const oDialogoDaOutra = () => dialogo(`Itens do evento · ${OUTRA.event_name}`);
    expect(oDialogoDaOutra()).toBeDefined();
    estado.edicao = EDICAO_99;
    irPara(hrefDoEstoqueDoEvento(EDICAO_99.id));
    expect(textosVisiveis(aFaixa()!.outerHTML)).toContain(EDICAO_99.event_name);
    expect(oDialogoDaOutra()).toBeUndefined();
    expect(oDialogoDosItens()).toBeUndefined();
    expect(contador(polo())?.value).toBe("120");
    // Com a leitura no meio, o mesmo: o número digitado na primeira não chega à outra.
    await digitar(contador(polo()), "9");
    abrirPelaLeitura(OUTRA);
    expect(contador(polo())?.value).toBe("1");
    // A confirmação do detalhe na outra não volta depois da ida direta à primeira e da volta.
    await tocar(botao(TOALHA.product_name, card(TOALHA.product_name)));
    const { rodape, adicionado } = oDetalheDaToalha();
    await digitar(contador(rodape()), "41");
    await tocar(botao("Alterar no evento", rodape()));
    await responder();
    expect(adicionado()).toBe("41 peças no evento");
    const gravada = estado.edicao!;
    estado.edicao = EDICAO_99;
    irPara(hrefDoEstoqueDoEvento(EDICAO_99.id));
    expect(adicionado()).toBe("");
    estado.edicao = gravada;
    irPara(hrefDoEstoqueDoEvento(OUTRA.id));
    expect(fato(dialogo(TOALHA.product_name)!, "No evento")).toBe("41");
    expect(adicionado()).toBe("");
    expect(confirmacoesAnunciadas()).toEqual(["41 peças no evento"]);
  });
});

/** O painel "Seu pedido" com duas toalhas, como a pessoa o lê: o cabeçalho, a linha, o formulário e o envio, sem o "Salvar como evento". */
const TEXTOS_DO_PEDIDO = [
  "Seu pedido",
  "Salvo neste aparelho",
  "1 item · 2 peças",
  "Tela cheia",
  TOALHA.product_name,
  `${TOALHA.client_item_code} · 670 disponíveis`,
  "Nome do pedido (opcional)",
  "Entregar em",
  "*",
  "Para quando",
  "Observações",
  "1 item",
  "2 peças",
  "Enviar pedido para a Dutelog",
];
/** As camadas do envio que não estão à vista no repouso (o erro repete o rótulo). */
const CAMADAS_DO_ENVIO = ["Enviando o pedido…", "Conferir"];

describe("com a liberação, o legado do carrinho sai (spec, 'Liberação por ambiente e o legado')", PRAZO_DO_CASO, () => {
  it("o painel 'Seu pedido' não tem 'Salvar como evento', e o resto do painel é o de sempre; textos e axe", async () => {
    await abrirOEstoque();
    const toalha = () => card(TOALHA.product_name);
    await tocar(mais(toalha(), TOALHA.product_name));
    await tocar(botao("Adicionar", toalha()));
    await tocar(container.querySelector<HTMLElement>('[aria-label^="Abrir pedido"]'));
    // A gaveta fica num portal, fora do container.
    const painel = dialogo("Seu pedido")!;
    expect(painel).toBeDefined();
    expect(botao("Salvar como evento", painel)).toBeUndefined();
    expect(painel.querySelector("#cart-event-name")).toBeNull();
    expect(textosDaTela(painel.outerHTML)).toContain("Enviar pedido para a Dutelog");
    expect(textosVisiveis(painel.outerHTML)).toEqual(TEXTOS_DO_PEDIDO);
    expect(textosForaDaLista(painel.outerHTML, [...TEXTOS_DO_PEDIDO, ...CAMADAS_DO_ENVIO])).toEqual([]);
    expect(await violacoesDeAcessibilidade(painel.outerHTML)).toEqual([]);
  });

  it("com ?evento= de uma edição em rascunho, nada é pedido a /api/client/events, o ?evento= fica na URL e o pedido guardado não ganha a polo", async () => {
    await abrirNoEvento(EDICAO);
    expect(pedidosA("/api/client/overview")).toBeGreaterThan(0);
    expect(pedidosA("/api/client/events")).toBe(0);
    expect(new URLSearchParams(window.location.search).get("evento")).toBe(EDICAO.id);
    expect(poloNoPedido()).toEqual([]);
    expect(estado.toasts).toEqual([]);
  });

  it("o ?evento= de um id que não é edição (o 'Usar no pedido' antigo) abre o Estoque sem o modo e sem o pedido montado: o pedido guardado neste aparelho fica como estava, e o painel dele não abre sozinho", async () => {
    const [daToalha] = groupInventoryProducts([itemDoPortal(TOALHA, TOALHA.livre)]);
    patchStoredCart(browserCartStorage(), cartStorageKey("BTG", "uid-ana"), { cart: { [daToalha!.key]: 2 } });
    await abrirOEstoque(`/portal/estoque?evento=${MODELO_ANTIGO}`);
    await ate(() => aUrl() === "/portal/estoque");
    // Só o aviso do id que não é edição: nenhum "… no pedido" do evento antigo.
    expect(estado.toasts).toEqual([{ title: "Edição não encontrada", description: "Ela pode ter sido excluída. Veja a lista em Eventos.", variant: "destructive" }]);
    expect(pedidosA("/api/client/events")).toBe(0);
    expect(pedidoGuardado()).toEqual({ [daToalha!.key]: 2 });
    expect(dialogo("Seu pedido")).toBeUndefined();
    expect(container.querySelector('[aria-label^="Abrir pedido"]')?.getAttribute("aria-label")).toBe("Abrir pedido de abastecimento com 2 peças");
    expect(aFaixa()).toBeNull();
    expect(botoesDoCabecalho()).toEqual([]);
    expect(opcoes(oSaldoDaBarra()).map(([valor]) => valor)).toEqual(SALDO_FORA_DO_MODO);
  });
});
