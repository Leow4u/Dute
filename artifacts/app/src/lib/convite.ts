import { roleLabel } from "./access";
import { normalizeProfileRole, type ProfileRole } from "./modules";

/**
 * O convite pelo link (pergunta 68, docs/plataforma/fase-2-nucleo.md). A tela
 * lê o convite pelo `lookupInvite`, e o aceite é do servidor (`acceptInvite`,
 * functions/wms/src/domain/invite-acceptance.ts): ele pede o login com o
 * e-mail do convite confirmado e grava o perfil, o convite usado e o evento
 * numa transação. O navegador não grava nada do aceite.
 */

export type ConviteLido = {
  token: string;
  email: string;
  /** O nome que o convite sugere; a pessoa pode trocar. */
  nome: string;
  role: ProfileRole;
  /** O nome do cliente, no convite de cliente. */
  cliente: string | null;
};

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/** A resposta do `lookupInvite`, conferida; null quando ela não serve de convite. */
export function conviteLido(token: string, dados: unknown): ConviteLido | null {
  const registro = dados && typeof dados === "object" ? (dados as Record<string, unknown>) : {};
  const email = texto(registro.email).toLowerCase();
  const role = normalizeProfileRole(registro.role);
  if (!token || !email || !role || texto(registro.status) !== "pending") return null;
  return { token, email, nome: texto(registro.nome), role, cliente: texto(registro.customer_name) || null };
}

export type SituacaoEncerrada = "expired" | "used" | "revoked";

export type ConviteEncerrado = {
  token: string;
  email: string;
  cliente: string | null;
  status: SituacaoEncerrada;
  expires_at: string | null;
};

/** Convite que o link não abre mais: vencido, usado ou cancelado. */
export function conviteEncerrado(token: string, dados: unknown): ConviteEncerrado | null {
  const registro = dados && typeof dados === "object" ? (dados as Record<string, unknown>) : {};
  const email = texto(registro.email).toLowerCase();
  const status = texto(registro.status);
  if (!token || !email || (status !== "expired" && status !== "used" && status !== "revoked")) return null;
  return {
    token,
    email,
    cliente: texto(registro.customer_name) || texto(registro.customer_code) || null,
    status,
    expires_at: texto(registro.expires_at) || null,
  };
}

/** O primeiro nome da saudação. Sem nome, o começo do e-mail. */
export function primeiroNome(nome: string, email: string): string {
  const base = texto(nome) || email.split("@")[0] || "";
  const parte = base.split(/\s+/)[0] ?? "";
  if (!parte) return "";
  return parte.charAt(0).toLocaleUpperCase("pt-BR") + parte.slice(1);
}

/** Para onde a pessoa entra depois da senha. */
export function destinoDoConvite(convite: Pick<ConviteLido, "role" | "cliente">): { href: string; rotulo: string; levando: string } {
  if (convite.role === "cliente") {
    const nome = convite.cliente ?? "do cliente";
    return { href: "/portal", rotulo: `Ir para o portal ${nome}`, levando: "Levando você ao portal em 3 segundos…" };
  }
  return { href: "/pedidos", rotulo: "Ir para Pedidos", levando: "Levando você a Pedidos em 3 segundos…" };
}

/** "Cliente · Itaú Unibanco", ou o perfil da equipe ("Coordenação"). */
export function perfilDoConvite(convite: Pick<ConviteLido, "role" | "cliente">): string {
  const perfil = roleLabel(convite.role);
  return convite.role === "cliente" && convite.cliente ? `${perfil} · ${convite.cliente}` : perfil;
}

/** O nome que vai no aceite: o digitado; sem ele, o da conta, o do convite ou o começo do e-mail. */
export function nomeDoAceite(digitado: string, daConta: string | null | undefined, convite: Pick<ConviteLido, "nome" | "email">): string {
  return texto(digitado) || texto(daConta) || convite.nome || convite.email.split("@")[0];
}

export const MENSAGENS_DO_CONVITE = {
  semConfirmacao: "Seu e-mail ainda não foi confirmado. Abra o link que enviamos.",
  reenviado: "Link reenviado.",
} as const;

/** As recusas do aceite que o servidor escreve para a pessoa (invite-acceptance.ts). */
const RECUSAS_DO_SERVIDOR = new Set([
  "functions/unauthenticated",
  "functions/invalid-argument",
  "functions/failed-precondition",
  "functions/permission-denied",
  "functions/not-found",
  "functions/resource-exhausted",
]);

/** O erro do Firebase como a tela do convite mostra. */
export function mensagemDoConvite(erro: unknown): string {
  const codigo = (erro as { code?: unknown } | null)?.code;
  switch (codigo) {
    case "auth/wrong-password":
    case "auth/invalid-credential":
    case "auth/invalid-login-credentials":
      return "Este e-mail já tem conta, e a senha não confere. Use a senha dela, ou Esqueci minha senha no login.";
    case "auth/weak-password":
      return "A senha precisa ter 8 caracteres, uma maiúscula e um número.";
    case "auth/too-many-requests":
      return "Muitas tentativas. Espere alguns minutos e tente de novo.";
    case "auth/network-request-failed":
    case "functions/unavailable":
    case "functions/deadline-exceeded":
      return "Sem conexão. Confira a internet e tente de novo.";
  }
  if (typeof codigo === "string" && RECUSAS_DO_SERVIDOR.has(codigo) && erro instanceof Error && erro.message) return erro.message;
  return "Não foi possível aceitar o convite. Tente de novo.";
}

/** Falha no envio da confirmação: não confundir indisponibilidade do provedor com conexão do navegador. */
export function mensagemDoEnvioDeConfirmacao(erro: unknown): string {
  const codigo = (erro as { code?: unknown } | null)?.code;
  if (typeof codigo === "string" && RECUSAS_DO_SERVIDOR.has(codigo) && erro instanceof Error && erro.message) return erro.message;
  return "Não foi possível enviar o e-mail de confirmação. Use Reenviar e-mail para tentar novamente.";
}
