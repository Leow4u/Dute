import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

import { APP_MODULES, getNavigationForProfileRole } from "../src/lib/modules";
import { installDemoMenu } from "./menu";
import DemoPages from "./not-found";

vi.mock("./session", () => ({ readSession: () => ({ key: "cliente" }) }));
vi.mock("../src/components/layout/app-layout", () => ({ default: ({ children }: { children: ReactNode }) => children }));
vi.mock("../src/pages/not-found", () => ({ default: () => <h1>404</h1> }));
vi.mock("./portal/eventos", () => ({ ClienteEventos: () => <h1>Eventos da demonstração</h1> }));
vi.mock("./portal/kits", () => ({ DemoKits: () => null }));
vi.mock("./portal/destinatarios", () => ({ DemoRecipients: () => null }));

describe("Eventos na demonstração local", () => {
  it("mantém o link e a página da demo sem liberação do produto", () => {
    const modulosDoProduto = APP_MODULES.map((modulo) => ({ ...modulo }));
    try {
      installDemoMenu();
      const menu = getNavigationForProfileRole("cliente", null, false, false, false);
      const modulo = menu.find((item) => item.id === "client-events");
      expect(modulo?.href).toBe("/portal/eventos");
      const html = renderToStaticMarkup(<Router ssrPath={modulo!.href}><DemoPages /></Router>);
      expect(html).toContain("Eventos da demonstração");
    } finally {
      APP_MODULES.splice(0, APP_MODULES.length, ...modulosDoProduto);
    }
  });
});
