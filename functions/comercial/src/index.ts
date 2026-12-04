import { comercialApi } from "./api/module.js";
import { createModuleHandler, httpModuleHandler } from "./api/shared/handler.js";
import { getAuth } from "firebase-admin/auth";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onCall, onRequest } from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/v2";

import { recordAuthorizationFor } from "./domain/autorizacoes.js";
import { saveCommercialCustomerFor, saveCustomerContactFor, saveCustomerLocationFor } from "./domain/cadastro.js";
import { registrarAditivo, salvarContrato } from "./domain/contratos.js";
import { saveContractPriceTableFor } from "./domain/contract-price-tables.js";
import { advanceDemandFor } from "./domain/demandas.js";
import { advanceMedicaoFor, saveMedicaoFor } from "./domain/medicoes.js";
import { assertAuth, comercialStatusDaChamada, loadProfile, requireComercialCaller } from "./domain/profile.js";
import { advanceQuoteFor, saveQuoteFor } from "./domain/quotes.js";
import { PROJECT_ID } from "./project.js";

/**
 * Functions do Comercial (codebase `comercial` no firebase.json; desenho em
 * docs/plataforma/fase-6-comercial.md).
 *
 * Toda callable fica declarada neste arquivo, numa linha só, no formato que a
 * conferência do invoker (tools/check_functions_invoker.ps1) lê; o teste
 * callables.test.ts trava o formato e reprova outros gatilhos (HTTP, agenda,
 * documento). Neste arquivo, a palavra da callable só aparece seguida de
 * parêntese na declaração: o script reprova qualquer outra linha assim, até em
 * comentário. Toda callable de negócio começa por
 * `await requireComercialCaller(db, request, PROJECT_ID)` (liberação do
 * ambiente, login, perfil e papel); só a recordAuthorization acrescenta
 * `{ financeiro: true }`, que abre também ao financeiro (callables.test.ts
 * trava). A entrada passa por safeParse e
 * invalid-argument, e a gravação por runIdempotent (domain/operations.ts) com
 * createComercialEvent (domain/events.ts) na mesma transação.
 */

initializeApp();
setGlobalOptions({
  region: "southamerica-east1",
  maxInstances: 10,
  memory: "256MiB",
});

const db = getFirestore();

/**
 * Se o Comercial aparece para quem chama: ambiente liberado e papel do
 * Comercial. É a única callable que responde fora da liberação (com
 * `liberado: false`), e aí sem ler nada; dentro dela, lê só o perfil da
 * própria pessoa.
 */
export const comercialStatus = onCall(async (request) => {
  const auth = assertAuth(request);
  return comercialStatusDaChamada(PROJECT_ID, async () => (await loadProfile(db, auth.uid, auth.token.email, auth.token.name)).role);
});

// --- Cadastro comercial (parte 6; domain/cadastro.ts) -------------------------

/**
 * Prospect e dados comerciais em `customers`: create, update e mark_client
 * para owner, admin e comercial; archive só para owner e admin, e só em
 * cadastro sem armazenagem no WMS.
 */
export const saveCommercialCustomer = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveCommercialCustomerFor(db, caller, request.data);
});

/** Local do cliente (polo, prédio) em `customer_locations`. */
export const saveCustomerLocation = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveCustomerLocationFor(db, caller, request.data);
});

/** Contato do cliente em `customer_contacts`, com a empresa (a gerenciadora) em texto. */
export const saveCustomerContact = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveCustomerContactFor(db, caller, request.data);
});

// --- Contratos (parte 8; domain/contratos.ts) ---------------------------------

/**
 * Cria ou atualiza um contrato (parte 8). Contrato é de cliente: cadastro
 * inexistente ou prospect é recusado; atualizar confere a edição lida.
 */
export const saveContract = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return salvarContrato(db, caller, request.data);
});

/** LPU do contrato: uma versão imutável, com catálogo e vigência transacionais. */
export const saveContractPriceTable = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveContractPriceTableFor(db, caller, request.data);
});

/**
 * Registra um aditivo no histórico do contrato (parte 8). Prorrogação e preço
 * com vigência nova prorrogam o contrato na mesma transação; aditivo de preço
 * liga tabelas do mesmo contrato.
 */
export const recordAditivo = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return registrarAditivo(db, caller, request.data);
});

// --- Demanda e orçamento (partes 9 e 10; domain/quotes.ts e demandas.ts) -------

/**
 * Cria a demanda e o orçamento juntos (número único de demand_counters),
 * abre a demanda direta já executada com a RV de execução ("Orçar
 * execução"), edita o rascunho com a edição lida, ou duplica um orçamento
 * com a data-base de hoje. O servidor recalcula preço e totais.
 */
export const saveQuote = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveQuoteFor(db, caller, request.data);
});

/**
 * Enviar para aprovação, devolver, aprovar (só o owner; congela a RV em
 * revisoes), editar o aprovado, enviar ao cliente (congela a RV de vez),
 * aprovar e enviar (só o owner), revisar (a RV enviada ganha a seguinte) e
 * descartar a RV seguinte ainda não enviada, conferindo a situação e a edição
 * vistas.
 */
export const advanceQuote = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return advanceQuoteFor(db, caller, request.data);
});

/**
 * A demanda depois do envio: fechada pelo cliente (o prospect vira cliente),
 * perdida com motivo, reaberta, executada, validada pelo cliente e com o
 * aditivo recusado, conferindo a etapa e a RV vistas.
 */
export const advanceDemand = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return advanceDemandFor(db, caller, request.data);
});

// --- Medição mensal (parte 16a; domain/medicao.ts e medicoes.ts) ---------------

/**
 * A medição do mês de um contrato por medição mensal (o DEMO-Banco Horizonte): abrir a
 * competência, incluir ou atualizar uma linha e retirar uma linha, só no
 * rascunho e na edição vista. O servidor precifica cada linha pela tabela do
 * contrato vigente na data da solicitação.
 */
export const saveMedicao = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return saveMedicaoFor(db, caller, request.data);
});

/**
 * Enviar ao cliente, registrar a aprovação (cria a autorização de
 * faturamento da medição e leva as demandas a "a faturar") ou a contestação
 * do cliente, e reabrir a contestada, conferindo a situação e a edição vistas.
 */
export const advanceMedicao = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID);
  return advanceMedicaoFor(db, caller, request.data);
});

// --- Autorização de faturamento (parte 15; domain/autorizacoes.ts) ------------

/**
 * Registra (record) a autorização de faturamento do cliente para uma ou
 * várias demandas que a esperam, levando-as a "a faturar", ou cancela
 * (cancel) a registrada por engano. É a única callable que também atende o
 * financeiro (pergunta 4: registra, sem editar itens nem preço), pedido aqui
 * de propósito; as outras continuam só com owner, admin e comercial.
 */
export const recordAuthorization = onCall(async (request) => {
  const caller = await requireComercialCaller(db, request, PROJECT_ID, { financeiro: true });
  return recordAuthorizationFor(db, caller, request.data);
});

/** Adaptador externo autenticado; só o gateway é documentado para consumidores. */
export const duteComercialApi = onRequest({ cors: false, invoker: "public", timeoutSeconds: 60 }, httpModuleHandler(createModuleHandler(db, PROJECT_ID, (token) => getAuth().verifyIdToken(token, true), comercialApi)));
