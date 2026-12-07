import { useState } from "react";
import { Link, useSearch } from "wouter";

import { Button } from "@/components/ui/button";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";
import { FurnitureField, selectClass } from "./furniture-form";
import {
  canMove,
  conditionNames,
  unclaimedReturn,
  QuantityTotals,
  productName,
  stockName,
  type FurnitureForm,
} from "./furniture-stock";

const orderStatus: Record<string, string> = {
  planned: "Retirada solicitada",
  dispatched: "Em trânsito",
  delivered: "Entregue",
  cancelled: "Cancelada",
};
const serviceStatus: Record<string, string> = {
  requested: "Solicitado",
  awaiting_authorization: "Aguardando autorização",
  authorized: "Autorizado",
  completed: "Concluído",
  cancelled: "Cancelado",
};
const serviceName: Record<string, string> = {
  return: "Devolução",
  maintenance: "Manutenção",
  discard: "Descarte",
};
const actions: Record<string, string> = {
  "project.create": "Obra criada",
  reserve: "Reserva registrada",
  release: "Reserva liberada",
  "shipment.create": "Retirada solicitada",
  "shipment.dispatch": "Material despachado",
  "shipment.deliver": "Material entregue",
  "shipment.cancel": "Retirada cancelada",
  "receipt.notice": "Envio avisado",
  "receipt.receive": "Recebimento conferido",
  "receipt.store": "Material guardado",
  "service.request": "Serviço solicitado",
  "service.complete": "Serviço concluído",
  "service.authorize": "Descarte autorizado",
  "service.cancel": "Serviço cancelado",
};
function displayDate(value: unknown) {
  if (!value) return "";
  const input = value as { seconds?: number; _seconds?: number };
  const seconds = input.seconds ?? input._seconds;
  const date =
    seconds !== undefined
      ? new Date(seconds * 1000)
      : new Date(
          String(value).length === 10
            ? String(value) + "T12:00:00"
            : String(value),
        );
  return Number.isNaN(date.valueOf()) ? "" : date.toLocaleDateString("pt-BR");
}

type ProjectProps = {
  data: FurnitureSnapshot;
  stock: string;
  onOpen: (form: FurnitureForm) => void;
};

export function FurnitureServices({ data, stock, onOpen }: ProjectProps) {
  const services = data.services.filter(
    (row) => !stock || row.stock_id === stock,
  );
  return (
    <section aria-label="Serviços solicitados">
      <h2 className="mb-3 text-lg font-semibold">Serviços solicitados</h2>
      {services.length ? (
        <ul className="divide-y rounded-lg border bg-card px-4">
          {services.map((row) => (
            <li key={row.id} className="grid gap-1 py-3 text-sm">
              <strong>
                {serviceName[row.kind]} · {productName(data, row.sku)}
              </strong>
              <span>
                {stockName(data, row.stock_id)} · {row.quantity} unidade(s) ·{" "}
                {serviceStatus[row.status] || row.status}
              </span>
              {canMove(data, row.stock_id) &&
                ["requested", "awaiting_authorization"].includes(
                  row.status,
                ) && (
                  <div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        onOpen({ kind: "cancelService", service: row })
                      }
                    >
                      Cancelar serviço
                    </Button>
                  </div>
                )}
              {row.notes && (
                <span className="text-muted-foreground">{row.notes}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Nenhum serviço solicitado.
        </p>
      )}
    </section>
  );
}

export function FurnitureProjects({ data, stock, onOpen }: ProjectProps) {
  const params = new URLSearchParams(useSearch());
  const [chosen, setChosen] = useState(params.get("obra") || "");
  const projects = data.projects.filter(
    (row) => !stock || (row.stock_ids || [row.stock_id]).includes(stock),
  );
  const project = projects.find((row) => row.id === chosen);
  const noProject = chosen === "without_project";
  const keep = (row: FurnitureRow) =>
    (!stock || row.stock_id === stock) &&
    (!project || row.project_id === project.id) &&
    (!noProject || !row.project_id);
  const reservations = data.reservations.filter(
    (row) => keep(row) && row.status === "active" && Number(row.quantity) > 0,
  );
  const shipments = data.shipments.filter(keep);
  const incoming = data.receipts
    .filter(keep)
    .map((row) => {
      if (row.kind === "notice")
        return {
          row,
          qty: Number(row.quantity) - Number(row.received_quantity || 0),
          label: "Previsto",
        };
      if (row.kind === "receipt" && row.status === "received")
        return {
          row,
          qty: Number(row.quantity),
          label: "Em conferência ou guarda",
        };
      return {
        row,
        qty: Math.min(
          Number(row.blocked_quantity || 0),
          Number(
            data.balances.find((b) => b.id === row.balance_id)?.blocked || 0,
          ),
        ),
        label: "Pendente por conservação",
      };
    })
    .filter(({ qty }) => qty > 0);
  const history = data.history
    .filter((row) => keep(row) && actions[row.action])
    .sort((a, b) => {
      const stamp = (row: FurnitureRow) =>
        row.created_at?.seconds ??
        row.created_at?._seconds ??
        String(row.created_at ?? "");
      return stamp(a) > stamp(b) ? -1 : stamp(a) < stamp(b) ? 1 : 0;
    });
  const area = (row: FurnitureRow) =>
    [
      stockName(data, row.stock_id),
      data.projects.find((p) => p.id === row.project_id)?.name,
    ]
      .filter(Boolean)
      .join(" · ");

  if (chosen && !noProject && !project)
    return (
      <div className="space-y-2">
        <p>Obra indisponível neste estoque.</p>
        <Button variant="outline" onClick={() => setChosen("")}>
          Ver obras deste estoque
        </Button>
      </div>
    );
  return (
    <>
      <div className="max-w-lg">
        <FurnitureField label="Obra">
          <select
            className={selectClass}
            value={project?.id || (noProject ? chosen : "")}
            onChange={(e) => setChosen(e.target.value)}
          >
            <option value="">Todas as obras e retiradas</option>
            <option value="without_project">Sem obra</option>
            {projects.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </FurnitureField>
      </div>
      {project && (
        <div>
          <h2 className="text-xl font-semibold">{project.name}</h2>
          <p className="text-sm text-muted-foreground">{project.address}</p>
        </div>
      )}
      <QuantityTotals
        label="Quantidades das obras exibidas"
        entries={[
          ["Previstas ou pendentes", incoming.reduce((n, r) => n + r.qty, 0)],
          [
            "Reservadas para retirada",
            reservations.reduce((n, r) => n + Number(r.quantity), 0),
          ],
          [
            "Retirada solicitada",
            shipments
              .filter((r) => r.status === "planned")
              .reduce((n, r) => n + Number(r.quantity), 0),
          ],
          [
            "Em trânsito",
            shipments
              .filter((r) => r.status === "dispatched")
              .reduce((n, r) => n + Number(r.quantity), 0),
          ],
          [
            "Entregues",
            shipments
              .filter((r) => r.status === "delivered")
              .reduce((n, r) => n + Number(r.quantity), 0),
          ],
        ]}
      />
      {incoming.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">
            Materiais previstos e pendentes
          </h2>
          <ul className="divide-y rounded-lg border bg-card px-4">
            {incoming.map(({ row, qty, label }) => (
              <li className="py-3 text-sm" key={row.id}>
                <strong>{productName(data, row.sku)}</strong> · {qty} unidade(s)
                · {label}
                <div className="text-muted-foreground">{area(row)}</div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <h2 className="mb-2 text-lg font-semibold">Reservas para retirada</h2>
        {reservations.length > 0 ? (
          <ul className="divide-y rounded-lg border bg-card px-4">
            {reservations.map((row) => {
              const asset =
                row.asset_id &&
                data.balances.find(
                  (b) =>
                    b.asset_id === row.asset_id && b.stock_id === row.stock_id,
                );
              return (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
                >
                  <div>
                    <strong>
                      {productName(data, row.sku)} · {row.quantity} unidade(s)
                    </strong>
                    <p>{area(row)}</p>
                    {asset && (
                      <p>Patrimônio {asset.asset_tag || asset.asset_id}</p>
                    )}
                    {row.condition && <p>{conditionNames[row.condition]}</p>}
                  </div>
                  {canMove(data, row.stock_id) && (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          onOpen({ kind: "withdraw", reservation: row })
                        }
                      >
                        Solicitar retirada
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          onOpen({ kind: "release", reservation: row })
                        }
                      >
                        Liberar
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhuma reserva aguardando retirada.
          </p>
        )}
      </section>
      <section>
        <h2 className="mb-2 text-lg font-semibold">Retiradas e entregas</h2>
        {shipments.length ? (
          <ul className="divide-y rounded-lg border bg-card px-4">
            {shipments.map((row) => (
              <li key={row.id} className="space-y-1 py-3 text-sm">
                <strong>
                  {row.sku
                    ? productName(data, row.sku)
                    : "Retirada com vários produtos"}{" "}
                  · {row.quantity} unidade(s) ·{" "}
                  {orderStatus[row.status] || row.status}
                </strong>
                <p>
                  {area(row)} · {row.destination}
                  {row.date && ` · ${displayDate(row.date)}`}
                </p>
                {Array.isArray(row.items) && row.items.length > 1 && (
                  <ul className="list-disc pl-5">
                    {row.items.map(
                      (item: {
                        sku: string;
                        reservation_id: string;
                        quantity: number;
                      }) => (
                        <li key={item.reservation_id}>
                          {productName(data, item.sku)} · {item.quantity}{" "}
                          unidade(s)
                        </li>
                      ),
                    )}
                  </ul>
                )}
                {row.status === "delivered" && row.proof && (
                  <Link
                    href={`/portal/obras?comprovante=${encodeURIComponent(row.id)}&stock_id=${encodeURIComponent(row.stock_id)}`}
                    className="inline-block text-sm font-medium text-primary-texto underline"
                  >
                    Ver comprovante de entrega
                  </Link>
                )}
                {canMove(data, row.stock_id) && row.status === "planned" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onOpen({ kind: "cancel", shipment: row })}
                  >
                    Cancelar retirada
                  </Button>
                )}
                {canMove(data, row.stock_id) &&
                  row.status === "delivered" &&
                  (row.allocations || []).map(
                    (line: { balance_id: string; quantity: number }) => {
                      const balance = data.balances.find(
                        (b) => b.id === line.balance_id,
                      );
                      if (
                        !balance ||
                        !unclaimedReturn(data, row, line.balance_id)
                      )
                        return null;
                      return (
                        <Button
                          key={balance.id}
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            onOpen({ kind: "service", balance, shipment: row })
                          }
                        >
                          Devolver{" "}
                          {balance.asset_tag ||
                            balance.serial ||
                            balance.name ||
                            row.sku}
                        </Button>
                      );
                    },
                  )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhuma retirada solicitada.
          </p>
        )}
      </section>
      {history.length > 0 && (
        <details className="rounded-lg border bg-card p-4">
          <summary className="cursor-pointer font-semibold">
            Histórico de movimentações
          </summary>
          <ul className="mt-2 divide-y">
            {history.map((row) => (
              <li key={row.id} className="py-2 text-sm">
                {actions[row.action]} · {area(row)}
                {row.sku ? ` · ${productName(data, row.sku)}` : ""}
                {row.quantity ? ` · ${row.quantity} unidade(s)` : ""} ·{" "}
                {displayDate(row.created_at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
