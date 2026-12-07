import { diaIsoValido, erroQuantidadeDeEnvio, hojeNoPortal, quantidadeDeEnvioValida } from "@workspace/dominio";
import { problemaDaData } from "@/lib/portal/data-do-campo";
import { CampoData } from "@/components/portal/campo-data";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useLocation, useSearch } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ClipboardPaste, FileText, Paperclip, Plus, RotateCw, Sparkles, X } from "lucide-react";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { DEMORANDO } from "@/components/ui/carregando-tela";
import { PageHeader } from "@/components/ui/page-header";
import { Spinner } from "@/components/ui/spinner";
import { Dialog, DialogCancelar, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { useEspera } from "@/lib/carregando/use-espera";
import {
  SHIPMENT_STEPS,
  invoiceDraft,
  pendingCodeItem,
  shipmentNameProblem,
  fillIfEmpty,
  parsePastedItems,
  quantidadeEscrita,
  quantidadeParaEscrever,
  splitShipments,
  stageIndex,
  type InvoiceDraftLine,
  type InvoiceReading,
  type ShipmentView,
} from "@/lib/shipments";
import { draftScope, takeDraft, type ShipmentDraft } from "@/lib/agent-draft";
import { envioDoPedido, type EnvioDoPedido } from "@/lib/client-cart";
import { ATTACHMENT_LIMIT_HINT, isAcceptedAttachment, prepareAttachment, uploadAttachment } from "@/lib/shipment-files";
import { usePortalStock, type PortalStock } from "@/lib/portal/stock-context";
import { cn } from "@/lib/utils";

import { ConfirmacaoNaLinha } from "./confirmacao-na-linha";
import {
  ClientDataBoundary,
  clientOverviewQueryKey,
  createClientRequest,
  fetchJson,
  firstText,
  getInventoryItems,
  getRequests,
  inventoryItemClientCode,
  inventoryItemName,
  inventoryItemSku,
  type ClientOverview,
  type ClientRequestAttachment,
  type CreateClientRequestPayload,
  type InventoryItem,
} from "./shared";

/**
 * Envios para a Dutelog: a BTG comprou de um fornecedor que vai entregar no
 * armazém da Dutelog e avisa para a equipe se programar. O aviso não mexe no
 * estoque; só a conferência física na chegada lança saldo.
 */

const integer = new Intl.NumberFormat("pt-BR");

export function ClienteEnvios() {
  const { stock, loading, error } = usePortalStock();
  if (!stock) return (
    <Page title="Envios para a Dutelog" subtitle={loading ? "Consultando os estoques liberados…" : error?.message || "Nenhum estoque liberado. Fale com o responsável pelo seu acesso."} action={null}>
      {null}
    </Page>
  );
  return <EnviosDoEstoque key={stock.id} stock={stock} />;
}

function EnviosDoEstoque({ stock }: { stock: PortalStock }) {
  const { accessKey } = usePortalStock();
  const [, navigate] = useLocation();
  const wantsDraft = new URLSearchParams(useSearch()).get("rascunho") === "1";
  // Rascunho do Agent Dute: abre o aviso já preenchido; quem envia é a pessoa.
  const [initial] = useState(() => (wantsDraft ? takeDraft("envio", undefined, draftScope(accessKey, stock.id)) : null));
  const [creating, setCreating] = useState(Boolean(initial));
  useEffect(() => {
    if (wantsDraft) navigate("/portal/recebimentos", { replace: true });
  }, [wantsDraft, navigate]);
  return (
    <ClientDataBoundary stockId={stock.id} titulo={creating ? "Avisar um envio" : "Envios para a Dutelog"}>
      {(overview) =>
        creating ? (
          <ShipmentForm stock={stock} overview={overview} initial={initial} onClose={() => setCreating(false)} />
        ) : (
          <ShipmentList stock={stock} overview={overview} onCreate={() => setCreating(true)} />
        )
      }
    </ClientDataBoundary>
  );
}

function Page({ title, subtitle, action, children }: { title: string; subtitle: string; action: ReactNode; children: ReactNode }) {
  return (
    <main className="h-full min-h-0 w-full overflow-y-auto px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full flex-col gap-4 pb-8">
        <PageHeader title={title} description={subtitle} actions={action} />
        {children}
      </div>
    </main>
  );
}

// ------------------------------------------------------------------ lista

function ShipmentList({ stock, overview, onCreate }: { stock: PortalStock; overview: ClientOverview; onCreate: () => void }) {
  const { onTheWay, history } = splitShipments(getRequests(overview) as Record<string, unknown>[]);
  return (
    <Page
      title="Envios para a Dutelog"
      subtitle={`Estoque de destino: ${stock.name}`}
      action={
        <Button type="button" className="rounded-xl" onClick={onCreate}>
          <Plus className="h-4 w-4" />
          Avisar um envio
        </Button>
      }
    >
      <Section label={`A caminho${onTheWay.length ? ` · ${onTheWay.length}` : ""}`}>
        {onTheWay.length ? (
          onTheWay.map((view) => <OnTheWayCard key={view.id} view={view} />)
        ) : (
          <p className="rounded-lg border border-dashed border-border bg-card px-5 py-6 text-sm text-muted-foreground">
            Nenhum envio a caminho. Comprou de um fornecedor que vai entregar na Dutelog? Use "Avisar um envio".
          </p>
        )}
      </Section>
      {history.length ? (
        <Section label="Chegaram, recusados e cancelados">
          <ul className="overflow-hidden rounded-lg border border-border bg-card">
            {history.map((view) => (
              <li key={view.id} className="flex items-center justify-between gap-4 border-b border-border/50 px-5 py-3 text-sm last:border-0">
                <span className="min-w-0">
                  <span className="block truncate font-medium">
                    {view.number ? <span className="mr-2 font-semibold">{view.number}</span> : null}
                    {view.title}
                  </span>
                  <span className={cn("block text-xs", view.stage === "rejected" ? "text-destructive-soft-foreground" : "text-muted-foreground")}>
                    {view.detail}
                  </span>
                </span>
                <HistoryBadge view={view} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </Page>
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

function HistoryBadge({ view }: { view: ShipmentView }) {
  if (view.stage === "rejected") return <span className="shrink-0 text-sm font-semibold text-destructive-soft-foreground">Recusado</span>;
  if (view.stage === "cancelled") return <span className="shrink-0 text-sm text-muted-foreground">Cancelado</span>;
  if (!view.received) return <span className="shrink-0 text-sm font-semibold text-success-soft-foreground">Chegou</span>;
  return (
    <span
      className={cn(
        "shrink-0 text-sm font-semibold",
        view.received.tone === "ok" ? "text-success-soft-foreground" : "text-warning-soft-foreground",
      )}
    >
      {view.received.label}
    </span>
  );
}

function OnTheWayCard({ view }: { view: ShipmentView }) {
  const [confirming, setConfirming] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const cancel = useMutation({
    mutationFn: () => fetchJson(`/api/client/shipments/${encodeURIComponent(view.id)}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
    onSuccess: () => {
      setConfirming(false);
      toast({ title: "Aviso cancelado", description: "A Dutelog não vai mais esperar este envio." });
      void queryClient.invalidateQueries({ queryKey: clientOverviewQueryKey });
    },
    onError: (error) => {
      toast({ title: "Não foi possível cancelar", description: error instanceof Error ? error.message : "", variant: "destructive" });
    },
  });
  const step = stageIndex(view.stage);
  return (
    <article className="rounded-lg border border-border bg-card px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="font-semibold">
          {view.number ? <span className="mr-2">{view.number}</span> : null}
          <span className={view.number ? "font-normal text-foreground/80" : undefined}>{view.title}</span>
        </h3>
        <span className="text-sm text-muted-foreground">
          {view.arrival ? (
            <>
              chega <b className="font-semibold text-foreground">{view.arrival}</b>
            </>
          ) : (
            "sem data prevista"
          )}
        </span>
      </div>
      <ol className="mt-3 flex max-w-xl items-start" aria-label={`Etapa: ${SHIPMENT_STEPS[step]}`}>
        {SHIPMENT_STEPS.map((label, index) => {
          const done = index < step;
          const current = index === step;
          return (
            <li key={label} className="flex flex-1 flex-col last:flex-none">
              <div className="flex w-full items-center">
                <span
                  className={cn(
                    "h-3 w-3 shrink-0 rounded-full border-2",
                    done && "border-primary-fundo bg-primary",
                    current && "border-primary bg-card ring-4 ring-primary/15",
                    !done && !current && "border-border bg-card",
                  )}
                />
                {index < SHIPMENT_STEPS.length - 1 ? (
                  <span className={cn("h-0.5 flex-1", done ? "bg-primary" : "bg-border")} />
                ) : null}
              </div>
              <span
                className={cn(
                  "mt-1 pr-2 text-xs",
                  current ? "font-semibold text-primary-texto" : done ? "text-foreground/70" : "text-muted-foreground",
                )}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {view.summary ? <span>{view.summary}</span> : null}
        {view.attachments ? (
          <span className="inline-flex items-center gap-1">
            <Paperclip className="h-3.5 w-3.5" />
            {view.attachments === 1 ? "1 anexo" : `${view.attachments} anexos`}
          </span>
        ) : null}
        <span>{view.detail}</span>
        {view.canCancel ? (
          // A pergunta na linha, com o foco que nunca cai no body (parte 13f).
          <ConfirmacaoNaLinha
            aberta={confirming}
            ocupada={cancel.isPending}
            gatilho="Cancelar aviso"
            pergunta="Cancelar este aviso?"
            confirmar="Cancelar aviso"
            andamento="Cancelando…"
            onAbrir={() => setConfirming(true)}
            onManter={() => setConfirming(false)}
            onConfirmar={() => cancel.mutate()}
            classeDoGatilho="ml-auto font-medium text-primary-texto hover:underline"
            className="ml-auto"
          />
        ) : null}
      </div>
    </article>
  );
}

// -------------------------------------------------------------- formulário

type Line = { id: string; code: string; name: string; quantity: string; supplierCode?: string };

function normalized(value: string) {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
}

let lineSeq = 0;
function newLine(code = "", quantity = ""): Line {
  lineSeq += 1;
  return { id: `l${lineSeq}`, code, name: "", quantity };
}

function catalogIndex(items: InventoryItem[]) {
  const byCode = new Map<string, InventoryItem>();
  for (const item of items) {
    const client = normalized(inventoryItemClientCode(item));
    const sku = normalized(inventoryItemSku(item));
    if (client) byCode.set(client, item);
    if (sku && !byCode.has(sku)) byCode.set(sku, item);
  }
  return byCode;
}

function ShipmentForm({ stock, overview, initial, onClose }: { stock: PortalStock; overview: ClientOverview; initial?: ShipmentDraft | null; onClose: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [supplier, setSupplier] = useState(initial?.fornecedor ?? "");
  const [invoice, setInvoice] = useState(initial?.nota_fiscal ?? "");
  const [arrival, setArrival] = useState(initial?.chegada ?? "");
  const [notes, setNotes] = useState(initial?.observacoes ?? "");
  const [tentouEnviar, setTentouEnviar] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [anexosDoCartao, setAnexosDoCartao] = useState(initial?.anexos ?? []);
  const [lines, setLines] = useState<Line[]>(() =>
    initial?.linhas.length
      ? initial.linhas.map((line) => ({ ...newLine(line.codigo ?? "", line.quantidadeDigitada ?? quantidadeParaEscrever(line.quantidade)), name: line.nome ?? "" }))
      : [newLine()],
  );
  const [pasting, setPasting] = useState(false);
  const [invoiceReading, setInvoiceReading] = useState<InvoiceReading | null>(null);
  const [reading, setReading] = useState(false);
  // Reduzindo scan grande no navegador antes de subir.
  const [preparing, setPreparing] = useState(false);
  // Arquivo que o Agent Dute já leu com sucesso.
  const [readFile, setReadFile] = useState<File | null>(null);
  // Arquivo já enviado (ao ler a nota ou numa tentativa do aviso) não sobe de novo.
  const uploaded = useRef(new Map<File, ClientRequestAttachment>());
  // A nova tentativa do mesmo aviso (a resposta se perdeu) repete a chave, e o
  // servidor devolve o aviso gravado em vez de abrir outro. O aviso mudado é
  // outro envio, com outra chave.
  const tentativa = useRef<EnvioDoPedido | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const draftId = useMemo(() => `envio-${Date.now()}`, []);
  const customerCode = firstText(overview.customer?.code);
  const catalogItems = useMemo(
    () => getInventoryItems(overview).filter((item) => inventoryItemSku(item) !== "SKU"),
    [overview],
  );
  const catalog = useMemo(() => catalogIndex(catalogItems), [catalogItems]);
  const knownSuppliers = useMemo(
    () =>
      [...new Set((getRequests(overview) as Record<string, unknown>[]).map((request) => firstText(request.supplier)).filter(Boolean))] as string[],
    [overview],
  );

  const resolved = lines.map((line) => {
    const match = catalog.get(normalized(line.code));
    return { line, match, quantity: quantidadeEscrita(line.quantity) || 0 };
  });
  const filled = resolved.filter(({ line }) => line.code.trim() || line.name.trim() || line.quantity.trim());
  const pieces = filled.reduce((sum, entry) => sum + (quantidadeDeEnvioValida(entry.quantity) ? entry.quantity : 0), 0);
  const newProducts = filled.filter((entry) => entry.line.code.trim() && !entry.match).length;
  const pendingCodes = filled.filter((entry) => !entry.line.code.trim() && !entry.match).length;
  const codes = filled.map(({ line, match }) => normalized(match ? inventoryItemClientCode(match) : line.code)).filter(Boolean);
  const duplicates = new Set(codes.filter((code, index) => codes.indexOf(code) !== index));

  function update(id: string, patch: Partial<Line>) {
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
  }

  const vazio = !supplier.trim() && !invoice.trim() && !arrival && !notes.trim() && !filled.length && !files.length && !anexosDoCartao.length;
  function linhaInvalida({ line, match, quantity }: (typeof filled)[number]) {
    return Boolean(shipmentNameProblem(line.code, line.name, Boolean(match))) || !quantidadeDeEnvioValida(quantity);
  }

  const send = useMutation({
    mutationFn: async () => {
      if (!customerCode) throw new Error("Conta do cliente não identificada.");
      const attachments: ClientRequestAttachment[] = [...anexosDoCartao];
      for (const [index, file] of files.entries()) {
        setProgress(`Enviando anexo ${index + 1} de ${files.length}…`);
        const attachment = uploaded.current.get(file) ?? (await uploadAttachment(file, draftId, stock.id));
        uploaded.current.set(file, attachment);
        attachments.push(attachment);
      }
      setProgress("Registrando o aviso…");
      const aviso: CreateClientRequestPayload = {
        // O aviso que saiu de um cartão do Agent Dute vai ligado a ele: uma vez só por mensagem.
        ...(initial?.mensagem ? { agent_message_id: initial.mensagem } : {}),
        type: "recebimento",
        stock_id: stock.id,
        priority: "normal",
        title: `Envio de ${supplier.trim()}`,
        description: notes.trim() || "Envio de fornecedor avisado pelo cliente.",
        destination: "Recebimento Dutelog",
        // Só o dia: meio-dia em São Paulo, para não virar o dia anterior.
        due_at: arrival ? new Date(`${arrival}T12:00:00-03:00`).toISOString() : undefined,
        supplier: supplier.trim(),
        invoice_number: invoice.trim() || undefined,
        attachments,
        items: filled.map(({ line, match, quantity }) =>
          !match && !line.code.trim()
            ? pendingCodeItem({ name: line.name, quantity, supplierCode: line.supplierCode })
            : {
                sku_code: match ? inventoryItemSku(match) : line.code.trim(),
                client_item_code: match ? inventoryItemClientCode(match) : line.code.trim(),
                product_name: match ? inventoryItemName(match) : line.name.trim(),
                product_registration: match ? "existing" : "new",
                location_id: null,
                quantity,
              },
        ),
      };
      tentativa.current = envioDoPedido(tentativa.current, JSON.stringify(aviso), () => crypto.randomUUID());
      return createClientRequest({ ...aviso, idempotency_key: tentativa.current.chave });
    },
    onSuccess: () => {
      setProgress(null);
      toast({ title: "Envio avisado à Dutelog", description: "A equipe vai confirmar e se programar para a chegada." });
      void queryClient.invalidateQueries({ queryKey: clientOverviewQueryKey });
      onClose();
    },
    onError: (error) => {
      setProgress(null);
      toast({
        title: "Não foi possível enviar o aviso",
        description: error instanceof Error ? error.message : "Revise e tente de novo.",
        variant: "destructive",
      });
    },
  });

  const [indo, setIndo] = useState(false);
  function submit() {
    // A nota em leitura ainda vai preencher o aviso, e o arquivo dela ainda sobe: o aviso espera (parte 13f).
    if (send.isPending || indo || reading || preparing) return;
    setTentouEnviar(true);
    if (!supplier.trim() || problemaDaData(arrival, hojeNoPortal()) || !filled.length || filled.some(linhaInvalida) || duplicates.size) {
      const campo = document.querySelector<HTMLElement>('#aviso-fornecedor[aria-invalid="true"], #aviso-chegada[aria-invalid="true"], [data-linha-do-aviso] input[aria-invalid="true"]');
      campo?.focus();
      campo?.scrollIntoView?.({ block: "center" });
      return;
    }
    flushSync(() => setIndo(true));
    send.mutate(undefined, { onSettled: () => setIndo(false) });
  }

  async function addFiles(list: FileList | null) {
    // O arquivo solto durante o envio, a leitura ou o preparo espera: ele entraria no meio deles (parte 13f).
    if (!list || send.isPending || reading || preparing) return;
    const restantes = Math.max(0, 8 - anexosDoCartao.length - files.length);
    const chosen = [...list].filter(isAcceptedAttachment).slice(0, restantes);
    let left = list.length - chosen.length;
    // Scan de celular passa de 9 MB; é reduzido aqui antes de subir, para
    // ninguém precisar reescanear a nota.
    setPreparing(true);
    const accepted: File[] = [];
    try {
      for (const file of chosen) {
        try {
          accepted.push(await prepareAttachment(file));
        } catch (error) {
          left += 1;
          console.warn("envios: anexo recusado", { name: file.name, error });
        }
      }
    } finally {
      setPreparing(false);
    }
    setFiles((current) => [...current, ...accepted].slice(0, Math.max(0, 8 - anexosDoCartao.length)));
    if (left > 0) {
      toast({
        title: "Alguns arquivos ficaram de fora",
        description: `Use PDF ou imagem, ${ATTACHMENT_LIMIT_HINT} cada e 8 no total.`,
        variant: "destructive",
      });
    }
    // A primeira nota anexada já vai para o Agent Dute: a pessoa não precisa
    // preencher fornecedor, NF e itens à mão.
    const first = accepted[0];
    if (first && !readableFile && !reading) void readInvoice(first);
  }

  function addLines(incoming: Array<{ code: string; quantity: number; name?: string; supplierCode?: string }>) {
    setLines((current) => {
      const kept = current.filter((line) => line.code.trim() || line.name.trim() || line.quantity.trim());
      const next = kept.map((line) => ({ ...line }));
      for (const item of incoming) {
        const existing = item.code ? next.find((line) => normalized(line.code) === normalized(item.code)) : undefined;
        const anterior = existing ? quantidadeEscrita(existing.quantity) : 0;
        if (existing && (!existing.quantity.trim() || quantidadeDeEnvioValida(anterior))) {
          existing.quantity = quantidadeParaEscrever((anterior || 0) + item.quantity);
        } else {
          next.push({ ...newLine(item.code, quantidadeParaEscrever(item.quantity)), name: item.name ?? "", supplierCode: item.supplierCode });
        }
      }
      return next.length ? next : [newLine()];
    });
  }

  function addPasted(pasted: Array<{ code: string; quantity: number }>) {
    addLines(pasted);
    setPasting(false);
  }

  const readableFile = files.find((file) => file.type === "application/pdf" || file.type.startsWith("image/"));

  async function readInvoice(file: File) {
    if (!customerCode) return;
    setReading(true);
    try {
      const attachment = uploaded.current.get(file) ?? (await uploadAttachment(file, draftId, stock.id));
      uploaded.current.set(file, attachment);
      const response = await fetch("/api/client/shipments/read-invoice", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ storage_path: attachment.storage_path, content_type: file.type, stock_id: stock.id }),
      });
      const payload = (await response.json().catch(() => null)) as (InvoiceReading & { message?: string }) | null;
      if (!response.ok || !payload) throw new Error(payload?.message || "Não consegui ler a nota agora.");
      // Fornecedor, NF e observações entram já; só onde ainda está vazio.
      setSupplier((current) => fillIfEmpty(current, payload.supplier));
      setInvoice((current) => fillIfEmpty(current, payload.invoice_number));
      setNotes((current) => fillIfEmpty(current, payload.notes));
      setReadFile(file);
      if (!payload.items?.length) {
        toast({ title: "Não encontrei itens nesta nota", description: "Os itens você preenche ou cola da planilha." });
        return;
      }
      setInvoiceReading(payload);
    } catch (error) {
      toast({
        title: "Não consegui ler a nota",
        description: error instanceof Error ? error.message : "Tente de novo ou preencha à mão.",
        variant: "destructive",
      });
    } finally {
      setReading(false);
    }
  }

  function applyInvoice(selected: InvoiceDraftLine[]) {
    addLines(
      selected.map((line) => ({
        code: line.code.trim(),
        name: line.name.trim(),
        quantity: quantidadeEscrita(line.quantity) || 0,
        supplierCode: line.supplierCode,
      })),
    );
    setInvoiceReading(null);
  }

  const busy = send.isPending;
  return (
    <Page
      title="Avisar um envio"
      subtitle={`Estoque de destino: ${stock.name}`}
      action={
        // Com o aviso indo para a Dutelog, o Cancelar fica travado no código, nunca disabled (parte 13f).
        <DialogCancelar variant="outline" className="rounded-xl" ocupado={busy} onClick={onClose}>
          <X className="h-4 w-4" />
          Cancelar
        </DialogCancelar>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-4">
          <InvoiceDrop
            nomesDosArquivos={[...anexosDoCartao.map((anexo) => anexo.file_name), ...files.map((file) => file.name)]}
            readableFile={readableFile}
            reading={reading}
            preparing={preparing}
            read={Boolean(readableFile && readFile === readableFile)}
            ocupado={busy}
            onPick={() => fileInput.current?.click()}
            onDrop={(list) => void addFiles(list)}
            onRead={() => readableFile && void readInvoice(readableFile)}
            onRemove={(index) => {
              if (index < anexosDoCartao.length) setAnexosDoCartao((atual) => atual.filter((_, i) => i !== index));
              else setFiles((atual) => atual.filter((_, i) => i !== index - anexosDoCartao.length));
            }}
          />
          <input
            ref={fileInput}
            type="file"
            aria-label="Anexar nota"
            tabIndex={-1}
            multiple
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(event) => {
              void addFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <section className="rounded-lg border border-border bg-card p-5">
            <div className="grid gap-3 sm:grid-cols-[1.3fr_1fr_170px]">
              <Field label="Fornecedor">
                <input
                  id="aviso-fornecedor"
                  aria-required="true"
                  aria-invalid={tentouEnviar && !supplier.trim() || undefined}
                  aria-describedby={tentouEnviar && !supplier.trim() ? "aviso-erro-fornecedor" : undefined}
                  className={inputClass}
                  value={supplier}
                  onChange={(event) => setSupplier(event.target.value)}
                  placeholder="Quem vai entregar"
                  list="envio-fornecedores"
                />
                {tentouEnviar && !supplier.trim() && <span id="aviso-erro-fornecedor" className="text-xs text-destructive">Informe o fornecedor.</span>}
                <datalist id="envio-fornecedores">
                  {knownSuppliers.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </Field>
              <Field label="NF ou pedido (opcional)">
                <input className={inputClass} value={invoice} onChange={(event) => setInvoice(event.target.value)} />
              </Field>
              <Field label="Chega em (opcional)">
                <CampoData id="aviso-chegada" min={hojeNoPortal()} className={inputClass} value={arrival} onChange={setArrival} />
              </Field>
            </div>
            <div className="mt-3">
              <Field label="Observações (opcional)">
                <textarea
                  className={cn(inputClass, "min-h-[64px] resize-y")}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Transportadora, volumes, contato…"
                />
              </Field>
            </div>
          </section>

          <section className="rounded-lg border border-border bg-card p-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Itens</h2>
              <div className="flex min-w-0 flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" className="rounded-lg" onClick={() => setPasting(true)}>
                  <ClipboardPaste className="h-4 w-4" />
                  Colar da planilha
                </Button>
                <Button type="button" variant="outline" size="sm" className="rounded-lg" onClick={() => setLines((current) => [...current, newLine()])}>
                  <Plus className="h-4 w-4" />
                  Adicionar item
                </Button>
              </div>
            </div>
            <datalist id="envio-codigos">
              {catalogItems.slice(0, 2000).map((item) => (
                <option key={inventoryItemClientCode(item) || inventoryItemSku(item)} value={inventoryItemClientCode(item) || inventoryItemSku(item)}>
                  {inventoryItemName(item)}
                </option>
              ))}
            </datalist>
            <div className="hidden grid-cols-[190px_minmax(0,1fr)_96px_118px_28px] gap-2 border-b border-border/60 pb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:grid">
              <span>Código</span>
              <span>Produto</span>
              <span className="text-right">Peças</span>
              <span />
              <span />
            </div>
            {resolved.map(({ line, match, quantity }) => {
              const ativa = Boolean(line.code.trim() || line.name.trim() || line.quantity.trim());
              const validar = tentouEnviar && (ativa || !filled.length);
              const erroNome = (validar || line.quantity.trim() || line.code.trim()) && shipmentNameProblem(line.code, line.name, Boolean(match));
              const erroQuantidade = (validar || Boolean(line.quantity.trim())) && !quantidadeDeEnvioValida(quantity);
              const code = normalized(match ? inventoryItemClientCode(match) : line.code);
              return (
                <div
                  key={line.id}
                  data-linha-do-aviso
                  className="grid grid-cols-[1fr_96px_28px] items-center gap-2 border-b border-border/40 py-2 sm:grid-cols-[190px_minmax(0,1fr)_96px_118px_28px]"
                >
                  <div>
                    <input
                      className={cn(inputClass, "py-1.5")}
                      value={line.code}
                      onChange={(event) => update(line.id, { code: event.target.value })}
                      placeholder="Código (se souber)"
                      list="envio-codigos"
                      aria-label="Código do item"
                      aria-invalid={duplicates.has(code) || undefined}
                      aria-describedby={duplicates.has(code) ? line.id + "-codigo" : undefined}
                    />
                    {duplicates.has(code) && <span id={line.id + "-codigo"} className="text-xs text-destructive">Código repetido. Junte as quantidades.</span>}
                  </div>
                  {match ? (
                    <span className="col-span-3 truncate text-sm sm:col-span-1">{inventoryItemName(match)}</span>
                  ) : (
                    <div className="col-span-3 sm:col-span-1">
                      <input
                        className={cn(inputClass, "py-1.5")}
                        value={line.name}
                        onChange={(event) => update(line.id, { name: event.target.value })}
                        placeholder={line.code.trim() ? "Nome do produto novo" : "Produto"}
                        aria-label="Nome do produto"
                        aria-invalid={erroNome ? true : undefined}
                        aria-describedby={erroNome ? line.id + "-nome" : undefined}
                      />
                      {erroNome && <span id={line.id + "-nome"} className="text-xs text-destructive">{erroNome}</span>}
                    </div>
                  )}
                  <div>
                    <input
                      className={cn(inputClass, "py-1.5 text-right")}
                      inputMode="numeric"
                      value={line.quantity}
                      onChange={(event) => update(line.id, { quantity: event.target.value })}
                      placeholder="0"
                      aria-label="Peças"
                      aria-invalid={erroQuantidade || undefined}
                      aria-describedby={erroQuantidade ? line.id + "-quantidade" : undefined}
                    />
                    {erroQuantidade && <span id={line.id + "-quantidade"} className="text-xs text-destructive">{erroQuantidadeDeEnvio}</span>}
                  </div>
                  <span className="hidden sm:block">
                    {line.code.trim() ? (
                      match ? (
                        <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-soft-foreground">já no estoque</span>
                      ) : (
                        <span className="rounded-full bg-info-soft px-2 py-0.5 text-xs font-semibold text-info-soft-foreground">produto novo</span>
                      )
                    ) : line.name.trim() ? (
                      <span className="rounded-full bg-warning-soft px-2 py-0.5 text-xs font-semibold text-warning-soft-foreground">código a definir</span>
                    ) : null}
                  </span>
                  <button
                    type="button"
                    aria-label="Remover item"
                    className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted"
                    onClick={() => setLines((current) => (current.length > 1 ? current.filter((entry) => entry.id !== line.id) : [newLine()]))}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </section>
        </div>

        <aside className="h-fit rounded-lg border border-border bg-card p-5 lg:sticky lg:top-2">
          <h2 className="font-semibold">Resumo</h2>
          <dl className="mt-2 text-sm">
            <SummaryRow label="Fornecedor" value={supplier.trim() || "—"} />
            <SummaryRow label="Chega em" value={diaIsoValido(arrival) ? new Date(`${arrival}T12:00:00-03:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }) : "—"} />
            <SummaryRow label="Itens" value={integer.format(filled.length)} />
            <SummaryRow label="Peças" value={integer.format(pieces)} />
            {newProducts ? <SummaryRow label="Produtos novos" value={integer.format(newProducts)} /> : null}
            {pendingCodes ? <SummaryRow label="Código a definir" value={integer.format(pendingCodes)} /> : null}
          </dl>
          <div className="mt-3 min-h-5">
            {send.isError ? (
              <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-sm text-destructive-soft-foreground">
                {send.error.message || "Não foi possível enviar o aviso. Tente de novo."}
              </p>
            ) : null}
          </div>
          <BotaoDeAcao
            className="mt-4 w-full rounded-xl"
            naHora
            estado={indo || busy ? "andamento" : "repouso"}
            rotulo="Enviar aviso"
            andamento={progress ?? "Enviando…"}
            bloqueado={!indo && !busy && (reading || preparing)}
            onClick={submit}
          />
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            O estoque só muda depois da conferência física na Dutelog.
            {pendingCodes ? " Itens sem código: a equipe define pela etiqueta na chegada." : ""}
          </p>
        </aside>
      </div>

      <PasteDialog open={pasting} onOpenChange={setPasting} catalog={catalog} onAdd={addPasted} />
      {invoiceReading ? (
        <InvoiceReview reading={invoiceReading} catalog={catalog} onCancel={() => setInvoiceReading(null)} onUse={(lines) => applyInvoice(lines)} />
      ) : null}
    </Page>
  );
}

/**
 * Topo do formulário: a nota vem primeiro. Ao anexar, o Agent Dute lê e
 * preenche fornecedor, NF, observações e itens; a pessoa só confere.
 */
function InvoiceDrop({
  nomesDosArquivos,
  readableFile,
  reading,
  preparing,
  read,
  ocupado,
  onPick,
  onDrop,
  onRead,
  onRemove,
}: {
  nomesDosArquivos: string[];
  readableFile: File | undefined;
  reading: boolean;
  preparing: boolean;
  read: boolean;
  /** O aviso indo para a Dutelog: os botões da nota esperam, travados no código. */
  ocupado: boolean;
  onPick: () => void;
  onDrop: (files: FileList | null) => void;
  onRead: () => void;
  onRemove: (index: number) => void;
}) {
  // A leitura no relógio da espera (carregamento v2, parte 13f): a caixa violeta aos 300 ms, com o anúncio, e a
  // demora aos 10 s, dita uma vez. A leitura da nota não tem prazo: a pessoa segue podendo preencher à mão.
  const ocupada = reading || preparing;
  const espera = useEspera(ocupada);
  const demorando = espera.fase === "demorando" || espera.fase === "sem-resposta";
  const anunciar = useAnuncio();
  const marco = !espera.visivel ? null : demorando ? "demora" : preparing ? "preparando" : "lendo";
  useEffect(() => {
    if (marco === "lendo") return anunciar("Lendo a nota");
    if (marco === "preparando") return anunciar("Preparando o arquivo");
    if (marco === "demora") return anunciar(DEMORANDO);
    return undefined;
  }, [marco, anunciar]);
  // Ocupado não é desabilitado: o foco fica no botão, e o toque é barrado aqui.
  const travaDoAnexo = ocupado || ocupada;
  return (
    // A seção é a própria região de estado ("Lendo a nota…"): nunca aria-busy nela (seção 7).
    <section
      className="rounded-lg border-[1.5px] border-dashed border-agent-soft-border bg-agent-soft p-5"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (!travaDoAnexo) onDrop(event.dataTransfer.files);
      }}
    >
      <div className="flex flex-wrap items-center gap-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-card text-agent shadow-sm">
          {espera.visivel ? (
            <Spinner tamanho={20} calmo={espera.calmo} />
          ) : read && !ocupada ? (
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold text-agent-strong">
            {preparing ? "Preparando o arquivo…" : reading ? "Lendo a nota…" : read ? "Nota lida pelo Agent Dute" : "Comece pela nota fiscal ou pedido"}
          </h2>
          {/* No escuro, o violeta do texto sobre o fundo violeta dava 3,9:1; o --agent-muted dá 5,7:1. */}
          <p className="text-sm text-agent dark:text-agent-muted">
            {ocupada && demorando
              ? DEMORANDO
              : preparing
                ? "Scan grande é reduzido aqui mesmo antes de subir."
                : reading
                  ? "O Agent Dute está preenchendo fornecedor, NF, observações e itens."
                  : read
                    ? "Confira os dados abaixo antes de enviar. A leitura automática pode errar."
                    : "Anexe em PDF ou foto e o Agent Dute preenche o resto. Sem nota? Preencha abaixo."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {readableFile && !reading ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={cn("rounded-lg border-agent-soft-border bg-card max-md:min-h-11", travaDoAnexo && "opacity-45 hover:bg-card")}
              aria-disabled={travaDoAnexo || undefined}
              onClick={() => {
                if (!travaDoAnexo) onRead();
              }}
            >
              {read ? <RotateCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
              {read ? "Ler de novo" : "Ler nota"}
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            // No celular, 44 px (seção 7).
            className={cn("rounded-lg bg-agent text-agent-foreground hover:bg-agent-hover max-md:min-h-11", travaDoAnexo && "opacity-45 hover:bg-agent")}
            aria-disabled={travaDoAnexo || undefined}
            onClick={() => {
              if (!travaDoAnexo) onPick();
            }}
          >
            <Paperclip className="h-4 w-4" />
            {nomesDosArquivos.length ? "Anexar outro" : "Anexar nota"}
          </Button>
        </div>
      </div>
      {nomesDosArquivos.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {nomesDosArquivos.map((nome, index) => (
            <span key={`${nome}-${index}`} className="inline-flex max-w-full items-center gap-1 rounded-lg bg-card px-2 py-1 text-xs text-foreground">
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{nome}</span>
              <button
                type="button"
                aria-label={`Remover ${nome}`}
                aria-disabled={travaDoAnexo || undefined}
                // 24 px de alvo (44 no celular, pelo ::before) e o anel cheio do foco, com o recuo (3:1).
                className={cn(
                  "relative inline-grid size-6 shrink-0 place-items-center rounded focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-foco focus-visible:ring-offset-2 focus-visible:ring-offset-background max-md:before:absolute max-md:before:-inset-2.5 max-md:before:content-['']",
                  travaDoAnexo && "opacity-45",
                )}
                onClick={() => {
                  if (!travaDoAnexo) onRemove(index);
                }}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-xs text-agent-muted">ou arraste o arquivo para cá · {ATTACHMENT_LIMIT_HINT}, scan grande é reduzido aqui</p>
      )}
    </section>
  );
}

const inputClass =
  "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:border-primary";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-foreground/80">{label}</span>
      {children}
    </label>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 py-1.5 text-muted-foreground">
      <dt>{label}</dt>
      <dd className="truncate font-semibold text-foreground">{value}</dd>
    </div>
  );
}

function PasteDialog({
  open,
  onOpenChange,
  catalog,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalog: Map<string, InventoryItem>;
  onAdd: (lines: Array<{ code: string; quantity: number }>) => void;
}) {
  const [value, setValue] = useState("");
  const parsed = parsePastedItems(value);
  const known = parsed.lines.filter((line) => catalog.has(normalized(line.code))).length;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setValue("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>Colar itens da planilha</DialogTitle>
          <DialogDescription>
            No Excel ou na nota, selecione as colunas <b>código</b> e <b>quantidade</b>, copie (Ctrl+C) e cole aqui (Ctrl+V). Uma linha por item.
          </DialogDescription>
        </DialogHeader>
        <textarea
          autoFocus
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={"A.01.0114.004.G\t300\nA.01.0114.004.GG\t200"}
          className="h-40 w-full resize-none rounded-xl border border-border p-3 font-mono text-xs leading-6 focus-visible:outline-hidden focus-visible:border-primary"
        />
        <p className="text-sm text-muted-foreground">
          {parsed.lines.length ? (
            <span className="text-success-soft-foreground">
              {parsed.lines.length} {parsed.lines.length === 1 ? "linha reconhecida" : "linhas reconhecidas"} · {known} já no estoque
              {parsed.lines.length - known ? ` · ${parsed.lines.length - known} produto(s) novo(s), vai pedir o nome` : ""}
            </span>
          ) : (
            "Cole as linhas para ver o que foi reconhecido."
          )}
          {parsed.ignored ? ` · ${parsed.ignored} linha(s) ignorada(s)` : ""}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button type="button" disabled={!parsed.lines.length} onClick={() => { onAdd(parsed.lines); setValue(""); }}>
            Adicionar {parsed.lines.length || ""} {parsed.lines.length === 1 ? "item" : "itens"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InvoiceReview({
  reading,
  catalog,
  onCancel,
  onUse,
}: {
  reading: InvoiceReading;
  catalog: Map<string, InventoryItem>;
  onCancel: () => void;
  onUse: (lines: InvoiceDraftLine[]) => void;
}) {
  const [draft, setDraft] = useState(() => invoiceDraft(reading));
  const selected = draft.filter((line) => line.include);
  const update = (key: string, patch: Partial<InvoiceDraftLine>) =>
    setDraft((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  const title = [reading.supplier, reading.invoice_number && `NF ${reading.invoice_number}`].filter(Boolean).join(" · ");
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onCancel())}>
      <DialogContent className="max-h-[90dvh] overflow-hidden sm:max-w-[860px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-agent-accent" />
            Itens lidos da nota
          </DialogTitle>
          <DialogDescription>
            {title ? `${title} · ` : ""}
            {draft.length} {draft.length === 1 ? "item" : "itens"}. Confira a quantidade e, se souber, o código do item. Sem código, a Dutelog define na conferência pela etiqueta. A leitura automática pode errar.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[52dvh] overflow-y-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="px-2 py-2 text-left font-semibold">Na nota</th>
                <th className="px-2 py-2 text-left font-semibold">Código</th>
                <th className="w-24 px-2 py-2 text-right font-semibold">Peças</th>
              </tr>
            </thead>
            <tbody>
              {draft.map((line) => {
                const match = catalog.get(normalized(line.code));
                return (
                  <tr key={line.key} className={cn("border-t border-border/60", !line.include && "opacity-45")}>
                    <td className="px-2 py-2 text-center">
                      <input type="checkbox" checked={line.include} aria-label="Usar este item" onChange={(event) => update(line.key, { include: event.target.checked })} />
                    </td>
                    <td className="max-w-[300px] px-2 py-2">
                      <span className="line-clamp-2">{line.invoiceText}</span>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        className={cn(inputClass, "py-1")}
                        value={line.code}
                        list="envio-codigos"
                        placeholder="Código (se souber)"
                        onChange={(event) => update(line.key, { code: event.target.value })}
                      />
                      <span className="mt-1 block text-xs">
                        {match ? (
                          <span className="text-success-soft-foreground">
                            já no estoque · {inventoryItemName(match)}
                            {line.matchedBy === "nome" && normalized(line.code) === normalized(inventoryItemClientCode(match)) ? " · achado pelo nome, confira" : ""}
                          </span>
                        ) : line.code.trim() ? (
                          <span className="text-info-soft-foreground">produto novo · {line.name}</span>
                        ) : (
                          <span className="text-warning-soft-foreground">código a definir · a Dutelog confere pela etiqueta</span>
                        )}
                      </span>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        className={cn(inputClass, "py-1 text-right")}
                        inputMode="numeric"
                        value={line.quantity}
                        aria-label="Peças da nota"
                        aria-invalid={!quantidadeDeEnvioValida(quantidadeEscrita(line.quantity)) || undefined}
                        aria-describedby={!quantidadeDeEnvioValida(quantidadeEscrita(line.quantity)) ? line.key + "-quantidade" : undefined}
                        onChange={(event) => update(line.key, { quantity: event.target.value })}
                      />
                      {!quantidadeDeEnvioValida(quantidadeEscrita(line.quantity)) && <span id={line.key + "-quantidade"} className="text-xs text-destructive">{erroQuantidadeDeEnvio}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" disabled={!selected.length || selected.some((line) => !quantidadeDeEnvioValida(quantidadeEscrita(line.quantity)))} onClick={() => onUse(selected)}>
            Usar {selected.length} {selected.length === 1 ? "item" : "itens"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

