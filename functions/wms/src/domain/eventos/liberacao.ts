import { HttpsError } from "firebase-functions/https";

/**
 * Liberação por ambiente dos Eventos do portal, do portal ao histórico
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "Liberação por ambiente
 * e o legado"). As callables dos Eventos conferem o papel e, em seguida,
 * verificam o ambiente antes de tratar a edição.
 */

/**
 * A homologação recebe o corte do legado. A inclusão de dute-prod depende
 * do OK do Leonardo para a publicação única. O teste platform-lists.test.ts
 * confere o espelho desta lista no app.
 */
export const EVENTOS_PROJECTS = ["dute-homolog"];

export function eventosLiberado(projectId: string | undefined): boolean {
  return !!projectId && EVENTOS_PROJECTS.includes(projectId);
}

/** Fora da liberação, a callable recusa antes de ler ou gravar qualquer coisa. */
export function assertEventosLiberado(projectId: string | undefined): void {
  if (eventosLiberado(projectId)) return;
  throw new HttpsError("failed-precondition", "Eventos ainda não liberados neste ambiente.");
}
