import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CircleAlert,
  CircleCheck,
  CheckCheck,
  CircleHelp,
  ScanBarcode,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAnuncio } from "@/lib/carregando/anunciador";
import { firebaseAuth } from "@/lib/firebase";
import type { WarehouseTaskItem } from "@/lib/warehouse-ops/model";
import {
  iniciarCaixa,
  lerPecaDaCaixa,
  pedidoFoiRejeitado,
  type CaixaDaChegada,
  type DaChegada,
} from "@/lib/wms/caixas-do-recebimento";

type PendingRead =
  | { kind: "arrival"; barcode: string; expected: number; key: string }
  | { kind: "piece"; barcode: string; box: string; key: string };
type Props = {
  scope: DaChegada;
  boxes: CaixaDaChegada[];
  items: WarehouseTaskItem[];
  updateBox: (b: CaixaDaChegada) => void;
  refresh: () => Promise<unknown>;
  onCloseBox: (b: CaixaDaChegada) => void;
  onReview: () => void;
  onManual?: () => void;
};

function readQueue(storageKey: string): PendingRead[] {
  try {
    const list: unknown = JSON.parse(
      sessionStorage.getItem(storageKey) || "[]",
    );
    return Array.isArray(list)
      ? list.filter(
          (r): r is PendingRead =>
            r &&
            typeof r.key === "string" &&
            typeof r.barcode === "string" &&
            (r.kind === "piece"
              ? typeof r.box === "string"
              : r.kind === "arrival" &&
                Number.isInteger(r.expected) &&
                r.expected > 0 &&
                r.expected <= 200),
        )
      : [];
  } catch {
    return [];
  }
}

export function LeitorDaChegada(props: Props) {
  const { scope, boxes, items } = props;
  const expected =
    boxes.find((b) => b.arrival_expected_boxes)?.arrival_expected_boxes || 0;
  const arrivals = boxes.filter(
    (b) => b.supplier_box_code && b.arrival_expected_boxes,
  );
  const complete = expected > 0 && arrivals.length === expected;
  const [planned, setPlanned] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const box = opened
    ? boxes.find((b) => b.code === opened && b.status === "counting")
    : undefined;
  const [feedback, setFeedback] = useState<{
    message: string;
    tone: "success" | "duplicate" | "unknown" | "difference";
    sku?: string;
  } | null>(null);
  const announce = useAnuncio();
  const storageKey = JSON.stringify([
    "wms-inbound-scan",
    firebaseAuth?.currentUser?.uid ?? "",
    scope.customer_code,
    scope.receipt_id,
  ]);
  const [initial] = useState(() => readQueue(storageKey));
  const pending = useRef(initial);
  const [pendingCount, setPendingCount] = useState(initial.length);
  const [retry, setRetry] = useState(initial.length > 0);
  const [serverBusy, setServerBusy] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(props);
  live.current = props;
  const effectiveBoxes = useRef(new Map<string, CaixaDaChegada>());
  for (const b of boxes) {
    const saved = effectiveBoxes.current.get(b.code);
    if (!saved || b.conference_revision >= saved.conference_revision)
      effectiveBoxes.current.set(b.code, b);
  }
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function persistQueue() {
    try {
      if (pending.current.length)
        sessionStorage.setItem(storageKey, JSON.stringify(pending.current));
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* fluxo em memória segue disponível */
    }
    if (mounted.current) setPendingCount(pending.current.length);
  }
  function report(
    tone: NonNullable<typeof feedback>["tone"],
    message: string,
    sku?: string,
  ) {
    if (!mounted.current) return;
    setFeedback({ tone, message, sku });
    announce(message);
  }
  async function process() {
    if (busy.current) return;
    busy.current = true;
    setServerBusy(true);
    setRetry(false);
    let paused = false;
    try {
      while (mounted.current && pending.current.length) {
        const read = pending.current[0]!;
        try {
          if (read.kind === "arrival") {
            const result = await iniciarCaixa({
              ...scope,
              supplier_box_code: read.barcode,
              expected_boxes: read.expected,
              idempotency_key: read.key,
            });
            const returned = result.box as CaixaDaChegada & {
              draft_unit_count?: number;
            };
            if (!returned?.code || !returned.arrival_expected_boxes)
              throw new Error(
                "A atualização da caixa não foi confirmada. Repita a consulta.",
              );
            if (!mounted.current) return;
            const seen = effectiveBoxes.current.has(returned.code);
            const b = {
              ...returned,
              lines: returned.lines || [],
              unit_count: returned.draft_unit_count ?? returned.unit_count ?? 0,
              refused_positions: returned.refused_positions || [],
            };
            effectiveBoxes.current.set(b.code, b);
            live.current.updateBox(b);
            const count = [...effectiveBoxes.current.values()].filter(
              (x) => x.supplier_box_code,
            ).length;
            report(
              seen ? "duplicate" : "success",
              seen
                ? `A chegada de ${b.code} já foi registrada.`
                : count >= read.expected
                  ? "Todos os volumes chegaram. Leia a etiqueta da caixa que vai conferir."
                  : `Chegada registrada. ${count} de ${read.expected} caixas.`,
            );
          } else {
            const result = await lerPecaDaCaixa({
              ...scope,
              box_code: read.box,
              barcode: read.barcode,
              idempotency_key: read.key,
            });
            if (!mounted.current) return;
            const target = effectiveBoxes.current.get(read.box),
              line = result.line;
            if (!line?.inbound_item_id)
              throw new Error("Não foi possível confirmar a linha da leitura.");
            if (
              target &&
              result.conference_revision >= target.conference_revision
            ) {
              const updated = {
                ...target,
                lines: [
                  ...target.lines.filter(
                    (l) => l.inbound_item_id !== line.inbound_item_id,
                  ),
                  line,
                ],
                unit_count: result.draft_unit_count,
                conference_revision: result.conference_revision,
              };
              effectiveBoxes.current.set(target.code, updated);
              live.current.updateBox(updated);
            }
            const item = live.current.items.find(
              (i) => i.id === line.inbound_item_id,
            );
            const excess =
              result.inbound_item.boxed_qty >
              Number(item?.expected_quantity ?? item?.quantity ?? Infinity);
            report(
              excess ? "difference" : "success",
              `${line.product_name || line.client_item_code || line.sku_code} · ${line.counted_qty} nesta caixa.${excess ? " Quantidade acima da NF." : ""}`,
              line.inbound_item_id,
            );
          }
          pending.current.shift();
          persistQueue();
        } catch (error) {
          if (!mounted.current) return;
          const msg =
            error instanceof Error ? error.message : "Falha na leitura.";
          report("unknown", msg);
          if (!pedidoFoiRejeitado(error)) {
            paused = true;
            setRetry(true);
            break;
          }
          pending.current.shift();
          persistQueue();
        }
      }
    } finally {
      try {
        if (mounted.current) await live.current.refresh();
      } finally {
        busy.current = false;
        if (mounted.current) {
          setServerBusy(false);
          // Leituras recebidas durante a atualização mantêm sua posição na fila.
          if (!paused && pending.current.length) void process();
        }
      }
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const field = input.current;
    if (!field || retry) return;
    const raw = field.value.trim();
    if (!raw) return;
    field.value = "";
    if (
      raw.length > 200 ||
      Array.from(raw).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      )
    ) {
      report("unknown", "Leia uma única etiqueta por vez.");
      return;
    }
    // O cadastro pode conter o prefixo AIM literalmente. Mantemos a identificação bruta da peça para o servidor resolver colisões.
    const text = raw.toUpperCase();
    const compact = text.replace(/^\](C[01]|E[0-4]|Q[0-3])/, "");
    const matches = arrivals.filter((b) =>
      [b.code, b.supplier_box_code].some(
        (id) => id && [text, compact].includes(id.trim().toUpperCase()),
      ),
    );
    if (matches.length > 1) {
      report(
        "unknown",
        "A leitura corresponde a mais de uma caixa. Leia o código oficial.",
      );
      return;
    }
    if (complete && !box) {
      if (matches.length !== 1) {
        report("unknown", "Leia a etiqueta de uma caixa deste recebimento.");
        return;
      }
      if (matches[0]!.status !== "counting") {
        report("duplicate", "Esta caixa já foi conferida.");
        return;
      }
      setOpened(matches[0]!.code);
      report("success", `Caixa ${matches[0]!.code} aberta. Leia as peças.`);
      return;
    }
    if (matches.length) {
      report(
        "duplicate",
        box
          ? "A caixa está aberta. Leia a etiqueta da peça."
          : "A chegada desta caixa já foi registrada.",
      );
      return;
    }
    if (!box && /^CX-\d{6,}$/.test(compact)) {
      report(
        "unknown",
        "Esta caixa oficial não pertence às caixas registradas desta chegada.",
      );
      return;
    }
    const amount = expected || Number(planned);
    if (!box && (!Number.isInteger(amount) || amount < 1 || amount > 200)) {
      report("unknown", "Informe de 1 a 200 caixas do romaneio.");
      return;
    }
    if (
      !box &&
      items.some((i) =>
        [i.sku_code, i.client_item_code, i.barcode].some(
          (id) => id && [text, compact].includes(id.toUpperCase()),
        ),
      )
    ) {
      report(
        "unknown",
        "Esta é uma etiqueta de peça. Leia a etiqueta do volume do fornecedor.",
      );
      return;
    }
    pending.current.push(
      box
        ? {
            kind: "piece",
            box: box.code,
            barcode: raw,
            key: crypto.randomUUID(),
          }
        : {
            kind: "arrival",
            barcode: compact,
            expected: amount,
            key: crypto.randomUUID(),
          },
    );
    persistQueue();
    void process();
  }
  const held = serverBusy || pendingCount > 0;
  const seenItem = items.find((item) => item.id === feedback?.sku);
  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-4"
      aria-label="Leitor do recebimento"
    >
      <div className="flex items-center gap-2">
        <ScanBarcode aria-hidden="true" />
        <h3 className="font-bold">
          {!complete
            ? "1. Chegada dos volumes"
            : box
              ? `2. Conferir peças · ${box.code}`
              : "2. Abrir caixa para conferência"}
        </h3>
      </div>
      {!expected && (
        <label className="grid max-w-xs gap-1 text-sm">
          Quantidade de caixas no romaneio
          <Input
            type="number"
            autoFocus
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                e.currentTarget.checkValidity() &&
                planned
              ) {
                e.preventDefault();
                input.current?.focus();
              }
            }}
            value={planned}
            min={1}
            max={200}
            step={1}
            onChange={(e) => setPlanned(e.target.value)}
            disabled={held}
          />
        </label>
      )}
      {!complete && (
        <p className="text-sm text-muted-foreground">
          Cada etiqueta original diferente registra um volume deste romaneio.
          Após a chegada de todas as caixas, leia novamente a que vai conferir.
        </p>
      )}
      {expected > 0 && (
        <p className="text-sm text-muted-foreground">
          {arrivals.length} de {expected} volumes registrados
        </p>
      )}
      <form onSubmit={submit} className="space-y-2">
        <Label htmlFor="supplier-receipt-scan">
          {box
            ? "Etiqueta da peça"
            : complete
              ? "Etiqueta da caixa a abrir"
              : "Etiqueta original do volume"}
        </Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="supplier-receipt-scan"
            autoFocus={Boolean(expected)}
            ref={input}
            className="min-w-36 flex-1"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            disabled={retry}
            placeholder="Bipe ou digite o código e pressione Enter"
          />
          <Button type="submit" disabled={retry}>
            Registrar leitura
          </Button>
        </div>
      </form>
      {feedback && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm"
          data-scan-state={feedback.tone}
        >
          {feedback.tone === "success" ? (
            <CircleCheck
              aria-hidden="true"
              className="text-success-soft-foreground"
            />
          ) : feedback.tone === "duplicate" ? (
            <CheckCheck aria-hidden="true" className="text-muted-foreground" />
          ) : feedback.tone === "unknown" ? (
            <CircleHelp aria-hidden="true" className="text-destructive" />
          ) : (
            <CircleAlert
              aria-hidden="true"
              className="text-warning-soft-foreground"
            />
          )}
          {seenItem?.photo_url && (
            <img
              className="size-12 rounded border object-contain"
              alt=""
              src={seenItem.photo_url}
            />
          )}
          <span>{feedback.message}</span>
        </div>
      )}
      {pendingCount > 0 && (
        <p className="text-sm">
          {pendingCount} leitura(s) aguardando confirmação.
        </p>
      )}
      {retry && (
        <Button
          variant="outline"
          disabled={serverBusy}
          onClick={() => void process()}
        >
          Tentar novamente com as mesmas leituras
        </Button>
      )}
      {arrivals.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {arrivals.map((b) => (
            <li key={b.code} className="rounded border px-2 py-1 text-sm">
              <strong>{b.supplier_box_code}</strong> · {b.code} ·{" "}
              {b.status === "counting" ? "em conferência" : "conferida"}
            </li>
          ))}
        </ul>
      )}
      {box && (
        <div className="space-y-2">
          <ul className="divide-y">
            {box.lines.map((l) => {
              const item = items.find((i) => i.id === l.inbound_item_id);
              return (
                <li
                  key={l.inbound_item_id}
                  className="flex items-center gap-2 py-2 text-sm"
                >
                  {item?.photo_url && (
                    <img
                      src={item.photo_url}
                      alt=""
                      className="size-12 rounded border object-contain"
                    />
                  )}
                  <span className="flex-1">
                    {l.product_name} · {item?.color} {l.size}{" "}
                    <small>{l.client_item_code || l.sku_code}</small>
                  </span>
                  <strong>{l.counted_qty} un.</strong>
                </li>
              );
            })}
          </ul>
          <Button
            disabled={held || !box.lines.length}
            onClick={() => props.onCloseBox(box)}
          >
            Revisar caixa
          </Button>{" "}
          <Button
            variant="outline"
            disabled={held}
            onClick={() => {
              setOpened(null);
              input.current?.focus();
            }}
          >
            Trocar caixa
          </Button>
        </div>
      )}
      {!box && complete && (
        <Button variant="outline" onClick={props.onReview} disabled={held}>
          Revisar entrada
        </Button>
      )}
      {props.onManual && !arrivals.length && !held && (
        <Button variant="ghost" onClick={props.onManual}>
          Voltar à conferência manual
        </Button>
      )}
    </section>
  );
}
