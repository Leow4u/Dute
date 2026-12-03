import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";

import { folhaDoRomaneioDaEdicao, type EstadoDoRomaneioDoEvento } from "@/lib/eventos/romaneio";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { EDICAO_DA_NECTON } from "@/test/edicao-da-necton";
import { EventoRomaneioView } from "./evento-romaneio-view";

const folha = folhaDoRomaneioDaEdicao(EDICAO_DA_NECTON, "BTG Pactual");
const voltar = { href: "/portal/eventos/edicao?id=ced_1", rotulo: "B2B Conference Necton · 2027" };

function tela(estado: EstadoDoRomaneioDoEvento) {
  return renderToStaticMarkup(<Router ssrPath="/portal/eventos/romaneio"><EventoRomaneioView estado={estado} folha={estado === "pronto" ? folha : null} voltar={voltar} onImprimir={() => undefined} /></Router>);
}

describe("Romaneio do portal", () => {
  it("imprime só a folha, com as unidades por volume e sem dados da equipe", async () => {
    const html = tela("pronto");
    const dom = new JSDOM(html).window.document;
    expect(dom.querySelector("article.print-area")?.ariaLabel).toBe("Romaneio PED-0007");
    expect(dom.querySelector(".no-print a")?.getAttribute("href")).toBe(voltar.href);
    expect(dom.querySelector(".no-print button")?.hasAttribute("disabled")).toBe(false);
    expect(dom.querySelector("article")?.textContent).not.toMatch(/CX-|Guilherme|R\$|posição/i);
    expect(dom.querySelector("tbody:last-of-type")?.textContent).toContain("Caneta Necton");
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it.each([
    ["nao_encontrada", "Edição não encontrada"], ["sem_pedido", "Esta edição não tem pedido."],
    ["erro", "Não foi possível carregar o romaneio."], ["em_separacao", "Pedido em separação"],
  ] as const)("em %s explica a situação e desabilita a impressão", (estado, mensagem) => {
    const dom = new JSDOM(tela(estado)).window.document;
    expect(dom.body.textContent).toContain(mensagem);
    expect(dom.querySelector("button")?.disabled).toBe(true);
    expect(dom.querySelector("article")).toBeNull();
  });
});
