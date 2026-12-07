import { useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { CommandForm, type PanelProps } from "./forms";

export function Activation({
  snapshot,
  run,
}: Pick<PanelProps, "snapshot" | "run">) {
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  async function reconcile(action: string) {
    const response = await run(action, {});
    if (response && typeof response === "object")
      setSummary(response as Record<string, unknown>);
  }
  if (!snapshot.admin)
    return <p>O modelo ainda aguarda ativação pela administração.</p>;
  const counts = {
    balances: "Saldos",
    reservations: "Reservas",
    units: "Unidades",
    processed: "Processados",
    total: "Total",
  };
  const blockers = Array.isArray(summary?.blocked)
    ? summary.blocked.map(String)
    : [];
  const pending = summary?.reconciled === false && blockers.length === 0;
  return (
    <section className="grid gap-4">
      <h2 className="text-lg font-semibold">Ativação do cliente</h2>
      <CommandForm
        title="Conferir dados anteriores à ativação"
        submit="Consultar conciliação"
        onSave={() => reconcile("migration.preview")}
        success="Consulta concluída."
      >
        <p className="text-sm text-muted-foreground sm:col-span-2">
          Confira os saldos e as reservas antes da ativação. Registros sem
          estoque indicado vão para o estoque principal. Registros com estoque
          desconhecido ficam na área interna Geral para classificação.
        </p>
      </CommandForm>
      {summary && (
        <div className="rounded-lg border p-4">
          <h3 className="font-semibold">Resultado da conciliação</h3>
          <dl className="mt-2 flex flex-wrap gap-4">
            {Object.entries(counts)
              .filter(([key]) => typeof summary[key] === "number")
              .map(([key, label]) => (
                <div key={key}>
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd>{String(summary[key])}</dd>
                </div>
              ))}
          </dl>
          {typeof summary.message === "string" && <p>{summary.message}</p>}
          {blockers.length > 0 && (
            <ul className="list-disc pl-4 text-sm">
              {blockers.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
          {pending && (
            <p>Processe o próximo lote para concluir a conciliação.</p>
          )}
          {summary.reconciled === true && <p>Conciliação concluída.</p>}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <CommandForm
          title="Preparar saldos e reservas"
          submit={pending ? "Processar próximo lote" : "Preparar conciliação"}
          onSave={() => reconcile("migration.prepare")}
          success="Conciliação preparada."
        />
        <CommandForm
          title="Liberar o modelo para este cliente"
          submit="Ativar modelo"
          onSave={() => run("activate", {})}
          success="Modelo ativado."
        >
          <label className="flex gap-2 text-sm sm:col-span-2">
            <input type="checkbox" required />
            Confirmo a ativação para o cliente selecionado.
          </label>
        </CommandForm>
      </div>
    </section>
  );
}

export function Administration({ snapshot }: Pick<PanelProps, "snapshot">) {
  if (!snapshot.admin) return null;
  return (
    <Button variant="outline" className="w-fit" asChild>
      <Link href="/estoque/gerenciar">Gerenciar estoques e acessos</Link>
    </Button>
  );
}
