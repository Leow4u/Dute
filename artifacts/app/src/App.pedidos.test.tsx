// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, lazy, Suspense, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RoleGate } from "./App";
import { getRouteAppRoles, getRouteProfileRoles, type ProfileRole } from "./lib/modules";
import { orderApprovalRequestsQuery } from "./lib/warehouse-ops/order-approval-requests";

const sessao = vi.hoisted(() => ({ carregada: true, papel: "admin" as ProfileRole | null }));
vi.mock("./lib/auth", () => ({
  useAppUser: () => ({ isLoaded: sessao.carregada, user: sessao.papel ? { publicMetadata: { role: sessao.papel } } : null }),
}));
vi.mock("./lib/operation-profile", () => ({ useOperationProfile: () => ({ isLoading: false, profile: null }) }));

let node: HTMLDivElement, root: Root, client: QueryClient;
const ler = vi.fn<typeof fetch>();
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  sessao.carregada = true;
  sessao.papel = "admin";
  ler.mockReset();
  vi.stubGlobal("fetch", ler);
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  client.clear();
  node.remove();
  vi.unstubAllGlobals();
});

function abrir(path: string, children: ReactNode = <span>Tela</span>) {
  return act(async () => root.render(
    <QueryClientProvider client={client}>
      <RoleGate path={path} appRoles={getRouteAppRoles(path)} profileRoles={getRouteProfileRoles(path)}>
        <Suspense fallback="Abrindo">{children}</Suspense>
      </RoleGate>
    </QueryClientProvider>,
  ));
}

it("aguarda a autorização e só antecipa a fila para quem decide na rota principal de pedidos", async () => {
  sessao.carregada = false;
  await abrir("/pedidos");
  sessao.carregada = true;
  for (const papel of [null, "wms", "suporte", "financeiro", "cliente"] as const) {
    sessao.papel = papel;
    await abrir("/pedidos");
  }
  await abrir("/portal/pedidos");
  sessao.papel = "admin";
  for (const path of ["/pedidos/lista", "/pedidos/separar", "/estoque", "/portal/pedidos"]) await abrir(path);
  expect(ler).not.toHaveBeenCalled();
});

it("consulta durante o carregamento do componente e a tela reutiliza a resposta pronta", async () => {
  let liberar!: (modulo: { default: typeof Tela }) => void;
  function Tela() {
    const { data } = useQuery(orderApprovalRequestsQuery);
    return <span>{data?.items[0]?.title}</span>;
  }
  const TelaAdiada = lazy(() => new Promise<{ default: typeof Tela }>(resolve => { liberar = resolve; }));
  ler.mockResolvedValue(Response.json({ items: [{ id: "1", title: "Pedido pronto" }], approval_balances: [] }));
  await abrir("/pedidos", <TelaAdiada />);
  expect(node.textContent).toBe("Abrindo");
  expect(ler).toHaveBeenCalledTimes(1);
  expect(ler.mock.calls[0][0]).toBe("/api/customer-requests?view=orders&limit=200");
  await act(async () => { liberar({ default: Tela }); });
  expect(node.textContent).toBe("Pedido pronto");
  expect(ler).toHaveBeenCalledTimes(1);
});

it("sair de Pedidos durante o carregamento interrompe a leitura em andamento", async () => {
  ler.mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Interrompida", "AbortError")), { once: true });
  }));
  await abrir("/pedidos");
  const signal = ler.mock.calls[0][1]?.signal;
  expect(signal?.aborted).toBe(false);
  await abrir("/estoque");
  expect(signal?.aborted).toBe(true);
  expect(ler).toHaveBeenCalledTimes(1);
});
