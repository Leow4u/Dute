import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

import { advanceWarehouseTaskTransaction } from "../operations.js";
import { closeOrderVolume, completeOrderSeparation, setPickLineSeparated } from "../pick-progress.js";
import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction } from "./confirmacao.js";
import { entradaDe, entradaDoSalvar } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { criarSolicitacaoDaEdicao } from "./envio.js";
import { SalvarEquipeSchema, saveEventEditionTeamTransaction } from "./equipe.js";
import { ROTULOS_DO_REGISTRO, RegistrarMomentoSchema, registerEventMomentTransaction } from "./momentos.js";

/**
 * O registro dos momentos da edição do evento (eventos, parte 8), no
 * emulador: o início, o fim e a observação de cada momento, a correção com a
 * versão, a edição sem pedido que vai ao evento no primeiro registro do
 * evento, as recusas que dizem o momento e o status, a repetição pela chave
 * e a entrega do pedido feita pela própria ficha (a remessa sai e chega, o
 * gancho da entrega grava o feito com a origem pedido, e a ficha só
 * acrescenta a observação). Os ajudantes vêm de confirmacao.integration.test.ts.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const POLO = "BTG-POLO-G";
const BONE = "BTG-BONE";

const coordenacao = { uid: "coord-1", email: "coord@dutelog.com.br", name: "Mariana Lopes", role: "interno", customer_code: "Dutelog" };
const guilherme = { uid: "wms-1", email: "guilherme@dutelog.com.br", name: "Guilherme Dantas", role: "wms", customer_code: "Dutelog" };
const cliente = { uid: "client-1", email: "compras@btg.com.br", name: "Compras BTG", role: "cliente", customer_code: BTG };

type Ator = typeof guilherme | typeof coordenacao;

let db: Firestore;
let app: ReturnType<typeof initializeApp>;

before(() => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-momentos-test");
  db = getFirestore(app);
});

after(async () => {
  await deleteApp(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  await db.collection("users").doc(cliente.uid).set(cliente);
  const position = (code: string, shelf: number) =>
    db.collection("warehouse_positions").doc(code).set({ code, aisle: "A", shelf, sequence: shelf, length_m: 1.8, depth_m: 0.75, height_m: 0.5, customer_code: BTG, status: "active" });
  const balance = (id: string, skuCode: string, productName: string, locationId: string, quantity: number) =>
    db.collection("stock_balances").doc(id).set({
      id,
      customer_code: BTG,
      sku_code: skuCode,
      client_item_code: skuCode,
      product_name: productName,
      category: "UNIFORMES",
      location_id: locationId,
      qty_on_hand: quantity,
      qty_reserved: 0,
      qty_available: quantity,
      unit_cost: 40,
    });
  await Promise.all([
    db.collection("customers").doc("BTG_Pactual").set({ code: BTG, customer_code: BTG, name: BTG, sku_prefix: "BTG", status: "active" }),
    position("A-01", 1),
    position("A-02", 2),
    balance("bal-polo", POLO, "Camiseta polo G", "A-01", 20),
    balance("bal-bone", BONE, "Boné", "A-02", 12),
  ]);
});

async function dados(caminho: string) {
  return (await db.doc(caminho).get()).data() ?? {};
}

async function gravada(id: string) {
  return (await db.collection(EDICOES_COLLECTION).doc(id).get()).data() ?? {};
}

async function eventosDoTipo(entityId: string, tipo: string) {
  const snapshot = await db.collection("events").where("entity_id", "==", entityId).get();
  return snapshot.docs.map((documento) => documento.data()).filter((evento) => evento.type === tipo);
}

async function recusa(promessa: Promise<unknown>, codigo: string, mensagem: string) {
  await assert.rejects(promessa, (erro: unknown) => {
    assert.equal((erro as { code?: string }).code, codigo);
    assert.equal((erro as Error).message, mensagem);
    return true;
  });
}

async function recibos(prefixo: string) {
  return (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith(prefixo)).length;
}

const momento = (tipo: string, data: string, hora: string, extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

/** A criação como a callable a faz: a entrada validada, com o cliente da edição. */
async function criar(raw: Record<string, unknown>) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar(raw), customer_code: BTG }, cliente);
}

/** A Necton de 28/01/2027 com a polo G e o boné do estoque: a entrega, o evento e o retorno. */
async function necton(chave: string) {
  return criar({
    idempotency_key: chave,
    name: "B2B Conference Necton",
    patch: {
      onde: { local: "Hotel Unique" },
      cronograma: [
        momento("entrega_no_local", "2027-01-28", "08:00"),
        momento("evento", "2027-01-28", "10:00", { ate: "18:00" }),
        momento("retorno_ao_estoque", "2027-01-30", "09:00"),
      ],
      itens: [
        { sku_code: POLO, client_item_code: POLO, product_name: "Camiseta polo G", size: "G", quantity: 5 },
        { sku_code: BONE, client_item_code: BONE, product_name: "Boné", quantity: 4 },
      ],
    },
  });
}

/** O envio do rascunho recém-criado como a callable o faz: a solicitação pela transação do envio. */
async function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cliente, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente),
  });
}

/** A confirmação como a callable a faz, pela coordenação. */
async function confirmar(raw: Record<string, unknown>) {
  return confirmEventEditionTransaction(db, entradaDe(ConfirmarEdicaoSchema, raw, ROTULOS_DA_CONFIRMACAO), coordenacao);
}

/** A Necton enviada: a solicitação aberta, com a reserva, e a edição na versão 2. */
async function enviadaComPedido(sufixo: string) {
  const criada = await necton(`necton-momentos-${sufixo}`);
  await enviar(criada.id, `enviar-momentos-${sufixo}`);
  return criada.id;
}

/**
 * A edição só com a coleta, confirmada sem pedido (versão 3): a coleta, a
 * Montagem com fim previsto, o Evento e a Desmontagem, sem fim previsto.
 */
async function confirmadaSemPedido(sufixo: string) {
  const criada = await criar({
    idempotency_key: `coleta-momentos-${sufixo}`,
    name: "Feira de Uniformes",
    patch: {
      onde: { local: "Expo Center Norte" },
      coleta: { quantidade: 300 },
      cronograma: [
        momento("coleta_no_cliente", "2027-01-27", "07:00"),
        momento("montagem", "2027-01-28", "07:00", { ate: "09:30" }),
        momento("evento", "2027-01-28", "10:00", { ate: "18:00" }),
        momento("desmontagem", "2027-01-28", "18:30"),
      ],
    },
  });
  await enviar(criada.id, `enviar-coleta-${sufixo}`);
  await confirmar({ id: criada.id, expected_edicao: 2, idempotency_key: `confirmar-coleta-${sufixo}` });
  return { id: criada.id, ...(await momentosDe(criada.id)) };
}

/** O id de cada momento gravado, pelo tipo. */
async function momentosDe(id: string) {
  const cronograma = (await gravada(id)).cronograma as Array<Record<string, unknown>>;
  const de = (tipo: string) => String(cronograma.find((gravado) => gravado.tipo === tipo)?.id ?? "");
  return {
    coleta: de("coleta_no_cliente"),
    entrega: de("entrega_no_local"),
    montagem: de("montagem"),
    evento: de("evento"),
    desmontagem: de("desmontagem"),
    retorno: de("retorno_ao_estoque"),
  };
}

/** O feito gravado de um momento. */
async function feitoDe(id: string, momentoId: string) {
  const cronograma = (await gravada(id)).cronograma as Array<Record<string, unknown>>;
  return cronograma.find((gravado) => gravado.id === momentoId)?.feito as Record<string, unknown> | null;
}

/** O registro como a callable o faz: a entrada validada, com o rótulo da observação. */
async function registrar(raw: Record<string, unknown>, ator: Ator = guilherme) {
  return registerEventMomentTransaction(db, entradaDe(RegistrarMomentoSchema, raw, ROTULOS_DO_REGISTRO), ator);
}

/** O recibo do registro: op_evento_momento_ e o digest da edição, do momento e da chave, como momentos.ts. */
function reciboDoRegistro(edicao: string, momentoId: string, chaveDoRegistro: string) {
  const texto = JSON.stringify({ edition: edicao, momento: momentoId, nonce: chaveDoRegistro });
  return `op_evento_momento_${createHash("sha256").update(texto).digest("hex").slice(0, 32)}`;
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** O autor gravado na edição (actorRef de edicao-gravacao.ts). */
const autorDe = (ator: { uid: string; name: string; role: string }) => ({ uid: ator.uid, name: ator.name, role: ator.role });

let chaves = 0;
function chave(prefixo: string) {
  chaves += 1;
  return `${prefixo}-${String(chaves).padStart(6, "0")}`;
}

/** A bancada, como pick-progress.integration.test.ts: separar a linha, fechar o volume e concluir com o lacre L-0101. */
function separar(pickTaskId: string, pickLineId: string) {
  return setPickLineSeparated(db, { pick_task_id: pickTaskId, pick_line_id: pickLineId, separated: true, idempotency_key: chave("separar") }, guilherme) as Promise<Record<string, unknown>>;
}

function fecharVolume(pickTaskId: string, volumeId: string, pesoKg?: number) {
  return closeOrderVolume(db, { pick_task_id: pickTaskId, volume_id: volumeId, weight_kg: pesoKg, idempotency_key: chave("fechar-volume") }, guilherme) as Promise<Record<string, unknown>>;
}

function concluir(pickTaskId: string) {
  return completeOrderSeparation(db, { pick_task_id: pickTaskId, seal_code: "L-0101", idempotency_key: chave("concluir") }, guilherme) as Promise<Record<string, unknown>>;
}

/** O avanço genérico da tarefa: o segundo argumento é o status de agora, não o de destino. */
function avancar(taskUid: string, expectedStatus: string, operation?: Record<string, unknown>, ator: Ator = guilherme) {
  return advanceWarehouseTaskTransaction(
    db,
    { task_uid: taskUid, expected_status: expectedStatus, operation, idempotency_key: `${taskUid}:${expectedStatus}:${ator.uid}` },
    ator,
  ) as Promise<Record<string, unknown>>;
}

/** A tarefa de separação do pedido e as linhas da polo e do boné, achadas pelo SKU. */
async function linhasDoPedido(orderId: string) {
  const pickTaskId = `pick_${orderId}`;
  const linhas = await db.collection("pick_lines").where("pick_task_id", "==", pickTaskId).get();
  const linhaDe = (sku: string) => linhas.docs.find((linha) => linha.get("sku_code") === sku)!.id;
  return { pickTaskId, linhaPolo: linhaDe(POLO), linhaBone: linhaDe(BONE) };
}

/** A Necton enviada e confirmada, com o separar até padrão: o pedido aprovado, por separar. */
async function confirmadaComPedido(sufixo: string) {
  const id = await enviadaComPedido(sufixo);
  const confirmada = await confirmar({ id, expected_edicao: 2, idempotency_key: `confirmar-momentos-${sufixo}` });
  const orderId = String(confirmada.order_id);
  return { id, orderId, ...(await linhasDoPedido(orderId)), ...(await momentosDe(id)) };
}

/** A confirmada separada pela bancada em dois volumes e concluída com o lacre: a remessa por sair. */
async function separadaPelaBancada(sufixo: string) {
  const confirmada = await confirmadaComPedido(sufixo);
  await separar(confirmada.pickTaskId, confirmada.linhaPolo);
  await fecharVolume(confirmada.pickTaskId, "v1", 2.3);
  await separar(confirmada.pickTaskId, confirmada.linhaBone);
  const concluido = await concluir(confirmada.pickTaskId);
  return { ...confirmada, shipmentId: String(concluido.shipment_id) };
}

/** A saída e a entrega da remessa por Pedidos, sem a ficha. */
async function entregarPorPedidos(shipmentId: string) {
  await avancar(`shipping:${shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Rafael", vehicle_plate: "DUTE-001" });
  return avancar(`shipping:${shipmentId}`, "dispatched", { proof_reference: "Recebido por Ana", delivery_notes: "Recebido no local." }, coordenacao);
}

describe("o registro dos momentos da edição do evento", () => {
  it("1. o início de Montagem numa edição confirmada sem pedido: feito com origem registro, edicao + 1, evento momento_registrado; o segundo início recusa 'Montagem já foi registrado.' e nada muda", async () => {
    const edicao = await confirmadaSemPedido("0001");
    const registrado = await registrar({
      edition_id: edicao.id,
      momento_id: edicao.montagem,
      inicio: "2027-01-28T07:10:00-03:00",
      observacao: "Doca B",
      idempotency_key: "registrar-0001",
    });
    assert.equal(registrado.id, edicao.id);
    assert.equal(registrado.momento_id, edicao.montagem);
    assert.equal(registrado.status, "confirmado");
    assert.equal(registrado.entrega, null);
    assert.equal(registrado.edition.edicao, 4);

    const gravadaDepois = await gravada(edicao.id);
    assert.equal(gravadaDepois.status, "confirmado");
    assert.equal(gravadaDepois.edicao, 4);
    assert.equal(gravadaDepois.updated_by.uid, guilherme.uid);
    const feito = await feitoDe(edicao.id, edicao.montagem);
    assert.ok(feito);
    assert.equal(feito.inicio, "2027-01-28T10:10:00.000Z");
    assert.equal(feito.fim, null);
    assert.equal(feito.observacao, "Doca B");
    assert.equal(feito.origem, "registro");
    assert.deepEqual(feito.registrado_por, autorDe(guilherme));
    assert.match(String(feito.registrado_em), ISO);
    assert.equal(feito.corrigido_em, null);
    assert.deepEqual(registrado.feito, { ...feito });
    // Os outros momentos seguem sem registro.
    const outros = (gravadaDepois.cronograma as Array<Record<string, unknown>>).filter((gravado) => gravado.id !== edicao.montagem);
    assert.deepEqual(
      outros.map((gravado) => gravado.feito ?? null),
      [null, null, null],
    );

    const registros = await eventosDoTipo(edicao.id, "evento.momento_registrado");
    assert.equal(registros.length, 1);
    assert.deepEqual(registros[0].payload, {
      edition_id: edicao.id,
      momento_id: edicao.montagem,
      tipo: "montagem",
      inicio: "2027-01-28T10:10:00.000Z",
      fim: null,
      origem: "registro",
    });
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 0);
    const recibo = await dados(`${OPERATIONS_COLLECTION}/${reciboDoRegistro(edicao.id, edicao.montagem, "registrar-0001")}`);
    assert.equal(recibo.kind, "evento.moment.register");
    assert.equal(recibo.target_id, edicao.id);
    assert.equal(recibo.customer_code, BTG);
    // O recibo guarda só ids, o status e os passos da entrega: a observação é texto livre.
    assert.deepEqual(recibo.result, { id: edicao.id, momento_id: edicao.montagem, status: "confirmado", entrega: null });

    // Duas pessoas registram o mesmo início: a segunda recusa e nada grava.
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.montagem, inicio: "2027-01-28T07:12:00-03:00", idempotency_key: "registrar-0001-b" }, coordenacao),
      "failed-precondition",
      "Montagem já foi registrado.",
    );
    assert.equal((await gravada(edicao.id)).edicao, 4);
    assert.deepEqual(await feitoDe(edicao.id, edicao.montagem), feito);
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 1);
  });

  it("2. o primeiro registro de Evento sem pedido leva a no_evento, com edicao_no_evento; Montagem antes não leva", async () => {
    const edicao = await confirmadaSemPedido("0002");
    await registrar({ edition_id: edicao.id, momento_id: edicao.montagem, inicio: "2027-01-28T07:00:00-03:00", idempotency_key: "registrar-0002-a" });
    assert.equal((await gravada(edicao.id)).status, "confirmado");

    const noEvento = await registrar({ edition_id: edicao.id, momento_id: edicao.evento, inicio: "2027-01-28T10:05:00-03:00", idempotency_key: "registrar-0002-b" });
    assert.equal(noEvento.status, "no_evento");
    assert.equal(noEvento.edition.status, "no_evento");
    const gravadaDepois = await gravada(edicao.id);
    assert.equal(gravadaDepois.status, "no_evento");
    assert.equal(gravadaDepois.edicao, 5);
    const eventos = await eventosDoTipo(edicao.id, "evento.edicao_no_evento");
    assert.equal(eventos.length, 1);
    assert.deepEqual(eventos[0].payload, { edition_id: edicao.id, order_id: null, entregue_em: "2027-01-28T13:05:00.000Z" });

    // A Desmontagem depois não muda o status nem grava outro edicao_no_evento.
    await registrar({ edition_id: edicao.id, momento_id: edicao.desmontagem, inicio: "2027-01-28T18:40:00-03:00", idempotency_key: "registrar-0002-c" });
    assert.equal((await gravada(edicao.id)).status, "no_evento");
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 1);
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 3);
  });

  it("3. o fim: sem início recusa; Desmontagem sem ate recusa 'Desmontagem e coleta não tem fim previsto.'; Montagem grava o fim e o segundo fim recusa", async () => {
    const edicao = await confirmadaSemPedido("0003");
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.montagem, fim: "2027-01-28T09:20:00-03:00", idempotency_key: "registrar-0003-a" }),
      "failed-precondition",
      "Registre o início de Montagem antes do fim.",
    );
    await registrar({ edition_id: edicao.id, momento_id: edicao.desmontagem, inicio: "2027-01-28T18:30:00-03:00", idempotency_key: "registrar-0003-b" });
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.desmontagem, fim: "2027-01-28T20:00:00-03:00", idempotency_key: "registrar-0003-c" }),
      "failed-precondition",
      "Desmontagem e coleta não tem fim previsto.",
    );

    await registrar({ edition_id: edicao.id, momento_id: edicao.montagem, inicio: "2027-01-28T07:00:00-03:00", idempotency_key: "registrar-0003-d" });
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.montagem, fim: "2027-01-28T06:00:00-03:00", idempotency_key: "registrar-0003-e" }),
      "failed-precondition",
      "O fim de Montagem está antes do início.",
    );
    const comFim = await registrar({ edition_id: edicao.id, momento_id: edicao.montagem, fim: "2027-01-28T09:20:00-03:00", idempotency_key: "registrar-0003-f" }, coordenacao);
    assert.equal(comFim.feito.inicio, "2027-01-28T10:00:00.000Z");
    assert.equal(comFim.feito.fim, "2027-01-28T12:20:00.000Z");
    // O fim é a segunda escrita: quem registrou o início continua o autor.
    assert.deepEqual(comFim.feito.registrado_por, autorDe(guilherme));
    const registros = await eventosDoTipo(edicao.id, "evento.momento_registrado");
    const doFim = registros.find((evento) => evento.payload.fim !== null);
    assert.deepEqual(doFim?.payload, {
      edition_id: edicao.id,
      momento_id: edicao.montagem,
      tipo: "montagem",
      inicio: "2027-01-28T10:00:00.000Z",
      fim: "2027-01-28T12:20:00.000Z",
      origem: "registro",
    });
    const edicaoAntes = Number((await gravada(edicao.id)).edicao);
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.montagem, fim: "2027-01-28T09:25:00-03:00", idempotency_key: "registrar-0003-g" }),
      "failed-precondition",
      "O fim de Montagem já foi registrado.",
    );
    assert.equal((await gravada(edicao.id)).edicao, edicaoAntes);
  });

  it("4. corrigir: início e fim novos com expected_edicao, corrigido_em e o evento momento_corrigido com de e para; expected_edicao velho recusa 'A edição mudou em outra aba'; a hora da entrega com origem pedido recusa e a observação dela grava", async () => {
    const edicao = await confirmadaSemPedido("0004");
    await registrar({
      edition_id: edicao.id,
      momento_id: edicao.montagem,
      inicio: "2027-01-28T07:00:00-03:00",
      fim: "2027-01-28T09:00:00-03:00",
      idempotency_key: "registrar-0004-a",
    });
    const versao = Number((await gravada(edicao.id)).edicao);
    await recusa(
      registrar(
        { edition_id: edicao.id, momento_id: edicao.montagem, corrigir: true, expected_edicao: versao - 1, inicio: "2027-01-28T07:30:00-03:00", idempotency_key: "corrigir-0004-a" },
        coordenacao,
      ),
      "failed-precondition",
      "A edição mudou em outra aba",
    );
    await recusa(
      registrar(
        { edition_id: edicao.id, momento_id: edicao.montagem, corrigir: true, expected_edicao: versao, inicio: "2027-01-28T09:30:00-03:00", idempotency_key: "corrigir-0004-b" },
        coordenacao,
      ),
      "failed-precondition",
      "O fim de Montagem está antes do início.",
    );
    const corrigido = await registrar(
      {
        edition_id: edicao.id,
        momento_id: edicao.montagem,
        corrigir: true,
        expected_edicao: versao,
        inicio: "2027-01-28T07:30:00-03:00",
        fim: "2027-01-28T09:15:00-03:00",
        idempotency_key: "corrigir-0004-c",
      },
      coordenacao,
    );
    assert.equal(corrigido.feito.inicio, "2027-01-28T10:30:00.000Z");
    assert.equal(corrigido.feito.fim, "2027-01-28T12:15:00.000Z");
    assert.equal(corrigido.feito.origem, "registro");
    assert.deepEqual(corrigido.feito.registrado_por, autorDe(guilherme));
    assert.match(String(corrigido.feito.corrigido_em), ISO);
    assert.equal((await gravada(edicao.id)).edicao, versao + 1);
    const correcoes = await eventosDoTipo(edicao.id, "evento.momento_corrigido");
    assert.equal(correcoes.length, 1);
    assert.deepEqual(correcoes[0].payload, {
      edition_id: edicao.id,
      momento_id: edicao.montagem,
      de: { inicio: "2027-01-28T10:00:00.000Z", fim: "2027-01-28T12:00:00.000Z" },
      para: { inicio: "2027-01-28T10:30:00.000Z", fim: "2027-01-28T12:15:00.000Z" },
    });
    assert.equal(
      (await dados(`${OPERATIONS_COLLECTION}/${reciboDoRegistro(edicao.id, edicao.montagem, "corrigir-0004-c")}`)).kind,
      "evento.moment.correct",
    );
    await recusa(
      registrar(
        { edition_id: edicao.id, momento_id: edicao.evento, corrigir: true, expected_edicao: versao + 1, inicio: "2027-01-28T10:00:00-03:00", idempotency_key: "corrigir-0004-d" },
        coordenacao,
      ),
      "failed-precondition",
      "Evento ainda não foi registrado.",
    );

    // A entrega com o pedido: a hora vem da entrega e não se corrige; a observação, sim.
    const comPedido = await separadaPelaBancada("0004");
    await entregarPorPedidos(comPedido.shipmentId);
    const entregue = await gravada(comPedido.id);
    const feitoDoPedido = await feitoDe(comPedido.id, comPedido.entrega);
    assert.equal(feitoDoPedido?.origem, "pedido");
    await recusa(
      registrar(
        {
          edition_id: comPedido.id,
          momento_id: comPedido.entrega,
          corrigir: true,
          expected_edicao: Number(entregue.edicao),
          inicio: "2027-01-28T08:30:00-03:00",
          idempotency_key: "corrigir-0004-e",
        },
        coordenacao,
      ),
      "failed-precondition",
      "A hora de Entrega no local veio do pedido: só a observação muda.",
    );
    const comObservacao = await registrar(
      {
        edition_id: comPedido.id,
        momento_id: comPedido.entrega,
        corrigir: true,
        expected_edicao: Number(entregue.edicao),
        observacao: "Entregue na doca B",
        idempotency_key: "corrigir-0004-f",
      },
      coordenacao,
    );
    assert.equal(comObservacao.feito.inicio, feitoDoPedido?.inicio);
    assert.equal(comObservacao.feito.observacao, "Entregue na doca B");
    assert.equal(comObservacao.feito.origem, "pedido");
    assert.match(String(comObservacao.feito.corrigido_em), ISO);
    assert.equal(comObservacao.status, "no_evento");
    const corrigidas = await eventosDoTipo(comPedido.id, "evento.momento_corrigido");
    assert.equal(corrigidas.length, 1);
    const intervalo = { inicio: String(feitoDoPedido?.inicio), fim: null };
    assert.deepEqual(corrigidas[0].payload, { edition_id: comPedido.id, momento_id: comPedido.entrega, de: intervalo, para: intervalo });
  });

  it("5. retorno_ao_estoque recusa; a fechada recusa 'A edição já está fechada.'; a enviada recusa 'A edição ainda não foi confirmada.'", async () => {
    const confirmada = await confirmadaComPedido("0005");
    await recusa(
      registrar({ edition_id: confirmada.id, momento_id: confirmada.retorno, inicio: "2027-01-30T09:00:00-03:00", idempotency_key: "registrar-0005-a" }),
      "failed-precondition",
      "O retorno ao estoque é registrado em Registrar o retorno.",
    );
    await recusa(
      registrar({ edition_id: confirmada.id, momento_id: "mo_ffffffff", inicio: "2027-01-28T10:00:00-03:00", idempotency_key: "registrar-0005-b" }),
      "not-found",
      "Momento não encontrado.",
    );
    await recusa(
      registrar({ edition_id: "ced_ffffffffffffffff", momento_id: confirmada.evento, inicio: "2027-01-28T10:00:00-03:00", idempotency_key: "registrar-0005-c" }),
      "not-found",
      "Edição não encontrada.",
    );

    const sem = await confirmadaSemPedido("0005");
    // A edição fechada (a parte 10 fecha; aqui, o status gravado direto).
    await db.collection(EDICOES_COLLECTION).doc(sem.id).update({ status: "fechado" });
    await recusa(
      registrar({ edition_id: sem.id, momento_id: sem.evento, inicio: "2027-01-28T10:00:00-03:00", idempotency_key: "registrar-0005-d" }),
      "failed-precondition",
      "A edição já está fechada.",
    );

    const enviada = await enviadaComPedido("0005b");
    const doEnvio = await momentosDe(enviada);
    await recusa(
      registrar({ edition_id: enviada, momento_id: doEnvio.evento, inicio: "2027-01-28T10:00:00-03:00", idempotency_key: "registrar-0005-e" }),
      "failed-precondition",
      "A edição ainda não foi confirmada.",
    );
    assert.equal((await eventosDoTipo(enviada, "evento.momento_registrado")).length, 0);
    assert.equal(await recibos("op_evento_momento_"), 0);
  });

  it("6. a mesma chave devolve o mesmo resultado sem segunda escrita; a mesma chave com outro conteúdo recusa already-exists", async () => {
    const edicao = await confirmadaSemPedido("0006");
    const entrada = { edition_id: edicao.id, momento_id: edicao.montagem, inicio: "2027-01-28T07:00:00-03:00", idempotency_key: "registrar-0006" };
    const primeiro = await registrar(entrada);
    const depois = await gravada(edicao.id);
    const repetido = await registrar(entrada);
    assert.deepEqual(repetido, primeiro);
    assert.equal((await gravada(edicao.id)).edicao, depois.edicao);
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 1);
    assert.equal(await recibos("op_evento_momento_"), 1);

    await recusa(
      registrar({ ...entrada, inicio: "2027-01-28T07:05:00-03:00" }),
      "already-exists",
      "A chave de idempotência já foi usada com outro conteúdo.",
    );
    assert.equal((await gravada(edicao.id)).edicao, depois.edicao);
  });

  it("7. a entrega pela ficha: a remessa entregue pela Dutelog, o pedido ENTREGUE, a edição no evento com o feito de origem pedido e a observação; as recusas antes de embalar e sem quem levou; a repetição não entrega duas vezes", async () => {
    // Antes de embalar, não há remessa.
    const porSeparar = await confirmadaComPedido("0007a");
    await recusa(
      registrar({ edition_id: porSeparar.id, momento_id: porSeparar.entrega, entrega: { quem_levou: "Rafael", placa: "DUT-0001" }, idempotency_key: "entregar-0007-a" }),
      "failed-precondition",
      "O pedido ainda não foi separado.",
    );

    const edicao = await separadaPelaBancada("0007");
    await recusa(
      registrar({ edition_id: edicao.id, momento_id: edicao.entrega, observacao: "Doca B", idempotency_key: "entregar-0007-b" }),
      "failed-precondition",
      "Informe quem levou e a placa.",
    );
    const passosAntes = await recibos("op_advance_");

    const entrada = {
      edition_id: edicao.id,
      momento_id: edicao.entrega,
      entrega: { quem_levou: "Rafael", placa: "DUT-0001" },
      observacao: "Doca B",
      idempotency_key: "entregar-0007-c",
    };
    const entregue = await registrar(entrada);
    assert.deepEqual(entregue.entrega, { dispatched: true, delivered: true });
    assert.equal(entregue.status, "no_evento");
    assert.equal(await recibos("op_advance_"), passosAntes + 2);

    const remessa = await dados(`shipments/${edicao.shipmentId}`);
    assert.equal(remessa.status, "delivered");
    assert.equal(remessa.carrier, "Dutelog");
    assert.equal(remessa.driver_name, "Rafael");
    assert.equal(remessa.vehicle_plate, "DUT-0001");
    assert.equal(remessa.proof_reference, "Entrega própria Dutelog");
    assert.equal(remessa.delivery_notes, "Recebido pelo cliente.");
    assert.equal((await dados(`orders/${edicao.orderId}`)).status, "ENTREGUE");

    const gravadaDepois = await gravada(edicao.id);
    assert.equal(gravadaDepois.status, "no_evento");
    assert.match(gravadaDepois.pedido.entregue_em, ISO);
    assert.equal(gravadaDepois.pedido.comprovante, "Entrega própria Dutelog");
    const feito = await feitoDe(edicao.id, edicao.entrega);
    assert.equal(feito?.origem, "pedido");
    assert.equal(feito?.inicio, gravadaDepois.pedido.entregue_em);
    assert.equal(feito?.observacao, "Doca B");
    assert.equal(feito?.corrigido_em, null);
    assert.deepEqual(entregue.feito, feito);

    const registros = await eventosDoTipo(edicao.id, "evento.momento_registrado");
    assert.equal(registros.length, 1);
    assert.deepEqual(registros[0].payload, {
      edition_id: edicao.id,
      momento_id: edicao.entrega,
      tipo: "entrega_no_local",
      inicio: gravadaDepois.pedido.entregue_em,
      fim: null,
      origem: "pedido",
    });
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 1);

    // A mesma chave devolve o mesmo, sem rodar os passos de novo; outra chave recusa.
    assert.deepEqual(await registrar(entrada), entregue);
    await recusa(
      registrar({ ...entrada, idempotency_key: "entregar-0007-d" }, coordenacao),
      "failed-precondition",
      "Entrega no local já foi registrado.",
    );
    assert.equal(await recibos("op_advance_"), passosAntes + 2);
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 1);
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 1);
  });

  it("8. a remessa já em dispatched: só o passo delivered roda; a repetição com outra chave não cria segundo op_advance_ nem segunda SAÍDA", async () => {
    const edicao = await separadaPelaBancada("0008");
    // A saída por Pedidos, sem a ficha: a remessa saiu e não chegou.
    await avancar(`shipping:${edicao.shipmentId}`, "ready_to_dispatch", { carrier: "Dutelog", driver_name: "Paulo", vehicle_plate: "DUT-0002" });
    assert.equal((await dados(`shipments/${edicao.shipmentId}`)).status, "dispatched");
    const passosAntes = await recibos("op_advance_");
    const saidas = async () => (await db.collection("movements").where("tipo_mov", "==", "SAIDA").get()).size;
    const saidasAntes = await saidas();

    const entrada = {
      edition_id: edicao.id,
      momento_id: edicao.entrega,
      entrega: { quem_levou: "Rafael", placa: "DUT-0001", quem_recebeu: "Ana" },
      idempotency_key: "entregar-0008-a",
    };
    const entregue = await registrar(entrada);
    assert.deepEqual(entregue.entrega, { dispatched: false, delivered: true });
    assert.equal(entregue.status, "no_evento");
    assert.equal(await recibos("op_advance_"), passosAntes + 1);

    const remessa = await dados(`shipments/${edicao.shipmentId}`);
    assert.equal(remessa.status, "delivered");
    // Quem levou e a placa ficam os da saída por Pedidos: a ficha só fez a chegada.
    assert.equal(remessa.driver_name, "Paulo");
    assert.equal(remessa.vehicle_plate, "DUT-0002");
    assert.equal(remessa.proof_reference, "Ana");
    assert.equal(remessa.delivery_notes, "Recebido pelo cliente.");
    assert.equal((await dados(`orders/${edicao.orderId}`)).status, "ENTREGUE");
    assert.equal((await feitoDe(edicao.id, edicao.entrega))?.origem, "pedido");
    const saidasDepois = await saidas();

    await recusa(registrar({ ...entrada, idempotency_key: "entregar-0008-b" }), "failed-precondition", "Entrega no local já foi registrado.");
    assert.equal(await recibos("op_advance_"), passosAntes + 1);
    assert.equal(await saidas(), saidasDepois);
    // A SAÍDA das duas linhas nasce na chegada, uma vez só.
    assert.deepEqual([saidasAntes, saidasDepois], [0, 2]);
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 1);
  });

  it("9. a equipe: grava equipe e observacoes_dutelog com edicao + 1 e o evento edicao_salva com criada false; expected_edicao velho recusa; a enviada e a fechada recusam", async () => {
    const salvar = (raw: Record<string, unknown>, ator: Ator = guilherme) => saveEventEditionTeamTransaction(db, entradaDe(SalvarEquipeSchema, raw), ator);
    const edicao = await confirmadaSemPedido("0009");
    const salvo = await salvar({
      edition_id: edicao.id,
      expected_edicao: 3,
      equipe: { estoquistas: "Rafael e Paulo", do_cliente: "", veiculo: "Fiorino DUT-0001", contato_no_local: "Ana · 11 99999-0000" },
      observacoes_dutelog: "Levar a escada",
    });
    assert.equal(salvo.id, edicao.id);
    assert.equal(salvo.edicao, 4);
    const gravadaDepois = await gravada(edicao.id);
    assert.equal(gravadaDepois.edicao, 4);
    assert.deepEqual(gravadaDepois.equipe, { estoquistas: "Rafael e Paulo", do_cliente: null, veiculo: "Fiorino DUT-0001", contato_no_local: "Ana · 11 99999-0000" });
    assert.equal(gravadaDepois.observacoes_dutelog, "Levar a escada");
    assert.deepEqual(gravadaDepois.updated_by, autorDe(guilherme));
    assert.deepEqual(salvo.edition.equipe, gravadaDepois.equipe);

    const salvos = await eventosDoTipo(edicao.id, "evento.edicao_salva");
    const doSalvar = salvos.find((evento) => evento.payload.criada === false && evento.actor?.uid === guilherme.uid);
    assert.ok(doSalvar);
    assert.deepEqual(doSalvar.payload, { edition_id: edicao.id, event_id: String(gravadaDepois.event_id), criada: false, itens: 0, momentos: 4 });

    // Só as observações: a equipe fica; o vazio apaga as observações.
    const soObservacoes = await salvar({ edition_id: edicao.id, expected_edicao: 4, observacoes_dutelog: "" }, coordenacao);
    assert.equal(soObservacoes.edicao, 5);
    assert.equal((await gravada(edicao.id)).observacoes_dutelog, null);
    assert.deepEqual((await gravada(edicao.id)).equipe, gravadaDepois.equipe);

    await recusa(salvar({ edition_id: edicao.id, expected_edicao: 4, observacoes_dutelog: "Outra" }), "failed-precondition", "A edição mudou em outra aba");
    assert.equal((await gravada(edicao.id)).edicao, 5);

    const enviada = await enviadaComPedido("0009");
    await recusa(salvar({ edition_id: enviada, expected_edicao: 2, observacoes_dutelog: "Cedo" }), "failed-precondition", "A edição ainda não foi confirmada.");

    await db.collection(EDICOES_COLLECTION).doc(edicao.id).update({ status: "fechado" });
    await recusa(salvar({ edition_id: edicao.id, expected_edicao: 5, observacoes_dutelog: "Tarde" }), "failed-precondition", "A edição já está fechada.");
    assert.equal((await gravada(edicao.id)).edicao, 5);
  });

  it("10. o wms registra e salva a equipe na edição de outro cliente: a equipe opera todos os clientes, e o evento leva o cliente da edição", async () => {
    const ITAU = "Itaú";
    const clienteDoItau = { uid: "client-itau", email: "eventos@itau.com.br", name: "Eventos Itaú", role: "cliente", customer_code: ITAU };
    await db.collection("users").doc(clienteDoItau.uid).set(clienteDoItau);
    await db.collection("customers").doc("Itau").set({ code: ITAU, customer_code: ITAU, name: "Itaú Unibanco", sku_prefix: "ITAU", status: "active" });
    const criada = await saveEventEditionTransaction(
      db,
      {
        ...entradaDoSalvar({
          idempotency_key: "convencao-itau-0010",
          name: "Convenção regional",
          patch: {
            onde: { local: "Expo Center Norte" },
            coleta: { quantidade: 40 },
            cronograma: [momento("coleta_no_cliente", "2027-02-09", "07:00"), momento("montagem", "2027-02-10", "07:00", { ate: "09:00" }), momento("evento", "2027-02-10", "10:00", { ate: "18:00" })],
          },
        }),
        customer_code: ITAU,
      },
      clienteDoItau,
    );
    await sendEventEditionTransaction(db, { id: criada.id, expected_edicao: 1, idempotency_key: "enviar-itau-0010", customer_code: ITAU }, clienteDoItau, {
      criarSolicitacao: criarSolicitacaoDaEdicao(db, clienteDoItau),
    });
    await confirmar({ id: criada.id, expected_edicao: 2, idempotency_key: "confirmar-itau-0010" });
    const { montagem } = await momentosDe(criada.id);

    const registrado = await registrar({ edition_id: criada.id, momento_id: montagem, inicio: "2027-02-10T07:05:00-03:00", idempotency_key: "registrar-itau-0010" });
    assert.equal(registrado.edition.customer_code, ITAU);
    assert.equal((await feitoDe(criada.id, montagem))?.origem, "registro");
    const [registro] = await eventosDoTipo(criada.id, "evento.momento_registrado");
    assert.equal(registro?.customer_code, ITAU);
    const recibo = await dados(`${OPERATIONS_COLLECTION}/${reciboDoRegistro(criada.id, montagem, "registrar-itau-0010")}`);
    assert.equal(recibo.customer_code, ITAU);

    const salvo = await saveEventEditionTeamTransaction(db, entradaDe(SalvarEquipeSchema, { edition_id: criada.id, expected_edicao: 4, observacoes_dutelog: "Portão 3" }), guilherme);
    assert.equal(salvo.edicao, 5);
    assert.equal((await gravada(criada.id)).observacoes_dutelog, "Portão 3");
    assert.ok((await eventosDoTipo(criada.id, "evento.edicao_salva")).every((evento) => evento.customer_code === ITAU));
  });

  it("11. a queda entre os passos da remessa e a transação da edição: a repetição com a mesma chave não roda os passos de novo e grava a observação; outra chave continua recusando", async () => {
    const edicao = await separadaPelaBancada("0011");
    const passosAntes = await recibos("op_advance_");
    const entrada = {
      edition_id: edicao.id,
      momento_id: edicao.entrega,
      entrega: { quem_levou: "Rafael", placa: "DUT-0001" },
      observacao: "Doca B",
      idempotency_key: "entregar-0011-a",
    };
    // A queda: a primeira transação depois de a remessa chegar (a da edição) não acontece.
    const original = db.runTransaction.bind(db);
    let caiu = false;
    db.runTransaction = (async (...argumentos: Parameters<Firestore["runTransaction"]>) => {
      if (!caiu && (await dados(`shipments/${edicao.shipmentId}`)).status === "delivered") {
        caiu = true;
        throw Object.assign(new Error("Sem resposta."), { code: "unavailable" });
      }
      return original(...argumentos);
    }) as Firestore["runTransaction"];
    try {
      await assert.rejects(registrar(entrada), /Sem resposta\./);
    } finally {
      db.runTransaction = original;
    }
    assert.equal(caiu, true);
    assert.equal((await dados(`shipments/${edicao.shipmentId}`)).status, "delivered");
    assert.equal((await feitoDe(edicao.id, edicao.entrega))?.observacao, null);
    assert.equal(await recibos("op_evento_momento_"), 0);

    const entregue = await registrar(entrada);
    assert.deepEqual(entregue.entrega, { dispatched: true, delivered: true });
    assert.equal(entregue.status, "no_evento");
    assert.equal(await recibos("op_advance_"), passosAntes + 2);
    const feito = await feitoDe(edicao.id, edicao.entrega);
    assert.equal(feito?.origem, "pedido");
    assert.equal(feito?.observacao, "Doca B");
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 1);
    assert.equal((await eventosDoTipo(edicao.id, "evento.edicao_no_evento")).length, 1);
    assert.deepEqual(await registrar(entrada), entregue);

    await recusa(registrar({ ...entrada, idempotency_key: "entregar-0011-b" }), "failed-precondition", "Entrega no local já foi registrado.");
    assert.equal((await eventosDoTipo(edicao.id, "evento.momento_registrado")).length, 1);
  });
});
