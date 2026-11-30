import type { Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import {
  createCustomerRequestInTransaction,
  decideCustomerRequestTransaction,
  type CreateOperationalRequestInput,
  type OperationalActor,
} from "../operations.js";

import { viewDaEdicao, type CancelarEdicao, type EdicaoView, type ItemView, type MomentoView } from "./edicao.js";
import {
  COORDENACAO,
  cancelEventEditionTransaction,
  descricaoDaEdicao,
  lerEdicaoDoCliente,
  tamanhoETipoDosItens,
  type AtorDoCliente,
  type NoCliente,
  type ResultadoDoCancelamento,
} from "./edicao-gravacao.js";

/**
 * O envio da edição do evento com o pedido (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "O envio e o pedido"): a retirada que nasce da edição, na mesma transação
 * do envio, pelo deps.criarSolicitacao de sendEventEditionTransaction. A
 * chave evento:<id> dá à solicitação um id determinístico (creq_ e o digest
 * do cliente e da chave, em operations.ts): repetir o envio devolve a mesma,
 * sem segunda reserva. O saldo é o da conta de sempre, e a falta recusa o
 * envio inteiro, com a frase de createCustomerRequestTransaction. O código e
 * o nome de cada item são os do estoque de agora (client_inventory): o item
 * cujo código mudou depois que entrou no evento recusa o envio. O
 * cancelamento da enviada decide a solicitação antes da transação da edição
 * (cancelarEdicaoComSolicitacao, a porta de cancelEventEdition).
 */

const SOLICITACOES_COLLECTION = "customer_requests";

/** A chave de idempotência da solicitação da edição. */
export function chaveDaSolicitacaoDaEdicao(editionId: string): string {
  return `evento:${editionId}`;
}

/**
 * O prazo da entrega no local, no fuso de São Paulo, como o Envios do portal
 * monta o due_at. Sem a data e a hora da entrega, sem prazo: a hora não vem
 * de outro momento. No envio com itens do estoque, problemaParaEnviar já
 * exigiu as duas.
 */
function prazoDaEntrega(cronograma: readonly MomentoView[]): string | undefined {
  const entrega = cronograma.find((momento) => momento.tipo === "entrega_no_local");
  if (!entrega?.previsto.data || !entrega.previsto.hora) return undefined;
  const instante = new Date(`${entrega.previsto.data}T${entrega.previsto.hora}:00-03:00`);
  return Number.isNaN(instante.getTime()) ? undefined : instante.toISOString();
}

/**
 * A solicitação de retirada da edição: o título "Evento · nome · label" (a
 * linha de Pedidos › Para aprovar), a descrição com a entrega, o destino com
 * o endereço, o prazo da entrega no local e um item por item da edição, só
 * com o que o pedido usa. O código e o nome do item são os do estoque de
 * agora (`doEstoque`, de client_inventory) quando ele os tem; sem ele, ou sem
 * o campo, os da edição. Campo sem valor fica fora, nunca undefined.
 */
export function solicitacaoDaEdicao(
  edicao: EdicaoView,
  doEstoque?: ReadonlyMap<string, { client_item_code: string | null; product_name: string | null }>,
): CreateOperationalRequestInput {
  const nome = edicao.event_name;
  const { local, endereco } = edicao.onde;
  const destino = [local, endereco].filter(Boolean).join(" · ");
  const prazo = prazoDaEntrega(edicao.cronograma);
  return {
    type: "retirada",
    priority: "normal",
    title: `Evento · ${descricaoDaEdicao(nome, edicao.label)}`,
    description: `Evento ${nome}${edicao.label ? `, edição ${edicao.label}` : ""}${local ? `: entrega em ${local}` : ""}`,
    ...(destino ? { destination: destino } : {}),
    ...(prazo ? { due_at: prazo } : {}),
    items: edicao.itens.map((item) => {
      const noEstoque = doEstoque?.get(item.sku_code);
      const codigo = noEstoque?.client_item_code ?? item.client_item_code;
      return {
        sku_code: item.sku_code,
        ...(codigo ? { client_item_code: codigo } : {}),
        product_name: noEstoque?.product_name ?? item.product_name,
        quantity: item.quantity,
      };
    }),
    attachments: [],
    customer_code: edicao.customer_code,
    idempotency_key: chaveDaSolicitacaoDaEdicao(edicao.id),
    event_edition_id: edicao.id,
  };
}

/** O item da edição nas frases: o nome, com o tamanho quando há. */
function nomeDoItem(item: ItemView): string {
  return item.size ? `${item.product_name} · ${item.size}` : item.product_name;
}

/**
 * O deps.criarSolicitacao do envio: cria a solicitação na transação do
 * envio, depois das leituras dele e antes de qualquer escrita, e devolve o id
 * e o número que a edição guarda em `pedido`. Antes, lê o estoque de agora
 * (client_inventory) dos SKUs da edição. O item cujo código do cliente mudou
 * depois que entrou no evento (o código corrigido pela Dutelog, ou o SKU que
 * virou outro produto depois de uma zeragem) recusa, sem gravar nada: a
 * reserva seria de outra peça, ou com o código errado. O SKU sem projeção
 * segue, e a conta do saldo recusa o que não tem saldo. A solicitação leva o
 * código e o nome do estoque.
 */
export function criarSolicitacaoDaEdicao(
  db: Firestore,
  actor: OperationalActor,
): (transaction: Transaction, edicao: EdicaoView) => Promise<{ request_id: string; request_number: string }> {
  return async (transaction, edicao) => {
    const doEstoque = await tamanhoETipoDosItens(transaction, db, edicao.customer_code, edicao.itens.map((item) => item.sku_code));
    const mudou = edicao.itens.find((item) => {
      const noEstoque = doEstoque.get(item.sku_code);
      return noEstoque !== undefined && (noEstoque.client_item_code ?? "") !== (item.client_item_code ?? "");
    });
    if (mudou) {
      throw new HttpsError("failed-precondition", `O item ${nomeDoItem(mudou)} mudou no estoque depois que entrou no evento: tire e escolha de novo.`);
    }
    const criada = await createCustomerRequestInTransaction(transaction, db, solicitacaoDaEdicao(edicao, doEstoque), actor);
    return { request_id: String(criada.id), request_number: String(criada.request_number) };
  };
}

// ---------------------------------------------------------------- cancelar

/**
 * A edição que decide o caminho do cancelamento, lida numa transação só de
 * leitura. A que não existe para o cliente (o rascunho já excluído, na
 * repetição com a mesma chave) fica com a transação da parte 2, que devolve o
 * recibo da exclusão ou recusa "Edição não encontrada.".
 */
async function edicaoParaCancelar(db: Firestore, input: NoCliente<CancelarEdicao>): Promise<EdicaoView | null> {
  try {
    return await db.runTransaction(
      async (transaction) => {
        const { ref, data } = await lerEdicaoDoCliente(transaction, db, input.id, input.customer_code);
        return viewDaEdicao(ref.id, data);
      },
      { readOnly: true },
    );
  } catch (erro) {
    if (erro instanceof HttpsError && erro.code === "not-found") return null;
    throw erro;
  }
}

/** O status da solicitação como o decide o lê, ou null quando ela não existe. */
async function statusDaSolicitacao(db: Firestore, requestId: string): Promise<string | null> {
  const solicitacao = await db.collection(SOLICITACOES_COLLECTION).doc(requestId).get();
  return solicitacao.exists ? String(solicitacao.get("status") || "open").trim().toLowerCase() : null;
}

/** A solicitação que a Dutelog já decidiu de outro jeito (aprovada, encerrada) não se cancela: a frase de cada papel. */
function solicitacaoJaDecidida(actor: AtorDoCliente, status: string): HttpsError {
  return new HttpsError(
    "failed-precondition",
    actor.role === "cliente"
      ? "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe."
      : `Solicitação em ${status} não pode ser rejeitada.`,
  );
}

/**
 * O cancelEventEdition (spec, "Os status e quem move cada um", `cancelado`):
 * a enviada com pedido decide antes a solicitação aberta, pela
 * decideCustomerRequestTransaction de cancelCustomerOrder (o cliente a
 * cancela; a coordenação, com o motivo, a recusa), e só então a transação da
 * edição (parte 2) a cancela, com pedido.cancelado_em. A ordem é de
 * propósito: se a transação da edição falhar, a edição continua enviada e a
 * repetição a cancela, com a solicitação já decidida; na ordem inversa, o
 * armazém poderia aprovar a solicitação de uma edição já cancelada. A
 * transação da edição relê a solicitação e recusa "A edição mudou em outra
 * aba" com ela aberta: o envio que entra depois da leitura daqui não deixa a
 * edição cancelada com a solicitação aberta. A solicitação já cancelada em
 * Portal › Pedidos, ou recusada em Pedidos, não trava, nem a que não existe;
 * a aprovada recusa sem decidir nada, com a frase de cada papel. A decisão
 * que entra entre a leitura e o decide (a aprovação, ou a outra pessoa que
 * cancela) dá a frase do estado de agora, e não a técnica do decide. O
 * rascunho, a enviada sem pedido e os outros status são só a transação da
 * parte 2.
 */
export async function cancelarEdicaoComSolicitacao(
  db: Firestore,
  input: NoCliente<CancelarEdicao>,
  actor: AtorDoCliente,
): Promise<ResultadoDoCancelamento> {
  const edicao = await edicaoParaCancelar(db, input);
  const requestId = edicao?.status === "enviado" ? edicao.pedido?.request_id ?? null : null;
  if (requestId) {
    // O motivo antes da decisão: sem ele, a solicitação seria recusada e a edição ficaria enviada.
    if (COORDENACAO.includes(actor.role) && !input.motivo) throw new HttpsError("invalid-argument", "Informe o motivo");
    // A solicitação que não existe não tem o que decidir: a transação da edição segue sem ela.
    const status = await statusDaSolicitacao(db, requestId);
    if (status === "open") {
      try {
        await decideCustomerRequestTransaction(
          db,
          {
            request_id: requestId,
            action: actor.role === "cliente" ? "cancel" : "reject",
            reason: input.motivo ?? undefined,
            expected_status: "open",
            idempotency_key: `evento-cancel:${input.id}`,
          },
          actor,
        );
      } catch (erro) {
        // Outra decisão entrou entre a leitura e o decide ("Status divergente…", ou a chave
        // evento-cancel:<id> usada pela outra pessoa): vale o estado de agora.
        if (!(erro instanceof HttpsError) || (erro.code !== "failed-precondition" && erro.code !== "already-exists")) throw erro;
        const agora = await statusDaSolicitacao(db, requestId);
        if (agora === "open") throw erro;
        if (agora !== null && agora !== "cancelled" && agora !== "rejected") throw solicitacaoJaDecidida(actor, agora);
      }
    } else if (status !== null && status !== "cancelled" && status !== "rejected") {
      throw solicitacaoJaDecidida(actor, status);
    }
  }
  return cancelEventEditionTransaction(db, input, actor);
}
