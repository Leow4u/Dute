// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import type { BillingReviewEdit } from "@workspace/api-client-react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

import { CABECALHO_DO_CLIENTE } from "@/lib/active-customer";

/**
 * O Fechamento do mês mostra e grava no cliente ativo desta aba. Antes, a
 * leitura ficava guardada só pelo mês, e a emissão, o pagamento e as
 * quantidades iam para o cliente que estivesse guardado no aparelho na hora
 * do clique: trocar o cliente (aqui ou em outra aba) deixava na tela o mês
 * de um cliente, e "Emitir" congelava e publicava o de outro.
 */

const estado = vi.hoisted(() => ({
  cliente: "BTG Pactual",
  papel: "admin",
  origemParcial: false,
  palletsNoMes: undefined as number | undefined,
  emitida: false,
  servicosAdicionais: 0,
  quantidadesLegadas: {} as Record<number, number>,
  novaApuracaoAposSalvar: false,
  salvas: {} as Record<string, BillingReviewEdit[]>,
  versoes: {} as Record<string, number>,
  enviada: null as null | { expected_review_version: string; review_items?: BillingReviewEdit[] },

  chamadas: [] as Array<{ metodo: string; caminho: string; cliente: string | null }>,
}));

vi.mock("@/lib/active-customer-context", () => ({
  useActiveCustomer: () => ({ code: estado.cliente, isLoading: false }),
}));

vi.mock("@/lib/auth", () => ({
  useAppUser: () => ({ user: { uid: "fin-1", publicMetadata: { role: estado.papel } }, isLoaded: true }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: () => undefined }) }));

import Billing from "./billing";

/** O total de setembro de cada cliente, para ver de quem é o mês na tela. */
const TOTAL: Record<string, number> = { "BTG Pactual": 48_210, "Itaú": 1_350 };

function periodo(cliente: string, competencia = "2026-09") {
  const chave = `${cliente}/${competencia}`;
  const salvas = estado.salvas[chave] ?? [];
  const revisao = (id: number, original: number) => {
    const edit = salvas.find((r) => r.price_list_id === id);
    const detalhe = id === 1 && estado.palletsNoMes !== undefined ? { furniture_pallet_qty: edit?.furniture_pallet_qty ?? null } : {};
    return { ...detalhe, price_list_id: id, suggested_qty: original, override_qty: edit?.override_qty ?? null, internal_note: edit?.internal_note ?? null,
      pending_reason: estado.origemParcial && id === 1 && edit?.override_qty == null ? "Confirme a quantidade a cobrar. A apuração automática está incompleta." : null };
  };
  const extras = Array.from({ length: estado.servicosAdicionais }, (_, i) => revisao(i + 3, estado.quantidadesLegadas[i + 3] ?? 0));
  const revisoes = [revisao(1, estado.palletsNoMes ?? 1), revisao(2, 0), ...extras];
  const itens = [
    { ...(estado.palletsNoMes === undefined ? {} : {furniture_pallet_qty: revisoes[0].furniture_pallet_qty}),
      price_list_id: 1, item: "Posição palete", unidade: "posição", qtde: revisoes[0].override_qty ?? revisoes[0].suggested_qty, valor_unit: TOTAL[cliente], auto: true, auto_source: "posicoes" },
    { price_list_id: 2, item: "Etiquetagem", unidade: "peça", qtde: revisoes[1].override_qty ?? 0, valor_unit: 1.25, auto: false, auto_source: null },
    ...extras.map((r) => ({ price_list_id: r.price_list_id, item: `Serviço ${r.price_list_id}`, unidade: "peça", qtde: r.override_qty ?? r.suggested_qty, valor_unit: 1, auto: false, auto_source: null })),
  ].map((l) => ({ ...l, total: l.qtde * l.valor_unit }));
  const total = itens.reduce((sum, l) => sum + l.total, 0);
  return {
    competencia, status: estado.emitida ? "emitido" : "aberto", custo_estoque: 0, ad_valorem_rate: 0, total,
    grupos: [{ grupo: "Armazenagem", total, itens }],
    review_version: `v${estado.versoes[chave] ?? 1}-${cliente}`,
    review_items: estado.emitida ? [] : revisoes,
    evidence: {posicoes: {source:"Contagem",status:estado.origemParcial ? "partial" : "verified",description:"Posições contadas no mês",record_count:1,unresolved_count:estado.origemParcial ? 1 : 0,
      references:[{id:"INV-123",quantity:1,date:"2026-09-08",stock_id:"store"}]}},
    emission: { can_emit: true, available_from: "2026-10-01" },
  };
}

function resposta(corpo: unknown) {
  return new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });
}

let raiz: Root | null = null;
let container: HTMLDivElement | null = null;
let consultas: QueryClient;

async function esperar(condicao: () => boolean, oQue: string) {
  for (let volta = 0; volta < 50; volta += 1) {
    if (condicao()) return;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  throw new Error(`Não aconteceu: ${oQue}`);
}

async function mostrar() {
  await act(async () =>
    raiz!.render(
      <QueryClientProvider client={consultas}>
        <Router ssrPath="/faturamento">
          <Billing />
        </Router>
      </QueryClientProvider>,
    ),
  );
}

/** O botão pelo rótulo: o texto inteiro, ou a camada atual do BotaoDeAcao (o Emitir da confirmação). */
function botao(texto: string) {
  const achado = [...document.querySelectorAll("button")].find(
    (item) => item.textContent?.trim() === texto || item.querySelector(".botao-acao-camada[data-atual]")?.textContent?.trim() === texto,
  );
  if (!achado) throw new Error(`Sem o botão ${texto}`);
  return achado;
}

const textoDaTela = () => container!.textContent ?? "";
const leiturasDo = (cliente: string) =>
  estado.chamadas.filter((chamada) => chamada.metodo === "GET" && chamada.caminho === "/api/billing/periods/2026-09" && chamada.cliente === cliente);

beforeEach(() => {
  estado.cliente = "BTG Pactual";
  estado.papel = "admin";
  estado.origemParcial = false;
  estado.palletsNoMes = undefined;
  estado.emitida = false;
  estado.servicosAdicionais = 0;
  estado.quantidadesLegadas = {};
  estado.novaApuracaoAposSalvar = false;
  estado.salvas = {};
  estado.versoes = {};
  estado.enviada = null;
  estado.chamadas = [];
  window.history.replaceState(null, "", "/faturamento?competencia=2026-09");
  // Outra aba guardou o Itaú como cliente ativo neste aparelho.
  window.localStorage.setItem("dute.active-customer.fin-1", "Itaú");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(entrada), window.location.origin);
      const metodo = (init?.method ?? "GET").toUpperCase();
      const cliente = new Headers(init?.headers).get(CABECALHO_DO_CLIENTE);
      estado.chamadas.push({ metodo, caminho: url.pathname, cliente });
      if (url.pathname === "/api/billing/periods") return resposta({ items: [] });
      const match = url.pathname.match(/^\/api\/billing\/periods\/(\d{4}-\d{2})(?:\/(emit|manual))?$/);
      if (match) {
        const codigo = cliente ?? "BTG Pactual";
        const competencia = match[1];
        const chave = `${codigo}/${competencia}`;
        if (!match[2]) return resposta(periodo(codigo, competencia));
        const body = JSON.parse(String(init?.body));
        estado.enviada = body;
        if (match[2] === "manual") {
          estado.salvas[chave] = body.review_items;
          estado.versoes[chave] = (estado.versoes[chave] ?? 1) + 1;
        }
        const versaoGravada = periodo(codigo, competencia).review_version;
        if (match[2] === "manual" && estado.novaApuracaoAposSalvar) estado.versoes[chave]++;
        return resposta({ ok: true, review_version: versaoGravada });
      }
      throw new Error(`Rota inesperada: ${metodo} ${url.pathname}`);
    }),
  );
  consultas = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  container = document.createElement("div");
  document.body.appendChild(container);
  raiz = createRoot(container);
});

afterEach(() => {
  act(() => raiz?.unmount());
  container?.remove();
  raiz = null;
  container = null;
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

async function abrirManual() {
  const lancar = container!.querySelector<HTMLButtonElement>('[aria-label="Lançar Etiquetagem"]');
  if (lancar?.getAttribute("aria-expanded") === "false") await act(async () => lancar.click());
}

function campo(nome: string) {
  const input = container!.querySelector<HTMLInputElement>(`input[aria-label="${nome}"]`);
  if (!input) throw new Error(`Campo ausente: ${nome}`);
  return input;
}

async function digitar(nome: string, valor: string) {
  if (nome === "Quantidade de Etiquetagem") await abrirManual();
  await act(async () => {
    const input = campo(nome);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("o Fechamento do mês grava no cliente que mostra", () => {
  it("lê o mês do cliente ativo e emite para ele, não para o guardado por outra aba", async () => {
    await mostrar();
    await esperar(() => textoDaTela().includes("48.210,00"), "o mês da BTG na tela");
    expect(leiturasDo("BTG Pactual").length).toBeGreaterThan(0);

    await act(async () => botao("Validar e publicar").click());
    await esperar(() => Boolean(document.querySelector('[role="alertdialog"]')), "a confirmação");
    const confirmar = [...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')].find((b) => b.textContent?.includes("Validar e publicar"));
    expect(confirmar).toBeDefined();
    await act(async () => confirmar!.click());
    await esperar(() => estado.chamadas.some((chamada) => chamada.caminho.endsWith("/emit")), "a emissão");

    const emissoes = estado.chamadas.filter((chamada) => chamada.caminho.endsWith("/emit"));
    expect(estado.enviada).toEqual({ expected_review_version: "v1-BTG Pactual" });
    expect(emissoes).toEqual([{ metodo: "POST", caminho: "/api/billing/periods/2026-09/emit", cliente: "BTG Pactual" }]);
  });

  it("o financeiro pode preparar a competência, mas só a administração pode validar e publicar", async () => {
    estado.papel = "financeiro";
    await mostrar();
    await esperar(() => textoDaTela().includes("48.210,00"), "o mês com acesso de preparo");
    expect(botao("Ajustar")).toBeTruthy();
    expect(textoDaTela()).not.toContain("Validar e publicar");
  });

  it("oferece os fretes antes da lista de serviços do mês", async () => {
    await mostrar();
    await esperar(() => textoDaTela().includes("Etiquetagem"), "os serviços");
    const fretes = botao("Fretes dos pedidos da competência");
    const lancar = botao("Lançar");
    expect(fretes.compareDocumentPosition(lancar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("preserva rascunhos ao trocar de mês e cliente, sem emprestar um rascunho à outra conta", async () => {
    await mostrar();
    await esperar(() => textoDaTela().includes("Etiquetagem"), "os serviços");
    await abrirManual();
    expect(campo("Quantidade de Etiquetagem").value).toBe("0");
    await digitar("Quantidade de Etiquetagem", "8");
    expect(container!.querySelector('a[href*="/faturamento/fatura"]')).toBeNull();
    await digitar("Competência", "2026-08");
    await esperar(() => container!.querySelector('a[href*="competencia=2026-08"]') !== null, "o outro mês");
    await abrirManual();
    expect(campo("Quantidade de Etiquetagem").value).toBe("0");
    await digitar("Quantidade de Etiquetagem", "3");
    await digitar("Competência", "2026-09");
    await esperar(() => campo("Quantidade de Etiquetagem").value === "8", "o rascunho de setembro");
    estado.cliente = "Itaú";
    await mostrar();
    await esperar(() => textoDaTela().includes("1.350,00"), "o outro cliente");
    await abrirManual();
    expect(campo("Quantidade de Etiquetagem").value).toBe("0");
    estado.cliente = "BTG Pactual";
    await mostrar();
    await esperar(() => campo("Quantidade de Etiquetagem").value === "8", "o rascunho do cliente original");
  });

  it("mostra o serviço manual zerado, filtra exceções e exige justificar uma quantidade automática antes de publicar", async () => {
    estado.origemParcial = true;
    await mostrar();
    await esperar(() => textoDaTela().includes("Etiquetagem"), "as duas linhas");
    expect(botao("Validar e publicar").disabled).toBe(true);
    await act(async () => container!.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    expect(textoDaTela()).not.toContain("Etiquetagem");
    await act(async () => container!.querySelector("summary")!.click());
    expect(container!.querySelector("details[open]")?.textContent).toContain("INV-123");
    await act(async () => botao("Ajustar").click());
    await digitar("Quantidade de Posição palete", "2");
    expect(textoDaTela()).toContain("Informe o motivo do ajuste da quantidade automática");
    await digitar("Motivo interno de Posição palete", "Inventário conciliado");
    expect(container!.querySelector('a[href*="/faturamento/fatura"]')).toBeNull();
    expect(botao("Validar e publicar").disabled).toBe(true);
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => Boolean(container!.querySelector('a[href*="review_version=v2-"]')), "a prévia salva na revisão correta");
    expect(textoDaTela()).toContain("96.420,00");
    expect(botao("Validar e publicar").disabled).toBe(false);
    expect(estado.enviada?.review_items).toEqual([
      { price_list_id: 1, override_qty: 2, internal_note: "Inventário conciliado" },
    ]);
  });

  it("detalha os pallets de móveis na linha existente e preserva tarifa, quantidade cobrada e total", async () => {
    estado.palletsNoMes = 8;
    estado.papel = "financeiro";
    await mostrar();
    await esperar(() => textoDaTela().includes("Pallets de móveis não informados"), "a linha habilitada");
    expect(container!.querySelectorAll("article")).toHaveLength(2);
    const servico = container!.querySelector('article[aria-label="Posição palete"]')!;
    const valores = [...servico.querySelectorAll("dd")].map((el) => el.textContent);
    await act(async () => botao("Ajustar").click());
    await digitar("Pallets de móveis", "3");
    expect(container!.querySelector('a[href*="/faturamento/fatura"]')).toBeNull();
    expect(textoDaTela()).not.toContain("obrigatório para publicar");
    expect(textoDaTela()).not.toContain("Validar e publicar");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => textoDaTela().includes("Pallets de móveis · 3 de 8 no total"), "o detalhamento relido");
    expect(estado.enviada?.review_items).toEqual([{price_list_id:1,override_qty:null,internal_note:null,furniture_pallet_qty:3}]);
    expect([...servico.querySelectorAll("dd")].map((el) => el.textContent)).toEqual(valores);
    expect(container!.querySelectorAll("article")).toHaveLength(2);
    await act(async () => botao("Lançar").click());
    expect(container!.querySelector('article[aria-label="Etiquetagem"]')?.textContent).not.toContain("Pallets de móveis");
  });

  it("mantém zero explícito e permite limpar apenas o detalhamento sem mudar a quantidade original", async () => {
    estado.palletsNoMes = 8;
    estado.salvas["BTG Pactual/2026-09"] = [{price_list_id:1,override_qty:null,internal_note:null,furniture_pallet_qty:0}];
    await mostrar();
    await esperar(() => textoDaTela().includes("Pallets de móveis · 0 de 8 no total"), "zero confirmado");
    await act(async () => botao("Ajustar").click());
    expect(campo("Pallets de móveis").value).toBe("0");
    await digitar("Pallets de móveis", "");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => textoDaTela().includes("Pallets de móveis não informados"), "o detalhe removido");
    expect(estado.enviada?.review_items).toEqual([{price_list_id:1,override_qty:null,internal_note:null,furniture_pallet_qty:null}]);
  });

  it("verifica valores inteiros e o limite pelo total em edição antes de salvar", async () => {
    estado.palletsNoMes = 8;
    await mostrar();
    await esperar(() => textoDaTela().includes("Pallets de móveis não informados"), "o serviço de pallets");
    await act(async () => botao("Ajustar").click());
    for (const invalida of ["-1", "2.5", "9"]) {
      await digitar("Pallets de móveis", invalida);
      expect(campo("Pallets de móveis").getAttribute("aria-invalid")).toBe("true");
      expect(botao("Salvar quantidades").getAttribute("aria-disabled")).toBe("true");
    }
    const moveis = campo("Pallets de móveis");
    Object.defineProperty(moveis, "validity", { configurable: true, value: { badInput: true } });
    await digitar("Pallets de móveis", "");
    expect(moveis.getAttribute("aria-invalid")).toBe("true");
    expect(botao("Salvar quantidades").getAttribute("aria-disabled")).toBe("true");
    Reflect.deleteProperty(moveis, "validity");
    await digitar("Pallets de móveis", "3");
    await digitar("Quantidade de Posição palete", "2");
    expect(campo("Pallets de móveis").getAttribute("aria-invalid")).toBe("true");
    await digitar("Quantidade de Posição palete", "4.5");
    expect(campo("Quantidade de Posição palete").getAttribute("aria-invalid")).toBe("true");
    await digitar("Quantidade de Posição palete", "5");
    expect(campo("Pallets de móveis").hasAttribute("aria-invalid")).toBe(false);
    expect(estado.enviada).toBeNull();
  });

  it("exibe no histórico o detalhe congelado da linha habilitada, sem campos de edição ou serviço adicional", async () => {
    estado.emitida = true;
    estado.palletsNoMes = 8;
    estado.salvas["BTG Pactual/2026-09"] = [{price_list_id:1,override_qty:null,internal_note:null,furniture_pallet_qty:3}];
    await mostrar();
    await esperar(() => textoDaTela().includes("Pallets de móveis · 3 de 8 no total"), "a fatura congelada");
    expect(container!.querySelector('input[aria-label="Pallets de móveis"]')).toBeNull();
    expect(container!.querySelectorAll("article")).toHaveLength(2);
    expect(container!.querySelectorAll('article button')).toHaveLength(0);
    await act(async () => container!.querySelector<HTMLInputElement>('[type="checkbox"]')!.click());
    expect(container!.querySelectorAll("article")).toHaveLength(1);
    expect(textoDaTela()).toContain("Pallets de móveis · 3 de 8 no total");
  });

  it("preserva um detalhamento zerado salvo ao lançar outro serviço", async () => {
    estado.palletsNoMes = 8;
    const anterior = {price_list_id:1,override_qty:null,internal_note:null,furniture_pallet_qty:0};
    estado.salvas["BTG Pactual/2026-09"] = [anterior];
    await mostrar();
    await esperar(() => textoDaTela().includes("Pallets de móveis · 0 de 8 no total"), "a revisão");
    await digitar("Quantidade de Etiquetagem", "1");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => Boolean(container!.querySelector('a[href*="review_version=v2-"]')), "a outra linha gravada");
    expect(estado.enviada?.review_items).toEqual([anterior, {price_list_id:2,override_qty:1,internal_note:null}]);
  });

  it("em 201 serviços envia só o novo ajuste e os lançamentos efetivos já salvos", async () => {
    estado.servicosAdicionais = 199;
    estado.quantidadesLegadas = { 5: 7, 6: 9 };
    const lancamentos = [
      { price_list_id: 3, override_qty: 0, internal_note: "Zero confirmado" },
      { price_list_id: 4, override_qty: 2, internal_note: null },
      { price_list_id: 5, override_qty: null, internal_note: "Observação legada" },
    ];
    estado.salvas["BTG Pactual/2026-09"] = lancamentos;
    await mostrar();
    await esperar(() => container!.querySelectorAll("article").length === 201, "a tabela com 201 serviços");
    await digitar("Quantidade de Etiquetagem", "8");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => Boolean(container!.querySelector('a[href*="review_version=v2-"]')), "a revisão gravada");
    expect(estado.enviada).toEqual({
      expected_review_version: "v1-BTG Pactual",
      review_items: [{ price_list_id: 2, override_qty: 8, internal_note: null }, ...lancamentos],
    });
    expect(container!.querySelector('article[aria-label="Serviço 5"]')?.textContent).toContain("7 peça");
    expect(container!.querySelector('article[aria-label="Serviço 6"]')?.textContent).toContain("9 peça");
  });

  it("explica o limite antes de gravar 201 ajustes e permite restaurar um lançamento para salvar os outros 200", async () => {
    estado.servicosAdicionais = 199;
    estado.salvas["BTG Pactual/2026-09"] = Array.from({length: 201}, (_, i) => i + 1)
      .filter((id) => id !== 2)
      .map((id) => ({ price_list_id: id, override_qty: 1, internal_note: id === 1 ? "Conferido" : null }));
    await mostrar();
    await esperar(() => container!.querySelectorAll("article").length === 201, "a tabela completa");
    await digitar("Quantidade de Etiquetagem", "8");
    expect(textoDaTela()).toContain("O máximo é de 200");
    expect(botao("Salvar quantidades").getAttribute("aria-disabled")).toBe("true");
    await act(async () => botao("Salvar quantidades").click());
    expect(estado.enviada).toBeNull();
    const servico = container!.querySelector<HTMLElement>('article[aria-label="Serviço 3"]')!;
    await act(async () => servico.querySelector<HTMLButtonElement>('[aria-label="Lançar Serviço 3"]')!.click());
    await act(async () => Array.from(servico.querySelectorAll("button")).find((el) => el.textContent === "Restaurar lançamento")!.click());
    expect(textoDaTela()).not.toContain("O máximo é de 200");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => Boolean(container!.querySelector('a[href*="review_version=v2-"]')), "a revisão com 200 ajustes");
    expect(estado.enviada?.review_items).toHaveLength(200);
    expect(estado.enviada?.review_items?.some((r) => r.price_list_id === 3)).toBe(false);
  });

  it("mantém a validação única depois da lista e oferece um atalho para as ações da competência", async () => {
    estado.servicosAdicionais = 4;
    await mostrar();
    await esperar(() => container!.querySelectorAll("article").length === 6, "os serviços");
    const artigos = container!.querySelectorAll("article");
    const publicar = botao("Validar e publicar");
    expect(artigos[artigos.length - 1].compareDocumentPosition(publicar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const atalho = [...container!.querySelectorAll("a")].find((a) => a.textContent === "Ir para ações");
    const destino = document.getElementById(decodeURIComponent(atalho!.hash.slice(1)))!;
    expect(destino.tabIndex).toBe(-1);
    expect(destino.parentElement?.contains(publicar)).toBe(true);
    expect(container!.querySelectorAll('input[type="month"]')).toHaveLength(1);
  });

  it("restaurar a única quantidade ajustada salva uma lista vazia e confere a apuração restaurada", async () => {
    estado.salvas["BTG Pactual/2026-09"] = [{ price_list_id: 1, override_qty: 0, internal_note: "Ajuste anterior" }];
    await mostrar();
    await esperar(() => textoDaTela().includes("Ajuste anterior"), "o ajuste salvo");
    await act(async () => botao("Ajustar").click());
    await act(async () => botao("Restaurar apuração").click());
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => Boolean(container!.querySelector('a[href*="review_version=v2-"]')), "a apuração restaurada");
    expect(estado.enviada?.review_items).toEqual([]);
    expect(textoDaTela()).toContain("48.210,00");
  });

  it("reler uma versão diferente preserva a edição e exige rever a base antes de gravar", async () => {
    await mostrar();
    await esperar(() => textoDaTela().includes("Etiquetagem"), "o mês");
    await digitar("Quantidade de Etiquetagem", "4");
    estado.versoes["BTG Pactual/2026-09"] = 2;
    await act(async () => { await consultas.invalidateQueries(); });
    await esperar(() => textoDaTela().includes("Os dados salvos mudaram"), "o conflito entre revisões");
    expect(campo("Quantidade de Etiquetagem").value).toBe("4");
    expect(botao("Salvar quantidades").getAttribute("aria-disabled")).toBe("true");
    await act(async () => botao("Usar a revisão atual").click());
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => estado.enviada !== null, "a revisão conciliada");
    expect(estado.enviada?.expected_review_version).toBe("v2-BTG Pactual");
  });

  it("não libera a prévia como salva quando a apuração muda entre a gravação e a releitura", async () => {
    estado.novaApuracaoAposSalvar = true;
    await mostrar();
    await esperar(() => textoDaTela().includes("Etiquetagem"), "o mês");
    await digitar("Quantidade de Etiquetagem", "5");
    await act(async () => botao("Salvar quantidades").click());
    await esperar(() => textoDaTela().includes("Os dados salvos mudaram"), "a nova apuração");
    expect(campo("Quantidade de Etiquetagem").value).toBe("5");
    expect(container!.querySelector('a[href*="/faturamento/fatura"]')).toBeNull();
    expect(botao("Validar e publicar").disabled).toBe(true);
  });

  it("trocar o cliente ativo troca o mês da tela, que não fica com o do anterior", async () => {
    await mostrar();
    await esperar(() => textoDaTela().includes("48.210,00"), "o mês da BTG na tela");

    estado.cliente = "Itaú";
    await mostrar();
    await esperar(() => textoDaTela().includes("1.350,00"), "o mês do Itaú na tela");
    expect(textoDaTela()).not.toContain("48.210,00");
    expect(leiturasDo("Itaú").length).toBeGreaterThan(0);
  });
});
