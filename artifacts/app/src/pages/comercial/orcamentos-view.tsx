import type { ReactNode } from "react";
import { Link } from "wouter";
import {
  ArrowLeft, ArrowRight, BriefcaseBusiness, CalendarDays, ChevronDown, ChevronRight, FilePlus, FileText, History, Inbox, List, ListFilter, Plus, Search, Send, SlidersHorizontal,
} from "lucide-react";

import { ErroDinheiro, formatarReais, somarCentavos } from "@workspace/dominio";

import { AcoesDepoisDoEnvio } from "@/components/comercial/acoes-depois-do-envio";
import { BotaoDeAcao } from "@/components/ui/botao-de-acao";
import { CarregandoNaRegiao } from "@/components/ui/carregando-na-regiao";
import { FaixaAoVivo, FalhaAoVivo } from "@/components/ui/erro-na-leitura";
import { NumeroLido } from "@/components/ui/numero-lido";
import { useAnunciarAoMudar } from "@/lib/carregando/anunciador";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { dataBr, type ContratoResumo } from "@/lib/comercial/clientes";
import { ROTULO_DA_ACAO, type AcaoDepoisDoEnvio, type AcoesDaEtapa } from "@/lib/comercial/depois-do-envio";
import { hrefDoDocumento } from "@/lib/comercial/documento";
import { SEM_NOVA_TENTATIVA, type NovaTentativa } from "@/lib/comercial/leitura";
import { ANDAMENTO_DO_ENVIO, ROTULO_DO_ENVIO, type AcaoDeEnvio } from "@/lib/comercial/envio";
import {
  ETAPA_ROTULO,
  ETAPAS_DA_FILA,
  SEGMENTO_ROTULO,
  tipoDoItem,
  acaoDaEtapa,
  contarSegmentos,
  corDaEtapa,
  diasNaEtapa,
  diaEmSaoPaulo,
  historicoDoOrcamento,
  hrefDoOrcamento,
  linhasPorOrigem,
  rotuloDoContratoDoOrcamento,
  tempoNaEtapaDaFila,
  type OrdemDaFila,
  type ContagemDaFila,
  type EtapaDemanda,
  type ItemDaFila,
  type OrigemLinha,
  type SegmentoDaFila,
} from "@/lib/comercial/orcamentos";
import { cn } from "@/lib/utils";

import { SeloProspect } from "./clientes-view";

/** O que a fila mostra além da demanda e do orçamento: cadastro, contatos, locais e contratos. */
export type ContextoDaFila = {
  /** Códigos dos cadastros em prospect. */
  prospects: ReadonlySet<string>;
  contatos: ReadonlyMap<string, { nome: string; empresa: string | null }>;
  /** Id do local → nome. */
  locais: ReadonlyMap<string, string>;
  contratos: ReadonlyMap<string, ContratoResumo>;
  nomeDe: (uid: string | null) => string | null;
};

export type FilaViewProps = {
  estado: "carregando" | "erro" | "pronto";
  leitura?: NovaTentativa;
  itens: ItemDaFila[];
  agora: Date;
  visiveis: ItemDaFila[];
  ordem: OrdemDaFila;
  onOrdem: (ordem: OrdemDaFila) => void;
  segmento: SegmentoDaFila;
  onSegmento: (segmento: SegmentoDaFila) => void;
  busca: string;
  onBusca: (busca: string) => void;
  selecionado: ItemDaFila | null;
  onSelecionar: (numero: string) => void;
  /** No celular, a ficha aberta toma o lugar da fila. */
  fichaAberta: boolean;
  onVoltar: () => void;
  contexto: ContextoDaFila;
  onNovo: () => void;
  /** "Orçar execução": a demanda direta, executada antes do orçamento (secundária ao "Novo orçamento"). */
  onOrcarExecucao: () => void;
  /** Duplo clique na linha: abre o orçamento (o clique só seleciona). */
  onAbrir: (numero: string) => void;
  /** O envio que a ficha oferece ao orçamento selecionado (lib/comercial/envio.ts, envioDaFicha). */
  envio: {
    acao: AcaoDeEnvio | null;
    ocupado: boolean;
    erro: string | null;
    onEnviar: (item: ItemDaFila, acao: AcaoDeEnvio) => void;
  };
  /** As ações da etapa do orçamento selecionado depois do envio (lib/comercial/depois-do-envio.ts). */
  depois: {
    acoes: AcoesDaEtapa;
    ocupado: boolean;
    /** A recusa de concorrência que fechou o diálogo. */
    aviso: string | null;
    onAcao: (acao: AcaoDepoisDoEnvio) => void;
  };
};

function Contador({ children, estado, ativo = false }: { children: ReactNode; estado: FilaViewProps["estado"]; ativo?: boolean }) {
  return (
    <span className={cn(
      "inline-flex min-w-4 items-center justify-center rounded-sm px-1 py-0.5 font-mono text-xs font-bold md:min-w-5 md:px-1.5",
      ativo ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
    )}>
      <NumeroLido estado={estado}>{children}</NumeroLido>
    </span>
  );
}

export function SeloDaEtapa({ etapa, dias, naFila = false }: { etapa: EtapaDemanda; dias?: number | null; naFila?: boolean }) {
  return (
    <span className={cn(
      "inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-bold", corDaEtapa(etapa, dias),
      naFila && etapa === "em_montagem" && "border-amber-soft-border bg-amber-soft text-amber-soft-foreground",
    )}>
      {naFila && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
      {ETAPA_ROTULO[etapa]}
    </span>
  );
}

const MARCA_DA_ORIGEM: Record<OrigemLinha, string> = {
  tabela: "",
  alterado: "border-warning-soft-border bg-warning-soft text-warning-soft-foreground",
  avulso: "border-border bg-muted text-muted-foreground",
  ajuste: "border-border bg-card text-foreground",
};

export function MarcaDaOrigem({ origem, rotulo }: { origem: OrigemLinha; rotulo: string }) {
  if (origem === "tabela") return <span className="text-sm font-semibold">{rotulo}</span>;
  return (
    <span className={cn("inline-flex h-5 items-center whitespace-nowrap rounded-md border px-1.5 text-xs font-bold", MARCA_DA_ORIGEM[origem])}>
      {rotulo}
    </span>
  );
}

function totalEmReais(item: ItemDaFila): string {
  return item.totalCents === null ? "—" : formatarReais(item.totalCents);
}

function valorDaLista(valores: number[]): string {
  if (!valores.length) return "—";
  try {
    return formatarReais(somarCentavos(valores));
  } catch (erro) {
    // Mesmo parcelas válidas podem, somadas, exceder o limite de centavos do domínio.
    if (erro instanceof ErroDinheiro && erro.codigo === "FORA_DO_LIMITE") return "Acima do limite";
    throw erro;
  }
}

/** "CEIC – Torre Olavo Setubal → CAT": a origem e, se for outro, o destino. */
function locaisDoItem(item: ItemDaFila, contexto: ContextoDaFila): string | null {
  const origem = item.origemLocalId ? (contexto.locais.get(item.origemLocalId) ?? null) : null;
  const destino = item.destinoLocalId ? (contexto.locais.get(item.destinoLocalId) ?? null) : null;
  if (origem && destino && destino !== origem) return `${origem} → ${destino}`;
  return origem ?? destino;
}

/** "Marina Teixeira · Souza & Lopes": o contato e a empresa dele. */
function paraDoItem(item: ItemDaFila, contexto: ContextoDaFila): string | null {
  const contato = item.contatoId ? contexto.contatos.get(item.contatoId) : undefined;
  if (!contato) return null;
  return [contato.nome, item.empresa ?? contato.empresa].filter(Boolean).join(" · ");
}


// --- Cabeçalho e segmentos -------------------------------------------------------------------

const DATA_DA_CARTEIRA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "numeric", month: "short", year: "numeric",
});

function Cabecalho({ agora, onNovo, onOrcarExecucao }: FilaViewProps) {
  return (
    <>
      <div className="-mx-8 -mt-8 hidden items-center justify-between gap-3 border-b border-border bg-card px-8 py-4 text-xs font-semibold text-muted-foreground md:flex lg:-mx-11 lg:-mt-9 lg:px-11">
        <nav aria-label="Caminho de navegação" className="flex items-center gap-2.5">
          <BriefcaseBusiness aria-hidden="true" className="size-4" />
          <Link href="/comercial" className="hover:underline">Comercial</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page" className="font-bold text-foreground">Orçamentos</span>
        </nav>
        <time dateTime={diaEmSaoPaulo(agora)} className="flex items-center gap-2">
          <CalendarDays aria-hidden="true" className="size-4" />{DATA_DA_CARTEIRA.format(agora)}
        </time>
      </div>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-tight md:text-4xl">Orçamentos</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" className="min-h-11 md:min-h-0" onClick={onOrcarExecucao}>
            <FilePlus aria-hidden="true" />{ROTULO_DA_ACAO.orcar_execucao}
          </Button>
          <Button type="button" variant="outline" className="min-h-11 border-foreground bg-foreground text-background hover:bg-foreground/90 active:bg-foreground/80 md:min-h-0" onClick={onNovo}>
            <Plus aria-hidden="true" />Novo orçamento
          </Button>
        </div>
      </header>
    </>
  );
}

function Segmentos({ contagem, segmento, onSegmento, fichaAberta, estado }: Pick<FilaViewProps, "estado" | "segmento" | "onSegmento" | "fichaAberta"> & { contagem: ContagemDaFila }) {
  const atalhos: SegmentoDaFila[] = ["todas", ...ETAPAS_DA_FILA.filter((etapa) => contagem[etapa] > 0).slice(0, 3)];
  const outras = ETAPAS_DA_FILA.filter((etapa) => !atalhos.includes(etapa));
  const selecionadaNoMenu = !atalhos.includes(segmento);
  return (
    <div role="group" aria-label="Etapa" className={cn("flex flex-wrap items-end gap-x-0.5 border-b border-border md:gap-x-1", fichaAberta && "hidden lg:flex")}>
      {atalhos.map((etapa) => (
        <button
          key={etapa}
          type="button"
          aria-pressed={etapa === segmento}
          onClick={() => onSegmento(etapa)}
          className={cn(
            "inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap border-b-2 px-0.5 py-3 text-xs font-bold focus-visible:-outline-offset-2 md:gap-2 md:px-3 md:text-sm",
            etapa === segmento ? "border-v3-marca text-foreground" : "border-transparent text-muted-foreground hover:bg-muted",
          )}
        >
          {SEGMENTO_ROTULO[etapa]}<Contador estado={estado} ativo={etapa === segmento}>{contagem[etapa]}</Contador>
        </button>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className={cn("mb-1 ml-auto min-h-11 md:min-h-0", selecionadaNoMenu && "bg-muted")}>
            <SlidersHorizontal aria-hidden="true" />
            {selecionadaNoMenu ? <>{SEGMENTO_ROTULO[segmento]}<Contador estado={estado}>{contagem[segmento]}</Contador></> : "Mais etapas"}
            <ChevronDown aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {outras.map((etapa) => (
            <DropdownMenuItem key={etapa} onSelect={() => onSegmento(etapa)} className="justify-between">
              {SEGMENTO_ROTULO[etapa]}<Contador estado={estado} ativo={etapa === segmento}>{contagem[etapa]}</Contador>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// --- Lista ---------------------------------------------------------------------------------

const COLUNAS = "grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 @lg:grid-cols-[minmax(0,1.6fr)_minmax(7.5rem,.85fr)_minmax(6.25rem,.65fr)]";

export function LinhaDaFila({
  item, ativo, agora, contexto, onSelecionar, onAbrir, mostrarEtapa = true,
}: {
  item: ItemDaFila;
  ativo: boolean;
  agora: Date;
  contexto: ContextoDaFila;
  onSelecionar: (numero: string) => void;
  onAbrir: (numero: string) => void;
  mostrarEtapa?: boolean;
}) {
  return (
    <button
      id={`orcamentos-linha-${encodeURIComponent(item.numero)}`}
      type="button"
      aria-pressed={ativo}
      onClick={() => onSelecionar(item.numero)}
      onDoubleClick={() => onAbrir(item.numero)}
      className={cn(
        COLUNAS, "relative w-full items-start gap-y-2 border-b border-border px-4 py-4 text-left focus-visible:-outline-offset-2 @lg:items-center @lg:px-5",
        ativo ? "bg-v3-marca/5 before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:bg-v3-marca" : "hover:bg-surface-hover",
      )}
    >
      <span className="flex min-w-0 flex-col items-start gap-1 break-words">
        <span className="flex max-w-full flex-wrap items-center gap-x-2">
          <span className="min-w-0 text-base font-extrabold leading-tight">{item.cliente}</span>
          {contexto.prospects.has(item.customerCode) && <SeloProspect />}
        </span>
        {item.titulo && <span className="max-w-full text-sm leading-snug text-muted-foreground">{item.titulo}</span>}
        <span className="max-w-full font-mono text-xs text-muted-foreground">
          {item.rotulo}{item.numeroLegado && <> · nº legado {item.numeroLegado}</>}
        </span>
      </span>
      <span className="col-span-2 row-start-2 flex flex-wrap items-center gap-1.5 @lg:col-span-1 @lg:col-start-2 @lg:row-start-1 @lg:flex-col @lg:items-start">
        {mostrarEtapa && <SeloDaEtapa etapa={item.etapa} dias={diasNaEtapa(item.etapaDesde, agora)} naFila />}
        <span className="text-xs font-semibold text-muted-foreground">{tempoNaEtapaDaFila(item.etapaDesde, agora, item.etapa)}</span>
      </span>
      <span className="col-start-2 row-start-1 flex items-center justify-end gap-1.5 whitespace-nowrap text-sm font-extrabold tabular-nums @lg:col-start-3">
        {totalEmReais(item)}
        <ChevronRight aria-hidden="true" className={cn("hidden size-3.5 @lg:block", ativo ? "text-v3-marca" : "text-muted-foreground")} />
      </span>
    </button>
  );
}

const VAZIO_DA_ETAPA: Record<SegmentoDaFila, string> = {
  todas: "Nenhum orçamento",
  em_montagem: "Nenhum orçamento em montagem",
  para_aprovar: "Nenhum orçamento para aprovar",
  para_enviar: "Nenhum orçamento para enviar",
  aguardando_cliente: "Nenhum orçamento aguardando cliente",
  para_planejar: "Nenhum orçamento para planejar",
  execucao_a_orcar: "Nenhuma execução a orçar",
  aguardando_autorizacao: "Nenhum orçamento aguardando autorização",
  a_faturar: "Nenhum orçamento a faturar",
  perdida: "Nenhum orçamento perdido",
};

function ListaVazia({ titulo, busca, onBusca, segmento, onSegmento, total }: Pick<FilaViewProps, "busca" | "onBusca" | "segmento" | "onSegmento"> & { titulo: string; total: number }) {
  const pesquisando = Boolean(busca.trim());
  const outrasEtapas = !pesquisando && segmento !== "todas" && total > 0;
  const Icone = pesquisando ? Search : Inbox;
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-12 text-center">
      <Icone aria-hidden="true" className="size-7 text-muted-foreground" />
      <h2 className="text-lg font-extrabold">{titulo}</h2>
      {pesquisando && <Button type="button" variant="outline" size="sm" onClick={() => onBusca("")}>Limpar busca</Button>}
      {outrasEtapas && <>
        <p className="text-sm text-muted-foreground">Há {total === 1 ? "1 orçamento nas outras etapas." : `${total} orçamentos nas outras etapas.`}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => onSegmento("todas")}>
          {total === 1 ? "Ver o orçamento" : `Ver todos os ${total} orçamentos`}
        </Button>
      </>}
    </div>
  );
}

function Lista(props: FilaViewProps & { total: number }) {
  const { estado, ordem, onOrdem, busca, onBusca, visiveis, selecionado, segmento, agora, contexto, onSelecionar, onAbrir, fichaAberta } = props;
  const leitura = props.leitura ?? SEM_NOVA_TENTATIVA;
  const mostrarEtapa = segmento === "todas";
  const valores = visiveis.flatMap((item) => item.totalCents === null ? [] : [item.totalCents]);
  const n = visiveis.length;
  const quantidade = n === 1 ? "1 orçamento" : `${n} orçamentos`;
  const tituloDoVazio = busca.trim() ? "Nenhum resultado para esta busca" : VAZIO_DA_ETAPA[segmento];
  useAnunciarAoMudar(estado === "pronto" && !fichaAberta ? (n > 0 ? quantidade : tituloDoVazio) : null);
  return (
    <section aria-label="Orçamentos" className={cn("@container min-w-0 overflow-hidden rounded-lg border border-border bg-card", fichaAberta && "hidden lg:block")}>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3 @lg:px-5 @lg:py-4">
        <label className="relative min-w-0 basis-full @sm:min-w-42 @sm:max-w-96 @sm:flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" data-busca-fila="" aria-label="Buscar orçamento" title="Buscar por cliente, serviço, número, nº legado ou referência" placeholder="Buscar orçamento"
            value={busca} onChange={(event) => onBusca(event.target.value)} className="h-11 bg-background/50 pl-9 text-sm md:h-9" />
        </label>
        <label className="relative inline-flex max-w-full items-center text-xs font-bold">
          <ListFilter aria-hidden="true" className="pointer-events-none absolute left-1 size-3.5" />
          <select aria-label="Ordenar orçamentos" value={ordem} onChange={(event) => onOrdem(event.currentTarget.value as OrdemDaFila)}
            className="min-h-11 max-w-full cursor-pointer md:min-h-9 appearance-none rounded-sm bg-card pr-5 pl-6">
            <option value="tempo">Tempo na etapa</option><option value="cliente">Cliente (A–Z)</option><option value="valor">Maior valor</option>
          </select>
          <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-1 size-3" />
        </label>
      </div>
      {estado === "carregando" && <CarregandoNaRegiao rotulo="Carregando os orçamentos…" continuaARota onTentar={leitura.tentar} className="px-5 py-7" />}
      {estado === "erro" && <FalhaAoVivo leitura={leitura} mensagem="Não foi possível carregar os orçamentos." className="px-5 py-7" />}
      {estado === "pronto" && (n === 0 ? <ListaVazia {...props} titulo={tituloDoVazio} /> : <>
        <div aria-hidden="true" className={cn(COLUNAS, "items-center border-y border-border bg-background px-4 py-2 text-xs font-bold tracking-wide text-muted-foreground uppercase @lg:px-5")}>
          <span>Cliente / serviço</span><span className="hidden @lg:block">{mostrarEtapa ? "Etapa" : "Tempo na etapa"}</span><span className="text-right @lg:pr-5">Valor</span>
        </div>
        {visiveis.map((item) => (
          <LinhaDaFila key={item.numero} item={item} ativo={item.numero === selecionado?.numero} mostrarEtapa={mostrarEtapa}
            agora={agora} contexto={contexto} onSelecionar={onSelecionar} onAbrir={onAbrir} />
        ))}
        <footer className="flex flex-wrap justify-between gap-2 bg-background/50 px-4 py-3 text-xs text-muted-foreground @lg:px-5">
          <span>{quantidade}</span>
          <span>{valores.length > 0 && valores.length < n ? "Valor conhecido" : "Valor na lista"}{" "}
            <strong className="text-foreground">{valorDaLista(valores)}</strong>
          </span>
        </footer>
      </>)}
    </section>
  );
}

// --- Ficha -------------------------------------------------------------------------------

function Quadro({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="mt-3 flex flex-col gap-1 rounded-md bg-muted px-3 py-2.5 text-sm font-semibold">
      <span className="text-xs font-bold text-muted-foreground">{rotulo}</span>
      {children}
    </div>
  );
}

function Ficha(props: FilaViewProps & { selecionado: ItemDaFila }) {
  const { selecionado: item, agora, contexto, fichaAberta, onVoltar, envio, depois } = props;
  const contato = item.contatoId ? (contexto.contatos.get(item.contatoId)?.nome ?? null) : null;
  const campos = [
    ["Data-base", item.dataBase ? dataBr(item.dataBase) : "—"],
    ["Local", locaisDoItem(item, contexto) ?? "—"],
    ["Para", paraDoItem(item, contexto) ?? "—"],
    ["Referência", item.refCliente ?? "—"],
    ["Contrato", rotuloDoContratoDoOrcamento(item.contratoId, item.contratoId ? contexto.contratos.get(item.contratoId) : null)],
    ["Tabela", item.tabelaNome ? [item.tabelaNome, item.variante].filter(Boolean).join(" · ") : "Sem tabela"],
  ];
  const linhas = linhasPorOrigem(item.linhas);
  const passos = historicoDoOrcamento(item, { nomeDe: contexto.nomeDe, contato });
  const historico = [...passos.filter((passo) => passo.estado !== "pendente").reverse(), ...passos.filter((passo) => passo.estado === "pendente")];
  const href = hrefDoOrcamento(item.numero);
  const abrirOrcamento = acaoDaEtapa(item.etapa, item.status);
  const acaoEnvio = envio.acao;
  const acaoEtapa = depois.acoes.principal;
  const abrirComoPrincipal = !acaoEnvio && !acaoEtapa && !item.semOrcamento;
  const temOutrasAcoes = !item.semOrcamento || depois.acoes.secundarias.length > 0;
  // Se o envio e uma ação pós-envio coexistirem, a de envio ocupa o destaque.
  const outrasAcoes = { principal: acaoEnvio ? acaoEtapa : null, secundarias: depois.acoes.secundarias };
  let principal: ReactNode = null;
  if (acaoEnvio) {
    principal = (
      <BotaoDeAcao
        estado={envio.ocupado ? "andamento" : "repouso"}
        icone={<Send aria-hidden="true" />}
        rotulo={ROTULO_DO_ENVIO[acaoEnvio]}
        andamento={ANDAMENTO_DO_ENVIO[acaoEnvio]}
        onClick={() => envio.onEnviar(item, acaoEnvio)}
      />
    );
  } else if (acaoEtapa) {
    principal = (
      <AcoesDepoisDoEnvio
        acoes={{ principal: acaoEtapa, secundarias: [] }}
        onAcao={depois.onAcao}
        ocupado={depois.ocupado}
        destaque
      />
    );
  } else if (abrirComoPrincipal) {
    principal = (
      <Button asChild>
        <Link href={href}><FileText aria-hidden="true" />{abrirOrcamento}</Link>
      </Button>
    );
  }

  return (
    <aside
      aria-label="Orçamento selecionado"
      className={cn(
        "min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm lg:sticky lg:top-3 lg:w-full",
        fichaAberta ? "flex" : "hidden lg:flex",
      )}
    >
      <header className="flex items-center gap-3 border-b border-border bg-muted/25 px-5 py-4">
        <span className="grid h-9 w-8 shrink-0 place-items-center rounded-md border border-border bg-card text-muted-foreground">
          <FileText className="size-4" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{tipoDoItem(item)}</span>
          {item.semOrcamento ? (
            <strong className="break-words font-mono text-sm">{item.rotulo}</strong>
          ) : (
            <Link href={href} className="break-words font-mono text-sm font-bold underline-offset-4 hover:underline">{item.rotulo}</Link>
          )}
          {item.numeroLegado && <span className="text-xs text-muted-foreground">nº legado {item.numeroLegado}</span>}
        </div>
        <Button type="button" data-voltar-fila="" size="sm" variant="ghost" onClick={onVoltar} className="ml-auto min-h-11 lg:hidden">
          <ArrowLeft aria-hidden="true" />Voltar
        </Button>
      </header>

      <div className="px-5 py-5">
        <div className="mb-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <SeloDaEtapa etapa={item.etapa} dias={diasNaEtapa(item.etapaDesde, agora)} naFila />
          <span className="text-xs font-medium text-muted-foreground">{tempoNaEtapaDaFila(item.etapaDesde, agora, item.etapa)}</span>
        </div>
        <h2 className="break-words text-2xl font-extrabold leading-tight tracking-tight">{item.cliente || "Cliente não informado"}</h2>
        {item.titulo && <p className="mt-1.5 break-words text-sm text-muted-foreground">{item.titulo}</p>}
        {!item.semOrcamento && (
          <div className="mt-5">
            <div className="text-xs font-semibold text-muted-foreground">Valor do orçamento</div>
            <strong className="mt-0.5 block text-3xl font-extrabold tracking-tight tabular-nums">{totalEmReais(item)}</strong>
          </div>
        )}
        {principal && (
          <div className="relative mt-4 grid [&>a]:px-9 [&>button]:px-9">
            {principal}
            <ArrowRight aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-primary-foreground" />
          </div>
        )}
        {[envio.erro, depois.aviso].filter(Boolean).map((mensagem) => (
          <p
            key={mensagem}
            role="alert"
            className="mt-3 rounded-md border border-destructive-soft-border bg-destructive-soft px-3 py-2 text-sm font-semibold text-destructive-soft-foreground"
          >
            {mensagem}
          </p>
        ))}
      </div>

      <div className="px-5 pb-5">
        <details className="group border-y border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-semibold focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
            <List aria-hidden="true" className="size-4 text-muted-foreground" />
            <span>Ver detalhes{temOutrasAcoes ? " e ações" : ""}</span>
            <ChevronDown aria-hidden="true" className="ml-auto size-4 text-muted-foreground group-open:rotate-180" />
          </summary>
          {temOutrasAcoes && (
            <div className="mb-4 flex flex-wrap gap-2">
              <AcoesDepoisDoEnvio acoes={outrasAcoes} onAcao={depois.onAcao} ocupado={depois.ocupado} tamanho="sm" />
              {!item.semOrcamento && (
                <>
                  {!abrirComoPrincipal && (
                    <Button asChild variant="outline" size="sm"><Link href={href}>{abrirOrcamento}</Link></Button>
                  )}
                  <Button asChild variant="outline" size="sm">
                    <Link href={hrefDoDocumento(item.numero, item.rv)}>
                      <FileText aria-hidden="true" />{item.status === "enviado" ? "PDF" : "Prévia do PDF"}
                    </Link>
                  </Button>
                </>
              )}
            </div>
          )}
          <dl className="mb-4 grid grid-cols-[minmax(5rem,0.75fr)_minmax(0,1.25fr)] gap-x-3 gap-y-2 text-xs">
            {campos.map(([rotulo, valor]) => (
              <div key={rotulo} className="contents">
                <dt className="text-muted-foreground">{rotulo}</dt>
                <dd className="break-words font-semibold">{valor}</dd>
              </div>
            ))}
          </dl>
          {!item.semOrcamento && linhas.length > 0 && (
            <div className="mb-4">
              <h3 className="mb-1 text-xs font-bold">Linhas</h3>
              {linhas.map((grupo) => (
                <div key={grupo.origem} className="flex flex-wrap items-center gap-2 py-1 text-xs">
                  <MarcaDaOrigem origem={grupo.origem} rotulo={grupo.rotulo} />
                  <span className="text-muted-foreground">{grupo.quantidade === 1 ? "1 linha" : `${grupo.quantidade} linhas`}</span>
                  <strong className="ml-auto whitespace-nowrap tabular-nums">{formatarReais(grupo.totalCents)}</strong>
                </div>
              ))}
            </div>
          )}
        </details>

        <h3 className="mb-3 mt-4 flex items-center gap-2 text-sm font-bold">
          <History aria-hidden="true" className="size-4 text-muted-foreground" />Histórico
        </h3>
        <ol>
          {historico.map((passo) => (
            <li key={passo.rotulo} className="relative ml-1 border-l border-border pb-3 pl-3.5 last:border-transparent last:pb-0">
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -left-1 top-1.5 size-2 rounded-full ring-2 ring-card",
                  passo.estado === "feito" && "bg-success",
                  passo.estado === "perdido" && "bg-muted-foreground",
                  passo.estado === "pendente" && "border border-muted-foreground bg-card",
                )}
              />
              <strong className={cn("block text-xs font-semibold", passo.estado === "pendente" && "text-muted-foreground")}>{passo.rotulo}</strong>
              <span className="block break-words text-xs text-muted-foreground">
                {[passo.quando ?? (passo.estado === "pendente" ? "pendente" : null), passo.detalhe].filter(Boolean).join(" · ")}
              </span>
            </li>
          ))}
        </ol>
        {item.perda?.motivo && <Quadro rotulo="Motivo">{item.perda.motivo}</Quadro>}
        {item.status === "rascunho" && item.devolucao?.nota && <Quadro rotulo="Devolução">{item.devolucao.nota}</Quadro>}
      </div>
    </aside>
  );
}

export function FilaView(props: FilaViewProps) {
  const { estado, selecionado } = props;
  const contagem = contarSegmentos(props.itens);
  const comFicha = estado === "pronto" && selecionado !== null;
  const fichaAberta = comFicha && props.fichaAberta;
  return (
    <div className="v3 flex flex-col gap-5 text-foreground">
      <Cabecalho {...props} />
      <Segmentos estado={estado} contagem={contagem} segmento={props.segmento} onSegmento={props.onSegmento} fichaAberta={fichaAberta} />
      {estado === "pronto" && props.leitura && <FaixaAoVivo leitura={props.leitura} />}
      <div className={cn("grid min-w-0 items-start gap-4 xl:gap-5", comFicha && "lg:grid-cols-[minmax(0,1.8fr)_minmax(16rem,1fr)]")}>
        <Lista {...props} fichaAberta={fichaAberta} total={contagem.todas} />
        {comFicha && <Ficha key={selecionado.numero} {...props} selecionado={selecionado} />}
      </div>
    </div>
  );
}
