import { useQuery } from "@tanstack/react-query";
import { useAppUser } from "@/lib/auth";
import { usePortalStock } from "@/lib/portal/stock-context";
import { FalhaNaSecao } from "@/components/ui/falha-na-secao";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { fetchJson } from "./shared";

const modes = {
  pickup: "Retirada",
  carrier: "Transportadora",
  dutelog: "Entrega pela Dutelog",
};
const statuses = {
  pending: "Pendente",
  scheduled: "Agendado",
  shipped: "Expedido",
  cancelled: "Cancelado",
};
type Freight = {
  mode: keyof typeof modes | null;
  status: keyof typeof statuses;
  carrier: string | null;
  tracking_code: string | null;
  customer_charge_cents?: number;
};
const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
export function FreteDoPedido({ id }: { id: string }) {
  const { user } = useAppUser();
  const scope = usePortalStock();
  const stock = scope.stock?.id;
  const query = useQuery({
    queryKey: ["portal-frete-pedido", user?.uid, scope.accessKey, stock, id],
    enabled: !!user && !!stock && !scope.loading && !scope.error,
    staleTime: 0,
    refetchInterval: 15000,
    retry: false,
    queryFn: ({ signal }) =>
      fetchJson<{ freight: Freight | null }>("/api/client/stock-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          view: "freight",
          request_id: id,
          stock_id: stock,
        }),
      }),
  });
  if (!user || !stock || scope.loading || scope.error) return null;
  if (query.isError)
    return (
      <FalhaNaSecao
        mensagem="Não foi possível consultar o frete."
        tentando={query.isFetching}
        onTentar={() => void query.refetch()}
      />
    );
  if (query.isPending)
    return (
      <CarregandoNaRegiao
        rotulo="Consultando o frete…"
        onTentar={() => void query.refetch()}
      />
    );
  const freight = query.data.freight;
  if (!freight) return null;
  const fields = [
    ["Modalidade", freight.mode && modes[freight.mode]],
    ["Situação", statuses[freight.status]],
    ["Transportadora", freight.carrier],
    ["Rastreio", freight.tracking_code],
    [
      "Valor do frete",
      typeof freight.customer_charge_cents === "number"
        ? money.format(freight.customer_charge_cents / 100)
        : null,
    ],
  ].filter(([, value]) => value);
  return (
    <section
      aria-label="Frete"
      className="space-y-3 rounded-lg border border-border bg-card px-5 py-4"
    >
      <h2 className="font-semibold">Frete</h2>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
