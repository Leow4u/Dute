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
import { UFS } from "@/lib/comercial/clientes";

type Props = {
  customerCode: string;
  stock: ManagedStock;
  stocks: ManagedStock[];
  users: StockUser[];
  close: () => void;
};

export function LocalDepotDialog({
  customerCode, stock, stocks, users, close, openSource,
}: Props & { openSource: (stock: ManagedStock) => void }) {
  const queryKey = ["local-depot-config", customerCode, stock.stock_id];
  const query = useQuery({
    queryKey,
    queryFn: () => getLocalDepotConfig(customerCode, stock.stock_id),
  });
  const [saving, setSaving] = useState(false);
  const sourceId = query.data?.source_stock_id;
  const source = stocks.find((item) => item.stock_id === sourceId);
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
        {sourceId && !query.isError && (
          <>
            <p>{stock.name} recebe reposições de {source?.name ?? sourceId}.</p>
            <DialogFooter>
              <Button variant="outline" onClick={close}>Fechar</Button>
              {source && (
                <Button onClick={() => openSource(source)}>Configurar em {source.name}</Button>
              )}
            </DialogFooter>
          </>
        )}
        {query.data && !sourceId && !query.isError && (
          <ConfigForm
            stock={stock}
            stocks={stocks}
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
  stocks,
  users,
  close,
  initial,
  setSaving,
}: Props & {
  initial: LocalDepotConfig;
  setSaving: (saving: boolean) => void;
}) {
  const [destinationId, setDestinationId] = useState(initial.destination_stock_id ?? "");
  const destination = destinationId
    ? stocks.find((item) => item.stock_id === destinationId)
    : stock;
  const sourceUsers = users.filter(
    (user) => stock.legacy_open || stock.allowed_user_ids.includes(user.uid),
  );
  const destinationUsers = users.filter(
    (user) => destination?.legacy_open || destination?.allowed_user_ids.includes(user.uid),
  );
  const [enabled, setEnabled] = useState(initial.enabled);
  const [state, setState] = useState(initial.destination_state ?? "");
  const [operators, setOperators] = useState(new Set(initial.operator_ids));
  const [savedManagers] = useState(initial.connection_manager_ids);
  const [connectionManagers, setConnectionManagers] = useState(
    new Set(savedManagers),
  );
  const managersEdited =
    savedManagers !== undefined &&
    (connectionManagers.size !== savedManagers.length ||
      savedManagers.some((uid) => !connectionManagers.has(uid)));
  const cache = useQueryClient();
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: () =>
      setLocalDepotConfig(customerCode, {
        stock_id: stock.stock_id,
        enabled,
        ...(state !== (initial.destination_state ?? "") ? { destination_state: state || null } : {}),
        expected_destination_stock_id: initial.destination_stock_id ?? null,
        ...(destinationId !== (initial.destination_stock_id ?? "")
          ? { destination_stock_id: destinationId || null }
          : {}),
        operator_ids: destinationUsers
          .filter((u) => operators.has(u.uid))
          .map((u) => u.uid),
        ...(managersEdited
          ? {
              expected_connection_manager_ids: savedManagers,
              connection_manager_ids: sourceUsers
                .filter((u) => connectionManagers.has(u.uid))
                .map((u) => u.uid),
            }
          : {}),
      }),
    onSuccess: async (result) => {
      if (destinationId !== (initial.destination_stock_id ?? "")) {
        for (const id of [destinationId, initial.destination_stock_id]) {
          if (id) cache.removeQueries({ queryKey: ["local-depot-config", customerCode, id], exact: true });
        }
      }
      cache.setQueryData(
        ["local-depot-config", customerCode, stock.stock_id],
        result,
      );
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["local-depot", customerCode] }),
        cache.invalidateQueries({ queryKey: ["portal-stock-access", customerCode] }),
      ]);
      toast({
        title: "Configuração do depósito salva",
        description: stock.name,
      });
      close();
    },
    onError: () =>
      cache.invalidateQueries({
        queryKey: ["local-depot-config", customerCode, stock.stock_id],
      }),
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
      <label className="block space-y-1 text-sm font-medium">
        <span>Estoque que recebe as reposições</span>
        <select
          className="block min-h-11 w-full rounded-md border bg-background px-3"
          value={destinationId}
          onChange={(event) => {
            setDestinationId(event.target.value);
            setOperators(new Set());
          }}
          disabled={save.isPending || !enabled}
        >
          <option value="">{stock.name} (este estoque)</option>
          {stocks.filter((item) => item.stock_id !== stock.stock_id).map((item) => (
            <option key={item.stock_id} value={item.stock_id}>{item.name}</option>
          ))}
        </select>
      </label>
      <label className="block space-y-1 text-sm font-medium">
        <span>UF de destino das reposições</span>
        <select
          className="block min-h-11 rounded-md border bg-background px-3"
          value={state}
          onChange={(event) => setState(event.target.value)}
          disabled={save.isPending || !enabled}
        >
          <option value="">Ainda não informada</option>
          {UFS.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
        </select>
      </label>
      <UserGrants
        title="Operadores do depósito local"
        hint={`Quem tem acesso a ${destination?.name ?? "este estoque"} pode consultar o depósito. Selecione quem também pode movimentá-lo.`}
        users={destinationUsers}
        selected={operators}
        onChange={setOperators}
        disabled={save.isPending || !enabled}
      />
      {savedManagers !== undefined && (
        <UserGrants
          title="Quem pode gerenciar a conexão com o Bling"
          hint="Essas pessoas poderão conectar a conta da loja, escolher o depósito do Bling e desconectar a conta."
          users={sourceUsers}
          selected={connectionManagers}
          onChange={setConnectionManagers}
          disabled={save.isPending}
        />
      )}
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

function UserGrants({
  title,
  hint,
  users,
  selected,
  onChange,
  disabled,
}: {
  title: string;
  hint: string;
  users: StockUser[];
  selected: Set<string>;
  onChange: (value: Set<string>) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="font-medium">{title}</legend>
      <p className="text-sm text-muted-foreground">{hint}</p>
      {users.map((user) => (
        <label
          key={user.uid}
          className="flex min-h-10 items-center gap-3 text-sm"
        >
          <input
            type="checkbox"
            checked={selected.has(user.uid)}
            onChange={(event) => {
              const next = new Set(selected);
              if (event.target.checked) next.add(user.uid);
              else next.delete(user.uid);
              onChange(next);
            }}
          />
          <span>
            {user.name || user.email}
            <span className="block text-xs text-muted-foreground">
              {user.email}
            </span>
          </span>
        </label>
      ))}
      {!users.length && (
        <p className="text-sm">
          Libere o acesso ao estoque para selecionar pessoas.
        </p>
      )}
    </fieldset>
  );
}
