import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";
import {
  balanceName,
  CommandForm,
  Field,
  selectClass,
  TextField,
  textValue,
  type PanelProps,
} from "./forms";

type Allocation = { balance_id: string; quantity: number };
export type PickingLine = {
  reservation_id: string;
  sku: string;
  quantity: number;
  asset_id?: string;
  allocations: Allocation[];
};
export function shipmentLines(row: FurnitureRow): PickingLine[] {
  return (
    row.items ?? [
      {
        reservation_id: row.reservation_id,
        sku: row.sku,
        quantity: row.quantity,
        asset_id: row.asset_id,
        allocations: row.allocations ?? [],
      },
    ]
  );
}

function readPieces(form: FormData, name: string, quantity: number) {
  const assetIds = form.getAll(name).map(String);
  if (assetIds.length && assetIds.length !== quantity)
    throw new Error(
      "Escolha um patrimônio para cada unidade separada da linha.",
    );
  return assetIds;
}

function PiecePicker({
  name,
  snapshot,
  stock,
  line,
}: {
  name: string;
  snapshot: FurnitureSnapshot;
  stock: string;
  line: PickingLine;
}) {
  const allocated = new Set(line.allocations.map((item) => item.balance_id));
  const conditions = new Set(
    snapshot.balances
      .filter((b) => allocated.has(b.id))
      .map((b) => b.condition),
  );
  const eligible = snapshot.balances.filter(
    (b) =>
      b.stock_id === stock &&
      b.sku === line.sku &&
      b.asset_id &&
      b.quantity === 1 &&
      !b.blocked &&
      (!line.asset_id || b.asset_id === line.asset_id) &&
      (allocated.has(b.id) || (!b.reserved && conditions.has(b.condition))),
  );
  if (!eligible.length) return null;
  return (
    <fieldset className="grid gap-1">
      <legend className="text-sm font-medium">
        Patrimônios separados · {line.sku}
      </legend>
      <p className="text-sm text-muted-foreground">
        Marque as unidades escolhidas ou mantenha as já alocadas.
      </p>
      {eligible.map((piece) => (
        <label className="flex gap-2 text-sm" key={piece.id}>
          <input type="checkbox" name={name} value={piece.asset_id} />
          {balanceName(piece)}
        </label>
      ))}
    </fieldset>
  );
}

export function PlanShipment({ snapshot, stock, run }: PanelProps) {
  const [rows, setRows] = useState([{ key: 0, id: "" }]);
  const next = useRef(1);
  const reservations = snapshot.reservations.filter(
    (r) => r.stock_id === stock && r.status === "active" && r.quantity > 0,
  );
  const selected = reservations.find((r) =>
    rows.some((line) => line.id === r.id),
  );
  const compatible = reservations.filter(
    (r) =>
      !selected || (r.project_id ?? null) === (selected.project_id ?? null),
  );
  if (!reservations.length) return null;
  return (
    <CommandForm
      title="Preparar remessa"
      submit="Abrir separação"
      onDone={() => setRows([{ key: next.current++, id: "" }])}
      onSave={(form) => {
        const items = rows.map((row) => {
          const quantity = Number(form.get(`qty-${row.key}`));
          const assetIds = readPieces(form, `assets-${row.key}`, quantity);
          return {
            reservation_id: row.id,
            quantity,
            ...(assetIds.length > 0 && { asset_ids: assetIds }),
          };
        });
        const picked = items.flatMap((line) => line.asset_ids ?? []);
        if (new Set(picked).size !== picked.length)
          throw new Error("Uma peça foi selecionada em duas linhas.");
        const trip = textValue(form, "trip_id");
        const date = textValue(form, "date");
        return run("shipment.create", {
          items,
          destination: textValue(form, "destination"),
          ...(trip && { trip_id: trip }),
          ...(date && { date }),
        });
      }}
    >
      <div className="grid gap-3 sm:col-span-2">
        {rows.map((line) => {
          const reservation = reservations.find((r) => r.id === line.id);
          const choices = rows.length === 1 ? reservations : compatible;
          return (
            <fieldset
              key={line.key}
              className="grid gap-2 rounded-md border p-3"
            >
              <Field label="Reserva">
                <select
                  className={selectClass}
                  value={line.id}
                  required
                  onChange={(e) =>
                    setRows(
                      rows.map((r) =>
                        r.key === line.key ? { ...r, id: e.target.value } : r,
                      ),
                    )
                  }
                >
                  <option value="">Selecione a reserva</option>
                  {choices
                    .filter(
                      (r) =>
                        !rows.some(
                          (other) =>
                            other.key !== line.key && other.id === r.id,
                        ),
                    )
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.sku} ·{" "}
                        {snapshot.projects.find((p) => p.id === r.project_id)
                          ?.name ?? "Entrega direta"}{" "}
                        · {r.quantity} un. · {r.asset_tag || r.asset_id || r.id}
                      </option>
                    ))}
                </select>
              </Field>
              <TextField
                key={line.id}
                label="Quantidade"
                type="number"
                name={`qty-${line.key}`}
                min={1}
                max={reservation?.quantity}
                step={1}
                defaultValue={1}
                required
              />
              {reservation && (
                <PiecePicker
                  key={`pieces-${line.id}`}
                  name={`assets-${line.key}`}
                  snapshot={snapshot}
                  stock={stock}
                  line={{
                    reservation_id: line.id,
                    sku: reservation.sku,
                    quantity: reservation.quantity,
                    asset_id: reservation.asset_id,
                    allocations: reservation.allocations ?? [],
                  }}
                />
              )}
              {rows.length > 1 && (
                <Button
                  variant="link"
                  className="w-fit"
                  type="button"
                  onClick={() =>
                    setRows(rows.filter((r) => r.key !== line.key))
                  }
                >
                  Remover linha
                </Button>
              )}
            </fieldset>
          );
        })}
        {rows.every((line) => line.id) && rows.length < compatible.length && (
          <Button
            variant="outline"
            type="button"
            className="w-fit"
            onClick={() => setRows([...rows, { key: next.current++, id: "" }])}
          >
            Adicionar outra reserva
          </Button>
        )}
      </div>
      <TextField
        label="Destino da entrega"
        key={selected?.project_id ?? ""}
        name="destination"
        defaultValue={
          snapshot.projects.find((p) => p.id === selected?.project_id)?.address
        }
        required
      />
      <TextField label="Referência da viagem" name="trip_id" />
      <TextField label="Data prevista" name="date" type="date" />
    </CommandForm>
  );
}

export function Dispatch({
  snapshot,
  stock,
  run,
  shipment,
}: PanelProps & { shipment: FurnitureRow }) {
  const lines = shipmentLines(shipment);
  return (
    <CommandForm
      title="Saída do armazém"
      submit="Confirmar despacho"
      onSave={(form) => {
        const items = lines.flatMap((line) => {
          const ids = readPieces(form, line.reservation_id, line.quantity);
          return ids.length
            ? [{ reservation_id: line.reservation_id, asset_ids: ids }]
            : [];
        });
        const picked = items.flatMap((line) => line.asset_ids);
        if (new Set(picked).size !== picked.length)
          throw new Error("Uma peça foi selecionada em duas linhas.");
        return run("shipment.dispatch", {
          shipment_id: shipment.id,
          ...(items.length > 0 && { items }),
        });
      }}
    >
      {lines.map((line) => (
        <PiecePicker
          key={line.reservation_id}
          name={line.reservation_id}
          line={line}
          snapshot={snapshot}
          stock={stock}
        />
      ))}
    </CommandForm>
  );
}
