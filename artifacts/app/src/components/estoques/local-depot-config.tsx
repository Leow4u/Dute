import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getLocalDepotConfig,
  setLocalDepotConfig,
  type LocalDepotConfig,
  type ManagedStock,
  type StockUser,
} from "@/lib/wms/customer-stocks";
import { useToast } from "@/hooks/use-toast";

type Props = {
  customerCode: string;
  stock: ManagedStock;
  users: StockUser[];
  close: () => void;
};

export function LocalDepotDialog({ customerCode, stock, users, close }: Props) {
  const queryKey = ["local-depot-config", customerCode, stock.stock_id];
  const query = useQuery({
    queryKey,
    queryFn: () => getLocalDepotConfig(customerCode, stock.stock_id),
  });
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Depósito local</DialogTitle>
          <DialogDescription>
            {stock.name} · {customerCode}
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <p role="status">Consultando configuração…</p>}
        {query.isError && (
          <div role="alert">
            <p>{query.error.message}</p>
            <Button variant="outline" onClick={() => void query.refetch()}>
              Tentar novamente
            </Button>
          </div>
        )}
        {query.data && !query.isError && (
          <ConfigForm
            stock={stock}
            customerCode={customerCode}
            users={users}
            close={close}
            initial={query.data}
            setSaving={setSaving}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConfigForm({
  customerCode,
  stock,
  users,
  close,
  initial,
  setSaving,
}: Props & {
  initial: LocalDepotConfig;
  setSaving: (saving: boolean) => void;
}) {
  const permitted = users.filter(
    (user) => stock.legacy_open || stock.allowed_user_ids.includes(user.uid),
  );
  const [enabled, setEnabled] = useState(initial.enabled);
  const [operators, setOperators] = useState(new Set(initial.operator_ids));
  const cache = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () =>
      setLocalDepotConfig(customerCode, {
        stock_id: stock.stock_id,
        enabled,
        operator_ids: permitted
          .filter((u) => operators.has(u.uid))
          .map((u) => u.uid),
      }),
    onSuccess: async (result) => {
      cache.setQueryData(
        ["local-depot-config", customerCode, stock.stock_id],
        result,
      );
      await cache.invalidateQueries({
        queryKey: ["local-depot", customerCode, stock.stock_id],
      });
      toast({
        title: "Configuração do depósito salva",
        description: stock.name,
      });
      close();
    },
    onSettled: () => setSaving(false),
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!save.isPending) {
      setSaving(true);
      save.mutate();
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <label className="flex items-center gap-3 font-semibold">
        <input
          type="checkbox"
          checked={enabled}
          disabled={save.isPending}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Habilitar depósito local neste estoque
      </label>
      <fieldset className="space-y-2" disabled={save.isPending || !enabled}>
        <legend className="font-medium">Operadores do depósito local</legend>
        <p className="text-sm text-muted-foreground">
          Escolha entre as pessoas com acesso a este estoque quem pode operar o
          depósito no portal.
        </p>
        {permitted.map((u) => (
          <label
            key={u.uid}
            className="flex min-h-10 items-center gap-3 text-sm"
          >
            <input
              type="checkbox"
              checked={operators.has(u.uid)}
              onChange={(e) => {
                const next = new Set(operators);
                if (e.target.checked) next.add(u.uid);
                else next.delete(u.uid);
                setOperators(next);
              }}
            />
            <span>
              {u.name || u.email}
              <span className="block text-xs text-muted-foreground">
                {u.email}
              </span>
            </span>
          </label>
        ))}
        {!permitted.length && (
          <p className="text-sm">
            Libere o acesso ao estoque para escolher operadores.
          </p>
        )}
      </fieldset>
      {save.isError && (
        <p role="alert" className="text-sm text-destructive">
          {save.error.message}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={save.isPending}
          onClick={close}
        >
          Cancelar
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? "Salvando…" : "Salvar configuração"}
        </Button>
      </DialogFooter>
    </form>
  );
}
