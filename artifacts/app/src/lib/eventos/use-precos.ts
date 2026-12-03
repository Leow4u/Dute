import { useQuery } from "@tanstack/react-query";
import { collection, doc, documentId, query, where } from "firebase/firestore";

import { lerDocsDoServidor } from "../cloud-api";
import { firestore } from "../firebase";
import { useDocumento } from "../operacao/leitura";
import { PRECOS_COLLECTION, precoLido } from "./leitura";
import type { PrecoView } from "./tipos";

export function usePrecoView(editionId: string | null, leValores: boolean) {
  return useDocumento(leValores && editionId ? `evento-preco:${editionId}` : null, (db) => doc(db, PRECOS_COLLECTION, editionId!), precoLido);
}

/** A agenda só consulta as edições à vista que exibem preço. O Firestore aceita 30 IDs por consulta. */
export function usePrecosDasEdicoes(ids: readonly string[], leValores: boolean) {
  const ordenados = [...new Set(ids)].sort();
  const leitura = useQuery({
    queryKey: ["eventos", "precos", ordenados],
    enabled: leValores && ordenados.length > 0,
    queryFn: async () => {
      if (!firestore) throw new Error("Firebase não configurado.");
      const precos = collection(firestore, PRECOS_COLLECTION);
      const consultas = [];
      for (let inicio = 0; inicio < ordenados.length; inicio += 30) {
        consultas.push(lerDocsDoServidor(query(precos, where(documentId(), "in", ordenados.slice(inicio, inicio + 30)))));
      }
      const resultado: Record<string, PrecoView> = {};
      for (const bloco of await Promise.all(consultas)) {
        for (const linha of bloco.docs) resultado[linha.id] = precoLido(linha.id, linha.data());
      }
      return resultado;
    },
  });
  // Até a resposta do servidor, e na falha, ainda não se sabe se falta o preço.
  return leValores && leitura.isSuccess && !leitura.isFetching ? leitura.data : undefined;
}
