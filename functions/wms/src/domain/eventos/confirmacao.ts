import { createHash } from "node:crypto";

import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { assertLegacyStockWritable } from "../furniture-legacy.js";
import { eventPeriodsEnabled, isReturnBufferDays } from "../event-periods.js";
import { decideCustomerRequestTransaction, type OperationalActor, type OperationalEventSummary } from "../operations.js";

import { LIMITES, podeTransitar, separarAteDoCronograma, type StatusDaEdicao } from "./dominio.js";
import { PrecoSchema, descricaoDaEdicao, previstoDoMomento, viewDaEdicao, type EdicaoView, type VolumeView } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, actorRef, idDeDocumento, lerEdicaoDoCliente } from "./edicao-gravacao.js";
import { createEventoEvent } from "./eventos-auditoria.js";

/**
 * A confirmação da edição do evento (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "A confirmação, o 'separar até' e o preço" e "Os status e quem move cada
 * um"): enviado → confirmado, pela coordenação, com o "separar até" na raiz
 * da edição (o dado ou, sem ele, a véspera da entrega no local; sem ela, a do
 * evento). Duas faces. A edição com pedido se confirma na aprovação da
 * solicitação, dentro da transação de decideCustomerRequestTransaction
 * (operations.ts): a leitura (lerEdicaoDoPedido) antes da primeira escrita, as
 * recusas (problemaDaAprovacao) antes do "Status divergente" e o gancho
 * (confirmarEdicaoNaAprovacao) depois das escritas do pedido, com o recibo da
 * decisão. A aprovação feita em Pedidos também confirma, com o padrão. A
 * edição sem itens do estoque (só coleta) se confirma na transação própria,
 * com o recibo op_evento_confirm_. O preço de quem escreve valores (parte
 * 10) entra pelo deps.aoConfirmar de depsDoPreco (preco.ts), na mesma
 * transação das duas rotas, e o conteúdo da confirmação, com o preço, entra
 * no hash das duas.
 *
 * Depois, a edição anda com o pedido pelos ganchos, sempre dentro da
 * transação que o move e só quando a solicitação ou o pedido apontam
 * `event_edition_id` (as tarefas não levam o campo): a recusa e o
 * cancelamento da solicitação e o cancelamento do pedido a cancelam
 * (cancelarEdicaoPeloPedido), o packing concluído a separa, com os volumes e
 * o que foi de cada item (separarEdicaoNoPacking), e a entrega a leva ao
 * evento (entregarEdicaoNaExpedicao). O gancho nunca grava fora da transação
 * que o chama: a recusa dele desfaz o passo do pedido inteiro.
 */

type Data = Record<string, unknown>;

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A entrada de confirmEventEdition: estrita. O preço (parte 10) só de quem
 * escreve valores: a callable confere o papel antes, e o grava pelo
 * aoConfirmar de depsDoPreco (preco.ts), na mesma transação.
 */
export const ConfirmarEdicaoSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    expected_edicao: z.number().int().min(1),
    separar_ate: z.string().trim().regex(DATA).nullish(),
    return_buffer_days: z.number().refine(isReturnBufferDays, "Informe a folga em dias, de 0 a 365.").optional(),
    preco: PrecoSchema.nullish(),
    idempotency_key: z.string().trim().min(8).max(200),
  })
  .strict();

export type ConfirmarEdicao = z.output<typeof ConfirmarEdicaoSchema>;

/** O rótulo do separar até na raiz da entrada; em ROTULO_DO_CAMPO, ele é o do patch. */
export const ROTULOS_DA_CONFIRMACAO: Record<string, string> = { separar_ate: "o separar até", return_buffer_days: "a folga de retorno" };

/**
 * A edição que o pedido aponta, lida na transação de quem a muda: a view e o
 * documento como está gravado (`data`), de onde os ganchos regravam os itens
 * e o cronograma sem tocar no resto de cada linha.
 */
export type EdicaoDoPedido = { ref: DocumentReference; id: string; data: Data; view: EdicaoView };

/**
 * A costura do preço (parte 10): uma escrita a mais na transação da
 * confirmação, nas duas rotas, depois das escritas da edição. Só escreve: as
 * leituras dela vêm antes da transação.
 */
export type DepsDaConfirmacao = {
  aoConfirmar?: (
    transaction: Transaction,
    db: Firestore,
    edicao: EdicaoDoPedido,
    actor: OperationalActor,
    occurredAt: string,
  ) => OperationalEventSummary | null;
};

export type ResultadoDaConfirmacao = {
  id: string;
  status: "confirmado";
  separar_ate: string | null;
  order_id: string | null;
  order_number: string | null;
  edition: EdicaoView;
};

type ResultadoSemEdicao = Omit<ResultadoDaConfirmacao, "edition">;

// ------------------------------------------------------------------ apoio

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Data)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, canonical(entry)]),
    );
  }
  return value;
}

function digest(value: unknown, length = 32) {
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex").slice(0, length);
}

/**
 * O conteúdo da confirmação, com o preço: o input_hash da rota própria e o
 * `conteudo` do hash da decisão, na rota com pedido. O separar até e o preço
 * ausentes são o mesmo pedido que o null: a mesma chave com outro preço é
 * outra operação nas duas rotas.
 */
function conteudoDaConfirmacao(input: ConfirmarEdicao): string {
  // Sem preço, preserva o hash dos recibos já emitidos na parte 7. O digest omite undefined.
  return digest({ ...input, separar_ate: input.separar_ate ?? null, preco: input.preco ?? undefined }, 64);
}

/** O ator do recibo, como edicao-gravacao.ts. */
function actorFields(actor: OperationalActor) {
  return Object.fromEntries(
    Object.entries({ uid: actor.uid, role: actor.role, email: actor.email, name: actor.name }).filter(([, value]) => value !== undefined),
  );
}

function texto(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function registro(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
}

function lista(value: unknown): Data[] {
  return Array.isArray(value) ? value.map(registro) : [];
}

const edicaoNaoEncontrada = () => new HttpsError("not-found", "Edição não encontrada.");

/** O status na frase do pedido, concordando com "a edição" (ROTULO_DO_STATUS é masculino e com maiúscula). */
const ESTADO_DA_EDICAO: Record<StatusDaEdicao, string> = {
  rascunho: "em rascunho",
  enviado: "enviada",
  confirmado: "confirmada",
  separado: "separada",
  no_evento: "no evento",
  retornado: "retornada",
  fechado: "fechada",
  cancelado: "cancelada",
};

/** A edição que não anda para onde o pedido foi: a separação e a entrega recusam, e o passo do pedido não acontece. */
const edicaoNaoRecebeOPedido = (status: StatusDaEdicao) =>
  new HttpsError("failed-precondition", `A edição do evento está ${ESTADO_DA_EDICAO[status]} e não recebe o pedido.`);

// ------------------------------------------------------------- o separar até

/** O separar até padrão da edição: a véspera da entrega no local; sem ela, a do evento; sem as duas, null. */
export function separarAtePadrao(view: EdicaoView): string | null {
  return separarAteDoCronograma(view.cronograma.map(previstoDoMomento));
}

// ------------------------------------------------- a edição do pedido

/**
 * A edição que o pedido aponta (`event_edition_id` da solicitação ou do
 * pedido), lida na transação de quem chama antes da primeira escrita: o
 * Firestore não lê depois de escrever. Sem id, null, e o pedido comum segue
 * como sempre. O id sem edição recusa; a edição de outro cliente não é deste
 * pedido.
 */
export async function lerEdicaoDoPedido(
  transaction: Transaction,
  db: Firestore,
  editionId: unknown,
  customerCode: string,
): Promise<EdicaoDoPedido | null> {
  const id = editionId == null ? "" : String(editionId).trim();
  if (!id) return null;
  if (!idDeDocumento(id)) throw edicaoNaoEncontrada();
  const ref = db.collection(EDICOES_COLLECTION).doc(id);
  const snapshot = await transaction.get(ref);
  const data = snapshot.data();
  if (!snapshot.exists || !data) throw edicaoNaoEncontrada();
  if (data.customer_code !== customerCode) throw new HttpsError("failed-precondition", "O pedido não é desta edição.");
  return { ref, id, data, view: viewDaEdicao(id, data) };
}

/**
 * A recusa da aprovação, ou null, antes do "Status divergente" da decisão e
 * de qualquer escrita (a repetição com a mesma chave já devolveu o recibo):
 * a opção de outra edição, ou no pedido comum; a edição fora de enviado; e a
 * solicitação já recusada ou cancelada antes do gancho (o estado de antes da
 * parte 7), com o caminho, que é cancelar a edição.
 */
export function problemaDaAprovacao(
  edicao: EdicaoDoPedido | null,
  statusDaSolicitacao: string,
  opcao: { edition_id: string } | undefined,
): string | null {
  if (opcao && edicao?.id !== opcao.edition_id) return "O pedido não é desta edição.";
  if (!edicao) return null;
  if (edicao.view.status !== "enviado") return "A edição não está enviada.";
  if (statusDaSolicitacao === "rejected") return "O pedido desta edição foi recusado: cancele a edição.";
  if (statusDaSolicitacao === "cancelled") return "O pedido desta edição foi cancelado pelo cliente: cancele a edição.";
  return null;
}

/**
 * O gancho da aprovação, na transação da decisão e depois das escritas do
 * pedido: a edição enviada fica confirmada, com o pedido (order_id e
 * order_number), o "separar até" (o dado ou o padrão), a versão seguinte e o
 * evento evento.edicao_confirmada; depois, o aoConfirmar, quando veio. A
 * recusa daqui desfaz a transação inteira: nada se grava.
 */
export function confirmarEdicaoNaAprovacao(
  transaction: Transaction,
  db: Firestore,
  edicao: EdicaoDoPedido,
  pedido: { request_id: string; order_id: string; order_number: string },
  opcoes: { separar_ate?: string | null; expected_edicao?: number; return_buffer_days?: number } & DepsDaConfirmacao,
  actor: OperationalActor,
  occurredAt: string,
): { eventos: OperationalEventSummary[]; separar_ate: string | null } {
  const { view } = edicao;
  if (view.status !== "enviado") throw new HttpsError("failed-precondition", "A edição não está enviada.");
  if (view.pedido?.request_id !== pedido.request_id) throw new HttpsError("failed-precondition", "O pedido não é desta edição.");
  if (opcoes.expected_edicao !== undefined && opcoes.expected_edicao !== view.edicao) {
    throw new HttpsError("failed-precondition", "A edição mudou em outra aba");
  }
  const separarAte = opcoes.separar_ate ?? separarAtePadrao(view);
  transaction.update(edicao.ref, {
    status: "confirmado",
    confirmada_em: FieldValue.serverTimestamp(),
    "pedido.order_id": pedido.order_id,
    "pedido.order_number": pedido.order_number,
    // Na raiz da edição, nunca em `pedido`: a agenda ordena por ele.
    separar_ate: separarAte,
    ...(opcoes.return_buffer_days !== undefined ? { return_buffer_days: opcoes.return_buffer_days } : {}),
    edicao: view.edicao + 1,
    updated_by: actorRef(actor),
    updated_at: FieldValue.serverTimestamp(),
  });
  const eventos = [
    createEventoEvent(
      transaction,
      db,
      {
        type: "evento.edicao_confirmada",
        customer_code: view.customer_code,
        edition_id: edicao.id,
        descricao: descricaoDaEdicao(view.event_name, view.label),
        payload: { edition_id: edicao.id, order_id: pedido.order_id, separar_ate: separarAte },
      },
      actor,
    ),
  ];
  const doPreco = opcoes.aoConfirmar?.(transaction, db, edicao, actor, occurredAt);
  if (doPreco) eventos.push(doPreco);
  return { eventos, separar_ate: separarAte };
}

// ------------------------------------------------------- os ganchos do pedido

/**
 * O gancho do cancelamento, na transação que solta o pedido: a recusa (em
 * Pedidos, pela coordenação) e o cancelamento (em Portal › Pedidos, pelo
 * cliente) da solicitação, em decideCustomerRequestTransaction, e o
 * cancelamento do pedido pela coordenação, em cancelWarehouseOrderTransaction.
 * A edição já cancelada ou fechada não grava de novo (null). De no_evento em
 * diante os itens já saíram, e o passo do pedido recusa. Senão, a edição fica
 * cancelada, com o motivo de quem decidiu, pedido.cancelado_em e o evento. A
 * recusa em Pedidos não limita o motivo: na edição, que a cliente lê, ele vai
 * até LIMITES.motivo, como nas outras portas do cancelamento.
 */
export function cancelarEdicaoPeloPedido(
  transaction: Transaction,
  db: Firestore,
  edicao: EdicaoDoPedido,
  motivo: string | null,
  actor: OperationalActor,
  occurredAt: string,
): OperationalEventSummary | null {
  const { view } = edicao;
  if (view.status === "cancelado" || view.status === "fechado") return null;
  if (!podeTransitar(view.status, "cancelado")) {
    throw new HttpsError("failed-precondition", "Os itens já saíram: registre o retorno e feche a edição.");
  }
  const autor = actorRef(actor);
  transaction.update(edicao.ref, {
    status: "cancelado",
    cancelada_em: FieldValue.serverTimestamp(),
    cancelada_por: autor,
    cancelamento_motivo: texto(motivo)?.slice(0, LIMITES.motivo) ?? null,
    "pedido.cancelado_em": occurredAt,
    edicao: view.edicao + 1,
    updated_by: autor,
    updated_at: FieldValue.serverTimestamp(),
  });
  return createEventoEvent(
    transaction,
    db,
    {
      type: "evento.edicao_cancelada",
      customer_code: view.customer_code,
      edition_id: edicao.id,
      descricao: descricaoDaEdicao(view.event_name, view.label),
      payload: { edition_id: edicao.id, status_anterior: view.status },
    },
    actor,
  );
}

/** Um volume do pedido na edição: o romaneio do cliente, sem caixa, posição nem valor. */
export type VolumeDaEdicao = VolumeView;

/** Um `packages` como o packing concluído o grava. */
export type PacoteDoPacking = { id: string; volume_number: number; packed_units: number; weight_kg?: number | null };

/**
 * Um `package_items` como o packing concluído o grava, com o line_number da
 * linha do pedido (order_items), que dá a ordem do romaneio.
 */
export type ItemDoPacote = {
  package_id: string;
  sku_code: string;
  line_number: number;
  client_item_code?: string | null;
  product_name: string;
  qty_packed: number;
};

/**
 * Os volumes do packing concluído como a edição os guarda, na ordem do
 * número, e o que foi de cada SKU (a soma do qty_packed dele nos volumes). Em
 * cada volume, um item por SKU, com o qty_packed das linhas dele somado (o SKU
 * alocado de duas prateleiras tem duas linhas no pedido), na ordem da menor
 * linha do pedido de cada SKU: o romaneio do WMS faz igual (itensEmOrdem, em
 * artifacts/app/src/lib/warehouse-ops/volumes-do-pedido.ts). O tamanho vem do
 * item da edição com o mesmo SKU. Puro: o packing recolhe os dados nos laços
 * que gravam packages e package_items.
 */
export function volumesDaEdicao(
  view: EdicaoView,
  packages: readonly PacoteDoPacking[],
  packageItems: readonly ItemDoPacote[],
): { volumes: VolumeDaEdicao[]; foiPorSku: Map<string, number> } {
  const tamanhos = new Map<string, string | null>();
  for (const item of view.itens) if (!tamanhos.has(item.sku_code)) tamanhos.set(item.sku_code, item.size);
  const volumes = [...packages]
    .sort((a, b) => a.volume_number - b.volume_number)
    .map((pacote) => ({
      numero: pacote.volume_number,
      unidades: pacote.packed_units,
      peso_kg: typeof pacote.weight_kg === "number" && pacote.weight_kg > 0 ? pacote.weight_kg : null,
      itens: itensDoVolume(packageItems.filter((item) => item.package_id === pacote.id)).map((item) => ({
        client_item_code: item.client_item_code ?? null,
        product_name: item.product_name,
        size: tamanhos.get(item.sku_code) ?? null,
        quantidade: item.qty_packed,
      })),
    }));
  const foiPorSku = new Map<string, number>();
  for (const item of packageItems) foiPorSku.set(item.sku_code, (foiPorSku.get(item.sku_code) ?? 0) + item.qty_packed);
  return { volumes, foiPorSku };
}

/** Os itens de um volume, um por SKU, com o qty_packed somado, na ordem da menor linha do pedido de cada um. */
function itensDoVolume(itens: readonly ItemDoPacote[]): ItemDoPacote[] {
  const porSku = new Map<string, ItemDoPacote>();
  for (const item of [...itens].sort((a, b) => a.line_number - b.line_number)) {
    const anterior = porSku.get(item.sku_code);
    porSku.set(item.sku_code, anterior ? { ...anterior, qty_packed: anterior.qty_packed + item.qty_packed } : item);
  }
  return [...porSku.values()];
}

/**
 * O gancho do packing concluído (advanceWarehouseTaskTransaction, packing →
 * completed, pela bancada ou pelo avanço genérico): confirmado → separado,
 * com o lacre, o número de volumes da remessa (o package_count), cada volume
 * e o que foi de cada item, 0 no SKU que não foi em volume nenhum. O resto de
 * cada item fica como está gravado.
 */
export function separarEdicaoNoPacking(
  transaction: Transaction,
  db: Firestore,
  edicao: EdicaoDoPedido,
  dados: { order_id: string; lacre: string | null; volumes_total: number; volumes: VolumeDaEdicao[]; foiPorSku: ReadonlyMap<string, number> },
  actor: OperationalActor,
  occurredAt: string,
): OperationalEventSummary {
  const { view } = edicao;
  if (!podeTransitar(view.status, "separado")) throw edicaoNaoRecebeOPedido(view.status);
  const itens = lista(edicao.data.itens).map((item) => ({ ...item, foi: dados.foiPorSku.get(String(item.sku_code ?? "")) ?? 0 }));
  transaction.update(edicao.ref, {
    status: "separado",
    "pedido.separado_em": occurredAt,
    "pedido.lacre": dados.lacre,
    "pedido.volumes_total": dados.volumes_total,
    "pedido.volumes": dados.volumes,
    itens,
    edicao: view.edicao + 1,
    updated_by: actorRef(actor),
    updated_at: FieldValue.serverTimestamp(),
  });
  const pecas = [...dados.foiPorSku.values()].reduce((soma, quantidade) => soma + quantidade, 0);
  return createEventoEvent(
    transaction,
    db,
    {
      type: "evento.edicao_separada",
      customer_code: view.customer_code,
      edition_id: edicao.id,
      descricao: descricaoDaEdicao(view.event_name, view.label),
      payload: { edition_id: edicao.id, order_id: dados.order_id, volumes: dados.volumes_total, pecas },
    },
    actor,
  );
}

/**
 * O gancho da entrega (advanceWarehouseTaskTransaction, shipping →
 * delivered): separado (ou confirmado) → no_evento, com o instante, quem
 * entregou e o comprovante. O momento entrega_no_local ainda sem registro
 * ganha o feito com o instante da entrega e origem pedido; o registrado à mão
 * fica como está, e o cronograma não se regrava.
 */
export function entregarEdicaoNaExpedicao(
  transaction: Transaction,
  db: Firestore,
  edicao: EdicaoDoPedido,
  dados: { order_id: string; comprovante: string | null },
  actor: OperationalActor,
  occurredAt: string,
): OperationalEventSummary {
  const { view } = edicao;
  if (!podeTransitar(view.status, "no_evento")) throw edicaoNaoRecebeOPedido(view.status);
  const autor = actorRef(actor);
  const mudancas: Data = {
    status: "no_evento",
    "pedido.entregue_em": occurredAt,
    "pedido.entregue_por": autor,
    "pedido.comprovante": dados.comprovante,
    edicao: view.edicao + 1,
    updated_by: autor,
    updated_at: FieldValue.serverTimestamp(),
  };
  const cronograma = lista(edicao.data.cronograma);
  const entrega = cronograma.findIndex((momento) => momento.tipo === "entrega_no_local");
  if (entrega >= 0 && cronograma[entrega]!.feito == null) {
    // O Firestore não muda item de array pelo caminho: o cronograma vai inteiro, com só este feito novo.
    mudancas.cronograma = cronograma.map((momento, indice) =>
      indice === entrega
        ? {
            ...momento,
            feito: { inicio: occurredAt, fim: null, observacao: null, origem: "pedido", registrado_por: autor, registrado_em: occurredAt, corrigido_em: null },
          }
        : momento,
    );
  }
  transaction.update(edicao.ref, mudancas);
  return createEventoEvent(
    transaction,
    db,
    {
      type: "evento.edicao_no_evento",
      customer_code: view.customer_code,
      edition_id: edicao.id,
      descricao: descricaoDaEdicao(view.event_name, view.label),
      payload: { edition_id: edicao.id, order_id: dados.order_id, entregue_em: occurredAt },
    },
    actor,
  );
}

// ---------------------------------------------------------------- confirmar

/**
 * enviado → confirmado (confirmEventEdition). A leitura fora da transação só
 * escolhe a rota, sem conferir status: a repetição precisa chegar ao recibo.
 * Com pedido, é a aprovação da solicitação (a chave evento:confirm:<chave>),
 * que confirma a edição no gancho; sem pedido, a transação própria. Depois,
 * as duas releem a edição: o recibo não a guarda, porque ela tem o contato no
 * local.
 */
export async function confirmEventEditionTransaction(
  db: Firestore,
  input: ConfirmarEdicao,
  actor: OperationalActor,
  deps: DepsDaConfirmacao = {},
): Promise<ResultadoDaConfirmacao> {
  if (input.return_buffer_days !== undefined && !eventPeriodsEnabled()) {
    throw new HttpsError("failed-precondition", "A folga do retorno está disponível apenas na homologação.");
  }
  // O id com barra daria um erro comum do SDK, e a callable devolveria internal.
  if (!idDeDocumento(input.id)) throw edicaoNaoEncontrada();
  const ref = db.collection(EDICOES_COLLECTION).doc(input.id);
  const lida = await ref.get();
  const data = lida.data();
  if (!lida.exists || !data) throw edicaoNaoEncontrada();
  const daRota = viewDaEdicao(input.id, data);
  const requestId = daRota.pedido?.request_id ?? null;
  const resultado = requestId
    ? await confirmarComPedido(db, input, requestId, actor, deps)
    : await confirmarSemPedido(db, input, daRota.customer_code, actor, deps);
  const depois = await ref.get();
  return { ...resultado, edition: viewDaEdicao(input.id, depois.data() ?? {}) };
}

/** A rota com pedido: a aprovação da solicitação, que grava o pedido e a edição numa transação, com o recibo da decisão. */
async function confirmarComPedido(
  db: Firestore,
  input: ConfirmarEdicao,
  requestId: string,
  actor: OperationalActor,
  deps: DepsDaConfirmacao,
): Promise<ResultadoSemEdicao> {
  const decidida = (await decideCustomerRequestTransaction(
    db,
    { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: `evento:confirm:${input.idempotency_key}` },
    actor,
    {
      eventEdition: {
        edition_id: input.id,
        expected_edicao: input.expected_edicao,
        separar_ate: input.separar_ate ?? null,
        ...(input.return_buffer_days !== undefined ? { return_buffer_days: input.return_buffer_days } : {}),
        // O recibo é o da decisão: sem o conteúdo no hash dela, a mesma chave com outro preço devolveria o primeiro.
        ...(input.preco ? { conteudo: conteudoDaConfirmacao(input) } : {}),
        ...(deps.aoConfirmar ? { aoConfirmar: deps.aoConfirmar } : {}),
      },
    },
  )) as Data;
  const confirmada = decidida.event_edition && typeof decidida.event_edition === "object" ? (decidida.event_edition as Data) : {};
  return {
    id: input.id,
    status: "confirmado",
    separar_ate: texto(confirmada.separar_ate),
    order_id: texto(decidida.order_id),
    order_number: texto(decidida.order_number),
  };
}

/**
 * A rota sem pedido: a edição só com coleta, na transação própria, com o
 * recibo op_evento_confirm_ (o cliente é o da leitura da rota). A releitura
 * recusa o que mudou depois dela: a edição que ganhou pedido (o envio entrou
 * no meio) e a versão velha. A edição com itens e sem pedido foi enviada
 * antes da parte 6, sem a solicitação: cancela-se e envia-se de novo.
 */
async function confirmarSemPedido(
  db: Firestore,
  input: ConfirmarEdicao,
  customerCode: string,
  actor: OperationalActor,
  deps: DepsDaConfirmacao,
): Promise<ResultadoSemEdicao> {
  const opRef = db.collection(OPERATIONS_COLLECTION).doc(`op_evento_confirm_${digest({ customer: customerCode, nonce: input.idempotency_key })}`);
  // O separar até ausente e o null são o mesmo pedido (o padrão); o preço também.
  const inputHash = conteudoDaConfirmacao(input);

  return db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) {
        throw new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
      }
      return previous.get("result") as ResultadoSemEdicao;
    }
    await assertLegacyStockWritable(transaction, db, customerCode);
    const { ref, data } = await lerEdicaoDoCliente(transaction, db, input.id, customerCode);
    const view = viewDaEdicao(ref.id, data);
    if (view.status !== "enviado") throw new HttpsError("failed-precondition", "A edição não está enviada.");
    if (view.pedido?.request_id) throw new HttpsError("failed-precondition", "A edição mudou em outra aba");
    if (view.itens.length > 0) {
      throw new HttpsError("failed-precondition", "Esta edição foi enviada antes do pedido: cancele e envie de novo.");
    }
    if (view.edicao !== input.expected_edicao) throw new HttpsError("failed-precondition", "A edição mudou em outra aba");

    const occurredAt = new Date().toISOString();
    const separarAte = input.separar_ate ?? separarAtePadrao(view);
    transaction.update(ref, {
      status: "confirmado",
      confirmada_em: FieldValue.serverTimestamp(),
      // Sempre gravado, também o null: a agenda ordena por ele.
      separar_ate: separarAte,
      edicao: view.edicao + 1,
      updated_by: actorRef(actor),
      updated_at: FieldValue.serverTimestamp(),
    });
    createEventoEvent(
      transaction,
      db,
      {
        type: "evento.edicao_confirmada",
        customer_code: customerCode,
        edition_id: ref.id,
        descricao: descricaoDaEdicao(view.event_name, view.label),
        payload: { edition_id: ref.id, order_id: null, separar_ate: separarAte },
      },
      actor,
    );
    const result: ResultadoSemEdicao = { id: ref.id, status: "confirmado", separar_ate: separarAte, order_id: null, order_number: null };
    transaction.create(opRef, {
      id: opRef.id,
      kind: "evento.confirm",
      target_id: ref.id,
      customer_code: customerCode,
      input_hash: inputHash,
      status: "completed",
      actor: actorFields(actor),
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    deps.aoConfirmar?.(transaction, db, { ref, id: ref.id, data, view }, actor, occurredAt);
    return result;
  });
}
