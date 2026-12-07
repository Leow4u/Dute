import { useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";
import { humanApiError } from "@/lib/permissions";
import { useAnunciarAoMudar } from "@/lib/carregando/anunciador";

export type RunCommand = (
  action: string,
  data: Record<string, unknown>,
) => Promise<unknown>;

export interface PanelProps {
  customer: string;
  snapshot: FurnitureSnapshot;
  stock: string;
  canWrite: boolean;
  run: RunCommand;
}

export const CONDITIONS = {
  otimo: "Ótimo",
  bom: "Bom",
  ruim: "Ruim",
  danificado: "Danificado",
};
export const selectClass =
  "h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-primary";

export function textValue(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}

export function stockName(snapshot: FurnitureSnapshot, id: string) {
  return (
    snapshot.stocks.find((stock) => (stock.stock_id ?? stock.id) === id)
      ?.name || id
  );
}

export function balanceName(row: FurnitureRow) {
  return [
    row.name || row.sku,
    row.asset_tag || row.serial || row.asset_id,
    row.location,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="grid min-w-0 content-start gap-1 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

export function TextField({
  label,
  name,
  ...props
}: { label: string; name: string } & React.ComponentProps<typeof Input>) {
  return (
    <Field label={label}>
      <Input name={name} {...props} />
    </Field>
  );
}

export function QuantityField({
  max,
  initial = 1,
  label = "Quantidade",
}: {
  max?: number;
  initial?: number;
  label?: string;
}) {
  return (
    <TextField
      label={label}
      name="quantity"
      type="number"
      min={1}
      max={max}
      step={1}
      defaultValue={initial}
      required
    />
  );
}

export function ConditionField({
  initial = "bom",
  required = true,
}: {
  initial?: string;
  required?: boolean;
}) {
  return (
    <Field label="Estado de conservação">
      <select
        className={selectClass}
        name="condition"
        defaultValue={initial}
        required={required}
      >
        {initial === "" && <option value="">Selecione o estado</option>}
        {Object.entries(CONDITIONS).map(([key, label]) => (
          <option value={key} key={key}>
            {label}
          </option>
        ))}
      </select>
    </Field>
  );
}

interface CommandFormProps {
  title: string;
  submit: string;
  onSave: (fields: FormData) => Promise<unknown>;
  children?: ReactNode;
  onDone?: () => void;
  disabled?: boolean;
  success?: string;
}

export function CommandForm({
  title,
  children,
  submit,
  onSave,
  onDone,
  disabled,
  success = "Registro salvo.",
}: CommandFormProps) {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  useAnunciarAoMudar(saved ? success : null);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || disabled) return;
    const element = event.currentTarget;
    const fields = new FormData(element);
    locked.current = true;
    setPending(true);
    setError("");
    setSaved(false);
    try {
      await onSave(fields);
      element.reset();
      setSaved(true);
      onDone?.();
    } catch (failure) {
      setError(humanApiError(failure, "Não foi possível concluir a operação."));
    } finally {
      locked.current = false;
      setPending(false);
    }
  }
  return (
    <form
      onSubmit={save}
      className="grid content-start gap-4 rounded-lg border bg-card p-4"
      onChange={() => setSaved(false)}
    >
      <h3 className="text-base font-semibold">{title}</h3>
      <fieldset
        disabled={disabled || pending}
        className="grid min-w-0 gap-3 sm:grid-cols-2"
      >
        {children}
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {saved && <p className="text-sm text-muted-foreground">{success}</p>}
      <Button
        type="submit"
        variant="outline"
        className="w-fit"
        disabled={disabled || pending}
      >
        {pending ? "Salvando…" : submit}
      </Button>
    </form>
  );
}
