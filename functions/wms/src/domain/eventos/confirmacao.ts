import { createHash } from "node:crypto";

import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { decideCustomerRequestTransaction, type OperationalActor, type OperationalEventSummary } from "../operations.js";

import { separarAteDoCronograma } from "./dominio.js";
import { descricaoDaEdicao, previstoDoMomento, viewDaEdicao, type EdicaoView } from "./edicao.js";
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
 * com o recibo op_evento_confirm_. O preço fica para a parte 10, pelo
 * deps.aoConfirmar, na mesma transação das duas rotas.
 */

type Data = Record<string, unknown>;

const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** A entrada de confirmEventEdition: estrita, sem o preço (parte 10). */
export const ConfirmarEdicaoSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    expected_edicao: z.number().int().min(1),
    separar_ate: z.string().trim().regex(DATA).nullish(),
    idempotency_key: z.string().trim().min(8).max(200),
  })
  .strict();

export type ConfirmarEdicao = z.output<typeof ConfirmarEdicaoSchema>;

/** O rótulo do separar até na raiz da entrada; em ROTULO_DO_CAMPO, ele é o do patch. */
export const ROTULOS_DA_CONFIRMACAO: Record<string, string> = { separar_ate: "o separar até" };

/** A edição que o pedido aponta, lida na transação de quem a muda. */
export type EdicaoDoPedido = { ref: DocumentReference; id: string; view: EdicaoView };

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

/** O ator do recibo, como edicao-gravacao.ts. */
function actorFields(actor: OperationalActor) {
  return Object.fromEntries(
    Object.entries({ uid: actor.uid, role: actor.role, email: actor.email, name: actor.name }).filter(([, value]) => value !== undefined),
  );
}

function texto(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const edicaoNaoEncontrada = () => new HttpsError("not-found", "Edição não encontrada.");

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
  return { ref, id, view: viewDaEdicao(id, data) };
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
  opcoes: { separar_ate?: string | null; expected_edicao?: number } & DepsDaConfirmacao,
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
  // O separar até ausente e o null são o mesmo pedido: o padrão.
  const inputHash = digest({ ...input, separar_ate: input.separar_ate ?? null }, 64);

  return db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) {
        throw new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
      }
      return previous.get("result") as ResultadoSemEdicao;
    }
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
    deps.aoConfirmar?.(transaction, db, { ref, id: ref.id, view }, actor, occurredAt);
    return result;
  });
}
