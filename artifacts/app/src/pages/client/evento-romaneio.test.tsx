import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { EDICAO_DA_DEMO_CERRADO } from "@/test/edicao-da-demo-cerrado";
import { ClienteEventoRomaneio } from "./evento-romaneio";

const estado = vi.hoisted(() => ({ codigo: "BTG", busca: "", ler: vi.fn() }));
vi.mock("@/lib/auth", () => ({ useAppUser: () => ({ isLoaded: true, user: { publicMetadata: { role: "cliente", customer_code: estado.codigo } } }) }));
vi.mock("@/lib/eventos/use-eventos", () => ({ useEdicaoDoEvento: (id: string | null) => estado.ler(id) }));
vi.mock("./shared", () => ({ useClientOverview: () => ({ data: { customer: { code: "BTG", name: "BTG Pactual" } } }) }));
vi.mock("wouter", async (real) => ({ ...(await real<typeof import("wouter")>()), useSearch: () => estado.busca }));

function tela(codigo: string, id: string | null) {
  estado.codigo = codigo;
  estado.busca = id ? `?id=${encodeURIComponent(id)}` : "";
  estado.ler.mockReturnValue({ edicao: EDICAO_DA_DEMO_CERRADO, erro: false, tentar: vi.fn(), tentando: false, lidaEm: null, falta: null });
  return renderToStaticMarkup(<Router ssrPath="/portal/eventos/romaneio"><ClienteEventoRomaneio /></Router>);
}

describe("ClienteEventoRomaneio", () => {
  it("imprime o documento do cliente da conta", () => {
    const html = tela("BTG", EDICAO_DA_DEMO_CERRADO.id);
    expect(estado.ler).toHaveBeenLastCalledWith(EDICAO_DA_DEMO_CERRADO.id);
    expect(html).toContain("BTG Pactual");
    expect(html).toContain('aria-label="Romaneio PED-0007"');
  });
  it.each([["outro cliente", EDICAO_DA_DEMO_CERRADO.id], ["BTG", "ced_outro"], ["BTG", "caminho/invalido"], ["BTG", null]])(
    "protege a folha ao trocar de cliente ou de link (%s, %s)", (codigo, id) => {
      const html = tela(codigo!, id);
      expect(html).not.toContain("PED-0007");
      expect(html).not.toContain("B2B Conference DEMO-Banco Cerrado");
      expect(html).toContain("Edição não encontrada");
    },
  );
});
