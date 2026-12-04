// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Dialog } from "@/components/ui/dialog";
import { periodoDaEdicao } from "@/lib/eventos/cronograma";
import { faltasDeSaldo, textoDasFaltas, type ProdutoDoEstoque } from "@/lib/eventos/itens";
import type { EdicaoView, ItemDaEdicao, ItemView } from "@/lib/eventos/tipos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { botaoPeloRotulo, depoisDoToqueDuplo, textosVisiveis } from "@/test/botoes";
import { edicaoDaDemoCerrado } from "@/test/eventos-demo-cerrado";
import { textosForaDaLista } from "@/test/textos";

// A faixa e o painel não gravam: quem grava é a tela, pela gravação dos itens.
vi.mock("@/lib/wms/eventos", () => ({ salvarEdicao: () => Promise.reject(new Error("A faixa e o painel não gravam.")) }));

import { FaixaDoEvento, PainelDoEvento } from "./estoque-evento";

/**
 * A faixa do evento e o painel "Itens do evento" do Estoque montando o evento
 * (docs/mockups/EventosPortalEstoque.dc.html; parte 5 dos Eventos, itens 19 a
 * 24 do plano), sozinhos: os textos da prancha, a lista em vigor no lugar do
 * documento, os singulares, o vazio, a busca, o SKU que saiu do Estoque, o
 * contador de 1 a LIMITES.quantidade e o X da gaveta travado pela gravação.
 * Dados sintéticos.
 */

function lida(item: ItemDaEdicao): ItemView {
  return {
    sku_code: item.sku_code,
    client_item_code: item.client_item_code ?? null,
    product_name: item.product_name,
    size: item.size ?? null,
    category: item.category ?? null,
    quantity: item.quantity,
    foi: null,
    voltou: null,
    avariadas: null,
    nao_voltaram: null,
    observacao: null,
  };
}

/** A polo Arpoador da DEMO-Banco Cerrado em P, M, G e GG, com 120, 300, 200 e 80 no evento. */
const [POLO_P, POLO_M, POLO_G, POLO_GG] = edicaoDaDemoCerrado().itens.slice(0, 4);

/** Os 96 itens de enchimento: 95 de 13 peças e o último de 65, cada um sozinho na família. */
const ENCHIMENTO: ItemView[] = Array.from({ length: 96 }, (_, indice) => {
  const numero = String(indice + 1).padStart(3, "0");
  return lida({
    sku_code: `BTG-${String(indice + 5).padStart(6, "0")}`,
    client_item_code: `BRD-${numero}`,
    product_name: `Brinde DEMO-Banco Cerrado ${numero}`,
    size: null,
    category: "Brindes",
    quantity: indice === 95 ? 65 : 13,
  });
});

/** Na ordem em que entraram: o enchimento, depois a polo GG, P, G e M (a M por último, a primeira do painel, como na prancha). */
const ITENS: ItemView[] = [...ENCHIMENTO, POLO_GG, POLO_P, POLO_G, POLO_M];
/** A DEMO-Banco Cerrado com 100 itens e 2.000 peças. */
const EDICAO: EdicaoView = edicaoDaDemoCerrado({ itens: ITENS });

/** O livre de hoje da polo: falta na P (120 no evento) e na M (300); o enchimento tem 100 de cada. */
const LIVRE = new Map([
  [POLO_P.sku_code, 68],
  [POLO_M.sku_code, 284],
  [POLO_G.sku_code, 209],
  [POLO_GG.sku_code, 86],
]);
const FOTO_DA_POLO = "https://fotos.exemplo/polo-arpoador.jpg";
const PRODUTOS: ProdutoDoEstoque[] = ITENS.map((item) => ({
  sku: item.sku_code,
  clientItemCode: item.client_item_code,
  total: LIVRE.get(item.sku_code) ?? 100,
  available: LIVRE.get(item.sku_code) ?? 100,
  value: 0,
  photoUrl: item.sku_code === POLO_M.sku_code ? FOTO_DA_POLO : null,
}));

/** O balcão, sozinho na edição, com 1 no evento e 1 livre. */
const BALCAO = lida({ sku_code: "BTG-000201", client_item_code: "MAT-021", product_name: "Balcão de Recepção", size: null, category: "Móveis", quantity: 1 });
/** A caneca que saiu do Estoque (arquivada): o SKU não está nos produtos. */
const CANECA_FORA = lida({ sku_code: "BTG-000202", client_item_code: "B.0412.001.U", product_name: "Caneca DEMO-Banco Cerrado", size: null, category: "Brindes", quantity: 150 });

let raiz: Root | null = null;
let container: HTMLDivElement;
let chamadas: { quantidade: Array<[string, number]>; tirar: string[]; verTodos: number; voltar: number; alternar: number; fechar: number };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  chamadas = { quantidade: [], tirar: [], verTodos: 0, voltar: 0, alternar: 0, fechar: 0 };
  container = document.createElement("div");
  document.body.append(container);
  raiz = createRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => raiz?.unmount());
  raiz = null;
  container.remove();
  vi.unstubAllGlobals();
});

function montar(no: ReactNode) {
  act(() => raiz!.render(no));
}

function faixa(props: Partial<ComponentProps<typeof FaixaDoEvento>> = {}) {
  return (
    <FaixaDoEvento
      edicao={EDICAO}
      itens={EDICAO.itens}
      onVerTodos={() => {
        chamadas.verTodos += 1;
      }}
      onVoltar={() => {
        chamadas.voltar += 1;
      }}
      {...props}
    />
  );
}

function painel(props: Partial<ComponentProps<typeof PainelDoEvento>> = {}) {
  return (
    <PainelDoEvento
      edicao={EDICAO}
      itens={EDICAO.itens}
      produtos={PRODUTOS}
      expanded={false}
      onToggleExpanded={() => {
        chamadas.alternar += 1;
      }}
      onQuantidade={(item, quantidade) => chamadas.quantidade.push([item.sku_code, quantidade])}
      onTirar={(item) => chamadas.tirar.push(item.sku_code)}
      onVerTodos={() => {
        chamadas.verTodos += 1;
      }}
      onVoltar={() => {
        chamadas.voltar += 1;
      }}
      {...props}
    />
  );
}

const aFaixa = () => container.querySelector<HTMLElement>('[data-testid="faixa-do-evento"]')!;
const oPainel = () => container.querySelector<HTMLElement>('[data-testid="painel-do-evento"]')!;
const linhas = () => [...oPainel().querySelectorAll("li")];
const pelaEtiqueta = <T extends HTMLElement = HTMLElement>(rotulo: string) => container.querySelector<T>(`[aria-label="${rotulo}"]`);
const aBusca = () => oPainel().querySelector<HTMLInputElement>('input[type="search"]');
const contadorDe = (nome: string) => pelaEtiqueta<HTMLInputElement>(`Quantidade de ${nome}`)!;

function tocar(elemento: HTMLElement | null | undefined) {
  if (!elemento) throw new Error("O controle não está na tela.");
  act(() => elemento.click());
}

async function digitar(campo: HTMLInputElement, valor: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** As camadas do "Voltar ao evento" que não estão à vista: a espera da gravação e o "Conferir". */
const CAMADAS_DO_VOLTAR = ["Gravando no evento…", "Conferir"];

/**
 * As esperas à vista no rodapé: os "Gravando no evento…" e as caixas do indicador, sem as camadas escondidas do botão
 * de ação (o `textosVisiveis` junta os textos iguais e mostraria um só).
 */
function esperasNoRodape(raiz: ParentNode) {
  const aVista = (elemento: Element) => !elemento.closest('.botao-acao-camada[aria-hidden="true"]');
  const comOGerundio = [...raiz.querySelectorAll("*")].filter(
    (elemento) => aVista(elemento) && [...elemento.childNodes].some((no) => no.nodeType === Node.TEXT_NODE && no.textContent?.trim() === "Gravando no evento…"),
  );
  return { gerundios: comOGerundio.length, caixas: [...raiz.querySelectorAll("[data-spinner]")].filter(aVista).length };
}

const POLO = "Polo Masculino Piquet Arpoador";
const FALTA_DA_POLO = `Falta saldo em 2 itens: ${POLO} · P (no evento 120, disponível 68), ${POLO} · M (no evento 300, disponível 284)`;

describe("a faixa do evento (FaixaDoEvento)", () => {
  it("com o período: o evento, as datas e o total da lista em vigor, 'Ver os 100 itens' e 'Voltar ao evento'; textos e axe", async () => {
    montar(faixa());
    expect(periodoDaEdicao(EDICAO.cronograma)).toBe("28 e 29/01/2027");
    const textos = ["Montando o evento", "B2B Conference DEMO-Banco Cerrado", "· 28 e 29/01/2027 ·", "100 itens · 2.000 peças", "no evento", "Ver os 100 itens", "Voltar ao evento"];
    expect(textosVisiveis(aFaixa().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(aFaixa().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(aFaixa().querySelector("svg.lucide-calendar-days")?.getAttribute("aria-hidden")).toBe("true");
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
    tocar(botaoPeloRotulo(aFaixa(), "Ver os 100 itens"));
    tocar(botaoPeloRotulo(aFaixa(), "Voltar ao evento"));
    expect([chamadas.verTodos, chamadas.voltar]).toEqual([1, 1]);
  });

  it("sem data no cronograma, sem o trecho do período; a faixa conta a lista em vigor, não o documento; sem item, sem 'Ver os N itens'; com um, 'Ver o item'", () => {
    montar(faixa({ edicao: { ...EDICAO, cronograma: [] }, itens: ITENS.slice(0, 99) }));
    expect(textosVisiveis(aFaixa().outerHTML)).toEqual(["Montando o evento", "B2B Conference DEMO-Banco Cerrado", "·", "99 itens · 1.700 peças", "no evento", "Ver os 99 itens", "Voltar ao evento"]);
    montar(faixa({ itens: [] }));
    expect(textosVisiveis(aFaixa().outerHTML)).toEqual(["Montando o evento", "B2B Conference DEMO-Banco Cerrado", "· 28 e 29/01/2027 ·", "0 itens · 0 peças", "no evento", "Voltar ao evento"]);
    montar(faixa({ itens: [BALCAO] }));
    expect(textosVisiveis(aFaixa().outerHTML)).toEqual(["Montando o evento", "B2B Conference DEMO-Banco Cerrado", "· 28 e 29/01/2027 ·", "1 item · 1 peça", "no evento", "Ver o item", "Voltar ao evento"]);
  });

  it("'Voltar ao evento' esperando a gravação diz 'Gravando no evento…' aos 300 ms (relógio falso)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    try {
      montar(faixa({ estadoDoVoltar: "andamento" }));
      expect(textosVisiveis(aFaixa().outerHTML)).toContain("Voltar ao evento");
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(textosVisiveis(aFaixa().outerHTML)).toContain("Gravando no evento…");
      expect(textosVisiveis(aFaixa().outerHTML)).not.toContain("Voltar ao evento");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("o painel 'Itens do evento' (PainelDoEvento)", () => {
  it("com 100 itens, na coluna: o total, a falta de saldo, a busca, as seis linhas mais recentes com o nome e o tamanho, o código da família e o disponível, o contador e o X, 'Mostrando 6 de 100 itens', 'Ver os 100 itens' e o rodapé; sem o fechar; textos e axe", async () => {
    montar(painel());
    expect(textoDasFaltas(faltasDeSaldo(ITENS, PRODUTOS))).toBe(FALTA_DA_POLO);
    const textos = [
      "Itens do evento",
      "B2B Conference DEMO-Banco Cerrado · 100 itens · 2.000 peças",
      FALTA_DA_POLO,
      "Tela cheia",
      // O nome e o tamanho em pedaços: o nome repetido conta uma vez.
      POLO,
      "· M",
      "A.01.0809.002 · 284 disponíveis",
      "· G",
      "A.01.0809.002 · 209 disponíveis",
      "· P",
      "A.01.0809.002 · 68 disponíveis",
      "· GG",
      "A.01.0809.002 · 86 disponíveis",
      "Brinde DEMO-Banco Cerrado 096",
      "BRD-096 · 100 disponíveis",
      "Brinde DEMO-Banco Cerrado 095",
      "BRD-095 · 100 disponíveis",
      "Mostrando 6 de 100 itens",
      "Ver os 100 itens",
      "100 itens",
      "2.000 peças",
      "Voltar ao evento",
    ];
    expect(textosVisiveis(oPainel().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(oPainel().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(linhas()).toHaveLength(6);
    expect(linhas().map((linha) => linha.querySelector("[data-nome-da-linha]")?.textContent)).toEqual([
      `${POLO} · M`,
      `${POLO} · G`,
      `${POLO} · P`,
      `${POLO} · GG`,
      "Brinde DEMO-Banco Cerrado 096",
      "Brinde DEMO-Banco Cerrado 095",
    ]);
    expect([aBusca()?.placeholder, aBusca()?.getAttribute("aria-label")]).toEqual(["Buscar entre os 100 itens do evento", "Buscar entre os 100 itens do evento"]);
    const contador = contadorDe(`${POLO} · M`);
    expect([contador.value, contador.min, contador.max]).toEqual(["300", "1", "1000000"]);
    expect(pelaEtiqueta(`Tirar ${POLO} · M do evento`)).not.toBeNull();
    expect(pelaEtiqueta("Fechar itens do evento")).toBeNull();
    expect(linhas()[0].querySelector("img")?.getAttribute("src")).toBe(FOTO_DA_POLO);
    expect(linhas()[0].querySelector("img")?.getAttribute("alt")).toBe("");
    expect(linhas()[1].querySelector("img")).toBeNull();
    expect(oPainel().tagName).toBe("ASIDE");
    expect(document.getElementById(oPainel().getAttribute("aria-labelledby") ?? "")?.textContent).toBe("Itens do evento");
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("na tela cheia, todas as linhas, sem 'Mostrando…', e 'Recolher'; 'Tela cheia', 'Ver os 100 itens' e 'Voltar ao evento' chamam quem abriu o painel; textos e axe", async () => {
    montar(painel({ expanded: true }));
    expect(linhas()).toHaveLength(100);
    expect(textosVisiveis(oPainel().outerHTML).filter((texto) => !/^(?:Polo|A\.01|Brinde|BRD-|· )/.test(texto))).toEqual([
      "Itens do evento",
      "B2B Conference DEMO-Banco Cerrado · 100 itens · 2.000 peças",
      FALTA_DA_POLO,
      "Recolher",
      "Ver os 100 itens",
      "100 itens",
      "2.000 peças",
      "Voltar ao evento",
    ]);
    // O axe da tela cheia sobre oito linhas: as cem são a mesma linha repetida, e o axe nas cem leva segundos.
    montar(painel({ expanded: true, itens: ITENS.slice(-8) }));
    expect(linhas()).toHaveLength(8);
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
    montar(painel());
    tocar(botaoPeloRotulo(oPainel(), "Tela cheia"));
    tocar(botaoPeloRotulo(oPainel(), "Ver os 100 itens"));
    tocar(botaoPeloRotulo(oPainel(), "Voltar ao evento"));
    expect([chamadas.alternar, chamadas.verTodos, chamadas.voltar]).toEqual([1, 1, 1]);
  });

  it("a busca acha pelo nome e pelo código, sem acento, na ordem do painel; sem resultado, 'Nenhum item do evento com esse nome.'; textos e axe", async () => {
    montar(painel());
    await digitar(aBusca()!, "piquet arpoador");
    expect(linhas().map((linha) => linha.querySelector("[data-nome-da-linha]")?.textContent)).toEqual([`${POLO} · M`, `${POLO} · G`, `${POLO} · P`, `${POLO} · GG`]);
    expect(textosVisiveis(oPainel().outerHTML).filter((texto) => texto.startsWith("Mostrando"))).toEqual(["Mostrando 4 de 4 itens"]);
    await digitar(aBusca()!, "BRD-096");
    expect(linhas().map((linha) => linha.querySelector("span.font-semibold")?.textContent)).toEqual(["Brinde DEMO-Banco Cerrado 096"]);
    await digitar(aBusca()!, "caneca");
    const textos = [
      "Itens do evento",
      "B2B Conference DEMO-Banco Cerrado · 100 itens · 2.000 peças",
      FALTA_DA_POLO,
      "Tela cheia",
      "Nenhum item do evento com esse nome.",
      "Ver os 100 itens",
      "100 itens",
      "2.000 peças",
      "Voltar ao evento",
    ];
    expect(textosVisiveis(oPainel().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(oPainel().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("a lista que volta a caber no painel tira a busca e o que estava escrito: as linhas voltam todas", async () => {
    const sete = ITENS.slice(-7);
    montar(painel({ itens: sete }));
    await digitar(aBusca()!, "brinde");
    expect(linhas()).toHaveLength(3);
    montar(painel({ itens: sete.slice(1) }));
    expect(aBusca()).toBeNull();
    expect(linhas()).toHaveLength(6);
    montar(painel({ itens: sete }));
    expect(aBusca()?.value).toBe("");
    expect(linhas()).toHaveLength(6);
  });

  it("o nome da linha corta antes do tamanho: o nome num pedaço que encolhe e o tamanho num que não encolhe, para as linhas dos tamanhos da mesma família não ficarem iguais na coluna estreita; sem tamanho, um pedaço só", () => {
    montar(painel());
    const nomes = [...oPainel().querySelectorAll<HTMLElement>("[data-nome-da-linha]")];
    for (const nome of nomes) expect(nome.className.split(/\s+/)).toEqual(expect.arrayContaining(["flex", "min-w-0"]));
    // O texto inteiro não muda: o leitor de tela, o contador e o X dizem o mesmo nome com o tamanho.
    const comTamanho = (tamanho: string) => [
      [POLO, "truncate"],
      [` · ${tamanho}`, "shrink-0 whitespace-pre"],
    ];
    expect(Object.fromEntries(nomes.map((nome) => [nome.textContent, [...nome.children].map((pedaco) => [pedaco.textContent, pedaco.className])]))).toEqual({
      [`${POLO} · M`]: comTamanho("M"),
      [`${POLO} · G`]: comTamanho("G"),
      [`${POLO} · P`]: comTamanho("P"),
      [`${POLO} · GG`]: comTamanho("GG"),
      // Sem tamanho, o nome inteiro num pedaço só, que corta.
      "Brinde DEMO-Banco Cerrado 096": [["Brinde DEMO-Banco Cerrado 096", "truncate"]],
      "Brinde DEMO-Banco Cerrado 095": [["Brinde DEMO-Banco Cerrado 095", "truncate"]],
    });
  });

  it("com um item, os singulares: '1 item · 1 peça', '1 disponível', 'Mostrando 1 de 1 item' e 'Ver o item'; sem a busca e sem a falta; textos e axe", async () => {
    const uma = edicaoDaDemoCerrado({ itens: [BALCAO] });
    montar(painel({ edicao: uma, itens: uma.itens, produtos: [{ sku: BALCAO.sku_code, clientItemCode: "MAT-021", total: 1, available: 1, value: 0, photoUrl: null }] }));
    const textos = [
      "Itens do evento",
      "B2B Conference DEMO-Banco Cerrado · 1 item · 1 peça",
      "Tela cheia",
      "Balcão de Recepção",
      "MAT-021 · 1 disponível",
      "Mostrando 1 de 1 item",
      "Ver o item",
      "1 item",
      "1 peça",
      "Voltar ao evento",
    ];
    expect(textosVisiveis(oPainel().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(oPainel().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(aBusca()).toBeNull();
    expect(pelaEtiqueta<HTMLButtonElement>("Diminuir quantidade de Balcão de Recepção")?.disabled).toBe(true);
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("vazio: 'Nenhum item no evento', sem a busca, sem 'Mostrando…' e sem 'Ver os N itens'; o rodapé com o zero e 'Voltar ao evento'; textos e axe", async () => {
    const vazia = edicaoDaDemoCerrado({ itens: [] });
    montar(painel({ edicao: vazia, itens: [] }));
    const textos = ["Itens do evento", "B2B Conference DEMO-Banco Cerrado · 0 itens · 0 peças", "Tela cheia", "Nenhum item no evento", "0 itens", "0 peças", "Voltar ao evento"];
    expect(textosVisiveis(oPainel().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(oPainel().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(aBusca()).toBeNull();
    expect(linhas()).toEqual([]);
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("o item cujo SKU saiu do Estoque: a linha diz só o código, sem foto, e a falta o conta inteiro (disponível 0); textos e axe", async () => {
    const comCaneca = edicaoDaDemoCerrado({ itens: [CANECA_FORA] });
    montar(painel({ edicao: comCaneca, itens: comCaneca.itens }));
    const textos = [
      "Itens do evento",
      "B2B Conference DEMO-Banco Cerrado · 1 item · 150 peças",
      "Falta saldo em 1 item: Caneca DEMO-Banco Cerrado (no evento 150, disponível 0)",
      "Tela cheia",
      "Caneca DEMO-Banco Cerrado",
      "B.0412.001",
      "Mostrando 1 de 1 item",
      "Ver o item",
      "1 item",
      "150 peças",
      "Voltar ao evento",
    ];
    expect(textosVisiveis(oPainel().outerHTML)).toEqual(textos);
    expect(textosForaDaLista(oPainel().outerHTML, [...textos, ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(linhas()[0].querySelector("img")).toBeNull();
    expect(linhas()[0].querySelector("svg.lucide-package")?.getAttribute("aria-hidden")).toBe("true");
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  it("o contador da linha vai de 1 a LIMITES.quantidade: o + e o − mudam em um, o número digitado vale (cortado no limite), e o campo vazio ou o 0 não tira a linha nem muda nada; tirar é só pelo X", async () => {
    montar(painel());
    const nome = `${POLO} · M`;
    tocar(pelaEtiqueta(`Aumentar quantidade de ${nome}`));
    tocar(pelaEtiqueta(`Diminuir quantidade de ${nome}`));
    await digitar(contadorDe(nome), "");
    await digitar(contadorDe(nome), "0");
    expect(chamadas.quantidade).toEqual([
      [POLO_M.sku_code, 301],
      [POLO_M.sku_code, 299],
    ]);
    expect(linhas()).toHaveLength(6);
    await digitar(contadorDe(nome), "250");
    await digitar(contadorDe(nome), "2000000");
    expect(chamadas.quantidade.slice(2)).toEqual([
      [POLO_M.sku_code, 250],
      [POLO_M.sku_code, 1_000_000],
    ]);
    expect(chamadas.tirar).toEqual([]);
    tocar(pelaEtiqueta(`Tirar ${nome} do evento`));
    expect(chamadas.tirar).toEqual([POLO_M.sku_code]);
  });

  it("o duplo clique no X tira uma linha só: o X da linha que sobe para o lugar, ou o mesmo, dentro da janela do toque duplo, não tira; depois dela, tira", () => {
    montar(painel());
    // A linha sai na tela, e a de baixo sobe com o X no mesmo ponto: o segundo clique cai nele.
    tocar(pelaEtiqueta(`Tirar ${POLO} · M do evento`));
    tocar(pelaEtiqueta(`Tirar ${POLO} · G do evento`));
    tocar(pelaEtiqueta(`Tirar ${POLO} · M do evento`));
    expect(chamadas.tirar).toEqual([POLO_M.sku_code]);
    const voltarORelogio = depoisDoToqueDuplo();
    try {
      tocar(pelaEtiqueta(`Tirar ${POLO} · G do evento`));
    } finally {
      voltarORelogio();
    }
    expect(chamadas.tirar).toEqual([POLO_M.sku_code, POLO_G.sku_code]);
  });

  it("na gaveta, o X 'Fechar itens do evento' fecha; com a gravação segurando a gaveta (o diálogo em ação), fica aria-disabled e o toque não fecha; axe", async () => {
    const naGaveta = (ocupado: boolean) => (
      <Dialog open ocupado={ocupado}>
        {painel({
          onClose: () => {
            chamadas.fechar += 1;
          },
        })}
      </Dialog>
    );
    montar(naGaveta(false));
    // O nome é o do diálogo da gaveta (o SideDrawer "Itens do evento"): o painel não é outra região.
    expect(oPainel().tagName).toBe("DIV");
    expect(oPainel().hasAttribute("aria-labelledby")).toBe(false);
    expect(textosForaDaLista(oPainel().outerHTML, ["Itens do evento", "B2B Conference DEMO-Banco Cerrado · 100 itens · 2.000 peças", FALTA_DA_POLO, "Tela cheia", /^Polo|^A\.01|^Brinde|^BRD-|^· (?:P|M|G|GG)$/, "Mostrando 6 de 100 itens", "Ver os 100 itens", "100 itens", "2.000 peças", "Voltar ao evento", ...CAMADAS_DO_VOLTAR])).toEqual([]);
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
    const fechar = () => pelaEtiqueta<HTMLButtonElement>("Fechar itens do evento")!;
    expect(fechar().getAttribute("aria-disabled")).toBeNull();
    tocar(fechar());
    expect(chamadas.fechar).toBe(1);
    montar(naGaveta(true));
    expect(fechar().getAttribute("aria-disabled")).toBe("true");
    expect(fechar().disabled).toBe(false);
    tocar(fechar());
    expect(chamadas.fechar).toBe(1);
  });

  it("travados pela gravação, aos 300 ms o X 'Fechar itens do evento' esmaece só o ícone, com o anel do foco cheio, e o 'Recolher', que é texto, esmaece inteiro (relógio falso)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    try {
      montar(<Dialog open ocupado>{painel({ itens: ITENS.slice(-8), expanded: true, recolherFecha: true, onClose: () => undefined })}</Dialog>);
      const doX = () => pelaEtiqueta<HTMLButtonElement>("Fechar itens do evento")!.className.split(/\s+/);
      const doRecolher = () => botaoPeloRotulo(oPainel(), "Recolher")!.className.split(/\s+/);
      expect(doX()).not.toContain("[&_svg]:opacity-45");
      await act(() => vi.advanceTimersByTimeAsync(320));
      expect(doX()).toEqual(expect.arrayContaining(["[&_svg]:opacity-45", "hover:[&_svg]:opacity-45", "focus-visible:ring-foco"]));
      expect(doX()).not.toContain("opacity-45");
      expect(doX()).not.toContain("hover:opacity-45");
      expect(doRecolher()).toEqual(expect.arrayContaining(["opacity-45", "hover:opacity-45"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("na gaveta, com a gravação segurando a gaveta, o rodapé diz a espera em cima do 'Voltar ao evento': aos 10 s, 'Demorando mais que o normal', e aos 70 s, 'Sem confirmação do servidor'; na coluna, nunca (relógio falso)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    try {
      montar(<Dialog open ocupado>{painel({ onClose: () => undefined })}</Dialog>);
      const voltar = () => botaoPeloRotulo(oPainel(), "Voltar ao evento")!;
      const rodape = () => voltar().parentElement!;
      const aviso = () => oPainel().querySelector<HTMLElement>("[data-aviso-de-espera]");
      const textosDoRodape = ["100 itens", "2.000 peças", "Demorando mais que o normal", /^\d+:\d{2}$/, "Sem confirmação do servidor", "Voltar ao evento", ...CAMADAS_DO_VOLTAR];
      await act(() => vi.advanceTimersByTimeAsync(9_900));
      expect(aviso()).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(aviso()?.getAttribute("data-aviso-de-espera")).toBe("demorando");
      expect(rodape().contains(aviso())).toBe(true);
      expect(Boolean(aviso()!.compareDocumentPosition(voltar()) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["100 itens", "2.000 peças", "Demorando mais que o normal", "0:10", "Voltar ao evento"]);
      expect(textosForaDaLista(rodape().outerHTML, textosDoRodape)).toEqual([]);
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(aviso()?.getAttribute("data-aviso-de-espera")).toBe("sem-resposta");
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["100 itens", "2.000 peças", "Sem confirmação do servidor", "Voltar ao evento"]);
      expect(textosForaDaLista(rodape().outerHTML, textosDoRodape)).toEqual([]);
      // Na coluna, sem a gaveta, o rodapé é sempre o do repouso.
      montar(painel());
      await act(() => vi.advanceTimersByTimeAsync(70_000));
      expect(aviso()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("na gaveta, com a gravação a caminho (gravando), o rodapé diz 'Gravando no evento…' aos 300 ms, numa linha em cima do aviso e do 'Voltar ao evento', que fica livre; a linha fica pelo menos 500 ms; textos e axe (relógio falso)", async () => {
    // O axe roda depois, no relógio real, sobre o HTML com a linha à vista.
    let comALinha = "";
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    try {
      const naGaveta = (gravando: boolean) => <Dialog open ocupado={gravando}>{painel({ onClose: () => undefined, gravando })}</Dialog>;
      montar(naGaveta(true));
      const voltar = () => botaoPeloRotulo(oPainel(), "Voltar ao evento")!;
      const rodape = () => voltar().parentElement!;
      const linha = () => oPainel().querySelector<HTMLElement>("[data-gravando-no-evento]");
      const vemAntes = (antes: Node, depois: Node) => Boolean(antes.compareDocumentPosition(depois) & Node.DOCUMENT_POSITION_FOLLOWING);
      const textosDoRodape = ["100 itens", "2.000 peças", "Gravando no evento…", "Demorando mais que o normal", /^\d+:\d{2}$/, "Sem confirmação do servidor", "Voltar ao evento", ...CAMADAS_DO_VOLTAR];
      await act(() => vi.advanceTimersByTimeAsync(299));
      expect(linha()).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(linha()?.textContent).toBe("Gravando no evento…");
      expect(rodape().contains(linha())).toBe(true);
      expect(vemAntes(linha()!, voltar())).toBe(true);
      expect(linha()!.querySelector("[data-spinner]")?.getAttribute("aria-hidden")).toBe("true");
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["100 itens", "2.000 peças", "Gravando no evento…", "Voltar ao evento"]);
      expect(textosForaDaLista(rodape().outerHTML, textosDoRodape)).toEqual([]);
      comALinha = container.innerHTML;
      // O "Voltar ao evento" fica no repouso: o toque chega a quem espera a gravação e navega.
      expect(voltar().getAttribute("aria-disabled")).toBeNull();
      tocar(voltar());
      expect(chamadas.voltar).toBe(1);
      // Aos 10 s, a linha fica, e o aviso entra entre ela e o botão.
      await act(() => vi.advanceTimersByTimeAsync(9_700));
      const aviso = oPainel().querySelector<HTMLElement>("[data-aviso-de-espera]")!;
      expect(vemAntes(linha()!, aviso)).toBe(true);
      expect(vemAntes(aviso, voltar())).toBe(true);
      expect(textosVisiveis(rodape().outerHTML)).toEqual(["100 itens", "2.000 peças", "Gravando no evento…", "Demorando mais que o normal", "0:10", "Voltar ao evento"]);
      expect(textosForaDaLista(rodape().outerHTML, textosDoRodape)).toEqual([]);
      // A gravação que responde depois do mínimo leva a linha na hora.
      montar(naGaveta(false));
      expect(linha()).toBeNull();
      // A que responde antes do mínimo: a linha que apareceu aos 300 ms fica até completar 500 ms na tela.
      montar(naGaveta(true));
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(linha()?.textContent).toBe("Gravando no evento…");
      await act(() => vi.advanceTimersByTimeAsync(100));
      montar(naGaveta(false));
      expect(linha()?.textContent).toBe("Gravando no evento…");
      await act(() => vi.advanceTimersByTimeAsync(399));
      expect(linha()).not.toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(linha()).toBeNull();
      // Sem a gravação, nunca.
      montar(painel({ onClose: () => undefined }));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(linha()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(comALinha).toContain("data-gravando-no-evento");
    expect(await violacoesDeAcessibilidade(comALinha)).toEqual([]);
  });

  it("na gaveta, o 'Voltar ao evento' tocado com a linha da gravação à vista: a linha fica até o indicador do botão entrar, aos 300 ms do toque, e sai nesse instante; sem vão e sem as duas juntas; tocado antes de a linha aparecer, ela não entra (relógio falso)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
    try {
      const naGaveta = (gravando: boolean, estadoDoVoltar: "repouso" | "andamento" = "repouso") => (
        <Dialog open ocupado={gravando}>
          {painel({ onClose: () => undefined, gravando, estadoDoVoltar })}
        </Dialog>
      );
      // Em andamento à vista, o rótulo do botão é o gerúndio: o botão é o mesmo elemento, guardado no toque.
      let voltar: HTMLElement | null = null;
      const rodape = () => voltar!.parentElement!;
      const rodapeAntesDoToque = () => botaoPeloRotulo(oPainel(), "Voltar ao evento")!.parentElement!;
      const linha = () => oPainel().querySelector<HTMLElement>("[data-gravando-no-evento]");
      const umaEspera = { gerundios: 1, caixas: 1 };
      const nenhuma = { gerundios: 0, caixas: 0 };
      // O relógio conta desde o toque no "Voltar ao evento".
      let desdeOToque = 0;
      const conferirAos = async (instante: number, esperado: { gerundios: number; caixas: number }, onde: "linha" | "botao" | "nenhum") => {
        await act(() => vi.advanceTimersByTimeAsync(instante - desdeOToque));
        desdeOToque = instante;
        expect(voltar!.isConnected, `o botão aos ${instante} ms do toque`).toBe(true);
        expect(esperasNoRodape(rodape()), `aos ${instante} ms do toque`).toEqual(esperado);
        expect(Boolean(linha()), `a linha aos ${instante} ms do toque`).toBe(onde === "linha");
        expect(voltar!.getAttribute("aria-busy"), `o botão aos ${instante} ms do toque`).toBe(onde === "botao" ? "true" : null);
      };
      const tocarNoVoltar = () => {
        voltar = botaoPeloRotulo(oPainel(), "Voltar ao evento")!;
        montar(naGaveta(true, "andamento"));
        desdeOToque = 0;
      };
      const recomecar = () => {
        act(() => raiz!.unmount());
        raiz = createRoot(container);
      };

      // A linha à vista há 900 ms, com o mínimo dela cumprido: no toque, ela fica até o indicador do botão entrar.
      montar(naGaveta(true));
      await act(() => vi.advanceTimersByTimeAsync(900));
      expect(esperasNoRodape(rodapeAntesDoToque())).toEqual(umaEspera);
      tocarNoVoltar();
      expect(linha()?.textContent).toBe("Gravando no evento…");
      for (const instante of [0, 1, 150, 299]) await conferirAos(instante, umaEspera, "linha");
      for (const instante of [300, 301, 2_000]) await conferirAos(instante, umaEspera, "botao");
      recomecar();

      // A linha à vista há 20 ms: ela fica até o indicador do botão entrar e sai nesse instante, sem o próprio mínimo.
      montar(naGaveta(true));
      await act(() => vi.advanceTimersByTimeAsync(320));
      expect(esperasNoRodape(rodapeAntesDoToque())).toEqual(umaEspera);
      tocarNoVoltar();
      for (const instante of [0, 150, 299]) await conferirAos(instante, umaEspera, "linha");
      for (const instante of [300, 480, 1_000]) await conferirAos(instante, umaEspera, "botao");
      recomecar();

      // O toque antes de a linha aparecer (a gravação há 100 ms): a linha não entra, e a espera é só a do botão.
      montar(naGaveta(true));
      await act(() => vi.advanceTimersByTimeAsync(100));
      tocarNoVoltar();
      for (const instante of [0, 199, 200, 299]) await conferirAos(instante, nenhuma, "nenhum");
      for (const instante of [300, 1_000]) await conferirAos(instante, umaEspera, "botao");
    } finally {
      vi.useRealTimers();
    }
  });

  it("na gaveta que a 'Tela cheia' da coluna abriu, 'Recolher' volta à coluna fechando a gaveta, com a trava do X; recolhido, 'Tela cheia' não trava; axe", async () => {
    const naGaveta = (ocupado: boolean, expanded = true) => (
      <Dialog open ocupado={ocupado}>
        {painel({
          // Oito linhas: o axe sobre as cem da tela cheia passa de segundos.
          itens: ITENS.slice(-8),
          expanded,
          recolherFecha: true,
          onClose: () => {
            chamadas.fechar += 1;
          },
        })}
      </Dialog>
    );
    montar(naGaveta(false));
    const recolher = () => botaoPeloRotulo(oPainel(), "Recolher")!;
    expect(recolher().getAttribute("aria-disabled")).toBeNull();
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
    tocar(recolher());
    expect([chamadas.fechar, chamadas.alternar]).toEqual([1, 0]);
    montar(naGaveta(true));
    expect(recolher().getAttribute("aria-disabled")).toBe("true");
    expect(recolher().disabled).toBe(false);
    tocar(recolher());
    expect([chamadas.fechar, chamadas.alternar]).toEqual([1, 0]);
    // Recolhido (a gaveta de baixo do xl que passou a cheia e voltou), "Tela cheia" só alterna, sem trava.
    montar(naGaveta(true, false));
    const telaCheia = botaoPeloRotulo(oPainel(), "Tela cheia")!;
    expect(telaCheia.getAttribute("aria-disabled")).toBeNull();
    tocar(telaCheia);
    expect([chamadas.fechar, chamadas.alternar]).toEqual([1, 1]);
  });
});
