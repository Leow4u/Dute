import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore, type Timestamp } from "firebase-admin/firestore";

import { clientScopedInventoryId, createCustomerRequestTransaction, decideCustomerRequestTransaction } from "../operations.js";
import type { CreateOperationalRequestInput } from "../operations.js";
import { CancelarEdicaoSchema, entradaDe, entradaDoSalvar } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { cancelarEdicaoComSolicitacao, criarSolicitacaoDaEdicao } from "./envio.js";

/**
 * O envio da edição do evento com o pedido (eventos, parte 6): a solicitação,
 * o pedido e as projeções do portal levam o id da edição; o pedido comum
 * continua sem o campo, nem null. O envio com itens cria a solicitação na
 * mesma transação, com a reserva, e a edição guarda o número dela. Cancelar
 * a enviada decide a solicitação aberta: o cliente a cancela, a coordenação
 * a recusa com o motivo, e a decisão cancela a edição na mesma transação
 * (parte 7); a recusa em Pedidos e o cancelamento em Portal › Pedidos também
 * a cancelam, e a porta, depois, resolve "cancelada" sem gravar. A
 * solicitação recusada ou cancelada antes dos ganchos não trava, e a
 * aprovada recusa. A aprovação da solicitação do evento
 * confirma a edição na mesma transação (parte 7): a da agenda, com o separar
 * até, e também a de Pedidos e da tela antiga, com o padrão; a API recusa a
 * aprovação, porque os Eventos ficam fora dela (api/module.ts). Nas corridas
 * do cancelamento (o envio, a aprovação ou a outra pessoa no meio), a edição
 * nunca fica cancelada com a solicitação aberta, e a recusa diz o estado de
 * agora, não a frase técnica. O envio usa o código e o nome do estoque de
 * agora: o item cujo código mudou depois do rascunho recusa, sem gravar nada.
 * Depois do envio, a solicitação e o portal acompanham o onde, o cronograma,
 * o label e o nome que a coordenação muda na edição.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const EDICAO = "ced_0123456789abcdef";
let db: Firestore;
let app: ReturnType<typeof initializeApp>;

const cristiane = { uid: "cli-1", role: "cliente", customer_code: BTG, name: "Cristiane" };
const manoel = { uid: "manoel", role: "interno", name: "Manoel", customer_code: BTG };

type Ator = typeof cristiane | typeof manoel;

const retirada = (chave: string, quantidade: number): CreateOperationalRequestInput => ({
  type: "retirada",
  priority: "normal",
  title: "Kit boas-vindas",
  destination: "BTG Faria Lima",
  customer_code: "BTG Pactual",
  idempotency_key: chave,
  items: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: "Polo Masculino Piquet Preto", quantity: quantidade }],
});

async function dados(caminho: string) {
  return (await db.doc(caminho).get()).data() ?? {};
}

async function criar(raw: Record<string, unknown>, ator: Ator = cristiane) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar(raw), customer_code: ator.customer_code }, ator);
}

/** O patch como a callable o faz, pela coordenação se nada disser: a entrada validada e a versão lida. */
async function salvar(id: string, expected: number, patch: Record<string, unknown>, ator: Ator = manoel) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar({ id, expected_edicao: expected, patch }), customer_code: ator.customer_code }, ator);
}

async function gravada(id: string) {
  return (await db.collection(EDICOES_COLLECTION).doc(id).get()).data() ?? {};
}

async function eventsFor(id: string) {
  const snapshot = await db.collection("events").where("entity_id", "==", id).get();
  return snapshot.docs.map((document) => document.data());
}

async function recusa(promessa: Promise<unknown>, codigo: string, mensagem: string) {
  await assert.rejects(promessa, (erro: unknown) => {
    assert.equal((erro as { code?: string }).code, codigo);
    assert.equal((erro as Error).message, mensagem);
    return true;
  });
}

async function quantos(colecao: string) {
  return (await db.collection(colecao).get()).size;
}

const momento = (tipo: string, data: string, hora: string, extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

const ONDE = { local: "Hotel Unique", endereco: "Av. Brigadeiro Luís Antônio, 4700" };

/** A DEMO-Banco Cerrado de 28/01/2027 com a Polo do estoque: a entrega, o evento e o retorno. */
async function demoCerrado(chave: string, quantidade: number, nome = "Polo Masculino Piquet Preto") {
  return criar({
    idempotency_key: chave,
    name: "B2B Conference DEMO-Banco Cerrado",
    patch: {
      onde: ONDE,
      cronograma: [
        momento("entrega_no_local", "2027-01-28", "08:30"),
        momento("evento", "2027-01-28", "09:00", { ate: "18:00" }),
        momento("retorno_ao_estoque", "2027-01-30", "10:00"),
      ],
      itens: [{ sku_code: "BTG-000001", client_item_code: "POLO-P", product_name: nome, quantity: quantidade }],
    },
  });
}

/** A projeção do portal da Polo (client_inventory), com o id de operations.ts: o que tamanhoETipoDosItens lê pelo cliente e pelo SKU. */
const PROJECAO_DA_POLO = `client_inventory/${clientScopedInventoryId(BTG, "BTG-000001")}`;

async function projecaoDaPolo() {
  await db.doc(PROJECAO_DA_POLO).set({
    id: clientScopedInventoryId(BTG, "BTG-000001"),
    customer_code: BTG,
    sku_code: "BTG-000001",
    client_item_code: "POLO-P",
    product_name: "Polo Masculino Piquet Preto",
    size: "P",
    qty_on_hand: 2000,
    qty_reserved: 0,
    qty_available: 2000,
  });
}

/** O envio do rascunho recém-criado como a callable o faz: a solicitação pela transação do envio. */
async function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cristiane, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cristiane),
  });
}

/** A DEMO-Banco Cerrado enviada com a Polo: a solicitação aberta e a reserva (1.200, se nada disser). */
async function enviadaComPedido(sufixo: string, quantidade = 1200) {
  const r = await demoCerrado(`demo-cerrado-envio-${sufixo}`, quantidade);
  const enviado = await enviar(r.id, `enviar-envio-${sufixo}`);
  return { id: r.id, requestId: String(enviado.request_id) };
}

/** O cancelamento como a callable o faz: a entrada validada e a solicitação decidida antes da transação da edição. */
async function cancelarComSolicitacao(id: string, chave: string, ator: Ator = cristiane, motivo?: string) {
  const input = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: chave, ...(motivo ? { motivo } : {}) });
  return cancelarEdicaoComSolicitacao(db, { ...input, customer_code: ator.customer_code }, ator);
}

/** Os eventos de um tipo de uma entidade. */
async function eventosDoTipo(entityId: string, tipo: string) {
  return (await eventsFor(entityId)).filter((evento) => evento.type === tipo);
}

/** O id da solicitação da edição: creq_ e o digest do cliente e da chave evento:<id>, como operations.ts. */
function idDaSolicitacao(editionId: string) {
  return `creq_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: `evento:${editionId}` })).digest("hex").slice(0, 32)}`;
}

/**
 * O db das corridas: repassa tudo e intercepta só o runTransaction, com um
 * gancho que roda uma vez, logo depois da transação só de leitura
 * ("depoisDaLeitura") ou antes da transação de número `antesDa` (a contar de
 * 1) deste db. O gancho usa o db de verdade. As referências não se
 * embrulham: a transação de verdade as recebe.
 */
function dbComGancho(quando: "depoisDaLeitura" | { antesDa: number }, gancho: () => Promise<unknown>): Firestore {
  const real = db;
  let chamadas = 0;
  let pendente = true;
  const rodar = async () => {
    if (!pendente) return;
    pendente = false;
    await gancho();
  };
  const runTransaction = async (...[funcao, opcoes]: Parameters<Firestore["runTransaction"]>) => {
    chamadas += 1;
    if (quando !== "depoisDaLeitura" && chamadas === quando.antesDa) await rodar();
    const resultado = await real.runTransaction(funcao, opcoes);
    if (quando === "depoisDaLeitura" && opcoes?.readOnly) await rodar();
    return resultado;
  };
  return new Proxy(real, {
    get(alvo, chave) {
      if (chave === "runTransaction") return runTransaction;
      const valor: unknown = Reflect.get(alvo, chave, alvo);
      return typeof valor === "function" ? valor.bind(alvo) : valor;
    },
  });
}

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-envio-test");
  db = getFirestore(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  // O saldo da Polo para a reserva: a reserva acha o saldo pelo cliente e pelo SKU.
  await Promise.all([
    db.doc("stock_balances/bal-evento").set({
      id: "bal-evento",
      customer_code: BTG,
      sku_code: "BTG-000001",
      client_item_code: "POLO-P",
      product_name: "Polo Masculino Piquet Preto",
      location_id: "A-01",
      qty_on_hand: 2000,
      qty_reserved: 0,
      qty_available: 2000,
    }),
    db.doc("skus/BTG-000001").set({
      id: "BTG-000001",
      cod_btg: "BTG-000001",
      sku_code: "BTG-000001",
      sku_code_key: "BTG-000001",
      cod_cliente: "POLO-P",
      cod_cliente_key: "POLO-P",
      estoque_atual: 2000,
      estoque_reservado: 0,
      estoque_disponivel: 2000,
    }),
    db.doc("products/POLO-P").set({ id: "POLO-P", cod_cliente: "POLO-P", cod_cliente_key: "POLO-P", estoque_btg: 2000 }),
  ]);
});

after(async () => {
  await deleteApp(app);
});

describe("o envio da edição do evento e o pedido", () => {
  it("1. a solicitação com event_edition_id leva o id à solicitação e ao portal; a comum não ganha o campo", async () => {
    const criada = await createCustomerRequestTransaction(db, { ...retirada("evento-1", 5), event_edition_id: EDICAO }, cristiane);
    assert.equal((await db.doc(`customer_requests/${criada.id}`).get()).get("event_edition_id"), EDICAO);
    assert.equal((await db.doc(`client_request_status/${criada.id}`).get()).get("event_edition_id"), EDICAO);

    const comum = await createCustomerRequestTransaction(db, retirada("comum-1", 1), cristiane);
    assert.equal((await dados(`customer_requests/${comum.id}`)).status, "open");
    assert.equal((await dados(`client_request_status/${comum.id}`)).status, "open");
    assert.equal("event_edition_id" in ((await db.doc(`customer_requests/${comum.id}`).get()).data() ?? {}), false);
    assert.equal("event_edition_id" in ((await db.doc(`client_request_status/${comum.id}`).get()).data() ?? {}), false);
  });

  it("2. a aprovação pela confirmação da edição copia o id ao pedido e ao acompanhamento; o pedido comum fica sem o campo", async () => {
    // A edição nasce e é enviada antes: a solicitação de um evento sem a edição recusaria "Edição não encontrada.".
    const { id, requestId } = await enviadaComPedido("0002");
    const comum = await createCustomerRequestTransaction(db, retirada("comum-2", 1), cristiane);

    // A costura da confirmação da edição (parte 7).
    const aprovadoDoEvento = (await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: "aprova-evento-2" },
      manoel,
      { eventEdition: { edition_id: id } },
    )) as Record<string, unknown>;
    // O pedido comum não é de edição nenhuma: com a opção, recusa; sem ela, aprova como sempre.
    await recusa(
      decideCustomerRequestTransaction(
        db,
        { request_id: String(comum.id), action: "approve", expected_status: "open", idempotency_key: "aprova-comum-2b" },
        manoel,
        { eventEdition: { edition_id: id } },
      ),
      "failed-precondition",
      "O pedido não é desta edição.",
    );
    const aprovadoComum = (await decideCustomerRequestTransaction(
      db,
      { request_id: String(comum.id), action: "approve", expected_status: "open", idempotency_key: "aprova-comum-2" },
      manoel,
    )) as Record<string, unknown>;

    const pedidoDoEvento = String(aprovadoDoEvento.order_id);
    assert.equal((await dados(`orders/${pedidoDoEvento}`)).event_edition_id, id);
    assert.equal((await dados(`client_order_tracking/${pedidoDoEvento}`)).event_edition_id, id);

    const pedidoComum = String(aprovadoComum.order_id);
    assert.equal((await dados(`orders/${pedidoComum}`)).customer_request_id, String(comum.id));
    assert.equal((await dados(`client_order_tracking/${pedidoComum}`)).customer_request_id, String(comum.id));
    assert.equal("event_edition_id" in (await dados(`orders/${pedidoComum}`)), false);
    assert.equal("event_edition_id" in (await dados(`client_order_tracking/${pedidoComum}`)), false);
  });

  it("3. enviar com itens cria a solicitação na mesma transação, e a edição guarda request_id e request_number", async () => {
    const r = await demoCerrado("demo-cerrado-envio-0003", 1200);
    const enviado = await enviar(r.id, "enviar-envio-0003");
    assert.equal(enviado.status, "enviado");
    const requestId = String(enviado.request_id);
    assert.equal(requestId, idDaSolicitacao(r.id));

    const solicitacao = await dados(`customer_requests/${requestId}`);
    assert.equal(solicitacao.type, "retirada");
    assert.equal(solicitacao.title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
    assert.equal(solicitacao.description, "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Hotel Unique");
    assert.equal(solicitacao.destination, "Hotel Unique · Av. Brigadeiro Luís Antônio, 4700");
    assert.equal(solicitacao.due_at, "2027-01-28T11:30:00.000Z");
    assert.equal(solicitacao.request_number, "PED-0001");
    assert.equal(solicitacao.status, "open");
    assert.equal(solicitacao.event_edition_id, r.id);
    assert.equal((await dados(`client_request_status/${requestId}`)).event_edition_id, r.id);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.pedido.request_id, requestId);
    assert.equal(edicao.pedido.request_number, "PED-0001");
    assert.equal(enviado.edition.pedido?.request_number, "PED-0001");
    const enviada = (await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada");
    assert.equal(enviada.length, 1);
    assert.equal(enviada[0].payload.request_id, requestId);
  });

  it("4. clique duplo: a mesma chave devolve a mesma solicitação sem segunda reserva; outra chave recusa 'A edição já foi enviada.'", async () => {
    const r = await demoCerrado("demo-cerrado-envio-0004", 1200);
    const primeiro = await enviar(r.id, "enviar-envio-0004");
    const segundo = await enviar(r.id, "enviar-envio-0004");
    assert.equal(segundo.request_id, primeiro.request_id);
    assert.equal(segundo.edition.pedido?.request_id, primeiro.request_id);
    assert.equal(await quantos("customer_requests"), 1);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);

    await recusa(enviar(r.id, "enviar-envio-0004b"), "failed-precondition", "A edição já foi enviada.");
    assert.equal(await quantos("customer_requests"), 1);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
  });

  it("5. saldo insuficiente: recusa com a frase de sempre e nada grava", async () => {
    const r = await demoCerrado("demo-cerrado-envio-0005", 2500);
    await recusa(enviar(r.id, "enviar-envio-0005"), "failed-precondition", "Saldo insuficiente para o SKU BTG-000001. Disponível: 2000; solicitado: 2500.");

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "rascunho");
    assert.equal(edicao.edicao, 1);
    assert.equal(edicao.pedido, null);
    assert.equal(await quantos("customer_requests"), 0);
    assert.equal(await quantos("client_request_status"), 0);
    assert.equal(await quantos("request_counters"), 0);
    assert.equal(await quantos(OPERATIONS_COLLECTION), 0);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
    assert.equal((await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada").length, 0);
  });

  it("6. a edição só com coleta envia sem solicitação", async () => {
    const r = await criar({
      idempotency_key: "demo-cerrado-envio-0006",
      name: "B2B Conference DEMO-Banco Cerrado",
      patch: {
        onde: ONDE,
        coleta: { quantidade: 300 },
        cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
      },
    });
    const enviado = await enviar(r.id, "enviar-envio-0006");
    assert.equal(enviado.status, "enviado");
    assert.equal(enviado.request_id, null);

    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "enviado");
    assert.equal(edicao.pedido, null);
    assert.deepEqual(edicao.itens, []);
    assert.equal(await quantos("customer_requests"), 0);
    const enviada = (await eventsFor(r.id)).filter((evento) => evento.type === "evento.edicao_enviada");
    assert.equal(enviada.length, 1);
    assert.equal(enviada[0].payload.request_id, null);
  });

  it("7. o cliente cancela a enviada: a solicitação vai a cancelled, a reserva volta, o portal diz cancelled e a edição guarda pedido.cancelado_em", async () => {
    const { id, requestId } = await enviadaComPedido("0007");
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);

    assert.deepEqual(await cancelarComSolicitacao(id, "cancela-1"), { id, resultado: "cancelada" });
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "cancelled");
    assert.equal((await dados(`client_request_status/${requestId}`)).status, "cancelled");
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(typeof edicao.pedido.cancelado_em, "string");
    assert.match(edicao.pedido.cancelado_em, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(edicao.pedido.request_id, requestId);
    assert.equal(edicao.pedido.request_number, "PED-0001");

    // A repetição com a mesma chave devolve o recibo: nenhuma segunda decisão nem segundo cancelamento.
    assert.deepEqual(await cancelarComSolicitacao(id, "cancela-1"), { id, resultado: "cancelada" });
    assert.equal((await eventosDoTipo(requestId, "customer_request.cancelled")).length, 1);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("8. a coordenação cancela a enviada com motivo: a solicitação é recusada com o motivo", async () => {
    const { id, requestId } = await enviadaComPedido("0008");

    // Sem o motivo, a recusa vem antes da decisão: a solicitação, a reserva e a edição ficam como estavam.
    await recusa(cancelarComSolicitacao(id, "cancelar-envio-0008a", manoel), "invalid-argument", "Informe o motivo");
    const aberta = await dados(`customer_requests/${requestId}`);
    assert.equal(aberta.status, "open");
    assert.equal("decision_reason" in aberta, false);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
    assert.equal((await gravada(id)).status, "enviado");

    assert.deepEqual(await cancelarComSolicitacao(id, "cancelar-envio-0008b", manoel, "Cliente adiou o evento"), { id, resultado: "cancelada" });
    const recusada = await dados(`customer_requests/${requestId}`);
    assert.equal(recusada.status, "rejected");
    assert.equal(recusada.decision_reason, "Cliente adiou o evento");
    assert.equal((await dados(`client_request_status/${requestId}`)).status, "rejected");
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.cancelamento_motivo, "Cliente adiou o evento");
    assert.equal(typeof edicao.pedido.cancelado_em, "string");
  });

  it("9. o cancelamento em Portal › Pedidos já cancela a edição, e cancelarEdicaoComSolicitacao resolve 'cancelada' sem gravar", async () => {
    const { id, requestId } = await enviadaComPedido("0009");
    // Como cancelCustomerOrder: a decisão cancela a edição na mesma transação (o gancho da parte 7).
    await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "cancel", expected_status: "open", idempotency_key: `cancel:${requestId}` },
      cristiane,
    );
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
    const cancelada = await gravada(id);
    assert.equal(cancelada.status, "cancelado");
    assert.equal(cancelada.edicao, 3);
    assert.equal(cancelada.cancelada_por.uid, cristiane.uid);
    assert.equal(cancelada.cancelamento_motivo, null);
    assert.match(cancelada.pedido.cancelado_em, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);

    // A porta resolve pela rota idempotente: nada se grava de novo.
    assert.deepEqual(await cancelarComSolicitacao(id, "cancelar-envio-0009"), { id, resultado: "cancelada" });
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "cancelled");
    assert.equal((await eventosDoTipo(requestId, "customer_request.cancelled")).length, 1);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, 3);
    assert.equal(edicao.pedido.cancelado_em, cancelada.pedido.cancelado_em);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("10. a aprovação em Pedidos confirma a edição, e a cliente não a cancela", async () => {
    const { id, requestId } = await enviadaComPedido("0010");
    // Como Pedidos › Para aprovar: a decisão sem a opção confirma a edição na mesma transação (parte 7).
    await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: "aprova-envio-0010" },
      manoel,
    );
    assert.equal((await gravada(id)).status, "confirmado");

    await recusa(cancelarComSolicitacao(id, "cancelar-envio-0010a"), "failed-precondition", "Só a coordenação cancela uma edição confirmada.");

    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.pedido.cancelado_em, null);
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "approved");
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 0);
  });

  it("11. o rascunho é excluído e some, e a repetição devolve o mesmo; a enviada só com coleta cancela sem solicitação", async () => {
    const rascunho = await demoCerrado("demo-cerrado-envio-0011", 1200);
    assert.deepEqual(await cancelarComSolicitacao(rascunho.id, "excluir-envio-0011"), { id: rascunho.id, resultado: "excluida" });
    assert.equal((await db.collection(EDICOES_COLLECTION).doc(rascunho.id).get()).exists, false);
    // A resposta perdida: a repetição com a mesma chave devolve o recibo da exclusão; com outra chave, a edição não existe.
    assert.deepEqual(await cancelarComSolicitacao(rascunho.id, "excluir-envio-0011"), { id: rascunho.id, resultado: "excluida" });
    await recusa(cancelarComSolicitacao(rascunho.id, "excluir-envio-0011b"), "not-found", "Edição não encontrada.");

    const soColeta = await criar({
      idempotency_key: "demo-cerrado-envio-0011c",
      name: "B2B Conference DEMO-Banco Cerrado",
      patch: {
        onde: ONDE,
        coleta: { quantidade: 300 },
        cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
      },
    });
    assert.equal((await enviar(soColeta.id, "enviar-envio-0011c")).request_id, null);
    assert.deepEqual(await cancelarComSolicitacao(soColeta.id, "cancelar-envio-0011c"), { id: soColeta.id, resultado: "cancelada" });

    const edicao = await gravada(soColeta.id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.pedido, null);
    assert.equal(await quantos("customer_requests"), 0);
  });

  it("12. a solicitação recusada em Pedidos não trava o cancelamento da edição", async () => {
    const { id, requestId } = await enviadaComPedido("0012");
    await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "reject", reason: "Sem saldo", expected_status: "open", idempotency_key: "recusa-12" },
      manoel,
    );

    assert.deepEqual(await cancelarComSolicitacao(id, "cancelar-envio-0012"), { id, resultado: "cancelada" });
    const solicitacao = await dados(`customer_requests/${requestId}`);
    assert.equal(solicitacao.status, "rejected");
    assert.equal(solicitacao.decision_reason, "Sem saldo");
    assert.equal((await eventosDoTipo(requestId, "customer_request.rejected")).length, 1);

    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(typeof edicao.pedido.cancelado_em, "string");
  });

  it("13. a aprovação em Pedidos e na tela antiga confirma a edição com o separar até padrão; a opção de outra edição recusa antes e nada grava", async () => {
    const { id, requestId } = await enviadaComPedido("0013");

    // A confirmação de outra edição não aprova: recusa, e nada se grava.
    await recusa(
      decideCustomerRequestTransaction(
        db,
        { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: "aprova-envio-0013b" },
        manoel,
        { eventEdition: { edition_id: "ced_outra" } },
      ),
      "failed-precondition",
      "O pedido não é desta edição.",
    );
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "open");
    assert.equal((await dados(`client_request_status/${requestId}`)).status, "open");
    // O pedido e a tarefa de separação da aprovação: ord_<solicitação> e pick_ord_<solicitação>, como operations.ts.
    assert.equal((await db.doc(`orders/ord_${requestId}`).get()).exists, false);
    assert.equal((await db.doc(`pick_tasks/pick_ord_${requestId}`).get()).exists, false);
    assert.equal((await eventosDoTipo(requestId, "customer_request.approved")).length, 0);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
    assert.equal((await gravada(id)).status, "enviado");

    // Como Pedidos › Para aprovar e a tela antiga /solicitacoes: a decisão sem a opção aprova e confirma a edição.
    await decideCustomerRequestTransaction(
      db,
      { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: "aprova-envio-0013" },
      manoel,
    );
    assert.equal((await dados(`orders/ord_${requestId}`)).event_edition_id, id);
    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    // A véspera da entrega no local (28/01/2027).
    assert.equal(edicao.separar_ate, "2027-01-27");
    assert.equal(edicao.pedido.order_id, `ord_${requestId}`);
    assert.equal(edicao.pedido.order_number, edicao.pedido.request_number);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);

    // Confirmada, a cliente não a cancela mais.
    await recusa(cancelarComSolicitacao(id, "cancelar-envio-0013"), "failed-precondition", "Só a coordenação cancela uma edição confirmada.");
    assert.equal((await gravada(id)).status, "confirmado");
  });

  it("14. o envio que entra entre a leitura e a transação do cancelamento recusa, e a edição não fica cancelada com a solicitação aberta", async () => {
    // Duas abas: uma exclui o rascunho, a outra o envia no meio. A cliente sem motivo e a coordenação com ele caem no mesmo ramo.
    const corrida = async (sufixo: string, ator: Ator, decidida: string, motivo?: string) => {
      const r = await demoCerrado(`demo-cerrado-envio-${sufixo}`, 1200);
      const requestId = idDaSolicitacao(r.id);
      const comEnvio = dbComGancho("depoisDaLeitura", () => enviar(r.id, `enviar-envio-${sufixo}`));
      const input = entradaDe(CancelarEdicaoSchema, { id: r.id, idempotency_key: `excluir-envio-${sufixo}`, ...(motivo ? { motivo } : {}) });
      await recusa(cancelarEdicaoComSolicitacao(comEnvio, { ...input, customer_code: BTG }, ator), "failed-precondition", "A edição mudou em outra aba");

      const edicao = await gravada(r.id);
      assert.equal(edicao.status, "enviado");
      assert.equal(edicao.pedido.request_id, requestId);
      assert.equal(edicao.pedido.cancelado_em, null);
      assert.equal((await dados(`customer_requests/${requestId}`)).status, "open");
      assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
      assert.equal((await eventosDoTipo(r.id, "evento.edicao_cancelada")).length, 0);

      // A nova tentativa lê a edição enviada, decide a solicitação e cancela.
      assert.deepEqual(await cancelarComSolicitacao(r.id, `excluir-envio-${sufixo}-2`, ator, motivo), { id: r.id, resultado: "cancelada" });
      assert.equal((await dados(`customer_requests/${requestId}`)).status, decidida);
      assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
      assert.equal((await gravada(r.id)).status, "cancelado");
    };
    await corrida("0014", cristiane, "cancelled");
    await corrida("0014b", manoel, "rejected", "Cliente adiou o evento");
  });

  it("15. a aprovação que entra entre a leitura e a decisão do cancelamento dá a frase da solicitação aprovada, não 'Status divergente'", async () => {
    const corrida = async (sufixo: string, quantidade: number, ator: Ator, frase: string, motivo?: string) => {
      const { id, requestId } = await enviadaComPedido(sufixo, quantidade);
      // Como a confirmação da edição a aprova (parte 7): a costura eventEdition, no meio do cancelamento.
      const comAprovacao = dbComGancho({ antesDa: 2 }, () =>
        decideCustomerRequestTransaction(
          db,
          { request_id: requestId, action: "approve", expected_status: "open", idempotency_key: `aprova-envio-${sufixo}` },
          manoel,
          { eventEdition: { edition_id: id } },
        ),
      );
      const input = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: `cancelar-envio-${sufixo}`, ...(motivo ? { motivo } : {}) });
      await recusa(cancelarEdicaoComSolicitacao(comAprovacao, { ...input, customer_code: BTG }, ator), "failed-precondition", frase);

      assert.equal((await dados(`customer_requests/${requestId}`)).status, "approved");
      const edicao = await gravada(id);
      assert.equal(edicao.status, "confirmado");
      assert.equal(edicao.pedido.cancelado_em, null);
      assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 0);
    };
    await corrida("0015", 1200, cristiane, "A Dutelog já confirmou esta solicitação. Para mudar, fale com a equipe.");
    // A reserva da primeira passou ao pedido aprovado: a segunda cabe no que sobra.
    await corrida("0015b", 500, manoel, "Solicitação em approved não pode ser rejeitada.", "Cliente adiou o evento");
  });

  it("16. a cliente cancela a edição entre a leitura e a decisão da coordenação: a coordenação lê 'A edição já foi cancelada.'", async () => {
    const { id, requestId } = await enviadaComPedido("0016");
    const comCancelamento = dbComGancho({ antesDa: 2 }, () => cancelarComSolicitacao(id, "cancelar-envio-0016a"));
    const input = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: "cancelar-envio-0016b", motivo: "Cliente adiou o evento" });
    await recusa(cancelarEdicaoComSolicitacao(comCancelamento, { ...input, customer_code: BTG }, manoel), "failed-precondition", "A edição já foi cancelada.");

    assert.equal((await dados(`customer_requests/${requestId}`)).status, "cancelled");
    assert.equal((await eventosDoTipo(requestId, "customer_request.cancelled")).length, 1);
    assert.equal((await eventosDoTipo(requestId, "customer_request.rejected")).length, 0);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.cancelamento_motivo, null);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("17. a solicitação que não existe não trava: a edição cancela sem decidir nada", async () => {
    const { id, requestId } = await enviadaComPedido("0017");
    await db.doc(`customer_requests/${requestId}`).delete();
    await db.doc(`client_request_status/${requestId}`).delete();

    assert.deepEqual(await cancelarComSolicitacao(id, "cancelar-envio-0017"), { id, resultado: "cancelada" });
    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(typeof edicao.pedido.cancelado_em, "string");
    assert.equal((await db.doc(`customer_requests/${requestId}`).get()).exists, false);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("18. o código corrigido no estoque depois do rascunho recusa o envio dizendo o item, e nada grava", async () => {
    await projecaoDaPolo();
    const r = await demoCerrado("demo-cerrado-envio-0018", 1200);
    assert.equal((await gravada(r.id)).itens[0].size, "P");
    // Como tools/corrigir-codigo-do-produto, no caminho do código livre: o mesmo SKU muda de código no cadastro, nos saldos e no portal.
    await Promise.all([
      db.doc("skus/BTG-000001").update({ cod_cliente: "POLO-M", cod_cliente_key: "POLO-M" }),
      db.doc("stock_balances/bal-evento").update({ client_item_code: "POLO-M" }),
      db.doc(PROJECAO_DA_POLO).update({ client_item_code: "POLO-M" }),
    ]);

    await recusa(
      enviar(r.id, "enviar-envio-0018"),
      "failed-precondition",
      "O item Polo Masculino Piquet Preto · P mudou no estoque depois que entrou no evento: tire e escolha de novo.",
    );
    const edicao = await gravada(r.id);
    assert.equal(edicao.status, "rascunho");
    assert.equal(edicao.edicao, 1);
    assert.equal(edicao.pedido, null);
    assert.equal(await quantos("customer_requests"), 0);
    assert.equal(await quantos("client_request_status"), 0);
    assert.equal(await quantos("stock_reservations"), 0);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 0);
    const projecao = await dados(PROJECAO_DA_POLO);
    assert.equal(projecao.client_item_code, "POLO-M");
    assert.equal(projecao.qty_reserved, 0);
    assert.equal((await eventosDoTipo(r.id, "evento.edicao_enviada")).length, 0);
  });

  it("19. só o nome mudou: o envio passa, e a solicitação, a reserva e o portal ficam com o nome do estoque", async () => {
    await projecaoDaPolo();
    const r = await demoCerrado("demo-cerrado-envio-0019", 1200, "Polo masculino piquet preto");
    const enviado = await enviar(r.id, "enviar-envio-0019");
    assert.equal(enviado.status, "enviado");
    const requestId = String(enviado.request_id);

    const solicitacao = await dados(`customer_requests/${requestId}`);
    assert.equal(solicitacao.items[0].product_name, "Polo Masculino Piquet Preto");
    assert.equal(solicitacao.items[0].client_item_code, "POLO-P");
    assert.equal((await dados(`client_request_status/${requestId}`)).items[0].product_name, "Polo Masculino Piquet Preto");
    const reserva = await dados(`stock_reservations/res_${requestId}_01`);
    assert.equal(reserva.product_name, "Polo Masculino Piquet Preto");
    assert.equal(reserva.reserved_qty, 1200);
    const projecao = await dados(PROJECAO_DA_POLO);
    assert.equal(projecao.product_name, "Polo Masculino Piquet Preto");
    assert.equal(projecao.client_item_code, "POLO-P");
    assert.equal(projecao.qty_reserved, 1200);
    assert.equal((await dados("stock_balances/bal-evento")).qty_reserved, 1200);
  });

  it("20. depois do envio, a solicitação e o portal acompanham o onde, o cronograma, o label e o nome da edição; só o contato no local não regrava", async () => {
    const { id, requestId } = await enviadaComPedido("0020");
    const caminhos = [`customer_requests/${requestId}`, `client_request_status/${requestId}`];
    const lidas = () => Promise.all(caminhos.map((caminho) => dados(caminho)));

    // O cliente avisa a troca de local: a coordenação grava o onde novo.
    await salvar(id, 2, { onde: { local: "Expo Center Norte", endereco: "R. José Bernardo Pinto, 333" } });
    for (const lida of await lidas()) {
      assert.equal(lida.destination, "Expo Center Norte · R. José Bernardo Pinto, 333");
      assert.equal(lida.description, "Evento B2B Conference DEMO-Banco Cerrado, edição 2027: entrega em Expo Center Norte");
      assert.equal(lida.title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
      assert.equal(lida.due_at, "2027-01-28T11:30:00.000Z");
    }

    // A entrega no local um dia antes: o prazo novo. O evento continua em 2027, e o label padrão (labelDoPatch) não muda.
    await salvar(id, 3, {
      cronograma: [
        momento("entrega_no_local", "2027-01-27", "07:00"),
        momento("evento", "2027-01-28", "09:00", { ate: "18:00" }),
        momento("retorno_ao_estoque", "2027-01-30", "10:00"),
      ],
    });
    assert.equal((await gravada(id)).label, "2027");
    for (const lida of await lidas()) {
      assert.equal(lida.due_at, "2027-01-27T10:00:00.000Z");
      assert.equal(lida.title, "Evento · B2B Conference DEMO-Banco Cerrado · 2027");
      assert.equal(lida.destination, "Expo Center Norte · R. José Bernardo Pinto, 333");
    }

    // O label novo: a linha de Pedidos › Para aprovar diz "Evento · nome · label".
    await salvar(id, 4, { label: "DEMO-Banco Cerrado 27" });
    for (const lida of await lidas()) {
      assert.equal(lida.title, "Evento · B2B Conference DEMO-Banco Cerrado · DEMO-Banco Cerrado 27");
      assert.equal(lida.description, "Evento B2B Conference DEMO-Banco Cerrado, edição DEMO-Banco Cerrado 27: entrega em Expo Center Norte");
      assert.equal(lida.due_at, "2027-01-27T10:00:00.000Z");
    }

    // O nome novo do evento.
    await salvar(id, 5, { evento: { name: "DEMO-Banco Cerrado Summit" } });
    for (const lida of await lidas()) {
      assert.equal(lida.title, "Evento · DEMO-Banco Cerrado Summit · DEMO-Banco Cerrado 27");
      assert.equal(lida.description, "Evento DEMO-Banco Cerrado Summit, edição DEMO-Banco Cerrado 27: entrega em Expo Center Norte");
    }

    // Só o contato no local, com o local e o endereço iguais: nada difere, e nenhum dos dois é regravado.
    const carimbos = () =>
      Promise.all(
        caminhos.map(async (caminho) => {
          const carimbo = (await db.doc(caminho).get()).get("updated_at") as Timestamp;
          return `${carimbo.seconds}.${carimbo.nanoseconds}`;
        }),
      );
    const antes = await carimbos();
    await salvar(id, 6, {
      onde: { local: "Expo Center Norte", endereco: "R. José Bernardo Pinto, 333", contato: { nome: "Paula", telefone: "11 98888-0000" } },
    });
    const edicao = await gravada(id);
    assert.equal(edicao.edicao, 7);
    assert.equal(edicao.onde.contato.nome, "Paula");
    assert.deepEqual(await carimbos(), antes);
    for (const lida of await lidas()) {
      assert.equal(lida.destination, "Expo Center Norte · R. José Bernardo Pinto, 333");
      assert.equal(lida.title, "Evento · DEMO-Banco Cerrado Summit · DEMO-Banco Cerrado 27");
      assert.equal(lida.status, "open");
    }
  });

  it("21. a cliente e a coordenação cancelam ao mesmo tempo: quem perde a decisão não grava a edição", async () => {
    const { id, requestId } = await enviadaComPedido("0021");
    // A decisão da cliente entra antes da decisão da coordenação; a transação da edição dela vem depois.
    const comADecisaoDaCliente = dbComGancho({ antesDa: 2 }, () =>
      decideCustomerRequestTransaction(
        db,
        { request_id: requestId, action: "cancel", expected_status: "open", idempotency_key: `evento-cancel:${id}` },
        cristiane,
      ),
    );
    const daCoordenacao = entradaDe(CancelarEdicaoSchema, { id, idempotency_key: "cancelar-envio-0021b", motivo: "Cliente adiou o evento" });
    await recusa(
      cancelarEdicaoComSolicitacao(comADecisaoDaCliente, { ...daCoordenacao, customer_code: BTG }, manoel),
      "failed-precondition",
      "A edição já foi cancelada.",
    );
    // A decisão da cliente já cancelou a edição, em nome dela e sem motivo (o gancho da parte 7).
    const daCliente = await gravada(id);
    assert.equal(daCliente.status, "cancelado");
    assert.equal(daCliente.cancelada_por.uid, cristiane.uid);
    assert.equal(daCliente.cancelamento_motivo, null);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);

    // A chamada da cliente resolve "cancelada" pela rota idempotente: sem segundo evento e sem mudar a versão.
    assert.equal((await cancelarComSolicitacao(id, "cancelar-envio-0021a")).resultado, "cancelada");
    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.edicao, daCliente.edicao);
    assert.equal(edicao.cancelada_por.uid, cristiane.uid);
    assert.equal(edicao.cancelamento_motivo, null);
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "cancelled");
    assert.equal((await eventosDoTipo(requestId, "customer_request.rejected")).length, 0);
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
  });

  it("22. a solicitação recusada antes dos ganchos, com a edição ainda enviada: a porta cancela pela transação da edição, com o recibo op_evento_cancel_", async () => {
    const { id, requestId } = await enviadaComPedido("0022");
    // O estado de antes da parte 7: a solicitação recusada, gravada direto, e a edição ainda enviada.
    await db.doc(`customer_requests/${requestId}`).update({ status: "rejected" });

    assert.deepEqual(await cancelarComSolicitacao(id, "cancelar-envio-0022"), { id, resultado: "cancelada" });
    const edicao = await gravada(id);
    assert.equal(edicao.status, "cancelado");
    assert.equal(edicao.cancelada_por.uid, cristiane.uid);
    assert.equal(typeof edicao.pedido.cancelado_em, "string");
    const recibo = `op_evento_cancel_${createHash("sha256").update(JSON.stringify({ customer: BTG, nonce: "cancelar-envio-0022" })).digest("hex").slice(0, 32)}`;
    const gravado = await dados(`${OPERATIONS_COLLECTION}/${recibo}`);
    assert.equal(gravado.kind, "evento.cancel");
    assert.deepEqual(gravado.result, { id, resultado: "cancelada" });
    assert.equal((await eventosDoTipo(id, "evento.edicao_cancelada")).length, 1);
    // Nenhuma decisão nova: a solicitação continua como estava.
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "rejected");
    assert.equal((await eventosDoTipo(requestId, "customer_request.cancelled")).length, 0);
  });
});
