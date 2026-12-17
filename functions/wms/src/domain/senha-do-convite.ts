/**
 * A senha do convite: 8 caracteres, uma maiúscula e um número. A confirmação
 * é da tela; aqui entra a senha que vai para o Auth.
 */

export const MENSAGEM_DA_SENHA = "A senha precisa ter 8 caracteres, uma maiúscula e um número.";

export function senhaDoConviteValida(senha: string): boolean {
  return senha.length >= 8 && /[A-Z]/.test(senha) && /\d/.test(senha);
}
