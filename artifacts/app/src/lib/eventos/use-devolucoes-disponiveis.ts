import { useQueries } from "@tanstack/react-query";
import { collection, query, where } from "firebase/firestore";

import { lerDocsDoServidor } from "../cloud-api";
import { firestore } from "../firebase";
import { EDICOES_COLLECTION } from "./leitura";
import { PAGINA_DE_DEVOLUCOES, type DevolucaoParaLigar } from "./retorno";

/** O retorno histórico guarda a ligação na edição e preserva o cabeçalho da devolução. */
export function useDevolucoesDisponiveis(editionId: string | null, opcoes: DevolucaoParaLigar[]) {
  const lotes: string[][] = [];
  if (editionId) {
    for (let inicio = 0; inicio < opcoes.length; inicio += PAGINA_DE_DEVOLUCOES) {
      lotes.push(opcoes.slice(inicio, inicio + PAGINA_DE_DEVOLUCOES).map((d) => d.id));
    }
  }
  const leituras = useQueries({
    queries: lotes.map((ids) => ({
      queryKey: ["eventos", "devolucoes-vinculadas", editionId, ids],
      staleTime: 0,
      refetchOnMount: "always" as const,
      queryFn: async () => {
        if (!firestore) throw new Error("Firebase não configurado.");
        const edicoes = collection(firestore, EDICOES_COLLECTION);
        const resultado = await lerDocsDoServidor(query(edicoes, where("retorno.return_id", "in", ids)));
        return resultado.docs.map((edicao) => String(edicao.data().retorno.return_id));
      },
    })),
  });
  const usadas = new Set(leituras.flatMap((leitura) => leitura.data ?? []));
  const falhas = leituras.filter((leitura) => leitura.isError);
  const carregando = leituras.some((leitura) => leitura.isPending || leitura.isFetching);
  return {
    opcoes: editionId && !carregando && !falhas.length ? opcoes.filter((opcao) => !usadas.has(opcao.id)) : [],
    carregando,
    tentar: falhas.length ? () => { for (const leitura of falhas) void leitura.refetch(); } : undefined,
  };
}
