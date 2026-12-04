// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linhaDaAgenda } from "@/lib/eventos/agenda";
import { PRECO_VAZIO, type ValorDoPreco } from "@/lib/eventos/proposta";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { botaoPeloRotulo } from "@/test/botoes";
import { HOJE_DA_AGENDA, DEMO_CERRADO_ENVIADA_COM_PEDIDO } from "@/test/eventos-agenda";
import { textosForaDaLista } from "@/test/textos";

import { ConfirmarEdicaoDialogo } from "./confirmar-edicao-dialogo";

/**
 * "Confirmar" da agenda dos eventos (docs/mockups/EventosWmsLista.dc.html;
 * eventos, parte 7): o diálogo da coordenação, com o "separar até" proposto
 * (a véspera da entrega no local), "Confirmar" e "Voltar". A recusa do
 * servidor fica nele, e com a confirmação em andamento nada o fecha. Sem
 * legenda: só rótulos, dados e ações. Dados sintéticos.
 */

const LINHA = linhaDaAgenda(DEMO_CERRADO_ENVIADA_COM_PEDIDO, "BTG Pactual", HOJE_DA_AGENDA);

/** Os textos do diálogo: o X ("Fechar") e as camadas do BotaoDeAcao ("Confirmando…" e "Conferir"). */
const TEXTOS = ["Confirmar a edição", "B2B Conference DEMO-Banco Cerrado · BTG Pactual", "Separar até", "Voltar", "Confirmar", "Confirmando…", "Conferir", "Fechar"];

/** Os textos do preço, para quem escreve valores (parte 10): o botão e os três campos. */
const TEXTOS_DO_PRECO = ["Confirmar e fechar preço", "Preço fechado", "Cobre", "Proposta", "Escolher arquivo"];

const chamadas = { separarAte: [] as string[], confirmou: 0, fechou: 0, preco: [] as ValorDoPreco[] };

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
  chamadas.preco = [];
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
    expect(campo("Separar até").value).toBe("27/01/2027");
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeTruthy();
    expect(botaoPeloRotulo(dialogo(), "Voltar")).toBeTruthy();
  });

  it("Confirmar chama a confirmação; a data nova vai a quem guarda; Voltar fecha", async () => {
    await abrir();
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar"));
    expect(chamadas.confirmou).toBe(1);
    await digitar(campo("Separar até"), "25/01/2027");
    expect(chamadas.separarAte).toEqual(["2027-01-25"]);
    await clicar(botaoPeloRotulo(dialogo(), "Voltar"));
    expect(chamadas.fechou).toBe(1);
  });

  it.each(["2027-02-31", "31/01/20"])("uma data inválida ou incompleta (%s) impede a confirmação", async (separarAte) => {
    await abrir({ separarAte });
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar"));
    expect(chamadas.confirmou).toBe(0);
    expect(campo("Separar até").getAttribute("aria-invalid")).toBe("true");
    expect(dialogo().querySelector('[role="alert"]')?.textContent).toContain("dd/mm/aaaa");
  });

  it("a data vazia permite confirmar com a data padrão", async () => {
    await abrir({ separarAte: "" });
    expect(campo("Separar até").value).toBe("");
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar"));
    expect(chamadas.confirmou).toBe(1);
    expect(dialogo().querySelector('[role="alert"]')).toBeNull();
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

/** O campo do diálogo pelo rótulo que a pessoa lê. */
function campo(rotulo: string): HTMLInputElement {
  const label = [...dialogo().querySelectorAll("label")].find((elemento) => elemento.textContent === rotulo);
  expect(label, rotulo).toBeTruthy();
  const alvo = document.getElementById(label!.htmlFor);
  expect(alvo, rotulo).toBeTruthy();
  return alvo as HTMLInputElement;
}

async function digitar(entrada: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(entrada, valor);
    entrada.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Confirmar a edição com o preço (eventos, parte 10)", () => {
  it("quem escreve valores: o botão diz Confirmar e fechar preço, e o Preço fechado, o Cobre e a Proposta vêm depois do Separar até; só rótulos, dados e ações, e passa no axe", async () => {
    await abrir({ preco: PRECO_VAZIO, onPreco: (valor) => chamadas.preco.push(valor), progresso: null });
    const html = dialogo().outerHTML;
    expect(textosForaDaLista(html, [...TEXTOS, ...TEXTOS_DO_PRECO])).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    expect(botaoPeloRotulo(dialogo(), "Confirmar e fechar preço")).toBeTruthy();
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeUndefined();
    const rotulos = [...dialogo().querySelectorAll("label")].map((label) => label.textContent);
    expect(rotulos).toEqual(["Separar até", "Preço fechado", "Cobre", "Proposta"]);
    expect(campo("Preço fechado").getAttribute("inputmode")).toBe("decimal");
    expect(campo("Cobre").maxLength).toBe(500);
    expect(campo("Proposta").type).toBe("file");
    expect(campo("Proposta").accept).toBe("application/pdf,image/*");
  });

  it("o que a pessoa digita vai a quem guarda; o preço que não vira centavos pede o preço no campo e não confirma", async () => {
    await abrir({ preco: PRECO_VAZIO, onPreco: (valor) => chamadas.preco.push(valor), progresso: null });
    await digitar(campo("Preço fechado"), "9.800,00");
    await digitar(campo("Cobre"), "Frete, equipe e montagem");
    expect(chamadas.preco).toEqual([
      { ...PRECO_VAZIO, preco: "9.800,00" },
      { ...PRECO_VAZIO, cobre: "Frete, equipe e montagem" },
    ]);
    await abrir({ preco: { ...PRECO_VAZIO, preco: "9.800,005" }, onPreco: (valor) => chamadas.preco.push(valor), progresso: null });
    expect(dialogo().textContent).not.toContain("Informe o preço fechado");
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar e fechar preço"));
    expect(chamadas.confirmou).toBe(0);
    const preco = campo("Preço fechado");
    expect(preco.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(preco.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Informe o preço fechado");
    expect(textosForaDaLista(dialogo().outerHTML, [...TEXTOS, ...TEXTOS_DO_PRECO, "Informe o preço fechado"])).toEqual([]);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
  });

  it("o preço que vira centavos confirma", async () => {
    // Num diálogo novo: o segundo toque no mesmo botão, dentro de 1 s, é o toque duplo, e o BotaoDeAcao o ignora.
    await abrir({ preco: { ...PRECO_VAZIO, preco: "9.800,00" }, onPreco: (valor) => chamadas.preco.push(valor), progresso: null });
    await clicar(botaoPeloRotulo(dialogo(), "Confirmar e fechar preço"));
    expect(chamadas.confirmou).toBe(1);
    expect(campo("Preço fechado").hasAttribute("aria-invalid")).toBe(false);
  });

  it("a proposta pode ser retirada antes de enviar, preservando preço e observação", async () => {
    const valor = { preco: "9.800,00", cobre: "Montagem", proposta: new File(["%PDF"], "proposta.pdf", { type: "application/pdf" }) };
    await abrir({ preco: valor, onPreco: (atual) => chamadas.preco.push(atual) });
    await clicar(dialogo().querySelector('[aria-label="Retirar proposta selecionada"]'));
    expect(chamadas.preco).toEqual([{ ...valor, proposta: null }]);
    expect(document.activeElement).toBe(campo("Proposta"));
  });

  it("a proposta escolhida aparece com o nome; enviando, a barra diz o quanto subiu", async () => {
    const proposta = new File(["%PDF"], "proposta-demo-cerrado-2027.pdf", { type: "application/pdf" });
    await abrir({ preco: { ...PRECO_VAZIO, preco: "9.800,00", proposta }, onPreco: (valor) => chamadas.preco.push(valor), progresso: 0.4, estado: "andamento" });
    expect(dialogo().textContent).toContain("proposta-demo-cerrado-2027.pdf");
    expect(dialogo().querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("40");
    expect(campo("Preço fechado").readOnly).toBe(true);
    expect(campo("Separar até").readOnly).toBe(true);
    expect(campo("Proposta").disabled).toBe(true);
    expect(dialogo().querySelector<HTMLButtonElement>('[aria-label="Retirar proposta selecionada"]')?.disabled).toBe(true);
    expect(textosForaDaLista(dialogo().outerHTML, [...TEXTOS, ...TEXTOS_DO_PRECO, "proposta-demo-cerrado-2027.pdf"])).toEqual([]);
    await act(async () => {
      expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
    });
  });

  it("quem não escreve valores (preco null): Confirmar, sem nenhum campo do preço, e passa no axe", async () => {
    await abrir({ preco: null });
    expect(botaoPeloRotulo(dialogo(), "Confirmar")).toBeTruthy();
    for (const texto of TEXTOS_DO_PRECO) expect(dialogo().textContent, texto).not.toContain(texto);
    expect([...dialogo().querySelectorAll("label")].map((label) => label.textContent)).toEqual(["Separar até"]);
    expect(await violacoesDeAcessibilidade(dialogo().outerHTML)).toEqual([]);
  });
});
