import { describe, expect, it, vi } from "vitest";

const chamada = vi.hoisted(() => vi.fn(async (_dados: Record<string, unknown>) => ({ data: { id: "ced_0123456789abcdef", edicao: 4, created: false } })));
const nome = vi.hoisted(() => ({ atual: "" }));
vi.mock("firebase/functions", () => ({
  httpsCallable: (_functions: unknown, callable: string) => {
    nome.atual = callable;
    return chamada;
  },
}));
vi.mock("../firebase", () => ({ firebaseApp: {} }));
vi.mock("../firebase-functions", () => ({ functionsDoApp: () => ({}) }));

import { detalheDaRecusa } from "./erro-da-callable";
import {
  CALLABLES_DOS_EVENTOS,
  adotarPedido,
  anexarDocumento,
  anexarFoto,
  arquivarEvento,
  cancelarEdicao,
  confirmarEdicao,
  enviarEdicao,
  fecharEdicao,
  fecharPreco,
  listarAgendamentosDoEstoque,
  preverReserva,
  receberRetorno,
  registrarMomento,
  retirarFoto,
  salvarEdicao,
  salvarEquipe,
  tirarDocumento,
} from "./eventos";

/**
 * As chamadas dos Eventos (eventos, parte 2): uma por callable do WMS.
 * Nenhum campo vazio vai: o SDK do Firebase manda o `undefined` como `null`,
 * e o servidor recusa `null` no campo só opcional (o defeito de 11 e
 * 12/11/2026 na separação). O `null` de propósito vai.
 */

const EDICAO = "ced_0123456789abcdef";

it("adota a solicitação na edição com a chave da tentativa", async () => {
  const entrada = { edition_id: EDICAO, request_id: "creq_necton", idempotency_key: "adocao-001" };
  await adotarPedido(entrada);
  expect(nome.atual).toBe("adoptOrderIntoEdition");
  expect(enviado()).toEqual(entrada);
  expect(CALLABLES_DOS_EVENTOS).toContain("adoptOrderIntoEdition");
});

function enviado(): Record<string, unknown> {
  const dados = chamada.mock.lastCall?.[0];
  if (!dados) throw new Error("Nada foi enviado.");
  return dados;
}

describe("salvarEdicao", () => {
  it("chama saveEventEdition com o patch sem campo vazio: o endereço indefinido não vai", async () => {
    const resposta = await salvarEdicao({
      id: EDICAO,
      expected_edicao: 3,
      patch: {
        onde: { local: "Hotel Unique", endereco: undefined, contato: { nome: "Cristiane", telefone: undefined } },
        cronograma: [{ tipo: "evento", data: "2027-01-28", hora: "08:00", ate: null, observacao: undefined }],
      },
    });
    expect(nome.atual).toBe("saveEventEdition");
    expect(enviado()).toEqual({
      id: EDICAO,
      expected_edicao: 3,
      patch: {
        onde: { local: "Hotel Unique", contato: { nome: "Cristiane" } },
        cronograma: [{ tipo: "evento", data: "2027-01-28", hora: "08:00", ate: null }],
      },
    });
    expect(Object.keys((enviado().patch as { onde: object }).onde)).toEqual(["local", "contato"]);
    expect(resposta.edicao).toBe(4);
  });

  it("a criação vai com a chave e o nome, sem o patch que não veio", async () => {
    await salvarEdicao({ idempotency_key: "edicao-0001", name: "B2B Conference Necton", event_id: undefined });
    expect(nome.atual).toBe("saveEventEdition");
    expect(enviado()).toEqual({ idempotency_key: "edicao-0001", name: "B2B Conference Necton" });
  });

  it("a recusa leva a frase do servidor, o código da callable e o motivo", async () => {
    chamada.mockRejectedValueOnce(
      Object.assign(new Error("A edição mudou em outra aba"), { code: "functions/failed-precondition", details: { code: "EDICAO_MUDOU" } }),
    );
    const erro = await salvarEdicao({ id: EDICAO, expected_edicao: 3, patch: { observacoes: "Segunda aba" } }).catch((falha: unknown) => falha);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toBe("A edição mudou em outra aba");
    expect((erro as { code?: string }).code).toBe("failed-precondition");
    expect(detalheDaRecusa(erro)).toBe("EDICAO_MUDOU");
  });
});

describe("os arquivos da edição (eventos, parte 3)", () => {
  it("anexarFoto chama attachEventPhoto sem a legenda nem o instante que não vieram", async () => {
    await anexarFoto({
      edition_id: EDICAO,
      arquivo: "ft_0123456789abcdef.jpg",
      momento_id: "mo_0a1b2c3d",
      legenda: undefined,
      instante: undefined,
      idempotency_key: "foto-0001",
    });
    expect(nome.atual).toBe("attachEventPhoto");
    expect(enviado()).toEqual({ edition_id: EDICAO, arquivo: "ft_0123456789abcdef.jpg", momento_id: "mo_0a1b2c3d", idempotency_key: "foto-0001" });
  });

  it("anexarDocumento chama attachEventDocument com o nome e sem o momento que não veio", async () => {
    await anexarDocumento({ edition_id: EDICAO, arquivo: "an_0123456789abcdef.pdf", nome: "layout-necton.pdf", momento_id: undefined, idempotency_key: "anexo-0001" });
    expect(nome.atual).toBe("attachEventDocument");
    expect(enviado()).toEqual({ edition_id: EDICAO, arquivo: "an_0123456789abcdef.pdf", nome: "layout-necton.pdf", idempotency_key: "anexo-0001" });
  });

  it("retirarFoto chama removeEventPhoto com a edição, a foto e a chave", async () => {
    await retirarFoto({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0001" });
    expect(nome.atual).toBe("removeEventPhoto");
    expect(enviado()).toEqual({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0001" });
  });

  it("tirarDocumento chama removeEventDocument com o id do documento", async () => {
    await tirarDocumento({ edition_id: EDICAO, documento_id: "an_0123456789abcdef", idempotency_key: "tirar-0001", customer_code: undefined });
    expect(nome.atual).toBe("removeEventDocument");
    expect(enviado()).toEqual({ edition_id: EDICAO, documento_id: "an_0123456789abcdef", idempotency_key: "tirar-0001" });
  });
});

describe("a confirmação da edição (eventos, parte 7)", () => {
  it("confirmarEdicao chama confirmEventEdition com o separar até null de propósito e sem campo vazio; a recusa vira o erro da callable", async () => {
    await confirmarEdicao({ id: "ced_1", expected_edicao: 3, separar_ate: null, idempotency_key: "k-1" });
    expect(nome.atual).toBe("confirmEventEdition");
    expect(enviado()).toEqual({ id: "ced_1", expected_edicao: 3, separar_ate: null, idempotency_key: "k-1" });
    expect(Object.values(enviado())).not.toContain(undefined);

    await confirmarEdicao({ id: "ced_1", expected_edicao: 3, separar_ate: undefined, idempotency_key: "k-2" });
    expect(nome.atual).toBe("confirmEventEdition");
    expect(enviado()).toEqual({ id: "ced_1", expected_edicao: 3, idempotency_key: "k-2" });
    expect(Object.keys(enviado())).not.toContain("separar_ate");

    chamada.mockRejectedValueOnce(Object.assign(new Error("A edição não está enviada."), { code: "functions/failed-precondition" }));
    const erro = await confirmarEdicao({ id: "ced_1", expected_edicao: 3, separar_ate: "2027-01-27", idempotency_key: "k-3" }).catch((falha: unknown) => falha);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toBe("A edição não está enviada.");
    expect((erro as { code?: string }).code).toBe("failed-precondition");
    expect(detalheDaRecusa(erro)).toBe("");

    expect(CALLABLES_DOS_EVENTOS).toContain("confirmEventEdition");
  });
});

describe("o registro dos momentos e a equipe (eventos, parte 8)", () => {
  it("registrarMomento chama registerEventMoment com a entrega sem o campo vazio", async () => {
    await registrarMomento({
      edition_id: EDICAO,
      momento_id: "mo_0a1b2c3d",
      entrega: { quem_levou: "Rafael", placa: "DUTE-001", quem_recebeu: undefined },
      idempotency_key: "registro-0001",
    });
    expect(nome.atual).toBe("registerEventMoment");
    expect(enviado()).toEqual({ edition_id: EDICAO, momento_id: "mo_0a1b2c3d", entrega: { quem_levou: "Rafael", placa: "DUTE-001" }, idempotency_key: "registro-0001" });
    expect(Object.keys(enviado().entrega as object)).not.toContain("quem_recebeu");
    expect(CALLABLES_DOS_EVENTOS).toContain("registerEventMoment");
  });

  it("salvarEquipe chama saveEventEditionTeam e mantém o null de propósito", async () => {
    await salvarEquipe({
      edition_id: EDICAO,
      expected_edicao: 5,
      equipe: { estoquistas: "Rafael e Bruno", do_cliente: "Cristiane", veiculo: null, contato_no_local: "Marina" },
    });
    expect(nome.atual).toBe("saveEventEditionTeam");
    expect(enviado()).toEqual({
      edition_id: EDICAO,
      expected_edicao: 5,
      equipe: { estoquistas: "Rafael e Bruno", do_cliente: "Cristiane", veiculo: null, contato_no_local: "Marina" },
    });
    expect(CALLABLES_DOS_EVENTOS).toContain("saveEventEditionTeam");
  });
});

describe("o retorno ao estoque (eventos, parte 9)", () => {
  it("receberRetorno chama receiveEventReturn sem campo vazio: a observação indefinida da linha e a coleta que não veio não vão", async () => {
    await receberRetorno({
      edition_id: EDICAO,
      chegou_em: "2027-01-30T12:30:00.000Z",
      itens: [
        { sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2, observacao: undefined },
        { sku_code: "BTG-000102", client_item_code: null, voltou: 699, avariadas: 1, observacao: "alça quebrada" },
      ],
      coleta: undefined,
      observacao: undefined,
      idempotency_key: "retorno-0001",
    });
    expect(nome.atual).toBe("receiveEventReturn");
    expect(enviado()).toEqual({
      edition_id: EDICAO,
      chegou_em: "2027-01-30T12:30:00.000Z",
      itens: [
        { sku_code: "BTG-000101", client_item_code: "A.01.0809.002", voltou: 996, avariadas: 2 },
        { sku_code: "BTG-000102", client_item_code: null, voltou: 699, avariadas: 1, observacao: "alça quebrada" },
      ],
      idempotency_key: "retorno-0001",
    });
    expect(Object.keys((enviado().itens as object[])[0]!)).not.toContain("observacao");
    expect(Object.keys(enviado())).not.toContain("coleta");
    expect(CALLABLES_DOS_EVENTOS).toContain("receiveEventReturn");
  });
});

describe("o preço e o fechamento da edição (eventos, parte 10)", () => {
  it("fecharPreco chama setEventEditionPrice sem a chave proposta quando ela não veio; fecharEdicao chama closeEventEdition", async () => {
    await fecharPreco({ edition_id: EDICAO, fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem", proposta: undefined, idempotency_key: "preco-0001" });
    expect(nome.atual).toBe("setEventEditionPrice");
    expect(enviado()).toEqual({ edition_id: EDICAO, fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem", idempotency_key: "preco-0001" });
    expect(Object.keys(enviado())).not.toContain("proposta");

    await fecharPreco({ edition_id: EDICAO, fechado_cents: 1_020_000, proposta: { arquivo: "dc_0123456789abcdef.pdf", nome: "proposta-revista.pdf" }, idempotency_key: "preco-0002" });
    expect(enviado()).toEqual({
      edition_id: EDICAO,
      fechado_cents: 1_020_000,
      proposta: { arquivo: "dc_0123456789abcdef.pdf", nome: "proposta-revista.pdf" },
      idempotency_key: "preco-0002",
    });

    await fecharEdicao({ edition_id: EDICAO, idempotency_key: "fechar-0001" });
    expect(nome.atual).toBe("closeEventEdition");
    expect(enviado()).toEqual({ edition_id: EDICAO, idempotency_key: "fechar-0001" });
    expect(CALLABLES_DOS_EVENTOS).toContain("setEventEditionPrice");
    expect(CALLABLES_DOS_EVENTOS).toContain("closeEventEdition");
  });

  it("confirmarEdicao leva o preço de quem escreve valores, sem os campos vazios dele", async () => {
    await confirmarEdicao({
      id: "ced_1",
      expected_edicao: 3,
      separar_ate: null,
      preco: { fechado_cents: 980000, fechado_observacao: undefined, proposta: undefined },
      idempotency_key: "k-4",
    });
    expect(nome.atual).toBe("confirmEventEdition");
    expect(enviado()).toEqual({ id: "ced_1", expected_edicao: 3, separar_ate: null, preco: { fechado_cents: 980000 }, idempotency_key: "k-4" });
    // O toEqual não vê a chave com undefined: o que conta é a chave que não vai.
    expect(Object.keys(enviado().preco as object)).toEqual(["fechado_cents"]);
  });
});

describe("as chamadas correspondem às callables da lista", () => {
  it("cada wrapper chama a callable do mesmo nome, e a lista não tem outra", async () => {
    const chamadas: Record<(typeof CALLABLES_DOS_EVENTOS)[number], () => Promise<unknown>> = {
      saveEventEdition: () => salvarEdicao({ id: EDICAO, expected_edicao: 1, patch: {} }),
      sendEventEdition: () => enviarEdicao({ id: EDICAO, expected_edicao: 4, idempotency_key: "enviar-0001" }),
      cancelEventEdition: () => cancelarEdicao({ id: EDICAO, idempotency_key: "cancelar-0001", motivo: undefined }),
      attachEventDocument: () => anexarDocumento({ edition_id: EDICAO, arquivo: "dc_0123456789abcdef.xlsx", nome: "planilha.xlsx", idempotency_key: "anexo-0002" }),
      removeEventDocument: () => tirarDocumento({ edition_id: EDICAO, documento_id: "dc_0123456789abcdef", idempotency_key: "tirar-0002" }),
      attachEventPhoto: () => anexarFoto({ edition_id: EDICAO, arquivo: "ft_0123456789abcdef.webp", momento_id: "mo_0a1b2c3d", idempotency_key: "foto-0002" }),
      removeEventPhoto: () => retirarFoto({ edition_id: EDICAO, foto_id: "ft_0123456789abcdef", idempotency_key: "retirar-foto-0002" }),
      previewEventReservation: () => preverReserva({ edition_id: EDICAO, customer_code: "CLIENTE-TESTE" }),
      listScheduledStockEvents: () => listarAgendamentosDoEstoque({ customer_code: "CLIENTE-TESTE", stock_id: "store" }),
      confirmEventEdition: () => confirmarEdicao({ id: EDICAO, expected_edicao: 3, separar_ate: null, idempotency_key: "confirmar-0001" }),
      registerEventMoment: () => registrarMomento({ edition_id: EDICAO, momento_id: "mo_0a1b2c3d", inicio: "2027-01-28T10:05:00-03:00", idempotency_key: "registro-0002" }),
      saveEventEditionTeam: () => salvarEquipe({ edition_id: EDICAO, expected_edicao: 5, observacoes_dutelog: "Levar a escada" }),
      receiveEventReturn: () =>
        receberRetorno({ edition_id: EDICAO, chegou_em: "2027-01-30T12:30:00.000Z", itens: [], coleta: { voltou: 280 }, idempotency_key: "retorno-0002" }),
      setEventEditionPrice: () => fecharPreco({ edition_id: EDICAO, fechado_cents: 980000, idempotency_key: "preco-0003" }),
      closeEventEdition: () => fecharEdicao({ edition_id: EDICAO, idempotency_key: "fechar-0002" }),
      adoptOrderIntoEdition: () => adotarPedido({ edition_id: EDICAO, request_id: "creq_necton", idempotency_key: "adota-0002" }),
      archiveClientEvent: () => arquivarEvento({ event_id: "cve_fedcba9876543210", idempotency_key: "arquivar-0001" }),
    };
    expect(Object.keys(chamadas).sort()).toEqual([...CALLABLES_DOS_EVENTOS].sort());
    expect(CALLABLES_DOS_EVENTOS).toHaveLength(17);
    for (const [callable, chamar] of Object.entries(chamadas)) {
      await chamar();
      expect(nome.atual).toBe(callable);
    }
    expect(enviado()).toEqual({ event_id: "cve_fedcba9876543210", idempotency_key: "arquivar-0001" });
  });

  it("o cancelamento sem motivo vai sem a chave", async () => {
    await cancelarEdicao({ id: EDICAO, idempotency_key: "cancelar-0002", motivo: undefined, customer_code: undefined });
    expect(nome.atual).toBe("cancelEventEdition");
    expect(enviado()).toEqual({ id: EDICAO, idempotency_key: "cancelar-0002" });
  });
});
