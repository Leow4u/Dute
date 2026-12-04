import { Timestamp } from "firebase/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * As edições enviadas no "Precisa de você" do Início da Armazenagem (eventos,
 * parte 7): `edicoesEnviadas` lê "Para confirmar" pelo `lerDocsDoServidor` do
 * `lib/cloud-api.ts` e cada documento pela `edicaoDaLeitura`. O Início recebe
 * o `status` (sem ele, o filtro do item tiraria as enviadas), e sem rede a
 * leitura que só achou o cache é a falta de conexão, nunca "nenhum evento
 * para confirmar". Dados sintéticos; o Firestore é de mentira.
 */

const { lerDocs } = vi.hoisted(() => ({ lerDocs: vi.fn() }));

vi.mock("../firebase", () => ({ firebaseAuth: null, firestore: {} }));
vi.mock("../functions-api", () => ({ callFunctionsApi: vi.fn(async () => null) }));
vi.mock("firebase/firestore", async (importOriginal) => {
  const original = await importOriginal<typeof import("firebase/firestore")>();
  return {
    ...original,
    collection: vi.fn((_store: unknown, ...caminho: string[]) => ({ caminho })),
    query: vi.fn((alvo: unknown) => alvo),
    where: () => ({}),
    orderBy: () => ({}),
    limit: () => ({}),
    getDocs: lerDocs,
  };
});

import { SemConexao } from "../conexao";
import { edicoesEnviadas } from "./agenda";

let semRede = false;

beforeEach(() => {
  semRede = false;
  vi.stubGlobal("navigator", {
    get onLine() {
      return !semRede;
    },
  });
  lerDocs.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("as edições enviadas do Início", () => {
  it("edicoesEnviadas lê cada documento pela edicaoDaLeitura: o Início recebe o status, e o documento sem status sai", async () => {
    lerDocs.mockResolvedValue({
      docs: [
        { id: "ced_1", data: () => ({ customer_code: "BTG Pactual", event_id: "cev_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", status: "enviado", edicao: 3, updated_at: Timestamp.fromDate(new Date("2026-11-20T12:00:00Z")) }) },
        { id: "ced_x", data: () => ({ customer_code: "BTG Pactual", event_name: "Sem status", label: "2027" }) },
      ],
      metadata: { fromCache: false },
    });
    expect(await edicoesEnviadas()).toEqual([{ id: "ced_1", event_name: "B2B Conference DEMO-Banco Cerrado", label: "2027", customer_code: "BTG Pactual", status: "enviado" }]);
    expect(lerDocs).toHaveBeenCalledTimes(1);
  });

  it("sem rede, a leitura que só achou o cache é a falta de conexão, e nunca a lista vazia", async () => {
    semRede = true;
    lerDocs.mockResolvedValue({ docs: [], metadata: { fromCache: true } });
    await expect(edicoesEnviadas()).rejects.toBeInstanceOf(SemConexao);
  });
});
