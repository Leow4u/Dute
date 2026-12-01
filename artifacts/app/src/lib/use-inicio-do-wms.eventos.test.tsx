// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * O "Evento para confirmar" no Início da Armazenagem, com as leituras de
 * verdade (`useInicioDoWms`; eventos, parte 7): com a liberação, quem confirma
 * a edição (owner, admin e interno) lê as edições enviadas, que entram no
 * carregando, no "Tentar de novo" e no aviso das fontes ("eventos"); a falha
 * delas não vira o aviso de sem conexão, que é o das leituras de /api/*. O
 * fetch responde a lista vazia. Dados sintéticos.
 */

const { lerEdicoes } = vi.hoisted(() => ({ lerEdicoes: vi.fn() }));

vi.mock("./liberacao", async (original) => ({ ...(await original<typeof import("./liberacao")>()), EVENTOS_LIBERADO: true }));
vi.mock("./eventos/agenda", async (original) => ({ ...(await original<typeof import("./eventos/agenda")>()), edicoesEnviadas: lerEdicoes }));

import { SemConexao } from "./conexao";
import type { HomeEventEdition } from "./eventos/agenda";
import { useInicioDoWms, type InicioDoWms } from "./use-inicio-do-wms";

const EDICAO: HomeEventEdition = { id: "ced_1", event_name: "B2B Conference Necton", label: "2027", customer_code: "BTG", status: "enviado" };

let raiz: Root | null = null;
let container: HTMLDivElement;
let visto: InicioDoWms[] = [];
let solicitacoes: unknown[] = [];

function Inicio({ papel }: { papel: string }) {
  visto.push(useInicioDoWms(papel as never));
  return null;
}

const ultimo = () => visto[visto.length - 1]!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  visto = [];
  solicitacoes = [];
  lerEdicoes.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL) => {
      const url = new URL(String(entrada), window.location.origin);
      const items = url.pathname === "/api/customer-requests" ? solicitacoes : [];
      return new Response(JSON.stringify({ items }), { status: 200 });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container.remove();
  vi.unstubAllGlobals();
});

async function montar(papel: string) {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    raiz!.render(
      <QueryClientProvider client={cliente}>
        <Inicio papel={papel} />
      </QueryClientProvider>,
    );
  });
}

async function esperar(condicao: () => boolean, oQue: string) {
  for (let volta = 0; volta < 100; volta += 1) {
    if (visto.length && condicao()) return;
    await act(async () => new Promise((pronto) => setTimeout(pronto, 10)));
  }
  throw new Error(`Não aconteceu: ${oQue}`);
}

describe("o evento para confirmar no Início da Armazenagem", () => {
  it("o admin com uma edição enviada tem o item event-editions; a leitura entra no carregando e no Tentar de novo", async () => {
    solicitacoes = [{ id: "q1", status: "open", title: "Retirada 40 un" }];
    let responder: (edicoes: HomeEventEdition[]) => void = () => undefined;
    lerEdicoes.mockImplementationOnce(() => new Promise<HomeEventEdition[]>((pronto) => (responder = pronto)));
    await montar("admin");
    // O armazém e as solicitações chegaram; as edições ainda não: o Início continua carregando.
    await esperar(() => ultimo().armazemLido && ultimo().items.some((item) => item.id === "triage"), "o armazém e as solicitações chegarem");
    expect(lerEdicoes).toHaveBeenCalledTimes(1);
    expect(ultimo().carregando).toBe(true);
    expect(ultimo().relendo).toBe(true);
    await act(async () => responder([EDICAO]));
    await esperar(() => !ultimo().carregando, "as edições chegarem");
    expect(ultimo().relendo).toBe(false);
    expect(ultimo().items.map((item) => item.id)).toEqual(["triage", "event-editions"]);
    expect(ultimo().items[1]).toEqual({ id: "event-editions", tone: "attention", title: "1 evento para confirmar", detail: "B2B Conference Necton · BTG", href: "/eventos", actionLabel: "Confirmar" });
    expect(ultimo().falhas).toEqual([]);
    lerEdicoes.mockResolvedValue([EDICAO]);
    await act(async () => ultimo().reler());
    expect(lerEdicoes).toHaveBeenCalledTimes(2);
  });

  it("com a leitura recusada, falhas contém 'eventos', e semConexao não muda", async () => {
    lerEdicoes.mockRejectedValue(new SemConexao());
    await montar("admin");
    await esperar(() => !ultimo().carregando && ultimo().falhas.includes("eventos"), "a falha das edições");
    expect(ultimo().falhas).toEqual(["eventos"]);
    expect(ultimo().semConexao).toBeNull();
    expect(ultimo().falhaSoNaReleitura).toBe(false);
    expect(ultimo().items.map((item) => item.id)).not.toContain("event-editions");
  });

  it("o wms e o suporte não chamam edicoesEnviadas", async () => {
    for (const papel of ["wms", "suporte"]) {
      // Cada papel no Início dele, do zero.
      act(() => raiz!.unmount());
      raiz = createRoot(container);
      visto = [];
      await montar(papel);
      await esperar(() => ultimo().armazemLido && !ultimo().carregando, `o Início do ${papel} chegar`);
      expect(lerEdicoes, papel).not.toHaveBeenCalled();
      expect(ultimo().falhas, papel).toEqual([]);
      expect(ultimo().items.map((item) => item.id), papel).not.toContain("event-editions");
    }
  });
});
