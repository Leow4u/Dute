import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useFurnitureCommand } from "@/lib/furniture";
import type { ManagedStock, StockUser } from "@/lib/wms/customer-stocks";

export function FurnitureStockPermission({
  user,
  read,
  write,
  onChange,
}: {
  user: StockUser;
  read: boolean;
  write: boolean;
  onChange: (read: boolean, write: boolean) => void;
}) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
      <span className="min-w-0">
        <strong className="block break-words">{user.name || user.email}</strong>
        {user.name && (
          <span className="break-all text-muted-foreground">{user.email}</span>
        )}
      </span>
      <select
        className="min-h-10 rounded-md border bg-background px-2"
        aria-label={`Acesso de ${user.name || user.email}`}
        value={write ? "write" : read ? "read" : "none"}
        onChange={(event) =>
          onChange(
            event.target.value !== "none",
            event.target.value === "write",
          )
        }
      >
        <option value="none">Sem acesso</option>
        <option value="read">Consultar</option>
        <option value="write">Consultar e solicitar</option>
      </select>
    </label>
  );
}

export function FurnitureBillingAccess({
  customer,
  users,
  stocks,
  close,
}: {
  customer: string;
  users: StockUser[];
  stocks: ManagedStock[];
  close: () => void;
}) {
  const [uid, setUid] = useState("");
  const [allowed, setAllowed] = useState(false);
  const [error, setError] = useState("");
  const command = useFurnitureCommand(customer);
  const cache = useQueryClient();
  const areas = stocks.filter((stock) => stock.stock_id !== "geral");
  const hasAll = Boolean(
    areas.length &&
    areas.every(
      (stock) => stock.legacy_open || stock.allowed_user_ids.includes(uid),
    ),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !command.isPending) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Faturas consolidadas</DialogTitle>
          <DialogDescription>
            Selecione quem pode consultar o faturamento de todas as áreas de{" "}
            {customer}.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!uid || command.isPending || (allowed && !hasAll)) return;
            try {
              await command.mutateAsync({
                action: "billing.grant",
                data: { uid, billing_consolidated: allowed },
              });
              await cache.invalidateQueries({
                queryKey: ["stock-management", customer],
              });
              close();
            } catch (cause) {
              setError(
                cause instanceof Error
                  ? cause.message
                  : "Não foi possível salvar a autorização.",
              );
            }
          }}
        >
          <label className="grid gap-1 text-sm font-semibold">
            Pessoa do portal
            <select
              required
              className="min-h-10 rounded-md border bg-background px-3"
              value={uid}
              onChange={(event) => {
                const id = event.target.value;
                setUid(id);
                setAllowed(
                  users.find((u) => u.uid === id)
                    ?.furniture_billing_consolidated === true,
                );
                setError("");
              }}
            >
              <option value="">Selecione uma pessoa</option>
              {users.map((user) => (
                <option key={user.uid} value={user.uid}>
                  {user.name || user.email}
                </option>
              ))}
            </select>
          </label>
          {uid && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={allowed}
                disabled={command.isPending || (!allowed && !hasAll)}
                onChange={(event) => setAllowed(event.target.checked)}
              />
              Consultar faturas consolidadas
            </label>
          )}
          {uid && !hasAll && (
            <p className="text-sm text-muted-foreground">
              Para conceder esta autorização, a pessoa precisa poder consultar
              todos os estoques de área.
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={command.isPending}
              onClick={close}
            >
              Cancelar
            </Button>
            <BotaoDeAcao
              type="submit"
              estado={command.isPending ? "andamento" : "repouso"}
              rotulo="Salvar autorização"
              andamento="Salvando autorização…"
              bloqueado={!uid || (allowed && !hasAll)}
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
