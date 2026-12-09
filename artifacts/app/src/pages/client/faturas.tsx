import { useState, type ReactNode } from "react";
import { FileBarChart2, Sparkles } from "lucide-react";
import { PORTAL_INVOICE_LABEL } from "@workspace/dominio";
import { Link } from "wouter";

import { NfsDosServicos } from "@/components/portal/nfs-dos-servicos";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { PageHeader } from "@/components/ui/page-header";
import { Segmented } from "@/components/ui/segmented";
import { agentAskHref } from "@/lib/agent-chat";
import {
  billingInsights,
  closedInvoices,
  deliveriesByMonth,
  monthLabel,
  semNadaParaCobrar,
  shiftCompetencia,
  type ClosedInvoice,
} from "@/lib/billing-insights";
import { storagePalletLabel } from "@/lib/invoice-view";
import { useAgoraDoPortal } from "@/lib/portal/use-agora";
import { useAppUser } from "@/lib/auth";
import { hojeIso } from "@/lib/operacao/fila";
import { useOperationProfile } from "@/lib/operation-profile";
import { leiturasDoPortal } from "@/lib/operations";
import { useNfsDoCliente } from "@/lib/portal/use-servicos";
import { cn } from "@/lib/utils";

import { ClientDataBoundary, formatMoney, getInvoiceHistory, getOrders } from "./shared";
import { MonthlyBars, moneyShort } from "./billing-charts";

/**
 * Faturas do portal: quanto a operação na Dutelog custa, mês a mês, para
 * onde vai o dinheiro e as faturas fechadas. "Gerar relatório" abre o
 * extrato do período para salvar em PDF ou baixar em planilha. As NFs dos
 * serviços da Operação (parte 4.3b) vêm primeiro, quando há.
 */

const dateBr = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });

function shortDate(iso: string) {
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime()) ? dateBr.format(date) : "";
}

export function ClienteFaturas() {
  const now = useAgoraDoPortal();
  const [span, setSpan] = useState(6);
  const { user } = useAppUser();
  const { profile } = useOperationProfile();
  const comFaturas = profile ? leiturasDoPortal(profile.modules).faturas : false;
  const codigo = user?.publicMetadata.customer_code?.trim() || null;
  const leituraDasNfs = useNfsDoCliente(codigo, comFaturas);
  const { nfs } = leituraDasNfs;
  // As NFs que ainda não chegaram (carregamento v2, parte 13f): nunca "Nenhuma fatura fechada" antes de lê-las.
  const lendoNfs = comFaturas && Boolean(codigo) && nfs === null && !leituraDasNfs.erro;
  const nfsLidas = !comFaturas || !codigo || nfs !== null;
  const hoje = hojeIso(now);
  return (
    <ClientDataBoundary titulo="Faturas">
      {(overview) => {
        const invoices = closedInvoices(getInvoiceHistory(overview), now);
        const deliveries = deliveriesByMonth((overview.order_tracking ?? getOrders(overview)) as Record<string, unknown>[]);
        const insights = billingInsights(invoices, deliveries, span);
        const latest = insights.latest;
        const reportFrom = latest ? shiftCompetencia(latest.competencia, -2) : "";
        return (
          <main className="h-full min-h-0 w-full overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
            <div className="mx-auto flex w-full flex-col gap-4 pb-8">
              <PageHeader
                title="Faturas"
                description="Quanto a operação na Dutelog custa, mês a mês, e o que compõe cada fatura."
                actions={latest ? (
                  <>
                    <Segmented
                      aria-label="Período do gráfico"
                      value={String(span)}
                      onChange={(value) => setSpan(Number(value))}
                      options={[
                        { value: "6", label: "6 meses" },
                        { value: "12", label: "12 meses" },
                      ]}
                    />
                    <Button asChild>
                      <Link href={`/portal/faturas/relatorio?de=${reportFrom}&ate=${latest.competencia}`}>
                        <FileBarChart2 className="h-4 w-4" />
                        Gerar relatório
                      </Link>
                    </Button>
                  </>
                ) : null}
              />

              <NfsDosServicos nfs={nfs ?? []} hoje={hoje} />
              {leituraDasNfs.erro ? (
                // A falha das NFs nunca vira o vazio (necessidade 2): dita, com a nova tentativa.
                <FalhaAoVivo
                  leitura={leituraDasNfs}
                  mensagem="Não foi possível carregar as NFs dos serviços."
                  className="rounded-lg border border-destructive-soft-border bg-destructive-soft px-5 py-3"
                />
              ) : lendoNfs ? (
                <CarregandoNaRegiao rotulo="Carregando as NFs dos serviços…" continuaARota onTentar={leituraDasNfs.tentar} className="px-1" />
              ) : null}

              {!latest ? (
                nfsLidas && semNadaParaCobrar(insights, nfs?.length ?? 0) ? (
                  <p className="rounded-lg border border-dashed border-border bg-card px-5 py-8 text-sm text-muted-foreground">
                    Nenhuma fatura fechada ainda. Quando a Dutelog emitir a fatura do mês, ela aparece aqui com o detalhamento.
                  </p>
                ) : null
              ) : (
                <>
                  <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Tile label={`${monthLabel(latest.competencia, true)} · ${PORTAL_INVOICE_LABEL[latest.status]}`} value={formatMoney(latest.total)}>
                      {insights.change !== null ? (
                        <>
                          <span className={cn("font-semibold", insights.change > 0 ? "text-warning-soft-foreground" : "text-success-soft-foreground")}>
                            {insights.change > 0 ? "▲" : "▼"} {Math.abs(insights.change).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%
                          </span>{" "}
                          vs mês anterior
                        </>
                      ) : (
                        "primeira fatura do período"
                      )}
                    </Tile>
                    <Tile label="Média mensal" value={formatMoney(insights.average)}>
                      meses faturados nos últimos {span}
                    </Tile>
                    <Tile label={`Acumulado ${insights.year}`} value={formatMoney(insights.yearTotal)}>
                      {insights.yearCount} {insights.yearCount === 1 ? "fatura" : "faturas"} · {insights.yearPaid} {insights.yearPaid === 1 ? "paga" : "pagas"}
                    </Tile>
                    <Tile label={`Pedidos entregues · ${monthLabel(latest.competencia)}`} value={String(insights.deliveredLatest)}>
                      {insights.deliveredLatest ? `${formatMoney(latest.total / insights.deliveredLatest)} de fatura por entrega` : "nenhuma entrega no mês"}
                    </Tile>
                  </section>

                  <section className="grid gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                    <Card
                      title="Gasto por mês"
                      subtitle={
                        <>
                          Total de cada fatura fechada
                          {/* No celular o valor em cima da barra sai sem unidade ("10,8"). */}
                          {insights.months.length <= 8 ? <span className="sm:hidden"> · em R$ mil</span> : null}
                        </>
                      }
                    >
                      <MonthlyBars months={insights.months} highlight={latest.competencia} />
                    </Card>
                    <Card title={`Para onde vai o dinheiro · ${monthLabel(latest.competencia)}`} subtitle="Por serviço, do maior para o menor">
                      <ServiceBars invoice={latest} />
                      <div className="mt-4 flex flex-wrap gap-2">
                        {[
                          insights.change !== null
                            ? `Por que a fatura de ${monthLabel(latest.competencia, true)} ${insights.change >= 0 ? "subiu" : "caiu"} em relação ao mês anterior?`
                            : `O que compõe a fatura de ${monthLabel(latest.competencia, true)}?`,
                          "Como posso reduzir o custo de armazenagem?",
                        ].map((question) => (
                          <Link
                            key={question}
                            href={agentAskHref(question)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-agent-border bg-agent-soft px-3 py-1.5 text-xs font-medium text-agent hover:bg-agent-soft-hover"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            {question}
                          </Link>
                        ))}
                      </div>
                    </Card>
                  </section>

                  <Card title="Faturas">
                    <ul className="flex flex-col gap-3 md:hidden">
                      {invoices.map((invoice) => (
                        <li key={invoice.competencia} className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3">
                          <div className="flex items-start justify-between gap-3">
                            <span className="font-semibold">{monthLabel(invoice.competencia, true)}</span>
                            <span className="tabular-nums">{formatMoney(invoice.total)}</span>
                          </div>
                          <span className="text-sm text-muted-foreground">Emitida {shortDate(invoice.issuedAt) || "—"}</span>
                          <span className={cn(
                            "w-fit rounded-full px-2.5 py-0.5 text-xs font-semibold",
                            invoice.status === "paga" && "bg-success-soft text-success-soft-foreground",
                            invoice.status === "vencida" && "bg-destructive-soft text-destructive-soft-foreground",
                            invoice.status === "a_pagar" && "bg-warning-soft text-warning-soft-foreground",
                          )}>
                            {PORTAL_INVOICE_LABEL[invoice.status]}{invoice.status === "paga" && invoice.paidAt ? ` em ${shortDate(invoice.paidAt)}` : ""}
                          </span>
                          <Link href={`/portal/faturas/fatura?competencia=${invoice.competencia}`} className="inline-flex min-h-11 items-center text-sm font-medium text-primary-texto hover:underline">
                            Ver fatura
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full min-w-[560px] text-sm">
                        <thead>
                          <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wider text-muted-foreground">
                            <th className="py-2 pr-2 font-semibold">Competência</th>
                            <th className="py-2 pr-2 font-semibold">Emitida</th>
                            <th className="py-2 pr-2 text-right font-semibold">Valor</th>
                            <th className="py-2 pl-4 pr-2 font-semibold">Situação</th>
                            <th className="py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {invoices.map((invoice) => (
                            <tr key={invoice.competencia} className="border-b border-border/40 last:border-0">
                              <td className="py-2.5 pr-2 font-semibold">{monthLabel(invoice.competencia, true)}</td>
                              <td className="py-2.5 pr-2 text-muted-foreground">{shortDate(invoice.issuedAt) || "—"}</td>
                              <td className="py-2.5 pr-2 text-right tabular-nums">{formatMoney(invoice.total)}</td>
                              <td className="py-2.5 pl-4 pr-2">
                                <span className={cn(
                                  "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                                  invoice.status === "paga" && "bg-success-soft text-success-soft-foreground",
                                  invoice.status === "vencida" && "bg-destructive-soft text-destructive-soft-foreground",
                                  invoice.status === "a_pagar" && "bg-warning-soft text-warning-soft-foreground",
                                )}>
                                  {PORTAL_INVOICE_LABEL[invoice.status]}{invoice.status === "paga" && invoice.paidAt ? ` em ${shortDate(invoice.paidAt)}` : ""}
                                </span>
                              </td>
                              <td className="py-2.5 text-right">
                                <Link href={`/portal/faturas/fatura?competencia=${invoice.competencia}`} className="text-sm font-medium text-primary-texto hover:underline">
                                  Ver fatura
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </>
              )}
            </div>
          </main>
        );
      }}
    </ClientDataBoundary>
  );
}

function Tile({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{children}</div>
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-border bg-card px-5 py-4">
      <h2 className="font-semibold">{title}</h2>
      {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

function ServiceBars({ invoice }: { invoice: ClosedInvoice }) {
  const services = [...invoice.services].sort((left, right) => right.total - left.total);
  const max = services[0]?.total || 1;
  const total = services.reduce((sum, service) => sum + service.total, 0) || 1;
  return (
    <ul className="flex flex-col gap-2.5">
      {services.map((service) => (
        <li key={service.key} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)_auto_2.5rem] items-center gap-3 text-sm">
          <span className="truncate" title={service.label}>{service.label}</span>
          <span className="h-2 rounded-full bg-muted">
            <span className="block h-2 rounded-full bg-chart-bar" style={{ width: `${Math.max(2, (service.total / max) * 100)}%` }} />
          </span>
          <span className="text-right tabular-nums">{moneyShort(service.total)}</span>
          <span className="text-right text-xs tabular-nums text-muted-foreground">{Math.round((service.total / total) * 100)}%</span>
          {invoice.pallets?.group === service.key && (
            <span className="col-span-full text-xs text-muted-foreground">{storagePalletLabel(invoice.pallets)}</span>
          )}
        </li>
      ))}
      {invoice.pallets && !services.some((service) => service.key === invoice.pallets?.group) && (
        <li className="text-xs text-muted-foreground">Armazenagem · {storagePalletLabel(invoice.pallets)}</li>
      )}
    </ul>
  );
}
