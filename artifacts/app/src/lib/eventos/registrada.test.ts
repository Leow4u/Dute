import { describe, expect, it } from "vitest";
import { EDICAO_ADOTADA_DA_DEMO_CERRADO, EDICAO_DA_DEMO_CERRADO, EDICAO_ENVIADA_SO_COLETA, edicaoEm } from "@/test/edicao-da-demo-cerrado";
import { diaEHora, edicoesDoEvento, linhasDoQueAconteceu, linhasDoQueFoiEVoltou, podeCancelarNoPortal, previstoEmTexto, resumoDaCapa, textoDosTotais, totaisDoRetorno } from "./registrada";

describe("a edição como o cliente a lê", () => {
  it("identifica a adoção do pedido depois do envio e mantém o histórico de edições comuns", () => {
    const linhas = linhasDoQueAconteceu(EDICAO_ADOTADA_DA_DEMO_CERRADO);
    expect(linhas.slice(0, 4).map((linha) => linha.titulo)).toEqual(["Pedido enviado", "Pedido adotado", "Confirmado", "Separado"]);
    expect(linhas[1]).toMatchObject({ por: "pela Dutelog", feito: "02/02/2027 10:00", dados: ["PED-0042"] });
    expect(linhasDoQueAconteceu(EDICAO_DA_DEMO_CERRADO).some((linha) => linha.titulo === "Pedido adotado")).toBe(false);
  });

  it("ordena o previsto e o feito; só há romaneio quando existem volumes separados", () => {
    const linhas = linhasDoQueAconteceu(EDICAO_DA_DEMO_CERRADO);
    expect(linhas.map((linha) => linha.id)).toEqual(["envio", "confirmacao", "separado", ...EDICAO_DA_DEMO_CERRADO.cronograma.map((m) => m.id), "fechada"]);
    expect(linhas[2]).toMatchObject({ titulo: "Separado", romaneio: true, dados: ["38 volumes · lacre 88412"] });
    expect(linhas[5]).toMatchObject({ titulo: "Montagem", previsto: "previsto 28/01 10:00 às 19:00", feito: "28/01 10:05 às 18:40", dados: ["6 fotos"] });
    expect(linhas[8]?.dados).toContain("1.994 peças · 3 não voltaram · 3 avariadas");
    const soColeta = linhasDoQueAconteceu(EDICAO_ENVIADA_SO_COLETA);
    expect(soColeta[0]?.titulo).toBe("Edição enviada");
    expect(soColeta.every((linha) => !linha.romaneio)).toBe(true);
    expect(soColeta.slice(1).every((linha) => linha.feito === null && linha.previsto)).toBe(true);
    expect(linhasDoQueAconteceu(edicaoEm("cancelado", { cancelamento_motivo: "Cliente adiou" })).at(-1)).toMatchObject({ titulo: "Edição cancelada", dados: ["Cliente adiou"] });
  });

  it("formata datas no fuso de São Paulo e preserva previsto sem hora", () => {
    expect(diaEHora("2026-11-25T02:15:00Z")).toBe("24/11/2026 23:15");
    expect(previstoEmTexto({ data: "2027-01-28", hora: null, ate: "19:00" })).toBe("previsto 28/01 até 19:00");
    expect(resumoDaCapa(EDICAO_DA_DEMO_CERRADO)).toBe("Edição 2027 · 28 e 29/01/2027 · Hotel Unique · PED-0007");
    expect(resumoDaCapa({ ...EDICAO_ENVIADA_SO_COLETA, cronograma: [] })).not.toMatch(/PED| ·  · /);
  });

  it("distingue o que não voltou das avarias e das peças ainda sem registro", () => {
    const linhas = linhasDoQueFoiEVoltou(EDICAO_DA_DEMO_CERRADO);
    expect(linhas[0]).toMatchObject({ nome: "Polo Masculino Piquet Arpoador · G", codigo: "A.01.0809.002.G", foi: 200, voltou: 198, diferenca: "2 não voltaram" });
    expect(linhas[2]?.diferenca).toBe("2 avariadas · alça quebrada");
    expect(linhas.filter((linha) => linha.diferenca)).toHaveLength(4);
    expect(totaisDoRetorno(EDICAO_DA_DEMO_CERRADO)).toMatchObject({ foi: 2000, voltou: 1994, naoVoltaram: 3, avariadas: 3 });
    expect(textoDosTotais(totaisDoRetorno(EDICAO_ENVIADA_SO_COLETA))).toMatchObject({ foi: "—", voltou: "—", detalheDoEnvio: "2.190 produtos do cliente" });
    const zerado = { ...EDICAO_DA_DEMO_CERRADO.itens[0]!, foi: 1, voltou: 0, avariadas: 0, nao_voltaram: null };
    expect(linhasDoQueFoiEVoltou(edicaoEm("retornado", { itens: [zerado] }))[0]?.diferenca).toBe("1 não voltou");
    const igual = { ...zerado, voltou: 1, observacao: "Contado na chegada" };
    expect(linhasDoQueFoiEVoltou(edicaoEm("retornado", { itens: [igual] }))[0]?.diferenca).toBeNull();
  });

  it("ordena as edições, identifica a atual e permite cancelar só a enviada", () => {
    const antiga = edicaoEm("fechado", { id: "ced_anterior", label: "2026", created_at: "2025-01-01" });
    const atual = { ...EDICAO_DA_DEMO_CERRADO, created_at: "2026-01-01" };
    expect(edicoesDoEvento([antiga, atual], atual.id).map(({ esta }) => esta)).toEqual([true, false]);
    expect(edicoesDoEvento([atual], atual.id)[0]?.texto).toContain("fechada · esta");
    expect(podeCancelarNoPortal("enviado")).toBe(true);
    expect(podeCancelarNoPortal("confirmado")).toBe(false);
  });
});
