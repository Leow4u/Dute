// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

type Documento = { id: string; exists: () => boolean; data: () => Record<string, unknown> };
const escutas = vi.hoisted(() => new Map<string, (snapshot: Documento) => void>());

vi.mock("@/lib/firebase", () => ({ firestore: {}, firebaseStorage: null }));
vi.mock("@/lib/liberacao", async (original) => ({ ...(await original<object>()), OS_AO_VIVO_LIBERADA: true }));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ user: { uid: "teste", publicMetadata: { role: "interno" } } }) }));
vi.mock("@/lib/operacao/use-urls-das-fotos", () => ({
  useUrlsDasFotos: () => ({ "os/90000-01/fotos/teste.jpg": "https://example.test/teste.jpg" }),
}));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<object>()),
  doc: (_db: unknown, colecao: string, id: string) => ({ type: "document", path: `${colecao}/${id}` }),
  collection: (_db: unknown, path: string) => ({ type: "collection", path }),
  onSnapshot: (alvo: { path: string }, _opcoes: unknown, proximo: (doc: Documento) => void) => {
    escutas.set(alvo.path, proximo);
    return () => escutas.delete(alvo.path);
  },
}));

import PaginaOs from "./os";

it("acompanha etapas, fotos e ocorrências na mesma assinatura até sair da OS", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.history.replaceState({}, "", "/operacao/os?numero=90000-01");
  const container = document.createElement("div");
  const raiz = createRoot(container);
  try {
    act(() => raiz.render(<PaginaOs />));
    const atualizar = escutas.get("service_orders/90000-01")!;
    const os = { edicao: 1, demanda: "90000", customer_code: "DEMO", status: "em_execucao" };
    const documento = (dados: typeof os & Record<string, unknown>) => ({ id: "90000-01", exists: () => true, data: () => dados });
    act(() => atualizar(documento(os)));
    const timeline = container.querySelector('section[aria-label="Linha do tempo"]')!;
    expect(timeline.textContent).toContain("Nenhum registro");
    expect(container.querySelector('section[aria-label="Última posição do veículo"]')).not.toBeNull();

    const etapas = [{ etapa: "saida_patio", instante: "2026-11-01T11:00:00Z" }];
    act(() => atualizar(documento({ ...os, etapas })));
    expect(timeline.textContent).toContain("Saída do pátio");
    expect(timeline.textContent).not.toContain("Nenhum registro");

    // O instante da foto usa outro fuso e fica entre a etapa e a ocorrência.
    const fotos = [{ id: "ft_teste", caminho: "os/90000-01/fotos/teste.jpg", legenda: "Caixas", instante: "2026-11-01T08:05:00-03:00" }];
    const ocorrencias = [{ id: "oc_teste", descricao: "Portão fechado", instante: "2026-11-01T11:10:00Z" }];
    act(() => atualizar(documento({ ...os, etapas, fotos, ocorrencias })));
    const titulos = [...timeline.querySelectorAll("li")].map((entrada) => entrada.firstElementChild!.textContent);
    expect(titulos).toEqual(["Portão fechado", "Foto · Caixas", "Saída do pátio"]);
    expect(timeline.querySelector("a")?.href).toBe("https://example.test/teste.jpg");
    expect(escutas.get("service_orders/90000-01")).toBe(atualizar);
    act(() => atualizar(documento({ ...os, status: "em_revisao", etapas, fotos, ocorrencias })));
    expect(container.querySelector('section[aria-label="Última posição do veículo"]')).toBeNull();
  } finally {
    act(() => raiz.unmount());
    vi.unstubAllGlobals();
  }
  expect(escutas.size).toBe(0);
});
