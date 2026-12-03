import { createHash } from "node:crypto";

import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import type { OperationalActor, OperationalEventSummary } from "../operations.js";

import { codigoDaEdicao, conferirNoBucket, semExtensao, type ArquivoNoBucket, type BucketDosEventos, type ProblemaDoArquivo } from "./arquivos.js";
// Só os tipos: confirmacao.ts importa o PrecoSchema de edicao.ts, e nada daqui.
import type { ConfirmarEdicao, DepsDaConfirmacao } from "./confirmacao.js";
import { podeTransitar, type StatusDaEdicao } from "./dominio.js";
import { PrecoSchema, descricaoDaEdicao, viewDaEdicao, type Preco, type Proposta } from "./edicao.js";
import { OPERATIONS_COLLECTION, PRECOS_COLLECTION, actorRef, type ActorRef } from "./edicao-gravacao.js";
import { createEventoEvent } from "./eventos-auditoria.js";
import { lerEdicao } from "./momentos.js";

/**
 * O preço fechado e o fechamento da edição do evento
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "O preço fechado e o
 * valor declarado", "A confirmação, o 'separar até' e o preço" e "Os status e
 * quem move cada um"). O preço, a observação e a proposta vão a
 * client_event_prices, nunca à edição, ao evento de auditoria nem ao recibo:
 * pela confirmação de quem escreve valores (o gravarPreco na transação dela)
 * ou pelo setEventEditionPrice, o "Fechar preço" e o "Alterar" da ficha, de
 * confirmado a retornado. A proposta sobe antes para valores/ e é conferida
 * no bucket antes da transação; os documentos de valor só se acrescentam.
 * O closeEventEdition leva a edição retornada a fechado: só o retorno trava;
 * o que falta (momentos, preço, fotos do retorno) é dado na tela, nunca
 * bloqueio. Recibo inline e evento na mesma transação, no molde de
 * count-rounds.ts.
 */

/** A proposta vai até isto: a regra de valores/ é `<=`. */
export const TAMANHO_DA_PROPOSTA = 10 * 1024 * 1024;
export const TIPOS_DE_VALORES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

/** Quem escreve valores: a lista de requireBillingWrite (index.ts), que não é exportada. */
export const ESCREVEM_VALORES = ["owner", "admin", "financeiro"] as const;

const idempotencyKey = z.string().trim().min(8).max(200);
const idDaEdicao = z.string().trim().min(1).max(120);

/** A entrada de setEventEditionPrice: o preço, a edição e a chave. */
export const FecharPrecoSchema = PrecoSchema.extend({ edition_id: idDaEdicao, idempotency_key: idempotencyKey }).strict();

/** A entrada de closeEventEdition. */
export const FecharEdicaoSchema = z.object({ edition_id: idDaEdicao, idempotency_key: idempotencyKey }).strict();

/**
 * Os rótulos do `preco` no Confirmar, o mapa da chamada que a callable passa
 * a entradaDe junto com ROTULOS_DA_CONFIRMACAO: os caminhos de
 * ConfirmarEdicaoSchema não estão em ROTULO_DO_CAMPO, que tem os de
 * FecharPrecoSchema. Valem por prefixo: `preco.proposta` cobre o arquivo.
 */
export const ROTULOS_DO_PRECO_NO_CONFIRMAR: Record<string, string> = {
  preco: "o preço",
  "preco.fechado_cents": "o preço fechado",
  "preco.fechado_observacao": "a observação do preço",
  "preco.proposta": "a proposta",
  "preco.proposta.nome": "o nome da proposta",
};

export type { Preco, Proposta };
export type FecharPreco = z.output<typeof FecharPrecoSchema>;
export type FecharEdicao = z.output<typeof FecharEdicaoSchema>;

/** A proposta gravada em client_event_prices.documentos: o `id` é o arquivo sem a extensão; o tipo e o tamanho vêm do bucket. */
export type DocumentoDoPreco = {
  id: string;
  caminho: string;
  nome: string;
  tipo: string;
  tamanho: number;
  registrado_por: ActorRef;
  registrado_em: string;
};

export type ResultadoDoPreco = { id: string; fechado_cents: number; proposta: string | null };
export type ResultadoDoFechamento = { id: string; status: "fechado"; edicao: number };

/** O recibo do preço: só ids, sem o valor. A repetição devolve o fechado_cents da entrada, que o mesmo input_hash garante. */
type ReciboDoPreco = { id: string; proposta: string | null };

// ------------------------------------------------------------------ as regras

export function escreveValores(role: string): boolean {
  return (ESCREVEM_VALORES as readonly string[]).includes(role);
}

/**
 * O preço no Confirmar só de quem escreve valores: a callable confere antes
 * da liberação, com a entrada crua. Sem `preco` (ou com null), passa.
 */
export function assertPrecoDeQuemEscreveValores(role: string, raw: unknown): void {
  const preco = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>).preco : undefined;
  if (preco != null && !escreveValores(role)) throw new HttpsError("permission-denied", "Só quem vê valores fecha o preço.");
}

/** O preço se fecha e se altera de confirmado a retornado. */
export function problemaParaFecharPreco(status: StatusDaEdicao): string | null {
  if (status === "rascunho" || status === "enviado") return "O preço se fecha a partir da confirmação.";
  if (status === "fechado" || status === "cancelado") return "A edição já está fechada.";
  return null;
}

/** Só a edição retornada se fecha: só o retorno trava o fechamento. */
export function problemaParaFechar(status: StatusDaEdicao): string | null {
  if (status === "fechado" || status === "cancelado") return "A edição já está fechada.";
  return podeTransitar(status, "fechado") ? null : "Registre o retorno antes de fechar a edição.";
}

/** Onde quem lê valores sobe a proposta (o caminho valores/ do storage.rules). */
export function caminhoDeValores(customerCode: string, editionId: string, arquivo: string): string {
  return `eventos/${customerCode}/${editionId}/valores/${arquivo}`;
}

/** O que a proposta no bucket tem de errado: a que não chegou não se apaga; a de outro tipo ou acima de 10 MB, sim. */
export function problemaDaProposta(arquivo: ArquivoNoBucket | null): ProblemaDoArquivo | null {
  if (!arquivo) return { mensagem: "A proposta não chegou ao armazenamento. Envie de novo.", apagar: false };
  if (!(TIPOS_DE_VALORES as readonly string[]).includes(arquivo.contentType)) return { mensagem: "A proposta precisa ser PDF ou imagem.", apagar: true };
  if (arquivo.size > TAMANHO_DA_PROPOSTA) return { mensagem: "A proposta passa de 10 MB.", apagar: true };
  return null;
}

// ------------------------------------------------------------------ apoio

type Data = Record<string, unknown>;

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

/** O ator do recibo, como count-rounds.ts. */
function actorFields(actor: OperationalActor) {
  return Object.fromEntries(
    Object.entries({ uid: actor.uid, role: actor.role, email: actor.email, name: actor.name }).filter(([, value]) => value !== undefined),
  );
}

const chaveUsada = () => new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");

function reciboDe(id: string, kind: string, targetId: string, customerCode: string, inputHash: string, actor: OperationalActor, result: Data) {
  return {
    id,
    kind,
    target_id: targetId,
    customer_code: customerCode,
    input_hash: inputHash,
    status: "completed",
    actor: actorFields(actor),
    result,
    created_at: FieldValue.serverTimestamp(),
    completed_at: FieldValue.serverTimestamp(),
  };
}

// ------------------------------------------------------------------ a proposta e o preço

/**
 * Antes da transação, na confirmação e no preço: o cliente da edição (para o
 * caminho e o recibo) e, com a proposta, o arquivo conferido no bucket. O de
 * outro tipo ou acima de 10 MB é apagado pela geração e recusado; o ausente
 * recusa (conferirNoBucket, de arquivos.ts).
 */
export async function prepararProposta(
  db: Firestore,
  { edition_id, proposta }: { edition_id: string; proposta?: Proposta | null },
  actor: OperationalActor,
  bucket: BucketDosEventos,
): Promise<{ customerCode: string; proposta: DocumentoDoPreco | null }> {
  const customerCode = await codigoDaEdicao(db, edition_id, actor);
  if (!proposta) return { customerCode, proposta: null };
  const caminho = caminhoDeValores(customerCode, edition_id, proposta.arquivo);
  const noBucket = await conferirNoBucket(bucket, caminho, problemaDaProposta);
  return {
    customerCode,
    proposta: {
      id: semExtensao(proposta.arquivo),
      caminho,
      nome: proposta.nome,
      tipo: noBucket.contentType,
      tamanho: noBucket.size,
      registrado_por: actorRef(actor),
      registrado_em: new Date().toISOString(),
    },
  };
}

/**
 * O preço em client_event_prices, na transação de quem chama: o set com
 * merge, sem leitura, cabe depois das escritas da confirmação (também as da
 * aprovação do pedido). Cria o documento com o id, a edição e o evento, como
 * o salvar; a proposta entra por arrayUnion. Devolve o evento
 * evento.preco_fechado, sem valor: a forma do aoConfirmar da confirmação.
 */
export function gravarPreco(
  transaction: Transaction,
  db: Firestore,
  dados: {
    editionId: string;
    eventId: string;
    customerCode: string;
    descricao: string;
    preco: Preco;
    proposta: DocumentoDoPreco | null;
    actor: OperationalActor;
  },
): OperationalEventSummary {
  const { editionId, eventId, customerCode, descricao, preco, proposta, actor } = dados;
  transaction.set(
    db.collection(PRECOS_COLLECTION).doc(editionId),
    {
      id: editionId,
      edition_id: editionId,
      event_id: eventId,
      customer_code: customerCode,
      fechado_cents: preco.fechado_cents,
      fechado_observacao: preco.fechado_observacao ?? null,
      fechado_por: actorRef(actor),
      fechado_em: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
      ...(proposta ? { documentos: FieldValue.arrayUnion(proposta) } : {}),
    },
    { merge: true },
  );
  return createEventoEvent(
    transaction,
    db,
    { type: "evento.preco_fechado", customer_code: customerCode, edition_id: editionId, descricao, payload: { edition_id: editionId } },
    actor,
  );
}

/**
 * O preço no Confirmar de quem escreve valores: a proposta se confere no
 * bucket antes da transação, e o aoConfirmar grava o preço na transação da
 * confirmação, nas duas rotas (a própria e a aprovação do pedido): um
 * recibo, dois eventos. Sem preço, nada: nem o bucket se toca.
 */
export async function depsDoPreco(db: Firestore, input: ConfirmarEdicao, actor: OperationalActor, bucket: BucketDosEventos): Promise<DepsDaConfirmacao> {
  const preco = input.preco;
  if (!preco) return {};
  const { proposta } = await prepararProposta(db, { edition_id: input.id, proposta: preco.proposta }, actor, bucket);
  return {
    aoConfirmar: (transaction, dbDaTransacao, edicao, ator) =>
      gravarPreco(transaction, dbDaTransacao, {
        editionId: edicao.id,
        eventId: edicao.view.event_id,
        customerCode: edicao.view.customer_code,
        descricao: descricaoDaEdicao(edicao.view.event_name, edicao.view.label),
        preco,
        proposta,
        actor: ator,
      }),
  };
}

// ------------------------------------------------------------------ as transações

/**
 * setEventEditionPrice: o "Fechar preço" e o "Alterar" da ficha, de
 * confirmado a retornado. A proposta se confere antes; o recibo leva o
 * cliente e a chave, e guarda só ids.
 */
export async function setEventEditionPriceTransaction(
  db: Firestore,
  input: FecharPreco,
  actor: OperationalActor,
  bucket: BucketDosEventos,
): Promise<ResultadoDoPreco> {
  const { customerCode, proposta } = await prepararProposta(db, { edition_id: input.edition_id, proposta: input.proposta }, actor, bucket);
  const opRef = db.collection(OPERATIONS_COLLECTION).doc(`op_evento_price_${digest({ customer: customerCode, nonce: input.idempotency_key })}`);
  const inputHash = digest({ ...input, customer_code: customerCode }, 64);

  return db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) throw chaveUsada();
      return { ...(previous.get("result") as ReciboDoPreco), fechado_cents: input.fechado_cents };
    }
    const { ref, data } = await lerEdicao(transaction, db, input.edition_id);
    const view = viewDaEdicao(ref.id, data);
    const problema = problemaParaFecharPreco(view.status);
    if (problema) throw new HttpsError("failed-precondition", problema);

    gravarPreco(transaction, db, {
      editionId: ref.id,
      eventId: view.event_id,
      customerCode: view.customer_code,
      descricao: descricaoDaEdicao(view.event_name, view.label),
      preco: input,
      proposta,
      actor,
    });
    const result: ReciboDoPreco = { id: ref.id, proposta: proposta?.id ?? null };
    transaction.create(opRef, reciboDe(opRef.id, "evento.price", ref.id, customerCode, inputHash, actor, result));
    return { ...result, fechado_cents: input.fechado_cents };
  });
}

/**
 * closeEventEdition: retornado → fechado, pela coordenação. O recibo leva a
 * edição e a chave, como o do retorno.
 */
export async function closeEventEditionTransaction(db: Firestore, input: FecharEdicao, actor: OperationalActor): Promise<ResultadoDoFechamento> {
  const opRef = db.collection(OPERATIONS_COLLECTION).doc(`op_evento_close_${digest({ edition: input.edition_id, nonce: input.idempotency_key })}`);
  const inputHash = digest(input, 64);

  return db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) throw chaveUsada();
      return previous.get("result") as ResultadoDoFechamento;
    }
    const { ref, data } = await lerEdicao(transaction, db, input.edition_id);
    const view = viewDaEdicao(ref.id, data);
    const problema = problemaParaFechar(view.status);
    if (problema) throw new HttpsError("failed-precondition", problema);

    const autor = actorRef(actor);
    const edicao = view.edicao + 1;
    transaction.update(ref, {
      status: "fechado",
      fechada_em: FieldValue.serverTimestamp(),
      edicao,
      updated_by: autor,
      updated_at: FieldValue.serverTimestamp(),
    });
    createEventoEvent(
      transaction,
      db,
      {
        type: "evento.edicao_fechada",
        customer_code: view.customer_code,
        edition_id: ref.id,
        descricao: descricaoDaEdicao(view.event_name, view.label),
        payload: { edition_id: ref.id },
      },
      actor,
    );
    const result: ResultadoDoFechamento = { id: ref.id, status: "fechado", edicao };
    transaction.create(opRef, reciboDe(opRef.id, "evento.close", ref.id, view.customer_code, inputHash, actor, result));
    return result;
  });
}
