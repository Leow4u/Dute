import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { httpsCallable } from "firebase/functions";
import { ScanBarcode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { firebaseApp, firebaseAuth } from "@/lib/firebase";
import { functionsDoApp } from "@/lib/firebase-functions";
import { mensagemDoErro } from "@/lib/operacao/api";
import { callableSemResposta } from "@/lib/conexao";
import { ItemDoDeposito } from "./item-do-deposito";

type Item = {
  sku_code: string;
  client_item_code: string;
  product_name: string;
  photo_url: string;
  size: string;
  quantity: number;
};
type Box = {
  id: string;
  code: string;
  revision: number;
  status: string;
  expected: Item[];
  counted: Item[];
  note: string;
};
type Receipt = {
  id: string;
  order_number: string;
  can_operate: boolean;
  status: string;
  boxes: Box[];
};
type Scope = { customer_code: string; stock_id: string; request_id: string };
type Props = {
  customerCode: string;
  stockId: string;
  replenishmentId: string;
  readOnly?: boolean;
  onClose?: () => void;
  onUpdate?: () => void;
};
type Command =
  | { action: "arrive"; box_code: string }
  | { action: "scan"; box_code: string; piece_code: string }
  | {
      action: "undo";
      box_code: string;
      sku_code: string;
      expected_revision: number;
    }
  | {
      action: "finish";
      box_code: string;
      note: string;
      expected_revision: number;
    };
type Attempt = {
  key: string;
  code?: string;
  command?: Command;
  acknowledged?: boolean;
};
function savedQueue(key: string): { box: string; entries: Attempt[] } {
  try {
    const data = JSON.parse(sessionStorage.getItem(key) || "{}");
    const valid =
      Array.isArray(data.entries) &&
      data.entries.every(
        (e: Attempt) =>
          e &&
          typeof e.key === "string" &&
          (typeof e.code === "string" ||
            (e.command &&
              ["arrive", "scan", "undo", "finish"].includes(e.command.action))),
      );
    if (valid)
      return {
        box: typeof data.box === "string" ? data.box : "",
        entries: data.entries,
      };
  } catch {
    /* O armazenamento pode estar indisponível neste navegador. */
  }
  return { box: "", entries: [] };
}

async function call<T>(name: string, data: Record<string, unknown>) {
  if (!firebaseApp) throw new Error("Firebase não configurado.");
  return (
    await httpsCallable<Record<string, unknown>, T>(
      functionsDoApp(firebaseApp),
      name,
    )(data)
  ).data;
}

function rowsOf(box: Box) {
  const rows = new Map(
    box.expected.map((item) => [
      item.sku_code,
      { item, expected: item.quantity, counted: 0 },
    ]),
  );
  for (const item of box.counted) {
    const row = rows.get(item.sku_code) || { item, expected: 0, counted: 0 };
    rows.set(item.sku_code, { ...row, counted: item.quantity });
  }
  return [...rows.values()];
}

export function RecebimentoLocal(props: Props) {
  const uid = firebaseAuth?.currentUser?.uid || "";
  return (
    <Leitor
      key={JSON.stringify([
        uid,
        props.customerCode,
        props.stockId,
        props.replenishmentId,
      ])}
      {...props}
      uid={uid}
    />
  );
}

function Leitor({
  customerCode,
  stockId,
  replenishmentId,
  onClose,
  onUpdate,
  readOnly,
  uid,
}: Props & { uid: string }) {
  const scope: Scope = {
    customer_code: customerCode,
    stock_id: stockId,
    request_id: replenishmentId,
  };
  const receipt = useQuery({
    queryKey: ["local-receipt", uid, customerCode, stockId, replenishmentId],
    queryFn: () => call<Receipt>("getLocalDepotReceipt", scope),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const current = useRef(receipt.data);
  const alive = useRef(true);
  const scanner = useRef<HTMLInputElement>(null);
  const storageKey = JSON.stringify([
    "local-receipt-reader",
    uid,
    customerCode,
    stockId,
    replenishmentId,
  ]);
  const [initial] = useState(() => savedQueue(storageKey));
  const openBox = useRef(initial.box);
  const [active, setActive] = useState(initial.box);
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(initial.entries.length);
  const [error, setError] = useState(
    initial.entries.length
      ? "Há leituras pendentes desta sessão. Retome para conferir o resultado."
      : "",
  );
  const [uncertain, setUncertain] = useState(initial.entries.length > 0);
  const queue = useRef<Attempt[]>(initial.entries);
  const running = useRef(false);
  const paused = useRef(initial.entries.length > 0);
  function saveQueue() {
    try {
      if (queue.current.length || openBox.current)
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({ box: openBox.current, entries: queue.current }),
        );
      else sessionStorage.removeItem(storageKey);
    } catch {
      /* A chave também é preservada na tentativa em memória. */
    }
  }
  useEffect(() => {
    current.current = receipt.data;
  }, [receipt.data]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const data = receipt.data;
  const canOperate = Boolean(
    data?.can_operate && !readOnly && !receipt.isError,
  );
  const canScan = canOperate && data?.status !== "received";
  useEffect(() => {
    if (canScan) scanner.current?.focus({ preventScroll: true });
  }, [canScan]);

  function selectBox(code: string) {
    openBox.current = code;
    saveQueue();
    setActive(code);
    setNote("");
  }
  async function drain() {
    if (running.current || paused.current || !alive.current) return;
    running.current = true;
    try {
      while (alive.current && queue.current.length) {
        const entry = queue.current[0];
        const view = current.current;
        if (!view?.can_operate || readOnly)
          throw new Error(
            "Seu acesso ao depósito local precisa ser atualizado.",
          );
        let feedback = "";
        if (!entry.command) {
          const code = entry.code!.trim().toUpperCase();
          const plain = code.replace(
            /^\](?:C[01]|E[0-6]|Q[0-3]|A0|I0)(?=.)/,
            "",
          );
          const matches = view.boxes.filter((b) =>
            [code, plain].includes(b.code.toUpperCase()),
          );
          if (matches.length > 1)
            throw new Error(
              "A etiqueta identifica dois volumes. Confira o código do romaneio.",
            );
          const box = matches[0];
          if (view.boxes.some((b) => b.status === "in_transit")) {
            if (!box)
              throw new Error(
                "Esta etiqueta não identifica um dos volumes esperados. Leia a etiqueta da caixa.",
              );
            if (box.status === "in_transit")
              entry.command = { action: "arrive", box_code: box.code };
            else feedback = box.code + " já teve a chegada registrada.";
          } else if (box) {
            if (box.status === "checked")
              feedback = box.code + " já foi conferida.";
            else {
              selectBox(box.code);
              feedback = "Caixa " + box.code + " aberta. Leia cada peça.";
            }
          } else if (openBox.current) {
            entry.command = {
              action: "scan",
              box_code: openBox.current,
              piece_code: code,
            };
          } else
            throw new Error(
              "Leia primeiro a etiqueta da caixa que será conferida.",
            );
        }
        if (entry.command) {
          const cmd = entry.command;
          // Mantém a chave e a caixa da tentativa até a resposta, inclusive se só a releitura falhar.
          if (!entry.acknowledged) {
            saveQueue();
            await call("updateLocalDepotReceipt", {
              ...scope,
              ...cmd,
              idempotency_key: entry.key,
            });
            if (!alive.current) return;
            entry.acknowledged = true;
            saveQueue();
          }
          if (!alive.current) return;
          const result = await receipt.refetch({ throwOnError: true });
          if (!alive.current) return;
          if (!result.data)
            throw new Error("Não foi possível reler a conferência.");
          current.current = result.data;
          if (cmd.action === "finish") {
            selectBox("");
            onUpdate?.();
            feedback =
              cmd.box_code +
              " conferida. O depósito recebeu as quantidades confirmadas.";
          }
          if (cmd.action === "arrive")
            feedback =
              cmd.box_code +
              " recebida. " +
              (result.data.boxes.every((b) => b.status !== "in_transit")
                ? "Agora leia a caixa a conferir."
                : "Leia o próximo volume.");
          if (cmd.action === "undo")
            feedback = "Uma unidade desfeita na caixa " + cmd.box_code + ".";
          if (cmd.action === "scan") {
            const before = view.boxes.find((b) => b.code === cmd.box_code);
            const after = result.data.boxes.find(
              (b) => b.code === cmd.box_code,
            );
            const item = after?.counted.find(
              (i) =>
                i.quantity >
                (before?.counted.find((v) => v.sku_code === i.sku_code)
                  ?.quantity || 0),
            );
            feedback = item
              ? item.product_name +
                " · " +
                item.quantity +
                " conferida(s) nesta caixa."
              : "Leitura registrada em " + cmd.box_code + ".";
          }
        }
        queue.current.shift();
        saveQueue();
        setPending(queue.current.length);
        setMessage(feedback);
      }
    } catch (failure) {
      if (!alive.current) return;
      paused.current = true;
      const code = String((failure as { code?: unknown })?.code || "").replace(
        /^functions\//,
        "",
      );
      const definitive = [
        "invalid-argument",
        "not-found",
        "permission-denied",
        "unauthenticated",
        "failed-precondition",
        "aborted",
        "already-exists",
      ];
      setUncertain(
        Boolean(queue.current[0]?.acknowledged) ||
          callableSemResposta(failure) ||
          Boolean(queue.current[0]?.command && !definitive.includes(code)),
      );
      setError(mensagemDoErro(failure));
      if (code === "aborted") {
        const result = await receipt.refetch();
        if (alive.current && result.data) current.current = result.data;
      }
    } finally {
      running.current = false;
    }
  }
  function enqueue(attempt: Omit<Attempt, "key">) {
    if (paused.current || !canScan) return;
    queue.current.push({ ...attempt, key: crypto.randomUUID() });
    saveQueue();
    setPending(queue.current.length);
    void drain();
  }
  function submitScan(event: FormEvent) {
    event.preventDefault();
    const input = scanner.current;
    if (!input?.value.trim() || paused.current) return;
    enqueue({ code: input.value.trim() });
    input.value = "";
    input.focus();
  }
  function resume(discard: boolean) {
    if (discard && uncertain) return;
    if (discard) queue.current.shift();
    saveQueue();
    setPending(queue.current.length);
    setError("");
    paused.current = false;
    setUncertain(false);
    scanner.current?.focus();
    void drain();
  }
  const box = data?.boxes.find(
    (b) => b.code === active && b.status === "arrived",
  );
  const rows = box ? rowsOf(box) : [];
  const divergence = rows.some((row) => row.expected !== row.counted);
  const arrived =
    data?.boxes.filter((b) => b.status !== "in_transit").length ?? 0;
  const checked = data?.boxes.filter((b) => b.status === "checked").length ?? 0;
  return (
    <Card className="space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">
            Recebimento no depósito local
          </h2>
          {data && (
            <p className="text-sm text-muted-foreground">
              {data.order_number} · {arrived}/{data.boxes.length} volumes
              recebidos · {checked}/{data.boxes.length} conferidos
            </p>
          )}
        </div>
        {onClose && (
          <Button variant="outline" type="button" onClick={onClose}>
            Voltar
          </Button>
        )}
      </div>
      {receipt.isLoading && (
        <p role="status">Buscando o romaneio da reposição…</p>
      )}
      {receipt.isError && (
        <div role="alert">
          <p>{mensagemDoErro(receipt.error)}</p>
          <Button variant="outline" onClick={() => void receipt.refetch()}>
            Atualizar recebimento
          </Button>
        </div>
      )}
      {data && !receipt.isError && (
        <>
          {canScan && (
            <form className="space-y-2" onSubmit={submitScan}>
              <label
                htmlFor="codigo-no-deposito"
                className="text-sm font-medium"
              >
                {arrived < data.boxes.length
                  ? "Leia a etiqueta de cada caixa"
                  : box
                    ? "Leia as peças de " + box.code
                    : "Leia a caixa que será conferida"}
              </label>
              <div className="flex gap-2">
                <Input
                  id="codigo-no-deposito"
                  ref={scanner}
                  autoComplete="off"
                  placeholder="Código da etiqueta"
                  aria-disabled={Boolean(error)}
                />
                <Button type="submit" disabled={Boolean(error)}>
                  <ScanBarcode className="size-4" />
                  Ler código
                </Button>
              </div>
              <p
                role="status"
                aria-live="polite"
                className="text-sm text-muted-foreground"
              >
                {message}
                {pending > 0 && !error
                  ? " · Processando " + pending + " leitura(s)…"
                  : ""}
              </p>
            </form>
          )}
          {canOperate && error && (
            <div role="alert" className="space-y-2">
              <p className="text-destructive">{error}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => resume(false)}>
                  Tentar a mesma leitura
                </Button>
                {!uncertain && (
                  <Button variant="outline" onClick={() => resume(true)}>
                    Descartar leitura recusada
                  </Button>
                )}
              </div>
            </div>
          )}
          <ul
            aria-label="Volumes da reposição"
            className="divide-y rounded-md border"
          >
            {data.boxes.map((b) => (
              <li key={b.id} className="space-y-2 p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <strong>{b.code}</strong>
                  <span className="text-sm">
                    {b.status === "checked"
                      ? "Conferida"
                      : b.status === "arrived"
                        ? "Recebida"
                        : "Em trânsito"}
                  </span>
                </div>
                {b.code !== box?.code && (
                  <details>
                    <summary className="cursor-pointer text-sm">
                      Produtos do volume
                    </summary>
                    <ul className="divide-y">
                      {rowsOf(b).map((line) => (
                        <li
                          key={line.item.sku_code}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <ItemDoDeposito item={line.item} />
                          <span className="text-sm">
                            {line.expected} previstos · {line.counted}{" "}
                            conferidos
                          </span>
                        </li>
                      ))}
                    </ul>
                    {b.note && <p className="text-sm">{b.note}</p>}
                  </details>
                )}
              </li>
            ))}
          </ul>
          {box && canScan && (
            <section className="space-y-3">
              <h3 className="font-semibold">Conferência de {box.code}</h3>
              <ul className="divide-y">
                {rows.map((row) => (
                  <li
                    key={row.item.sku_code}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <ItemDoDeposito item={row.item} />
                    <span className="text-sm">
                      {row.expected} previstos · {row.counted} conferidos
                    </span>
                    {row.counted > 0 && (
                      <Button
                        variant="ghost"
                        type="button"
                        size="sm"
                        disabled={pending > 0}
                        aria-label={
                          "Desfazer uma unidade de " + row.item.product_name
                        }
                        onClick={() =>
                          enqueue({
                            command: {
                              action: "undo",
                              box_code: box.code,
                              sku_code: row.item.sku_code,
                              expected_revision: box.revision,
                            },
                          })
                        }
                      >
                        Desfazer 1
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {divergence && (
                <label className="block text-sm">
                  Justificativa da falta, sobra ou item diferente
                  <Input
                    maxLength={500}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              )}
              <Button
                type="button"
                disabled={pending > 0 || (divergence && !note.trim())}
                onClick={() =>
                  enqueue({
                    command: {
                      action: "finish",
                      box_code: box.code,
                      expected_revision: box.revision,
                      note: note.trim(),
                    },
                  })
                }
              >
                Concluir a conferência desta caixa
              </Button>
            </section>
          )}
          {data.status === "received" && (
            <p role="status">
              Recebimento concluído. As peças conferidas estão no depósito
              local.
            </p>
          )}
        </>
      )}
    </Card>
  );
}
