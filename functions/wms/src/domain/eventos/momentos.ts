import { createHash } from "node:crypto";

import { FieldValue, type DocumentReference, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { assertLegacyStockWritable } from "../furniture-legacy.js";
import { advanceWarehouseTaskTransaction, type OperationalActor } from "../operations.js";

import { LIMITES, ROTULO_DO_MOMENTO, type OrigemDoFeito, type StatusDaEdicao, type TipoDeMomento } from "./dominio.js";
import { viewDaEdicao, type EdicaoView, type FeitoDoMomentoView, type MomentoView } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, actorRef, descricaoDaEdicao, idDeDocumento, type ActorRef } from "./edicao-gravacao.js";
import { createEventoEvent } from "./eventos-auditoria.js";

/**
 * O registro dos momentos da edição do evento (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "O registro dos momentos" e "Os status e quem move cada um"): a Dutelog
 * registra o início, o fim e a observação de cada momento pela ficha da
 * Armazenagem, e corrige a hora digitada errada. A hora que veio do pedido
 * (a entrega) ou do retorno não se corrige: só a observação muda.
 *
 * A entrega no local com pedido se registra pela própria ficha: quem levou e
 * a placa fazem a remessa sair e chegar (advanceWarehouseTaskTransaction,
 * uma transação por passo, como concluirDeOndeEsta em pick-progress.ts), e o
 * gancho da entrega (confirmacao.ts, entregarEdicaoNaExpedicao) grava o feito
 * com a origem pedido e leva a edição ao evento. Esta parte nunca escreve
 * esse feito: depois das transições, só acrescenta a observação. Tudo se
 * confere antes das transições, com a edição e a remessa lidas fora da
 * transação, e de novo na transação da edição. A chave de cada passo da
 * remessa leva a da chamada: a repetição da mesma chamada depois de uma queda
 * entre os passos e a transação da edição acha o recibo do passo e segue para
 * a transação da edição (grava a observação); outra chamada, com a remessa já
 * entregue, continua recusando.
 *
 * Na edição sem pedido (só coleta), o primeiro registro da entrega no local
 * ou do evento a leva ao evento. O recibo (operational_operations) guarda só
 * ids, o status e os passos da entrega: a edição tem o contato no local, e a
 * observação é texto livre; a repetição relê a edição.
 */

type Data = Record<string, unknown>;

const ID_DO_MOMENTO = /^mo_[0-9a-f]{8}$/;
const SHIPMENTS_COLLECTION = "shipments";

const instante = z.string().datetime({ offset: true }).nullish();

/** A entrada de registerEventMoment: o início, o fim, a observação ou a entrega do pedido, e a correção com a versão. */
export const RegistrarMomentoSchema = z
  .object({
    edition_id: z.string().trim().min(1).max(120),
    momento_id: z.string().regex(ID_DO_MOMENTO),
    inicio: instante,
    fim: instante,
    observacao: z.string().trim().max(LIMITES.observacaoDoMomento).nullish(),
    entrega: z
      .object({
        quem_levou: z.string().trim().min(1).max(120),
        placa: z.string().trim().min(1).max(20),
        quem_recebeu: z.string().trim().max(120).nullish(),
      })
      .strict()
      .optional(),
    corrigir: z.boolean().optional(),
    expected_edicao: z.number().int().min(1).optional(),
    idempotency_key: z.string().trim().min(8).max(200),
  })
  .strict()
  .refine((value) => value.inicio != null || value.fim != null || value.observacao != null || value.entrega != null, {
    message: "Informe o início, o fim ou a observação",
    path: ["inicio"],
  })
  .refine((value) => !value.corrigir || value.expected_edicao !== undefined, {
    message: "Informe a versão da edição para corrigir",
    path: ["expected_edicao"],
  });

export type RegistrarMomento = z.output<typeof RegistrarMomentoSchema>;

/**
 * O rótulo da `observacao` da raiz nesta callable, que a linha de
 * registerEventMoment passa a `entradaDe`: cada callable passa o mapa dela
 * (o retorno, `ROTULOS_DO_RETORNO`, na parte 9), e nenhuma grava `observacao`
 * em ROTULO_DO_CAMPO.
 */
export const ROTULOS_DO_REGISTRO: Record<string, string> = { observacao: "a observação do momento" };

/** O feito gravado no momento: os instantes em ISO, de onde veio e quem registrou. */
export type FeitoDoMomento = {
  inicio: string;
  fim: string | null;
  observacao: string | null;
  origem: OrigemDoFeito;
  registrado_por: ActorRef;
  registrado_em: string;
  corrigido_em: string | null;
};

/** A remessa do pedido: ainda sem ela (o pedido não foi separado e embalado), por sair, saiu ou chegou. */
export type StatusDaRemessa = "nao_separado" | "ready_to_dispatch" | "dispatched" | "delivered";

const STATUS_DA_REMESSA: readonly StatusDaRemessa[] = ["ready_to_dispatch", "dispatched", "delivered"];

export function statusDaRemessa(remessa: Record<string, unknown> | null): StatusDaRemessa {
  if (!remessa) return "nao_separado";
  const status = String(remessa.status ?? "").trim().toLowerCase();
  return (STATUS_DA_REMESSA as readonly string[]).includes(status) ? (status as StatusDaRemessa) : "nao_separado";
}

// ------------------------------------------------------------------ as regras

/** O nome do momento nas frases: o rótulo do outro, ou o do tipo. */
function rotuloDe(momento: Pick<MomentoView, "tipo" | "rotulo">): string {
  return momento.tipo === "outro" ? momento.rotulo ?? ROTULO_DO_MOMENTO.outro : ROTULO_DO_MOMENTO[momento.tipo];
}

const veio = (valor: string | null | undefined): valor is string => valor != null;

/** A entrega no local de uma edição com pedido: a hora vem da entrega do pedido. */
function entregaDoPedido(edicao: EdicaoView, momento: MomentoView): boolean {
  return momento.tipo === "entrega_no_local" && Boolean(edicao.pedido?.order_id);
}

/**
 * A primeira recusa do registro, ou null. `remessa` é o status da remessa do
 * pedido, lido antes das transições da entrega (null no momento que não é a
 * entrega no local com pedido).
 */
export function problemaDoRegistro(edicao: EdicaoView, momento: MomentoView, input: RegistrarMomento, remessa: StatusDaRemessa | null): string | null {
  if (edicao.status === "fechado" || edicao.status === "cancelado") return "A edição já está fechada.";
  if (edicao.status === "rascunho" || edicao.status === "enviado") return "A edição ainda não foi confirmada.";
  if (momento.tipo === "retorno_ao_estoque") return "O retorno ao estoque é registrado em Registrar o retorno.";
  const rotulo = rotuloDe(momento);
  const feito = momento.feito;
  const comPedido = entregaDoPedido(edicao, momento);
  if (input.corrigir) {
    if (!feito) return `${rotulo} ainda não foi registrado.`;
    if (feito.origem !== "registro" && (veio(input.inicio) || veio(input.fim))) {
      return `A hora de ${rotulo} veio do ${feito.origem === "pedido" ? "pedido" : "retorno"}: só a observação muda.`;
    }
  } else {
    if (input.entrega && !comPedido) return "Só a entrega no local com pedido leva quem levou e a placa.";
    if (input.entrega && remessa === "delivered") return `${rotulo} já foi registrado.`;
    if (veio(input.inicio) && feito) return `${rotulo} já foi registrado.`;
    if (veio(input.fim) && !feito && !veio(input.inicio)) return `Registre o início de ${rotulo} antes do fim.`;
    if (veio(input.fim) && !momento.previsto.ate && momento.tipo !== "outro") return `${rotulo} não tem fim previsto.`;
    if (veio(input.fim) && feito?.fim) return `O fim de ${rotulo} já foi registrado.`;
    // A entrega com pedido ganha o feito pelo gancho da entrega: as recusas do pedido, abaixo, dizem o que falta.
    if ((veio(input.observacao) || input.entrega) && !feito && !veio(input.inicio) && !comPedido) {
      return `Registre o início de ${rotulo} antes da observação.`;
    }
    if (comPedido && remessa !== "delivered") {
      if (remessa === "nao_separado") return "O pedido ainda não foi separado.";
      if (!input.entrega) return "Informe quem levou e a placa.";
      if (veio(input.inicio) || veio(input.fim)) return `A hora de ${rotulo} veio do pedido: só a observação muda.`;
    }
  }
  const inicio = input.inicio ?? feito?.inicio ?? null;
  const fim = input.fim ?? feito?.fim ?? null;
  if (inicio && fim && new Date(fim).getTime() < new Date(inicio).getTime()) return `O fim de ${rotulo} está antes do início.`;
  return null;
}

const emIso = (valor: string) => new Date(valor).toISOString();

/** O texto da observação que se grava: o vazio apaga. */
const observacaoGravada = (valor: string) => valor.trim() || null;

/**
 * O feito depois do registro (puro): o início cria o feito com a origem
 * registro; o fim é a segunda escrita; a correção reescreve o que veio,
 * mantém a origem e grava corrigido_em; só a observação troca só ela. A
 * entrega do pedido não mexe no feito que o gancho gravou.
 */
export function feitoDepoisDoRegistro(feito: FeitoDoMomento | null, input: RegistrarMomento, por: ActorRef, agora: string): FeitoDoMomento {
  if (!feito) {
    if (!veio(input.inicio)) throw new HttpsError("internal", "O momento sem início não tem o que registrar.");
    return {
      inicio: emIso(input.inicio),
      fim: veio(input.fim) ? emIso(input.fim) : null,
      observacao: veio(input.observacao) ? observacaoGravada(input.observacao) : null,
      origem: "registro",
      registrado_por: por,
      registrado_em: agora,
      corrigido_em: null,
    };
  }
  const novo: FeitoDoMomento = { ...feito };
  if (input.corrigir && veio(input.inicio)) novo.inicio = emIso(input.inicio);
  if (veio(input.fim)) novo.fim = emIso(input.fim);
  if (veio(input.observacao)) novo.observacao = observacaoGravada(input.observacao);
  if (input.corrigir) novo.corrigido_em = agora;
  return novo;
}

/** A edição sem pedido vai ao evento no primeiro registro da entrega no local ou do evento; com pedido, quem leva é a entrega do pedido. */
export function statusDepoisDoRegistro(status: StatusDaEdicao, tipo: TipoDeMomento, comPedido: boolean): StatusDaEdicao {
  if (status === "confirmado" && !comPedido && (tipo === "entrega_no_local" || tipo === "evento")) return "no_evento";
  return status;
}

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

function registro(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
}

function lista(value: unknown): Data[] {
  return Array.isArray(value) ? value.map(registro) : [];
}

const edicaoNaoEncontrada = () => new HttpsError("not-found", "Edição não encontrada.");
const momentoNaoEncontrado = () => new HttpsError("not-found", "Momento não encontrado.");
const chaveUsada = () => new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
const edicaoMudou = () => new HttpsError("failed-precondition", "A edição mudou em outra aba");

/** A edição na transação, de qualquer cliente: quem registra é a equipe (as partes 9, 10 e 13 também a leem daqui). */
export async function lerEdicao(transaction: Transaction, db: Firestore, editionId: string): Promise<{ ref: DocumentReference; data: Data }> {
  if (!idDeDocumento(editionId)) throw edicaoNaoEncontrada();
  const ref = db.collection(EDICOES_COLLECTION).doc(editionId);
  const snapshot = await transaction.get(ref);
  const data = snapshot.data();
  if (!snapshot.exists || !data) throw edicaoNaoEncontrada();
  await assertLegacyStockWritable(transaction, db, data.customer_code);
  return { ref, data };
}

/** A edição fora da transação: a leitura que confere antes das transições e a releitura depois. */
async function lerEdicaoFora(db: Firestore, editionId: string): Promise<{ ref: DocumentReference; data: Data }> {
  if (!idDeDocumento(editionId)) throw edicaoNaoEncontrada();
  const ref = db.collection(EDICOES_COLLECTION).doc(editionId);
  const snapshot = await ref.get();
  const data = snapshot.data();
  if (!snapshot.exists || !data) throw edicaoNaoEncontrada();
  return { ref, data };
}

/** A remessa do pedido, fora de cancelled (o filtro na memória: uma igualdade só, sem índice composto). */
async function lerRemessa(db: Firestore, orderId: string): Promise<{ id: string; data: Data } | null> {
  const remessas = await db.collection(SHIPMENTS_COLLECTION).where("order_id", "==", orderId).get();
  const remessa = remessas.docs.find((documento) => String(documento.get("status") ?? "").toLowerCase() !== "cancelled");
  return remessa ? { id: remessa.id, data: remessa.data() } : null;
}

// ------------------------------------------------------------------ registrar

export type PassosDaEntrega = { dispatched: boolean; delivered: boolean };

export type ResultadoDoRegistro = {
  id: string;
  momento_id: string;
  status: StatusDaEdicao;
  feito: FeitoDoMomentoView;
  entrega: PassosDaEntrega | null;
  edition: EdicaoView;
};

type ReciboDoRegistro = { id: string; momento_id: string; status: StatusDaEdicao; entrega: PassosDaEntrega | null };

/** A resposta com a edição relida: o feito é o do momento como está gravado. */
async function resposta(db: Firestore, recibo: ReciboDoRegistro): Promise<ResultadoDoRegistro> {
  const { ref, data } = await lerEdicaoFora(db, recibo.id);
  const edition = viewDaEdicao(ref.id, data);
  const feito = edition.cronograma.find((momento) => momento.id === recibo.momento_id)?.feito;
  if (!feito) throw momentoNaoEncontrado();
  return { ...recibo, feito, edition };
}

/**
 * registerEventMoment: o início, o fim ou a observação de um momento, a
 * correção (com a versão) ou a entrega do pedido pela ficha. O recibo se lê
 * antes de tudo, para a repetição não rodar as transições, e de novo como
 * primeira leitura da transação.
 */
export async function registerEventMomentTransaction(db: Firestore, input: RegistrarMomento, actor: OperationalActor): Promise<ResultadoDoRegistro> {
  const opRef = db
    .collection(OPERATIONS_COLLECTION)
    .doc(`op_evento_momento_${digest({ edition: input.edition_id, momento: input.momento_id, nonce: input.idempotency_key })}`);
  const inputHash = digest(input, 64);

  const anterior = await opRef.get();
  if (anterior.exists) {
    if (anterior.get("input_hash") !== inputHash) throw chaveUsada();
    return resposta(db, anterior.get("result") as ReciboDoRegistro);
  }

  // A conferência antes das transições: a recusa da entrega vem desta parte, não do avanço da remessa.
  const lida = await lerEdicaoFora(db, input.edition_id);
  const antes = viewDaEdicao(lida.ref.id, lida.data);
  if (input.expected_edicao !== undefined && antes.edicao !== input.expected_edicao) throw edicaoMudou();
  const momentoAntes = antes.cronograma.find((momento) => momento.id === input.momento_id);
  if (!momentoAntes) throw momentoNaoEncontrado();
  const orderId = entregaDoPedido(antes, momentoAntes) ? antes.pedido?.order_id ?? null : null;
  const remessaLida = orderId ? await lerRemessa(db, orderId) : null;
  const taskUid = remessaLida ? `shipping:${remessaLida.id}` : null;
  // A chave de cada passo é desta edição e desta chamada: a repetição da mesma chamada acha os passos que já rodaram.
  const chaveDoPasso = (status: string) => `evento:${input.edition_id}:${taskUid}:${status}:${digest(input.idempotency_key, 16)}`;
  const passoJaFeito = async (status: string) =>
    (await db.collection(OPERATIONS_COLLECTION).doc(`op_advance_${digest({ task: taskUid, operationNonce: chaveDoPasso(status) })}`).get()).exists;
  let remessa = orderId ? statusDaRemessa(remessaLida?.data ?? null) : null;

  // A queda entre os passos da remessa e a transação da edição: a remessa já chegou por esta chamada (o recibo
  // do passo dispatched com a chave dela existe), e a repetição segue para a transação da edição, com a remessa
  // como esta chamada a encontrou, em vez de recusar a entrega como já registrada.
  let entrega: PassosDaEntrega | null = null;
  if (input.entrega && !input.corrigir && taskUid && remessa === "delivered" && (await passoJaFeito("dispatched"))) {
    entrega = { dispatched: await passoJaFeito("ready_to_dispatch"), delivered: true };
    remessa = entrega.dispatched ? "ready_to_dispatch" : "dispatched";
  }
  const problemaAntes = problemaDoRegistro(antes, momentoAntes, input, remessa);
  if (problemaAntes) throw new HttpsError("failed-precondition", problemaAntes);

  // A entrega do pedido: a remessa sai (se ainda não saiu) e chega, cada passo na transação dele.
  if (!entrega && input.entrega && !input.corrigir && taskUid && (remessa === "ready_to_dispatch" || remessa === "dispatched")) {
    if (remessa === "ready_to_dispatch") {
      await advanceWarehouseTaskTransaction(
        db,
        {
          task_uid: taskUid,
          expected_status: "ready_to_dispatch",
          idempotency_key: chaveDoPasso("ready_to_dispatch"),
          operation: { carrier: "Dutelog", driver_name: input.entrega.quem_levou, vehicle_plate: input.entrega.placa },
        },
        actor,
      );
    }
    await advanceWarehouseTaskTransaction(
      db,
      {
        task_uid: taskUid,
        expected_status: "dispatched",
        idempotency_key: chaveDoPasso("dispatched"),
        operation: { proof_reference: input.entrega.quem_recebeu || "Entrega própria Dutelog", delivery_notes: "Recebido pelo cliente." },
      },
      actor,
    );
    // A saída pode ter sido desta chamada antes de uma queda: o recibo do passo diz.
    entrega = { dispatched: remessa === "ready_to_dispatch" || (await passoJaFeito("ready_to_dispatch")), delivered: true };
  }

  const recibo = await db.runTransaction(async (transaction) => {
    const previous = await transaction.get(opRef);
    if (previous.exists) {
      if (previous.get("input_hash") !== inputHash) throw chaveUsada();
      return previous.get("result") as ReciboDoRegistro;
    }
    const { ref, data } = await lerEdicao(transaction, db, input.edition_id);
    const view = viewDaEdicao(ref.id, data);
    // As transições desta chamada sobem a versão pelo gancho da entrega: a versão já se conferiu antes delas.
    if (!entrega && input.expected_edicao !== undefined && view.edicao !== input.expected_edicao) throw edicaoMudou();
    const cronograma = lista(data.cronograma);
    const indice = cronograma.findIndex((momento) => momento.id === input.momento_id);
    const momento = view.cronograma[indice];
    if (indice < 0 || !momento) throw momentoNaoEncontrado();
    // A remessa conferida antes das transições: depois delas, o gancho já gravou o feito da entrega.
    const problema = problemaDoRegistro(view, momento, input, remessa);
    if (problema) throw new HttpsError("failed-precondition", problema);

    const agora = new Date().toISOString();
    const autor = actorRef(actor);
    const feitoGravado = cronograma[indice]!.feito ? (cronograma[indice]!.feito as FeitoDoMomento) : null;
    const feito = feitoDepoisDoRegistro(feitoGravado, input, autor, agora);
    const status = statusDepoisDoRegistro(view.status, momento.tipo, Boolean(view.pedido?.order_id));
    transaction.update(ref, {
      cronograma: cronograma.map((gravado, posicao) => (posicao === indice ? { ...gravado, feito } : gravado)),
      status,
      edicao: view.edicao + 1,
      updated_by: autor,
      updated_at: FieldValue.serverTimestamp(),
    });
    const descricao = descricaoDaEdicao(view.event_name, view.label);
    const auditoria = (type: "evento.momento_registrado" | "evento.momento_corrigido" | "evento.edicao_no_evento", payload: Data) =>
      createEventoEvent(transaction, db, { type, customer_code: view.customer_code, edition_id: ref.id, descricao, payload }, actor);
    if (input.corrigir && feitoGravado) {
      auditoria("evento.momento_corrigido", {
        edition_id: ref.id,
        momento_id: momento.id,
        de: { inicio: feitoGravado.inicio, fim: feitoGravado.fim ?? null },
        para: { inicio: feito.inicio, fim: feito.fim },
      });
    } else {
      auditoria("evento.momento_registrado", {
        edition_id: ref.id,
        momento_id: momento.id,
        tipo: momento.tipo,
        inicio: feito.inicio,
        fim: feito.fim,
        origem: feito.origem,
      });
    }
    if (status !== view.status) {
      auditoria("evento.edicao_no_evento", { edition_id: ref.id, order_id: null, entregue_em: feito.inicio });
    }
    const result: ReciboDoRegistro = { id: ref.id, momento_id: momento.id, status, entrega };
    transaction.create(opRef, {
      id: opRef.id,
      kind: input.corrigir ? "evento.moment.correct" : "evento.moment.register",
      target_id: ref.id,
      customer_code: view.customer_code,
      input_hash: inputHash,
      status: "completed",
      actor: actorFields(actor),
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
  // A edição tem o contato no local: o recibo não a guarda, e as duas rotas a releem.
  return resposta(db, recibo);
}
