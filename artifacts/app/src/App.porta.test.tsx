// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";

import { CARREGANDO } from "@/lib/carregando/tempo";
import { resolveOperationProfile } from "@/lib/operations";
import { telaSobDemanda } from "@/lib/telas-no-aparelho";

const estado = vi.hoisted(() => ({
  usuario: {
    user: null as null | {
      uid: string;
      fullName: string;
      imageUrl: string;
      primaryEmailAddress: { emailAddress: string };
      publicMetadata: { role: "cliente"; customer_code: string };
    },
    isLoaded: false,
    firebaseUser: null,
    accessDenied: false,
  },
  operacao: { profile: null as ReturnType<typeof resolveOperationProfile> | null, isLoading: true },
}));

vi.mock("@/lib/firebase", () => ({
  firebaseAuth: null,
  firestore: null,
  firebaseApp: null,
  firebaseStorage: null,
  storageDoApp: async () => null,
}));
vi.mock("@/lib/auth", () => ({
  useAppUser: () => estado.usuario,
  useAppAuth: () => ({ signOut: async () => undefined }),
  AuthProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/operation-profile", () => ({
  useOperationProfile: () => estado.operacao,
  OPERATION_PROFILE_QUERY_KEY: "operation-profile",
}));

import { ProtectedRoute } from "@/App";

const carregarTela = vi.fn(async () => ({ default: () => <p>OS secretas</p> }));
const carregarLayout = vi.fn(async () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
const Tela = telaSobDemanda("pages/client/servicos", carregarTela);
const Layout = telaSobDemanda("components/layout/app-layout", carregarLayout);

const perfilSemOs = resolveOperationProfile(
  { customer_code: "ACME", name: "ACME", modules: ["wms"], operation_template: "uniformes" },
  "ACME",
);
const perfilComOs = resolveOperationProfile(
  { customer_code: "ACME", name: "ACME", modules: ["wms", "operacao"], operation_template: "uniformes" },
  "ACME",
);

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  carregarTela.mockClear();
  carregarLayout.mockClear();
  estado.usuario = { user: null, isLoaded: false, firebaseUser: null, accessDenied: false };
  estado.operacao = { profile: null, isLoading: true };
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container?.remove();
  container = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function passar(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function desenhar(memoria: ReturnType<typeof memoryLocation>) {
  act(() => {
    raiz!.render(
      <Router hook={memoria.hook}>
        <ProtectedRoute
          path="/portal/servicos"
          component={Tela}
          layout={Layout}
          appRoles={["cliente"]}
          profileRoles={["cliente"]}
        />
      </Router>,
    );
  });
}

describe("a porta da rota", () => {
  it("o esqueleto e o download começam sem esperar o perfil; cliente sem a OS volta ao início do portal", () => {
    const memoria = memoryLocation({ path: "/portal/servicos", record: true });
    desenhar(memoria);

    expect(carregarTela).toHaveBeenCalledTimes(1);
    expect(carregarLayout).toHaveBeenCalledTimes(1);
    expect(container!.textContent).not.toContain("OS secretas");

    passar(CARREGANDO.atrasoMs);
    expect(estado.operacao.isLoading).toBe(true);
    expect(container!.querySelector("[data-esqueleto]")).not.toBeNull();
    expect(container!.textContent).toContain("Abrindo Minhas OS");
    expect(container!.textContent).not.toContain("OS secretas");

    estado.usuario = {
      user: {
        uid: "u1",
        fullName: "Ana",
        imageUrl: "",
        primaryEmailAddress: { emailAddress: "ana@example.com" },
        publicMetadata: { role: "cliente", customer_code: "ACME" },
      },
      isLoaded: true,
      firebaseUser: null,
      accessDenied: false,
    };
    desenhar(memoria);
    expect(container!.textContent).not.toContain("OS secretas");

    estado.operacao = { profile: perfilSemOs, isLoading: false };
    desenhar(memoria);
    passar(0);
    expect(container!.textContent).not.toContain("OS secretas");
    expect(memoria.history).toContain("/portal");
  });

  it("com o contrato que tem a OS, a tela aparece depois da porta", async () => {
    const memoria = memoryLocation({ path: "/portal/servicos", record: true });
    estado.usuario = {
      user: {
        uid: "u1",
        fullName: "Ana",
        imageUrl: "",
        primaryEmailAddress: { emailAddress: "ana@example.com" },
        publicMetadata: { role: "cliente", customer_code: "ACME" },
      },
      isLoaded: true,
      firebaseUser: null,
      accessDenied: false,
    };
    estado.operacao = { profile: perfilComOs, isLoading: false };
    desenhar(memoria);
    await act(async () => {
      await Promise.resolve();
    });
    expect(container!.textContent).toContain("OS secretas");
    expect(memoria.history).not.toContain("/portal");
  });
});
