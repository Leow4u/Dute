import { JSDOM } from "jsdom";
import { Box } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { violacoesDeAcessibilidade } from "@/test/acessibilidade";

import { ClientModuleShell, findInvoice, getInvoiceHistory, type ClientOverview } from "./shared";

function renderShell() {
  return renderToStaticMarkup(
    <ClientModuleShell
      overview={{} as ClientOverview}
      title="Estoque"
      description="7.314 peças em 168 itens"
      icon={Box}
    >
      <section data-testid="barra" className="sticky top-0">
        Busca
      </section>
      <p>Lista</p>
    </ClientModuleShell>,
  );
}

const ROLA = /^overflow(?:-[xy])?-(?:auto|scroll|hidden)$/;

/** Abaixo de md valem as classes sem prefixo. */
function rolaNoCelular(elemento: Element) {
  return [...elemento.classList].some((classe) => ROLA.test(classe));
}

/** De md para cima, as classes md: de overflow mandam; sem elas, valem as do celular. */
function rolaNoDesktop(elemento: Element) {
  const md = [...elemento.classList].filter((classe) => classe.startsWith("md:overflow"));
  if (md.length === 0) return rolaNoCelular(elemento);
  return md.some((classe) => ROLA.test(classe.slice("md:".length)));
}

/** O ancestral que rola (e onde o sticky prende): o primeiro com overflow que não é visible. */
function areaQueRola(elemento: Element, rola: (elemento: Element) => boolean) {
  for (let pai = elemento.parentElement; pai; pai = pai.parentElement) {
    if (rola(pai)) return pai;
  }
  return null;
}

function montar() {
  const dom = new JSDOM(`<!doctype html><body>${renderShell()}</body>`);
  const { document } = dom.window;
  return {
    dom,
    titulo: document.querySelector("header")!,
    barra: document.querySelector('[data-testid="barra"]')!,
    rolagem: document.querySelector('[data-testid="client-module-scroll"]')!,
    conteudo: document.querySelector('[data-testid="client-module-content"]')!,
  };
}

describe("tela do portal com título (Estoque, Eventos)", () => {
  it("no celular, o título rola junto com o conteúdo e a barra presa para no topo dessa área", () => {
    const { dom, titulo, barra, rolagem } = montar();
    expect(areaQueRola(titulo, rolaNoCelular)).toBe(rolagem);
    expect(areaQueRola(barra, rolaNoCelular)).toBe(rolagem);
    dom.window.close();
  });

  it("no celular, o respiro de cima fica no título, não na área que rola", () => {
    const { dom, titulo, rolagem } = montar();
    expect(titulo.classList.contains("pt-5")).toBe(true);
    expect([...rolagem.classList].some((classe) => /^(?:p|py|pt)-/.test(classe))).toBe(false);
    dom.window.close();
  });

  it("no desktop, o título fica e só o conteúdo rola", () => {
    const { dom, titulo, barra, conteudo } = montar();
    expect(areaQueRola(barra, rolaNoDesktop)).toBe(conteudo);
    expect(conteudo.contains(titulo)).toBe(false);
    dom.window.close();
  });

  it("passa no axe", async () => {
    expect(await violacoesDeAcessibilidade(renderShell())).toEqual([]);
  });
});

describe("a fatura de uma competência", () => {
  const competencias = ["2026-10", "2026-09", "2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03"];
  const fatura = (competencia: string) => ({ id: `ITAU__${competencia}`, competencia, status: "emitida" });
  // O resumo leva as 6 mais recentes em `invoices` e o histórico inteiro em `invoice_history`.
  const overview = { invoices: competencias.slice(0, 6).map(fatura), invoice_history: competencias.map(fatura) } as ClientOverview;

  it("acha a competência mais antiga do histórico, não só as 6 do Início", () => {
    expect(findInvoice(overview, "2026-03")?.competencia).toBe("2026-03");
    expect(findInvoice(overview, "2026-10")?.competencia).toBe("2026-10");
    expect(findInvoice(overview, "2025-12")).toBeUndefined();
    expect(getInvoiceHistory(overview)).toHaveLength(8);
  });

  it("um endereço de competência não encontra rascunho importado nem histórico sem publicação", () => {
    const overview = { invoice_history: [
      { competencia: "2026-10", status: "aberto", payment_status: "paid", published_at: "2026-11-01" },
      { competencia: "2026-09", status: "historico", payment_status: "unverified_history" },
      { competencia: "2026-08", status: "historico", payment_status: "paid" },
    ] } as ClientOverview;
    expect(getInvoiceHistory(overview).map((row) => row.competencia)).toEqual(["2026-08"]);
    expect(findInvoice(overview, "2026-10")).toBeUndefined();
  });

  it("sem o histórico, procura nas recentes", () => {
    const antigo = { invoices: competencias.slice(0, 6).map(fatura) } as ClientOverview;
    expect(findInvoice(antigo, "2026-05")?.competencia).toBe("2026-05");
    expect(findInvoice(antigo, "2026-03")).toBeUndefined();
  });
});
