import { LPU_ITEMS_COLLECTION } from "../../functions/comercial/lib/domain/catalogo.js";
import { saveContractPriceTableFor } from "../../functions/comercial/lib/domain/contract-price-tables.js";
import {
  comercialEventId,
  EVENTS_COLLECTION,
} from "../../functions/comercial/lib/domain/events.js";
import {
  COMERCIAL_OPERATIONS_COLLECTION,
  operationDocId,
} from "../../functions/comercial/lib/domain/operations.js";
import {
  PRICE_TABLES_COLLECTION,
  priceTableId,
} from "../../functions/comercial/lib/domain/tabelas.js";
import {
  CONTRATO_DEMO_IRIS_ID,
  entradaDaTabelaIris,
  itensIris,
  tabelaIris,
} from "./catalogo.mjs";

const marker = "DEMO-seed-homolog";

/** Tabela gravada antes do contrato, com contract_id nulo. */
export const caminhoDaTabelaAntigaIris = `${PRICE_TABLES_COLLECTION}/${priceTableId(
  {
    customer_code: "DEMO-IRIS",
    contract_id: null,
    variante: "Comercial",
  },
  "2026-12-01",
)}`;

export const idDaOperacaoDaTabelaIris = operationDocId(
  "contract_price_table_save",
  { contrato_id: CONTRATO_DEMO_IRIS_ID },
  entradaDaTabelaIris.idempotency_key,
);

export const caminhoDoReciboDaTabelaIris = `${COMERCIAL_OPERATIONS_COLLECTION}/${idDaOperacaoDaTabelaIris}`;

export const caminhoDoEventoDaTabelaIris = `${EVENTS_COLLECTION}/${comercialEventId(idDaOperacaoDaTabelaIris, "price_table.imported")}`;

export const caminhosDaTabelaIris = new Set([
  `${PRICE_TABLES_COLLECTION}/${tabelaIris.id}`,
  ...itensIris.map((item) => `${LPU_ITEMS_COLLECTION}/${item.id}`),
]);

const ator = {
  uid: marker,
  role: "owner",
  name: "DEMO-Equipe do ateliê",
};

async function carimbarItens(db) {
  for (const item of itensIris) {
    const ref = db.doc(`${LPU_ITEMS_COLLECTION}/${item.id}`);
    const snap = await ref.get();
    if (!snap.exists) {
      throw new Error(`Item ${item.id} da tabela DEMO não foi gravado.`);
    }
    const nome = String(snap.get("item") ?? "");
    if (!nome.startsWith("DEMO-")) {
      throw new Error(
        `Colisão em ${ref.path}: o documento não pertence ao seed.`,
      );
    }
    if (snap.get("demoSeed") && snap.get("demoSeed") !== marker) {
      throw new Error(
        `Colisão em ${ref.path}: o documento não pertence ao seed.`,
      );
    }
    const patch = {};
    if (snap.get("demoSeed") !== marker) patch.demoSeed = marker;
    if (snap.get("origem_tabela_id") !== tabelaIris.id)
      patch.origem_tabela_id = tabelaIris.id;
    if (Object.keys(patch).length) await ref.update(patch);
  }
}

/**
 * Grava a tabela de DEMO-IRIS pela mesma função do Comercial, ligada ao
 * contrato. Repetir a carga não cria outra vigência: se a tabela DEMO já
 * está lá, só confirma o carimbo. Só dute-homolog, chamado por semear.mjs.
 */
function tabelaDoSeed(snap) {
  if (snap.get("demoSeed") === marker) return true;
  if (snap.get("operation_id") === idDaOperacaoDaTabelaIris) return true;
  const fonte = snap.get("fonte");
  return (
    !snap.get("demoSeed") &&
    fonte?.tipo === "cadastro_contrato" &&
    snap.get("contract_id") === CONTRATO_DEMO_IRIS_ID
  );
}

async function alinharTabela(ref, snap) {
  const patch = {};
  if (snap.get("demoSeed") !== marker) patch.demoSeed = marker;
  if (snap.get("validade_dias") !== tabelaIris.validade_dias) {
    patch.validade_dias = tabelaIris.validade_dias;
  }
  if (Object.keys(patch).length) await ref.update(patch);
  return Object.keys(patch).length;
}

async function retirarTabelaAntiga(db) {
  const ref = db.doc(caminhoDaTabelaAntigaIris);
  const snap = await ref.get();
  if (!snap.exists || snap.get("demoSeed") !== marker) return 0;
  await ref.delete();
  return 1;
}

export async function garantirTabelaDoContratoIris(db) {
  const retiradas = await retirarTabelaAntiga(db);
  const tabelaRef = db.doc(`${PRICE_TABLES_COLLECTION}/${tabelaIris.id}`);
  const atual = await tabelaRef.get();
  if (atual.exists) {
    if (!tabelaDoSeed(atual)) {
      throw new Error(
        `Colisão em ${tabelaRef.path}: o documento não pertence ao seed.`,
      );
    }
    const ajustada = await alinharTabela(tabelaRef, atual);
    await carimbarItens(db);
    return retiradas + (ajustada ? 1 : 0);
  }
  await apagarRastrosDaTabelaIris(db);
  await saveContractPriceTableFor(db, ator, entradaDaTabelaIris);
  if (!(await tabelaRef.get()).exists) {
    throw new Error("A tabela DEMO-IRIS não foi gravada.");
  }
  await tabelaRef.update({
    demoSeed: marker,
    validade_dias: tabelaIris.validade_dias,
  });
  await carimbarItens(db);
  return retiradas + 1 + itensIris.length;
}

/** Recibo e evento da callable DEMO-tabela-iris. Não levam demoSeed: o id é o da chave. */
export async function apagarRastrosDaTabelaIris(db) {
  let apagados = 0;
  const reciboRef = db.doc(caminhoDoReciboDaTabelaIris);
  const recibo = await reciboRef.get();
  if (
    recibo.exists &&
    recibo.get("kind") === "contract_price_table_save" &&
    recibo.get("target_id") === tabelaIris.id
  ) {
    await reciboRef.delete();
    apagados += 1;
  }
  const eventoRef = db.doc(caminhoDoEventoDaTabelaIris);
  const evento = await eventoRef.get();
  if (
    evento.exists &&
    evento.get("type") === "price_table.imported" &&
    evento.get("operation_id") === idDaOperacaoDaTabelaIris
  ) {
    await eventoRef.delete();
    apagados += 1;
  }
  return apagados;
}
