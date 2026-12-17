import { randomBytes } from "node:crypto";

import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import { contaAnteriorAoConvite, conviteVencido, decisaoDoNovoLink, instanteDoConvite, INTERVALO_DO_PEDIDO_MS } from "./convite-prazo.js";
import { CUSTOMERS_COLLECTION, customerCodeProblem } from "./customer-profile.js";
import { assertInviteCustomerAllowed, inviteEventReference } from "./customer-invite.js";
import { LEGACY_CUSTOMER_CODE } from "./customer-scope.js";
import { createEvent } from "./operations.js";
import { isPlatformRole, type PlatformRole } from "./platform-roles.js";
import { MENSAGEM_DA_SENHA, senhaDoConviteValida } from "./senha-do-convite.js";

/**
 * O convite pelo link (Pessoas e acessos), do lado do servidor.
 *
 * - `lookupInvite` responde sem login: o token do link é a credencial. Dá o
 *   e-mail, o nome, o perfil e, no convite de cliente, o nome do cliente,
 *   para a tela mostrar "Cliente · Itaú Unibanco". Nada além do convite.
 * - `acceptInvite` (pergunta 68, docs/plataforma/fase-2-nucleo.md) pede o
 *   login com o e-mail do convite já confirmado, mas não o perfil: quem
 *   aceita ainda não tem. Numa transação, confere o convite e o cliente, cria
 *   o perfil, marca o convite usado e grava o evento `access.invite_accepted`.
 *   Repetir o aceite feito devolve o mesmo resultado.
 */

export const INVITES_COLLECTION = "invites";
export const USERS_COLLECTION = "users";

/** O cliente da equipe Dutelog (artifacts/app/src/lib/active-customer.ts, INTERNAL_CUSTOMER_CODE). */
export const INTERNAL_CUSTOMER_CODE = "Dutelog";

/** O token do link: o id do convite, sem caractere que mude o caminho do documento. */
const TOKEN = z
  .string()
  .trim()
  .regex(/^[\w.-]{12,180}$/, "Convite inválido ou não encontrado.");

const ProcurarConvite = z.object({ token: TOKEN });

const AceitarConvite = z
  .object({
    token: TOKEN,
    nome: z.string().trim().min(1, "Informe seu nome.").max(120, "Use até 120 caracteres no nome."),
    senha: z.string().refine(senhaDoConviteValida, MENSAGEM_DA_SENHA),
  })
  .strict();

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

function invalido(error: z.ZodError): never {
  throw new HttpsError("invalid-argument", error.issues[0]?.message ?? "Pedido inválido.");
}

/** Como o perfil aparece na frase do evento ("ativou acesso como ..."), como a tela de aceite dizia. */
const ROTULO_DO_PERFIL: Record<PlatformRole, string> = {
  owner: "owner Dutelog",
  admin: "admin Dutelog",
  interno: "interno Dutelog",
  wms: "operação WMS",
  campo: "campo",
  comercial: "comercial",
  financeiro: "financeiro",
  rh: "RH",
  suporte: "suporte",
  painel: "painel",
  cliente: "cliente",
};

/** O cliente do perfil: o do convite; sem ele, a BTG para o cliente antigo e a Dutelog para a equipe. */
export function clienteDoConvite(convite: Record<string, unknown>, role: PlatformRole): string {
  return texto(convite.customer_code) || (role === "cliente" ? LEGACY_CUSTOMER_CODE : INTERNAL_CUSTOMER_CODE);
}

export type SituacaoDoConvite = "pending" | "expired" | "used" | "revoked";

export type ConviteProcurado = {
  email: string;
  nome?: string;
  role: string;
  customer_code?: string;
  /** O nome do cliente, no convite de cliente. */
  customer_name?: string;
  status: SituacaoDoConvite;
  /** ISO, quando o convite tem prazo. */
  expires_at?: string;
  renewal_requested?: boolean;
};

/** O nome do cadastro do cliente pelo código; a BTG antiga pode não ter cadastro. */
async function nomeDoCliente(db: Firestore, codigo: string): Promise<string | undefined> {
  const clientes = db.collection(CUSTOMERS_COLLECTION);
  const [porCodigo, porCustomerCode] = await Promise.all([
    clientes.where("code", "==", codigo).limit(1).get(),
    clientes.where("customer_code", "==", codigo).limit(1).get(),
  ]);
  const cadastro = (porCustomerCode.docs[0] ?? porCodigo.docs[0])?.data();
  return texto(cadastro?.name) || texto(cadastro?.nome) || texto(cadastro?.legal_name) || (codigo === LEGACY_CUSTOMER_CODE ? codigo : undefined);
}

function situacaoDoConvite(convite: Record<string, unknown>, agora: Date): SituacaoDoConvite {
  const status = texto(convite.status);
  if (status === "used") return "used";
  if (status === "pending") return conviteVencido(convite.expires_at, agora) ? "expired" : "pending";
  return "revoked";
}

export async function lookupInviteFor(db: Firestore, dados: unknown, agora: () => Date = () => new Date()): Promise<ConviteProcurado> {
  const lido = ProcurarConvite.safeParse(dados ?? {});
  if (!lido.success) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
  const snapshot = await db.collection(INVITES_COLLECTION).doc(lido.data.token).get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
  const convite = snapshot.data() ?? {};
  const role = texto(convite.role);
  const codigo = texto(convite.customer_code);
  const nomeDoClienteDoConvite = role === "cliente" ? await nomeDoCliente(db, codigo || LEGACY_CUSTOMER_CODE) : undefined;
  const prazo = instanteDoConvite(convite.expires_at);
  return {
    email: texto(convite.email).toLowerCase(),
    ...(texto(convite.nome) ? { nome: texto(convite.nome) } : {}),
    role,
    ...(codigo ? { customer_code: codigo } : {}),
    ...(nomeDoClienteDoConvite ? { customer_name: nomeDoClienteDoConvite } : {}),
    status: situacaoDoConvite(convite, agora()),
    ...(prazo ? { expires_at: prazo.toISOString() } : {}),
    ...(convite.renewal_requested === true ? { renewal_requested: true } : {}),
  };
}

export type ResultadoDoAceite = { ok: true; role: PlatformRole; customer_code: string; replayed?: true };

type Login = { uid: string; token: Record<string, unknown> } | undefined;

export type ContaDoConvite = { creationTime: string };

/** A conta do Auth e a gravação da senha, ligadas na callable. Os testes passam as suas. */
export type OpcoesDoAceite = {
  lerConta?: (uid: string) => Promise<ContaDoConvite | null>;
  definirSenha?: (uid: string, senha: string) => Promise<void>;
};

export function opcoesDeAuthDoConvite(auth: {
  getUser(uid: string): Promise<{ metadata: { creationTime?: string } }>;
  updateUser(uid: string, dados: { password: string }): Promise<unknown>;
}): OpcoesDoAceite {
  return {
    lerConta: async (uid) => {
      try {
        const conta = await auth.getUser(uid);
        return { creationTime: conta.metadata.creationTime ?? "" };
      } catch (error) {
        if ((error as { code?: string }).code === "auth/user-not-found") return null;
        throw new HttpsError("unavailable", "Não foi possível confirmar a conta. Tente de novo.");
      }
    },
    definirSenha: async (uid, senha) => {
      try {
        await auth.updateUser(uid, { password: senha });
      } catch (error) {
        if ((error as { code?: string }).code === "auth/weak-password") throw new HttpsError("invalid-argument", MENSAGEM_DA_SENHA);
        throw new HttpsError("unavailable", "Não foi possível salvar a senha. Tente de novo.");
      }
    },
  };
}

export async function acceptInviteFor(
  db: Firestore,
  auth: Login,
  dados: unknown,
  agora: () => Date = () => new Date(),
  opcoes: OpcoesDoAceite = {},
): Promise<ResultadoDoAceite> {
  if (!auth?.uid) throw new HttpsError("unauthenticated", "Faça login para continuar.");
  const email = texto(auth.token.email).toLowerCase();
  if (!email) throw new HttpsError("failed-precondition", "A conta não tem e-mail.");
  // A pergunta 68: quem tem o link não entra só por saber o e-mail; o e-mail tem de ser dele.
  if (auth.token.email_verified !== true) {
    throw new HttpsError("failed-precondition", "Confirme seu e-mail antes de aceitar o convite.");
  }
  const lido = AceitarConvite.safeParse(dados ?? {});
  if (!lido.success) invalido(lido.error);
  const { token, nome, senha } = lido.data;
  const conviteRef = db.collection(INVITES_COLLECTION).doc(token);
  const perfilRef = db.collection(USERS_COLLECTION).doc(auth.uid);
  const previa = await conviteRef.get();
  if (!previa.exists) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
  const convitePrevio = previa.data() ?? {};
  const repetido = texto(convitePrevio.status) === "used" && convitePrevio.used_by === auth.uid;
  if (!repetido) {
    if (texto(convitePrevio.email).toLowerCase() !== email) {
      throw new HttpsError("permission-denied", "Este convite é de outro e-mail.");
    }
    if (texto(convitePrevio.status) === "used") throw new HttpsError("failed-precondition", "Este convite já foi usado.");
    if (texto(convitePrevio.status) !== "pending") throw new HttpsError("failed-precondition", "Este convite não vale mais.");
    if (conviteVencido(convitePrevio.expires_at, agora())) {
      throw new HttpsError("failed-precondition", "Este convite expirou. Peça um novo convite.");
    }
    const vinculo = typeof convitePrevio.reinvite_user_id === "string" ? convitePrevio.reinvite_user_id : "";
    if (vinculo && vinculo !== auth.uid) {
      throw new HttpsError("failed-precondition", "Este convite é de outra conta.");
    }
    if (!vinculo && opcoes.lerConta) {
      const conta = await opcoes.lerConta(auth.uid);
      if (!conta) throw new HttpsError("failed-precondition", "Não foi possível confirmar a conta deste convite.");
      if (contaAnteriorAoConvite(conta.creationTime, convitePrevio.created_at)) {
        throw new HttpsError("failed-precondition", "Já existe uma conta com este e-mail. Peça à Dutelog um convite para essa conta.");
      }
    }
    if (opcoes.definirSenha) await opcoes.definirSenha(auth.uid, senha);
  }

  return db.runTransaction(async (transaction) => {
    const [conviteSnap, perfilSnap] = await Promise.all([transaction.get(conviteRef), transaction.get(perfilRef)]);
    if (!conviteSnap.exists) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
    const convite = conviteSnap.data() ?? {};
    if (texto(convite.email).toLowerCase() !== email) {
      throw new HttpsError("permission-denied", "Este convite é de outro e-mail.");
    }
    const role = convite.role;
    if (!isPlatformRole(role)) throw new HttpsError("failed-precondition", "O convite não tem um perfil válido.");
    const customerCode = clienteDoConvite(convite, role);

    // O aceite já feito por esta conta: repetir não grava de novo.
    if (texto(convite.status) === "used" && convite.used_by === auth.uid && perfilSnap.exists) {
      return { ok: true, role, customer_code: texto(perfilSnap.data()?.customer_code) || customerCode, replayed: true };
    }
    if (texto(convite.status) === "used") throw new HttpsError("failed-precondition", "Este convite já foi usado.");
    if (texto(convite.status) !== "pending") throw new HttpsError("failed-precondition", "Este convite não vale mais.");
    if (conviteVencido(convite.expires_at, agora())) {
      throw new HttpsError("failed-precondition", "Este convite expirou. Peça um novo convite.");
    }
    const perfil = perfilSnap.data() ?? {};
    const reconvite = perfilSnap.exists && perfil.access_disabled === true &&
      convite.reinvite_user_id === auth.uid && perfil.pending_invite_id === token &&
      texto(perfil.email).toLowerCase() === email;
    if (perfilSnap.exists && !reconvite) {
      throw new HttpsError("failed-precondition", "Esta conta já tem acesso. Para mudar o perfil, fale com quem administra os acessos.");
    }
    // O cliente do convite ainda vale: cadastrado, não arquivado e com o portal ligado (pergunta 69).
    await assertInviteCustomerAllowed(transaction, db, { role, customer_code: customerCode });

    // Ao vincular ou revincular um login, acompanhe a fronteira do cliente
    // usada nas regras de leitura das fotos antigas de OS.
    const furniture = customerCodeProblem(customerCode) ? undefined
      : await transaction.get(db.collection("furniture_accounts").doc(customerCode));
    const novoPerfil = {
      ...(furniture?.get("enabled") === true ? { furniture_restricted: true }
        : reconvite ? { furniture_restricted: FieldValue.delete() } : {}),
      nome,
      email,
      role,
      customer_code: customerCode,
      invite_id: token,
      ...(!perfilSnap.exists ? { created_at: FieldValue.serverTimestamp() } : {}),
      ...(reconvite ? {
        access_disabled: false,
        directory_hidden: false,
        directory_hidden_by: FieldValue.delete(),
        directory_hidden_at: FieldValue.delete(),
        pending_invite_id: FieldValue.delete(),
        access_changed_at: agora().toISOString(),
        access_changed_by: convite.created_by ?? null,
        access_change_reason: "Novo convite aceito",
      } : {}),
      updated_at: FieldValue.serverTimestamp(),
    };
    if (reconvite) transaction.update(perfilRef, novoPerfil);
    else transaction.create(perfilRef, novoPerfil);
    transaction.update(conviteRef, { status: "used", used_by: auth.uid, used_at: FieldValue.serverTimestamp() });
    // O token abre o convite: o evento leva só a referência dele, também no id.
    const referencia = inviteEventReference(token);
    createEvent(
      transaction,
      db,
      `evt_${referencia}_aceito`,
      {
        type: "access.invite_accepted",
        title: "Convite aceito",
        description: `${nome} ativou acesso como ${ROTULO_DO_PERFIL[role]}.`,
        entity_type: "usuario",
        entity_id: auth.uid,
        customer_code: customerCode,
        payload: { role, customer_code: customerCode, invite_ref: referencia, ...(reconvite ? { reinvited: true, role_before: perfil.role ?? null, customer_code_before: perfil.customer_code ?? null } : {}) },
        occurred_at: agora().toISOString(),
        source: "functions_access",
      },
      { uid: auth.uid, email, name: nome, role, customer_code: customerCode },
    );
    return { ok: true, role, customer_code: customerCode };
  });
}

/**
 * Quem tem o link vencido, usado ou cancelado pede outro. Sem login: o token
 * é a credencial. Não cria convite e não manda e-mail; grava o pedido no
 * documento para a lista de quem administra. Um pedido a cada quarto de hora.
 */
export async function requestInviteRenewalFor(db: Firestore, dados: unknown, agora: () => Date = () => new Date()): Promise<{ ok: true }> {
  const lido = ProcurarConvite.safeParse(dados ?? {});
  if (!lido.success) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
  const ref = db.collection(INVITES_COLLECTION).doc(lido.data.token);
  const momento = agora();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
    let alvo = snapshot;
    const substituido = texto(snapshot.get("replaced_by"));
    if (texto(snapshot.get("status")) === "replaced" && /^[0-9a-f]{32,128}$/.test(substituido)) {
      const atual = await transaction.get(db.collection(INVITES_COLLECTION).doc(substituido));
      if (atual.exists) alvo = atual;
    }
    const convite = alvo.data() ?? {};
    if (texto(convite.status) === "pending" && !conviteVencido(convite.expires_at, momento)) {
      throw new HttpsError("failed-precondition", "Este convite ainda vale. Use o link do e-mail.");
    }
    const pedido = instanteDoConvite(convite.renewal_requested_at);
    if (pedido && momento.getTime() - pedido.getTime() < INTERVALO_DO_PEDIDO_MS) {
      throw new HttpsError("resource-exhausted", "Já avisamos a Dutelog. Aguarde um pouco antes de pedir de novo.");
    }
    transaction.update(alvo.ref, {
      renewal_requested: true,
      renewal_requested_at: momento.toISOString(),
      updated_at: FieldValue.serverTimestamp(),
    });
  });
  return { ok: true };
}

/**
 * O código do Firebase do link mágico dura poucas horas e um scanner pode
 * gastá-lo. O convite segue válido por 72 h: esta chamada, sem login, enfileira
 * outro e-mail com um código novo para o mesmo token. O envio passa pela fila
 * de sempre (na homologação, só sai para @dutelog.com.br). No máximo 1 por
 * minuto e 5 por hora, no próprio convite.
 */
export async function sendInviteAccessLinkFor(db: Firestore, dados: unknown, agora: () => Date = () => new Date()): Promise<{ ok: true }> {
  const lido = ProcurarConvite.safeParse(dados ?? {});
  if (!lido.success) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
  const token = lido.data.token;
  const ref = db.collection(INVITES_COLLECTION).doc(token);
  const momento = agora();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Convite inválido ou não encontrado.");
    const convite = snapshot.data() ?? {};
    if (texto(convite.status) !== "pending" || conviteVencido(convite.expires_at, momento)) {
      throw new HttpsError("failed-precondition", "Este convite não vale mais. Peça um novo convite.");
    }
    const decisao = decisaoDoNovoLink(Array.isArray(convite.access_link_requests) ? convite.access_link_requests : [], momento);
    if (decisao === "aguarde_minuto") throw new HttpsError("resource-exhausted", "Aguarde um minuto antes de pedir outro link.");
    if (decisao === "aguarde_hora") throw new HttpsError("resource-exhausted", "Muitos links pedidos nesta hora. Aguarde um pouco.");
    await assertInviteCustomerAllowed(transaction, db, convite);
    const recentes = (Array.isArray(convite.access_link_requests) ? convite.access_link_requests : [])
      .map((pedido) => instanteDoConvite(pedido))
      .filter((data): data is Date => data !== null && momento.getTime() - data.getTime() < 60 * 60 * 1000)
      .map((data) => data.toISOString());
    const emailId = `mail_${inviteEventReference(token)}_${randomBytes(4).toString("hex")}`;
    transaction.update(ref, {
      email_status: "pending",
      email_delivery_id: emailId,
      email_requested_at: FieldValue.serverTimestamp(),
      access_link_requests: [...recentes, momento.toISOString()],
      updated_at: FieldValue.serverTimestamp(),
    });
    transaction.create(db.collection("email_outbox").doc(emailId), {
      id: emailId,
      kind: "access_invite",
      invite_id: token,
      customer_code: texto(convite.customer_code) || "Dutelog",
      status: "pending",
      tentativas: 0,
      erro: null,
      enviado_em: null,
      provider_id: null,
      created_at: FieldValue.serverTimestamp(),
      updated_at: FieldValue.serverTimestamp(),
    });
  });
  return { ok: true };
}
