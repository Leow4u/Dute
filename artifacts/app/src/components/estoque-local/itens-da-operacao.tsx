import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import {
  createLocalReplenishment,
  issueLocalStock,
  localDepotKey,
  suggestedReplenishment,
  type DepotQuantity,
  type LocalDepotItem,
} from "@/lib/portal/deposito-local";
import { filtrarItens, ItemDoDeposito, nomeDoItem } from "./item-do-deposito";

export type OperationKind = "suggested" | "manual" | "issue";

type Props = {
  customer: string;
  stockId: string;
  uid: string;
  kind: OperationKind;
  catalog: LocalDepotItem[];
  initial: DepotQuantity[];
  onClose: () => void;
};

export function ItensDaOperacao({
  customer,
  stockId,
  uid,
  kind,
  catalog,
  initial,
  onClose,
}: Props) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      initial
        .slice(0, 50)
        .map((line) => [line.sku_code, String(line.quantity)]),
    ),
  );
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(8);
  const [picking, setPicking] = useState(initial.length === 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const retry = useRef<{ signature: string; key: string } | null>(null);
  const withdrawal = kind === "issue";
  const index = new Map(catalog.map((item) => [item.sku_code, item]));
  const selected = Object.entries(quantities);
  const available = filtrarItens(catalog, search).filter(
    (item) => !Object.hasOwn(quantities, item.sku_code) && maxFor(item) > 0,
  );

  function maxFor(item: LocalDepotItem) {
    if (withdrawal) return Math.min(999999, item.local_on_hand);
    if (kind === "suggested")
      return Math.min(999999, suggestedReplenishment(item));
    return 999999;
  }
  function change(sku: string, value: string) {
    setQuantities((previous) => ({ ...previous, [sku]: value }));
    setError("");
  }
  function remove(sku: string) {
    setQuantities((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([id]) => id !== sku)),
    );
    setPicking(true);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const items = selected
      .map(([sku_code, raw]) => ({ sku_code, quantity: Number(raw) }))
      .sort((a, b) => a.sku_code.localeCompare(b.sku_code));
    if (
      !items.length ||
      items.some(
        (line) =>
          !index.has(line.sku_code) ||
          !Number.isSafeInteger(line.quantity) ||
          line.quantity <= 0,
      )
    ) {
      setError(
        "Escolha pelo menos um item e informe uma quantidade inteira maior que zero para cada linha.",
      );
      return;
    }
    if (
      items.length > 50 ||
      items.some((line) => line.quantity > maxFor(index.get(line.sku_code)!))
    ) {
      setError(
        withdrawal
          ? "Informe até 50 itens e confira o saldo disponível no depósito local."
          : kind === "suggested"
            ? "Revise as quantidades atualizadas. Use uma solicitação manual para pedir acima da sugestão."
            : "Informe até 50 itens e no máximo 999.999 peças por item.",
      );
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setError("");
    const storageKey =
      "dute:operacao-local:" + JSON.stringify([uid, customer, stockId, kind]);
    const signature = JSON.stringify(items);
    try {
      if (!retry.current) {
        try {
          retry.current = JSON.parse(
            sessionStorage.getItem(storageKey) || "null",
          );
        } catch {
          /* A visita ainda preserva a chave. */
        }
      }
      const key =
        retry.current?.signature === signature && retry.current.key
          ? retry.current.key
          : crypto.randomUUID();
      retry.current = { signature, key };
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(retry.current));
      } catch {
        /* Gravação pode estar indisponível. */
      }
      if (withdrawal) await issueLocalStock(customer, stockId, items, key);
      else
        await createLocalReplenishment(
          customer,
          stockId,
          kind === "suggested" ? "suggested" : "manual",
          items,
          key,
        );
      try {
        const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        if (stored?.key === key) sessionStorage.removeItem(storageKey);
      } catch {
        /* A operação já foi confirmada. */
      }
      retry.current = null;
      await queryClient.invalidateQueries({
        queryKey: localDepotKey(customer, stockId),
      });
      toast({
        title: withdrawal
          ? "Saída registrada no depósito local"
          : "Reposição enviada para a Dutelog",
      });
      onClose();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Não foi possível registrar a operação. Tente novamente.",
      );
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Card className="p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
        <h2 className="text-lg font-semibold">
          {withdrawal
            ? "Registrar saída para a loja"
            : kind === "suggested"
              ? "Revisar sugestão"
              : "Solicitar reposição manual"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {withdrawal
            ? "Confirme as quantidades entregues. A baixa é feita no depósito local. O saldo da loja é informado pelo Bling."
            : "A Dutelog recebe a solicitação e aprova a separação no estoque central."}
        </p>
        {initial.length > 50 && (
          <p className="text-sm text-muted-foreground">
            Os primeiros 50 itens foram selecionados. Você poderá registrar os
            demais em seguida.
          </p>
        )}
        <fieldset disabled={busy} className="space-y-3">
          <ul className="divide-y">
            {selected.map(([sku, value]) => {
              const item = index.get(sku);
              if (!item)
                return (
                  <li
                    key={sku}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <span>{sku} · Item indisponível</span>
                    <Button
                      variant="outline"
                      type="button"
                      onClick={() => remove(sku)}
                    >
                      Remover
                    </Button>
                  </li>
                );
              return (
                <li
                  key={sku}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <ItemDoDeposito item={item} />
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-muted-foreground">
                      {withdrawal
                        ? `No depósito: ${item.local_on_hand}`
                        : "Quantidade"}
                      <Input
                        aria-label={`Quantidade de ${nomeDoItem(item)}`}
                        type="number"
                        value={value}
                        onChange={(e) => change(sku, e.target.value)}
                        min={1}
                        max={maxFor(item)}
                        required
                        step={1}
                        inputMode="numeric"
                        className="mt-1 w-24"
                      />
                    </label>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remover ${nomeDoItem(item)}`}
                      type="button"
                      onClick={() => remove(sku)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          {!picking && (
            <Button
              variant="outline"
              type="button"
              onClick={() => setPicking(true)}
            >
              <Plus />
              Adicionar item
            </Button>
          )}
          {picking && (
            <div className="space-y-2">
              <Input
                aria-label="Buscar itens para adicionar"
                placeholder="Buscar por produto, código ou variação"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(8);
                }}
              />
              {available.length ? (
                <ul className="divide-y">
                  {available.slice(0, limit).map((item) => (
                    <li
                      key={item.sku_code}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <ItemDoDeposito item={item} />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={selected.length >= 50}
                        aria-label={`Adicionar ${nomeDoItem(item)}`}
                        onClick={() => change(item.sku_code, "1")}
                      >
                        <Plus aria-hidden="true" />
                        Adicionar
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Nenhum item disponível para adicionar.
                </p>
              )}
              {available.length > limit && (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setLimit(limit + 20)}
                >
                  Mostrar mais itens
                </Button>
              )}
            </div>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            disabled={busy}
            type="button"
            variant="outline"
            onClick={onClose}
          >
            Cancelar
          </Button>
          <Button disabled={busy || !selected.length} type="submit">
            {busy
              ? "Registrando…"
              : withdrawal
                ? "Confirmar saída local"
                : kind === "suggested"
                  ? "Aprovar sugestão e solicitar"
                  : "Solicitar reposição"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
