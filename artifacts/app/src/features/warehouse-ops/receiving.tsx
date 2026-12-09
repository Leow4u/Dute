/** Receber: ficha da chegada, chegada avulsa e conferência física. */

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { problemaDoNome, tamanhoDoCodigo } from "@workspace/dominio";
import {
  AlertCircle,
  AlertTriangle,
  Ban,
  Box,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Hash,
  ImagePlus,
  MessageSquareWarning,
  PackageOpen,
  PackageSearch,
  PlayCircle,
  Route,
  Sparkles,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { DialogCancelar } from "@/components/ui/dialog";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { useEspera } from "@/lib/carregando/use-espera";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import { avisoDoErroDaEscrita, useTentativaDaEscrita } from "@/lib/carregando/tentativa-da-escrita";
import { desfechoDoErro } from "@/lib/carregando/use-acao-na-linha";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import {
  type AnyRecord,
  type LineConfirmationMap,
  type OpsAlert,
  type TaskQueueEntry,
  type WarehouseTask,
  type WarehouseTaskItem,
  canAdvanceTask,
  canRegisterException,
  coerceNumber,
  coerceText,
  formatDate,
  formatDeltaUnits,
  formatNumber,
  getErrorMessage,
  getPhysicalLineRows,
  getTaskTitle,
  isTerminalTask,
  normalizeStatus,
  statusClass,
  statusLabel,
  fetchJson,
  TERMINAL_STATUSES,
} from "@/lib/warehouse-ops/model";
import {
  type NoticeLinkChoice,
  possiveisChegadasDuplicadas,
  pedeJustificativaDoRecebimento,
  problemaDaJustificativaDoRecebimento,
} from "@/lib/warehouse-ops/receiving";
import {
  type ProductLookupItem,
  type ProductPhoto,
  productLookupFromRecord,
  uploadProductPhoto,
} from "@/features/warehouse-ops/shared";
import { StockSelect } from "@/components/estoques/stock-select";
import type { CustomerStock } from "@/lib/wms/customer-stocks";
import { fetchWarehouseRows } from "@/lib/warehouse-rows";
import { ORIGINAL_STOCK_ID, recordStockId, rowsInStock, stockDisplayName } from "@/lib/wms/stock-scope";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { RECEBIMENTO_POR_CAIXA_LIBERADO } from "@/lib/liberacao";
import { modoDaChegadaAvulsa } from "@/lib/wms/caixas-do-recebimento";
import { ProductPhotoStudio } from "./product-photo-studio";
import { FOTOS_POR_PRODUTO, ProgressoDasFotosDoProduto, useFotosDoProduto } from "./fotos-enviando";
import { photoContextFromRecord, type PhotoContext } from "./photo-context";
import {
  barcodeKey,
  findProductByAnyCode,
  findProductByBarcode,
} from "@/lib/product-match";
import {
  atributosDoProblema,
  campoDoProblemaDoNome,
  CatalogoIndisponivel,
  CatalogoVerificando,
  useFalhaDoCatalogo,
  NewProductNotice,
  ProductIdentityCard,
  seguirSugestao,
  useProblemaAoParar,
} from "./product-identity";

function DetailField({
  icon: Icon,
  label,
  value,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon className="size-3.5 shrink-0 text-primary" />
        <span>{label}</span>
      </div>
      <div className="mt-1 truncate text-sm font-medium text-foreground">
        {value}
      </div>
    </div>
  );
}

export type ReceiptDraftLine = {
  photoContext?: PhotoContext;
  sku: string;
  clientCode: string;
  product: string;
  category: string;
  barcode: string;
  brand: string;
  size: string;
  color: string;
  photos: ProductPhoto[];
  quantity: string;
  unitCost: string;
  location: string;
  createNew: boolean;
  /** O Tamanho que o código pôs sozinho no produto novo (seguirSugestao). */
  autoSize?: string;
};

/**
 * O Tamanho da linha pelo fim do código (A.01.0806.005.XG → XG), só na linha
 * de produto novo (`codigo` vazio na linha de produto do cadastro): entra no
 * campo vazio e no que a tela pôs; o que a pessoa digitou fica.
 */
export function tamanhoDaLinhaPeloCodigo(line: ReceiptDraftLine, codigo: string): Pick<ReceiptDraftLine, "size" | "autoSize"> {
  const sugestao = seguirSugestao(line.size, line.autoSize ?? "", tamanhoDoCodigo(codigo) ?? "");
  return { size: sugestao.valor, autoSize: sugestao.posto };
}

/** O nome da linha de produto novo no padrão de 06/11/2026 (lib/dominio, nome-do-produto.ts); a de produto do cadastro não é conferida. */
function problemaDoNomeDaLinha(line: ReceiptDraftLine, existing: ProductLookupItem | undefined) {
  return !existing && line.createNew ? problemaDoNome({ nome: line.product, codigo: line.clientCode, tamanho: line.size }) : null;
}

export const emptyReceiptLine = (): ReceiptDraftLine => ({
  sku: "",
  clientCode: "",
  product: "",
  category: "",
  barcode: "",
  brand: "",
  size: "",
  color: "",
  photos: [],
  quantity: "1",
  unitCost: "",
  location: "RECEBIMENTO",
  createNew: false,
});

export function normalizeProductKey(value: string) {
  return value.trim().toUpperCase();
}

export function mergeProductLookup(
  skus: ProductLookupItem[],
  products: ProductLookupItem[],
) {
  const productByClientCode = new Map(
    products
      .filter((product) => product.clientCode)
      .map((product) => [normalizeProductKey(product.clientCode), product]),
  );

  const mergedSkus = skus.map((sku) => {
    const product = productByClientCode.get(normalizeProductKey(sku.clientCode));
    return {
      ...sku,
      productName: sku.productName || product?.productName || sku.skuCode,
      barcode: sku.barcode || product?.barcode || "",
      brand: sku.brand || product?.brand || "",
      size: sku.size || product?.size || "",
      color: sku.color || product?.color || "",
      photoUrl: sku.photoUrl || product?.photoUrl || "",
      unitCost: sku.unitCost || product?.unitCost || 0,
      source: { ...(product?.source ?? {}), ...sku.source },
    };
  });
  const skuClientCodes = new Set(
    mergedSkus.map((sku) => normalizeProductKey(sku.clientCode)),
  );
  return [
    ...mergedSkus,
    ...products.filter(
      (product) =>
        product.clientCode &&
        !skuClientCodes.has(normalizeProductKey(product.clientCode)),
    ),
  ];
}

/**
 * Cadastro existente da linha: vale qualquer código que a pessoa tenha na mão
 * (o do cliente, o SKU da etiqueta ou o de barras), e o de barras sozinho
 * também acha (lib/product-match.ts).
 */
export function findExistingProduct(
  line: ReceiptDraftLine,
  products: ProductLookupItem[],
) {
  return (
    findProductByAnyCode(products, line.sku)?.product ??
    findProductByAnyCode(products, line.clientCode)?.product ??
    findProductByBarcode(products, line.barcode)
  );
}

export async function fetchStockProductLookup(customerCode: string, stockId: string) {
  const [skus, products] = await Promise.all([
    fetchWarehouseRows<AnyRecord>("/api/skus?limit=5000"),
    fetchWarehouseRows<AnyRecord>("/api/products?limit=5000"),
  ]);
  return mergeProductLookup(
    rowsInStock(skus, customerCode, stockId).map(productLookupFromRecord),
    rowsInStock(products, customerCode, stockId).map(productLookupFromRecord),
  );
}

export function normalizeApiRows(payload: unknown): AnyRecord[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is AnyRecord => Boolean(item) && typeof item === "object",
    );
  }
  if (payload && typeof payload === "object") {
    const record = payload as AnyRecord;
    const candidates = [record.items, record.data, record.products, record.rows];
    const rows = candidates.find(Array.isArray);
    if (Array.isArray(rows)) {
      return rows.filter(
        (item): item is AnyRecord => Boolean(item) && typeof item === "object",
      );
    }
  }
  return [];
}

export function receiptIdFromTask(task: WarehouseTask) {
  return task.reference || task.id.replace(/^receiving:/, "");
}

/**
 * O vínculo da chegada com o aviso do cliente. Vinculando, as opções ficam
 * ocupadas, não desabilitadas (`aria-disabled`, com a trava aqui): o foco fica
 * na tocada (carregamento v2, parte 13c). Aos 300 ms (e por pelo menos 500
 * ms), a tocada mostra a caixa no lugar da marca e diz "Vinculando…", que entra
 * no nome dela, e o Anunciador diz "Vinculando o aviso"; o vínculo rápido não
 * pisca nada.
 */
function NoticeLink({
  choice,
  disabled,
  vinculando,
  onSelect,
}: {
  choice: NoticeLinkChoice;
  disabled?: boolean;
  /** O aviso que está sendo vinculado ("" para nenhum); `undefined` fora do vínculo. */
  vinculando?: string;
  onSelect?: (requestId: string | null) => void;
}) {
  const ocupado = Boolean(disabled) || vinculando !== undefined;
  const espera = useEspera(vinculando !== undefined, { segurarMinimo: true });
  // A opção tocada fica a mesma enquanto a caixa segura o mínimo, depois da resposta.
  const tocadaNaTela = useRef<string | undefined>(undefined);
  if (vinculando !== undefined) tocadaNaTela.current = vinculando;
  const anunciar = useAnuncio();
  useEffect(() => {
    if (vinculando !== undefined && espera.visivel) return anunciar("Vinculando o aviso");
    return undefined;
  }, [anunciar, espera.visivel, vinculando]);
  return (
    <div className="space-y-2">
      <div className="text-sm font-semibold text-foreground">Aviso do cliente</div>
      <div className="overflow-hidden rounded-lg border border-border bg-card" aria-busy={vinculando !== undefined || undefined}>
        {choice.options.map((option) => {
          const selected = choice.selectedId === option.id;
          const tocada = vinculando !== undefined && vinculando === (option.id || "");
          const esperando = espera.visivel && tocadaNaTela.current === (option.id || "");
          return (
            <button
              key={option.id || "none"}
              type="button"
              disabled={!choice.editable || !onSelect}
              aria-disabled={ocupado || undefined}
              className={cn(
                "flex w-full items-center gap-3 border-t border-border/60 px-3 py-2.5 text-left first:border-t-0",
                selected && "bg-primary/10",
                ocupado && !tocada && "opacity-45",
              )}
              onClick={() => {
                if (!ocupado) onSelect?.(option.id || null);
              }}
            >
              {esperando ? (
                <Spinner className="shrink-0 text-foreground" />
              ) : (
                <span className={cn("flex size-4 shrink-0 items-center justify-center rounded-full border-2", selected ? "border-primary" : "border-input")}>
                  {selected ? <span className="size-2 rounded-full bg-primary" /> : null}
                </span>
              )}
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{option.title}</span>
                {esperando ? (
                  <span className="block text-sm font-bold text-foreground">Vinculando…</span>
                ) : option.detail ? (
                  <span className="block text-sm text-muted-foreground">{option.detail}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ReceivingTaskDetailCard({
  entry,
  alerts,
  advancingTaskId,
  registeringExceptionId,
  noticeChoice,
  linking = false,
  linkingId,
  onAdvance,
  onOpenException,
  onLinkNotice,
}: {
  entry?: TaskQueueEntry;
  alerts: OpsAlert[];
  advancingTaskId?: string;
  registeringExceptionId?: string;
  noticeChoice?: NoticeLinkChoice | null;
  linking?: boolean;
  /** O aviso que está sendo vinculado ("" para nenhum), com o vínculo em andamento. */
  linkingId?: string;
  onAdvance: (id: string, note?: string) => void;
  onOpenException: (task: WarehouseTask, suggestedNote?: string) => void;
  onLinkNotice?: (requestId: string | null) => void;
}) {
  const { toast } = useToast();
  // A justificativa é da chegada aberta: quem renderiza troca a `key` com a tarefa.
  const [justificativa, setJustificativa] = useState("");
  const [conferenciaPendente, setConferenciaPendente] = useState(false);
  // Salvando a conferência, a entrada espera: concluir no meio levaria a contagem de antes (o diagnóstico, 4.5).
  const salvandoConferencia = useIsMutating({ mutationKey: chaveDaConferencia(entry?.task.id ?? "") }) > 0;
  if (!entry) {
    return (
      <Empty className="min-h-[520px] rounded-lg border border-dashed border-border bg-card">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardCheck className="size-5" />
          </EmptyMedia>
          <EmptyTitle className="text-base">Pronto para receber</EmptyTitle>
          <EmptyDescription>
            Registre uma chegada avulsa ou aguarde uma chegada prevista do portal.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const { task } = entry;
  const canAdvance = canAdvanceTask(task);
  const canRegister = canRegisterException(task);
  const taskAlerts = alerts.filter((alert) => alert.task_id === task.id);
  // Com divergência na conferência salva, o servidor só conclui com a justificativa.
  const pedeJustificativa = pedeJustificativaDoRecebimento(task);
  const concluir = () => {
    if (!pedeJustificativa) {
      onAdvance(task.id);
      return;
    }
    const problema = problemaDaJustificativaDoRecebimento(justificativa);
    if (problema) {
      toast({ title: "Justificativa da divergência", description: problema, variant: "destructive" });
      return;
    }
    onAdvance(task.id, justificativa.trim());
  };

  return (
    <Card className="min-w-0 overflow-hidden border-border bg-card">
      <CardHeader className="border-b border-border/60 bg-card p-5">
        <div className="flex flex-col gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className={statusClass(task.status)}>
                {statusLabel(task.status)}
              </Badge>
              {task.blocked_reason ? (
                <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
                  bloqueada
                </Badge>
              ) : null}
            </div>
            <CardTitle className="mt-3 text-xl">{getTaskTitle(task)}</CardTitle>
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Ocupado não é desabilitado: o BotaoDeAcao, com o gerúndio aos 300 ms e o foco no botão (carregamento v2,
                parte 13c). Concluindo, até a bancada reler; salvando a conferência, a entrada espera. */}
            {canRegister ? (
              <BotaoDeAcao
                variant="outline"
                estado={registeringExceptionId === task.id ? "andamento" : "repouso"}
                icone={<MessageSquareWarning aria-hidden="true" />}
                rotulo="Divergência"
                andamento="Registrando…"
                onClick={() => onOpenException(task)}
              />
            ) : null}
            {canAdvance ? (
              <BotaoDeAcao
                className="max-md:min-h-12"
                estado={advancingTaskId === task.id ? "andamento" : "repouso"}
                icone={<CheckCircle2 aria-hidden="true" />}
                rotulo="Concluir entrada"
                andamento="Concluindo…"
                bloqueado={advancingTaskId !== task.id && (salvandoConferencia || conferenciaPendente)}
                onClick={concluir}
              />
            ) : null}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5 p-5">
        {noticeChoice ? (
          <NoticeLink choice={noticeChoice} disabled={linking && linkingId === undefined} vinculando={linking ? linkingId : undefined} onSelect={onLinkNotice} />
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <DetailField icon={Hash} label="Referência" value={task.reference || task.id} />
          <DetailField
            icon={Box}
            label="Itens"
            value={`${formatNumber(task.items?.length ?? 1)} linha(s)`}
          />
          <DetailField
            icon={ClipboardCheck}
            label="Quantidade"
            value={
              typeof task.quantity === "number"
                ? `${formatNumber(task.quantity)} un.`
                : "Qtde aberta"
            }
          />
          <DetailField icon={Clock3} label="Prazo" value={formatDate(task.due_at)} />
        </div>

        {task.blocked_reason ? (
          <Alert className="border-destructive/20 bg-destructive/10 text-destructive">
            <Ban className="size-4" />
            <AlertTitle>Recebimento bloqueado</AlertTitle>
            <AlertDescription>{task.blocked_reason}</AlertDescription>
          </Alert>
        ) : null}

        <ReceivingConferenceSection task={task} concluindo={advancingTaskId === task.id} onConferenciaPendente={setConferenciaPendente} />

        {pedeJustificativa && canAdvance ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`justificativa-${task.id}`}>Justificativa da divergência</Label>
            <Textarea
              id={`justificativa-${task.id}`}
              className="min-h-20"
              value={justificativa}
              onChange={(event) => setJustificativa(event.target.value)}
            />
          </div>
        ) : null}

        {taskAlerts.length > 0 ? (
          <Alert className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
            <Sparkles className="size-4" />
            <AlertTitle>Agent Dute observou este recebimento</AlertTitle>
            <AlertDescription>{taskAlerts[0]?.message || taskAlerts[0]?.title}</AlertDescription>
          </Alert>
        ) : null}

        {/* A chegada recebida não tem próximo passo aqui: as guardas seguem na fila. */}
        {!isTerminalTask(task) ? (
          <div className="rounded-lg border border-border bg-card px-4 py-3">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Route className="size-3.5 text-primary" />
              Próximo passo
            </div>
            <p className="mt-2 text-sm leading-6 text-foreground">
              {task.next_action ||
                "Salvar conferência física e concluir entrada para liberar o saldo ao cliente."}
            </p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

type ReceiptIntent = { signature: string; payload: Record<string, unknown> };
type StockReceiptDraft = {
  supplier: string;
  invoiceNumber: string;
  notes: string;
  lines: ReceiptDraftLine[];
  activeLineIndex: number;
  submitError: string;
  confirmedDuplicate: string;
  intent: ReceiptIntent | null;
};

export function UnplannedReceiptDialog({
  open,
  isPending,
  onOpenChange,
  onCreate,
  receipts = [],
  stocks,
  initialStockId = ORIGINAL_STOCK_ID,
  stockError,
  onRetryStocks,
  onOpenReceipt,
}: {
  open: boolean;
  isPending: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (payload: Record<string, unknown>) => Promise<unknown> | void;
  stocks?: CustomerStock[];
  initialStockId?: string;
  stockError?: Error | null;
  onRetryStocks?: () => void;
  receipts?: WarehouseTask[];
  onOpenReceipt?: (task: WarehouseTask) => void;
}) {
  const { toast } = useToast();
  // A chegada é do cliente ativo: só os produtos dele aparecem na busca.
  const { code: customerCode, active: activeCustomer } = useActiveCustomer();
  // Por caixa onde a liberação vale e o modelo do cliente confere por caixa (parte 5g, decisão 1).
  const conferenceMode = modoDaChegadaAvulsa(RECEBIMENTO_POR_CAIXA_LIBERADO, activeCustomer?.profile?.template);
  const [stockId, setStockId] = useState(initialStockId);
  const destinations = stocks ?? [{stock_id: ORIGINAL_STOCK_ID, name: stockDisplayName({customer_code: customerCode})}];
  const destination = destinations.find(stock => stock.stock_id === stockId);
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<ReceiptDraftLine[]>([emptyReceiptLine()]);
  const [activeLineIndex, setActiveLineIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [confirmedDuplicate, setConfirmedDuplicate] = useState("");
  const sending = useRef(false);
  const intent = useRef<ReceiptIntent | null>(null);
  const draftsByStock = useRef(new Map<string, StockReceiptDraft>());
  const session = useRef({ customerCode, revision: 0 });
  if (session.current.customerCode !== customerCode) session.current = { customerCode, revision: session.current.revision + 1 };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // As fotos sobem uma linha por vez (parte 11 do carregamento v2): a linha
  // e o rascunho de quem escolheu. O resultado de um rascunho que já saiu
  // (outro cliente, a chegada criada) não entra em nenhuma linha.
  const linhasAtuais = useRef(lines);
  linhasAtuais.current = lines;
  const alvoDasFotos = useRef<{ index: number; session: typeof session.current } | null>(null);
  const fotos = useFotosDoProduto<ProductPhoto>({
    enviarUma: (arquivo, aoProgredir, sinal) => {
      const alvo = alvoDasFotos.current;
      const linha = alvo ? linhasAtuais.current[alvo.index] : undefined;
      const clientItemCode = linha?.clientCode.trim() || linha?.sku.trim() || `rascunho-${(alvo?.index ?? 0) + 1}`;
      return uploadProductPhoto(arquivo, clientItemCode, customerCode, aoProgredir, sinal);
    },
    aoConcluir: (enviadas) => {
      const alvo = alvoDasFotos.current;
      if (!alvo || !mounted.current || session.current !== alvo.session) return;
      setLines((current) =>
        current.map((currentLine, lineIndex) =>
          lineIndex === alvo.index ? { ...currentLine, photos: [...currentLine.photos, ...enviadas].slice(0, FOTOS_POR_PRODUTO) } : currentLine,
        ),
      );
    },
    aoFalhar: (error) => {
      if (!mounted.current) return;
      toast({ title: "Não consegui anexar a foto", description: getErrorMessage(error), variant: "destructive" });
    },
  });
  const fotosSubindoNa = (index: number) => fotos.enviando && alvoDasFotos.current?.index === index;
  function restoreDraft(draft?: StockReceiptDraft) {
    fotos.limpar();
    alvoDasFotos.current = null;
    setSupplier(draft?.supplier ?? "");
    setInvoiceNumber(draft?.invoiceNumber ?? "");
    setNotes(draft?.notes ?? "");
    setLines(draft?.lines ?? [emptyReceiptLine()]);
    setActiveLineIndex(draft?.activeLineIndex ?? 0);
    setSubmitError(draft?.submitError ?? "");
    setConfirmedDuplicate(draft?.confirmedDuplicate ?? "");
    intent.current = draft?.intent ?? null;
  }
  useEffect(() => {
    draftsByStock.current.clear();
    setStockId(initialStockId);
    restoreDraft();
    sending.current = false;
    setSubmitting(false);
  }, [customerCode, initialStockId]);
  const busy = isPending || submitting;
  const uploadingPhoto = fotos.enviando;

  function changeDestination(nextId: string) {
    if (nextId === stockId || sending.current || isPending || uploadingPhoto) return;
    draftsByStock.current.set(stockId, {
      supplier, invoiceNumber, notes, lines, activeLineIndex, submitError, confirmedDuplicate, intent: intent.current,
    });
    const nextDraft = draftsByStock.current.get(nextId);
    draftsByStock.current.delete(nextId);
    setStockId(nextId);
    restoreDraft(nextDraft);
  }

  const lookupQuery = useQuery({
    queryKey: ["receiving-product-lookup", customerCode, stockId],
    enabled: open,
    staleTime: 60_000,
    queryFn: () => fetchStockProductLookup(customerCode, stockId),
  });
  const productLookup = lookupQuery.data ?? [];
  // Antes de o catálogo chegar (ou quando ele não vem), a tela não diz que o
  // produto não existe nem oferece o cadastro novo
  // (docs/plataforma/diagnostico-carregamento.md, decisão 6 de 06/11/2026).
  // A falha fica na tela enquanto tenta de novo (o react-query zera o erro na nova tentativa sem dado): o aviso com o
  // foco nele não vira "Verificando o catálogo…" no meio da tentativa (carregamento v2, parte 13c).
  const catalogoNaTela = useLeituraComFalha(lookupQuery);
  const catalogoLido = lookupQuery.data !== undefined;
  const linhaAberta = lines[activeLineIndex];
  // "Verificando o catálogo…" que apareceu na linha aberta fica o mínimo de 500 ms antes de a falha tomar o lugar.
  const catalogoFalhou = useFalhaDoCatalogo(
    !catalogoLido && catalogoNaTela.isError,
    !catalogoLido && Boolean(linhaAberta && (linhaAberta.clientCode.trim() || linhaAberta.sku.trim())),
  );
  const estadoDoCatalogo: "lendo" | "falhou" | "pronto" = catalogoLido ? "pronto" : catalogoFalhou ? "falhou" : "lendo";

  function updateLine(index: number, patch: Partial<ReceiptDraftLine>) {
    setLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch } : line,
      ),
    );
  }

  function applyExistingProduct(index: number, product: ProductLookupItem) {
    updateLine(index, {
      photoContext: photoContextFromRecord(product.source),
      sku: product.skuCode,
      clientCode: product.clientCode,
      product: product.productName,
      unitCost: product.unitCost > 0 ? String(product.unitCost) : "",
      createNew: false,
    });
  }

  function removeLine(index: number) {
    // As fotos não enviadas da linha saem com ela; as das linhas de baixo acompanham a linha.
    const alvo = alvoDasFotos.current;
    if (alvo?.index === index) {
      fotos.limpar();
      alvoDasFotos.current = null;
    } else if (alvo && alvo.index > index) {
      alvoDasFotos.current = { ...alvo, index: alvo.index - 1 };
    }
    setActiveLineIndex((current) =>
      current > index ? current - 1 : Math.min(current, Math.max(0, lines.length - 2)),
    );
    setLines((current) =>
      current.length === 1
        ? [emptyReceiptLine()]
        : current.filter((_, lineIndex) => lineIndex !== index),
    );
  }

  function addPhotos(index: number, files: FileList | null) {
    const selected = Array.from(files ?? []);
    if (!selected.length || fotos.enviando) return;
    const mesmaLinha = alvoDasFotos.current?.index === index && alvoDasFotos.current.session === session.current;
    // As não enviadas de outra linha saem: o "Tentar de novo" delas levaria a foto para a linha errada.
    if (!mesmaLinha) fotos.limpar();
    alvoDasFotos.current = { index, session: session.current };
    const pendentes = mesmaLinha ? fotos.itens.filter((item) => item.estado === "erro").length : 0;
    fotos.escolher(selected, FOTOS_POR_PRODUTO - (lines[index]?.photos.length ?? 0) - pendentes);
  }

  // Duas linhas do mesmo produto, mesmo que por códigos diferentes (o do
  // cliente numa, o de barras na outra), são uma linha só.
  function lineIdentity(line: ReceiptDraftLine) {
    const existing = findExistingProduct(line, productLookup);
    return existing
      ? `cadastro:${existing.id}`
      : normalizeProductKey(line.clientCode || line.sku);
  }

  function sameProduct(line: ReceiptDraftLine, other: ReceiptDraftLine) {
    if (lineIdentity(line) === lineIdentity(other)) return true;
    const barcode = barcodeKey(line.barcode);
    return Boolean(barcode) && barcode === barcodeKey(other.barcode);
  }

  const draftSignature = JSON.stringify({ customerCode, stockId, supplier: supplier.trim(), invoiceNumber: invoiceNumber.trim(), notes: notes.trim(), conferenceMode, lines });
  const retryingIntent = intent.current?.signature === draftSignature;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || isPending) return;
    // Uma resposta perdida pode atualizar catálogo/fila. A mesma intenção
    // repete o payload congelado antes de revalidar esses dados externos.
    if (!retryingIntent) {
      if (!destination || estadoDoCatalogo !== "pronto") return;
      if (duplicates.length > 0 && confirmedDuplicate !== duplicateSignature) return;
      const hasInvalidLine = lines.some((line, index) => {
        const currentKey = normalizeProductKey(line.clientCode || line.sku);
        const quantity = Number(line.quantity);
        const duplicateInDraft =
          currentKey &&
          lines.some(
            (otherLine, otherIndex) =>
              otherIndex !== index && sameProduct(line, otherLine),
          );
        const existing = findExistingProduct(line, productLookup);
        return (
          !currentKey ||
          !Number.isFinite(quantity) ||
          quantity <= 0 ||
          duplicateInDraft ||
          (!existing && line.createNew && !line.product.trim()) ||
          (!existing &&
            line.createNew &&
            (!line.category.trim() ||
              !Number.isFinite(Number(line.unitCost)) ||
              Number(line.unitCost) <= 0 ||
              line.photos.length === 0 ||
              fotosSubindoNa(lines.indexOf(line)))) ||
          (!existing && !line.createNew) ||
          (existing && line.createNew) ||
          Boolean(problemaDoNomeDaLinha(line, existing))
        );
      });

      if (hasInvalidLine) return;

      const items = lines
        .map((line) => {
          const existing = findExistingProduct(line, productLookup);
          return {
            // Produto novo não leva SKU: as Functions geram na sigla do cliente.
            sku_code: existing?.skuCode || undefined,
            client_item_code: existing?.clientCode || line.clientCode.trim(),
            product_name: existing?.productName || line.product.trim(),
            category: line.category.trim() || undefined,
            barcode: line.barcode.trim() || undefined,
            brand: line.brand.trim() || undefined,
            size: line.size.trim() || undefined,
            color: line.color.trim() || undefined,
            photo_urls: line.photos.map((photo) => photo.fileUrl),
            photo_storage_paths: line.photos.map((photo) => photo.storagePath),
            quantity: Number(line.quantity),
            unit_cost: line.unitCost.trim()
              ? Number(line.unitCost)
              : existing?.unitCost || undefined,
            // Na chegada por caixa, toda linha entra no RECEBIMENTO (parte 4a).
            location_id: conferenceMode ? "RECEBIMENTO" : line.location.trim() || "RECEBIMENTO",
            product_registration: existing ? "existing" : "new",
          };
        })
        .filter((line) => line.product_name && line.quantity > 0);

      if (!items.length) return;

      const draft = {
        customer_code: customerCode,
        stock_id: stockId,
        supplier: supplier.trim() || undefined,
        invoice_number: invoiceNumber.trim() || undefined,
        notes: notes.trim() || undefined,
        priority: "normal",
        conference_mode: conferenceMode,
        items,
      };
      intent.current = { signature: draftSignature, payload: { ...draft, received_at: new Date().toISOString(), idempotency_key: crypto.randomUUID() } };
    }
    const submittedSession = session.current;
    const submittedIntent = intent.current!;
    sending.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      await onCreate(submittedIntent.payload);
      if (mounted.current && session.current === submittedSession) {
        restoreDraft();
        onOpenChange(false);
      }
    } catch (error) {
      // A recusa do servidor encerra a intenção (nada foi gravado): o próximo envio revalida e leva chave nova. O
      // resultado incerto a guarda, e a repetição manda o mesmo pedido (carregamento v2, parte 13k).
      if (desfechoDoErro(error) === "recusado" && intent.current === submittedIntent) intent.current = null;
      if (mounted.current && session.current === submittedSession) setSubmitError(getErrorMessage(error));
    } finally {
      if (mounted.current && session.current === submittedSession) {
        sending.current = false;
        setSubmitting(false);
      }
    }
  }

  const duplicateDraft = {
    customer_code: customerCode,
    invoice_number: invoiceNumber,
    items: lines.map((line) => {
      const existing = findExistingProduct(line, productLookup);
      return { sku_code: existing?.skuCode || line.sku, client_item_code: existing?.clientCode || line.clientCode,
        quantity: Number(line.quantity), size: existing?.size || line.size, color: existing?.color || line.color };
    }),
  };
  const duplicates = possiveisChegadasDuplicadas(receipts.filter(receipt => recordStockId(receipt) === stockId), duplicateDraft);
  const duplicateSignature = JSON.stringify({ ...duplicateDraft, stock_id: stockId });
  const duplicateConfirmed = confirmedDuplicate === duplicateSignature;

  const lineIssues = lines.map((line, index) => {
    const currentKey = normalizeProductKey(line.clientCode || line.sku);
    const quantity = Number(line.quantity);
    const duplicateInDraft = Boolean(
      currentKey &&
        lines.some(
          (otherLine, otherIndex) =>
            otherIndex !== index && sameProduct(line, otherLine),
        ),
    );
    const existing = findExistingProduct(line, productLookup);
    return {
      duplicateInDraft,
      existing,
      hasCode: Boolean(currentKey),
      invalidQuantity: !Number.isFinite(quantity) || quantity <= 0,
      missingProduct: !existing && line.createNew && !line.product.trim(),
      missingNewProductData:
        !existing &&
        line.createNew &&
        (!line.category.trim() ||
          !Number.isFinite(Number(line.unitCost)) ||
          Number(line.unitCost) <= 0 ||
          line.photos.length === 0),
      problemaDoNome: problemaDoNomeDaLinha(line, existing),
      photoUploading: fotosSubindoNa(index),
    };
  });
  const canSubmit = Boolean(destination) &&
    estadoDoCatalogo === "pronto" &&
    lines.some((line) => line.clientCode.trim() || line.sku.trim()) &&
    lineIssues.every(
      (issue, index) =>
        issue.hasCode &&
        !issue.invalidQuantity &&
        !issue.missingProduct &&
        !issue.missingNewProductData &&
        !issue.problemaDoNome &&
        !issue.photoUploading &&
        !issue.duplicateInDraft &&
        (Boolean(issue.existing) || lines[index]?.createNew) &&
        !(issue.existing && lines[index]?.createNew),
    );
  // A mensagem do nome aparece na linha aberta no editor, depois de a pessoa parar de digitar.
  const problemaDaLinhaAberta = useProblemaAoParar(lineIssues[activeLineIndex]?.problemaDoNome ?? null, String(activeLineIndex));
  const receiptDraftSummary = lines.reduce(
    (acc, line, index) => {
      const quantity = Number(line.quantity);
      if (Number.isFinite(quantity) && quantity > 0) acc.quantity += quantity;
      if (lineIssues[index]?.existing) acc.existing += 1;
      if (line.createNew && !lineIssues[index]?.existing) acc.newProducts += 1;
      return acc;
    },
    { quantity: 0, existing: 0, newProducts: 0 },
  );

  return (
    <Dialog open={open} ocupado={busy || fotos.enviando} onOpenChange={(next) => { if (!sending.current) onOpenChange(next); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-6xl" aria-describedby={undefined}>
        <DialogHeader className="flex-row flex-wrap items-center gap-2 space-y-0">
          <DialogTitle>Registrar chegada avulsa · {activeCustomer.name}</DialogTitle>
          {conferenceMode ? (
            <Badge variant="outline" className="border-info-soft-border bg-info-soft text-info-soft-foreground">
              Conferência por caixa
            </Badge>
          ) : null}
        </DialogHeader>
        <form className="space-y-5" onSubmit={submit}>
          <fieldset className="min-w-0 space-y-5" disabled={busy}>
          <StockSelect
            label="Estoque de destino"
            stocks={destinations}
            stockId={destination?.stock_id || ""}
            onChange={changeDestination}
            disabled={busy || uploadingPhoto}
          />
          {stockError && <div role="alert" className="flex items-center gap-2 text-sm text-destructive">{stockError.message}
            <Button type="button" variant="outline" size="sm" onClick={onRetryStocks}>Recarregar estoques</Button></div>}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="chegada-fornecedor">Fornecedor</Label>
              <Input
                id="chegada-fornecedor"
                value={supplier}
                onChange={(event) => setSupplier(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="chegada-documento">NF / pedido</Label>
              <Input
                id="chegada-documento"
                value={invoiceNumber}
                onChange={(event) => setInvoiceNumber(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <Label>Itens recebidos</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setActiveLineIndex(lines.length);
                  setLines((current) => [...current, emptyReceiptLine()]);
                }}
              >
                Adicionar linha
              </Button>
            </div>
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
              <div className="space-y-2" aria-label="Linhas da chegada">
                {lines.map((line, index) => {
                  const issue = lineIssues[index];
                  const existing = issue?.existing;
                  const status = issue?.duplicateInDraft
                    ? "Produto repetido"
                    : issue?.invalidQuantity
                      ? "Quantidade inválida"
                      : !existing && estadoDoCatalogo !== "pronto" && (line.clientCode.trim() || line.sku.trim())
                        ? estadoDoCatalogo === "lendo" ? "Verificando o catálogo" : "Sem catálogo"
                        : issue?.missingProduct || issue?.missingNewProductData || issue?.problemaDoNome
                        ? "Cadastro incompleto"
                        : existing
                          ? "Cadastro encontrado"
                          : line.createNew ? "Produto novo confirmado" : "Identificação pendente";
                  return (
                    <button
                      key={index}
                      type="button"
                      aria-pressed={activeLineIndex === index}
                      aria-controls="receipt-product-editor"
                      onClick={() => setActiveLineIndex(index)}
                      className={cn(
                        "w-full rounded-lg border p-4 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco",
                        activeLineIndex === index ? "border-primary bg-primary/5" : "border-border bg-card hover:bg-muted",
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>Linha {index + 1}</span>
                        <span>{status}</span>
                      </div>
                      <p className="mt-2 break-words text-sm font-semibold text-foreground">
                        {existing?.productName || line.product || "Identificar produto"}
                      </p>
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        Cód. cliente: {existing?.clientCode || line.clientCode || "Não informado"}
                      </p>
                      {existing?.skuCode ? <p className="mt-1 break-words text-xs text-muted-foreground">SKU: {existing.skuCode}</p> : null}
                      <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm text-foreground">
                        <span>{[existing?.size || line.size, existing?.color || line.color].filter(Boolean).join(" · ")}</span>
                        <span>{line.quantity || "0"} un.</span>
                      </div>
                    </button>
                  );
                })}
              </div>
              <section id="receipt-product-editor" aria-labelledby="receipt-editor-heading" className="min-w-0 space-y-3">
                <h3 id="receipt-editor-heading" className="text-base font-semibold text-foreground">Identificar produto · Linha {activeLineIndex + 1}</h3>
                {lines.map((line, index) => {
                  if (index !== activeLineIndex) return null;
                  const issue = lineIssues[index];
                  const existing = issue?.existing;
                  const mustCreate =
                    !existing && Boolean(line.clientCode.trim() || line.sku.trim());
                  const problemaNoTamanho =
                    problemaDaLinhaAberta && campoDoProblemaDoNome(problemaDaLinhaAberta) === "tamanho" ? problemaDaLinhaAberta : null;
                  const problemaNoNome = problemaDaLinhaAberta && !problemaNoTamanho ? problemaDaLinhaAberta : null;
                  return (
                    <div
                      key={index}
                      className={cn(
                        "rounded-lg border bg-card p-3",
                        issue?.duplicateInDraft || (existing && line.createNew)
                          ? "border-destructive/25 bg-destructive/5"
                          : existing
                            ? "border-primary/25 bg-primary/5"
                            : mustCreate && !line.createNew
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
                              produto repetido nesta NF
                            </Badge>
                          ) : issue?.invalidQuantity ? (
                            <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
                              quantidade inválida
                            </Badge>
                          ) : issue?.missingProduct ? (
                            <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
                              informe o produto
                            </Badge>
                          ) : issue?.missingNewProductData ? (
                            <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
                              complete cadastro e foto
                            </Badge>
                          ) : existing ? (
                            <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary-texto">
                              produto existente
                            </Badge>
                          ) : line.createNew ? (
                            <Badge variant="outline" className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
                              novo cadastro
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
                              localizar ou cadastrar
                            </Badge>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-9"
                          aria-label={`Excluir linha ${index + 1}`}
                          disabled={isPending || fotos.enviando}
                          onClick={() => removeLine(index)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="space-y-1.5 text-sm text-foreground">
                          <span>Cód. cliente, SKU ou barras</span>
                          <Input
                            value={line.clientCode}
                            onChange={(event) => {
                              const clientCode = event.target.value;
                              // Só o código novo dá o Tamanho; o do cadastro já tem o dele.
                              const novo = estadoDoCatalogo === "pronto" && !findExistingProduct({ ...line, clientCode, sku: "" }, productLookup);
                              updateLine(index, {
                                clientCode,
                                sku: "",
                                createNew: false,
                                ...tamanhoDaLinhaPeloCodigo(line, novo ? clientCode : ""),
                              });
                            }}
                            placeholder="Cód. cliente, SKU ou barras"
                            id={`chegada-codigo-${index}`}
                            aria-label={`Código do produto da linha ${index + 1}`}
                          />
                        </label>
                        {/* O SKU não se digita: é o do cadastro achado ou o gerado ao salvar. */}
                        <label className="space-y-1.5 text-sm text-foreground">
                          <span>SKU</span>
                          <Input
                            value={existing?.skuCode ?? ""}
                            readOnly
                            tabIndex={-1}
                            className="bg-muted"
                            placeholder={line.createNew ? "Gerado ao salvar" : "SKU"}
                            aria-label={`SKU da linha ${index + 1}`}
                          />
                        </label>
                        <div className="space-y-1.5">
                          <label className="block space-y-1.5 text-sm text-foreground">
                            <span>Produto</span>
                            <Input
                              value={line.product}
                              onChange={(event) => updateLine(index, { product: event.target.value })}
                              placeholder="Produto"
                              className="aria-[invalid=true]:border-destructive"
                              {...atributosDoProblema(problemaNoNome, `receipt-line-${index}-product`)}
                            />
                          </label>
                          {problemaNoNome ? (
                            <p id={`receipt-line-${index}-product-problema`} className="text-xs font-medium text-destructive">{problemaNoNome.mensagem}</p>
                          ) : null}
                        </div>
                        <label className="space-y-1.5 text-sm text-foreground">
                          <span>Quantidade</span>
                          <Input
                            value={line.quantity}
                            onChange={(event) => updateLine(index, { quantity: event.target.value })}
                            type="number"
                            min="1"
                            placeholder="Qtde"
                          />
                        </label>
                        <label className="space-y-1.5 text-sm text-foreground">
                          <span>Custo unitário</span>
                          <Input
                            value={line.unitCost}
                            onChange={(event) => updateLine(index, { unitCost: event.target.value })}
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="Custo"
                          />
                        </label>
                        {conferenceMode ? null : (
                          <label className="space-y-1.5 text-sm text-foreground">
                            <span>Local</span>
                            <Input
                              value={line.location}
                              onChange={(event) => updateLine(index, { location: event.target.value })}
                              placeholder="Local"
                            />
                          </label>
                        )}
                      </div>

                      {existing ? (
                        <div className="mt-3">
                          <ProductIdentityCard product={existing} onSelect={() => applyExistingProduct(index, existing)} />
                        </div>
                      ) : mustCreate && estadoDoCatalogo === "lendo" ? (
                        <div className="mt-3">
                          <CatalogoVerificando />
                        </div>
                      ) : mustCreate && estadoDoCatalogo === "falhou" ? (
                        <div className="mt-3">
                          <CatalogoIndisponivel
                            leitura={lookupQuery}
                            erro={catalogoNaTela.error}
                            mensagem="Não consegui carregar o catálogo. O cadastro de produto novo foi bloqueado para evitar duplicidade."
                            focoAoSair={`chegada-codigo-${index}`}
                          />
                        </div>
                      ) : mustCreate ? (
                        <div className="mt-3">
                          <NewProductNotice
                            confirmed={line.createNew}
                            note="SKU gerado ao salvar o novo cadastro."
                            onToggle={() =>
                              updateLine(index, line.createNew
                                ? { createNew: false }
                                : { createNew: true, ...tamanhoDaLinhaPeloCodigo(line, line.clientCode) })
                            }
                          />
                        </div>
                      ) : null}

                      {line.createNew && !existing && estadoDoCatalogo === "pronto" ? (
                        <div className="mt-3 space-y-3 rounded-lg border border-border bg-card p-3">
                          <div>
                            <div className="text-sm font-semibold text-foreground">
                              Cadastro do novo produto
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground">
                              Categoria, custo e ao menos uma foto são obrigatórios.
                            </p>
                          </div>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1.5 text-sm text-foreground">
                              <span>Categoria *</span>
                              <Input
                                value={line.category}
                                onChange={(event) =>
                                  updateLine(index, { category: event.target.value })
                                }
                                placeholder="Categoria *"
                              />
                            </label>
                            <label className="space-y-1.5 text-sm text-foreground">
                              <span>Marca</span>
                              <Input
                                value={line.brand}
                                onChange={(event) =>
                                  updateLine(index, { brand: event.target.value })
                                }
                                placeholder="Marca"
                              />
                            </label>
                            <div className="space-y-1.5">
                              <label className="block space-y-1.5 text-sm text-foreground">
                                <span>Tamanho</span>
                                <Input
                                  value={line.size}
                                  onChange={(event) =>
                                    updateLine(index, { size: event.target.value })
                                  }
                                  placeholder="Tamanho"
                                  className="aria-[invalid=true]:border-destructive"
                                  {...atributosDoProblema(problemaNoTamanho, `receipt-line-${index}-size`)}
                                />
                              </label>
                              {problemaNoTamanho ? (
                                <p id={`receipt-line-${index}-size-problema`} className="text-xs font-medium text-destructive">{problemaNoTamanho.mensagem}</p>
                              ) : null}
                            </div>
                            <label className="space-y-1.5 text-sm text-foreground">
                              <span>Cor</span>
                              <Input
                                value={line.color}
                                onChange={(event) =>
                                  updateLine(index, { color: event.target.value })
                                }
                                placeholder="Cor"
                              />
                            </label>
                            <label className="space-y-1.5 text-sm text-foreground">
                              <span>Código de barras</span>
                              <Input
                                value={line.barcode}
                                onChange={(event) =>
                                  updateLine(index, { barcode: event.target.value })
                                }
                                placeholder="Código de barras"
                              />
                            </label>
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            <label
                              htmlFor={`receipt-photo-${index}`}
                              className={cn(
                                "inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted",
                                fotos.enviando && "pointer-events-none opacity-60",
                              )}
                            >
                              <Camera className="size-4" />
                              Fotografar ou anexar
                            </label>
                            <input
                              id={`receipt-photo-${index}`}
                              type="file"
                              accept="image/*"
                              capture="environment"
                              multiple
                              // Ocupado não é desabilitado: com disabled, o foco que estava aqui caía no corpo.
                              aria-disabled={fotos.enviando || undefined}
                              className="sr-only"
                              onClick={(event) => {
                                if (fotos.enviando) event.preventDefault();
                              }}
                              onChange={(event) => {
                                addPhotos(index, event.target.files);
                                event.currentTarget.value = "";
                              }}
                            />
                            <span className="text-xs text-muted-foreground">
                              {line.photos.length}/8 foto(s)
                            </span>
                          </div>
                          {/* O progresso fica acima das fotos da linha, como na Contagem: no fim, elas entram embaixo dele, e ele não sai do lugar. */}
                          {alvoDasFotos.current?.index === index ? <ProgressoDasFotosDoProduto fotos={fotos} /> : null}
                          {line.photos.length ? (
                            <div className="flex flex-wrap gap-2">
                              {line.photos.map((photo, photoIndex) => (
                                <div
                                  key={photo.storagePath}
                                  className="group relative size-20 overflow-hidden rounded-md border border-border bg-muted"
                                >
                                  <img
                                    src={photo.fileUrl}
                                    alt={`Foto ${photoIndex + 1} de ${line.product || "produto"}`}
                                    className="size-full object-cover"
                                  />
                                  <button
                                    type="button"
                                    className="absolute right-1 top-1 flex size-7 items-center justify-center rounded-full bg-card text-foreground shadow-sm"
                                    aria-label={`Remover foto ${photoIndex + 1}`}
                                    onClick={() =>
                                      updateLine(index, {
                                        photos: line.photos.filter(
                                          (_, currentIndex) => currentIndex !== photoIndex,
                                        ),
                                      })
                                    }
                                  >
                                    <Trash2 className="size-3.5" />
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : null}
                          {line.photos.length ? <ProductPhotoStudio key={`${customerCode}:${index}:${line.clientCode}`} photos={line.photos} customerCode={customerCode} productName={line.product} category={line.category} context={{ ...line.photoContext, description: line.product, size: line.size || line.photoContext?.size, color: line.color || line.photoContext?.color, brand: line.brand || line.photoContext?.brand }} disabled={isPending || fotosSubindoNa(index)}
                            onApprove={(generated, primaryUrl) => setLines((current) => current.map((entry, entryIndex) => {
                              if (entryIndex !== index) return entry;
                              const merged = [...entry.photos, ...generated];
                              return { ...entry, photos: primaryUrl ? [...merged.filter((photo) => photo.fileUrl === primaryUrl), ...merged.filter((photo) => photo.fileUrl !== primaryUrl)] : merged };
                            }))} /> : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            </div>
          </div>

          <div className="space-y-2">
            <Label>Observações</Label>
            <Textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Volumes, contato, avaria aparente, falta de NF…"
            />
          </div>

          <div className="grid gap-2 rounded-lg border border-border bg-card p-3 text-sm md:grid-cols-3">
            <div>
              <div className="text-xs text-muted-foreground">Peças esperadas</div>
              <div className="mt-1 font-semibold text-foreground">
                {formatNumber(receiptDraftSummary.quantity)} un.
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Produtos existentes</div>
              <div className="mt-1 font-semibold text-foreground">
                {estadoDoCatalogo === "pronto" ? formatNumber(receiptDraftSummary.existing) : "—"}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Novos cadastros</div>
              <div className="mt-1 font-semibold text-foreground">
                {estadoDoCatalogo === "pronto" ? formatNumber(receiptDraftSummary.newProducts) : "—"}
              </div>
            </div>
          </div>

          {duplicates.length > 0 && !retryingIntent ? (
            <Alert>
              <AlertTriangle className="size-4" />
              <AlertTitle>Possível duplicidade nos recebimentos carregados</AlertTitle>
              <AlertDescription className="space-y-2">
                <p>Mesmo documento e itens declarados.</p>
                {duplicates.map((task) => (
                  <div key={task.id} className="flex flex-wrap items-center gap-2">
                    <span>{[getTaskTitle(task), task.supplier, `NF ${task.invoice_number}`, `${formatNumber(task.quantity ?? task.total_units ?? 0)} un.`, statusLabel(task.status), task.created_at ? formatDate(task.created_at) : null].filter(Boolean).join(" · ")}</span>
                    {onOpenReceipt ? <Button type="button" variant="outline" size="sm" onClick={() => { onOpenReceipt(task); onOpenChange(false); }}>Abrir recebimento</Button> : null}
                  </div>
                ))}
                <Button feedbackDeAcao type="button" variant="outline" onClick={() => setConfirmedDuplicate(duplicateSignature)} disabled={duplicateConfirmed}>
                  {duplicateConfirmed ? "Outra entrega confirmada" : "Registrar outra entrega"}
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {submitError ? <Alert variant="destructive"><AlertTitle>Não consegui criar a conferência</AlertTitle><AlertDescription>{submitError}</AlertDescription></Alert> : null}
          </fieldset>
          {/* O rodapé fica fora do fieldset que desliga o formulário durante o envio: o Cancelar e o "Criar conferência"
              ficam ocupados, não desabilitados, e o foco fica no botão tocado (carregamento v2, parte 13c; o que a 13a
              deixou aberto). As fotos que sobem e o envio seguram o diálogo. */}
          <DialogFooter>
            <DialogCancelar onClick={() => onOpenChange(false)} />
            <BotaoDeAcao
              type="submit"
              estado={busy ? "andamento" : "repouso"}
              icone={<PackageOpen aria-hidden="true" />}
              rotulo={retryingIntent ? "Tentar de novo" : "Criar conferência"}
              andamento="Criando…"
              bloqueado={!busy && (fotos.enviando || (!retryingIntent && (!canSubmit || (duplicates.length > 0 && !duplicateConfirmed))))}
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function sourceText(source: AnyRecord, ...keys: string[]) {
  return coerceText(...keys.map((key) => source[key]));
}

export function sourcePhotos(source: AnyRecord): ProductPhoto[] {
  const urls = Array.isArray(source.photo_urls)
    ? source.photo_urls.filter((value): value is string => typeof value === "string")
    : [];
  const paths = Array.isArray(source.photo_storage_paths)
    ? source.photo_storage_paths.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
  return urls.map((fileUrl, index) => ({
    fileName: `foto-${index + 1}`,
    fileUrl,
    storagePath: photoPathFromUrl(fileUrl) || paths[index] || `catalog:${fileUrl}`,
  }));
}

/** URL is authoritative when legacy records have missing or reordered paths. */
function photoPathFromUrl(fileUrl: string) {
  try {
    const url = new URL(fileUrl);
    if (url.hostname === "firebasestorage.googleapis.com") {
      const match = url.pathname.match(/^\/v0\/b\/[^/]+\/o\/(.+)$/);
      return match ? decodeURIComponent(match[1]!) : "";
    }
    if (url.hostname === "storage.googleapis.com") {
      return decodeURIComponent(url.pathname.split("/").slice(2).join("/"));
    }
  } catch { /* Keep the historical fallback for non-Storage images. */ }
  return "";
}


/** A linha da conferência já fechada: produto, código, esperado e o que foi contado, sem campos. */
function LinhaConferida({
  item,
  line,
  expected,
  badge,
}: {
  item: WarehouseTaskItem;
  line: { receivedQty: string; location: string; unitCost: string } | undefined;
  expected: number;
  badge: ReactNode;
}) {
  const dados: Array<[string, string]> = [
    ["Físico", line?.receivedQty.trim() ? `${formatNumber(Number(line.receivedQty))} un.` : "—"],
    ["Local", line?.location || "—"],
  ];
  if (line?.unitCost.trim()) dados.push(["Custo", line.unitCost]);
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="truncate text-sm font-medium text-foreground">
          {item.product_name || item.name || item.description || item.sku || item.sku_code}
        </div>
        {badge}
      </div>
      <div className="mt-1 text-xs text-muted-foreground">
        {item.client_item_code || item.sku || item.sku_code || "sem código"} · esperado {formatNumber(Number(expected))} un.
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {dados.map(([rotulo, valor]) => (
          <div key={rotulo} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{rotulo}</dt>
            <dd className="mt-1 truncate text-sm font-medium text-foreground">{valor}</dd>
          </div>
        ))}
      </dl>
      {item.notes ? <p className="mt-2 text-xs text-muted-foreground">{item.notes}</p> : null}
    </div>
  );
}

/** As linhas da conferência como a ficha as traz: o físico só da linha já conferida, e sem a observação nem o código. */
function linhasDaConferencia(items: NonNullable<WarehouseTask["items"]>) {
  return items.map((item) => ({
    id: item.id || "",
    receivedQty:
      typeof item.received_qty === "number" &&
      ["ok", "short", "over", "divergent"].includes(normalizeStatus(item.conference_status))
        ? String(item.received_qty)
        : "",
    location: item.location || "RECEBIMENTO",
    unitCost: typeof item.unit_cost === "number" && item.unit_cost > 0 ? String(item.unit_cost) : "",
    notes: "",
    code: "",
    photo: null as ProductPhoto | null,
  }));
}

/** A chave da gravação da conferência da chegada: a ficha espera por ela para concluir a entrada. */
export function chaveDaConferencia(taskId: string) {
  return ["salvar-conferencia", taskId] as const;
}

export function ReceivingConferenceSection({
  task,
  concluindo = false,
  onConferenciaPendente,
}: {
  onConferenciaPendente?: (pending: boolean) => void;
  task: WarehouseTask;
  /** A entrada está sendo concluída: a conferência espera. */
  concluindo?: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [lines, setLines] = useState(() => linhasDaConferencia(task.items ?? []));
  const boxInputId = useId();
  const [boxDraft, setBoxDraft] = useState<{ receipt: string; value: string } | null>(null);
  const boxDraftValue = boxDraft?.receipt === task.id ? boxDraft.value : undefined;
  const boxValue = boxDraftValue ?? String(task.confirmed_box_count ?? "");
  const invalidBoxCount = boxValue !== "" && (!/^\d+$/.test(boxValue) || !Number.isSafeInteger(Number(boxValue)));
  // A releitura da ficha (o intervalo de 60 s do Receber, a volta da rede, o Atualizar) traz as linhas do servidor, mas
  // não apaga o que só a pessoa tem: a observação e o código da etiqueta não voltam na ficha. Sem isso, a conferência
  // que valeu sem resposta, relida, virava outro pedido (chave nova) e gravava de novo (carregamento v2, parte 13k).
  // Outra chegada recomeça as linhas.
  const chegadaDasLinhas = useRef(task.id);
  useEffect(() => {
    const mesmaChegada = chegadaDasLinhas.current === task.id;
    chegadaDasLinhas.current = task.id;
    setLines((atuais) => {
      const daFicha = linhasDaConferencia(task.items ?? []);
      if (!mesmaChegada) return daFicha;
      const digitadas = new Map(atuais.filter((linha) => linha.id).map((linha) => [linha.id, linha]));
      return daFicha.map((linha) => {
        const antes = digitadas.get(linha.id);
        return antes ? { ...linha, notes: antes.notes, code: antes.code, photo: antes.photo } : linha;
      });
    });
  }, [task.id, task.items]);

  const [photoLineId, setPhotoLineId] = useState("");
  const photoTarget = useRef<{ taskId: string; lineId: string; customer: string } | null>(null);
  const photos = useFotosDoProduto<ProductPhoto>({
    enviarUma: (file, progress, signal) => {
      const target = photoTarget.current;
      if (!target) throw new Error("Linha de recebimento indisponível.");
      return uploadProductPhoto(file, target.lineId, target.customer, progress, signal);
    },
    aoConcluir: ([photo]) => {
      const target = photoTarget.current;
      if (!photo || !target || chegadaDasLinhas.current !== target.taskId) return;
      setLines(current => current.map(line => line.id === target.lineId ? {...line, photo} : line));
    },
  });
  useEffect(() => {
    photoTarget.current = null;
    setPhotoLineId("");
    photos.limpar();
  }, [task.id, photos.limpar]);
  const pendingConference = photos.enviando || lines.some(line => line.photo) || boxDraftValue !== undefined;
  useEffect(() => {
    onConferenciaPendente?.(pendingConference);
    return () => onConferenciaPendente?.(false);
  }, [onConferenciaPendente, pendingConference]);

  const conferenceRows = (task.items ?? []).map((item, index) => {
    const line = lines[index];
    const expected = coerceNumber(item.expected_quantity ?? item.quantity);
    const hasPhysicalCount = Boolean(line?.receivedQty.trim());
    const received = hasPhysicalCount ? Number(line?.receivedQty) : Number.NaN;
    const validReceived =
      hasPhysicalCount && Number.isFinite(received) && received >= 0;
    const difference = validReceived ? received - expected : undefined;
    // Aviso do cliente sem código: o conferente lê a etiqueta e informa.
    const needsCode = !(item.sku_code || item.sku || item.client_item_code);
    return { item, line, expected, received, validReceived, difference, needsCode };
  });
  const summary = conferenceRows.reduce(
    (acc, row) => {
      acc.expected += row.expected;
      if (row.validReceived) acc.received += row.received;
      if (typeof row.difference === "number") {
        acc.difference += row.difference;
        if (row.difference !== 0) acc.divergences += 1;
      } else {
        acc.invalid += 1;
      }
      return acc;
    },
    { expected: 0, received: 0, difference: 0, divergences: 0, invalid: 0 },
  );
  const hasInvalidLine =
    !conferenceRows.length ||
    summary.invalid > 0 ||
    conferenceRows.some((row) => !row.line?.id || (row.needsCode && !row.line?.code.trim()));
  const pendingCodes = conferenceRows.filter((row) => row.needsCode && !row.line?.code.trim()).length;
  const hasDivergence = summary.divergences > 0;

  function setLine(index: number, patch: Partial<(typeof lines)[number]>) {
    setLines((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  }

  function conferenceBadge(difference?: number) {
    if (difference === undefined) {
      return (
        <Badge variant="outline" className="border-destructive/20 bg-destructive/10 text-destructive">
          revisar
        </Badge>
      );
    }
    if (difference === 0) {
      return (
        <Badge variant="outline" className="border-primary/20 bg-primary/10 text-primary-texto">
          OK físico
        </Badge>
      );
    }
    if (difference < 0) {
      return (
        <Badge variant="outline" className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
          falta {formatNumber(Math.abs(difference))}
        </Badge>
      );
    }
    return (
      <Badge variant="outline" className="border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
        sobra {formatNumber(difference)}
      </Badge>
    );
  }

  // A conferência com uma chave nova a cada toque gravava de novo, na repetição depois de um resultado incerto, as
  // quantidades e o evento (a chegada já em conferência aceita outra). A tentativa é a chegada e as linhas que vão ao
  // servidor, normalizadas (o custo 12,50 relido como 12,5 é o mesmo pedido); o corpo é o da primeira, com o status que
  // a tela viu, e o servidor devolve o recibo dela, mesmo com a ficha relida (carregamento v2, parte 13k). Depois do
  // resultado incerto, o botão diz "Tentar de novo" enquanto o pedido é o mesmo.
  const tentativaDaConferencia = useTentativaDaEscrita();
  const linhasParaGravar = lines
    .filter((line) => line.id)
    .map((line) => ({
      inbound_item_id: line.id,
      received_qty: Number(line.receivedQty),
      location_id: line.location,
      unit_cost: line.unitCost.trim() ? Number(line.unitCost) : undefined,
      notes: line.notes || undefined,
      client_item_code: line.code.trim() || undefined,
      photo_storage_path: line.photo?.storagePath,
    }));
  const conferencia = {
    lines: linhasParaGravar,
    ...(boxDraftValue !== undefined && { confirmed_box_count: boxDraftValue === "" ? null : Number(boxDraftValue) }),
  };
  const pedidoDaConferencia = { receiptId: receiptIdFromTask(task), ...conferencia };
  const saveConference = useMutation<unknown, Error>({
    mutationKey: chaveDaConferencia(task.id),
    mutationFn: () => {
      const { receiptId } = pedidoDaConferencia;
      return tentativaDaConferencia.enviar(
        pedidoDaConferencia,
        () => ({
          expected_status: normalizeStatus(task.status),
          ...conferencia,
        }),
        (corpo) =>
          fetchJson(`/api/warehouse/receipts/${encodeURIComponent(receiptId)}/conference`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(corpo),
          }),
      );
    },
    onSuccess: async () => {
      setLines(current => current.map(line => line.photo ? {...line, photo: null} : line));
      toast({
        title: "Conferência salva",
        description: hasDivergence
          ? "Divergência registrada. Revise antes de concluir a entrada."
          : "Agora a entrada pode ser concluída para atualizar o estoque.",
      });
      void queryClient.invalidateQueries({ queryKey: ["ai-overview"] });
      // A gravação só acaba quando a bancada relê: até lá, "Concluir entrada" espera, porque a chegada na ficha ainda
      // é a de antes (sem a divergência que pede a justificativa).
      await queryClient.invalidateQueries({ queryKey: ["warehouse-ops"] });
      setBoxDraft(current => current?.receipt === task.id ? null : current);
    },
    onError: (error) => {
      toast({ ...avisoDoErroDaEscrita(error, "Não foi possível salvar a conferência"), description: getErrorMessage(error) });
    },
  });

  if (!task.items?.length) return null;
  // Depois da entrada (ou para quem só consulta), a conferência é só leitura:
  // o que foi contado, onde e por quanto, sem campos que não gravam mais nada.
  const editavel = canAdvanceTask(task);

  return (
    <div className="@container rounded-lg border border-border bg-card p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            Conferência de recebimento
          </h3>
          {editavel ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Salve a quantidade física contada antes de concluir a entrada no estoque.
            </p>
          ) : null}
        </div>
        {/* A conferência se salva na chegada aberta (o servidor só aceita
            "created" e "checking") e por quem opera o armazém. */}
        {editavel ? (
          <div className="flex flex-wrap gap-2">
            <BotaoDeAcao
              size="sm"
              estado={saveConference.isPending ? "andamento" : "repouso"}
              icone={<ClipboardCheck aria-hidden="true" />}
              className="max-md:min-h-11"
              rotulo={tentativaDaConferencia.repete(pedidoDaConferencia) ? "Tentar de novo" : "Salvar conferência"}
              andamento="Salvando…"
              bloqueado={!saveConference.isPending && (hasInvalidLine || invalidBoxCount || concluindo || photos.enviando)}
              onClick={() => saveConference.mutate()}
            />
          </div>
        ) : null}
      </div>

      {task.conference_mode !== "per_box" && (editavel || task.confirmed_box_count != null) && (
        <div className="mt-4 space-y-1.5">
          {editavel ? (
            <>
              <Label htmlFor={boxInputId}>Caixas recebidas</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  id={boxInputId}
                  className="min-h-11 w-28"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={boxValue}
                  aria-invalid={invalidBoxCount || undefined}
                  aria-describedby={invalidBoxCount ? boxInputId + "-erro" : undefined}
                  disabled={saveConference.isPending || concluindo}
                  onChange={e => setBoxDraft({ receipt: task.id, value: e.target.value })}
                />
                {task.declared_box_count != null && boxValue !== String(task.declared_box_count) && (
                  <Button type="button" variant="outline" className="min-h-11"
                    disabled={saveConference.isPending || concluindo}
                    onClick={() => setBoxDraft({ receipt: task.id, value: String(task.declared_box_count) })}>
                    Usar {task.declared_box_count} {task.declared_box_count === 1 ? "caixa" : "caixas"} da nota
                  </Button>
                )}
              </div>
              {invalidBoxCount && <p id={boxInputId + "-erro"} className="text-sm text-destructive">Informe um número inteiro maior ou igual a zero.</p>}
            </>
          ) : (
            <p className="text-sm">Caixas recebidas <strong>{formatNumber(task.confirmed_box_count)}</strong></p>
          )}
        </div>
      )}
      <div className="mt-4 grid grid-cols-2 gap-2 @xl:grid-cols-4">
        <div className="rounded-md border border-border bg-card px-3 py-2">
          <div className="text-xs text-muted-foreground">Esperado</div>
          <div className="mt-1 text-lg font-semibold">{formatNumber(summary.expected)} un.</div>
        </div>
        <div className="rounded-md border border-border bg-card px-3 py-2">
          <div className="text-xs text-muted-foreground">Físico contado</div>
          <div className="mt-1 text-lg font-semibold">{formatNumber(summary.received)} un.</div>
          <div className="mt-1 text-xs text-muted-foreground">
            {formatNumber(conferenceRows.length - summary.invalid)} de {formatNumber(conferenceRows.length)} linha(s)
          </div>
        </div>
        <div className="rounded-md border border-border bg-card px-3 py-2">
          <div className="text-xs text-muted-foreground">Diferença</div>
          <div className={cn(
            "mt-1 text-lg font-semibold",
            summary.difference === 0 ? "text-foreground" : "text-warning-soft-foreground",
          )}>
            {formatDeltaUnits(summary.difference)}
          </div>
        </div>
        <div className="rounded-md border border-border bg-card px-3 py-2">
          <div className="text-xs text-muted-foreground">Divergências</div>
          <div className={cn(
            "mt-1 text-lg font-semibold",
            hasDivergence ? "text-warning-soft-foreground" : "text-foreground",
          )}>
            {formatNumber(summary.divergences)}
          </div>
        </div>
      </div>

      {pendingCodes && editavel ? (
        <Alert className="mt-4 border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Código a definir</AlertTitle>
          <AlertDescription>
            {pendingCodes === 1 ? "1 linha foi avisada" : `${pendingCodes} linhas foram avisadas`} pelo cliente sem o código. Leia a etiqueta e informe o código: se já existir no cadastro, liga ao item; senão, entra como produto novo.
          </AlertDescription>
        </Alert>
      ) : null}

      {hasDivergence && editavel ? (
        <Alert className="mt-4 border-warning-soft-border bg-warning-soft text-warning-soft-foreground">
          <AlertTriangle className="size-4" />
          <AlertTitle>Divergência física detectada</AlertTitle>
          <AlertDescription>
            O estoque será liberado com a quantidade física salva. Registre exceção quando precisar justificar falta, sobra ou avaria.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-4 space-y-3">
        {conferenceRows.map(({ item, line, expected, difference, needsCode }, index) => {
          if (!editavel) {
            return <LinhaConferida key={item.id || index} item={item} line={line} expected={expected} badge={conferenceBadge(difference)} />;
          }
          return (
            <div
              key={item.id || index}
              className={cn(
                "rounded-lg border bg-card p-3",
                difference === undefined
                  ? "border-destructive/20"
                  : difference === 0
                    ? "border-border"
                    : "border-warning-soft-border bg-warning-soft/45",
              )}
            >
              <div className="grid gap-3 @xl:grid-cols-[minmax(0,1.35fr)_104px_120px_120px]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="truncate text-sm font-medium text-foreground">
                      {item.product_name || item.name || item.description || item.sku || item.sku_code}
                    </div>
                    {conferenceBadge(difference)}
                  </div>
                  {needsCode ? (
                    <div className="mt-2 space-y-1">
                      <Label className="text-xs text-warning-soft-foreground">Código da etiqueta · esperado {formatNumber(Number(expected))} un.</Label>
                      <Input
                        value={line?.code ?? ""}
                        onChange={(event) => setLine(index, { code: event.target.value })}
                        placeholder="Código a definir"
                        aria-label="Código da etiqueta"
                        className={cn(!line?.code.trim() && "border-warning")}
                      />
                      {item.notes ? <div className="text-xs text-muted-foreground">{item.notes}</div> : null}
                    </div>
                  ) : (
                    <div className="mt-1 text-xs text-muted-foreground">
                      {item.client_item_code || item.sku || item.sku_code} · esperado {formatNumber(Number(expected))} un.
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 @xl:contents">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Físico</Label>
                  <Input
                    value={line?.receivedQty ?? ""}
                    onChange={(event) => setLine(index, { receivedQty: event.target.value })}
                    type="number"
                    min="0"
                    aria-label="Quantidade conferida"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Local</Label>
                  <Input
                    value={line?.location ?? ""}
                    onChange={(event) => setLine(index, { location: event.target.value })}
                    placeholder="Local"
                    aria-label="Local de recebimento"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Custo</Label>
                  <Input
                    value={line?.unitCost ?? ""}
                    onChange={(event) => setLine(index, { unitCost: event.target.value })}
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Custo"
                    aria-label="Custo unitário"
                  />
                </div>
                </div>
              </div>
              {task.source === "customer_request" && task.customer_code && item.id ? (
                <div className="mt-3 space-y-2">
                  {line?.photo || item.photo_url ? (
                    <div className="flex items-center gap-2">
                      <img src={line?.photo?.fileUrl || item.photo_url!} alt={`Foto de ${item.product_name || item.name || item.client_item_code || "produto"}`} className="h-14 w-14 rounded-md border object-contain" />
                      {line?.photo ? <span className="text-xs text-muted-foreground">Foto pronta para salvar na conferência</span> : null}
                    </div>
                  ) : (
                    <>
                      <Label htmlFor={`foto-conferencia-${item.id}`}>Foto do produto</Label>
                      <Input id={`foto-conferencia-${item.id}`} type="file" accept="image/jpeg,image/png,image/webp"
                        disabled={saveConference.isPending || concluindo || photos.enviando}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file || !item.id || !task.customer_code) return;
                          photos.limpar();
                          photoTarget.current = {taskId: task.id, lineId: item.id, customer: task.customer_code};
                          setPhotoLineId(item.id);
                          photos.escolher([file], 1);
                        }} />
                    </>
                  )}
                  {photoLineId === item.id ? <ProgressoDasFotosDoProduto fotos={photos} /> : null}
                </div>
              ) : null}
              <Textarea
                value={line?.notes ?? ""}
                onChange={(event) => setLine(index, { notes: event.target.value })}
                className="mt-3 min-h-16"
                placeholder="Observação da conferência, avaria, falta ou sobra…"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

