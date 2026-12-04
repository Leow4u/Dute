// Contadores e listas com atualização eventual. As invalidações por mudança e
// a releitura manual continuam imediatas, inclusive durante o minuto de validade.
export const releituraDePainel = {
  staleTime: 60_000,
  refetchInterval: 5 * 60_000,
  refetchOnWindowFocus: true,
} as const;
