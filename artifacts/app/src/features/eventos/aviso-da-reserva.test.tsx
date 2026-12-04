// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { consultaDoRascunho, type ConsultaDaReserva } from "@/lib/eventos/reserva";
import { preverReserva } from "@/lib/wms/eventos";
import { AvisoDaReserva } from "./aviso-da-reserva";

vi.mock("@/lib/eventos/reserva", async (importar) => ({
  ...await importar<typeof import("@/lib/eventos/reserva")>(), RESERVA_POR_PERIODO: true,
}));
vi.mock("@/lib/wms/eventos", () => ({ preverReserva: vi.fn() }));

it("mostra o compromisso no período escolhido e remove o aviso ao mudar a data", async () => {
  const itens = [{ sku_code: "SKU-TESTE", quantity: 2 }];
  const consulta = (dia: string) => consultaDoRascunho([
    { tipo: "entrega_no_local", data: dia },
    { tipo: "retorno_ao_estoque", data: dia },
  ], itens, "Cliente de teste");
  const aviso = "Evento de teste compromete 2 unidades de 10/02/2027 a 12/02/2027.";
  vi.mocked(preverReserva).mockResolvedValueOnce({ message: aviso, conflicts: [], items: [] })
    .mockResolvedValueOnce({ message: "", conflicts: [], items: [] });
  const consultas = new QueryClient();
  const painel = document.createElement("div");
  const raiz = createRoot(painel);
  async function mostrar(entrada: ConsultaDaReserva | null) {
    await act(async () => { raiz.render(<QueryClientProvider client={consultas}><AvisoDaReserva consulta={entrada} /></QueryClientProvider>); });
  }
  try {
    await mostrar(consulta("2027-02-12"));
    await vi.waitFor(() => expect(painel.querySelector('[role="status"]')?.textContent).toBe(aviso));
    expect(preverReserva).toHaveBeenCalledWith({ customer_code: "Cliente de teste", separation_date: "2027-02-11", return_date: "2027-02-12", items: itens });
    await mostrar(consulta("2027-02-20"));
    await vi.waitFor(() => expect(preverReserva).toHaveBeenCalledTimes(2));
    expect(painel.textContent).toBe("");
    await mostrar(null);
    expect(preverReserva).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => raiz.unmount());
    consultas.clear();
  }
});
