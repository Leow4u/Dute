import { PORTAL_ORDER_LABEL } from "@workspace/dominio";
import { useMemo } from "react";

import { AgentScreen } from "@/components/agent/agent-screen";
import { AGENT_PATH, daySuggestions, type Suggestion } from "@/lib/agent-chat";
import { CLIENTE_DO_WMS, clienteDoEstoque, clienteDoNucleo } from "@/lib/agente/cliente";
import { ProvedorDoAgente } from "@/lib/agente/contexto";
import { abreAgenteDoNucleo } from "@/lib/agente/navegacao";
import { useAgoraDoPortal } from "@/lib/portal/use-agora";
import { ehFaltaDeConexao } from "@/lib/conexao";
import { useAppUser } from "@/lib/auth";
import { invoiceLines } from "@/lib/client-home";
import { splitOrders } from "@/lib/orders";

import { usePortalStock } from "@/lib/portal/stock-context";

import { ClientDataBoundary, ClientModuleLoading, ClientModuleError, getInventoryItems, getInvoiceHistory, getOrders, getRequests, toNumber, type ClientOverview } from "./shared";

/**
 * Agent Dute no portal: a tela única do agente, com sugestões do dia da conta.
 * Onde o agente do núcleo está liberado (parte 5.5j), a conversa é com ele,
 * na Armazenagem e no cliente da conta; o servidor confere de novo.
 */

function suggestionsFor(overview: ClientOverview, now: Date): Suggestion[] {
  const requests = (overview.request_history ?? getRequests(overview)) as Record<string, unknown>[];
  const tracking = (overview.order_tracking ?? getOrders(overview)) as Record<string, unknown>[];
  const active = splitOrders(requests, tracking, now).active.find((order) => order.stage !== "sending");
  const belowMinimum = (getInventoryItems(overview) as Record<string, unknown>[]).filter((item) => {
    const minimum = item.estoque_minimo;
    if (typeof minimum !== "number" || !Number.isFinite(minimum)) return false;
    const available = toNumber(item.qty_available ?? item.available ?? item.qty_on_hand);
    return available > 0 && available <= minimum;
  }).length;
  const lastIssued = invoiceLines(getInvoiceHistory(overview), now).find(
    (line) => line.amount !== undefined,
  );
  return daySuggestions(
    {
      activeOrder: active ? { title: active.number, stage: PORTAL_ORDER_LABEL[active.stage], overdue: active.overdue } : null,
      belowMinimum,
      lastInvoice: lastIssued ? { label: lastIssued.label, detail: lastIssued.detail } : null,
    },
    now,
  );
}

export function ClienteAssistente() {
  const { managed, loading, error, stock, retry } = usePortalStock();
  if (loading) return <ClientModuleLoading titulo="Agent Dute" />;
  if (error) return <ClientModuleError semConexao={ehFaltaDeConexao(error)} tentando={loading} onTentar={retry} />;
  if (managed && !stock) return (
    <main className="p-6">
      <h1 className="text-2xl font-semibold">Agent Dute</h1>
      <p className="mt-2 text-sm text-muted-foreground">Nenhum estoque liberado. Fale com o responsável pelo seu acesso.</p>
    </main>
  );
  return <ClientDataBoundary stockId={managed ? stock?.id : undefined}>{(overview) => <ClientAgent overview={overview} />}</ClientDataBoundary>;
}

function ClientAgent({ overview }: { overview: ClientOverview }) {
  const now = useAgoraDoPortal();
  const suggestions = useMemo(() => suggestionsFor(overview, now), [overview, now]);
  const { user } = useAppUser();
  const customerCode = user?.publicMetadata.customer_code?.trim() ?? "";
  const { managed, stock, accessKey } = usePortalStock();
  const agente = useMemo(() => {
    if (managed && stock && accessKey) return clienteDoEstoque(stock.id, accessKey);
    return customerCode && abreAgenteDoNucleo(user?.publicMetadata.role) ? clienteDoNucleo("wms", customerCode) : CLIENTE_DO_WMS;
  }, [managed, stock?.id, accessKey, customerCode, user?.publicMetadata.role]);
  const tela = (
    <AgentScreen
      key={JSON.stringify(agente.chave)}
      basePath={AGENT_PATH}
      stockId={managed ? stock?.id : undefined}
      suggestions={suggestions}
      intro={managed && stock ? `Consulte o estoque ${stock.name}, seus pedidos e entregas.` : "Eu consulto o estoque, os pedidos, as entregas e as faturas na Dutelog, em tempo real."}
      placeholder="Pergunte sobre estoque, pedidos, entregas ou faturas…"
    />
  );
  return <ProvedorDoAgente cliente={agente}>{tela}</ProvedorDoAgente>;
}
