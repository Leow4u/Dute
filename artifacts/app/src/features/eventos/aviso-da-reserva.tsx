import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

import { useAnuncio } from "@/lib/carregando/anunciador";
import { RESERVA_POR_PERIODO, type ConsultaDaReserva } from "@/lib/eventos/reserva";
import type { EdicaoView } from "@/lib/eventos/tipos";
import { preverReserva } from "@/lib/wms/eventos";

export function AvisoDaReserva({ consulta }: { consulta: ConsultaDaReserva | null }) {
  if (!RESERVA_POR_PERIODO || !consulta) return null;
  return <ConsultaDoPeriodo consulta={consulta} />;
}

function ConsultaDoPeriodo({ consulta }: { consulta: ConsultaDaReserva }) {
  const previa = useQuery({
    queryKey: ["eventos", "disponibilidade", consulta],
    queryFn: () => preverReserva(consulta),
    retry: false,
    refetchInterval: 60_000,
  });
  const texto = previa.error?.message ?? previa.data?.message;
  const anunciar = useAnuncio();
  useEffect(() => texto ? anunciar(texto) : undefined, [anunciar, texto]);
  return texto ? <p className="text-sm font-semibold text-warning-soft-foreground">{texto}</p> : null;
}

/** Ao consultar a próxima edição, o atraso e a folga contam pela situação atual da devolução. */
export function AvisoDaEdicao({ edicao }: { edicao: EdicaoView }) {
  if (edicao.status !== "confirmado" || !edicao.itens.length) return null;
  return <AvisoDaReserva consulta={{ edition_id: edicao.id, customer_code: edicao.customer_code }} />;
}
