import { initializeApp } from "firebase-admin/app";
import { HttpsError, onCall, onRequest } from "firebase-functions/https";
import { setGlobalOptions } from "firebase-functions/v2";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";

import { REMETENTE_DOS_AVISOS, emailParaQualquerContato, enderecoDoApp, segredosDoResend } from "./domain/avisos.js";
import type { ConferirArquivo } from "./domain/fotos-gravacao.js";
import { assertLiberado, operacaoLiberada, retencaoLiberada } from "./domain/liberacao.js";
import { requireOperacaoCaller } from "./domain/profile.js";
import type { ApagarArquivo } from "./domain/retencao-das-fotos-gravacao.js";
import { PROJECT_ID } from "./project.js";
import { segredosDaInfleet } from "./infleet-deploy.js";
import { createApiGateway } from "./api/gateway.js";
import { apiBrowserOrigins } from "./api/browser.js";

/**
 * Functions da Operação (codebase `operacao` no firebase.json; desenho em
 * docs/plataforma/fase-3-operacao.md).
 *
 * Toda callable fica declarada neste arquivo, numa linha só, no formato que a
 * conferência do invoker (tools/check_functions_invoker.ps1) lê; o teste
 * callables.test.ts trava o formato. Toda callable começa por
 * `await requireOperacaoCaller(db, request, PROJECT_ID)`; a do portal, com
 * `{ portal: true }`, só atende o cliente. A confirmação de e-mail é a única
 * exceção: a pessoa ainda não tem perfil, e a sessão + convite autorizam o envio.
 */

initializeApp();
setGlobalOptions({
  region: "southamerica-east1",
  maxInstances: 10,
  memory: "256MiB",
});

const api = createApiGateway(PROJECT_ID);

async function bancoDaOperacao() {
  const { getFirestore } = await import("firebase-admin/firestore");
  return getFirestore();
}

/** API REST externa. IAM permite chegar ao gateway; a aplicação autentica cada ação. */
export const duteApi = onRequest({ cors: apiBrowserOrigins(PROJECT_ID), invoker: "public", timeoutSeconds: 60 }, async (request, response) => {
  response.set("Cache-Control", "no-store");
  response.set("X-Content-Type-Options", "nosniff");
  if (request.rawBody?.byteLength > 65536) {
    response.status(413).json({ error: { code: "invalid-argument", message: "O corpo passa de 64 KiB." } });
    return;
  }
  if (["POST", "PATCH"].includes(request.method) && !request.is("application/json")) {
    response.status(415).json({ error: { code: "invalid-argument", message: "Use Content-Type: application/json." } });
    return;
  }
  try {
    const result = await api({ method: request.method, path: request.path, query: request.query, body: request.body, headers: {
      authorization: request.get("authorization"), "idempotency-key": request.get("idempotency-key"), "x-approval-id": request.get("x-approval-id"),
    } });
    if (typeof result.body.request_id === "string") response.set("X-Request-Id", result.body.request_id);
    if (result.status === 429) response.set("Retry-After", "60");
    response.status(result.status).json(result.body);
  } catch {
    // A storage/audit outage must not leak credentials or claim success.
    response.status(503).json({ error: { code: "unavailable", message: "API indisponível. Repita com a mesma Idempotency-Key." } });
  }
});

/** O tipo e o tamanho do arquivo no bucket padrão do projeto, ou null quando ele não existe. */
const conferirArquivo: ConferirArquivo = async (caminho) => {
  const { getStorage } = await import("firebase-admin/storage");
  const arquivo = getStorage().bucket().file(caminho);
  const [existe] = await arquivo.exists();
  if (!existe) return null;
  const [metadados] = await arquivo.getMetadata();
  return { contentType: String(metadados.contentType ?? ""), size: Number(metadados.size ?? 0) };
};

/** Apaga o arquivo do bucket padrão (a retenção das fotos da OS); o que já não existe conta como apagado. */
const apagarDoBucket: ApagarArquivo = async (caminho) => {
  const { getStorage } = await import("firebase-admin/storage");
  await getStorage().bucket().file(caminho).delete({ ignoreNotFound: true });
};

/** Cria, atualiza, desativa ou reativa um colaborador. */
export const saveCollaborator = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { saveCollaboratorFor } = await import("./domain/gravacao.js");
  return saveCollaboratorFor(db, caller, request.data);
});

/** Cria, atualiza, desativa ou reativa um veículo. */
export const saveVehicle = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { saveVehicleFor } = await import("./domain/gravacao.js");
  return saveVehicleFor(db, caller, request.data);
});

/** Abre (todo o saldo), planeja (várias OS com fatias), abre a vistoria, agenda, muda os itens ou cancela a OS. */
export const saveServiceOrder = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { saveServiceOrderFor } = await import("./domain/os-gravacao.js");
  return saveServiceOrderFor(db, caller, request.data);
});

/** Abre a demanda direta (paraquedas e emergencial), sem orçamento, em Para planejar. */
export const openDirectDemand = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { openDirectDemandFor } = await import("./domain/demanda-direta-gravacao.js");
  return openDirectDemandFor(db, caller, request.data);
});

/** Abre a demanda e as OS da entrega pela Dutelog de um pedido de saída do WMS; a retirada pelo cliente não gera OS. */
export const openStorageDemand = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { wms: true });
  const { openStorageDemandFor } = await import("./domain/demanda-do-armazem-gravacao.js");
  return openStorageDemandFor(db, caller, request.data);
});

/** Registra a etapa da OS com o instante em que aconteceu; a primeira põe a OS Em execução. */
export const registerStep = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { registerStepFor } = await import("./domain/execucao-gravacao.js");
  return registerStepFor(db, caller, request.data);
});

/** Registra uma ocorrência na OS agendada ou em execução. */
export const registerOccurrence = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { registerOccurrenceFor } = await import("./domain/execucao-gravacao.js");
  return registerOccurrenceFor(db, caller, request.data);
});

/** Registra o feito de um item da OS ou o que foi executado além do planejado (incluído em campo). */
export const registerItem = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { registerItemFor } = await import("./domain/execucao-gravacao.js");
  return registerItemFor(db, caller, request.data);
});

/** Anexa à OS a foto que já subiu ao Storage, depois de conferir o arquivo. */
export const attachPhoto = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { attachPhotoFor } = await import("./domain/fotos-gravacao.js");
  return attachPhotoFor(db, caller, request.data, conferirArquivo);
});

/** Marca a entrada ou a saída de alguém da equipe na OS; o líder marca todos, quem tem o app marca a própria. */
export const registerPresence = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { registerPresenceFor } = await import("./domain/execucao-gravacao.js");
  return registerPresenceFor(db, caller, request.data);
});

/** Conclui a OS em execução com a assinatura do responsável ou "sem aceite no local"; a OS vai para Em revisão. */
export const completeServiceOrder = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { completeServiceOrderFor } = await import("./domain/conclusao-gravacao.js");
  return completeServiceOrderFor(db, caller, request.data, conferirArquivo);
});

/** Anexa à conclusão a assinatura da conclusão recusada do celular, ou a dispensa (pergunta 66). */
export const resolveFieldCompletion = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { resolveFieldCompletionFor } = await import("./domain/conclusao-recusada-gravacao.js");
  return resolveFieldCompletionFor(db, caller, request.data);
});

/** Revisa a OS concluída: decide cada divergência; a OS vai para Revisada e a demanda recebe o resumo da Operação. */
export const reviewServiceOrder = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { reviewServiceOrderFor } = await import("./domain/revisao-gravacao.js");
  return reviewServiceOrderFor(db, caller, request.data);
});

/** Reabre a OS revisada (owner e admin): volta a Em execução, com a revisão e a conclusão guardadas no histórico. */
export const reopenServiceOrder = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { reopenServiceOrderFor } = await import("./domain/revisao-gravacao.js");
  return reopenServiceOrderFor(db, caller, request.data);
});

/** Envia a vistoria em execução ao Comercial (ambientes, fotos, itens levantados e medidas): a OS vai para Revisada, sem revisão. */
export const sendSurveyToCommercial = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { campo: true });
  const { sendSurveyToCommercialFor } = await import("./domain/vistoria-gravacao.js");
  return sendSurveyToCommercialFor(db, caller, request.data);
});

/** O cliente pede uma OS pelo portal: a solicitação cai em Para planejar; nunca abre demanda nem OS sozinha. */
export const requestService = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { portal: true });
  const { requestServiceFor } = await import("./domain/solicitacao-gravacao.js");
  return requestServiceFor(db, caller, request.data, conferirArquivo);
});

/** Recusa a solicitação do portal com o motivo, que o cliente lê. */
export const declineServiceRequest = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID);
  const { declineServiceRequestFor } = await import("./domain/solicitacao-gravacao.js");
  return declineServiceRequestFor(db, caller, request.data);
});

/** O cliente abriu o sino do portal: os avisos até agora ficam vistos para este login. */
export const markNotificationsRead = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { sino: true });
  const { markNotificationsReadFor } = await import("./domain/avisos-gravacao.js");
  return markNotificationsReadFor(db, caller, request.data);
});

/** O quadro do dia para a TV da sala: agendadas, em execução e concluídas, sem valor nem contato. Só lê; o painel não grava nada. */
export const getRoomBoard = onCall(async (request) => {
  const db = await bancoDaOperacao();
  const caller = await requireOperacaoCaller(db, request, PROJECT_ID, { painel: true });
  const { getRoomBoardFor } = await import("./domain/tv-leitura.js");
  return getRoomBoardFor(db, caller);
});

/**
 * Todo dia às 06:00 de São Paulo: a CNH vencendo e a revisão preventiva do
 * veículo viram um evento cada, uma vez por dia por item (parte 3.13a). Fora
 * da liberação da Operação, não faz nada.
 */
export const runDailyAlerts = onSchedule({ schedule: "every day 06:00", timeZone: "America/Sao_Paulo", timeoutSeconds: 300 }, async () => {
  if (!operacaoLiberada(PROJECT_ID)) return;
  const { runDailyAlertsFor } = await import("./domain/rotina-gravacao.js");
  const resultado = await runDailyAlertsFor(await bancoDaOperacao());
  console.info("runDailyAlerts", resultado);
});

/** Somente veículos vinculados a OS em andamento, em uma execução por vez. */
export const syncInfleetTracking = onSchedule({ schedule: "every 5 minutes", timeZone: "America/Sao_Paulo", timeoutSeconds: 540, maxInstances: 1, concurrency: 1, omit: PROJECT_ID !== "dute-homolog", secrets: segredosDaInfleet(PROJECT_ID) }, async () => {
  if (PROJECT_ID !== "dute-homolog" || !operacaoLiberada(PROJECT_ID)) return;
  const { sincronizarRastreio } = await import("./domain/rastreio-gravacao.js");
  const { rastreioSimulado } = await import("./domain/rastreio.js");
  await sincronizarRastreio(await bancoDaOperacao(), rastreioSimulado);
});

/** Até a liberação do Eventarc em homologação, a agenda de cinco minutos faz a limpeza. */
export const clearStaleServiceTracking = onDocumentWritten({ document: "service_orders/{numero}", omit: true }, async (event) => {
  if (PROJECT_ID !== "dute-homolog" || !operacaoLiberada(PROJECT_ID)) return;
  const { limparRastreioObsoleto, mudouVinculoDoRastreio } = await import("./domain/rastreio-gravacao.js");
  const numero = event.params.numero;
  if (mudouVinculoDoRastreio(numero, event.data?.before.data(), event.data?.after.data())) {
    await limparRastreioObsoleto(await bancoDaOperacao(), numero);
  }
});

/**
 * Todo dia às 03:20 de São Paulo, a retenção da Operação (LGPD): o aviso do
 * sino e o e-mail que já saiu da fila com mais de 90 dias saem (decisão 8),
 * com o evento das contagens por cliente; e as fotos das etapas, das
 * ocorrências e da vistoria da OS revisada há mais de 12 meses (decisão 2),
 * com o evento de cada OS. Uma parte não segura a outra. Uma instância de
 * cada vez. Só com a liberação da retenção.
 */
export const runOperacaoRetention = onSchedule({ schedule: "every day 03:20", timeZone: "America/Sao_Paulo", timeoutSeconds: 540, maxInstances: 1 }, async () => {
  if (!retencaoLiberada(PROJECT_ID)) return;
  const db = await bancoDaOperacao();
  const { runRetentionFor } = await import("./domain/retencao-gravacao.js");
  const { runPhotoRetentionFor } = await import("./domain/retencao-das-fotos-gravacao.js");
  const [avisos, fotos] = await Promise.allSettled([runRetentionFor(db), runPhotoRetentionFor(db, apagarDoBucket)]);
  console.info("runOperacaoRetention", {
    avisos: avisos.status === "fulfilled" ? avisos.value : "falhou",
    fotos: fotos.status === "fulfilled" ? fotos.value : "falhou",
  });
  const falha = [avisos, fotos].find((resultado): resultado is PromiseRejectedResult => resultado.status === "rejected");
  if (falha) throw falha.reason;
});

/**
 * A cada 5 minutos: os eventos novos que dão aviso viram o aviso no sino do
 * portal e, para os contatos que ligaram o modelo, o e-mail (parte 4.6a).
 * Também envia os convites de acesso agendados em Pessoas e acessos. A
 * chave do Resend vem do Secret Manager (RESEND_API_KEY), declarada só onde o
 * segredo existe (segredosDoResend); sem ela, o e-mail fica só auditado na
 * fila. Fora da produção, só sai o e-mail para endereços da Dutelog. Uma
 * instância de cada vez. Fora da liberação da Operação, não faz nada.
 */
export const runNotifications = onSchedule({ schedule: "every 5 minutes", timeZone: "America/Sao_Paulo", timeoutSeconds: 240, maxInstances: 1, secrets: segredosDoResend(PROJECT_ID) }, async () => {
  if (!operacaoLiberada(PROJECT_ID)) return;
  const origem = enderecoDoApp(PROJECT_ID);
  if (!origem) return;
  const chave = process.env.RESEND_API_KEY?.trim();
  const { enviarPeloResend, enviarSoAuditoria, runNotificationsFor, soParaADutelog, relatoDosDesistidos } = await import("./domain/avisos-gravacao.js");
  const { linkMagicoDoConvite } = await import("./domain/convite-email.js");
  const { getAuth } = await import("firebase-admin/auth");
  const { getStorage } = await import("firebase-admin/storage");
  const { miniaturasDoBucket } = await import("./domain/miniatura-do-estoque.js");
  const pelaApi = chave ? enviarPeloResend(chave) : enviarSoAuditoria;
  const enviar = emailParaQualquerContato(PROJECT_ID) ? pelaApi : soParaADutelog(pelaApi);
  const auth = getAuth();
  const resultado = await runNotificationsFor(await bancoDaOperacao(), {
    origem, remetente: REMETENTE_DOS_AVISOS, enviar, miniatura: miniaturasDoBucket(getStorage().bucket()),
    gerarLink: (email, url) => linkMagicoDoConvite(auth, email, url),
  });
  console.info("runNotifications", { ...resultado, desistidos: resultado.desistidos.length });
  // A falha definitiva vai para o log de erro, que o painel do sistema mostra.
  const relato = relatoDosDesistidos(resultado.desistidos);
  if (relato) console.error(relato);
});

/** Confirmação imediata da própria conta durante o aceite do convite, antes do perfil. */
export const sendInviteEmailVerification = onCall({ timeoutSeconds: 60, secrets: segredosDoResend(PROJECT_ID) }, async (request) => {
  assertLiberado(PROJECT_ID);
  try {
    const chave = process.env.RESEND_API_KEY?.trim();
    const db = await bancoDaOperacao();
    const { enviarPeloResend } = await import("./domain/avisos-gravacao.js");
    const { sendInviteEmailVerificationFor } = await import("./domain/confirmacao-email.js");
    const { getAuth } = await import("firebase-admin/auth");
    return await sendInviteEmailVerificationFor(db, request.auth, request.data, {
      projectId: PROJECT_ID, auth: getAuth(), enviar: chave ? enviarPeloResend(chave) : null,
    });
  } catch (erro) {
    if (erro instanceof HttpsError) throw erro;
    // Erros de infraestrutura também não podem registrar o caminho privado do convite.
    throw new HttpsError("unavailable", "Não foi possível enviar a confirmação. Aguarde um minuto e tente reenviar.");
  }
});
