// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linhaDaAgenda } from "@/lib/eventos/agenda";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { botaoPeloRotulo } from "@/test/botoes";
import { HOJE_DA_AGENDA, NECTON_ENVIADA_COM_PEDIDO } from "@/test/eventos-agenda";
import { textosForaDaLista } from "@/test/textos";

import { ConfirmarEdicaoDialogo } from "./confirmar-edicao-dialogo";

/**
 * "Confirmar" da agenda dos eventos (docs/mockups/EventosWmsLista.dc.html;
 * eventos, parte 7): o diálogo da coordenação, com o "separar até" proposto
 * (a véspera da entrega no local), "Confirmar" e "Voltar". A recusa do
 * servidor fica nele, e com a confirmação em andamento nada o fecha. Sem
 * legenda: só rótulos, dados e ações. Dados sintéticos.
 */

const LINHA = linhaDaAgenda(NECTON_ENVIADA_COM_PEDIDO, "BTG Pactual", HOJE_DA_AGENDA);

/** Os textos do diálogo: o X ("Fechar") e as camadas do BotaoDeAcao ("Confirmando…" e "Conferir"). */
const TEXTOS = ["Confirmar a edição", "B2B Conference Necton · BTG Pactual", "Separar até", "Voltar", "Confirmar", "Confirmando…", "Conferir", "Fechar"];

const chamadas = { separarAte: [] as string[], confirmou: 0, fechou: 0 };

let raiz: Root | null = null;
let container: HTMLDivElement;

type Props = Parameters<typeof ConfirmarEdicaoDialogo>[0];

async function abrir(extra: Partial<Props> = {}) {
  raiz ??= createRoot(container);
  await act(async () =>
    raiz!.render(
      <ConfirmarEdicaoDialogo
        linha={LINHA}
        separarAte={LINHA.separarAtePadrao ?? ""}
        onSepararAte={(valor) => chamadas.separarAte.push(valor)}
        estado="repouso"
        erro={null}
        onConfirmar={() => (chamadas.confirmou += 1)}
        onFechar={() => (chamadas.fechou += 1)}
        {...extra}
      />,
    ),
  );
  // O Radix escuta o toque fora num setTimeout depois de abrir.
  await act(async () => new Promise((pronto) => setTimeout(pronto, 0)));
}

const dialogo = () => document.querySelector<HTMLElement>('[role="dialog"]')!;

async function clicar(elemento: Element | null | undefined) {
  expect(elemento, "o controle está na tela").toBeTruthy();
  await act(async () => (elemento as HTMLElement).click());
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  chamadas.separarAte = [];
  chamadas.confirmou = 0;
  chamadas.fechou = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("Confirmar a edição", () => {
  it("o título, a edição e o cliente, o Separar até com a véspera da entrega, Confirmar e Voltar: só rótulos, dados e ações, e passa no axe", async () => {
    await abrir();
    const html = dialogo().outerHTML;
    expect(textosForaDaLista(html, TEXTOS)).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    const campo = dialogo().querySelector<HTMLInputElement>('input[type="date"]')!;
    expect(campo.value).toBe("2027-01-27");
    // O campo tem o rótulo que a pessoa lê.
    expect(dialogo().querySelector(`label[for="${campo.id}"]`)?.textContent).toBe("Separar até");
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeTruthy();
    expect(botaoPeloRotulo(dialogo(), "Voltar")).toBeTruthy();
  });

  it("Confirmar chama a confirmação; a data nova vai a quem guarda; Voltar fecha", async () => {
    await abrir();
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar"));
    expect(chamadas.confirmou).toBe(1);
    const campo = dialogo().querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, "2027-01-25");
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(chamadas.separarAte).toEqual(["2027-01-25"]);
    await clicar(botaoPeloRotulo(dialogo(), "Voltar"));
    expect(chamadas.fechou).toBe(1);
  });

  it("a recusa do servidor fica no diálogo, como alerta, com o Confirmar de volta; depois de um resultado incerto, o botão diz Tentar de novo", async () => {
    await abrir({ erro: "A edição não está enviada." });
    expect(dialogo().querySelector('[role="alert"]')?.textContent).toBe("A edição não está enviada.");
    expect(textosForaDaLista(dialogo().outerHTML, [...TEXTOS, "A edição não está enviada."])).toEqual([]);
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeTruthy();
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
    await abrir({ rotulo: "Tentar de novo" });
    expect(botaoPeloRotulo(dialogo(), "Tentar de novo")).toBeTruthy();
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeUndefined();
    expect(textosForaDaLista(dialogo().outerHTML, [...TEXTOS.filter((texto) => texto !== "Confirmar"), "Tentar de novo"])).toEqual([]);
  });

  it("com a confirmação em andamento, o Esc, o X e o Voltar não fecham", async () => {
    await abrir({ estado: "andamento" });
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await clicar(botaoPeloRotulo(dialogo(), "Fechar"));
    await clicar(botaoPeloRotulo(dialogo(), "Voltar"));
    expect(chamadas.fechou).toBe(0);
    expect(dialogo()).not.toBeNull();
    expect(botaoPeloRotulo(dialogo(), "Voltar")?.getAttribute("aria-disabled")).toBe("true");
  });
});
