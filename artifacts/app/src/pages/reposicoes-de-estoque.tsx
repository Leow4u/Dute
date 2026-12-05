import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { StockSelect } from "@/components/estoques/stock-select";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { useAppUser } from "@/lib/auth";
import { canDecideRequests, canListUsers } from "@/lib/permissions";
import { hrefDaBancada } from "@/lib/warehouse-ops/separacao";
import { getLocalDepot } from "@/lib/portal/deposito-local";
import {
  decideReplenishment,
  setLocalDepotPolicy,
  useCustomerStocks,
  type DepotPolicy,
} from "@/lib/wms/customer-stocks";
import { useToast } from "@/hooks/use-toast";

type Depot = Awaited<ReturnType<typeof getLocalDepot>>;
type Item = Depot["items"][number];
type Request = Depot["replenishments"][number];
const statusLabels: Record<string, string> = {
  pending: "Aguardando aprovação",
  approved: "Em preparação",
  rejected: "Recusada",
  cancelled: "Cancelada",
  shipped: "Em trânsito",
  received: "Recebida",
};

function PolicyDialog({
  item,
  customerCode,
  stockId,
  showShop,
  close,
}: {
  item: Item;
  customerCode: string;
  stockId: string;
  showShop: boolean;
  close: () => void;
}) {
  const cache = useQueryClient();
  const fields: [keyof DepotPolicy, string][] = [
    ["minimum_stock", "Depósito · mínimo"],
    ["target_stock", "Depósito · alvo"],
    ["shop_minimum_stock", "Loja · mínimo"],
    ["shop_target_stock", "Loja · alvo"],
  ];
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (policy: DepotPolicy) =>
      setLocalDepotPolicy(customerCode, stockId, item.sku_code, policy),
    onSuccess: async () => {
      await cache.invalidateQueries({
        queryKey: ["local-depot", customerCode, stockId],
      });
      close();
    },
  });
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const numbers = Object.fromEntries(
      fields.map(([name]) => [
        name,
        form.get(name) == null
          ? (item[name] ?? null)
          : form.get(name) === ""
            ? null
            : Number(form.get(name)),
      ]),
    ) as DepotPolicy;
    for (const [min, target] of [
      [numbers.minimum_stock, numbers.target_stock],
      [numbers.shop_minimum_stock, numbers.shop_target_stock],
    ]) {
      if (
        (min === null) !== (target === null) ||
        (min !== null && target !== null && target < min)
      ) {
        setError(
          "Informe o mínimo e o alvo de cada local. O alvo deve ser igual ou maior que o mínimo.",
        );
        return;
      }
    }
    setError("");
    if (!mutation.isPending) mutation.mutate(numbers);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Limites de reposição</DialogTitle>
          <DialogDescription>
            {item.product_name} · {item.client_item_code || item.sku_code}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Deixe os dois campos do local vazios para desativar a sugestão por
            quantidade mínima.
          </p>
          <div className="grid grid-cols-2 gap-3">
            {fields
              .filter(([key]) => showShop || !key.startsWith("shop_"))
              .map(([key, label]) => (
                <label key={key} className="grid gap-1 text-sm">
                  {label}
                  <input
                    type="number"
                    name={key}
                    min="0"
                    max="999999"
                    step="1"
                    defaultValue={item[key] ?? ""}
                    disabled={mutation.isPending}
                    className="rounded border bg-background p-2"
                  />
                </label>
              ))}
          </div>
          {(error || mutation.error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || mutation.error?.message}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={close}
              disabled={mutation.isPending}
            >
              Cancelar
            </Button>
            <Button disabled={mutation.isPending}>
              {mutation.isPending ? "Salvando…" : "Salvar limites"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Queue({ code, stockId }: { code: string; stockId: string }) {
  const detail = useQuery({
    queryKey: ["local-depot", code, stockId],
    queryFn: () => getLocalDepot(code, stockId),
    refetchInterval: 60_000,
  });
  const { user } = useAppUser();
  const canDecide = canDecideRequests(user?.publicMetadata.role);
  const canConfigure = canListUsers(user?.publicMetadata.role);
  const queries = useQueryClient();
  const { toast } = useToast();
  const [policy, setPolicy] = useState<Item | null>(null);
  const [decision, setDecision] = useState<{
    row: Request;
    action: "approve" | "reject";
  } | null>(null);
  const [reason, setReason] = useState("");
  const change = useMutation({
    mutationFn: ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: "approve" | "reject";
      reason?: string;
    }) => decideReplenishment(id, action, reason),
    onSuccess: async (_, input) => {
      await Promise.all([
        queries.invalidateQueries({ queryKey: ["local-depot", code, stockId] }),
        queries.invalidateQueries({ queryKey: ["warehouse-ops"] }),
        queries.invalidateQueries({ queryKey: ["customer-requests"] }),
      ]);
      setDecision(null);
      toast({
        title:
          input.action === "approve"
            ? "Reposição encaminhada à separação"
            : "Reposição recusada",
      });
    },
  });
  if (detail.isError)
    return (
      <div role="alert">
        <p>{detail.error.message}</p>
        <Button variant="outline" onClick={() => void detail.refetch()}>
          Tentar novamente
        </Button>
      </div>
    );
  if (!detail.data) return <p role="status">Consultando reposições…</p>;
  const depot = detail.data;
  if (!depot.enabled)
    return <p>O depósito local está desativado neste estoque.</p>;
  const items = new Map(depot.items.map((item) => [item.sku_code, item]));
  return (
    <div className="space-y-5">
      <section className="rounded-lg border bg-card">
        <h2 className="border-b p-4 font-semibold">
          Solicitações · {depot.replenishments.length}
        </h2>
        {!depot.replenishments.length && (
          <p className="p-4 text-muted-foreground">
            Nenhuma reposição neste estoque.
          </p>
        )}
        <ul className="divide-y">
          {depot.replenishments.map((row) => (
            <li key={row.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  {row.order_number ||
                    row.request_number ||
                    "Solicitação de reposição"}
                </strong>
                <span className="text-sm">
                  {statusLabels[row.status] || row.status}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                {depot.stock_name} ·{" "}
                {row.source === "suggested"
                  ? "Sugestão por saldo"
                  : "Solicitação manual"}
              </p>
              <ul className="space-y-2">
                {row.items.map((line) => {
                  const product = items.get(line.sku_code);
                  const photo = line.photo_url || product?.photo_url;
                  return (
                    <li
                      key={line.sku_code}
                      className="flex items-center gap-3 text-sm"
                    >
                      {photo && (
                        <img
                          src={photo}
                          alt=""
                          className="size-12 shrink-0 rounded border object-contain"
                          loading="lazy"
                        />
                      )}
                      <span className="min-w-0 flex-1">
                        <strong>
                          {line.product_name ||
                            product?.product_name ||
                            line.sku_code}
                        </strong>
                        <span className="block text-xs text-muted-foreground">
                          {[
                            line.color || product?.color,
                            line.size || product?.size,
                            line.client_item_code || line.sku_code,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                      <span>{line.quantity} un.</span>
                    </li>
                  );
                })}
              </ul>
              {row.status === "pending" && canDecide && (
                <div className="flex gap-2">
                  <Button
                    onClick={() => {
                      change.reset();
                      setReason("");
                      setDecision({ row, action: "approve" });
                    }}
                  >
                    Aprovar reposição
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      change.reset();
                      setReason("");
                      setDecision({ row, action: "reject" });
                    }}
                  >
                    Recusar
                  </Button>
                </div>
              )}
              {row.order_id && (
                <Button variant="outline" asChild>
                  <Link href={hrefDaBancada(row.order_id)}>
                    Abrir separação e volumes
                  </Link>
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
      {canConfigure && (
        <details className="rounded-lg border bg-card p-4">
          <summary className="cursor-pointer font-semibold">
            Limites de reposição por produto
          </summary>
          <ul className="mt-3 divide-y">
            {depot.items.map((item) => (
              <li
                key={item.sku_code}
                className="flex flex-wrap items-center gap-3 py-2 text-sm"
              >
                {item.photo_url && (
                  <img
                    src={item.photo_url}
                    alt=""
                    className="size-10 rounded border object-contain"
                  />
                )}
                <span className="flex-1">
                  {item.product_name} · {item.client_item_code || item.sku_code}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPolicy(item)}
                >
                  Editar limites
                </Button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {policy && (
        <PolicyDialog
          item={policy}
          showShop={depot.has_shop_mirror}
          customerCode={code}
          stockId={stockId}
          close={() => setPolicy(null)}
        />
      )}
      {decision && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !change.isPending) setDecision(null);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {decision.action === "approve"
                  ? "Aprovar reposição?"
                  : "Recusar reposição?"}
              </DialogTitle>
              <DialogDescription>
                {decision.action === "approve"
                  ? "A aprovação cria o pedido de separação deste estoque."
                  : `A solicitação de ${depot.stock_name} será recusada.`}
              </DialogDescription>
            </DialogHeader>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!change.isPending)
                  change.mutate({
                    id: decision.row.id,
                    action: decision.action,
                    reason:
                      decision.action === "reject" ? reason.trim() : undefined,
                  });
              }}
            >
              {decision.action === "reject" && (
                <label className="grid gap-1 text-sm">
                  Motivo da recusa
                  <textarea
                    required
                    minLength={3}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="rounded border p-2"
                  />
                </label>
              )}
              {change.error && (
                <p role="alert" className="text-sm text-destructive">
                  {change.error.message}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={change.isPending}
                  onClick={() => setDecision(null)}
                >
                  Cancelar
                </Button>
                <Button disabled={change.isPending}>
                  {change.isPending ? "Salvando…" : "Confirmar"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function CustomerQueue({ code, initial }: { code: string; initial: string }) {
  const stocks = useCustomerStocks(code);
  const [selected, setSelected] = useState(initial);
  const stockId = (stocks.data?.stocks || []).some(
    (s) => s.stock_id === selected,
  )
    ? selected
    : stocks.data?.stocks[0]?.stock_id;
  return (
    <div className="space-y-5">
      <PageHeader
        title="Reposições do depósito local"
        description="Acompanhe pedidos de abastecimento, separação e expedição por estoque."
      />
      {stocks.isError ? (
        <div role="alert">
          {stocks.error.message}
          <Button variant="outline" onClick={() => void stocks.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : stocks.data ? (
        <StockSelect
          stocks={stocks.data.stocks}
          stockId={stockId || ""}
          onChange={setSelected}
        />
      ) : (
        <p role="status">Consultando estoques…</p>
      )}
      {stockId && !stocks.isError && (
        <Queue key={stockId} code={code} stockId={stockId} />
      )}
    </div>
  );
}

export default function ReposicoesDeEstoque() {
  const { code } = useActiveCustomer();
  const initial = new URLSearchParams(useSearch()).get("stock_id") || "store";
  return <CustomerQueue key={code} code={code} initial={initial} />;
}
