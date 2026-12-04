// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { linhaDaAgenda } from "@/lib/eventos/agenda";
import { SEM_CANDIDATO } from "@/lib/eventos/adocao";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { HOJE_DA_AGENDA, DEMO_CERRADO_ENVIADA_COM_PEDIDO } from "@/test/eventos-agenda";
import { AdotarPedidoDialogo, type PropsDaAdocao } from "./adotar-pedido-dialogo";

it("anuncia o pedido, o carregamento, a ausência de candidatos e os erros", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const noop = () => undefined;
  const props: PropsDaAdocao = {
    linha: linhaDaAgenda(DEMO_CERRADO_ENVIADA_COM_PEDIDO, "BTG Pactual", HOJE_DA_AGENDA),
    candidatos: [{ request_id: "creq_42", texto: "PED-0042 · 24/11/2026 · 100 itens · 2.000 peças · Aprovada" }],
    escolhido: "creq_42", onEscolher: noop, estado: "repouso", erro: null, onAdotar: noop, onFechar: noop,
    lendo: false, falhouLeitura: false, temAnteriores: false, lendoAnteriores: false, onLer: noop, onAnteriores: noop, repetir: false,
  };
  const render = async (extra: Partial<PropsDaAdocao>) => act(async () => { root.render(<AdotarPedidoDialogo {...props} {...extra} />); });
  try {
    await render({});
    const dialogo = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialogo.textContent).toContain("B2B Conference DEMO-Banco Cerrado · 2027 · BTG Pactual");
    expect(dialogo.querySelector("select")?.selectedOptions[0]?.textContent).toBe(props.candidatos[0]!.texto);
    expect(await violacoesDeAcessibilidade(dialogo.outerHTML)).toEqual([]);
    await render({ candidatos: [], escolhido: "", lendo: true });
    expect(dialogo.querySelector('[role="status"]')?.textContent).toBe("Carregando pedidos…");
    await render({ candidatos: [], escolhido: "" });
    expect(dialogo.textContent).toContain(SEM_CANDIDATO);
    await render({ erro: "Escolha o pedido" });
    expect(dialogo.querySelector('[role="alert"]')?.textContent).toBe("Escolha o pedido");
    await render({ estado: "andamento" });
    expect(dialogo.textContent).toContain("Adotando…");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
