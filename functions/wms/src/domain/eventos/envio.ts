import type { Firestore, Transaction } from "firebase-admin/firestore";

import { createCustomerRequestInTransaction, type CreateOperationalRequestInput, type OperationalActor } from "../operations.js";

import type { EdicaoView, MomentoView } from "./edicao.js";
import { descricaoDaEdicao } from "./edicao-gravacao.js";

/**
 * O envio da edição do evento com o pedido (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "O envio e o pedido"): a retirada que nasce da edição, na mesma transação
 * do envio, pelo deps.criarSolicitacao de sendEventEditionTransaction. A
 * chave evento:<id> dá à solicitação um id determinístico (creq_ e o digest
 * do cliente e da chave, em operations.ts): repetir o envio devolve a mesma,
 * sem segunda reserva. O saldo é o da conta de sempre, e a falta recusa o
 * envio inteiro, com a frase de createCustomerRequestTransaction.
 */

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
 * com o que o pedido usa. Campo sem valor fica fora, nunca undefined.
 */
export function solicitacaoDaEdicao(edicao: EdicaoView): CreateOperationalRequestInput {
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
    items: edicao.itens.map((item) => ({
      sku_code: item.sku_code,
      ...(item.client_item_code ? { client_item_code: item.client_item_code } : {}),
      product_name: item.product_name,
      quantity: item.quantity,
    })),
    attachments: [],
    customer_code: edicao.customer_code,
    idempotency_key: chaveDaSolicitacaoDaEdicao(edicao.id),
    event_edition_id: edicao.id,
  };
}

/**
 * O deps.criarSolicitacao do envio: cria a solicitação na transação do
 * envio, depois das leituras dele e antes de qualquer escrita, e devolve o id
 * e o número que a edição guarda em `pedido`.
 */
export function criarSolicitacaoDaEdicao(
  db: Firestore,
  actor: OperationalActor,
): (transaction: Transaction, edicao: EdicaoView) => Promise<{ request_id: string; request_number: string }> {
  return async (transaction, edicao) => {
    const criada = await createCustomerRequestInTransaction(transaction, db, solicitacaoDaEdicao(edicao), actor);
    return { request_id: String(criada.id), request_number: String(criada.request_number) };
  };
}
