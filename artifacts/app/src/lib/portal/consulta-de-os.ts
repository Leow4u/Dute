import { useQueries, useQuery } from "@tanstack/react-query";
import { useAppUser } from "../auth";
import { ehFaltaDeConexao } from "../conexao";
import { fichaDaLeitura } from "../operacao/ficha-da-os";
import { usePortalStock } from "./stock-context";

type Service = Record<string, unknown> & { numero: string };
async function consultar<T>(
  payload: Record<string, string>,
  signal: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/client/stock-data", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok)
    throw new Error(
      res.status === 403
        ? "Serviço indisponível para esta conta."
        : "Não foi possível consultar o serviço.",
    );
  return res.json();
}

function useScope() {
  const { user } = useAppUser();
  const { accessKey, loading, error } = usePortalStock();
  return {
    customer: user?.publicMetadata.customer_code,
    key: [user?.uid, user?.publicMetadata.customer_code, accessKey],
    ready: !!user && !loading && !error,
  };
}

export function useConsultaDeOs(ligado: boolean, numero?: string) {
  const scope = useScope();
  const q = useQuery({
    queryKey: ["portal-servicos", ...scope.key, numero ?? "lista"],
    queryFn: ({ signal }) =>
      consultar<{ services: Service[]; previsao?: string | null }>(
        numero ? { view: "service", numero } : { view: "services" },
        signal,
      ),
    enabled: scope.ready && ligado,
    retry: false,
    refetchInterval: 15000,
  });
  // Um erro de autorização na releitura retira a ficha que o perfil consultava.
  const data = scope.ready && ligado && !q.error ? q.data : undefined;
  const fichas = data?.services
    .filter((row) => row.customer_code === scope.customer && (!numero || row.numero === numero))
    .map((row) => fichaDaLeitura(row.numero, row))
    .filter((item) => item !== null);
  return {
    os: fichas ?? null,
    item: fichas?.[0] ?? (data ? null : undefined),
    previsao: numero && fichas?.[0]?.status === "em_execucao"
      && typeof data?.previsao === "string" && Number.isFinite(Date.parse(data.previsao))
      ? data.previsao : null,
    erro: q.isError,
    tentando: q.isFetching && q.isError,
    tentar: () => {
      void q.refetch();
    },
    falta: q.error
      ? ehFaltaDeConexao(q.error)
        ? ("conexao" as const)
        : ("servidor" as const)
      : null,
    lidaEm: q.dataUpdatedAt || null,
  };
}

export function useArquivosDoComprovante(
  numero: string,
  paths: readonly string[],
) {
  const scope = useScope();
  const results = useQueries({
    queries: paths.map((path) => ({
      queryKey: ["portal-arquivo-os", ...scope.key, numero, path],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        consultar<{ content_type: string; content: string }>(
          { view: "service_file", numero, path },
          signal,
        ),
      enabled: scope.ready,
      retry: false,
      gcTime: 0,
    })),
  });
  const urls: Record<string, string> = {};
  for (const [i, query] of results.entries())
    if (scope.ready && query.data && !query.error)
      urls[paths[i]] =
        `data:${query.data.content_type};base64,${query.data.content}`;
  return {
    urls,
    lendo: results.some((query) => query.isPending),
    falharam: paths.filter((_, i) => results[i].isError),
    tentando: results.some((query) => query.isFetching && query.isError),
    tentar: () => {
      for (const query of results) if (query.error) void query.refetch();
    },
  };
}
