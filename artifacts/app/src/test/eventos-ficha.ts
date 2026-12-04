import type { ActorRef, DocumentoView, EdicaoView, FeitoDoMomentoView, FotoView, MomentoView, PrecoView } from "@/lib/eventos/tipos";

import { pedidoDaEdicao } from "./eventos-agenda";
import { edicao, edicaoDaDemoCerrado, momento } from "./eventos-demo-cerrado";

/**
 * A ficha da edição na Armazenagem como dado dos testes
 * (docs/mockups/EventosWmsFicha.dc.html; eventos, parte 8): a DEMO-Banco Cerrado no
 * evento, como a prancha (a coleta, a entrega do pedido e a montagem feitas, o
 * evento começado, 11 fotos), e as edições dos outros estados da ficha. Os
 * instantes em UTC; a tela os mostra na hora de São Paulo. Dados sintéticos.
 */

export const GUILHERME: ActorRef = { uid: "u_guilherme", name: "Guilherme", role: "admin" };

/** O registro feito pela ficha, por quem registrou. */
export function feitoPor(inicio: string, fim: string | null = null, extra: Partial<FeitoDoMomentoView> = {}): FeitoDoMomentoView {
  return { inicio, fim, observacao: null, origem: "registro", registrado_por: GUILHERME, registrado_em: inicio, corrigido_em: null, ...extra };
}

function fotosDo(momentoId: string, quantas: number, desde: number): FotoView[] {
  return Array.from({ length: quantas }, (_, indice) => ({
    id: `ft_${String(desde + indice).padStart(16, "0")}`,
    caminho: `eventos/BTG/ced_0123456789abcdef/fotos/ft_${String(desde + indice).padStart(16, "0")}.jpg`,
    momento_id: momentoId,
    legenda: null,
    instante: "2027-01-28T21:45:00.000Z",
    registrado_por: GUILHERME,
    registrado_em: "2027-01-28T21:45:00.000Z",
  }));
}

export const LAYOUT_DO_EVENTO: DocumentoView = {
  id: "an_00000000000000a1",
  caminho: "portal/BTG/eventos/ced_0123456789abcdef/an_00000000000000a1.pdf",
  nome: "Layout do evento",
  tipo: "application/pdf",
  tamanho: 1_200_000,
  origem: "cliente",
  momento_id: null,
  registrado_por: null,
  registrado_em: "2026-11-24T18:14:00.000Z",
};

/** O cronograma da prancha: a coleta, a entrega do pedido e a montagem feitas; o evento começou. */
export function cronogramaNoEvento(): MomentoView[] {
  return [
    momento("coleta_no_cliente", { data: "2027-01-28", hora: "05:00", local: "Faria Lima" }, { id: "mo_00000001", feito: feitoPor("2027-01-28T08:10:00.000Z") }),
    momento(
      "entrega_no_local",
      { data: "2027-01-28", hora: "08:30", local: "doca do hotel" },
      { id: "mo_00000002", feito: feitoPor("2027-01-28T11:20:00.000Z", null, { origem: "pedido" }) },
    ),
    momento("montagem", { data: "2027-01-28", hora: "10:00", ate: "19:00" }, { id: "mo_00000003", feito: feitoPor("2027-01-28T13:05:00.000Z", "2027-01-28T21:40:00.000Z") }),
    momento("evento", { data: "2027-01-29", hora: "08:00", ate: "20:00" }, { id: "mo_00000004", feito: feitoPor("2027-01-29T11:00:00.000Z") }),
    momento("desmontagem", { data: "2027-01-29", hora: "20:00" }, { id: "mo_00000005" }),
    momento("retorno_ao_estoque", { data: "2027-01-30", hora: "09:00" }, { id: "mo_00000006" }),
    momento("entrega_de_volta", { data: "2027-02-02", hora: "10:00", local: "Faria Lima" }, { id: "mo_00000007" }),
  ];
}

/** A DEMO-Banco Cerrado no evento, a da prancha. */
export const DEMO_CERRADO_NO_EVENTO: EdicaoView = edicaoDaDemoCerrado({
  status: "no_evento",
  edicao: 9,
  cronograma: cronogramaNoEvento(),
  separar_ate: "2027-01-26",
  confirmada_em: "2026-12-05T14:02:00.000Z",
  enviada_em: "2026-11-24T18:14:00.000Z",
  onde: { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700", contato: { nome: "Cristiane", telefone: "(11) 99999-0000" } },
  pedido: pedidoDaEdicao({
    request_id: "creq_0000000000000007",
    request_number: "PED-0007",
    order_id: "ord_creq_0000000000000007",
    order_number: "PED-0007",
    separado_em: "2027-01-26T19:40:00.000Z",
    lacre: "88412",
    volumes_total: 38,
    entregue_em: "2027-01-28T11:20:00.000Z",
    comprovante: "eventos/BTG/ced_0123456789abcdef/docs/comprovante.pdf",
  }),
  fotos: [...fotosDo("mo_00000001", 1, 0), ...fotosDo("mo_00000003", 6, 1), ...fotosDo("mo_00000004", 4, 7)],
  documentos: [LAYOUT_DO_EVENTO],
  equipe: { estoquistas: "Rafael, Marcos", do_cliente: "2", veiculo: "Fiorino · ABC-1D23", contato_no_local: "Cristiane" },
});

/** A DEMO-Banco Cerrado enviada: o pedido só com a solicitação, sem confirmação nem separar até. */
export const DEMO_CERRADO_ENVIADA: EdicaoView = edicaoDaDemoCerrado({
  status: "enviado",
  edicao: 4,
  enviada_em: "2026-11-24T18:14:00.000Z",
  pedido: pedidoDaEdicao({ request_id: "creq_0000000000000007", request_number: "PED-0007" }),
});

/** O rascunho da DEMO-Banco Cerrado, ainda do cliente. */
export const DEMO_CERRADO_RASCUNHO: EdicaoView = edicaoDaDemoCerrado();

/** Uma edição confirmada sem pedido, só com a coleta; a montagem sem a hora prevista. */
export const SO_COLETA_CONFIRMADA: EdicaoView = edicao({
  id: "ced_00000000000000b2",
  customer_code: "DEMO-Banco Aurora",
  event_id: "cve_00000000000000b2",
  event_name: "Encontro de clientes",
  label: "2027",
  status: "confirmado",
  edicao: 5,
  onde: { local: "Casa Fasano", endereco: "Rua Vittorio Fasano, 88", contato: { nome: "Marina", telefone: "(11) 98888-0000" } },
  cronograma: [
    momento("coleta_no_cliente", { data: "2027-01-27", hora: "09:00" }, { id: "mo_000000b1" }),
    momento("montagem", { data: "2027-01-28", hora: null, ate: "19:00" }, { id: "mo_000000b2" }),
    momento("evento", { data: "2027-01-29", hora: "08:00" }, { id: "mo_000000b3" }),
  ],
  coleta: { onde: "DEMO-Banco Aurora · Faria Lima", quantidade: 120, voltou: null, distribuidos: null },
  separar_ate: "2027-01-26",
  confirmada_em: "2026-12-05T14:02:00.000Z",
});

/** A DEMO-Banco Cerrado fechada: tudo registrado. */
export const DEMO_CERRADO_FECHADA: EdicaoView = {
  ...DEMO_CERRADO_NO_EVENTO,
  status: "fechado",
  cronograma: DEMO_CERRADO_NO_EVENTO.cronograma.map((item) => (item.feito ? item : { ...item, feito: feitoPor("2027-01-30T12:00:00.000Z") })),
  fechada_em: "2027-02-03T12:00:00.000Z",
};

/** Os três itens da DEMO-Banco Cerrado que voltam do evento (eventos, parte 9): o polo G, a sacola e a caneca, com o que foi. */
function itensQueForam(): EdicaoView["itens"] {
  const quantos: Record<string, number> = { "A.01.0809.002.G": 1000, "J.0149.003.N1": 700, "B.0412.001.U": 300 };
  return DEMO_CERRADO_NO_EVENTO.itens
    .filter((item) => item.client_item_code && quantos[item.client_item_code])
    .map((item) => {
      const quantidade = quantos[item.client_item_code!]!;
      return { ...item, quantity: quantidade, foi: quantidade };
    });
}

/** A DEMO-Banco Cerrado no evento com o pedido entregue e o que foi gravado na separação: 2.000 peças em três itens e a coleta de 2.190. */
export const DEMO_CERRADO_PARA_RETORNO: EdicaoView = { ...DEMO_CERRADO_NO_EVENTO, itens: itensQueForam(), itens_total: 3, pecas_total: 2000 };

const RETORNO_DA_DEMO_CERRADO: ReadonlyArray<readonly [number, number, string | null]> = [
  [996, 2, null],
  [699, 1, "alça quebrada"],
  [299, 0, null],
];

/** O retorno da DEMO-Banco Cerrado gravado: 996 + 2, 699 + 1 (a alça quebrada), 299 + 0 e 1.930 da coleta. */
export const DEMO_CERRADO_RETORNADA: EdicaoView = {
  ...DEMO_CERRADO_PARA_RETORNO,
  status: "retornado",
  edicao: 10,
  itens: DEMO_CERRADO_PARA_RETORNO.itens.map((item, indice) => {
    const [voltou, avariadas, observacao] = RETORNO_DA_DEMO_CERRADO[indice]!;
    return { ...item, voltou, avariadas, nao_voltaram: item.quantity - voltou - avariadas, observacao };
  }),
  coleta: { ...DEMO_CERRADO_PARA_RETORNO.coleta, voltou: 1930, distribuidos: 260 },
  cronograma: DEMO_CERRADO_PARA_RETORNO.cronograma.map((item) => (item.tipo === "retorno_ao_estoque" ? { ...item, feito: feitoPor("2027-01-30T12:30:00.000Z", null, { origem: "retorno" }) } : item)),
  retorno: { chegou_em: "2027-01-30T12:30:00.000Z", registrado_por: GUILHERME, registrado_em: "2027-01-30T12:41:00.000Z", observacao: null, return_id: "ret_evt_0123456789abcdef" },
};

/**
 * A DEMO-Banco Cerrado retornada com os outros momentos registrados (a desmontagem e a
 * entrega de volta): falta só o que a parte 10 conta, o preço e as fotos do
 * retorno; com `fotoDoRetorno`, uma foto no momento do retorno.
 */
export function retornada({ fotoDoRetorno = false }: { fotoDoRetorno?: boolean } = {}): EdicaoView {
  const cronograma = DEMO_CERRADO_RETORNADA.cronograma.map((item) => (item.feito ? item : { ...item, feito: feitoPor("2027-01-30T12:00:00.000Z") }));
  const retorno = cronograma.find((item) => item.tipo === "retorno_ao_estoque")!;
  return { ...DEMO_CERRADO_RETORNADA, cronograma, fotos: fotoDoRetorno ? [...DEMO_CERRADO_RETORNADA.fotos, ...fotosDo(retorno.id, 1, 20)] : DEMO_CERRADO_RETORNADA.fotos };
}

/** O preço fechado da DEMO-Banco Cerrado na confirmação, como a prancha (parte 10): R$ 9.800,00, o que cobre e a proposta. */
export const PRECO: PrecoView = {
  valor_declarado_cents: null,
  fechado_cents: 980_000,
  fechado_observacao: "Frete, equipe e montagem",
  fechado_por: GUILHERME,
  fechado_em: "2026-12-05T14:02:00.000Z",
  documentos: [
    {
      id: "dc_00000000000000b7",
      caminho: "eventos/BTG/ced_0123456789abcdef/valores/dc_00000000000000b7.pdf",
      nome: "proposta-demo-cerrado-2027.pdf",
      tipo: "application/pdf",
      tamanho: 240_000,
      registrado_por: GUILHERME,
      registrado_em: "2026-12-05T14:02:00.000Z",
    },
  ],
};
