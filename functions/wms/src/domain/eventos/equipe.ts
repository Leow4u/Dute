import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { HttpsError } from "firebase-functions/https";
import { z } from "genkit";

import type { OperationalActor } from "../operations.js";

import { LIMITES, edicaoAberta } from "./dominio.js";
import { viewDaEdicao, type EdicaoView } from "./edicao.js";
import { actorRef, descricaoDaEdicao } from "./edicao-gravacao.js";
import { createEventoEvent } from "./eventos-auditoria.js";
import { lerEdicao } from "./momentos.js";

/**
 * A equipe, o veículo e as observações da Dutelog na edição do evento
 * (docs/superpowers/specs/2026-11-26-eventos-design.md, "As telas ›
 * Armazenagem", a ficha): a Dutelog os grava de confirmado a retornado. O
 * CAS por `edicao` protege, sem recibo, como o patch. Antes da confirmação a
 * edição é do cliente, e o salvamento daqui subiria a versão debaixo do
 * salvamento automático dele.
 */

type Data = Record<string, unknown>;

/** Texto livre opcional: o vazio vira null. Só dentro do objeto que vem inteiro. */
const optionalText = (max: number) =>
  z.string().trim().max(max).nullish().transform((value) => value || null);

/** O ausente fica ausente; o vazio vira null, e apaga. */
const textoQueApaga = (max: number) =>
  z.preprocess((value) => (typeof value === "string" && !value.trim() ? null : value), z.string().trim().max(max).nullish());

export const SalvarEquipeSchema = z
  .object({
    edition_id: z.string().trim().min(1).max(120),
    expected_edicao: z.number().int().min(1),
    equipe: z
      .object({
        estoquistas: optionalText(LIMITES.equipeTexto),
        do_cliente: optionalText(LIMITES.equipeTexto),
        veiculo: optionalText(LIMITES.veiculo),
        contato_no_local: optionalText(LIMITES.equipeTexto),
      })
      .strict()
      .optional(),
    observacoes_dutelog: textoQueApaga(LIMITES.observacoes),
  })
  .strict()
  .refine((value) => value.equipe !== undefined || value.observacoes_dutelog !== undefined, {
    message: "Informe a equipe ou as observações",
    path: ["equipe"],
  });

export type SalvarEquipe = z.output<typeof SalvarEquipeSchema>;

export type ResultadoDaEquipe = { id: string; edicao: number; edition: EdicaoView };

/** saveEventEditionTeam: a equipe inteira e/ou as observações da Dutelog, com a versão seguinte e o evento evento.edicao_salva. */
export async function saveEventEditionTeamTransaction(db: Firestore, input: SalvarEquipe, actor: OperationalActor): Promise<ResultadoDaEquipe> {
  return db.runTransaction(async (transaction) => {
    const { ref, data } = await lerEdicao(transaction, db, input.edition_id);
    if (!edicaoAberta(data.status)) throw new HttpsError("failed-precondition", "A edição já está fechada.");
    if (data.status === "rascunho" || data.status === "enviado") throw new HttpsError("failed-precondition", "A edição ainda não foi confirmada.");
    if (Number(data.edicao) !== input.expected_edicao) throw new HttpsError("failed-precondition", "A edição mudou em outra aba");

    const agora = new Date();
    const autor = actorRef(actor);
    const mudancas: Data = {};
    if (input.equipe !== undefined) {
      mudancas.equipe = {
        estoquistas: input.equipe.estoquistas ?? null,
        do_cliente: input.equipe.do_cliente ?? null,
        veiculo: input.equipe.veiculo ?? null,
        contato_no_local: input.equipe.contato_no_local ?? null,
      };
    }
    if (input.observacoes_dutelog !== undefined) mudancas.observacoes_dutelog = input.observacoes_dutelog ?? null;
    mudancas.edicao = Number(data.edicao) + 1;
    mudancas.updated_by = autor;
    transaction.update(ref, { ...mudancas, updated_at: FieldValue.serverTimestamp() });

    const depois = { ...data, ...mudancas, updated_at: agora };
    const lista = (valor: unknown) => (Array.isArray(valor) ? valor.length : 0);
    createEventoEvent(
      transaction,
      db,
      {
        type: "evento.edicao_salva",
        customer_code: String(data.customer_code ?? ""),
        edition_id: ref.id,
        descricao: descricaoDaEdicao(data.event_name, data.label),
        payload: { edition_id: ref.id, event_id: String(data.event_id ?? ""), criada: false, itens: lista(data.itens), momentos: lista(data.cronograma) },
      },
      actor,
    );
    return { id: ref.id, edicao: Number(mudancas.edicao), edition: viewDaEdicao(ref.id, depois) };
  });
}
