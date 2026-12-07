// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { INTERVALO_DO_TOQUE_MS } from "@/lib/campo/toque-unico";
import { PortalStoreEventBoundary, PortalStockProvider, usePortalStock } from "@/lib/portal/stock-context";
import { cartStorageKey } from "@/lib/client-cart";

/**
 * O pedido do Estoque do portal enviado de novo depois da resposta perdida
 * (o servidor gravou e reservou, e o celular perdeu o sinal antes da
 * resposta) repete a chave do envio, e o servidor devolve o pedido gravado.
 * Antes, cada envio saía com uma chave nova: o segundo toque em "Enviar
 * pedido" criava outro pedido e reservava o mesmo estoque de novo.
 */

const estado = vi.hoisted(() => ({
  envios: [] as Array<Record<string, unknown>>,
  perdidas: 0,
  /** Com a lista, o envio espera até o teste soltar (o painel gravando, parte 13a). */
  envioPreso: null as Array<() => void> | null,
}));

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "uid-ana", publicMetadata: { role: "cliente", customer_code: "BTG Pactual" } }, isLoaded: true }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => undefined }) }));

import { ClienteEstoque, groupInventoryProducts } from "./estoque";

const ITEM = {
  sku_code: "BTG-000101",
  client_item_code: "A.01.0805.002.PP",
  product_name: "Polo feminina piquet azul marinho PP",
  category: "Polo",
  qty_on_hand: 12,
  qty_available: 12,
};
const VISAO = { customer: { code: "BTG Pactual", name: "BTG Pactual" }, inventory: { items: [ITEM] } };
const CHAVE_DO_PEDIDO = cartStorageKey("BTG Pactual", "uid-ana");
const [PRODUTO] = groupInventoryProducts([ITEM]);

function guardarPedido(quantidade: number, dueAt = "") {
  window.localStorage.setItem(
    CHAVE_DO_PEDIDO,
    JSON.stringify({ cart: { [PRODUTO!.key]: quantidade }, orderName: "", destination: "Agência Faria Lima", dueAt, notes: "" }),
  );
}

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });
}

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;

async function esperar(condicao: () => boolean, oQue: string) {
  for (let volta = 0; volta < 100; volta += 1) {
    if (condicao()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Não aconteceu: ${oQue}`);
}

function botao(comeco: string) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent?.trim().startsWith(comeco)) ?? null;
}

async function abrirATela() {
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  await act(async () =>
    raiz!.render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <Router ssrPath="/portal/estoque">
          <ClienteEstoque />
        </Router>
      </QueryClientProvider>,
    ),
  );
  await esperar(() => botao("Pedido ·") !== null, "o pedido guardado na tela");
  await act(async () => botao("Pedido ·")!.click());
  await esperar(() => botao("Enviar pedido para a Dutelog") !== null, "o painel do pedido");
}

function fecharATela() {
  act(() => raiz?.unmount());
  container?.remove();
  raiz = null;
  container = null;
}

/**
 * O Enviar é o BotaoDeAcao (carregamento v2, parte 13a), que barra o segundo
 * toque em menos de um segundo; a nova tentativa de quem leu a falha vem
 * depois disso: o relógio anda um intervalo a cada envio.
 */
let deslocamentoDoRelogio = 0;
const agoraDeVerdade = Date.now.bind(Date);

async function enviar() {
  deslocamentoDoRelogio += INTERVALO_DO_TOQUE_MS;
  const antes = estado.envios.length;
  await act(async () => botao("Enviar pedido para a Dutelog")!.click());
  await esperar(() => estado.envios.length > antes, "o envio");
  // A mutação termina (a falha ou o pedido) antes do próximo toque.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return estado.envios.at(-1)!;
}

beforeEach(() => {
  deslocamentoDoRelogio = 0;
  vi.spyOn(Date, "now").mockImplementation(() => agoraDeVerdade() + deslocamentoDoRelogio);
  estado.envios = [];
  estado.perdidas = 1;
  estado.envioPreso = null;
  window.localStorage.clear();
  guardarPedido(2);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(entrada), window.location.origin);
      if (url.pathname === "/api/client/overview") return json(VISAO);
      if (url.pathname === "/api/client/requests" && init?.method === "POST") {
        estado.envios.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        const preso = estado.envioPreso;
        if (preso) await new Promise<void>((soltar) => preso.push(soltar));
        if (estado.perdidas > 0) {
          estado.perdidas -= 1;
          // O servidor gravou o pedido; a resposta não chegou à tela.
          return json({ message: "Falha interna no servidor. Tente novamente ou avise o time técnico." }, 500);
        }
        return json({ id: "creq_1", request_number: "PED-0412" }, 201);
      }
      return json({});
    }),
  );
});

afterEach(() => {
  fecharATela();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("o estoque escolhido acompanha o carrinho e o pedido", () => {
  it("só monta a tela do evento no STORE liberado e retira o conteúdo quando o acesso é revogado", async () => {
    const institucional = { stock_id: "inst", name: "INSTITUCIONAL" };
    let stocks = [institucional, { stock_id: "store", name: "STORE" }];
    const selecoes: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => json({ managed: true, stocks })));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    window.sessionStorage.setItem('dute.portal.estoque.["BTG","ana"]', "inst");
    function Evento() {
      const { stock } = usePortalStock();
      selecoes.push(stock!.id);
      return <p>Itens do evento em {stock!.name}</p>;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    raiz = createRoot(container);
    await act(async () => raiz!.render(<QueryClientProvider client={client}>
      <PortalStockProvider uid="ana" customer="BTG" enabled><PortalStoreEventBoundary><Evento /></PortalStoreEventBoundary></PortalStockProvider>
    </QueryClientProvider>));
    await esperar(() => container!.textContent!.includes("Itens do evento em STORE"), "a seleção de STORE");
    expect(new Set(selecoes)).toEqual(new Set(["store"]));
    stocks = [institucional];
    await act(async () => { await client.invalidateQueries({ queryKey: ["portal-stock-access"] }); });
    await esperar(() => container!.textContent!.includes("acesso ao estoque STORE"), "a restrição do evento");
    expect(container!.textContent).not.toContain("Itens do evento");
    client.clear();
  });

  it("trocar de estoque mantém separado um mesmo SKU e revogar esconde o catálogo já carregado", async () => {
    const institutionKey = cartStorageKey("BTG Pactual", "uid-ana", "inst");
    const draft = JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!);
    window.localStorage.setItem(institutionKey, JSON.stringify({ ...draft, cart: { [PRODUTO!.key]: 5 } }));
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url, init?: RequestInit) => {
      const path = new URL(String(url), window.location.origin);
      if (path.pathname === "/api/client/stocks") return json({ managed: true, stocks: [{ stock_id: "store", name: "STORE" }, { stock_id: "inst", name: "INSTITUCIONAL" }] });
      if (path.pathname === "/api/client/overview") {
        if (!["inst","store"].includes(path.searchParams.get("stock_id") ?? "")) throw new Error("O catálogo precisa escolher um estoque.");
        return json(VISAO);
      }
      if (path.pathname === "/api/client/requests") {
        sent.push(JSON.parse(String(init?.body)));
        return json({ id: "creq_1" }, 201);
      }
      return json({});
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    function Escolha() {
      const { select } = usePortalStock();
      return <><button onClick={() => select("inst")}>Abrir institucional</button><ClienteEstoque /></>;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    raiz = createRoot(container);
    await act(async () => raiz!.render(<QueryClientProvider client={client}><Router ssrPath="/portal/estoque">
      <PortalStockProvider uid="uid-ana" customer="BTG Pactual" enabled><Escolha /></PortalStockProvider>
    </Router></QueryClientProvider>));
    await esperar(() => Boolean(botao("Pedido · 1 item · 2")), "o carrinho do STORE");
    await act(async () => botao("Abrir institucional")!.click());
    await esperar(() => Boolean(botao("Pedido · 1 item · 5")), "o outro carrinho do mesmo SKU");
    await act(async () => botao("Pedido · 1 item · 5")!.click());
    await esperar(() => Boolean(botao("Enviar pedido para a Dutelog")), "o carrinho institucional");
    expect(document.body.textContent).toContain("Estoque de origem · INSTITUCIONAL");
    await act(async () => botao("Enviar pedido para a Dutelog")!.click());
    await esperar(() => sent.length === 1, "o pedido institucional");
    expect(sent[0]).toMatchObject({ stock_id: "inst", order_purpose: "other_delivery", items: [expect.objectContaining({ quantity: 5 })] });
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!).cart).toEqual({ [PRODUTO!.key]: 2 });
    await act(async () => { client.setQueryData(["portal-stock-access","BTG Pactual","uid-ana"], { managed: true, stocks: [] }); });
    await esperar(() => Boolean(document.body.textContent?.includes("Nenhum estoque liberado")), "a revogação na tela aberta");
    expect(botao("Ver pedido")).toBeNull();
    expect(document.body.textContent).not.toContain(ITEM.product_name);
    window.sessionStorage.clear();
  });
});

describe("o pedido do portal enviado de novo", () => {
  async function campo(id: string, text: string) {
    const input = document.getElementById(id) as HTMLInputElement | HTMLSelectElement;
    const select = input instanceof HTMLSelectElement;
    await act(async () => {
      const proto = select ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event(select ? "change" : "input", {bubbles:true}));
    });
  }

  it("vende online com UF e CEP do destino; mantém os campos e a chave ao reabrir", async () => {
    await abrirATela();
    await campo("cart-purpose", "online_sale");
    await campo("cart-destination", "Portaria Campinas/SP, CEP 13000-001");
    expect((document.getElementById("cart-state") as HTMLSelectElement).value).toBe("SP");
    expect((document.getElementById("cart-postal") as HTMLInputElement).value).toBe("13000001");
    const before = await enviar();
    expect(before).toMatchObject({order_purpose:"online_sale", destination_state:"SP", destination_postal_code:"13000001"});
    fecharATela();
    await abrirATela();
    expect((document.getElementById("cart-purpose") as HTMLSelectElement).value).toBe("online_sale");
    expect(await enviar()).toEqual(before);
  });

  it("distingue outra entrega sem UF conhecida, aceita dados confirmados e muda a chave se mudar a finalidade", async () => {
    await abrirATela();
    await campo("cart-destination", "Rua São Paulo, 22");
    await campo("cart-purpose", "other_delivery");
    const first = await enviar();
    expect(first.order_purpose).toBe("other_delivery");
    expect(first).not.toHaveProperty("destination_state");
    expect(first).not.toHaveProperty("destination_postal_code");
    await campo("cart-purpose", "online_sale");
    await campo("cart-state", "PR");
    await campo("cart-postal", "80210-110");
    const second = await enviar();
    expect(second).toMatchObject({order_purpose:"online_sale", destination_state:"PR", destination_postal_code:"80210110"});
    expect(second.idempotency_key).not.toBe(first.idempotency_key);
  });

  it("reabre e reenvia exatamente o pedido antigo que estava sem UF/CEP estruturados", async () => {
    const stored = JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!);
    const dest = "Loja em Campinas/SP, CEP 13000-001";
    window.localStorage.setItem(CHAVE_DO_PEDIDO, JSON.stringify({...stored, destination:dest}));
    await abrirATela();
    const first = await enviar();
    fecharATela();
    const saved = JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!);
    const { destination_state: _uf, destination_postal_code: _cep, idempotency_key: chave, ...old } = first;
    window.localStorage.setItem(CHAVE_DO_PEDIDO, JSON.stringify({...stored,destination:dest,envio:{chave,conteudo:JSON.stringify(old)}}));
    await abrirATela();
    const repeated = await enviar();
    expect(repeated).toEqual({...old,idempotency_key:chave});
    expect(saved.orderPurpose).toBe("store_replenishment");
  });

  it("preserva o horário de São Paulo de um rascunho de carrinho ao enviar", async () => {
    guardarPedido(2, "2096-03-02T10:00");
    await abrirATela();
    expect(document.querySelector<HTMLInputElement>("#cart-due-at")?.value).toBe("02/03/2096");
    expect(document.querySelector<HTMLInputElement>('input[aria-label="Horário de entrega"]')?.value).toBe("10:00");
    expect((await enviar()).due_at).toBe("2096-03-02T13:00:00.000Z");
  });

  it("depois da resposta perdida, a nova tentativa repete a chave do envio", async () => {
    await abrirATela();
    const primeiro = await enviar();
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("Falha interna no servidor.");
    expect(document.body.textContent).not.toContain("Salvo neste aparelho");
    const segundo = await enviar();

    expect(primeiro.stock_id).toBe("store");
    expect(primeiro.order_purpose).toBe("store_replenishment");
    expect(typeof primeiro.idempotency_key).toBe("string");
    expect(String(primeiro.idempotency_key).length).toBeGreaterThan(0);
    expect(segundo.idempotency_key).toBe(primeiro.idempotency_key);
    // O pedido que deu certo esvazia o carrinho, e o próximo é outro envio.
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO) ?? "{}").envio).toBeUndefined();
  });

  it.each([
    { error: { message: "Estoque insuficiente." } },
    { id: "pedido-exemplo", ok: false, message: "Estoque insuficiente." },
  ])("mantém o pedido e mostra a recusa mesmo quando a API responde com status 200: %j", async (recusa) => {
    await abrirATela();
    vi.mocked(fetch).mockResolvedValueOnce(json(recusa));
    await act(async () => botao("Enviar pedido para a Dutelog")!.click());
    await esperar(() => document.querySelector('[role="dialog"] [role="alert"]')?.textContent === "Estoque insuficiente.", "a recusa do servidor no pedido");
    expect(document.body.textContent).not.toContain("Salvo neste aparelho");
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!).cart).toEqual({ [PRODUTO!.key]: 2 });
  });

  it("a falha ao guardar a quantidade substitui Salvo e permite recuperar o pedido desta visita", async () => {
    await abrirATela();
    expect(document.body.textContent).toContain("Salvo neste aparelho");
    const gravar = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Sem espaço", "QuotaExceededError");
    });
    const aumentar = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label^="Aumentar quantidade"]')!;
    await act(async () => aumentar.click());
    expect(document.body.textContent).not.toContain("Salvo neste aparelho");
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("Não foi possível salvar neste aparelho");
    gravar.mockRestore();
    await act(async () => botao("Tentar salvar de novo")!.click());
    expect(document.body.textContent).toContain("Salvo neste aparelho");
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!).cart).toEqual({ [PRODUTO!.key]: 3 });
  });

  it("recarregar a tela não troca a chave do mesmo pedido", async () => {
    await abrirATela();
    const primeiro = await enviar();
    fecharATela();

    await abrirATela();
    const depois = await enviar();
    expect(typeof primeiro.idempotency_key).toBe("string");
    expect(depois.idempotency_key).toBe(primeiro.idempotency_key);
  });

  it("o pedido mudado depois da falha é outro envio, com outra chave", async () => {
    await abrirATela();
    const primeiro = await enviar();
    fecharATela();

    const guardado = JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO) ?? "{}");
    window.localStorage.setItem(CHAVE_DO_PEDIDO, JSON.stringify({ ...guardado, cart: { [PRODUTO!.key]: 3 } }));
    await abrirATela();
    const mudado = await enviar();
    expect(mudado.idempotency_key).not.toBe(primeiro.idempotency_key);
    expect((mudado.items as Array<{ quantity: number }>)[0]?.quantity).toBe(3);
  });
});

describe("o painel do pedido enviando (carregamento v2, parte 13a)", () => {
  it("o Esc e o toque fora não fecham o painel, o Fechar pedido fica aria-disabled e o Enviar nunca fica disabled", async () => {
    estado.perdidas = 0;
    estado.envioPreso = [];
    await abrirATela();
    const enviar = botao("Enviar pedido para a Dutelog")!;
    enviar.focus();
    await act(async () => enviar.click());
    await esperar(() => estado.envioPreso!.length === 1 && Boolean(document.querySelector('[role="dialog"][data-ocupado]')), "o pedido enviando");
    await act(async () => {
      enviar.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
    });
    const fechar = document.querySelector<HTMLButtonElement>('[aria-label="Fechar pedido"]')!;
    expect(fechar.getAttribute("aria-disabled")).toBe("true");
    await act(async () => fechar.click());
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(enviar.disabled).toBe(false);
    expect(enviar.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(enviar);
    for (const soltar of estado.envioPreso!.splice(0)) soltar();
    estado.envioPreso = null;
  });

  it("a resposta do primeiro envio preserva o carrinho que outra aba editou durante o POST", async () => {
    estado.perdidas = 0;
    estado.envioPreso = [];
    await abrirATela();
    const enviar = botao("Enviar pedido para a Dutelog")!;
    await act(async () => { enviar.click(); enviar.click(); });
    await esperar(() => estado.envioPreso!.length === 1, "um único envio");
    const alterado = JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!);
    alterado.cart[PRODUTO!.key] = 3;
    alterado.notes = "Editar na segunda aba";
    window.localStorage.setItem(CHAVE_DO_PEDIDO, JSON.stringify(alterado));
    await act(async () => estado.envioPreso![0]!());
    await esperar(() => enviar.getAttribute("aria-disabled") !== "true", "fim do envio");
    expect(estado.envios).toHaveLength(1);
    expect(JSON.parse(window.localStorage.getItem(CHAVE_DO_PEDIDO)!)).toMatchObject({ cart: { [PRODUTO!.key]: 1 }, destination: "", notes: "Editar na segunda aba" });
  });

  it("o pedido enviado fecha o painel e o foco vai ao título da página, e não ao body: o Pedido · que abriu o painel saiu da tela", async () => {
    estado.perdidas = 0;
    await abrirATela();
    const enviar = botao("Enviar pedido para a Dutelog")!;
    enviar.focus();
    await act(async () => enviar.click());
    await esperar(() => estado.envios.length === 1, "o envio");
    await esperar(() => document.querySelector('[role="dialog"]') === null, "o painel fechado");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(botao("Pedido ·")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe("H1");
  });
});

