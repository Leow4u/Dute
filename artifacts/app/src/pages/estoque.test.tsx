import { readFileSync } from "node:fs";

import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StockToolbar } from "@/components/stock/stock-workbench";
import type { StockItem } from "@/lib/stock-items";
import { telaDoWmsNaV3 } from "@/lib/wms-v3";
import { violacoesDeAcessibilidade } from "@/test/acessibilidade";
import type { LocalComDatas } from "@/lib/datas-de-entrada";
import { functionRoute } from "@/lib/functions-api";
import { textosDaTela, textosForaDaLista } from "@/test/textos";

import { AgendaDoItem, ItemList, LinhaDoMovimento, SecaoDoGiro, SecaoOndeEsta, buscarDatasDaFicha } from "./estoque";
import { payloadDaMovimentacao } from "./movements";

/**
 * O Estoque na v3 (parte 4.7d): a lista de itens com o código, o nome, o
 * endereço e os saldos; a busca com rótulo; o código sem o vermelho, que na
 * v3 é só da ação principal e do alerta. Os dias parado (parte 5.4c): as
 * etiquetas na lista e o giro e as caixas na ficha.
 */

const item = (key: string, extra: Partial<StockItem> = {}): StockItem => ({
  key,
  skuCode: `BTG-${key}`,
  name: "Camisa polo",
  detail: "M · azul",
  onHand: 12,
  reserved: 0,
  available: 12,
  locations: [{ id: "A-01-02", qty: 12 }],
  photos: ["foto.jpg"],
  low: false,
  zero: false,
  sku: {},
  ...extra,
} as StockItem);

const ITENS = [
  item("000001", { clientCode: "POLO-M-AZ" }),
  item("000002", { name: "Calça social", detail: "42", onHand: 0, available: 0, zero: true, photos: [], locations: [] }),
];

function lista(selectedKey?: string) {
  return renderToStaticMarkup(
    <div className="v3">
      <ItemList items={ITENS} selectedKey={selectedKey} onSelect={() => undefined} />
    </div>,
  );
}

describe("Estoque na v3", () => {
  it("o espelho segue disponível na lista e a ficha apresenta cada compromisso com seu período", () => {
    const janeiro = {
      sku_code: "BTG-000227", event_id: "sol-jan", event_name: "Necton janeiro", event_edition_id: "edicao-jan",
      quantity: 1, separation_date: "2027-01-26", return_date: "2027-01-31", return_buffer_days: 1, deficit_qty: 0,
    };
    const fevereiro = { ...janeiro, event_id: "sol-fev", event_name: "Evento fevereiro", event_edition_id: null,
      separation_date: "2027-02-15", return_date: "2027-02-18", deficit_qty: 1 };
    const espelho = item("000227", { clientCode: "MAT-014", name: "Espelho", onHand: 1, available: 1, agendamentos: [janeiro, fevereiro] });
    const html = renderToStaticMarkup(<ItemList items={[espelho]} onSelect={() => undefined} />);
    const linha = new JSDOM(html).window.document.querySelector("button")!;
    expect(linha.textContent).toContain("2 eventos agendados");
    expect(linha.textContent).not.toContain("reservados");
    expect(linha.lastElementChild?.textContent).toContain("1");
    const htmlFicha = renderToStaticMarkup(<Router ssrPath="/estoque"><AgendaDoItem agendamentos={espelho.agendamentos} /></Router>);
    const ficha = new JSDOM(htmlFicha).window.document;
    expect(ficha.querySelectorAll("li")).toHaveLength(2);
    expect(ficha.querySelectorAll("a")).toHaveLength(1);
    expect(ficha.querySelector("a")?.getAttribute("href")).toBe("/eventos/edicao?id=edicao-jan");
    expect(ficha.body.textContent).toMatch(/1 unidade agendada.*26\/01\/2027.*31\/01\/2027.*Conferência de 1 dia/);
    expect(ficha.querySelectorAll("li")[1]?.textContent).toContain("Falta 1 unidade para esta edição.");
    expect(renderToStaticMarkup(<AgendaDoItem />)).toBe("");
  });

  it("a tela está na lista da v3; o Mapa, as Posições e as Etiquetas, ainda não", () => {
    expect(telaDoWmsNaV3("/estoque")).toBe(true);
    for (const tela of ["/estoque/mapa", "/estoque/posicoes", "/estoque/etiquetas"]) expect(telaDoWmsNaV3(tela), tela).toBe(false);
  });

  it("cada item com o código, o nome, o endereço, os saldos e o selo", () => {
    expect(textosDaTela(lista())).toEqual([
      "Item",
      "Endereço",
      "Saldo",
      "Disponível",
      "POLO-M-AZ",
      "Camisa polo",
      "· M · azul",
      "A-01-02",
      "12",
      "BTG-000002",
      "Calça social",
      "· 42",
      "Zerado",
      "Sem foto",
      "Sem endereço",
      "0",
    ]);
  });

  it("o código fica no texto, sem o vermelho da ação principal", () => {
    const html = lista();
    expect(html).toMatch(/<p class="font-mono text-sm font-bold text-foreground">POLO-M-AZ<\/p>/);
    expect(html).not.toMatch(/text-primary[^"]*">POLO-M-AZ/);
  });

  it("a busca do Estoque e do Histórico tem rótulo", () => {
    expect(readFileSync(new URL("./estoque.tsx", import.meta.url), "utf8")).toMatch(/<span className="sr-only">Buscar por código, nome ou endereço<\/span>/);
    const barra = renderToStaticMarkup(<StockToolbar search="" onSearchChange={() => undefined} placeholder="Buscar por SKU interno da movimentação" />);
    expect(barra).toMatch(/<label[^>]*><span class="sr-only">Buscar por SKU interno da movimentação<\/span>/);
  });

  it("quem só consulta (o suporte) não vê a Contagem, Registrar movimentação nem as ações da ficha", () => {
    const fonte = readFileSync(new URL("./estoque.tsx", import.meta.url), "utf8");
    // Só o "Contagem" do cabeçalho vai à entrada; o aviso da abertura vai à tela da abertura, e "Contar este item" à
    // prateleira do item ou à rodada (18/11/2026).
    expect(fonte).toContain('href={stockHref("/wms/contagem", customerCode, stockId)}');
    expect(fonte).toMatch(/\{warehouseWriter \? \(\s*<Button asChild variant="outline">\s*<Link href=\{stockHref\("\/wms\/contagem", customerCode, stockId\)\}>/);
    expect(fonte).toMatch(/warehouseWriter \? \(\s*<Button asChild variant="outline" size="sm">\s*<Link href=\{ROTA_DA_ABERTURA\}>/);
    expect(fonte).toContain("const contar = contarOItem(item.locations);");
    expect(fonte).toMatch(/\{warehouseWriter \? \(\s*<div className="mt-auto flex[\s\S]{0,400}?<Link href=\{stockHref\(contar\.href, customerCode, stockId\)\}>/);
    expect(fonte).toMatch(/\{warehouseWriter \? \(\s*<div className="mt-auto flex/);
    expect(fonte).toContain('{tab === "history" && warehouseWriter ? (');
  });

  it("sem exemplo no motivo da movimentação", () => {
    expect(readFileSync(new URL("./movements.tsx", import.meta.url), "utf8")).not.toContain("Ex.:");
  });

  it("a movimentação vai para o cliente ativo, com o sinal do tipo", () => {
    const valores = {
      data: "2026-10-25T10:00",
      tipo_mov: "AJUSTE_ENTRADA",
      cod_sku: "ITAU-000001",
      produto: "Cadeira",
      qtde: 2,
      sinal: -1,
      origem: "",
      destino: "A-01-02",
      responsavel: "",
      doc_nf: "",
      motivo: "Contagem física",
    };
    expect(payloadDaMovimentacao(valores, "Itaú", "chave-1")).toEqual({
      ...valores,
      data: new Date("2026-10-25T10:00").toISOString(),
      sinal: 1,
      customer_code: "Itaú",
      idempotency_key: "chave-1",
    });
    expect(payloadDaMovimentacao({ ...valores, tipo_mov: "SAIDA" }, "Itaú", "chave-2")).toMatchObject({ sinal: -1, customer_code: "Itaú" });
  });

  it("passa nas regras WCAG 2.1 A e AA do axe", async () => {
    expect(await violacoesDeAcessibilidade(lista("000001"))).toEqual([]);
    expect(await violacoesDeAcessibilidade(renderToStaticMarkup(<StockToolbar search="" onSearchChange={() => undefined} placeholder="Buscar por SKU interno da movimentação" />))).toEqual([]);
  });
});

const GIRO = {
  relogio: { primeira_entrada: "2026-04-03T15:00:00.000Z", ultima_entrada: "2026-04-03T15:00:00.000Z", ultima_saida: "2026-07-12T15:00:00.000Z" },
  diasParado: 100,
  etiquetas: ["parado" as const, "sem_giro" as const],
  rotulos: ["Parado 90+ dias", "Sem giro"],
};

const CAIXAS = [
  { code: "CX-000001", posicao: "A-01", diasParado: 100, parada: true },
  { code: "CX-000003", posicao: "B-09", diasParado: 19, parada: false },
];

function giro(semGiro = false) {
  return renderToStaticMarkup(
    <div className="v3">
      {semGiro ? <SecaoDoGiro caixas={[]} rotuloDaCaixaParada="Parado 90+ dias" /> : <SecaoDoGiro giro={GIRO} caixas={CAIXAS} rotuloDaCaixaParada="Parado 90+ dias" />}
    </div>,
  );
}

describe("os dias parado no Estoque (parte 5.4c)", () => {
  it("a etiqueta na lista, junto das outras do item, sem o vermelho", () => {
    const html = renderToStaticMarkup(
      <div className="v3">
        <ItemList items={[item("000001", { clientCode: "POLO-M-AZ", giro: GIRO })]} onSelect={() => undefined} />
      </div>,
    );
    expect(textosDaTela(html)).toEqual(["Item", "Endereço", "Saldo", "Disponível", "POLO-M-AZ", "Camisa polo", "· M · azul", "A-01-02", "Parado 90+ dias", "Sem giro", "12"]);
    expect(html).toMatch(/bg-warning-soft text-warning-soft-foreground">Parado 90\+ dias</);
    expect(html).not.toMatch(/destructive[^"]*">Parado/);
  });

  it("a ficha mostra o giro e as caixas, com os dias de cada uma", () => {
    expect(textosDaTela(giro())).toEqual([
      "Giro",
      "Última entrada",
      "03/04/2026",
      "Última saída",
      "12/07/2026",
      "Sem movimento",
      "100 dias",
      "Parado 90+ dias",
      "Sem giro",
      "Caixas",
      "CX-000001",
      "A-01",
      "CX-000003",
      "B-09",
      "19 dias",
    ]);
  });

  it("sem a memória do item e sem caixa, a ficha não mostra nada", () => {
    expect(textosDaTela(giro(true))).toEqual([]);
  });

  it("passa nas regras WCAG 2.1 A e AA do axe", async () => {
    expect(await violacoesDeAcessibilidade(giro())).toEqual([]);
  });
});

describe("as datas de entrada na ficha (FIFO por data, parte 6)", () => {
  // A tela aprovada (docs/mockups/WmsItemDatas.dc.html), com o RECEBIMENTO a mais.
  const LOCAIS: LocalComDatas[] = [
    { local: "B-05", pecas: 16, datas: [{ desde: "2026-10-22", pecas: 16 }] },
    {
      local: "B-02",
      pecas: 90,
      datas: [
        { desde: "2026-10-30", pecas: 30 },
        { desde: "2026-11-03", pecas: 60 },
      ],
    },
    { local: "RECEBIMENTO", pecas: 40, datas: [] },
  ];
  const LOCATIONS = [
    { id: "B-02", qty: 90 },
    { id: "RECEBIMENTO", qty: 40 },
    { id: "B-05", qty: 16 },
  ];
  const secao = (locais: LocalComDatas[] | null, podeGuardar = false) =>
    renderToStaticMarkup(
      <div className="v3">
        <SecaoOndeEsta locations={LOCATIONS} locais={locais} podeGuardar={podeGuardar} onGuardar={() => undefined} />
      </div>,
    );
  /** Cada linha de "Onde está": o local, a data e a quantidade. */
  const linhas = (html: string) => {
    const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
    const resultado = [...dom.window.document.querySelectorAll("section li, section > div")].map((linha) =>
      [...linha.children].map((celula) => celula.textContent?.trim() ?? ""),
    );
    dom.window.close();
    return resultado;
  };

  afterEach(() => vi.unstubAllGlobals());

  it("uma linha por prateleira e data, a de data mais antiga primeiro, e o RECEBIMENTO no fim, sem data", () => {
    expect(linhas(secao(LOCAIS))).toEqual([
      ["B-05", "desde 22/10/2026", "16 un."],
      ["B-02", "desde 30/10/2026", "30 un."],
      ["B-02", "desde 03/11/2026", "60 un."],
      ["RECEBIMENTO", "", "40 un."],
    ]);
  });

  it("sem as datas (carregando, sem leitura ou com erro), a quantidade de cada local, como antes", () => {
    expect(linhas(secao(null))).toEqual([
      ["B-02", "90 un."],
      ["RECEBIMENTO", "40 un."],
      ["B-05", "16 un."],
    ]);
    expect(linhas(secao([]))).toHaveLength(3);
  });

  it("com as datas, a área continua com o Guardar para a coordenação (parte 7e), e a prateleira não", () => {
    const html = secao(LOCAIS, true);
    const botoes = [...html.matchAll(/aria-label="([^"]+)"[^>]*>Guardar<\/button>/g)].map((match) => match[1]);
    expect(botoes).toEqual(["Guardar do RECEBIMENTO"]);
    expect(html).toMatch(/bg-warning-soft text-warning-soft-foreground"[^>]*>RECEBIMENTO</);
    expect(html).toMatch(/bg-info-soft text-info-soft-foreground"[^>]*>B-05</);
  });

  it("o que as entradas não cobrem diz sem data", () => {
    const html = secao([{ local: "A-01", pecas: 25, datas: [{ desde: null, pecas: 10 }, { desde: "2026-10-30", pecas: 15 }] }], true);
    expect(linhas(html)).toEqual([
      ["A-01", "sem data", "10 un."],
      ["A-01", "desde 30/10/2026", "15 un."],
    ]);
  });

  it("só rótulos e dados, sem legenda, e passa no axe", async () => {
    const html = secao(LOCAIS, true);
    expect(textosForaDaLista(html, ["Onde está", "B-05", "B-02", "RECEBIMENTO", "Guardar", /^desde \d{2}\/\d{2}\/\d{4}$/, /^\d[\d.]* un\.$/])).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("a leitura vai ao getStockDates com o cliente ativo e o SKU no caminho, e deixa de fora o que não é local", async () => {
    const caminho = "/api/warehouse/stock-dates/BTG%20Pactual/BTG-000214";
    const route = functionRoute(caminho, "GET");
    expect(route?.name).toBe("getStockDates");
    expect(await route?.payload(caminho)).toEqual({ customer_code: "BTG Pactual", sku_code: "BTG-000214" });
    expect(await route?.payload(caminho, { headers: { "x-stock-id": "inst" } })).toEqual({
      customer_code: "BTG Pactual", sku_code: "BTG-000214", stock_id: "inst",
    });
    expect(functionRoute(caminho, "POST")).toBeNull();

    const chamadas: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      chamadas.push(url);
      return new Response(
        JSON.stringify({ datas: [], locais: [...LOCAIS, { local: "", pecas: 3, datas: [] }, { local: "C-01", pecas: 0, datas: [] }] }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    expect(await buscarDatasDaFicha("BTG Pactual", "BTG-000214")).toEqual(LOCAIS);
    expect(chamadas).toEqual([caminho]);
  });
});

describe("o Guardar do saldo parado numa área (decisão 16, parte 7e)", () => {
  const locais = [
    { id: "A-03", qty: 12 },
    { id: "RECEBIMENTO", qty: 30 },
    { id: "Expedição", qty: 2 },
    { id: "EXPEDICAO", qty: 0 },
  ];
  const secao = (podeGuardar: boolean) =>
    renderToStaticMarkup(<SecaoOndeEsta locations={locais} podeGuardar={podeGuardar} onGuardar={() => undefined} />);

  it("a coordenação vê o Guardar só no saldo de uma área, em qualquer grafia, e com peça", () => {
    const html = secao(true);
    const botoes = [...html.matchAll(/aria-label="([^"]+)"[^>]*>Guardar<\/button>/g)].map((match) => match[1]);
    expect(botoes).toEqual(["Guardar do RECEBIMENTO", "Guardar do Expedição"]);
  });

  it("quem não coordena não vê o Guardar", () => {
    expect(secao(false)).not.toContain(">Guardar</button>");
  });

  it("a área fica em âmbar e a prateleira, como antes", () => {
    const html = secao(true);
    expect(html).toMatch(/bg-warning-soft text-warning-soft-foreground"[^>]*>RECEBIMENTO</);
    expect(html).toMatch(/bg-info-soft text-info-soft-foreground"[^>]*>A-03</);
  });

  it("mostra só rótulos, dados e ações e passa no axe", async () => {
    const html = secao(true);
    expect(textosDaTela(html)).toEqual(["Onde está", "A-03", "12 un.", "RECEBIMENTO", "30 un.", "Guardar", "Expedição", "2 un.", "EXPEDICAO", "0 un."]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });
});

/** Sem rede (docs/plataforma/diagnostico-carregamento.md, decisão 2 do celular, de 06/11/2026). */
describe("Estoque sem conexão", () => {
  const fonte = readFileSync(new URL("./estoque.tsx", import.meta.url), "utf8");

  it("a lista lida fica com a hora; sem nada lido, o aviso; a falta de conexão não troca a lista pelo erro", () => {
    // A falha sai das cópias da useLeituraComFalha: na nova tentativa, a falta de conexão continua a falta, e o aviso
    // fica com o foco nele (parte 13b). As fotos ficam fora da falha da lista: a falha delas tem o aviso próprio.
    expect(fonte).toContain("const falhaDaLista = falhaDasLeituras([");
    // A lista lida, com a falta: a hora dela fica na linha de estado sob o título (parte 7b), não na faixa que empurra a lista.
    expect(fonte).toContain('estado={<LinhaDeEstado id={ID_DA_LINHA} leitura={leiturasDaLista} objeto="estoque" pedidaPelaPessoa={atualizarLista.voltando} />}');
    expect(fonte).not.toContain("FaixaSemConexao");
    expect(fonte).not.toContain("Carregando estoque...");
    // Sem nada lido (com ou sem rede), a FalhaNaLeitura no lugar da lista; na primeira leitura, nada (a linha de estado diz).
    expect(fonte.indexOf("{falhaDaLista ? (")).toBeLessThan(fonte.indexOf("Não consegui carregar o estoque."));
    expect(fonte.indexOf("Não consegui carregar o estoque.")).toBeLessThan(fonte.indexOf(") : aindaLendo ? null : ("));
  });
});

/** O mover no histórico do item (mover caixa, 19/11/2026): o rótulo dele, sem caixa nem prateleira. */
describe("o mover nos Últimos movimentos do item", () => {
  it("o mover diz Mudança de prateleira, na saída e na entrada", async () => {
    const html = renderToStaticMarkup(
      <div>
        <LinhaDoMovimento row={{ id: "m1", tipo_mov: "SAIDA", movement_kind: "box_move_out", qtde: 20, sinal: -1, data: "2026-11-19T17:32:00.000Z" }} />
        <LinhaDoMovimento row={{ id: "m2", tipo_mov: "ENTRADA", movement_kind: "box_move_in", qtde: 20, sinal: 1, data: "2026-11-19T17:32:00.000Z" }} />
      </div>,
    );
    expect((html.match(/Mudança de prateleira/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/>saida<|>entrada</);
    expect(html).not.toMatch(/CX-|A-01|B-09/);
    expect(textosForaDaLista(html, ["Mudança de prateleira", /^[+−]\s?20$/, /^\d\d\/\d\d\/\d{4}/])).toEqual([]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("os outros movimentos seguem com o tipo", () => {
    const html = renderToStaticMarkup(<LinhaDoMovimento row={{ id: "m3", tipo_mov: "AJUSTE_ENTRADA", qtde: 3, sinal: 1 }} />);
    expect(html).toContain("ajuste entrada");
    expect(html).not.toContain("Mudança de prateleira");
  });
});

/**
 * Um movimento como o servidor grava (`createMovement`, em
 * functions/wms/src/domain/operations.ts): o ator e os vínculos, sem o
 * `responsavel` nem o `motivo` do razão de antes das Functions.
 */
function movimentoGravado(campos: Record<string, unknown>) {
  return {
    id: "mov_op_1",
    data: "2026-11-27T15:00:00.000Z",
    occurred_at: "2026-11-27T15:00:00.000Z",
    type: "inventory.shipped",
    tipo_mov: "SAIDA",
    sign: -1,
    sinal: -1,
    quantity: 4,
    qtde: 4,
    customer_code: "BTG Pactual",
    cod_cliente: "BTG Pactual",
    sku_code: "BTG-000126",
    cod_sku: "BTG-000126",
    client_item_code: "A.01.0806.005.XG",
    product_name: "Polo Masculino Piquet Preto",
    produto: "Polo Masculino Piquet Preto",
    location_id: "B-05",
    qty_before: 30,
    estoque_anterior: 30,
    qty_after: 26,
    estoque_resultante: 26,
    saldo_delta: -4,
    source: "wms_shipping",
    actor: { uid: "u-guilherme", email: "guilherme@dutelog.com.br", name: "Guilherme Dantas", role: "admin" },
    created_at: { seconds: 1_764_255_600, nanoseconds: 0 },
    ...campos,
  };
}

/** Quem fez e por quê nos Últimos movimentos do item, como nas Movimentações (anotado em 18/11/2026). */
describe("quem fez e por quê nos Últimos movimentos do item", () => {
  it("o movimento gravado pelo servidor diz quem fez e por quê", async () => {
    const saidaDoPedido = movimentoGravado({
      order_id: "creq_1",
      order_number: "PED-0012",
      shipment_id: "shp_1",
      stock_reservation_id: "res_1",
      origem: "B-05",
      destino: "Faria Lima",
    });
    const ajusteManual = movimentoGravado({
      id: "mov_op_2",
      type: "inventory.received",
      tipo_mov: "ENTRADA",
      sign: 1,
      sinal: 1,
      quantity: 2,
      qtde: 2,
      qty_before: 26,
      estoque_anterior: 26,
      qty_after: 28,
      estoque_resultante: 28,
      saldo_delta: 2,
      source: "functions_manual_inventory",
      actor: { uid: "u-rafael", email: "rafael@dutelog.com.br", role: "interno" },
      reason: "Achado na conferência",
      operational_operation_id: "op_inventory_1",
    });
    const html = renderToStaticMarkup(
      <div>
        <LinhaDoMovimento row={saidaDoPedido} />
        <LinhaDoMovimento row={ajusteManual} />
      </div>,
    );
    expect(textosDaTela(html)).toEqual([
      "saida",
      "· Pedido PED-0012",
      expect.stringMatching(/^Guilherme Dantas · 27\/11\/2026, \d\d:\d\d$/),
      "−4",
      "entrada",
      "· Ajuste: Achado na conferência",
      expect.stringMatching(/^rafael@dutelog\.com\.br · 27\/11\/2026, \d\d:\d\d$/),
      "+2",
    ]);
    expect(await violacoesDeAcessibilidade(html)).toEqual([]);
  });

  it("o mover diz quem fez, sem caixa nem prateleira", () => {
    const comum = {
      reason: "Mudança de prateleira",
      box_code: "CX-000121",
      from_location_id: "A-01",
      to_location_id: "B-09",
      box_move_id: "bmv_1",
      operational_operation_id: "op_box_move_1",
      source: "functions_box_move",
    };
    const html = renderToStaticMarkup(
      <div>
        <LinhaDoMovimento row={movimentoGravado({ ...comum, movement_kind: "box_move_out", location_id: "A-01" })} />
        <LinhaDoMovimento
          row={movimentoGravado({
            ...comum,
            id: "mov_op_3",
            type: "inventory.received",
            tipo_mov: "ENTRADA",
            sign: 1,
            sinal: 1,
            movement_kind: "box_move_in",
            location_id: "B-09",
            fifo_day: "2026-10-22",
            fifo_from_location_id: "A-01",
          })}
        />
      </div>,
    );
    expect(textosDaTela(html)).toEqual([
      "Mudança de prateleira",
      expect.stringMatching(/^Guilherme Dantas · 27\/11\/2026, \d\d:\d\d$/),
      "−4",
      "+4",
    ]);
    expect(html).not.toMatch(/CX-|A-01|B-09/);
  });

  it("o movimento antigo segue com o responsavel e o documento", () => {
    const html = renderToStaticMarkup(
      <LinhaDoMovimento
        row={{ id: "m4", tipo_mov: "ENTRADA", qtde: 6, sinal: 1, data: "2026-07-30T15:00:00.000Z", doc_nf: "NF 7.640", responsavel: "João Operador", source: "wms_receiving" }}
      />,
    );
    expect(textosDaTela(html)).toEqual(["entrada", "· NF 7.640", expect.stringMatching(/^João Operador · 30\/07\/2026, \d\d:\d\d$/), "+6"]);
  });
});
