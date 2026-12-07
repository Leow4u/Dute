import { diaEmSaoPaulo, naoVoltaram } from "@workspace/dominio";
import { Link } from "wouter";

import { formatarDia } from "@/lib/eventos/cronograma";
import { hrefDaFicha } from "@/lib/eventos/ficha";
import { quantos } from "@/lib/eventos/registrada";
import { RESERVA_POR_PERIODO } from "@/lib/eventos/reserva";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { hojeIso } from "@/lib/operacao/fila";
import { useAgendamentosDoEstoque } from "@/lib/wms/agendamentos-do-estoque";

export function itensComPendenciaNoRetorno(edicao: EdicaoView, hoje: string) {
  const previstos = edicao.cronograma.find((momento) => momento.tipo === "retorno_ao_estoque")?.previsto.data;
  const chegou = diaEmSaoPaulo(edicao.retorno?.chegou_em);
  if (edicao.status === "separado" || edicao.status === "no_evento") {
    return previstos && hoje > previstos ? edicao.itens.filter((item) => (item.foi ?? item.quantity) > 0) : [];
  }
  if (edicao.status !== "retornado" && edicao.status !== "fechado") return [];
  const chegouAtrasado = previstos && chegou && chegou > previstos;
  return edicao.itens.filter((item) => {
    const avariadas = item.avariadas ?? 0;
    const faltam = item.nao_voltaram ?? naoVoltaram(item.foi ?? 0, item.voltou ?? 0, avariadas);
    return avariadas > 0 || faltam > 0 || (chegouAtrasado && (item.foi ?? 0) > 0);
  });
}

export function ImpactoDoRetorno({ edicao }: { edicao: EdicaoView }) {
  if (!RESERVA_POR_PERIODO) return null;
  const hoje = hojeIso();
  const itens = itensComPendenciaNoRetorno(edicao, hoje);
  if (!itens.length) return null;
  return <OutrosEventos edicao={edicao} hoje={hoje} itens={itens} />;
}

function OutrosEventos({ edicao, hoje, itens }: { edicao: EdicaoView; hoje: string; itens: EdicaoView["itens"] }) {
  const consulta = useAgendamentosDoEstoque(edicao.customer_code, true);
  if (consulta.isError) return <p role="status">Não foi possível conferir o saldo dos próximos eventos.</p>;
  const nomes = new Map(itens.map((item) => [item.sku_code, item.product_name || item.client_item_code || item.sku_code]));
  const faltas = consulta.data?.items.filter((reserva) =>
    nomes.has(reserva.sku_code) && reserva.deficit_qty > 0 && reserva.return_date >= hoje &&
    reserva.event_id !== edicao.pedido?.request_id && reserva.event_edition_id !== edicao.id,
  );
  if (!faltas?.length) return null;
  return (
    <section className="rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-warning-soft-foreground">
      <h2 className="font-bold">Outros eventos com saldo insuficiente</h2>
      <ul className="mt-1 space-y-1 text-sm">
        {faltas.map((reserva) => (
          <li key={`${reserva.event_id}/${reserva.sku_code}`}>
            {reserva.event_edition_id ? (
              <Link className="font-semibold underline" href={hrefDaFicha(reserva.event_edition_id)}>{reserva.event_name}</Link>
            ) : reserva.event_name}
            {" · Separar até "}{formatarDia(reserva.separation_date)}{" · "}{nomes.get(reserva.sku_code)}
            {" · "}{quantos(reserva.deficit_qty, "unidade em falta", "unidades em falta")}
          </li>
        ))}
      </ul>
    </section>
  );
}
