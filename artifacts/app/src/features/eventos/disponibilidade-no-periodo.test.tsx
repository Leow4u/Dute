// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ConsultaDoRascunho } from "@/lib/eventos/reserva";
import { preverReserva } from "@/lib/wms/eventos";
import { ItensDoEventoDialogo } from "@/pages/client/evento-itens-dialogo";
import { edicaoDaNecton } from "@/test/eventos-necton";
import { AvisoDaReserva } from "./aviso-da-reserva";
import { DisponibilidadeNoPeriodo, SaldoNoPeriodo } from "./disponibilidade-no-periodo";

const gate = vi.hoisted(() => ({ ligado: true }));
vi.mock("@/lib/eventos/reserva", async (importar) => ({
  ...await importar<typeof import("@/lib/eventos/reserva")>(),
  get RESERVA_POR_PERIODO() { return gate.ligado; },
}));
vi.mock("@/lib/wms/eventos", () => ({ preverReserva: vi.fn() }));

const espelho = { sku_code: "MAT-014", quantity: 1 };
const janeiro: ConsultaDoRascunho = { customer_code: "Cliente Teste", separation_date: "2027-01-26", return_date: "2027-01-30", items: [espelho] };
const painel = document.createElement("div");
let raiz: ReturnType<typeof createRoot>;
let cache: QueryClient;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  gate.ligado = true;
  vi.mocked(preverReserva).mockReset();
  raiz = createRoot(painel);
  cache = new QueryClient();
});
afterEach(async () => {
  await act(async () => raiz.unmount());
  cache.clear();
  vi.unstubAllGlobals();
});
async function mostrar(consulta: ConsultaDoRascunho | null | undefined, aviso = false) {
  await act(async () => raiz.render(
    <QueryClientProvider client={cache}>
      {aviso && <AvisoDaReserva consulta={consulta ?? null} />}
      <DisponibilidadeNoPeriodo consulta={consulta}>
        <SaldoNoPeriodo sku={espelho.sku_code} />
      </DisponibilidadeNoPeriodo>
    </QueryClientProvider>,
  ));
}

it("identifica o conflito para o espelho e atualiza o disponível ao trocar o período", async () => {
  vi.mocked(preverReserva).mockResolvedValueOnce({
    items: [{ ...espelho, available: 0 }], message: "Conflito ao confirmar.",
    conflicts: [{ sku_code: espelho.sku_code, event_id: "evento-teste", event_name: "Feira de janeiro",
      separation_date: janeiro.separation_date, return_date: janeiro.return_date, quantity: 1, overdue: false, blocked_through: "2027-01-31" }],
  }).mockResolvedValueOnce({ items: [{ ...espelho, available: 1 }], conflicts: [], message: "" });
  await mostrar(janeiro, true);
  await vi.waitFor(() => expect(painel.textContent).toContain("Feira de janeiro · 26/01/2027 a 30/01/2027 · conferência até 31/01/2027"));
  expect(painel.textContent).toContain("Disponível no período · 0");
  expect(preverReserva).toHaveBeenCalledTimes(1);
  await mostrar({ ...janeiro, separation_date: "2027-02-10", return_date: "2027-02-12" }, true);
  await vi.waitFor(() => expect(painel.textContent).toBe("Disponível no período · 1"));
  expect(preverReserva).toHaveBeenCalledTimes(2);
});

it("consulta apenas os itens pedidos em lotes de até 100, inclusive um SKU repetido no detalhe", async () => {
  const outros = Array.from({ length: 100 }, (_, n) => ({ sku_code: "SKU-" + n, quantity: 1 }));
  vi.mocked(preverReserva).mockResolvedValue({ items: [], conflicts: [], message: "" });
  await mostrar({ ...janeiro, items: [espelho, ...outros, { ...espelho, quantity: 2 }] });
  expect(vi.mocked(preverReserva).mock.calls.map(([consulta]) => "items" in consulta && consulta.items.length)).toEqual([100, 1]);
  expect(preverReserva).toHaveBeenCalledWith({ ...janeiro, items: [{ ...espelho, quantity: 2 }, ...outros.slice(0, 99)] });
  await vi.waitFor(() => expect(painel.textContent).toContain("Consulta indisponível"));
});

it("mostra o saldo na linha do tamanho e compartilha a prévia do diálogo de itens", async () => {
  const exemplo = edicaoDaNecton();
  const item = { ...exemplo.itens[0], ...espelho, product_name: "Espelho de teste" };
  vi.mocked(preverReserva).mockResolvedValue({ items: [{ ...espelho, available: 3 }], conflicts: [], message: "" });
  await act(async () => raiz.render(
    <QueryClientProvider client={cache}>
      <ItensDoEventoDialogo edicao={{ ...exemplo, itens: [item] }}
        onFechar={() => {}} onEscolherMais={() => {}} onMudar={() => {}} />
    </QueryClientProvider>,
  ));
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"] li')?.textContent).toContain("Disponível no período · 3"));
  expect(preverReserva).toHaveBeenCalledTimes(1);
});

it("distingue datas incompletas, resposta pendente e falha de um saldo zero", async () => {
  await mostrar(null);
  expect(preverReserva).not.toHaveBeenCalled();
  expect(painel.textContent).toContain("Informe as datas");
  let falhar!: (erro: Error) => void;
  vi.mocked(preverReserva).mockImplementation(() => new Promise((_resolve, reject) => { falhar = reject; }));
  await mostrar(janeiro);
  expect(painel.textContent).toBe("Disponível no período · Consultando…");
  await act(async () => falhar(new Error("Sem conexão")));
  await vi.waitFor(() => expect(painel.textContent).toBe("Disponível no período · Consulta indisponível"));
});

it("preserva o pedido avulso e não consulta com a liberação desligada", async () => {
  await mostrar(undefined);
  expect(painel.textContent).toBe("");
  gate.ligado = false;
  await mostrar(janeiro);
  expect(painel.textContent).toBe("");
  expect(preverReserva).not.toHaveBeenCalled();
});
