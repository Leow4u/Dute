import { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useTentativaDaEscrita } from "@/lib/carregando/tentativa-da-escrita";
import { candidatosAAdocao, entradaDaAdocao } from "@/lib/eventos/adocao";
import type { LinhaDaAgenda } from "@/lib/eventos/agenda";
import { fetchJson } from "@/lib/warehouse-ops/model";
import { adotarPedido } from "@/lib/wms/eventos";
import type { CustomerRequest } from "@/lib/customer-request-data";
import type { PropsDaAdocao } from "./adotar-pedido-dialogo";

type Pagina = { items: CustomerRequest[]; next_cursor?: string };

export function useAdocaoNaAgenda() {
  const [linha, setLinha] = useState<LinhaDaAgenda | null>(null);
  const [escolhido, setEscolhido] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const tentativa = useTentativaDaEscrita({ manterChaveNaRecusa: true });
  const cache = useQueryClient();
  const { toast } = useToast();
  const codigo = linha?.codigoDoCliente ?? "";
  const lista = useInfiniteQuery({
    queryKey: ["eventos-adocao", codigo],
    enabled: Boolean(codigo),
    gcTime: 0,
    initialPageParam: "",
    queryFn: ({ pageParam, signal }) => {
      const busca = new URLSearchParams({ customer_code: codigo, limit: "50" });
      if (pageParam) busca.set("cursor", pageParam);
      return fetchJson<Pagina>(`/api/customer-requests?${busca}`, { signal });
    },
    getNextPageParam: (ultima) => ultima.next_cursor || undefined,
  });
  const adotar = useMutation({
    mutationFn: (pedido: { editionId: string; requestId: string }) =>
      tentativa.enviar(pedido, () => pedido, ({ idempotency_key }) => adotarPedido(entradaDaAdocao({ ...pedido, chave: idempotency_key }))),
    onSuccess: () => {
      setLinha(null);
      toast({ title: "Pedido adotado pela edição" });
      void cache.invalidateQueries({ queryKey: ["eventos"] });
    },
    onError: (falha: Error) => setErro(falha.message),
  });
  const pedido = { editionId: linha?.id ?? "", requestId: escolhido };
  const dialogo: PropsDaAdocao | null = linha ? {
    linha,
    candidatos: candidatosAAdocao(lista.data?.pages.flatMap((pagina) => pagina.items) ?? []),
    escolhido,
    onEscolher: (id) => {
      setEscolhido(id);
      setErro(null);
    },
    estado: adotar.isPending ? "andamento" : "repouso",
    erro,
    onAdotar: () => {
      if (!escolhido) {
        setErro("Escolha o pedido");
        return;
      }
      if (!adotar.isPending) {
        setErro(null);
        adotar.mutate(pedido);
      }
    },
    onFechar: () => { if (!adotar.isPending) setLinha(null); },
    lendo: lista.isPending,
    falhouLeitura: lista.isError,
    temAnteriores: lista.hasNextPage,
    lendoAnteriores: lista.isFetchingNextPage,
    onLer: () => {
      if (lista.isFetchNextPageError) void lista.fetchNextPage();
      else void lista.refetch();
    },
    onAnteriores: () => { void lista.fetchNextPage(); },
    repetir: tentativa.repete(pedido),
  } : null;
  return {
    dialogo,
    abrir: (alvo: LinhaDaAgenda) => {
      setLinha(alvo);
      setEscolhido("");
      setErro(null);
    },
  };
}
