// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { EDICAO_DA_DEMO_CERRADO, EDICAO_ENVIADA_SO_COLETA } from "@/test/edicao-da-demo-cerrado";
import { botaoPeloRotulo, depoisDoToqueDuplo } from "@/test/botoes";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { ClienteEventoEdicao } from "./evento-formulario";

const estado = vi.hoisted(() => ({
  edicao: null as EdicaoView | null, erro: false,
  cancelar: vi.fn(), toast: vi.fn(),
  documento: vi.fn(), colecao: vi.fn(), arquivos: vi.fn(),
}));
vi.mock("@/lib/eventos/use-eventos", () => ({
  useEdicaoDoEvento: (id: string | null) => {
    estado.documento(id);
    return { edicao: estado.erro ? undefined : estado.edicao, erro: estado.erro, falta: estado.erro ? "servidor" : null, tentando: false, tentar() {}, lidaEm: null };
  },
}));
vi.mock("@/lib/wms/eventos", () => ({ cancelarEdicao: estado.cancelar }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: estado.toast }) }));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { publicMetadata: { customer_code: "BTG", role: "cliente" } } }) }));
vi.mock("@/lib/portal/leitura-do-portal", () => ({ useLeituraDoPortal: (chave: string | null) => {
  estado.colecao(chave);
  return { itens: chave && estado.edicao ? [estado.edicao] : [], erro: false, tentando: false, falta: null, lidaEm: null, tentar() {} };
} }));
vi.mock("@/features/eventos/arquivos-do-portal", () => ({ useConteudoDaEdicaoRegistrada: (edicao: EdicaoView | null, codigo: string | null) => {
  estado.arquivos(edicao, codigo);
  return {};
} }));

let root: Root;
let container: HTMLElement;
let rota: ReturnType<typeof memoryLocation>;
async function montar(edicao: EdicaoView | null, id = edicao?.id ?? EDICAO_DA_DEMO_CERRADO.id) {
  estado.edicao = edicao;
  rota = memoryLocation({ path: `/portal/eventos/edicao?id=${encodeURIComponent(id)}`, record: true });
  await act(async () => root.render(<Router hook={rota.hook} searchHook={rota.searchHook}><ClienteEventoEdicao /></Router>));
}
async function tocar(botao: Element | undefined | null) {
  if (!botao) throw new Error("Botão ausente");
  await act(async () => (botao as HTMLElement).click());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.erro = false;
  estado.cancelar.mockReset();
  estado.toast.mockReset();
  estado.documento.mockClear();
  estado.colecao.mockClear();
  estado.arquivos.mockClear();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("a rota do portal com a edição registrada", () => {
  it("a edição enviada cancela pela callable, mostra a recusa no diálogo e repete a chave", async () => {
    let concluir!: () => void;
    estado.cancelar.mockRejectedValueOnce(new Error("O servidor não confirmou.")).mockImplementationOnce(() => new Promise<void>((resolve) => { concluir = resolve; }));
    await montar(EDICAO_ENVIADA_SO_COLETA);
    expect(container.textContent).toContain("O que aconteceu");
    await tocar(botaoPeloRotulo(container, "Cancelar"));
    const dialogo = () => document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(botaoPeloRotulo(dialogo(), "Voltar")).toBeDefined();
    await tocar(botaoPeloRotulo(dialogo(), "Cancelar edição"));
    expect(dialogo().querySelector('[role="alert"]')?.textContent).toBe("O servidor não confirmou.");
    const restaurar = depoisDoToqueDuplo();
    try {
      await tocar(botaoPeloRotulo(dialogo(), "Cancelar edição"));
    } finally {
      restaurar();
    }
    const primeira = estado.cancelar.mock.calls[0]?.[0];
    expect(primeira).toEqual({ id: EDICAO_ENVIADA_SO_COLETA.id, idempotency_key: expect.any(String) });
    expect(estado.cancelar.mock.calls[1]?.[0]).toEqual(primeira);
    await act(async () => dialogo().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialogo()).not.toBeNull();
    await act(async () => concluir());
    expect(estado.toast).toHaveBeenCalledWith({ title: "Edição cancelada" });
    expect(dialogo()).toBeNull();
  });

  it("o filtro de diferenças e o diálogo com a lista completa mostram os itens corretos", async () => {
    await montar(EDICAO_DA_DEMO_CERRADO);
    await tocar(botaoPeloRotulo(container, "Ver os 10 itens"));
    const dialogo = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialogo.querySelectorAll("tbody tr")).toHaveLength(10);
    await tocar(botaoPeloRotulo(dialogo, "Com diferença · 4"));
    expect(dialogo.querySelectorAll("tbody tr")).toHaveLength(4);
  });

  it("pagina 30 linhas e busca pelo código além da primeira página", async () => {
    const base = EDICAO_DA_DEMO_CERRADO.itens[0]!;
    const itens = Array.from({ length: 35 }, (_, posicao) => ({
      ...base, sku_code: `sku_${posicao}`, client_item_code: `COD-${posicao}`,
    }));
    await montar({ ...EDICAO_DA_DEMO_CERRADO, itens, itens_total: itens.length });
    await tocar(botaoPeloRotulo(container, "Ver os 35 itens"));
    const dialogo = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialogo.querySelectorAll("tbody tr")).toHaveLength(30);
    await tocar(botaoPeloRotulo(dialogo, "Ver mais 30"));
    expect(dialogo.querySelectorAll("tbody tr")).toHaveLength(35);
    const busca = dialogo.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(busca, "cod-34");
      busca.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(dialogo.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(dialogo.querySelector("tbody")?.textContent).toContain("COD-34");
  });

  it("um documento de outro cliente em memória não abre a edição nem suas leituras relacionadas", async () => {
    await montar({ ...EDICAO_DA_DEMO_CERRADO, customer_code: "OUTRO" });
    expect(container.textContent).toContain("Edição não encontrada");
    expect(container.textContent).not.toContain(EDICAO_DA_DEMO_CERRADO.event_name);
    expect(estado.colecao).toHaveBeenLastCalledWith(null);
    expect(estado.arquivos).toHaveBeenLastCalledWith(null, "BTG");
  });

  it("null volta à lista; acesso recusado preserva a falha sem conteúdo da edição", async () => {
    await montar(null);
    expect(rota.history.at(-1)).toBe("/portal/eventos");
    estado.erro = true;
    await montar(null);
    expect(container.textContent).toContain("Não foi possível carregar a edição.");
    expect(container.textContent).not.toContain("O que aconteceu");
  });

  it("um ID com barra volta à lista sem consultar o documento", async () => {
    await montar(null, "edicao/filha");
    expect(rota.history.at(-1)).toBe("/portal/eventos");
    expect(estado.documento).not.toHaveBeenCalled();
  });
});
