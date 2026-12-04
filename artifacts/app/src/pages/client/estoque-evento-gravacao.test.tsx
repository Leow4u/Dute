// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { comQuantidade, type ItemLido } from "@/lib/eventos/itens";
import { itensComProduto, type ProdutoDoCatalogo } from "@/lib/eventos/itens-do-estoque";
import type { EdicaoView, ItemDaEdicao, ItemView, PatchDaEdicao, ResultadoDoSalvar } from "@/lib/eventos/tipos";
import type { ErroDaCallable } from "@/lib/wms/erro-da-callable";
import { edicao } from "@/test/eventos-demo-cerrado";

/**
 * A gravação dos itens do evento no Estoque do portal (parte 5 dos Eventos,
 * itens 6 a 9 do plano): a lista em vigor, o expected_edicao da base de onde
 * a lista saiu, uma gravação por vez, o gravarDepois que junta as mudanças de
 * um segundo, o terminar, a recusa e o desmonte. A callable é simulada: cada
 * gravação fica presa até o teste responder ou recusar, e a escuta ao vivo é a
 * edição que a tela recebe de novo. Dados sintéticos.
 */

/** Uma gravação presa (o molde de evento-formulario-rascunho.test.tsx): a entrada e quem responde. */
type Gravacao = { entrada: PatchDaEdicao; resolver: (resultado: ResultadoDoSalvar) => void; rejeitar: (erro: unknown) => void };

const estado = vi.hoisted(() => ({ gravacoes: [] as Gravacao[] }));

vi.mock("@/lib/wms/eventos", () => ({
  salvarEdicao: (entrada: PatchDaEdicao) =>
    new Promise<ResultadoDoSalvar>((resolver, rejeitar) => {
      estado.gravacoes.push({ entrada, resolver, rejeitar });
    }),
}));

import { GRAVAR_APOS_MS, useGravacaoDosItens, type GravacaoDosItens } from "./estoque-evento";

/** A linha como a leitura a entrega: os cinco campos do que foi e voltou, nulos no rascunho. */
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

const POLO_M = lida({ sku_code: "BTG-000002", client_item_code: "A.01.0809.002.M", product_name: "Polo Masculino Piquet Arpoador", size: "M", category: "Polo", quantity: 300 });
const POLO_G = lida({ ...POLO_M, sku_code: "BTG-000003", client_item_code: "A.01.0809.002.G", size: "G", quantity: 200 });
const TOALHA: ProdutoDoCatalogo = { sku: "BTG-000101", clientItemCode: "C.0659.001.U", name: "Toalha de Academia", size: null, category: "Toalha" };
const CANECA: ProdutoDoCatalogo = { sku: "BTG-000102", clientItemCode: "B.0412.001.U", name: "Caneca DEMO-Banco Cerrado", size: null, category: "Brindes" };

/** O rascunho no servidor, na versão 3: a polo M (300) e a G (200). */
const EDICAO: EdicaoView = edicao({ id: "ced_0123456789abcdef", event_name: "B2B Conference DEMO-Banco Cerrado", edicao: 3, itens: [POLO_M, POLO_G] });

/**
 * Outro rascunho do mesmo cliente, na versão 7, com a caneca (40): o que o
 * voltar do navegador abre no Estoque ainda montado (o ?evento= troca, e a
 * rota não).
 */
const OUTRA: EdicaoView = edicao({
  id: "ced_fedcba9876543210",
  event_name: "Feira de Varejo",
  edicao: 7,
  itens: [lida({ sku_code: "BTG-000102", client_item_code: "B.0412.001.U", product_name: "Caneca DEMO-Banco Cerrado", size: null, category: "Brindes", quantity: 40 })],
});

const SEIS_CHAVES = ["category", "client_item_code", "product_name", "quantity", "size", "sku_code"];
const CAMPOS_DA_LEITURA = /"(?:foi|voltou|avariadas|nao_voltaram|observacao)"/;

let raiz: Root | null = null;
let container: HTMLDivElement;
let gravacao: GravacaoDosItens;
let falhas: ErroDaCallable[] = [];
/** A edição de cada recusa, na ordem do aoFalhar. */
let edicoesDasFalhas: string[] = [];

function Sonda({ viva }: { viva: EdicaoView | null }) {
  gravacao = useGravacaoDosItens(viva, (erro, id) => {
    falhas.push(erro);
    edicoesDasFalhas.push(id);
  });
  return null;
}

/** A tela com a edição viva dada; de novo, é a escuta ao vivo trazendo outro documento. */
function montar(viva: EdicaoView | null = EDICAO) {
  act(() => raiz!.render(<Sonda viva={viva} />));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  estado.gravacoes = [];
  falhas = [];
  edicoesDasFalhas = [];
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

const skus = (itens: readonly ItemLido[]) => itens.map((item) => item.sku_code);
const quantidadeDe = (itens: readonly ItemLido[], sku: string) => itens.find((item) => item.sku_code === sku)?.quantity;

/** A entrada de uma gravação: o id, o expected_edicao e só os itens, cada um com os seis campos de entrada e nenhum undefined. */
function conferirEntrada(entrada: PatchDaEdicao) {
  expect(Object.keys(entrada).sort()).toEqual(["expected_edicao", "id", "patch"]);
  expect(Object.keys(entrada.patch)).toEqual(["itens"]);
  for (const item of entrada.patch.itens ?? []) {
    expect(Object.keys(item).sort()).toEqual(SEIS_CHAVES);
    expect(Object.values(item)).not.toContain(undefined);
  }
  expect(JSON.stringify(entrada)).not.toMatch(CAMPOS_DA_LEITURA);
}

/** O que o servidor grava com a entrada, na edição dela: os itens como a leitura os entrega, os totais refeitos e a versão dada (a seguinte, sem ela). */
function gravadaNoServidor(entrada: PatchDaEdicao, versao = entrada.expected_edicao + 1): EdicaoView {
  const documento = entrada.id === OUTRA.id ? OUTRA : EDICAO;
  const itens = (entrada.patch.itens ?? []).map(lida);
  return { ...documento, itens, itens_total: itens.length, pecas_total: itens.reduce((soma, item) => soma + item.quantity, 0), edicao: versao };
}

/** A gravação presa responde com a edição gravada (a escuta não vem junto). */
async function responder(vez: Gravacao | undefined = estado.gravacoes.at(-1), versao?: number): Promise<EdicaoView> {
  if (!vez) throw new Error("Nenhuma gravação a responder.");
  const edition = gravadaNoServidor(vez.entrada, versao);
  await act(async () => vez.resolver({ id: edition.id, edicao: edition.edicao, created: false, edition }));
  return edition;
}

/** A gravação presa é recusada, com o erro como o wrapper o entrega (a frase e o código da callable). */
async function recusar(vez: Gravacao | undefined = estado.gravacoes.at(-1), code = "failed-precondition", message = "A edição mudou em outra aba") {
  if (!vez) throw new Error("Nenhuma gravação a recusar.");
  await act(async () => vez.rejeitar(Object.assign(new Error(message), { code })));
}

/** O desfecho de uma promessa, guardado desde já (a recusa nunca fica sem tratamento). */
function desfecho(promessa: Promise<void>): Promise<"gravou" | Error> {
  return promessa.then(
    () => "gravou" as const,
    (erro: unknown) => erro as Error,
  );
}

function gravarAgora(montarLista: (itens: readonly ItemLido[]) => ItemLido[]): Promise<"gravou" | Error> {
  let promessa!: Promise<"gravou" | Error>;
  act(() => {
    promessa = desfecho(gravacao.gravarAgora(montarLista(gravacao.itens)));
  });
  return promessa;
}

function gravarDepois(montarLista: (itens: readonly ItemLido[]) => ItemLido[]) {
  act(() => gravacao.gravarDepois(montarLista(gravacao.itens)));
}

/** O "Voltar ao evento": o terminar chamado agora, com o desfecho guardado e se ele já chegou. */
function terminarAgora(): { fim: Promise<"gravou" | Error>; chegou: () => boolean } {
  let chegou = false;
  let fim!: Promise<"gravou" | Error>;
  act(() => {
    fim = desfecho(gravacao.terminar()).then((resultado) => {
      chegou = true;
      return resultado;
    });
  });
  return { fim, chegou: () => chegou };
}

/** Deixa as promessas encadeadas andarem, sem relógio. */
const microtarefas = () => act(async () => undefined);

const comToalha = (itens: readonly ItemLido[]) => itensComProduto(itens, TOALHA, 1);
const comCaneca = (itens: readonly ItemLido[]) => itensComProduto(itens, CANECA, 2);
const poloM = (quantidade: number) => (itens: readonly ItemLido[]) => comQuantidade(itens, POLO_M.sku_code, quantidade);
const poloG = (quantidade: number) => (itens: readonly ItemLido[]) => comQuantidade(itens, POLO_G.sku_code, quantidade);

/** O relógio falso só onde o tempo é o que se testa. */
async function comRelogioFalso(passos: () => Promise<void>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date"] });
  try {
    await passos();
  } finally {
    vi.useRealTimers();
  }
}

const avancar = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("a gravação dos itens do evento no Estoque (useGravacaoDosItens)", () => {
  it("sem mudança, a lista em vigor é a do documento vivo e nada está a caminho; o atraso é o do salvamento automático do formulário", () => {
    montar();
    expect(gravacao.itens).toEqual(EDICAO.itens);
    expect(gravacao.pendente).toBe(false);
    expect(estado.gravacoes).toEqual([]);
    expect(GRAVAR_APOS_MS).toBe(1000);
  });

  it("a primeira leva o edicao do documento vivo e a lista inteira, reduzida aos seis campos de entrada, sem campo undefined", async () => {
    montar();
    const toque = gravarAgora(comToalha);
    expect(estado.gravacoes).toHaveLength(1);
    expect(estado.gravacoes[0].entrada).toStrictEqual({
      id: EDICAO.id,
      expected_edicao: 3,
      patch: {
        itens: [
          { sku_code: "BTG-000002", client_item_code: "A.01.0809.002.M", product_name: "Polo Masculino Piquet Arpoador", size: "M", category: "Polo", quantity: 300 },
          { sku_code: "BTG-000003", client_item_code: "A.01.0809.002.G", product_name: "Polo Masculino Piquet Arpoador", size: "G", category: "Polo", quantity: 200 },
          { sku_code: "BTG-000101", client_item_code: "C.0659.001.U", product_name: "Toalha de Academia", size: null, category: "Toalha", quantity: 1 },
        ],
      },
    });
    conferirEntrada(estado.gravacoes[0].entrada);
    expect(gravacao.pendente).toBe(true);
    await responder();
    expect(await toque).toBe("gravou");
    expect(gravacao.pendente).toBe(false);
  });

  it("dois toques seguidos levam os dois: o segundo espera o primeiro e vai com as duas mudanças e o edicao que o primeiro devolveu", async () => {
    montar();
    const primeiro = gravarAgora(comToalha);
    // A lista em vigor já é a que está a caminho: o segundo toque se monta sobre ela.
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101"]);
    const segundo = gravarAgora(comCaneca);
    expect(estado.gravacoes).toHaveLength(1);
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101", "BTG-000102"]);
    expect(gravacao.pendente).toBe(true);
    // O servidor devolve a versão 9 (não a 4 que se esperaria, nem a 3 do documento vivo): a seguinte leva a devolvida.
    await responder(estado.gravacoes[0], 9);
    expect(await primeiro).toBe("gravou");
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(9);
    expect(skus(estado.gravacoes[1].entrada.patch.itens ?? [])).toEqual(["BTG-000002", "BTG-000003", "BTG-000101", "BTG-000102"]);
    conferirEntrada(estado.gravacoes[1].entrada);
    expect(gravacao.pendente).toBe(true);
    await responder(estado.gravacoes[1]);
    expect(await segundo).toBe("gravou");
    expect(gravacao.pendente).toBe(false);
    expect(estado.gravacoes).toHaveLength(2);
  });

  it("a resposta antes da escuta: a lista em vigor é a que a gravação devolveu, e a escuta que ainda traz a versão de antes não a desfaz", async () => {
    montar();
    void gravarAgora(comToalha);
    const gravada = await responder();
    expect(gravacao.itens).toEqual(gravada.itens);
    // A escuta entrega de novo a versão 3, de antes da gravação.
    montar(EDICAO);
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101"]);
    // A escuta chega com a versão 4: é a mesma lista.
    montar(gravada);
    expect(gravacao.itens).toEqual(gravada.itens);
    void gravarAgora(poloM(250));
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    expect(quantidadeDe(estado.gravacoes[1].entrada.patch.itens ?? [], "BTG-000101")).toBe(1);
  });

  it("a escuta antes da resposta: enquanto a gravação está a caminho, vale a lista dela; depois, o documento mais novo, e a gravação de outra aba que a escuta traz ganha", async () => {
    montar();
    void gravarAgora(comToalha);
    const gravada = gravadaNoServidor(estado.gravacoes[0].entrada);
    montar(gravada);
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101"]);
    expect(gravacao.pendente).toBe(true);
    await responder(estado.gravacoes[0]);
    expect(gravacao.itens).toEqual(gravada.itens);
    // Outra aba muda a polo M para 250 (versão 5), e a escuta traz.
    const outraAba: EdicaoView = { ...gravada, edicao: 5, itens: comQuantidade(gravada.itens, POLO_M.sku_code, 250) };
    montar(outraAba);
    expect(gravacao.itens).toEqual(outraAba.itens);
    void gravarAgora(poloG(150));
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(5);
    const itens = estado.gravacoes[1].entrada.patch.itens ?? [];
    expect([quantidadeDe(itens, "BTG-000002"), quantidadeDe(itens, "BTG-000003"), quantidadeDe(itens, "BTG-000101")]).toEqual([250, 150, 1]);
  });

  it("a lista que saiu da que estava a caminho leva o edicao que ela devolveu, mesmo com a escuta trazendo antes a versão de outra aba: o servidor recusa em vez de desfazer a outra aba", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      gravarDepois(poloM(250));
      const gravada = await responder(estado.gravacoes[0]);
      // Outra aba grava a versão 5 sobre a 4, e a escuta a traz antes de o relógio andar.
      montar({ ...gravada, edicao: 5, itens: comQuantidade(gravada.itens, POLO_G.sku_code, 10) });
      await avancar(GRAVAR_APOS_MS);
      expect(estado.gravacoes).toHaveLength(2);
      expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    });
  });

  it("o conflito descarta a lista a caminho e a que esperava, chama o aoFalhar uma vez, relança para quem tocou e volta ao documento vivo; a próxima leva o edicao dele", async () => {
    montar();
    const primeiro = gravarAgora(comToalha);
    const segundo = gravarAgora(comCaneca);
    await recusar(estado.gravacoes[0]);
    expect(falhas).toHaveLength(1);
    expect(falhas[0]).toMatchObject({ code: "failed-precondition", message: "A edição mudou em outra aba" });
    expect(await primeiro).toMatchObject({ message: "A edição mudou em outra aba" });
    expect(await segundo).toMatchObject({ message: "A edição mudou em outra aba" });
    expect(estado.gravacoes).toHaveLength(1);
    expect(gravacao.itens).toEqual(EDICAO.itens);
    expect(gravacao.pendente).toBe(false);
    // A escuta traz a outra aba: a versão 4, com a polo M em 250.
    const outraAba: EdicaoView = { ...EDICAO, edicao: 4, itens: comQuantidade(EDICAO.itens, POLO_M.sku_code, 250) };
    montar(outraAba);
    expect(gravacao.itens).toEqual(outraAba.itens);
    void gravarAgora(poloG(150));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    expect(falhas).toHaveLength(1);
  });

  it("o conflito também descarta a que esperava o relógio: nada mais vai ao servidor", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      gravarDepois(poloM(250));
      await recusar(estado.gravacoes[0]);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
      expect(gravacao.itens).toEqual(EDICAO.itens);
      expect(falhas).toHaveLength(1);
    });
  });

  it("outra recusa (a frase do servidor) tem o mesmo caminho: o aoFalhar com o erro, a promessa recusada e a lista do documento", async () => {
    montar();
    const toque = gravarAgora(comToalha);
    await recusar(estado.gravacoes[0], "invalid-argument", "A edição leva até 100 itens");
    expect(falhas).toEqual([expect.objectContaining({ code: "invalid-argument", message: "A edição leva até 100 itens" })]);
    expect(await toque).toMatchObject({ message: "A edição leva até 100 itens" });
    expect(gravacao.itens).toEqual(EDICAO.itens);
  });

  it("o gravarDepois junta as mudanças de um segundo: uma gravação, com a última lista, um segundo depois da última mudança; o relógio não conta como a caminho", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(301));
      expect(quantidadeDe(gravacao.itens, "BTG-000002")).toBe(301);
      await avancar(600);
      gravarDepois(poloM(302));
      expect(quantidadeDe(gravacao.itens, "BTG-000002")).toBe(302);
      expect(gravacao.pendente).toBe(false);
      await avancar(GRAVAR_APOS_MS - 1);
      expect(estado.gravacoes).toEqual([]);
      await avancar(1);
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada.expected_edicao).toBe(3);
      expect(quantidadeDe(estado.gravacoes[0].entrada.patch.itens ?? [], "BTG-000002")).toBe(302);
      conferirEntrada(estado.gravacoes[0].entrada);
      expect(gravacao.pendente).toBe(true);
      await responder();
      expect(gravacao.pendente).toBe(false);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });

  it("o gravarAgora leva junto o que esperava o relógio, na hora", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      const toque = gravarAgora(comToalha);
      expect(estado.gravacoes).toHaveLength(1);
      const itens = estado.gravacoes[0].entrada.patch.itens ?? [];
      expect([quantidadeDe(itens, "BTG-000002"), quantidadeDe(itens, "BTG-000101")]).toEqual([250, 1]);
      await responder();
      expect(await toque).toBe("gravou");
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });

  it("terminar manda na hora a que espera o relógio e só resolve quando ela chega ao servidor; sem nada por gravar, resolve na hora", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      let terminou = false;
      act(() => {
        void gravacao.terminar().then(() => {
          terminou = true;
        });
      });
      expect(estado.gravacoes).toHaveLength(1);
      expect(quantidadeDe(estado.gravacoes[0].entrada.patch.itens ?? [], "BTG-000002")).toBe(250);
      await avancar(0);
      expect(terminou).toBe(false);
      await responder();
      await avancar(0);
      expect(terminou).toBe(true);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
      expect(await desfecho(gravacao.terminar())).toBe("gravou");
    });
  });

  it("terminar com uma a caminho e outra no relógio espera as duas, a segunda logo depois da primeira; a recusa chega a quem espera", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      gravarDepois(poloM(250));
      let fim: Promise<"gravou" | Error> = Promise.resolve("gravou");
      act(() => {
        fim = desfecho(gravacao.terminar());
      });
      expect(estado.gravacoes).toHaveLength(1);
      await responder(estado.gravacoes[0]);
      expect(estado.gravacoes).toHaveLength(2);
      expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
      await recusar(estado.gravacoes[1]);
      expect(await fim).toMatchObject({ message: "A edição mudou em outra aba" });
    });
  });

  it("terminar espera também o que se grava durante a espera: o toque que entra depois do 'Voltar ao evento' vai logo depois do que estava a caminho, e o terminar só resolve quando ele chega", async () => {
    montar();
    void gravarAgora(comToalha);
    const voltar = terminarAgora();
    // Durante o "Gravando no evento…", o catálogo segue ativo: outro toque entra na fila.
    const brinde = gravarAgora(comCaneca);
    expect(estado.gravacoes).toHaveLength(1);
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
    expect(skus(estado.gravacoes[1].entrada.patch.itens ?? [])).toEqual(["BTG-000002", "BTG-000003", "BTG-000101", "BTG-000102"]);
    await microtarefas();
    expect(voltar.chegou()).toBe(false);
    await responder(estado.gravacoes[1]);
    expect(await voltar.fim).toBe("gravou");
    expect(await brinde).toBe("gravou");
    expect(estado.gravacoes).toHaveLength(2);
  });

  it("terminar com o contador do painel mudando durante a espera: a lista vai logo depois da que estava a caminho, sem esperar o relógio, e o terminar espera por ela (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      const voltar = terminarAgora();
      gravarDepois(poloM(250));
      await responder(estado.gravacoes[0]);
      await avancar(0);
      expect(estado.gravacoes).toHaveLength(2);
      expect(estado.gravacoes[1].entrada.expected_edicao).toBe(4);
      const itens = estado.gravacoes[1].entrada.patch.itens ?? [];
      expect([quantidadeDe(itens, "BTG-000002"), quantidadeDe(itens, "BTG-000101")]).toEqual([250, 1]);
      expect(voltar.chegou()).toBe(false);
      await responder(estado.gravacoes[1]);
      expect(await voltar.fim).toBe("gravou");
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(2);
    });
  });

  it("terminar relança a recusa do que se gravou durante a espera", async () => {
    montar();
    void gravarAgora(comToalha);
    const voltar = terminarAgora();
    void gravarAgora(comCaneca);
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    await recusar(estado.gravacoes[1]);
    expect(await voltar.fim).toMatchObject({ message: "A edição mudou em outra aba" });
    expect(falhas).toHaveLength(1);
  });

  it("descartar para o relógio e solta a lista que espera, sem mandar e sem o aoFalhar: a lista em vigor volta ao documento, e nem o relógio nem o desmonte a mandam (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      act(() => gravacao.descartar());
      expect(gravacao.itens).toEqual(EDICAO.itens);
      expect(gravacao.pendente).toBe(false);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toEqual([]);
      act(() => raiz!.unmount());
      raiz = null;
      expect(estado.gravacoes).toEqual([]);
      expect(falhas).toEqual([]);
    });
  });

  it("descartar recusa quem esperava a lista na vez e deixa a que está a caminho terminar: o toque e o terminar que a esperavam recebem a recusa, sem o aoFalhar, e nada mais vai ao servidor", async () => {
    montar();
    const primeiro = gravarAgora(comToalha);
    const segundo = gravarAgora(comCaneca);
    const voltar = terminarAgora();
    act(() => gravacao.descartar());
    expect(await segundo).toBeInstanceOf(Error);
    expect(await voltar.fim).toBeInstanceOf(Error);
    // A lista em vigor é a que está a caminho.
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101"]);
    expect(gravacao.pendente).toBe(true);
    const gravada = await responder(estado.gravacoes[0]);
    expect(await primeiro).toBe("gravou");
    expect(gravacao.itens).toEqual(gravada.itens);
    expect(estado.gravacoes).toHaveLength(1);
    expect(falhas).toEqual([]);
  });

  it("descartar com o id vale para a edição que o modo fechou (a escuta trouxe o envio por outra aba, e a edição já não chega aberta): nem o relógio nem o desmonte a mandam (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      montar(null);
      act(() => gravacao.descartar(EDICAO.id));
      await avancar(GRAVAR_APOS_MS * 3);
      act(() => raiz!.unmount());
      raiz = null;
      expect(estado.gravacoes).toEqual([]);
      expect(falhas).toEqual([]);
    });
  });

  it("descartar sem o id, com o modo fechado, e com o id de outra edição não toca a lista da que fechou: ela vai no segundo dela (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      montar(null);
      act(() => gravacao.descartar());
      act(() => gravacao.descartar(OUTRA.id));
      await avancar(GRAVAR_APOS_MS);
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 3 });
      expect(quantidadeDe(estado.gravacoes[0].entrada.patch.itens ?? [], "BTG-000002")).toBe(250);
    });
  });

  it("saindo da tela, a que espera o relógio vai na hora", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      expect(estado.gravacoes).toEqual([]);
      act(() => raiz!.unmount());
      raiz = null;
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada.expected_edicao).toBe(3);
      expect(quantidadeDe(estado.gravacoes[0].entrada.patch.itens ?? [], "BTG-000002")).toBe(250);
      conferirEntrada(estado.gravacoes[0].entrada);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });

  it("sem a edição (o modo fechado), nada grava: o gravarAgora recusa e o gravarDepois não faz nada", async () => {
    await comRelogioFalso(async () => {
      montar(null);
      expect(gravacao.itens).toEqual([]);
      expect(await gravarAgora(comToalha)).toBeInstanceOf(Error);
      gravarDepois(comToalha);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toEqual([]);
      expect(falhas).toEqual([]);
    });
  });
});

/**
 * O voltar do navegador (o menu dele, ou o history.go) troca o ?evento= de
 * uma edição para outra na mesma rota, e o Estoque não remonta: as listas, a
 * resposta e as esperas são de cada edição, pelo id.
 */
describe("a gravação por edição, com o ?evento= trocando no Estoque montado", () => {
  it("a lista da anterior não aparece na nova, e a mudança feita na nova vai a ela, com a base dela, sem esperar a gravação da anterior, que termina sozinha", async () => {
    montar();
    const naAnterior = gravarAgora(comToalha);
    expect(estado.gravacoes).toHaveLength(1);
    montar(OUTRA);
    expect(gravacao.itens).toEqual(OUTRA.itens);
    expect(gravacao.pendente).toBe(false);
    const naNova = gravarAgora(comToalha);
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toStrictEqual({
      id: OUTRA.id,
      expected_edicao: 7,
      patch: {
        itens: [
          { sku_code: "BTG-000102", client_item_code: "B.0412.001.U", product_name: "Caneca DEMO-Banco Cerrado", size: null, category: "Brindes", quantity: 40 },
          { sku_code: "BTG-000101", client_item_code: "C.0659.001.U", product_name: "Toalha de Academia", size: null, category: "Toalha", quantity: 1 },
        ],
      },
    });
    expect(gravacao.pendente).toBe(true);
    await responder(estado.gravacoes[0]);
    expect(await naAnterior).toBe("gravou");
    expect(skus(gravacao.itens)).toEqual(["BTG-000102", "BTG-000101"]);
    expect(gravacao.pendente).toBe(true);
    const daNova = await responder(estado.gravacoes[1]);
    expect(await naNova).toBe("gravou");
    expect(gravacao.itens).toEqual(daNova.itens);
    expect(gravacao.pendente).toBe(false);
    expect(estado.gravacoes.map((vez) => vez.entrada.id)).toEqual([EDICAO.id, OUTRA.id]);
    expect(falhas).toEqual([]);
  });

  it("a lista da anterior que espera o relógio vai na hora quando a nova abre, com a base da anterior; a recusa dela avisa pelo aoFalhar e não mexe na lista da nova (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      montar(OUTRA);
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 3 });
      expect(quantidadeDe(estado.gravacoes[0].entrada.patch.itens ?? [], "BTG-000002")).toBe(250);
      conferirEntrada(estado.gravacoes[0].entrada);
      expect(gravacao.itens).toEqual(OUTRA.itens);
      expect(gravacao.pendente).toBe(false);
      await recusar(estado.gravacoes[0]);
      expect(falhas).toEqual([expect.objectContaining({ code: "failed-precondition", message: "A edição mudou em outra aba" })]);
      expect(gravacao.itens).toEqual(OUTRA.itens);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });

  it("o aoFalhar diz de que edição é a gravação recusada: a da anterior, que a nova abriu e mandou, e depois a da nova (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      montar(OUTRA);
      expect(estado.gravacoes).toHaveLength(1);
      await recusar(estado.gravacoes[0]);
      void gravarAgora(comToalha);
      expect(estado.gravacoes[1].entrada.id).toBe(OUTRA.id);
      await recusar(estado.gravacoes[1], "unavailable", "O servidor não respondeu.");
      expect(falhas).toHaveLength(2);
      expect(edicoesDasFalhas).toEqual([EDICAO.id, OUTRA.id]);
    });
  });

  it("a lista que a anterior tinha na vez, atrás da que estava a caminho, continua dela: vai à anterior quando a primeira volta, com o edicao que ela devolveu, e a nova segue com a dela", async () => {
    montar();
    const primeiro = gravarAgora(comToalha);
    const segundo = gravarAgora(comCaneca);
    montar(OUTRA);
    expect(gravacao.itens).toEqual(OUTRA.itens);
    expect(gravacao.pendente).toBe(false);
    await responder(estado.gravacoes[0], 9);
    expect(await primeiro).toBe("gravou");
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 9 });
    expect(skus(estado.gravacoes[1].entrada.patch.itens ?? [])).toEqual(["BTG-000002", "BTG-000003", "BTG-000101", "BTG-000102"]);
    await responder(estado.gravacoes[1]);
    expect(await segundo).toBe("gravou");
    expect(gravacao.itens).toEqual(OUTRA.itens);
    expect(gravacao.pendente).toBe(false);
  });

  it("a mudança da nova no relógio, com a gravação da anterior a caminho, vai à nova um segundo depois, sem esperar a anterior (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      montar(OUTRA);
      gravarDepois((itens) => comQuantidade(itens, CANECA.sku, 41));
      expect(quantidadeDe(gravacao.itens, CANECA.sku)).toBe(41);
      await avancar(GRAVAR_APOS_MS);
      expect(estado.gravacoes).toHaveLength(2);
      expect(estado.gravacoes[1].entrada).toMatchObject({ id: OUTRA.id, expected_edicao: 7 });
      expect(estado.gravacoes[1].entrada.patch.itens).toEqual([expect.objectContaining({ sku_code: CANECA.sku, quantity: 41 })]);
    });
  });

  it("o terminar é o da edição aberta: na nova, resolve sem esperar a gravação da anterior", async () => {
    montar();
    void gravarAgora(comToalha);
    montar(OUTRA);
    const voltar = terminarAgora();
    await microtarefas();
    expect(voltar.chegou()).toBe(true);
    expect(await voltar.fim).toBe("gravou");
    expect(estado.gravacoes).toHaveLength(1);
  });

  it("descartar sem o id é o da edição aberta: na nova, não toca a lista que a anterior tinha na vez", async () => {
    montar();
    void gravarAgora(comToalha);
    const segundo = gravarAgora(comCaneca);
    montar(OUTRA);
    act(() => gravacao.descartar());
    await responder(estado.gravacoes[0]);
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 4 });
    await responder(estado.gravacoes[1]);
    expect(await segundo).toBe("gravou");
    expect(falhas).toEqual([]);
  });

  it("voltando à anterior, a lista em vigor é a dela de novo, com a gravação dela a caminho, e a próxima leva o edicao que ela devolveu", async () => {
    montar();
    const primeiro = gravarAgora(comToalha);
    montar(OUTRA);
    montar(EDICAO);
    expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003", "BTG-000101"]);
    expect(gravacao.pendente).toBe(true);
    const gravada = await responder(estado.gravacoes[0]);
    expect(await primeiro).toBe("gravou");
    expect(gravacao.itens).toEqual(gravada.itens);
    void gravarAgora(poloM(250));
    expect(estado.gravacoes).toHaveLength(2);
    expect(estado.gravacoes[1].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 4 });
  });

  it("o modo que fecha não é troca: a lista da que fechou fica no relógio dela e não aparece sem edição, onde nada grava; reaberta, ela segue com a lista, que vai no segundo dela (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      // A leitura falha e o modo fecha: a gravação ainda vale.
      montar(null);
      expect(gravacao.itens).toEqual([]);
      expect(gravacao.pendente).toBe(false);
      expect(estado.gravacoes).toEqual([]);
      const semEdicao = gravarAgora(comToalha);
      gravarDepois(comToalha);
      expect(estado.gravacoes).toEqual([]);
      expect(await semEdicao).toBeInstanceOf(Error);
      // A nova tentativa lê: o modo abre de novo, com a lista que esperava.
      montar(EDICAO);
      expect(skus(gravacao.itens)).toEqual(["BTG-000002", "BTG-000003"]);
      expect(quantidadeDe(gravacao.itens, "BTG-000002")).toBe(250);
      await avancar(GRAVAR_APOS_MS);
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 3 });
      expect(skus(estado.gravacoes[0].entrada.patch.itens ?? [])).toEqual(["BTG-000002", "BTG-000003"]);
      expect(falhas).toEqual([]);
    });
  });

  it("o desmonte manda a que espera o relógio de todas as edições: a da nova na hora, e a da anterior, que estava na vez, quando a gravação dela volta (relógio falso)", async () => {
    await comRelogioFalso(async () => {
      montar();
      void gravarAgora(comToalha);
      gravarDepois(poloM(250));
      montar(OUTRA);
      expect(estado.gravacoes).toHaveLength(1);
      gravarDepois((itens) => comQuantidade(itens, CANECA.sku, 41));
      act(() => raiz!.unmount());
      raiz = null;
      expect(estado.gravacoes).toHaveLength(2);
      expect(estado.gravacoes[1].entrada).toMatchObject({ id: OUTRA.id, expected_edicao: 7 });
      expect(estado.gravacoes[1].entrada.patch.itens).toEqual([expect.objectContaining({ sku_code: CANECA.sku, quantity: 41 })]);
      await responder(estado.gravacoes[0]);
      expect(estado.gravacoes).toHaveLength(3);
      expect(estado.gravacoes[2].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 4 });
      const itens = estado.gravacoes[2].entrada.patch.itens ?? [];
      expect([quantidadeDe(itens, "BTG-000002"), quantidadeDe(itens, "BTG-000101"), quantidadeDe(itens, CANECA.sku)]).toEqual([250, 1, undefined]);
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(3);
    });
  });

  it("o desmonte com o modo fechado manda na hora a que espera o relógio da que fechou", async () => {
    await comRelogioFalso(async () => {
      montar();
      gravarDepois(poloM(250));
      montar(null);
      act(() => raiz!.unmount());
      raiz = null;
      expect(estado.gravacoes).toHaveLength(1);
      expect(estado.gravacoes[0].entrada).toMatchObject({ id: EDICAO.id, expected_edicao: 3 });
      await avancar(GRAVAR_APOS_MS * 3);
      expect(estado.gravacoes).toHaveLength(1);
    });
  });
});
