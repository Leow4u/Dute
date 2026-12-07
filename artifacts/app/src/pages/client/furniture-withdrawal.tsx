import { Input } from "@/components/ui/input";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";
import { productName } from "./furniture-stock";

type WithdrawalItem = { reservation_id: string; quantity: number };
export type WithdrawalDraft = {
  quantities: Record<string, string>;
  destination: string;
  date: string;
  trip: string;
};

export function stockReservationLines(
  snapshot: FurnitureSnapshot,
  source: FurnitureRow,
) {
  return snapshot.reservations.filter(
    (line) =>
      line.stock_id === source.stock_id &&
      (line.project_id ?? "") === (source.project_id ?? "") &&
      line.status === "active" &&
      Number(line.quantity) > 0,
  );
}

export function withdrawalFromFields(
  source: FurnitureRow,
  lines: FurnitureRow[],
  fields: FormData,
) {
  const items: WithdrawalItem[] = [];
  const quantities: Record<string, string> = {};
  for (const line of lines) {
    const field = line.id === source.id ? "quantity" : `quantity.${line.id}`;
    const value = String(fields.get(field) ?? "");
    quantities[line.id] = value;
    if (Number(value) > 0)
      items.push({ reservation_id: line.id, quantity: Number(value) });
  }
  const draft: WithdrawalDraft = {
    quantities,
    destination: String(fields.get("destination") || "").trim(),
    date: String(fields.get("date") || "").trim(),
    trip: String(fields.get("trip") || "").trim(),
  };
  return {
    draft,
    payload: {
      ...(items.length === 1 ? items[0] : { items }),
      destination: draft.destination,
      date: draft.date,
      trip_id: draft.trip,
    },
  };
}

export function readWithdrawalDraft(key: string): WithdrawalDraft | null {
  if (!key) return null;
  try {
    const stored = window.sessionStorage.getItem(key);
    if (!stored) return null;
    const value = JSON.parse(stored);
    return value &&
      typeof value.quantities === "object" &&
      value.quantities !== null
      ? value
      : null;
  } catch {
    return null;
  }
}

export function saveWithdrawalDraft(
  key: string,
  draft: WithdrawalDraft | null,
) {
  if (!key) return;
  try {
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch {
    // Um navegador sem armazenamento ainda permite enviar o pedido em tela.
  }
}

export function WithdrawalItems({
  snapshot,
  source,
  lines,
  draft,
}: {
  snapshot: FurnitureSnapshot;
  source: FurnitureRow;
  lines: FurnitureRow[];
  draft: WithdrawalDraft | null;
}) {
  return (
    <fieldset className="grid gap-2" aria-label="Materiais desta retirada">
      {[source, ...lines.filter((line) => line.id !== source.id)].map(
        (line) => {
          const primary = source.id === line.id;
          const ref =
            line.asset_id &&
            snapshot.balances.find((b) => b.id === line.asset_id);
          const name = productName(snapshot, line.sku);
          return (
            <label
              key={line.id}
              className="grid grid-cols-[1fr_5rem] items-center gap-2 text-sm"
            >
              <span>
                <strong>
                  {name}
                  {ref && ` · ${ref.asset_tag || ref.asset_id}`}
                </strong>
                <br />
                {line.quantity} reservada(s){primary ? "" : " · opcional"}
              </span>
              <Input
                type="number"
                aria-label={`Quantidade de ${name}${ref ? " · " + (ref.asset_tag || ref.asset_id) : ""}`}
                name={primary ? "quantity" : `quantity.${line.id}`}
                min={primary ? 1 : 0}
                max={Number(line.quantity)}
                step={1}
                required={primary}
                defaultValue={
                  primary
                    ? draft?.quantities[line.id] || "1"
                    : (draft?.quantities[line.id] ?? "")
                }
              />
            </label>
          );
        },
      )}
    </fieldset>
  );
}
