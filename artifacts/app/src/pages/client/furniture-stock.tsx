import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { FurniturePhoto } from "@/lib/furniture-photo";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";

export const conditionNames: Record<string, string> = {
  otimo: "Ótimo",
  bom: "Bom",
  ruim: "Ruim",
  danificado: "Danificado",
};

export type FurnitureForm =
  | { kind: "project" | "notice"; stock: string }
  | { kind: "reserve"; stock: string; sku: string; asset?: string }
  | { kind: "release" | "withdraw"; reservation: FurnitureRow }
  | { kind: "cancel"; shipment: FurnitureRow }
  | { kind: "cancelService"; service: FurnitureRow }
  | { kind: "service"; balance: FurnitureRow; shipment?: FurnitureRow };

export function stockForForm(form: FurnitureForm): string {
  if ("stock" in form) return form.stock;
  if ("balance" in form) return form.balance.stock_id;
  if ("shipment" in form) return form.shipment.stock_id;
  if ("service" in form) return form.service.stock_id;
  return form.reservation.stock_id;
}

export const stockName = (data: FurnitureSnapshot, id: string) =>
  String(data.stocks.find((row) => row.id === id)?.name ?? id);

export const productName = (data: FurnitureSnapshot, sku: string) =>
  String(data.products.find((row) => row.sku === sku)?.name ?? sku);

export function canMove(data: FurnitureSnapshot, stock: string) {
  return (
    !!stock &&
    data.stocks.some(
      (row) =>
        row.id === stock &&
        row.active !== false &&
        !["archived", "inactive"].includes(row.status),
    ) &&
    (data.writable === null || data.writable.includes(stock))
  );
}

export function available(balance: FurnitureRow) {
  return Math.max(
    0,
    Number(balance.quantity || 0) -
      Number(balance.reserved || 0) -
      Number(balance.blocked || 0),
  );
}

export function eligibleAsset(data: FurnitureSnapshot, row: FurnitureRow) {
  if (!row.asset_id || !Number(row.quantity) || Number(row.blocked))
    return false;
  if (available(row) > 0) return true;
  // Uma reserva genérica pode trocar esta peça por outra equivalente no mesmo estoque.
  const generic = data.reservations.some(
    (reservation) =>
      reservation.stock_id === row.stock_id &&
      reservation.sku === row.sku &&
      reservation.status === "active" &&
      !reservation.asset_id &&
      reservation.allocations?.some(
        (line: { balance_id: string }) => line.balance_id === row.id,
      ),
  );
  return (
    generic &&
    data.balances.some(
      (other) =>
        other.stock_id === row.stock_id &&
        other.sku === row.sku &&
        other.condition === row.condition &&
        available(other) > 0,
    )
  );
}

export function unclaimedReturn(
  data: FurnitureSnapshot,
  shipment: FurnitureRow,
  balance: string,
) {
  const delivered = (shipment.allocations || [])
    .filter((line: { balance_id: string }) => line.balance_id === balance)
    .reduce(
      (n: number, line: { quantity: number }) => n + Number(line.quantity),
      0,
    );
  const claimed = data.services
    .filter(
      (s) =>
        s.kind === "return" &&
        s.shipment_id === shipment.id &&
        s.balance_id === balance &&
        s.status !== "cancelled",
    )
    .reduce((sum, s) => sum + Number(s.quantity), 0);
  return Math.max(0, delivered - claimed);
}

function searchable(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR");
}

export type StockGroup = {
  stock: string;
  sku: string;
  name: string;
  available: number;
  reserved: number;
  receiving: number;
  blocked: number;
  balances: FurnitureRow[];
};

export function stockGroups(
  data: FurnitureSnapshot,
  stock: string,
  search: string,
): StockGroup[] {
  const groups = new Map<string, StockGroup>();
  const groupFor = (row: FurnitureRow) => {
    const key = JSON.stringify([row.stock_id, row.sku]);
    let group = groups.get(key);
    if (!group) {
      group = {
        stock: row.stock_id,
        sku: row.sku,
        name: row.name || productName(data, row.sku),
        available: 0,
        reserved: 0,
        receiving: 0,
        blocked: 0,
        balances: [],
      };
      groups.set(key, group);
    }
    return group;
  };
  for (const row of data.balances) {
    if (stock && row.stock_id !== stock) continue;
    if (!(Number(row.quantity) > 0)) continue;
    const group = groupFor(row);
    group.available += available(row);
    group.reserved += Number(row.reserved || 0);
    group.blocked += Number(row.blocked || 0);
    group.balances.push(row);
  }
  for (const row of data.receipts) {
    if (stock && row.stock_id !== stock) continue;
    if (row.kind === "receipt" && row.status === "received")
      groupFor(row).receiving += Number(row.quantity || 0);
  }
  const term = searchable(search.trim());
  return [...groups.values()]
    .filter(
      (group) =>
        searchable(group.name).includes(term) ||
        searchable(group.sku).includes(term) ||
        group.balances.some((row) =>
          [row.asset_tag, row.serial, row.asset_id].some((part) =>
            searchable(part).includes(term),
          ),
        ),
    )
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, "pt-BR") ||
        a.stock.localeCompare(b.stock, "pt-BR"),
    );
}

function BalanceDetails({
  row,
  writable,
  selectable,
  onOpen,
}: {
  row: FurnitureRow;
  writable: boolean;
  selectable: boolean;
  onOpen: (form: FurnitureForm) => void;
}) {
  const [showPhoto, setPhoto] = useState(false);
  const free = available(row);
  return (
    <li className="grid gap-2 border-t py-3 md:grid-cols-[1fr_auto]">
      <div className="space-y-1 text-sm">
        <p className="font-medium">
          {row.asset_id
            ? `Patrimônio ${row.asset_tag || row.asset_id}`
            : `${row.quantity} unidade(s)`}
        </p>
        {row.serial && <p>Série {row.serial}</p>}
        <p>
          {conditionNames[row.condition] || row.condition} · {row.location}
        </p>
        <p>
          Disponíveis {free} · Reservadas {row.reserved || 0} · Bloqueadas{" "}
          {row.blocked || 0}
        </p>
        {row.photo && (
          <Button size="sm" variant="link" onClick={() => setPhoto(!showPhoto)}>
            {showPhoto ? "Ocultar foto" : "Ver foto"}
          </Button>
        )}
        {showPhoto && (
          <FurniturePhoto
            key={row.photo}
            path={row.photo}
            alt="Condição da peça no recebimento"
            className="max-h-64 rounded-lg object-contain"
          />
        )}
      </div>
      {writable && (
        <div className="flex flex-wrap items-start gap-2">
          {selectable && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                onOpen({
                  kind: "reserve",
                  stock: row.stock_id,
                  sku: row.sku,
                  asset: row.asset_id,
                })
              }
            >
              Reservar esta peça
            </Button>
          )}
          {Number(row.quantity) >
            Number(row.reserved || 0) + Number(row.service_held || 0) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onOpen({ kind: "service", balance: row })}
            >
              Solicitar serviço
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

export function QuantityTotals({
  entries,
  label,
}: {
  entries: Array<[string, number]>;
  label: string;
}) {
  return (
    <dl
      aria-label={label}
      className="flex flex-wrap gap-x-8 gap-y-2 rounded-lg border bg-card px-4 py-3"
    >
      {entries.map(([term, quantity]) => (
        <div key={term}>
          <dt className="text-xs text-muted-foreground">{term}</dt>
          <dd className="text-xl font-semibold tabular-nums">
            {quantity.toLocaleString("pt-BR")}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function FurnitureStock({
  data,
  stock,
  onOpen,
}: {
  data: FurnitureSnapshot;
  stock: string;
  onOpen: (form: FurnitureForm) => void;
}) {
  const [search, setSearch] = useState("");
  const groups = stockGroups(data, stock, search);
  const [expanded, setExpanded] = useState("");
  const chosen = groups.find(
    (group) => JSON.stringify([group.stock, group.sku]) === expanded,
  );
  const product = chosen && data.products.find((row) => row.sku === chosen.sku);
  return (
    <>
      <label className="grid max-w-xl gap-1.5 text-sm font-medium">
        Buscar produto, patrimônio ou série
        <Input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {groups.length > 0 && (
        <QuantityTotals
          label="Saldos dos itens exibidos"
          entries={[
            ["Disponíveis", groups.reduce((n, g) => n + g.available, 0)],
            ["Reservadas", groups.reduce((n, g) => n + g.reserved, 0)],
            ["Bloqueadas", groups.reduce((n, g) => n + g.blocked, 0)],
            ["Em recebimento", groups.reduce((n, g) => n + g.receiving, 0)],
          ]}
        />
      )}
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {search
            ? "Nenhum item encontrado."
            : "Nenhum material neste estoque."}
        </p>
      ) : (
        <div className="rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  "Produto",
                  "Estoque",
                  "Disponível",
                  "Reservado",
                  "Bloqueado",
                  "Em recebimento",
                  "Ações",
                ].map((title) => (
                  <TableHead key={title}>{title}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group) => {
                const key = JSON.stringify([group.stock, group.sku]);
                return (
                  <TableRow key={key}>
                    <TableCell>
                      <button
                        className="text-left font-medium text-primary-texto hover:underline"
                        aria-expanded={expanded === key}
                        onClick={() => setExpanded(expanded === key ? "" : key)}
                      >
                        {group.name}
                      </button>
                      <div className="text-xs text-muted-foreground">
                        {group.sku}
                      </div>
                    </TableCell>
                    <TableCell>{stockName(data, group.stock)}</TableCell>
                    <TableCell>{group.available}</TableCell>
                    <TableCell>{group.reserved}</TableCell>
                    <TableCell>{group.blocked}</TableCell>
                    <TableCell>{group.receiving}</TableCell>
                    <TableCell>
                      {canMove(data, group.stock) && group.available > 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            onOpen({
                              kind: "reserve",
                              stock: group.stock,
                              sku: group.sku,
                            })
                          }
                        >
                          Reservar
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {chosen && (
        <section
          className="space-y-2 rounded-lg border bg-card p-4"
          aria-label={`Detalhes de ${chosen.name}`}
        >
          <h2 className="text-lg font-semibold">
            {chosen.name} · {stockName(data, chosen.stock)}
          </h2>
          {product && (
            <dl className="flex flex-wrap gap-4 text-sm">
              {Object.entries({
                Tipo: product.type,
                Marca: product.brand,
                Modelo: product.model,
                Cor: product.color,
                Medidas: product.dimensions,
              })
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{String(value)}</dd>
                  </div>
                ))}
            </dl>
          )}
          {chosen.balances.length ? (
            <ul>
              {chosen.balances.map((row) => (
                <BalanceDetails
                  key={row.id}
                  row={row}
                  writable={canMove(data, row.stock_id)}
                  selectable={eligibleAsset(data, row)}
                  onOpen={onOpen}
                />
              ))}
            </ul>
          ) : (
            <p>Aguardando guarda.</p>
          )}
        </section>
      )}
    </>
  );
}
