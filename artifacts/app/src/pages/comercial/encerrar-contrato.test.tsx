// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EncerrarContratoDialog } from "./contratos-dialogos";

/**
 * Encerrar não mora no select de Situação: o diálogo mostra o nome do
 * contrato e só grava depois da confirmação.
 */

let raiz: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz.unmount());
  container.remove();
});

describe("Encerrar contrato", () => {
  it("mostra o nome e só confirma no botão Encerrar", async () => {
    const confirmar = vi.fn();
    const voltar = vi.fn();
    await act(async () => {
      raiz.render(
        <EncerrarContratoDialog nome="Gestão de Mudanças" ocupado={false} erro={null} onVoltar={voltar} onConfirmar={confirmar} />,
      );
    });
    expect(document.body.textContent).toContain("Gestão de Mudanças");
    expect(document.body.textContent).toContain("sai da lista de vigentes");
    const encerrar = [...document.querySelectorAll("button")].find((botao) => botao.textContent?.includes("Encerrar"));
    expect(encerrar).toBeDefined();
    await act(async () => encerrar!.click());
    expect(confirmar).toHaveBeenCalledOnce();
    expect(voltar).not.toHaveBeenCalled();
  });

  it("fechado, não confirma", async () => {
    const confirmar = vi.fn();
    await act(async () => {
      raiz.render(<EncerrarContratoDialog nome={null} ocupado={false} erro={null} onVoltar={() => undefined} onConfirmar={confirmar} />);
    });
    expect(document.body.textContent ?? "").not.toContain("Gestão de Mudanças");
    expect(confirmar).not.toHaveBeenCalled();
  });
});
