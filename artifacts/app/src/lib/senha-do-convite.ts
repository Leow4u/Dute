/** A senha do convite, a mesma regra do servidor (functions/wms/src/domain/senha-do-convite.ts). */

export type RegraDaSenha = "tamanho" | "maiuscula" | "numero" | "confirma";

export const REGRAS_DA_SENHA: ReadonlyArray<{ id: RegraDaSenha; texto: string }> = [
  { id: "tamanho", texto: "Pelo menos 8 caracteres" },
  { id: "maiuscula", texto: "Pelo menos 1 letra maiúscula" },
  { id: "numero", texto: "Pelo menos 1 número" },
  { id: "confirma", texto: "As duas senhas conferem" },
];

export function regrasDaSenha(senha: string, confirmacao: string): Record<RegraDaSenha, boolean> {
  return {
    tamanho: senha.length >= 8,
    maiuscula: /[A-Z]/.test(senha),
    numero: /\d/.test(senha),
    confirma: senha.length > 0 && senha === confirmacao,
  };
}

export function senhaPronta(senha: string, confirmacao: string): boolean {
  const regras = regrasDaSenha(senha, confirmacao);
  return regras.tamanho && regras.maiuscula && regras.numero && regras.confirma;
}
