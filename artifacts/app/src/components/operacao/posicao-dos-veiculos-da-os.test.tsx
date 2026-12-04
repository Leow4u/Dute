// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PosicaoDosVeiculosDaOs } from "./posicao-dos-veiculos-da-os";

type Documento = { exists: () => boolean; data: () => Record<string, unknown> };
const assinaturas = vi.hoisted(() => new Map<string, { atualizar: (doc: Documento) => void; falhar: (erro: Error) => void }>());
const assinar = vi.hoisted(() => vi.fn((alvo: { path: string }, _opcoes: unknown, atualizar: (doc: Documento) => void, falhar: (erro: Error) => void) => {
  assinaturas.set(alvo.path, { atualizar, falhar });
  return () => assinaturas.delete(alvo.path);
}));

vi.mock("@/lib/firebase", () => ({ firestore: {} }));
vi.mock("firebase/firestore", async (original) => ({
  ...(await original<object>()),
  doc: (_db: unknown, colecao: string, id: string) => ({ type: "document", path: `${colecao}/${id}` }),
  onSnapshot: assinar,
}));

const veiculos = [
  { id: "veiculo-a", placa: "Veículo A", modelo: "Caminhão" },
  { id: "veiculo-b", placa: "Veículo B", modelo: null },
];
const ponto = { latitude: 0.12345, longitude: -0.56789, instante: "2026-01-15T01:15:00.000Z" };
const registro = { veiculo_id: "veiculo-a", fonte: "simulado", posicao: ponto, estado: "em_movimento" };
const caminho = "os_rastreio/10001-01";
let raiz: Root;
let tela: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  assinar.mockClear();
  tela = document.createElement("div");
  document.body.appendChild(tela);
  raiz = createRoot(tela);
});

afterEach(() => {
  act(() => raiz.unmount());
  tela.remove();
  vi.unstubAllGlobals();
  expect(assinaturas.size).toBe(0);
});

function mostrar(numero = "10001-01", frota = veiculos) {
  act(() => raiz.render(<PosicaoDosVeiculosDaOs numero={numero} veiculos={frota} />));
}

function atualizar(dados: Record<string, unknown> | null, path = caminho) {
  const documento = { exists: () => dados !== null, data: () => dados ?? {} };
  act(() => assinaturas.get(path)!.atualizar(documento));
}

describe("rastreamento interno da OS", () => {
  it("ouve um documento e mostra mudanças no ponto e no horário do GPS, em São Paulo", () => {
    mostrar(undefined, [veiculos[0]]);
    expect([...assinaturas.keys()]).toEqual([caminho]);
    expect(tela.querySelector("[data-carregando-na-regiao]")).not.toBeNull();
    atualizar(null);
    expect(tela.textContent).toContain("Ainda sem posição registrada.");
    atualizar({ veiculos: [registro] });
    expect(tela.textContent).toContain("Veículo A · Caminhão");
    expect(tela.textContent).toContain("Simulado");
    expect(tela.textContent).toContain("Em movimento");
    expect(tela.textContent).toContain("0.12345, -0.56789");
    expect(tela.querySelector("time")?.textContent).toMatch(/14\/01\/2026.*22:15/);
    const instante = "2026-01-15T02:00:00.000Z";
    atualizar({ veiculos: [{ ...registro, estado: "parado", fonte: "infleet", posicao: { ...ponto, longitude: 0, instante } }] });
    expect(tela.querySelector("time")?.dateTime).toBe(instante);
    expect(tela.textContent).toContain("Parado");
    expect(tela.textContent).toContain("0.12345, 0.00000");
    expect(tela.textContent).not.toContain("Simulado");
    expect(assinar).toHaveBeenCalledTimes(1);
    expect(tela.querySelector("button")).toBeNull();
  });

  it("selecionar outro veículo não refaz a consulta nem mostra o ponto do anterior", () => {
    mostrar();
    atualizar({ veiculos: [registro, { ...registro, veiculo_id: "veiculo-b", fonte: "infleet", estado: "indisponivel", posicao: null }] });
    const select = tela.querySelector("select")!;
    act(() => {
      select.value = "veiculo-b";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(tela.textContent).toContain("Indisponível");
    expect(tela.textContent).not.toContain("Simulado");
    expect(tela.querySelector("time")).toBeNull();
    expect(assinar).toHaveBeenCalledTimes(1);
  });

  it("descarta o ponto e encerra a assinatura na troca de OS, inclusive se o veículo continua o mesmo", () => {
    mostrar();
    atualizar({ veiculos: [registro] });
    mostrar("10002-01");
    expect([...assinaturas.keys()]).toEqual(["os_rastreio/10002-01"]);
    expect(tela.querySelector("time")).toBeNull();
    atualizar({ veiculos: [{ ...registro, posicao: { ...ponto, latitude: 91 } }] }, "os_rastreio/10002-01");
    expect(tela.textContent).toContain("Ainda sem posição registrada.");
    expect(tela.querySelector("time")).toBeNull();
  });

  it("sem vínculo não escuta e perde a posição assim que o vínculo sai", () => {
    mostrar(undefined, []);
    expect(assinar).not.toHaveBeenCalled();
    expect(tela.textContent).toContain("Nenhum veículo vinculado");
    mostrar(undefined, [{ id: "veiculo-a", placa: "veiculo-a", modelo: null }]);
    atualizar({ veiculos: [registro] });
    expect(tela.textContent).toContain("Veículo 1");
    mostrar(undefined, []);
    expect(assinaturas.size).toBe(0);
    expect(tela.querySelector("time")).toBeNull();
  });

  it("uma falha do listener remove o último ponto", () => {
    mostrar();
    atualizar({ veiculos: [registro] });
    act(() => assinaturas.get(caminho)!.falhar(Object.assign(new Error(), { code: "permission-denied" })));
    expect(tela.textContent).toContain("Não foi possível carregar a posição.");
    expect(tela.querySelector("time")).toBeNull();
  });
});
