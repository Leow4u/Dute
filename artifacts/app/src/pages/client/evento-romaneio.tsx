import { useSearch } from "wouter";

import { useAppUser } from "@/lib/auth";
import { hrefDaEdicao, idDaEdicaoNaBusca, ROTA_EVENTOS } from "@/lib/eventos/navegacao";
import { estadoDoRomaneioDaEdicao, folhaDoRomaneioDaEdicao } from "@/lib/eventos/romaneio";
import { useEdicaoDoEvento } from "@/lib/eventos/use-eventos";
import { EventoRomaneioView } from "./evento-romaneio-view";
import { useClientOverview } from "./shared";

export function ClienteEventoRomaneio() {
  const { user, isLoaded } = useAppUser();
  const codigo = user?.publicMetadata.customer_code;
  const id = idDaEdicaoNaBusca(useSearch());
  const leitura = useEdicaoDoEvento(codigo ? id : null);
  const { data } = useClientOverview("store");
  const lida = leitura.edicao;
  const semEdicao = !id || (isLoaded && !codigo) || (lida && (lida.customer_code !== codigo || lida.id !== id));
  const edicao = semEdicao ? null : lida;
  const cliente = data?.customer;
  const nome = cliente?.code === codigo ? cliente?.name : null;
  const folha = edicao ? folhaDoRomaneioDaEdicao(edicao, nome || edicao.customer_code) : null;
  const voltar = edicao
    ? { href: hrefDaEdicao(edicao.id), rotulo: [edicao.event_name, edicao.label].filter(Boolean).join(" · ") }
    : { href: ROTA_EVENTOS, rotulo: "Eventos" };

  return (
    <main className="h-full min-h-0 w-full overflow-y-auto print:h-auto print:overflow-visible">
      <EventoRomaneioView estado={estadoDoRomaneioDaEdicao(edicao, leitura.erro)} folha={folha} voltar={voltar} onImprimir={() => window.print()} leitura={leitura} />
    </main>
  );
}
