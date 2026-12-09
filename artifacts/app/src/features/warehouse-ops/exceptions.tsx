/** Exception and return workspaces for warehouse ops. */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  MessageSquareWarning,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { Esqueleto } from "@/components/ui/esqueleto";
import { BotaoAtualizar, LinhaDeEstado } from "@/components/ui/linha-de-estado";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAtualizarLista } from "@/lib/carregando/use-atualizar-lista";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  type AlertSeverity,
  type AnyRecord,
  coerceText,
  fetchJson,
  formatCurrency,
  formatDate,
  formatNumber,
  formatUnits,
  getErrorMessage,
} from "@/lib/warehouse-ops/model";
import {
  type OperationalException,
  type ProductLookupItem,
  productLookupFromRecord,
} from "@/features/warehouse-ops/shared";
import {
  type ReceiptDraftLine,
  emptyReceiptLine,
  findExistingProduct,
  mergeProductLookup,
  normalizeApiRows,
  normalizeProductKey,
} from "@/features/warehouse-ops/receiving";
import { CatalogoIndisponivel, CatalogoVerificando, ProductIdentityCard, useFalhaDoCatalogo } from "./product-identity";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { relogioDaEspera } from "@/lib/carregando/tempo";
import { desfechoDoErro, useAcaoNaLinha, type MotivoNaLinha } from "@/lib/carregando/use-acao-na-linha";
import { avisoDoErroDaEscrita, useTentativaDaEscrita } from "@/lib/carregando/tentativa-da-escrita";
import { useEspera } from "@/lib/carregando/use-espera";
import { humanApiError } from "@/lib/permissions";
import { SaiComOFoco } from "@/lib/carregando/use-foco-que-segue";
import { LEGACY_CUSTOMER_CODE, recordCustomerCode } from "@/lib/active-customer";
import { StockSelect } from "@/components/estoques/stock-select";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { fetchWarehouseRows } from "@/lib/warehouse-rows";
import { useCustomerStocks } from "@/lib/wms/customer-stocks";
import { ORIGINAL_STOCK_ID, rowsInStock } from "@/lib/wms/stock-scope";

export type ReturnReceiptResult = {
  ok?: boolean;
  return_id?: string;
  return_item_ids?: string[];
  qty_total?: number;
};

export type CreatedReturnLine = {
  itemId: string;
  returnId: string;
  skuCode: string;
  clientCode: string;
  productName: string;
  quantity: number;
  unitCost: number;
  status: "pending_disposition" | "disposition_set";
  disposition?: string;
  source?: string;
  reference?: string;
  receivedAt?: string;
};

export type ReturnDispositionDraft = {
  disposition: "available" | "damaged" | "quarantine" | "discard";
  location: string;
  notes: string;
};

/** O nome de cada disposição na tela: o valor gravado fica em inglês, e a tela diz em português. */
const ROTULO_DA_DISPOSICAO: Record<ReturnDispositionDraft["disposition"], string> = {
  available: "Volta para disponível",
  quarantine: "Quarentena",
  damaged: "Avaria",
  discard: "Descarte",
};

function rotuloDaDisposicao(valor: string | undefined): string {
  return (valor && ROTULO_DA_DISPOSICAO[valor as ReturnDispositionDraft["disposition"]]) || valor || "";
}

/**
 * O apoio da linha da disposição (carregamento v2, momento 4): aos 3 s, o
 * objeto ("Registrando a disposição de Polo…"); aos 10 s, a demora com o
 * relógio; sem resposta aos 70 s, que o servidor não confirmou; depois da
 * recusa, o motivo, até a próxima ação na linha. O leitor de tela ouve a
 * entrada na espera, a demora e a desistência pelo Anunciador; o resultado, o
 * toast diz. Não é região viva.
 */
function ApoioDaDisposicao({
  andando,
  semResposta,
  motivo,
  produto,
}: {
  andando: boolean;
  semResposta: boolean;
  motivo: MotivoNaLinha | null;
  produto: string;
}) {
  const espera = useEspera(andando);
  const anunciar = useAnuncio();
  const marco = andando && espera.visivel ? (espera.fase === "demorando" ? "demorando" : "espera") : semResposta ? "sem-resposta" : null;
  useEffect(() => {
    if (marco === "espera") return anunciar("Registrando a disposição");
    if (marco === "demorando") return anunciar("Demorando mais que o normal");
    if (marco === "sem-resposta") return anunciar("Sem confirmação do servidor");
    return undefined;
  }, [marco, anunciar]);
  if (andando && espera.fase === "demorando") {
    return (
      <p className="text-sm font-bold text-amber-soft-foreground">
        <Clock3 className="mr-1.5 inline size-3.5 align-middle" aria-hidden="true" />
        <span>Demorando mais que o normal</span>
        {" · "}
        <span className="tabular-nums">{relogioDaEspera(espera.decorridoMs)}</span>
      </p>
    );
  }
  if (andando && espera.fase === "com-objeto") {
    return <p className="text-sm font-bold text-foreground">Registrando a disposição de {produto}…</p>;
  }
  if (semResposta) return <p className="text-sm font-bold text-amber-soft-foreground">Sem confirmação do servidor.</p>;
  if (motivo) return <p className="text-sm font-bold text-destructive">{humanApiError(motivo.erro, "Tente novamente em instantes.")}</p>;
  return null;
}

function apiDateText(value: unknown) {
  if (typeof value === "string") return value;
  if (
    value &&
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (
    value &&
    typeof value === "object" &&
    "seconds" in value &&
    typeof (value as { seconds: number }).seconds === "number"
  ) {
    return new Date(
      (value as { seconds: number }).seconds * 1000,
    ).toISOString();
  }
  return undefined;
}

function exceptionFromRecord(record: AnyRecord): OperationalException {
  const severity = coerceText(record.severity) as AlertSeverity;
  return {
    id: coerceText(record.id, record._docId),
    taskUid: coerceText(record.task_uid),
    taskType: coerceText(record.task_type),
    taskId: coerceText(record.task_id),
    reference: coerceText(record.reference, record.order_number, record.receipt_id),
    note: coerceText(record.note, record.description, "Exceção operacional"),
    severity: ["info", "attention", "critical"].includes(severity)
      ? severity
      : "attention",
    status: coerceText(record.status, "open"),
    customerCode: recordCustomerCode(record),
    createdAt: apiDateText(record.created_at),
    resolvedAt: apiDateText(record.resolved_at),
    resolution: coerceText(record.resolution) || undefined,
  };
}

function severityLabel(severity: AlertSeverity) {
  if (severity === "critical") return "crítica";
  if (severity === "attention") return "atenção";
  return "informativa";
}

function taskTypeLabel(type: string) {
  const labels: Record<string, string> = {
    receiving: "Recebimento",
    putaway: "Guarda",
    picking: "Picking",
    packing: "Packing",
    shipping: "Expedição",
  };
  return labels[type] ?? (type || "WMS");
}

/** A linha de estado sob o título: o foco vai a ela quando o aviso da falha sai com ele. */
const ID_DA_LINHA = "excecoes-linha-de-estado";

export function ExceptionWorkspace() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [selectedExceptionId, setSelectedExceptionId] = useState<string>();
  const [resolutionText, setResolutionText] = useState("");
  const [resolutionAction, setResolutionAction] = useState<"resolve" | "cancel">(
    "resolve",
  );

  const exceptionsQuery = useQuery({
    queryKey: ["warehouse-exceptions"],
    staleTime: 15_000,
    queryFn: async () => {
      const payload = await fetchJson<unknown>("/api/quality-exceptions?limit=500");
      return normalizeApiRows(payload)
        .map(exceptionFromRecord)
        .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    },
  });

  // A leitura que falhou sem nada lido fica na tela enquanto tenta de novo, e nunca vira "Sem exceções abertas"; antes
  // de ler, nem "0 aberta(s)" nem "Nada selecionado": o selo fica no lugar, com o bloco no lugar do número
  // (carregamento v2, parte 13b; momento 2). O Atualizar é o das listas (o ícone que vira a caixa, 44 × 44 no
  // celular), e só mostra a espera quando a pessoa toca nele: a releitura automática não o gira nem o desabilita
  // (momento 7). A releitura que falha com a lista lida fica na linha de estado sob o título ("Não consegui atualizar
  // · lista de 10:42"), e o foco vai a ela quando o aviso da falha sai com ele.
  const leitura = useLeituraComFalha(exceptionsQuery);
  const lida = exceptionsQuery.data !== undefined;
  const falhou = leitura.isError && !lida;
  const atualizarLista = useAtualizarLista([leitura]);
  const exceptions = exceptionsQuery.data ?? [];
  const openExceptions = exceptions.filter((item) =>
    ["open", "in_review"].includes(item.status),
  );
  const recentlyClosed = exceptions
    .filter((item) => !["open", "in_review"].includes(item.status))
    .slice(0, 5);
  const selectedException =
    openExceptions.find((item) => item.id === selectedExceptionId) ??
    openExceptions[0];

  useEffect(() => {
    if (!selectedException) {
      setSelectedExceptionId(undefined);
      return;
    }
    if (!selectedExceptionId || selectedExceptionId !== selectedException.id) {
      setSelectedExceptionId(selectedException.id);
    }
  }, [selectedException, selectedExceptionId]);

  const resolveException = useMutation<
    unknown,
    Error,
    { exception: OperationalException; action: "resolve" | "cancel"; resolution: string }
  >({
    mutationFn: ({ exception, action, resolution }) =>
      fetchJson(
        `/api/warehouse/exceptions/${encodeURIComponent(exception.id)}/${action}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            resolution,
            idempotency_key: crypto.randomUUID(),
          }),
        },
      ),
    onSuccess: () => {
      setResolutionText("");
      void queryClient.invalidateQueries({ queryKey: ["warehouse-exceptions"] });
      void queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
      void queryClient.invalidateQueries({ queryKey: ["ai-overview"] });
      toast({
        title: "Exceção tratada",
        description: "O WMS e a memória operacional do Agent Dute foram atualizados.",
      });
    },
    onError: (error) => {
      toast({
        title: "Não consegui tratar a exceção",
        description: getErrorMessage(error),
        variant: "destructive",
      });
    },
  });

  const canResolve = Boolean(
    selectedException && resolutionText.trim().length >= 6 && !resolveException.isPending,
  );

  return (
    <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Card className="overflow-hidden rounded-lg border-border/80 bg-card">
        <CardHeader className="border-b border-border/70 p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex gap-3">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-destructive/20 bg-destructive/10 text-destructive">
                <ShieldAlert className="size-5" />
              </div>
              <div className="min-w-0">
                <CardTitle>Exceções operacionais</CardTitle>
                {/* A primeira leitura fica no lugar da lista ("Carregando exceções…"): a linha só diz depois dela. */}
                <LinhaDeEstado id={ID_DA_LINHA} leitura={[leitura]} objeto="exceções" primeiraNaLista className="mt-1" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* O selo fica no lugar desde o começo: antes de ler, o bloco no lugar do número, e nada pula quando ele chega. */}
              <Badge
                variant="outline"
                aria-hidden={lida ? undefined : true}
                className="border-destructive/20 bg-destructive/10 text-destructive"
              >
                {/* O número e o bloco ocupam a mesma largura mínima (16 px): o selo não muda de tamanho quando ele chega. */}
                <span className="inline-block min-w-4 text-center tabular-nums">
                  {lida ? formatNumber(openExceptions.length) : falhou ? "—" : <Esqueleto forma="contagem" className="inline-block align-middle" />}
                </span>
                {" aberta(s)"}
              </Badge>
              <BotaoAtualizar atualizando={atualizarLista.atualizando} travado={leitura.isLoading} onAtualizar={atualizarLista.atualizar} />
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-6">
          {falhou ? (
            <FalhaNaLeitura leitura={exceptionsQuery} erro={leitura.error} mensagem="Não consegui carregar as exceções." focoAoSair={ID_DA_LINHA} />
          ) : leitura.isLoading ? (
            <div className="space-y-3">
              <CarregandoNaRegiao rotulo="Carregando exceções…" />
              <Skeleton className="h-28 rounded-lg" />
              <Skeleton className="h-28 rounded-lg" />
              <Skeleton className="h-28 rounded-lg" />
            </div>
          ) : openExceptions.length ? (
            <div className="space-y-3">
              {openExceptions.map((exception) => {
                const isSelected = selectedException?.id === exception.id;
                return (
                  <button
                    key={exception.id}
                    type="button"
                    onClick={() => setSelectedExceptionId(exception.id)}
                    className={cn(
                      "w-full cursor-pointer rounded-lg border bg-card p-4 text-left transition hover:bg-card",
                      isSelected
                        ? "border-primary/30"
                        : "border-border",
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge
                            variant="outline"
                            className={cn(
                              exception.severity === "critical"
                                ? "border-destructive/25 bg-destructive/10 text-destructive"
                                : "border-warning-soft-border bg-warning-soft text-warning-soft-foreground",
                            )}
                          >
                            {severityLabel(exception.severity as AlertSeverity)}
                          </Badge>
                          <Badge variant="outline" className="border-border bg-card">
                            {taskTypeLabel(exception.taskType)}
                          </Badge>
                        </div>
                        <h3 className="mt-3 text-base font-semibold text-foreground">
                          {exception.reference || exception.taskUid}
                        </h3>
                        <p className="mt-1 line-clamp-2 text-sm leading-6 text-muted-foreground">
                          {exception.note}
                        </p>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(exception.createdAt, "Sem data")}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <Empty className="min-h-[300px] border border-border bg-card">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <CheckCircle2 className="size-5" />
                </EmptyMedia>
                <EmptyTitle className="text-base">Sem exceções abertas</EmptyTitle>
                <EmptyDescription>
                  Falta, avaria ou divergência registrada no WMS aparecerá aqui.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <Card className="rounded-lg border-border/80 bg-card">
          <CardHeader>
            <CardTitle className="text-base">Tratativa</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {selectedException ? (
              <>
                <div className="rounded-lg border border-border bg-card p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{selectedException.customerCode}</Badge>
                    <Badge variant="outline">
                      {taskTypeLabel(selectedException.taskType)}
                    </Badge>
                  </div>
                  <h3 className="mt-3 font-semibold text-foreground">
                    {selectedException.reference || selectedException.taskUid}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {selectedException.note}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={resolutionAction === "resolve" ? "default" : "outline"}
                    onClick={() => setResolutionAction("resolve")}
                  >
                    Resolver
                  </Button>
                  <Button
                    type="button"
                    variant={resolutionAction === "cancel" ? "default" : "outline"}
                    onClick={() => setResolutionAction("cancel")}
                  >
                    Cancelar
                  </Button>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="exception-resolution">
                    Como a exceção foi tratada
                  </Label>
                  <Textarea
                    id="exception-resolution"
                    value={resolutionText}
                    onChange={(event) => setResolutionText(event.target.value)}
                    placeholder="Ex.: fornecedor validou falta, saldo físico ajustado e pedido liberado para seguir."
                  />
                </div>

                {/* Ocupado sem disabled: o foco fica no botão, com o gerúndio (carregamento v2, parte 13b). */}
                <BotaoDeAcao
                  // 48 px no celular (seção 7 e momento 3).
                  className="w-full max-md:min-h-12"
                  estado={resolveException.isPending ? "andamento" : "repouso"}
                  icone={<CheckCircle2 aria-hidden="true" />}
                  rotulo="Confirmar tratativa"
                  andamento="Confirmando…"
                  bloqueado={!resolveException.isPending && !canResolve}
                  onClick={() =>
                    selectedException &&
                    resolveException.mutate({
                      exception: selectedException,
                      action: resolutionAction,
                      resolution: resolutionText.trim(),
                    })
                  }
                />
              </>
            ) : !lida ? null : (
              <Empty className="min-h-[220px] border border-border bg-card">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MessageSquareWarning className="size-5" />
                  </EmptyMedia>
                  <EmptyTitle className="text-base">Nada selecionado</EmptyTitle>
                  <EmptyDescription>
                    Selecione uma exceção aberta para registrar a tratativa.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </CardContent>
        </Card>

        {recentlyClosed.length ? (
          <Card className="rounded-lg border-border/80 bg-card">
            <CardHeader>
              <CardTitle className="text-base">Recentes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {recentlyClosed.map((exception) => (
                <div
                  key={exception.id}
                  className="rounded-md border border-border bg-card px-3 py-2 text-sm"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-medium text-foreground">
                      {exception.reference || exception.taskUid}
                    </span>
                    <Badge variant="outline">{exception.status}</Badge>
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                    {exception.resolution || exception.note}
                  </p>
                </div>
              ))}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}

function returnLineFromRecord(
  record: AnyRecord,
  headersById: Map<string, AnyRecord>,
): CreatedReturnLine {
  const returnId = coerceText(record.return_id);
  const header = headersById.get(returnId);
  const quantity = Number(record.quantity ?? record.qty ?? 0);
  const unitCost = Number(record.unit_cost ?? record.preco_unit ?? 0);
  return {
    itemId: coerceText(record.id, record._docId),
    returnId,
    skuCode: coerceText(record.sku_code, record.cod_sku, record.cod_btg),
    clientCode: coerceText(record.client_item_code, record.cod_cliente),
    productName: coerceText(record.product_name, record.produto, record.name),
    quantity: Number.isFinite(quantity) ? quantity : 0,
    unitCost: Number.isFinite(unitCost) ? unitCost : 0,
    status:
      coerceText(record.status) === "disposition_set"
        ? "disposition_set"
        : "pending_disposition",
    disposition: coerceText(record.disposition) || undefined,
    source: coerceText(header?.source, record.source) || undefined,
    reference: coerceText(header?.reference, record.reference) || undefined,
    receivedAt: coerceText(header?.received_at, record.received_at) || undefined,
  };
}

export function ReturnWorkspace() {
  const { code, active } = useActiveCustomer();
  return <CustomerReturns key={code} customerCode={code} customerName={active.name} />;
}

function CustomerReturns({ customerCode, customerName }: { customerCode: string; customerName: string }) {
  const registry = useCustomerStocks(customerCode);
  const stocks = registry.data?.stocks ?? [];
  const [selection, setSelection] = useState(ORIGINAL_STOCK_ID);
  const stock = stocks.find((entry) => entry.stock_id === selection) ?? (stocks.length === 1 ? stocks[0] : undefined);
  return (
    <div className="space-y-4">
      <StockSelect label="Estoque da devolução" stocks={stocks} stockId={stock?.stock_id ?? ""} onChange={setSelection} />
      {registry.isError ? (
        <div role="alert" className="space-y-2">
          <p>{getErrorMessage(registry.error)}</p>
          <Button variant="outline" onClick={() => void registry.refetch()}>Tentar novamente</Button>
        </div>
      ) : stock ? (
        <StockReturns key={stock.stock_id} customerCode={customerCode} customerName={customerName} stockId={stock.stock_id} />
      ) : (
        <p className="text-sm text-muted-foreground">{registry.isLoading ? "Carregando estoques…" : "Selecione um estoque para registrar e conferir as devoluções."}</p>
      )}
    </div>
  );
}

function StockReturns({ customerCode, customerName, stockId }: { customerCode: string; customerName: string; stockId: string }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const defaultSource = customerCode === LEGACY_CUSTOMER_CODE && stockId === ORIGINAL_STOCK_ID ? "Loja BTG" : customerName;
  const [source, setSource] = useState(defaultSource);
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<ReceiptDraftLine[]>([
    { ...emptyReceiptLine(), location: "" },
  ]);
  const [createdLines, setCreatedLines] = useState<CreatedReturnLine[]>([]);
  const [dispositionDrafts, setDispositionDrafts] = useState<
    Record<string, ReturnDispositionDraft>
  >({});

  const lookupQuery = useQuery({
    queryKey: ["returns-product-lookup", customerCode, stockId],
    staleTime: 60_000,
    queryFn: async () => {
      const [skuRows, productRows] = await Promise.all([
        fetchWarehouseRows<AnyRecord>("/api/skus?limit=2000"),
        fetchWarehouseRows<AnyRecord>("/api/products?limit=2000"),
      ]);
      const skus = rowsInStock(skuRows, customerCode, stockId).map(productLookupFromRecord);
      const products = rowsInStock(productRows, customerCode, stockId).map(productLookupFromRecord);
      return mergeProductLookup(skus, products);
    },
  });

  const productLookup = lookupQuery.data ?? [];
  // Antes de o catálogo chegar, a linha digitada não diz "não localizado" nem manda não criar SKU duplicado: diz que
  // está verificando; se ele não vem, a falha, com "Tentar de novo", que fica na tela enquanto tenta (o PR 2 da seção
  // 6 do diagnóstico, carregamento v2, parte 13c). A devolução só aceita produto já cadastrado: sem o catálogo, nada
  // se registra.
  const catalogoNaTela = useLeituraComFalha(lookupQuery);
  const catalogoLido = lookupQuery.data !== undefined;
  // O aviso do catálogo é um só, o da primeira linha com código: a falha é do catálogo, não da linha.
  const linhaDoCatalogo = lines.findIndex((line) => Boolean(line.clientCode.trim() || line.sku.trim()));
  const catalogoFalhou = useFalhaDoCatalogo(!catalogoLido && catalogoNaTela.isError, !catalogoLido && linhaDoCatalogo >= 0);
  const pendingReturnLinesQuery = useQuery({
    queryKey: ["returns-pending", customerCode, stockId],
    staleTime: 20_000,
    queryFn: async () => {
      const [items, headers] = await Promise.all([
        fetchWarehouseRows<AnyRecord>("/api/return-items?status=pending_disposition&limit=500"),
        fetchWarehouseRows<AnyRecord>("/api/returns?limit=500"),
      ]);
      const headersById = new Map(
        rowsInStock(headers, customerCode, stockId).map((header) => [
          coerceText(header.id, header._docId),
          header,
        ]),
      );
      return rowsInStock(items, customerCode, stockId)
        .map((record) => returnLineFromRecord(record, headersById))
        .filter((line) => line.itemId && line.status === "pending_disposition")
        .sort((a, b) => (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""));
    },
  });
  const visibleReturnLines = useMemo(() => {
    const linesById = new Map<string, CreatedReturnLine>();
    for (const line of pendingReturnLinesQuery.data ?? []) {
      linesById.set(line.itemId, line);
    }
    for (const line of createdLines) {
      linesById.set(line.itemId, line);
    }
    return [...linesById.values()].sort((a, b) =>
      (b.receivedAt ?? "").localeCompare(a.receivedAt ?? ""),
    );
  }, [createdLines, pendingReturnLinesQuery.data]);
  const lineIssues = lines.map((line, index) => {
    const currentKey = normalizeProductKey(line.clientCode || line.sku);
    const duplicateInDraft = Boolean(
      currentKey &&
        lines.some(
          (otherLine, otherIndex) =>
            otherIndex !== index &&
            normalizeProductKey(otherLine.clientCode || otherLine.sku) === currentKey,
        ),
    );
    const existing = findExistingProduct(line, productLookup);
    return { duplicateInDraft, existing };
  });
  const canCreate =
    catalogoLido &&
    lines.some((line) => line.clientCode.trim() || line.sku.trim()) &&
    lineIssues.every((issue) => !issue.duplicateInDraft && Boolean(issue.existing));

  function updateLine(index: number, patch: Partial<ReceiptDraftLine>) {
    setLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch, createNew: false } : line,
      ),
    );
  }

  function removeLine(index: number) {
    setLines((current) =>
      current.length === 1
        ? [{ ...emptyReceiptLine(), location: "" }]
        : current.filter((_, lineIndex) => lineIndex !== index),
    );
  }

  function applyExistingProduct(index: number, product: ProductLookupItem) {
    updateLine(index, {
      sku: product.skuCode,
      clientCode: product.clientCode,
      product: product.productName,
      unitCost: product.unitCost > 0 ? String(product.unitCost) : "",
    });
  }

  // A devolução nasce com o id tirado da chave (createReturnReceipt): com uma chave nova a cada toque, a repetição
  // depois de um resultado incerto criava a segunda devolução. A tentativa guarda a chave e o corpo da primeira (o
  // `received_at` dela) até o servidor responder ou recusar, ou até a pessoa mudar o formulário (carregamento v2,
  // parte 13k). Depois do resultado incerto, o botão diz "Tentar de novo" enquanto o pedido é o mesmo.
  const tentativaDaDevolucao = useTentativaDaEscrita();
  const pedidoDaDevolucao = { customerCode, stockId, source, reference, notes, lines };
  const createReturn = useMutation<ReturnReceiptResult, Error>({
    mutationFn: () =>
      tentativaDaDevolucao.enviar(
        pedidoDaDevolucao,
        () => ({
          customer_code: customerCode,
          stock_id: stockId,
          source: source.trim() || defaultSource,
          reference: reference.trim() || undefined,
          notes: notes.trim() || undefined,
          received_at: new Date().toISOString(),
          items: lines.map((line) => {
            const existing = findExistingProduct(line, productLookup);
            return {
              sku_code: existing?.skuCode,
              client_item_code: existing?.clientCode,
              product_name: existing?.productName,
              quantity: Number(line.quantity),
              unit_cost: line.unitCost.trim()
                ? Number(line.unitCost)
                : existing?.unitCost || undefined,
              condition: "return_received",
            };
          }),
        }),
        (corpo) =>
          fetchJson<ReturnReceiptResult>("/api/warehouse/returns", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(corpo),
          }),
      ),
    onSuccess: (result) => {
      const returnId = result.return_id || "";
      const receivedAt = new Date().toISOString();
      const nextLines = lines.reduce<CreatedReturnLine[]>((acc, line, index) => {
          const existing = findExistingProduct(line, productLookup);
          const itemId = result.return_item_ids?.[index];
          if (!existing || !itemId) return acc;
          acc.push({
            itemId,
            returnId,
            skuCode: existing.skuCode,
            clientCode: existing.clientCode,
            productName: existing.productName,
            quantity: Number(line.quantity),
            unitCost: line.unitCost.trim()
              ? Number(line.unitCost)
              : existing.unitCost || 0,
            status: "pending_disposition" as const,
            source: source.trim() || defaultSource,
            reference: reference.trim() || undefined,
            receivedAt,
          });
          return acc;
        }, []);
      setCreatedLines((current) => [...nextLines, ...current]);
      setDispositionDrafts((current) => {
        const next = { ...current };
        nextLines.forEach((line) => {
          next[line.itemId] = {
            disposition: "available",
            location: "DEVOLUCAO",
            notes: "",
          };
        });
        return next;
      });
      setLines([{ ...emptyReceiptLine(), location: "" }]);
      setReference("");
      setNotes("");
      void queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
      void queryClient.invalidateQueries({ queryKey: ["ai-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["returns-pending"] });
      toast({
        title: "Devolução registrada",
        description:
          "Agora defina a disposição física de cada item antes de liberar saldo.",
      });
    },
    onError: (error) => {
      toast({ ...avisoDoErroDaEscrita(error, "Não consegui registrar a devolução"), description: getErrorMessage(error) });
    },
  });

  // A disposição é por linha (carregamento v2, parte 13c): cada linha tem a espera dela, e a outra linha não apaga
  // junto. A chave de idempotência é por tentativa: repete depois da falta de conexão e do "Conferir", e muda só
  // quando o servidor recusa. Registrada, a linha vira "Disposição registrada", e o foco vai a ela.
  const disposicao = useAcaoNaLinha<string>();
  const pendentesDaTriagem = useLeituraComFalha(pendingReturnLinesQuery);
  // A repetição leva o mesmo corpo da tentativa: o servidor compara o conteúdo inteiro com o da chave, e um
  // `occurred_at` novo recusaria a repetição como outro conteúdo, em vez de devolver o recibo.
  const momentoDaTentativa = useRef(new Map<string, string>());
  function registrarDisposicao(line: CreatedReturnLine, draft: ReturnDispositionDraft) {
    void disposicao.executar(line.itemId, "dispor", (chave) => {
      const occurredAt = momentoDaTentativa.current.get(chave) ?? new Date().toISOString();
      momentoDaTentativa.current.set(chave, occurredAt);
      return fetchJson(
        `/api/warehouse/returns/items/${encodeURIComponent(line.itemId)}/disposition`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            disposition: draft.disposition,
            location_id:
              draft.disposition === "available" ? draft.location.trim() : undefined,
            unit_cost: line.unitCost || undefined,
            notes: draft.notes.trim() || undefined,
            expected_status: "pending_disposition",
            occurred_at: occurredAt,
            idempotency_key: chave,
          }),
        },
      ).then(
        (resultado) => {
          momentoDaTentativa.current.delete(chave);
          setCreatedLines((current) => {
            const marcada = { ...line, status: "disposition_set" as const, disposition: draft.disposition };
            return current.some((item) => item.itemId === line.itemId)
              ? current.map((item) => (item.itemId === line.itemId ? marcada : item))
              : [marcada, ...current];
          });
          void queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
          void queryClient.invalidateQueries({ queryKey: ["ai-overview"] });
          void queryClient.invalidateQueries({ queryKey: ["returns-pending"] });
          toast({
            title: "Disposição registrada",
            description:
              draft.disposition === "available"
                ? "O item voltou para o estoque disponível com ledger auditado."
                : "O item ficou fora do estoque disponível e entrou na memória operacional.",
          });
          return resultado;
        },
        (error: unknown) => {
          // Sem resposta, a linha fica com o "Conferir"; o resto, o toast também diz.
          if (desfechoDoErro(error) !== "sem-resposta") {
            toast({
              title: "Não consegui registrar a disposição",
              description: getErrorMessage(error),
              variant: "destructive",
            });
          }
          throw error;
        },
      );
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCreate || createReturn.isPending) return;
    createReturn.mutate();
  }

  return (
    <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1fr)_420px]">
      <Card className="overflow-hidden rounded-lg border-border/80 bg-card">
        <CardHeader className="border-b border-border/70 p-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex gap-3">
              <div className="flex size-12 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary-texto">
                <RotateCcw className="size-5" />
              </div>
              <div>
                <CardTitle>Devoluções</CardTitle>
              </div>
            </div>
            <Badge variant="outline" className="w-fit border-primary/20 bg-primary/10 text-primary-texto">
              produto existente obrigatório
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-6">
          <form className="space-y-6" onSubmit={submit}>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="return-source">Origem</Label>
                <Input
                  id="return-source"
                  value={source}
                  onChange={(event) => setSource(event.target.value)}
                  placeholder="Loja, unidade, cliente…"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="return-reference">Referência</Label>
                <Input
                  id="return-reference"
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="Pedido, protocolo, romaneio…"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <Label>Itens devolvidos</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setLines((current) => [
                      ...current,
                      { ...emptyReceiptLine(), location: "" },
                    ])
                  }
                >
                  Adicionar linha
                </Button>
              </div>
              <div className="space-y-3">
                {lines.map((line, index) => {
                  const issue = lineIssues[index];
                  const existing = issue?.existing;
                  const hasKey = Boolean(line.clientCode.trim() || line.sku.trim());
                  // "Não localizado" só depois de ler o catálogo.
                  const naoLocalizado = hasKey && !existing && catalogoLido;
                  return (
                    <div
                      key={index}
                      className={cn(
                        "rounded-lg border bg-card p-3",
                        issue?.duplicateInDraft
                          ? "border-destructive/25 bg-destructive/5"
                          : existing
                            ? "border-primary/25 bg-primary/5"
                            : naoLocalizado
                              ? "border-warning-soft-border bg-warning-soft/70"
                              : "border-border",
                      )}
                    >
                      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="border-border bg-card">
                            Linha {index + 1}
                          </Badge>
                          {issue?.duplicateInDraft ? (
                            <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
                              repetido nesta devolução
                            </Badge>
                          ) : existing ? (
                            <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary-texto">
                              cadastro localizado
                            </Badge>
                          ) : naoLocalizado ? (
                            <Badge variant="outline" className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
                              não localizado
                            </Badge>
                          ) : hasKey && catalogoFalhou ? (
                            // A espera não tem selo: a caixa "Verificando o catálogo…" aparece aos 300 ms e diz.
                            <Badge variant="outline" className="border-border bg-card text-muted-foreground">
                              sem catálogo
                            </Badge>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-9"
                          aria-label={`Excluir linha ${index + 1}`}
                          onClick={() => removeLine(index)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      <div className="grid gap-3 md:grid-cols-[1fr_1fr_1.6fr_96px_120px]">
                        <Input
                          id={`return-client-code-${index}`}
                          aria-label={`Código do cliente da linha ${index + 1}`}
                          value={line.clientCode}
                          onChange={(event) =>
                            updateLine(index, { clientCode: event.target.value })
                          }
                          placeholder="Cód. cliente"
                        />
                        <Input
                          value={line.sku}
                          onChange={(event) =>
                            updateLine(index, { sku: event.target.value })
                          }
                          placeholder="SKU interno"
                        />
                        <Input
                          value={line.product}
                          onChange={(event) =>
                            updateLine(index, { product: event.target.value })
                          }
                          placeholder="Produto"
                        />
                        <Input
                          value={line.quantity}
                          onChange={(event) =>
                            updateLine(index, { quantity: event.target.value })
                          }
                          type="number"
                          min="1"
                          placeholder="Qtde"
                        />
                        <Input
                          value={line.unitCost}
                          onChange={(event) =>
                            updateLine(index, { unitCost: event.target.value })
                          }
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Custo"
                        />
                      </div>
                      {existing ? (
                        <div className="mt-3">
                          <ProductIdentityCard product={existing} onSelect={() => applyExistingProduct(index, existing)} />
                        </div>
                      ) : index === linhaDoCatalogo && catalogoFalhou ? (
                        <CatalogoIndisponivel
                          leitura={lookupQuery}
                          erro={catalogoNaTela.error}
                          focoAoSair={`return-client-code-${index}`}
                          className="mt-3"
                        />
                      ) : index === linhaDoCatalogo && !catalogoLido ? (
                        <CatalogoVerificando className="mt-3" />
                      ) : naoLocalizado ? (
                        <Alert className="mt-3 border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
                          <AlertTriangle className="size-4" />
                          <AlertTitle>Não crie SKU duplicado</AlertTitle>
                          <AlertDescription>
                            Devolução aceita apenas produto já cadastrado. Se for
                            mercadoria nova, registre em Estoque › Receber.
                          </AlertDescription>
                        </Alert>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="return-notes">Observações</Label>
              <Textarea
                id="return-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Condição física, contato, foto, motivo da devolução…"
              />
            </div>

            <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
              <p className="text-sm leading-6 text-muted-foreground">
                Criar devolução não altera saldo. O estoque só muda quando a
                disposição for “volta para disponível”.
              </p>
              {/* Ocupado não é desabilitado: o foco fica no botão, com o gerúndio (carregamento v2, parte 13c). */}
              <BotaoDeAcao
                type="submit"
                estado={createReturn.isPending ? "andamento" : "repouso"}
                icone={<RotateCcw aria-hidden="true" />}
                className="max-md:min-h-11"
                rotulo={tentativaDaDevolucao.repete(pedidoDaDevolucao) ? "Tentar de novo" : "Registrar devolução"}
                andamento="Registrando…"
                bloqueado={!createReturn.isPending && !canCreate}
              />
            </div>
          </form>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-4">
        <Card className="rounded-lg border-border/80 bg-card">
          <CardHeader>
            <CardTitle id="disposicao-fisica" tabIndex={-1} className="text-base">
              Disposição física
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {visibleReturnLines.length ? (
              visibleReturnLines.map((line) => {
                const draft = dispositionDrafts[line.itemId] ?? {
                  disposition: "available",
                  location: "DEVOLUCAO",
                  notes: "",
                };
                const isDone = line.status === "disposition_set";
                const needsNotes = draft.disposition !== "available";
                const canSubmitDisposition =
                  !isDone &&
                  (draft.disposition !== "available" || Boolean(draft.location.trim())) &&
                  (!needsNotes || draft.notes.trim().length >= 6);
                return (
                  <div
                    key={line.itemId}
                    className={cn(
                      "rounded-lg border p-4",
                      isDone
                        ? "border-primary/20 bg-primary/5"
                        : "border-border bg-card",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-foreground">
                          {line.productName}
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {line.clientCode} · {formatUnits(line.quantity)}
                          {line.reference ? ` · ${line.reference}` : ""}
                        </div>
                      </div>
                      <Badge variant="outline" className={isDone ? "border-primary/20 bg-primary/10 text-primary-texto" : ""}>
                        {isDone ? "definido" : "pendente"}
                      </Badge>
                    </div>

                    {!isDone ? (
                      <div className="mt-4 space-y-3">
                        <div className="grid grid-cols-2 gap-2">
                          {Object.entries(ROTULO_DA_DISPOSICAO).map(([value, label]) => (
                            <Button
                              key={value}
                              type="button"
                              variant={draft.disposition === value ? "default" : "outline"}
                              size="sm"
                              className="justify-start"
                              onClick={() =>
                                setDispositionDrafts((current) => ({
                                  ...current,
                                  [line.itemId]: {
                                    ...draft,
                                    disposition:
                                      value as ReturnDispositionDraft["disposition"],
                                  },
                                }))
                              }
                            >
                              {label}
                            </Button>
                          ))}
                        </div>
                        {draft.disposition === "available" ? (
                          <div className="space-y-2">
                            <Label>Endereço de retorno</Label>
                            <Input
                              value={draft.location}
                              onChange={(event) =>
                                setDispositionDrafts((current) => ({
                                  ...current,
                                  [line.itemId]: {
                                    ...draft,
                                    location: event.target.value,
                                  },
                                }))
                              }
                              placeholder="Rua / prateleira / staging"
                            />
                          </div>
                        ) : null}
                        <div className="space-y-2">
                          <Label>
                            Nota da triagem{needsNotes ? " obrigatória" : ""}
                          </Label>
                          <Textarea
                            value={draft.notes}
                            onChange={(event) =>
                              setDispositionDrafts((current) => ({
                                ...current,
                                [line.itemId]: {
                                  ...draft,
                                  notes: event.target.value,
                                },
                              }))
                            }
                            placeholder="Foto, avaria, motivo, orientação…"
                          />
                          {needsNotes && draft.notes.trim().length < 6 ? (
                            <p className="text-xs leading-5 text-warning-soft-foreground">
                              Explique o motivo antes de deixar a peça fora do
                              disponível.
                            </p>
                          ) : null}
                        </div>
                        <SaiComOFoco alvo={`disposicao-${line.itemId}`}>
                          <BotaoDeAcao
                            className="w-full max-md:min-h-12"
                            estado={disposicao.estado(line.itemId, "dispor")}
                            icone={<CheckCircle2 aria-hidden="true" />}
                            rotulo="Registrar disposição"
                            andamento="Registrando…"
                            erro="Não registrada"
                            bloqueado={!disposicao.ocupada(line.itemId) && !canSubmitDisposition}
                            onClick={() => registrarDisposicao(line, draft)}
                          />
                        </SaiComOFoco>
                        <ApoioDaDisposicao
                          andando={disposicao.estado(line.itemId, "dispor") === "andamento"}
                          semResposta={disposicao.estado(line.itemId, "dispor") === "sem-resposta"}
                          motivo={disposicao.motivo(line.itemId)}
                          produto={line.productName}
                        />
                      </div>
                    ) : (
                      <div
                        id={`disposicao-${line.itemId}`}
                        tabIndex={-1}
                        className="mt-3 rounded-md border border-primary/20 bg-card px-3 py-2 text-sm text-muted-foreground"
                      >
                        Disposição registrada: {rotuloDaDisposicao(line.disposition)}.
                      </div>
                    )}
                  </div>
                );
              })
            ) : pendentesDaTriagem.isError && pendingReturnLinesQuery.data === undefined ? (
              // A leitura que falhou nunca vira "Nenhuma devolução recém registrada" (carregamento v2, parte 13c).
              <FalhaNaLeitura
                leitura={pendingReturnLinesQuery}
                erro={pendentesDaTriagem.error}
                mensagem="Não consegui carregar as devoluções pendentes."
                focoAoSair="disposicao-fisica"
              />
            ) : pendingReturnLinesQuery.isLoading ? (
              <div className="space-y-3">
                <CarregandoNaRegiao rotulo="Carregando devoluções…" />
                <Skeleton className="h-28 rounded-lg" />
                <Skeleton className="h-28 rounded-lg" />
              </div>
            ) : (
              <Empty className="min-h-[260px] border border-border bg-card">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <RotateCcw className="size-5" />
                  </EmptyMedia>
                  <EmptyTitle className="text-base">
                    Nenhuma devolução recém registrada
                  </EmptyTitle>
                  <EmptyDescription>
                    Quando houver devolução aguardando triagem, ela aparece aqui
                    mesmo após atualizar a página.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </CardContent>
        </Card>

        <Alert className="border-primary/20 bg-primary/5">
          <Sparkles className="size-4 text-primary" />
          <AlertTitle>Agent Dute acompanha</AlertTitle>
          <AlertDescription>
            Quarentena, avaria e descarte geram atenção operacional. Retorno para
            disponível gera movimento de entrada auditado.
          </AlertDescription>
        </Alert>
      </div>
    </div>
  );
}

