// @vitest-environment jsdom
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * As leituras ao vivo do portal com a nova tentativa (carregamento v2, parte
 * 13f): Minhas OS, as NFs, as solicitações, o sino e o comprovante
 * (`useLeituraDoPortal`, `useDocumentoDoPortal`), e as imagens do comprovante
 * (`useUrlsDasFotosComEstado`). A falha fica na tela durante a nova tentativa,
 * com o "tentando", até ela responder: o aviso não sai com o foco nele nem a
 * seção volta a "carregando". O Firestore e o Storage são simulados.
 */

const assinaturas = vi.hoisted(() => [] as Array<{ proximo: (instantaneo: unknown) => void; erro: (erro: unknown) => void; ativa: boolean }>);
const enderecos = vi.hoisted(() => [] as Array<{ caminho: string; resolver: (url: string) => void; rejeitar: (erro: unknown) => void }>);

const acesso = vi.hoisted(() => ({ uid: "uid-operacao", customer: "TESTE", key: "acesso-operacao" }));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: acesso.uid, publicMetadata: { role: "cliente", customer_code: acesso.customer } } }),
}));
vi.mock("@/lib/portal/stock-context", () => ({
  usePortalStock: () => ({ accessKey: acesso.key, loading: false, error: null }),
}));
vi.mock("@/lib/firebase", async (original) => ({ ...(await original<object>()), firestore: {}, firebaseStorage: {} }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<object>()),
  collection: (...partes: unknown[]) => partes,
  doc: vi.fn((...partes: unknown[]) => partes),
  // A escuta pede as mudanças de metadados (as opções antes do próximo, desde a parte 13i).
  onSnapshot: (_alvo: unknown, ...resto: unknown[]) => {
    const [proximo, erro] = (typeof resto[0] === "function" ? resto : resto.slice(1)) as [(instantaneo: unknown) => void, (erro: unknown) => void];
    const assinatura = { proximo, erro, ativa: true };
    assinaturas.push(assinatura);
    return () => {
      assinatura.ativa = false;
    };
  },
}));
vi.mock("firebase/storage", async (original) => ({
  ...(await original<object>()),
  ref: (_storage: unknown, caminho: string) => caminho,
  getDownloadURL: (caminho: string) =>
    new Promise<string>((resolver, rejeitar) => {
      enderecos.push({ caminho, resolver, rejeitar });
    }),
}));

import { collection, doc } from "firebase/firestore";

import { useUrlsDasFotosComEstado, type UrlsDasFotos } from "@/lib/operacao/use-urls-das-fotos";

import { usePrevisaoDaOs } from "./use-servicos";
import { useDocumentoDoPortal, useLeituraDoPortal, type DocumentoDoPortal, type LeituraDoPortal } from "./leitura-do-portal";

let raiz: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  assinaturas.length = 0;
  enderecos.length = 0;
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

const lista = (ids: string[]) => ({ docs: ids.map((id) => ({ id, data: () => ({ id }) })) });
const documento = (id: string) => ({ id, exists: () => true, data: () => ({ id }) });
const ultima = () => assinaturas[assinaturas.length - 1]!;

describe("a leitura ao vivo do portal (useLeituraDoPortal)", () => {
  it("a falha fica durante a nova tentativa, com o tentando, até ela responder; a falha nova a mantém, o sucesso a tira", async () => {
    let leitura: LeituraDoPortal<string> | null = null;
    function Tela() {
      leitura = useLeituraDoPortal<string>("service_orders:ACME", (db) => collection(db as never, "service_orders") as never, (id) => id);
      return null;
    }
    await act(async () => raiz!.render(<Tela />));
    expect(leitura!).toMatchObject({ itens: null, erro: false, tentando: false });

    await act(async () => ultima().erro(new Error("permission-denied")));
    expect(leitura!).toMatchObject({ itens: null, erro: true, tentando: false });

    // A nova tentativa: a assinatura velha sai, e a falha fica, dizendo que tenta.
    const velha = ultima();
    await act(async () => leitura!.tentar());
    expect(velha.ativa).toBe(false);
    expect(assinaturas).toHaveLength(2);
    expect(leitura!).toMatchObject({ itens: null, erro: true, tentando: true });

    // Falhou de novo: a falha segue, sem o tentando.
    await act(async () => ultima().erro(new Error("unavailable")));
    expect(leitura!).toMatchObject({ itens: null, erro: true, tentando: false });

    await act(async () => leitura!.tentar());
    expect(leitura!).toMatchObject({ erro: true, tentando: true });
    await act(async () => ultima().proximo(lista(["10045-01"])));
    expect(leitura!).toMatchObject({ itens: ["10045-01"], erro: false, tentando: false });
  });

  it("sem a chave, nada é assinado e não há falha", async () => {
    let leitura: LeituraDoPortal<string> | null = null;
    function Tela() {
      leitura = useLeituraDoPortal<string>(null, (db) => collection(db as never, "x") as never, (id) => id);
      return null;
    }
    await act(async () => raiz!.render(<Tela />));
    expect(assinaturas).toHaveLength(0);
    expect(leitura!).toMatchObject({ itens: null, erro: false, tentando: false });
  });
});

describe("o documento ao vivo do portal (useDocumentoDoPortal)", () => {
  it("a falha fica durante a nova tentativa, com o tentando; o documento que chega a tira", async () => {
    let leitura: DocumentoDoPortal<string> | null = null;
    function Tela() {
      leitura = useDocumentoDoPortal<string>("service_orders/10045-01", (db) => doc(db as never, "service_orders", "10045-01") as never, (id) => id);
      return null;
    }
    await act(async () => raiz!.render(<Tela />));
    expect(leitura!).toMatchObject({ item: undefined, erro: false, tentando: false });
    await act(async () => ultima().erro(new Error("unavailable")));
    expect(leitura!).toMatchObject({ item: undefined, erro: true, tentando: false });
    await act(async () => leitura!.tentar());
    expect(leitura!).toMatchObject({ item: undefined, erro: true, tentando: true });
    await act(async () => ultima().erro(new Error("unavailable")));
    expect(leitura!).toMatchObject({ erro: true, tentando: false });
    await act(async () => leitura!.tentar());
    await act(async () => ultima().proximo(documento("10045-01")));
    expect(leitura!).toMatchObject({ item: "10045-01", erro: false, tentando: false });
  });
});

describe("o horário de chegada do portal", () => {
  it("consulta apenas a OS aberta no escopo do login e encerra a leitura ao fechar", async () => {
    const cliente = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const numero = "11111-01";
    const horario = "2027-01-02T15:30:00Z";
    const ficha = { numero, customer_code: "TESTE", demanda: "11111", edicao: 1, status: "em_execucao" };
    const buscar = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", buscar);
    const resposta = (customer: string, previsao: unknown) => Response.json({
      services: [{ ...ficha, customer_code: customer }], previsao,
    });
    function Tela({ aberta }: { aberta: boolean }) {
      const leitura = usePrevisaoDaOs(acesso.customer, aberta ? numero : null);
      return <output>{leitura.item}</output>;
    }
    async function montar(aberta: boolean) {
      await act(async () => raiz!.render(<QueryClientProvider client={cliente}><Tela aberta={aberta} /></QueryClientProvider>));
    }
    async function reler(customer: string, previsao: unknown) {
      buscar.mockResolvedValueOnce(resposta(customer, previsao));
      await act(async () => cliente.invalidateQueries({ queryKey: ["portal-servicos"] }));
    }

    await montar(false);
    expect(buscar).not.toHaveBeenCalled();
    buscar.mockResolvedValueOnce(resposta("TESTE", horario));
    await montar(true);
    expect(buscar).toHaveBeenCalledExactlyOnceWith("/api/client/stock-data", expect.objectContaining({
      method: "POST", body: JSON.stringify({ view: "service", numero }),
    }));
    await vi.waitFor(() => expect(container.textContent).toBe(horario));

    await reler("OUTRO", horario);
    await vi.waitFor(() => expect(container.textContent).toBe(""));
    await reler("TESTE", { latitude: 1, longitude: 2 });
    expect(container.textContent).toBe("");
    await reler("TESTE", horario);
    await vi.waitFor(() => expect(container.textContent).toBe(horario));

    buscar.mockResolvedValueOnce(new Response(null, { status: 403 }));
    acesso.key = "acesso-alterado";
    await montar(true);
    await vi.waitFor(() => expect(buscar).toHaveBeenCalledTimes(5));
    expect(container.textContent).toBe("");
    const signal = new Promise<AbortSignal>((resolve) => {
      buscar.mockImplementationOnce((_url, options) => {
        resolve(options!.signal!);
        return new Promise<Response>(() => {});
      });
    });
    void cliente.invalidateQueries({ queryKey: ["portal-servicos"] });
    const pendente = await signal;
    expect(pendente.aborted).toBe(false);
    await montar(false);
    expect(pendente.aborted).toBe(true);
    expect(container.textContent).toBe("");
    expect(assinaturas).toHaveLength(0);
    acesso.key = "acesso-operacao";
    cliente.clear();
  });
});

describe("as imagens do comprovante (useUrlsDasFotosComEstado)", () => {
  it("lendo até responder; a que não veio fica nos que falharam durante a nova tentativa, e a que veio fica na tela", async () => {
    let fotos: UrlsDasFotos | null = null;
    function Tela({ caminhos }: { caminhos: string[] }) {
      fotos = useUrlsDasFotosComEstado(caminhos);
      return null;
    }
    await act(async () => raiz!.render(<Tela caminhos={["os/assinatura.png", "os/foto.jpg"]} />));
    expect(fotos!).toMatchObject({ lendo: true, falharam: [], tentando: false });

    await act(async () => {
      enderecos.find((item) => item.caminho === "os/assinatura.png")!.resolver("https://exemplo.invalid/assinatura.png");
      enderecos.find((item) => item.caminho === "os/foto.jpg")!.rejeitar(new Error("storage/retry-limit-exceeded"));
    });
    expect(fotos!).toMatchObject({ lendo: false, falharam: ["os/foto.jpg"], tentando: false });
    expect(Object.keys(fotos!.urls)).toEqual(["os/assinatura.png"]);

    await act(async () => fotos!.tentar());
    expect(enderecos).toHaveLength(4);
    // Durante a nova tentativa: a falha fica, com o tentando, e a imagem que já veio continua na tela.
    expect(fotos!).toMatchObject({ lendo: false, falharam: ["os/foto.jpg"], tentando: true });
    expect(Object.keys(fotos!.urls)).toEqual(["os/assinatura.png"]);

    await act(async () => {
      for (const item of enderecos.slice(2)) item.resolver(`https://exemplo.invalid/${item.caminho}`);
    });
    expect(fotos!).toMatchObject({ lendo: false, falharam: [], tentando: false });
    expect(Object.keys(fotos!.urls).sort()).toEqual(["os/assinatura.png", "os/foto.jpg"]);
  });
});
