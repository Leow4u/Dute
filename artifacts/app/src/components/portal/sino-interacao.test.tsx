// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";

const estado = vi.hoisted(() => ({
  acesso: {
    enabled: true, managed: false, loading: false, error: null as Error | null,
    accessKey: "uid_cliente:store", stocks: [{ id: "store", name: "STORE" }], select: vi.fn(),
  },
  consultaDireta: vi.fn(),
  buscar: vi.fn(),
  documentos: [] as Array<Record<string, unknown>>,
  marcar: vi.fn(async () => ({ lidos_ate: "2026-11-04T12:00:00.000Z" })),
}));

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "uid_cliente", publicMetadata: { role: "cliente", customer_code: "ITAU" } } }),
}));
vi.mock("@/lib/portal/stock-context", () => ({ usePortalStock: () => estado.acesso }));
vi.mock("firebase/firestore", async (importOriginal) => ({
  ...await importOriginal<typeof import("firebase/firestore")>(),
  collection: estado.consultaDireta,
}));
vi.mock("@/lib/operacao/leitura", () => ({
  useDocumento: () => ({ item: null, erro: false }),
}));
vi.mock("@/lib/operacao/api", () => ({ chamarOperacao: estado.marcar }));
vi.mock("@/lib/somente-armazenagem", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/somente-armazenagem")>(), SOMENTE_ARMAZENAGEM: true,
}));

import { SinoDoPortal } from "./sino";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cliente: QueryClient;
let raiz: Root;
let container: HTMLDivElement;

beforeEach(() => {
  cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  Object.assign(estado.acesso, { enabled: true, managed: false, loading: false, error: null, accessKey: "uid_cliente:store", stocks: [{ id: "store", name: "STORE" }] });
  estado.consultaDireta.mockClear();
  estado.acesso.select.mockClear();
  estado.buscar.mockReset();
  vi.stubGlobal("fetch", estado.buscar);
  estado.documentos = [];
  estado.buscar.mockImplementation(async () => ({
    ok: true,
    json: async () => ({
      notifications: estado.documentos.map((dados, i) => ({ ...dados, id: `ntf_${i}` })),
    }),
  }));
  estado.marcar.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(async () => {
  await act(async () => raiz.unmount());
  cliente.clear();
  vi.unstubAllGlobals();
  container.remove();
});

async function montar() {
  await act(async () => raiz.render(<QueryClientProvider client={cliente}><Router ssrPath="/portal"><SinoDoPortal /></Router></QueryClientProvider>));
}

describe("o sino no portal de armazenagem", () => {
  it("conta e mostra apenas avisos visíveis e marca a leitura pela callable existente", async () => {
    estado.documentos = [
      { modelo: "os_concluida", titulo: "OS concluída", link: "/portal/servicos?os=10050-01" },
      { modelo: "pedido_do_portal", titulo: "Solicitação recebida", link: "/portal/servicos" },
      { modelo: "estoque_disponivel", stock_id: "store", titulo: "Produtos disponíveis em estoque", link: "/portal/estoque" },
      { modelo: "estoque_parado", stock_id: "store", titulo: "Itens parados", link: "/portal/estoque" },
      { modelo: "nf_emitida", titulo: "NF emitida", link: "/portal/faturas" },
      { modelo: "estoque_disponivel", stock_id: "store", titulo: "Link de serviço pausado", link: "/portal/servicos/comprovante?os=10050-01" },
    ];
    await montar();
    const botao = container.querySelector("button")!;
    await vi.waitFor(() => expect(botao.getAttribute("aria-label")).toBe("Avisos: 3 novos"));
    expect(estado.marcar).not.toHaveBeenCalled();
    await act(async () => botao.click());
    const links = [...document.querySelectorAll('[role="dialog"] li a')];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/portal/estoque", "/portal/estoque", "/portal/faturas"]);
    expect(links.map((link) => link.textContent)).toEqual([
      expect.stringContaining("Produtos disponíveis em estoque"), expect.stringContaining("Itens parados"), expect.stringContaining("NF emitida"),
    ]);
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/OS concluída|Solicitação recebida|Link de serviço pausado/);
    expect(estado.marcar).toHaveBeenCalledExactlyOnceWith("markNotificationsRead", {});
  });

  it("avisos ocultos não acendem o contador nem provocam gravação de leitura", async () => {
    estado.documentos = [{ modelo: "os_agendada", titulo: "OS agendada", link: "/portal/servicos?os=10050-01" }];
    await montar();
    const botao = container.querySelector("button")!;
    expect(botao.getAttribute("aria-label")).toBe("Avisos");
    await act(async () => botao.click());
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Nenhum aviso."));
    expect(estado.marcar).not.toHaveBeenCalled();
  });

  it("consulta os avisos de todos os estoques liberados e abre o estoque indicado no aviso", async () => {
    Object.assign(estado.acesso, {
      managed: true, accessKey: "uid_cliente:store:institucional",
      stocks: [...estado.acesso.stocks, { id: "institucional", name: "INSTITUCIONAL" }],
    });
    estado.buscar.mockResolvedValue({ ok: true, json: async () => ({ notifications: [
      { id: "n1", modelo: "estoque_disponivel", titulo: "Mercadoria institucional", stock_id: "institucional", link: "/portal/estoque" },
      { id: "n2", modelo: "estoque_parado", titulo: "Estoque de outro acesso", stock_id: "eventos", link: "/portal/estoque" },
      { id: "n3", modelo: "estoque_parado", titulo: "Estoque indefinido", link: "/portal/estoque" },
      { id: "n4", modelo: "nf_emitida", titulo: "Fatura", link: "/portal/faturas" },
    ] }) });
    await montar();
    const botao = container.querySelector("button")!;
    await vi.waitFor(() => expect(botao.getAttribute("aria-label")).toBe("Avisos: 2 novos"));
    expect(estado.buscar).toHaveBeenCalledExactlyOnceWith("/api/client/stock-data", expect.objectContaining({
      method: "POST", body: JSON.stringify({ view: "notifications" }),
    }));
    expect(estado.consultaDireta).not.toHaveBeenCalled();
    await act(async () => botao.click());
    const links = [...document.querySelectorAll<HTMLAnchorElement>('[role="dialog"] li a')];
    expect(links.map(link => link.textContent)).toEqual([
      expect.stringContaining("Mercadoria institucional"), expect.stringContaining("Fatura"),
    ]);
    await act(async () => links[0].click());
    expect(estado.acesso.select).toHaveBeenCalledExactlyOnceWith("institucional");

    Object.assign(estado.acesso, { accessKey: "uid_cliente:nenhum", stocks: [] });
    await montar();
    await vi.waitFor(() => expect(botao.getAttribute("aria-label")).toBe("Avisos: 1 novo"));
    expect(estado.buscar).toHaveBeenCalledTimes(2);
    await act(async () => botao.click());
    expect(document.querySelector('[role="dialog"] ul')?.textContent).toContain("Fatura");
    expect(document.querySelector('[role="dialog"] ul')?.textContent).not.toContain("Mercadoria");
  });

  it("consulta os avisos autorizados de uma conta sem WMS e mostra apenas os avisos de seus módulos", async () => {
    Object.assign(estado.acesso, { enabled: false, stocks: [], accessKey: "uid_cliente:sem-wms" });
    estado.documentos = [
      { modelo: "nf_emitida", titulo: "Fatura emitida", link: "/portal/faturas" },
      { modelo: "estoque_disponivel", stock_id: "store", titulo: "Aviso do armazém", link: "/portal/estoque" },
    ];
    await montar();
    expect(estado.buscar).toHaveBeenCalledExactlyOnceWith("/api/client/stock-data", expect.objectContaining({
      method: "POST", body: JSON.stringify({ view: "notifications" }),
    }));
    expect(estado.consultaDireta).not.toHaveBeenCalled();
    const botao = container.querySelector("button")!;
    await vi.waitFor(() => expect(botao.getAttribute("aria-label")).toBe("Avisos: 1 novo"));
    await act(async () => botao.click());
    expect(document.querySelector('[role="dialog"] ul')?.textContent).toContain("Fatura emitida");
    expect(document.querySelector('[role="dialog"] ul')?.textContent).not.toContain("Aviso do armazém");
  });

  it("aguarda uma resposta válida dos acessos antes de consultar qualquer aviso", async () => {
    estado.acesso.loading = true;
    await montar();
    Object.assign(estado.acesso, { loading: false, error: new Error("Acesso indisponível") });
    await montar();
    expect(estado.consultaDireta).not.toHaveBeenCalled();
    expect(estado.buscar).not.toHaveBeenCalled();
  });
});
