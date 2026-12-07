import { createContext, useContext, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";

import { RESERVA_POR_PERIODO, type ConsultaDoRascunho, type PreviaDaReserva } from "@/lib/eventos/reserva";
import { preverReserva } from "@/lib/wms/eventos";

type Saldo = { disponivel: number; solicitado: number; conflitos: PreviaDaReserva["conflicts"] };
type Estado = Saldo | "pendente" | "erro";
const Saldos = createContext<ReadonlyMap<string, Estado> | "sem-datas" | null>(null);

export function DisponibilidadeNoPeriodo({ consulta, children }: {
  consulta: ConsultaDoRascunho | null | undefined;
  children: ReactNode;
}) {
  if (!RESERVA_POR_PERIODO) return <>{children}</>;
  return <ConsultarSaldos consulta={consulta}>{children}</ConsultarSaldos>;
}

function ConsultarSaldos({ consulta, children }: { consulta: ConsultaDoRascunho | null | undefined; children: ReactNode }) {
  const quantidades = new Map<string, number>();
  for (const { sku_code, quantity } of consulta?.items ?? []) {
    if (sku_code) quantidades.set(sku_code, Math.max(quantidades.get(sku_code) ?? 1, quantity));
  }
  const unicos = Array.from(quantidades, ([sku_code, quantity]) => ({ sku_code, quantity }));
  const lotes: ConsultaDoRascunho[] = [];
  // previewEventReservation admite até 100 SKUs em cada consulta.
  for (let inicio = 0; consulta && inicio < unicos.length; inicio += 100) {
    lotes.push({ ...consulta, items: unicos.slice(inicio, inicio + 100) });
  }
  const resultados = useQueries({ queries: lotes.map((lote) => ({
    queryKey: ["eventos", "disponibilidade", lote],
    queryFn: () => preverReserva(lote),
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  })) });
  const saldos = new Map<string, Estado>();
  resultados.forEach((resultado, indice) => {
    const estado = resultado.isPending ? "pendente" : "erro";
    for (const { sku_code } of lotes[indice].items) saldos.set(sku_code, estado);
    if (resultado.isSuccess) {
      for (const item of resultado.data.items) {
        saldos.set(item.sku_code, {
          disponivel: item.available,
          solicitado: item.quantity,
          conflitos: resultado.data.conflicts.filter((conflito) => conflito.sku_code === item.sku_code),
        });
      }
    }
  });
  return <Saldos.Provider value={consulta === null ? "sem-datas" : saldos}>{children}</Saldos.Provider>;
}

const data = (dia: string) => dia.split("-").reverse().join("/");

export function SaldoNoPeriodo({ sku, compacto = false }: { sku: string; compacto?: boolean }) {
  const saldos = useContext(Saldos);
  const saldo = saldos === "sem-datas" ? saldos : saldos?.get(sku);
  if (saldo === undefined) return null;
  if (typeof saldo === "string") {
    const texto = { "sem-datas": "Informe as datas do evento", pendente: "Consultando…", erro: "Consulta indisponível" }[saldo];
    return <span className="block text-xs text-muted-foreground">{!compacto && "Disponível no período · "}{texto}</span>;
  }
  if (compacto) return <span>{saldo.disponivel.toLocaleString("pt-BR")} no período</span>;
  const falta = saldo.disponivel < saldo.solicitado;
  return (
    <span className={falta ? "block text-xs font-semibold text-warning-soft-foreground" : "block text-xs text-muted-foreground"}>
      Disponível no período · {saldo.disponivel.toLocaleString("pt-BR")}
      {falta && (saldo.conflitos.length ? saldo.conflitos.map((conflito) => (
        <span className="block" key={conflito.event_id}>
          {conflito.event_name} · {data(conflito.separation_date)} a {data(conflito.return_date)}
          {conflito.overdue ? " · retorno em atraso" : conflito.blocked_through && conflito.blocked_through > conflito.return_date
            ? " · conferência até " + data(conflito.blocked_through) : ""}
        </span>
      )) : <span className="block">Quantidade insuficiente para o evento.</span>)}
    </span>
  );
}
