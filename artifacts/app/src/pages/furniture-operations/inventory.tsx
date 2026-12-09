import { useState } from "react";

import { Input } from "@/components/ui/input";
import { FurnitureLabel } from "./label";
import type { FurnitureRow } from "@/lib/furniture";
import {
  balanceName,
  CommandForm,
  Field,
  QuantityField,
  selectClass,
  stockName,
  textValue,
  type PanelProps,
} from "./forms";

function balanceAvailable(row: FurnitureRow) {
  return Math.max(
    0,
    Number(row.quantity) - Number(row.reserved ?? 0) - Number(row.blocked ?? 0),
  );
}

function BalanceDetails({
  row,
  snapshot,
  stock,
  customer,
  canWrite,
  run,
}: PanelProps & { row: FurnitureRow }) {
  const targets = snapshot.stocks.filter(
    (target) =>
      (target.stock_id ?? target.id) !== stock &&
      (target.stock_id ?? target.id) !== "geral" &&
      (snapshot.writable === null ||
        snapshot.writable.includes(target.stock_id ?? target.id)) &&
      !target.internal_only,
  );
  const available = balanceAvailable(row);
  const product = snapshot.products.find(
    (item) => (item.sku ?? item.id) === row.sku,
  );
  const details = [
    ["Tipo", product?.type],
    ["Marca", product?.brand],
    ["Modelo", product?.model],
    ["Cor", product?.color],
    ["Medidas", product?.dimensions],
  ].filter(([, value]) => value);
  return (
    <section className="grid gap-3">
      <h3 className="font-semibold">Ficha do item</h3>
      <FurnitureLabel
        row={row}
        stock={stockName(snapshot, stock)}
        customer={customer}
      />
      {details.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
          {details.map(([field, value]) => (
            <div key={field}>
              <dt className="text-muted-foreground">{field}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {stock === "geral" &&
        row.migrated === true &&
        snapshot.admin &&
        targets.length > 0 && (
          <CommandForm
            title="Atribuir saldo conciliado a uma área"
            submit="Atribuir à área"
            onSave={(fields) =>
              run("migration.assign", {
                balance_id: row.id,
                target_stock_id: textValue(fields, "target_stock_id"),
              })
            }
          >
            <p className="sm:col-span-2 text-sm text-muted-foreground">
              A linha inteira e suas reservas passam para a área selecionada.
            </p>
            <Field label="Área de destino">
              <select
                name="target_stock_id"
                className={selectClass}
                defaultValue=""
                required
              >
                <option value="">Selecione a área</option>
                {targets.map((target) => (
                  <option key={target.id} value={target.stock_id ?? target.id}>
                    {target.name}
                  </option>
                ))}
              </select>
            </Field>
          </CommandForm>
        )}
      {canWrite && available > 0 && targets.length > 0 && (
        <CommandForm
          title="Transferir entre estoques"
          submit="Confirmar transferência"
          onSave={(form) =>
            run("transfer", {
              balance_id: row.id,
              target_stock_id: textValue(form, "target_stock_id"),
              quantity: Number(form.get("quantity")),
            })
          }
        >
          <Field label="Estoque de destino">
            <select
              className={selectClass}
              name="target_stock_id"
              required
              defaultValue=""
            >
              <option value="">Selecione o destino</option>
              {targets.map((target) => (
                <option key={target.id} value={target.stock_id ?? target.id}>
                  {target.name}
                </option>
              ))}
            </select>
          </Field>
          <QuantityField max={available} />
        </CommandForm>
      )}
    </section>
  );
}

export function Inventory(props: PanelProps) {
  const { snapshot, stock } = props;
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const needle = search.trim().toLocaleLowerCase("pt-BR");
  const rows = snapshot.balances.filter(
    (row) =>
      row.stock_id === stock &&
      row.quantity > 0 &&
      [
        row.sku,
        row.name,
        row.id,
        row.asset_id,
        row.asset_tag,
        row.serial,
        row.location,
      ].some((value) =>
        String(value ?? "")
          .toLocaleLowerCase("pt-BR")
          .includes(needle),
      ),
  );
  const selected = rows.find((row) => row.id === selectedId);
  return (
    <section className="grid gap-4">
      <Field label="Buscar item, patrimônio, série ou posição">
        <Input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </Field>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th className="py-2">Item e posição</th>
                <th>Físico</th>
                <th>Reservado</th>
                <th>Bloqueado</th>
                <th>Livre</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr className="border-t" key={row.id}>
                  <td>
                    <button
                      type="button"
                      className="py-2 pr-3 text-left text-primary-texto underline-offset-4 hover:underline"
                      onClick={() => setSelectedId(row.id)}
                    >
                      {balanceName(row)}
                    </button>
                  </td>
                  <td>{row.quantity}</td>
                  <td>{row.reserved || 0}</td>
                  <td>{row.blocked || 0}</td>
                  <td>{balanceAvailable(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {needle
            ? "Nenhum item corresponde à busca."
            : "Nenhum item guardado neste estoque."}
        </p>
      )}
      {selected && (
        <BalanceDetails key={selected.id} {...props} row={selected} />
      )}
    </section>
  );
}
