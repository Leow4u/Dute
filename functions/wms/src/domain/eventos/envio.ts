import type { Firestore, Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import {
  cancelWarehouseOrderTransaction,
  createCustomerRequestInTransaction,
  decideCustomerRequestTransaction,
  type CreateOperationalRequestInput,
  type OperationalActor,
} from "../operations.js";

import { camposDaSolicitacao, viewDaEdicao, type CancelarEdicao, type EdicaoView, type ItemView } from "./edicao.js";
import {
  COORDENACAO,
  cancelEventEditionTransaction,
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
 * cancelamento (cancelarEdicaoComSolicitacao, a porta de cancelEventEdition)
 * vai pela edição lida: com a solicitação aberta, é a decisão dela; com o
 * pedido aprovado, o cancelamento do pedido; nos dois, o gancho da parte 7
 * cancela a edição na mesma transação.
 */

const SOLICITACOES_COLLECTION = "customer_requests";

/** A chave de idempotência da solicitação da edição. */
export function chaveDaSolicitacaoDaEdicao(editionId: string): string {
  return `evento:${editionId}`;
}

/**
 * A solicitação de retirada da edição: o título, a descrição, o destino e o
 * prazo de camposDaSolicitacao (edicao.ts, que o patch depois do envio usa
 * para a solicitação acompanhar a edição) e um item por item da edição, só
 * com o que o pedido usa. O código e o nome do item são os do estoque de
 * agora (`doEstoque`, de client_inventory) quando ele os tem; sem ele, ou sem
 * o campo, os da edição. Campo sem valor fica fora, nunca undefined.
 */
export function solicitacaoDaEdicao(
  edicao: EdicaoView,
  doEstoque?: ReadonlyMap<string, { client_item_code: string | null; product_name: string | null }>,
): CreateOperationalRequestInput {
  const { title, description, destination, due_at } = camposDaSolicitacao(edicao);
  return {
    type: "retirada",
    priority: "normal",
    title,
    description,
    ...(destination !== null ? { destination } : {}),
    ...(due_at !== null ? { due_at } : {}),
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

/** O motivo curto recusa como o "Cancelar pedido" (interpretarCancelamento, order-cancel.ts): ao menos 3 letras. */
const MOTIVO_MINIMO_DO_PEDIDO = 3;

/**
 * O cancelEventEdition (spec, "Os status e quem move cada um", `cancelado`),
 * pela edição lida numa transação só de leitura, nesta ordem:
 * - a edição que não existe para o cliente vai à transação da parte 2, que
 *   devolve o recibo da exclusão ou recusa "Edição não encontrada.";
 * - a edição já cancelada com pedido.cancelado_em (pelo gancho da decisão ou
 *   do cancelamento do pedido, parte 7) resolve "cancelada" sem gravar: é a
 *   repetição de um cancelamento com pedido, cujo recibo é o da decisão ou o
 *   do pedido, ou o cancelamento já feito em Pedidos ou em Portal › Pedidos;
 * - a coordenação precisa do motivo em enviado, confirmado e separado, antes
 *   de qualquer escrita; o rascunho continua sendo excluído sem ele;
 * - a enviada com a solicitação aberta: a decisão dela é o ato inteiro (o
 *   cliente a cancela, como cancelCustomerOrder; a coordenação, com o motivo,
 *   a recusa), porque o gancho cancela a edição na mesma transação. A decisão
 *   que entra entre a leitura e o decide (a aprovação, ou a outra pessoa que
 *   cancela) dá a frase do estado de agora, e não a técnica do decide; quem
 *   perde a corrida da mesma edição lê "A edição já foi cancelada.", para o
 *   autor e o motivo da edição serem os da solicitação. A solicitação já
 *   cancelada ou recusada antes dos ganchos, e a que não existe, ficam com a
 *   transação da parte 2, que a relê e recusa "A edição mudou em outra aba"
 *   com ela aberta; a aprovada recusa sem decidir nada, com a frase do papel;
 * - a confirmada e a separada com pedido: só a coordenação, com o motivo de ao
 *   menos 3 letras, pelo cancelamento do pedido (cancelWarehouseOrderTransaction,
 *   com a chave evento:cancel:<chave>), que devolve o separado à EXPEDICAO e
 *   cancela a edição no gancho;
 * - o resto (o rascunho, a enviada e a confirmada sem pedido, no_evento em
 *   diante) é a transação da parte 2, com a frase de cada status.
 * A primeira transação é a leitura; a segunda, a que cancela.
 */
export async function cancelarEdicaoComSolicitacao(
  db: Firestore,
  input: NoCliente<CancelarEdicao>,
  actor: AtorDoCliente,
): Promise<ResultadoDoCancelamento> {
  const edicao = await edicaoParaCancelar(db, input);
  if (!edicao) return cancelEventEditionTransaction(db, input, actor);
  const cancelada: ResultadoDoCancelamento = { id: input.id, resultado: "cancelada" };
  if (edicao.status === "cancelado" && edicao.pedido?.cancelado_em) return cancelada;
  const daCoordenacao = COORDENACAO.includes(actor.role);
  // O motivo antes de qualquer decisão: sem ele, a solicitação seria recusada, ou o pedido cancelado, sem o porquê.
  if (daCoordenacao && !input.motivo && (edicao.status === "enviado" || edicao.status === "confirmado" || edicao.status === "separado")) {
    throw new HttpsError("invalid-argument", "Informe o motivo");
  }

  const requestId = edicao.status === "enviado" ? edicao.pedido?.request_id ?? null : null;
  if (requestId) {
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
        return cancelada;
      } catch (erro) {
        // Outra decisão entrou entre a leitura e o decide ("Status divergente…", ou a chave
        // evento-cancel:<id> usada pela outra pessoa): vale o estado de agora.
        if (!(erro instanceof HttpsError) || (erro.code !== "failed-precondition" && erro.code !== "already-exists")) throw erro;
        const agora = await statusDaSolicitacao(db, requestId);
        if (agora === "open") throw erro;
        if (agora !== null && agora !== "cancelled" && agora !== "rejected") throw solicitacaoJaDecidida(actor, agora);
        // A chave usada com outro conteúdo é o cancelamento desta mesma edição pela outra pessoa,
        // cuja decisão já cancelou a edição: quem perde não grava a edição.
        if (erro.code === "already-exists") throw new HttpsError("failed-precondition", "A edição já foi cancelada.");
      }
    } else if (status !== null && status !== "cancelled" && status !== "rejected") {
      throw solicitacaoJaDecidida(actor, status);
    }
    return cancelEventEditionTransaction(db, input, actor);
  }

  const orderId = edicao.status === "confirmado" || edicao.status === "separado" ? edicao.pedido?.order_id ?? null : null;
  if (orderId) {
    if (!daCoordenacao) throw new HttpsError("failed-precondition", "Só a coordenação cancela uma edição confirmada.");
    const motivo = input.motivo ?? "";
    if (motivo.length < MOTIVO_MINIMO_DO_PEDIDO) throw new HttpsError("invalid-argument", "Informe o motivo do cancelamento.");
    // Sem interpretarCancelamento: a chave dele vai até 200, e evento:cancel:<chave> passaria disso.
    await cancelWarehouseOrderTransaction(
      db,
      { order_id: orderId, reason: motivo.replace(/\s+/g, " "), idempotency_key: `evento:cancel:${input.idempotency_key}` },
      actor,
    );
    return cancelada;
  }
  return cancelEventEditionTransaction(db, input, actor);
}
