import { FieldValue, type DocumentReference, type Firestore } from "firebase-admin/firestore";

import { destinatariosDoModelo } from "./avisos.js";
import { modeloDeEstoque, modeloDeOs, origemDoAvisoDaOs, origemDoAvisoDeEstoque, restringirDestinatariosDeEstoque } from "./avisos-estoque.js";

function idDocumento(valor: unknown): valor is string {
  return typeof valor === "string" && valor.trim() !== "" && !valor.includes("/");
}

/** Confere a origem das mensagens legadas e as permissões atuais a cada tentativa de envio. */
export async function emailDeEstoquePendente(db: Firestore, ref: DocumentReference) {
  return db.runTransaction(async tx => {
    const fila = (await tx.get(ref)).data();
    if (!fila || fila.status !== "pending") return null;
    const modelo = fila.modelo;
    if (!modeloDeEstoque(modelo) && !modeloDeOs(modelo)) return null;

    const cliente = fila.customer_code;
    let estoque = idDocumento(fila.stock_id) ? fila.stock_id : null;
    if (modeloDeOs(modelo) && idDocumento(cliente) && idDocumento(fila.aviso_id)) {
      const aviso = (await tx.get(db.collection("client_notifications").doc(fila.aviso_id))).data();
      const numero = aviso?.entidade;
      const os = aviso?.modelo === modelo && aviso.customer_code === cliente && idDocumento(numero)
        ? (await tx.get(db.collection("service_orders").doc(numero))).data() : null;
      const origem = os ? await origemDoAvisoDaOs(tx,db,cliente,numero,os) : null;
      if (origem && !origem.estoque && fila.stock_id == null) {
        const para = (Array.isArray(fila.to) ? fila.to : []).filter((item): item is string => typeof item === "string");
        return corpoDoEmailEnfileirado(fila, para);
      }
      estoque = origem && (fila.stock_id == null || fila.stock_id === origem.estoque) ? origem.estoque : null;
    } else if (modeloDeEstoque(modelo) && idDocumento(cliente) && fila.stock_id == null && idDocumento(fila.aviso_id)) {
      const aviso = (await tx.get(db.collection("client_notifications").doc(fila.aviso_id))).data();
      if (aviso?.modelo === modelo && aviso.customer_code === cliente && idDocumento(aviso.entidade)) {
        const colecao = modelo === "estoque_disponivel" ? "inbound_receipts" : "ai_stock_alerts";
        const documento = (await tx.get(db.collection(colecao).doc(aviso.entidade))).data();
        if (documento) estoque = await origemDoAvisoDeEstoque(tx, db, cliente, modelo, documento);
      }
    }

    let permitidos: string[] = [];
    if (idDocumento(cliente) && estoque) {
      const contatos = await tx.get(db.collection("customer_contacts").where("customer_code", "==", cliente));
      const optantes = destinatariosDoModelo(modelo, contatos.docs.map(doc => doc.data()));
      const originais: unknown[] = Array.isArray(fila.to) ? fila.to : [];
      const enfileirados = new Set(originais.filter((email): email is string => typeof email === "string")
        .map(email => email.trim().toLowerCase()));
      const candidatos = optantes.filter(email => enfileirados.has(email));
      permitidos = await restringirDestinatariosDeEstoque(tx, db, cliente, estoque, candidatos, fila.notification_user_id);
    }

    if (!permitidos.length) {
      tx.update(ref, { status: "cancelled", to: [], erro: null, updated_at: FieldValue.serverTimestamp() });
      return null;
    }
    tx.update(ref, { stock_id: estoque, to: permitidos, updated_at: FieldValue.serverTimestamp() });
    return corpoDoEmailEnfileirado(fila, permitidos);
  });
}

/** O corpo que sai da fila. O HTML gravado na criação segue junto; sem ele, o texto puro continua. */
export function corpoDoEmailEnfileirado(fila: Record<string, unknown>, to: string[]): { to: string[]; subject: string; text: string; html?: string } {
  const html = typeof fila.html === "string" && fila.html.trim() ? fila.html : "";
  return {
    to,
    subject: typeof fila.subject === "string" ? fila.subject : "",
    text: typeof fila.text === "string" ? fila.text : "",
    ...(html ? { html } : {}),
  };
}
