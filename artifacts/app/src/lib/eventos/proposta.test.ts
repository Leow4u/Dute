import { beforeEach, describe, expect, it, vi } from "vitest";

const envio = vi.hoisted(() => ({
  enviar: vi.fn(async (_alvo: unknown, _dados: Blob, _metadados?: unknown, _aoProgredir?: (fracao: number) => void) => undefined),
  compactar: vi.fn(async (arquivo: File, _opcoes?: unknown) => arquivo),
}));
vi.mock("../firebase", () => ({ firebaseStorage: {} }));
vi.mock("firebase/storage", () => ({ ref: (_storage: unknown, caminho: string) => ({ caminho }) }));
vi.mock("@/lib/foto-interna", () => ({ prepararFotoInterna: envio.compactar }));
vi.mock("../envio-de-fotos", () => ({ enviarComProgresso: envio.enviar }));

import {
  PRECO_VAZIO,
  caminhoDeValores,
  centavosDoPreco,
  nomeDaProposta,
  precoDosCampos,
  problemaDaProposta,
  rotuloDoConfirmar,
  subirProposta,
} from "./proposta";

/**
 * O preço fechado e a proposta no navegador (eventos, parte 10): os reais
 * digitados viram centavos pela regra dos Eventos (a do valor declarado), a
 * proposta é o dc_ em PDF ou imagem e sobe para valores/, e o "Confirmar" de
 * quem escreve valores fecha o preço no mesmo ato. Dados sintéticos.
 */

const PLANILHA = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ALVO = { customer_code: "BTG", edition_id: "ced_0123456789abcdef" };
const NOME = "dc_0000000000000001.pdf";

const arquivo = (nome: string, tipo: string, tamanho = 1_234) => new File([new Uint8Array(tamanho)], nome, { type: tipo });

beforeEach(() => {
  envio.enviar.mockReset();
  envio.enviar.mockResolvedValue(undefined);
  envio.compactar.mockClear();
});

describe("o preço digitado", () => {
  it("centavosDoPreco lê os reais como os Eventos: com o ponto de milhar e a vírgula, com ou sem o R$", () => {
    expect(centavosDoPreco("9.800,00")).toBe(980000);
    expect(centavosDoPreco("R$ 9.800")).toBe(980000);
    expect(centavosDoPreco("6200,5")).toBe(620050);
    for (const errado of ["abc", "-1", "9.800,005", ""]) expect(centavosDoPreco(errado), errado).toBeNull();
  });

  it("precoDosCampos: tudo vazio é sem preço; o que cobre ou a proposta sem o preço, e o preço que não vira centavos, pedem o preço", () => {
    expect(precoDosCampos(PRECO_VAZIO)).toEqual({ preco: null, erro: null });
    expect(precoDosCampos({ ...PRECO_VAZIO, preco: "9.800,00", cobre: " Frete, equipe e montagem " })).toEqual({
      preco: { fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem" },
      erro: null,
    });
    expect(precoDosCampos({ ...PRECO_VAZIO, preco: "9.800,00" })).toEqual({ preco: { fechado_cents: 980000, fechado_observacao: null }, erro: null });
    expect(precoDosCampos({ ...PRECO_VAZIO, preco: "abc" })).toEqual({ preco: null, erro: "Informe o preço fechado" });
    expect(precoDosCampos({ ...PRECO_VAZIO, cobre: "Frete" })).toEqual({ preco: null, erro: "Informe o preço fechado" });
    expect(precoDosCampos({ ...PRECO_VAZIO, proposta: arquivo("proposta.pdf", "application/pdf") })).toEqual({ preco: null, erro: "Informe o preço fechado" });
  });

  it("rotuloDoConfirmar: quem escreve valores confirma e fecha o preço; os outros só confirmam", () => {
    expect(rotuloDoConfirmar(true)).toBe("Confirmar e fechar preço");
    expect(rotuloDoConfirmar(false)).toBe("Confirmar");
  });
});

describe("a proposta", () => {
  it("nomeDaProposta: o dc_ do PDF e da imagem; a planilha não é proposta", () => {
    expect(nomeDaProposta("application/pdf")).toMatch(/^dc_[a-f0-9]{16}\.pdf$/);
    expect(nomeDaProposta("image/png")).toMatch(/^dc_[a-f0-9]{16}\.png$/);
    expect(nomeDaProposta(PLANILHA)).toBeNull();
    expect(nomeDaProposta("")).toBeNull();
    expect(caminhoDeValores("BTG", "ced_0123456789abcdef", NOME)).toBe("eventos/BTG/ced_0123456789abcdef/valores/dc_0000000000000001.pdf");
  });

  it("problemaDaProposta: PDF ou imagem, até 10 MB", () => {
    expect(problemaDaProposta(arquivo("proposta.pdf", "application/pdf"))).toBeNull();
    expect(problemaDaProposta(arquivo("produtos.xlsx", PLANILHA))).toBe("A proposta precisa ser PDF ou imagem.");
    expect(problemaDaProposta(arquivo("proposta.pdf", "application/pdf", 10 * 1024 * 1024 + 1))).toBe("A proposta passa de 10 MB.");
  });

  it("subirProposta sobe para valores/ no tipo do arquivo e devolve o dc_ e o nome que a pessoa vê; o PDF sobe como veio", async () => {
    const pdf = arquivo("proposta-demo-cerrado-2027.pdf", "application/pdf");
    const progresso: number[] = [];
    envio.enviar.mockImplementationOnce(async (_alvo, _dados, _metadados, aoProgredir) => aoProgredir?.(1));
    expect(await subirProposta(pdf, ALVO, NOME, (fracao) => progresso.push(fracao))).toEqual({ arquivo: NOME, nome: "proposta-demo-cerrado-2027.pdf" });
    const [alvo, dados, metadados] = envio.enviar.mock.calls[0]!;
    expect(alvo).toEqual({ caminho: "eventos/BTG/ced_0123456789abcdef/valores/dc_0000000000000001.pdf" });
    expect(dados).toBe(pdf);
    expect(metadados).toEqual({ contentType: "application/pdf" });
    expect(progresso).toEqual([1]);
    expect(envio.compactar).toHaveBeenCalledWith(pdf, { manterTipo: true });
  });

  it("recusa antes do Storage se a proposta saneada ultrapassar 10 MiB", async () => {
    const pequena = arquivo("teste.png", "image/png");
    envio.compactar.mockResolvedValueOnce(arquivo("teste.png", "image/png", 10 * 1024 * 1024 + 1));
    await expect(subirProposta(pequena, ALVO, "dc_0000000000000001.png")).rejects.toMatchObject({ code: "invalid-argument", message: "A proposta passa de 10 MB." });
    expect(envio.enviar).not.toHaveBeenCalled();
  });

  it("na nova tentativa, o arquivo que já subiu (storage/unauthorized: a regra não regrava) conta como subido; a outra falha sobe", async () => {
    envio.enviar.mockRejectedValueOnce(Object.assign(new Error("sem permissão"), { code: "storage/unauthorized" }));
    expect(await subirProposta(arquivo("proposta.pdf", "application/pdf"), ALVO, NOME)).toEqual({ arquivo: NOME, nome: "proposta.pdf" });
    envio.enviar.mockRejectedValueOnce(Object.assign(new Error("Sem conexão."), { code: "storage/retry-limit-exceeded" }));
    await expect(subirProposta(arquivo("proposta.pdf", "application/pdf"), ALVO, NOME)).rejects.toThrow("Sem conexão.");
  });

  it("a planilha não sobe", async () => {
    await expect(subirProposta(arquivo("produtos.xlsx", PLANILHA), ALVO, NOME)).rejects.toThrow("A proposta precisa ser PDF ou imagem.");
    expect(envio.enviar).not.toHaveBeenCalled();
  });
});
