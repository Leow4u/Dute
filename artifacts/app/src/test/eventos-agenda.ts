import type { EdicaoView, FotoView, PedidoView } from "@/lib/eventos/tipos";

import { itensDeTeste } from "./eventos-lista";
import { edicao, edicaoDaDemoCerrado, feito, momento } from "./eventos-demo-cerrado";

/**
 * A agenda dos eventos da Armazenagem como dado dos testes
 * (docs/mockups/EventosWmsLista.dc.html): as cinco linhas da prancha, uma por
 * status (a DEMO-Banco Cerrado enviada, a convenção confirmada, o rascunho da feira, o
 * workshop no evento e o encontro retornado), de dois clientes. O nome de
 * cada cliente fica no teste (o cadastro da tela). Dados sintéticos.
 */

/** O dia da tela nas linhas da prancha: a desmontagem do workshop é hoje. */
export const HOJE_DA_AGENDA = "2026-11-25";

/** O pedido da edição, com o ausente em null. */
export function pedidoDaEdicao(extra: Partial<PedidoView> = {}): PedidoView {
  return {
    request_id: null,
    request_number: null,
    order_id: null,
    order_number: null,
    separado_em: null,
    lacre: null,
    volumes_total: null,
    volumes: [],
    entregue_em: null,
    entregue_por: null,
    comprovante: null,
    cancelado_em: null,
    ...extra,
  };
}

function fotos(quantas: number): FotoView[] {
  return Array.from({ length: quantas }, (_, indice) => ({
    id: `ft_${String(indice).padStart(16, "0")}`,
    caminho: `eventos/BTG/ced/fotos/ft_${indice}.jpg`,
    momento_id: null,
    legenda: null,
    instante: null,
    registrado_por: null,
    registrado_em: null,
  }));
}

/** Para confirmar: a DEMO-Banco Cerrado enviada, com a solicitação PED-0007 e ainda sem o pedido. */
export const DEMO_CERRADO_ENVIADA_COM_PEDIDO: EdicaoView = edicaoDaDemoCerrado({
  status: "enviado",
  edicao: 3,
  pedido: pedidoDaEdicao({ request_id: "creq_0000000000000007", request_number: "PED-0007" }),
  updated_at: "2026-11-24T17:40:00.000Z",
});

/** Próximos: a convenção do outro cliente, confirmada, com o pedido e o "separar até". */
export const CONVENCAO_CONFIRMADA: EdicaoView = edicao({
  id: "ced_00000000000000a7",
  customer_code: "DEMO-Banco Aurora",
  event_id: "cve_00000000000000a7",
  event_name: "Convenção regional",
  label: "2027",
  status: "confirmado",
  edicao: 4,
  onde: { local: "Centro de convenções Rebouças", endereco: "Av. Rebouças, 600", contato: { nome: null, telefone: null } },
  cronograma: [
    momento("entrega_no_local", { data: "2027-03-11", hora: "09:00" }),
    momento("montagem", { data: "2027-03-11", hora: "14:00" }),
    momento("evento", { data: "2027-03-12", hora: "09:00", ate: "18:00" }),
    momento("retorno_ao_estoque", { data: "2027-03-13", hora: "10:00" }),
  ],
  itens: itensDeTeste(14, 38),
  separar_ate: "2027-03-08",
  pedido: pedidoDaEdicao({
    request_id: "creq_0000000000000009",
    request_number: "PED-0009",
    order_id: "ord_creq_0000000000000009",
    order_number: "PED-0009",
  }),
  updated_at: "2026-11-22T10:00:00.000Z",
});

/** Próximos: o rascunho do cliente, a partir da edição de 2026, ainda sem envio. */
export const FEIRA_EM_RASCUNHO: EdicaoView = edicao({
  id: "ced_00000000000000a8",
  event_id: "cve_00000000000000c1",
  event_name: "Feira de Investimentos",
  label: "2027",
  status: "rascunho",
  origem_edicao_id: "ced_00000000000000c1",
  onde: { local: "Expo Center Norte", endereco: "Rua José Bernardo Pinto, 333", contato: { nome: null, telefone: null } },
  cronograma: [momento("montagem", { data: "2027-05-13", hora: "08:00" }), momento("evento", { data: "2027-05-16" })],
  itens: itensDeTeste(18, 40),
  updated_at: "2026-11-23T10:00:00.000Z",
});

/** Em andamento: o workshop no evento, com o evento já começado e a desmontagem hoje. */
export const WORKSHOP_NO_EVENTO: EdicaoView = edicao({
  id: "ced_00000000000000a9",
  event_id: "cve_00000000000000b1",
  event_name: "Workshop de líderes",
  label: "2026",
  status: "no_evento",
  onde: { local: "Grand Hyatt", endereco: "Av. das Nações Unidas, 13301", contato: { nome: null, telefone: null } },
  cronograma: [
    momento("entrega_no_local", { data: "2026-11-24", hora: "07:00" }, { feito: feito("2026-11-24T10:10:00.000Z") }),
    momento("montagem", { data: "2026-11-24", hora: "08:00" }, { feito: feito("2026-11-24T11:00:00.000Z", "2026-11-24T12:40:00.000Z") }),
    momento("evento", { data: "2026-11-25", hora: "08:00" }, { feito: feito("2026-11-25T11:00:00.000Z") }),
    momento("desmontagem", { data: "2026-11-25", hora: "18:00" }),
  ],
  itens: itensDeTeste(9, 22),
  fotos: fotos(4),
  pedido: pedidoDaEdicao({ request_id: "creq_0000000000000004", request_number: "PED-0004", order_id: "ord_creq_0000000000000004", order_number: "PED-0004" }),
  updated_at: "2026-11-25T11:00:00.000Z",
});

/** Para fechar: o encontro que retornou, com tudo de volta, os momentos e o retorno feitos e sem foto, como a prancha. */
export const ENCONTRO_RETORNADO: EdicaoView = edicao({
  id: "ced_00000000000000aa",
  event_id: "cve_00000000000000aa",
  event_name: "Encontro de parceiros",
  label: "2026",
  status: "retornado",
  onde: { local: "Hotel Tivoli", endereco: "Alameda Santos, 1437", contato: { nome: null, telefone: null } },
  cronograma: [
    momento("entrega_no_local", { data: "2026-11-18", hora: "08:00" }, { feito: feito("2026-11-18T11:05:00.000Z") }),
    momento("evento", { data: "2026-11-18", hora: "19:00" }, { feito: feito("2026-11-18T22:00:00.000Z", "2026-11-19T02:00:00.000Z") }),
    momento("retorno_ao_estoque", { data: "2026-11-19", hora: "10:00" }, { feito: { ...feito("2026-11-19T13:20:00.000Z"), origem: "retorno" } }),
  ],
  itens: itensDeTeste(7, 7, 7),
  retorno: { chegou_em: "2026-11-19T13:20:00.000Z", registrado_por: null, registrado_em: null, observacao: null, return_id: null },
  pedido: pedidoDaEdicao({ request_id: "creq_0000000000000003", request_number: "PED-0003", order_id: "ord_creq_0000000000000003", order_number: "PED-0003" }),
  updated_at: "2026-11-19T13:30:00.000Z",
});
