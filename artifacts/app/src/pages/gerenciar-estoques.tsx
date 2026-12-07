import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PackagePlus, Plus, Users, Warehouse } from "lucide-react";
import { Link } from "wouter";

import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { Button } from "@/components/ui/button";
import { Esqueleto } from "@/components/ui/esqueleto";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { LinhaDeEstado } from "@/components/ui/linha-de-estado";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FurnitureBillingAccess, FurnitureStockPermission } from "@/components/estoques/furniture-permissions";
import { useFurniture } from "@/lib/furniture";
import { LocalDepotDialog } from "@/components/estoques/local-depot-config";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { useToast } from "@/hooks/use-toast";
import { useActiveCustomer } from "@/lib/active-customer-context";
import { recordCustomerCode } from "@/lib/active-customer";
import { recordStockId } from "@/lib/wms/stock-scope";
import {
  saveStock,
  useStockManagement,
  useStockSkus,
  type ManagedStock,
  type StockUser,
} from "@/lib/wms/customer-stocks";

function setMembership(members: Set<string>, uid: string, enabled: boolean) {
  const next = new Set(members);
  if (enabled) next.add(uid);
  else next.delete(uid);
  return next;
}

function AccessDialog({
  stock,
  users,
  customerCode,
  furniture,
  close,
}: {
  stock?: ManagedStock;
  users: StockUser[];
  customerCode: string;
  furniture: boolean;
  close: () => void;
}) {
  const [name, setName] = useState("");
  const [selected, setSelected] = useState(
    () => new Set(stock?.legacy_open ? users.map((user) => user.uid) : stock?.allowed_user_ids || []),
  );
  const [writers, setWriters] = useState(() => new Set(stock?.furniture_write_user_ids ?? []));
  const { toast } = useToast();
  const queries = useQueryClient();
  const save = useMutation({
    mutationFn: () => furniture
      ? saveStock(customerCode, name.trim(), [...selected], stock?.stock_id, [...writers])
      : saveStock(customerCode, name.trim(), [...selected], stock?.stock_id),
    onSuccess: (result) => {
      void queries.invalidateQueries({ queryKey: ["stock-management", customerCode] });
      void queries.invalidateQueries({ queryKey: ["customer-stocks", customerCode] });
      if (furniture) void queries.invalidateQueries({ queryKey: ["furniture", customerCode] });
      toast({ title: stock ? "Acessos atualizados" : "Estoque criado", description: result.name });
      close();
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!save.isPending && (stock || name.trim())) save.mutate();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{stock ? "Gerenciar acesso" : "Novo estoque"}</DialogTitle>
          <DialogDescription>
            {stock ? `${stock.name} · ${customerCode}` : `Crie um estoque para ${customerCode}.`}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-5" onSubmit={submit}>
          {!stock && (
            <div className="space-y-2">
              <Label htmlFor="stock-name">Nome do estoque</Label>
              <Input
                id="stock-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                required
                autoFocus
                disabled={save.isPending}
              />
            </div>
          )}
          <fieldset disabled={save.isPending} className="space-y-2">
            <legend className="font-semibold">Quem pode acessar</legend>
            <p className="text-sm text-muted-foreground">
              {furniture ? "Defina quem pode consultar o estoque e quem também pode solicitar movimentações." : "As pessoas selecionadas podem consultar os itens e fazer pedidos neste estoque pelo portal."}
            </p>
            {stock?.legacy_open && (
              <p className="text-sm text-muted-foreground">
                Este estoque inclui automaticamente as pessoas do cliente. Ao salvar, passam a valer os acessos
                selecionados.
              </p>
            )}
            <div className="max-h-56 divide-y overflow-y-auto rounded-md border">
              {users.map((user) => furniture ? (
                <FurnitureStockPermission key={user.uid} user={user} read={selected.has(user.uid)} write={writers.has(user.uid)} onChange={(read, write) => {
                  setSelected((current) => setMembership(current, user.uid, read));
                  setWriters((current) => setMembership(current, user.uid, write));
                }} />
              ) : (
                <label key={user.uid} className="flex cursor-pointer items-center gap-3 p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.has(user.uid)}
                    onChange={(event) => {
                      setSelected(setMembership(selected, user.uid, event.target.checked));
                    }}
                  />
                  <span className="min-w-0">
                    <strong className="block break-words">{user.name || user.email}</strong>
                    {user.name && <span className="break-all text-muted-foreground">{user.email}</span>}
                  </span>
                </label>
              ))}
              {!users.length && (
                <p className="p-3 text-sm text-muted-foreground">Nenhuma pessoa ativa no portal deste cliente.</p>
              )}
            </div>
            {!selected.size && (
              <p className="text-sm text-muted-foreground">Somente a equipe interna poderá ver este estoque.</p>
            )}
          </fieldset>
          {save.error && (
            <p role="alert" className="text-sm text-destructive">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={close}>
              Cancelar
            </Button>
            <BotaoDeAcao
              type="submit"
              estado={save.isPending ? "andamento" : "repouso"}
              rotulo={stock ? "Salvar acessos" : "Criar estoque"}
              andamento={stock ? "Salvando acessos…" : "Criando estoque…"}
              bloqueado={!stock && !name.trim()}
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CustomerStocksPage({ code, name, furniture, pilot, finance }: { code: string; name: string; furniture: boolean; pilot: boolean; finance: boolean }) {
  const registry = useStockManagement(code);
  const skus = useStockSkus(!pilot);
  const furnitureStock = useFurniture(pilot ? code : "");
  const query = useLeituraComFalha(registry);
  const legacy = useLeituraComFalha(skus);
  const furnitureData = useLeituraComFalha(furnitureStock);
  const catalog = pilot ? furnitureData : legacy;
  const counts = useMemo(() => {
    const byStock = new Map<string, { items: number; units: number; available: number }>();
    if (pilot) {
      const counted = new Map<string, Set<string>>();
      for (const row of furnitureData.data?.balances ?? []) {
        if (!(row.quantity > 0)) continue;
        const count = byStock.get(row.stock_id) ?? { items: 0, units: 0, available: 0 };
        const products = counted.get(row.stock_id) ?? new Set<string>();
        products.add(row.sku);
        counted.set(row.stock_id, products);
        count.items = products.size;
        count.units += row.quantity;
        count.available += Math.max(0, row.quantity - (row.reserved ?? 0) - (row.blocked ?? 0));
        byStock.set(row.stock_id, count);
      }
      return byStock;
    }
    for (const sku of legacy.data?.items || []) {
      if (recordCustomerCode(sku) !== code || sku.archived === true || sku.status === "archived") continue;
      const id = recordStockId(sku);
      const count = byStock.get(id) || { items: 0, units: 0, available: 0 };
      const qty = Number(sku.estoque_atual) || 0;
      count.items++;
      count.units += qty;
      count.available +=
        Number(sku.estoque_disponivel ?? Math.max(0, qty - Number(sku.estoque_reservado || 0))) || 0;
      byStock.set(id, count);
    }
    return byStock;
  }, [legacy.data, furnitureData.data, code, pilot]);
  const showNumber = (quantity?: number) => (catalog.data ? (quantity || 0).toLocaleString("pt-BR") : "—");
  const [billing, setBilling] = useState(false);
  const [localDepot, setLocalDepot] = useState<ManagedStock | null>(null);
  const [dialog, setDialog] = useState<ManagedStock | "new" | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader
        title={`Estoques de ${name}`}
        description="Gerencie os estoques e o acesso das pessoas no portal."
        estado={<LinhaDeEstado id="estado-dos-estoques" leitura={[query, catalog]} objeto="estoques" />}
        actions={
          <>{pilot && finance && <Button variant="outline" disabled={!query.data} onClick={() => setBilling(true)}>Faturas consolidadas</Button>}
          {furniture && !pilot && <Button variant="outline" asChild><Link href="/estoque/mobiliario">Configurar ativação</Link></Button>}
          <Button disabled={!query.data} onClick={() => setDialog("new")}>
            <Plus className="size-4" />
            Novo estoque
          </Button></>
        }
      />
      {query.isError && !query.data && (
        <FalhaNaLeitura leitura={query} mensagem="Não consegui carregar os estoques." focoAoSair="estado-dos-estoques" />
      )}
      {query.data?.stocks.some((stock) => stock.legacy_open) && (
        <p className="rounded-md border bg-muted/30 p-3 text-sm">
          Ao criar o próximo estoque, as pessoas atuais manterão acesso a{" "}
          {query.data.stocks.find((stock) => stock.legacy_open)?.name}. Use Acessos para revisar essa lista e
          incluir novas pessoas.
        </p>
      )}
      {query.isLoading && (
        <div aria-busy="true" aria-describedby="estado-dos-estoques" className="space-y-4">
          <Esqueleto className="h-20 w-full" />
          <Esqueleto className="h-32 w-full" />
        </div>
      )}
      {catalog.isError && !catalog.data && (
        <FalhaNaLeitura leitura={catalog} mensagem="Não consegui carregar os saldos." focoAoSair="estado-dos-estoques" />
      )}
      {query.data && (
        <div className="grid grid-cols-3 divide-x rounded-lg border bg-card py-4">
          {[
            ["Estoques cadastrados", query.data.stocks.length],
            ["Itens cadastrados", showNumber([...counts.values()].reduce((sum, v) => sum + v.items, 0))],
            ["Peças armazenadas", showNumber([...counts.values()].reduce((sum, v) => sum + v.units, 0))],
          ].map(([label, value]) => (
            <div key={label} className="px-3 sm:px-5">
              <p className="text-xs text-muted-foreground">{label}</p>
              <strong className="text-2xl tabular-nums">{value}</strong>
            </div>
          ))}
        </div>
      )}
      {query.data && (
        <section className="overflow-hidden rounded-lg border bg-card">
          <h2 className="border-b px-5 py-4 font-semibold">Estoques cadastrados · {query.data.stocks.length}</h2>
          <ul className="divide-y">
            {query.data.stocks.map((stock) => {
              const saldo = counts.get(stock.stock_id);
              const params = new URLSearchParams({ customer_code: code, stock_id: stock.stock_id });
              const count = stock.legacy_open ? query.data.users.length : stock.allowed_user_ids.length;
              return (
                <li key={stock.stock_id} className="flex flex-wrap items-center gap-3 p-4">
                  <Warehouse aria-hidden="true" className="size-5 text-muted-foreground" />
                  <strong className="min-w-24 flex-1 break-words">{stock.name}</strong>
                  <span className="text-sm text-muted-foreground">
                    {showNumber(saldo?.items)} {saldo?.items === 1 ? "item" : "itens"} ·{" "}
                    {showNumber(saldo?.units)} {saldo?.units === 1 ? "peça" : "peças"} ·{" "}
                    {showNumber(saldo?.available)} {saldo?.available === 1 ? "disponível" : "disponíveis"}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Gerenciar acesso de ${stock.name}, ${count} pessoas`}
                    onClick={() => setDialog(stock)}
                  >
                    <Users className="size-4" />
                    Acessos · {count}
                  </Button>
                  {!pilot && <Button size="sm" variant="outline" onClick={() => setLocalDepot(stock)} aria-label={`Configurar depósito local de ${stock.name}`}>Depósito local</Button>}
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/estoque?${params}`}>Ver itens</Link>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <Link href={`/wms/receber?${params}`}>
                      <PackagePlus className="size-4" />
                      Receber
                    </Link>
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {billing && query.data && <FurnitureBillingAccess customer={code} users={query.data.users} stocks={query.data.stocks} close={() => setBilling(false)} />}
      {localDepot && query.data && <LocalDepotDialog key={localDepot.stock_id} openSource={setLocalDepot} stock={localDepot} stocks={query.data.stocks} users={query.data.users} customerCode={code} close={() => setLocalDepot(null)} />}
      {dialog && query.data && (
        <AccessDialog
          stock={dialog === "new" ? undefined : dialog}
          customerCode={code}
          furniture={furniture}
          users={query.data.users}
          close={() => setDialog(null)}
        />
      )}
    </div>
  );
}

export default function GerenciarEstoques() {
  const { code, active } = useActiveCustomer();
  return <CustomerStocksPage key={code} code={code} name={active.name}
    furniture={active.profile?.template.key === "mobiliario"} pilot={active.profile?.furnitureEnabled === true}
    finance={active.profile?.modules.includes("financeiro") === true} />;
}
