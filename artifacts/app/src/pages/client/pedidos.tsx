import { useState, type ReactNode } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { nomeSemTamanho, tamanhoDoProduto } from "@workspace/dominio";
import { ArrowLeft, Check, ChevronRight, PackageOpen } from "lucide-react";
import { Link } from "wouter";

import { Button } from "@/components/ui/button";
import { FreteDoPedido } from "./frete-do-pedido";
import { StatusDoPedido } from "@/components/portal/status-do-pedido";
import { PageHeader } from "@/components/ui/page-header";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaNaSecao } from "@/components/ui/falha-na-secao";
import { useToast } from "@/hooks/use-toast";
import { ORDER_STEPS, orderStepIndex, splitOrders, type OrderView } from "@/lib/orders";
import { useAgoraDoPortal } from "@/lib/portal/use-agora";
import { usePortalStock } from "@/lib/portal/stock-context";
import { orderProofs, portalDocuments, type PortalDocument } from "@/lib/portal-documents";
import { variantLabel } from "@/lib/stock-variants";
import { cn } from "@/lib/utils";

import { atualizarHistorico, cancelarLeiturasDoPedido, invalidarLeiturasDoPedido } from "./cache-do-pedido";
import { ConfirmacaoNaLinha } from "./confirmacao-na-linha";
import { DocumentList } from "./documentos";
import { ClientDataBoundary, clientOrderDocumentsQueryKey, ordersKey, overviewKey, fetchJson, getOrders, getRequests, type ClientOverview } from "./shared";

/**
 * Pedidos do portal: o que a BTG pediu do estoque e onde está cada entrega.
 * Em andamento com a régua das etapas; entregues e cancelados embaixo. O
 * detalhe mostra os itens e as atualizações da Dutelog. O nome do item é o
 * mesmo em todos os tamanhos (padrão de 06/11/2026,
 * docs/mockups/NomePortalMeusPedidos.dc.html): o tamanho tem coluna própria,
 * tirada do fim do código do cliente.
 */

const integer = new Intl.NumberFormat("pt-BR");

/** O selo e a régua já dizem "Aguardando confirmação". A frase no detalhe só fica quando traz quem pediu e quando. */
function detalheSemRepetirOSelo(detail: string): string {
  return detail.replace(/ · aguardando a Dutelog confirmar$/, "");
}

export function ClientePedidos() {
  const now = useAgoraDoPortal();
  const { stocks } = usePortalStock();
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <ClientDataBoundary titulo="Pedidos" view="orders">
      {(overview) => {
        const stockNames = new Map(stocks.map(stock => [stock.id, stock.name]));
        const visible = (rows: Record<string, unknown>[]) => rows
          .filter(row => stockNames.has(String(row.stock_id || "store")))
          .map(row => ({ ...row, stock_name: row.stock_name || stockNames.get(String(row.stock_id || "store")) }));
        const { active, history } = splitOrders(
          visible((overview.request_history ?? getRequests(overview)).map(pedido => pedido.cancelamento_pendente ? { ...pedido, status: "open" } : pedido)),
          visible((overview.order_tracking ?? getOrders(overview)) as Record<string, unknown>[]),
          now,
        );
        const current = [...active, ...history].find((view) => view.id === selected);
        if (current) {
          const proofs = orderProofs(overview.document_history ?? [], { id: current.id, number: current.number });
          return <OrderDetail view={current} proofs={proofs} onBack={() => setSelected(null)} />;
        }
        return <OrderList active={active} history={history} onOpen={setSelected} />;
      }}
    </ClientDataBoundary>
  );
}

function Page({ children }: { children: ReactNode }) {
  return (
    <main className="h-full min-h-0 w-full overflow-x-hidden overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full min-w-0 max-w-full flex-col gap-4 pb-8">{children}</div>
    </main>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="px-1 pt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</h2>
      {children}
    </section>
  );
}

// ------------------------------------------------------------------ lista

function OrderList({ active, history, onOpen }: { active: OrderView[]; history: OrderView[]; onOpen: (id: string) => void }) {
  const { stock, loading, error } = usePortalStock();
  if (!stock) return (
    <Page>
      <PageHeader title="Pedidos" description={loading ? "Consultando os estoques liberados…" : error?.message || "Nenhum estoque liberado. Fale com o responsável pelo seu acesso."} />
    </Page>
  );
  return (
    <Page>
      <PageHeader
        title="Pedidos"
        description="O que você pediu do estoque e onde está cada entrega."
        actions={
          <Button asChild variant="outline">
            <Link href="/portal/estoque">
              <PackageOpen className="h-4 w-4" />
              Fazer um pedido
            </Link>
          </Button>
        }
      />

      <Section label={`Em andamento${active.length ? ` · ${active.length}` : ""}`}>
        {active.length ? (
          active.map((view) => <ActiveCard key={view.id} view={view} onOpen={() => onOpen(view.id)} />)
        ) : (
          <p className="rounded-lg border border-dashed border-border bg-card px-5 py-6 text-sm text-muted-foreground">
            Nenhum pedido em andamento. Os pedidos são montados no Estoque.
          </p>
        )}
      </Section>

      {history.length ? (
        <Section label="Entregues e cancelados">
          <ul className="overflow-hidden rounded-lg border border-border bg-card">
            {history.map((view) => (
              <li key={view.id} className="border-b border-border/50 last:border-0">
                <button
                  type="button"
                  data-pedido={view.id}
                  className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left text-sm hover:bg-muted/40"
                  onClick={() => onOpen(view.id)}
                >
                  <span className="min-w-0">
                    <span className="font-semibold">{view.number}</span>
                    <span className="ml-3 text-foreground/80">{[view.stockName, view.title, view.summary].filter(Boolean).join(" · ")}</span>
                    <span className={cn("block truncate text-xs", view.stage === "rejected" ? "text-destructive-soft-foreground" : "text-muted-foreground")}>
                      {view.detail}
                    </span>
                  </span>
                  <StatusDoPedido stage={view.stage} overdue={view.overdue} />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </Page>
  );
}

function Steps({ view, withDates = false }: { view: OrderView; withDates?: boolean }) {
  if (view.stage === "sending") return null;
  const step = orderStepIndex(view.stage);
  const delivered = view.stage === "delivered";
  return (
    <ol className={cn("flex items-start", withDates ? "w-full" : "max-w-xl")} aria-label={`Etapa: ${ORDER_STEPS[step]}`}>
      {ORDER_STEPS.map((label, index) => {
        const done = delivered || index < step;
        const current = !delivered && index === step;
        return (
          <li
            key={label}
            className="flex min-w-0 flex-1 flex-col last:flex-none"
            aria-current={current ? "step" : undefined}
            aria-label={`${label}: ${done ? "concluída" : current ? "etapa atual" : "pendente"}`}
          >
            <div className="flex w-full items-center" aria-hidden="true">
              <span
                className={cn(
                  "relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2",
                  (done || current) && "border-primary-fundo bg-primary",
                  current && "ring-4 ring-primary/10",
                  !done && !current && "border-border bg-card",
                )}
              >
                {done ? <Check className="h-3.5 w-3.5 text-primary-foreground" strokeWidth={3} /> : null}
                {current ? <span className="halo-da-etapa absolute -inset-1 rounded-full bg-primary/20" /> : null}
              </span>
              {index < ORDER_STEPS.length - 1 ? <span className={cn("h-0.5 flex-1", done ? "bg-primary" : "bg-border")} /> : null}
            </div>
            <span
              className={cn(
                "mt-1 pr-2 text-xs",
                current ? "font-semibold text-primary-texto" : done ? "text-foreground/70" : "text-muted-foreground",
              )}
            >
              {label}
              {withDates && view.stepDates[index] ? <span className="block font-normal text-muted-foreground">{view.stepDates[index]}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function ActiveCard({ view, onOpen }: { view: OrderView; onOpen: () => void }) {
  return (
    <article className={cn("rounded-lg border bg-card px-5 py-4", view.overdue ? "border-destructive-soft-border" : "border-border")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <button type="button" data-pedido={view.id} className="group text-left" onClick={onOpen}>
          <span className="font-semibold group-hover:underline">{view.number}</span>
          <span className="ml-2 text-sm text-muted-foreground">{[view.stockName, view.title, view.summary].filter(Boolean).join(" · ")}</span>
        </button>
        <span className="text-sm text-muted-foreground">
          {view.destination ? (
            <>
              para <b className="font-semibold text-foreground">{view.destination}</b>
            </>
          ) : null}
          {view.due ? (
            <>
              {view.destination ? " · " : ""}até <b className="font-semibold text-foreground">{view.due}</b>
            </>
          ) : null}
        </span>
      </div>
      <div className="mt-3">
        <Steps view={view} />
      </div>
      <div className="mt-3 flex flex-col gap-4 text-xs text-muted-foreground sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <StatusDoPedido stage={view.stage} overdue={view.overdue} />
          <span>{view.detail}</span>
        </div>
        <div className="flex flex-wrap items-center gap-6 sm:ml-auto">
          {view.canCancel ? <CancelOrder view={view} /> : null}
          <Button type="button" className="min-h-11" onClick={onOpen}>
            Ver itens
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
}

function CancelOrder({ view }: { view: OrderView }) {
  const { accessKey } = usePortalStock();
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const chave = ["cancelar-pedido-do-portal", view.id];
  const cancelando = useIsMutating({ mutationKey: chave }) > 0;
  const cancel = useMutation({
    mutationKey: chave,
    onMutate: async () => {
      const cliente = queryClient.getQueryData<ClientOverview>(accessKey ? ordersKey(accessKey) : overviewKey())?.customer?.code;
      await cancelarLeiturasDoPedido(queryClient);
      atualizarHistorico(queryClient, cliente, (pedidos) => pedidos.map((pedido) =>
        pedido.id === view.id ? { ...pedido, status: "cancelled", reserva_no_cache: pedido.reserva_no_cache === "reservar" ? undefined : "liberar", cancelamento_pendente: true } : pedido,
      ), accessKey);
      return { cliente };
    },
    mutationFn: () => fetchJson(`/api/client/orders/${encodeURIComponent(view.id)}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    onSuccess: (_resposta, _variaveis, contexto) => {
      atualizarHistorico(queryClient, contexto?.cliente, (pedidos) => pedidos.map((pedido) =>
        pedido.id === view.id ? { ...pedido, status: "cancelled", updated_at: new Date().toISOString(), cancelamento_pendente: false } : pedido,
      ), accessKey);
      setConfirming(false);
      toast({ title: `${view.number} cancelado`, description: "As peças reservadas voltaram para o seu estoque." });
      void invalidarLeiturasDoPedido(queryClient);
    },
    onError: (error, _variaveis, contexto) => {
      atualizarHistorico(queryClient, contexto?.cliente, (pedidos) => pedidos.map((pedido) =>
        pedido.id === view.id && pedido.cancelamento_pendente ? { ...pedido, status: "open", reserva_no_cache: pedido.reserva_no_cache === "liberar" ? undefined : "reservar", cancelamento_pendente: false } : pedido,
      ), accessKey);
      void invalidarLeiturasDoPedido(queryClient);
      toast({ title: "Não foi possível cancelar", description: error instanceof Error ? error.message : "", variant: "destructive" });
    },
  });
  // A pergunta na linha, com o foco que nunca cai no body (parte 13f): no fim, o pedido no lugar novo dele.
  return (
    <ConfirmacaoNaLinha
      aberta={confirming || cancelando}
      ocupada={cancelando || cancel.isPending}
      gatilho="Cancelar pedido"
      pergunta={`Cancelar ${view.number}?`}
      confirmar="Cancelar pedido"
      andamento="Cancelando…"
      onAbrir={() => setConfirming(true)}
      onManter={() => setConfirming(false)}
      onConfirmar={() => { if (!queryClient.isMutating({ mutationKey: chave })) cancel.mutate(); }}
      classeDoGatilho="min-h-11 font-semibold text-destructive"
      lugarDepois={() => abrirDoPedido(view.id)}
    />
  );
}

/** O botão que abre o pedido, na lista em andamento ou na de entregues e cancelados. */
function abrirDoPedido(id: string): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>("[data-pedido]")].find((elemento) => elemento.dataset.pedido === id) ?? null;
}

// ------------------------------------------------------------------ detalhe

function OrderDetail({ view, proofs, onBack }: { view: OrderView; proofs: PortalDocument[]; onBack: () => void }) {
  const closed = view.stage === "cancelled" || view.stage === "rejected" || view.stage === "sending";
  const pieces = view.items.reduce((sum, item) => sum + item.quantity, 0);
  return (
    <Page>
      <button type="button" className="inline-flex w-fit items-center gap-1 text-sm font-medium text-primary-texto hover:underline" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" />
        Pedidos
      </button>
      <header className="flex min-w-0 flex-col gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">
            {view.number ? <>{view.number} <span className="text-lg font-normal text-muted-foreground">· {view.title}</span></> : view.title}
          </h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {[`Estoque de origem: ${view.stockName}`, detalheSemRepetirOSelo(view.detail), view.destination ? `para ${view.destination}` : ""].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="flex flex-col items-start gap-3">
          <StatusDoPedido stage={view.stage} overdue={view.overdue} />
          {view.canCancel ? <CancelOrder view={view} /> : null}
        </div>
      </header>

      {!closed ? (
        <section className="rounded-lg border border-border bg-card px-5 py-4">
          <Steps view={view} withDates />

        </section>
      ) : null}

      {view.stage !== "sending" ? <FreteDoPedido id={view.id} /> : null}

      {view.dueDetail || view.notes ? (
        <dl className="grid gap-3 rounded-lg border border-border bg-card px-5 py-4 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-6">
          {view.dueDetail ? <div><dt className="font-semibold">Para quando</dt><dd>{view.dueDetail}</dd></div> : null}
          {view.notes ? <div className="min-w-0"><dt className="font-semibold">Observações</dt><dd className="whitespace-pre-wrap break-words">{view.notes}</dd></div> : null}
        </dl>
      ) : null}

      {view.stage !== "sending" ? <ComprovantesDoPedido id={view.id} anteriores={proofs} /> : null}

      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-w-0 max-w-full rounded-lg border border-border bg-card px-5 py-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="font-semibold">Itens{view.items.length ? ` · ${integer.format(view.items.length)}` : ""}</h2>
            {pieces ? <span className="text-sm text-muted-foreground">{integer.format(pieces)} peças</span> : null}
          </div>
          {view.items.length ? (
            <>
            <ul className="flex flex-col divide-y divide-border/40 md:hidden">
              {view.items.map((item, index) => {
                const tamanho = tamanhoDoProduto({ codigo: item.code });
                const nome = nomeSemTamanho({ nome: item.name, codigo: item.code });
                return (
                  <li key={`${item.code}-${index}`} className="flex min-w-0 max-w-full items-start justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block font-semibold">
                        {nome}
                        {tamanho ? ` · ${variantLabel(tamanho)}` : ""}
                      </span>
                      <span className={cn("mt-0.5 block break-all font-mono text-xs", item.code ? "text-muted-foreground" : "font-sans text-warning-soft-foreground")}>
                        {item.code || "código a definir"}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-base font-semibold tabular-nums">{integer.format(item.quantity)}</span>
                  </li>
                );
              })}
            </ul>
            <table className="hidden w-full text-sm md:table">
              <thead>
                <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="py-1.5 pr-2 font-semibold">Código</th>
                  <th className="py-1.5 pr-2 font-semibold">Produto</th>
                  <th className="py-1.5 pr-2 font-semibold">Tamanho</th>
                  <th className="py-1.5 text-right font-semibold">Peças</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((item, index) => {
                  const tamanho = tamanhoDoProduto({ codigo: item.code });
                  return (
                    <tr key={`${item.code}-${index}`} className="border-b border-border/40 last:border-0">
                      <td className="py-2 pr-2 font-mono text-xs">
                        {item.code || <span className="font-sans text-warning-soft-foreground">código a definir</span>}
                      </td>
                      <td className="py-2 pr-2">{nomeSemTamanho({ nome: item.name, codigo: item.code })}</td>
                      <td className={cn("py-2 pr-2", tamanho ? "font-semibold" : "text-muted-foreground")}>
                        {tamanho ? variantLabel(tamanho) : "—"}
                      </td>
                      <td className="py-2 text-right tabular-nums">{integer.format(item.quantity)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{view.summary || "Itens não publicados para este pedido."}</p>
          )}
        </section>

        <section className="h-fit rounded-lg border border-border bg-card px-5 py-4">
          <h2 className="font-semibold">Atualizações da Dutelog</h2>
          {view.timeline.length ? (
            <ol className="mt-3 border-l-2 border-border/70 pl-4">
              {view.timeline.map((event, index) => (
                <li key={`${event.label}-${index}`} className="pb-3 last:pb-0">
                  <span className="block text-sm font-medium">{event.label}</span>
                  <span className="text-xs text-muted-foreground">{event.at}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Ainda sem atualizações.</p>
          )}
        </section>
      </div>
    </Page>
  );
}

function ComprovantesDoPedido({ id, anteriores }: { id: string; anteriores: PortalDocument[] }) {
  const { accessKey, loading, error, managed } = usePortalStock();
  const consulta = useQuery({
    queryKey: [...clientOrderDocumentsQueryKey, accessKey, id],
    enabled: Boolean(id && accessKey && !loading && !error),
    staleTime: 60_000,
    refetchInterval: managed ? 30_000 : false,
    queryFn: ({ signal }) => fetchJson<{ documents: Record<string, unknown>[] }>("/api/client/stock-data", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ view: "order_documents", request_id: id }),
    }),
  });
  if (loading || error) return null;
  if (accessKey && consulta.isError) {
    return <FalhaNaSecao mensagem="Não foi possível consultar o comprovante de entrega." tentando={consulta.isFetching} onTentar={() => void consulta.refetch()} />;
  }
  if (accessKey && consulta.isPending) {
    return <CarregandoNaRegiao rotulo="Consultando o comprovante de entrega…" onTentar={() => void consulta.refetch()} />;
  }
  const rows = accessKey ? portalDocuments(consulta.data?.documents ?? [], [], []) : anteriores;
  return rows.length ? (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Comprovante de entrega</h2>
      <DocumentList rows={rows} />
    </section>
  ) : null;
}
