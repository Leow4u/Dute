// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

const selection = vi.hoisted(() => ({
  managed: true, loading: false, error: null,
  stock: { id: "inst", name: "INSTITUCIONAL" } as { id: string; name: string } | null,
  accessKey: "perfil-ana", flag: false,
}));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({
  user: { uid: "ana", publicMetadata: { role: "cliente", customer_code: "BTG Pactual" } },
}) }));
vi.mock("@/lib/portal/stock-context", () => ({ usePortalStock: () => selection }));
vi.mock("@/lib/agente/navegacao", async original => ({
  ...(await original<typeof import("@/lib/agente/navegacao")>()),
  abreAgenteDoNucleo: () => selection.flag,
}));
vi.mock("./shared", async original => ({
  ...(await original<typeof import("./shared")>()),
  ClientDataBoundary: ({ stockId, children }: { stockId?: string; children: (overview: Record<string, unknown>) => ReactNode }) =>
    <section data-estoque={stockId}>{children({})}</section>,
}));
vi.mock("@/components/agent/agent-screen", async () => {
  const { useClienteDoAgente } = await import("@/lib/agente/contexto");
  return { AgentScreen: () => <p>{useClienteDoAgente().chave.join("/") || "legado-wms"}</p> };
});

import { ClienteAssistente } from "./assistente";

beforeEach(() => {
  selection.managed = true;
  selection.stock = { id: "inst", name: "INSTITUCIONAL" };
  selection.flag = false;
});

it.each([true, false])("com o núcleo %s o portal gerenciado só monta o chat do estoque autorizado", flag => {
  selection.flag = flag;
  const html = renderToStaticMarkup(<ClienteAssistente />);
  expect(html).toContain('data-estoque="inst"');
  expect(html).toContain("portal/perfil-ana/inst");
  selection.stock = null;
  const empty = renderToStaticMarkup(<ClienteAssistente />);
  expect(empty).toContain("Nenhum estoque liberado");
  expect(empty).not.toContain("perfil-ana");
});

it.each([[true, "nucleo/wms/BTG Pactual"], [false, "legado-wms"]] as const)("cliente sem gestão mantém a escolha da flag %s", (flag, expected) => {
  selection.managed = false;
  selection.flag = flag;
  expect(renderToStaticMarkup(<ClienteAssistente />)).toContain(expected);
});
