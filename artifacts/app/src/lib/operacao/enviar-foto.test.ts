import { beforeEach, describe, expect, it, vi } from "vitest";

import { enviarFoto } from "./enviar-foto";

const { enviar, lerOs, anexar } = vi.hoisted(() => ({ enviar: vi.fn(), lerOs: vi.fn(), anexar: vi.fn() }));
vi.mock("../firebase", () => ({ firebaseStorage: {}, firestore: {} }));
vi.mock("firebase/storage", () => ({ ref: vi.fn() }));
vi.mock("firebase/firestore", () => ({
  doc: (_db: unknown, colecao: string, numero: string) => `${colecao}/${numero}`,
  getDocFromServer: lerOs,
}));
vi.mock("../foto-interna", () => ({ prepararFotoInterna: async (arquivo: File) => arquivo }));
vi.mock("../envio-de-fotos", () => ({ enviarComProgresso: enviar }));
vi.mock("./api", () => ({ chamarOperacao: anexar }));

const numero = "90001-01";
const foto = { arquivo: new File(["foto de teste"], "teste.png", { type: "image/png" }), nome: "ft_0000000000000001.png", instante: "2026-12-01T10:00:00.000Z" };
const contexto = { chave: "foto-de-teste" };
const negado = { code: "storage/unauthorized" };

describe("envio da foto da OS", () => {
  beforeEach(() => vi.resetAllMocks());

  it.each(["aberta", "em_revisao", "revisada", "cancelada"])("explica a recusa do Storage para a OS %s", async (status) => {
    enviar.mockRejectedValue(negado);
    lerOs.mockResolvedValue({ exists: () => true, get: () => status });

    await expect(enviarFoto(numero, foto, contexto)).rejects.toThrow(new Error("A OS precisa estar agendada ou em execução para receber foto"));
    expect(lerOs).toHaveBeenCalledWith(`service_orders/${numero}`);
    expect(anexar).not.toHaveBeenCalled();
  });

  it.each(["agendada", "em_execucao"])("permite repetir o anexo de uma foto já enviada na OS %s", async (status) => {
    enviar.mockRejectedValue(negado);
    lerOs.mockResolvedValue({ exists: () => true, get: () => status });

    await enviarFoto(numero, foto, contexto);
    expect(anexar).toHaveBeenCalledWith("attachPhoto", { idempotency_key: contexto.chave, numero, arquivo: foto.nome, instante: foto.instante });
  });

  it("anexa direto quando o envio funciona", async () => {
    enviar.mockResolvedValue(undefined);
    await enviarFoto(numero, foto, contexto);
    expect(lerOs).not.toHaveBeenCalled();
    expect(anexar).toHaveBeenCalledOnce();
  });

  it("mantém a recusa do Storage quando a OS não existe", async () => {
    enviar.mockRejectedValue(negado);
    lerOs.mockResolvedValue({ exists: () => false });
    await expect(enviarFoto(numero, foto, contexto)).rejects.toBe(negado);
    expect(anexar).not.toHaveBeenCalled();
  });

  it("propaga os demais erros de envio", async () => {
    const erro = { code: "storage/canceled" };
    enviar.mockRejectedValue(erro);
    await expect(enviarFoto(numero, foto, contexto)).rejects.toBe(erro);
    expect(lerOs).not.toHaveBeenCalled();
    expect(anexar).not.toHaveBeenCalled();
  });
});
