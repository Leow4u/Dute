import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FalhaNaLeitura } from "@/components/ui/erro-na-leitura";
import { relerDoZero } from "@/lib/carregando/reler-do-zero";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import type { FurnitureRow, FurnitureSnapshot } from "@/lib/furniture";
import type { WarehousePosition } from "@/lib/warehouse-positions";
import { useFurniturePositions } from "./location";
import { Field, selectClass, stockName } from "./forms";

export function furniturePositions(
  snapshot: FurnitureSnapshot,
  registered: WarehousePosition[],
  customer: string,
) {
  const byCode = new Map<
    string,
    {
      code: string;
      balances: FurnitureRow[];
      area: number;
      unmeasured: number;
      status: string;
    }
  >();
  for (const position of registered) {
    if (position.customer_code !== customer) continue;
    const code = position.code.toUpperCase();
    byCode.set(code, {
      code,
      balances: [],
      area: 0,
      unmeasured: 0,
      status: position.status ?? "active",
    });
  }
  for (const balance of snapshot.balances) {
    if (!(balance.quantity > 0 && balance.location)) continue;
    const code = String(balance.location).trim().toUpperCase();
    const group = byCode.get(code) ?? {
      code,
      balances: [],
      area: 0,
      unmeasured: 0,
      status: "active",
    };
    group.balances.push(balance);
    if (Number.isFinite(balance.area_m2) && balance.area_m2 > 0)
      group.area += balance.area_m2;
    else group.unmeasured += 1;
    byCode.set(code, group);
  }
  return [...byCode.values()].sort((a, b) =>
    a.code.localeCompare(b.code, "pt-BR", { numeric: true }),
  );
}

const volumes: Record<string, string> = {
  peca: "Peça",
  caixa: "Caixa",
  palete: "Palete",
};
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
function areaText(area: number, unmeasured: number) {
  if (area > 0)
    return `${decimal.format(area)} m²${unmeasured ? " medidos · medição parcial" : ""}`;
  return unmeasured ? "Área a medir" : "0 m²";
}

export function FurnitureMap({
  snapshot,
  customer,
  showAll,
}: {
  snapshot: FurnitureSnapshot;
  customer: string;
  showAll: () => void;
}) {
  const [search, setSearch] = useState("");
  const [stock, setStock] = useState("");
  const client = useQueryClient();
  const positions = useFurniturePositions();
  const grouped = useMemo(
    () => furniturePositions(snapshot, positions.data?.items ?? [], customer),
    [snapshot, positions.data, customer],
  );
  const needle = search.trim().toLocaleLowerCase("pt-BR");
  const visible = grouped.filter(
    (p) =>
      (!stock || p.balances.some((b) => b.stock_id === stock)) &&
      [
        p.code,
        ...p.balances.flatMap((b) => [
          b.sku,
          b.name,
          b.asset_tag,
          b.asset_id,
          b.serial,
          stockName(snapshot, b.stock_id),
        ]),
      ].some((field) =>
        String(field ?? "")
          .toLocaleLowerCase("pt-BR")
          .includes(needle),
      ),
  );
  const occupied = visible.filter((row) => row.balances.length);
  const area = occupied.reduce((sum, row) => sum + row.area, 0);
  const unmeasured = occupied.reduce((sum, row) => sum + row.unmeasured, 0);
  return (
    <section className="grid gap-4">
      <PageHeader
        title="Mapa do armazém"
        description={customer}
        actions={
          <>
            <Button variant="outline" onClick={showAll}>
              Todas as zonas do galpão
            </Button>
            <Button asChild>
              <Link href="/estoque/posicoes">Cadastro de posições</Link>
            </Button>
          </>
        }
      />
      <div className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2">
        <Field label="Posições que contêm o estoque">
          <select
            className={selectClass}
            value={stock}
            onChange={(e) => setStock(e.target.value)}
          >
            <option value="">Todos os estoques</option>
            {snapshot.stocks.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name || s.id}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Buscar posição, item ou patrimônio">
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
      </div>
      {positions.isError && (
        <FalhaNaLeitura
          leitura={positions}
          mensagem="Não foi possível consultar as posições cadastradas."
        />
      )}
      {positions.isLoading && (
        <CarregandoNaRegiao
          rotulo="Carregando posições cadastradas…"
          onTentar={() =>
            relerDoZero(client, [["warehouse-positions", "all-pages"]])
          }
        />
      )}
      <div className="flex flex-wrap gap-5 text-sm">
        <span>
          <strong>{occupied.length}</strong> posições ocupadas
        </span>
        <span>
          <strong>{areaText(area, unmeasured)}</strong> de área ocupada
        </span>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {visible.map((p) => (
          <article className="rounded-lg border bg-card p-4" key={p.code}>
            <h2 className="font-semibold">{p.code}</h2>
            <p className="mb-2 text-sm text-muted-foreground">
              {p.balances.length
                ? `Ocupada · ${areaText(p.area, p.unmeasured)}`
                : "Sem mobiliário registrado"}
              {p.status === "blocked"
                ? " · Bloqueada"
                : p.status === "review"
                  ? " · Em revisão"
                  : ""}
            </p>
            <ul className="grid gap-2">
              {p.balances.map((b) => (
                <li key={b.id} className="border-t pt-2 text-sm">
                  <strong>
                    {b.quantity} × {b.name || b.sku}
                  </strong>{" "}
                  · {stockName(snapshot, b.stock_id)}
                  <p className="text-muted-foreground">
                    {[
                      volumes[b.volume] ?? (b.asset_id ? "Peça" : "Volume"),
                      b.asset_tag || b.serial || b.sku,
                      areaText(Number(b.area_m2 || 0), b.area_m2 ? 0 : 1),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
      {!positions.isLoading && visible.length === 0 && (
        <p>Nenhuma posição corresponde aos filtros.</p>
      )}
    </section>
  );
}
