import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";

import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { useLeituraComFalha } from "@/lib/carregando/use-leitura-com-falha";
import type { WarehousePosition } from "@/lib/warehouse-positions";
import { fetchWarehouseRows } from "@/lib/warehouse-rows";
import { Field, selectClass } from "./forms";

export function useFurniturePositions() {
  return useLeituraComFalha(
    useQuery({
      queryKey: ["warehouse-positions", "all-pages"],
      staleTime: 30_000,
      queryFn: async () => ({
        items: await fetchWarehouseRows<WarehousePosition>(
          "/api/warehouse/positions?limit=2000",
        ),
      }),
    }),
  );
}

export function LocationField({
  customer,
  initial,
  label,
}: {
  customer: string;
  initial?: string;
  label: string;
}) {
  const locations = useFurniturePositions();
  const allowed = (locations.data?.items ?? []).filter(
    (p) => p.customer_code === customer && (!p.status || p.status === "active"),
  );
  const selected = allowed.some((p) => p.code === initial) ? initial : "";
  return (
    <div className="grid gap-2">
      <Field label={label}>
        <select
          required
          name="location"
          className={selectClass}
          defaultValue={selected}
          key={selected}
        >
          <option value="">
            {locations.isPending
              ? "Carregando posições…"
              : "Selecione a posição"}
          </option>
          {allowed.map((p) => (
            <option key={p.code} value={p.code}>
              {p.code}
            </option>
          ))}
        </select>
      </Field>
      {locations.isError && (
        <FalhaNaLeitura
          leitura={locations}
          mensagem="Não foi possível carregar as posições cadastradas."
        />
      )}
      {locations.isSuccess && allowed.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nenhuma posição ativa na zona deste cliente.{" "}
          <Link
            href="/estoque/posicoes"
            className="text-primary-texto underline"
          >
            Cadastro de posições
          </Link>
        </p>
      )}
    </div>
  );
}
