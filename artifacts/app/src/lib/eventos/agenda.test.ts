import { PAPEIS_DO_WMS } from "@workspace/dominio";
import { describe, expect, it } from "vitest";

import {
  CONVENCAO_CONFIRMADA,
  ENCONTRO_RETORNADO,
  FEIRA_EM_RASCUNHO,
  HOJE_DA_AGENDA,
  NECTON_ENVIADA_COM_PEDIDO,
  WORKSHOP_NO_EVENTO,
  pedidoDaEdicao,
} from "@/test/eventos-agenda";
import { PRECO, retornada } from "@/test/eventos-ficha";
import { itensDeTeste } from "@/test/eventos-lista";
import { edicao, feito, momento } from "@/test/eventos-necton";

import {
  CONFIRMA_EDICAO_ROLES,
  diaCurto,
  filtrarLinhas,
  linhaDaAgenda,
  momentosDaLinha,
  podeConfirmar,
  prazoDaLinha,
  resumoDaLinha,
  rotuloDaFichaNaAgenda,
} from "./agenda";
import type { EdicaoView, MomentoView } from "./tipos";

/** O R$ de formatarReais (lib/dominio) vem com espaço que não quebra. */
const reais = (texto: string) => texto.replace(/R\$ /g, "R$\u00a0");

/**
 * A agenda dos eventos da Armazenagem (docs/mockups/EventosWmsLista.dc.html;
 * eventos, parte 7): a linha de cada edição, de todos os clientes, com as
 * datas, os momentos, o resumo, o prazo e o que a coordenação confirma. As
 * regras puras; a tela fica em pages/eventos-view.test.tsx. Dados
 * sintéticos (src/test/eventos-agenda.ts).
 */

/** O cronograma com o previsto de um tipo trocado (a cópia: o dado continua com a hora em todos). */
function comPrevisto(view: EdicaoView, tipo: MomentoView["tipo"], previsto: Partial<MomentoView["previsto"]>): EdicaoView {
  return {
    ...view,
    cronograma: view.cronograma.map((item) => (item.tipo === tipo ? { ...item, previsto: { ...item.previsto, ...previsto } } : item)),
  };
}

describe("a linha da agenda: os momentos", () => {
  it("inclui cada etapa personalizada na ordem cadastrada", () => {
    const cronograma = [
      momento("outro", { data: "2027-01-28", hora: "08:00" }, { rotulo: "Credenciamento" }),
      momento("evento", { data: "2027-01-28", hora: "10:00" }),
      momento("outro", { data: "2027-01-28", hora: "14:00" }, { rotulo: "Oficina" }),
    ];
    expect(momentosDaLinha(edicao({ cronograma }))).toBe("Credenciamento 28/01 08:00 · Evento 28/01 10:00 · Oficina 28/01 14:00");
  });

  it("nos cinco status da prancha: a montagem e a desmontagem previstas, o evento que começou e o retorno", () => {
    expect(momentosDaLinha(NECTON_ENVIADA_COM_PEDIDO)).toBe("Montagem 28/01 10:00 · Desmontagem 29/01 20:00");
    expect(momentosDaLinha(CONVENCAO_CONFIRMADA)).toBe("Montagem 11/03 14:00");
    expect(momentosDaLinha(FEIRA_EM_RASCUNHO)).toBe("Montagem 13/05 08:00");
    expect(momentosDaLinha(WORKSHOP_NO_EVENTO)).toBe("Evento começou 25/11 08:00");
    expect(momentosDaLinha(ENCONTRO_RETORNADO)).toBe("Retornou 19/11 10:20");
  });

  it("o previsto sem hora mostra só o dia; sem a montagem e a desmontagem, o evento", () => {
    expect(momentosDaLinha(comPrevisto(NECTON_ENVIADA_COM_PEDIDO, "montagem", { hora: null }))).toBe("Montagem 28/01 · Desmontagem 29/01 20:00");
    const soOEvento = edicao({ status: "enviado", cronograma: [momento("evento", { data: "2027-01-28", hora: "10:00" })] });
    expect(momentosDaLinha(soOEvento)).toBe("Evento 28/01 10:00");
    expect(momentosDaLinha(comPrevisto(soOEvento, "evento", { hora: null }))).toBe("Evento 28/01");
    expect(momentosDaLinha(edicao({ status: "enviado" }))).toBe("");
  });

  it("no evento sem o começo do evento registrado: a entrega do pedido no local", () => {
    const entregue = edicao({
      status: "no_evento",
      cronograma: [
        momento("entrega_no_local", { data: "2027-01-28", hora: "08:30" }, { feito: { ...feito("2027-01-28T10:10:00.000Z"), origem: "pedido" } }),
        momento("evento", { data: "2027-01-29", hora: "08:00" }),
      ],
    });
    expect(momentosDaLinha(entregue)).toBe("Entregue no local 28/01 07:10");
  });
});

describe("a linha da agenda: o resumo", () => {
  it("nos cinco status da prancha", () => {
    // A enviada tem a solicitação, ainda sem o pedido: o número é o dela.
    expect(NECTON_ENVIADA_COM_PEDIDO.pedido?.order_number).toBeNull();
    expect(resumoDaLinha(NECTON_ENVIADA_COM_PEDIDO)).toBe("PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190");
    expect(resumoDaLinha(CONVENCAO_CONFIRMADA)).toBe("PED-0009 · 14 itens · 38 peças");
    expect(resumoDaLinha(FEIRA_EM_RASCUNHO)).toBe("Edição 2027 · 18 itens · ainda sem envio");
    expect(resumoDaLinha(WORKSHOP_NO_EVENTO)).toBe("9 itens · 22 peças · 4 fotos");
    expect(resumoDaLinha(ENCONTRO_RETORNADO)).toBe("7 itens · voltaram 7");
  });

  it("o preço fechado no fim do resumo de Próximos e de Para fechar, só de quem lê valores (parte 10)", () => {
    const preco = { ...PRECO, fechado_cents: 620_000 };
    expect(resumoDaLinha(CONVENCAO_CONFIRMADA, preco)).toBe(reais("PED-0009 · 14 itens · 38 peças · R$ 6.200,00"));
    expect(resumoDaLinha({ ...CONVENCAO_CONFIRMADA, status: "separado" }, preco)).toBe(reais("PED-0009 · 14 itens · 38 peças · R$ 6.200,00"));
    expect(resumoDaLinha(ENCONTRO_RETORNADO, preco)).toBe(reais("7 itens · voltaram 7 · R$ 6.200,00"));
    expect(linhaDaAgenda(CONVENCAO_CONFIRMADA, "Itaú", HOJE_DA_AGENDA, preco).resumo).toBe(reais("PED-0009 · 14 itens · 38 peças · R$ 6.200,00"));
    // Sem o preço fechado, e para quem não lê valores, o resumo de sempre.
    expect(resumoDaLinha(CONVENCAO_CONFIRMADA, { ...preco, fechado_cents: null })).toBe("PED-0009 · 14 itens · 38 peças");
    expect(resumoDaLinha(CONVENCAO_CONFIRMADA, null)).toBe("PED-0009 · 14 itens · 38 peças");
    expect(linhaDaAgenda(CONVENCAO_CONFIRMADA, "Itaú", HOJE_DA_AGENDA).resumo).toBe("PED-0009 · 14 itens · 38 peças");
    // Para confirmar e Em andamento ficam como a prancha, sem o preço.
    expect(resumoDaLinha(NECTON_ENVIADA_COM_PEDIDO, preco)).toBe("PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190");
    expect(resumoDaLinha(WORKSHOP_NO_EVENTO, preco)).toBe("9 itens · 22 peças · 4 fotos");
  });

  it("o rascunho sem label, a enviada sem número e a que só tem coleta", () => {
    expect(resumoDaLinha({ ...FEIRA_EM_RASCUNHO, label: null })).toBe("18 itens · ainda sem envio");
    expect(resumoDaLinha({ ...NECTON_ENVIADA_COM_PEDIDO, pedido: null })).toBe("sem pedido · 100 itens · 2.000 peças · coleta no cliente 2.190");
    const soColeta = edicao({ status: "enviado", coleta: { onde: null, quantidade: 300, voltou: null, distribuidos: null } });
    expect(resumoDaLinha(soColeta)).toBe("sem pedido · coleta no cliente 300");
    expect(resumoDaLinha({ ...WORKSHOP_NO_EVENTO, fotos: [] })).toBe("9 itens · 22 peças");
  });

  it("a retornada com uma peça de volta diz 'voltou 1', no singular; com mais, 'voltaram'", () => {
    expect(resumoDaLinha({ ...ENCONTRO_RETORNADO, itens: itensDeTeste(1, 1, 1) })).toBe("1 item · voltou 1");
    // O verbo segue as peças que voltaram, não os itens.
    expect(resumoDaLinha({ ...ENCONTRO_RETORNADO, itens: itensDeTeste(2, 2, 1) })).toBe("2 itens · voltou 1");
    expect(resumoDaLinha({ ...ENCONTRO_RETORNADO, itens: itensDeTeste(2, 2, 2) })).toBe("2 itens · voltaram 2");
  });
});

describe("a linha da agenda: o prazo", () => {
  it("o dia curto, com o dia da semana na inicial maiúscula e sem o ponto", () => {
    expect(diaCurto("2027-01-26")).toBe("Ter 26/01");
    expect(diaCurto("2027-03-08")).toBe("Seg 08/03");
    expect(diaCurto("2027-01-27")).toBe("Qua 27/01");
    expect(diaCurto("2027-05-15")).toBe("Sáb 15/05");
  });

  it("a confirmada e a separada: o separar até gravado", () => {
    const confirmada = { ...CONVENCAO_CONFIRMADA, separar_ate: "2027-01-26" };
    expect(prazoDaLinha(confirmada, HOJE_DA_AGENDA)).toBe("Separar até Ter 26/01");
    expect(prazoDaLinha(CONVENCAO_CONFIRMADA, HOJE_DA_AGENDA)).toBe("Separar até Seg 08/03");
    expect(prazoDaLinha({ ...CONVENCAO_CONFIRMADA, status: "separado" }, HOJE_DA_AGENDA)).toBe("Separar até Seg 08/03");
    expect(prazoDaLinha({ ...CONVENCAO_CONFIRMADA, separar_ate: null }, HOJE_DA_AGENDA)).toBeNull();
  });

  it("a enviada: a proposta da confirmação, a véspera da entrega no local; sem proposta, nada", () => {
    expect(prazoDaLinha(NECTON_ENVIADA_COM_PEDIDO, HOJE_DA_AGENDA)).toBe("Separar até Qua 27/01");
    expect(prazoDaLinha(edicao({ status: "enviado" }), HOJE_DA_AGENDA)).toBeNull();
  });

  it("no evento: a desmontagem de hoje ou do dia; sem a hora prevista, só o dia", () => {
    expect(prazoDaLinha(WORKSHOP_NO_EVENTO, HOJE_DA_AGENDA)).toBe("Desmontagem hoje 18:00");
    expect(prazoDaLinha(WORKSHOP_NO_EVENTO, "2026-11-24")).toBe("Desmontagem 25/11 18:00");
    const semHora = edicao({ status: "no_evento", cronograma: [momento("evento", { data: "2027-01-28", hora: "10:00" }), momento("desmontagem", { data: "2027-01-29" })] });
    expect(prazoDaLinha(semHora, "2027-01-29")).toBe("Desmontagem hoje");
    expect(prazoDaLinha(semHora, "2027-01-28")).toBe("Desmontagem 29/01");
    expect(prazoDaLinha(edicao({ status: "no_evento", cronograma: [momento("evento", { data: "2027-01-28" })] }), "2027-01-28")).toBeNull();
  });

  it("o rascunho, a fechada e a cancelada não têm prazo", () => {
    expect(prazoDaLinha(FEIRA_EM_RASCUNHO, HOJE_DA_AGENDA)).toBeNull();
    expect(prazoDaLinha({ ...CONVENCAO_CONFIRMADA, status: "fechado" }, HOJE_DA_AGENDA, null)).toBeNull();
    expect(prazoDaLinha({ ...CONVENCAO_CONFIRMADA, status: "cancelado" }, HOJE_DA_AGENDA, null)).toBeNull();
  });

  it("a retornada: o que falta para fechar, pela conta da ficha (parte 10); o preço só de quem lê valores", () => {
    expect(prazoDaLinha(retornada(), HOJE_DA_AGENDA, { ...PRECO, fechado_cents: null })).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(prazoDaLinha(retornada(), HOJE_DA_AGENDA)).toBe("Faltam as fotos do retorno");
    expect(prazoDaLinha(retornada({ fotoDoRetorno: true }), HOJE_DA_AGENDA, PRECO)).toBeNull();
    expect(prazoDaLinha(ENCONTRO_RETORNADO, HOJE_DA_AGENDA)).toBe("Faltam as fotos do retorno");
    expect(prazoDaLinha(ENCONTRO_RETORNADO, HOJE_DA_AGENDA, null)).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(linhaDaAgenda(ENCONTRO_RETORNADO, "BTG Pactual", HOJE_DA_AGENDA, null).prazo).toBe("Faltam o preço fechado e as fotos do retorno");
    expect(linhaDaAgenda(ENCONTRO_RETORNADO, "BTG Pactual", HOJE_DA_AGENDA).prazo).toBe("Faltam as fotos do retorno");
  });
});

describe("a linha da agenda inteira", () => {
  it("a enviada com a solicitação: o pedido é a solicitação, ainda sem o pedido aprovado; o separar até proposto", () => {
    expect(linhaDaAgenda(NECTON_ENVIADA_COM_PEDIDO, "Cliente da Necton", HOJE_DA_AGENDA)).toEqual({
      id: NECTON_ENVIADA_COM_PEDIDO.id,
      evento: "B2B Conference Necton",
      label: "2027",
      cliente: "Cliente da Necton",
      codigoDoCliente: NECTON_ENVIADA_COM_PEDIDO.customer_code,
      local: "Hotel Unique",
      datas: "28 e 29/01/2027",
      momentos: "Montagem 28/01 10:00 · Desmontagem 29/01 20:00",
      status: "enviado",
      selo: "Enviado",
      resumo: "PED-0007 · 100 itens · 2.000 peças · coleta no cliente 2.190",
      prazo: "Separar até Qua 27/01",
      pedidoId: "creq_0000000000000007",
      href: "/eventos/edicao?id=ced_0123456789abcdef",
      expectedEdicao: 3,
      separarAtePadrao: "2027-01-27",
    });
  });

  it("a enviada só com a coleta, sem solicitação nem local: os dois pedidos em null, a véspera do evento e o código do cliente sem o nome", () => {
    const soColeta = edicao({
      id: "ced_00000000000000ab",
      customer_code: "BTG",
      event_name: "Coleta de brindes",
      status: "enviado",
      edicao: 2,
      coleta: { onde: null, quantidade: 300, voltou: null, distribuidos: null },
      cronograma: [momento("coleta_no_cliente", { data: "2027-01-27", hora: "07:00" }), momento("evento", { data: "2027-01-28", hora: "09:00" })],
    });
    const linha = linhaDaAgenda(soColeta, "", HOJE_DA_AGENDA);
    expect(linha).toMatchObject({ cliente: "BTG", local: null, label: null, pedidoId: null, href: "/eventos/edicao?id=ced_00000000000000ab", separarAtePadrao: "2027-01-27", prazo: "Separar até Qua 27/01" });
  });

  it("a confirmada: o pedido aprovado; o rascunho é do cliente", () => {
    const confirmada = linhaDaAgenda(CONVENCAO_CONFIRMADA, "Itaú", HOJE_DA_AGENDA);
    expect(confirmada).toMatchObject({ cliente: "Itaú", local: "Centro de convenções Rebouças", datas: "11 e 12/03/2027", selo: "Confirmado", pedidoId: "creq_0000000000000009", href: "/eventos/edicao?id=ced_00000000000000a7" });
    expect(confirmada).not.toHaveProperty("orderId");
    expect(linhaDaAgenda(FEIRA_EM_RASCUNHO, "Cliente da feira", HOJE_DA_AGENDA)).toMatchObject({ selo: "Rascunho do cliente", datas: "13 a 16/05/2027", pedidoId: null, href: "/eventos/edicao?id=ced_00000000000000a8" });
    expect(linhaDaAgenda({ ...WORKSHOP_NO_EVENTO, onde: { ...WORKSHOP_NO_EVENTO.onde, local: null } }, "Cliente", HOJE_DA_AGENDA).local).toBeNull();
    expect(linhaDaAgenda({ ...ENCONTRO_RETORNADO, pedido: pedidoDaEdicao() }, "Cliente", HOJE_DA_AGENDA).pedidoId).toBeNull();
  });
});

describe("a busca da agenda", () => {
  const linhas = [
    linhaDaAgenda(NECTON_ENVIADA_COM_PEDIDO, "Cliente da Necton", HOJE_DA_AGENDA),
    linhaDaAgenda(CONVENCAO_CONFIRMADA, "Itaú", HOJE_DA_AGENDA),
    linhaDaAgenda({ ...FEIRA_EM_RASCUNHO, onde: { ...FEIRA_EM_RASCUNHO.onde, local: null } }, "Cliente da feira", HOJE_DA_AGENDA),
  ];
  const eventos = (busca: string) => filtrarLinhas(linhas, busca).map((linha) => linha.evento);

  it("pelo evento, pelo cliente e pelo local, sem acento e sem diferença de maiúscula", () => {
    expect(eventos("")).toEqual(["B2B Conference Necton", "Convenção regional", "Feira de Investimentos"]);
    expect(eventos("   ")).toEqual(["B2B Conference Necton", "Convenção regional", "Feira de Investimentos"]);
    expect(eventos("necton")).toEqual(["B2B Conference Necton"]);
    expect(eventos("convencao")).toEqual(["Convenção regional"]);
    expect(eventos("ITAU")).toEqual(["Convenção regional"]);
    expect(eventos("rebouças")).toEqual(["Convenção regional"]);
    expect(eventos("unique")).toEqual(["B2B Conference Necton"]);
    expect(eventos("da feira")).toEqual(["Feira de Investimentos"]);
    expect(eventos("expo")).toEqual([]);
  });
});

describe("quem confirma a edição", () => {
  it("a coordenação: owner, admin e interno; o wms vê a fila sem a ação", () => {
    expect(CONFIRMA_EDICAO_ROLES).toEqual(["owner", "admin", "interno"]);
    expect(Object.fromEntries(PAPEIS_DO_WMS.map((papel) => [papel, podeConfirmar(papel)]))).toEqual({
      owner: true,
      admin: true,
      interno: true,
      wms: false,
      financeiro: false,
      suporte: false,
      cliente: false,
    });
    expect(podeConfirmar(null)).toBe(false);
    expect(podeConfirmar(undefined)).toBe(false);
  });
});

describe("o link da ficha na agenda (eventos, parte 8)", () => {
  const WMS = ["owner", "admin", "interno", "wms", "suporte"] as const;
  const rotulos = (status: EdicaoView["status"]) => Object.fromEntries(WMS.map((papel) => [papel, rotuloDaFichaNaAgenda(status, papel)]));

  it("Registrar no evento para quem opera; Fechar edição na retornada para a coordenação; Abrir no resto", () => {
    expect(rotulos("no_evento")).toEqual({ owner: "Registrar", admin: "Registrar", interno: "Registrar", wms: "Registrar", suporte: "Abrir" });
    expect(rotulos("retornado")).toEqual({ owner: "Fechar edição", admin: "Fechar edição", interno: "Fechar edição", wms: "Abrir", suporte: "Abrir" });
    for (const status of ["enviado", "confirmado", "separado", "rascunho", "fechado", "cancelado"] as const) {
      expect(new Set(Object.values(rotulos(status))), status).toEqual(new Set(["Abrir"]));
    }
    expect(rotuloDaFichaNaAgenda("no_evento", null)).toBe("Abrir");
  });
});
