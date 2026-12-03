import type { ReactNode } from "react";
import type { StatusDaEdicao } from "@workspace/dominio";
import { Search } from "lucide-react";
import { Link } from "wouter";

import { Button } from "@/components/ui/button";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { QueueGroup } from "@/components/ui/queue-list";
import { Segmented } from "@/components/ui/segmented";
import { ConfirmarEdicaoDialogo } from "@/features/eventos/confirmar-edicao-dialogo";
import { AdotarPedidoDialogo, type PropsDaAdocao } from "@/features/eventos/adotar-pedido-dialogo";
import { podeAdotar } from "@/lib/eventos/adocao";
import {
  FILTROS_DA_AGENDA,
  GRUPOS_DO_FILTRO,
  filtrarLinhas,
  rotuloDaFichaNaAgenda,
  type FiltroDaAgenda,
  type GrupoDaAgenda,
  type LinhaDaAgenda,
} from "@/lib/eventos/agenda";
import { rotuloDoConfirmar } from "@/lib/eventos/proposta";
import type { NovaTentativa } from "@/lib/operacao/leitura";
import { cn } from "@/lib/utils";

/**
 * Armazenagem › Eventos, a agenda (docs/superpowers/specs/2026-11-26-eventos-design.md,
 * "As telas › Armazenagem"; prancha docs/mockups/EventosWmsLista.dc.html):
 * as edições de todos os clientes. "Para confirmar" sempre e, pelo filtro,
 * Próximos (as confirmadas e as separadas, e os rascunhos dos clientes, só
 * para ler), Em andamento, Para fechar ou Fechados. A linha diz o evento, o
 * cliente e o local, as datas e os momentos, o selo, o resumo e o prazo; o
 * "Confirmar" é da coordenação ("Confirmar e fechar preço" de quem escreve
 * valores, parte 10), e toda linha leva à ficha da edição (parte
 * 8): "Abrir", "Registrar" no evento para quem opera e "Fechar edição" na
 * retornada para a coordenação. O "Ver pedido" fica na ficha. Sem legenda: os
 * grupos têm só o título e o número. Os dados e as ações chegam por props
 * (pages/eventos.tsx).
 */

export type EstadoDaAgenda = "carregando" | "erro" | "pronto";

/** A contagem do filtro: null antes de ler, "falhou" na leitura que falhou sem nada lido. */
export type ContagemDoFiltro = number | null | "falhou";

const TITULO = "Eventos";
const DESCRICAO = "As edições dos clientes, da mais próxima à mais distante, e o que a Armazenagem faz antes de cada uma.";
const ENCONTRADA = "Nenhuma edição encontrada.";

const ROTULO_DO_FILTRO: Record<FiltroDaAgenda, string> = {
  proximos: "Próximos",
  em_andamento: "Em andamento",
  para_fechar: "Para fechar",
  fechados: "Fechados",
};

const VAZIO_DO_FILTRO: Record<FiltroDaAgenda, string> = {
  proximos: "Nenhuma edição confirmada ou em rascunho.",
  em_andamento: "Nenhuma edição no evento.",
  para_fechar: "Nenhuma edição retornada.",
  fechados: "Nenhuma edição fechada ou cancelada.",
};

/** A cor do selo pela escala da v3 (os tokens *-soft, nos dois temas). */
export const TOM_DO_SELO: Record<StatusDaEdicao, string> = {
  rascunho: "border-border bg-muted text-muted-foreground",
  enviado: "border-info-soft-border bg-info-soft text-info-soft-foreground",
  confirmado: "border-violet-soft-border bg-violet-soft text-violet-soft-foreground",
  separado: "border-teal-soft-border bg-teal-soft text-teal-soft-foreground",
  no_evento: "border-amber-soft-border bg-amber-soft text-amber-soft-foreground",
  retornado: "border-info-soft-border bg-info-soft text-info-soft-foreground",
  fechado: "border-success-soft-border bg-success-soft text-success-soft-foreground",
  cancelado: "border-border bg-muted text-muted-foreground",
};

function Selo({ linha }: { linha: LinhaDaAgenda }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-bold", TOM_DO_SELO[linha.status])}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {linha.selo}
    </span>
  );
}

/**
 * A linha da edição, nas colunas da prancha: o evento e onde, as datas e os
 * momentos, o selo, o resumo e o prazo, e as ações. No celular, uma embaixo
 * da outra.
 */
function LinhaDaAgendaView({ linha, acoes }: { linha: LinhaDaAgenda; acoes: ReactNode }) {
  return (
    <div id={`evento-da-agenda-${linha.id}`} className="grid gap-x-4 gap-y-2 px-4 py-3.5 [overflow-wrap:anywhere] md:px-5 lg:grid-cols-2 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1.1fr)_10rem_minmax(0,1.5fr)_17rem] xl:items-center">
      <div className="min-w-0">
        <h3 className="text-base font-bold text-foreground">{linha.evento}</h3>
        <p className="text-sm font-semibold text-muted-foreground">{linha.local ? `${linha.cliente} · ${linha.local}` : linha.cliente}</p>
      </div>
      <div className="min-w-0 tabular-nums">
        {linha.datas ? <p className="text-sm font-bold text-foreground">{linha.datas}</p> : null}
        {linha.momentos ? <p className="text-xs font-semibold text-muted-foreground">{linha.momentos}</p> : null}
      </div>
      <div>
        <Selo linha={linha} />
      </div>
      <div className="min-w-0 text-sm font-semibold text-foreground">
        {linha.resumo ? <p>{linha.resumo}</p> : null}
        {linha.prazo ? <p className="font-extrabold text-primary-texto">{linha.prazo}</p> : null}
      </div>
      {/* Toda linha tem a ação da ficha: as colunas das linhas ficam alinhadas. */}
      <div className="flex flex-wrap gap-2 max-lg:mt-1 lg:col-span-2 lg:justify-end xl:col-span-1 [&>*]:max-w-full [&>*]:flex-1 [&>*]:whitespace-normal [&>*]:text-center sm:[&>*]:flex-none">{acoes}</div>
    </div>
  );
}

export function EventosView({
  estado,
  leitura,
  filtro,
  onFiltro,
  contagens,
  busca,
  onBusca,
  grupos,
  podeConfirmar,
  escreveValores = false,
  papel,
  confirmacao,
  adocao,
  onAdotar,
  onConfirmar,
}: {
  estado: EstadoDaAgenda;
  /** A nova tentativa e a falta das leituras à vista: "Para confirmar" e as do filtro. */
  leitura: NovaTentativa;
  filtro: FiltroDaAgenda;
  onFiltro: (filtro: FiltroDaAgenda) => void;
  /** Próximos conta também as enviadas, como a prancha; a busca não muda a contagem. */
  contagens: Record<FiltroDaAgenda, ContagemDoFiltro>;
  busca: string;
  onBusca: (texto: string) => void;
  grupos: Record<GrupoDaAgenda, { linhas: LinhaDaAgenda[] }>;
  /** A coordenação (owner, admin, interno): o "Confirmar" da linha enviada. */
  podeConfirmar: boolean;
  /** Quem escreve valores (owner e admin) confirma e fecha o preço no mesmo ato: o rótulo da ação. */
  escreveValores?: boolean;
  /** O papel de quem lê: o rótulo do link da ficha (rotuloDaFichaNaAgenda). */
  papel: string | null;
  /** O diálogo "Confirmar a edição", aberto; null fechado. */
  confirmacao: Parameters<typeof ConfirmarEdicaoDialogo>[0] | null;
  adocao: PropsDaAdocao | null;
  onAdotar: (linha: LinhaDaAgenda) => void;
  onConfirmar: (linha: LinhaDaAgenda) => void;
}) {
  const buscando = busca.trim() !== "";
  const paraConfirmar = filtrarLinhas(grupos.para_confirmar.linhas, busca);
  const doFiltro = filtrarLinhas(
    GRUPOS_DO_FILTRO[filtro].flatMap((grupo) => grupos[grupo].linhas),
    busca,
  );

  const acoesDa = (linha: LinhaDaAgenda): ReactNode => {
    const confirmar = podeConfirmar && linha.status === "enviado";
    return (
      <>
        {confirmar ? (
          <Button type="button" size="sm" className="max-md:min-h-11" onClick={() => onConfirmar(linha)}>
            {rotuloDoConfirmar(escreveValores)}
          </Button>
        ) : null}
        {podeAdotar(linha, papel) && (
          <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" onClick={() => onAdotar(linha)}>Adotar pedido</Button>
        )}
        <Button asChild variant="outline" size="sm" className="max-md:min-h-11">
          <Link href={linha.href}>{rotuloDaFichaNaAgenda(linha.status, papel)}</Link>
        </Button>
      </>
    );
  };

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6 pb-24">
      <PageHeader title={TITULO} description={DESCRICAO}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="w-full min-w-0 sm:w-auto sm:max-w-full sm:overflow-x-auto">
            <Segmented<FiltroDaAgenda>
              aria-label="Situação"
              className="max-sm:grid max-sm:h-auto max-sm:w-full max-sm:grid-cols-2 max-sm:[&>button]:h-11"
              value={filtro}
              onChange={onFiltro}
              options={FILTROS_DA_AGENDA.map((opcao) => ({ value: opcao, label: ROTULO_DO_FILTRO[opcao], count: contagens[opcao] }))}
            />
          </div>
          <label className="relative block w-full min-w-0 sm:ml-auto sm:w-80">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Buscar evento, cliente ou local"
              placeholder="Evento, cliente ou local"
              value={busca}
              onChange={(evento) => onBusca(evento.target.value)}
              className="pl-9"
            />
          </label>
        </div>
      </PageHeader>

      {estado === "carregando" ? (
        // O título e o filtro ficam; sob eles, a caixa e "Carregando as edições…" aos 300 ms (carregamento v2).
        <CarregandoNaRegiao rotulo="Carregando as edições…" continuaARota onTentar={leitura.tentar} />
      ) : estado === "erro" ? (
        <FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar as edições." />
      ) : (
        <>
          <FaixaAoVivo leitura={leitura} />
          <QueueGroup title="Para confirmar" count={paraConfirmar.length} empty={buscando ? ENCONTRADA : "Nenhuma edição enviada pelo cliente."}>
            {paraConfirmar.map((linha) => (
              <LinhaDaAgendaView key={linha.id} linha={linha} acoes={acoesDa(linha)} />
            ))}
          </QueueGroup>
          <QueueGroup title={ROTULO_DO_FILTRO[filtro]} count={doFiltro.length} empty={buscando ? ENCONTRADA : VAZIO_DO_FILTRO[filtro]}>
            {doFiltro.map((linha) => (
              <LinhaDaAgendaView key={linha.id} linha={linha} acoes={acoesDa(linha)} />
            ))}
          </QueueGroup>
        </>
      )}

      {confirmacao ? <ConfirmarEdicaoDialogo {...confirmacao} /> : null}
      {adocao ? <AdotarPedidoDialogo {...adocao} /> : null}
    </div>
  );
}
