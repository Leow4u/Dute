// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: { currentUser: null as { email?: string; emailVerified?: boolean; getIdToken: ReturnType<typeof vi.fn> } | null },
  sessionUser: null as unknown,
  perfil: null as unknown,
  lookup: vi.fn(),
  aceitar: vi.fn(),
  pedir: vi.fn(),
  callable: vi.fn(),
  location: vi.fn(),
  entrarComLink: vi.fn(),
  entrarComSenha: vi.fn(),
  sair: vi.fn(),
  ehLink: vi.fn(),
  novoLink: vi.fn(),
}));

vi.mock("firebase/auth", () => ({
  isSignInWithEmailLink: mocks.ehLink,
  signInWithEmailLink: mocks.entrarComLink,
  signInWithEmailAndPassword: mocks.entrarComSenha,
  signOut: mocks.sair,
}));
vi.mock("firebase/functions", () => ({ httpsCallable: mocks.callable }));
vi.mock("@/lib/firebase", () => ({ firebaseAuth: mocks.auth, firebaseApp: {}, firebaseConfigError: null }));
vi.mock("@/lib/firebase-functions", () => ({ functionsDoApp: () => ({}) }));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: mocks.perfil, firebaseUser: mocks.sessionUser, isLoaded: true }),
}));
vi.mock("wouter", () => ({ useLocation: () => ["/convite", mocks.location] }));

import ConvitePage from "./convite";

const TOKEN = "a".repeat(32);
let container: HTMLDivElement;
let root: Root;
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

async function montar() {
  await act(async () => root.render(<ConvitePage />));
}
async function clicar(texto: string) {
  const button = [...container.querySelectorAll("button")].find((node) => node.textContent?.includes(texto));
  expect(button, texto).toBeTruthy();
  await act(async () => button!.click());
}
function preencher(id: string, valor: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, valor);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.auth.currentUser = null;
  mocks.sessionUser = null;
  mocks.perfil = null;
  mocks.ehLink.mockReturnValue(true);
  mocks.lookup.mockResolvedValue({
    data: { nome: "Maria Exemplo", email: "maria@demo.test", role: "cliente", customer_name: "DEMO-BTG", status: "pending", expires_at: "2099-01-01T00:00:00.000Z" },
  });
  mocks.aceitar.mockResolvedValue({ data: { ok: true, role: "cliente" } });
  mocks.pedir.mockResolvedValue({ data: { ok: true } });
  mocks.entrarComLink.mockImplementation(async () => {
    mocks.auth.currentUser = { email: "maria@demo.test", emailVerified: true, getIdToken: vi.fn().mockResolvedValue("t") };
    mocks.sessionUser = mocks.auth.currentUser;
  });
  mocks.entrarComSenha.mockResolvedValue({ user: { email: "maria@demo.test" } });
  mocks.novoLink.mockResolvedValue({ data: { ok: true } });
  mocks.sair.mockResolvedValue(undefined);
  mocks.callable.mockImplementation((_functions, name) => {
    if (name === "lookupInvite") return mocks.lookup;
    if (name === "acceptInvite") return mocks.aceitar;
    if (name === "requestInviteRenewal") return mocks.pedir;
    if (name === "sendInviteAccessLink") return mocks.novoLink;
    throw new Error(`Callable inesperada: ${name}`);
  });
  window.history.replaceState({}, "", `/convite?invite=${TOKEN}&mode=signIn&oobCode=teste`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState({}, "", "/");
});

describe("link mágico do convite", () => {
  it("sem o e-mail no navegador, pede a confirmação e segue para a senha", async () => {
    await montar();
    expect(container.textContent).toContain("Confirme seu e-mail para continuar");
    expect(mocks.entrarComLink).not.toHaveBeenCalled();
    await act(async () => preencher("convite-confirmar-email", "maria@demo.test"));
    await clicar("Continuar para criar senha");
    expect(mocks.entrarComLink).toHaveBeenCalledWith(mocks.auth, "maria@demo.test", expect.stringContaining("oobCode=teste"));
    expect(container.textContent).toContain("Bem-vindo(a), Maria");
    expect(container.textContent).toContain("E-mail verificado pelo convite");
  });

  it("recusa e-mail diferente do convite e não chama o Firebase", async () => {
    await montar();
    await act(async () => preencher("convite-confirmar-email", "outra@demo.test"));
    await clicar("Continuar para criar senha");
    expect(mocks.entrarComLink).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Este não é o e-mail do convite.");
  });

  it("com o e-mail guardado, entra direto na senha e salva com a política", async () => {
    localStorage.setItem("dute.emailDoConvite", "maria@demo.test");
    await montar();
    expect(container.textContent).toContain("Bem-vindo(a), Maria");
    await act(async () => {
      preencher("convite-senha", "fraca");
      preencher("convite-confirmacao", "fraca");
    });
    expect(container.textContent).toContain("O botão libera quando todos os itens ficarem verdes.");
    await act(async () => {
      preencher("convite-senha", "Exemplo2026");
      preencher("convite-confirmacao", "Exemplo2026");
    });
    await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(mocks.aceitar).toHaveBeenCalledWith({ token: TOKEN, nome: "Maria Exemplo", senha: "Exemplo2026" });
    expect(mocks.entrarComSenha).toHaveBeenCalledWith(mocks.auth, "maria@demo.test", "Exemplo2026");
    expect(mocks.aceitar.mock.invocationCallOrder[0]).toBeLessThan(mocks.entrarComSenha.mock.invocationCallOrder[0] ?? 0);
    expect(container.textContent).toContain("Tudo pronto, Maria!");
    expect(container.textContent).toContain("Ir para o portal DEMO-BTG");
  });

  it("convite vencido oferece pedir outro, uma vez", async () => {
    mocks.ehLink.mockReturnValue(false);
    mocks.lookup.mockResolvedValue({
      data: { email: "maria@demo.test", role: "cliente", customer_name: "DEMO-BTG", status: "expired", expires_at: "2026-12-15T21:10:00.000Z" },
    });
    await montar();
    expect(container.textContent).toContain("Este convite expirou ou já foi usado");
    await clicar("Pedir novo convite");
    expect(mocks.pedir).toHaveBeenCalledWith({ token: TOKEN });
    expect(container.textContent).toContain("Avisamos a Dutelog.");
  });

  it.each(["auth/expired-action-code", "auth/invalid-action-code"])(
    "código %s, com o convite ainda válido, pede outro link do mesmo acesso",
    async (codigo) => {
    mocks.entrarComLink.mockRejectedValue(Object.assign(new Error("gasto"), { code: codigo }));
    localStorage.setItem("dute.emailDoConvite", "maria@demo.test");
    await montar();
    expect(container.textContent).toContain("Este link de acesso já não abre");
    expect(container.textContent).toContain("Enviar novo link de acesso");
    expect(container.textContent).not.toContain("Pedir novo convite");
    await clicar("Enviar novo link de acesso");
    expect(mocks.novoLink).toHaveBeenCalledWith({ token: TOKEN });
    expect(container.textContent).toContain("Enviamos um novo link para maria@demo.test");
    },
  );

  it("outra conta pede para sair antes do link", async () => {
    mocks.perfil = { primaryEmailAddress: { emailAddress: "admin@dutelog.com.br" } };
    mocks.sessionUser = { email: "admin@dutelog.com.br", emailVerified: true };
    await montar();
    expect(container.textContent).toContain("Você já está conectado");
    expect(mocks.entrarComLink).not.toHaveBeenCalled();
    await clicar("Sair e continuar com o convite");
    expect(mocks.sair).toHaveBeenCalled();
  });
});
