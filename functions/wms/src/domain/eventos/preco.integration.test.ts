import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";

import type { ArquivoNoBucket, BucketDosEventos } from "./arquivos.js";
import { ConfirmarEdicaoSchema, ROTULOS_DA_CONFIRMACAO, confirmEventEditionTransaction, type DepsDaConfirmacao } from "./confirmacao.js";
import { entradaDe, entradaDoSalvar } from "./edicao.js";
import { EDICOES_COLLECTION, OPERATIONS_COLLECTION, PRECOS_COLLECTION, saveEventEditionTransaction, sendEventEditionTransaction } from "./edicao-gravacao.js";
import { criarSolicitacaoDaEdicao } from "./envio.js";
import {
  FecharEdicaoSchema,
  FecharPrecoSchema,
  ROTULOS_DO_PRECO_NO_CONFIRMAR,
  caminhoDeValores,
  closeEventEditionTransaction,
  depsDoPreco,
  setEventEditionPriceTransaction,
} from "./preco.js";

/**
 * O preço fechado, a proposta e o fechamento da edição do evento no emulador
 * (eventos, parte 10): o admin confirma com o preço e a proposta numa
 * transação só (um recibo, dois eventos, nenhum valor na edição, nos
 * payloads nem no recibo), sem pedido e com ele (na transação da aprovação);
 * o interno que manda o preço é recusado pela callable; a proposta que não
 * chegou ao bucket, ou que não é PDF nem imagem, recusa sem gravar nada; o
 * financeiro fecha e altera o preço por setEventEditionPrice, e a segunda
 * proposta se acrescenta; a coordenação fecha a edição retornada, e só ela.
 * O bucket é falso, como o da parte 3.
 */

const PROJECT_ID = "demo-dute-operations";
const BTG = "BTG Pactual";
const POLO = "BTG-POLO-G";
const BONE = "BTG-BONE";
const PROPOSTA = "dc_0000000000000001.pdf";
const SEGUNDA = "dc_0000000000000002.png";

const coordenacao = { uid: "coord-1", email: "coord@dutelog.com.br", name: "Mariana Lopes", role: "interno", customer_code: "Dutelog" };
const cliente = { uid: "client-1", email: "compras@btg.com.br", name: "Compras BTG", role: "cliente", customer_code: BTG };
const leonardo = { uid: "admin-1", email: "leonardo@dutelog.com.br", name: "Leonardo", role: "admin", customer_code: "Dutelog" };
const financeiro = { uid: "fin-1", email: "financeiro@dutelog.com.br", name: "Fernanda Reis", role: "financeiro", customer_code: "Dutelog" };

type Ator = typeof coordenacao | typeof leonardo | typeof financeiro;

/** A entrada do Confirmar como a callable a lê: os rótulos da confirmação e os do preço. */
const ROTULOS_DO_CONFIRMAR = { ...ROTULOS_DA_CONFIRMACAO, ...ROTULOS_DO_PRECO_NO_CONFIRMAR };

type Callable = { run: (request: never) => Promise<unknown> };

let db: Firestore;
let app: ReturnType<typeof initializeApp>;
let callables: Record<string, unknown>;

let noBucket: Map<string, ArquivoNoBucket>;
let apagados: string[];
let geracao = 1_764_000_000_000_000;

const bucket: BucketDosEventos = {
  conferir: async (caminho) => noBucket.get(caminho) ?? null,
  apagar: async (caminho, generation) => {
    apagados.push(`${caminho}#${generation}`);
    noBucket.delete(caminho);
  },
};

/** O arquivo que o navegador subiu: o tipo e o tamanho que o bucket guarda, com uma geração nova. */
function subiu(caminho: string, contentType: string, size = 1_234) {
  geracao += 1;
  noBucket.set(caminho, { contentType, size, generation: String(geracao) });
  return `${caminho}#${geracao}`;
}

before(async () => {
  app = initializeApp({ projectId: PROJECT_ID }, "eventos-preco-test");
  db = getFirestore(app);
  // As callables de verdade, como callables-papeis.integration.test.ts: o caso 2 chama confirmEventEdition pelo .run.
  callables = (await import("../../index.js")) as Record<string, unknown>;
});

after(async () => {
  await deleteApp(app);
});

beforeEach(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST não definido.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`, { method: "DELETE" });
  noBucket = new Map();
  apagados = [];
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

async function precoDe(id: string) {
  return (await db.collection(PRECOS_COLLECTION).doc(id).get()).data() ?? {};
}

async function eventsFor(id: string) {
  const snapshot = await db.collection("events").where("entity_id", "==", id).get();
  return snapshot.docs.map((documento) => documento.data());
}

async function eventosDoTipo(id: string, tipo: string) {
  return (await eventsFor(id)).filter((evento) => evento.type === tipo);
}

/** Os recibos cujo id começa com o prefixo (op_evento_confirm_, op_evento_price_, op_evento_close_). */
async function recibos(prefixo: string) {
  return (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith(prefixo)).map((documento) => documento.data());
}

async function recusa(promessa: Promise<unknown>, codigo: string, mensagem: string) {
  await assert.rejects(promessa, (erro: unknown) => {
    assert.equal((erro as { code?: string }).code, codigo);
    assert.equal((erro as Error).message, mensagem);
    return true;
  });
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** O autor gravado (actorRef de edicao-gravacao.ts). */
const autorDe = (ator: { uid: string; name: string; role: string }) => ({ uid: ator.uid, name: ator.name, role: ator.role });

const momento = (tipo: string, data: string, hora: string, extra: Record<string, unknown> = {}) => ({ tipo, data, hora, ...extra });

async function criar(raw: Record<string, unknown>) {
  return saveEventEditionTransaction(db, { ...entradaDoSalvar(raw), customer_code: BTG }, cliente);
}

/** O envio como a callable o faz: com itens, a solicitação na transação do envio. */
async function enviar(id: string, chave: string) {
  return sendEventEditionTransaction(db, { id, expected_edicao: 1, idempotency_key: chave, customer_code: BTG }, cliente, {
    criarSolicitacao: criarSolicitacaoDaEdicao(db, cliente),
  });
}

/** A DEMO-Banco Cerrado só com a coleta no cliente, enviada: sem pedido, a confirmação é a da transação própria. */
async function enviadaSoColeta(sufixo: string) {
  const criada = await criar({
    idempotency_key: `demo-cerrado-preco-${sufixo}`,
    name: "B2B Conference DEMO-Banco Cerrado",
    patch: {
      onde: { local: "Hotel Unique" },
      coleta: { quantidade: 300 },
      cronograma: [momento("coleta_no_cliente", "2027-01-27", "07:00"), momento("evento", "2027-01-28", "09:00")],
    },
  });
  const enviada = await enviar(criada.id, `enviar-preco-${sufixo}`);
  assert.equal(enviada.request_id, null);
  return { id: criada.id };
}

/** A DEMO-Banco Cerrado com a polo G e o boné do estoque, enviada: a solicitação aberta, com a reserva. */
async function enviadaComPedido(sufixo: string) {
  const criada = await criar({
    idempotency_key: `demo-cerrado-preco-${sufixo}`,
    name: "B2B Conference DEMO-Banco Cerrado",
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
  const enviada = await enviar(criada.id, `enviar-preco-${sufixo}`);
  return { id: criada.id, requestId: String(enviada.request_id) };
}

/** A confirmação como a callable a faz: a entrada com os rótulos do Confirmar e os deps do preço, conferido no bucket antes. */
async function confirmar(raw: Record<string, unknown>, ator: Ator = leonardo) {
  const entrada = entradaDe(ConfirmarEdicaoSchema, raw, ROTULOS_DO_CONFIRMAR);
  return confirmEventEditionTransaction(db, entrada, ator, await depsDoPreco(db, entrada, ator, bucket));
}

async function fecharPreco(raw: Record<string, unknown>, ator: Ator = financeiro) {
  return setEventEditionPriceTransaction(db, entradaDe(FecharPrecoSchema, raw), ator, bucket);
}

async function fechar(raw: Record<string, unknown>, ator: Ator = coordenacao) {
  return closeEventEditionTransaction(db, entradaDe(FecharEdicaoSchema, raw), ator);
}

/** O status do caso direto no documento, como o caso 10 da parte 2. */
async function mudarStatus(id: string, status: string) {
  await db.collection(EDICOES_COLLECTION).doc(id).update({ status });
}

/** Nenhum valor no que o wms e o histórico leem: a edição, os eventos e os recibos (o número inteiro, nunca dentro de outro). */
function semValor(dados: unknown, ...valores: number[]) {
  const texto = JSON.stringify(dados);
  assert.equal(texto.includes("R$"), false);
  for (const valor of valores) assert.doesNotMatch(texto, new RegExp(`(^|\D)${valor}(\D|$)`), String(valor));
}

/** A edição só com coleta enviada e intacta: nem a confirmação nem o preço gravaram. */
async function nadaGravado(id: string) {
  const edicao = await gravada(id);
  assert.equal(edicao.status, "enviado");
  assert.equal(edicao.edicao, 2);
  const preco = await precoDe(id);
  assert.equal(preco.fechado_cents, null);
  assert.deepEqual(preco.documentos, []);
  assert.equal((await recibos("op_evento_confirm_")).length, 0);
  assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 0);
  assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 0);
}

describe("o preço fechado e o fechamento da edição do evento", () => {
  it("1. o admin confirma a edição sem pedido com o preço e a proposta: um recibo, dois eventos, o preço em client_event_prices e nada de valor na edição nem nos payloads", async () => {
    const { id } = await enviadaSoColeta("0001");
    subiu(caminhoDeValores(BTG, id, PROPOSTA), "application/pdf");
    const entrada = {
      id,
      expected_edicao: 2,
      idempotency_key: "confirmar-preco-0001",
      preco: { fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem", proposta: { arquivo: PROPOSTA, nome: "proposta-demo-cerrado-2027.pdf" } },
    };

    const confirmada = await confirmar(entrada);
    assert.equal(confirmada.status, "confirmado");
    assert.equal(confirmada.order_id, null);
    assert.equal(confirmada.separar_ate, "2027-01-27");

    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    const preco = await precoDe(id);
    assert.equal(preco.id, id);
    assert.equal(preco.edition_id, id);
    assert.equal(preco.event_id, edicao.event_id);
    assert.equal(preco.customer_code, BTG);
    assert.equal(preco.fechado_cents, 980000);
    assert.equal(preco.fechado_observacao, "Frete, equipe e montagem");
    assert.deepEqual(preco.fechado_por, autorDe(leonardo));
    assert.equal(typeof preco.fechado_em?.toDate, "function");
    assert.equal(preco.documentos.length, 1);
    const [documento] = preco.documentos;
    assert.match(documento.registrado_em, ISO);
    assert.deepEqual(
      { ...documento, registrado_em: "" },
      {
        id: "dc_0000000000000001",
        caminho: `eventos/${BTG}/${id}/valores/${PROPOSTA}`,
        nome: "proposta-demo-cerrado-2027.pdf",
        tipo: "application/pdf",
        tamanho: 1234,
        registrado_por: autorDe(leonardo),
        registrado_em: "",
      },
    );

    // Um ato, um recibo (o da confirmação) e dois eventos; o do preço leva só a edição.
    assert.equal((await recibos("op_evento_confirm_")).length, 1);
    assert.equal((await recibos("op_evento_price_")).length, 0);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);
    const fechamentos = await eventosDoTipo(id, "evento.preco_fechado");
    assert.equal(fechamentos.length, 1);
    assert.deepEqual(fechamentos[0].payload, { edition_id: id });
    assert.equal(fechamentos[0].title, "Preço fechado");
    assert.equal(fechamentos[0].description, "B2B Conference DEMO-Banco Cerrado · 2027");

    // Nada de valor na edição, nos eventos nem no recibo.
    for (const campo of ["fechado_cents", "fechado_observacao", "fechado_por", "fechado_em"]) assert.equal(campo in edicao, false, campo);
    assert.deepEqual(edicao.documentos, []);
    semValor([edicao, await eventsFor(id), await recibos("op_evento_confirm_")], 980000);

    // A resposta perdida: a mesma chave devolve o mesmo, sem segundo evento; com outro preço, recusa, e o preço fica o primeiro.
    assert.deepEqual(await confirmar(entrada), confirmada);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 1);
    assert.equal((await precoDe(id)).documentos.length, 1);
    await recusa(confirmar({ ...entrada, preco: { fechado_cents: 1_020_000 } }), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
    assert.equal((await precoDe(id)).fechado_cents, 980000);
  });

  it("2. a callable recusa o interno com preco: permission-denied 'Só quem vê valores fecha o preço.' e a edição continua enviada; sem preco a recusa não é permission-denied, e a transação confirma a edição do interno", async () => {
    const { id } = await enviadaSoColeta("0002");
    await db.collection("users").doc(coordenacao.uid).set({ role: "interno", nome: coordenacao.name });
    const callable = callables.confirmEventEdition as Callable;
    const chamar = (data: Record<string, unknown>) =>
      callable.run({ auth: { uid: coordenacao.uid, token: { email: coordenacao.email } }, data, rawRequest: { headers: {} } } as never);
    const entrada = { id, expected_edicao: 2, idempotency_key: "confirmar-preco-0002" };

    await recusa(chamar({ ...entrada, preco: { fechado_cents: 980000 } }), "permission-denied", "Só quem vê valores fecha o preço.");
    assert.equal((await gravada(id)).status, "enviado");

    // Sem preco, o interno passa da checagem do preço; no emulador, quem recusa é a liberação.
    await assert.rejects(chamar(entrada), (erro: unknown) => {
      assert.notEqual((erro as { code?: string }).code, "permission-denied");
      assert.equal((erro as { code?: string }).code, "failed-precondition");
      assert.equal((erro as Error).message, "Eventos ainda não liberados neste ambiente.");
      return true;
    });
    assert.equal((await gravada(id)).status, "enviado");

    // A confirmação do interno, sem preço, pela transação: o preço fica em branco.
    const confirmada = await confirmar(entrada, coordenacao);
    assert.equal(confirmada.status, "confirmado");
    const preco = await precoDe(id);
    assert.equal(preco.fechado_cents, null);
    assert.equal(preco.fechado_por, null);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 0);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);
  });

  it("3. a proposta que não está no bucket recusa 'A proposta não chegou ao armazenamento. Envie de novo.' e nem o preço nem a confirmação gravam; o .zip é apagado e recusado", async () => {
    const { id } = await enviadaSoColeta("0003");
    const semArquivo = {
      id,
      expected_edicao: 2,
      idempotency_key: "confirmar-preco-0003",
      preco: { fechado_cents: 980000, proposta: { arquivo: "dc_0000000000000002.pdf", nome: "proposta.pdf" } },
    };
    await recusa(confirmar(semArquivo), "failed-precondition", "A proposta não chegou ao armazenamento. Envie de novo.");
    assert.deepEqual(apagados, []);
    await nadaGravado(id);

    // O nome .pdf com o conteúdo de um .zip: a regra aceitaria o nome, e a callable confere o tipo no bucket.
    const zip = caminhoDeValores(BTG, id, "dc_0000000000000003.pdf");
    const apagado = subiu(zip, "application/zip");
    await recusa(
      confirmar({ ...semArquivo, idempotency_key: "confirmar-preco-0003b", preco: { fechado_cents: 980000, proposta: { arquivo: "dc_0000000000000003.pdf", nome: "proposta.zip" } } }),
      "invalid-argument",
      "A proposta precisa ser PDF ou imagem.",
    );
    assert.deepEqual(apagados, [apagado]);
    assert.equal(noBucket.has(zip), false);
    await nadaGravado(id);
  });

  it("4. setEventEditionPrice do financeiro em confirmado grava fechado_cents, fechado_por e fechado_em; 'Alterar' com outra chave regrava e documentos ganha a segunda proposta", async () => {
    const { id } = await enviadaSoColeta("0004");
    await confirmar({ id, expected_edicao: 2, idempotency_key: "confirmar-preco-0004" }, coordenacao);
    subiu(caminhoDeValores(BTG, id, PROPOSTA), "application/pdf");
    const entrada = {
      edition_id: id,
      idempotency_key: "preco-0004a",
      fechado_cents: 980000,
      fechado_observacao: "Frete, equipe e montagem",
      proposta: { arquivo: PROPOSTA, nome: "proposta-demo-cerrado-2027.pdf" },
    };

    const fechado = await fecharPreco(entrada);
    assert.deepEqual(fechado, { id, fechado_cents: 980000, proposta: "dc_0000000000000001" });
    let preco = await precoDe(id);
    assert.equal(preco.fechado_cents, 980000);
    assert.equal(preco.fechado_observacao, "Frete, equipe e montagem");
    assert.deepEqual(preco.fechado_por, autorDe(financeiro));
    assert.equal(typeof preco.fechado_em?.toDate, "function");
    assert.deepEqual(
      preco.documentos.map((documento: Record<string, unknown>) => documento.id),
      ["dc_0000000000000001"],
    );

    // O recibo guarda só ids: a repetição devolve o fechado_cents da entrada, que o mesmo input_hash garante.
    const [recibo] = await recibos("op_evento_price_");
    assert.equal(recibo.kind, "evento.price");
    assert.equal(recibo.target_id, id);
    assert.equal(recibo.customer_code, BTG);
    assert.deepEqual(recibo.result, { id, proposta: "dc_0000000000000001" });
    semValor(recibo, 980000);
    assert.deepEqual(await fecharPreco(entrada), fechado);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 1);
    await recusa(fecharPreco({ ...entrada, fechado_cents: 990000 }), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
    assert.equal((await precoDe(id)).fechado_cents, 980000);

    // "Alterar": a mesma callable, com outra chave; a segunda proposta se acrescenta.
    subiu(caminhoDeValores(BTG, id, SEGUNDA), "image/png", 2048);
    const alterado = await fecharPreco({
      edition_id: id,
      idempotency_key: "preco-0004b",
      fechado_cents: 1_020_000,
      fechado_observacao: "Frete, equipe, montagem e seguro",
      proposta: { arquivo: SEGUNDA, nome: "proposta-revista.png" },
    });
    assert.deepEqual(alterado, { id, fechado_cents: 1_020_000, proposta: "dc_0000000000000002" });
    preco = await precoDe(id);
    assert.equal(preco.fechado_cents, 1_020_000);
    assert.equal(preco.fechado_observacao, "Frete, equipe, montagem e seguro");
    assert.deepEqual(
      preco.documentos.map((documento: Record<string, unknown>) => [documento.id, documento.tipo, documento.tamanho]),
      [
        ["dc_0000000000000001", "application/pdf", 1234],
        ["dc_0000000000000002", "image/png", 2048],
      ],
    );
    // Sem proposta, o "Alterar" muda o preço e deixa os documentos; o vazio da observação vira null.
    assert.deepEqual(await fecharPreco({ edition_id: id, idempotency_key: "preco-0004c", fechado_cents: 1_000_000, fechado_observacao: "" }), {
      id,
      fechado_cents: 1_000_000,
      proposta: null,
    });
    preco = await precoDe(id);
    assert.equal(preco.fechado_cents, 1_000_000);
    assert.equal(preco.fechado_observacao, null);
    assert.equal(preco.documentos.length, 2);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 3);

    // O preço não mexe na edição.
    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.edicao, 3);
    semValor([edicao, await eventsFor(id), await recibos("op_evento_price_")], 980000, 1020000, 1000000);
  });

  it("5. o preço em enviado recusa 'O preço se fecha a partir da confirmação.'; em fechado, 'A edição já está fechada.'", async () => {
    const { id } = await enviadaSoColeta("0005");
    await recusa(
      fecharPreco({ edition_id: id, idempotency_key: "preco-0005a", fechado_cents: 980000 }, leonardo),
      "failed-precondition",
      "O preço se fecha a partir da confirmação.",
    );
    assert.equal((await precoDe(id)).fechado_cents, null);

    await mudarStatus(id, "fechado");
    await recusa(fecharPreco({ edition_id: id, idempotency_key: "preco-0005b", fechado_cents: 980000 }, leonardo), "failed-precondition", "A edição já está fechada.");
    assert.equal((await precoDe(id)).fechado_cents, null);
    assert.equal((await recibos("op_evento_price_")).length, 0);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 0);
  });

  it("6. closeEventEdition em no_evento recusa 'Registre o retorno antes de fechar a edição.'; em retornado grava fechado, fechada_em, edicao + 1 e o evento edicao_fechada", async () => {
    const { id } = await enviadaSoColeta("0006");
    await mudarStatus(id, "no_evento");
    await recusa(fechar({ edition_id: id, idempotency_key: "fechar-0006a" }), "failed-precondition", "Registre o retorno antes de fechar a edição.");
    assert.equal((await gravada(id)).status, "no_evento");
    assert.equal((await eventosDoTipo(id, "evento.edicao_fechada")).length, 0);

    // Retornada, com os momentos sem registro e sem preço: só o retorno trava, e ele está feito.
    await mudarStatus(id, "retornado");
    const antes = await gravada(id);
    assert.equal(antes.fechada_em, null);
    const fechada = await fechar({ edition_id: id, idempotency_key: "fechar-0006b" });
    assert.deepEqual(fechada, { id, status: "fechado", edicao: antes.edicao + 1 });

    const edicao = await gravada(id);
    assert.equal(edicao.status, "fechado");
    assert.equal(edicao.edicao, antes.edicao + 1);
    assert.equal(typeof edicao.fechada_em?.toDate, "function");
    assert.equal(typeof edicao.updated_at?.toDate, "function");
    assert.deepEqual(edicao.updated_by, autorDe(coordenacao));
    assert.equal((await precoDe(id)).fechado_cents, null);
    const fechamentos = await eventosDoTipo(id, "evento.edicao_fechada");
    assert.equal(fechamentos.length, 1);
    assert.deepEqual(fechamentos[0].payload, { edition_id: id });
    assert.equal(fechamentos[0].title, "Edição fechada");
    const [recibo] = await recibos("op_evento_close_");
    assert.equal(recibo.kind, "evento.close");
    assert.equal(recibo.target_id, id);
    assert.deepEqual(recibo.result, fechada);
  });

  it("7. a mesma chave de fechar devolve o mesmo e deixa um só evento; outra chave recusa 'A edição já está fechada.'; a mesma chave com outro conteúdo, already-exists", async () => {
    const { id } = await enviadaSoColeta("0007");
    await mudarStatus(id, "retornado");
    const entrada = { edition_id: id, idempotency_key: "fechar-0007" };

    // O clique duplo: a mesma chave devolve o mesmo resultado, com um só evento e uma só versão a mais.
    const primeira = await fechar(entrada);
    assert.deepEqual(await fechar(entrada), primeira);
    assert.equal((await gravada(id)).edicao, primeira.edicao);
    assert.equal((await eventosDoTipo(id, "evento.edicao_fechada")).length, 1);
    assert.equal((await recibos("op_evento_close_")).length, 1);

    await recusa(fechar({ edition_id: id, idempotency_key: "fechar-0007b" }), "failed-precondition", "A edição já está fechada.");

    // A entrada só tem a edição e a chave, e o recibo leva as duas: a mesma chave com outro conteúdo é o
    // recibo desta chave com outro input_hash, como o de uma versão anterior da entrada.
    const [recibo] = (await db.collection(OPERATIONS_COLLECTION).get()).docs.filter((documento) => documento.id.startsWith("op_evento_close_"));
    await recibo.ref.update({ input_hash: "outro-conteudo" });
    await recusa(fechar(entrada), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
    assert.equal((await eventosDoTipo(id, "evento.edicao_fechada")).length, 1);
  });

  it("8. a edição que não existe é not-found 'Edição não encontrada.' no preço e no fechamento", async () => {
    for (const editionId of ["ced_ffffffffffffffff", "ced_ffff/ffffffffffff"]) {
      await recusa(fecharPreco({ edition_id: editionId, idempotency_key: "preco-0008", fechado_cents: 980000 }, leonardo), "not-found", "Edição não encontrada.");
      await recusa(fechar({ edition_id: editionId, idempotency_key: "fechar-0008" }), "not-found", "Edição não encontrada.");
    }
    assert.equal((await recibos("op_evento_")).length, 0);
    assert.equal((await db.collection(PRECOS_COLLECTION).get()).size, 0);
  });

  it("9. com pedido, o admin confirma com o preço na mesma transação da aprovação: a solicitação aprovada, o pedido, a edição confirmada e o preço em client_event_prices, um recibo só (o da decisão, sem op_evento_confirm_) com evento.edicao_confirmada e evento.preco_fechado nos events; o aoConfirmar que recusa desfaz a aprovação; depois, a mesma chave com outro preço recusa already-exists, e client_event_prices guarda o primeiro", async () => {
    const { id, requestId } = await enviadaComPedido("0009");
    const orderId = `ord_${requestId}`;
    subiu(caminhoDeValores(BTG, id, PROPOSTA), "application/pdf");
    const raw = {
      id,
      expected_edicao: 2,
      separar_ate: "2027-01-26",
      idempotency_key: "confirmar-preco-0009",
      preco: { fechado_cents: 980000, fechado_observacao: "Frete, equipe e montagem", proposta: { arquivo: PROPOSTA, nome: "proposta-demo-cerrado-2027.pdf" } },
    };
    const entrada = entradaDe(ConfirmarEdicaoSchema, raw, ROTULOS_DO_CONFIRMAR);

    // O gravarPreco não lê nem recusa: um aoConfirmar que grava o preço e depois recusa desfaz a aprovação inteira.
    const deps = await depsDoPreco(db, entrada, leonardo, bucket);
    const recusaDepoisDoPreco: DepsDaConfirmacao = {
      aoConfirmar: (...args) => {
        deps.aoConfirmar?.(...args);
        throw new HttpsError("failed-precondition", "O preço não fechou.");
      },
    };
    await recusa(confirmEventEditionTransaction(db, entrada, leonardo, recusaDepoisDoPreco), "failed-precondition", "O preço não fechou.");
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "open");
    assert.equal((await db.doc(`orders/${orderId}`).get()).exists, false);
    const intacta = await gravada(id);
    assert.equal(intacta.status, "enviado");
    assert.equal(intacta.edicao, 2);
    assert.equal((await precoDe(id)).fechado_cents, null);
    assert.deepEqual((await precoDe(id)).documentos, []);
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 0);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 0);
    assert.equal((await recibos("op_decision_")).length, 0);

    // Com o aoConfirmar de depsDoPreco: a aprovação, a confirmação e o preço numa transação.
    const confirmada = await confirmar(raw);
    assert.equal(confirmada.status, "confirmado");
    assert.equal(confirmada.order_id, orderId);
    assert.equal(confirmada.separar_ate, "2027-01-26");
    assert.equal((await dados(`customer_requests/${requestId}`)).status, "approved");
    assert.equal((await dados(`orders/${orderId}`)).event_edition_id, id);
    const edicao = await gravada(id);
    assert.equal(edicao.status, "confirmado");
    assert.equal(edicao.pedido.order_id, orderId);
    const preco = await precoDe(id);
    assert.equal(preco.fechado_cents, 980000);
    assert.deepEqual(preco.fechado_por, autorDe(leonardo));
    assert.deepEqual(
      preco.documentos.map((documento: Record<string, unknown>) => documento.id),
      ["dc_0000000000000001"],
    );

    // Um recibo só, o da decisão, com os dois eventos da edição nos events.
    assert.equal((await recibos("op_evento_confirm_")).length, 0);
    assert.equal((await recibos("op_evento_price_")).length, 0);
    const daDecisao = (await recibos("op_decision_")).filter((recibo) => recibo.kind === "customer_request.approve");
    assert.equal(daDecisao.length, 1);
    const tipos = (daDecisao[0].result.events as Array<{ type: string }>).map((evento) => evento.type);
    assert.ok(tipos.includes("evento.edicao_confirmada"));
    assert.ok(tipos.includes("evento.preco_fechado"));
    assert.equal((await eventosDoTipo(id, "evento.edicao_confirmada")).length, 1);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 1);
    semValor([edicao, await eventsFor(id), daDecisao], 980000);

    // A mesma chave com outro preço: o conteudo no hash da decisão recusa, e o preço fica o primeiro.
    await recusa(confirmar({ ...raw, preco: { ...raw.preco, fechado_cents: 1_020_000 } }), "already-exists", "A chave de idempotência já foi usada com outro conteúdo.");
    assert.equal((await precoDe(id)).fechado_cents, 980000);
    assert.equal((await eventosDoTipo(id, "evento.preco_fechado")).length, 1);
  });
});
