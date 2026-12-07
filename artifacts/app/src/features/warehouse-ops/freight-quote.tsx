import { useState, type FormEvent } from "react";
import { formatarReais } from "@workspace/dominio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import type { MedidasDeFrete, CotacaoDeFrete } from "@/lib/wms/frete";

const medidas = [
  { key: "weight_kg", label: "Peso total", unit: "kg" },
  { key: "length_cm", label: "Maior lado dos volumes", unit: "cm" },
  { key: "volume_m3", label: "Volume total", unit: "m³" },
] as const;
const numero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });
const semCalculo = {
  missing_destination: "Confira a UF e o CEP do pedido para identificar a tarifa.",
  missing_rate: "Nenhuma tarifa aplicável para este cliente e rota.",
  missing_measure: "Falta uma medida do pedido para calcular a tarifa.",
  ambiguous: "Mais de uma tarifa atende à rota. Revise a tabela do cliente.",
  not_applicable: "A tarifa não se aplica a este pedido.",
} as const;

export function TarifaDoPedido({ quote }: { quote: CotacaoDeFrete }) {
  if (quote.source === "wms_supply")
    return (
      <p className="rounded-md bg-muted p-3 text-sm">
        Abastecimento incluído na apuração do WMS. Sem frete adicional ao
        cliente.
      </p>
    );
  if (quote.status !== "calculated")
    return (
      <p className="text-sm text-muted-foreground">
        {semCalculo[quote.status]}
      </p>
    );
  if (quote.amount_cents === null) return null;
  const unit = medidas.find((m) => m.key === quote.basis)?.unit;
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
      <p className="font-semibold">
        Sugestão da tabela · {formatarReais(quote.amount_cents)}
      </p>
      <p className="text-muted-foreground">
        {[
          quote.rate_name || quote.rate_id,
          quote.table_version == null ? null : `Versão ${quote.table_version}`,
          quote.basis === "fixed"
            ? "Valor fixo"
            : unit && quote.quantity != null
              ? `${numero.format(quote.quantity)} ${unit}`
              : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
    </div>
  );
}

export function MedidasDoPedido({
  efetivas,
  manuais,
  automaticas,
  editar,
  open,
  setOpen,
  ocupado,
  salvar,
}: {
  efetivas: MedidasDeFrete;
  manuais: MedidasDeFrete;
  automaticas: Partial<MedidasDeFrete>;
  editar: boolean;
  open: boolean;
  setOpen: (value: boolean) => void;
  ocupado: boolean;
  salvar: (values: Partial<MedidasDeFrete>) => void;
}) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(
      medidas.map(({ key }) => [
        key,
        manuais[key] == null ? "" : String(manuais[key]).replace(".", ","),
      ]),
    ),
  );
  const [error, setError] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    const payload: Partial<MedidasDeFrete> = {};
    for (const { key, label } of medidas) {
      if (automaticas[key] != null) continue;
      const input = values[key]?.trim() ?? "";
      if (!input) {
        if (manuais[key] != null) payload[key] = null;
        continue;
      }
      const parsed = Number(input.replace(",", "."));
      if (
        !/^\d+(?:[.,]\d+)?$/.test(input) ||
        !Number.isFinite(parsed) ||
        parsed <= 0 ||
        parsed > 1_000_000_000
      ) {
        setError(
          `Informe ${label.toLocaleLowerCase("pt-BR")} entre zero (exclusivo) e um bilhão.`,
        );
        return;
      }
      if (parsed !== manuais[key]) payload[key] = parsed;
    }
    setError("");
    if (Object.keys(payload).length) salvar(payload);
    else setOpen(false);
  }
  const manualDisponivel = medidas.some((m) => automaticas[m.key] == null);
  return (
    <section className="space-y-2 border-t pt-4">
      <h3 className="font-semibold">Medidas da expedição</h3>
      {open && editar ? (
        <form className="space-y-3" onSubmit={submit}>
          <fieldset disabled={ocupado} className="grid gap-3 sm:grid-cols-2">
            {medidas.map(({ key, label, unit }) => (
              <label key={key} className="grid gap-1 text-sm font-medium">
                {label} ({unit})
                {automaticas[key] != null ? (
                  <span className="font-normal">
                    {numero.format(automaticas[key]!)} {unit} · Dos volumes
                  </span>
                ) : (
                  <Input
                    inputMode="decimal"
                    value={values[key]}
                    onChange={(e) =>
                      setValues({ ...values, [key]: e.target.value })
                    }
                  />
                )}
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={ocupado} type="submit">
              {ocupado ? "Salvando…" : "Salvar medidas"}
            </Button>
            <Button
              disabled={ocupado}
              type="button"
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setError("");
              }}
            >
              Cancelar edição
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            {medidas.map(({ key, label, unit }) => (
              <div key={key}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd>
                  {efetivas[key] == null
                    ? "Não informado"
                    : `${numero.format(efetivas[key]!)} ${unit} · ${automaticas[key] == null ? "Informado" : "Dos volumes"}`}
                </dd>
              </div>
            ))}
          </dl>
          {editar && manualDisponivel && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={ocupado}
              onClick={() => {
                setValues(
                  Object.fromEntries(
                    medidas.map(({ key }) => [
                      key,
                      manuais[key] == null
                        ? ""
                        : String(manuais[key]).replace(".", ","),
                    ]),
                  ),
                );
                setOpen(true);
              }}
            >
              Informar medidas
            </Button>
          )}
        </>
      )}
    </section>
  );
}
