// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { linhasIniciais } from "@/lib/eventos/retorno";
import type { EdicaoView, ReceberRetorno } from "@/lib/eventos/tipos";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import { DEMO_CERRADO_NO_EVENTO, DEMO_CERRADO_PARA_RETORNO, DEMO_CERRADO_RETORNADA } from "@/test/eventos-ficha";
import { textosDaTela, textosForaDaLista } from "@/test/textos";

import { ID_DO_CHEGOU_EM, RetornoDaEdicao, type PropsDoRetorno } from "./retorno-da-edicao";

/**
 * O bloco do retorno ao estoque na ficha da Armazenagem (eventos, parte 9;
 * prancha docs/mockups/EventosWmsFicha.dc.html): no evento, o registro, para
 * quem opera; retornada, o que voltou, só de leitura. Só rótulos, dados e
 * ações, nenhum valor; o axe; e a conferência na mão de quem conta. Dados
 * sintéticos (src/test/eventos-ficha.ts).
 */

/** A DEMO-Banco Cerrado com os dez primeiros itens do pedido, cada um com o que foi: a página de 8 e o "Ver mais 2 itens". */
const DEZ_ITENS: EdicaoView = {
  ...DEMO_CERRADO_NO_EVENTO,
  itens: DEMO_CERRADO_NO_EVENTO.itens.slice(0, 10).map((item) => ({ ...item, foi: item.quantity })),
};

function props(extra: Partial<PropsDoRetorno> = {}): PropsDoRetorno {
  return {
    podeRegistrar: true,
    estado: "repouso",
    erro: null,
    onConfirmar: () => undefined,
    onFotos: () => undefined,
    ...extra,
  };
}

const bloco = (edicao: EdicaoView, extra: Partial<PropsDoRetorno> = {}) => renderToStaticMarkup(<RetornoDaEdicao edicao={edicao} {...props(extra)} />);

const permitidos = (edicao: EdicaoView): ReadonlyArray<string | RegExp> => {
  const linhas = linhasIniciais(edicao);
  return [
    "Registrar o retorno ao estoque",
    /^previsto .+ · \d+ itens · [\d.]+ peças foram$/,
    "Chegou em",
    "Todos",
    "Com diferença",
    "Por conferir",
    /^\d+$/,
    /^Os outros \d+ voltaram iguais$/,
    "Item",
    "Código",
    "Foi",
    "Voltou",
    "Avariadas",
    "Observação",
    ...linhas.map((linha) => linha.nome),
    ...linhas.flatMap((linha) => (linha.client_item_code ? [linha.client_item_code] : [])),
    /^[\d.]+$/,
    "Produtos coletados no cliente",
    "—",
    /^[\d.]+ distribuídos$/,
    "Mostrando 8 de 10 itens",
    "Ver mais 2 itens",
    /^[\d.]+ peças? fo(i|ram) · [\d.]+ volta(m)? ao estoque · [\d.]+ não volt(ou|aram) · (nenhuma avariada|[\d.]+ avariadas? · a devolução nasce com elas?)$/,
    "Fotos do retorno",
    "Confirmar retorno",
    // As camadas do BotaoDeAcao: o em andamento e o "Conferir".
    "Registrando…",
    "Conferir",
    // Só de leitura.
    "O que voltou ao estoque",
    /^Chegou em \d{2}\/\d{2} \d{2}:\d{2} · .+$/,
    "alça quebrada",
  ];
};

describe("o bloco do retorno, como a prancha", () => {
  it("no evento, com dez itens: os rótulos, os itens, a coleta, oito à vista e o rodapé; nenhum valor", async () => {
    const html = bloco(DEZ_ITENS);
    expect(textosForaDaLista(html, permitidos(DEZ_ITENS))).toEqual([]);
    expect(textosDaTela(html).filter((texto) => texto.includes("R$"))).toEqual([]);
    for (const texto of [
      "Registrar o retorno ao estoque",
      "previsto 30/01 09:00 · 10 itens · 1.290 peças foram",
      "Os outros 10 voltaram iguais",
      "Polo Masculino Piquet Arpoador · P",
      "Produtos coletados no cliente",
      "Mostrando 8 de 10 itens",
      "Ver mais 2 itens",
      "Fotos do retorno",
      "Confirmar retorno",
    ]) {
      expect(html, texto).toContain(texto);
    }
    // O nome do "Chegou em" é o rótulo visível (WCAG 2.5.3), sem aria-label diferente.
    expect(html).toContain(`<label for="${ID_DO_CHEGOU_EM}">Chegou em</label>`);
    expect(html).not.toContain("Quando o retorno chegou");
    expect(html).toContain('aria-label="Buscar item ou código"');
    expect(html).toContain('aria-label="Voltou: Polo Masculino Piquet Arpoador · P"');
    expect(html).toContain('aria-label="Avariadas: Polo Masculino Piquet Arpoador · P"');
    expect(html).toContain('aria-label="Observação: Polo Masculino Piquet Arpoador · P"');
    expect(html).toContain('aria-label="Voltou: produtos coletados no cliente"');
    expect(html).toContain('maxLength="120"');
    expect(html).toContain('aria-pressed="true"');
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("a tabela cabe ao lado da coluna da direita: o Item com largura mínima, os números do mesmo tamanho, a Observação sem largura mínima", () => {
    const raiz = document.createElement("div");
    raiz.innerHTML = bloco(DEZ_ITENS);
    const linhas = [...raiz.querySelectorAll("tbody tr")];
    expect(linhas.length).toBeGreaterThan(0);
    for (const linha of linhas) expect(linha.querySelector("td")?.className, linha.textContent ?? "").toContain("md:min-w-36");
    const numericos = [...raiz.querySelectorAll<HTMLInputElement>("input[inputmode=numeric]")];
    expect(numericos.length).toBe(8 * 2 + 1);
    const larguras = new Set(numericos.map((campo) => campo.className.split(/\s+/).filter((classe) => /^(md:)?w-/.test(classe)).join(" ")));
    expect([...larguras]).toEqual(["w-full md:w-16"]);
    for (const campo of raiz.querySelectorAll<HTMLInputElement>('input[aria-label^="Observação"]')) expect(campo.className).not.toMatch(/min-w-/);
  });

  it("abaixo de md, cada item vira um cartão: o nome, o código e o que foi, e os três campos com o rótulo à vista, sem rolagem lateral", async () => {
    const html = bloco(DEZ_ITENS);
    const raiz = document.createElement("div");
    raiz.innerHTML = html;
    const tabela = raiz.querySelector("table")!;
    expect(tabela.className).toContain("block md:table");
    expect(raiz.querySelector("thead")?.className).toContain("hidden md:table-header-group");
    expect(raiz.querySelector("tbody")?.className).toContain("block md:table-row-group");
    for (const linha of raiz.querySelectorAll("tbody tr")) {
      expect(linha.className).toContain("grid");
      expect(linha.className).toContain("md:table-row");
    }
    const polo = raiz.querySelector("tbody tr")!;
    expect([...polo.querySelectorAll('[class~="md:hidden"]')].map((rotulo) => rotulo.textContent)).toEqual(["Foi", "Voltou", "Avariadas", "Observação"]);
    expect(raiz.querySelector(".overflow-x-auto")).toBeNull();
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("o previsto do retorno sem hora diz só o dia; sem o momento no cronograma, nenhum previsto", () => {
    const semHora: EdicaoView = {
      ...DEMO_CERRADO_PARA_RETORNO,
      cronograma: DEMO_CERRADO_PARA_RETORNO.cronograma.map((item) =>
        item.tipo === "retorno_ao_estoque"
          ? {
              ...item,
              previsto: {
                ...item.previsto,
                hora: null,
                ate: null,
                local: null,
              },
            }
          : item,
      ),
    };
    expect(textosDaTela(bloco(semHora))).toContainEqual(expect.stringMatching(/^previsto \d{2}\/\d{2} · \d+ itens · [\d.]+ peças foram$/));
    const semMomento: EdicaoView = {
      ...DEMO_CERRADO_PARA_RETORNO,
      cronograma: DEMO_CERRADO_PARA_RETORNO.cronograma.filter((item) => item.tipo !== "retorno_ao_estoque"),
    };
    const html = bloco(semMomento);
    expect(textosDaTela(html)).toContain("3 itens · 2.000 peças foram");
    // Sem o momento, as fotos do retorno não têm onde entrar.
    expect(html).not.toContain("Fotos do retorno");
  });

  it("sem podeRegistrar (o suporte), nenhum input nem botão: o bloco não aparece", () => {
    const html = bloco(DEMO_CERRADO_PARA_RETORNO, { podeRegistrar: false });
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<button");
    expect(html).toBe("");
  });

  it("retornada: o que voltou, só de leitura, com a chegada e quem registrou, e o rodapé da conta", async () => {
    const html = bloco(DEMO_CERRADO_RETORNADA, { podeRegistrar: false });
    expect(textosForaDaLista(html, permitidos(DEMO_CERRADO_RETORNADA))).toEqual([]);
    expect(textosDaTela(html)).toEqual(
      expect.arrayContaining([
        "O que voltou ao estoque",
        "Chegou em 30/01 09:30 · Guilherme",
        "996",
        "alça quebrada",
        "1.930",
        "260 distribuídos",
        "2.000 peças foram · 1.994 voltam ao estoque · 3 não voltaram · 3 avariadas · a devolução nasce com elas",
      ]),
    );
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<button");
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
    // Fechada sem o retorno gravado (a da parte 8), o bloco não aparece.
    expect(bloco({ ...DEMO_CERRADO_RETORNADA, status: "fechado", retorno: null })).toBe("");
  });

  it("fora do evento e antes do retorno, nada", () => {
    for (const status of ["rascunho", "enviado", "confirmado", "separado", "cancelado"] as const) expect(bloco({ ...DEMO_CERRADO_PARA_RETORNO, status }), status).toBe("");
  });
});

describe("a conferência na mão de quem conta", () => {
  let raiz: Root | null = null;
  let container: HTMLDivElement;
  let agora = 1_000_000;
  const chamadas: Array<Omit<ReceberRetorno, "idempotency_key">> = [];

  beforeEach(() => {
    chamadas.length = 0;
    // O BotaoDeAcao ignora o segundo toque em menos de 1 s: o relógio do toque anda por fora.
    vi.spyOn(Date, "now").mockImplementation(() => agora);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    raiz = createRoot(container);
  });

  afterEach(() => {
    act(() => raiz?.unmount());
    container.remove();
    raiz = null;
    vi.restoreAllMocks();
  });

  async function montar(edicao: EdicaoView, extra: Partial<PropsDoRetorno> = {}) {
    await act(async () => {
      raiz!.render(
        <RetornoDaEdicao
          edicao={edicao}
          {...props({
            onConfirmar: (entrada) => void chamadas.push(entrada),
            ...extra,
          })}
        />,
      );
    });
  }

  function botao(texto: string): HTMLButtonElement {
    const achado = [...container.querySelectorAll("button")].find(
      (elemento) => elemento.textContent?.replace(/\s+/g, " ").trim().startsWith(texto) || elemento.querySelector(".botao-acao-camada[data-atual]")?.textContent?.trim() === texto,
    );
    if (!achado) throw new Error(`Sem o botão ${texto}`);
    return achado as HTMLButtonElement;
  }

  async function clicar(texto: string) {
    agora += 2_000;
    await act(async () => {
      botao(texto).click();
    });
  }

  async function digitar(rotulo: string, valor: string) {
    const porRotulo = [...container.querySelectorAll("label")].find((label) => label.textContent === rotulo)?.htmlFor;
    const campo = porRotulo ? container.querySelector<HTMLInputElement>(`#${porRotulo}`) : container.querySelector<HTMLInputElement>(`input[aria-label="${rotulo}"]`);
    if (!campo) throw new Error(`Sem o campo ${rotulo}`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(campo, valor);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("vincula uma devolução recebida na edição adotada e pede a seleção antes de gravar", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    expect(container.querySelector("input[type=checkbox]")).toBeNull();
    const adotada = { ...DEMO_CERRADO_PARA_RETORNO, pedido: { ...DEMO_CERRADO_PARA_RETORNO.pedido!, adotado_em: "2027-01-30T12:00:00Z" } };
    const carregarAnteriores = vi.fn();
    const marcar = vi.fn();
    await montar(adotada, {
      devolucoes: [{ id: "ret_1", texto: "PED-0042 · 30/01/2025 · 1.994 peças", recebidaEm: "2025-01-30T12:30:52.123Z" }],
      maisDevolucoes: carregarAnteriores, aoMarcarSemEstoque: marcar,
    });
    await act(async () => container.querySelector<HTMLInputElement>("input[type=checkbox]")!.click());
    expect(marcar).toHaveBeenCalledWith(true);
    await clicar("Carregar devoluções anteriores");
    expect(carregarAnteriores).toHaveBeenCalledOnce();
    await clicar("Os outros 3 voltaram iguais");
    await digitar("Voltou: produtos coletados no cliente", "1930");
    await clicar("Confirmar retorno");
    expect(container.textContent).toContain("Escolha a devolução registrada em Devoluções");
    expect(chamadas).toHaveLength(0);
    const select = container.querySelector<HTMLSelectElement>("select")!;
    expect(select.textContent).toContain("1.994 peças");
    await act(async () => { select.value = "ret_1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await clicar("Confirmar retorno");
    expect(chamadas[0]?.sem_estoque).toEqual({ return_id: "ret_1" });
    expect(chamadas[0]?.chegou_em).toBe("2025-01-30T12:30:52.123Z");
    expect(container.querySelector<HTMLInputElement>("input[type=datetime-local]")?.value).toBe("2025-01-30T09:30");
    expect(container.innerHTML).not.toContain("R$");
    expect(await violacoesDeAcessibilidade(container.innerHTML)).toEqual([]);
  });

  const contagem = (filtro: string) => botao(filtro).querySelector("span")?.textContent;

  it("996 e 2 no polo dão uma com diferença; confirmar antes de conferir os outros diz por quê e não chama; 'Os outros 2 voltaram iguais' zera o por conferir e confirmar chama com a entrada da tela", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    expect([contagem("Todos"), contagem("Com diferença"), contagem("Por conferir")]).toEqual(["3", "0", "3"]);
    await digitar("Voltou: Polo Masculino Piquet Arpoador · G", "996");
    await digitar("Avariadas: Polo Masculino Piquet Arpoador · G", "2");
    expect([contagem("Com diferença"), contagem("Por conferir")]).toEqual(["1", "2"]);
    await digitar("Voltou: produtos coletados no cliente", "1930");
    expect(container.textContent).toContain("260 distribuídos");

    await clicar("Confirmar retorno");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Confira os 2 itens por conferir, ou marque que os outros voltaram iguais.");
    expect(chamadas).toEqual([]);
    // O foco vai à primeira linha por conferir.
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voltou: Sacola Quadrada BTG · N1");

    await clicar("Os outros 2 voltaram iguais");
    expect(contagem("Por conferir")).toBe("0");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain("2.000 peças foram · 1.996 voltam ao estoque · 2 não voltaram · 2 avariadas · a devolução nasce com elas");

    await clicar("Confirmar retorno");
    expect(chamadas).toHaveLength(1);
    const [polo, sacola, caneca] = DEMO_CERRADO_PARA_RETORNO.itens;
    expect(chamadas[0]).toEqual({
      edition_id: DEMO_CERRADO_PARA_RETORNO.id,
      chegou_em: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/),
      itens: [
        {
          sku_code: polo!.sku_code,
          client_item_code: polo!.client_item_code,
          voltou: 996,
          avariadas: 2,
        },
        {
          sku_code: sacola!.sku_code,
          client_item_code: sacola!.client_item_code,
          voltou: 700,
          avariadas: 0,
        },
        {
          sku_code: caneca!.sku_code,
          client_item_code: caneca!.client_item_code,
          voltou: 300,
          avariadas: 0,
        },
      ],
      coleta: { voltou: 1930 },
    });
    expect(JSON.stringify(chamadas[0])).not.toContain("undefined");
  });

  it("as avariadas digitadas sem o voltou ficam depois de 'Os outros 3 voltaram iguais' e vão no confirmar", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    await digitar("Avariadas: Polo Masculino Piquet Arpoador · G", "2");
    await clicar("Os outros 3 voltaram iguais");
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Avariadas: Polo Masculino Piquet Arpoador · G"]')?.value).toBe("2");
    await digitar("Voltou: produtos coletados no cliente", "1930");
    await clicar("Confirmar retorno");
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0]?.itens.map((item) => [item.voltou, item.avariadas])).toEqual([
      [998, 2],
      [700, 0],
      [300, 0],
    ]);
  });

  it("a chegada digitada vai em ISO; o filtro e a busca; a coleta sem o que voltou recusa com a frase dela; a recusa do servidor fica no rodapé", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO, { erro: null });
    await digitar("Chegou em", "2027-01-30T09:30");
    await clicar("Os outros 3 voltaram iguais");
    await clicar("Confirmar retorno");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Informe o que voltou da coleta");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voltou: produtos coletados no cliente");
    await digitar("Voltou: produtos coletados no cliente", "1930");
    await clicar("Confirmar retorno");
    expect(chamadas[0]?.chegou_em).toBe("2027-01-30T12:30:00.000Z");

    await digitar("Buscar item ou código", "caneca");
    expect([...container.querySelectorAll("tbody tr td:first-child")].map((celula) => celula.textContent)).toEqual(["Caneca DEMO-Banco Cerrado", "Produtos coletados no cliente"]);

    await montar(DEMO_CERRADO_PARA_RETORNO, {
      erro: "O pedido ainda não foi entregue.",
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("O pedido ainda não foi entregue.");
  });

  it("a recusa do servidor some quando a pessoa muda o bloco, e a próxima recusa volta a aparecer", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO, { erro: "Voltou e avariadas passam do que foi (1000)" });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Voltou e avariadas passam do que foi (1000)");
    await digitar("Voltou: Polo Masculino Piquet Arpoador · G", "998");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // O novo envio limpa o erro na página; a recusa seguinte aparece de novo.
    await montar(DEMO_CERRADO_PARA_RETORNO, { erro: null });
    await montar(DEMO_CERRADO_PARA_RETORNO, { erro: "O pedido ainda não foi entregue." });
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("O pedido ainda não foi entregue.");
    // As linhas ficam na rerenderização: o polo já conferido, faltam os outros 2.
    await clicar("Os outros 2 voltaram iguais");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("com o filtro 'Com diferença', a coleta sai quando voltou tudo o que foi coletado e fica quando não voltou", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    const coletaAVista = () => [...container.querySelectorAll("tbody tr td:first-child")].some((celula) => celula.textContent === "Produtos coletados no cliente");
    await digitar("Voltou: produtos coletados no cliente", "2190");
    await clicar("Com diferença");
    expect(coletaAVista()).toBe(false);
    await clicar("Todos");
    await digitar("Voltou: produtos coletados no cliente", "1930");
    await clicar("Com diferença");
    expect(coletaAVista()).toBe(true);
  });

  it("confirmar sem o que voltou da coleta, com o filtro 'Com diferença', volta a Todos e leva o foco à coleta", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    await clicar("Os outros 3 voltaram iguais");
    await clicar("Com diferença");
    await clicar("Confirmar retorno");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("Informe o que voltou da coleta");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Voltou: produtos coletados no cliente");
  });

  it("o número aparece com o ponto de milhar fora do campo e sem ele enquanto a pessoa digita", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    const campo = (rotulo: string) => container.querySelector<HTMLInputElement>(`input[aria-label="${rotulo}"]`)!;
    const coleta = "Voltou: produtos coletados no cliente";
    await act(async () => campo(coleta).focus());
    await digitar(coleta, "1930");
    expect(campo(coleta).value).toBe("1930");
    await act(async () => campo(coleta).blur());
    expect(campo(coleta).value).toBe("1.930");
    await act(async () => campo(coleta).focus());
    expect(campo(coleta).value).toBe("1930");
    await act(async () => campo(coleta).blur());
    await digitar("Voltou: Polo Masculino Piquet Arpoador · G", "1.000");
    expect(campo("Voltou: Polo Masculino Piquet Arpoador · G").value).toBe("1.000");
    expect(container.textContent).toContain("260 distribuídos");
  });

  it("o campo da chegada tem o id que a linha do momento usa para o foco, e o nome dele é o rótulo visível", async () => {
    await montar(DEMO_CERRADO_PARA_RETORNO);
    const campo = document.getElementById(ID_DO_CHEGOU_EM) as HTMLInputElement | null;
    expect(campo?.getAttribute("aria-label")).toBeNull();
    expect([...(campo?.labels ?? [])].map((label) => label.textContent)).toEqual(["Chegou em"]);
  });
});
