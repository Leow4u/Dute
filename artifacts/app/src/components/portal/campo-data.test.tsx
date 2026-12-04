// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";

import { CampoData } from "./campo-data";

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;

function Harness({ completarSemAno = false }: { completarSemAno?: boolean }) {
  const [valor, setValor] = useState("");
  return <CampoData aria-label="Data" value={valor} completarSemAno={completarSemAno} onChange={setValor} />;
}

function montar(completarSemAno = false) {
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
  act(() => {
    raiz!.render(<Harness completarSemAno={completarSemAno} />);
  });
  return container.querySelector("input")!;
}

function digitar(campo: HTMLInputElement, valor: string) {
  const definir = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    definir.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(() => {
  act(() => raiz?.unmount());
  container?.remove();
  raiz = null;
  container = null;
});

describe("CampoData", () => {
  it("normaliza 08122026 ao sair do campo e mostra 31/02 como data inválida", () => {
    const campo = montar();
    digitar(campo, "08122026");
    expect(container!.querySelector("input")!.value).toBe("08/12/2026");
    act(() => container!.querySelector("input")!.dispatchEvent(new Event("blur", { bubbles: true })));
    expect(container!.querySelector("input")!.value).toBe("08/12/2026");

    act(() => raiz?.unmount());
    container?.remove();
    const invalido = montar();
    digitar(invalido, "31/02/26");
    act(() => container!.querySelector("input")!.dispatchEvent(new Event("blur", { bubbles: true })));
    const saida = container!.querySelector("input")!;
    expect(saida.value).toBe("31/02/2026");
    expect(saida.getAttribute("aria-invalid")).toBe("true");
    expect(container!.textContent).toContain("Informe uma data válida no formato dd/mm/aaaa.");
  });

  it("08/12 sem ano completa com o ano corrente quando o campo pede", () => {
    montar(true);
    const campo = container!.querySelector("input")!;
    digitar(campo, "08/12");
    act(() => container!.querySelector("input")!.dispatchEvent(new Event("blur", { bubbles: true })));
    expect(container!.querySelector("input")!.value).toMatch(/^08\/12\/\d{4}$/);
  });
});
