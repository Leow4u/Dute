// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Anunciador } from "@/lib/carregando/anunciador";
import { CARREGANDO } from "@/lib/carregando/tempo";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosForaDaLista } from "@/test/textos";

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as unknown },
  lookup: vi.fn(),
  callable: vi.fn(),
  location: vi.fn(),
  ehLink: vi.fn(() => false),
}));

vi.mock("firebase/auth", () => ({
  isSignInWithEmailLink: mocks.ehLink,
  signInWithEmailLink: vi.fn(),
  updatePassword: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.callable }));
vi.mock("@/lib/firebase", () => ({ firebaseAuth: mocks.auth, firebaseApp: {}, firebaseConfigError: null }));
vi.mock("@/lib/firebase-functions", () => ({ functionsDoApp: () => ({}) }));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: null, firebaseUser: null, isLoaded: true }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/convite", mocks.location] }));

import ConvitePage, { ConviteView, type AcoesDoConvite, type TelaDoConvite } from "./convite";

const TOKEN = "b".repeat(32);
const RODAPE = /^© \d{4} Dutelog Soluções Logísticas$/;
const LIDO = { data: { nome: "Ana", email: "ana@example.com", role: "cliente", status: "pending", expires_at: "2099-01-01T00:00:00.000Z" } };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  mocks.auth.currentUser = null;
  mocks.ehLink.mockReturnValue(false);
  mocks.lookup.mockReset().mockResolvedValue(LIDO);
  mocks.callable.mockReset().mockImplementation((_functions, name) => {
    if (name === "lookupInvite") return mocks.lookup;
    throw new Error(`Callable inesperada: ${name}`);
  });
  window.history.replaceState({}, "", `/convite?invite=${TOKEN}`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  window.history.replaceState({}, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function passar(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

async function montar(no = <ConvitePage />) {
  await act(async () =>
    root.render(
      <>
        {no}
        <Anunciador />
      </>,
    ),
  );
}

const botao = (texto: string) =>
  [...container.querySelectorAll("button")].find(
    (node) => (node.querySelector(".botao-acao-camada[data-atual]")?.textContent ?? node.textContent)?.trim() === texto,
  );

const titulo = () => container.querySelector("h1")!;
const capa = () => container.querySelector(".auth-cover")!.outerHTML;

async function axe(html: string) {
  vi.useRealTimers();
  const violacoes = await violacoesDeAcessibilidade(html);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  return violacoes;
}

describe("o convite que ainda lê", () => {
  it("aos 300 ms, a caixa e o gerúndio; aos 10 s, a demora com Tentar de novo, que lê o convite de novo; o foco vai ao título", async () => {
    mocks.lookup.mockReset().mockImplementationOnce(() => new Promise(() => undefined)).mockResolvedValue(LIDO);
    await montar();
    expect(container.textContent).not.toContain("Conferindo seu convite");
    await passar(CARREGANDO.atrasoMs);
    expect(textosForaDaLista(capa(), ["Validando convite", "Conferindo seu convite…", RODAPE])).toEqual([]);
    await passar(CARREGANDO.demoraMs - CARREGANDO.atrasoMs);
    const html = capa();
    expect(textosForaDaLista(html, ["Validando convite", "Conferindo seu convite…", "Demorando mais que o normal", "Tentar de novo", RODAPE])).toEqual([]);
    expect(await axe(html)).toEqual([]);

    const tentar = botao("Tentar de novo")!;
    tentar.focus();
    await act(async () => tentar.click());
    expect(mocks.lookup).toHaveBeenCalledTimes(2);
    expect(titulo().textContent).toBe("Abra o link do e-mail");
    expect(document.activeElement).toBe(titulo());
  });

  it("aos 70 s, Sem resposta do servidor. com Tentar de novo", async () => {
    mocks.lookup.mockReset().mockImplementation(() => new Promise(() => undefined));
    await montar();
    await passar(CARREGANDO.desisteMs);
    const html = capa();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Sem resposta do servidor.");
    expect(textosForaDaLista(html, ["Validando convite", "Sem resposta do servidor.", "Tentar de novo", RODAPE])).toEqual([]);
    expect(await axe(html)).toEqual([]);
    await act(async () => botao("Tentar de novo")!.click());
    expect(mocks.lookup).toHaveBeenCalledTimes(2);
  });
});

describe("a troca de tela do convite", () => {
  const CONVITE = { token: TOKEN, email: "ana@example.com", nome: "Ana", role: "cliente" as const, cliente: "DEMO-BTG" };
  const NADA = () => undefined;
  const ACOES: AcoesDoConvite = {
    lerDeNovo: NADA, senha: NADA, confirmacao: NADA, mostrar: NADA, mostrarConfirmacao: NADA, salvar: NADA,
    email: NADA, confirmarEmail: NADA, pedir: NADA, enviarLink: NADA, sairDaOutraConta: NADA, voltarAoLogin: NADA, voltarAoSistema: NADA, ir: NADA,
  };
  const tela = (estado: TelaDoConvite) => <ConviteView estado={estado} erro={null} ocupado={false} acoes={ACOES} />;

  it("sair da outra conta devolve o foco ao título da senha", async () => {
    await montar(tela({ tela: "outra_conta", email: "joao@dutelog.com.br" }));
    botao("Sair e continuar com o convite")!.focus();
    await montar(tela({ tela: "senha", convite: CONVITE, senha: "", confirmacao: "", mostrar: false, mostrarConfirmacao: false, tentativa: false }));
    expect(titulo().textContent).toBe("Bem-vindo(a), Ana");
    expect(document.activeElement).toBe(titulo());
  });

  it("sem o foco na tela que saiu, ninguém o move", async () => {
    await montar(tela({ tela: "confirmar_email", convite: CONVITE, email: "" }));
    await montar(tela({ tela: "sucesso", convite: CONVITE }));
    expect(document.activeElement).toBe(document.body);
  });
});
