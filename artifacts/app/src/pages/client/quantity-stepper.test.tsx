// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { textosDaTela } from "@/test/textos";

import { QuantityStepper, clampQuantity } from "./quantity-stepper";

/**
 * O contador de quantidade do Estoque do portal (o −, o campo e o +), no
 * arquivo próprio para o painel "Itens do evento" usar o mesmo da vitrine
 * (parte 5 dos Eventos). Os rótulos, os limites e o tamanho compacto são os
 * de sempre. Dados sintéticos.
 */

let raiz: Root | null = null;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  raiz = null;
  container.remove();
  vi.unstubAllGlobals();
});

type Props = ComponentProps<typeof QuantityStepper>;

function montar(props: Partial<Props> = {}) {
  act(() => raiz!.render(<QuantityStepper label="Polo Masculino Piquet Arpoador · M" value={3} max={284} onChange={() => undefined} {...props} />));
}

const botao = (rotulo: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${rotulo}"]`)!;
const campo = () => container.querySelector<HTMLInputElement>('input[aria-label="Quantidade de Polo Masculino Piquet Arpoador · M"]')!;
const diminuir = () => botao("Diminuir quantidade de Polo Masculino Piquet Arpoador · M");
const aumentar = () => botao("Aumentar quantidade de Polo Masculino Piquet Arpoador · M");

async function digitar(valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo(), valor);
    campo().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("o contador de quantidade", () => {
  it("o −, o campo e o + levam o nome do produto; o valor fica entre 0 e o máximo, e cada botão para no limite; sem texto à vista; axe", async () => {
    montar();
    expect(campo().value).toBe("3");
    expect(campo().max).toBe("284");
    expect(diminuir().disabled).toBe(false);
    expect(aumentar().disabled).toBe(false);
    montar({ value: 300 });
    expect(campo().value).toBe("284");
    expect(aumentar().disabled).toBe(true);
    montar({ value: 0 });
    expect(diminuir().disabled).toBe(true);
    montar({ value: 5, max: 0 });
    expect(campo().value).toBe("0");
    expect(diminuir().disabled && aumentar().disabled).toBe(true);
    expect(textosDaTela(container.innerHTML)).toEqual([]);
    montar();
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("o + e o − mudam o valor em um, ou chamam o onIncrement e o onDecrement quando vêm; o campo vazio vale 0", async () => {
    const mudancas: number[] = [];
    montar({ onChange: (valor) => mudancas.push(valor) });
    await act(async () => aumentar().click());
    await act(async () => diminuir().click());
    await digitar("120");
    await digitar("");
    expect(mudancas).toEqual([4, 2, 120, 0]);
    const toques: string[] = [];
    montar({ onIncrement: () => toques.push("+"), onDecrement: () => toques.push("−"), onChange: (valor) => mudancas.push(valor) });
    await act(async () => aumentar().click());
    await act(async () => diminuir().click());
    expect(toques).toEqual(["+", "−"]);
    expect(mudancas).toHaveLength(4);
  });

  it("com o mínimo (o painel 'Itens do evento', de 1 em diante), o − para nele, e o campo vazio ou abaixo dele fica só no campo, sem onChange, até a pessoa digitar um número que vale ou sair do campo", async () => {
    const mudancas: number[] = [];
    montar({ min: 1, value: 1, max: 1_000_000, onChange: (valor) => mudancas.push(valor) });
    expect(campo().min).toBe("1");
    expect(campo().value).toBe("1");
    expect(diminuir().disabled).toBe(true);
    await digitar("");
    expect(campo().value).toBe("");
    await digitar("0");
    expect(campo().value).toBe("0");
    expect(mudancas).toEqual([]);
    await digitar("250");
    expect(mudancas).toEqual([250]);
    // Sem o valor novo vindo de fora, o campo volta ao de antes; vazio, também, ao sair dele.
    expect(campo().value).toBe("1");
    await digitar("");
    await act(async () => {
      campo().dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(campo().value).toBe("1");
    expect(mudancas).toEqual([250]);
    montar({ min: 1, value: 2, max: 1_000_000, onChange: (valor) => mudancas.push(valor) });
    expect(diminuir().disabled).toBe(false);
    await act(async () => diminuir().click());
    expect(mudancas).toEqual([250, 1]);
  });

  it("compacto, os botões e o campo ficam menores", () => {
    montar();
    expect(aumentar().className).toContain("h-9 w-9");
    expect(campo().className).toContain("h-9 w-20");
    montar({ compact: true });
    expect(aumentar().className).toContain("h-8 w-8");
    expect(campo().className).toContain("h-8 w-14 text-xs");
  });

  it("o campo mostra o foco do teclado (WCAG 2.4.7): o anel cheio do --foco, por dentro da caixa, com o contorno das cores forçadas; nunca o anel apagado", () => {
    for (const compact of [false, true]) {
      montar({ compact });
      const classes = campo().className.split(/\s+/);
      expect(classes).toEqual(expect.arrayContaining(["focus-visible:outline-hidden", "focus-visible:ring-2", "focus-visible:ring-inset", "focus-visible:ring-foco"]));
      expect(classes).not.toContain("focus-visible:ring-0");
      expect(classes.filter((classe) => /^focus-visible:ring-ring/.test(classe))).toEqual([]);
    }
  });

  it("clampQuantity: o inteiro entre 0 e o máximo; sem máximo, 0", () => {
    expect(clampQuantity(3.7, 10)).toBe(3);
    expect(clampQuantity(300, 284)).toBe(284);
    expect(clampQuantity(-2, 10)).toBe(0);
    expect(clampQuantity(Number.NaN, 10)).toBe(0);
    expect(clampQuantity(5, 0)).toBe(0);
  });
});
