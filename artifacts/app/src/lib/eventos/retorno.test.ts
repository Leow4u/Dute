import { describe, expect, it } from "vitest";

import { DEMO_CERRADO_PARA_RETORNO, DEMO_CERRADO_RETORNADA } from "@/test/eventos-ficha";

import {
  comDiferenca,
  devolucoesParaLigar,
  podeSemEstoque,
  coletaNoFiltro,
  contagens,
  distribuidosDaColeta,
  entradaDoRetorno,
  filtrarLinhas,
  fraseDoRodape,
  linhasIniciais,
  mudarLinha,
  podeConfirmarRetorno,
  preencherIguais,
  problemaDaLinha,
  totaisDaTela,
  type LinhaDaTela,
} from "./retorno";

/**
 * O retorno da edição ao estoque na ficha da Armazenagem (eventos, parte 9;
 * prancha docs/mockups/EventosWmsFicha.dc.html): as linhas do que foi, o que
 * voltou e as avariadas, a conta do rodapé e o que vai a receiveEventReturn.
 * A DEMO-Banco Cerrado é a da T1 do servidor: 1000, 700 e 300 peças e a coleta de 2.190.
 * Dados sintéticos (src/test/eventos-ficha.ts).
 */

const POLO = DEMO_CERRADO_PARA_RETORNO.itens[0]!.sku_code;
const SACOLA = DEMO_CERRADO_PARA_RETORNO.itens[1]!.sku_code;
const CANECA = DEMO_CERRADO_PARA_RETORNO.itens[2]!.sku_code;

const comPolo = () => mudarLinha(mudarLinha(linhasIniciais(DEMO_CERRADO_PARA_RETORNO), POLO, { voltou: 996 }), POLO, { avariadas: 2 });
const conferidas = (): LinhaDaTela[] =>
  [
    [POLO, 996, 2, ""],
    [SACOLA, 699, 1, "alça quebrada"],
    [CANECA, 299, 0, ""],
  ].reduce(
    (linhas, [sku, voltou, avariadas, observacao]) =>
      mudarLinha(linhas, sku as string, {
        voltou: voltou as number,
        avariadas: avariadas as number,
        observacao: observacao as string,
      }),
    linhasIniciais(DEMO_CERRADO_PARA_RETORNO),
  );

describe("o retorno já recebido", () => {
  it("aceita os dois números do mesmo pedido e exclui devoluções com vínculo ou outro pedido explícito", () => {
    const pedido = { ...DEMO_CERRADO_PARA_RETORNO.pedido!, order_number: "SOL-A1234567", request_number: "PED-0042" };
    const fonte = { id: "livre", received_at: "2026-11-24T12:00:00Z", reference: "PED-0042", qty_total: 10 };
    const opcoes = devolucoesParaLigar([
      fonte, { ...fonte, id: "legada", reference: "SOL-A1234567", order_number: "PED-0042" },
      { ...fonte, id: "outra-edicao", event_edition_id: "ced_outra" },
      { ...fonte, id: "outro-numero", reference: "SOL-B7654321" },
      { ...fonte, id: "ambiguo", reference: "PED-0042 e PED-9999" },
      { ...fonte, id: "outro-id", order_id: "ord_outro" },
    ], pedido);
    expect(opcoes.map((opcao) => opcao.id)).toEqual(["livre", "legada"]);
  });

  it("descreve a devolução e preserva a chegada completa para o registro histórico", () => {
    const d = { id: "ret_1", reference: "PED-0042", received_at: "2027-01-30T12:30:00.000Z", qty_total: 1994 };
    expect(devolucoesParaLigar([d])).toEqual([{ id: d.id, texto: "PED-0042 · 30/01/2027 · 1.994 peças", recebidaEm: d.received_at }]);
    const pedido = { ...DEMO_CERRADO_PARA_RETORNO.pedido!, order_number: "PED-0042" };
    const candidatas = devolucoesParaLigar([
      { ...d, id: "livre", reference: null }, { ...d, id: "outro", reference: "PED-00420" },
      { ...d, id: "pendente", status: "draft" }, { ...d, id: "ja-ligada", source: "retorno_do_evento" },
      { ...d, id: "recebida", reference: "Devolução ped-0042", status: "completed" },
    ], pedido);
    expect(candidatas.map((item) => item.id)).toEqual(["livre", "recebida"]);
    expect(podeSemEstoque(DEMO_CERRADO_PARA_RETORNO)).toBe(false);
    const dados = { editionId: "ced_1", chegouEm: new Date(d.received_at), linhas: conferidas(), coletaVoltou: 1930, observacao: "" };
    expect(entradaDoRetorno(dados)).not.toHaveProperty("sem_estoque");
    expect(entradaDoRetorno({ ...dados, semEstoque: { return_id: d.id } }).sem_estoque).toEqual({ return_id: d.id });
    expect(podeConfirmarRetorno(dados.linhas, { quantidade: 2190, voltou: 1930 }, { marcado: true, return_id: null })).toBe("Escolha a devolução registrada em Devoluções");
    expect(fraseDoRodape(totaisDaTela(dados.linhas), true)).toContain("1.994 voltaram · 3 não voltaram · 3 avariadas · nada entra no estoque");
  });
});

describe("as linhas do retorno", () => {
  it("nascem dos itens que foram, com o nome e o tamanho, todas por conferir", () => {
    const linhas = linhasIniciais(DEMO_CERRADO_PARA_RETORNO);
    expect(linhas.map((linha) => [linha.nome, linha.client_item_code, linha.foi, linha.voltou, linha.avariadas, linha.tocada])).toEqual([
      ["Polo Masculino Piquet Arpoador · G", "A.01.0809.002.G", 1000, null, null, false],
      ["Sacola Quadrada BTG · N1", "J.0149.003.N1", 700, null, null, false],
      ["Caneca DEMO-Banco Cerrado", "B.0412.001.U", 300, null, null, false],
    ]);
    expect(contagens(linhas)).toEqual({
      todos: 3,
      comDiferenca: 0,
      porConferir: 3,
    });
  });

  it("o item que não foi (foi 0 ou nulo) fica de fora; a gravada nasce com o que voltou", () => {
    const semFoi = {
      ...DEMO_CERRADO_PARA_RETORNO,
      itens: [
        ...DEMO_CERRADO_PARA_RETORNO.itens,
        { ...DEMO_CERRADO_PARA_RETORNO.itens[0]!, sku_code: "BTG-009999", foi: 0 },
        { ...DEMO_CERRADO_PARA_RETORNO.itens[0]!, sku_code: "BTG-009998", foi: null },
      ],
    };
    expect(linhasIniciais(semFoi)).toHaveLength(3);
    const gravadas = linhasIniciais(DEMO_CERRADO_RETORNADA);
    expect(gravadas.map((linha) => [linha.voltou, linha.avariadas, linha.observacao, linha.tocada])).toEqual([
      [996, 2, "", true],
      [699, 1, "alça quebrada", true],
      [299, 0, "", true],
    ]);
  });

  it("996 e 2 no polo: uma com diferença e duas por conferir; 'os outros voltaram iguais' zera o por conferir", () => {
    const linhas = comPolo();
    expect(contagens(linhas)).toEqual({
      todos: 3,
      comDiferenca: 1,
      porConferir: 2,
    });
    expect(comDiferenca(linhas[0]!)).toBe(true);
    const iguais = preencherIguais(linhas);
    expect(contagens(iguais)).toEqual({
      todos: 3,
      comDiferenca: 1,
      porConferir: 0,
    });
    expect(iguais.map((linha) => [linha.voltou, linha.avariadas])).toEqual([
      [996, 2],
      [700, 0],
      [300, 0],
    ]);
    // Só avariadas, sem faltar peça, também é diferença.
    expect(comDiferenca({ ...iguais[1]!, voltou: 699, avariadas: 1 })).toBe(true);
    expect(comDiferenca(iguais[2]!)).toBe(false);
  });

  it("'os outros voltaram iguais' mantém as avariadas já digitadas na linha sem o voltou", () => {
    const linhas = mudarLinha(linhasIniciais(DEMO_CERRADO_PARA_RETORNO), SACOLA, { avariadas: 1 });
    expect(contagens(linhas).porConferir).toBe(3);
    const iguais = preencherIguais(linhas);
    expect(iguais.map((linha) => [linha.voltou, linha.avariadas])).toEqual([
      [1000, 0],
      [699, 1],
      [300, 0],
    ]);
    expect(contagens(iguais)).toEqual({ todos: 3, comDiferenca: 1, porConferir: 0 });
    // As avariadas que passam do que foi não deixam o voltou negativo.
    expect(preencherIguais(mudarLinha(linhasIniciais(DEMO_CERRADO_PARA_RETORNO), CANECA, { avariadas: 400 }))[2]).toMatchObject({ voltou: 0, avariadas: 400 });
  });

  it("o voltou digitado na linha sem avariadas as põe em 0; o vazio volta a por conferir", () => {
    const linhas = mudarLinha(linhasIniciais(DEMO_CERRADO_PARA_RETORNO), SACOLA, {
      voltou: 700,
    });
    expect(linhas[1]).toMatchObject({
      voltou: 700,
      avariadas: 0,
      tocada: true,
    });
    expect(contagens(mudarLinha(linhas, SACOLA, { voltou: null })).porConferir).toBe(3);
  });

  it("os filtros e a busca pelo nome ou pelo código, sem acento e sem caixa", () => {
    const linhas = comPolo();
    expect(filtrarLinhas(linhas, "diferenca", "").map((linha) => linha.sku_code)).toEqual([POLO]);
    expect(filtrarLinhas(linhas, "conferir", "").map((linha) => linha.sku_code)).toEqual([SACOLA, CANECA]);
    expect(filtrarLinhas(linhas, "todos", "sacola").map((linha) => linha.sku_code)).toEqual([SACOLA]);
    expect(filtrarLinhas(linhas, "todos", "b.0412").map((linha) => linha.sku_code)).toEqual([CANECA]);
    expect(filtrarLinhas([{ ...linhas[0]!, nome: "Balcão de Recepção" }], "todos", "BALCAO")).toHaveLength(1);
  });

  it("a coleta segue o filtro 'Com diferença': só aparece nele quando o que voltou não é o que foi coletado", () => {
    expect(coletaNoFiltro("todos", { quantidade: 2190, voltou: null })).toBe(true);
    expect(coletaNoFiltro("conferir", { quantidade: 2190, voltou: 2190 })).toBe(true);
    expect(coletaNoFiltro("diferenca", { quantidade: 2190, voltou: null })).toBe(false);
    expect(coletaNoFiltro("diferenca", { quantidade: 2190, voltou: 2190 })).toBe(false);
    expect(coletaNoFiltro("diferenca", { quantidade: 2190, voltou: 1930 })).toBe(true);
  });

  it("voltou e avariadas que passam do que foi", () => {
    expect(problemaDaLinha({ ...comPolo()[0]!, voltou: 999, avariadas: 2 })).toBe("Voltou e avariadas passam do que foi (1000)");
    expect(problemaDaLinha(comPolo()[0]!)).toBeNull();
  });
});

describe("a conta do rodapé", () => {
  it("2.000 foram, 1.994 voltam, 3 não voltaram e 3 avariadas", () => {
    const totais = totaisDaTela(conferidas());
    expect(totais).toEqual({
      foi: 2000,
      voltou: 1994,
      avariadas: 3,
      naoVoltaram: 3,
    });
    expect(fraseDoRodape(totais)).toBe("2.000 peças foram · 1.994 voltam ao estoque · 3 não voltaram · 3 avariadas · a devolução nasce com elas");
  });

  it("no singular e sem avariadas", () => {
    expect(fraseDoRodape({ foi: 2000, voltou: 1999, avariadas: 0, naoVoltaram: 1 })).toBe("2.000 peças foram · 1.999 voltam ao estoque · 1 não voltou · nenhuma avariada");
    expect(fraseDoRodape({ foi: 2000, voltou: 1998, avariadas: 1, naoVoltaram: 1 })).toBe(
      "2.000 peças foram · 1.998 voltam ao estoque · 1 não voltou · 1 avariada · a devolução nasce com ela",
    );
    expect(fraseDoRodape({ foi: 1, voltou: 1, avariadas: 0, naoVoltaram: 0 })).toBe("1 peça foi · 1 volta ao estoque · 0 não voltaram · nenhuma avariada");
  });

  it("a linha por conferir não conta como não voltou", () => {
    expect(totaisDaTela(comPolo())).toEqual({
      foi: 2000,
      voltou: 996,
      avariadas: 2,
      naoVoltaram: 2,
    });
  });

  it("os distribuídos da coleta", () => {
    expect(distribuidosDaColeta(2190, 1930)).toBe(260);
    expect(distribuidosDaColeta(2190, null)).toBeNull();
  });
});

describe("o confirmar", () => {
  it("com itens por conferir, a frase; com a linha que passa, a do servidor; com a coleta sem o que voltou, a dela", () => {
    expect(podeConfirmarRetorno(comPolo(), { quantidade: 2190, voltou: 1930 })).toBe("Confira os 2 itens por conferir, ou marque que os outros voltaram iguais.");
    expect(
      podeConfirmarRetorno(mudarLinha(comPolo(), SACOLA, { voltou: 700 }), {
        quantidade: 2190,
        voltou: 1930,
      }),
    ).toBe("Confira o item por conferir, ou marque que ele voltou igual.");
    expect(
      podeConfirmarRetorno(mudarLinha(conferidas(), POLO, { voltou: 999 }), {
        quantidade: 2190,
        voltou: 1930,
      }),
    ).toBe("Polo Masculino Piquet Arpoador · G: voltou e avariadas passam do que foi (1000)");
    expect(podeConfirmarRetorno(conferidas(), { quantidade: 2190, voltou: null })).toBe("Informe o que voltou da coleta");
    expect(podeConfirmarRetorno(conferidas(), { quantidade: 2190, voltou: 2191 })).toBe("O que voltou da coleta passa do que foi coletado (2190)");
    expect(podeConfirmarRetorno(conferidas(), { quantidade: 2190, voltou: 1930 })).toBeNull();
    expect(podeConfirmarRetorno(conferidas(), { quantidade: 0, voltou: null })).toBeNull();
  });

  it("a entrada: o instante em ISO, uma linha por item, a observação só preenchida, a coleta só com quantidade e nenhum undefined", () => {
    const entrada = entradaDoRetorno({
      editionId: DEMO_CERRADO_PARA_RETORNO.id,
      chegouEm: new Date("2027-01-30T09:30:00-03:00"),
      linhas: conferidas(),
      coletaVoltou: 1930,
      observacao: " ",
    });
    expect(entrada).toEqual({
      edition_id: DEMO_CERRADO_PARA_RETORNO.id,
      chegou_em: "2027-01-30T12:30:00.000Z",
      itens: [
        {
          sku_code: POLO,
          client_item_code: "A.01.0809.002.G",
          voltou: 996,
          avariadas: 2,
        },
        {
          sku_code: SACOLA,
          client_item_code: "J.0149.003.N1",
          voltou: 699,
          avariadas: 1,
          observacao: "alça quebrada",
        },
        {
          sku_code: CANECA,
          client_item_code: "B.0412.001.U",
          voltou: 299,
          avariadas: 0,
        },
      ],
      coleta: { voltou: 1930 },
    });
    expect(JSON.stringify(entrada)).not.toContain("undefined");
    expect("idempotency_key" in entrada).toBe(false);
    const semColeta = entradaDoRetorno({
      editionId: "ced_1",
      chegouEm: new Date("2027-01-30T12:30:00Z"),
      linhas: [],
      coletaVoltou: null,
      observacao: "Chegou molhado",
    });
    expect(semColeta).toEqual({
      edition_id: "ced_1",
      chegou_em: "2027-01-30T12:30:00.000Z",
      itens: [],
      observacao: "Chegou molhado",
    });
  });
});
