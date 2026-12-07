import { itemDoEstoqueDeEventos } from "./estoque.js";
import { createHash } from "node:crypto";

import { FieldValue, type DocumentSnapshot, type Firestore, type Transaction } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { eventPeriodsEnabled } from "../event-periods.js";
import { prepareLegacyEventConversion } from "../event-reservation-migration.js";
import { pedidoJaCancelado } from "../order-cancel.js";
import { readRows, type OperationalActor, type OperationalEventSummary, type Row } from "../operations.js";
import { separarAtePadrao, volumesDaEdicao, type VolumeDaEdicao } from "./confirmacao.js";
import { LIMITES, problemaDoCronograma, type StatusDaEdicao } from "./dominio.js";
import {
  ItemDaEdicaoSchema,
  descricaoDaEdicao,
  iso,
  previstoDoMomento,
  viewDaEdicao,
  type ActorRef,
  type EdicaoView,
  type PedidoView,
} from "./edicao.js";
import { OPERATIONS_COLLECTION, actorRef, idDeDocumento, tamanhoETipoDosItens } from "./edicao-gravacao.js";
import { createEventoEvent, type EventoEventType } from "./eventos-auditoria.js";
import { lerEdicao } from "./momentos.js";

const id = z.string().trim().min(1).max(120).refine(idDeDocumento);
export const AdotarPedidoSchema = z
  .object({
    edition_id: id,
    request_id: id,
    idempotency_key: z.string().trim().min(8).max(200),
  })
  .strict();
export type AdotarPedido = z.infer<typeof AdotarPedidoSchema>;

type ItemSolicitado = Pick<EdicaoView["itens"][number], "sku_code" | "client_item_code" | "product_name" | "quantity">;
type EstoquePorSku = ReadonlyMap<string, { size: string | null; category: string | null }>;
export type FatosDoPedido = {
  solicitacao: {
    id: string;
    status: string;
    type: string;
    request_number: string | null;
    customer_code: string;
    event_edition_id: string | null;
    items: ItemSolicitado[];
  };
  pedido: { id: string; status: string; order_number: string | null; created_at: string | null; delivered_at: string | null } | null;
  remessa: { id: string; status: string; proof_reference: string | null } | null;
  volumes: VolumeDaEdicao[];
  foi: Map<string, number>;
  lacre: string | null;
  separado_em: string | null;
};

const texto = (value: unknown) => (typeof value === "string" ? value.trim() || null : null);
function recusar(message: string): never {
  throw new HttpsError("failed-precondition", message);
}

function solicitacaoDaLinha({ id, data }: Row): FatosDoPedido["solicitacao"] {
  const itens = new Map<string, ItemSolicitado>();
  for (const linha of Array.isArray(data.items) ? data.items : []) {
    const sku = texto(linha?.sku_code);
    const quantity = linha?.quantity;
    if (!sku || !Number.isSafeInteger(quantity) || quantity <= 0) recusar("Confira os itens e as quantidades da solicitação.");
    const anterior = itens.get(sku);
    // A edição e o packing contam por SKU, mesmo quando há mais de uma linha da solicitação.
    if (anterior) anterior.quantity += quantity;
    else
      itens.set(sku, {
        sku_code: sku,
        client_item_code: texto(linha.client_item_code),
        product_name: texto(linha.product_name) ?? sku,
        quantity,
      });
  }
  if (!itens.size || itens.size > LIMITES.itens || [...itens.values()].some((i) => !ItemDaEdicaoSchema.safeParse(i).success)) {
    recusar("Confira os itens e as quantidades da solicitação.");
  }
  return {
    id,
    status: texto(data.status) ?? "",
    type: texto(data.type) ?? "",
    request_number: texto(data.request_number),
    customer_code: texto(data.customer_code) ?? "",
    event_edition_id: texto(data.event_edition_id),
    items: [...itens.values()],
  };
}

export function fatosDoPedido(
  edicao: EdicaoView,
  solicitacao: Row,
  pedido: Row | null,
  remessa: Row | null,
  pacotes: Row[],
  linhas: Row[],
): FatosDoPedido {
  const { volumes, foiPorSku } = volumesDaEdicao(
    edicao,
    pacotes.map(({ id, data }) => ({
      id,
      volume_number: Number(data.volume_number),
      packed_units: Number(data.packed_units),
      weight_kg: typeof data.weight_kg === "number" ? data.weight_kg : null,
    })),
    linhas.map(({ data }) => ({
      package_id: String(data.package_id),
      sku_code: String(data.sku_code),
      line_number: Number(data.line_number),
      client_item_code: texto(data.client_item_code),
      product_name: texto(data.product_name) ?? String(data.sku_code),
      qty_packed: Number(data.qty_packed),
    })),
  );
  return {
    solicitacao: solicitacaoDaLinha(solicitacao),
    pedido: pedido && {
      id: pedido.id,
      status: texto(pedido.data.status)?.toUpperCase() ?? "",
      order_number: texto(pedido.data.order_number) ?? texto(pedido.data.num_pedido),
      created_at: iso(pedido.data.created_at),
      delivered_at: iso(pedido.data.delivered_at),
    },
    remessa: remessa && { id: remessa.id, status: texto(remessa.data.status) ?? "", proof_reference: texto(remessa.data.proof_reference) },
    volumes: remessa ? volumes : [],
    foi: remessa ? foiPorSku : new Map(),
    lacre: texto(remessa?.data.seal_code),
    separado_em: iso(remessa?.data.created_at),
  };
}

export function problemaDaAdocao(edicao: EdicaoView, fatos: FatosDoPedido): string | null {
  if (edicao.status !== "enviado") return "Só uma edição enviada adota um pedido.";
  if (edicao.pedido) return "A edição já tem pedido.";
  const { solicitacao, pedido } = fatos;
  if (solicitacao.customer_code !== edicao.customer_code) return "A solicitação é de outro cliente.";
  if (solicitacao.event_edition_id) return "A solicitação já pertence a uma edição.";
  if (solicitacao.type !== "retirada") return "Só uma solicitação de saída vira pedido do evento.";
  if (["rejected", "cancelled"].includes(solicitacao.status)) return "A solicitação foi recusada ou cancelada.";
  if (pedido && pedidoJaCancelado(pedido.status)) return "O pedido foi cancelado.";
  return problemaDoCronograma(edicao.cronograma.map(previstoDoMomento), { comItensDoEstoque: true, comColeta: edicao.coleta.quantidade > 0 });
}

export function statusAdotado({ pedido }: FatosDoPedido): StatusDaEdicao {
  if (!pedido) return "enviado";
  switch (pedido.status) {
    case "PENDENTE":
    case "SEPARACAO":
      return "confirmado";
    case "EM_EXPEDICAO":
    case "EXPEDIDO":
      return "separado";
    case "ENTREGUE":
      return "no_evento";
    default:
      return recusar("O status do pedido não permite a adoção.");
  }
}

function montarItens(items: ItemSolicitado[], tamanhoETipo: EstoquePorSku, foi: Map<string, number> | null): EdicaoView["itens"] {
  return items.map((item) => ({
    ...item,
    size: tamanhoETipo.get(item.sku_code)?.size ?? null,
    category: tamanhoETipo.get(item.sku_code)?.category ?? null,
    foi: foi ? (foi.get(item.sku_code) ?? 0) : null,
    voltou: null,
    avariadas: null,
    nao_voltaram: null,
    observacao: null,
  }));
}
export function itensAdotados(fatos: FatosDoPedido, tamanhoETipo: EstoquePorSku): EdicaoView["itens"] {
  return montarItens(fatos.solicitacao.items, tamanhoETipo, fatos.remessa ? fatos.foi : null);
}
export function pedidoAdotado(fatos: FatosDoPedido, status: StatusDaEdicao, agora: string, por: ActorRef): PedidoView {
  return {
    request_id: fatos.solicitacao.id,
    request_number: fatos.solicitacao.request_number,
    order_id: fatos.pedido?.id ?? null,
    order_number: fatos.pedido?.order_number ?? null,
    separado_em: fatos.separado_em,
    lacre: fatos.lacre,
    volumes_total: fatos.remessa ? fatos.volumes.length : null,
    volumes: fatos.volumes,
    entregue_em: status === "no_evento" ? (fatos.pedido?.delivered_at ?? null) : null,
    entregue_por: null,
    comprovante: fatos.remessa?.proof_reference ?? null,
    cancelado_em: null,
    adotado_em: agora,
    adotado_por: por,
  };
}

export function eventosDaAdocao(status: StatusDaEdicao): EventoEventType[] {
  const eventos: EventoEventType[] = ["evento.pedido_adotado"];
  if (status !== "enviado") eventos.push("evento.edicao_confirmada");
  if (status === "separado" || status === "no_evento") eventos.push("evento.edicao_separada");
  if (status === "no_evento") eventos.push("evento.edicao_no_evento");
  return eventos;
}

export type ResultadoDaAdocao = {
  ok: true;
  edition_id: string;
  request_id: string;
  order_id: string | null;
  status: StatusDaEdicao;
  itens: number;
  pecas: number;
  events: OperationalEventSummary[];
};

function linha(snapshot: DocumentSnapshot): Row {
  return { id: snapshot.id, ref: snapshot.ref, data: snapshot.data()! };
}

async function lerRemessa(transaction: Transaction, db: Firestore, pedido: Row | null) {
  const remessas = pedido
    ? (await readRows(transaction, db.collection("shipments").where("order_id", "==", pedido.id))).filter((r) => r.data.status !== "cancelled")
    : [];
  if (remessas.length > 1) recusar("O pedido tem mais de uma remessa ativa.");
  const remessa = remessas[0] ?? null;
  const linhas = remessa ? await readRows(transaction, db.collection("package_items").where("shipment_id", "==", remessa.id)) : [];
  if (linhas.some(({ data }) => !Number.isSafeInteger(data.qty_packed) || Number(data.qty_packed) <= 0)) {
    recusar("Confira os itens e as quantidades dos volumes do pedido.");
  }
  const ids = [...new Set(linhas.map((l) => texto(l.data.package_id)))];
  if (ids.some((v) => !v || !idDeDocumento(v))) recusar("Confira os volumes da remessa.");
  const documentos = ids.length ? await transaction.getAll(...ids.map((v) => db.collection("packages").doc(v!))) : [];
  if (documentos.some((documento) => !documento.exists)) recusar("Confira os volumes da remessa.");
  return { remessa, linhas, pacotes: documentos.map(linha) };
}

function conferirSeparacao(fatos: FatosDoPedido, status: StatusDaEdicao, declarados: unknown) {
  const separado = status === "separado" || status === "no_evento";
  if (separado !== Boolean(fatos.remessa) || (status === "no_evento" && !fatos.pedido?.delivered_at))
    recusar("Confira a remessa e a entrega do pedido.");
  if (!fatos.remessa) return;
  const quantidades = new Map(fatos.solicitacao.items.map((i) => [i.sku_code, i.quantity]));
  if (
    !fatos.volumes.length ||
    (declarados != null && Number(declarados) !== fatos.volumes.length) ||
    fatos.volumes.some(
      (v) =>
        !Number.isSafeInteger(v.numero) ||
        v.numero <= 0 ||
        v.itens.some((i) => !Number.isSafeInteger(i.quantidade) || i.quantidade <= 0) ||
        v.unidades !== v.itens.reduce((s, i) => s + i.quantidade, 0),
    ) ||
    [...fatos.foi].some(([sku, quantidade]) => quantidade > (quantidades.get(sku) ?? 0))
  ) {
    recusar("Confira os itens e as quantidades dos volumes do pedido.");
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function adoptOrderIntoEditionTransaction(db: Firestore, input: AdotarPedido, actor: OperationalActor): Promise<ResultadoDaAdocao> {
  const { edition_id, request_id, idempotency_key } = input;
  const recibo = db
    .collection(OPERATIONS_COLLECTION)
    .doc(`op_evento_adopt_${digest({ edition: edition_id, nonce: idempotency_key }).slice(0, 32)}`);
  const inputHash = digest({ edition_id, request_id, idempotency_key });
  return db.runTransaction(async (transaction) => {
    const anterior = await transaction.get(recibo);
    if (anterior.exists) {
      if (anterior.get("input_hash") !== inputHash)
        throw new HttpsError("already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
      return anterior.get("result") as ResultadoDaAdocao;
    }
    const { ref, data } = await lerEdicao(transaction, db, edition_id);
    const view = viewDaEdicao(ref.id, data);
    if (view.pedido?.adotado_em) recusar("A edição já tem pedido.");
    const req = await transaction.get(db.collection("customer_requests").doc(request_id));
    if (!req.exists) throw new HttpsError("not-found", "Solicitação não encontrada.");
    const solicitacao = linha(req);
    if (!itemDoEstoqueDeEventos(solicitacao.data)) recusar("A solicitação é de outro estoque.");
    const pedidos = await readRows(transaction, db.collection("orders").where("customer_request_id", "==", request_id));
    if (pedidos.length > 1) recusar("A solicitação tem mais de um pedido.");
    const pedido = pedidos[0] ?? null;
    if (pedido && !itemDoEstoqueDeEventos(pedido.data)) recusar("O pedido é de outro estoque.");
    const { remessa, linhas, pacotes } = await lerRemessa(transaction, db, pedido);
    const projecoes = await transaction.getAll(
      db.collection("client_request_status").doc(request_id),
      ...(pedido ? [db.collection("client_order_tracking").doc(pedido.id)] : []),
    );
    const itensDoPedido = solicitacaoDaLinha(solicitacao).items;
    const tamanhos = await tamanhoETipoDosItens(
      transaction,
      db,
      view.customer_code,
      itensDoPedido.map((i) => i.sku_code),
    );
    const fatos = fatosDoPedido({ ...view, itens: montarItens(itensDoPedido, tamanhos, null) }, solicitacao, pedido, remessa, pacotes, linhas);
    const problema = problemaDaAdocao(view, fatos);
    if (problema) recusar(problema);
    const vinculados = [...(pedido ? [pedido] : []), ...projecoes.filter((p) => p.exists).map(linha)];
    if (vinculados.some((r) => texto(r.data.event_edition_id))) recusar("O pedido ou a solicitação já pertence a uma edição.");
    const documentosDoPedido = [...vinculados, ...(remessa ? [remessa] : []), ...linhas, ...pacotes];
    if (documentosDoPedido.some((r) => !itemDoEstoqueDeEventos(r.data))) recusar("Os registros do pedido são de outro estoque.");
    if (documentosDoPedido.some((r) => r.data.customer_code !== view.customer_code))
      recusar("Os registros do pedido são de outro cliente.");
    const pedidosIndicados = [req.get("order_id"), req.get("created_entities.order_id"), projecoes[0].get("order_id")];
    const solicitacaoDoRastreio = projecoes[1]?.get("customer_request_id");
    if (
      pedidosIndicados.some((id) => id && id !== pedido?.id) ||
      (solicitacaoDoRastreio && solicitacaoDoRastreio !== request_id) ||
      (remessa?.data.customer_request_id && remessa.data.customer_request_id !== request_id) ||
      [...linhas, ...pacotes].some((r) => r.data.order_id !== pedido?.id) ||
      (!pedido && fatos.solicitacao.status !== "open") ||
      (pedido && fatos.solicitacao.status === "open")
    )
      recusar("Confira o vínculo entre a solicitação, o pedido e a remessa.");
    const status = statusAdotado(fatos);
    conferirSeparacao(fatos, status, remessa?.data.package_count);

    const agora = new Date().toISOString();
    const por = actorRef(actor);
    const itens = itensAdotados(fatos, tamanhos);
    const copia = pedidoAdotado(fatos, status, agora, por);
    const separarAte = status === "confirmado" || status === "separado" ? separarAtePadrao(view) : null;
    if (eventPeriodsEnabled() && (status === "enviado" || status === "confirmado")) {
      const plan = await prepareLegacyEventConversion(transaction, db, {
        ...view, pedido: copia, status, itens, separar_ate: separarAte,
      }, data.return_buffer_days, "adocao");
      if ("commit" in plan) plan.commit();
    }
    const vinculo = { event_edition_id: edition_id, updated_at: FieldValue.serverTimestamp() };
    transaction.update(req.ref, vinculo);
    if (pedido) transaction.update(pedido.ref, vinculo);
    for (const projecao of projecoes)
      transaction.set(projecao.ref, { id: projecao.id, customer_code: view.customer_code, ...vinculo }, { merge: true });
    const pecas = itens.reduce((soma, i) => soma + i.quantity, 0);
    transaction.update(ref, {
      pedido: copia,
      status,
      itens,
      itens_total: itens.length,
      pecas_total: pecas,
      ...(status === "confirmado" || status === "separado" ? { separar_ate: separarAte } : {}),
      ...(pedido ? { confirmada_em: fatos.pedido!.created_at } : {}),
      ...(copia.entregue_em
        ? {
            cronograma: (data.cronograma as Array<Record<string, unknown>>).map((m) =>
              m.tipo === "entrega_no_local" && !m.feito
                ? {
                    ...m,
                    feito: {
                      inicio: copia.entregue_em,
                      fim: null,
                      observacao: null,
                      origem: "pedido",
                      registrado_por: por,
                      registrado_em: agora,
                      corrigido_em: null,
                    },
                  }
                : m,
            ),
          }
        : {}),
      edicao: view.edicao + 1,
      updated_at: FieldValue.serverTimestamp(),
      updated_by: por,
    });
    const order_id = pedido?.id ?? null;
    const payloads: Partial<Record<EventoEventType, unknown>> = {
      "evento.pedido_adotado": { edition_id, request_id, order_id, status },
      "evento.edicao_confirmada": { edition_id, order_id, separar_ate: separarAte },
      "evento.edicao_separada": {
        edition_id,
        order_id,
        volumes: fatos.volumes.length,
        pecas: [...fatos.foi.values()].reduce((s, n) => s + n, 0),
      },
      "evento.edicao_no_evento": { edition_id, order_id, entregue_em: copia.entregue_em },
    };
    const events = eventosDaAdocao(status).map((type) =>
      createEventoEvent(
        transaction,
        db,
        {
          type,
          edition_id,
          customer_code: view.customer_code,
          descricao: descricaoDaEdicao(view.event_name, view.label),
          payload: payloads[type],
        },
        actor,
      ),
    );
    const result: ResultadoDaAdocao = { ok: true, edition_id, request_id, order_id, status, itens: itens.length, pecas, events };
    transaction.create(recibo, {
      id: recibo.id,
      kind: "evento.adopt",
      target_id: edition_id,
      customer_code: view.customer_code,
      input_hash: inputHash,
      status: "completed",
      actor: por,
      result,
      created_at: FieldValue.serverTimestamp(),
      completed_at: FieldValue.serverTimestamp(),
    });
    return result;
  });
}
