import { describe, expect, it } from "vitest";

import { warehouseBoxFromRecord, type WarehouseBox } from "@/lib/warehouse-boxes";

import type { LinhaDeEntrada } from "./caixas-da-separacao";
import { prateleirasDaContagem } from "./contagem-por-caixa";
import {
  CONTAGEM_EM_BRANCO,
  RODADA_DA_RECONTAGEM_GERAL,
  bancadaDaPrateleira,
  contarOItem,
  bloqueioDaPrateleira,
  buscarProdutos,
  caixasComEtiquetaNova,
  comRecontagensLocais,
  contagemCompleta,
  contagemDaCaixaVazia,
  contagemVazia,
  entradaDaRecontagem,
  hrefDaPrateleira,
  itensComDiferenca,
  linhaRecontada,
  pedeEtiquetaNova,
  posicaoDaBusca,
  problemaDaQuantidade,
  produtosDoCliente,
  proximaPorContar,
  quandoEmTexto,
  recontagemDaResposta,
  recontagensDasLinhas,
  resumoDaBancada,
  resumoDaRua,
  rodadaDaContagem,
  seloDaPrateleira,
  seloDaRecontagem,
  soAlgarismos,
  textoDaCaixaFechada,
  textoDaOrigem,
  textoDaPrateleiraNaBancada,
  textoDoComeco,
  textoDoProgresso,
  tituloDaCaixa,
  type CaixaDoFechamento,
  type ContagemDigitada,
  type Recontagem,
  type RodadaDaContagem,
  type RodadaDaRecontagem,
} from "./recontagem-por-caixa";

/**
 * A recontagem por caixa (diagnóstico da Contagem cíclica, seção 6, item 4):
 * a bancada da prateleira, a rodada e a entrada da callable
 * `recountWarehouseBox`. Antes, a tela só gravava o total do SKU na
 * prateleira, e o registro das caixas ficava errado (achado F01). Dados
 * sintéticos.
 */

const BTG = "BTG Pactual";
const AGORA = new Date("2026-11-17T12:30:00.000Z"); // 09:30 em São Paulo
const RODADA = RODADA_DA_RECONTAGEM_GERAL.id;
const DIA_SEGUINTE = new Date("2026-11-18T13:00:00.000Z"); // 10:00 de 18/11 em São Paulo

const posicao = (code: string, sequence: number) => ({ code, aisle: code.split("-")[0], shelf: Number(code.split("-")[1]), sequence, customer_code: BTG });
const POSICOES = [posicao("A-03", 3), posicao("A-04", 4), posicao("B-09", 20)];

const caixa = (code: string, location_id: string, extra: Record<string, unknown> = {}) =>
  warehouseBoxFromRecord({ code, customer_code: BTG, status: "stored", location_id, stored_at: "2026-10-20T12:00:00.000Z", unit_count: 0, origin: { kind: "opening_inventory", session_id: "s1" }, ...extra });

const P = { sku_code: "BTG-000121", client_item_code: "A.01.0806.005.P", product_name: "Polo Masculino Piquet Preto", size: "P" };
const M = { sku_code: "BTG-000123", client_item_code: "A.01.0806.005.M", product_name: "Polo Masculino Piquet Preto", size: "M" };
const GG = { sku_code: "BTG-000125", client_item_code: "A.01.0806.005.GG", product_name: "Polo Masculino Piquet Preto", size: "GG" };

// A-03: a CX-000010 da abertura (60 P, 20 reservadas), a CX-000011 do recebimento (60 M) e a CX-000012 da abertura,
// com 60 M de que a separação tirou 10 e uma GG que já saiu toda (a lista dela é só a M).
const CAIXAS = [
  caixa("CX-000012", "A-03", { unit_count: 62, taken_lines: [{ sku_code: M.sku_code, qty: 10 }, { sku_code: GG.sku_code, qty: 2 }], taken_units: 12 }),
  caixa("CX-000010", "A-03", { unit_count: 60 }),
  caixa("CX-000011", "A-03", {
    unit_count: 60,
    origin: { kind: "receipt", receipt_id: "rcv_1", receipt_number: "AVL-7C21A9F0" },
    lines: [{ ...M, counted_qty: 60 }],
  }),
];
const ABERTURA: LinhaDeEntrada[] = [
  { box_code: "CX-000010", ...P, counted_qty: 60 },
  { box_code: "CX-000012", ...M, counted_qty: 60 },
  { box_code: "CX-000012", ...GG, counted_qty: 2 },
];
const SALDOS = [
  { location_id: "A-03", sku_code: P.sku_code, qty_on_hand: 60, qty_reserved: 20, customer_code: BTG, ...P },
  { location_id: "A-03", sku_code: M.sku_code, qty_on_hand: 110, qty_reserved: 0, customer_code: BTG, ...M },
];
const RESERVAS = [
  { sku_code: P.sku_code, location_id: "A-03", status: "reserved", order_number: "PED-0002", customer_code: BTG },
  // A reserva consumida não conta.
  { sku_code: M.sku_code, location_id: "A-03", status: "consumed", order_number: "PED-0001", customer_code: BTG },
];

const dados = (extra: Partial<Parameters<typeof bancadaDaPrateleira>[0]> = {}) => ({
  cliente: BTG,
  posicao: "a-03",
  posicoes: POSICOES,
  caixas: CAIXAS,
  abertura: ABERTURA,
  saldos: SALDOS,
  reservas: RESERVAS,
  guardas: [],
  recontagens: [],
  rodada: RODADA,
  ...extra,
});

/** Uma linha de `cycle_counts` como box-recount.ts grava. */
function linhaGravada(id: string, extra: Record<string, unknown>) {
  return linhaRecontada(id, {
    customer_code: BTG,
    location_id: "A-03",
    mode: "box",
    round_id: RODADA,
    actor: { uid: "u1", name: "Guilherme Dantas" },
    occurred_at: "2026-11-17T12:11:00.000Z",
    ...extra,
  })!;
}

const RECONTAGEM_DA_011 = recontagensDasLinhas(
  [linhaGravada("cc_1", { box_recount_id: "brc_011", box_code: "CX-000011", ...M, qty_before: 60, counted_qty: 55, adjustment_delta: -5 })],
  BTG,
);

describe("a rodada da recontagem geral", () => {
  it("tem o id fixo em qualquer dia (decisão de 17/11/2026), o alcance geral e o começo da primeira recontagem", () => {
    expect(RODADA_DA_RECONTAGEM_GERAL).toEqual({ id: "recontagem-geral-2026-11-17", titulo: "Recontagem geral · 17/11/2026", alcance: { tipo: "geral" }, inicio: null });
  });

  it("a hora de hoje sai só com a hora; a de outro dia, com o dia, no horário de São Paulo", () => {
    expect(quandoEmTexto("2026-11-17T12:11:00.000Z", AGORA)).toBe("09:11");
    expect(quandoEmTexto("2026-11-17T12:11:00.000Z", DIA_SEGUINTE)).toBe("17/11 09:11");
    // 01:30 de 18/11 em UTC ainda é 17/11 em São Paulo.
    expect(quandoEmTexto("2026-11-18T01:30:00.000Z", AGORA)).toBe("22:30");
    expect(quandoEmTexto("", AGORA)).toBe("—");
  });

  it("a prateleira vai na busca em maiúsculas", () => {
    expect(hrefDaPrateleira("a-03")).toBe("/estoque/contagem/prateleira?posicao=A-03");
    expect(posicaoDaBusca("posicao=a-03")).toBe("A-03");
    expect(posicaoDaBusca("")).toBeNull();
  });
});

describe("a bancada da prateleira", () => {
  it("as caixas por código, cada uma com a lista que o servidor confere: o esperado maior que zero, a conta e a reserva", () => {
    const bancada = bancadaDaPrateleira(dados())!;
    expect(bancada.caixas.map((item) => [item.code, item.estado, item.esperado])).toEqual([
      ["CX-000010", "por_contar", 60],
      ["CX-000011", "por_contar", 60],
      ["CX-000012", "por_contar", 50],
    ]);
    // A GG que a separação tirou toda não está na lista: achada, ela é item fora da lista.
    expect(bancada.caixas[2].itens).toEqual([
      { sku: M.sku_code, codigo: M.client_item_code, nome: "Polo Masculino Piquet Preto · M", esperado: 50, entrou: 60, saiu: 10, reservado: 0, pedidos: [], separados: [] },
    ]);
    expect(bancada.caixas[0].itens[0]).toMatchObject({ reservado: 20, pedidos: ["PED-0002"], separados: [] });
    expect(bancada).toMatchObject({ posicao: "A-03", rua: "A", itens: 2, saldo: 170, nasCaixas: 170, reservadas: 20, bloqueio: null, total: 3, confirmadas: 0 });
    expect(resumoDaBancada(bancada)).toBe("Rua A · 3 caixas · 2 itens");
    expect(textoDoProgresso(bancada)).toBe("0 de 3 caixas");
    expect(textoDaPrateleiraNaBancada(bancada)).toBe("saldo da prateleira 170 · caixas 170 · reservadas 20");
    expect(textoDaCaixaFechada(bancada.caixas[0])).toBe("60 esperadas · 20 reservadas · PED-0002");
    expect(tituloDaCaixa(bancada.caixas[0])).toBe("Polo Masculino Piquet Preto · P");
  });

  it("a caixa recontada nesta rodada sai confirmada, com o esperado de quando foi contada", () => {
    const bancada = bancadaDaPrateleira(dados({ recontagens: RECONTAGEM_DA_011 }))!;
    const confirmada = bancada.caixas.find((item) => item.code === "CX-000011")!;
    expect(confirmada.estado).toBe("confirmada");
    expect(seloDaRecontagem(confirmada.recontagem!, AGORA)).toBe("confirmada 09:11 · 55 · −5");
    expect(textoDaCaixaFechada(confirmada)).toBe("60 esperadas");
    expect(bancada).toMatchObject({ total: 3, confirmadas: 1, esperadasConfirmadas: 60, contadasConfirmadas: 55, diferencaConfirmadas: -5 });
    // A de outra rodada, ou de outra prateleira, não confirma a caixa daqui.
    expect(bancadaDaPrateleira(dados({ recontagens: RECONTAGEM_DA_011.map((item) => ({ ...item, posicao: "A-04" })) }))!.confirmadas).toBe(0);
  });

  it("a caixa confirmada com diferença pede etiqueta nova até a impressão ser registrada; a sem diferença, não", () => {
    const recontada = (extra: Record<string, unknown>) =>
      bancadaDaPrateleira(
        dados({
          caixas: CAIXAS.map((item) =>
            item.code === "CX-000011"
              ? caixa("CX-000011", "A-03", { ...item, origin: { kind: "receipt", receipt_id: "rcv_1" }, lines: [{ ...M, counted_qty: 60 }], count_adjustments: [{ recount_id: "brc_011", sku_code: M.sku_code, qty: -5 }], ...extra })
              : item,
          ),
          recontagens: RECONTAGEM_DA_011,
        }),
      )!;
    const paraTrocar = recontada({ balance_at: "2026-11-17T12:11:00.000Z" });
    const cx11 = paraTrocar.caixas.find((item) => item.code === "CX-000011")!;
    expect(cx11.etiquetaParaTrocar).toBe(true);
    expect(pedeEtiquetaNova(cx11)).toBe(true);
    expect(caixasComEtiquetaNova(paraTrocar)).toEqual(["CX-000011"]);
    // Impressa e registrada: o `balance_label_printed_for` é o `balance_at` de agora.
    const impressa = recontada({ balance_at: "2026-11-17T12:11:00.000Z", balance_label_printed_for: "2026-11-17T12:11:00.000Z" });
    expect(caixasComEtiquetaNova(impressa)).toEqual([]);
    // Confirmada sem diferença, mesmo com a etiqueta para trocar (a separação abriu a caixa antes): nada muda.
    const semDiferenca = { ...RECONTAGEM_DA_011[0], diferenca: 0, itens: RECONTAGEM_DA_011[0].itens.map((item) => ({ ...item, contado: item.esperado, diferenca: 0 })) };
    expect(pedeEtiquetaNova({ estado: "confirmada", recontagem: semDiferenca, etiquetaParaTrocar: true })).toBe(false);
    // A esvaziada não leva etiqueta.
    expect(pedeEtiquetaNova({ estado: "vazia", recontagem: RECONTAGEM_DA_011[0], etiquetaParaTrocar: true })).toBe(false);
  });

  it("a caixa a caminho fica fora do progresso e impede a prateleira; a guarda aberta também", () => {
    const comACaminho = bancadaDaPrateleira(dados({ caixas: [...CAIXAS, caixa("CX-000099", "A-03", { status: "committing", unit_count: 4 })] }))!;
    expect(comACaminho.caixas.find((item) => item.code === "CX-000099")?.estado).toBe("a_caminho");
    expect(comACaminho.total).toBe(3);
    expect(comACaminho.bloqueio).toBe("caixa a caminho · CX-000099");
    const comGuarda = bancadaDaPrateleira(dados({ guardas: [{ status: "planned", customer_code: BTG, destination_location_id: "A-03", receipt_number: "AVL-7C21A9F0" }] }))!;
    expect(comGuarda.bloqueio).toBe("guarda aberta · AVL-7C21A9F0");
    // A guarda concluída e a de outra prateleira não impedem.
    expect(bloqueioDaPrateleira("A-03", CAIXAS, [{ status: "completed", destination_location_id: "A-03" }, { status: "in_progress", source_location_id: "A-04" }])).toBeNull();
    expect(bloqueioDaPrateleira("A-03", CAIXAS, [{ status: "IN_PROGRESS", source_location_id: "a-03" }])).toBe("guarda aberta");
  });

  it("o item separado esperando a entrega impede a caixa até a entrega", () => {
    const bancada = bancadaDaPrateleira(dados({ reservas: [...RESERVAS, { sku_code: P.sku_code, location_id: "A-03", status: "picked", order_number: "PED-0003", customer_code: BTG }] }))!;
    expect(bancada.caixas[0].itens[0]).toMatchObject({ pedidos: ["PED-0002"], separados: ["PED-0003"] });
    expect(proximaPorContar(bancada, "CX-000099")).toBe("CX-000011");
  });

  it("a caixa que a rodada esvaziou continua na bancada, vazia; a esvaziada antes da rodada, não", () => {
    const vazia = caixa("CX-000013", "A-03", { status: "emptied", last_recount_id: "brc_013", last_recount_round_id: RODADA });
    const antiga = caixa("CX-000014", "A-03", { status: "emptied", last_recount_round_id: "recontagem-2026-11-16" });
    const recontagens = recontagensDasLinhas([linhaGravada("cc_9", { box_recount_id: "brc_013", box_code: "CX-000013", ...GG, qty_before: 4, counted_qty: 0, adjustment_delta: -4 })], BTG);
    const bancada = bancadaDaPrateleira(dados({ caixas: [...CAIXAS, vazia, antiga], recontagens }))!;
    expect(bancada.caixas.map((item) => item.code)).toEqual(["CX-000010", "CX-000011", "CX-000012", "CX-000013"]);
    const daRodada = bancada.caixas[3];
    expect(daRodada).toMatchObject({ estado: "vazia", itens: [], esperado: 0 });
    expect(seloDaRecontagem(daRodada.recontagem!, AGORA)).toBe("confirmada 09:11 · vazia · −4");
    expect(tituloDaCaixa(daRodada)).toBe("Polo Masculino Piquet Preto · GG");
    expect(bancada).toMatchObject({ total: 4, confirmadas: 1 });
  });

  // A caixa guardada sem nada na lista (a que cede a última peça ao fora da lista de outra, decisão de 17/11/2026, ou a
  // da abertura que perdeu as linhas) se reconta com a lista vazia, e a recontagem não grava linha em cycle_counts (não
  // há item): o registro fica na própria caixa (box-recount.ts). Antes, ela aparecia vazia e sem recontagem, fora das
  // confirmadas, e a prateleira não tinha como fechar (a A-01 e a A-02 da recontagem geral de 17/11, na produção).
  it("a caixa que cedeu a última peça e foi contada vazia nesta rodada sai confirmada, sem diferença, mesmo sem linha", () => {
    const contadaVazia = caixa("CX-000013", "A-03", {
      status: "emptied",
      last_recount_id: "brc_013",
      last_recounted_at: "2026-11-17T12:15:00.000Z",
      last_recounted_by: { uid: "u2", role: "wms", name: "Rafael" },
      last_recount_round_id: RODADA,
      emptied_recount_id: "brc_013",
    });
    const bancada = bancadaDaPrateleira(dados({ caixas: [...CAIXAS, contadaVazia], recontagens: RECONTAGEM_DA_011 }))!;
    const cx13 = bancada.caixas.find((item) => item.code === "CX-000013")!;
    expect(cx13).toMatchObject({ estado: "vazia", itens: [], esperado: 0 });
    expect(cx13.recontagem).toMatchObject({ id: "brc_013", caixa: "CX-000013", posicao: "A-03", quem: "Rafael", esperado: 0, contado: 0, diferenca: 0, vazia: true, itens: [] });
    expect(seloDaRecontagem(cx13.recontagem!, AGORA)).toBe("confirmada 09:15 · vazia · sem diferença");
    expect(bancada).toMatchObject({ total: 4, confirmadas: 2, esperadasConfirmadas: 60, contadasConfirmadas: 55, diferencaConfirmadas: -5 });
  });

  it("a caixa que o desfazer da separação devolveu à prateleira depois de contada vazia volta a ser por contar", () => {
    // Guardada de novo com o que a separação devolveu: a recontagem vazia ficou para trás.
    const devolvida = caixa("CX-000013", "A-03", {
      unit_count: 4,
      origin: { kind: "receipt", receipt_id: "rcv_2" },
      lines: [{ ...GG, counted_qty: 4 }],
      last_recount_id: "brc_013",
      last_recounted_at: "2026-11-17T12:15:00.000Z",
      last_recounted_by: { uid: "u2", name: "Rafael" },
      last_recount_round_id: RODADA,
    });
    const bancada = bancadaDaPrateleira(dados({ caixas: [...CAIXAS, devolvida] }))!;
    expect(bancada.caixas.find((item) => item.code === "CX-000013")).toMatchObject({ estado: "por_contar", esperado: 4, recontagem: null });
    expect(bancada).toMatchObject({ total: 4, confirmadas: 0 });
  });

  it("sem o cliente, ou sem nada do cliente na prateleira, não há bancada", () => {
    expect(bancadaDaPrateleira(dados({ cliente: "" }))).toBeNull();
    expect(bancadaDaPrateleira(dados({ posicao: "Z-99" }))).toBeNull();
    // A caixa de outro cliente na mesma prateleira não entra.
    expect(bancadaDaPrateleira(dados({ caixas: CAIXAS.map((item) => ({ ...item, customer_code: "DEMO-Banco Aurora" })), saldos: [] }))!.caixas).toEqual([]);
  });
});

describe("o que se digita e a chamada da callable", () => {
  const bancada = bancadaDaPrateleira(dados())!;
  const cx12 = bancada.caixas[2];
  const contexto = { cliente: BTG, posicao: "a-03", rodada: RODADA };

  it("o campo fica com os algarismos; o teto e o fora da lista sem peça têm a frase", () => {
    expect(soAlgarismos(" 4,8 un")).toBe("48");
    expect(soAlgarismos("12345678")).toBe("123456");
    expect(problemaDaQuantidade("100000", false)).toBeNull();
    expect(problemaDaQuantidade("100001", false)).toBe("Até 100.000 un.");
    expect(problemaDaQuantidade("0", false)).toBeNull();
    expect(problemaDaQuantidade("0", true)).toBe("1 un. ou mais");
    expect(problemaDaQuantidade("", true)).toBeNull();
  });

  it("sem contar todos os itens, não há chamada", () => {
    expect(contagemCompleta(cx12, CONTAGEM_EM_BRANCO)).toBe(false);
    expect(entradaDaRecontagem(contexto, cx12, CONTAGEM_EM_BRANCO)).toBeNull();
    const semPeca: ContagemDigitada = { contados: { [M.sku_code]: "48" }, foraDaLista: [{ sku: GG.sku_code, codigo: GG.client_item_code, nome: "GG", contado: "0" }] };
    expect(entradaDaRecontagem(contexto, cx12, semPeca)).toBeNull();
  });

  it("todos os itens da lista com o contado, o fora da lista só quando há, a rodada, e nenhum campo vazio", () => {
    const so: ContagemDigitada = { contados: { [M.sku_code]: "48" }, foraDaLista: [] };
    const entrada = entradaDaRecontagem(contexto, cx12, so)!;
    expect(entrada).toEqual({ customer_code: BTG, box_code: "CX-000012", location_id: "A-03", lines: [{ sku_code: M.sku_code, counted_qty: 48 }], round_id: RODADA });
    expect("extra_lines" in entrada).toBe(false);
    const comFora: ContagemDigitada = { contados: { [M.sku_code]: "48" }, foraDaLista: [{ sku: GG.sku_code, codigo: GG.client_item_code, nome: "GG", contado: "2" }] };
    const completa = entradaDaRecontagem(contexto, cx12, comFora)!;
    expect(completa.extra_lines).toEqual([{ sku_code: GG.sku_code, counted_qty: 2 }]);
    // O SDK do Firebase manda undefined como null, e o servidor recusa null: nenhum campo vazio, em nível nenhum.
    expect(JSON.stringify(completa, (_chave, valor) => (valor === undefined ? "INDEFINIDO" : valor))).not.toContain("INDEFINIDO");
  });

  it("\"Caixa vazia\" zera a lista e tira o fora da lista; confirmar assim esvazia a caixa", () => {
    const vazia = contagemDaCaixaVazia(cx12);
    expect(vazia).toEqual({ contados: { [M.sku_code]: "0" }, foraDaLista: [] });
    expect(contagemVazia(cx12, vazia)).toBe(true);
    expect(entradaDaRecontagem(contexto, cx12, vazia)?.lines).toEqual([{ sku_code: M.sku_code, counted_qty: 0 }]);
    // A caixa sem nada na lista se confirma vazia, sem digitar nada.
    expect(entradaDaRecontagem(contexto, { code: "CX-000020", itens: [] }, CONTAGEM_EM_BRANCO)).toEqual({ customer_code: BTG, box_code: "CX-000020", location_id: "A-03", lines: [], round_id: RODADA });
  });
});

describe("a recontagem gravada e a resposta", () => {
  it("as linhas de cycle_counts viram uma recontagem por chamada, a mais recente primeiro, com a origem da peça a mais", () => {
    const linhas = [
      linhaGravada("cc_1", { box_recount_id: "brc_012", box_code: "CX-000012", out_of_list: true, ...GG, qty_before: 0, counted_qty: 2, adjustment_delta: 2, origins: [{ kind: "loose", qty: 1 }, { kind: "box", box_code: "cx-000014", qty: 1 }] }),
      linhaGravada("cc_2", { box_recount_id: "brc_012", box_code: "CX-000012", ...M, qty_before: 50, counted_qty: 48, adjustment_delta: -2 }),
      linhaGravada("cc_3", { box_recount_id: "brc_010", box_code: "CX-000010", ...P, qty_before: 60, counted_qty: 60, adjustment_delta: 0, occurred_at: "2026-11-17T12:02:00.000Z" }),
      // A cíclica de sempre (sem caixa) e a de outro cliente não entram.
      linhaRecontada("cc_4", { customer_code: BTG, location_id: "A-03", sku_code: M.sku_code, counted_qty: 3 }),
      linhaGravada("cc_5", { customer_code: "DEMO-Banco Aurora", box_recount_id: "brc_x", box_code: "CX-000500", sku_code: "ITAU-1", counted_qty: 1 }),
    ].filter((linha): linha is NonNullable<typeof linha> => linha !== null);
    const recontagens = recontagensDasLinhas(linhas, BTG);
    expect(recontagens.map((item) => [item.id, item.caixa, item.esperado, item.contado, item.diferenca])).toEqual([
      ["brc_012", "CX-000012", 50, 50, 0],
      ["brc_010", "CX-000010", 60, 60, 0],
    ]);
    // A lista primeiro, o fora da lista depois.
    expect(recontagens[0].itens.map((item) => [item.nome, item.foraDaLista])).toEqual([
      ["Polo Masculino Piquet Preto · M", false],
      ["Polo Masculino Piquet Preto · GG", true],
    ]);
    expect(itensComDiferenca(recontagens[0]).map((item) => item.texto)).toEqual(["−2", "+2 · fora da lista · 1 do saldo sem caixa · 1 de CX-000014"]);
    // M −2 e GG +2 somam zero, mas a caixa mudou: "com diferença", nunca "sem diferença".
    expect(seloDaRecontagem(recontagens[0], AGORA)).toBe("confirmada 09:11 · 50 · com diferença");
  });

  it("as três origens da peça a mais", () => {
    expect(textoDaOrigem({ tipo: "solto", qty: 1 }, "A-03")).toBe("1 do saldo sem caixa");
    expect(textoDaOrigem({ tipo: "caixa", caixa: "CX-000014", qty: 2 }, "A-03")).toBe("2 de CX-000014");
    expect(textoDaOrigem({ tipo: "entrada", qty: 3 }, "A-03")).toBe("entrada de 3 em A-03");
  });

  it("a resposta da callable vira a recontagem da caixa, para a bancada mostrar antes da leitura voltar", () => {
    const recontagem = recontagemDaResposta(
      {
        ok: true,
        box_recount_id: "brc_012",
        box_code: "CX-000012",
        location_id: "A-03",
        round_id: RODADA,
        status: "stored",
        lines: [
          { ...M, expected: 50, counted: 48, difference: -2, shelf_delta: -2 },
          { ...GG, out_of_list: true, expected: 0, counted: 2, difference: 2, shelf_delta: 2, origins: [{ kind: "entry", qty: 2 }] },
        ],
      },
      { quem: "Guilherme Dantas", quando: "2026-11-17T12:15:00.000Z" },
    );
    expect(recontagem).toMatchObject({ id: "brc_012", caixa: "CX-000012", posicao: "A-03", rodada: RODADA, esperado: 50, contado: 50, diferenca: 0, vazia: false });
    expect(itensComDiferenca(recontagem).map((item) => item.texto)).toEqual(["−2", "+2 · fora da lista · entrada de 2 em A-03"]);

    const bancada = bancadaDaPrateleira(dados())!;
    const comLocal = comRecontagensLocais(bancada, [recontagem], new Set())!;
    expect(comLocal.caixas[2]).toMatchObject({ code: "CX-000012", estado: "confirmada", ultimaRecontagem: "brc_012", etiquetaParaTrocar: true });
    expect(comLocal).toMatchObject({ confirmadas: 1, esperadasConfirmadas: 50, contadasConfirmadas: 50 });
    // Quando a leitura ao vivo traz a mesma recontagem, a local sai.
    expect(comRecontagensLocais(bancada, [recontagem], new Set(["brc_012"]))).toBe(bancada);
    // A vazia sai vazia.
    const vazia = { ...recontagem, contado: 0, vazia: true };
    expect(comRecontagensLocais(bancada, [vazia], new Set())!.caixas[2]).toMatchObject({ estado: "vazia", itens: [] });
  });

  it("depois de confirmar, abre a próxima caixa por contar; sem ela, a primeira por contar; sem nenhuma, nada", () => {
    const bancada = bancadaDaPrateleira(dados({ recontagens: RECONTAGEM_DA_011 }))!;
    expect(proximaPorContar(bancada, "CX-000010")).toBe("CX-000012");
    expect(proximaPorContar(bancada, "CX-000012")).toBe("CX-000010");
    const todas = comRecontagensLocais(bancada, ["CX-000010", "CX-000012"].map((code) => ({ ...RECONTAGEM_DA_011[0], id: `brc_${code}`, caixa: code })), new Set())!;
    expect(proximaPorContar(todas, "CX-000012")).toBeNull();
  });
});

describe("o item fora da lista", () => {
  const ROWS = [
    { id: "BTG-000125", cod_btg: "BTG-000125", cod_cliente: "A.01.0806.005.GG", produto: "Polo Masculino Piquet Preto", tamanho: "GG", customer_code: BTG, barcode: "7891234567890" },
    { id: "BTG-000126", cod_btg: "BTG-000126", cod_cliente: "A.01.0806.005.XG", produto: "Polo Masculino Piquet Preto", tamanho: "XG", customer_code: BTG, status: "archived" },
    { id: "BTG-000300", cod_btg: "BTG-000300", cod_cliente: "B.0572.003.U.B", produto: "Copo Beercup em Inox", customer_code: BTG },
    // O produto sem customer_code é do legado (a BTG); o do DEMO-Banco Aurora não entra.
    { id: "BTG-000001", cod_btg: "BTG-000001", cod_cliente: "A.02.0001.001.U", produto: "Caneca Térmica" },
    { id: "ITAU-000001", cod_btg: "ITAU-000001", cod_cliente: "I.01", produto: "Polo DEMO-Banco Aurora", customer_code: "DEMO-Banco Aurora" },
  ];

  it("os produtos do cliente, o arquivado também (o servidor o reativa)", () => {
    expect(produtosDoCliente(ROWS, BTG).map((produto) => produto.sku)).toEqual(["BTG-000001", "BTG-000300", "BTG-000125", "BTG-000126"]);
    expect(produtosDoCliente(ROWS, "")).toEqual([]);
  });

  it("a busca pelo código do cliente, pelo SKU, pelo código de barras ou pelo nome; sem os da caixa", () => {
    const produtos = produtosDoCliente(ROWS, BTG);
    expect(buscarProdutos(produtos, "005.gg", new Set()).map((produto) => produto.sku)).toEqual(["BTG-000125"]);
    expect(buscarProdutos(produtos, "7891234567890", new Set()).map((produto) => produto.sku)).toEqual(["BTG-000125"]);
    expect(buscarProdutos(produtos, "piquet preto", new Set(["BTG-000125"])).map((produto) => produto.nome)).toEqual(["Polo Masculino Piquet Preto · XG"]);
    expect(buscarProdutos(produtos, "termica", new Set()).map((produto) => produto.sku)).toEqual(["BTG-000001"]);
    // O código igual vem antes do que só contém.
    expect(buscarProdutos(produtos, "BTG-000125", new Set())[0].sku).toBe("BTG-000125");
    expect(buscarProdutos(produtos, "  ", new Set())).toEqual([]);
  });
});

describe("a rodada por prateleira", () => {
  const PRATELEIRAS = prateleirasDaContagem({
    cliente: BTG,
    posicoes: POSICOES,
    caixas: [...CAIXAS, caixa("CX-000020", "A-04", { unit_count: 30 }), caixa("CX-000030", "B-09", { unit_count: 16 })],
    abertura: [...ABERTURA, { box_code: "CX-000020", ...GG, counted_qty: 30 }, { box_code: "CX-000030", ...P, counted_qty: 16 }],
    saldos: [...SALDOS, { location_id: "A-04", sku_code: GG.sku_code, qty_on_hand: 30, customer_code: BTG }, { location_id: "B-09", sku_code: P.sku_code, qty_on_hand: 16, customer_code: BTG }],
  });
  const recontada = (code: string, posicaoDaCaixa: string, quando: string, diferenca = 0): Recontagem => ({
    id: `brc_${code}`,
    caixa: code,
    posicao: posicaoDaCaixa,
    rodada: RODADA,
    quando,
    quem: "Guilherme Dantas",
    esperado: 60,
    contado: 60 + diferenca,
    diferenca,
    vazia: false,
    itens: [],
  });

  it("o estado de cada prateleira nesta rodada, o que impede recontá-la e os números da rodada", () => {
    const caixas = [
      ...CAIXAS,
      caixa("CX-000020", "A-04", { unit_count: 30, last_recounted_at: "2026-11-16T18:00:00.000Z", last_recount_round_id: "recontagem-2026-11-16" }),
      caixa("CX-000030", "B-09", { unit_count: 16 }),
    ];
    const rodada = rodadaDaContagem({
      cliente: BTG,
      prateleiras: PRATELEIRAS,
      caixas,
      recontagens: [recontada("CX-000010", "A-03", "2026-11-17T11:10:00.000Z"), recontada("CX-000011", "A-03", "2026-11-17T12:11:00.000Z", -5)],
      guardas: [],
      reservas: [{ sku_code: P.sku_code, location_id: "B-09", status: "picked", order_number: "PED-0002", customer_code: BTG }],
      rodada: RODADA_DA_RECONTAGEM_GERAL,
      agora: AGORA,
    });
    expect(rodada).toMatchObject({
      titulo: "Recontagem geral · 17/11/2026",
      comeco: { quando: "2026-11-17T11:10:00.000Z", quem: "Guilherme Dantas" },
      prateleiras: 3,
      prateleirasContadas: 0,
      caixas: 5,
      caixasConfirmadas: 2,
      caixasComDiferenca: 1,
      diferenca: -5,
      continuar: "A-03",
    });
    const [a03, a04] = rodada.ruas[0].prateleiras;
    expect(seloDaPrateleira(a03, AGORA)).toBe("em contagem · Guilherme Dantas · 2 de 3 caixas");
    expect(a04.estado).toBe("contada_antes");
    expect(seloDaPrateleira(a04, AGORA)).toBe("contada 16/11");
    const b09 = rodada.ruas[1].prateleiras[0];
    expect(b09.bloqueio).toBe("em separação · PED-0002");
    expect(rodada.ruas.map((rua) => [rua.rua, resumoDaRua(rua)])).toEqual([
      ["A", "2 prateleiras · 1 em contagem"],
      ["B", "1 prateleira · por contar"],
    ]);
  });

  it("a prateleira com todas as caixas confirmadas está contada; sem nenhuma em contagem, continua na primeira por contar livre", () => {
    const rodada = rodadaDaContagem({
      cliente: BTG,
      prateleiras: PRATELEIRAS,
      caixas: [...CAIXAS, caixa("CX-000020", "A-04", { unit_count: 30 }), caixa("CX-000030", "B-09", { unit_count: 16 })],
      recontagens: ["CX-000010", "CX-000011", "CX-000012"].map((code, indice) => recontada(code, "A-03", `2026-11-17T11:4${indice}:00.000Z`, indice === 1 ? -3 : 0)),
      guardas: [{ status: "planned", customer_code: BTG, destination_location_id: "A-04", receipt_number: "AVL-7C21A9F0" }],
      reservas: [],
      rodada: RODADA_DA_RECONTAGEM_GERAL,
      agora: AGORA,
    });
    const [a03, a04] = rodada.ruas[0].prateleiras;
    expect(seloDaPrateleira(a03, AGORA)).toBe("contada 08:42 · 1 diferença · −3 un.");
    expect(a04.bloqueio).toBe("guarda aberta · AVL-7C21A9F0");
    // A A-04 tem a guarda aberta: a próxima livre é a B-09.
    expect(rodada.continuar).toBe("B-09");
    expect(rodada.prateleirasContadas).toBe(1);
  });

  it("a recontagem geral atravessa o dia: no dia seguinte, a prateleira contada ontem continua contada, com o dia", () => {
    const rodada = rodadaDaContagem({
      cliente: BTG,
      prateleiras: PRATELEIRAS,
      caixas: [...CAIXAS, caixa("CX-000020", "A-04", { unit_count: 30 }), caixa("CX-000030", "B-09", { unit_count: 16 })],
      recontagens: ["CX-000010", "CX-000011", "CX-000012"].map((code, indice) => recontada(code, "A-03", `2026-11-17T11:4${indice}:00.000Z`, indice === 1 ? -3 : 0)),
      guardas: [],
      reservas: [],
      rodada: RODADA_DA_RECONTAGEM_GERAL,
      agora: DIA_SEGUINTE,
    });
    expect(rodada).toMatchObject({ titulo: "Recontagem geral · 17/11/2026", prateleirasContadas: 1, caixasConfirmadas: 3, continuar: "A-04" });
    expect(seloDaPrateleira(rodada.ruas[0].prateleiras[0], DIA_SEGUINTE)).toBe("contada 17/11 08:42 · 1 diferença · −3 un.");
    expect(textoDoComeco(rodada.comeco!, DIA_SEGUINTE)).toBe("começou 17/11 08:40 · Guilherme Dantas");
    expect(textoDoComeco(rodada.comeco!, AGORA)).toBe("começou 08:40 · Guilherme Dantas");
  });

  it("a prateleira com a caixa que cedeu a última peça, contada vazia sem linha, está contada: a caixa vazia saiu", () => {
    // A A-03 com as três caixas confirmadas sem diferença e a CX-000013, que cedeu a última peça e foi contada vazia por
    // último (o registro dela, sem linha em cycle_counts). Antes: "em contagem · Guilherme Dantas · 3 de 4 caixas".
    const contadaVazia = caixa("CX-000013", "A-03", {
      status: "emptied",
      last_recount_id: "brc_013",
      last_recounted_at: "2026-11-17T11:50:00.000Z",
      last_recounted_by: { uid: "u2", name: "Rafael" },
      last_recount_round_id: RODADA,
      emptied_recount_id: "brc_013",
    });
    const rodada = rodadaDaContagem({
      cliente: BTG,
      prateleiras: PRATELEIRAS,
      caixas: [...CAIXAS, contadaVazia, caixa("CX-000020", "A-04", { unit_count: 30 }), caixa("CX-000030", "B-09", { unit_count: 16 })],
      recontagens: ["CX-000010", "CX-000011", "CX-000012"].map((code, indice) => recontada(code, "A-03", `2026-11-17T11:4${indice}:00.000Z`)),
      guardas: [],
      reservas: [],
      rodada: RODADA_DA_RECONTAGEM_GERAL,
      agora: AGORA,
    });
    const a03 = rodada.ruas[0].prateleiras[0];
    expect(a03).toMatchObject({ posicao: "A-03", estado: "contada", total: 4, confirmadas: 4, vazias: 1, comDiferenca: 0, ultima: { quando: "2026-11-17T11:50:00.000Z", quem: "Rafael" } });
    expect(seloDaPrateleira(a03, AGORA)).toBe("contada 08:50 · 1 caixa vazia saiu");
    expect(rodada).toMatchObject({ prateleiras: 3, prateleirasContadas: 1, caixas: 6, caixasConfirmadas: 4, caixasComDiferenca: 0, diferenca: 0, continuar: "A-04" });
  });

  it("a recontagem de outra rodada não conta nesta", () => {
    const rodada = rodadaDaContagem({
      cliente: BTG,
      prateleiras: PRATELEIRAS,
      caixas: CAIXAS,
      recontagens: [{ ...recontada("CX-000010", "A-03", "2026-11-16T11:10:00.000Z"), rodada: "recontagem-2026-11-16" }],
      guardas: [],
      reservas: [],
      rodada: RODADA_DA_RECONTAGEM_GERAL,
      agora: AGORA,
    });
    expect(rodada.caixasConfirmadas).toBe(0);
    expect(rodada.comeco).toBeNull();
  });
  it("por rua, só as prateleiras da rua; por item, só as com caixa guardada que tem o item (contadas inteiras)", () => {
    const caixas = [...CAIXAS, caixa("CX-000020", "A-04", { unit_count: 30, sku_codes: [GG.sku_code] }), caixa("CX-000030", "B-09", { unit_count: 16, sku_codes: [P.sku_code] })];
    const base = { cliente: BTG, prateleiras: PRATELEIRAS, caixas, recontagens: [], guardas: [], reservas: [], agora: AGORA };
    const porRua = rodadaDaContagem({ ...base, rodada: { id: "cr_b", titulo: "Contagem da rua B · 19/11/2026", alcance: { tipo: "rua", rua: "B" }, inicio: null } });
    expect(porRua.ruas.map((rua) => [rua.rua, rua.prateleiras.map((prateleira) => prateleira.posicao)])).toEqual([["B", ["B-09"]]]);
    expect([porRua.prateleiras, porRua.caixas, porRua.continuar, porRua.alcance]).toEqual([1, 1, "B-09", { tipo: "rua", rua: "B" }]);
    const porItem = rodadaDaContagem({ ...base, rodada: { id: "cr_gg", titulo: "Contagem de Polo Masculino Piquet Preto · GG · 19/11/2026", alcance: { tipo: "item", sku: GG.sku_code, nome: "Polo Masculino Piquet Preto · GG" }, inicio: null } });
    expect(porItem.ruas.map((rua) => rua.prateleiras.map((prateleira) => prateleira.posicao))).toEqual([["A-04"]]);
    expect(porItem.continuar).toBe("A-04");
  });

  it("o começo vem do documento da rodada quando ele existe; sem recontagem, zeros e Continuar na primeira prateleira do alcance; a concluída leva o fim", () => {
    const documento = { id: "cr_1", titulo: "Contagem geral · 19/11/2026", alcance: { tipo: "geral" as const }, inicio: { quando: "2026-11-19T11:10:00.000Z", quem: "Rafael" } };
    const base = { cliente: BTG, prateleiras: PRATELEIRAS, caixas: [...CAIXAS, caixa("CX-000020", "A-04", { unit_count: 30 }), caixa("CX-000030", "B-09", { unit_count: 16 })], guardas: [], reservas: [], agora: AGORA };
    const semRecontagem = rodadaDaContagem({ ...base, recontagens: [], rodada: documento });
    expect(semRecontagem).toMatchObject({
      rodada: "cr_1",
      titulo: "Contagem geral · 19/11/2026",
      comeco: { quando: "2026-11-19T11:10:00.000Z", quem: "Rafael" },
      alcance: { tipo: "geral" },
      concluida: null,
      prateleiras: 3,
      prateleirasContadas: 0,
      caixas: 5,
      caixasConfirmadas: 0,
      caixasComDiferenca: 0,
      diferenca: 0,
      continuar: "A-03",
    });
    const comRecontagem = rodadaDaContagem({ ...base, recontagens: [{ ...recontada("CX-000010", "A-03", "2026-11-19T12:00:00.000Z"), rodada: "cr_1" }], rodada: documento });
    expect(comRecontagem.comeco).toEqual({ quando: "2026-11-19T11:10:00.000Z", quem: "Rafael" });
    const concluida = rodadaDaContagem({ ...base, recontagens: [], rodada: { ...documento, fim: { quando: "2026-11-21T14:00:00.000Z", quem: "Guilherme Dantas" } } });
    expect(concluida.concluida).toEqual({ quando: "2026-11-21T14:00:00.000Z", quem: "Guilherme Dantas" });
  });
});

describe("a rodada concluída, o Ver das anteriores (achado de 19/11/2026)", () => {
  // Depois de concluída a recontagem geral, o Mover levou doze caixas recontadas para outras prateleiras: o "Ver"
  // montava as prateleiras pela posição de hoje, e a caixa movida aparecia sem recontagem onde está hoje e sumia da
  // prateleira em que foi contada.
  const AGORA_DO_VER = new Date("2026-11-23T13:00:00.000Z");
  const FECHAMENTO = { quando: "2026-11-19T16:55:00.000Z", quem: "Guilherme Dantas" };
  const CONCLUIDA: RodadaDaRecontagem = { ...RODADA_DA_RECONTAGEM_GERAL, inicio: { quando: "2026-11-17T11:00:00.000Z", quem: "Guilherme Dantas" }, fim: FECHAMENTO };
  const POSICOES_DO_VER = [posicao("A-01", 1), posicao("A-02", 2), posicao("A-03", 3), posicao("B-09", 20)];
  const ABERTURA_DO_VER: LinhaDeEntrada[] = [
    { box_code: "CX-000040", ...P, counted_qty: 60 },
    { box_code: "CX-000041", ...M, counted_qty: 60 },
    { box_code: "CX-000050", ...GG, counted_qty: 16 },
    { box_code: "CX-000060", ...P, counted_qty: 10 },
    { box_code: "CX-000061", ...P, counted_qty: 4 },
    { box_code: "CX-000062", ...P, counted_qty: 3 },
    { box_code: "CX-000063", ...M, counted_qty: 7 },
    { box_code: "CX-000070", ...P, counted_qty: 5 },
  ];
  // Hoje: a CX-000041, recontada na A-01 com −2, foi movida para a B-09 depois do fechamento; a CX-000042, sem linha,
  // foi contada vazia na A-01 (o registro dela, PR 637); a B-09 tem uma guarda aberta e a A-01, um pedido separado.
  const HOJE = [
    caixa("CX-000040", "A-01", { unit_count: 60, sku_codes: [P.sku_code] }),
    caixa("CX-000041", "B-09", {
      unit_count: 60,
      sku_codes: [M.sku_code],
      count_adjustments: [{ sku_code: M.sku_code, qty: -2, recount_id: "brc_CX-000041" }],
      moved_at: "2026-11-19T19:40:00.000Z",
      moved_from_location_id: "A-01",
    }),
    caixa("CX-000042", "A-01", {
      status: "emptied",
      emptied_at: "2026-11-19T12:10:00.000Z",
      last_recount_id: "brc_042",
      last_recounted_at: "2026-11-19T12:10:00.000Z",
      last_recounted_by: { uid: "u2", name: "Rafael" },
      last_recount_round_id: RODADA,
      emptied_recount_id: "brc_042",
    }),
    caixa("CX-000050", "B-09", { unit_count: 16, sku_codes: [GG.sku_code] }),
  ];
  // Uma recontagem de um item, como as linhas de cycle_counts a dão.
  const contada = (code: string, local: string, quando: string, sku: string, esperado: number, diferenca = 0, rodada = RODADA): Recontagem => ({
    id: `brc_${code}`,
    caixa: code,
    posicao: local,
    rodada,
    quando,
    quem: "Guilherme Dantas",
    esperado,
    contado: esperado + diferenca,
    diferenca,
    vazia: false,
    itens: [{ sku, codigo: "", nome: sku, esperado, contado: esperado + diferenca, diferenca, foraDaLista: false, origens: [] }],
  });
  const RECONTAGENS_DO_VER = [
    contada("CX-000040", "A-01", "2026-11-19T12:00:00.000Z", P.sku_code, 60),
    contada("CX-000041", "A-01", "2026-11-19T12:05:00.000Z", M.sku_code, 60, -2),
    contada("CX-000050", "B-09", "2026-11-19T13:00:00.000Z", GG.sku_code, 16),
  ];
  const ver = (caixas: readonly WarehouseBox[], rodada: RodadaDaRecontagem = CONCLUIDA, recontagens: readonly Recontagem[] = RECONTAGENS_DO_VER) =>
    rodadaDaContagem({
      cliente: BTG,
      prateleiras: prateleirasDaContagem({ cliente: BTG, posicoes: POSICOES_DO_VER, caixas, abertura: ABERTURA_DO_VER, saldos: [] }),
      caixas,
      recontagens,
      guardas: [{ status: "planned", customer_code: BTG, destination_location_id: "B-09", receipt_number: "AVL-1" }],
      reservas: [{ sku_code: P.sku_code, location_id: "A-01", status: "picked", order_number: "PED-0009", customer_code: BTG }],
      rodada,
      agora: AGORA_DO_VER,
    });
  const linhas = (rodada: RodadaDaContagem) =>
    rodada.ruas.flatMap((rua) => rua.prateleiras.map((prateleira) => [prateleira.posicao, prateleira.estado, prateleira.total, prateleira.confirmadas, prateleira.resumo, prateleira.bloqueio]));

  it("a caixa recontada e movida depois do fechamento fica na prateleira em que foi contada, confirmada", () => {
    const rodada = ver(HOJE);
    // Antes: a A-01 com 2 caixas e a B-09 "em contagem · 1 de 2", com a CX-000041 sem recontagem.
    expect(linhas(rodada)).toEqual([
      ["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null],
      ["B-09", "contada", 1, 1, "1 caixa · 1 item · 16 un.", null],
    ]);
    const a01 = rodada.ruas[0].prateleiras[0];
    expect(a01).toMatchObject({ vazias: 1, comDiferenca: 1, diferenca: -2 });
    expect(seloDaPrateleira(a01, AGORA_DO_VER)).toBe("contada 19/11 09:10 · 1 diferença · −2 un.");
    expect(rodada).toMatchObject({ prateleiras: 2, prateleirasContadas: 2, caixas: 4, caixasConfirmadas: 4, caixasComDiferenca: 1, diferenca: -2, concluida: FECHAMENTO });
  });

  it("a rodada aberta segue a posição de hoje: a bancada grava nela", () => {
    expect(linhas(ver(HOJE, { ...CONCLUIDA, fim: null }))).toEqual([
      ["A-01", "contada", 2, 2, "1 caixa · 1 item · 60 un.", "em separação · PED-0009"],
      ["B-09", "em_contagem", 2, 1, "2 caixas · 2 itens · 74 un.", "guarda aberta · AVL-1"],
    ]);
  });

  it("a caixa que a rodada não recontou fica onde estava no fechamento; a guardada depois dele e a esvaziada antes dele não entram", () => {
    const caixas = [
      ...HOJE,
      // Na A-02 no fechamento e movida depois dele para a B-09: volta à A-02, de onde o mover a tirou.
      caixa("CX-000060", "B-09", { unit_count: 10, moved_at: "2026-11-20T10:00:00.000Z", moved_from_location_id: "A-02" }),
      // Movida antes do fechamento: estava onde está.
      caixa("CX-000063", "A-02", { unit_count: 7, moved_at: "2026-11-18T09:00:00.000Z", moved_from_location_id: "B-09" }),
      // Na A-02 no fechamento e esvaziada pela separação depois dele: conta, sem o que tinha (a separação já tirou).
      caixa("CX-000061", "A-02", { status: "emptied", emptied_at: "2026-11-21T09:00:00.000Z", unit_count: 4, taken_lines: [{ sku_code: P.sku_code, qty: 4 }], taken_units: 4 }),
      // Esvaziada antes do fechamento, e guardada depois dele: nenhuma das duas estava na rodada.
      caixa("CX-000062", "A-02", { status: "emptied", emptied_at: "2026-11-18T09:00:00.000Z", unit_count: 3, taken_lines: [{ sku_code: P.sku_code, qty: 3 }], taken_units: 3 }),
      caixa("CX-000070", "B-09", { unit_count: 5, stored_at: "2026-11-20T11:00:00.000Z" }),
    ];
    const rodada = ver(caixas);
    expect(linhas(rodada)).toEqual([
      ["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null],
      ["A-02", "por_contar", 3, 0, "3 caixas · 2 itens · 17 un.", null],
      ["B-09", "contada", 1, 1, "1 caixa · 1 item · 16 un.", null],
    ]);
    expect(rodada).toMatchObject({ prateleiras: 3, prateleirasContadas: 2, caixas: 7, caixasConfirmadas: 4 });
  });

  it("o resumo leva o que a rodada contou em cada caixa recontada, mesmo com a separação depois do fechamento", () => {
    const caixas = [
      // Contada com 60 na A-01; a separação tirou 9 depois do fechamento.
      ...HOJE.map((registro) => (registro.code === "CX-000040" ? { ...registro, taken_lines: [{ sku_code: P.sku_code, qty: 9 }], taken_units: 9 } : registro)),
      // Contada com 10 na A-01; a separação a esvaziou depois do fechamento.
      caixa("CX-000043", "A-01", { status: "emptied", emptied_at: "2026-11-21T09:00:00.000Z", unit_count: 10, taken_lines: [{ sku_code: P.sku_code, qty: 10 }], taken_units: 10 }),
    ];
    const recontagens = [...RECONTAGENS_DO_VER, contada("CX-000043", "A-01", "2026-11-19T12:07:00.000Z", P.sku_code, 10)];
    // Antes: 119 un., a folha de hoje para a CX-000040 (51) e a contagem para a CX-000043 (10).
    expect(linhas(ver(caixas, CONCLUIDA, recontagens))[0]).toEqual(["A-01", "contada", 4, 4, "3 caixas · 2 itens · 128 un.", null]);
  });

  it("a caixa esvaziada por uma recontagem fora da rodada antes do fechamento não conta nela, como no fechamento do servidor", () => {
    // Recontada na A-02 nesta rodada e, antes do fechamento, contada vazia sem rodada (a recontagem apaga a rodada da caixa).
    const caixas = [
      ...HOJE,
      caixa("CX-000044", "A-02", {
        status: "emptied",
        emptied_at: "2026-11-19T15:00:00.000Z",
        unit_count: 5,
        last_recount_id: "brc_sem_rodada",
        last_recounted_at: "2026-11-19T15:00:00.000Z",
        emptied_recount_id: "brc_sem_rodada",
      }),
    ];
    const recontagens = [...RECONTAGENS_DO_VER, contada("CX-000044", "A-02", "2026-11-19T12:20:00.000Z", P.sku_code, 5)];
    // Antes: a A-02 "contada · 1 caixa vazia saiu", com uma caixa que o fechamento não contou.
    expect(linhas(ver(caixas, CONCLUIDA, recontagens)).map(([local]) => local)).toEqual(["A-01", "B-09"]);
  });

  it("a prateleira que a rodada não contou fica \"contada antes\" só com a recontagem de antes do fechamento", () => {
    const caixas = [
      ...HOJE,
      // Recontada numa rodada de 16/11, antes desta.
      caixa("CX-000064", "A-02", { unit_count: 5, last_recount_id: "brc_16", last_recounted_at: "2026-11-16T18:00:00.000Z", last_recount_round_id: "recontagem-2026-11-16" }),
      // Recontada numa rodada de 21/11, depois do fechamento desta.
      caixa("CX-000065", "A-03", { unit_count: 3, last_recount_id: "brc_21", last_recounted_at: "2026-11-21T10:00:00.000Z", last_recount_round_id: "cr_2" }),
    ];
    const rodada = ver(caixas);
    expect(rodada.ruas[0].prateleiras.map((prateleira) => [prateleira.posicao, prateleira.estado, prateleira.contadaEm])).toEqual([
      ["A-01", "contada", null],
      ["A-02", "contada_antes", "16/11"],
      ["A-03", "por_contar", null],
    ]);
  });

  it("por item, a prateleira de onde saiu a caixa com o item continua na rodada, e a de onde ela foi depois fica fora", () => {
    const porItem: RodadaDaRecontagem = {
      id: "cr_m",
      titulo: "Contagem de Polo Masculino Piquet Preto · M · 19/11/2026",
      alcance: { tipo: "item", sku: M.sku_code, nome: "Polo Masculino Piquet Preto · M" },
      inicio: { quando: "2026-11-19T11:00:00.000Z", quem: "Guilherme Dantas" },
      fim: FECHAMENTO,
    };
    const caixas = HOJE.map((registro) => (registro.code === "CX-000042" ? { ...registro, last_recount_round_id: "cr_m" } : registro));
    const recontagens = [contada("CX-000040", "A-01", "2026-11-19T12:00:00.000Z", P.sku_code, 60, 0, "cr_m"), contada("CX-000041", "A-01", "2026-11-19T12:05:00.000Z", M.sku_code, 60, -2, "cr_m")];
    // Antes: só a B-09, para onde a caixa com a M foi depois, por contar; a A-01, contada, sumia.
    expect(linhas(ver(caixas, porItem, recontagens))).toEqual([["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null]]);
  });

  // A lista que o fechamento grava (`boxes_at_close`, functions/wms count-rounds.ts): onde estava cada caixa da rodada às
  // 13:55 de 19/11. Com ela, o "Ver" não adivinha mais pela caixa de hoje e pelo último mover.
  const LISTA: CaixaDoFechamento[] = [
    { code: "CX-000040", location_id: "A-01", status: "stored", sku_codes: [P.sku_code] },
    { code: "CX-000041", location_id: "A-01", status: "stored", sku_codes: [M.sku_code] },
    { code: "CX-000042", location_id: "A-01", status: "emptied", sku_codes: [] },
    { code: "CX-000050", location_id: "B-09", status: "stored", sku_codes: [GG.sku_code] },
  ];
  const COM_LISTA: RodadaDaRecontagem = { ...CONCLUIDA, caixasDoFechamento: LISTA };
  const comLista = (...mais: CaixaDoFechamento[]): RodadaDaRecontagem => ({ ...COM_LISTA, caixasDoFechamento: [...LISTA, ...mais] });

  it("com a lista do fechamento, a caixa que a rodada não recontou e o Mover levou duas vezes depois dele fica onde a lista a gravou", () => {
    // A CX-000060 estava na A-02 no fechamento; depois foi para a B-09 e, da B-09, para a A-03: o último mover diz B-09.
    const caixas = [...HOJE, caixa("CX-000060", "A-03", { unit_count: 10, sku_codes: [P.sku_code], moved_at: "2026-11-21T10:00:00.000Z", moved_from_location_id: "B-09" })];
    const rodada = ver(caixas, comLista({ code: "CX-000060", location_id: "A-02", status: "stored", sku_codes: [P.sku_code] }));
    // Sem a lista, a regra do PR 639 a punha na B-09, de onde o último mover a tirou, e a A-02 ficava fora.
    expect(linhas(rodada)).toEqual([
      ["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null],
      ["A-02", "por_contar", 1, 0, "1 caixa · 1 item · 10 un.", null],
      ["B-09", "contada", 1, 1, "1 caixa · 1 item · 16 un.", null],
    ]);
    expect(rodada).toMatchObject({ prateleiras: 3, prateleirasContadas: 2, caixas: 5, caixasConfirmadas: 4, caixasComDiferenca: 1, diferenca: -2 });
  });

  it("com a lista do fechamento, por item, a prateleira da caixa que ganhou o item depois dele fica fora", () => {
    const porItem: RodadaDaRecontagem = {
      id: "cr_m",
      titulo: "Contagem de Polo Masculino Piquet Preto · M · 19/11/2026",
      alcance: { tipo: "item", sku: M.sku_code, nome: "Polo Masculino Piquet Preto · M" },
      inicio: { quando: "2026-11-19T11:00:00.000Z", quem: "Guilherme Dantas" },
      fim: FECHAMENTO,
      // No fechamento, só a A-01 tinha caixa com a M.
      caixasDoFechamento: LISTA.filter((gravada) => gravada.location_id === "A-01"),
    };
    // Depois do fechamento, a CX-000050 (B-09) ganhou a M num fora da lista da contagem de 21/11.
    const caixas = HOJE.map((registro) => {
      if (registro.code === "CX-000042") return { ...registro, last_recount_round_id: "cr_m" };
      if (registro.code === "CX-000050") return { ...registro, sku_codes: [GG.sku_code, M.sku_code], last_recount_id: "brc_21", last_recounted_at: "2026-11-21T10:00:00.000Z", last_recount_round_id: "cr_2" };
      return registro;
    });
    const recontagens = [contada("CX-000040", "A-01", "2026-11-19T12:00:00.000Z", P.sku_code, 60, 0, "cr_m"), contada("CX-000041", "A-01", "2026-11-19T12:05:00.000Z", M.sku_code, 60, -2, "cr_m")];
    // Sem a lista, a regra do PR 639 punha a B-09 na rodada, por contar, pelos itens de hoje da CX-000050.
    expect(linhas(ver(caixas, porItem, recontagens))).toEqual([["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null]]);
  });

  it("com a lista do fechamento, a caixa que estava vazia nele e o desfazer da separação devolveu depois fica fora", () => {
    // A CX-000062 saiu toda numa separação antes do fechamento; o desfazer a devolveu à A-02 depois dele, guardada e com o
    // stored_at de antes.
    const caixas = [...HOJE, caixa("CX-000062", "A-02", { unit_count: 3, sku_codes: [P.sku_code] })];
    // Sem a lista, a regra do PR 639 a contava como guardada no fechamento: a A-02 na rodada, por contar.
    expect(linhas(ver(caixas, COM_LISTA))).toEqual([
      ["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null],
      ["B-09", "contada", 1, 1, "1 caixa · 1 item · 16 un.", null],
    ]);
  });

  it("com a lista do fechamento, a caixa contada vazia na rodada continua confirmada depois que o desfazer da separação a devolveu", () => {
    // A CX-000042 voltou à A-01 depois do fechamento: guardada de novo, com o registro da recontagem vazia.
    const caixas = HOJE.map((registro) => (registro.code === "CX-000042" ? { ...registro, status: "stored", emptied_at: null } : registro));
    const rodada = ver(caixas, COM_LISTA);
    // Sem a lista, a regra do PR 639 a punha guardada e por contar: a A-01 em contagem, 2 de 3.
    expect(linhas(rodada)[0]).toEqual(["A-01", "contada", 3, 3, "2 caixas · 2 itens · 118 un.", null]);
    expect(rodada.ruas[0].prateleiras[0]).toMatchObject({ vazias: 1, ultima: { quando: "2026-11-19T12:10:00.000Z", quem: "Rafael" } });
  });

  it("com a lista do fechamento, as prateleiras são as dela, sem conferir o alcance pela caixa de hoje", () => {
    // Por item: no fechamento, a A-02 tinha só a CX-000080, com a M, contada vazia na rodada. Depois, o desfazer da
    // separação a devolveu, e a contagem de 21/11 a recontou: a caixa de hoje não diz mais que esta rodada a esvaziou.
    const porItem: RodadaDaRecontagem = {
      id: "cr_m",
      titulo: "Contagem de Polo Masculino Piquet Preto · M · 19/11/2026",
      alcance: { tipo: "item", sku: M.sku_code, nome: "Polo Masculino Piquet Preto · M" },
      inicio: { quando: "2026-11-19T11:00:00.000Z", quem: "Guilherme Dantas" },
      fim: FECHAMENTO,
      caixasDoFechamento: [{ code: "CX-000080", location_id: "A-02", status: "emptied", sku_codes: [M.sku_code] }],
    };
    const caixas = [...HOJE, caixa("CX-000080", "A-02", { unit_count: 4, sku_codes: [M.sku_code], last_recount_id: "brc_21", last_recounted_at: "2026-11-21T10:00:00.000Z", last_recount_round_id: "cr_2" })];
    // A prateleira fica, com a caixa. A recontagem vazia desta rodada só estava na caixa (sem linha), e a de 21/11 a
    // substituiu: a confirmação dela não tem de onde vir.
    expect(linhas(ver(caixas, porItem, [])).map(([local, , total]) => [local, total])).toEqual([["A-02", 1]]);
  });

  it("com a lista do fechamento, a caixa que não está mais no cadastro continua na prateleira em que estava, sem conteúdo", () => {
    const rodada = ver(HOJE, comLista({ code: "CX-000099", location_id: "A-02", status: "stored", sku_codes: [P.sku_code] }));
    expect(linhas(rodada)[1]).toEqual(["A-02", "por_contar", 1, 0, "1 caixa · 0 itens · 0 un.", null]);
  });

  it("com a lista do fechamento, a prateleira que a rodada não contou fica \"contada antes\" só com a recontagem de antes dele", () => {
    const caixas = [
      ...HOJE,
      caixa("CX-000064", "A-02", { unit_count: 5, last_recount_id: "brc_16", last_recounted_at: "2026-11-16T18:00:00.000Z", last_recount_round_id: "recontagem-2026-11-16" }),
      caixa("CX-000065", "A-03", { unit_count: 3, last_recount_id: "brc_21", last_recounted_at: "2026-11-21T10:00:00.000Z", last_recount_round_id: "cr_2" }),
    ];
    const gravada = comLista({ code: "CX-000064", location_id: "A-02", status: "stored", sku_codes: [] }, { code: "CX-000065", location_id: "A-03", status: "stored", sku_codes: [] });
    expect(ver(caixas, gravada).ruas[0].prateleiras.map((prateleira) => [prateleira.posicao, prateleira.estado, prateleira.contadaEm])).toEqual([
      ["A-01", "contada", null],
      ["A-02", "contada_antes", "16/11"],
      ["A-03", "por_contar", null],
    ]);
  });

  it("a lista vazia é o registro de nenhuma caixa no alcance; sem a lista, a regra do PR 639; a rodada aberta não usa a lista", () => {
    // Sem a lista: antes, a lista vazia também caía na regra do PR 639 e mostrava as caixas de hoje.
    expect(linhas(ver(HOJE, { ...CONCLUIDA, caixasDoFechamento: [] }))).toEqual([]);
    expect(linhas(ver(HOJE, { ...CONCLUIDA, caixasDoFechamento: null }))).toEqual(linhas(ver(HOJE)));
    expect(linhas(ver(HOJE, { ...COM_LISTA, fim: null }))).toEqual(linhas(ver(HOJE, { ...CONCLUIDA, fim: null })));
  });
});

describe("contar o item pela ficha (\"Contar este item\", 18/11/2026)", () => {
  it("o item numa prateleira só vai à bancada dela; as áreas de passagem e o saldo zero não contam", () => {
    expect(contarOItem([{ id: "A-03", qty: 12 }, { id: "RECEBIMENTO", qty: 2 }, { id: "B-01", qty: 0 }])).toEqual({
      href: "/estoque/contagem/prateleira?posicao=A-03",
      rotulo: "Contar em A-03",
    });
  });

  it("em várias prateleiras, ou em nenhuma, vai à rodada", () => {
    const rodada = { href: "/estoque/contagem/rodada", rotulo: "Contagem por caixa" };
    expect(contarOItem([{ id: "A-03", qty: 1 }, { id: "B-09", qty: 4 }])).toEqual(rodada);
    expect(contarOItem([])).toEqual(rodada);
    expect(contarOItem([{ id: "EXPEDICAO", qty: 3 }])).toEqual(rodada);
  });
});
