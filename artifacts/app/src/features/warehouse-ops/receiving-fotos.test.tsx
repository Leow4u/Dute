// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * As fotos da chegada avulsa (carregamento v2, parte 11 e momento 6): sobem
 * uma por vez, com "Enviando fotos" e "1 de 4"; a escolha de 6 leva 4 e diz
 * "Só 4 fotos sobem por vez." (antes, o corte era calado); e o diálogo não
 * fecha enquanto elas sobem (antes, o Esc e o Cancelar fechavam e as fotos
 * se perdiam). Dados sintéticos.
 */

type Envio = { nome: string; codigo: string; cliente: string; aoProgredir?: (fracao: number) => void; resolver: () => void };
const estado = vi.hoisted(() => ({ envios: [] as Envio[], gravadas: [] as Array<Record<string, unknown>> }));

vi.mock("@/lib/warehouse-ops/model", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/warehouse-ops/model")>();
  return {
    ...original,
    fetchJson: async (url: string, init?: RequestInit) => {
      if (url.endsWith("/conference")) { estado.gravadas.push(JSON.parse(String(init?.body))); return {ok:true}; }
      const { pathname } = new URL(url, "http://dute.local");
      if (pathname === "/api/skus" || pathname === "/api/products") return { items: [], has_more: false };
      throw new Error(`Chamada inesperada: ${url}`);
    },
  };
});

vi.mock("@/features/warehouse-ops/shared", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/features/warehouse-ops/shared")>();
  return {
    ...original,
    uploadProductPhoto: (file: File, codigo: string, cliente: string, aoProgredir?: (fracao: number) => void) =>
      new Promise((resolve) => {
        estado.envios.push({
          nome: file.name, codigo, cliente,
          aoProgredir,
          resolver: () => resolve({ fileName: file.name, fileUrl: `https://example.com/${file.name}`, storagePath: `produtos/${file.name}` }),
        });
      }),
  };
});

vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({ code: "BTG Pactual", active: { code: "BTG Pactual", name: "BTG Pactual" }, isLoading: false }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => undefined }) }));

import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosDaTela, textosForaDaLista } from "@/test/textos";

import { ReceivingConferenceSection, UnplannedReceiptDialog } from "./receiving";

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;
let client: QueryClient;
let props: ComponentProps<typeof UnplannedReceiptDialog>;

async function esperar(condicao: () => boolean, oQue: string) {
  for (let volta = 0; volta < 200; volta += 1) {
    if (condicao()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Não aconteceu: ${oQue}`);
}

async function digitar(seletor: string, valor: string) {
  const elemento = document.querySelector<HTMLInputElement>(seletor)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(elemento, valor);
    elemento.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** A linha de produto novo, que é a que pede foto. */
async function linhaDeProdutoNovo() {
  const codigo = "A.01.0806.005.XG";
  for (let fim = 1; fim <= codigo.length; fim += 1) await digitar('input[aria-label="Código do produto da linha 1"]', codigo.slice(0, fim));
  await esperar(() => Boolean(Array.from(document.querySelectorAll("button")).find((botao) => botao.textContent?.trim() === "Cadastrar como novo")), "o cadastro novo");
  await act(async () => Array.from(document.querySelectorAll("button")).find((botao) => botao.textContent?.trim() === "Cadastrar como novo")!.click());
}

async function escolherFotos(quantas: number) {
  await linhaDeProdutoNovo();
  const entrada = document.querySelector<HTMLInputElement>("#receipt-photo-0")!;
  const fotos = Array.from({ length: quantas }, (_, indice) => new File(["foto"], `foto-${indice + 1}.jpg`, { type: "image/jpeg" }));
  Object.defineProperty(entrada, "files", { value: fotos, configurable: true });
  await act(async () => {
    entrada.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function soltar(indice: number) {
  await act(async () => {
    estado.envios[indice].resolver();
    await Promise.resolve();
  });
}

const barra = () => document.querySelector<HTMLElement>('[data-fotos-enviando] [role="progressbar"]');
const cancelar = () => Array.from(document.querySelectorAll("button")).find((botao) => botao.textContent?.trim() === "Cancelar")!;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.envios = [];
  estado.gravadas = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  props = { open: true, isPending: false, onOpenChange: vi.fn(), onCreate: vi.fn(async () => undefined) };
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  await act(async () => raiz!.render(<QueryClientProvider client={client}><UnplannedReceiptDialog {...props} /></QueryClientProvider>));
  await esperar(() => client.getQueryData(["receiving-product-lookup", "BTG Pactual", "store"]) !== undefined, "o catálogo");
});

afterEach(() => {
  act(() => raiz?.unmount());
  client.clear();
  vi.unstubAllGlobals();
  container?.remove();
  raiz = null;
  container = null;
  document.body.innerHTML = "";
});

describe("as fotos da chegada avulsa", () => {
  it("sobem uma por vez, com \"Enviando fotos\" e a contagem; a escolha de 6 leva 4 e diz por quê", async () => {
    await escolherFotos(6);
    // Só rótulos e dados: o aviso da escolha, o título e a contagem.
    expect(textosDaTela(document.querySelector("[data-fotos-enviando]")!.outerHTML)).toEqual(["Só 4 fotos sobem por vez.", "Enviando fotos", "1", "de 4"]);
    expect(barra()?.getAttribute("aria-label")).toBe("Enviando fotos");
    expect(barra()?.getAttribute("aria-valuetext")).toBe("1 de 4 fotos");
    expect(estado.envios.map((envio) => envio.nome)).toEqual(["foto-1.jpg"]);
    await act(async () => estado.envios[0].aoProgredir?.(0.5));
    expect(document.querySelector<HTMLElement>('[data-segmento][data-estado="andamento"]')?.style.getPropertyValue("--f")).toBe("0.5");
    await soltar(0);
    expect(estado.envios.map((envio) => envio.nome)).toEqual(["foto-1.jpg", "foto-2.jpg"]);
    expect(barra()?.getAttribute("aria-valuetext")).toBe("2 de 4 fotos");
    await soltar(1);
    await soltar(2);
    await soltar(3);
    expect(estado.envios).toHaveLength(4);
    await esperar(() => Boolean(document.querySelector('img[src="https://example.com/foto-4.jpg"]')), "as fotos na linha");
    expect(document.querySelector("[data-fotos-enviando]")?.textContent).toContain("4 fotos enviadas");
    expect(barra()?.getAttribute("aria-valuetext")).toBe("4 de 4 fotos");
  });

  it("o diálogo não fecha enquanto as fotos sobem: nem o Esc, nem o Cancelar", async () => {
    await escolherFotos(2);
    const dialogo = document.querySelector<HTMLElement>('[role="dialog"]')!;
    await act(async () => {
      dialogo.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(cancelar().getAttribute("aria-disabled")).toBe("true");
    await act(async () => cancelar().click());
    expect(props.onOpenChange).not.toHaveBeenCalled();
    await soltar(0);
    await soltar(1);
    // O diálogo respeita a duração mínima do indicador antes de voltar a fechar.
    await esperar(() => !cancelar().hasAttribute("aria-disabled"), "o Cancelar liberado");
    await act(async () => cancelar().click());
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it("o campo da foto não fica disabled enquanto sobem: aria-disabled, e o foco fica nele, sem cair no corpo", async () => {
    await linhaDeProdutoNovo();
    const entrada = document.querySelector<HTMLInputElement>("#receipt-photo-0")!;
    entrada.focus();
    Object.defineProperty(entrada, "files", { value: [new File(["foto"], "foto-1.jpg", { type: "image/jpeg" })], configurable: true });
    await act(async () => {
      entrada.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(entrada.hasAttribute("disabled")).toBe(false);
    expect(entrada.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(entrada);
    // A escolha nova, enquanto sobem, não entra.
    const clique = new MouseEvent("click", { bubbles: true, cancelable: true });
    entrada.dispatchEvent(clique);
    expect(clique.defaultPrevented).toBe(true);
    await soltar(0);
    expect(entrada.hasAttribute("aria-disabled")).toBe(false);
  });

  it("o X do diálogo também diz que está travado enquanto as fotos sobem", async () => {
    await escolherFotos(1);
    const fechar = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((botao) => botao.textContent?.trim() === "Fechar")!;
    expect(fechar.getAttribute("aria-disabled")).toBe("true");
    expect(fechar.hasAttribute("disabled")).toBe(false);
    await act(async () => fechar.click());
    expect(props.onOpenChange).not.toHaveBeenCalled();
    await soltar(0);
    expect(fechar.hasAttribute("aria-disabled")).toBe(false);
  });

  it("no fim, as fotos entram na linha embaixo do progresso, e o progresso não sai do lugar", async () => {
    await escolherFotos(2);
    await soltar(0);
    await soltar(1);
    await esperar(() => Boolean(document.querySelector('img[src="https://example.com/foto-2.jpg"]')), "as fotos na linha");
    const bloco = document.querySelector("[data-fotos-enviando]")!;
    const fotoDaLinha = document.querySelector('img[src="https://example.com/foto-1.jpg"]')!;
    // O bloco vem antes da grade da linha no documento: o que entra depois dele não o empurra.
    expect(bloco.compareDocumentPosition(fotoDaLinha) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bloco.textContent).toContain("2 fotos enviadas");
  });

  it("o bloco das fotos passa no axe e só tem rótulos e dados, subindo, no fim e com uma não enviada", async () => {
    const TEXTOS = ["Só 4 fotos sobem por vez.", "Enviando fotos", /^\d$/, /^de \d$/, /^\d fotos? enviadas?$/, /^Foto \d não enviada$/, "Tentar de novo"];
    await escolherFotos(2);
    const bloco = () => document.querySelector("[data-fotos-enviando]")!.outerHTML;
    expect(textosForaDaLista(bloco(), TEXTOS)).toEqual([]);
    expect(await violacoesDeAcessibilidade(bloco())).toEqual([]);
    await soltar(0);
    await soltar(1);
    expect(textosForaDaLista(bloco(), TEXTOS)).toEqual([]);
    expect(await violacoesDeAcessibilidade(bloco())).toEqual([]);
  });
});

it("na conferência, a foto escolhida se vincula apenas à linha nova, e a foto do cadastro é aproveitada", async () => {
  const pending = vi.fn();
  const task = {
    id: "receiving:inb_demo", title: "Aviso demonstrativo", status: "checking", can_advance: true,
    customer_code: "DEMO", source: "customer_request", reference: "inb_demo", items: [
      {id: "linha-nova", sku_code: "ITEM-NOVO", product_name: "Caderno", expected_quantity: 2, received_qty: 2, conference_status: "ok"},
      {id: "linha-existente", sku_code: "ITEM-CAD", product_name: "Caneta", expected_quantity: 1, received_qty: 1, conference_status: "ok", photo_url: "https://example.com/caneta.png"},
    ],
  };
  await act(async () => raiz!.render(<QueryClientProvider client={client}><ReceivingConferenceSection task={task} onConferenciaPendente={pending} /></QueryClientProvider>));
  const file = document.querySelector<HTMLInputElement>("#foto-conferencia-linha-nova")!;
  expect(document.querySelector("#foto-conferencia-linha-existente")).toBeNull();
  expect(document.querySelector('img[alt="Foto de Caneta"]')?.getAttribute("src")).toBe(task.items[1].photo_url);
  Object.defineProperty(file, "files", {value: [new File(["png"], "caderno.png", {type:"image/png"})], configurable:true});
  await act(async () => { file.dispatchEvent(new Event("change", {bubbles:true})); });
  expect(estado.envios[0]).toMatchObject({codigo:"linha-nova", cliente:"DEMO"});
  await soltar(0);
  await esperar(() => !!document.querySelector('img[alt="Foto de Caderno"]'), "a foto do produto na linha");
  expect(pending).toHaveBeenLastCalledWith(true);
  const botao = Array.from(document.querySelectorAll("button")).find(x => x.textContent?.includes("Salvar conferência"))!;
  await act(async () => botao.click());
  await esperar(() => estado.gravadas.length > 0, "a conferência salva");
  expect(estado.gravadas[0].lines).toEqual([
    expect.objectContaining({inbound_item_id:"linha-nova", photo_storage_path:"produtos/caderno.png"}),
    expect.not.objectContaining({photo_storage_path:expect.anything()}),
  ]);
  expect(JSON.stringify(estado.gravadas[0])).not.toContain("https://");
});
