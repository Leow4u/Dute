import { describe, expect, it } from "vitest";

import { EDICAO_DA_DEMO_CERRADO, EDICAO_ENVIADA_SO_COLETA } from "@/test/edicao-da-demo-cerrado";
import { hrefDoRomaneioDaEdicao } from "./navegacao";
import { estadoDoRomaneioDaEdicao, folhaDoRomaneioDaEdicao } from "./romaneio";

describe("Romaneio da edição no portal", () => {
  it("mostra apenas a cópia dos volumes, o destino e os horários da edição", () => {
    const folha = folhaDoRomaneioDaEdicao(EDICAO_DA_DEMO_CERRADO, "BTG Pactual")!;
    expect(folha).toMatchObject({
      numero: "PED-0007", cliente: "BTG Pactual",
      destino: "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700 · Jardim Paulista · São Paulo/SP",
      paraQuando: "28/01/2027 08:30", lacre: "88412", separado: "26/01/2027", por: "", unidades: 2000,
    });
    expect(folha.volumes).toHaveLength(38);
    expect(folha.volumes[0]).toMatchObject({ numero: 1, caixa: null, itens: [{ nome: "Polo Masculino Piquet Arpoador · G", codigo: "A.01.0809.002.G", quantidade: 200 }] });
    expect(hrefDoRomaneioDaEdicao("ced_1")).toBe("/portal/eventos/romaneio?id=ced_1");
  });

  it("mantém as unidades de um volume antigo sem detalhe e ordena os volumes pelo número", () => {
    const pedido = EDICAO_DA_DEMO_CERRADO.pedido!;
    const volumes = [{ numero: 2, unidades: 7, peso_kg: 1.5, itens: [] }, pedido.volumes[0]!];
    const folha = folhaDoRomaneioDaEdicao({ ...EDICAO_DA_DEMO_CERRADO, pedido: { ...pedido, volumes } }, "BTG Pactual")!;
    expect(folha.volumes.map((v) => v.numero)).toEqual([1, 2]);
    expect(folha.unidades).toBe(207);
  });

  it("distingue edição ausente, falha, leitura, pedido sem volumes e edição só de coleta", () => {
    expect(folhaDoRomaneioDaEdicao(EDICAO_ENVIADA_SO_COLETA, "BTG")).toBeNull();
    expect(estadoDoRomaneioDaEdicao(EDICAO_ENVIADA_SO_COLETA, false)).toBe("sem_pedido");
    const semVolumes = { ...EDICAO_DA_DEMO_CERRADO, pedido: { ...EDICAO_DA_DEMO_CERRADO.pedido!, volumes: [] } };
    expect(estadoDoRomaneioDaEdicao(semVolumes, false)).toBe("em_separacao");
    expect(folhaDoRomaneioDaEdicao(semVolumes, "BTG")).toBeNull();
    expect(estadoDoRomaneioDaEdicao(undefined, false)).toBe("carregando");
    expect(estadoDoRomaneioDaEdicao(null, false)).toBe("nao_encontrada");
    expect(estadoDoRomaneioDaEdicao(undefined, true)).toBe("erro");
    expect(estadoDoRomaneioDaEdicao(EDICAO_DA_DEMO_CERRADO, false)).toBe("pronto");
  });
});
