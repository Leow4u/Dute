import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  PackageCheck,
  RefreshCw,
  Store,
  Warehouse,
} from "lucide-react";
import { Link, Redirect, useLocation, useSearch } from "wouter";
import { RecebimentoLocal } from "@/components/estoque-local/recebimento-local";
import {
  filtrarItens,
  ItemDoDeposito,
} from "@/components/estoque-local/item-do-deposito";
import {
  ItensDaOperacao,
  type OperationKind,
} from "@/components/estoque-local/itens-da-operacao";
import { Badge } from "@/components/ui/badge";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAppUser } from "@/lib/auth";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";
import { ehFaltaDeConexao } from "@/lib/conexao";
import {
  getLocalDepot,
  getLocalShopBalances,
  issuedSinceSnapshot,
  localDepotKey,
  quantityInShop,
  shopQuantities,
  suggestedIssue,
  suggestedReplenishment,
  type DepotLine,
  type DepotQuantity,
  type LocalDepot,
  type LocalDepotItem,
  type LocalReplenishment,
  type LocalShopBalances,
} from "@/lib/portal/deposito-local";
import { usePortalStock, type PortalStock } from "@/lib/portal/stock-context";
import {
  ClientModuleError,
  ClientModuleLoading,
  ClientModuleShell,
  EmptyModuleState,
} from "./shared";

const pages = {
  balances: { title: "Saldos por local", icon: Warehouse },
  requests: { title: "Reposição de estoque", icon: Boxes },
  receipts: { title: "Recebimentos locais", icon: PackageCheck },
  shop: { title: "Saldo da loja física", icon: Store },
};
type Page = keyof typeof pages;
const receiptsPath = "/portal/recebimentos-locais";
const requestsPath = "/portal/reposicoes";
const statuses: Record<LocalReplenishment["status"], string> = {
  pending: "Aguardando aprovação da Dutelog",
  approved: "Em separação",
  rejected: "Recusada",
  cancelled: "Cancelada",
  shipped: "Em trânsito",
  received: "Recebida",
};
const dateFormat = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Sao_Paulo",
});
function when(value?: string | null) {
  return value && Number.isFinite(Date.parse(value))
    ? dateFormat.format(new Date(value))
    : "—";
}

export function ClienteSaldosPorLocal() {
  return <DepotPage page="balances" />;
}
export function ClienteReposicoes() {
  return <DepotPage page="requests" />;
}
export function ClienteRecebimentosLocais() {
  return <DepotPage page="receipts" />;
}
export function ClienteSaldoDaLoja() {
  return <DepotPage page="shop" />;
}

function Frame({
  page,
  stock,
  actions,
  children,
}: {
  page: Page;
  stock?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <ClientModuleShell
      overview={{}}
      title={pages[page].title}
      description={stock ? `Estoque · ${stock}` : undefined}
      icon={pages[page].icon}
      headerAction={actions}
    >
      {children}
    </ClientModuleShell>
  );
}
function DepotPage({ page }: { page: Page }) {
  const { user } = useAppUser();
  const access = usePortalStock();
  const customer =
    user?.publicMetadata.role === "cliente"
      ? String(user.publicMetadata.customer_code || "")
      : "";
  if (access.loading) return <ClientModuleLoading titulo={pages[page].title} />;
  if (access.error)
    return (
      <ClientModuleError
        semConexao={ehFaltaDeConexao(access.error)}
        tentando={false}
        onTentar={access.retry}
      />
    );
  if (
    !customer ||
    !user?.uid ||
    !access.stock ||
    !access.stocks.some((item) => item.id === access.stock?.id)
  ) {
    return (
      <Frame page={page}>
        <EmptyModuleState
          title="Nenhum estoque liberado"
          description="Fale com o responsável pelo seu acesso."
        />
      </Frame>
    );
  }
  if (!access.stock.localDepotEnabled) return <Redirect to="/portal/estoque" replace />;
  return (
    <ActiveDepot
      key={JSON.stringify([
        user.uid,
        customer,
        access.stock.id,
        access.accessKey,
        page,
      ])}
      page={page}
      uid={user.uid}
      customer={customer}
      stock={access.stock}
      grants={access.accessKey ?? ""}
    />
  );
}
type Context = {
  uid: string;
  customer: string;
  stock: PortalStock;
  grants: string;
};
function ActiveDepot({ page, ...context }: Context & { page: Page }) {
  const { uid, customer, stock, grants } = context;
  const key = [...localDepotKey(customer, stock.id), uid, grants];
  const depot = useQuery({
    queryKey: key,
    queryFn: () => getLocalDepot(customer, stock.id),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 5_000,
  });
  if (depot.isError)
    return (
      <ClientModuleError
        semConexao={ehFaltaDeConexao(depot.error)}
        tentando={depot.isFetching}
        onTentar={() => void depot.refetch()}
      />
    );
  if (!depot.data)
    return <ClientModuleLoading titulo={pages[page].title} chaves={[key]} />;
  if (!depot.data.enabled || depot.data.stock_id !== stock.id)
    return (
      <Frame page={page} stock={stock.name}>
        <EmptyModuleState
          title="Depósito local indisponível"
          description="Consulte os itens pelo menu Estoque."
        />
      </Frame>
    );
  return <DepotContent {...context} page={page} depot={depot.data} />;
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </Card>
  );
}
function Lines({
  lines,
  items,
}: {
  lines: DepotLine[];
  items: Map<string, LocalDepotItem>;
}) {
  return (
    <ul className="divide-y">
      {lines.map((line) => (
        <li
          key={line.sku_code}
          className="flex items-center justify-between gap-3 py-2"
        >
          <ItemDoDeposito item={items.get(line.sku_code) ?? line} />
          <strong className="shrink-0 tabular-nums">{line.quantity} un.</strong>
        </li>
      ))}
    </ul>
  );
}
function CatalogTable({
  title,
  items,
  head,
  values,
}: {
  title: string;
  items: LocalDepotItem[];
  head: string[];
  values: (item: LocalDepotItem) => ReactNode[];
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(30);
  const shown = filtrarItens(items, search);
  return (
    <div className="space-y-3">
      <Input
        aria-label="Buscar item por nome, código ou variação"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setLimit(30);
        }}
        placeholder="Buscar por nome, código ou variação"
      />
      <Table aria-label={title} className="tabela-registros">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Item</TableHead>
            {head.map((label) => (
              <TableHead scope="col" key={label} className="text-right">
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.slice(0, limit).map((item) => (
            <TableRow key={item.sku_code}>
              <TableCell data-destaque="titulo" className="min-w-44">
                <ItemDoDeposito item={item} />
              </TableCell>
              {values(item).map((value, i) => (
                <TableCell data-rotulo={head[i]} data-destaque={head[i] === "Pedir" ? "resumo" : undefined} className="text-right tabular-nums" key={head[i]}>
                  {value}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!shown.length && (
        <p className="text-sm text-muted-foreground">
          {search
            ? "Nenhum item encontrado para essa busca."
            : "Nenhum item cadastrado neste estoque."}
        </p>
      )}
      {shown.length > limit && (
        <Button variant="outline" onClick={() => setLimit((n) => n + 30)}>
          Mostrar mais itens
        </Button>
      )}
    </div>
  );
}

function ShopStatus({
  snapshot,
  error,
  pending,
  onRetry,
}: {
  snapshot?: LocalShopBalances;
  error: boolean;
  pending: boolean;
  onRetry: () => Promise<void>;
}) {
  if (pending && !snapshot)
    return (
      <CarregandoNaRegiao rotulo="Consultando o saldo no Bling…" onTentar={onRetry} />
    );
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Não foi possível consultar o saldo da loja.
      </p>
    );
  if (snapshot?.status === "not_configured")
    return (
      <p className="text-sm text-muted-foreground">
        A consulta ao depósito da loja no Bling ainda não está configurada.
      </p>
    );
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      {snapshot?.status === "refreshing" && (
        <CarregandoNaRegiao rotulo="Atualizando a consulta ao Bling…" onTentar={onRetry} />
      )}
      {snapshot?.status === "unavailable" && (
        <p>
          O Bling está indisponível.
          {snapshot.last_read_at
            ? " Os valores abaixo são da última leitura disponível."
            : " Ainda não há uma leitura disponível."}
        </p>
      )}
      {snapshot?.last_read_at && (
        <p>Última leitura no Bling em {when(snapshot.last_read_at)}.</p>
      )}
    </div>
  );
}
type Draft = { kind: OperationKind; initial: DepotQuantity[] };
function DepotContent({
  page,
  depot,
  ...context
}: Context & { page: Page; depot: LocalDepot }) {
  const { customer, stock, uid, grants } = context;
  const [draft, setDraft] = useState<Draft | null>(null);
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();
  const params = new URLSearchParams(useSearch());
  const requestId =
    page === "receipts" || page === "requests" ? params.get("receber") : null;
  const hasShop = depot.has_shop_mirror === true;
  const shopEnabled = hasShop && (page === "shop" || page === "balances");
  const shopStockId = depot.shop_stock_id ?? stock.id;
  const shopKey = ["local-shop-balances", customer, shopStockId, uid, grants];
  const shop = useQuery({
    queryKey: shopKey,
    queryFn: () => getLocalShopBalances(customer, shopStockId),
    enabled: shopEnabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data?.status === "refreshing" ? 5_000 : false,
  });
  const snapshot = shopEnabled && !shop.isError ? shop.data : undefined;
  const regionShowsWait = shop.isPending || snapshot?.status === "refreshing";
  const hasRead =
    !!snapshot?.last_read_at &&
    Number.isFinite(Date.parse(snapshot.last_read_at));
  const balances = shopQuantities(hasRead ? snapshot : undefined);
  const index = new Map(depot.items.map((item) => [item.sku_code, item]));
  const local = depot.can_operate;
  if (draft && local)
    return (
      <Frame page={page} stock={stock.name}>
        <ItensDaOperacao
          kind={draft.kind}
          initial={draft.initial}
          catalog={depot.items}
          uid={uid}
          customer={customer}
          stockId={stock.id}
          onClose={() => setDraft(null)}
        />
      </Frame>
    );
  if (requestId) {
    const request = depot.replenishments.find(
      (row) =>
        row.id === requestId &&
        (row.status === "shipped" || row.status === "received"),
    );
    const back = () =>
      navigate(
        page === "requests" || params.get("origem") === "reposicoes"
          ? requestsPath
          : receiptsPath,
      );
    return (
      <Frame page={page} stock={stock.name}>
        {request ? (
          <RecebimentoLocal
            customerCode={customer}
            stockId={stock.id}
            replenishmentId={request.id}
            readOnly={!local || request.status === "received"}
            onClose={back}
            onUpdate={() => {
              void queryClient.invalidateQueries({
                queryKey: localDepotKey(customer, stock.id),
              });
            }}
          />
        ) : (
          <Section title="Recebimento indisponível">
            <p>
              Esta reposição não está disponível para conferência neste estoque.
            </p>
            <Button variant="outline" onClick={back}>
              <ArrowLeft />
              Voltar à lista
            </Button>
          </Section>
        )}
      </Frame>
    );
  }
  const status = (
    <ShopStatus
      snapshot={snapshot}
      pending={shop.isPending}
      error={shop.isError}
      onRetry={() => relerDoZero(queryClient, [shopKey])}
    />
  );
  if (page === "shop" && !hasShop)
    return (
      <Frame page={page} stock={stock.name}>
        <EmptyModuleState
          title="Consulta da loja indisponível"
          description="Este estoque não possui um depósito da loja vinculado ao Bling."
        />
      </Frame>
    );
  if (page === "shop") {
    return (
      <Frame
        page={page}
        stock={stock.name}
        actions={
          <BotaoDeAcao
            variant="outline"
            estado={shop.isFetching && !regionShowsWait ? "andamento" : "repouso"}
            bloqueado={shop.isFetching && regionShowsWait}
            icone={<RefreshCw />}
            rotulo="Atualizar consulta"
            andamento="Atualizando a consulta…"
            onClick={() => void shop.refetch()}
          />
        }
      >
        <Section title="Depósito da loja no Bling">
          {status}
          {hasRead && (
            <CatalogTable
              title="Saldo da loja no Bling"
              items={depot.items}
              head={["Saldo no Bling"]}
              values={(item) => [
                quantityInShop(item, balances) ?? "Sem leitura",
              ]}
            />
          )}
        </Section>
      </Frame>
    );
  }
  if (page === "balances") {
    const showCentral = depot.items.some((item) => item.central_available != null);
    const sent = issuedSinceSnapshot(depot.issues, snapshot?.last_read_at);
    const toShop = depot.items
      .map((item) => ({
        sku_code: item.sku_code,
        quantity: suggestedIssue(
          item,
          quantityInShop(item, balances),
          sent.get(item.sku_code) ?? 0,
        ),
      }))
      .filter((line) => line.quantity > 0);
    return (
      <Frame page={page} stock={stock.name}>
        <Section
          title="Saldos por item"
          action={
            hasShop && (
              <Button asChild variant="outline" size="sm">
                <Link href="/portal/estoque/loja">
                  <Store />
                  Consultar loja no Bling
                </Link>
              </Button>
            )
          }
        >
          <CatalogTable
            title="Saldos por item"
            items={depot.items}
            head={[
              ...(showCentral ? ["Central disponível"] : []),
              "Depósito local",
              "Em trânsito",
              ...(hasShop ? ["Loja · Bling"] : []),
            ]}
            values={(item) => [
              ...(showCentral ? [item.central_available ?? "—"] : []),
              item.local_on_hand,
              item.in_transit_qty,
              ...(hasShop
                ? [quantityInShop(item, balances) ?? "Sem leitura"]
                : []),
            ]}
          />
          {hasShop && status}
        </Section>
        <Section
          title="Entrega à loja"
          action={
            local ? (
              <Button
                onClick={() => setDraft({ kind: "issue", initial: toShop })}
              >
                Registrar saída para a loja
              </Button>
            ) : undefined
          }
        >
          {toShop.length ? (
            <>
              <p className="text-sm text-muted-foreground">
                Sugestão pelas quantidades mínimas e alvos da loja, limitada ao
                saldo local. As saídas desde a última leitura já estão
                descontadas.
              </p>
              <Lines lines={toShop} items={index} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {hasShop &&
                (hasRead
                  ? "Nenhuma quantidade sugerida para entrega à loja."
                  : "A sugestão precisa de uma leitura da loja.")}{" "}
              {local
                ? "Você pode registrar uma entrega manual."
                : "As entregas registradas pelo operador aparecem no histórico."}
            </p>
          )}
          {depot.issues.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">
                Histórico de saídas locais ({depot.issues.length})
              </summary>
              <ul className="divide-y">
                {depot.issues.map((issue) => (
                  <li className="py-3" key={issue.id}>
                    <span className="text-sm">
                      Entrega à loja · {when(issue.created_at)}
                    </span>
                    <Lines lines={issue.items} items={index} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Section>
      </Frame>
    );
  }
  const receiptsOnly = page === "receipts";
  const list = depot.replenishments.filter(
    (row) =>
      !receiptsOnly || row.status === "shipped" || row.status === "received",
  );
  const suggestions = depot.items.filter(
    (item) => suggestedReplenishment(item) > 0,
  );
  return (
    <Frame
      page={page}
      stock={stock.name}
      actions={
        !receiptsOnly && local ? (
          <Button
            variant="outline"
            onClick={() => setDraft({ kind: "manual", initial: [] })}
          >
            Solicitar reposição manual
          </Button>
        ) : undefined
      }
    >
      {!receiptsOnly && (
        <Section
          title="Sugestão de reposição"
          action={
            local && suggestions.length ? (
              <Button
                onClick={() =>
                  setDraft({
                    kind: "suggested",
                    initial: suggestions.map((item) => ({
                      sku_code: item.sku_code,
                      quantity: suggestedReplenishment(item),
                    })),
                  })
                }
              >
                Revisar sugestão
              </Button>
            ) : undefined
          }
        >
          <p className="text-sm text-muted-foreground">
            Quando o saldo local, os pedidos aguardando expedição e as peças em
            trânsito ficam abaixo do mínimo, a sugestão completa o alvo.
          </p>
          {suggestions.length ? (
            <CatalogTable
              title="Sugestões de reposição"
              items={suggestions}
              head={[
                "Local",
                "A expedir",
                "Em trânsito",
                "Mínimo",
                "Alvo",
                "Pedir",
              ]}
              values={(item) => [
                item.local_on_hand,
                item.awaiting_qty,
                item.in_transit_qty,
                item.minimum_stock,
                item.target_stock,
                suggestedReplenishment(item),
              ]}
            />
          ) : (
            <p className="text-sm">
              {depot.items.some(
                (item) =>
                  item.minimum_stock != null && item.target_stock != null,
              )
                ? "Os itens com mínimo e alvo definidos estão cobertos."
                : "Ainda não há mínimo e alvo definidos para sugerir uma reposição."}
            </p>
          )}
        </Section>
      )}
      <Section
        title={
          receiptsOnly ? "Entregas ao depósito local" : "Acompanhar reposições"
        }
      >
        {!list.length ? (
          <p className="text-sm text-muted-foreground">
            {receiptsOnly
              ? "Nenhuma reposição expedida para este depósito."
              : "Nenhuma reposição solicitada para este depósito."}
          </p>
        ) : (
          <ul className="divide-y">
            {list.map((row) => {
              const receipt = depot.receipts.find(
                (r) =>
                  r.id === row.receipt_id ||
                  (row.order_number && r.order_number === row.order_number),
              );
              return (
                <li
                  key={row.id}
                  className="space-y-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>
                        {row.order_number || row.request_number || "Reposição"}
                      </strong>
                      <div className="text-xs text-muted-foreground">
                        {row.source === "suggested"
                          ? "Sugestão aprovada"
                          : "Solicitação manual"}{" "}
                        · {when(row.created_at)}
                      </div>
                    </div>
                    <Badge variant="outline">{statuses[row.status]}</Badge>
                  </div>
                  {receipt && (
                    <p className="text-sm text-muted-foreground">
                      {receipt.checked_count} de {receipt.boxes_count} volumes
                      conferidos
                    </p>
                  )}
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      Itens da reposição ({row.items.length})
                    </summary>
                    <Lines lines={row.items} items={index} />
                  </details>
                  {(row.status === "shipped" || row.status === "received") && (
                    <Button
                      asChild
                      size="sm"
                      variant={
                        row.status === "received" || !local
                          ? "outline"
                          : "default"
                      }
                    >
                      <Link
                        href={`${receiptsPath}?receber=${encodeURIComponent(row.id)}${receiptsOnly ? "" : "&origem=reposicoes"}`}
                      >
                        {local && row.status === "shipped"
                          ? "Conferir volumes"
                          : "Ver conferência"}
                        <ArrowRight />
                      </Link>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </Frame>
  );
}
